import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { renderInstructions } from "../src/anthropic/prompt.ts";
import { createBuild } from "../src/builds.ts";
import { nextFires } from "../src/config/cron.ts";
import { loadProject } from "../src/config/load.ts";
import { addIdea, dropIdea, ideaMade, ideasOn, takeIdeas } from "../src/desk/ideas.ts";
import { approvedText, listScripts, markScripts, readScript, takeScripts } from "../src/desk/scripts.ts";
import { isWriter, SCRIPT_WRITER, writesScripts } from "../src/desk/writer.ts";
import { addAgent, addFloor, readFloor } from "../src/floors.ts";
import { collect } from "../src/handin.ts";
import { paths } from "../src/paths.ts";
import { fakeClient } from "./fake-client.ts";
import { copyWorkspace, ROOT, tempDir } from "./helpers.ts";

const SHOTS = [{ at: 0, say: "Five AIs, one job.", see: "A table" }, { at: 9, say: "", see: "One of them stands up" }];
const session = { id: "sesn_1", topic: "bread-video" };

function outputs() {
  const f = fakeClient();
  let n = 0;
  const file = (filename: string, content: unknown) => {
    const text = typeof content === "string" ? content : JSON.stringify(content);
    f.files.push({ id: `file_${++n}`, filename, content: text, size_bytes: text.length, created_at: new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString(), downloadable: true });
  };
  return { f, file };
}

test("a script comes in once, a better one replaces it, and what cannot be read is said once", async () => {
  const p = paths(tempDir());
  const { f, file } = outputs();
  const seen = new Set<string>();
  const look = async (again = seen) => {
    const problems: string[] = [];
    await collect(f.client, session, again, [takeScripts({ paths: p, timeZone: "Europe/Berlin" }, problems)]);
    return problems;
  };
  file("script-boss.json", { title: "Who is \x1b[2Jthe boss?", seconds: 38, when: "2027-01-15 18:00", by: "Script Writer", note: "Short.", shots: SHOTS });
  file("script-empty.json", { title: "Nothing", shots: [] });
  file("post-boss.json", { video: "boss.mp4", title: "Not a script" });
  const problems = await look();
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /script-empty\.json/);
  const [first] = listScripts(p);
  assert.deepEqual([first!.title, first!.state, first!.when, first!.shots.length], ["Who is the boss?", "read", "2027-01-15T17:00:00.000Z", 2]);
  assert.deepEqual(await look(), [], "said once");
  await look(new Set());
  assert.equal(listScripts(p).length, 1, "also after the office was closed");

  markScripts(p, [first!.id], "changing");
  file("script-boss.json", { title: "Who decides?", shots: SHOTS });
  await look();
  const [second] = listScripts(p);
  assert.deepEqual([listScripts(p).length, second!.title, second!.state, second!.when], [1, "Who decides?", "read", first!.when], "the date stays");
  assert.throws(() => readScript(p, first!.id), /not there any more/);

  markScripts(p, [second!.id], "dropped");
  assert.equal(listScripts(p).length, 0);
  await look(new Set());
  assert.equal(listScripts(p).length, 0, "what the owner does not want does not come back");
});

test("nobody waits for a script that is being made", async () => {
  const p = paths(tempDir());
  const { f, file } = outputs();
  const look = () => collect(f.client, session, new Set(), [takeScripts({ paths: p, timeZone: "UTC" }, [])]);
  file("script-a.json", { title: "Left to the team", going_on: true, shots: SHOTS });
  file("script-b.json", { title: "First", shots: SHOTS });
  await look();
  const state = () => Object.fromEntries(listScripts(p).map((s) => [s.title, s.state]));
  assert.deepEqual(state(), { "Left to the team": "making", First: "read" });
  markScripts(p, listScripts(p).map((s) => s.id), "making");
  file("script-b.json", { title: "One word changed", shots: SHOTS });
  await look();
  assert.deepEqual(state(), { "Left to the team": "making", "One word changed": "making" });
});

