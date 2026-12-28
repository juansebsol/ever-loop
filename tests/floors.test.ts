import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODEL_NOTES, MODEL_PRICES, EFFORT_NOTES, findModel } from "../src/anthropic/pricing.ts";
import { planSchedule } from "../src/anthropic/deployments.ts";
import { provision, renderAgentPrompt, staleResources } from "../src/anthropic/provision.ts";
import { buildAgentParams, namesFor } from "../src/anthropic/resources.ts";
import { startSession } from "../src/anthropic/sessions.ts";
import { listLabSessions, type SessionSpend } from "../src/budget/ledger.ts";
import { buildingStatus, changeLimits, closeFloorSafely, moneyLeft, readLimits } from "../src/building.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { EFFORT_LEVELS, MODEL_IDS } from "../src/config/schema.ts";
import { addAgent, addFloor, allFloors, changeAgent, changeFloor, FloorError, listFloors, managerName, openFloor, readFloor, removeAgent, TEAMS, type TeamKind } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace, ROOT } from "./helpers.ts";

const workspace = () => paths(copyWorkspace({ harness: false }));
const job = (p: Paths, name: string, floor: string) => {
  createBuild(p, { name, goal: "Write a week of posts for a bakery that opens in May", floor });
  return loadProject(p, name);
};

