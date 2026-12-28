import * as ort from "onnxruntime-web/wasm";

/**
 * The free voices in a browser. `sherpa-onnx-node` runs the same two models on a
 * computer, but its version for browsers uses one processor only, and one waits
 * long for a sentence. So what it does with the text and the sound is
 * done here, after its source (k2-fsa/sherpa-onnx v2.0.4, Apache-2.0:
 * `offline-tts-supertonic-*`, `offline-moonshine-*`), and ONNX Runtime does the rest.
 */

export type ReadFile = (path: string) => Promise<Uint8Array>;
export interface Sound {
  samples: Float32Array;
  sampleRate: number;
}

const load = async (read: ReadFile, path: string) => ort.InferenceSession.create(await read(path), { executionProviders: ["wasm"] });
const floats = (data: Float32Array, dims: number[]) => new ort.Tensor("float32", data, dims);
const ones = (...dims: number[]) => floats(new Float32Array(dims.reduce((a, b) => a * b)).fill(1), dims);
const first = (out: ort.InferenceSession.OnnxValueMapType, of: ort.InferenceSession) => out[of.outputNames[0]!] as ort.Tensor;

// ---------------------------------------------------------------------------
// Speaking: Supertonic

export interface SpeakerFiles {
  durationPredictor: string;
  textEncoder: string;
  vectorEstimator: string;
  vocoder: string;
  ttsJson: string;
  unicodeIndexer: string;
  voiceStyle: string;
}

/** What a model was not taught to read. */
const INSTEAD: Array<[string, string]> = [
  ..."–‑—".split("").map((c): [string, string] => [c, "-"]),
  ..."\u2018\u2019´`".split("").map((c): [string, string] => [c, "'"]),
  ..."\u201c\u201d".split("").map((c): [string, string] => [c, '"']),
  ..."_[]|/#→←".split("").map((c): [string, string] => [c, " "]),
  ..."♥☆♡©\\".split("").map((c): [string, string] => [c, ""]),
  ["@", " at "],
  ["e.g.,", "for example, "],
  ["i.e.,", "that is, "],
];

