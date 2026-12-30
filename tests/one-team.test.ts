import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accountTeams, countAgents, removable, removeTeams } from "../src/anthropic/leftovers.ts";
import { provision, readyTeam, renderAgentPrompt, type Step } from "../src/anthropic/provision.ts";
import { buildAgentParams, buildEnvironmentParams, agentIds } from "../src/anthropic/resources.ts";
import { answerBuild, continueSession, startSession } from "../src/anthropic/sessions.ts";
import { listLabSessions } from "../src/budget/ledger.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addAgent, addFloor, changeAgent, closeFloor } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { readFloorTeam, readState, writeState, type ProjectState } from "../src/state.ts";
import { teamOf } from "../src/teams.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace } from "./helpers.ts";

/** One team for each floor: the same people do every job there, and what a job is about is in its notes. */

const FLOOR = "studio";

function studio() {
  const p = paths(copyWorkspace({ harness: false }));
  addFloor(p, "Studio", "production");
  const f = fakeClient();
  const job = (name: string, goal = `Something about ${name} for the owner.`) => {
    createBuild(p, { name, goal, floor: FLOOR });
    return loadProject(p, name);
  };
  const start = (name: string) => startSession({ client: f.client, paths: p, project: loadProject(p, name), capUsd: 2 });
  const made = () => f.ops().filter((op) => op === "agents.create").length;
  return { p, f, job, start, made };
}

test("two jobs are done by the same team, each with notes of its own", async () => {
  const { p, f, job, start, made } = studio();
  job("ideas", "Find ideas for a channel about old films.");
  job("menu", "Write the menu of a bakery in Porto.");
  await start("ideas");
  assert.equal(made(), 4, "a manager and three others");
  const team = readFloorTeam(p, FLOOR);
  const [one] = f.calls.filter((c) => c.op === "sessions.create");
  await start("menu");
  const two = f.calls.findLast((c) => c.op === "sessions.create")!;
  assert.equal(made(), 4, "nobody new for the second job");
  assert.equal(f.ops().filter((op) => op === "environments.create").length, 1);
  assert.ok(!f.ops().some((op) => op.startsWith("agents.update")), "and nobody has to be changed for it");
  assert.deepEqual({ ...readFloorTeam(p, FLOOR), updated_at: "" }, { ...team, updated_at: "" });
  assert.deepEqual([one!.params.agent, one!.params.environment_id], [two.params.agent, two.params.environment_id]);

  const [ideas, menu] = [readState(p, "ideas"), readState(p, "menu")];
  assert.deepEqual([ideas.agent_id, menu.agent_id], [undefined, undefined], "a job has no agents of its own");
  assert.notEqual(ideas.memory_store_id, menu.memory_store_id);
  const about = (s: ProjectState) => f.notes(s.memory_store_id!).get("/objective.md")!.content;
  assert.match(about(ideas), /old films/);
  assert.doesNotMatch(about(ideas), /bakery/);
  assert.match(about(menu), /bakery in Porto/);
  for (const c of f.calls.filter((x) => x.op === "agents.create")) {
    assert.doesNotMatch(c.params.system, /old films|bakery in Porto/);
    assert.match(c.params.name, /^everloop-studio-/);
    assert.equal(c.params.metadata.everloop_floor, FLOOR);
  }
});

test("two jobs that start at the same moment do not hire the team twice", async () => {
  const { job, start, made, f } = studio();
  job("ideas");
  job("menu");
  await Promise.all([start("ideas"), start("menu")]);
  assert.equal(made(), 4);
  assert.equal(f.ops().filter((op) => op === "sessions.create").length, 2);
});

test("somebody new on the floor works on the next job that starts", async () => {
  const { p, f, job, start } = studio();
  job("ideas");
  await start("ideas");
  addAgent(p, FLOOR, { name: "Fact checker", job: "Opens every source and says what is not true", can: ["web"], model: "claude-sonnet-5-6", effort: "low" });
  job("menu");
  await start("menu");
  const { params } = f.calls.findLast((c) => c.op === "sessions.create")!;
  assert.equal(params.agent.version ?? readFloorTeam(p, FLOOR).agent_version, 2);
  assert.ok(readFloorTeam(p, FLOOR).team["fact-checker"]);
});

