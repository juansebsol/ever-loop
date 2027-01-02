import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { toFile } from "@anthropic-ai/sdk";
import { z } from "zod";
import { localDate } from "../budget/dates.ts";
import { isActive, type SessionSpend } from "../budget/ledger.ts";
import { ElevenLabs } from "../elevenlabs.ts";
import { collect } from "../handin.ts";
import type { Paths } from "../paths.ts";
import { fingerprint, type SessionMedia } from "../anthropic/resources.ts";
import { changeMedia, listVoices, MediaError, readMedia, servicesOn, vaultForSession, type MediaOptions } from "./connection.ts";
import { sayGoogle, tryPicture } from "./google.ts";
import { KINDS, offerOf, OFFERS, priceText, SERVICE_TEXT, TRY, TRY_USD, type MediaKind, type OfferId } from "./offers.ts";
import { LETTERS_PER_START, SAMPLE, sameVoice, SPEECH, voiceKey, type Voice, type VoiceService } from "./voices.ts";

/**
 * What the teams make with the service, and what that costs. The service tells
 * no app how much is left, so EverLoop counts: `tools/media.py` writes down
 * every call in the outputs of its session, and that is read here. Until a
 * session has ended and its list was read, the whole amount it was given counts.
 */

/** Under this name instead of a session: what the owner tried out. */
const OWNER = "owner";
const KEEP_DAYS = 100;
/** Files can appear a little after a session has ended. */
const AFTER_END_MS = 60_000;

const callSchema = z.object({ id: z.string().max(40), allowance: z.string().max(40), at: z.iso.datetime(), with: z.string().max(40), usd: z.number().min(0).max(100), seconds: z.number().min(0).max(1200).nullable(), /** What a narrator read, only at ElevenLabs. */ letters: z.number().int().min(0).max(5000).optional() });
type Call = z.infer<typeof callSchema>;

/** What the list says a narrator was made with. */
const VOICES: Record<VoiceService, string> = { google: "voice-google", elevenlabs: "voice-elevenlabs" };
const voiceOf = (c: Call): VoiceService | null => (c.with === VOICES.google ? "google" : c.with === VOICES.elevenlabs ? "elevenlabs" : null);

const givenSchema = z.object({ id: z.string(), usd: z.number(), at: z.string(), /** The narrator's. */ voice: z.string().optional(), /** What it may read at ElevenLabs. */ letters: z.number().optional() });
const fileSchema = z.record(
  z.string(),
  z.object({
    topic: z.string().nullable(),
    /** The amounts it got. Only the last one counts: what was left of an earlier one is gone. */
    given: z.array(givenSchema).default([]),
    calls: z.array(callSchema).default([]),
    /** How the session was when its list was read for good. */
    read: z.string().optional(),
  }),
);
type Uses = z.infer<typeof fileSchema>;
type Use = Uses[string];

const fileOf = (p: Paths) => join(p.state, "media-use.json");

function readUses(p: Paths): Uses {
  if (!existsSync(fileOf(p))) return {};
  try {
    return fileSchema.parse(JSON.parse(readFileSync(fileOf(p), "utf8")));
  } catch {
    // Never taken for an empty one: that would forget what was spent.
    throw new MediaError(`${fileOf(p)} cannot be read. Somebody may have changed it`);
  }
}

/** Read, change and write in one go, because several things can be under way at once. */
function edit(p: Paths, session: string, topic: string | null, how: (u: Use) => void): void {
  const uses = readUses(p);
  how((uses[session] ??= { topic, given: [], calls: [] }));
  const since = Date.now() - KEEP_DAYS * 86_400_000;
  const kept = Object.entries(uses).filter(([, u]) => [...u.given, ...u.calls].some((x) => Date.parse(x.at) > since));
  mkdirSync(p.state, { recursive: true });
  writeFileSync(`${fileOf(p)}.tmp`, JSON.stringify(Object.fromEntries(kept), null, 2) + "\n");
  renameSync(`${fileOf(p)}.tmp`, fileOf(p));
}

const stateOf = (s: SessionSpend) => `${s.status} ${s.continued.length} ${s.listCostUsd}`;
const sum = (calls: Call[]) => calls.reduce((n, c) => n + c.usd, 0);
/** What is left of the last amount a session got. */
function rest(u: Use | undefined): number {
  const last = u?.given.at(-1);
  return last ? Math.max(0, last.usd - sum(u!.calls.filter((c) => c.allowance === last.id))) : 0;
}

/** What can be made: everything an agent chooses a model for, and speech. */
export type MadeKind = MediaKind | "voice";

