import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PLACES } from "../../src/cli/live/menu.ts";
import { loadProject } from "../../src/config/load.ts";
import { provision } from "../../src/anthropic/provision.ts";
import { paths } from "../../src/paths.ts";
import { addRule, listRules } from "../../src/rules.ts";
import { setActiveTopic } from "../../src/topics.ts";
import { fakeClient, fakeSession } from "../../tests/fake-client.ts";
import { copyWorkspace } from "../../tests/helpers.ts";
import { handler } from "../server/http.ts";
import { Office } from "../server/office.ts";
import type { Action } from "../server/actions.ts";
import type { OfficeState } from "../server/types.ts";

const MINE = { managed_by: "everloop", everloop_topic: "video-upscaling" };
const now = () => new Date().toISOString();
const say = (text: string) => [{ type: "text", text }];

interface Answer {
  status: number;
  body: any;
  headers: Record<string, unknown>;
}

/** The office of a copied workspace, with a team in a pretend account. The limits are $10 a session and $10 a day. */
async function office(t: TestContext) {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  setActiveTopic(p, "video-upscaling");
  f.calls.length = 0;
  const commands: string[][] = [];
  const o = new Office({ client: f.client, paths: p, command: async (argv) => void commands.push(argv), openPath: () => {} });
  const server = createServer();
  const port = () => (server.address() as AddressInfo).port;
  server.on("request", handler({ office: o, port, page: (_, res) => res.end("the page") }));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => server.close());
  const own = `localhost:${port()}`;

  /** Not `fetch`, which does not let anyone choose the Host header. */
  const ask = (path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new Promise<Answer>((resolve, reject) => {
      const r = request({ port: port(), host: "127.0.0.1", path, method: options.method ?? "GET", headers: { Host: own, ...options.headers } }, async (res) => {
        const text = Buffer.concat(await Array.fromAsync(res)).toString();
        resolve({ status: res.statusCode!, headers: res.headers, body: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text });
      });
      r.on("error", reject).end(options.body);
    });
  const act = (action: Action) => ask("/api/do", { method: "POST", headers: { Origin: `http://${own}`, "X-EverLoop": "office" }, body: JSON.stringify(action) });
  const state = async (query = "") => (await ask(`/api/state${query}`)).body as OfficeState;
  /** A session that spent $3 of $6. */
  const session = (status: "running" | "idle") => {
    const s = fakeSession({ id: "sesn_1", metadata: MINE, status, created_at: now(), budget: { max_list_cost: { amount: "600" } }, usage: { list_cost: { amount: "300" }, active_seconds: 60 } });
    f.sessions.push(s);
    f.threads.push({ id: "t0", parent_thread_id: null, agent: { name: "everloop-video-upscaling-manager" }, status: "running", created_at: now(), updated_at: now(), usage: {} });
    f.history.push({ id: "a", type: "session.status_running", processed_at: now() }, { id: "b", type: "agent.message", content: say("Noise \x1b[2Jcomes first.\n\nThen compression."), processed_at: now() });
    return s;
  };
  return { p, f, o, own, ask, act, state, session, commands };
}

test("only the office itself gets in", async (t) => {
  const { own, ask, f } = await office(t);
  assert.equal((await ask("/", { headers: { Host: "evil.example" } })).status, 403);
  assert.equal((await ask("/api/state", { headers: { Host: `evil.example:${own.split(":")[1]}` } })).status, 403);

  const body = JSON.stringify({ action: "start", topic: "video-upscaling", usd: 2 } satisfies Action);
  const post = (headers: Record<string, string>) => ask("/api/do", { method: "POST", headers, body });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ Origin: `http://${own}` })).status, 403);
  assert.equal((await post({ Origin: "https://evil.example", "X-EverLoop": "office" })).status, 403);
  assert.ok(!f.ops().includes("sessions.create"));

  const page = await ask("/");
  assert.equal(page.body, "the page");
  assert.match(String(page.headers["content-security-policy"]), /img-src 'self' data: blob:;.*frame-ancestors 'none'/);
});