test("a job with agents of its own in its settings keeps a team of its own", async () => {
  const { p, f, job, start, made } = studio();
  const { file } = job("ideas");
  job("menu");
  await start("menu");
  const shared = readFloorTeam(p, FLOOR);
  appendFileSync(file, "\nteam:\n  agents:\n    video-editor:\n      model: claude-sonnet-5-6\n      effort: low\n");
  const project = loadProject(p, "ideas");
  assert.equal(teamOf(p, project).whole_floor, false);
  await start("ideas");
  assert.equal(made(), 8);
  assert.deepEqual(readFloorTeam(p, FLOOR), shared);
  assert.ok(readState(p, "ideas").agent_id && readState(p, "ideas").agent_id !== shared.agent_id);
});

test("agents that were removed elsewhere are made again before the next job", async () => {
  const { p, f, job, start, made } = studio();
  job("ideas");
  await start("ideas");
  const old = readFloorTeam(p, FLOOR);
  for (const id of [old.agent_id!, old.team["video-editor"]!.id]) await f.client.beta.agents.archive(id);
  const steps: Step[] = [];
  await readyTeam({ client: f.client, paths: p, project: loadProject(p, "ideas"), onStep: (s) => void steps.push(s) });
  const now = readFloorTeam(p, FLOOR);
  assert.equal(made(), 6);
  assert.notEqual(now.agent_id, old.agent_id);
  assert.notEqual(now.team["video-editor"]!.id, old.team["video-editor"]!.id);
  assert.equal(now.team["script-writer"]!.id, old.team["script-writer"]!.id, "the others stay");
  const manager = f.calls.findLast((c) => c.op === "agents.create" && c.params.multiagent)!.params;
  assert.ok(JSON.stringify(manager.multiagent).includes(now.team["video-editor"]!.id), "the new manager knows the new editor");
});

test("a changed job is told to a session that goes on, and an answer needs the team it began with", async () => {
  const { p, f, job, start } = studio();
  const { file } = job("ideas", "Find ideas for a channel about old films.");
  await start("ideas");
  const { agent_id, agent_version, memory_store_id } = { ...readFloorTeam(p, FLOOR), ...readState(p, "ideas") };
  f.sessions.push(fakeSession({ id: "sesn_1", agent: { id: readFloorTeam(p, FLOOR).agent_id!, version: 1 }, metadata: { managed_by: "everloop", everloop_topic: "ideas" }, created_at: new Date(Date.now() + 1000).toISOString() }));
  const go = () => continueSession({ client: f.client, paths: p, project: loadProject(p, "ideas"), sessionId: "sesn_1", addUsd: 1 });
  const said = () => JSON.stringify(f.calls.findLast((c) => c.op === "events.send sesn_1")!.params);
  await go();
  assert.doesNotMatch(said(), /objective\.md/);
  writeFileSync(file, readFileSync(file, "utf8").replace("old films", "new games"));
  await go();
  assert.match(said(), /objective\.md/);
  assert.match(f.notes(memory_store_id!).get("/objective.md")!.content, /new games/);
  assert.ok(agent_id !== undefined || agent_version !== undefined);

  const answer = () => answerBuild({ client: f.client, paths: p, project: loadProject(p, "ideas"), kind: "more", usd: 1 });
  assert.equal((await answer()).continued, true);
  changeAgent(p, FLOOR, "video-editor", { effort: "low" });
  assert.equal((await answer()).continued, false, "a new session, with today's team and the notes of the job");
});

/** What an earlier version left behind: a job with agents of its own. */
async function old(p: Paths, f: ReturnType<typeof fakeClient>, name: string): Promise<void> {
  const project = loadProject(p, name);
  const st = readState(p, name);
  for (const id of agentIds(project.config).toReversed()) {
    const params = buildAgentParams(project.config, id, renderAgentPrompt(p, project, id), {});
    const { id: agent, version } = await f.client.beta.agents.create({ ...params, metadata: { managed_by: "everloop", everloop_topic: name, everloop_role: id } } as never);
    if (id === "manager") Object.assign(st, { agent_id: agent, agent_version: version });
    else st.team[id] = { id: agent, version };
  }
  writeState(p, name, st);
}

