import "./node/globals.ts";
import type { RequestListener } from "node:http";
import { createClient } from "../../src/anthropic/client.ts";
import { loadEnvFile } from "../../src/env.ts";
import { paths } from "../../src/paths.ts";
import { settle } from "../../src/setup.ts";
import { handler } from "../server/http.ts";
import { Office } from "../server/office.ts";
import { browser } from "./browser.ts";
import { folder, isOurs } from "./folder.ts";
import { keep, put, save, type Keeper, type Kept } from "./node/fs.ts";
import { ROOT } from "./node/globals.ts";
import { landed, serve, type Asked, type Sink } from "./node/http.ts";
import { onClosed, openPlace, pageClosed, pages, used, type FromPage, type Page, type ToPage } from "./pages.ts";
import type { Asking, Told } from "./way.ts";

/**
 * The office's server, in the visitor's own browser. It is a shared worker, so
 * that several tabs see the same office, as on a computer. The rest is the
 * code of `../server.ts`: the same office, the same handler.
 */

declare const BUILT: number;

/** The address the handler expects. It only answers its own page, and only pages of this website reach the worker. */
const PORT = 4310;
const HOST = `localhost:${PORT}`;

const boot = (async (): Promise<RequestListener> => {
  await alone();
  const [, db] = await Promise.all([bring(), database()]);
  await keep(db, isOurs);
  const p = paths(ROOT);
  loadEnvFile(p.root);
  settle(p);
  await save();
  const office = new Office({ client: createClient(), paths: p, openPath: openPlace, ...browser.office?.(p) });
  await browser.ready?.(p, office);
  const answer = handler({ office, port: () => PORT, page: (req, res) => void folder(req, res) });
  return answer;
})();
boot.catch(() => {}); // every request says why

/** Two offices would write over each other. It is given back when the worker ends. */
let release = (): void => {};
function alone(): Promise<void> {
  const soon = AbortSignal.timeout(15_000);
  return new Promise((done, failed) => {
    navigator.locks
      .request("everloop", { signal: soon }, () => (done(), new Promise<void>((r) => (release = r))))
      .catch(() => failed(new Error("It is open in another tab already. Close one of them, and load this page again")));
  });
}

/** What comes with the app: instructions, skills, the starting settings. */
async function bring(): Promise<void> {
  const r = await fetch("/office.bin");
  if (!r.ok || !r.body) throw new Error("a part of it could not be loaded. Check your connection, and load the page again");
  const all = await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const start = 4 + new DataView(all).getUint32(0, true);
  let at = start;
  for (const [path, size] of JSON.parse(new TextDecoder().decode(new Uint8Array(all, 4, start - 4))) as Array<[string, number]>) {
    put(`${ROOT}/${path}`, new Uint8Array(all, at, size));
    at += size;
  }
}

/** The browser's database: one entry for each file and folder. */
async function database(): Promise<Keeper> {
  const answer = <T>(r: IDBRequest<T>) => new Promise<T>((done, failed) => ((r.onsuccess = () => done(r.result)), (r.onerror = () => failed(r.error))));
  const asked = indexedDB.open("everloop", 1);
  asked.onupgradeneeded = () => void asked.result.createObjectStore("files");
  const db = await answer(asked).catch(() => Promise.reject(new Error("this browser keeps nothing for websites. Allow it for this one, or use a window that is not private")));
  const write = (changes: Array<[string, Kept | null]>) =>
    new Promise<void>((done, failed) => {
      const t = db.transaction("files", "readwrite", { durability: "strict" });
      t.oncomplete = () => done();
      t.onabort = () => failed(new Error(t.error?.name === "QuotaExceededError" ? "The browser has no room left for this. Free some space on this computer, and try again" : `The browser did not save this (${t.error?.message ?? "no reason given"})`));
      for (const [path, kept] of changes) {
        if (kept) t.objectStore("files").put(kept, path);
        else t.objectStore("files").delete(path);
      }
    });
  // A private window of Safari keeps plain bytes, but no Blob.
  const blobs = await write([["", { data: new Blob(["?"]), at: 0, mode: 0 }], ["", null]]).then(() => true, () => false);
  return {
    async load() {
      const files = db.transaction("files").objectStore("files");
      const [names, all] = await Promise.all([answer(files.getAllKeys()), answer(files.getAll())]);
      return names.map((name, i) => [String(name), all[i] as Kept]);
    },
    store: write,
    blobs,
  };
}

