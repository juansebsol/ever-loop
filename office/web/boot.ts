import { type FromPage, type ToPage } from "./pages.ts";
import type { Asked } from "./node/http.ts";
import { ask } from "./way.ts";

/**
 * The first thing each page of the website does: start the office in its
 * worker, or find the one another tab has started, and send what the page asks
 * for there. The page itself is the same as on a computer.
 */

declare const BUILT: number;

/** Tabs share one office. Where a browser has no shared workers, there is one tab. */
function start(): MessagePort {
  if ("SharedWorker" in window) return new SharedWorker("/office.js", "everloop").port;
  const { port1, port2 } = new MessageChannel();
  new Worker("/office.js", { name: "everloop" }).postMessage("page", [port2]);
  return port1;
}

/** Once for each tab: load the page again. */
function again(why: string): boolean {
  if (sessionStorage.getItem("everloop again") === why) return false;
  sessionStorage.setItem("everloop again", why);
  location.reload();
  return true;
}

let voices: Worker | null = null;
let tell: (m: FromPage, ports?: Transferable[]) => void = () => {};

function told(m: ToPage): void {
  if ("open" in m) show(m.open);
  else if ("reload" in m) location.reload();
  else if ("voices" in m) {
    voices?.terminate();
    voices = null;
    if (m.voices === "stop") return;
    const { port1, port2 } = new MessageChannel();
    voices = new Worker("/voices.js", { name: "voices" });
    voices.postMessage("office", [port1]);
    tell({ voices: port2 }, [port2]);
  }
}

/** Resolves once the office has said hello. */
async function connect(): Promise<void> {
  // Whoever waits for this lock knows when the page is gone, whatever happened to it.
  const page = crypto.randomUUID();
  await new Promise<void>((held) => void navigator.locks.request(page, () => (held(), new Promise(() => {}))));
  for (;;) {
    const port = start();
    const built = await new Promise<number>((done, failed) => {
      const late = setTimeout(() => failed(new Error("The office did not start in this browser. Load the page again")), 20_000);
      port.onmessage = ({ data }: MessageEvent<ToPage>) => {
        if (!("built" in data)) return told(data);
        clearTimeout(late);
        done(data.built);
      };
      port.postMessage({ page } satisfies FromPage);
    });
    if (built >= BUILT) {
      tell = (m, ports = []) => port.postMessage(m, ports);
      if (built > BUILT) again(`page of ${BUILT}`); // this page came out of a cache
      return;
    }
    // An older one, which another tab still has open: it saves everything and closes, and those tabs load again.
    await new Promise<void>((left) => {
      port.onmessage = ({ data }: MessageEvent<ToPage>) => void ("left" in data && left());
      port.postMessage({ leave: true } satisfies FromPage);
    });
  }
}

/** Pictures, videos and links go through a service worker. */
async function addresses(): Promise<void> {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  const give = () =>
    new Promise<void>((taken) => {
      const { port1, port2 } = new MessageChannel();
      tell({ serve: port1 }, [port1]);
      workers.addEventListener("message", function here({ data }) {
        if (data !== "taken") return;
        workers.removeEventListener("message", here);
        taken();
      });
      workers.controller?.postMessage("way", [port2]);
    });
  const registration = await workers.register("/sw.js", { updateViaCache: "none" });
  const controlled = new Promise<void>((done) => (workers.controller ? done() : workers.addEventListener("controllerchange", () => done(), { once: true })));
  if (!workers.controller) {
    const { active } = registration;
    active?.postMessage("claim");
    // After loading a page with the shift key, browsers keep the service worker out until the next time.
    if (active) setTimeout(() => void (workers.controller || again("without a service worker")), 1_500);
  }
  await controlled;
  await give();
  workers.addEventListener("message", ({ data }) => void (data === "way?" && give()));
  workers.addEventListener("controllerchange", () => void give());
}

const soon = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const ready = (async () => {
  if (!navigator.locks || !window.indexedDB) throw new Error("This browser is too old for EverLoop. Try the newest Chrome, Edge, Firefox or Safari");
  await connect();
  await Promise.race([addresses().catch((e) => console.error(e)), soon(6_000)]);
})();
ready.catch(() => {}); // every request says why

const plain = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.origin !== location.origin || !/^\/(api|files)\//.test(url.pathname)) return plain(input, init);
  const request = new Request(url, { ...(input instanceof Request ? input : {}), ...init, signal: null });
  const asked: Asked = { method: request.method, url: url.pathname + url.search, headers: Object.fromEntries(request.headers), body: request.method === "GET" ? null : await bodyOf(request, init) };
  const say = (error: string) => new Response(JSON.stringify({ error }), { status: 503, headers: { "content-type": "application/json" } });
  try {
    await ready;
  } catch (e) {
    return say((e as Error).message);
  }
  if (asked.method === "POST") void navigator.storage?.persist?.().catch(() => {}); // what the owner makes here should not be thrown away
  try {
    return await ask((what, port) => tell({ ask: what }, [port]), asked, init?.signal);
  } catch (e) {
    if ((e as Error).name === "AbortError" || init?.signal?.aborted) throw e;
    return say("The office does not answer. Load the page again");
  }
};

/** A file as it is: a film does not have to be read for it. */
const bodyOf = async (request: Request, init?: RequestInit): Promise<Blob> => (init?.body instanceof Blob ? init.body : request.blob());

// Only a click in the office may open the sign-in at Google (see `../server/http.ts`).
addEventListener("click", (e) => void ((e.target as Element | null)?.closest?.('a[href^="/api/google"]') && tell({ clicked: true })), true);
// A page out of the browser's memory has lost its office.
addEventListener("pageshow", (e) => void (e.persisted && location.reload()));

/** Open a folder, a file or a website in a new tab, like the computer opens a window. */
function show(url: string): void {
  const tab = window.open(url, "_blank");
  if (tab) {
    if (!url.startsWith("/")) tab.opener = null;
    return;
  }
  // The browser only allows it right after a click. Then the click comes now.
  document.querySelector("#everloop-open")?.remove();
  const a = Object.assign(document.createElement("a"), { id: "everloop-open", href: url, target: "_blank", rel: "noopener", textContent: "It is ready. Open it" });
  a.style.cssText = "position:fixed;left:50%;bottom:104px;translate:-50% 0;z-index:1000;padding:12px 20px;border-radius:12px;background:#191e26;color:#fff;font-weight:560;text-decoration:none;box-shadow:0 12px 32px rgb(0 0 0/.28)";
  a.onclick = () => a.remove();
  setTimeout(() => a.remove(), 20_000);
  document.body.append(a);
}