test("the team gets what was approved word for word", async () => {
  const p = paths(tempDir());
  const { f, file } = outputs();
  file("script-boss.json", { title: "Who is the boss?", seconds: 38, when: "2027-01-15 20:00", shots: SHOTS });
  await collect(f.client, session, new Set(), [takeScripts({ paths: p, timeZone: "America/New_York" }, [])]);
  const text = approvedText(listScripts(p), "America/New_York");
  assert.match(text, /I approve this script\. Make the video from it/);
  assert.match(text, /`script-boss\.json`\. 38 seconds\. For 2027-01-15 20:00\.\n\n1\. 0:00 \| Said: Five AIs, one job\. \| Seen: A table\n2\. 0:09 \| Seen: One of them stands up/);
});

test("ideas belong to a floor, and one that was refused does not come back", async () => {
  const p = paths(tempDir());
  const { f, file } = outputs();
  addIdea(p, "studio", "Film the office at night");
  assert.throws(() => addIdea(p, "studio", "film the office, at night!"), /there already/);
  addIdea(p, "websites", "Film the office at night");
  const look = () => collect(f.client, session, new Set(), [takeIdeas(p, "studio", [])]);
  file("ideas-1.json", { by: "Script Writer", ideas: [{ title: "Who is the boss?", why: "One question." }, { title: "Film the office at night" }, { title: "" }] });
  await look();
  const open = () => ideasOn(p, "studio").filter((i) => i.state === "open").map((i) => [i.title, i.by]);
  assert.deepEqual(open(), [["Who is the boss?", "Script Writer"], ["Film the office at night", null]]);
  const [found, own] = ideasOn(p, "studio");
  dropIdea(p, found!.id);
  file("ideas-2.json", { ideas: [{ title: "Who is the boss" }, { title: "Table tennis" }] });
  await look();
  assert.deepEqual(open(), [["Table tennis", "The team"], ["Film the office at night", null]]);
  ideaMade(p, own!.id);
  assert.deepEqual(open(), [["Table tennis", "The team"]]);
  assert.equal(ideasOn(p, "websites").length, 1);
});

test("only a team with somebody who writes scripts is told how to hand them in", () => {
  const p = paths(copyWorkspace({ harness: false }));
  const studio = addFloor(p, "Studio", "production").id;
  const plain = addFloor(p, "Office", "solo").id;
  createBuild(p, { name: "bread-video", floor: studio, goal: "A video about baking bread", askFirst: true });
  createBuild(p, { name: "letters", floor: plain, goal: "Letters to all our customers", askFirst: false });
  const told = (build: string, id: string) => renderInstructions(join(ROOT, "prompts"), loadProject(p, build).config, id, { attachmentPath: null, resultsMountPath: null });
  assert.match(told("bread-video", "manager"), /# Scripts and ideas for the owner[\s\S]*Script Writer writes it[\s\S]*script-<name>\.json/);
  assert.match(told("bread-video", "script-writer"), /"by": "Script Writer"/);
  assert.doesNotMatch(told("bread-video", "video-editor"), /Scripts and ideas/);
  const before = told("letters", "manager");
  assert.doesNotMatch(before, /Scripts and ideas/);
  addAgent(p, plain, { ...SCRIPT_WRITER, model: "claude-sonnet-5-6", effort: "medium" });
  assert.equal(writesScripts(readFloor(p, plain).agents), true);
  assert.match(told("letters", "manager"), /Scripts and ideas/);
});

test("who writes scripts is seen from the name", () => {
  const can = ["files" as const];
  assert.equal(isWriter({ name: "Scriptwriter", can }), true);
  assert.equal(isWriter({ name: "Transcript checker", can }), false);
  assert.equal(isWriter({ name: "Script Writer", can: ["web"] }), false, "somebody who cannot write files hands in nothing");
  assert.equal(isWriter({ name: "Script tester", like: "tester" }), false);
});

test("the times of automatic sessions follow the clock of their timezone", () => {
  const at = (cron: string, zone: string, days: number, most = 9) => nextFires(cron, zone, days, most, new Date("2027-03-12T12:00:00Z")).map((d) => d.toISOString().slice(0, 16));
  // The clocks in New York change on March 14.
  assert.deepEqual(at("0 9 * * *", "America/New_York", 4), ["2027-03-12T14:00", "2027-03-13T14:00", "2027-03-14T13:00", "2027-03-15T13:00"]);
  assert.deepEqual(at("0 2,20 * * 1-5", "UTC", 4), ["2027-03-12T20:00", "2027-03-15T02:00", "2027-03-15T20:00"]);
  assert.equal(at("0 * * * *", "UTC", 30, 5).length, 5);
});