export interface MediaUse {
  /** Of this calendar month. */
  used: number;
  /** What sessions may still spend, or did without it being known yet. */
  reserved: number;
  limit: number;
  left: number;
  /** `many`: seconds of clips and speech, or how many pictures and songs. */
  byKind: Record<MadeKind, { usd: number; many: number }>;
  /** What narrators have read at ElevenLabs. It takes credits there, and no dollars. */
  letters: number;
  /** The topics and jobs it went to, the most expensive first. Null: the owner tried it out. */
  by: Array<{ topic: string | null; usd: number }>;
}

/** `except`: a session whose amount is about to change. */
export function mediaUse(p: Paths, sessions: SessionSpend[], timeZone: string, opts: { except?: string; now?: Date } = {}): MediaUse {
  const month = localDate(opts.now ?? new Date(), timeZone).slice(0, 7);
  const byKind: MediaUse["byKind"] = { clips: { usd: 0, many: 0 }, pictures: { usd: 0, many: 0 }, music: { usd: 0, many: 0 }, voice: { usd: 0, many: 0 } };
  let letters = 0;
  const by = new Map<string | null, number>();
  let reserved = 0;
  for (const [id, u] of Object.entries(readUses(p))) {
    for (const c of u.calls.filter((x) => localDate(x.at, timeZone).startsWith(month))) {
      letters += c.letters ?? 0;
      if (!c.usd) continue;
      const kind = byKind[voiceOf(c) ? "voice" : Object.hasOwn(OFFERS, c.with) ? offerOf(c.with as OfferId).kind : "clips"];
      kind.usd += c.usd;
      kind.many += c.seconds ?? 1;
      by.set(u.topic, (by.get(u.topic) ?? 0) + c.usd);
    }
    const s = sessions.find((x) => x.id === id);
    const settled = id === OWNER || (s ? !isActive(s) && u.read === stateOf(s) : u.read !== undefined);
    // One whose list was never found does not block the months after.
    const counts = (s && isActive(s)) || (!settled && localDate(u.given.at(-1)?.at ?? new Date(0), timeZone).startsWith(month));
    if (counts && id !== opts.except) reserved += rest(u);
  }
  const used = Object.values(byKind).reduce((n, k) => n + k.usd, 0);
  const limit = readMedia(p).google?.limit ?? 0;
  return { used, reserved, limit, left: Math.max(0, limit - used - reserved), byKind, letters, by: [...by].map(([topic, usd]) => ({ topic, usd })).sort((a, b) => b.usd - a.usd) };
}

/** What a session made for, so far as it is known. */
export const usedBy = (p: Paths, session: string): number => sum(readUses(p)[session]?.calls ?? []);

export interface UseOptions {
  client: Anthropic;
  paths: Paths;
  /** The recent sessions of EverLoop. */
  sessions: SessionSpend[];
}

/** Whether something about a session is not known yet. */
export function worthReading(p: Paths, sessions: SessionSpend[]): boolean {
  if (!sessions.some((s) => s.media)) return false;
  const uses = readUses(p);
  return sessions.some((s) => s.media && (isActive(s) || uses[s.id]?.read !== stateOf(s)));
}

let reading: Promise<unknown> = Promise.resolve();

/** Read what sessions have made since the last time. One at a time, because all of them write the same file. */
export function readMediaUse(o: UseOptions): Promise<void> {
  const next = reading.then(() => readAll(o));
  reading = next.catch(() => {});
  return next;
}

async function readAll({ client, paths, sessions }: UseOptions): Promise<void> {
  const uses = readUses(paths);
  for (const s of sessions) {
    if (!s.media || (!isActive(s) && uses[s.id]?.read === stateOf(s))) continue;
    let found: Call[] = [];
    let whole = true;
    await collect(client, { id: s.id, topic: s.topic ?? "" }, new Set(), [
      {
        files: /^media-use\.json$/,
        known: [],
        async take({ said }) {
          const list = z.object({ calls: z.array(z.unknown()).max(5000) }).parse(said).calls;
          found = list.flatMap((c) => callSchema.safeParse(c).data ?? []);
          whole = found.length === list.length;
        },
        refused: () => void (whole = false),
      },
    ]);
    const over = !isActive(s) && whole && Date.now() - Date.parse(s.updatedAt ?? s.createdAt) > AFTER_END_MS;
    if (!found.length && !over) continue;
    edit(paths, s.id, s.topic, (u) => {
      // One that cost nothing after all is still in the list, with 0.
      const calls = new Map([...u.calls, ...found.map((c) => ({ ...c, usd: costOf(c) }))].map((c) => [c.id, c]));
      u.calls = [...calls.values()];
      if (over) u.read = stateOf(s);
    });
  }
}

