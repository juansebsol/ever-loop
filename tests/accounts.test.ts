import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { checkAccount, forgetKey, hasAccount, isOwnKey, resultsRepository, signIn, useKey } from "../src/accounts.ts";
import { ANTHROPIC_KEY, createClient, credentialHint } from "../src/anthropic/client.ts";
import { isFromShell, keepSetting, loadEnvFile } from "../src/env.ts";
import { paths } from "../src/paths.ts";
import { VERCEL_KEY } from "../src/previews.ts";
import { writeState, readState } from "../src/state.ts";
import { fakeClient } from "./fake-client.ts";
import { copyWorkspace, tempDir } from "./helpers.ts";

const GITHUB_KEY = "EVERLOOP_GITHUB_TOKEN";
const MINE = [ANTHROPIC_KEY, GITHUB_KEY, VERCEL_KEY, "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

/** A copied workspace with a results repository, no keys, and pretend services that take one key each. */
function world(t: TestContext) {
  const root = copyWorkspace({ harness: false });
  const before = MINE.map((name) => [name, process.env[name]] as const);
  for (const name of MINE) delete process.env[name];
  t.after(() => {
    for (const name of MINE) keepSetting(root, name, null); // also forgets that they came from a file
    before.forEach(([name, value]) => value !== undefined && (process.env[name] = value));
  });
  const p = paths(root);
  const { lab } = p;
  writeFileSync(lab, `${readFileSync(lab, "utf8")}\nresults_repository:\n  url: https://github.com/example/results\n`);
  const online = { is: true };
  const asked: string[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push(url.hostname + url.pathname);
    if (!online.is) throw new TypeError("fetch failed");
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
    const key = (headers.get("authorization") ?? headers.get("x-api-key") ?? "").replace("Bearer ", "");
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const error = (status: number, type: string) => json(status, { type: "error", error: { type, message: type } });
    if (url.hostname === "api.anthropic.com") return key === "sk-good" ? json(200, { id: "agent_mine" }) : key === "sk-other" && url.pathname.includes("/agents/") ? error(404, "not_found_error") : error(401, "authentication_error");
    if (url.hostname === "api.github.com") return key.includes("good") ? json(200, { private: true }) : json(401, {});
    if (url.hostname === "api.vercel.com") return key === "vercel-good" ? json(200, { teams: [], projects: [] }) : json(403, { error: { message: "Not authorized" } });
    throw new Error(`nobody should ask ${url}`);
  }) as typeof fetch;
  const o = { paths: p, client: fakeClient().client, fetcher };
  const file = join(root, ".env");
  return { p, o, file, online, asked, text: () => (existsSync(file) ? readFileSync(file, "utf8") : "") };
}

test("one setting is written into .env, and everything else in it stays", (t) => {
  const { p, file } = world(t);
  const text = () => readFileSync(file, "utf8");
  keepSetting(p.root, GITHUB_KEY, "github_pat_1");
  assert.equal(text(), `${GITHUB_KEY}=github_pat_1\n`);
  assert.equal(statSync(file).mode & 0o777, 0o600, "nobody else on this computer can read it");

  const mine = `# My keys\nOTHER="a b"\n  export ${GITHUB_KEY} = 'old'\n\n${GITHUB_KEY}_2=x\n${GITHUB_KEY}=older\nLAST=1`;
  writeFileSync(file, mine, { mode: 0o644 });
  keepSetting(p.root, GITHUB_KEY, "github_pat_2");
  assert.equal(text(), `# My keys\nOTHER="a b"\n${GITHUB_KEY}=github_pat_2\n\n${GITHUB_KEY}_2=x\nLAST=1`);
  assert.equal(process.env[GITHUB_KEY], "github_pat_2");
  keepSetting(p.root, VERCEL_KEY, "v1");
  assert.match(text(), new RegExp(`\nLAST=1\n${VERCEL_KEY}=v1\n$`), "a last line without an end is not joined with it");
  keepSetting(p.root, GITHUB_KEY, null);
  assert.doesNotMatch(text(), new RegExp(`^${GITHUB_KEY}=`, "m"));
  assert.equal(process.env[GITHUB_KEY], undefined);
  assert.equal(statSync(file).mode & 0o777, 0o600);

  // Nothing that could start another line, or mean something else when it is read again.
  for (const bad of ["a\nEVERLOOP_HOME=/", "a b", 'a"', "a#b", "$(x)", ""]) assert.throws(() => keepSetting(p.root, VERCEL_KEY, bad), /does not look like a key/);
  assert.match(text(), new RegExp(`^${VERCEL_KEY}=v1$`, "m"));
});

test("a .env file that is a link stays one", (t) => {
  const { p, file } = world(t);
  const real = join(tempDir(), "keys");
  writeFileSync(real, "A=1\n");
  symlinkSync(real, file);
  keepSetting(p.root, VERCEL_KEY, "v1");
  assert.equal(readFileSync(real, "utf8"), `A=1\n${VERCEL_KEY}=v1\n`);
});

