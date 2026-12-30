import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as realCrypto from "node:crypto";
import * as realFs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { test } from "node:test";
import { parseEnv as realEnv } from "node:util";
import * as webCrypto from "../web/node/crypto.ts";
import { parseEnv } from "../web/node/env.ts";
import * as webFs from "../web/node/fs.ts";
import { answerOf } from "../web/node/http.ts";
import * as webPath from "../web/node/path.ts";
import { crc32, gzip, tar, zip } from "../web/pack.ts";
import { partsOf, plainText } from "../web/models.ts";
import { aboutPage, privacyPage } from "../web/papers.ts";

/** EverLoop as a website (`office/web`): what stands in for Node has to do what Node does. */

type Fs = typeof realFs;
/** Does the same on a disk and in the browser's, and says what came of it. */
function tryAll(fs: Fs, root: string): unknown[] {
  const seen: unknown[] = [];
  const at = (path: string) => `${root}/${path}`;
  const say = (what: () => unknown) => {
    try {
      const v = what();
      seen.push(Buffer.isBuffer(v) || v instanceof Uint8Array ? Buffer.from(v).toString("hex") : typeof v === "string" ? v.replaceAll(root, "") : v);
    } catch (e) {
      seen.push((e as NodeJS.ErrnoException).code);
    }
  };
  const list = (path: string) => fs.readdirSync(at(path), { withFileTypes: true }).map((d) => `${d.name}${d.isDirectory() ? "/" : ""}`).sort();
  say(() => fs.readFileSync(at("nothing.txt"), "utf8"));
  say(() => fs.writeFileSync(at("no/folder.txt"), "x"));
  say(() => fs.mkdirSync(at("a/b/c"), { recursive: true }));
  say(() => fs.mkdirSync(at("a")));
  say(() => fs.writeFileSync(at("a/one.txt"), "héllo\n", { mode: 0o600 }));
  say(() => fs.appendFileSync(at("a/one.txt"), "more"));
  say(() => fs.readFileSync(at("a/one.txt"), "utf8"));
  say(() => fs.readFileSync(at("a/one.txt")));
  say(() => fs.readFileSync(at("a")));
  say(() => fs.writeFileSync(at("a/new.txt"), "x", { flag: "wx" }));
  say(() => fs.writeFileSync(at("a/new.txt"), "y", { flag: "wx" }));
  say(() => [fs.statSync(at("a/one.txt")).size, fs.statSync(at("a/one.txt")).isFile(), fs.statSync(at("a")).isDirectory(), fs.statSync(at("a/one.txt")).mode & 0o777]);
  say(() => fs.statSync(at("nowhere"), { throwIfNoEntry: false }) === undefined);
  say(() => fs.cpSync(at("a"), at("copy"), { recursive: true }));
  say(() => fs.renameSync(at("copy/one.txt"), at("copy/b/two.txt")));
  say(() => fs.renameSync(at("copy/none"), at("copy/some")));
  say(() => [list("a"), list("copy"), list("copy/b")]);
  say(() => fs.readdirSync(at("a/one.txt")));
  say(() => fs.rmdirSync(at("copy")));
  say(() => fs.rmSync(at("copy")));
  say(() => fs.rmSync(at("copy"), { recursive: true }));
  say(() => fs.rmSync(at("copy"), { force: true }));
  say(() => fs.unlinkSync(at("copy")));
  say(() => [fs.existsSync(at("copy")), fs.existsSync(at("a/b/../one.txt"))]);
  say(() => {
    const f = fs.openSync(at("a/one.txt"), "r");
    const into = Buffer.alloc(4);
    const n = fs.readSync(f, into, 0, 4, 1);
    fs.closeSync(f);
    return [n, into.toString("hex")];
  });
  return seen;
}

test("the disk in the browser does what a real one does", () => {
  const root = realFs.realpathSync(realFs.mkdtempSync(join(tmpdir(), "everloop-disk-")));
  try {
    webFs.mkdirSync("/try", { recursive: true });
    assert.deepEqual(tryAll(webFs as unknown as Fs, "/try"), tryAll(realFs, root));
  } finally {
    realFs.rmSync(root, { recursive: true });
  }
});

test("there is a place for temporary files, where attached ones are packed", () => {
  const dir = webFs.mkdtempSync("/tmp/everloop-attachment-");
  webFs.writeFileSync(`${dir}/files.tar.gz`, "packed");
  assert.equal(webFs.readFileSync(`${dir}/files.tar.gz`, "utf8"), "packed");
  webFs.rmSync(dir, { recursive: true });
});

test("a file that is read or written piece by piece stays the same", async () => {
  const film = realCrypto.randomBytes(700_000);
  const out = webFs.createWriteStream("/film.mp4");
  for (let i = 0; i < film.length; i += 100_000) out.write(film.subarray(i, i + 100_000));
  await new Promise<void>((done, failed) => out.on("error", failed).end(() => done()));
  const read = async (o?: { start: number; end: number }) => {
    const parts: Uint8Array[] = [];
    for await (const part of webFs.createReadStream("/film.mp4", o)) parts.push(part as Uint8Array);
    return Buffer.concat(parts);
  };
  assert.ok((await read()).equals(film));
  assert.ok((await read({ start: 1000, end: 1999 })).equals(film.subarray(1000, 2000)));
});

