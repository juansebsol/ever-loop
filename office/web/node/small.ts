import { parseEnv as read } from "./env.ts";

/** The small rest of Node: `node:os`, `node:url`, `node:util`, `node:timers/promises`, `node:readline`. */

export const cpus = () => Array.from({ length: navigator.hardwareConcurrency ?? 2 }, () => ({}));
export const homedir = () => "/home";
export const tmpdir = () => "/tmp";

export const fileURLToPath = (url: string | URL): string => decodeURIComponent(new URL(url).pathname);

export const parseEnv = read;
export const stripVTControlCharacters = (text: string): string => text.replace(/[\u001b\u009b][[\]()#;?]*(?:(?:(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007|(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~])/g, "");
/** Colors are for a terminal. */
export const styleText = (_style: unknown, text: string): string => text;

export function isDeepStrictEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [Object.keys(a), Object.keys(b)];
  return x.length === y.length && x.every((k) => Object.hasOwn(b, k) && isDeepStrictEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export const setTimeout = (ms: number, value?: unknown, o?: { signal?: AbortSignal }): Promise<unknown> =>
  new Promise((done, failed) => {
    if (o?.signal?.aborted) return failed(o.signal.reason);
    const timer = globalThis.setTimeout(() => done(value), ms);
    o?.signal?.addEventListener("abort", () => (clearTimeout(timer), failed(o.signal!.reason)), { once: true });
  });

/** Only for a terminal, and there is none. */
export const createInterface = (): never => {
  throw new Error("there is no terminal here");
};
export const emitKeypressEvents = createInterface;
