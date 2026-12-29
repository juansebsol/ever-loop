import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { voicesOn } from "../../../src/media/connection.ts";
import type { Paths } from "../../../src/paths.ts";
import { teamOf } from "../../world/stage.ts";
import { lookOf } from "../../world/look.ts";
import type { FloorInfo, VoiceEngine, VoicesInfo } from "../types.ts";
import { ElevenLabs, VoiceError, type Account, type OwnVoice } from "../../../src/elevenlabs.ts";
import { FREE_VOICES, FreeVoices } from "./free.ts";

/**
 * How the team sounds in calls: with the owner's ElevenLabs account if it is
 * connected, else with the free voices. When ElevenLabs cannot go on, such as
 * without credits, the free ones take over in the middle of a call.
 */

const chosenSchema = z.record(z.string(), z.string()).default({});
const schema = z
  .object({
    /** The key for ElevenLabs. The file is only for this user, and git ignores it. */
    key: z.string().optional(),
    /** By floor and name, such as "websites/Designer 2". */
    chosen: z.object({ elevenlabs: chosenSchema, free: chosenSchema }).default({ elevenlabs: {}, free: {} }),
  })
  .strict();
type Saved = z.infer<typeof schema>;

/** How long what ElevenLabs said about the account and its voices is good. */
const FRESH_MS = 60_000;
/** After it could not go on, how long the free voices speak before it is tried again. */
const REST_MS = 10 * 60_000;

export class Voices {
  readonly free: FreeVoices;
  readonly #paths: Paths;
  readonly #file: string;
  readonly #fetch: typeof fetch | undefined;
  #known: { key: string; at: number; account: Account | null; voices: OwnVoice[] } | null = null;
  #problem: string | null = null;
  /** Until when ElevenLabs is left alone. */
  #restsUntil = 0;

  constructor(paths: Paths, fetcher?: typeof fetch) {
    this.#paths = paths;
    this.#file = join(paths.state, "voices.json");
    this.#fetch = fetcher;
    this.free = new FreeVoices(paths, fetcher);
  }