test("a key is tried before it is kept, and never replaces one that works with one that does not", async (t) => {
  const { p, o, text, online } = world(t);
  for (const [of, good, bad, why] of [
    ["github", "github_pat_good", "github_pat_bad", /GitHub rejected the token/],
    ["vercel", "vercel-good", "vercel-bad", /did not accept the key/],
    ["anthropic", "sk-good", "sk-bad", /mistyped, expired or was deleted/],
  ] as const) {
    assert.equal(isOwnKey(p, of), false);
    await assert.rejects(useKey(o, of, bad), why);
    assert.doesNotMatch(text(), new RegExp(bad));
    assert.match(await useKey(o, of, good), /It is saved on this computer/);
    assert.equal(isOwnKey(p, of), true);
    await assert.rejects(useKey(o, of, bad), why);
    assert.match(text(), new RegExp(`=${good}$`, "m"));
  }
  assert.equal(credentialHint(), ANTHROPIC_KEY);
  assert.equal(createClient().apiKey, "sk-good");
  assert.match(await useKey(o, "github", "ghp_good"), /But the token is not a fine-grained one/);

  online.is = false;
  await assert.rejects(useKey(o, "github", "github_pat_good2"), /could not reach GitHub/);
  assert.equal((await checkAccount(o, "github")).state, "unsure", "without a connection nobody knows");
  assert.equal((await checkAccount(o, "vercel")).state, "unsure");

  forgetKey(p, "vercel");
  assert.equal(hasAccount(p, "vercel"), false);
  assert.throws(() => forgetKey(p, "vercel"), /no key/);
  assert.deepEqual(await checkAccount(o, "vercel"), { state: "none", says: "Not connected." });
});

test("a key of another Anthropic workspace is refused, because the team is not there", async (t) => {
  const { p, o, text } = world(t);
  writeState(p, "video-upscaling", { ...readState(p, "video-upscaling"), agent_id: "agent_mine" });
  await assert.rejects(useKey(o, "anthropic", "sk-other"), /another workspace or account than the one of your team/);
  assert.equal(text(), "");
  await useKey(o, "anthropic", "sk-good");
});

test("a key from the terminal counts, and is not changed here", async (t) => {
  const { p, o, text } = world(t);
  process.env[GITHUB_KEY] = "github_pat_good";
  loadEnvFile(p.root);
  assert.ok(isFromShell(GITHUB_KEY));
  assert.match((await checkAccount(o, "github")).says, /reaches your repository example\/results/);
  await assert.rejects(useKey(o, "github", "github_pat_good2"), /is set in the terminal/);
  assert.throws(() => forgetKey(p, "github"), /no key/);
  assert.equal(text(), "");

  process.env.ANTHROPIC_API_KEY = "sk-from-shell";
  await assert.rejects(signIn(p, { command: ["false"] }), /ANTHROPIC_API_KEY is set in the terminal/);
});

test("signing in replaces a key that was entered, unless it does not work", async (t) => {
  const { p, o } = world(t);
  await useKey(o, "anthropic", "sk-good");
  const run = (code: string, more = {}) => signIn(p, { command: [process.execPath, "-e", code], quiet: true, ...more });
  await assert.rejects(run("process.exit(3)"), /the sign-in did not work/);
  await assert.rejects(signIn(p, { command: ["no-such-program-here"], quiet: true }), /is not on this computer\. Use a key instead/);
  await assert.rejects(run("setTimeout(() => {}, 60000)", { signal: AbortSignal.timeout(80) }), /nobody signed in/);
  assert.equal(isOwnKey(p, "anthropic"), true);
  await run("");
  assert.equal(isOwnKey(p, "anthropic"), false);
});

test("without a results repository, the one of whoever has the key is found and kept", async (t) => {
  const { p, o } = world(t);
  writeFileSync(p.lab, readFileSync(p.lab, "utf8").replace(/\nresults_repository:[\s\S]*$/, "\n"));
  assert.equal(resultsRepository(p), null);
  let there = false;
  const fetcher = (async (input: string | URL | Request) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/user") return Response.json({ login: "sam" });
    return pathname.startsWith("/repos/sam/ever-loop-results") && there ? Response.json({ private: true }) : Response.json({ message: "Not Found" }, { status: 404 });
  }) as typeof fetch;
  await assert.rejects(useKey({ ...o, fetcher }, "github", "github_pat_good"), /ever-loop-results/);
  assert.deepEqual([resultsRepository(p), hasAccount(p, "github")], [null, false], "nothing is kept that does not work");
  there = true;
  await useKey({ ...o, fetcher }, "github", "github_pat_good");
  assert.equal(resultsRepository(p)?.url, "https://github.com/sam/ever-loop-results");
  assert.match(readFileSync(p.lab, "utf8"), /# Settings shared/, "the comments in the file stay");
});
