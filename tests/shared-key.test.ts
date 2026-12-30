import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { GET, POST } from "../api/sign-in.ts";
import * as colab from "../src/colab/connection.ts";
import type { SigningIn } from "../src/google.ts";
import { paths } from "../src/paths.ts";
import { access, connect, disconnect, readSettings, saveKey, startSignIn, stepOf } from "../src/posts/channel.ts";
import { fakeClient } from "./fake-client.ts";
import { fakeGoogle, KEY_FILE, type FakeGoogle } from "./fake-google.ts";
import { tempDir } from "./helpers.ts";

/** The one-click sign-ins for YouTube and Colab: the website's program (`api/sign-in.ts`), and EverLoop in the visitor's browser that uses it. */

const SITE = "https://everloop.example";
const ID = "123-abc.apps.googleusercontent.com";
/** Google wants another key for what agents use. */
const AGENTS = "456-def.apps.googleusercontent.com";
const SETTINGS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_AGENT_CLIENT_ID", "GOOGLE_AGENT_CLIENT_SECRET", "VERCEL_PROJECT_PRODUCTION_URL", "EVERLOOP_SITE"];

const real = globalThis.fetch;
/** What reached Google from the website itself. */
let sent: Array<{ url: string; form: Record<string, string> }> = [];
let g: FakeGoogle;

beforeEach(() => {
  g = fakeGoogle();
  sent = [];
  Object.assign(process.env, { GOOGLE_CLIENT_ID: ` ${ID}\n`, GOOGLE_CLIENT_SECRET: "secret-of-the-key", GOOGLE_AGENT_CLIENT_ID: AGENTS, GOOGLE_AGENT_CLIENT_SECRET: "secret-for-agents", VERCEL_PROJECT_PRODUCTION_URL: "everloop.example", EVERLOOP_SITE: SITE });
});
afterEach(() => {
  globalThis.fetch = real;
  for (const name of SETTINGS) delete process.env[name];
});

const asked = (form: Record<string, string> | string, headers: Record<string, string> = {}, of = "youtube") => new Request(`${SITE}/sign-in/${of}`, { method: "POST", headers: { host: "everloop.example", "sec-fetch-site": "same-origin", ...headers }, body: typeof form === "string" ? form : new URLSearchParams(form) });
const google = () =>
  void (globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, form: Object.fromEntries(new URLSearchParams(String(init.body))) });
    return g.fetcher(url, init);
  }) as typeof fetch);

/** The browser: it reaches the website's program and Google, and nobody else. */
const browser = (async (input: string, init: RequestInit = {}) => {
  if (!input.startsWith(SITE)) return g.fetcher(input, init);
  const of = /^\/sign-in\/(youtube|colab)$/.exec(new URL(input).pathname)![1]!;
  const headers = { host: "everloop.example", "sec-fetch-site": "same-origin" };
  if (!init.method) return GET(new Request(input, { headers }));
  assert.doesNotMatch(String(init.body), /secret/);
  const here = globalThis.fetch;
  google();
  try {
    return await POST(asked(String(init.body), {}, of));
  } finally {
    globalThis.fetch = here;
  }
}) as typeof fetch;