// ---------------------------------------------------------------------------
// Requests

const sentence = (e: unknown) => {
  const text = e instanceof Error ? e.message : String(e);
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const utf8 = (text: string) => new TextEncoder().encode(text);

/** When somebody last clicked on a link to Google. Links in other websites do not count. */
let clicked = 0;
const CLICK_MS = 15_000;

async function answer(asked: Asked, port: MessagePort): Promise<void> {
  const tell = (m: Told, take: Transferable[] = []) => port.postMessage(m, take);
  let wanted = 0;
  let more = (): void => {};
  let over = false;
  let stop = (): void => {};
  port.onmessage = ({ data }: MessageEvent<Asking>) => {
    if (data === "more") wanted++;
    else {
      over = true;
      stop();
    }
    more();
  };
  tell({ got: true });
  const say = (status: number, error: string) => {
    tell({ status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    tell({ chunk: utf8(JSON.stringify({ error })) });
    tell({ end: true });
  };
  let listener: RequestListener;
  try {
    listener = await boot;
  } catch (e) {
    return say(503, `The office did not open. ${sentence(e)}`);
  }
  if (over) return;
  const { pathname } = new URL(asked.url, location.origin);
  if (pathname === "/google") {
    const back = await landed(asked);
    await save().catch(() => {});
    tell({ status: back?.status ?? 404, headers: back?.headers ?? { "content-type": "text/plain" } });
    tell({ chunk: new Uint8Array(back?.body ?? utf8("Go back to EverLoop, and sign in from there.")) });
    return tell({ end: true });
  }
  // The page and the service worker pass on nothing but what this website asks, so it is always the office itself.
  // Only a link could come from elsewhere, and one of them does something.
  const own = pathname !== "/api/google" || Date.now() - clicked < CLICK_MS;
  const headers = { ...asked.headers, host: HOST, origin: `http://${HOST}`, "sec-fetch-site": own ? "same-origin" : "cross-site" };
  let failed = false;
  const sink: Sink = {
    async head(status, headers) {
      // What was done is only said once it is safe.
      if (asked.method !== "GET") {
        try {
          await save();
        } catch (e) {
          failed = true;
          return say(507, sentence(e));
        }
      }
      tell({ status, headers });
    },
    async chunk(bytes) {
      if (failed) return;
      const copy = new Uint8Array(bytes);
      tell({ chunk: copy }, [copy.buffer]);
      while (!wanted && !over) await new Promise<void>((r) => (more = r));
      wanted--;
    },
    async end() {
      if (failed) return;
      if (asked.method !== "GET") await save().catch(() => {}); // it is tried again with the next change
      tell({ end: true });
    },
    broken: () => void (failed || over || tell({ broken: true })),
  };
  stop = serve(listener, { ...asked, headers }, sink);
}

// ---------------------------------------------------------------------------
// Pages

function connect(port: MessagePort): void {
  const page: Page = { tell: (m: ToPage) => port.postMessage(m) };
  port.onmessage = ({ data, ports }: MessageEvent<FromPage>) => {
    if ("ask" in data) {
      if (data.ask.method === "POST") used(page);
      void answer(data.ask, ports[0]!);
    } else if ("serve" in data) data.serve.onmessage = (m: MessageEvent<Asked>) => void answer(m.data, m.ports[0]!);
    else if ("voices" in data) page.voices?.(data.voices);
    else if ("clicked" in data) clicked = Date.now();
    else if ("page" in data) {
      pages.add(page);
      void navigator.locks.request(data.page, () => pageClosed(page));
      page.tell({ built: BUILT });
    } else void leave(page);
  };
}

/** A newer version takes over. */
async function leave(to: Page): Promise<void> {
  await boot.catch(() => {});
  await save().catch(() => {});
  release();
  to.tell({ left: true });
  for (const page of pages) if (page !== to) page.tell({ reload: true });
  self.close();
}

if ("SharedWorkerGlobalScope" in self) (self as unknown as { onconnect: (e: MessageEvent) => void }).onconnect = (e) => connect(e.ports[0]!);
else {
  self.onmessage = (e: MessageEvent) => connect(e.ports[0]!);
  // Without tabs, nobody waits for anything any more.
  onClosed(() => void (pages.size || self.close()));
}
