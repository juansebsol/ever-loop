import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { parse, stringify } from "yaml";
import { MODEL_NOTES, MODEL_PRICES, EFFORT_NOTES, findModel } from "../src/anthropic/pricing.ts";
import { planSchedule } from "../src/anthropic/deployments.ts";
import { provision, renderAgentPrompt, staleResources } from "../src/anthropic/provision.ts";
import { buildAgentParams, namesFor } from "../src/anthropic/resources.ts";
import { startSession } from "../src/anthropic/sessions.ts";
import { listLabSessions, type SessionSpend } from "../src/budget/ledger.ts";
import { buildingStatus, changeKindSafely, changeLimits, closeFloorSafely, moneyLeft, readLimits } from "../src/building.ts";
import { createBuild } from "../src/builds.ts";
import { cmdFloor, FLOOR_USAGE, useClient } from "../src/cli/commands.ts";
import { parseArgv } from "../src/cli/main.ts";
import { capture } from "../src/cli/ui.ts";
import { listTopics, loadProject } from "../src/config/load.ts";
import { EFFORT_LEVELS, MODEL_IDS, type Work } from "../src/config/schema.ts";
import { addAgent, addFloor, allFloors, bringBack, changeAgent, changeFloor, changeKind, FIRST_FLOOR, FloorError, handInVideos, hireType, isNew, openFloor, readFloor, removeAgent, TEAMS, undoKind } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { readSettings } from "../src/posts/channel.ts";
import { AGENT_TYPES, canBecome, changeOfTeam, kindOf, outgrown, type TeamKind } from "../src/people.ts";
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
    assert.deepEqual(allFloors(p).map((f) => [f.id, Object.keys(f.agents)]), [[FIRST_FLOOR, []]]);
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
  assert.deepEqual(AGENT_TYPES.map((t) => t.name), ["Researcher", "Designer", "Developer", "Tester", "Script Writer", "Generative Artist", "Video Editor", "Game Developer", "Beta Tester"]);
  const p = workspace();
  const { id } = addFloor(p, "Everybody", "custom");
  for (const t of AGENT_TYPES) hireType(p, id, t.id);
  const f = readFloor(p, id);
  assert.deepEqual(Object.values(f.agents).map((a) => a.name), AGENT_TYPES.map((t) => t.name));
  assert.equal(new Set(Object.values(f.agents).flatMap((a) => a.color ?? [])).size, 5, "each has a color of its own");
  assert.equal(hireType(p, id, "developer").floor.agents.developer!.count, 2);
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

test("a floor from before, with a Studio Manager, is led by a Manager like all others", () => {
  const p = workspace();
  const { id } = addFloor(p, "Channel", "custom");
  hireType(p, id, "researcher");
  const project = job(p, "first-video", id);
  const says = () => renderAgentPrompt(p, project, "manager");
  const [now, told] = [readFloor(p, id), says()];
  const file = join(p.floors, `${id}.yaml`);
  const from = parse(readFileSync(file, "utf8"));
  const was = (more: { manager?: object; agent?: object }) =>
    writeFileSync(file, stringify({ ...from, manager: { ...more.manager, ...from.manager }, agents: { ...from.agents, ...(more.agent ? { "studio-manager": { name: "Studio Manager", job: FORMER, can: ["web", "files", "programs"], count: 1, model: "claude-sonnet-5-6", effort: "medium", color: "olive", ...more.agent } } : {}) } }));
  const FORMER = "Looks after the YouTube channel. Writes a title that says what the video shows, a short description, and a note for the owner. Checks every video before handing it in: nothing is cut off, picture and sound fit together, and the license of music, clips and voices allows it. Sends back what looks mass-produced or promises what it does not show.";

  was({ manager: { name: "Studio Manager" } });
  assert.deepEqual(readFloor(p, id), now, "only the name goes");
  assert.equal(says(), told, "so nobody asks for an update of the team");
  assert.doesNotMatch(readFileSync((changeFloor(p, id, { name: "Our channel" }), file), "utf8"), /Studio Manager/, "the file follows with the next change");

  was({ agent: { skills: ["house-style"] } });
  assert.deepEqual([Object.keys(readFloor(p, id).agents), readFloor(p, id).manager.skills], [["researcher"], ["house-style"]], "one who worked under a manager goes, and leaves the skills");
  // What the owner wrote or chose for somebody stays.
  for (const agent of [{ job: "Answers comments in the tone of a pirate" }, { media: { clips: "omni-720p" } }]) {
    was({ agent });
    assert.deepEqual(Object.keys(readFloor(p, id).agents), ["researcher", "studio-manager"]);
  }
});