/** The text as the model wants it: plain letters and signs, and a point at the end. */
export function plainText(text: string, lang = "en"): string {
  let t = text.replaceAll("´", "'").replaceAll("‑", "-").normalize("NFKD");
  t = Array.from(t).filter((c) => c.codePointAt(0)! <= 0xffff && !/[\u2600-\u27bf]/.test(c)).join("");
  for (const [from, to] of INSTEAD) t = t.replaceAll(from, to);
  t = t.replace(/ ([,.!?;:'])/g, "$1").replace(/(["'])\1+/g, "$1").replace(/[ \t\n\v\f\r]+/g, " ").trim();
  if (t && !/[.!?;:,'")\]}>…。」』】〉》›»]$/.test(t)) t += ".";
  return `<${lang}>${t}</${lang}>`;
}

/** Long texts are said in parts, which end where a sentence ends if possible. */
const LONGEST = 300;
export function partsOf(text: string): string[] {
  const parts: string[] = [];
  for (let sentence of text.trim().split(/(?<=[.!?])\s+|\n\s*\n/)) {
    while (sentence.length > LONGEST) {
      const space = sentence.lastIndexOf(" ", LONGEST);
      const at = space > 0 ? space : LONGEST;
      parts.push(sentence.slice(0, at).trim());
      sentence = sentence.slice(at).trim();
    }
    const last = parts.at(-1);
    if (last !== undefined && last.length + sentence.length < LONGEST) parts[parts.length - 1] = `${last} ${sentence}`;
    else parts.push(sentence);
  }
  return parts.filter(Boolean);
}

/** Chance as the model was taught with: most numbers are near zero. */
function noise(length: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 2) {
    const size = Math.sqrt(-2 * Math.log(1 - Math.random()));
    const angle = 2 * Math.PI * Math.random();
    out[i] = size * Math.cos(angle);
    if (i + 1 < length) out[i + 1] = size * Math.sin(angle);
  }
  return out;
}

type Models = Record<"duration" | "text" | "step" | "sound", ort.InferenceSession>;

export class Speaker {
  readonly #m: Models;
  readonly #letters: Int32Array;
  /** Of each voice: how it sounds, and how fast it speaks. */
  readonly #voices: Array<{ sounds: ort.Tensor; speaks: ort.Tensor }>;
  readonly #rate: number;
  /** Samples for one step of the model's own time. */
  readonly #piece: number;
  readonly #depth: number;

  static async from(files: SpeakerFiles, read: ReadFile): Promise<Speaker> {
    // One after the other: the engine cannot do two things at once.
    const m = { duration: await load(read, files.durationPredictor), text: await load(read, files.textEncoder), step: await load(read, files.vectorEstimator), sound: await load(read, files.vocoder) };
    return new Speaker(m, await read(files.ttsJson), await read(files.unicodeIndexer), await read(files.voiceStyle));
  }

  private constructor(m: Models, settings: Uint8Array, letters: Uint8Array, voices: Uint8Array) {
    this.#m = m;
    const { ae, ttl } = JSON.parse(new TextDecoder().decode(settings)) as { ae: { sample_rate: number; base_chunk_size: number }; ttl: { latent_dim: number; chunk_compress_factor: number } };
    this.#rate = ae.sample_rate;
    this.#piece = ae.base_chunk_size * ttl.chunk_compress_factor;
    this.#depth = ttl.latent_dim * ttl.chunk_compress_factor;
    this.#letters = new Int32Array(letters.slice().buffer);
    const all = voices.slice().buffer;
    const [count, a, b, , c, d] = Array.from(new BigInt64Array(all, 0, 6), Number) as [number, number, number, number, number, number];
    const numbers = new Float32Array(all, 48);
    this.#voices = Array.from({ length: count }, (_, i) => ({
      sounds: floats(numbers.slice(i * a * b, (i + 1) * a * b), [1, a, b]),
      speaks: floats(numbers.slice(count * a * b + i * c * d, count * a * b + (i + 1) * c * d), [1, c, d]),
    }));
  }

  async say(text: string, { sid, speed, numSteps }: { sid: number; speed: number; numSteps: number }): Promise<Sound> {
    const voice = this.#voices[sid] ?? this.#voices[0]!;
    const said: Float32Array[] = [];
    for (const part of partsOf(text)) {
      if (said.length) said.push(new Float32Array(Math.floor(0.3 * this.#rate)));
      said.push(await this.#part(plainText(part), voice, speed, numSteps));
    }
    const samples = new Float32Array(said.reduce((n, s) => n + s.length, 0));
    let at = 0;
    for (const s of said) {
      samples.set(s, at);
      at += s.length;
    }
    return { samples, sampleRate: this.#rate };
  }

  async #part(text: string, voice: { sounds: ort.Tensor; speaks: ort.Tensor }, speed: number, steps: number): Promise<Float32Array> {
    const { duration, text: reads, step, sound } = this.#m;
    // A sign the model does not know is -1 in its own list.
    const ids = BigInt64Array.from(text.normalize("NFKD"), (c) => BigInt(this.#letters[c.charCodeAt(0)] ?? 0));
    const text_ids = new ort.Tensor("int64", ids, [1, ids.length]);
    const text_mask = ones(1, 1, ids.length);
    // Rounded like the original does, so that a sentence is as long to the sample.
    const f = Math.fround;
    const seconds = Math.max(f(0.1), f((first(await duration.run({ text_ids, style_dp: voice.speaks, text_mask }), duration).data as Float32Array)[0]! / f(speed)));
    const text_emb = first(await reads.run({ text_ids, style_ttl: voice.sounds, text_mask }), reads);
    const length = Math.max(1, Math.floor(f(seconds * this.#rate)));
    const pieces = Math.ceil(length / this.#piece);
    const dims = [1, this.#depth, pieces];
    const latent_mask = ones(1, 1, pieces);
    const total_step = floats(Float32Array.of(steps), [1]);
    let latent: ort.Tensor = floats(noise(this.#depth * pieces), dims);
    for (let i = 0; i < steps; i++) latent = first(await step.run({ noisy_latent: latent, text_emb, style_ttl: voice.sounds, latent_mask, text_mask, current_step: floats(Float32Array.of(i), [1]), total_step }), step);
    return (first(await sound.run({ latent }), sound).data as Float32Array).slice(0, length);
  }
}

// ---------------------------------------------------------------------------
// Understanding: Moonshine

const [BEGIN, END] = [1, 2];
/** Samples in one step of the model's own time. */
const FRAME = 384;

export class Listener {
  readonly #hears: ort.InferenceSession;
  readonly #writes: ort.InferenceSession;
  readonly #words: Uint8Array[] = [];

  static async from(files: { encoder: string; mergedDecoder: string; tokens: string }, read: ReadFile): Promise<Listener> {
    return new Listener(await load(read, files.encoder), await load(read, files.mergedDecoder), new TextDecoder().decode(await read(files.tokens)));
  }

  private constructor(hears: ort.InferenceSession, writes: ort.InferenceSession, words: string) {
    this.#hears = hears;
    this.#writes = writes;
    for (const line of words.split("\n")) {
      const [word, id] = line.trim().split(/\s+/);
      if (word && id) this.#words[Number(id)] = Uint8Array.from(atob(word), (c) => c.charCodeAt(0));
    }
  }

  async write({ samples, sampleRate }: Sound): Promise<string> {
    if (sampleRate !== 16_000) throw new Error("that recording cannot be read");
    // In silence, the model would hear words that nobody said.
    if (samples.every((x) => Math.abs(x) <= 1e-6)) return "";
    const [audio, audioMask] = this.#hears.inputNames;
    const dims = [1, samples.length];
    const heard = first(await this.#hears.run({ [audio!]: floats(samples, dims), ...(audioMask && { [audioMask]: new ort.Tensor("int64", new BigInt64Array(samples.length).fill(1n), dims) }) }), this.#hears);

    const names = this.#writes.inputNames;
    const kept = names.filter((n) => n.includes("key_values"));
    const mask = names.find((n) => n.includes("encoder_attention_mask"));
    const [id, sound] = names.filter((n) => n !== mask);
    const again = names.at(-1)!;
    const about = this.#writes.inputMetadata.find((m) => m.name === kept[0]);
    if (!about?.isTensor) throw new Error("the free voices are damaged");
    const [, heads, , width] = about.shape as number[];
    // What it remembers of the words so far: four of each layer, the last two of them about the sound, which stays.
    const memory = new Map<string, ort.Tensor>(kept.map((n) => [n, floats(new Float32Array(0), [1, heads!, 0, width!])]));
    const frames = heard.dims[1]!;
    const always = { [sound!]: heard, ...(mask && { [mask]: new ort.Tensor("int64", new BigInt64Array(frames * FRAME).fill(1n), [1, frames * FRAME]) }) };
    const most = Math.floor(((frames * FRAME) / 16_000) * 6);
    const text: Uint8Array[] = [];
    let word = BEGIN;
    for (let i = 0; i < most; i++) {
      const later = i > 0;
      const out = await this.#writes.run({ ...always, ...Object.fromEntries(memory), [id!]: new ort.Tensor("int64", BigInt64Array.of(BigInt(word)), [1, 1]), [again]: new ort.Tensor("bool", [later], [1]) });
      const [chances, ...next] = this.#writes.outputNames.map((n) => out[n] as ort.Tensor);
      kept.forEach((n, k) => void ((!later || k % 4 < 2) && memory.set(n, next[k]!)));
      const all = chances!.data as Float32Array;
      word = 0;
      for (let w = 1; w < all.length; w++) if (all[w]! > all[word]!) word = w;
      if (word === END) break;
      text.push(this.#words[word] ?? new Uint8Array());
    }
    return new TextDecoder().decode(await new Blob(text as Uint8Array<ArrayBuffer>[]).arrayBuffer()).replaceAll("▁", " ");
  }
}