test("the state shows the running session, and what is new after that", async (t) => {
  const { state, session, f, o } = await office(t);
  assert.equal((await state()).session, null);
  // Nothing to load now: the office must still look again later.
  await state();
  session("running");
  await o.reload();
  const first = await state();
  assert.equal(first.session?.running, true);
  assert.equal(first.money?.todayUsd, 3);
  assert.deepEqual(first.session?.people.map((x) => x.name), ["Manager"]);
  const message = first.feed.find((x) => x.headline);
  assert.equal(message?.headline, "Noise comes first.");
  assert.doesNotMatch(message!.text, /\x1b/);

  f.history.push({ id: "c", type: "agent.message", content: say("Compression is next."), processed_at: now() });
  await o.reload();
  const later = await state(`?session=sesn_1&seq=${first.feed.at(-1)!.seq}`);
  assert.deepEqual(later.feed.map((x) => x.text), ["Compression is next."]);
});

test("the computers show pictures, files and commands of the team, and nothing else", async (t) => {
  const { state, session, f, o, ask, own } = await office(t);
  session("running");
  f.threads.push({ id: "t1", parent_thread_id: "t0", agent: { name: "everloop-video-upscaling-developer" }, status: "running", created_at: now(), updated_at: now(), usage: {} });
  const png = Buffer.from("not really a png");
  let n = 0;
  const step = (name: string, input: object, content?: object[], is_error = false) => {
    const id = `s${++n}`;
    const use = { id, type: "agent.tool_use", name, input, processed_at: now() };
    return content ? [use, { id: `r${n}`, type: "agent.tool_result", tool_use_id: id, content, is_error, processed_at: now() }] : [use];
  };
  const image = (media_type: string) => [{ type: "image", source: { type: "base64", media_type, data: png.toString("base64") } }];
  const steps = [
    ...step("write", { file_path: "/w/a.ts", content: "const a = 1;\nconst b = 2;" }, say("ok")),
    ...step("edit", { file_path: "/w/a.ts", old_string: "b = 2", new_string: "b = $&3" }, say("ok")),
    ...step("edit", { file_path: "/w/a.ts", old_string: "gone", new_string: "x" }, say("not found"), true),
    ...step("edit", { file_path: "/w/other.ts", old_string: "one", new_string: "two" }, say("ok")),
    ...step("read", { file_path: "/w/home.png" }, image("image/png")),
    ...step("read", { file_path: "/w/evil.svg" }, image("image/svg+xml")),
    ...step("read", { file_path: "/w/a.ts" }, say("const a = 1;")),
    ...step("bash", { command: "npm test" }),
  ];
  f.threadEvents.set("t1", steps);
  await o.reload();
  // The steps come a moment after the session itself.
  let screens = (await state()).screens;
  for (let i = 0; i < 50 && screens.length < 5; i++) screens = (await state()).screens;
  assert.deepEqual(screens.map((s) => [s.who, s.kind, s.title]), [
    ["Developer", "file", "/w/a.ts"],
    ["Developer", "file", "/w/a.ts"],
    ["Developer", "file", "/w/other.ts"],
    ["Developer", "picture", "/w/home.png"],
    ["Developer", "command", "npm test"],
  ]);
  const text = async (i: number) => (await ask(`/api/list?name=screen&session=sesn_1&id=${screens[i]!.id}`)).body;
  assert.deepEqual(await text(1), { text: "const a = 1;\nconst b = $&3;", change: { from: "b = 2", to: "b = $&3" } });
  assert.deepEqual(await text(2), { text: null, change: { from: "one", to: "two" } });
  assert.deepEqual(await text(4), { text: "npm test" });

  // The command is done. The same page of steps is read again, and nothing shows up twice.
  steps.push({ id: "r8", type: "agent.tool_result", tool_use_id: "s8", content: say("\x1b[31m2 failed\x1b[0m"), is_error: true, processed_at: now() } as never);
  await o.reload();
  for (let i = 0; i < 50 && !(await text(4)).output; i++);
  assert.deepEqual(await text(4), { text: "npm test", output: "2 failed", failed: true });
  assert.deepEqual((await state(`?session=sesn_1&screens=${screens.length}`)).screens, []);

  const picture = await ask(`/api/picture?session=sesn_1&id=${screens[3]!.id}`);
  assert.equal(picture.body, png.toString());
  assert.equal(picture.headers["content-type"], "image/png");
  assert.equal(picture.headers["x-content-type-options"], "nosniff");
  assert.equal(picture.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal((await ask("/api/picture?session=sesn_1&id=s6")).status, 404);
  assert.equal((await ask(`/api/picture?session=sesn_1&id=${screens[3]!.id}`, { headers: { Host: `evil.example:${own.split(":")[1]}` } })).status, 403);
});

test("a preview without a key says how to get one, and sends nothing", async (t) => {
  const before = process.env.EVERLOOP_VERCEL_TOKEN;
  delete process.env.EVERLOOP_VERCEL_TOKEN;
  t.after(() => before === undefined || (process.env.EVERLOOP_VERCEL_TOKEN = before));
  const { act, ask } = await office(t);
  await act({ action: "new-build", name: "bakery", goal: "A small website for a bakery.", askFirst: false });
  const { key, state, keyName } = (await ask("/api/list?name=preview&of=bakery")).body;
  assert.deepEqual([key, state, keyName], [false, "none", "EVERLOOP_VERCEL_TOKEN"]);
  assert.match((await act({ action: "preview", build: "bakery" })).body.error, /key from Vercel/);
  assert.match((await act({ action: "open-preview", build: "bakery" })).body.error, /no preview of this build yet/);
});

test("starting keeps to the limits, and to one session at a time", async (t) => {
  const { act, session, f } = await office(t);
  assert.match((await act({ action: "start", topic: "video-upscaling", usd: 50 })).body.error, /\$10/);
  assert.equal((await act({ action: "start", topic: "video-upscaling", usd: 4 })).status, 200);
  assert.equal(f.calls.find((c) => c.op === "sessions.create")!.params.budget.max_list_cost.amount, "400");

  session("running");
  f.calls.length = 0;
  await act({ action: "sync" }); // reads the sessions again
  const second = await act({ action: "start", topic: "video-upscaling", usd: 2 });
  assert.equal(second.status, 400);
  assert.match(second.body.error, /only one can run at a time/);
  assert.ok(!f.ops().includes("sessions.create"));
});

test("going over today's limit needs its own yes", async (t) => {
  const { act, session, state, f } = await office(t);
  session("running").usage.list_cost!.amount = "550";
  await state();
  const raise = { action: "raise", session: "sesn_1", usd: 9 } as const;
  assert.equal((await act(raise)).status, 400);
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));
  assert.equal((await act({ ...raise, overDaily: true })).body.said, "The session may now spend up to $15.00.");
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_1")!.params.budget.max_list_cost.amount, "1500");
});

