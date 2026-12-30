import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { describeApiError } from "../../src/anthropic/client.ts";
import { keepFile } from "../../src/builds.ts";
import { requireTopic } from "../../src/cli/commands.ts";
import { coverFile, readPost, videoFile } from "../../src/posts/posts.ts";
import { tryFile } from "../../src/media/use.ts";
import { VOICE_SERVICES } from "../../src/media/voices.ts";
import { act, actionSchema } from "./actions.ts";
import { answerBackup } from "./backup.ts";
import type { Office } from "./office.ts";
import { NoMoney } from "./phone/phone.ts";
import { readList, readPage } from "./reads.ts";
import type { PhoneReply } from "./types.ts";

/**
 * The office can spend money and shows private work, so it only answers this
 * computer, and only its own page. A website open in the same browser could
 * otherwise send requests to it.
 */

const MAX_BODY = 100_000;
/** A key file, in a request with its password. */
const MAX_KEYS = 600_000;
/** Two minutes of speech. */
const MAX_SPEECH = 4_000_000;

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
      if (parsed.data.action === "gpu-try" || parsed.data.action === "media-try") return send(res, 200, { said: await act(office, parsed.data) });
      if (ON_THEIR_OWN.has(parsed.data.action)) return send(res, 200, { said: await act(office, parsed.data) });
      if (/^(gpu|channel|post)-/.test(parsed.data.action)) return send(res, 200, { said: await withGoogle(() => act(office, parsed.data)) });
      const said = await inTurn(async () => {
        try {
          return await act(office, parsed.data);
        } finally {
          await office.reload();
        }
      });
      return send(res, 200, { said });
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/phone/")) {
      if (!isOwnPage(req)) return send(res, 403, { error: "Only the office itself may do that" });
      return phone(req, res, url.pathname.slice("/api/phone/".length));
    }
    // It can cost a fraction of a cent, so only a click in the office counts.
    if (req.method === "POST" && url.pathname === "/api/narrator/hear") {
      if (!isOwnPage(req)) return send(res, 403, { error: "Only the office itself may do that" });
      const sound = await office.hear(hearSchema.parse(JSON.parse(await body(req))));
      return void res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": sound.length, "Cache-Control": "no-store" }).end(sound);
    }
    if (req.method === "POST" && url.pathname.startsWith("/api/backup/")) {
      if (!isOwnPage(req)) return send(res, 403, { error: "Only the office itself may do that" });
      const what = url.pathname.slice("/api/backup/".length);
      const asked = (await bytes(req, MAX_KEYS)).toString("utf8");
      const run = () => answerBackup(office.backups, what, asked);
      // Nothing else may change while the building does.
      return send(res, 200, await (what === "restore" || what === "fresh" ? inTurn(() => withGoogle(run)) : run()));
    }
    if (req.method === "POST" && url.pathname === "/api/post/add") {
      if (!isOwnPage(req)) return send(res, 403, { error: "Only the office itself may do that" });
      return send(res, 200, { id: (await office.posts.add(q.get("name") ?? "", req)).id });
    }
    if (req.method === "POST" && url.pathname === "/api/build/file") {
      if (!isOwnPage(req)) return send(res, 403, { error: "Only the office itself may do that" });
      await keepFile(requireTopic(q.get("build") ?? "", office.paths).dir, q.get("name") ?? "", req);
      return send(res, 200, {});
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
      case "/api/post/video":
      case "/api/post/cover": {
        const post = readPost(office.paths, q.get("id") ?? "");
        const file = post && post.state !== "dropped" && (url.pathname.endsWith("video") ? videoFile(office.paths, post) : coverFile(office.paths, post));
        if (!file) return send(res, 404, { error: "This video is not there any more" });
        return sendFile(req, res, file);
      }
      /** Something that a session made. `save`: to keep it on this computer. */
      case "/api/made": {
        const save = q.has("save");
        const file = await office.results.file(q.get("session") ?? "", q.get("file") ?? "", !save);
        if (!file) return send(res, 404, { error: "This file is not there any more" });
        return sendFile(req, res, file.path, save ? file.name : undefined);
      }
      /** The picture that the owner tried the service with. */
      case "/api/media/try": {
        const file = tryFile(office.paths);
        return existsSync(file) ? sendFile(req, res, file) : send(res, 404, { error: "This picture is not there any more" });
      }
      case "/api/page":
        return send(res, 200, await readPage(office, q));
      case "/api/list":
        return send(res, 200, await readList(office, q));
      case "/api/google":
        // A link, because browsers block tabs that a page opens later. Only a click in the office counts.
        if (req.headers["sec-fetch-site"] !== "same-origin") return send(res, 403, { error: "Only the office itself may do that" });
        return void res.writeHead(302, { Location: await withGoogle(() => (q.get("for") === "youtube" ? office.posts.signIn() : office.signIn())), "Cache-Control": "no-store" }).end();
      default:
        return send(res, 404, { error: "There is nothing here" });
    }
  }

  /** Talking to one of the team. It is no action: nothing changes by it, and several can answer at once. */
  async function phone(req: IncomingMessage, res: ServerResponse, what: string): Promise<void> {
    switch (what) {
      case "ask": {
        const q = askSchema.parse(JSON.parse(await body(req)));
        await office.known();
        res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
        const line = (r: PhoneReply) => void (res.writableEnded || res.write(`${JSON.stringify(r)}\n`));
        try {
          line({ message: await office.phone.ask(q, (said) => line({ said })) });
        } catch (e) {
          const text = office.say(describeApiError(e));
          line({ problem: text.charAt(0).toUpperCase() + text.slice(1), ...(e instanceof NoMoney ? { money: true } : {}) });
        }
        return void res.end();
      }
      case "speak": {
        const q = speakSchema.parse(JSON.parse(await body(req)));
        const { type, audio, engine } = await office.voices.speak(office.floorInfo(q.floor), q.who, q.text, q);
        return void res.writeHead(200, { "Content-Type": type, "Content-Length": audio.length, "Cache-Control": "no-store", "X-Voice": engine }).end(audio);
      }
      case "hear":
        return send(res, 200, await office.voices.hear(await bytes(req, MAX_SPEECH)));
      default:
        return send(res, 404, { error: "There is nothing here" });
    }
  }
}

