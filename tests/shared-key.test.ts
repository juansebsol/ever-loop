import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GET, POST } from "../api/youtube.ts";
import { paths } from "../src/paths.ts";
import { access, connect, disconnect, readSettings, saveKey, startSignIn, stepOf } from "../src/posts/channel.ts";
import { fakeGoogle, KEY_FILE, type FakeGoogle } from "./fake-google.ts";
import { tempDir } from "./helpers.ts";

/** The one-click sign-in for YouTube: the website's program (`api/youtube.ts`), and EverLoop in the visitor's browser that uses it. */

const SITE = "https://everloop.example";
const ID = "123-abc.apps.googleusercontent.com";
const SETTINGS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "VERCEL_PROJECT_PRODUCTION_URL", "EVERLOOP_SITE"];

const real = globalThis.fetch;
/** What reached Google from the website itself. */
let sent: Array<{ url: string; form: Record<string, string> }> = [];
let g: FakeGoogle;

beforeEach(() => {
  g = fakeGoogle();
  sent = [];
  Object.assign(process.env, { GOOGLE_CLIENT_ID: ` ${ID}\n`, GOOGLE_CLIENT_SECRET: "secret-of-the-key", VERCEL_PROJECT_PRODUCTION_URL: "everloop.example", EVERLOOP_SITE: SITE });
});
afterEach(() => {
  globalThis.fetch = real;
  for (const name of SETTINGS) delete process.env[name];
});

const asked = (form: Record<string, string> | string, headers: Record<string, string> = {}) => new Request(`${SITE}/sign-in/youtube`, { method: "POST", headers: { host: "everloop.example", "sec-fetch-site": "same-origin", ...headers }, body: typeof form === "string" ? form : new URLSearchParams(form) });
const google = () =>
  void (globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, form: Object.fromEntries(new URLSearchParams(String(init.body))) });
    return g.fetcher(url, init);
  }) as typeof fetch);

/** The browser: it reaches the website's program and Google, and nobody else. */
const browser = (async (input: string, init: RequestInit = {}) => {
  if (!input.startsWith(SITE)) return g.fetcher(input, init);
  assert.equal(new URL(input).pathname, "/sign-in/youtube");
  const headers = { host: "everloop.example", "sec-fetch-site": "same-origin" };
  if (!init.method) return GET(new Request(input, { headers }));
  assert.doesNotMatch(String(init.body), /secret/);
  const here = globalThis.fetch;
  google();
  try {
    return await POST(asked(String(init.body)));
  } finally {
    globalThis.fetch = here;
  }
}) as typeof fetch;

/** Google sends the browser back to the website. In this test the page that waits for that is on this computer. */
async function yes(o: Parameters<typeof startSignIn>[0]) {
  const http = await import("node:http");
  const { syncBuiltinESMExports } = await import("node:module");
  const create = http.default.createServer;
  let waits: import("node:http").Server;
  http.default.createServer = ((...a: never[]) => (waits = create(...a))) as typeof create;
  syncBuiltinESMExports();
  try {
    const way = await startSignIn(o);
    const q = new URL(way.url).searchParams;
    assert.equal(q.get("redirect_uri"), `${SITE}/google`);
    assert.equal(q.get("client_id"), ID);
    const { port } = waits!.address() as import("node:net").AddressInfo;
    const back = new Promise<void>((done, failed) => http.get({ port, path: `/google?${new URLSearchParams({ state: q.get("state")!, code: "code-1" })}`, headers: { host: "everloop.example" } }, (r) => r.resume().on("end", done)).on("error", failed));
    await Promise.all([back, way.done]);
  } finally {
    http.default.createServer = create;
    syncBuiltinESMExports();
  }
}

