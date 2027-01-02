import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { PLACES } from "../../src/cli/live/menu.ts";
import { loadProject } from "../../src/config/load.ts";
import { CONNECTIONS } from "../../src/connections.ts";
import { changeMedia, readMedia } from "../../src/media/connection.ts";
import { provision } from "../../src/anthropic/provision.ts";
import { createBuild } from "../../src/builds.ts";
import { keepSetting } from "../../src/env.ts";
import { RemoteMemoryBackend } from "../../src/memory/backend.ts";
import { paths } from "../../src/paths.ts";
import { addFloor, changeAgent, readFloor } from "../../src/floors.ts";
import { readSettings } from "../../src/posts/channel.ts";
import { addRule, listRules } from "../../src/rules.ts";
import { readState, writeState } from "../../src/state.ts";
import { setActiveTopic } from "../../src/topics.ts";
import { fakeClient, fakeSession } from "../../tests/fake-client.ts";
import { comeBack, fakeGoogle, KEY_FILE, MADE, wav } from "../../tests/fake-google.ts";
import { fakeElevenLabs } from "../../tests/fake-elevenlabs.ts";
import { fakeGithub } from "../../tests/fake-github.ts";
import { copyWorkspace, newWorkspace, writeSkill } from "../../tests/helpers.ts";
import { handler } from "../server/http.ts";
import { Office, type OfficeOptions } from "../server/office.ts";
import type { Action } from "../server/actions.ts";
import { freeName, slugOf, titleFrom } from "../../src/names.ts";
import type { AccountRow, AccountTeamsInfo, BackupInfo, BackupList, BuildInfo, CalendarItem, ChannelInfo, FloorIdeas, GpuInfo, MediaInfo, NarratorInfo, NewWork, OfficeState, PostsInfo, Ready, ResultInfo, ScriptsInfo } from "../server/types.ts";

const MINE = { managed_by: "everloop", everloop_topic: "video-upscaling" };
const now = () => new Date().toISOString();
const say = (text: string) => [{ type: "text", text }];

interface Answer {
  status: number;
  body: any;
  headers: Record<string, unknown>;
}

/** The office of a copied workspace, with a team in a pretend account. The limits are $10 a session and $10 a day. */
/** `connect`: the office makes a new connection by itself, such as after a backup. Without this it would be one to the real account. */
async function office(t: TestContext, more: Partial<OfficeOptions> = {}) {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  setActiveTopic(p, "video-upscaling");
  f.calls.length = 0;
  const commands: string[][] = [];
  const g = fakeGoogle();
  const o = new Office({ client: f.client, paths: p, connect: () => f.client, command: async (argv) => void commands.push(argv), openPath: () => {}, fetcher: g.fetcher, works: true, ...more });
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
  return { p, f, g, o, own, ask, act, state, session, commands };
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

test("before a session goes on, the page says what its team does not know", async (t) => {
  const { p, f, ask, session } = await office(t);
  const s = session("idle");
  s.agent = f.snapshot("agent_manager");
  const changes = async () => (await ask("/api/list?name=changes&topic=video-upscaling&session=sesn_1")).body;
  assert.deepEqual(await changes(), []);
  changeAgent(p, "research", "developer", { effort: "low" });
  assert.deepEqual(await changes(), [{ who: "Developer", what: "low thinking instead of high" }]);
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
  const { key, state } = (await ask("/api/list?name=preview&of=bakery")).body;
  assert.deepEqual([key, state], [false, "none"]);
  assert.match((await act({ action: "preview", build: "bakery" })).body.error, /key from Vercel \(choose "Settings › Accounts"\)/);
  assert.match((await act({ action: "open-preview", build: "bakery" })).body.error, /no preview of this build yet/);
});

test("keys are entered in the office: tried first, kept on this computer, and never shown again", async (t) => {
  const names = ["EVERLOOP_ANTHROPIC_KEY", "EVERLOOP_VERCEL_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
  const before = names.map((name) => [name, process.env[name]] as const);
  for (const name of names) delete process.env[name];
  const second = fakeClient();
  const services = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const good = JSON.stringify([...new Headers(init?.headers)]).includes("good-key");
    return new Response(JSON.stringify(good ? { id: "agent_manager", teams: [], projects: [] } : { type: "error", error: { type: "authentication_error", message: "no" } }), { status: good ? 200 : 401, headers: { "content-type": "application/json", host: url.host } });
  }) as typeof fetch;
  const { p, o, ask, act } = await office(t, { fetcher: services, connect: () => second.client, signIn: [process.execPath, "-e", ""] });
  t.after(() => {
    for (const [name, value] of before) {
      keepSetting(p.root, name, null);
      if (value !== undefined) process.env[name] = value;
    }
  });
  const file = () => readFileSync(join(p.root, ".env"), "utf8");
  // Only this one: whether there is a sign-in for Anthropic depends on the computer.
  const broken = async () => (await ask("/api/list?name=broken")).body.filter((id: string) => id === "vercel");
  const one = async (of: string) => (await ask(`/api/list?name=account&of=${of}`)).body;

  const list = (await ask("/api/list?name=accounts")).body as AccountRow[];
  assert.deepEqual(list.map((a) => a.id).sort(), Object.keys(CONNECTIONS).sort(), "every account is on the page");
  assert.equal(list[2]!.how, null);
  assert.equal((await one("vercel")).state, "none");

  assert.match((await act({ action: "account-key", of: "vercel", key: "wrong-key" })).body.error, /did not accept the key/);
  assert.equal((await one("vercel")).state, "none");
  assert.match((await act({ action: "account-key", of: "vercel", key: "good-key\nEVERLOOP_HOME=/" })).body.error, /That is not a key/);
  assert.match((await act({ action: "account-key", of: "vercel", key: "good-key" })).body.said, /saved on this computer/);
  assert.deepEqual(await broken(), []);
  assert.match(file(), /^EVERLOOP_VERCEL_TOKEN=good-key$/m);
  const works = await one("vercel");
  assert.deepEqual([works.state, works.own], ["works", true]);
  const rows = (await ask("/api/list?name=accounts")).body;
  for (const seen of [works, rows, await ask("/api/state")]) assert.doesNotMatch(JSON.stringify(seen), /good-key/);
  assert.equal((await ask("/api/do", { method: "POST", headers: { Origin: "https://evil.example", "X-EverLoop": "office" }, body: JSON.stringify({ action: "account-forget", of: "vercel" }) })).status, 403);

  // Another key for Anthropic counts at once, for everything the office does.
  assert.match((await act({ action: "account-key", of: "anthropic", key: "wrong-key" })).body.error, /did not accept it/);
  assert.notEqual(o.client, second.client);
  await act({ action: "account-key", of: "anthropic", key: "good-key" });
  assert.equal(o.client, second.client);
  // Signing in with the browser takes its place.
  assert.match((await act({ action: "account-sign-in" })).body.said, /signed in/);
  assert.doesNotMatch(file(), /ANTHROPIC/);

  // A key that the service has taken back is noticed, and one that was never there is not.
  keepSetting(p.root, "EVERLOOP_VERCEL_TOKEN", "taken-back");
  assert.deepEqual(await broken(), ["vercel"]);
  await act({ action: "account-forget", of: "vercel" });
  assert.equal((await one("vercel")).state, "none");
  assert.deepEqual(await broken(), []);
});

test("starting keeps to the limits", async (t) => {
  const { act, f } = await office(t);
  assert.match((await act({ action: "start", topic: "video-upscaling", usd: 50 })).body.error, /\$10/);
  assert.ok(!f.ops().includes("sessions.create"));
  assert.equal((await act({ action: "start", topic: "video-upscaling", usd: 4 })).status, 200);
  assert.equal(f.calls.find((c) => c.op === "sessions.create")!.params.budget.max_list_cost.amount, "400");
});

test("floors work at the same time, and a session at work counts as if it had spent its whole cap", async (t) => {
  const { act, session, state, f, p, o } = await office(t);
  session("running"); // spent $3 of $6, so $4 of the $10 for today are left
  await act({ action: "new-build", name: "bakery", goal: "A small website for a bakery.", askFirst: false });
  await provision({ client: f.client, paths: p, project: loadProject(p, "bakery") });
  await o.reload();
  const { building, money } = await state("?floor=websites");
  assert.deepEqual([building!.todayUsd, building!.runningUsd, building!.leftTodayUsd, money!.leftTodayUsd], [3, 3, 4, 4]);

  f.calls.length = 0;
  assert.match((await act({ action: "start", topic: "video-upscaling", usd: 1 })).body.error, /working on that already/);
  assert.match((await act({ action: "start", topic: "bakery", usd: 5 })).body.error, /\$/);
  assert.ok(!f.ops().includes("sessions.create"));
  assert.equal((await act({ action: "start", topic: "bakery", usd: 4 })).status, 200);
  assert.equal(f.calls.filter((c) => c.op === "sessions.create").length, 1);
});

