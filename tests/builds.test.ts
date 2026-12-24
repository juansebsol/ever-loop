import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { planSchedule } from "../src/anthropic/deployments.ts";
import { renderBuildAnswer, renderKickoff, renderWrapUp } from "../src/anthropic/prompt.ts";
import { provision, renderAgentPrompt, staleResources } from "../src/anthropic/provision.ts";
import { agentIds, buildToolset, type Role } from "../src/anthropic/resources.ts";
import { answerBuild, startSession, StartError } from "../src/anthropic/sessions.ts";
import { approvePlan, createBuild, doneMeans, filesProblem, approvalOf, pathFromInput, readApproval, type Approval, type NewBuild } from "../src/builds.ts";
import { listBuilds, listTopics, loadProject } from "../src/config/load.ts";
import { projectConfigSchema } from "../src/config/schema.ts";
import { APPROVAL_PATH, LEFT_TO_TEAM, NOT_APPROVED, PLAN_PATH } from "../src/memory/layout.ts";
import { paths, type Paths } from "../src/paths.ts";
import { buildProjectReport } from "../src/reports/render.ts";
import { RemoteMemoryBackend } from "../src/memory/backend.ts";
import { addRule } from "../src/rules.ts";
import { readState } from "../src/state.ts";
import { activeTopic, createTopic, otherTopics, setActiveTopic } from "../src/topics.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace, projectConfig, tempDir } from "./helpers.ts";

const BAKERY: NewBuild = { name: "bakery-site", goal: "A website for a small bakery: opening hours, menu and a form to order cakes.", mustHave: "Works on phones. No cookies.", style: "https://example.com" };
const PLAN = `# Plan

## In short

A site with one page.

## Done means

- [ ] A visitor can send the form
- [ ] The menu is readable on a phone

## Questions for you

None.
`;
const workspace = (): Paths => paths(copyWorkspace({ harness: false }));

/** A build whose team exists, with one session that has stopped. */
async function planned(opts: { plan?: boolean; daysAgo?: number; files?: boolean; handsOff?: boolean } = {}) {
  const p = workspace();
  const f = fakeClient();
  const source = tempDir();
  writeFileSync(join(source, "logo.txt"), "logo");
  createBuild(p, { ...BAKERY, askFirst: !opts.handsOff, files: opts.files ? source : undefined });
  const project = loadProject(p, "bakery-site");
  await provision({ client: f.client, paths: p, project });
  if (opts.plan !== false) f.memories.set(PLAN_PATH, { id: "mem_plan", path: PLAN_PATH, content: PLAN });
  const created_at = new Date(Date.now() - (opts.daysAgo ?? 0) * 86_400_000 + 1000).toISOString();
  f.sessions.push(fakeSession({ id: "sesn_plan", created_at, metadata: { managed_by: "everloop", everloop_topic: "bakery-site" }, budget: { max_list_cost: { amount: "500" } }, usage: { list_cost: { amount: "210" } } }));
  f.calls.length = 0;
  return { p, f, project };
}

test("a build is saved with its settings, beside the topics", () => {
  const p = workspace();
  setActiveTopic(p, "video-upscaling");
  const { findings } = createBuild(p, BAKERY, new Date(2026, 11, 22, 23, 30));
  assert.deepEqual(findings.map((x) => x.code), ["env.unrestricted"]);
  const { config, dir } = loadProject(p, "bakery-site");
  assert.equal(dir, join(p.root, "builds/bakery-site"));
  assert.equal(config.title, "Bakery site");
  assert.deepEqual(config.build, { folder: "builds/2026-12-22-bakery-site", ask_first: false, must_have: BAKERY.mustHave, style: BAKERY.style }, "the date is the owner's, not UTC");
  assert.equal(config.environment.networking, "unrestricted");
  assert.equal(config.budget.session_usd, 10, "the money limits are the shared ones");

  // Builds can be work for a client: they are no topic, and exploring is not told about them.
  assert.deepEqual(listBuilds(p), ["bakery-site"]);
  assert.ok(!listTopics(p).includes("bakery-site"));
  assert.equal(activeTopic(p), "video-upscaling");
  assert.doesNotMatch(otherTopics(p, "exploration").join(), /bakery/i);
  assert.match(readFileSync(join(import.meta.dirname, "../.gitignore"), "utf8"), /^\/builds\/$/m);

  assert.throws(() => createBuild(p, BAKERY), /exists already/);
  assert.throws(() => createBuild(p, { ...BAKERY, name: "video-upscaling" }), /exists already/);
  assert.throws(() => createTopic(p, { name: "bakery-site", title: "x", objective: BAKERY.goal, research_question: BAKERY.goal }), /exists/);
  assert.throws(() => createBuild(p, { name: "short", goal: "a site" }));
  assert.ok(!existsSync(join(p.builds, "short")), "nothing is left behind");
  assert.throws(() => createBuild(p, { ...BAKERY, name: "../evil" }), /lowercase/);
});