test("the website adds its secret to what Google needs, and to nothing else", async () => {
  google();
  assert.deepEqual(await (await GET(asked("")) ).json(), { id: ID });
  const code = await POST(asked({ grant_type: "authorization_code", code: "c", code_verifier: "v", redirect_uri: `${SITE}/google`, client_id: "somebody-else", scope: "everything" }));
  assert.equal(((await code.json()) as { access_token: string }).access_token, "pass-1");
  assert.equal(code.headers.get("cache-control"), "no-store");
  assert.deepEqual(sent, [{ url: "https://oauth2.googleapis.com/token", form: { grant_type: "authorization_code", code: "c", code_verifier: "v", redirect_uri: `${SITE}/google`, client_id: ID, client_secret: "secret-of-the-key" } }]);

  g.account.signedIn = false;
  const over = await POST(asked({ grant_type: "refresh_token", refresh_token: "r" }));
  assert.deepEqual([over.status, await over.json()], [400, { error: "invalid_grant" }]);

  sent = [];
  for (const form of [{}, { grant_type: "password", password: "x" }, { grant_type: "toString" }, { grant_type: "refresh_token" }, { grant_type: "authorization_code", code: "c" }, { grant_type: "refresh_token", refresh_token: "r".repeat(9000) }] as Array<Record<string, string>>) assert.equal((await POST(asked(form))).status, 400, JSON.stringify(form).slice(0, 60));
  for (const site of ["cross-site", "same-site", "none"]) assert.equal((await POST(asked({ grant_type: "refresh_token", refresh_token: "r" }, { "sec-fetch-site": site }))).status, 403);
  assert.equal(sent.length, 0);

  globalThis.fetch = (async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
  assert.equal((await POST(asked({ grant_type: "refresh_token", refresh_token: "r" }))).status, 502);
});

test("without the settings, or at an address that Google does not know, there is no one-click sign-in", async () => {
  const offers = async (host = "everloop.example") => ((await GET(asked("", { host })).json()) as { id: string | null }).id !== null;
  assert.equal(await offers(), true);
  assert.equal(await offers("www.everloop.example"), true, "where the short address leads on to this one");
  assert.equal(await offers("everloop-git-try.vercel.app"), false);
  assert.equal((await POST(asked({ grant_type: "refresh_token", refresh_token: "r" }, { host: "everloop-git-try.vercel.app" }))).status, 404);
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  assert.equal(await offers("localhost:4320"), true);
  process.env.GOOGLE_CLIENT_SECRET = " ";
  assert.equal(await offers(), false);
});

test("a channel is connected with one click, and the secret never comes into the browser", async () => {
  const p = paths(tempDir());
  const o = { paths: p, fetcher: browser };
  await yes(o);
  assert.equal(stepOf(readSettings(p)), "limit", "no key and nothing to turn on");
  connect(p, { a_day: 1, floors: [] });
  assert.deepEqual(readSettings(p).key, { id: ID, shared: true });
  assert.equal(await access(o), "pass-1");

  // Google ends the sign-in, and it can be done again.
  await disconnect(o);
  assert.ok(g.calls.includes("POST oauth2.googleapis.com/revoke"));
  assert.equal(stepOf(readSettings(p)), "key");
});

test("a website that is not set up completely says so, and does not end a good sign-in", async () => {
  const p = paths(tempDir());
  const o = { paths: p, fetcher: browser };
  g.youtube.on = false;
  await assert.rejects(yes(o), /YouTube is still off for its key/);
  assert.equal(stepOf(readSettings(p)), "key", "nothing is half connected");
  g.youtube.on = true;

  const { writeFileSync, mkdirSync } = await import("node:fs");
  mkdirSync(p.state, { recursive: true });
  const saved = { key: { id: ID, shared: true }, refresh: "from-last-week", channel: { id: "UC1", title: "EverLoop" }, connected: true };
  writeFileSync(`${p.state}/youtube.json`, JSON.stringify(saved));
  process.env.GOOGLE_CLIENT_SECRET = "a wrong one";
  await assert.rejects(access(o), /does not work right now \(invalid_client\)/);
  assert.equal(readSettings(p).ended, undefined);
  process.env.GOOGLE_CLIENT_SECRET = "secret-of-the-key";
  assert.equal(await access(o), "pass-2");
});

test("a key of the owner's own goes before the one of the website", async () => {
  const p = paths(tempDir());
  const web = JSON.stringify({ web: { ...JSON.parse(KEY_FILE).installed, client_id: "9-own.apps.googleusercontent.com", redirect_uris: [`${SITE}/google`] } });
  saveKey(p, web);
  const way = await startSignIn({ paths: p, fetcher: browser });
  assert.equal(new URL(way.url).searchParams.get("client_id"), "9-own.apps.googleusercontent.com");
  way.cancel();

  // A channel from the website cannot go on elsewhere: its secret is not there.
  const { writeFileSync } = await import("node:fs");
  writeFileSync(`${p.state}/youtube.json`, JSON.stringify({ key: { id: ID, shared: true }, refresh: "from-the-website", channel: { id: "UC1", title: "EverLoop" }, connected: true }));
  delete process.env.EVERLOOP_SITE;
  await assert.rejects(access({ paths: p, fetcher: browser }), /was connected on the website/);
  await assert.rejects(startSignIn({ paths: p, fetcher: browser }), /was connected on the website/);
});