test("each floor shows its own session, team and money", async (t) => {
  const { act, session, state, ask, f, o } = await office(t);
  session("running");
  await act({ action: "new-build", name: "bakery", goal: "A small website for a bakery.", askFirst: false });
  f.sessions.push(fakeSession({ id: "sesn_2", metadata: { managed_by: "everloop", everloop_topic: "bakery" }, status: "idle", created_at: now(), usage: { list_cost: { amount: "200" } } }));
  await o.reload();
  assert.equal((await state()).floor, "research", "the floor at work is shown first");
  const [research, websites] = [await state("?floor=research"), await state("?floor=websites")];
  assert.deepEqual([research.session?.id, websites.session?.id, websites.session?.running], ["sesn_1", "sesn_2", false]);
  const floors = new Map(websites.building!.floors.map((x) => [x.id, x]));
  assert.deepEqual([...floors.values()].map((x) => [x.id, x.monthUsd, x.atWork.map((s) => s.id)]), [["websites", 2, []], ["research", 3, ["sesn_1"]]]);
  assert.deepEqual(floors.get("websites")!.agents.map((a) => `${a.count} ${a.name}`), ["1 Manager", "1 Researcher", "1 Designer", "1 Developer", "1 Tester"]);
  assert.equal(websites.building!.monthUsd, 5);
  const rows = async (query: string) => (await ask(`/api/list?name=sessions${query}`)).body.map((x: { id: string }) => x.id);
  assert.deepEqual([await rows("&floor=websites"), (await rows("")).length], [["sesn_2"], 2]);
});

