import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { describeApiError } from "../../src/anthropic/client.ts";
import { act, actionSchema } from "./actions.ts";
import type { Office } from "./office.ts";
import { readList, readPage } from "./reads.ts";

/**
 * The office can spend money and shows private work, so it only answers this
 * computer, and only its own page. A website open in the same browser could
 * otherwise send requests to it.
 */

const MAX_BODY = 100_000;

export function isOwnHost(host: string | undefined, port: number): boolean {
  return host === `localhost:${port}` || host === `127.0.0.1:${port}`;
}

function isOwnPage(req: IncomingMessage): boolean {
  return req.headers.origin === `http://${req.headers.host}` && req.headers["x-everloop"] === "office";
}

export interface Handlers {
  office: Office;
  port: () => number;
  /** Everything that is not the API: the page itself. */
  page: RequestListener;
  dev?: boolean;
}

export function handler({ office, port, page, dev }: Handlers): RequestListener {
  // Texts come from agents and from websites they read: nothing in them may load anything.
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  /** Actions run one after the other, so that a second click finds the session the first one started. */
  const inTurn = queue();
  /** Google has nothing to do with sessions, so stopping one never waits for it. */
  const withGoogle = queue();

  return (req, res) => {
    if (!isOwnHost(req.headers.host, port())) return void res.writeHead(403).end("Open the office at its own address");
    res.setHeader("Content-Security-Policy", policy);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    // Other websites cannot show the pictures of the team either.
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    const url = new URL(req.url ?? "/", "http://office");
    if (!url.pathname.startsWith("/api/")) return page(req, res);
    void answer(req, res, url).catch((e: unknown) => {
      const text = office.say(describeApiError(e));
      send(res, 400, { error: text.charAt(0).toUpperCase() + text.slice(1) });
    });
  };

  async function answer(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const q = url.searchParams;
    if (req.method === "POST" && url.pathname === "/api/do") {
      if (!isOwnPage(req)) return send(res, 403, { error: "Only the office itself may do that" });
      const parsed = actionSchema.safeParse(JSON.parse(await body(req)));
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join("; "));
      // Uploading takes a while and has nothing to do with sessions, so stopping one never waits for it.
      if (parsed.data.action === "preview" || parsed.data.action === "open-preview") return send(res, 200, { said: await act(office, parsed.data) });
      if (parsed.data.action === "gpu-try") return send(res, 200, { said: await act(office, parsed.data) });
      if (parsed.data.action.startsWith("gpu-")) return send(res, 200, { said: await withGoogle(() => act(office, parsed.data)) });
      const said = await inTurn(async () => {
        try {
          return await act(office, parsed.data);
        } finally {
          await office.reload();
        }
      });
      return send(res, 200, { said });
    }
    if (req.method !== "GET") return send(res, 405, { error: "Not possible" });
    switch (url.pathname) {
      case "/api/state":
        return send(res, 200, await office.state({ floor: q.get("floor"), pick: q.get("pick"), after: { session: q.get("session"), seq: Number(q.get("seq")) || 0, screens: Number(q.get("screens")) || 0 } }));
      case "/api/story":
        return send(res, 200, await office.story(q.get("session") ?? ""));
      case "/api/picture": {
        const picture = (await office.screens(q.get("session") ?? "")).picture(q.get("id") ?? "");
        if (!picture) return send(res, 404, { error: "This picture is not there any more" });
        return void res.writeHead(200, { "Content-Type": picture.type, "Content-Length": picture.data.length, "Cache-Control": "private, max-age=86400, immutable" }).end(picture.data);
      }
      case "/api/page":
        return send(res, 200, await readPage(office, q));
      case "/api/list":
        return send(res, 200, await readList(office, q));
      case "/api/google":
        // A link, because browsers block tabs that a page opens later. Only a click in the office counts.
        if (req.headers["sec-fetch-site"] !== "same-origin") return send(res, 403, { error: "Only the office itself may do that" });
        return void res.writeHead(302, { Location: await withGoogle(() => office.signIn()), "Cache-Control": "no-store" }).end();
      default:
        return send(res, 404, { error: "There is nothing here" });
    }
  }
}

function queue() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run);
    last = result.catch(() => {});
    return result;
  };
}

function send(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(value));
}

async function body(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("that is too long");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
