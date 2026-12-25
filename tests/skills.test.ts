import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { provision, renderAgentPrompt, staleResources, type Step } from "../src/anthropic/provision.ts";
import { ROLES, runsPrograms } from "../src/anthropic/resources.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addAgent, addFloor, changeAgent, readFloor, whoHas } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { createSkill, listSkills, readSkill, requireSkill, SkillError, skillFolder } from "../src/skills.ts";
import { readSkillUploads } from "../src/state.ts";
import { fakeClient } from "./fake-client.ts";
import { copyWorkspace, ROOT } from "./helpers.ts";

const ABOUT = "Whenever you write a text that customers read: how we sound";

/** A floor with a copywriter and a build on it. */
function workspace(): { p: Paths; floor: string } {
  const p = paths(copyWorkspace({ harness: false }));
  const { id: floor } = addFloor(p, "Social media", "solo");
  addAgent(p, floor, { name: "Copywriter", job: "Writes posts and emails", can: ["web", "files"], model: "claude-opus-5-6", effort: "medium" });
  createBuild(p, { name: "spring-posts", goal: "Write a week of posts for a bakery that opens in May", floor });
  return { p, floor };
}

const put = (p: Paths, id: string, file: string, text: string) => {
  mkdirSync(join(skillFolder(p, id), file, ".."), { recursive: true });
  writeFileSync(join(skillFolder(p, id), file), text);
};

