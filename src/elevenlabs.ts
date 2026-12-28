import { z } from "zod";

/**
 * Voices from the owner's own ElevenLabs account. Everything that this
 * computer sends there is here: the sentences the team says in a call, and what
 * the owner says, to have it written down. A narrator for videos speaks in the
 * sandbox, with `tools/media.py`.
 */

const API = "https://api.elevenlabs.io";
/** The fastest one, for conversations. It takes half a credit for a letter. */
const SPEAKS = "eleven_flash_v2_5";
const HEARS = "scribe_v2";
const PATIENCE_MS = 15_000;

export type Trouble = "key" | "credits" | "busy" | "other";

export class VoiceError extends Error {
  readonly trouble: Trouble;
  constructor(message: string, trouble: Trouble = "other") {
    super(message);
    this.trouble = trouble;
  }
}

const accountSchema = z.object({ tier: z.string(), character_count: z.number(), character_limit: z.number(), next_character_count_reset_unix: z.number().nullish() });
const voicesSchema = z.object({ voices: z.array(z.object({ voice_id: z.string(), name: z.string().nullish(), category: z.string().nullish(), labels: z.record(z.string(), z.string()).nullish(), preview_url: z.string().nullish() })) });

export type Account = { plan: string; used: number; limit: number; resetsAt: string | null };
export interface OwnVoice {
  id: string;
  name: string;
  about: string;
  sounds: "higher" | "deeper" | null;
  /** Where ElevenLabs has a recording of it. */
  sample?: string;
}

export class ElevenLabs {
  readonly #key: string;
  readonly #fetch: typeof fetch;

  constructor(key: string, fetcher: typeof fetch = fetch) {
    this.#key = key;
    this.#fetch = fetcher;
  }

  async #ask(path: string, init: RequestInit = {}): Promise<Response> {
    let r: Response;
    try {
      r = await this.#fetch(`${API}${path}`, { ...init, headers: { "xi-api-key": this.#key, ...init.headers }, signal: AbortSignal.timeout(PATIENCE_MS) });
    } catch {
      throw new VoiceError("ElevenLabs cannot be reached");
    }
    if (r.ok) return r;
    throw await problemOf(r);
  }

  async account(): Promise<Account> {
    const a = accountSchema.parse(await (await this.#ask("/v1/user/subscription")).json());
    return { plan: a.tier.replaceAll("_", " "), used: a.character_count, limit: a.character_limit, resetsAt: a.next_character_count_reset_unix ? new Date(a.next_character_count_reset_unix * 1000).toISOString() : null };
  }

  async voices(): Promise<OwnVoice[]> {
    const { voices } = voicesSchema.parse(await (await this.#ask("/v2/voices?page_size=100")).json());
    // Those that ElevenLabs made come first: a copy of somebody's own voice is only used if the owner chooses it.
    const premade = (v: (typeof voices)[number]) => Number(v.category === "premade");
    return voices.toSorted((a, b) => premade(b) - premade(a)).map((v) => {
      const l = v.labels ?? {};
      return {
        id: v.voice_id,
        // Their own voices are called "Roger - Laid-Back, Casual".
        name: (v.name ?? "A voice").split(" - ")[0]!,
        about: [l.accent && l.accent.charAt(0).toUpperCase() + l.accent.slice(1), l.age?.replaceAll("_", " "), v.name?.split(" - ")[1] ?? l.descriptive].filter(Boolean).join(", "),
        sounds: l.gender === "female" ? "higher" : l.gender === "male" ? "deeper" : null,
        ...(v.preview_url ? { sample: v.preview_url } : {}),
      };
    });
  }

  async speak(voice: string, text: string, before?: string): Promise<{ type: string; audio: Buffer }> {
    const r = await this.#ask(`/v1/text-to-speech/${encodeURIComponent(voice)}/stream?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: SPEAKS, ...(before ? { previous_text: before } : {}) }),
    });
    return { type: "audio/mpeg", audio: Buffer.from(await r.arrayBuffer()) };
  }

  /** `wav` is what the owner said. */
  async hear(wav: Buffer): Promise<string> {
    const form = new FormData();
    form.set("model_id", HEARS);
    form.set("tag_audio_events", "false");
    form.set("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "said.wav");
    return z.object({ text: z.string() }).parse(await (await this.#ask("/v1/speech-to-text", { method: "POST", body: form })).json()).text.trim();
  }
}

async function problemOf(r: Response): Promise<VoiceError> {
  const body = (await r.json().catch(() => null)) as { detail?: { code?: string; status?: string; message?: string } | string } | null;
  const d = typeof body?.detail === "object" ? body.detail : { message: typeof body?.detail === "string" ? body.detail : undefined };
  const code = `${d.code ?? ""} ${d.status ?? ""}`;
  if (r.status === 402 || /credit|quota/.test(code)) return new VoiceError("Your ElevenLabs credits, or the limit of the key, are used up", "credits");
  if (r.status === 401 && !/permission/.test(code)) return new VoiceError("ElevenLabs does not accept the key", "key");
  if (r.status === 403 || /permission/.test(code)) return new VoiceError(`The key may not do that at ElevenLabs. Allow it to use text to speech and speech to text, and to read voices and the user${d.message ? ` (${d.message.slice(0, 160)})` : ""}`, "key");
  if (r.status === 429) return new VoiceError("ElevenLabs is busy with another request of yours", "busy");
  return new VoiceError(`ElevenLabs answered with an error (${r.status}${d.message ? `: ${d.message.slice(0, 200)}` : ""})`);
}
