/**
 * Who speaks in the videos of a job: a narrator, who reads the script with a
 * voice the owner chose, or the clips themselves. The browser reads this file too.
 *
 * Google has its voices with the key for clips and pictures. The voices of the
 * owner's ElevenLabs account need a key of their own.
 */

export const VOICE_SERVICES = ["google", "elevenlabs"] as const;
export type VoiceService = (typeof VOICE_SERVICES)[number];

export interface Voice {
  service: VoiceService;
  /** What the service calls it. */
  id: string;
  /** What the owner reads. */
  name: string;
}

/** `clips`: only what comes with them. */
export type Speaks = Voice | "clips";

export interface VoiceOption extends Voice {
  /** How it sounds, in a few words. */
  about: string;
}

export const sameVoice = (a: Speaks | undefined, b: Speaks | undefined): boolean =>
  a === b || (typeof a === "object" && typeof b === "object" && a.service === b.service && a.id === b.id);
export const voiceKey = (v: Voice): string => `${v.service}:${v.id}`;

/**
 * How each service speaks. `usd` is for a second of speech.
 *
 * Google: https://aistudio.google.com/docs/speech-generation and /pricing, read on
 * 2026-12-28. $0.00225 for 10 seconds, and twice as much from January 2027, which
 * is what counts here. ElevenLabs takes credits of the owner's plan, so only
 * letters are counted: https://elevenlabs.io/docs/api-reference/text-to-speech/convert
 */
export const SPEECH: Record<VoiceService, { title: string; model: string; usd: number }> = {
  google: { title: "Google", model: "gemini-3.8-flash-tts", usd: 0.00045 },
  elevenlabs: { title: "ElevenLabs", model: "eleven_multilingual_v2", usd: 0 },
};

export const ELEVENLABS = {
  title: "ElevenLabs",
  keyPage: "https://elevenlabs.io/app/developers/api-keys",
  keySteps: [
    'Choose "Create API key", and allow Text to Speech, and Voices for reading.',
    "Give the key a credit limit. That is the only limit that surely holds.",
    "Copy the key and paste it here.",
  ],
  hosts: ["api.elevenlabs.io"],
  secret: "EVERLOOP_ELEVENLABS",
};

/** What a team may have read at ElevenLabs each time it starts. That is about ten minutes, so several tries of a video. */
export const LETTERS_PER_START = 10_000;

/** What the owner hears before choosing a voice. */
export const SAMPLE = "Some ideas take years. This one took a single evening, and it changed how we work.";

/** Google's voices, with its own words for them. */
export const GOOGLE_VOICES: readonly VoiceOption[] = (
  [
    ["Charon", "Informative"], ["Kore", "Firm"], ["Puck", "Upbeat"], ["Zephyr", "Bright"], ["Fenrir", "Excitable"], ["Leda", "Youthful"],
    ["Orus", "Firm"], ["Aoede", "Breezy"], ["Callirrhoe", "Easy-going"], ["Autonoe", "Bright"], ["Enceladus", "Breathy"], ["Iapetus", "Clear"],
    ["Umbriel", "Easy-going"], ["Algieba", "Smooth"], ["Despina", "Smooth"], ["Erinome", "Clear"], ["Algenib", "Gravelly"], ["Rasalgethi", "Informative"],
    ["Laomedeia", "Upbeat"], ["Achernar", "Soft"], ["Alnilam", "Firm"], ["Schedar", "Even"], ["Gacrux", "Mature"], ["Pulcherrima", "Forward"],
    ["Achird", "Friendly"], ["Zubenelgenubi", "Casual"], ["Vindemiatrix", "Gentle"], ["Sadachbia", "Lively"], ["Sadaltager", "Knowledgeable"], ["Sulafat", "Warm"],
  ] as const
).map(([name, about]) => ({ service: "google", id: name, name, about }));

const letters = LETTERS_PER_START.toLocaleString("en-US");

/** The end of a question about money: ", and up to $10.00 at Google and 10,000 letters at ElevenLabs". */
export function alsoAt(usd: number | null | undefined, voice: Voice | null): string {
  const parts = [usd ? `up to $${usd.toFixed(2)} at Google` : "", voice?.service === "elevenlabs" ? `${usd ? "" : "up to "}${letters} letters at ElevenLabs` : ""].filter(Boolean);
  return parts.length ? `, and ${parts.join(" and ")}` : "";
}

/** "Kore, a voice from Google", or what stands there without one. */
export const speaksText = (s: Speaks): string => (s === "clips" ? "The clips' own sound" : `${s.name}, a voice from ${SPEECH[s.service].title}`);
