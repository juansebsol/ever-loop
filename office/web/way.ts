import type { Asked } from "./node/http.ts";

/** The way from a page, or from the service worker, to the office in its worker. Each request has a port of its own for the answer. */

/** What comes back, one message after the other. */
export type Told = { got: true } | { status: number; headers: Record<string, string> } | { chunk: Uint8Array<ArrayBuffer> } | { end: true } | { broken: true };
/** What goes to whoever answers. */
export type Asking = "more" | "stop";

export class NoAnswer extends Error {}
/** A worker that is there says so at once, however long the answer takes. */
const PATIENCE_MS = 4_000;

/** `send` hands the request and the port to the worker. */
export function ask(send: (asked: Asked, port: MessagePort) => void, asked: Asked, signal?: AbortSignal | null): Promise<Response> {
  const { port1: port, port2 } = new MessageChannel();
  return new Promise((done, failed) => {
    let body: ReadableStreamDefaultController<Uint8Array> | null = null;
    let over = false;
    const late = setTimeout(() => stop(new NoAnswer("the office does not answer")), PATIENCE_MS);
    const close = () => {
      over = true;
      clearTimeout(late);
      signal?.removeEventListener("abort", aborted);
      port.close();
    };
    const stop = (why: unknown) => {
      if (over) return;
      port.postMessage("stop" satisfies Asking);
      close();
      failed(why);
      body?.error(why);
    };
    const aborted = () => stop(signal!.reason);
    port.onmessage = ({ data }: MessageEvent<Told>) => {
      if (over) return;
      if ("got" in data) clearTimeout(late);
      else if ("status" in data) {
        const stream = new ReadableStream<Uint8Array>(
          {
            start: (c) => void (body = c),
            pull: () => port.postMessage("more" satisfies Asking),
            cancel: (why) => stop(why ?? new Error("nobody wants the answer any more")),
          },
          { highWaterMark: 4 },
        );
        const redirect = data.status >= 300 && data.status < 400 ? data.headers["location"] : undefined;
        done(redirect ? Response.redirect(redirect, data.status) : new Response([204, 304].includes(data.status) ? null : stream, data));
      } else if ("chunk" in data) body?.enqueue(data.chunk);
      else if ("end" in data) {
        close();
        body?.close();
      } else stop(new TypeError("the answer broke off"));
    };
    if (signal?.aborted) return stop(signal.reason);
    signal?.addEventListener("abort", aborted);
    send(asked, port2);
  });
}
