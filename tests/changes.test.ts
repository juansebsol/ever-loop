import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { changesSince, changeText } from "../src/anthropic/changes.ts";
import { provision } from "../src/anthropic/provision.ts";
import { continueSession } from "../src/anthropic/sessions.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addAgent, addFloor, changeAgent, changeFloor, readFloor, removeAgent } from "../src/floors.ts";
import { paths } from "../src/paths.ts";
import { addRule } from "../src/rules.ts";
import { addDirection } from "../src/topics.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace, writeSkill } from "./helpers.ts";

/** A build on a floor with the usual website team and a copywriter, and a session that began with them. */
async function begun() {
  const p = paths(copyWorkspace({ harness: false }));
  const { id: floor } = addFloor(p, "Shop", "software");
  addAgent(p, floor, { name: "Copywriter", job: "Writes the texts of the shop", can: ["web"], model: "claude-opus-5-6", effort: "medium", count: 2 });
  for (const id of ["layout", "color", "type"]) writeSkill(p.root, id, `Whenever you decide about ${id}`);
  changeAgent(p, floor, "designer", { skills: ["layout", "color"] });
  createBuild(p, { name: "shop", goal: "A small shop for a bakery that opens in May", floor });
  const f = fakeClient();
  const update = () => provision({ client: f.client, paths: p, project: loadProject(p, "shop") });
  await update();
  const s = fakeSession({ id: "sesn_1", agent: f.snapshot("agent_manager"), metadata: { managed_by: "everloop", everloop_topic: "shop" }, created_at: new Date(Date.now() + 1000).toISOString() });
  f.sessions.push(s);
  return { p, f, s, floor, update, since: async () => (await changesSince(f.client, p, loadProject(p, "shop"), "sesn_1")).map(changeText) };
}

test("a session that still fits the settings has nothing to tell", async () => {
  const { f, s, since } = await begun();
  assert.deepEqual(await since(), []);
  s.agent = { id: "agent_manager" };
  assert.deepEqual(await since(), [], "nor has one whose team is not known");
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.")), "asking changes nothing");
});

test("everything the owner changed since is named, before and after the team is updated", async () => {
  const { p, floor, update, since } = await begun();
  addAgent(p, floor, { name: "Brand designer", like: "designer", model: "claude-opus-5-6", effort: "high" });
  removeAgent(p, floor, "tester");
  changeAgent(p, floor, "manager", { effort: "max" });
  changeAgent(p, floor, "designer", { skills: ["color", "type"] });
  writeSkill(p.root, "color", "Whenever you decide about color, or light");
  changeAgent(p, floor, "developer", { model: "claude-sonnet-5-6", effort: "medium", count: 2 });
  changeAgent(p, floor, "copywriter", { job: "Writes the texts of the shop, in two languages", can: ["files"], count: 3 });
  addRule(p, "developer", "Always write tests");
  changeFloor(p, floor, { houseRules: "We are a bakery in Lisbon" });

  const all = [
    "Manager: maximum thinking instead of high",
    "Developer: Sonnet 5.6 instead of Opus 5.6; medium thinking instead of high; 2 at once instead of 1",
    "Designer: 1 skill added (Type); 1 skill removed (Layout); 1 skill updated (Color)",
    "Copywriter: 3 at once instead of 2; may not search the web any more; may write files now; a new job description",
    "Brand designer: new on the team",
    "Tester: no longer on the team, but still in this session",
    "Your rules for developers",
    "The house rules of this floor",
  ].sort();
  assert.deepEqual((await since()).sort(), all);
  await update();
  assert.deepEqual((await since()).sort(), all, "updating the team does not reach a session that exists");
});

test("added files and newer instructions are named too, and a changed job counts at once", async () => {
  const { p, since } = await begun();
  const file = join(p.builds, "shop/everloop.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace("opens in May", "opens in June"));
  assert.deepEqual(await since(), [], "what a job is about is in its notes, and the team is told to read it again");
  mkdirSync(join(p.builds, "shop/files"), { recursive: true });
  writeFileSync(join(p.builds, "shop/files/logo.svg"), "<svg/>");
  assert.deepEqual(await since(), ["Files you added for the team"]);
  writeFileSync(join(p.prompts, "tester-build.md"), "You test.\n\n# How\n\nWith care.\n");
  assert.deepEqual((await since()).at(-1), "Other instructions for the team, such as those of a newer EverLoop");
});

test("two agents of the same kind keep their own skills and are told apart", async () => {
  const { p, floor, update, s, f, since } = await begun();
  addAgent(p, floor, { name: "Brand designer", like: "designer", model: "claude-opus-5-6", effort: "high", skills: ["type"] });
  await update();
  s.agent = f.snapshot("agent_manager");
  assert.deepEqual(await since(), []);
  assert.deepEqual([readFloor(p, floor).agents.designer!.skills, readFloor(p, floor).agents["brand-designer"]!.skills], [["color", "layout"], ["type"]]);
  changeAgent(p, floor, "brand-designer", { skills: [] });
  assert.deepEqual(await since(), ["Brand designer: 1 skill removed (Type)"]);
});

test("a new direction still counts, because the team is told to read it again", async () => {
  const { p, f, s } = await begun();
  const { dir } = loadProject(p, "shop");
  const said = async (extra = {}) => {
    await continueSession({ client: f.client, paths: p, project: loadProject(p, "shop"), addUsd: 1, ...extra });
    return f.calls.at(-1)!.params.events[0].content[0].text as string;
  };
  s.created_at = new Date(Date.now() - 3 * 3_600_000).toISOString();
  assert.doesNotMatch(await said(), /direction\.md/);
  addDirection(dir, "Fewer colors", new Date(Date.now() - 4 * 3_600_000));
  assert.doesNotMatch(await said(), /direction\.md/, "it was there before the session");
  addDirection(dir, "Only one color");
  assert.match(await said(), /new direction after you began\. Read `direction\.md` in memory again/);
  assert.doesNotMatch(await said({ wrapUp: true }), /direction\.md/, "finishing up starts nothing new");
});
