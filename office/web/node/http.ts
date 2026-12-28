import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { Buffer } from "./buffer.ts";
import { Readable, Writable } from "./stream.ts";

/**
 * `node:http` in a browser. The page's requests come from the service worker
 * (`../sw.ts`) and are answered by the same handler as on a computer. The
 * answers go back piece by piece, as fast as the page takes them.
 */

export interface Asked {
  method: string;
  /** Path and query. */
  url: string;
  headers: Record<string, string>;
  body: Blob | null;
}

/** Where an answer goes. */
export interface Sink {
  head(status: number, headers: Record<string, string>): Promise<void> | void;
  /** Resolves when more is wanted. */
  chunk(bytes: Uint8Array): Promise<void> | void;
  end(): Promise<void> | void;
  /** It broke off. */
  broken(): void;
}

class Answer extends Writable {
  statusCode = 200;
  headersSent = false;
  readonly #headers: Record<string, string> = {};
  readonly #to: Sink;
  #began: Promise<void> | null = null;

  constructor(to: Sink) {
    super({ highWaterMark: 256 * 1024 });
    this.#to = to;
  }

  setHeader(name: string, value: unknown): this {
    this.#headers[name.toLowerCase()] = String(value);
    return this;
  }

  writeHead(status: number, headers: Record<string, unknown> = {}): this {
    this.statusCode = status;
    for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
    void this.#begin();
    return this;
  }

  #begin(): Promise<void> {
    this.headersSent = true;
    return (this.#began ??= Promise.resolve(this.#to.head(this.statusCode, this.#headers)));
  }

  override _write(chunk: Uint8Array, _encoding: string, done: (e?: Error) => void): void {
    this.#begin()
      .then(() => this.#to.chunk(chunk))
      .then(() => done(), done);
  }

  override _final(done: (e?: Error) => void): void {
    this.#begin()
      .then(() => this.#to.end())
      .then(() => done(), done);
  }

  override _destroy(e: Error | null, done: (e?: Error | null) => void): void {
    if (!this.writableFinished) this.#to.broken();
    done(e);
  }
}

/** Let a listener answer. Returns a way to break it off. */
export function serve(listener: RequestListener, asked: Asked, to: Sink): () => void {
  const body = asked.body ? Readable.fromWeb(asked.body.stream() as never) : Readable.from([], { objectMode: false });
  const req = Object.assign(body, { method: asked.method, url: asked.url, headers: asked.headers });
  const res = new Answer(to);
  res.on("error", () => {}); // whoever asked is gone
  listener(req as unknown as IncomingMessage, res as unknown as ServerResponse);
  return () => void res.destroy();
}

/** An answer as a whole. */
export function answerOf(listener: RequestListener, asked: Asked): Promise<{ status: number; headers: Record<string, string>; body: Uint8Array }> {
  return new Promise((done, failed) => {
    let head = { status: 200, headers: {} as Record<string, string> };
    const parts: Uint8Array[] = [];
    serve(listener, asked, {
      head: (status, headers) => void (head = { status, headers }),
      chunk: (bytes) => void parts.push(new Uint8Array(bytes)),
      end: () => done({ ...head, body: Buffer.concat(parts) }),
      broken: () => failed(new Error("the answer broke off")),
    });
  });
}

// ---------------------------------------------------------------------------
// Somebody waits for Google to send the owner back (`src/google.ts`)

type Listener = (...a: never[]) => void;
class Waiting {
  readonly #on = new Map<string, Listener>();
  on(event: string, then: Listener): this {
    this.#on.set(event, then);
    return this;
  }
  once = this.on;
  listen(_port: number, _host: string, ready: () => void): this {
    waiting.add(this);
    queueMicrotask(ready);
    return this;
  }
  /** Not a place on this computer, but one of the website (`src/site.ts`). */
  address = () => ({ port: 0 });
  close(): this {
    waiting.delete(this);
    return this;
  }
  request: RequestListener = (req, res) => (this.#on.get("request") as unknown as RequestListener)(req, res);
}

const waiting = new Set<Waiting>();
export const createServer = (): Waiting => new Waiting();

/** Google sent the owner back. Only the one who knows the secret word in the address takes it. */
export async function landed(asked: Asked) {
  let last: Awaited<ReturnType<typeof answerOf>> | null = null;
  for (const server of [...waiting]) {
    last = await answerOf(server.request, { ...asked, headers: { ...asked.headers, host: location.host } });
    if (last.status !== 404) break;
  }
  return last;
}