/** They have nothing to do with sessions, so they wait for nobody, and nobody waits for them. */
const ON_THEIR_OWN: ReadonlySet<string> = new Set(["account-key", "account-forget", "account-sign-in", "backup-key", "backup-forget", "backup-make", "phone-money", "result-seen", "voice-key", "voice-forget", "voice-free", "voice-choose"]);

const floor = z.string().max(60);
const who = z.string().max(80);
const askSchema = z.object({ floor, session: z.string().max(100).nullable(), who, text: z.string().trim().min(1).max(4000), call: z.string().max(60).optional(), heard: z.string().max(4000).optional() });
const hearSchema = z.object({ service: z.enum(VOICE_SERVICES), id: z.string().max(80) });
const speakSchema = z.object({ floor, who, text: z.string().trim().min(1).max(1000), before: z.string().max(1000).optional(), voice: z.string().max(100).optional() });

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

/** Browsers play MOV files too, as long as they are called MP4. */
const TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/mp4", webm: "video/webm", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" };

/** A file, or the part of it the browser asks for: to jump in a video, it reads from the middle. `as`: it is saved under this name, and not opened. */
async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, as?: string): Promise<void> {
  const { size } = statSync(file);
  const asked = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  const last = asked?.[1] === "";
  const from = asked ? (last ? Math.max(0, size - Number(asked[2])) : Number(asked[1])) : 0;
  const to = asked && !last && asked[2] ? Math.min(size - 1, Number(asked[2])) : size - 1;
  const about = { ...(as === undefined ? { "Content-Type": TYPES[file.split(".").at(-1)!]! } : { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(as).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` }), "Accept-Ranges": "bytes", "Cache-Control": "private, no-cache" };
  if (from > to) return void res.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
  res.writeHead(asked ? 206 : 200, { ...about, "Content-Length": to - from + 1, ...(asked ? { "Content-Range": `bytes ${from}-${to}/${size}` } : {}) });
  // Browsers break off all the time, such as when somebody jumps.
  await pipeline(createReadStream(file, { start: from, end: to }), res).catch(() => {});
}

const body = async (req: IncomingMessage): Promise<string> => (await bytes(req, MAX_BODY)).toString("utf8");

async function bytes(req: IncomingMessage, most: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > most) throw new Error("that is too long");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