  #read(): Saved {
    if (!existsSync(this.#file)) return schema.parse({});
    const found = schema.safeParse(JSON.parse(readFileSync(this.#file, "utf8")));
    if (!found.success) throw new Error(`${this.#file} cannot be read. Delete it, and connect ElevenLabs again`);
    return found.data;
  }

  #save(s: Saved): void {
    mkdirSync(join(this.#file, ".."), { recursive: true });
    const tmp = `${this.#file}.tmp`;
    writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600); // the mode above counts only for a new file
    renameSync(tmp, this.#file);
  }

  #elevenlabs(key = this.#read().key): ElevenLabs | null {
    return key ? new ElevenLabs(key, this.#fetch) : null;
  }

  /** There is a key for ElevenLabs. */
  get connected(): boolean {
    return this.#read().key !== undefined;
  }

  /** Only for the server: no key ever goes to the browser. */
  get key(): string | undefined {
    return this.#read().key;
  }

  /** Save the key, once it was tried. */
  async connect(key: string): Promise<string> {
    const e = new ElevenLabs(key, this.#fetch);
    const voices = await e.voices();
    if (!voices.length) throw new Error("there is no voice in that ElevenLabs account");
    const account = await e.account().catch(() => null); // only to show what is left
    this.#save({ ...this.#read(), key });
    this.#known = { key, at: Date.now(), account, voices };
    this.#problem = null;
    this.#restsUntil = 0;
    return "Connected. Everybody on your team has a voice of their own now.";
  }

  disconnect(): void {
    const { key: _, ...rest } = this.#read();
    this.#save(rest);
    this.#known = null;
    this.#problem = null;
  }

  get #engine(): VoiceEngine | null {
    if (this.connected && (Date.now() >= this.#restsUntil || !this.free.ready)) return "elevenlabs";
    return this.free.ready ? "free" : null;
  }

  async #lookUp(): Promise<void> {
    const { key } = this.#read();
    if (!key || (this.#known?.key === key && Date.now() - this.#known.at < FRESH_MS)) return;
    const e = this.#elevenlabs(key)!;
    const [voices, account] = await Promise.all([e.voices(), e.account().catch(() => null)]);
    this.#known = { key, at: Date.now(), account, voices };
    if (Date.now() >= this.#restsUntil) this.#problem = null;
  }

  /** Whether ElevenLabs has stopped accepting the key. False also when that cannot be found out now. */
  async isRefused(): Promise<boolean> {
    return this.#lookUp().then(
      () => false,
      (e: Error) => {
        this.#problem = e.message;
        return e instanceof VoiceError && e.trouble === "key";
      },
    );
  }

  async info(floor: FloorInfo): Promise<VoicesInfo> {
    await this.#lookUp().catch((e: Error) => (this.#problem = e.message));
    const saved = this.#read();
    const engine = this.#engine;
    const chosen = engine ? saved.chosen[engine] : {};
    const own = Object.fromEntries(Object.entries(chosen).flatMap(([who, voice]) => (who.startsWith(`${floor.id}/`) ? [[who.slice(floor.id.length + 1), voice]] : [])));
    return {
      engine,
      elevenlabs: { connected: saved.key !== undefined, videos: voicesOn(this.#paths).includes("elevenlabs"), account: this.#known?.account ?? null, problem: this.#problem },
      free: this.free.info(),
      voices: this.#listOf(engine).map(({ id, name, about }) => ({ id, name, about })),
      chosen: Object.fromEntries(teamOf(floor).map((p) => [p.name, own[p.name] ?? this.#suits(floor, p.name, engine) ?? ""])),
    };
  }

  #listOf(engine: VoiceEngine | null): OwnVoice[] {
    return engine === "elevenlabs" ? (this.#known?.voices ?? []) : engine === "free" ? FREE_VOICES : [];
  }

  choose(floor: FloorInfo, who: string, voice: string): void {
    const engine = this.#engine;
    if (!engine || !this.#listOf(engine).some((v) => v.id === voice)) throw new Error("that voice is not there any more");
    const saved = this.#read();
    saved.chosen[engine] = { ...saved.chosen[engine], [`${floor.id}/${who}`]: voice };
    this.#save(saved);
  }

  /** The voice of somebody nobody chose one for: it goes with the look, and no two on a floor have the same as long as there are enough. */
  #suits(floor: FloorInfo, who: string, engine: VoiceEngine | null): string | null {
    const list = this.#listOf(engine);
    if (!list.length) return null;
    const team = teamOf(floor);
    const people = team.some((p) => p.name === who) ? team : [...team, { name: who, agent: "", role: null, color: null }];
    const free = [...list];
    for (const p of people) {
      const sounds = ["bob", "bun", "long"].includes(lookOf(p.name, p.role).hair) ? "higher" : "deeper";
      const at = Math.max(0, free.findIndex((v) => v.sounds === sounds));
      const [v] = free.splice(at, 1);
      if (!free.length) free.push(...list);
      if (p.name === who) return v!.id;
    }
    return null;
  }

  /** Get ready for a call. */
  async warm(): Promise<void> {
    const engine = this.#engine;
    if (engine === null) throw new Error("there are no voices yet. Connect ElevenLabs or get the free ones first");
    if (engine === "free") await this.free.warm();
    else await this.#lookUp().catch((e: unknown) => this.#fall(e));
  }

  /** `voice`: to hear one before choosing it. */
  async speak(floor: FloorInfo, who: string, text: string, { before, voice }: { before?: string; voice?: string } = {}): Promise<{ type: string; audio: Buffer; engine: VoiceEngine }> {
    return this.#either(async (engine) => {
      if (engine === "elevenlabs") await this.#lookUp();
      const id = voice && this.#listOf(engine).some((v) => v.id === voice) ? voice : (this.#read().chosen[engine][`${floor.id}/${who}`] ?? this.#suits(floor, who, engine));
      if (!id) throw new VoiceError("ElevenLabs has no voices in this account");
      return { ...(engine === "elevenlabs" ? await this.#elevenlabs()!.speak(id, text, before) : await this.free.speak(id, text)), engine };
    });
  }

  async hear(wav: Buffer): Promise<{ text: string; engine: VoiceEngine }> {
    return this.#either(async (engine) => ({ text: engine === "elevenlabs" ? await this.#elevenlabs()!.hear(wav) : await this.free.hear(wav), engine }));
  }

  async #either<T>(run: (engine: VoiceEngine) => Promise<T>): Promise<T> {
    const engine = this.#engine;
    if (engine === null) throw new Error("there are no voices yet");
    if (engine === "free") return run("free");
    try {
      return await run("elevenlabs");
    } catch (e) {
      this.#fall(e);
      return run("free");
    }
  }

  /** ElevenLabs cannot go on. Passes the reason on if the free voices are not there either. */
  #fall(e: unknown): void {
    this.#problem = e instanceof Error ? e.message : String(e);
    if (!this.free.ready) throw e;
    // One request that failed is no reason to change the voice for the rest of the call.
    const lasting = e instanceof VoiceError && (e.trouble === "key" || e.trouble === "credits");
    if (lasting) this.#restsUntil = Date.now() + REST_MS;
  }
}
