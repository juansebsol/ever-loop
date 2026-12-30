import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, extname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Try the website on this computer, with the rules of `vercel.json`, as far as they are used there. */

interface Route {
  src?: string;
  dest?: string;
  status?: number;
  headers?: Record<string, string>;
  continue?: boolean;
  handle?: "filesystem";
  transforms?: Array<{ type: string; op: string; target: { key: string } }>;
}

const OUT = join(dirname(import.meta.dirname), "out");
const { routes } = JSON.parse(readFileSync(join(import.meta.dirname, "../../vercel.json"), "utf8")) as { routes: Route[] };
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8" };
/** In the place of Anthropic, for tests. */
const upstream = process.env.EVERLOOP_UPSTREAM;

const fileOf = (path: string): string | null => {
  const file = join(OUT, path.endsWith("/") ? `${path}index.html` : path);
  return file.startsWith(OUT) && statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
};

async function pass(req: IncomingMessage, res: ServerResponse, to: string, route: Route): Promise<void> {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (!/^(host|connection|content-length|transfer-encoding|accept-encoding)$/.test(k)) headers.set(k, String(v));
  for (const t of route.transforms ?? []) if (t.type === "request.headers" && t.op === "delete") headers.delete(t.target.key);
  const has = !["GET", "HEAD"].includes(req.method!);
  const r = await fetch(to, { method: req.method, headers, redirect: "manual", ...(has ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {}) } as RequestInit);
  const back = Object.fromEntries([...r.headers].filter(([k]) => !/^(content-encoding|content-length|transfer-encoding|connection)$/.test(k)));
  res.writeHead(r.status, { ...back, ...route.headers });
  if (r.body) await pipeline(Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]), res).catch(() => {});
  else res.end();
}

/** A small program of the website (`/api` in the repository), as Vercel runs it. */
async function run(req: IncomingMessage, res: ServerResponse, name: string, headers: Record<string, string>): Promise<void> {
  const does = ((await import(`../../${name}.ts`)) as Record<string, (r: Request) => Response | Promise<Response>>)[req.method!];
  const body = req.method === "GET" ? {} : { body: Buffer.concat(await Array.fromAsync(req)) };
  const r = does ? await does(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: Object.entries(req.headers).map(([k, v]) => [k, String(v)] as [string, string]), ...body })) : new Response(null, { status: 405 });
  res.writeHead(r.status, { ...headers, ...Object.fromEntries(r.headers) }).end(Buffer.from(await r.arrayBuffer()));
}

const server = createServer((req, res) => {
  const { pathname, search } = new URL(req.url!, "http://site");
  const headers: Record<string, string> = {};
  for (const route of routes) {
    if (route.handle) {
      const file = fileOf(pathname);
      if (!file) continue;
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "content-length": statSync(file).size, ...headers });
      return void createReadStream(file).pipe(res);
    }
    const found = new RegExp(`^${route.src}$`).exec(pathname);
    if (!found) continue;
    Object.assign(headers, route.headers);
    if (route.continue) continue;
    const dest = route.dest!.replace(/\$(\d)/g, (_, n: string) => found[Number(n)] ?? "");
    if (/^https:/.test(dest)) {
      return void pass(req, res, (upstream ? dest.replace("https://api.anthropic.com", upstream) : dest) + search, route).catch(() => void (res.headersSent ? res.destroy() : res.writeHead(502).end()));
    }
    if (/^\/api\/[\w-]+$/.test(dest)) return void run(req, res, dest.slice(1), headers).catch(() => void res.writeHead(500).end());
    const file = fileOf(dest)!;
    res.writeHead(route.status ?? 200, { "content-type": TYPES[extname(file)]!, ...headers });
    return void createReadStream(file).pipe(res);
  }
  res.writeHead(404).end();
});
const port = Number(process.env.PORT) || 4320;
server.listen(port, "127.0.0.1", () => console.log(`The website is at http://localhost:${port}\nCtrl-C closes it.`));
