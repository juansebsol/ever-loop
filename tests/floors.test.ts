import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { MODEL_NOTES, MODEL_PRICES, EFFORT_NOTES, findModel } from "../src/anthropic/pricing.ts";
import { planSchedule } from "../src/anthropic/deployments.ts";
import { provision, renderAgentPrompt, staleResources } from "../src/anthropic/provision.ts";
import { buildAgentParams, namesFor } from "../src/anthropic/resources.ts";
import { startSession } from "../src/anthropic/sessions.ts";
import { listLabSessions, type SessionSpend } from "../src/budget/ledger.ts";
import { buildingStatus, changeLimits, closeFloorSafely, moneyLeft, readLimits } from "../src/building.ts";
import { createBuild } from "../src/builds.ts";
import { listTopics, loadProject } from "../src/config/load.ts";
import { EFFORT_LEVELS, MODEL_IDS, type Work } from "../src/config/schema.ts";
import { addAgent, addFloor, allFloors, bringBack, changeAgent, changeFloor, FIRST_FLOOR, FloorError, hireType, isNew, managerName, openFloor, readFloor, removeAgent, TEAMS, type TeamKind } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { AGENT_TYPES, typesFor } from "../src/people.ts";
import { settle } from "../src/setup.ts";
import { readState, writeState } from "../src/state.ts";
import { createTopic } from "../src/topics.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace, newWorkspace, writeSkill } from "./helpers.ts";

const workspace = () => paths(copyWorkspace({ harness: false }));
const job = (p: Paths, name: string, floor: string) => {
  createBuild(p, { name, goal: "Write a week of posts for a bakery that opens in May", floor });
  return loadProject(p, name);
};