test("what was written is kept, and is there again next time", async () => {
  const kept = new Map<string, webFs.Kept>();
  let refuse = false;
  const keeper: webFs.Keeper = {
    blobs: false,
    load: async () => [["/mine/old", { at: 1, mode: 0o755 }], ["/mine/old/note.txt", { data: Buffer.from("from last time"), at: 2, mode: 0o600 }]],
    async store(changes) {
      if (refuse) throw new Error("no room left");
      for (const [path, k] of changes) k ? kept.set(path, k) : kept.delete(path);
    },
  };
  await webFs.keep(keeper, (path) => path.startsWith("/mine"));
  assert.equal(webFs.readFileSync("/mine/old/note.txt", "utf8"), "from last time");
  webFs.writeFileSync("/mine/new.txt", "one");
  webFs.writeFileSync("/other.txt", "not kept");
  await webFs.save();
  assert.deepEqual([...kept.keys()].filter((p) => p.endsWith(".txt")), ["/mine/new.txt"]);
  refuse = true;
  webFs.writeFileSync("/mine/new.txt", "two");
  await assert.rejects(webFs.save(), /no room left/);
  refuse = false;
  await webFs.save(); // what could not be kept is tried again
  assert.equal(Buffer.from(kept.get("/mine/new.txt")!.data as Uint8Array).toString(), "two");
  webFs.rmSync("/mine/new.txt");
  await webFs.save();
  assert.equal(kept.has("/mine/new.txt"), false);
});

test("paths, .env files, checksums and passwords come out as with Node", () => {
  for (const [a, b] of [["/a/b/../c", "d.txt"], ["/", "x"], ["a//b/", "./c"], ["/a", "../../b"], ["", ""]] as const) {
    assert.equal(webPath.join(a, b), posix.join(a, b));
    assert.equal(webPath.dirname(a), posix.dirname(a));
    assert.equal(webPath.basename(a), posix.basename(a));
    assert.equal(webPath.relative("/a/x", posix.resolve("/", a, b)), posix.relative("/a/x", posix.resolve("/", a, b)));
  }
  for (const name of ["a.txt", ".env", "a.b.c", "a.", "x"]) assert.equal(webPath.extname(name), posix.extname(name));
  const env = 'B=two # why\nA="one # not a remark"\nexport C=\'3\'\n# D=4\nE=\nF = spaced  \n\nG="a\\nb"\n';
  assert.deepEqual(Object.entries(parseEnv(env)), Object.entries(realEnv(env)));
  const data = realCrypto.randomBytes(5000);
  for (const kind of ["sha256", "sha1"] as const) assert.equal(webCrypto.createHash(kind).update(data).digest("hex"), realCrypto.createHash(kind).update(data).digest("hex"));
  const cost = { N: 1024, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
  assert.equal(webCrypto.scryptSync("correct horse", data.subarray(0, 16), 32, cost).toString("hex"), realCrypto.scryptSync("correct horse", data.subarray(0, 16), 32, cost).toString("hex"));
});

test("a key file from the browser opens on a computer, and the other way round", () => {
  const [key, iv, text] = [realCrypto.randomBytes(32), realCrypto.randomBytes(12), Buffer.from('{"keys":"secret"}')];
  const lock = (c: typeof realCrypto) => {
    const l = c.createCipheriv("aes-256-gcm", key, iv);
    return { data: Buffer.concat([l.update(text), l.final()]), tag: l.getAuthTag() };
  };
  const open = (c: typeof realCrypto, { data, tag }: { data: Uint8Array; tag: Uint8Array }) => {
    const o = c.createDecipheriv("aes-256-gcm", key, iv);
    o.setAuthTag(tag);
    return Buffer.concat([o.update(data), o.final()]).toString();
  };
  const web = webCrypto as unknown as typeof realCrypto;
  assert.equal(open(realCrypto, lock(web)), text.toString());
  assert.equal(open(web, lock(realCrypto)), text.toString());
  const broken = lock(realCrypto);
  broken.data[0]! ^= 1;
  assert.throws(() => open(web, broken));
});

test("what the browser packs can be unpacked by other programs", () => {
  const files = [{ path: "./a.txt", data: Buffer.from("one"), mode: 0o644 }, { path: `./${"deep/".repeat(30)}é.txt`, data: realCrypto.randomBytes(3000), mode: 0o755 }];
  const dir = realFs.mkdtempSync(join(tmpdir(), "everloop-pack-"));
  try {
    realFs.writeFileSync(join(dir, "all.tar.gz"), gzip(tar(files)));
    realFs.mkdirSync(join(dir, "out"));
    execFileSync("tar", ["-xzf", join(dir, "all.tar.gz"), "-C", join(dir, "out")]);
    for (const f of files) assert.ok(realFs.readFileSync(join(dir, "out", f.path)).equals(f.data), f.path);
    realFs.writeFileSync(join(dir, "all.zip"), zip(files));
    const names = execFileSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()))", join(dir, "all.zip")]);
    assert.equal(names.toString().trim(), "2");
    assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
  } finally {
    realFs.rmSync(dir, { recursive: true });
  }
});