/** By our own prices, because the list comes from the sandbox. */
function costOf(c: Call): number {
  if (!c.usd) return 0;
  const voice = voiceOf(c);
  if (voice) return Math.round(SPEECH[voice].usd * (c.seconds ?? 0) * 10_000) / 10_000;
  if (!Object.hasOwn(OFFERS, c.with)) return c.usd;
  const { kind, usd } = offerOf(c.with as OfferId);
  return Math.round(usd * (kind === "clips" ? (c.seconds ?? 0) : 1) * 10_000) / 10_000;
}

// ---------------------------------------------------------------------------
// For a session

/** In the memory of a topic or job. `tools/media.py` reads it. */
export const ALLOWANCE_PATH = "/state/media.json";

export interface Allowance {
  id: string;
  usd: number;
  /** Who reads the script, if this session has a narrator. */
  voice?: Voice;
  /** How much of it, where that takes credits instead of dollars. */
  letters?: number;
}

export const newAllowance = (usd: number, voice?: Voice, letters = LETTERS_PER_START): Allowance => ({ id: randomBytes(6).toString("hex"), usd, ...(voice ? { voice } : {}), ...(voice?.service === "elevenlabs" ? { letters } : {}) });

/** What the program in the sandbox has to know. It gets only what somebody on the team uses. */
export function renderAllowance({ voice, letters, ...a }: Allowance, offers: OfferId[]): string {
  const known = Object.fromEntries([...new Set(offers)].map((id) => [id, (({ title: _, detail: __, ...o }) => o)(offerOf(id))]));
  const speaks = voice && { with: VOICES[voice.service], service: voice.service, voice: voice.id, model: SPEECH[voice.service].model, usd: SPEECH[voice.service].usd, letters };
  return JSON.stringify({ ...a, offers: known, ...(speaks ? { voice: speaks } : {}) }, null, 2) + "\n";
}

/** Why a session cannot have this amount, or null. */
export function mediaProblem(p: Paths, sessions: SessionSpend[], timeZone: string, usd: number, except?: string): string | null {
  if (!usd) return null;
  if (!servicesOn(p).length) return "no service for clips, pictures and music is connected";
  if (!(usd >= 1 && usd <= 1000)) return "for clips, pictures and music, choose at least $1";
  const { left, limit } = mediaUse(p, sessions, timeZone, { except });
  return usd > left + 1e-9 ? `only ${priceText(left)} of the ${priceText(limit)} a month for clips, pictures and music is left` : null;
}

/** Everything a session needs besides the money. Free. */
export async function mediaForSession(o: MediaOptions): Promise<SessionMedia> {
  const text = readFileSync(join(o.paths.root, "tools", "media.py"), "utf8");
  const sha256 = fingerprint(text);
  let { tool } = readMedia(o.paths);
  if (tool?.sha256 !== sha256) {
    const file = await o.client.files.upload({ file: await toFile(Buffer.from(text), "media.py", { type: "text/x-python" }) });
    tool = { file_id: file.id, sha256 };
    changeMedia(o.paths, { tool });
  }
  return { vaultId: await vaultForSession(o), toolId: tool.file_id };
}

/** Give a session an amount. From now on it counts until the session has ended. */
export function giveMedia(p: Paths, session: string, topic: string | null, { voice, ...a }: Allowance): void {
  edit(p, session, topic, (u) => {
    u.given.push({ ...a, at: new Date().toISOString(), ...(voice ? { voice: voiceKey(voice) } : {}) });
    delete u.read;
  });
}

/** Whether a session has worked with another voice than this one. */
export function hadAnotherVoice(p: Paths, session: string, voice: Voice): boolean {
  const last = readUses(p)[session]?.given.findLast((x) => x.voice)?.voice;
  return last !== undefined && last !== voiceKey(voice);
}

/** What its narrator may still read at ElevenLabs when a session just goes on. One that had none yet begins with all of it. */
export function lettersLeft(p: Paths, session: string): number {
  const u = readUses(p)[session];
  const last = u?.given.findLast((x) => x.letters !== undefined);
  return last ? Math.max(0, last.letters! - u!.calls.filter((c) => c.allowance === last.id).reduce((n, c) => n + (c.letters ?? 0), 0)) : LETTERS_PER_START;
}

/** What a stopped session may still use when it goes on. It gets no more than what is left this month. */
export function restOf(p: Paths, sessions: SessionSpend[], timeZone: string, session: string): number {
  const cents = Math.floor(Math.min(rest(readUses(p)[session]), mediaUse(p, sessions, timeZone, { except: session }).left) * 100);
  return cents >= 1 ? cents / 100 : 0;
}

