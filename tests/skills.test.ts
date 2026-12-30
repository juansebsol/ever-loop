import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { provision, renderAgentPrompt, staleResources, type Step } from "../src/anthropic/provision.ts";
import { ROLES, runsPrograms } from "../src/anthropic/resources.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addAgent, addFloor, changeAgent, readFloor, whoHas } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { listSkills, readSkill, requireSkill, SkillError, skillFolder } from "../src/skills.ts";
import { readSkillUploads } from "../src/state.ts";
import { fakeClient } from "./fake-client.ts";
import { copyWorkspace, ROOT, writeSkill } from "./helpers.ts";

const ABOUT = "Whenever you write a text that customers read: how we sound";

/** A floor with a copywriter and a build on it. */
function workspace(): { p: Paths; floor: string } {
  const p = paths(copyWorkspace({ harness: false }));
  const { id: floor } = addFloor(p, "Social media", "custom");
  addAgent(p, floor, { name: "Copywriter", job: "Writes posts and emails", can: ["web", "files"], model: "claude-opus-5-6", effort: "medium" });
  createBuild(p, { name: "spring-posts", goal: "Write a week of posts for a bakery that opens in May", floor });
  return { p, floor };
}

const CATALOG = `house-style:
  title: House style
  group: writing
  what: How the bakery sounds
  by: Somebody
  url: https://github.com/somebody/skills/tree/0123456/house-style
  license: MIT
`;

test("a skill says what it gives and whose work it is, and the catalog puts them in order", () => {
  const { p } = workspace();
  rmSync(p.skills, { recursive: true });
  assert.deepEqual(listSkills(p), [], "there may be no folder at all");
  writeSkill(p.root, "house-style", `${ABOUT}: "warm"\nand short`);
  writeSkill(p.root, "another-one", "Something else");
  writeFileSync(join(p.skills, "catalog.yaml"), CATALOG);
  const [s, other] = listSkills(p);
  assert.deepEqual([s!.id, s!.title, s!.group, s!.what, s!.source!.by, s!.programs, s!.problem], ["house-style", "House style", "writing", "How the bakery sounds", "Somebody", false, null]);
  assert.equal(s!.about, `${ABOUT}: "warm" and short`, "agents decide by its own words");
  assert.deepEqual([other!.title, other!.group, other!.what, other!.source], ["Another one", "other", "Something else", null], "a folder that is not in the catalog works too");
  writeFileSync(join(p.skills, "catalog.yaml"), CATALOG.replace("writing", "cooking"));
  assert.throws(() => listSkills(p), SkillError);
});

test("a folder that cannot be used says why, and is not given to anybody", () => {
  const { p, floor } = workspace();
  const why = (id: string, text: string) => (writeSkill(p.root, id, "", { "SKILL.md": text }), readSkill(p, id)!.problem);
  const head = (name: string, about = "Short words") => `---\nname: ${name}\ndescription: ${about}\n---\nText\n`;
  assert.equal(why("good", head("good")), null);
  assert.equal(why("windows", head("windows").replaceAll("\n", "\r\n")), null);
  assert.match(why("other", head("another"))!, /calls it "another", but its folder "other"/);
  assert.match(why("plain", "# Only a text\n")!, /begin with a name and a description/);
  assert.match(why("colon", head("colon", "Use: it: often"))!, /needs quotes/);
  assert.match(why("long", head("long", "word ".repeat(300)))!, /1024 are allowed/);
  assert.match(why("tags", head("tags", "Use it for <b>every</b> text"))!, /angle brackets/);
  mkdirSync(join(p.skills, "Claude tricks"));
  assert.match(listSkills(p).find((s) => s.id === "Claude tricks")!.problem!, /name that is not allowed/);
  rmSync(join(writeSkill(p.root, "empty", ABOUT, { "notes.md": "Text" }), "SKILL.md"));
  assert.match(readSkill(p, "empty")!.problem!, /no file SKILL\.md/);
  assert.equal(readSkill(p, "../rules"), null);

  assert.throws(() => changeAgent(p, floor, "copywriter", { skills: ["other"] }), /cannot be used/);
  assert.throws(() => changeAgent(p, floor, "copywriter", { skills: ["nothing"] }), /there is no skill "nothing"/);
  assert.equal(readFloor(p, floor).agents.copywriter!.skills, undefined);
});

test("only what belongs to a skill is uploaded, and programs are noticed", () => {
  const { p } = workspace();
  writeSkill(p.root, "charts", "Whenever numbers become a picture");
  assert.equal(requireSkill(p, "charts").programs, false);
  writeSkill(p.root, "charts", "Whenever numbers become a picture", Object.fromEntries(["scripts/draw.py", ".env", "key.pem", ".DS_Store", "node_modules/x/index.js"].map((f) => [f, "secret"])));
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

  const post = (text: string) => writeSkill(p.root, "house-style", ABOUT, { "examples/post.md": text });
  post("Fresh bread at seven.");
  changeAgent(p, floor, "copywriter", { skills: ["house-style", "house-style"] });
  assert.deepEqual(whoHas(p, "house-style"), [{ floor: "Social media", names: ["Copywriter"] }]);
  assert.deepEqual(staleResources(p, project()), ["manager", "copywriter"]);
  assert.deepEqual(await update(), ["upload skill house-style", "update copywriter", "update manager"]);
  const upload = f.calls.find((c) => c.op === "skills.create")!.params;
  assert.deepEqual(Object.keys(upload), ["house-style/SKILL.md", "house-style/examples/post.md"], "all below one folder with its name");
  assert.match(upload["house-style/SKILL.md"], /Short sentences/);
  const first = readSkillUploads(p)["house-style"]!;
  assert.deepEqual(sent("copywriter").skills, [{ type: "custom", skill_id: first.skill_id, version: first.version }]);
  assert.deepEqual(sent("manager").skills, []);
  assert.deepEqual(await update(), []);

  post("Fresh bread at six.");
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
  post("Fresh bread at five.");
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
  writeSkill(p.root, "house-style", ABOUT);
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
  writeSkill(p.root, "house-style", ABOUT);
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
  writeSkill(p.root, "house-style", `${ABOUT} | always`);
  changeAgent(p, floor, "copywriter", { skills: ["house-style"] });
  assert.match(text("copywriter"), /# Your skills[\s\S]*- `house-style`: Whenever you write[\s\S]*the owner's rules and what[\s\S]* win over a skill[\s\S]*Nobody answers questions here[\s\S]*You cannot run the programs/);
  assert.match(text("manager"), /Skills: `house-style` \(Whenever you write a text that customers read: how we sound \/ always\)\. \|/, "one cell of the table");
  assert.match(text("manager"), /Give work that fits a skill to somebody who has it/);
  assert.doesNotMatch(text("manager"), /# Your skills/);
  changeAgent(p, floor, "copywriter", { skills: [] });
  assert.deepEqual([text("manager"), text("copywriter")], before);
});

test("every skill in this repository can be used, and says whose work it is", () => {
  const all = listSkills(paths(ROOT));
  assert.ok(all.length > 10);
  for (const s of all) {
    assert.equal(s.problem, null, s.id);
    assert.match(s.source?.url ?? "", /^https:\/\/github\.com\/[^/]+\/[^/]+\/tree\/[0-9a-f]{40}\//, `${s.id}: it is a copy of one fixed version`);
    assert.ok(s.files.some((f) => /^LICENSE/.test(f)), `${s.id}: its license belongs to it`);
    assert.ok(s.what.length < 140, `${s.id}: one short sentence`);
  }
});
