import { Buffer } from "./buffer.ts";

/** What code for Node expects to be there. This comes before everything else. */

/** Where EverLoop is on the browser's disk. */
export const ROOT = "/ever-loop";

const nothing = () => {};
const terminal = { isTTY: false, columns: 110, write: () => true, on: nothing, once: nothing, off: nothing };
const process = {
  // EverLoop asks for it where Google has to know the address (`src/site.ts`).
  env: { EVERLOOP_SITE: location.origin } as Record<string, string | undefined>,
  argv: ["node", "everloop"],
  platform: "linux",
  versions: { node: "24.0.0" },
  version: "v24.0.0",
  execArgv: [],
  cwd: () => ROOT,
  exit: nothing,
  on: nothing,
  once: nothing,
  off: nothing,
  emitWarning: nothing,
  nextTick: (run: (...a: unknown[]) => void, ...a: unknown[]) => queueMicrotask(() => run(...a)),
  stdin: terminal,
  stdout: terminal,
  stderr: terminal,
};

Object.assign(globalThis, { Buffer, process, global: globalThis });
// Timers of Node know unref(). Those of a browser are numbers, and nothing waits for them anyway.
Object.defineProperty(Number.prototype, "unref", { value(this: number) { return Number(this); }, configurable: true });

// ---------------------------------------------------------------------------
// The way out

const ANTHROPIC = "https://api.anthropic.com";
/** Anthropic answers web pages itself for these. For everything else it does not, and the website passes it on. */
const DIRECT = /^\/v1\/(messages|models)(\/|$)/;

const plain = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, init) => {
  const asked = input instanceof Request ? input : null;
  let url = new URL(asked?.url ?? String(input), location.origin);
  const headers = new Headers(init?.headers ?? asked?.headers);
  headers.delete("user-agent"); // the browser has its own
  if (url.origin === ANTHROPIC) {
    // Anthropic's own switch for calls from a page, where whoever sits there uses their own key.
    headers.set("anthropic-dangerous-direct-browser-access", "true");
    if (!DIRECT.test(url.pathname)) url = new URL(`/anthropic${url.pathname}${url.search}`, location.origin);
  }
  // Like Node: nothing comes from an earlier answer, no cookies, and nobody learns which page it was.
  return plain(asked ? new Request(url, asked) : url, { ...init, headers, credentials: "omit", referrerPolicy: "no-referrer", ...(url.origin === location.origin && !url.pathname.startsWith("/anthropic") ? {} : { cache: "no-store" }) });
};
