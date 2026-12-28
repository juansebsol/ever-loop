import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Paths } from "../../../src/paths.ts";
import type { VoicesInfo } from "../types.ts";
import type { OwnVoice } from "../../../src/elevenlabs.ts";

/**
 * Voices that cost nothing and work on any computer: they run right here, in
 * the office's own server, so the browser does not matter either. Speaking is
 * done by Supertonic 3, listening by Moonshine. Both are downloaded once, when
 * the owner asks for it, always the same version, and checked before use.
 */

interface Model {
  folder: string;
  from: string;
  /** Name, size in bytes, SHA-256. */
  files: ReadonlyArray<readonly [string, number, string]>;
}

const HUB = "https://huggingface.co";

const SPEAKS: Model = {
  folder: "supertonic-3",
  from: `${HUB}/csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11/resolve/cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4`,
  files: [
    ["duration_predictor.int8.onnx", 3_700_147, "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db"],
    ["text_encoder.int8.onnx", 36_416_150, "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff"],
    ["vector_estimator.int8.onnx", 78_400_833, "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd"],
    ["vocoder.int8.onnx", 25_991_073, "e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152"],
    ["tts.json", 8_253, "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09"],
    ["unicode_indexer.bin", 262_144, "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30"],
    ["voice.bin", 517_168, "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8"],
  ],
};

const HEARS: Model = {
  folder: "moonshine-base-en",
  from: `${HUB}/csukuangfj2/sherpa-onnx-moonshine-base-en-quantized-2026-02-27/resolve/8f4d6c58c03d40bcea40043bb7120a878f2bbef6`,
  files: [
    ["encoder_model.ort", 31_326_816, "7c66495948d0d08ec1af454cd4b5514862ae6511e94712a60e6d83eaec8dc8cf"],
    ["decoder_model_merged.ort", 109_424_400, "d9d7b333af34bc552580576ddcf248a1c6c839e0d3b43b09afb9376ed009899d"],
    ["tokens.txt", 549_350, "2870d843e14c1e187bf1913a521562a63b53933814bd7f2145120468f494a049"],
  ],
};

const ALL = [SPEAKS, HEARS].flatMap((m) => m.files.map(([name, size, sha]) => ({ m, name, size, sha })));
const SIZE = ALL.reduce((n, f) => n + f.size, 0);
const MB = 1e6;

/** Of the ten voices, the first five are higher. */
export const FREE_VOICES: OwnVoice[] = Array.from({ length: 10 }, (_, i) => ({ id: String(i), name: `Voice ${i + 1}`, about: i < 5 ? "higher" : "deeper", sounds: i < 5 ? "higher" : "deeper" }));

/** The part of `sherpa-onnx-node` that is used here. The package has no types of its own. */
interface Sound {
  samples: Float32Array;
  sampleRate: number;
}
interface Engine {
  OfflineTts: { createAsync(config: object): Promise<{ generateAsync(request: object): Promise<Sound> }> };
  OfflineRecognizer: { createAsync(config: object): Promise<{ createStream(): { acceptWaveform(sound: Sound): void }; decodeAsync(stream: object): Promise<{ text: string }> }> };
}

/** Without a call for this long, the voices leave the memory (about half a gigabyte). */
const IDLE_MS = 5 * 60_000;
const SAMPLE_RATE = 16_000;
/** A tenth of a second. The listener cannot do anything with less. */
const SHORTEST = 1600;

export class FreeVoices {
  readonly #dir: string;
  readonly #fetch: typeof fetch;
  #loading: Promise<void> | null = null;
  #done = 0;
  #problem: string | null = null;
  #speaks: ReturnType<Engine["OfflineTts"]["createAsync"]> | null = null;
  #hears: ReturnType<Engine["OfflineRecognizer"]["createAsync"]> | null = null;
  #idle: ReturnType<typeof setTimeout> | undefined;

  constructor(paths: Paths, fetcher: typeof fetch = fetch) {
    this.#dir = join(paths.state, "voices");
    this.#fetch = fetcher;
  }

  #at(m: Model, name: string): string {
    return join(this.#dir, m.folder, name);
  }

