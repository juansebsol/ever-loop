import { env } from "onnxruntime-web/wasm";
import { Listener, Speaker, type Sound, type SpeakerFiles } from "./models.ts";

/** The free voices of the phone, in a worker of their own. `node/sherpa.ts` is the other end. */

interface Speak {
  kind: "speak";
  /** As for `sherpa-onnx-node`. */
  config: { model: { supertonic: SpeakerFiles; numThreads: number } };
  /** Missing: only get ready. */
  request?: { text: string; generationConfig: { sid: number; speed: number; numSteps: number } };
}
interface Hear {
  kind: "hear";
  config: { modelConfig: { moonshine: { encoder: string; mergedDecoder: string }; tokens: string; numThreads: number } };
  request?: Sound;
}
export type Work = Speak | Hear;
export type ToVoices = Work & { id: number; files: Array<[string, Blob]> };
export type FromVoices = { id: number; result: unknown } | { id: number; problem: string };

env.wasm.wasmPaths = { mjs: `${location.origin}/ort.js`, wasm: `${location.origin}/ort.wasm` };
env.logLevel = "error";

const made = new Map<string, Promise<Speaker | Listener>>();
function model<T extends Speaker | Listener>(kind: Work["kind"], threads: number, make: () => Promise<T>): Promise<T> {
  env.wasm.numThreads = threads; // counts from the first model on
  if (!made.has(kind)) made.set(kind, make().catch((e: unknown) => (made.delete(kind), Promise.reject(e))));
  return made.get(kind) as Promise<T>;
}

async function answer(w: ToVoices): Promise<unknown> {
  const read = async (path: string) => {
    const file = w.files.find(([p]) => p === path);
    if (!file) throw new Error("the free voices are damaged. Get them again");
    return new Uint8Array(await file[1].arrayBuffer());
  };
  if (w.kind === "speak") {
    const speaker = await model("speak", w.config.model.numThreads, () => Speaker.from(w.config.model.supertonic, read));
    return w.request ? speaker.say(w.request.text, w.request.generationConfig) : null;
  }
  const { moonshine, tokens, numThreads } = w.config.modelConfig;
  const listener = await model("hear", numThreads, () => Listener.from({ ...moonshine, tokens }, read));
  return w.request ? { text: await listener.write(w.request) } : null;
}

let last: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent) => {
  const port = e.ports[0]!;
  port.onmessage = ({ data }: MessageEvent<ToVoices>) => {
    last = last.then(async () => {
      try {
        port.postMessage({ id: data.id, result: await answer(data) } satisfies FromVoices);
      } catch (e) {
        port.postMessage({ id: data.id, problem: e instanceof Error ? e.message : String(e) } satisfies FromVoices);
      }
    });
  };
};
