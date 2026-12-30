import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { choosePlan, chooseFloors, colabOn, disconnect, readConnection, readPlan, saveKey, startSignIn, stepOf } from "../src/colab/connection.ts";
import { COLAB_MCP, listMachines, stopMachine } from "../src/colab/google.ts";
import { parseKey, signIn } from "../src/google.ts";
import { allowance, gpuForSession, gpuProblem, runningNow, SessionReader, stopAll, tryOut, Turns, watchMachines, worthWatching } from "../src/colab/machines.ts";
import { hoursOn, hoursText, PLAN_IDS, PLANS, plansFor, unitsText } from "../src/colab/plans.ts";
import type { SessionSpend } from "../src/budget/ledger.ts";
import { provision, renderAgentPrompt, staleResources } from "../src/anthropic/provision.ts";
import { buildAgentParams, buildEnvironmentParams, colabTools } from "../src/anthropic/resources.ts";
import { continueSession, startSession } from "../src/anthropic/sessions.ts";
import { loadProject } from "../src/config/load.ts";
import { paths } from "../src/paths.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { comeBack, fakeGoogle, KEY_FILE } from "./fake-google.ts";
import { copyWorkspace, tempDir } from "./helpers.ts";

const TZ = "UTC";

function lab(root = tempDir()) {
  const f = fakeClient();
  const g = fakeGoogle();
  const p = paths(root);
  return { ...f, g, p, o: { client: f.client, paths: p, fetcher: g.fetcher } };
}

async function signedIn(l: ReturnType<typeof lab>): Promise<void> {
  saveKey(l.p, KEY_FILE);
  const way = await startSignIn(l.o);
  await comeBack(way.url);
  await way.done;
}

async function connected(root?: string) {
  const l = lab(root);
  await signedIn(l);
  await choosePlan(l.o, { plan: "ai-pro", units: 200, limit: 100 });
  return l;
}

const session = (patch: Partial<SessionSpend> & { id: string }): SessionSpend => ({
  topic: "video-upscaling", agentId: "agent_manager", agentVersion: 1, title: null, status: "running", createdAt: new Date().toISOString(), listCostUsd: 1, activeSeconds: 1, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, budgetUsd: 10, deploymentId: null, continued: [], gpu: true, ...patch,
});

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const asks = (id: string, name: string, at: string, input: unknown) => ({ type: "agent.mcp_tool_use", id, name, mcp_server_name: "colab", processed_at: at, input });
const answers = (id: string, at: string, more: object = {}) => ({ type: "agent.mcp_tool_result", id: `${id}-r`, mcp_tool_use_id: id, processed_at: at, content: [{ type: "text", text: "{}" }], is_error: false, ...more });
const starts = (id: string, machine: string, at: string, card = "T4") => [asks(id, "create_runtime", at, { runtimeId: machine, runtime: { runtimeSpec: { accelerator: card } } }), answers(id, at)];
const ends = (id: string, machine: string, at: string) => [asks(id, "delete_runtime", at, { name: `runtimes/${machine}` }), answers(id, at)];

test("only a key for a desktop app is taken, and no address in the file is used", () => {
  assert.deepEqual(parseKey(KEY_FILE), { id: "123-abc.apps.googleusercontent.com", secret: "secret-of-the-key", project: "personal-mode-app-1" });
  assert.throws(() => parseKey("hello"), /not the file from Google/);
  assert.throws(() => parseKey('{"web":{}}'), /Desktop app/);
  assert.throws(() => parseKey('{"type":"service_account"}'), /service account/);
  assert.throws(() => parseKey('{"installed":{"client_id":"evil.example","client_secret":"x","project_id":"p"}}'), /no complete key/);
  assert.throws(() => parseKey("null"), /no complete key/);
});

