import streams from "readable-stream";
import { Buffer } from "./buffer.ts";

/** `node:stream` in a browser, with the bridge from what `fetch` gives. */

const { Readable: PlainReadable, Writable: PlainWritable, Transform: PlainTransform, pipeline: plainPipeline } = streams;

async function* chunks(web: ReadableStream<Uint8Array>): AsyncGenerator<Buffer> {
  const reader = web.getReader();
  let ended = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return void (ended = true);
      yield Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
  } finally {
    if (!ended) await reader.cancel().catch(() => {});
  }
}

PlainReadable.fromWeb = ((web: ReadableStream<Uint8Array>) => PlainReadable.from(chunks(web), { objectMode: false })) as unknown as typeof PlainReadable.fromWeb;

export const Readable = PlainReadable;
export type Readable = import("node:stream").Readable;
export const Writable = PlainWritable;
export type Writable = import("node:stream").Writable;
export const Transform = PlainTransform;
export type Transform = import("node:stream").Transform;

/** The one of node:stream/promises. */
export const pipeline = (...steps: unknown[]): Promise<void> =>
  new Promise((done, failed) => (plainPipeline as (...a: unknown[]) => void)(...steps, (e?: Error | null) => (e ? failed(e) : done())));