test("only builds may open any website", () => {
  assert.equal(projectConfig().environment.networking, "limited");
  assert.equal(projectConfig(undefined, "exploration").environment.networking, "limited");
});

test("a build needs its own settings, and a topic cannot have them", () => {
  const raw = JSON.parse(JSON.stringify(projectConfig()));
  assert.throws(() => projectConfigSchema.parse({ ...raw, mode: "build" }));
  assert.throws(() => projectConfigSchema.parse({ ...raw, build: { folder: "x" } }));
  for (const folder of ["../other", "/etc", "a/../../b"]) assert.throws(() => projectConfigSchema.parse({ ...raw, mode: "build", build: { folder } }), folder);
  assert.throws(() => projectConfigSchema.parse({ ...raw, research_question: undefined }), "a topic still needs its question");
});

test("attached files are copied without secrets and links", () => {
  const p = workspace();
  const source = join(tempDir(), "my files");
  mkdirSync(join(source, "photos"), { recursive: true });
  mkdirSync(join(source, "node_modules"));
  for (const file of ["logo é.svg", "photos/shop.jpg", ".env", ".env.local", "server.key", "node_modules/x.js", ".DS_Store"]) writeFileSync(join(source, file), "x");
  symlinkSync(homedir(), join(source, "home"));
  const { dir, files } = createBuild(p, { ...BAKERY, files: source });
  assert.equal(files, 2);
  assert.deepEqual(readdirSync(join(dir, "files")).map((f) => f.normalize("NFC")).sort(), ["logo é.svg", "photos"]);

  assert.match(filesProblem(join(source, "nothing"))!, /there is nothing at/);
  assert.match(filesProblem(join(source, ".env"))!, /secrets/);
  assert.match(filesProblem(join(source, "node_modules/..", ".DS_Store"))!, /not attached/);
  assert.equal(filesProblem(source), null);
});

test("a folder dragged into the window is understood", { skip: process.platform === "win32" }, () => {
  assert.equal(pathFromInput("/Users/me/my\\ files\\ \\(1\\) "), "/Users/me/my files (1)");
  assert.equal(pathFromInput("'/Users/me/my files'"), "/Users/me/my files");
  assert.equal(pathFromInput("file:///Users/me/my%20files"), "/Users/me/my files");
  assert.equal(pathFromInput("~/site"), join(homedir(), "site"));
});