test("the owner's floors and every ready-made team are valid", () => {
  assert.ok(listFloors(paths(ROOT)).length >= 1);
  const p = workspace();
  assert.deepEqual(allFloors(p).map((f) => f.id), ["websites", "research"], "a folder without floors has the starters");
  for (const kind of Object.keys(TEAMS) as TeamKind[]) {
    const f = addFloor(p, `Floor of ${kind}`, kind);
    const project = job(p, `job-${kind}`, f.id);
    assert.deepEqual(project.findings.filter((x) => x.severity === "error"), []);
    for (const id of ["manager", ...Object.keys(f.agents)]) assert.doesNotMatch(renderAgentPrompt(p, project, id), /\{\{|undefined|\[object/, `${kind} ${id}`);
  }
  assert.deepEqual(allFloors(p).map((f) => f.order), Array.from({ length: 2 + Object.keys(TEAMS).length }, (_, i) => i + 1));
  assert.ok(existsSync(join(p.floors, "websites.yaml")), "the starters stay when the first floor is added");
});

test("every model and thinking level can be chosen, with a price and a word about it", () => {
  for (const id of MODEL_IDS) assert.ok(MODEL_PRICES[id] && MODEL_NOTES[id], id);
  assert.deepEqual(Object.keys(EFFORT_NOTES), [...EFFORT_LEVELS]);
  assert.equal(findModel("Haiku 5.5"), "claude-haiku-5-5");
  assert.equal(findModel("claude-opus-5-6"), "claude-opus-5-6");
  assert.equal(findModel("gpt"), null);
});

test("an agent the owner describes gets its own job, model and only the tools it may use", async () => {
  const p = workspace();
  const floor = addFloor(p, "Social media", "solo");
  const { id } = addAgent(p, floor.id, { name: "Fact checker", job: "Checks every claim against its source", can: ["web"], model: "claude-haiku-5-5", effort: "low" });
  assert.equal(id, "fact-checker");
  const project = job(p, "spring-posts", floor.id);
  const text = renderAgentPrompt(p, project, id);
  assert.match(text, /Checks every claim against its source/);
  const params = buildAgentParams(project.config, id, text);
  assert.deepEqual(params.model, { id: "claude-haiku-5-5", effort: "low" });
  const tools = (params.tools![0] as any).configs.filter((t: any) => t.enabled).map((t: any) => t.name).sort();
  assert.deepEqual(tools, ["glob", "grep", "read", "web_fetch", "web_search"], "no files and no programs");
  assert.match(renderAgentPrompt(p, project, "manager"), /Fact checker/);
  assert.equal(namesFor("spring-posts", project.config)("everloop-spring-posts-fact-checker"), "Fact checker");

  const f = fakeClient();
  await provision({ client: f.client, paths: p, project });
  assert.deepEqual(staleResources(p, project), []);
  changeAgent(p, floor.id, id, { model: "claude-sonnet-5-6" });
  assert.deepEqual(staleResources(p, loadProject(p, "spring-posts")), [id], "a new model reaches the team with its next update");
  removeAgent(p, floor.id, id);
  await provision({ client: f.client, paths: p, project: loadProject(p, "spring-posts") });
  const manager = f.calls.findLast((c) => /^agents\.(create|update)/.test(c.op) && c.params.multiagent)!.params;
  assert.deepEqual(manager.multiagent.subagents, { type: "disabled" }, "a manager alone cannot call anybody");
});

test("a floor can call its manager something else, and nothing but the name changes", () => {
  const p = workspace();
  const floor = addFloor(p, "Media Team", "production");
  assert.equal(managerName(floor), "Studio Manager");
  assert.equal(managerName(readFloor(p, "websites")), "Manager");
  assert.deepEqual(Object.values(floor.agents).map((a) => a.name), ["Script Writer", "Generative Artist", "Video Editor"]);
  assert.equal(managerName(changeAgent(p, floor.id, "manager", { effort: "medium" })), "Studio Manager", "the name stays when the model or thinking level changes");
  assert.throws(() => addAgent(p, floor.id, { name: "Studio manager", job: "Leads the team as well", model: "claude-sonnet-5-6", effort: "low" }), /name of the manager/);

  const project = job(p, "first-video", floor.id);
  const { name: _, ...unnamed } = project.config.team.manager;
  const same = { ...project, config: { ...project.config, team: { ...project.config.team, manager: unnamed } } };
  assert.equal(renderAgentPrompt(p, project, "manager"), renderAgentPrompt(p, same, "manager"), "a name alone never asks for an update of the team");
});

test("changing a floor is checked before anything is written", () => {
  const p = workspace();
  const { id } = addFloor(p, "Social media", "marketing");
  const before = readFileSync(join(p.floors, `${id}.yaml`), "utf8");
  assert.throws(() => addFloor(p, "social MEDIA", "solo"), /already a floor called Social media/);
  assert.throws(() => changeFloor(p, id, { name: "x" }), FloorError);
  assert.throws(() => changeAgent(p, id, "nobody", { count: 2 }), /no agent "nobody"/);
  assert.throws(() => changeAgent(p, id, "copywriter", { count: 9 }), FloorError);
  assert.throws(() => changeAgent(p, id, "copywriter", { job: "" }), FloorError);
  assert.throws(() => changeAgent(p, id, "manager", { count: 2 }), /only the model/);
  assert.throws(() => removeAgent(p, id, "manager"), /needs its manager/);
  assert.throws(() => addAgent(p, id, { name: "Nobody in particular", model: "claude-sonnet-5-6", effort: "low" }), FloorError, "somebody without a job");
  assert.equal(readFileSync(join(p.floors, `${id}.yaml`), "utf8"), before);
  assert.notEqual(addFloor(p, "New", "solo").id, "new", "ids never hide a command");
  assert.throws(() => createBuild(p, { name: "a-site", goal: "x".repeat(30), floor: "research" }), /Research/);
});

test("closing a floor keeps its work, and is refused while anybody is there", async () => {
  const p = workspace();
  const empty = addFloor(p, "Empty", "solo");
  assert.equal(closeFloorSafely(p, empty.id, []), "removed");
  assert.equal(existsSync(join(p.floors, "empty.yaml")), false);

  const f = fakeClient();
  const floor = addFloor(p, "Marketing", "marketing");
  const project = job(p, "spring-posts", floor.id);
  await provision({ client: f.client, paths: p, project });
  const { sessionId } = await startSession({ client: f.client, paths: p, project, capUsd: 4 });
  assert.ok(sessionId);
  f.sessions.push(fakeSession({ id: sessionId, status: "running", metadata: { managed_by: "everloop", everloop_topic: "spring-posts" }, budget: { max_list_cost: { amount: "400" } }, usage: { list_cost: { amount: "150" } } }));
  const sessions = await listLabSessions(f.client, p);
  assert.throws(() => closeFloorSafely(p, floor.id, sessions), /at work/);
  const idle = sessions.map((s) => ({ ...s, status: "idle" }));
  assert.equal(closeFloorSafely(p, floor.id, idle), "closed");
  assert.equal(loadProject(p, "spring-posts").floor.closed !== undefined, true, "its work can still be read");
  await assert.rejects(startSession({ client: f.client, paths: p, project: loadProject(p, "spring-posts"), capUsd: 4 }), /floor Marketing is closed/);
  assert.equal(openFloor(p, floor.id).closed, undefined);
  closeFloorSafely(p, "research", []);
  closeFloorSafely(p, floor.id, idle);
  assert.throws(() => closeFloorSafely(p, "websites", []), /only floor/);
});

test("a closed floor starts nothing on its own", async () => {
  const p = workspace();
  addFloor(p, "Reports", "reports"); // writes the starters to disk too
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  assert.deepEqual(planSchedule(p, loadProject(p, "video-upscaling")).errors, []);
  assert.equal(closeFloorSafely(p, "research", []), "closed");
  assert.match(planSchedule(p, loadProject(p, "video-upscaling")).errors.join(), /Research is closed/);
});

test("the building adds up what floors spend, and a floor only limits one session", () => {
  const p = workspace();
  const floor = addFloor(p, "Marketing", "marketing");
  changeFloor(p, floor.id, { sessionUsd: 8 });
  const project = job(p, "spring-posts", floor.id);
  const at = new Date().toISOString();
  const session = (id: string, topic: string | null, status: string, cost: number, cap: number) =>
    ({ id, topic, status, listCostUsd: cost, budgetUsd: cap, createdAt: at, agentVersion: 1, title: null, activeSeconds: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, deploymentId: null, continued: [] }) satisfies SessionSpend;
  const sessions = [session("a", "spring-posts", "running", 1, 4), session("b", "exploration", "idle", 2, 10), session("c", "a-deleted-topic", "idle", 0.5, 10)];
  const b = buildingStatus(p, sessions);
  const of = (id: string) => b.floors.find((f) => f.floor.id === id)!;
  assert.deepEqual([of(floor.id).atWork.length, of(floor.id).spend.monthUsd, of(floor.id).spend.runningUsd], [1, 1, 3]);
  assert.deepEqual([of("research").atWork.length, of("research").spend.monthUsd], [0, 2]);
  assert.deepEqual([b.monthUsd, b.runningUsd, b.leftTodayUsd, b.leftMonthUsd], [3.5, 3, 3.5, 243.5]);
  assert.deepEqual([project.config.budget.session_usd, moneyLeft(p, project, sessions).month, moneyLeft(p, project, sessions, "a").month], [8, 243.5, 246.5]);
  assert.equal(moneyLeft(p, loadProject(p, "video-upscaling"), sessions).month, 243.5);
});

test("limits are changed in lab.yaml without losing its comments, and must fit each other", () => {
  const p = workspace();
  const comments = (text: string) => text.split("\n").filter((l) => l.includes("#")).map((l) => l.slice(l.indexOf("#")));
  const before = readFileSync(p.lab, "utf8");
  assert.deepEqual(changeLimits(p, { dailyUsd: 40 }), { ...readLimits(p), dailyUsd: 40 });
  assert.equal(readLimits(p).dailyUsd, 40);
  assert.equal(loadProject(p, "exploration").config.budget.daily_usd, 40);
  assert.deepEqual(comments(readFileSync(p.lab, "utf8")), comments(before));
  assert.throws(() => changeLimits(p, { sessionUsd: 50 }), /at least that of one session/);
  assert.throws(() => changeLimits(p, { monthlyUsd: 30 }), /at least that of a day/);
  assert.throws(() => changeLimits(p, { sessionUsd: 500 }), /between/);
  changeFloor(p, "websites", { sessionUsd: 30 });
  assert.throws(() => changeLimits(p, { dailyUsd: 20 }), /floor Websites/);
  writeFileSync(p.lab, "title: x\n");
  assert.throws(() => readLimits(p), /no complete budget/);
});