test("every ready-made team is valid, and work finds its way to it", () => {
  const p = workspace();
  assert.deepEqual(allFloors(p).map((f) => f.id), ["websites", "research"]);
  for (const kind of ["software", "production", "custom"] as const) {
    const f = addFloor(p, `Floor of ${kind}`, kind);
    const project = job(p, `job-${kind}`, f.id);
    assert.deepEqual(project.findings.filter((x) => x.severity === "error"), []);
    for (const id of ["manager", ...Object.keys(f.agents)]) assert.doesNotMatch(renderAgentPrompt(p, project, id), /\{\{|undefined|\[object/, `${kind} ${id}`);
  }
  assert.deepEqual(allFloors(p).map((f) => f.order), [1, 2, 3, 4, 5]);
  assert.throws(() => addFloor(p, "More research", "research"), /has a floor already, Research/);
});

test("a new building has only a manager, and the first floor that is chosen takes that place", () => {
  for (const kind of Object.keys(TEAMS) as TeamKind[]) {
    const p = paths(newWorkspace());
    settle(p);
    assert.equal(isNew(p), true);
    assert.deepEqual(allFloors(p).map((f) => [f.id, managerName(f), Object.keys(f.agents)]), [[FIRST_FLOOR, "Manager", []]]);
    const f = addFloor(p, "Mine", kind);
    assert.deepEqual(allFloors(p).map((x) => x.name), ["Mine"], kind);
    assert.deepEqual(listTopics(p), kind === "research" ? ["exploration"] : []);
    if (kind === "research") assert.deepEqual(loadProject(p, "exploration").findings, []);
    else assert.equal(job(p, "a-job", f.id).floor.id, f.id);
  }
  const p = paths(newWorkspace());
  settle(p);
  assert.throws(() => createTopic(p, { name: "tiny-models", title: "Tiny models", objective: "Find out how small a model can be", research_question: "How small can it be?" }), /floor of its own/);
  createBuild(p, { name: "a-letter", goal: "A letter to all our customers" });
  assert.deepEqual(allFloors(p).map((f) => f.id), [FIRST_FLOOR], "a manager alone can work too, and stays");
  assert.equal(loadProject(p, "a-letter").floor.id, FIRST_FLOOR);
  hireType(p, FIRST_FLOOR, "developer");
  assert.deepEqual(Object.keys(readFloor(p, FIRST_FLOOR).agents), ["developer"]);
});

test("the types of agents are the ones that were agreed on, and one more of a kind works beside the first", () => {
  assert.deepEqual(AGENT_TYPES.map((t) => t.name), ["Researcher", "Designer", "Developer", "Tester", "Script Writer", "Generative Artist", "Video Editor", "Studio Manager"]);
  const p = workspace();
  const { id } = addFloor(p, "Everybody", "custom");
  for (const t of AGENT_TYPES) hireType(p, id, t.id);
  const f = readFloor(p, id);
  assert.deepEqual([...Object.values(f.agents).map((a) => a.name), managerName(f)], AGENT_TYPES.map((t) => t.name), "the Studio Manager is the one who leads");
  assert.equal(new Set(Object.values(f.agents).flatMap((a) => a.color ?? [])).size, 3, "each has a color of its own");
  assert.equal(hireType(p, id, "developer").floor.agents.developer!.count, 2);
  assert.throws(() => hireType(p, id, "studio-manager"), /has a Studio Manager already/);
  const missing = (managerName: string, work: Work) => AGENT_TYPES.filter((t) => !typesFor({ managerName, work }).includes(t)).map((t) => t.id);
  assert.deepEqual([missing("Manager", "anything"), missing("Studio Manager", "anything"), missing("Manager", "research")], [[], ["studio-manager"], ["studio-manager"]], "one is enough");
  const studio = addFloor(p, "Studio", "production");
  assert.throws(() => hireType(p, studio.id, "studio-manager"), /has a Studio Manager already/);
  const project = job(p, "everything", id);
  for (const a of Object.keys(f.agents)) assert.doesNotMatch(renderAgentPrompt(p, project, a), /\{\{|undefined|\[object/, a);
});

test("what was in the main folder moves into the building, with nothing changed", () => {
  const p = paths(newWorkspace());
  mkdirSync(join(p.root, "floors"));
  mkdirSync(join(p.root, "rules"));
  mkdirSync(join(p.root, "builds/a-site"), { recursive: true });
  const old = workspace();
  const floor = readFileSync(join(old.floors, "websites.yaml"), "utf8");
  writeFileSync(join(p.root, "floors/websites.yaml"), floor);
  writeFileSync(join(p.root, "rules/tester.md"), "- Look twice.\n");
  writeFileSync(join(p.root, "builds/a-site/everloop.yaml"), "x");
  writeFileSync(join(p.root, "lab.yaml"), readFileSync(old.lab, "utf8"));
  settle(p);
  assert.equal(readFileSync(join(p.floors, "websites.yaml"), "utf8"), floor);
  assert.equal(readFileSync(p.lab, "utf8"), readFileSync(old.lab, "utf8"));
  assert.equal(readFileSync(join(p.rules, "tester.md"), "utf8"), "- Look twice.\n");
  assert.deepEqual([existsSync(join(p.builds, "a-site/everloop.yaml")), existsSync(join(p.root, "lab.yaml")), existsSync(join(p.root, "floors")), existsSync(`${p.building}.new`)], [true, false, false, false]);
  const before = allFloors(p).length;
  settle(p);
  assert.equal(allFloors(p).length, before, "it happens once");

  // Stopped half way, and from before there were files for floors.
  const q = paths(newWorkspace());
  mkdirSync(join(`${q.building}.new`, "topics/old-topic"), { recursive: true });
  writeFileSync(join(q.root, "lab.yaml"), readFileSync(old.lab, "utf8"));
  settle(q);
  assert.equal(existsSync(join(q.topics, "old-topic")), true);
  assert.deepEqual(allFloors(q).map((f) => f.id), ["websites", "research"]);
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
  const floor = addFloor(p, "Social media", "custom");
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

test("a Studio Manager takes the place of the Manager, and a Manager can come back", () => {
  const p = workspace();
  writeSkill(p.root, "house-style", "Whenever you write a text");
  const { id } = addFloor(p, "Channel", "custom");
  hireType(p, id, "researcher");
  changeAgent(p, id, "manager", { model: "claude-sonnet-5-6", effort: "medium", skills: ["house-style"] });
  job(p, "first-video", id);
  const says = () => renderAgentPrompt(p, loadProject(p, "first-video"), "manager");
  const [before, told] = [readFloor(p, id), says()];

  const { floor, id: who } = hireType(p, id, "studio-manager");
  assert.deepEqual([who, managerName(floor), Object.keys(floor.agents)], ["manager", "Studio Manager", ["researcher"]], "nobody is there twice");
  assert.deepEqual(floor.manager, { ...before.manager, name: "Studio Manager" }, "the settings of the Manager stay");
  assert.equal(says(), told);
  assert.throws(() => hireType(p, id, "studio-manager"), /has a Studio Manager already/);

  assert.deepEqual(removeAgent(p, id, "manager"), before);
  assert.throws(() => removeAgent(p, id, "manager"), /every floor needs its manager/);
  for (const name of ["Studio Manager", "studio manager"]) assert.throws(() => addAgent(p, id, { name, job: "Leads the team as well", model: "claude-sonnet-5-6", effort: "low" }), /leads a floor/);
  assert.throws(() => changeAgent(p, id, "researcher", { name: "Studio Manager" }), /leads a floor/);
  assert.throws(() => hireType(p, "research", "studio-manager"), /only does research/);
});

test("a floor from before, with a Studio Manager under a Manager, has one who leads", () => {
  const p = workspace();
  const { id } = addFloor(p, "Channel", "custom");
  hireType(p, id, "researcher");
  const file = join(p.floors, `${id}.yaml`);
  const from = parse(readFileSync(file, "utf8"));
  const FORMER = "Looks after the YouTube channel. Writes a title that says what the video shows, a short description, and a note for the owner. Checks every video before handing it in: nothing is cut off, picture and sound fit together, and the license of music, clips and voices allows it. Sends back what looks mass-produced or promises what it does not show.";
  const skill = "house-style";
  const was = (more: object) => writeFileSync(file, stringify({ ...from, house_rules: "Short sentences.", agents: { ...from.agents, "studio-manager": { name: "Studio Manager", job: FORMER, can: ["web", "files", "programs"], count: 1, model: "claude-sonnet-5-6", effort: "medium", color: "olive", ...more } } }));
  was({ skills: [skill] });
  const now = readFloor(p, id);
  assert.deepEqual([managerName(now), Object.keys(now.agents), now.manager.skills, now.manager.model, now.house_rules], ["Studio Manager", ["researcher"], [skill], from.manager.model, "Short sentences."]);
  assert.deepEqual(allFloors(p).find((f) => f.id === id), now);
  assert.doesNotMatch(readFileSync((changeFloor(p, id, { name: "Our channel" }), file), "utf8"), /olive/, "the file follows with the next change");

  // What the owner wrote or chose for them stays, until the owner replaces the Manager. Even then the words are kept.
  was({ job: "Answers comments in the tone of a pirate" });
  assert.deepEqual([managerName(readFloor(p, id)), Object.keys(readFloor(p, id).agents)], ["Manager", ["researcher", "studio-manager"]]);
  const { floor } = hireType(p, id, "studio-manager");
  assert.deepEqual([managerName(floor), Object.keys(floor.agents), floor.house_rules], ["Studio Manager", ["researcher"], "Short sentences.\n\nFor the Studio Manager: Answers comments in the tone of a pirate"]);
  was({ media: { clips: "omni-720p" } });
  assert.equal(managerName(readFloor(p, id)), "Manager", "whoever makes clips stays");
});

test("a floor can call its manager something else, and nothing but the name changes", () => {
  const p = workspace();
  const floor = addFloor(p, "Media Team", "production");
  assert.equal(managerName(floor), "Studio Manager");
  assert.equal(managerName(readFloor(p, "websites")), "Manager");
  assert.deepEqual(Object.values(floor.agents).map((a) => a.name), ["Script Writer", "Generative Artist", "Video Editor"]);
  assert.equal(managerName(changeAgent(p, floor.id, "manager", { effort: "medium" })), "Studio Manager", "the name stays when the model or thinking level changes");
  assert.throws(() => addAgent(p, floor.id, { name: "Studio manager", job: "Leads the team as well", model: "claude-sonnet-5-6", effort: "low" }), /leads a floor/);

  const says = () => renderAgentPrompt(p, loadProject(p, "first-video"), "manager");
  job(p, "first-video", floor.id);
  const before = says();
  const file = join(p.floors, `${floor.id}.yaml`);
  writeFileSync(file, readFileSync(file, "utf8").replace("name: Studio Manager", "name: Boss"));
  assert.equal(managerName(readFloor(p, floor.id)), "Boss");
  assert.equal(says(), before, "a name alone never asks for an update of the team");
});

test("changing a floor is checked before anything is written", () => {
  const p = workspace();
  const { id } = addFloor(p, "Social media", "production");
  const before = readFileSync(join(p.floors, `${id}.yaml`), "utf8");
  assert.throws(() => addFloor(p, "social MEDIA", "custom"), /already a floor called Social media/);
  assert.throws(() => changeFloor(p, id, { name: "x" }), FloorError);
  assert.throws(() => changeAgent(p, id, "nobody", { count: 2 }), /no agent "nobody"/);
  assert.throws(() => changeAgent(p, id, "script-writer", { count: 9 }), FloorError);
  assert.throws(() => changeAgent(p, id, "script-writer", { job: "" }), FloorError);
  assert.throws(() => changeAgent(p, id, "manager", { count: 2 }), /only the model/);
  assert.throws(() => removeAgent(p, "websites", "manager"), /needs its manager/);
  assert.throws(() => addAgent(p, id, { name: "Nobody in particular", model: "claude-sonnet-5-6", effort: "low" }), FloorError, "somebody without a job");
  assert.equal(readFileSync(join(p.floors, `${id}.yaml`), "utf8"), before);
  assert.notEqual(addFloor(p, "New", "custom").id, "new", "ids never hide a command");
  assert.throws(() => createBuild(p, { name: "a-site", goal: "x".repeat(30), floor: "research" }), /Research/);
});

test("closing a floor keeps its work, and is refused while anybody is there", async () => {
  const p = workspace();
  const empty = addFloor(p, "Empty", "custom");
  assert.equal(closeFloorSafely(p, empty.id, []), "removed");
  assert.equal(existsSync(join(p.floors, "empty.yaml")), false);

  const f = fakeClient();
  const floor = addFloor(p, "Marketing", "production");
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

test("a research floor where nobody did anything can be removed, with the topic it came with, and brought back", () => {
  const p = workspace();
  rmSync(p.topics, { recursive: true });
  rmSync(join(p.floors, "research.yaml"));
  const used = () => buildingStatus(p, []).floors.find((f) => f.floor.id === "research")?.used;
  const explore = join(p.topics, "exploration");
  const floor = addFloor(p, "Lab", "research");
  assert.equal(floor.id, "research");
  assert.equal(used(), false, "finding topics comes with every research floor");
  assert.equal(closeFloorSafely(p, "research", []), "removed");
  assert.equal(existsSync(explore), false);

  assert.deepEqual(bringBack(p, floor), floor);
  assert.ok(existsSync(join(explore, "everloop.yaml")));
  assert.throws(() => bringBack(p, floor), /open already/);

  // Whatever the owner or a team did there stays.
  writeFileSync(join(explore, "direction.md"), "Look at audio.");
  assert.equal(used(), true);
  assert.equal(closeFloorSafely(p, "research", []), "closed");
  assert.equal(readFileSync(join(explore, "direction.md"), "utf8"), "Look at audio.");
  assert.deepEqual(bringBack(p, floor), floor, "a closed one is open again, where it was");
  rmSync(join(explore, "direction.md"));
  assert.equal(used(), false);
  writeState(p, "exploration", { ...readState(p, "exploration"), memory_store_id: "memstore_1" });
  assert.equal(used(), true, "its team was set up at Anthropic");
});

test("a floor is not brought back beside another one with its name", () => {
  const p = workspace();
  const floor = addFloor(p, "Shop", "custom");
  closeFloorSafely(p, floor.id, []);
  changeFloor(p, "websites", { name: "Shop" });
  assert.throws(() => bringBack(p, floor), /already a floor called Shop/);
});

test("a closed floor starts nothing on its own", async () => {
  const p = workspace();
  addFloor(p, "Studio", "production");
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  assert.deepEqual(planSchedule(p, loadProject(p, "video-upscaling")).errors, []);
  assert.equal(closeFloorSafely(p, "research", []), "closed");
  assert.match(planSchedule(p, loadProject(p, "video-upscaling")).errors.join(), /Research is closed/);
});

test("the building adds up what floors spend, and a floor only limits one session", () => {
  const p = workspace();
  const floor = addFloor(p, "Marketing", "production");
  changeFloor(p, floor.id, { sessionUsd: 8 });
  const project = job(p, "spring-posts", floor.id);
  const at = new Date().toISOString();
  const session = (id: string, topic: string | null, status: string, cost: number, cap: number) =>
    ({ id, topic, status, listCostUsd: cost, budgetUsd: cap, createdAt: at, agentId: "agent_manager", agentVersion: 1, title: null, activeSeconds: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, deploymentId: null, continued: [] }) satisfies SessionSpend;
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