test("the instructions of a build are complete, and say where the work goes", () => {
  const p = workspace();
  createBuild(p, { ...BAKERY, name: "own-repo", repository: "https://github.com/me/bakery" });
  createBuild(p, BAKERY);
  const project = loadProject(p, "bakery-site");
  project.config.results_repository = { url: "https://github.com/me/results", branch: "main", token_env: "TOKEN" };
  assert.deepEqual(agentIds(project.config), ["manager", "researcher", "designer", "developer", "tester"]);
  for (const role of agentIds(project.config)) {
    const text = renderAgentPrompt(p, project, role);
    assert.doesNotMatch(text, /\{\{|undefined|\[object/);
    assert.match(text, /form to order cakes/);
    assert.match(text, /No cookies/);
    assert.doesNotMatch(text, /experiment|allowlist|hypothes/i, `${role}: nothing about research`);
  }
  const { folder } = project.config.build!;
  const manager = renderAgentPrompt(p, project, "manager");
  assert.match(manager, /Left to you[\s\S]*Not approved yet[\s\S]*Approved/);
  assert.ok(manager.includes(`This build has its own folder in it, \`${folder}/\``));
  assert.match(manager, /Never put anything online/);
  assert.ok(renderAgentPrompt(p, project, "developer").includes(`\`/workspace/results/${folder}\``));
  const own = renderAgentPrompt(p, loadProject(p, "own-repo"), "manager");
  assert.match(own, /belongs to this build alone/);
  assert.doesNotMatch(own, /table `Builds`/);
  const alone = structuredClone(project);
  delete alone.config.results_repository;
  assert.match(renderAgentPrompt(p, alone, "manager"), /No repository is connected/);

  const kickoff = (approval: Approval) => renderKickoff(p.prompts, project.config, { trigger: "manual", capUsd: 5, approval });
  assert.match(kickoff("left"), /You are in charge[\s\S]*from start to finish[\s\S]*does not want to be asked/);
  assert.match(kickoff("needed"), /ends with a plan for the owner to approve\. Build nothing/);
  assert.match(kickoff("given"), /The owner approved the plan/);
  assert.match(renderWrapUp(p.prompts, project.config, { leftUsd: 2 }), /If building has begun/);
  assert.doesNotMatch(renderWrapUp(p.prompts, projectConfig(), { leftUsd: 2 }), /building has begun/);
});

test("the memory of a build has a plan and an approval instead of experiments", async () => {
  const { p, f, project } = await planned({ plan: false });
  assert.equal(f.memories.get(APPROVAL_PATH)!.content, NOT_APPROVED);
  assert.match(f.memories.get("/objective.md")!.content, /form to order cakes[\s\S]*No cookies[\s\S]*example\.com/);
  assert.ok(![...f.memories.keys()].some((k) => /experiment|literature/.test(k)));
  await startSession({ client: f.client, paths: p, project, capUsd: 3 });
  assert.doesNotMatch(f.memories.get("/state/session-context.md")!.content, /experiments/i);
  f.memories.set(PLAN_PATH, { id: "x", path: PLAN_PATH, content: PLAN });
  const report = await buildProjectReport(project.config, new RemoteMemoryBackend(f.client, "memstore_1"), {});
  assert.match(report.markdown, /## The plan[\s\S]*A visitor can send the form/);
  assert.doesNotMatch(report.markdown, /## Experiments/);
});

test("the checklist is kept as it was approved", async () => {
  assert.equal(doneMeans(PLAN), "- [ ] A visitor can send the form\n- [ ] The menu is readable on a phone");
  assert.equal(doneMeans("## Done means\n\n- [ ] Last part"), "- [ ] Last part");
  assert.equal(doneMeans("# Plan"), null);
  const { f, project } = await planned({ plan: false });
  const memory = new RemoteMemoryBackend(f.client, "memstore_1");
  await assert.rejects(approvePlan(project.dir, memory), /no plan to approve/);
  assert.equal(approvalOf(project), "needed");
  await memory.write(PLAN_PATH, PLAN);
  await approvePlan(project.dir, memory, "Style B");
  assert.match(readApproval(project), /\*\*Approved\*\*[\s\S]*Style B[\s\S]*The menu is readable on a phone/);
  assert.doesNotMatch(readApproval(project), /Questions for you/);
  assert.equal(f.memories.get(APPROVAL_PATH)!.content, readApproval(project));
});

test("approving lets the same session build, with the amount added to what it spent", async () => {
  const { p, f, project } = await planned();
  const r = await answerBuild({ client: f.client, paths: p, project, kind: "approve", note: "Style B", usd: 6 });
  assert.deepEqual([r.sessionId, r.continued], ["sesn_plan", true]);
  const raised = f.calls.find((c) => c.op === "sessions.update sesn_plan")!.params;
  assert.equal(raised.budget.max_list_cost.amount, "810");
  const message = JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_plan")!.params);
  assert.match(message, /I approve the plan\. Build it\.[\s\S]*Style B/);
  assert.match(message, /up to \$6\.00/);
  assert.equal(approvalOf(project), "given");
  assert.ok(!f.ops().includes("sessions.create"));
});

test("a build goes on in a new session when the last one is too old or has other files", async () => {
  const old = await planned({ daysAgo: 9 });
  const r = await answerBuild({ client: old.f.client, paths: old.p, project: old.project, kind: "approve", usd: 6 });
  assert.equal(r.continued, false);
  assert.match(JSON.stringify(old.f.calls.find((c) => c.op.startsWith("events.send") || c.op === "sessions.create")!.params) + JSON.stringify(old.f.calls), /The owner approved the plan/);
  assert.match(old.f.memories.get(APPROVAL_PATH)!.content, /\*\*Approved\*\*/);

  const { p, f, project } = await planned({ files: true });
  writeFileSync(join(project.dir, "files/new.txt"), "new");
  await assert.rejects(answerBuild({ client: f.client, paths: p, project, kind: "approve", usd: 6 }), /files for the team changed/);
  assert.equal(approvalOf(project), "needed", "nothing is approved when nothing could start");
  f.sessions[0]!.created_at = new Date(Date.now() - 60_000).toISOString();
  await provision({ client: f.client, paths: p, project });
  const again = await answerBuild({ client: f.client, paths: p, project, kind: "change", note: "use the new file", usd: 2 });
  assert.equal(again.continued, false);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "sessions.create")!.params.resources), /files\.tar\.gz/);
  assert.match(JSON.stringify(f.calls), /I want changes: use the new file/);
});

test("the owner's answers respect the money limits, and wait for a running session", async () => {
  const { p, f, project } = await planned();
  await assert.rejects(answerBuild({ client: f.client, paths: p, project, kind: "approve", usd: 9 }), StartError, "more than the daily limit leaves");
  assert.ok(!f.ops().some((op) => /sessions\.(create|update)|events\.send/.test(op)));
  f.sessions[0]!.status = "running";
  await assert.rejects(answerBuild({ client: f.client, paths: p, project, kind: "change", note: "x", usd: 1 }), /still working/);
});

test("answers tell the team what may happen next", () => {
  assert.match(renderBuildAnswer("change", { usd: 2, approval: "needed", note: "Bigger photos" }), /changes to the plan[\s\S]*Build nothing yet: Bigger photos/);
  assert.match(renderBuildAnswer("change", { usd: 2, approval: "left", note: "Bigger photos" }), /^I want changes\. Have them made, tested and published: Bigger photos/);
  assert.match(renderBuildAnswer("more", { usd: 2, approval: "needed" }), /^Finish the plan, then stop/);
  assert.match(renderBuildAnswer("more", { usd: 2, approval: "left" }), /^Go on where you stopped, until everything/);
});

test("a build never starts by itself", async () => {
  const { p, project } = await planned();
  assert.match(planSchedule(p, project, undefined).errors.join(), /start only when you start them/);
});

test("a build left to the team starts without a yes, and changes go straight to work", async () => {
  const { p, f, project } = await planned({ handsOff: true });
  assert.equal(approvalOf(project), "left");
  assert.equal(f.memories.get(APPROVAL_PATH)!.content, LEFT_TO_TEAM);
  await assert.rejects(answerBuild({ client: f.client, paths: p, project, kind: "approve", usd: 2 }), /nothing to approve/);
  await answerBuild({ client: f.client, paths: p, project, kind: "change", note: "Bigger photos", usd: 2 });
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_plan")!.params), /Have them made, tested and published: Bigger photos/);
});

test("new instructions or rules need a new session, because a session keeps those it started with", async () => {
  const { p, f, project } = await planned({ handsOff: true });
  f.sessions[0]!.agent.version = readState(p, "bakery-site").agent_version;
  addRule(p, "developer", "Use PostgreSQL");
  assert.deepEqual(staleResources(p, project), ["manager", "developer"]);
  await provision({ client: f.client, paths: p, project });
  const r = await answerBuild({ client: f.client, paths: p, project, kind: "more", usd: 2 });
  assert.equal(r.continued, false);
});

test("only builds have a designer and a tester, and the tester cannot search the web or edit", async () => {
  assert.deepEqual(agentIds(projectConfig()), ["manager", "researcher", "developer"]);
  const { p, f, project } = await planned();
  assert.deepEqual(Object.keys(readState(p, "bakery-site").team).sort(), ["designer", "developer", "researcher", "tester"]);
  const enabled = (role: Role) => (buildToolset(project.config, role).configs ?? []).filter((c) => c.enabled).map((c) => c.name).sort();
  assert.deepEqual(enabled("tester"), ["bash", "glob", "grep", "read", "write"]);
  assert.ok(enabled("designer").includes("bash"));
  assert.ok(f.ops().length === 0);
});