test("the office answers in the browser as it does over a network", async () => {
  const listener: http.RequestListener = (req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (d) => parts.push(d)).on("end", () => {
      res.setHeader("X-Said", "yes");
      if (req.url === "/none") return void res.writeHead(404, { "Content-Type": "text/plain" }).end("nothing");
      res.write(`${req.method} ${req.url} `);
      res.end(Buffer.concat(parts));
    });
  };
  const server = http.createServer(listener).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    for (const [method, url, body] of [["GET", "/none", null], ["POST", "/do?x=1", "hello"]] as const) {
      const real = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, body });
      const web = await answerOf(listener, { method, url, headers: {}, body: body === null ? null : new Blob([body]) });
      assert.deepEqual([web.status, web.headers["x-said"], Buffer.from(web.body).toString()], [real.status, real.headers.get("x-said"), await real.text()]);
    }
  } finally {
    server.close();
  }
});

test("the free voices get a text that they can read", () => {
  assert.equal(plainText("Hello there"), "<en>Hello there.</en>");
  assert.equal(plainText("It’s “done” – really… ☀ 😀!"), `<en>It's "done" - really... !</en>`);
  assert.equal(plainText("a_b , c  @ d/e  [f]"), "<en>a b, c at d e f.</en>");
  assert.equal(plainText("café"), "<en>cafe\u0301.</en>");
  assert.deepEqual(partsOf("One. Two! Three?"), ["One. Two! Three?"]);
  const long = partsOf(`${"word ".repeat(100)}end. Next.`);
  assert.ok(long.length === 2 && long.every((p) => p.length <= 300), JSON.stringify(long));
  assert.equal(long.join(" "), `${"word ".repeat(100)}end. Next.`);
});

test("the website passes on only what Anthropic does not answer to a browser, and nothing about the visitor", () => {
  const { routes } = JSON.parse(realFs.readFileSync(join(import.meta.dirname, "../../vercel.json"), "utf8")) as { routes: Array<{ src?: string; dest?: string; status?: number; headers?: Record<string, string>; transforms?: Array<{ type: string; op: string; target: { key: string } }> }> };
  const relays = routes.filter((r) => r.dest?.startsWith("http"));
  assert.equal(relays.length, 1);
  const [relay] = relays;
  const passes = (path: string) => new RegExp(`^${relay!.src}$`).test(path);
  for (const path of ["agents", "sessions/sesn_1/events", "memory_stores/m/memories", "vaults", "files", "skills/s/versions", "deployments", "environments"]) assert.ok(passes(`/anthropic/v1/${path}`), path);
  for (const path of ["messages", "models", "organizations", "agentsx", "../v1/agents"]) assert.ok(!passes(`/anthropic/v1/${path}`), path);
  assert.deepEqual(relay!.transforms!.map((t) => `${t.type} ${t.op} ${t.target.key}`).sort(), ["request.headers delete cookie", "request.headers delete origin", "request.headers delete referer"]);
  assert.equal(relay!.headers!["cache-control"], "no-store");
});

test("the one-click sign-in and the pages for Google are at their addresses", async () => {
  const root = join(import.meta.dirname, "../..");
  const { routes } = JSON.parse(realFs.readFileSync(join(root, "vercel.json"), "utf8")) as { routes: Array<{ src?: string; handle?: string; dest?: string; continue?: boolean }> };
  /** The first route that answers, as at Vercel. */
  const at = (path: string) => {
    const r = routes.find((x) => x.handle || (!x.continue && new RegExp(`^${x.src}$`).test(path)))!;
    return r.handle ?? path.replace(new RegExp(`^${r.src}$`), r.dest!);
  };
  assert.deepEqual(["/sign-in/youtube", "/sign-in/colab", "/about", "/privacy", "/", "/sign-in/other", "/aboutx"].map(at), ["/api/sign-in", "/api/sign-in", "/about.html", "/privacy.html", "filesystem", "filesystem", "filesystem"]);
  assert.deepEqual(realFs.readdirSync(join(root, "api")), ["sign-in.ts"], "everything in this folder becomes a program at Vercel");

  const privacy = privacyPage(realFs.readFileSync(join(root, "PRIVACY.md"), "utf8"));
  for (const [, id] of privacy.matchAll(/href="#([^"]+)"/g)) assert.ok(privacy.includes(`id="${id}"`), id);
  assert.match(privacy, /<table>.*Limited Use requirements/s);
  assert.match(aboutPage(), /href="\/privacy"/);
});