test("on a website, only a key that knows this website is taken", async () => {
  const web = (redirect_uris?: string[]) => JSON.stringify({ web: { client_id: "123-abc.apps.googleusercontent.com", client_secret: "s", project_id: "p", ...(redirect_uris && { redirect_uris }) } });
  const net = {} as Parameters<typeof signIn>[0];
  const own = parseKey(KEY_FILE);
  process.env.EVERLOOP_SITE = "https://everloop.example";
  try {
    const key = parseKey(web(["https://other.example/google", "https://everloop.example/google"]));
    assert.deepEqual(key, { id: "123-abc.apps.googleusercontent.com", secret: "s", project: "p", site: "https://everloop.example" });
    assert.throws(() => parseKey(web()), /everloop\.example\/google/);
    assert.throws(() => parseKey(web(["https://everloop.example"])), /everloop\.example\/google/);
    assert.throws(() => parseKey(KEY_FILE), /Web application/);
    await assert.rejects(signIn(net, {} as never, own), /somewhere else/);
    process.env.EVERLOOP_SITE = "https://moved.example";
    await assert.rejects(signIn(net, {} as never, key), /somewhere else/);
    delete process.env.EVERLOOP_SITE;
    await assert.rejects(signIn(net, {} as never, key), /as a website/);
  } finally {
    delete process.env.EVERLOOP_SITE;
  }
});