test("floors, agents and limits can be changed, and that sends nothing to Anthropic", async (t) => {
  const { act, state, f, p } = await office(t);
  f.calls.length = 0;
  const ok = async (action: Action) => {
    const { status, body } = await act(action);
    assert.equal(status, 200, body.error);
    return body.said as string;
  };
  const refused = async (action: Action, why: RegExp) => assert.match((await act(action)).body.error, why);
  const floor = async (id: string) => (await state()).building!.floors.find((x) => x.id === id);

  await ok({ action: "add-floor", name: "Social media", kind: "custom" });
  assert.deepEqual((await floor("social-media"))!.agents.map((a) => a.agent), ["manager"]);
  await refused({ action: "add-floor", name: "Social media", kind: "custom" }, /already/);
  await ok({ action: "add-floor", name: "Media Team", kind: "production" });
  const media = (await floor("media-team"))!;
  assert.deepEqual([media.videos, media.agents.map((a) => a.name)], [true, ["Manager", "Script Writer", "Generative Artist", "Video Editor"]]);
  assert.equal(await ok({ action: "change-kind", floor: "media-team", kind: "software", keep: ["script-writer"] }), "Media Team is a Websites floor now.");
  const site = (await floor("media-team"))!;
  assert.deepEqual([site.work, site.agents.map((a) => a.name)], ["software", ["Manager", "Researcher", "Designer", "Developer", "Tester", "Script Writer"]]);
  await refused({ action: "undo-kind", floor: "social-media" }, /can't be undone/);
  await ok({ action: "undo-kind", floor: "media-team" });
  assert.deepEqual(await floor("media-team"), media, "as it was");
  await refused({ action: "undo-kind", floor: "media-team" }, /can't be undone/);
  await refused({ action: "change-kind", floor: "research", kind: "software" }, /at work|floor of its own/);
  await refused({ action: "floor-videos", floor: "media-team", on: true }, /connect YouTube first/i);
  await ok({ action: "hire", floor: "social-media", name: "Trend spotter", job: "Finds what people talk about this week.", can: ["web"], model: "claude-haiku-5-5", effort: "low" });
  await ok({ action: "change-agent", floor: "social-media", agent: "trend-spotter", model: "claude-sonnet-5-6", effort: "medium", count: 2 });
  const agent = (await floor("social-media"))!.agents[1]!;
  assert.deepEqual([agent.name, agent.role, agent.count, agent.model, agent.effort, agent.can], ["Trend spotter", null, 2, "claude-sonnet-5-6", "medium", ["web"]]);
  assert.equal((await act({ action: "hire", floor: "social-media", name: "Spy", job: "Something.", can: [], model: "gpt" as never, effort: "low" })).status, 400);

  await ok({ action: "change-floor", floor: "social-media", sessionUsd: 5, houseRules: "Write in Spanish." });
  const changed = (await floor("social-media"))!;
  assert.deepEqual([changed.sessionUsd, changed.houseRules], [5, "Write in Spanish."]);
  await refused({ action: "limits", sessionUsd: 10, dailyUsd: 4, monthlyUsd: 250 }, /at least/);
  await ok({ action: "limits", sessionUsd: 8, dailyUsd: 40, monthlyUsd: 200 });
  await act({ action: "change-floor", floor: "social-media", monthlyUsd: 20 } as never);
  assert.deepEqual(readFloor(p, "social-media").budget, { session_usd: 5 }, "days and months belong to the building");
  const { building } = await state();
  assert.deepEqual([building!.sessionUsd, building!.dailyUsd, building!.monthlyUsd], [8, 40, 200]);

  await ok({ action: "dismiss", floor: "social-media", agent: "trend-spotter" });
  assert.equal((await floor("social-media"))!.agents.length, 1);
  assert.match(await ok({ action: "close-floor", floor: "social-media" }), /removed/);
  assert.equal(await floor("social-media"), undefined, "one that was never used is gone");
  assert.deepEqual(f.ops().filter((op) => /create|update|send/.test(op)), []);
});

test("skills are turned on for an agent, and that sends nothing to Anthropic", async (t) => {
  const { act, ask, state, f, p } = await office(t);
  f.calls.length = 0;
  const agent = async (id: string) => (await state()).building!.floors.find((x) => x.id === "websites")!.agents.find((a) => a.agent === id)!;
  // A designer starts with one, and it can be turned off like any other.
  const { TASTE } = await import("../../src/people.ts");
  assert.deepEqual((await ask("/api/list?name=skills")).body.skills.map((s: { id: string }) => s.id), [TASTE]);
  writeSkill(p.root, "house-style", "Whenever you write a text that customers will read");
  writeSkill(p.root, "charts", "Whenever numbers become a picture", { "draw.py": "print(1)" });
  const { skills, groups, suits, readers } = (await ask("/api/list?name=skills")).body;
  assert.deepEqual(skills.map((s: { id: string; programs: boolean }) => [s.id, s.programs]), [["charts", true], [TASTE, false], ["house-style", false]]);
  assert.ok(Object.values(suits).every((id) => id === null || groups.some((g: { id: string }) => g.id === id)));
  assert.deepEqual(readers, ["researcher"]);

  assert.deepEqual((await agent("designer")).skills, [TASTE]);
  assert.equal((await act({ action: "change-agent", floor: "websites", agent: "designer", skills: ["house-style", "charts"] })).status, 200);
  assert.equal((await act({ action: "change-agent", floor: "websites", agent: "manager", skills: ["house-style"] })).status, 200);
  assert.deepEqual([(await agent("designer")).skills, (await agent("manager")).skills], [["charts", "house-style"], ["house-style"]]);
  assert.match((await act({ action: "change-agent", floor: "websites", agent: "tester", skills: ["nothing"] })).body.error, /there is no skill/i);
  assert.equal((await act({ action: "change-agent", floor: "websites", agent: "tester", skills: ["../rules"] })).status, 400);
  await act({ action: "change-agent", floor: "websites", agent: "designer", skills: [] });
  assert.deepEqual((await agent("designer")).skills, []);
  assert.deepEqual(f.ops().filter((op) => /create|update|send/.test(op)), []);
});

test("a floor with work on it is closed, not removed, and never while somebody is there", async (t) => {
  const { act, state, f, o } = await office(t);
  await act({ action: "new-build", name: "bakery", goal: "A small website for a bakery.", askFirst: false });
  const s = fakeSession({ id: "sesn_2", metadata: { managed_by: "everloop", everloop_topic: "bakery" }, status: "running", created_at: now() });
  f.sessions.push(s);
  await o.reload();
  assert.match((await act({ action: "close-floor", floor: "websites" })).body.error, /at work/);
  s.status = "idle";
  await o.reload();
  assert.match((await act({ action: "close-floor", floor: "websites" })).body.said, /kept/);
  const { building, floor } = await state("?floor=websites");
  assert.ok(building!.floors.find((x) => x.id === "websites")!.closed);
  assert.equal(floor, "research", "a closed floor is not shown");
  assert.match((await act({ action: "start", topic: "bakery", usd: 1 })).body.error, /closed/);
  assert.equal((await act({ action: "open-floor", floor: "websites" })).status, 200);
});

test("closing or removing a floor can be undone right after", async (t) => {
  const { act, state, p } = await office(t);
  const names = async () => (await state()).building!.floors.map((x) => `${x.name}${x.closed ? " (closed)" : ""}`);
  await act({ action: "add-floor", name: "By mistake", kind: "software" });
  await act({ action: "new-build", floor: "websites", name: "bakery", goal: "A small website for a bakery.", askFirst: false });
  const before = await names();
  for (const [floor, how] of [["by-mistake", /removed/], ["websites", /closed/]] as const) {
    const file = readFileSync(join(p.floors, `${floor}.yaml`), "utf8");
    assert.match((await act({ action: "close-floor", floor })).body.said, how);
    assert.notDeepEqual(await names(), before);
    assert.match((await act({ action: "undo-close", floor: "research" })).body.error, /can't be brought back/);
    assert.match((await act({ action: "undo-close", floor })).body.said, /is back/);
    assert.deepEqual(await names(), before, "at the same place in the building");
    assert.equal(readFileSync(join(p.floors, `${floor}.yaml`), "utf8"), file);
    assert.match((await act({ action: "undo-close", floor })).body.error, /can't be brought back/, "only once");
  }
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

test("Google is connected step by step, and only a click in the office opens its sign-in page", async (t) => {
  const { ask, act, state, f, g } = await office(t);
  const gpu = async () => (await ask("/api/list?name=gpu")).body as GpuInfo;
  assert.equal((await gpu()).step, "key");
  assert.equal((await state()).gpu, false);
  assert.match((await act({ action: "gpu-key", file: "not a key" })).body.error, /not the file from Google/);
  await act({ action: "gpu-key", file: KEY_FILE });
  assert.equal((await gpu()).project, "personal-mode-app-1");
  for (const site of [undefined, "cross-site", "none"]) assert.equal((await ask("/api/google", { headers: site ? { "Sec-Fetch-Site": site } : {} })).status, 403);

  g.account.colabOn = false;
  const click = async () => (await ask("/api/google", { headers: { "Sec-Fetch-Site": "same-origin" } })) as { status: number; headers: { location?: string } };
  const old = await click();
  assert.match(old.headers.location!, /^https:\/\/accounts\.google\.com\//);
  const { status, headers } = await click();
  assert.equal(status, 302);
  await assert.rejects(comeBack(old.headers.location!), "a page that was opened before leads nowhere");
  assert.deepEqual([(await gpu()).signingIn, (await gpu()).problem], [true, null]);
  assert.match(await comeBack(headers.location!, { error: "access_denied" }), /Nothing was shared/);
  assert.match((await gpu()).problem!, /did not allow it/);
  await comeBack((await click()).headers.location!);
  const off = await gpu();
  assert.deepEqual([off.step, off.problem, off.signingIn], ["colab", null, false]);
  assert.match(off.colabPage!, /colaboratory\.googleapis\.com\?project=personal-mode-app-1$/);

  g.account.colabOn = true;
  await new Promise((r) => setTimeout(r, 3100)); // it does not ask Google more often than that
  const on = await gpu();
  assert.deepEqual([on.step, on.tier, on.cards], ["plan", "pro", ["T4", "L4", "G4"]]);
  assert.match((await act({ action: "gpu-plan", plan: "ai-pro", units: 200, limit: 500 })).body.error, /between 1 and 200/);
  await act({ action: "gpu-plan", plan: "ai-pro", units: 200, limit: 150 });
  assert.equal((await gpu()).step, "ready");
  assert.equal((await state()).gpu, true);

  assert.match((await act({ action: "gpu-try" })).body.said, /It works: Tesla T4 with 15 GB/);
  assert.equal(g.machines.size, 0);
  await act({ action: "gpu-floors", floors: ["websites"] });
  assert.deepEqual((await gpu()).floors.filter((x) => x.on).map((x) => x.id), ["websites"]);
  assert.doesNotMatch(JSON.stringify(await gpu()), /lasting-|pass-|secret-of/, "the sign-in never reaches the browser");
  await act({ action: "gpu-disconnect" });
  assert.equal((await gpu()).step, "key");
  assert.ok(f.ops().some((op) => op.startsWith("vaults.delete")));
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
  assert.equal(saved.body.said, '"Bakery site" is saved under Builds. Nothing has started.');
  assert.deepEqual(f.ops().filter((op) => /create|update|send/.test(op)), []);
  assert.equal((await ask("/api/list?name=build&of=bakery-site")).body.needsApproval, true);
});

test("errors name places in the menus, not commands to type", async (t) => {
  const { act } = await office(t);
  const { error } = (await act({ action: "start", topic: "exploration", usd: 10.5 })).body;
  assert.match(error, /10/);
  assert.doesNotMatch(error, /everloop |--/);
});

test("a job is given on one page: named, saved with its files and started, with the team that is there", async (t) => {
  const { p, f, own, ask, act, state } = await office(t);
  const studio = addFloor(p, "Studio", "production").id;
  const work = async () => (await ask(`/api/list?name=new-work&floor=${studio}`)).body as NewWork;
  const form = await work();
  assert.deepEqual([form.money.sessionUsd, form.media, form.taken.includes("video-upscaling")], [10, null, true]);
  assert.deepEqual(f.ops().filter((op) => /create|update/.test(op)), [], "looking at the form makes nothing");

  const goal = "Research movie, niche ideas for YouTube channel that monetizable";
  const title = titleFrom(goal);
  const name = freeName(slugOf(title), form.taken);
  assert.deepEqual([title, name], ["Research movie niche ideas", "research-movie-niche-ideas"]);
  assert.equal((await act({ action: "new-build", floor: studio, name, title, goal, askFirst: false })).body.said, `"${title}" is saved under Jobs. Nothing has started.`);
  const add = (file: string, headers: Record<string, string> = { Origin: `http://${own}`, "X-EverLoop": "office" }) => ask(`/api/build/file?${new URLSearchParams({ build: name, name: file })}`, { method: "POST", headers, body: "hello" });
  assert.equal((await add("a.txt", {})).status, 403);
  assert.equal((await add("My logo.svg")).status, 200);
  for (const bad of ["../../evil.txt", "/etc/x", "..", "", ".env", "id_rsa.pem", "a\\b"]) assert.equal((await add(bad)).status, 400, bad);
  assert.deepEqual(readdirSync(join(p.builds, name, "files")), ["My logo.svg"]);

  const started = await act({ action: "start", topic: name, usd: 4, withoutPublishing: true });
  assert.equal(started.status, 200, started.body.error);
  assert.match(started.body.said, /^Started\./);
  assert.equal(f.ops().filter((op) => op === "agents.create").length, 4, "the team of the floor is set up on the way, without a question");
  const { params } = f.calls.findLast((c) => c.op === "sessions.create")!;
  assert.equal(params.budget.max_list_cost.amount, "400");
  assert.ok(params.resources.some((r: any) => /files\.tar\.gz/.test(r.mount_path)));

  // The next job is done by the same people, and does not take the name of the first one.
  const next = await work();
  assert.equal(freeName(slugOf(title), next.taken), `${name}-2`);
  await act({ action: "new-build", floor: studio, name: `${name}-2`, title, goal, askFirst: false });
  await act({ action: "start", topic: `${name}-2`, usd: 4, withoutPublishing: true });
  assert.equal(f.ops().filter((op) => op === "agents.create").length, 4);
  assert.ok((await state()).building!.floors.some((x) => x.id === studio && x.used));
});

test("a new topic is named by its title", async (t) => {
  const { act, commands } = await office(t);
  const { said } = (await act({ action: "new-topic", title: "What drains batteries", goal: "Find out what drains the batteries of old phones" })).body;
  assert.match(said, /The topic "What drains batteries" is created/);
  assert.deepEqual(commands, [["topic", "new", "what-drains-batteries", "--title", "What drains batteries", "--goal", "Find out what drains the batteries of old phones"]]);
});

test("the teams in the account are shown, and what is left over can be removed", async (t) => {
  const { p, f, ask, act } = await office(t);
  const teams = async () => (await ask("/api/list?name=account-teams")).body as AccountTeamsInfo;
  createBuild(p, { name: "old-site", goal: "A small website for a bakery." });
  const created = await f.client.beta.agents.create({ name: "everloop-old-site-manager", metadata: { managed_by: "everloop", everloop_topic: "old-site", everloop_role: "manager" } } as never);
  writeState(p, "old-site", { ...readState(p, "old-site"), agent_id: created.id, agent_version: 1 });
  const before = await teams();
  assert.deepEqual(before.inUse.map((x) => [x.title, x.state]), [["Websites", "With the first job"], ["Efficient AI video upscaling for 4-8 GB consumer GPUs", "Ready"]]);
  assert.deepEqual(before.leftOver.map((x) => [x.title, x.people.map((a) => a.name), x.free]), [["Old site", ["Manager"], true]]);
  assert.deepEqual(before.elsewhere, []);
  assert.equal((await act({ action: "remove-teams", group: "leftOver" })).body.said, "Removed 1 agent. Only your team is left.");
  assert.deepEqual([...f.archived], [created.id]);
  assert.deepEqual((await teams()).leftOver, []);
  assert.equal((await act({ action: "remove-teams", group: "inUse" } as never)).status, 400);
});

test("everything the CLI can do has its place here", () => {
  const code = ["Panel.tsx", "settings.tsx", "builds.tsx", "floors.tsx", "skills.tsx"].map((file) => readFileSync(join(import.meta.dirname, "../ui", file), "utf8")).join("");
  // `build` is the menu itself, `floors` the building, `results` shows the experiments, and the offline demo runs in a terminal.
  const elsewhere = ["build", "floors", "results", "demo"];
  assert.deepEqual(Object.keys(PLACES).filter((key) => !elsewhere.includes(key) && !code.includes(`PLACES.${key}.`) && !code.includes(`PLACES["${key}"]`)), []);
});

test("a video goes from the team to the channel, and nothing goes out without a yes", async (t) => {
  const { p, f, g, o, own, ask, act, state } = await office(t);
  const channel = async () => (await ask("/api/list?name=channel")).body as ChannelInfo;
  const posts = async () => (await ask("/api/list?name=posts")).body as PostsInfo;
  const click = async () => (await ask("/api/google?for=youtube", { headers: { "Sec-Fetch-Site": "same-origin" } })).headers as { location: string };

  const studio = addFloor(p, "Studio", "custom").id;
  createBuild(p, { name: "bread-video", floor: studio, goal: "A video about baking bread", askFirst: false });
  const film = Buffer.concat([Buffer.from("\0\0\0\x20ftypisom", "latin1"), Buffer.alloc(5000, 7)]);
  const file = (id: string, filename: string, content: string | Buffer, created_at = now()) => f.files.push({ id, filename, content, size_bytes: content.length, created_at, downloadable: true });
  const session = fakeSession({ id: "sesn_v", metadata: { managed_by: "everloop", everloop_topic: "bread-video" }, status: "idle", created_at: now(), usage: { list_cost: { amount: "100" }, active_seconds: 60 } });
  f.sessions.push(session);
  file("v1", "bread.mp4", film);
  file("j1", "post-bread.json", JSON.stringify({ video: "bread.mp4", title: "Bread in five steps", description: "How to", ai: false, by: "Social media manager" }));

  assert.equal((await channel()).step, "key");
  await act({ action: "channel-key", file: KEY_FILE });
  assert.equal((await ask("/api/google?for=youtube", { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
  await comeBack((await click()).location);
  assert.deepEqual([(await channel()).step, (await channel()).title], ["limit", "EverLoop"]);
  await o.reload();
  assert.equal((await posts()).posts.length, 0, "nothing is taken in before the channel is connected");
  await act({ action: "channel-connect", aDay: 1, floors: [studio] });
  await o.reload();
  await o.look();
  const [post] = (await posts()).posts;
  assert.deepEqual([post!.state, post!.title, post!.by, post!.job], ["check", "Bread in five steps", "Social media manager", "bread-video"]);
  assert.deepEqual((await state()).channel, { connected: true, unasked: false, numbers: false, waiting: 1 });
  assert.deepEqual((await state()).building!.floors.filter((x) => x.videos).map((x) => x.id), [studio], "Posts is for the floors that hand in videos");
  assert.equal(g.youtube.uploads.size, 0);

  // The browser reads the video in pieces.
  const piece = await ask(`/api/post/video?id=${post!.id}`, { headers: { Range: "bytes=4-7" } });
  assert.deepEqual([piece.status, piece.body, piece.headers["content-range"]], [206, "ftyp", `bytes 4-7/${film.length}`]);
  assert.equal((await ask(`/api/post/video?id=${post!.id}`, { headers: { Range: "bytes=-3" } })).body.length, 3);
  assert.equal((await ask(`/api/post/video?id=${post!.id}`, { headers: { Range: "bytes=99999-" } })).status, 416);
  assert.equal((await ask("/api/post/video?id=../../youtube")).status, 404);

  // The yes, and taking it back.
  assert.equal((await act({ action: "post-yes", id: post!.id, when: post!.when })).status, 200);
  await o.posts.sent;
  assert.equal((await posts()).posts[0]!.state, "planned");
  assert.equal([...g.youtube.videos.values()][0]!.status.publishAt, post!.when);
  assert.match((await act({ action: "post-yes", id: post!.id, when: null })).body.error, /decided already/);
  await act({ action: "post-back", id: post!.id });
  assert.equal(g.youtube.videos.size, 0);

  // Changes cost money, so they need an amount. The team learns which video is meant.
  const answer = { action: "answer", build: "bread-video", kind: "change", note: "Shorter, please", usd: 2, withoutPublishing: true, post: post!.id } as const;
  await provision({ client: f.client, paths: p, project: loadProject(p, "bread-video") });
  assert.equal((await act(answer)).status, 200);
  assert.equal((await posts()).posts[0]!.state, "changing");
  assert.match(JSON.stringify(f.calls), /\\"Bread in five steps\\", which you handed in as `post-bread\.json`/);
  // It worked again, so it cost more, and has to be looked at once more.
  session.usage.list_cost!.amount = "180";
  file("v2", "bread.mp4", Buffer.concat([film, film]), new Date(Date.now() + 1000).toISOString());
  file("j2", "post-bread.json", JSON.stringify({ video: "bread.mp4", title: "Bread in four steps", by: "Social media manager" }), new Date(Date.now() + 1000).toISOString());

  // From now on nobody asks. What is handed in goes out by itself, within the limit for a day.
  await act({ action: "channel-change", unasked: true });
  await o.reload();
  await o.look();
  await o.posts.sent;
  assert.deepEqual((await posts()).posts.map((x) => [x.state, x.title]), [["planned", "Bread in four steps"]]);

  // A video of the owner's own, which no other page can send.
  const add = (headers: Record<string, string>, body = film.toString("latin1")) => ask("/api/post/add?name=My_first-video.mp4", { method: "POST", headers, body });
  assert.equal((await add({ Origin: "https://evil.example", "X-EverLoop": "office" })).status, 403);
  const mine = { Origin: `http://${own}`, "X-EverLoop": "office" };
  assert.match((await add(mine, "just some text, no video")).body.error, /not a video/i);
  assert.equal((await add(mine)).status, 200);
  assert.deepEqual((await posts()).posts.filter((x) => x.state === "check").map((x) => [x.title, x.by]), [["My first video", null]], "a video of the owner waits, also when nobody asks about those of the team");

  // With no team for it, the owner still finds it on every floor that could make one. A team for videos needs no choice.
  const onFloors = async () => (await o.reload(), (await state()).building!.floors.filter((x) => x.videos).map((x) => x.name));
  await act({ action: "channel-change", floors: [] });
  assert.deepEqual(await onFloors(), ["Websites", "Studio"]);
  addFloor(p, "Media", "production");
  assert.deepEqual(await onFloors(), ["Media"]);

  assert.doesNotMatch(JSON.stringify([await channel(), await posts()]), /lasting-|pass-|secret-of/, "the sign-in never reaches the browser");
  await act({ action: "channel-disconnect" });
  assert.equal((await channel()).step, "key");
  assert.ok(g.calls.includes("POST oauth2.googleapis.com/revoke"));
  assert.deepEqual((await posts()).posts.map((x) => x.state), ["check"]);
});

test("scripts are read before anything is made, and making them needs an amount", async (t) => {
  const { p, f, o, ask, act, state } = await office(t);
  const studio = addFloor(p, "Studio", "production").id;
  const list = async () => ((await ask(`/api/list?name=scripts&floor=${studio}`)).body as ScriptsInfo).scripts;
  const dates = async () => (await ask(`/api/list?name=calendar&floor=${studio}`)).body as CalendarItem[];
  const file = (id: string, filename: string, content: unknown) => f.files.push({ id, filename, content: JSON.stringify(content), size_bytes: 500, created_at: now(), downloadable: true });
  const messages = () => f.calls.filter((c) => c.op.startsWith("events.send")).map((c) => JSON.stringify(c.params));

  await act({ action: "note-add", floor: studio, title: "Bread in five steps" });
  const ideas = async () => ((await ask(`/api/list?name=floor-ideas&floor=${studio}`)).body as FloorIdeas).ideas;
  const [idea] = await ideas();
  await act({ action: "new-build", floor: studio, name: "bread-video", goal: "Make a video about baking bread", askFirst: true, idea: idea!.id });
  assert.deepEqual(await ideas(), [], "there is a job for it now");
  await provision({ client: f.client, paths: p, project: loadProject(p, "bread-video") });

  const session = fakeSession({ id: "sesn_s", agent: { id: "agent_manager_2" }, metadata: { managed_by: "everloop", everloop_topic: "bread-video" }, status: "idle", created_at: now(), budget: { max_list_cost: { amount: "500" } }, usage: { list_cost: { amount: "100" }, active_seconds: 60 } });
  f.sessions.push(session);
  const shots = [{ at: 0, say: "You need four things.", see: "Four bowls" }];
  file("s1", "script-bread.json", { title: "Bread in five steps", seconds: 38, when: "2027-01-15 18:00", by: "Script Writer", shots });
  file("s2", "script-rolls.json", { title: "Rolls", shots });
  file("s3", "ideas-more.json", { by: "Script Writer", ideas: [{ title: "Why bread gets hard", why: "Nobody explains it." }] });
  await o.reload();
  await o.look();
  assert.deepEqual((await ideas()).map((i) => i.title), ["Why bread gets hard"]);
  const floor = async () => (await state()).building!.floors.find((x) => x.id === studio)!;
  o.recount();
  assert.deepEqual([(await floor()).writes, (await floor()).toRead], [true, ["bread-video", "bread-video"]]);
  const [bread, rolls] = await list();
  assert.deepEqual([bread!.title, bread!.state, bread!.job, bread!.planning, bread!.running], ["Bread in five steps", "read", "bread-video", true, false]);
  assert.deepEqual((await dates()).map((x) => [x.kind, x.what, x.title]), [["done", "$1.00", "Bread video"], ["waits", "Script to read", "Bread in five steps"]].sort((a, b) => (a[0] === "done" ? -1 : 1)));

  // Yes to one of them costs nothing and starts nothing.
  await act({ action: "script-yes", id: bread!.id });
  assert.deepEqual((await list()).map((s) => s.state), ["approved", "read"]);
  assert.deepEqual((await floor()).toRead, ["bread-video"]);
  assert.deepEqual(messages(), []);

  // Making it goes through the same limits as every answer.
  const make = { action: "answer" as const, build: "bread-video", kind: "approve" as const, scripts: [bread!.id], withoutPublishing: true };
  assert.notEqual((await act({ ...make, usd: 90 })).status, 200);
  assert.deepEqual((await list()).map((s) => s.state), ["approved", "read"], "nothing changes when it fails");
  assert.match((await act({ ...make, scripts: ["nobody"], usd: 5 })).body.error, /not there any more/);
  const store = readState(p, "bread-video").memory_store_id!;
  await new RemoteMemoryBackend(f.client, store).write("/plan.md", "# Plan\n\n## Done means\n\n- [ ] The video is there\n");
  const made = await act({ ...make, usd: 5 });
  assert.equal(made.status, 200, made.body.error);
  assert.match(messages().at(-1)!, /I approve this script[\s\S]*You need four things/);
  assert.deepEqual((await list()).map((s) => s.state), ["making", "read"]);

  // While the team works, a wish goes to the manager.
  session.status = "running";
  await o.reload();
  assert.match((await act({ action: "script-tell", id: rolls!.id, text: "Begin with the oven" })).body.said, /Sent/);
  assert.match(messages().at(-1)!, /script-rolls\.json[\s\S]*Begin with the oven/);
  assert.deepEqual((await list()).map((s) => s.state), ["making", "changing"]);
  await act({ action: "script-back", id: rolls!.id });
  await act({ action: "script-drop", id: rolls!.id });
  assert.deepEqual((await list()).map((s) => s.title), ["Bread in five steps"]);
});

test("a finished job shows what it made on one page, new until it was opened", async (t) => {
  const { p, f, o, ask, act, state } = await office(t);
  const word = { action: "new-build", floor: "websites", goal: "A small website for a bakery in Porto.", askFirst: false } as const;
  await act({ ...word, name: "bakery-site", title: "Bakery site" });
  await act({ ...word, name: "bakery-design", title: "Bakery design" });
  await provision({ client: f.client, paths: p, project: loadProject(p, "bakery-design") });
  const job = (id: string, topic: string, minutesAgo: number, cap = "2000") => {
    const s = fakeSession({ id, metadata: { managed_by: "everloop", everloop_topic: topic }, status: "idle", created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(), budget: { max_list_cost: { amount: cap } }, usage: { list_cost: { amount: "680" }, active_seconds: 60 } });
    f.sessions.push(s);
    return s;
  };
  const file = (scope: string, id: string, filename: string, content = id) => f.files.push({ id, scope, filename, content, size_bytes: content.length, created_at: now(), downloadable: true });
  const info = async (session: string) => (await ask(`/api/list?name=result&session=${session}`)).body as ResultInfo;
  const websites = async () => (await state("?floor=websites")).building!.floors.find((x) => x.id === "websites")!;
  const look = async () => (await o.reload(), await o.results.idle);

  job("sesn_site", "bakery-site", 50);
  f.history.push({ id: "m1", type: "agent.message", content: say("The bakery site is finished.\n\nOne photo is missing."), processed_at: now() }, { id: "m2", type: "session.status_idle", stop_reason: { type: "end_turn" }, processed_at: now() });
  file("sesn_site", "p1", "screen-home-computer.png");
  file("sesn_site", "p2", "screen-home-phone.png");
  file("sesn_site", "z1", "code.zip");
  await look();
  assert.deepEqual((await state("?floor=websites")).result, { session: "sesn_site", topic: "bakery-site", title: "Bakery site", kind: "website", many: false, early: false, pick: false, seen: false, home: "work" });
  assert.deepEqual((await websites()).results, [{ topic: "bakery-site", home: "work" }]);

  const site = await info("sesn_site");
  assert.deepEqual([site.kind, site.note, site.said, site.costUsd, site.early, site.asked, site.published], ["website", null, "The bakery site is finished. One photo is missing.", 6.8, null, word.goal, false]);
  assert.deepEqual(site.looks.map((l) => [l.name, l.wide?.id, l.tall?.id]), [["Home", "p1", "p2"]]);

  // Pictures can be shown. Everything else is only saved, and only files of that session.
  const made = (query: string) => ask(`/api/made?${query}`);
  const picture = await made("session=sesn_site&file=p1");
  assert.deepEqual([picture.status, picture.headers["content-type"], picture.body], [200, "image/png", "p1"]);
  assert.equal((await made("session=sesn_site&file=z1")).status, 404);
  const zip = await made("session=sesn_site&file=z1&save=");
  assert.deepEqual([zip.headers["content-type"], zip.headers["content-disposition"]], ["application/octet-stream", "attachment; filename*=UTF-8''code.zip"]);
  assert.equal((await made("session=sesn_site&file=../../../.env&save=")).status, 404);
  assert.equal((await made("session=sesn_nobody&file=p1")).status, 400);

  // The one that nobody opened yet comes first, and after that the newest.
  job("sesn_design", "bakery-design", 40);
  file("sesn_design", "d1", "tiles-computer.png");
  file("sesn_design", "d2", "poster-computer.png");
  file("sesn_design", "d3", "result.json", JSON.stringify({ kind: "design", note: "I would take Tiles.", choices: [{ name: "Tiles", files: ["tiles-computer.png"] }, { name: "Poster", files: ["poster-computer.png"] }] }));
  await look();
  assert.equal((await act({ action: "result-seen", session: "sesn_design" })).status, 200);
  assert.deepEqual([(await state("?floor=websites")).result?.session, (await websites()).results.length], ["sesn_site", 1]);
  await act({ action: "result-seen", session: "sesn_site" });
  assert.deepEqual([(await state("?floor=websites")).result, (await websites()).results], [{ session: "sesn_design", topic: "bakery-design", title: "Bakery design", kind: "design", many: true, early: false, pick: false, seen: true, home: "work" }, []]);
  const builds = (await ask("/api/list?name=builds&floor=websites")).body as Array<{ name: string; result: { seen: boolean } | null }>;
  assert.deepEqual(builds.map((b) => [b.name, b.result?.seen]), [["bakery-design", true], ["bakery-site", true]]);

  // Building one of the designs needs an amount, and says which one.
  const build = { action: "answer", build: "bakery-design", kind: "build", usd: 5, withoutPublishing: true } as const;
  assert.match((await act(build)).body.error, /choose a design/i);
  assert.match((await act({ ...build, design: "Marble" })).body.error, /not there any more/);
  assert.notEqual((await act({ ...build, design: "Poster", usd: 90 })).status, 200);
  assert.equal(f.calls.filter((c) => c.op.startsWith("events.send")).length, 0);
  assert.match((await act({ ...build, design: "Poster" })).body.error, /daily|today/i, "the limits hold here too");
  const started = await act({ ...build, design: "Poster", note: "With a map", overDaily: true });
  assert.equal(started.status, 200, started.body.error);
  // The old session has another team, so a new one starts. What was chosen is in its first message.
  const sent = f.calls.find((c) => c.op === "sessions.create")!.params.initial_events[0].content[0].text as string;
  assert.match(sent, /I choose the design "Poster" \(`poster-computer\.png`\)[\s\S]*With a map/);
  assert.match(readFileSync(join(p.builds, "bakery-design", "direction.md"), "utf8"), /Poster/);
});

test("three first screens wait until one is picked, and that is the yes to the plan", async (t) => {
  const { p, f, o, ask, act, state } = await office(t);
  await act({ action: "new-build", floor: "websites", name: "bakery-site", title: "Bakery site", goal: "A small website for a bakery in Porto.", askFirst: true });
  const project = loadProject(p, "bakery-site");
  await provision({ client: f.client, paths: p, project });
  const memory = new RemoteMemoryBackend(f.client, readState(p, "bakery-site").memory_store_id!);
  const s = fakeSession({ id: "sesn_plan", agent: { id: "agent_manager" }, metadata: { managed_by: "everloop", everloop_topic: "bakery-site" }, status: "idle", created_at: new Date(Date.now() - 60_000).toISOString(), budget: { max_list_cost: { amount: "1500" } }, usage: { list_cost: { amount: "100" }, active_seconds: 60 } });
  f.sessions.push(s);
  const names = ["Oven", "Map", "Counter"];
  const file = (filename: string, content = filename) => f.files.push({ id: `file_${filename}`, scope: "sesn_plan", filename, content, size_bytes: content.length, created_at: now(), downloadable: true });
  for (const n of names) for (const size of ["computer", "phone"]) file(`${n.toLowerCase()}-${size}.png`);
  file("result.json", JSON.stringify({ kind: "design", note: "I would take Oven.", choices: names.map((n) => ({ name: n, files: [`${n.toLowerCase()}-computer.png`, `${n.toLowerCase()}-phone.png`] })) }));
  const look = async () => (await o.reload(), await o.results.idle);
  const floor = async () => (await state("?floor=websites")).building!.floors.find((x) => x.id === "websites")!;
  const info = async () => (await ask("/api/list?name=result&session=sesn_plan")).body as ResultInfo;

  // Stopped before it wrote a plan: one can be picked all the same.
  await look();
  assert.deepEqual([(await info()).planning, (await info()).pick, (await info()).checklist], [true, true, null]);

  await memory.write("/plan.md", "# Plan\n\n## Done means\n\n- [ ] The form works\n");
  await look();
  assert.deepEqual((await floor()).toPick.map((r) => [r.session, r.topic, r.pick]), [["sesn_plan", "bakery-site", true]]);
  const r = await info();
  assert.deepEqual([r.kind, r.pick, r.designs.map((d) => d.name)], ["design", true, names]);

  const yes = { action: "answer", build: "bakery-site", kind: "approve", usd: 5, withoutPublishing: true, overDaily: true } as const;
  assert.match((await act({ ...yes, design: "Marble" })).body.error, /not there any more/);
  assert.equal(f.calls.filter((c) => c.op.startsWith("events.send") || c.op === "sessions.create").length, 0);
  const said = await act({ ...yes, design: "Map", note: "With the prices" });
  assert.equal(said.status, 200, said.body.error);
  assert.match(f.calls.find((c) => c.op === "sessions.create")!.params.initial_events[0].content[0].text, /I choose the first screen "Map" \(`map-computer\.png`, `map-phone\.png`\)[\s\S]*With the prices/);
  assert.match((await memory.read("/approval.md"))!, /I choose the first screen "Map"[\s\S]*The form works/);
  await look();
  assert.deepEqual((await floor()).toPick, [], "it is picked");
});

test("with a service for pictures a website begins with four ideas, and the one that is picked gets built", async (t) => {
  const { p, f, o, ask, act } = await office(t);
  const work = async () => (await ask("/api/list?name=new-work&floor=websites")).body as NewWork;
  const { first, media } = await work();
  assert.deepEqual([first, media], ["screens", null]);
  await act({ action: "media-key", key: "good-key" });
  await act({ action: "media-limit", usd: 25 });
  await act({ action: "media-connect", people: ((await ask("/api/list?name=media")).body as MediaInfo).people.filter((x) => x.suits) });
  assert.deepEqual([(await work()).first, (await work()).media!.offers], ["ideas", ["banana-4k"]]);

  await act({ action: "new-build", floor: "websites", name: "bakery-site", title: "Bakery site", goal: "A small website for a bakery in Porto.", askFirst: true });
  assert.equal(((await ask("/api/list?name=ready&topic=bakery-site")).body as Ready).first, "ideas");
  const started = await act({ action: "start", topic: "bakery-site", usd: 10, mediaUsd: 3, overDaily: true, withoutPublishing: true });
  assert.equal(started.status, 200, started.body.error);
  const sent = f.calls.findLast((c) => c.op === "sessions.create")!.params;
  assert.deepEqual([sent.vault_ids.length, sent.resources.filter((r: any) => r.type === "file").map((r: any) => r.mount_path)], [1, ["/media.py", "/pictures.py"]]);

  const s = fakeSession({ id: "sesn_new", agent: { id: sent.agent.id, version: sent.agent.version }, metadata: sent.metadata, status: "idle", created_at: new Date(Date.now() - 60_000).toISOString(), budget: { max_list_cost: { amount: "1000" } }, usage: { list_cost: { amount: "100" }, active_seconds: 60 } });
  f.sessions.push(s);
  const file = (filename: string, content = filename) => f.files.push({ id: `file_${filename}`, scope: "sesn_new", filename, content, size_bytes: content.length, created_at: now(), downloadable: true });
  const names = ["Market", "Oven", "Street", "Night"];
  for (const n of names) file(`${n.toLowerCase()}-computer.jpg`);
  file("result.json", JSON.stringify({ kind: "design", drawn: true, note: "I would take Oven.", choices: names.map((n) => ({ name: n, files: [`${n.toLowerCase()}-computer.jpg`] })) }));
  await o.reload();
  await o.results.idle;
  const r = (await ask("/api/list?name=result&session=sesn_new")).body as ResultInfo;
  assert.deepEqual([r.pick, r.drawn, r.designs.map((d) => d.name)], [true, true, names]);
  const said = await act({ action: "answer", build: "bakery-site", kind: "approve", design: "Oven", usd: 5, mediaUsd: 3, withoutPublishing: true, overDaily: true });
  assert.equal(said.status, 200, said.body.error);
  const message = JSON.stringify(f.calls.filter((c) => c.op.startsWith("events.send") || c.op === "sessions.create").at(-1)!.params);
  assert.match(message, /I choose the idea \\"Oven\\" \(`oven-computer\.jpg`\)\. Make it real/);
});

test("a job that was stopped shows how far it came, and one that left nothing shows what was there before", async (t) => {
  const { p, f, o, ask, act } = await office(t);
  await act({ action: "new-build", floor: "websites", name: "bakery-site", title: "Bakery site", goal: "A small website for a bakery in Porto.", askFirst: false });
  await provision({ client: f.client, paths: p, project: loadProject(p, "bakery-site") });
  await new RemoteMemoryBackend(f.client, readState(p, "bakery-site").memory_store_id!).write("/plan.md", "# Plan\n\n## Done means\n\n- [x] The menu\n- [ ] The form\n");
  const job = (id: string, minutesAgo: number) => f.sessions.push(fakeSession({ id, metadata: { managed_by: "everloop", everloop_topic: "bakery-site" }, status: "idle", created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(), budget: { max_list_cost: { amount: "2000" } }, usage: { list_cost: { amount: "2010" }, active_seconds: 60 } }));
  job("sesn_1", 90);
  f.files.push({ id: "p1", scope: "sesn_1", filename: "screen-home-computer.png", content: "picture", size_bytes: 7, created_at: now(), downloadable: true });
  f.history.push({ id: "m2", type: "session.status_idle", stop_reason: { type: "budget_reached" }, processed_at: now() });
  job("sesn_2", 5);
  await o.reload();
  const r = (await ask("/api/list?name=result&session=sesn_2")).body as ResultInfo;
  assert.deepEqual([r.kind, r.early, r.capUsd, r.looks[0]?.wide?.id, r.checklist], ["website", "cap", 20, "p1", { done: 1, of: 2, open: ["The form"] }]);
  const picture = await ask("/api/made?session=sesn_2&file=p1");
  assert.deepEqual([picture.status, picture.body], [200, "picture"], "the picture comes from the session before");
  assert.match((await ask("/api/list?name=result-text&session=sesn_2")).body.text, /\w/, "without a text, there is the brief");
});

test("the calendar of the research floor has the sessions that start by themselves", async (t) => {
  const { p, o, ask } = await office(t);
  const dates = async (floor: string) => (await ask(`/api/list?name=calendar&floor=${floor}`)).body as CalendarItem[];
  await o.reload();
  assert.deepEqual(await dates("research"), []);
  writeState(p, "video-upscaling", { ...readState(p, "video-upscaling"), deployment_id: "dep_1", schedule: { cron: "0 9 * * *", timezone: "UTC", session_usd: 5 } });
  const coming = await dates("research");
  assert.ok(coming.length > 50 && coming.every((x) => x.kind === "planned" && x.what === "Up to $5" && Date.parse(x.at) > Date.now()));
  assert.deepEqual(await dates("websites"), []);
});

test("a job for a video gets a voice that was heard before, from Google or from the owner's ElevenLabs", async (t) => {
  const [g, xi] = [fakeGoogle(), fakeElevenLabs()];
  const fetcher = ((url: string, init?: RequestInit) => (/googleapis\.com$/.test(new URL(url).hostname) ? g : xi).fetcher(url, init)) as typeof fetch;
  const { p, f, o, own, act, ask, state } = await office(t, { fetcher });
  addFloor(p, "Studio", "production");
  const narrator = async () => (await ask("/api/list?name=narrator")).body as NarratorInfo;
  const asks = async () => (await state()).building!.floors.filter((x) => x.speaks).map((x) => x.id);
  assert.deepEqual([await asks(), (await narrator()).voices], [[], []]);
  await act({ action: "media-key", key: "good-key" });
  await act({ action: "media-limit", usd: 25 });
  await act({ action: "media-connect", people: [{ floor: "studio", agent: "generative-artist" }] });
  assert.deepEqual([await asks(), (await narrator()).voices.length, (await narrator()).keyForCalls], [["studio"], 30, false]);

  const hear = (body: object, headers: Record<string, string> = { Origin: `http://${own}`, "X-EverLoop": "office" }) => ask("/api/narrator/hear", { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await hear({ service: "google", id: "Kore" }, {})).status, 403, "other pages cannot spend anything");
  const twice = await Promise.all([hear({ service: "google", id: "Kore" }), hear({ service: "google", id: "Kore" })]);
  assert.deepEqual(twice.map((r) => [r.status, r.headers["content-length"]]), Array(2).fill([200, String(wav(2).length)]));
  assert.equal(g.studio.asked.length, 1, "two clicks are paid once");
  assert.match((await hear({ service: "elevenlabs", id: "v1" })).body.error, /not there any more/);

  assert.match((await act({ action: "narrator-connect" })).body.error, /paste the key/i);
  assert.match((await act({ action: "narrator-connect", key: "xi_wrong_key" })).body.error, /does not accept/);
  await act({ action: "voice-key", key: xi.key });
  assert.equal((await narrator()).keyForCalls, true);
  assert.match((await act({ action: "narrator-connect" })).body.said, /Connected/);
  const both = await narrator();
  assert.deepEqual([both.elevenlabs, both.voices[0]!.name, (both.usual as { name: string }).name, ((await ask("/api/list?name=media")).body as MediaInfo).voices], [true, "Ada", "Ada", ["google", "elevenlabs"]]);
  assert.doesNotMatch(JSON.stringify([both, await state(), (await ask("/api/list?name=accounts")).body, (await ask("/api/list?name=media")).body]), /xi_good|good-key|recordings\.example/, "no key reaches the browser");

  const ada = { service: "elevenlabs" as const, id: "v1", name: "Ada" };
  await act({ action: "new-build", floor: "studio", name: "tour-video", goal: "A short video about the office.", askFirst: false, speaks: ada });
  const build = async () => (await ask("/api/list?name=build&of=tour-video")).body as BuildInfo;
  assert.deepEqual((await build()).speaks, ada);
  await provision({ client: f.client, paths: p, project: loadProject(p, "tour-video") });
  assert.deepEqual(((await ask("/api/list?name=ready&topic=tour-video")).body as Ready).media!.narrator, ada);
  assert.match((await act({ action: "build-speaks", build: "tour-video", speaks: "clips" })).body.said, /The clips' own sound/);
  assert.equal((await build()).speaks, "clips");
  assert.equal((await act({ action: "build-speaks", build: "tour-video", speaks: { ...ada, id: "../x" } })).status, 400);
  createBuild(p, { name: "bakery", floor: "websites", goal: "A website for a bakery at the harbor." });
  assert.equal((await ask("/api/list?name=build&of=bakery")).body.speaks, undefined, "a website has no narrator");

  await act({ action: "voice-forget" });
  assert.equal((await narrator()).elevenlabs, true, "the one for videos is another one");
  await act({ action: "narrator-disconnect" });
  assert.deepEqual([(await narrator()).elevenlabs, o.voices.connected], [false, false]);
});

test("Google is connected for clips in three steps, agents choose their models, and a job gets an amount", async (t) => {
  const { p, f, g, act, ask, state } = await office(t);
  const media = async () => (await ask("/api/list?name=media")).body as MediaInfo;
  addFloor(p, "Studio", "production");
  assert.deepEqual([(await media()).step, (await state()).media], ["key", false]);
  assert.match((await act({ action: "media-key", key: "not good" })).body.error, /not a key/);
  assert.match((await act({ action: "media-key", key: "wrong-key" })).body.error, /does not accept this key/);
  await act({ action: "media-key", key: "good-key" });
  assert.equal((await media()).step, "limit");
  assert.match((await act({ action: "media-limit", usd: 0.2 })).body.error, /between \$1/);
  await act({ action: "media-limit", usd: 25 });
  const { people } = await media();
  assert.deepEqual(people.filter((x) => x.suits).map((x) => x.agent), ["designer", "generative-artist"]);
  await act({ action: "media-connect", people: people.filter((x) => x.suits) });
  assert.deepEqual([(await media()).step, (await state()).media, (await media()).people.filter((x) => x.on).length], ["ready", true, 2]);
  assert.equal(((await ask("/api/list?name=accounts")).body as AccountRow[]).find((a) => a.id === "ai-studio")!.how, "Connected");
  const broken = async () => (await ask("/api/list?name=broken")).body.filter((id: string) => id === "ai-studio");
  const { google } = readMedia(p);
  assert.deepEqual(await broken(), []);
  changeMedia(p, { google: { ...google!, key: "taken-back" } });
  assert.deepEqual(await broken(), ["ai-studio"]);
  changeMedia(p, { google });
  assert.doesNotMatch(JSON.stringify([await media(), await state()]), /good-key|vlt_|vcrd_/, "the key never reaches the browser");

  assert.equal((await ask("/api/media/try")).status, 404);
  assert.match((await act({ action: "media-try" })).body.said, /It works/);
  assert.equal((await ask("/api/media/try")).body, MADE.image);
  const tried = await media();
  assert.deepEqual([Boolean(tried.tried), tried.trying, tried.use.byKind.pictures.many, tried.problem], [true, false, 1, null]);
  g.studio.refuse = [402];
  assert.equal((await act({ action: "media-try" })).status, 400);
  assert.match((await media()).problem!, /credits at Google are used up/, "the page says why, also after it was left");
  await act({ action: "media-key", key: "good-key" });
  assert.equal((await media()).problem, null);

  const artist = async () => (await state()).building!.floors.find((x) => x.id === "studio")!.agents.find((a) => a.agent === "generative-artist")!;
  await act({ action: "change-agent", floor: "studio", agent: "generative-artist", media: { ...(await artist()).media, clips: "omni-1080p" } });
  assert.deepEqual((await artist()).media, { clips: "omni-1080p", pictures: "banana-1k", music: "lyria-4" });
  assert.equal((await act({ action: "change-agent", floor: "studio", agent: "generative-artist", media: { clips: "lyria-4" } as never })).status, 400, "a song model makes no clips");

  createBuild(p, { name: "tour-video", floor: "studio", goal: "A short video about the office." });
  await provision({ client: f.client, paths: p, project: loadProject(p, "tour-video") });
  const { media: money } = (await ask("/api/list?name=ready&topic=tour-video")).body as Ready;
  assert.deepEqual(money!.offers, ["omni-1080p", "banana-1k", "lyria-4"]);
  assert.ok(Math.abs(money!.left - (25 - tried.use.used)) < 1e-9);
  assert.equal(((await ask("/api/list?name=ready&topic=video-upscaling")).body as Ready).media, null);
  const start = (mediaUsd: number) => act({ action: "start", topic: "tour-video", usd: 5, mediaUsd, overDaily: false, withoutPublishing: true });
  assert.match((await start(30)).body.error, /is left/);
  await start(10);
  const sent = f.calls.findLast((c) => c.op === "sessions.create")!.params;
  assert.deepEqual([sent.vault_ids.length, sent.metadata.everloop_media], [1, "on"]);
  assert.match(f.notes(readState(p, "tour-video").memory_store_id!).get("/state/session-context.md")!.content, /up to \$10\.00 at Google/);

  await act({ action: "media-disconnect" });
  assert.deepEqual([(await media()).step, (await state()).media], ["key", false]);
  assert.ok(g.calls.every((c) => !c.includes("good-key")));
});

/** GitHub for backups, and only keys that a test may change. */
function github(t: TestContext) {
  const mine = ["EVERLOOP_BACKUP_TOKEN", "EVERLOOP_GITHUB_TOKEN", "EVERLOOP_VERCEL_TOKEN"];
  const before = mine.map((name) => [name, process.env[name]] as const);
  const clear = () => mine.forEach((name) => delete process.env[name]);
  clear();
  t.after(() => {
    clear();
    for (const [name, value] of before) if (value !== undefined) process.env[name] = value;
  });
  return fakeGithub();
}

test("a building is backed up, wiped and brought back", async (t) => {
  const hub = github(t);
  const { p, f, own, ask, act, state } = await office(t, { fetcher: hub.fetcher });
  const backup = async (what: string, body: object) => ask(`/api/backup/${what}`, { method: "POST", headers: { Origin: `http://${own}`, "X-EverLoop": "office" }, body: JSON.stringify(body) });
  const info = async () => (await ask("/api/list?name=backup")).body as BackupInfo;

  assert.deepEqual([(await info()).repository, (await info()).untouched, (await state()).building!.fresh], [null, false, false]);
  assert.match((await act({ action: "backup-make", looks: {} })).body.error, /connect/i);
  assert.match((await act({ action: "backup-key", key: "github_pat_wrong" })).body.error, /does not accept this key/);
  assert.match((await act({ action: "backup-key", key: "github_pat_backup" })).body.said, /ever-loop-backup/);
  await act({ action: "add-rule", role: "designer", text: "Never use a gradient." });
  assert.match((await act({ action: "backup-make", looks: { "office people": "toys" } })).body.said, /read back from GitHub/);
  assert.deepEqual([(await info()).changed, (await info()).keyFile, (await info()).inKeyFile], [false, "none", ["the backups on GitHub"]]);

  assert.equal((await ask("/api/backup/keys", { method: "POST", body: "{}" })).status, 403, "no other page can ask for the keys");
  const { text: file, name } = (await backup("keys", { password: null })).body;
  assert.match(name, /^ever-loop-keys-.*\.json$/);
  assert.equal((await info()).keyFile, "current");
  assert.doesNotMatch(JSON.stringify([await info(), await state(), (await ask("/api/list?name=backups")).body]), /github_pat/, "nothing that is read on its own has a key in it");

  // Nothing is wiped while it would go on unseen, or without the right file.
  const working = fakeSession({ id: "sesn_1", metadata: MINE, status: "running", created_at: now(), budget: { max_list_cost: { amount: "600" } } });
  f.sessions.push(working);
  await state();
  assert.match((await backup("fresh", { file, password: null })).body.error, /at work/);
  working.status = "idle";
  await act({ action: "backup-make", looks: { "office people": "toys" } });
  assert.match((await backup("fresh", { file: "{}", password: null })).body.error, /key file/);
  assert.equal((await state()).building!.fresh, false);

  const sent = f.calls.length;
  assert.match((await backup("fresh", { file, password: null })).body.said, /new building/);
  const fresh = await state();
  assert.deepEqual([fresh.building!.fresh, fresh.building!.floors.map((x) => x.agents.map((a) => a.name))], [true, [["Manager"]]]);
  assert.equal(process.env.EVERLOOP_BACKUP_TOKEN, undefined);
  assert.ok(!f.calls.slice(sent).some((c) => /archive|delete|update/.test(c.op)), "nothing at Anthropic is changed");

  const { backups } = (await backup("open", { file, password: null })).body as BackupList;
  assert.equal(backups.length, 2);
  const back = (await backup("restore", { file, password: null, name: backups[0]!.name })).body;
  assert.deepEqual([back.said, back.looks], ["Everything is back.", { "office people": "toys" }]);
  assert.match(readFileSync(join(p.rules, "designer.md"), "utf8"), /Never use a gradient/);
  assert.equal((await state()).topic?.name, "video-upscaling");
  assert.deepEqual([(await info()).changed, (await info()).keyFile], [false, "current"]);

  await act({ action: "backup-forget" });
  assert.equal((await info()).repository, null);
});

test("a new building has a manager, and the first floor takes its place", async (t) => {
  const hub = github(t);
  const root = paths(newWorkspace());
  const { settle } = await import("../../src/setup.ts");
  settle(root);
  const { state, act, ask, f } = await office(t, { paths: root, fetcher: hub.fetcher, works: false });
  const first = await state();
  assert.deepEqual([first.building!.fresh, first.building!.works, first.building!.floors.length], [true, false, 1]);
  assert.ok(!f.ops().includes("sessions.list"), "without an account, nobody is asked");
  const teams = (await ask("/api/list?name=teams")).body as Array<{ title: string; agents: string[] }>;
  assert.deepEqual(teams.map((x) => x.title), ["Websites", "Games", "Research", "Production", "Custom"]);

  await act({ action: "add-floor", name: "First floor", kind: "custom" });
  const own = (await state()).building!;
  assert.deepEqual([own.fresh, own.floors.map((x) => x.name)], [false, ["First floor"]]);
  await act({ action: "change-kind", floor: own.floors[0]!.id, kind: "production" });
  const [floor] = (await state()).building!.floors;
  assert.deepEqual([floor!.agents.map((a) => a.name), floor!.videos], [["Manager", "Script Writer", "Generative Artist", "Video Editor"], true]);
});

test("accounts can be connected before there is a team, and those who come for videos use them", async (t) => {
  const root = paths(newWorkspace());
  const { settle } = await import("../../src/setup.ts");
  settle(root);
  const { state, act, ask } = await office(t, { paths: root });
  const list = async () => ((await ask("/api/list?name=accounts")).body as AccountRow[]).flatMap((a) => (a.how ? [a.id] : []));
  const people = async () => ((await ask("/api/list?name=media")).body as MediaInfo).people.filter((x) => x.on).map((x) => `${x.floor} ${x.agent}`);
  assert.ok(!(await state()).accounts.includes("ai-studio"));

  await act({ action: "media-key", key: "good-key" });
  await act({ action: "media-limit", usd: 25 });
  assert.equal((await act({ action: "media-connect", people: [] })).status, 200, "nobody is there who could be chosen");
  const channel = (more: object) => writeFileSync(join(root.state, "youtube.json"), JSON.stringify({ connected: true, ...more }));
  const handIn = () => readSettings(root).floors;
  channel({});
  const { accounts, building } = await state();
  assert.deepEqual([building!.fresh, accounts.filter((id) => id === "ai-studio" || id === "youtube")], [true, ["ai-studio", "youtube"]]);
  assert.deepEqual(accounts, await list(), "the note on the left and the page say the same");

  await act({ action: "add-floor", name: "Websites", kind: "software" });
  assert.deepEqual([await people(), handIn()], [["websites designer"], []], "a designer draws pages, but hands in no videos");
  await act({ action: "add-floor", name: "Studio", kind: "production" });
  assert.deepEqual([await people(), handIn()], [["websites designer", "studio generative-artist"], ["studio"]]);
  await act({ action: "add-floor", name: "Films", kind: "production" });
  assert.deepEqual([await people(), handIn()], [["websites designer", "studio generative-artist", "films generative-artist"], ["studio", "films"]]);

  // Where videos go out without a yes, nobody new is let in by itself.
  channel({ unasked: true });
  await act({ action: "add-floor", name: "Clips", kind: "production" });
  assert.deepEqual(handIn(), []);
});

test("on a website with a key for everybody a channel takes one click, and the manual way stays", async (t) => {
  const g = fakeGoogle();
  const ID = "123-abc.apps.googleusercontent.com";
  let offered: "yes" | "no" | "broken";
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (url !== "https://everloop.example/sign-in/youtube") return g.fetcher(url, init);
    if (offered === "broken") throw new TypeError("fetch failed");
    return Response.json({ id: offered === "yes" ? ID : null });
  }) as typeof fetch;
  const look = async (o: Awaited<ReturnType<typeof office>>) => {
    const { step, way, oneClick, project } = (await o.ask("/api/list?name=channel")).body as ChannelInfo;
    return { step, way, oneClick, project };
  };
  const manual = { step: "key", way: "manual", oneClick: false, project: null };
  const one = { step: "sign-in", way: "one-click", oneClick: true, project: null };

  offered = "yes";
  assert.deepEqual(await look(await office(t, { fetcher })), manual, "never on a computer");
  offered = "broken";
  process.env.EVERLOOP_SITE = "https://everloop.example";
  t.after(() => delete process.env.EVERLOOP_SITE);
  const a = await office(t, { fetcher });
  assert.deepEqual(await look(a), manual);
  offered = "yes";
  assert.deepEqual(await look(a), one, "it asks again after a failure");
  const way = await a.ask("/api/google?for=youtube", { headers: { "Sec-Fetch-Site": "same-origin" } });
  assert.equal(new URL(way.headers.location as string).searchParams.get("client_id"), ID);

  // Somebody would rather use a key of their own. That ends the sign-in they had begun, and they can change their mind.
  const own = JSON.stringify({ web: { ...JSON.parse(KEY_FILE).installed, client_id: "9-own.apps.googleusercontent.com", redirect_uris: ["https://everloop.example/google"] } });
  assert.equal(((await a.ask("/api/list?name=channel")).body as ChannelInfo).signingIn, true);
  assert.equal((await a.act({ action: "channel-key", file: own })).status, 200);
  assert.equal(((await a.ask("/api/list?name=channel")).body as ChannelInfo).signingIn, false);
  assert.deepEqual(await look(a), { step: "sign-in", way: "manual", oneClick: true, project: JSON.parse(KEY_FILE).installed.project_id });
  await a.act({ action: "channel-disconnect" });
  assert.deepEqual(await look(a), one);

  offered = "no";
  assert.deepEqual(await look(await office(t, { fetcher })), manual, "a website without the two settings");
});

test("on a website with a key for everybody Colab takes one click too, and the manual way stays", async (t) => {
  const g = fakeGoogle();
  const ID = "456-def.apps.googleusercontent.com";
  let offered = true;
  const fetcher = (async (url: string, init?: RequestInit) => (url === "https://everloop.example/sign-in/colab" ? Response.json({ id: offered ? ID : null }) : g.fetcher(url, init))) as typeof fetch;
  const look = async (o: Awaited<ReturnType<typeof office>>) => {
    const { step, way, oneClick, project, colabPage } = (await o.ask("/api/list?name=gpu")).body as GpuInfo;
    return { step, way, oneClick, project, colabPage };
  };
  const manual = { step: "key", way: "manual", oneClick: false, project: null, colabPage: null };
  const one = { step: "sign-in", way: "one-click", oneClick: true, project: null, colabPage: null };

  assert.deepEqual(await look(await office(t, { fetcher })), manual, "never on a computer");
  process.env.EVERLOOP_SITE = "https://everloop.example";
  t.after(() => delete process.env.EVERLOOP_SITE);
  const a = await office(t, { fetcher });
  assert.deepEqual(await look(a), one);
  const way = await a.ask("/api/google", { headers: { "Sec-Fetch-Site": "same-origin" } });
  assert.equal(new URL(way.headers.location as string).searchParams.get("client_id"), ID);

  // Somebody would rather use a key of their own. That ends the sign-in they had begun, and they can change their mind.
  const own = JSON.stringify({ web: { ...JSON.parse(KEY_FILE).installed, client_id: "9-own.apps.googleusercontent.com", redirect_uris: ["https://everloop.example/google"] } });
  const waiting = async () => ((await a.ask("/api/list?name=gpu")).body as GpuInfo).signingIn;
  assert.equal(await waiting(), true);
  assert.equal((await a.act({ action: "gpu-key", file: own })).status, 200);
  assert.equal(await waiting(), false);
  const { colabPage, ...rest } = await look(a);
  assert.deepEqual(rest, { step: "sign-in", way: "manual", oneClick: true, project: JSON.parse(KEY_FILE).installed.project_id });
  assert.match(colabPage!, /colaboratory/);
  await a.act({ action: "gpu-disconnect" });
  assert.deepEqual(await look(a), one);

  offered = false;
  assert.deepEqual(await look(await office(t, { fetcher })), manual, "a website without the two settings");
});