test("a skill written by the owner becomes a folder that the platform accepts", () => {
  const { p } = workspace();
  const s = createSkill(p, { name: "Häuser: our style", about: `${ABOUT}: "warm"\nand short`, text: "Say it in one sentence." });
  assert.deepEqual([s.id, s.title, s.problem, s.programs], ["hauser-our-style", "Hauser our style", null, false]);
  assert.equal(s.about, `${ABOUT}: "warm" and short`, "a colon and quotes survive");
  assert.match(readFileSync(join(skillFolder(p, s.id), "SKILL.md"), "utf8"), /^---\nname: hauser-our-style\ndescription: .*\n---\n\n# Häuser: our style\n\nSay it in one sentence\.\n$/);
  assert.throws(() => createSkill(p, { name: "hauser our STYLE", about: ABOUT }), /already a skill/);
  assert.throws(() => createSkill(p, { name: "PDF", about: ABOUT }), /already a skill/);
  assert.throws(() => createSkill(p, { name: "Claude tricks", about: ABOUT }), /cannot contain/);
  assert.throws(() => createSkill(p, { name: "!!", about: ABOUT }), SkillError);
  assert.throws(() => createSkill(p, { name: "Short", about: "texts" }), /say in a sentence/);
  assert.throws(() => createSkill(p, { name: "Tags", about: "Use it for <b>every</b> text" }), /angle brackets/);
  assert.equal(existsSync(skillFolder(p, "tags")), false, "nothing is left behind");
  createSkill(p, { name: "Later", about: ABOUT });
  assert.deepEqual(listSkills(p).map((x) => x.id), ["xlsx", "docx", "pptx", "pdf", "hauser-our-style", "later"]);
});

test("a folder that cannot be used says why, and is not given to anybody", () => {
  const { p, floor } = workspace();
  const why = (id: string, text: string) => (put(p, id, "SKILL.md", text), readSkill(p, id)!.problem);
  const head = (name: string, about = ABOUT) => `---\nname: ${name}\ndescription: ${about}\n---\nText\n`;
  assert.equal(why("good", head("good", "Short words")), null);
  assert.equal(why("windows", head("windows", "Short words").replaceAll("\n", "\r\n")), null);
  assert.match(why("other", head("another", "Short words"))!, /calls it "another", but its folder "other"/);
  assert.match(why("plain", "# Only a text\n")!, /begin with a name and a description/);
  assert.match(why("colon", head("colon", "Use: it: often"))!, /needs quotes/);
  assert.match(why("long", head("long", "word ".repeat(300)))!, /1024 are allowed/);
  put(p, "empty", "notes.md", "Text");
  assert.match(readSkill(p, "empty")!.problem!, /no file SKILL\.md/);
  put(p, "pdf", "SKILL.md", head("pdf"));
  assert.equal(readSkill(p, "pdf")!.ready, true, "the ready-made one keeps its name");
  assert.match(listSkills(p).find((s) => s.id === "pdf" && !s.ready)!.problem!, /another name/);
  assert.equal(readSkill(p, "../rules"), null);

  assert.throws(() => changeAgent(p, floor, "copywriter", { skills: ["other"] }), /cannot be used/);
  assert.throws(() => changeAgent(p, floor, "copywriter", { skills: ["nothing"] }), /there is no skill "nothing"/);
  assert.equal(readFloor(p, floor).agents.copywriter!.skills, undefined);
});

test("only what belongs to a skill is uploaded, and programs are noticed", () => {
  const { p } = workspace();
  createSkill(p, { name: "Charts", about: "Whenever numbers become a picture" });
  assert.equal(requireSkill(p, "charts").programs, false);
  put(p, "charts", "scripts/draw.py", "print(1)");
  for (const secret of [".env", "key.pem", ".DS_Store", "node_modules/x/index.js"]) put(p, "charts", secret, "secret");
  const s = requireSkill(p, "charts");
  assert.deepEqual([s.files, s.programs], [["SKILL.md", "scripts/draw.py"], true]);
  assert.deepEqual(ROLES.filter((r) => r !== "manager" && !runsPrograms({ like: r })), ["researcher"]);
  assert.deepEqual([runsPrograms(null), runsPrograms({ can: ["files"] }), runsPrograms({ can: ["programs"] })], [true, false, true]);
});

test("an agent gets its skills with the update of its team, pinned to what was uploaded", async () => {
  const { p, floor } = workspace();
  const f = fakeClient();
  const project = () => loadProject(p, "spring-posts");
  const update = async () => {
    f.calls.length = 0;
    const steps: Step[] = [];
    await provision({ client: f.client, paths: p, project: project(), onStep: (s) => steps.push(s) });
    assert.deepEqual(staleResources(p, project()), []);
    return steps.filter((s) => s.action !== "unchanged").map((s) => `${s.action} ${s.resource}`);
  };
  const sent = (role: string) => f.calls.findLast((c) => /^agents\./.test(c.op) && c.params.metadata.everloop_role === role)!.params;
  await update();
  assert.equal("skills" in sent("copywriter"), false, "an agent without skills is made as before");

  createSkill(p, { name: "House style", about: ABOUT, text: "Short sentences." });
  put(p, "house-style", "examples/post.md", "Fresh bread at seven.");
  changeAgent(p, floor, "copywriter", { skills: ["xlsx", "house-style", "xlsx"] });
  assert.deepEqual(whoHas(p, "house-style"), [{ floor: "Social media", names: ["Copywriter"] }]);
  assert.deepEqual(staleResources(p, project()), ["manager", "copywriter"]);
  assert.deepEqual(await update(), ["upload skill house-style", "update copywriter", "update manager"]);
  const upload = f.calls.find((c) => c.op === "skills.create")!.params;
  assert.deepEqual(Object.keys(upload), ["house-style/SKILL.md", "house-style/examples/post.md"], "all below one folder with its name");
  assert.match(upload["house-style/SKILL.md"], /Short sentences/);
  const first = readSkillUploads(p)["house-style"]!;
  assert.deepEqual(sent("copywriter").skills, [{ type: "custom", skill_id: first.skill_id, version: first.version }, { type: "anthropic", skill_id: "xlsx" }]);
  assert.deepEqual(sent("manager").skills, []);
  assert.deepEqual(await update(), []);

  put(p, "house-style", "examples/post.md", "Fresh bread at six.");
  assert.deepEqual(staleResources(p, project()), ["copywriter"], "a change of one file reaches it too");
  f.calls.length = 0;
  await provision({ client: f.client, paths: p, project: project(), dryRun: true });
  assert.deepEqual(f.ops(), [], "a plan sends nothing");
  assert.deepEqual(await update(), ["upload skill house-style", "update copywriter", "update manager"]);
  const second = readSkillUploads(p)["house-style"]!;
  assert.equal(second.skill_id, first.skill_id);
  assert.notEqual(second.version, first.version);
  assert.equal(sent("copywriter").skills[0].version, second.version);

  f.versions.delete(second.skill_id); // deleted in the account
  put(p, "house-style", "examples/post.md", "Fresh bread at five.");
  await update();
  assert.notEqual(readSkillUploads(p)["house-style"]!.skill_id, first.skill_id);

  changeAgent(p, floor, "copywriter", { skills: [] });
  assert.doesNotMatch(readFileSync(join(p.floors, `${floor}.yaml`), "utf8"), /skills/);
  await update();
  assert.deepEqual(sent("copywriter").skills, []);
});

test("another team that has the same skill gets the copy that is there", async () => {
  const { p, floor } = workspace();
  createBuild(p, { name: "summer-posts", goal: "Write a week of posts for a bakery that opens in July", floor });
  createSkill(p, { name: "House style", about: ABOUT });
  changeAgent(p, floor, "manager", { skills: ["house-style"] });
  assert.equal(readFloor(p, floor).manager.model, "claude-opus-5-6");
  changeAgent(p, floor, "manager", { effort: "medium" });
  assert.deepEqual(readFloor(p, floor).manager.skills, ["house-style"], "it keeps them when something else changes");
  const f = fakeClient();
  for (const name of ["spring-posts", "summer-posts"]) await provision({ client: f.client, paths: p, project: loadProject(p, name) });
  assert.equal(f.ops().filter((op) => op.startsWith("skills.")).length, 1);
});

test("a skill whose folder is gone stops the update, but not the owner", async () => {
  const { p, floor } = workspace();
  createSkill(p, { name: "House style", about: ABOUT });
  changeAgent(p, floor, "copywriter", { skills: ["house-style"] });
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "spring-posts") });
  rmSync(skillFolder(p, "house-style"), { recursive: true });
  const project = loadProject(p, "spring-posts");
  assert.deepEqual(project.findings.filter((x) => x.code === "skills.unusable").map((x) => x.severity), ["warning"]);
  assert.ok(staleResources(p, project).includes("copywriter"));
  await assert.rejects(provision({ client: f.client, paths: p, project }), /there is no skill "house-style"/);
  changeAgent(p, floor, "copywriter", { model: "claude-sonnet-5-6" });
  changeAgent(p, floor, "copywriter", { skills: [] });
  await provision({ client: f.client, paths: p, project: loadProject(p, "spring-posts") });
});

test("instructions say that skills count, and nobody else's change", () => {
  const { p, floor } = workspace();
  const text = (id: string) => renderAgentPrompt(p, loadProject(p, "spring-posts"), id);
  const before = [text("manager"), text("copywriter")];
  assert.doesNotMatch(before.join(), /# Your skills|Skills:/);
  createSkill(p, { name: "House style", about: `${ABOUT} | always` });
  changeAgent(p, floor, "copywriter", { skills: ["house-style"] });
  assert.match(text("copywriter"), /# Your skills[\s\S]*- `house-style`: Whenever you write[\s\S]*except those about money, safety and honest results[\s\S]*You cannot run the programs/);
  assert.match(text("manager"), /Skills: `house-style` \(Whenever you write a text that customers read: how we sound \/ always\)\. \|/, "one cell of the table");
  assert.match(text("manager"), /Give work that fits a skill to somebody who has it/);
  assert.doesNotMatch(text("manager"), /# Your skills/);
  changeAgent(p, floor, "copywriter", { skills: [] });
  assert.deepEqual([text("manager"), text("copywriter")], before);
});

test("the skills in this repository can be used", () => {
  for (const s of listSkills(paths(ROOT))) assert.equal(s.problem, null, s.id);
});