test("every step follows from what is there, for any plan", async () => {
  const l = lab();
  const step = () => stepOf(readConnection(l.p));
  assert.equal(step(), "key");
  saveKey(l.p, KEY_FILE);
  assert.equal(step(), "sign-in");
  l.g.account.colabOn = false;
  const way = await startSignIn(l.o);
  const asked = new URL(way.url);
  assert.equal(asked.origin, "https://accounts.google.com");
  assert.equal(asked.searchParams.get("scope"), "https://www.googleapis.com/auth/colaboratory", "nothing else is asked for");
  assert.match(asked.searchParams.get("redirect_uri")!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(await comeBack(way.url), /You are signed in/);
  await way.done;
  assert.equal(step(), "colab", "the sign-in counts although Colab is off");
  await assert.rejects(readPlan(l.o), /not turned on/);
  l.g.account.colabOn = true;
  await readPlan(l.o);
  assert.equal(step(), "plan");
  const c = readConnection(l.p);
  assert.deepEqual([c.tier, c.cards], ["pro", ["T4", "L4", "G4"]]);
  await assert.rejects(choosePlan(l.o, { plan: "ai-pro", units: 200, limit: 300 }), /between 1 and 200/);
  assert.equal(l.calls.length, 0, "nothing is given to Anthropic before the owner chose");
  await choosePlan(l.o, { plan: "other", units: 37, limit: 20 });
  assert.equal(step(), "ready");
  assert.deepEqual(l.ops(), ["vaults.create", "vaults.credentials.create vlt_1"]);
  const { auth } = l.calls[1]!.params;
  assert.equal(auth.mcp_server_url, COLAB_MCP);
  assert.equal(auth.refresh.token_endpoint, "https://oauth2.googleapis.com/token", "not the one in the file");
  await choosePlan(l.o, { plan: "ai-ultra-5x", units: 1000, limit: 500 });
  assert.equal(l.calls.length, 2, "another plan needs no new sign-in");
  assert.equal(readConnection(l.p).limit, 500);
});

test("the file with the sign-in can be read by its owner only, and forgets everything when disconnected", async () => {
  const l = await connected();
  const file = join(l.p.state, "google.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.throws(() => saveKey(l.p, KEY_FILE), /Disconnect it first/);
  await disconnect(l.o);
  assert.equal(existsSync(file), false);
  assert.ok(l.ops().includes("vaults.delete vlt_1"));
  assert.ok(l.g.calls.includes("POST oauth2.googleapis.com/revoke"));
  assert.equal(stepOf(readConnection(l.p)), "key");
});

test("nobody can finish the sign-in of somebody else, and a no is said plainly", async () => {
  const l = lab();
  saveKey(l.p, KEY_FILE);
  const way = await startSignIn(l.o);
  assert.match(await comeBack(way.url, { state: "guessed", code: "stolen" }), /Nothing here/);
  assert.equal(l.g.calls.length, 0);
  assert.match(await comeBack(way.url, { error: "access_denied" }), /Nothing was shared/);
  await assert.rejects(way.done, /You did not allow it/);
  assert.equal(stepOf(readConnection(l.p)), "sign-in");
});

test("a sign-in that Google ended is noticed, and a new one takes its place in the vault", async () => {
  const l = await connected();
  l.g.account.signedIn = false;
  writeFileSync(join(l.p.state, "google.json"), readFileSync(join(l.p.state, "google.json"), "utf8").replace(/"lasting-\d+"/, '"lasting-old"'));
  const gpu = await gpuForSession({ ...l.o, sessions: [], timeZone: TZ });
  assert.deepEqual([gpu.vaultId, gpu.problem], [null, "Google has ended this sign-in. Sign in again"]);
  assert.match(gpu.says, /none in this session/);
  assert.equal(stepOf(readConnection(l.p)), "sign-in");
  assert.equal(colabOn(l.p, "research"), true, "the team itself does not change because of it");
  const way = await startSignIn(l.o);
  await comeBack(way.url);
  await way.done;
  assert.equal(stepOf(readConnection(l.p)), "ready");
  assert.deepEqual(l.ops().slice(2), ["vaults.credentials.delete vcrd_2", "vaults.credentials.create vlt_1"]);
  assert.equal(readConnection(l.p).limit, 100, "the plan and the limit stay");
});

test("the time a machine existed is counted, whoever stopped it", () => {
  const t = new Turns();
  t.add([...starts("a", "everloop-a", "2026-12-24T10:00:00Z"), ...starts("a2", "everloop-a", "2026-12-24T10:01:00Z")] as never);
  t.add(ends("b", "everloop-a", "2026-12-24T11:00:00Z") as never);
  t.add([asks("c", "create_runtime", "2026-12-24T12:00:00Z", { runtimeId: "everloop-c" }), answers("c", "2026-12-24T12:00:09Z", { is_error: true, content: [{ type: "text", text: "FAILED_PRECONDITION" }] })] as never);
  t.add([asks("d", "create_runtime", "2026-12-24T13:00:00Z", { runtimeId: "everloop-d", runtime: { runtimeSpec: { accelerator: "L4" } } }), answers("d", "2026-12-24T13:05:00Z", { is_error: true, content: [{ type: "text", text: "DEADLINE_EXCEEDED" }] })] as never);
  assert.deepEqual(t.uses(), [
    { id: "everloop-a", card: "T4", from: "2026-12-24T10:00:00Z", until: "2026-12-24T11:00:00Z" },
    { id: "everloop-d", card: "L4", from: "2026-12-24T13:00:00Z", until: null },
  ]);
});

test("machines are stopped when their session is over, and the owner's own are never touched", async () => {
  const l = await connected();
  l.g.machines.set("my-notebook", "T4").set("everloop-old", "T4").set("everloop-new", "L4");
  l.threads.push({ id: "t1", status: "idle", updated_at: "1" });
  l.threadEvents.set("t1", [...starts("a", "everloop-old", ago(60)), ...starts("b", "everloop-new", ago(30), "L4")]);
  const over = session({ id: "s1", status: "idle" });
  assert.equal(worthWatching(l.p, [over]), true);
  const o = { ...l.o, timeZone: TZ, reader: new SessionReader() };
  await watchMachines({ ...o, sessions: [{ ...over, status: "running" }] });
  assert.deepEqual(runningNow(l.p).map((m) => [m.id, m.session]), [["everloop-old", "s1"], ["everloop-new", "s1"]]);
  await watchMachines({ ...o, sessions: [over] });
  assert.deepEqual(runningNow(l.p), []);
  assert.deepEqual([...l.g.machines.keys()], ["my-notebook"]);
  assert.ok(Math.abs(allowance(l.p, TZ).used - (1.15 + 0.97)) < 0.02, String(allowance(l.p, TZ).used));
  assert.equal(worthWatching(l.p, [over]), false, "Google is not asked again without a reason");
  await assert.rejects(stopMachine(l.o, "pass-1", "my-notebook"), /not started by EverLoop/);
});

test("a machine nobody knows is left alone while a team could have just started it", async () => {
  const l = await connected();
  l.g.machines.set("everloop-x", "T4");
  await watchMachines({ ...l.o, timeZone: TZ, sessions: [session({ id: "s1" })] });
  assert.equal(l.g.machines.size, 1);
  await watchMachines({ ...l.o, timeZone: TZ, sessions: [] });
  assert.equal(l.g.machines.size, 0);
});

test("at the limit of the month, machines are stopped and the team is told once", async () => {
  const l = await connected();
  await choosePlan(l.o, { plan: "ai-pro", units: 200, limit: 1 });
  l.g.machines.set("everloop-long", "T4");
  l.threads.push({ id: "t1", status: "running", updated_at: "1" });
  l.threadEvents.set("t1", starts("a", "everloop-long", ago(120)));
  const o = { ...l.o, timeZone: TZ, sessions: [session({ id: "s1" })] };
  await watchMachines(o);
  await watchMachines(o);
  assert.equal(l.g.machines.size, 0);
  assert.equal(l.ops().filter((x) => x === "events.send s1").length, 1);
  assert.equal(gpuProblem(l.p, TZ), "The GPU time for this month is used up");
  assert.equal((await gpuForSession(o)).vaultId, null);
});

test("trying it out starts the cheapest card, and leaves nothing behind", async () => {
  const l = await connected();
  const o = { ...l.o, sessions: [], timeZone: TZ };
  const r = await tryOut(o);
  assert.deepEqual([r.card, r.memoryGb], ["Tesla T4", 15]);
  assert.equal((await listMachines(l.o, "pass-1")).length, 0);
  assert.equal(worthWatching(l.p, []), false);
  l.g.account.hasRoom = false;
  await assert.rejects(tryOut(o), /no capacity/);
  assert.equal(worthWatching(l.p, []), false);
  l.g.machines.set("everloop-a", "T4").set("mine", "T4");
  assert.equal(await stopAll(l.o), 1);
  assert.deepEqual([...l.g.machines.keys()], ["mine"]);
});

test("a team gets the GPU on the floors the owner chose, and nothing changes for the others", async () => {
  const root = copyWorkspace({ harness: false });
  const before = loadProject(paths(root), "video-upscaling");
  const p = paths(root);
  const all = (project: typeof before) => JSON.stringify([buildEnvironmentParams(project.config), ...["manager", "researcher", "developer"].map((id) => buildAgentParams(project.config, id, renderAgentPrompt(p, project, id)))]);
  const plain = all(before);
  assert.doesNotMatch(plain, /colab|mcp_toolset|# The GPU/);

  const l = await connected(root);
  const project = loadProject(p, "video-upscaling");
  const c = project.config;
  assert.equal(c.compute.colab, true);
  assert.deepEqual([colabTools(c, "manager"), colabTools(c, "researcher"), colabTools(c, "developer").includes("create_runtime")], [["delete_runtime"], [], true]);
  const developer = buildAgentParams(c, "developer", renderAgentPrompt(p, project, "developer"));
  assert.deepEqual(developer.mcp_servers, [{ type: "url", name: "colab", url: COLAB_MCP }]);
  const toolset = developer.tools!.find((t) => t.type === "mcp_toolset") as { default_config: { enabled: boolean }; configs: Array<{ name: string }> };
  assert.equal(toolset.default_config.enabled, false);
  assert.ok(!toolset.configs.some((t) => t.name.startsWith("list_")), "nobody can look at the owner's own notebooks");
  assert.match(developer.system!, /# The GPU[\s\S]*everloop-exp-0004/);
  assert.doesNotMatch(developer.system!, /There is no GPU/);
  assert.match(renderAgentPrompt(p, project, "manager"), /The sandbox has no GPU\. Whoever runs code/);
  assert.equal(buildAgentParams(c, "researcher", "").mcp_servers, undefined);
  const net = buildEnvironmentParams(c).config as { networking: { allow_mcp_servers: boolean; allowed_hosts: string[] } };
  assert.equal(net.networking.allow_mcp_servers, true);
  assert.ok(net.networking.allowed_hosts.includes("*.colab.dev"));

  chooseFloors(p, []);
  assert.equal(all(loadProject(p, "video-upscaling")), plain);
  assert.equal(l.g.machines.size, 0);
});

test("a session gets the sign-in only while there is time left, and says what is left", async () => {
  const root = copyWorkspace({ harness: false });
  const l = await connected(root);
  const { client, p } = l;
  await provision({ client, paths: p, project: loadProject(p, "video-upscaling") });
  const start = () => startSession({ client, paths: p, project: loadProject(p, "video-upscaling"), capUsd: 1, fetcher: l.g.fetcher });
  const first = await start();
  assert.equal(first.noGpu, null);
  const sent = l.calls.findLast((x) => x.op === "sessions.create")!.params;
  assert.deepEqual([sent.vault_ids, sent.metadata.everloop_gpu], [["vlt_1"], "colab"]);
  assert.match(l.memories.get("/state/session-context.md")!.content, /in Google Colab, 100 units left this month.*T4 \(16 GB, 1\.15 units an hour, so 86 hours at most\)/);
  assert.doesNotMatch(JSON.stringify([...l.memories.values()]) + JSON.stringify(sent), /lasting-|pass-|secret-of/);

  l.g.account.cards = [];
  await readPlan(l.o);
  const second = await start();
  assert.match(second.noGpu!, /no graphics cards/);
  assert.equal(l.calls.findLast((x) => x.op === "sessions.create")!.params.vault_ids, undefined);
  assert.match(l.memories.get("/state/session-context.md")!.content, /none in this session/);
  assert.deepEqual(staleResources(p, loadProject(p, "video-upscaling")), [], "no update is needed for that");

  l.sessions.push(fakeSession({ id: "s9", agent: { id: "agent_manager", version: 1 }, metadata: { everloop_gpu: "colab", everloop_topic: "video-upscaling", managed_by: "everloop" } }));
  await continueSession({ client, paths: p, project: loadProject(p, "video-upscaling"), addUsd: 1, fetcher: l.g.fetcher });
  assert.match(JSON.stringify(l.calls.findLast((x) => x.op === "events.send s9")!.params), /GPU: none in this session/);
});

test("a broken file does not stop anything else", () => {
  const p = paths(copyWorkspace({ harness: false }));
  const l = lab(p.root);
  saveKey(l.p, KEY_FILE);
  writeFileSync(join(p.state, "google.json"), '{"nonsense": 1}');
  assert.equal(loadProject(p, "video-upscaling").config.compute.colab, false);
  assert.throws(() => readConnection(p), /connect Google again/);
});

test("Google's word for the plan sorts the choice, and hides none", () => {
  assert.deepEqual(plansFor("pro").likely[0], "ai-pro");
  for (const tier of ["free", "pro", "pro-plus", null] as const) {
    const { likely, others } = plansFor(tier);
    assert.deepEqual([...likely, ...others].toSorted(), [...PLAN_IDS].toSorted());
  }
});

test("hours never promise more than there is", () => {
  assert.equal(hoursText(hoursOn("T4", PLANS["ai-pro"].units)), "173 hours");
  assert.equal(hoursText(1.7), "1.5 hours");
  assert.equal(hoursText(1.2), "1 hour");
  assert.equal(hoursText(0.51), "30 minutes");
  assert.equal(hoursOn("H100", 20), 1, "a card without a known rate counts as an expensive one");
  assert.deepEqual([unitsText(0.44), unitsText(12.4), unitsText(1000)], ["0.4", "12", "1,000"]);
});