  /** A file only gets its name once it was checked. */
  #has(f: (typeof ALL)[number]): boolean {
    const file = this.#at(f.m, f.name);
    return existsSync(file) && statSync(file).size === f.size;
  }

  get ready(): boolean {
    return !this.#loading && ALL.every((f) => this.#has(f));
  }

  info(): VoicesInfo["free"] {
    const there = ALL.filter((f) => this.#has(f)).reduce((n, f) => n + f.size, 0);
    return { state: this.#loading ? "loading" : this.ready ? "ready" : "missing", size: Math.round(SIZE / MB), done: Math.round((this.#loading ? this.#done : there) / MB), problem: this.#problem };
  }

  /** Starts it, and returns at once. What was loaded before is kept. */
  download(): void {
    if (this.#loading || this.ready) return;
    this.#problem = null;
    this.#loading = this.#download()
      .catch((e: unknown) => {
        this.#problem = `The voices could not be downloaded: ${e instanceof Error ? e.message : String(e)}`;
      })
      .finally(() => (this.#loading = null));
  }

  async #download(): Promise<void> {
    await engine(); // before 290 MB are loaded for nothing
    this.#done = 0;
    for (const f of ALL) {
      if (this.#has(f)) {
        this.#done += f.size;
        continue;
      }
      const file = this.#at(f.m, f.name);
      mkdirSync(join(file, ".."), { recursive: true });
      const before = this.#done;
      const r = await this.#fetch(`${f.m.from}/${f.name}`);
      if (!r.ok || !r.body) throw new Error(`Hugging Face answered with ${r.status}`);
      const hash = createHash("sha256");
      const check = new Transform({
        transform: (chunk: Buffer, _, next) => {
          hash.update(chunk);
          this.#done += chunk.length;
          // Never more than expected, whatever is sent.
          next(this.#done - before > f.size ? new Error(`${f.name} is not the file that was expected`) : null, chunk);
        },
      });
      try {
        await pipeline(Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]), check, createWriteStream(`${file}.part`));
        if (hash.digest("hex") !== f.sha) throw new Error(`${f.name} is not the file that was expected`);
        renameSync(`${file}.part`, file);
      } catch (e) {
        rmSync(`${file}.part`, { force: true });
        throw e;
      }
    }
  }

  /** Load them into memory, so that the first sentence of a call comes sooner. */
  async warm(): Promise<void> {
    await Promise.all([this.#speaker(), this.#listener()]);
  }

  #speaker() {
    this.#stay();
    const at = (name: string) => this.#at(SPEAKS, name);
    this.#speaks ??= engine()
      .then((e) =>
        e.OfflineTts.createAsync({
          model: {
            supertonic: {
              durationPredictor: at("duration_predictor.int8.onnx"),
              textEncoder: at("text_encoder.int8.onnx"),
              vectorEstimator: at("vector_estimator.int8.onnx"),
              vocoder: at("vocoder.int8.onnx"),
              ttsJson: at("tts.json"),
              unicodeIndexer: at("unicode_indexer.bin"),
              voiceStyle: at("voice.bin"),
            },
            numThreads: THREADS,
            provider: "cpu",
          },
          maxNumSentences: 1,
        }),
      )
      .catch((e: unknown) => ((this.#speaks = null), Promise.reject(e)));
    return this.#speaks;
  }

  #listener() {
    this.#stay();
    const at = (name: string) => this.#at(HEARS, name);
    this.#hears ??= engine()
      .then((e) =>
        e.OfflineRecognizer.createAsync({
          featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
          modelConfig: { moonshine: { encoder: at("encoder_model.ort"), mergedDecoder: at("decoder_model_merged.ort") }, tokens: at("tokens.txt"), numThreads: THREADS, provider: "cpu", debug: 0 },
        }),
      )
      .catch((e: unknown) => ((this.#hears = null), Promise.reject(e)));
    return this.#hears;
  }

  #stay(): void {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => (this.#speaks = this.#hears = null), IDLE_MS).unref();
  }

  async speak(voice: string, text: string): Promise<{ type: string; audio: Buffer }> {
    const sid = FREE_VOICES.some((v) => v.id === voice) ? Number(voice) : 0;
    const sound = await (await this.#speaker()).generateAsync({ text, generationConfig: { sid, speed: 1.05, numSteps: 8, extra: { lang: "en" } } });
    return { type: "audio/wav", audio: wavOf(sound) };
  }

  async hear(wav: Buffer): Promise<string> {
    const samples = samplesOf(wav);
    if (samples.length < SHORTEST) return "";
    const listener = await this.#listener();
    const stream = listener.createStream();
    stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE });
    return (await listener.decodeAsync(stream)).text.trim();
  }
}

/** Half of the processors, so that the rest of the computer stays quick. */
const THREADS = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)));

async function engine(): Promise<Engine> {
  try {
    const m = (await import("sherpa-onnx-node" as string)) as { default: Engine };
    return m.default;
  } catch {
    throw new Error("a part for the free voices is missing. Stop the office, run npm --prefix office install, and start it again");
  }
}

export function wavOf({ samples, sampleRate }: Sound): Buffer {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), 44 + i * 2);
  return b;
}

/** What the office's own page records: one channel, 16 bits, 16 kHz, with the usual 44 bytes before it. */
export function samplesOf(wav: Buffer): Float32Array {
  if (wav.length < 46 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== SAMPLE_RATE || wav.readUInt16LE(34) !== 16) throw new Error("that recording cannot be read");
  return Float32Array.from({ length: (wav.length - 44) >> 1 }, (_, i) => wav.readInt16LE(44 + i * 2) / 32768);
}