test("copies of the team from before are found and removed, and nobody who is needed", async () => {
  const { p, f, job, start } = studio();
  job("ideas");
  job("menu");
  await old(p, f, "ideas");
  await old(p, f, "menu");
  await start("ideas");
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  await f.client.beta.agents.create({ name: "everloop-shop-manager", metadata: { managed_by: "everloop", everloop_floor: "shop", everloop_role: "manager" } } as never);
  await f.client.beta.agents.create({ name: "somebody-elses", metadata: {} } as never).catch(() => {});

  const sessions = () => listLabSessions(f.client, p);
  const teams = await accountTeams(f.client, p, await sessions());
  assert.deepEqual(teams.inUse.map((t) => [t.title, t.floor, t.agents.length]), [["Efficient AI video upscaling for 4-8 GB consumer GPUs", false, 3], ["Studio", true, 4]]);
  assert.deepEqual(teams.inUse[1]!.agents.map((a) => a.name), ["Studio Manager", "Script Writer", "Generative Artist", "Video Editor"].sort((a, b) => Number(b === "Studio Manager") - Number(a === "Studio Manager")));
  assert.deepEqual(teams.leftOver.map((t) => [t.of, t.agents.length]), [["ideas", 4], ["menu", 4]]);
  assert.deepEqual(teams.elsewhere.map((t) => [t.of, t.agents.length]), [["shop", 1]]);

  // One of the old teams is still at work, so it stays.
  f.sessions.push(fakeSession({ id: "sesn_old", status: "running", agent: { id: readState(p, "menu").agent_id! }, metadata: { managed_by: "everloop", everloop_topic: "menu" } }));
  const busy = await accountTeams(f.client, p, await sessions());
  assert.deepEqual(busy.leftOver.map((t) => t.busy), [undefined, "At work now"]);
  assert.equal(countAgents(removable(busy.leftOver)), 4);

  f.sessions.push(fakeSession({ id: "sesn_now", status: "running", agent: { id: readFloorTeam(p, FLOOR).agent_id! }, metadata: { managed_by: "everloop", everloop_topic: "ideas" } }));
  assert.equal((await accountTeams(f.client, p, await sessions())).leftOver[0]!.busy, undefined, "the floor's team does the job now, so its old one is free");

  assert.equal(await removeTeams(f.client, p, "leftOver", await sessions()), 4);
  assert.deepEqual(f.ops().filter((op) => op.startsWith("agents.archive")).length, 4);
  assert.match(f.ops().find((op) => op.startsWith("agents.archive"))!, /manager/, "the manager lists the others, so it goes first");
  assert.deepEqual([readState(p, "ideas").agent_id, readState(p, "ideas").team], [undefined, {}]);
  assert.ok(readState(p, "ideas").memory_store_id, "its notes stay");
  assert.ok(readState(p, "menu").agent_id);

  const after = await accountTeams(f.client, p, await sessions());
  assert.deepEqual([after.leftOver.map((t) => t.of), after.inUse.length, after.elsewhere.length], [["menu"], 2, 1]);
  assert.equal(await removeTeams(f.client, p, "elsewhere", await sessions()), 1);
  assert.equal(f.ops().filter((op) => op === "agents.create").length, 4 + 4 + 4 + 3 + 2, "and nobody was made for looking");
});

test("a team that starts by itself is never removed", async () => {
  const { p, f, job } = studio();
  job("ideas");
  await old(p, f, "ideas");
  f.deployments.push({ id: "depl_1", agent: { id: readState(p, "ideas").agent_id } });
  const { leftOver } = await accountTeams(f.client, p, []);
  assert.deepEqual([leftOver[0]!.busy, removable(leftOver).length], ["Starts by itself", 0]);
  assert.equal(await removeTeams(f.client, p, "leftOver", []), 0);
});

test("a session of an old team still belongs to its job", async () => {
  const { p, f, job } = studio();
  job("ideas");
  await old(p, f, "ideas");
  f.sessions.push(fakeSession({ id: "sesn_old", agent: { id: readState(p, "ideas").agent_id! } }), fakeSession({ id: "sesn_new", metadata: { managed_by: "everloop", everloop_topic: "ideas" } }));
  assert.deepEqual((await listLabSessions(f.client, p)).map((s) => s.topic), ["ideas", "ideas"]);
});

test("research keeps a team for each topic", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const [one, two] = ["video-upscaling", "exploration"].map((name) => loadProject(p, name));
  for (const project of [one!, two!]) {
    assert.equal(teamOf(p, project), project.config);
    assert.equal(buildEnvironmentParams(project.config).name, `everloop-${project.config.name}`);
  }
});

test("a closed floor still knows its team", async () => {
  const { p, f, job, start } = studio();
  job("ideas");
  await start("ideas");
  closeFloor(p, FLOOR, true);
  const { inUse, leftOver } = await accountTeams(f.client, p, []);
  assert.deepEqual([inUse.map((t) => t.of), leftOver], [[FLOOR], []]);
});