/** For the team, about its narrator: from the same amount, or from credits at ElevenLabs. */
export const voiceSays = ({ usd, voice, letters }: Allowance): string =>
  voice?.service === "elevenlabs"
    ? letters
      ? `${usd ? "besides that amount" : "but"} the narrator may read up to ${letters.toLocaleString("en-US")} letters at ${SPEECH.elevenlabs.title}`
      : `the narrator has read everything it may at ${SPEECH.elevenlabs.title}, so change nothing it says`
    : usd
      ? `the narrator is paid from the same amount, about ${Math.ceil(SPEECH.google.usd * 6000)} cents for a minute`
      : "that goes for the narrator too";

/** For the team: what it may spend, in the words of `state/session-context.md`. */
export const MEDIA_SAYS = {
  some: (usd: number) => `up to ${priceText(usd)} at ${SERVICE_TEXT.google.title} for this session. The program counts, and stops there`,
  none: "nothing in this session, because the owner gave no money for it. Plan and work without it",
  planningToDraw: "nothing while you plan, so have three first screens built instead of drawing ideas. The owner can give money for pictures together with the plan, so the plan says which ones it needs, with some tries, and what that costs",
  planningLooks: "nothing while you plan, so the looks are drawn with code. The owner can give money for pictures and music together with the plan, so the plan says which ones it needs, with some tries, and what that costs",
  planning: "nothing while you plan. The owner chooses the amount together with the plan, so the plan says how many seconds of clips, pictures and songs it needs, with some tries, and what that costs",
};

// ---------------------------------------------------------------------------

/** Where the picture is that the owner tried it with. */
export const tryFile = (p: Paths) => join(p.state, "media-try.jpg");

/** Make a picture, to see that everything works. Costs `TRY_USD`. Returns where it is. */
export async function tryMedia(o: MediaOptions & { sessions: SessionSpend[]; timeZone: string }): Promise<string> {
  const { key } = readMedia(o.paths).google ?? {};
  if (!key) throw new MediaError("enter a key first");
  if (mediaUse(o.paths, o.sessions, o.timeZone).left < TRY_USD) throw new MediaError("this month's limit is used up");
  const call: Call = { id: randomBytes(6).toString("hex"), allowance: OWNER, at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), with: TRY.offer, seconds: null, usd: TRY_USD };
  const picture = await tryPicture(o, key, () => edit(o.paths, OWNER, null, (u) => void u.calls.push(call)));
  writeFileSync(tryFile(o.paths), picture);
  return tryFile(o.paths);
}

/** What is heard before choosing: a recording ElevenLabs has, or one sentence, kept so that it is paid only once. */
export async function hearVoice(o: Omit<MediaOptions, "client"> & { sessions: SessionSpend[]; timeZone: string }, wanted: Pick<Voice, "service" | "id">): Promise<Buffer> {
  const { voices, problem } = await listVoices(o);
  const voice = voices.find((v) => sameVoice(v, { ...wanted, name: "" }));
  if (!voice) throw new MediaError(problem ?? "that voice is not there any more");
  const dir = join(o.paths.state, "voice-samples");
  const file = join(dir, `${voice.service}-${voice.id}`);
  if (existsSync(file)) return readFileSync(file);
  const sound = voice.service === "google" ? await sampleOfGoogle(o, voice) : ((await recordingAt(o, voice.sample)) ?? (await new ElevenLabs(readMedia(o.paths).elevenlabs!.key, o.fetcher).speak(voice.id, SAMPLE)).audio);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, sound);
  return sound;
}

/** Costs a fraction of a cent, which counts like everything else. */
async function sampleOfGoogle(o: Parameters<typeof hearVoice>[0], voice: Voice): Promise<Buffer> {
  if (mediaUse(o.paths, o.sessions, o.timeZone).left < 0.01) throw new MediaError("this month's limit is used up");
  const { audio, seconds } = await sayGoogle(o, readMedia(o.paths).google!.key, voice.id, SAMPLE);
  const call: Call = { id: randomBytes(6).toString("hex"), allowance: OWNER, at: new Date().toISOString().replace(/\.\d+Z$/, "Z"), with: VOICES.google, seconds, usd: 0.0001 };
  edit(o.paths, OWNER, null, (u) => void u.calls.push({ ...call, usd: Math.max(0.0001, costOf(call)) }));
  return audio;
}

const LONGEST_SAMPLE = 5_000_000;

/** From the address in the list of voices. The key is not sent there. */
async function recordingAt(o: Parameters<typeof hearVoice>[0], address: string | undefined): Promise<Buffer | null> {
  if (!address?.startsWith("https://")) return null;
  try {
    const res = await (o.fetcher ?? fetch)(address, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok || !/^(audio\/|application\/octet-stream)/.test(res.headers.get("content-type") ?? "")) return null;
    const sound = Buffer.from(await res.arrayBuffer());
    return sound.length && sound.length <= LONGEST_SAMPLE ? sound : null;
  } catch {
    return null;
  }
}
