import type { Asked } from "./node/http.ts";
import { ask, NoAnswer } from "./way.ts";

/**
 * Pictures, videos and links have addresses, and only a service worker can
 * answer for an address of the website. This one passes them on to the office
 * (`worker.ts`) and keeps nothing itself. Everything else goes to the website.
 */

interface Worker extends EventTarget {
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void>; matchAll(o: { type: "window"; includeUncontrolled: boolean }): Promise<Array<{ postMessage(message: unknown): void }>> };
}
interface FetchEvent extends Event {
  request: Request;
  respondWith(r: Promise<Response>): void;
  waitUntil(p: Promise<unknown>): void;
}
const me = self as unknown as Worker;

me.addEventListener("install", (e) => (e as FetchEvent).waitUntil(me.skipWaiting()));
me.addEventListener("activate", (e) => (e as FetchEvent).waitUntil(me.clients.claim()));

/** The newest way to the office. Browsers end a service worker whenever they like, and the next one has to ask a page again. */
let way: MessagePort | null = null;
let arrived = (): void => {};

me.addEventListener("message", (e) => {
  const { data, ports, source } = e as MessageEvent<"way" | "claim">;
  if (data === "claim") return void me.clients.claim();
  way = ports[0]!;
  arrived();
  (source as unknown as { postMessage(m: unknown): void } | null)?.postMessage("taken");
});

async function another(): Promise<MessagePort | null> {
  const pages = await me.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (!pages.length) return null;
  way = null;
  const come = new Promise<void>((r) => (arrived = r));
  for (const page of pages) page.postMessage("way?");
  await Promise.race([come, new Promise((r) => setTimeout(r, 3_000))]);
  return way;
}

const CLOSED = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>EverLoop</title>
<style>:root{color-scheme:light dark}body{display:grid;place-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;font:17px/1.5 system-ui,sans-serif;background:light-dark(#dde3e6,#141a25);color:light-dark(#191e26,#eceff5)}h1{margin:0 0 6px;font-size:28px;line-height:1.2;letter-spacing:-.02em}p{margin:0;max-width:34ch}a{color:inherit}</style>
<h1>The office is closed</h1><p><a href="/">Open it</a>, and then try again.</p></html>`;

async function answer(request: Request): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const asked: Asked = { method: request.method, url: pathname + search, headers: Object.fromEntries(request.headers), body: request.method === "GET" ? null : await request.blob() };
  for (const find of [async () => way, another]) {
    const port = await find();
    if (!port) continue;
    try {
      return await ask((what, back) => port.postMessage(what, [back]), asked, request.signal);
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
    }
  }
  return new Response(CLOSED, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
}

me.addEventListener("fetch", (event) => {
  const e = event as FetchEvent;
  const { pathname, origin } = new URL(e.request.url);
  if (origin !== location.origin || !/^\/(api\/|files\/|google$)/.test(pathname)) return;
  // Another website can send somebody here, but not with a form.
  if (e.request.mode === "navigate" && e.request.method !== "GET") return;
  e.respondWith(answer(e.request));
});