/** Google sends the browser back to the website. In this test the page that waits for that is on this computer. */
async function yes(begin: () => Promise<SigningIn>, id = ID) {
  const http = await import("node:http");
  const { syncBuiltinESMExports } = await import("node:module");
  const create = http.default.createServer;
  let waits: import("node:http").Server;
  http.default.createServer = ((...a: never[]) => (waits = create(...a))) as typeof create;
  syncBuiltinESMExports();
  try {
    const way = await begin();
    const q = new URL(way.url).searchParams;
    assert.equal(q.get("redirect_uri"), `${SITE}/google`);
    assert.equal(q.get("client_id"), id);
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
  await yes(() => startSignIn(o));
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
  await assert.rejects(yes(() => startSignIn(o)), /YouTube is still off for its key/);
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

test("Anthropic can renew the sign-in for Colab from outside, and nobody can do more than that", async () => {
  google();
  const outside = (form: Record<string, string>, of: string) => {
    const r = asked(form, {}, of);
    r.headers.delete("sec-fetch-site");
    return POST(r);
  };
  const renew = { grant_type: "refresh_token", refresh_token: "r", client_id: "somebody-else" };
  assert.deepEqual(await (await GET(asked("", {}, "colab"))).json(), { id: AGENTS });
  assert.equal(((await (await outside(renew, "colab")).json()) as { access_token: string }).access_token, "pass-2");
  assert.deepEqual(sent, [{ url: "https://oauth2.googleapis.com/token", form: { grant_type: "refresh_token", refresh_token: "r", client_id: AGENTS, client_secret: "secret-for-agents" } }]);

  sent = [];
  assert.equal((await outside(renew, "youtube")).status, 403, "a channel is only used while the office is open");
  assert.equal((await outside({ grant_type: "authorization_code", code: "c", code_verifier: "v", redirect_uri: "https://evil.example" }, "colab")).status, 403);
  assert.equal((await POST(asked(renew, { "sec-fetch-site": "cross-site" }, "colab"))).status, 403, "another website");
  assert.equal(sent.length, 0);

  delete process.env.GOOGLE_AGENT_CLIENT_SECRET;
  assert.deepEqual(await (await GET(asked("", {}, "colab"))).json(), { id: null }, "never the key for YouTube instead");
  assert.equal((await outside(renew, "colab")).status, 404);
  assert.deepEqual(await (await GET(asked(""))).json(), { id: ID });
});

test("Colab takes one click and the plan, and the vault gets no secret", async () => {
  const p = paths(tempDir());
  const f = fakeClient();
  const o = { paths: p, fetcher: browser, client: f.client };
  g.account.colabOn = false;
  await assert.rejects(yes(() => colab.startSignIn(o), AGENTS), /Colab is still off for its key/);
  assert.equal(colab.stepOf(colab.readConnection(p)), "key", "nothing is half connected");
  g.account.colabOn = true;

  await yes(() => colab.startSignIn(o), AGENTS);
  assert.equal(colab.stepOf(colab.readConnection(p)), "plan", "no key and nothing to turn on");
  await colab.choosePlan(o, { plan: "ai-pro", units: 200, limit: 100 });
  const { auth } = f.calls.find((c) => c.op.startsWith("vaults.credentials.create"))!.params;
  assert.deepEqual([auth.refresh.token_endpoint, auth.refresh.token_endpoint_auth, auth.refresh.client_id], [`${SITE}/sign-in/colab`, { type: "none" }, AGENTS]);
  assert.doesNotMatch(JSON.stringify([f.calls, colab.readConnection(p)]), /secret/);

  // Google ends all that one project may do at once, so what is disconnected first leaves the other one alone.
  await yes(() => startSignIn({ paths: p, fetcher: browser }));
  const revoked = () => g.calls.filter((c) => c === "POST oauth2.googleapis.com/revoke").length;
  assert.deepEqual([await colab.disconnect(o), revoked()], [false, 0]);
  assert.ok(f.ops().some((op) => op.startsWith("vaults.delete")));
  assert.deepEqual([await disconnect({ paths: p, fetcher: browser }), revoked()], [true, 1]);
});

test("a sign-in for Colab from the website does not work on a computer, which says what to do", async () => {
  const { writeFileSync, mkdirSync } = await import("node:fs");
  const p = paths(tempDir());
  mkdirSync(p.state, { recursive: true });
  writeFileSync(`${p.state}/google.json`, JSON.stringify({ key: { id: AGENTS, shared: true }, refresh: "from-the-website-too", read_at: "2026-12-29T00:00:00Z", limit: 100, vault_id: "vlt_1" }));
  delete process.env.EVERLOOP_SITE;
  await assert.rejects(colab.access({ paths: p, fetcher: browser }), /was connected on the website/);
  assert.equal(colab.stepOf(colab.readConnection(p)), "sign-in");
});