test("messages go only to the session that was on the screen", async (t) => {
  const { act, session, state, f } = await office(t);
  session("running");
  await state();
  assert.match((await act({ action: "tell", session: "sesn_0", text: "Hello", now: false })).body.error, /not running any more/);
  assert.equal((await act({ action: "tell", session: "sesn_1", text: "Test 60 fps too", now: false })).status, 200);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_1")!.params), /Test 60 fps too/);
});

test("a rule is only removed if it is still the one that was shown", async (t) => {
  const { act, p } = await office(t);
  addRule(p, "tester", "Test on a phone.");
  assert.match((await act({ action: "remove-rule", role: "tester", index: 0, rule: "Another one." })).body.error, /nothing was removed/);
  assert.deepEqual(listRules(p, "tester"), ["Test on a phone."]);
  await act({ action: "remove-rule", role: "tester", index: 0, rule: "Test on a phone." });
  assert.deepEqual(listRules(p, "tester"), []);
});

test("saving a build starts nothing", async (t) => {
  const { act, ask, f } = await office(t);
  const saved = await act({ action: "new-build", name: "bakery-site", goal: "A small website for a bakery.", askFirst: true });
  assert.equal(saved.body.said, "bakery-site is saved. Nothing has started yet.");
  assert.deepEqual(f.ops().filter((op) => /create|update|send/.test(op)), []);
  assert.equal((await ask("/api/list?name=build&of=bakery-site")).body.needsApproval, true);
});

test("errors name places in the menus, not commands to type", async (t) => {
  const { act } = await office(t);
  const { error } = (await act({ action: "start", topic: "exploration", usd: 2 })).body;
  assert.doesNotMatch(error, /everloop /);
});

test("everything the CLI can do has its place here", () => {
  const code = ["Panel.tsx", "builds.tsx"].map((file) => readFileSync(join(import.meta.dirname, "../ui", file), "utf8")).join("");
  // `build` is the menu itself, `results` shows the experiments, and the offline demo needs no office.
  const elsewhere = ["build", "results", "demo"];
  assert.deepEqual(Object.keys(PLACES).filter((key) => !elsewhere.includes(key) && !code.includes(`PLACES.${key}.`) && !code.includes(`PLACES["${key}"]`)), []);
});
