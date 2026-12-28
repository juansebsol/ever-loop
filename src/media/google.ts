import { GoogleError, json, reach, type Net } from "../google.ts";
import { offerOf, TRY } from "./offers.ts";
import { SPEECH } from "./voices.ts";

/**
 * Google's Gemini API, as far as EverLoop calls it itself: to try a key, to make
 * one picture when the owner wants to see that it works, and to let a voice say
 * a sentence before it is chosen. The team makes its
 * clips and pictures in the sandbox, with `tools/media.py`, which asks in the same way.
 *
 * https://aistudio.google.com/docs, read in December 2026.
 */

const API = "https://generativelanguage.googleapis.com/v1beta";
/** The key belongs into a header: an address can end up in a log. */
const auth = (key: string) => ({ "x-goog-api-key": key });

const NOT_ACCEPTED = "Google does not accept this key. It is mistyped, or it was deleted";

/** What Google says went wrong, in words for the owner. */
async function problemOf(res: Response): Promise<GoogleError> {
  const said = await json(res);
  const message = String(said?.error?.message ?? "").slice(0, 300);
  if (res.status === 401 || res.status === 403 || /api key/i.test(message)) return new GoogleError(NOT_ACCEPTED, "signed-out");
  if (res.status === 402) return new GoogleError("The credits at Google are used up, or your limit there is reached");
  if (res.status === 429) return new GoogleError("Google allows no more for now. New accounts have small limits; try again later", "unreachable");
  if (res.status >= 500) return new GoogleError("Google does not answer right now. Try again in a moment", "unreachable");
  return new GoogleError(`Google refused it (${message || res.status})`);
}

/** Whether Google knows the key. Free: it only reads the list of models. */
export async function checkKey(net: Net, key: string): Promise<void> {
  const res = await reach(net, `${API}/models`, { headers: auth(key) });
  if (!res.ok) throw await problemOf(res);
  await res.body?.cancel();
}

/** Make the picture from `TRY`, a JPEG. Costs money at Google: `onMade` is called as soon as it surely did. */
export async function tryPicture(net: Net, key: string, onMade: () => void): Promise<Buffer> {
  const { model, size } = offerOf(TRY.offer);
  const res = await reach(
    net,
    `${API}/interactions`,
    {
      method: "POST",
      headers: { ...auth(key), "Content-Type": "application/json", "Api-Revision": "2026-05-20" },
      body: JSON.stringify({ model, input: [{ type: "text", text: TRY.prompt }], response_format: { type: "image", mime_type: "image/jpeg", aspect_ratio: "16:9", image_size: size } }),
    },
    5 * 60_000,
  );
  if (!res.ok) throw await problemOf(res);
  onMade();
  const picture = madeOf(await json(res), "image");
  if (!picture) throw new GoogleError("Google answered without a picture");
  return picture;
}

/** What is in an answer, if it is there. */
function madeOf(said: any, type: "image" | "audio"): Buffer | null {
  const parts = (Array.isArray(said?.steps) ? said.steps : []).filter((s: any) => s?.type === "model_output").flatMap((s: any) => s.content ?? []);
  const { data } = parts.find((c: any) => c?.type === type) ?? {};
  return typeof data === "string" ? Buffer.from(data, "base64") : null;
}

/** 24,000 samples a second with 16 bits, which is what Google makes unless it is told otherwise. */
const BYTES_A_SECOND = 48_000;

/** Let a voice say something. Returns a WAV file. Costs money at Google, a fraction of a cent for a sentence. */
export async function sayGoogle(net: Net, key: string, voice: string, text: string): Promise<{ audio: Buffer; seconds: number }> {
  const res = await reach(
    net,
    `${API}/interactions`,
    {
      method: "POST",
      headers: { ...auth(key), "Content-Type": "application/json" },
      body: JSON.stringify({
        model: SPEECH.google.model,
        input: [{ type: "user_input", content: [{ type: "text", text }] }],
        response_format: { type: "audio", mime_type: "audio/wav" },
        generation_config: { speech_config: [{ voice }] },
      }),
    },
    60_000,
  );
  if (!res.ok) throw await problemOf(res);
  const audio = madeOf(await json(res), "audio");
  if (!audio?.length) throw new GoogleError("Google answered without a voice");
  return { audio, seconds: Math.round((audio.length / BYTES_A_SECOND) * 10) / 10 };
}
