import type { FromVoices, ToVoices, Work } from "../voices.ts";
import { inUse, onClosed, type Page } from "../pages.ts";
import type { Sound } from "../models.ts";
import { blobOf } from "./fs.ts";

/**
 * `sherpa-onnx-node` in a browser: the same voices (`../models.ts`). They run in a
 * worker of their own (`../voices.ts`), so that nothing waits while somebody
 * speaks. A page has to start it.
 */

/** As long as `FreeVoices` keeps them. */
const IDLE_MS = 5 * 60_000;
const START_MS = 30_000;

let at: { page: Page; port: Promise<MessagePort>; fail(e: Error): void } | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let count = 0;

function start(): Promise<MessagePort> {
  if (at) return at.port;
  const page = inUse();
  if (!page) return Promise.reject(new Error("no page is open"));
  let fail = (_: Error): void => {};
  const port = new Promise<MessagePort>((done, failed) => {
    const late = setTimeout(() => failed(new Error("the free voices did not start. Try again")), START_MS);
    fail = (e) => (clearTimeout(late), failed(e));
    page.voices = (p) => {
      clearTimeout(late);
      done(p);
    };
    page.tell({ voices: "start" });
  });
  port.catch(() => stop());
  at = { page, port, fail };
  return port;
}

const broken = new Set<(e: Error) => void>();
function stop(): void {
  const { page, fail } = at ?? {};
  at = null;
  page?.tell({ voices: "stop" });
  const e = new Error("the page with the voices was closed. Try again");
  fail?.(e);
  for (const tell of broken) tell(e);
}
onClosed((page) => void (at?.page === page && stop()));

/** Every file a model needs, by the path in its settings. */
function filesOf(config: object): Array<[string, Blob]> {
  return Object.values(config).flatMap((v): Array<[string, Blob]> => (typeof v === "string" && v.startsWith("/") ? [[v, blobOf(v)]] : v && typeof v === "object" ? filesOf(v as object) : []));
}

async function work<T>(what: Work): Promise<T> {
  clearTimeout(idle);
  const port = await start();
  const id = ++count;
  return new Promise<T>((done, failed) => {
    const over = () => {
      port.removeEventListener("message", heard);
      broken.delete(fail);
      clearTimeout(idle);
      idle = setTimeout(stop, IDLE_MS);
    };
    const fail = (e: Error) => (over(), failed(e));
    const heard = ({ data }: MessageEvent<FromVoices>) => {
      if (data.id !== id) return;
      if ("problem" in data) return fail(new Error(data.problem));
      over();
      done(data.result as T);
    };
    broken.add(fail);
    port.addEventListener("message", heard);
    port.start();
    port.postMessage({ id, files: filesOf(what.config), ...what } satisfies ToVoices);
  });
}

type Speaks = Extract<Work, { kind: "speak" }>;
type Hears = Extract<Work, { kind: "hear" }>;

export default {
  OfflineTts: {
    async createAsync(config: Speaks["config"]) {
      await work({ kind: "speak", config });
      return { generateAsync: (request: NonNullable<Speaks["request"]>) => work<Sound>({ kind: "speak", config, request }) };
    },
  },
  OfflineRecognizer: {
    async createAsync(config: Hears["config"]) {
      await work({ kind: "hear", config });
      return {
        createStream() {
          const stream = { sound: null as Sound | null, acceptWaveform: (sound: Sound) => void (stream.sound = sound) };
          return stream;
        },
        decodeAsync: ({ sound }: { sound: Sound | null }) => work<{ text: string }>({ kind: "hear", config, request: sound! }),
      };
    },
  },
};