test("a floor can become something else, and everything but its team stays", () => {
  const p = workspace();
  writeSkill(p.root, "house-style", "Whenever you write a text");
  const { id } = addFloor(p, "Studio", "production");
  changeAgent(p, id, "manager", { model: "claude-sonnet-5-6", effort: "medium", skills: ["house-style"] });
  changeAgent(p, id, "video-editor", { effort: "low" });
  hireType(p, id, "researcher");
  addAgent(p, id, { name: "Fact checker", job: "Checks every claim against its source", can: ["web"], model: "claude-haiku-5-5", effort: "low" });
  changeFloor(p, id, { houseRules: "Short sentences.", sessionUsd: 7 });
  job(p, "first-video", id);
  const before = readFloor(p, id);
  assert.deepEqual([kindOf(before), canBecome(before), loadProject(p, "first-video").config.work], ["production", ["software", "games"], "anything"], "with people for videos, Custom would change nothing");
  assert.deepEqual(changeOfTeam(before, "software"), { leave: ["script-writer", "generative-artist", "video-editor"], join: ["designer", "developer", "tester"] });

  const { floor, before: former } = changeKind(p, id, "software", { keep: ["video-editor"] });
  assert.deepEqual([kindOf(floor), Object.keys(floor.agents)], ["software", ["designer", "developer", "tester", "video-editor", "researcher", "fact-checker"]]);
  const { agents: _, work: __, ...rest } = floor;
  const { agents: ___, work: ____, ...rested } = before;
  assert.deepEqual(rest, rested, "the name, the manager, the rules and the limit stay");
  assert.equal(floor.agents["video-editor"]!.effort, "low");
  const project = loadProject(p, "first-video");
  assert.deepEqual([project.config.work, project.findings.filter((x) => x.severity === "error")], ["software", []], "a job from before is still there");
  assert.throws(() => changeKind(p, id, "software"), /is a Websites floor already/);

  assert.deepEqual(undoKind(p, former), before);
  assert.deepEqual(readFloor(p, id), before);

  // Custom keeps everybody, and only the work changes.
  assert.deepEqual(canBecome(readFloor(p, "websites")), ["games", "production", "custom"]);
  const site = readFloor(p, "websites");
  const own = changeKind(p, "websites", "custom").floor;
  assert.deepEqual([own.work, own.agents, kindOf(own)], ["anything", site.agents, "custom"]);

  for (const kind of ["software", "custom"] as const) assert.throws(() => changeKind(p, "research", kind), /floor of its own/);
  assert.throws(() => changeKind(p, id, "research"), /floor of its own/);
  const at = { id: "sesn_1", topic: "first-video", status: "running" } as SessionSpend;
  assert.throws(() => changeKindSafely(p, id, "software", {}, [at]), /Studio is at work/);
  assert.equal(kindOf(changeKindSafely(p, id, "software", {}, [{ ...at, status: "terminated" }]).floor), "software");
});

test("the typed command changes a floor too, and says who left and who joined", async () => {
  const p = workspace();
  addFloor(p, "Studio", "production");
  useClient(fakeClient().client);
  const floor = (line: string) => capture(160, () => cmdFloor({ paths: p, ...parseArgv(line.split(" ")) }));
  const said = stripVTControlCharacters((await floor("turn studio software --keep video-editor,script-writer")).lines.join("\n"));
  assert.match(said, /Studio is a Websites floor now\n +left: +Generative Artist\n +joined: Researcher, Designer, Developer, Tester/);
  assert.deepEqual(Object.keys(readFloor(p, "studio").agents), ["researcher", "designer", "developer", "tester", "script-writer", "video-editor"]);
  await assert.rejects(floor("turn studio production --keep nobody"), /no agent "nobody"/);
  await assert.rejects(floor("turn studio circus"), /usage: /);
  for (const usage of FLOOR_USAGE) for (const [, flag] of usage.matchAll(/--([a-z]+) (?=["A-Z$])/g)) assert.equal(parseArgv([`--${flag}`, "x"]).flags[flag!], "x", flag);
});

test("whoever changes the team one by one is asked whether the floor should follow", () => {
  const p = workspace();
  const { id } = addFloor(p, "Studio", "production");
  const now = () => outgrown(readFloor(p, id));
  assert.equal(now(), null);
  removeAgent(p, id, "generative-artist");
  removeAgent(p, id, "video-editor");
  hireType(p, id, "developer");
  assert.equal(now(), null);
  hireType(p, id, "designer");
  assert.equal(now(), "software", "a Script Writer alone finishes no videos");
  const people = readFloor(p, id).agents;
  assert.throws(() => changeKind(p, id, "production", { asIs: true }), /another one by now/);
  assert.deepEqual(changeKind(p, id, "software", { asIs: true }).floor.agents, people, "nobody comes or goes");
  assert.equal(now(), null);

  removeAgent(p, id, "developer");
  hireType(p, id, "video-editor");
  assert.equal(now(), "production");
  assert.deepEqual((["websites", "research"] as const).map((x) => outgrown(readFloor(p, x))), [null, null]);
});

test("videos go to the channel from floors for videos, and wherever the owner wants it", () => {
  const p = workspace();
  const channel = (more: object) => writeFileSync(join(p.state, "youtube.json"), JSON.stringify({ connected: true, ...more }));
  mkdirSync(p.state, { recursive: true });
  const on = () => readSettings(p).floors;
  const { id } = addFloor(p, "Studio", "production");
  assert.throws(() => handInVideos(p, id, true), /connect YouTube first/);
  channel({});
  handInVideos(p, id, true);
  assert.deepEqual(on(), [id]);
  const { before } = changeKind(p, id, "software");
  assert.deepEqual(on(), [], "a team for websites hands in none");
  undoKind(p, before);
  assert.deepEqual(on(), [id]);
  handInVideos(p, id, false);
  undoKind(p, changeKind(p, id, "software").before);
  assert.deepEqual(on(), [], "undoing brings back what was there, and no more");
  changeKind(p, "websites", "production");
  assert.deepEqual(on(), ["websites"]);
  hireType(p, "websites", "developer");
  assert.throws(() => handInVideos(p, "research", true), /only does research/);

  // Where videos go out without a yes, no floor joins by itself, but the owner can choose one.
  channel({ unasked: true });
  changeKind(p, id, "software");
  changeKind(p, id, "production");
  assert.deepEqual(on(), []);
  handInVideos(p, id, true);
  assert.deepEqual(on(), [id]);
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
