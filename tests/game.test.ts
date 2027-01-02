import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GAME_HEADING } from "../src/anthropic/game.ts";
import { renderBuildAnswer, renderInstructions, renderKickoff } from "../src/anthropic/prompt.ts";
import { startSession } from "../src/anthropic/sessions.ts";
import { firstOf, pickedText } from "../src/anthropic/site.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import type { Output } from "../src/handin.ts";
import { addFloor, changeAgent, changeKind, hireType, readFloor, removeAgent } from "../src/floors.ts";
import { connectMedia, limitMedia, useMediaKey } from "../src/media/connection.ts";
import { chooseMediaPeople, mediaPeople } from "../src/media/people.ts";
import { paths, type Paths } from "../src/paths.ts";
import { canBecome, changeOfTeam, kindOf, outgrown } from "../src/people.ts";
import { whatIsIt } from "../src/results.ts";
import { fakeClient } from "./fake-client.ts";
import { fakeGoogle } from "./fake-google.ts";
import { copyWorkspace, ROOT, tempDir } from "./helpers.ts";

function workspace() {
  const p = paths(copyWorkspace({ harness: false }));
  const arcade = addFloor(p, "Arcade", "games").id;
  createBuild(p, { name: "moth", floor: arcade, goal: "A small game about a moth that flies to lamps", askFirst: true });
  createBuild(p, { name: "bakery", goal: "A small website for a bakery in Porto", askFirst: true });
  return { p, arcade };
}

async function withGoogle(p: Paths) {
  const o = { client: fakeClient().client, paths: p, fetcher: fakeGoogle().fetcher };
  await useMediaKey(o, "good-key");
  limitMedia(p, 25);
  await connectMedia(o);
}

const config = (p: Paths, build: string) => loadProject(p, build).config;
const told = (p: Paths, build: string, id: string) => renderInstructions(join(ROOT, "prompts"), config(p, build), id, { attachmentPath: null, resultsMountPath: null });

test("a floor for games has an artist, a developer and a tester, and makes pictures and music but no clips", async () => {
  const { p, arcade } = workspace();
  const floor = readFloor(p, arcade);
  assert.deepEqual([kindOf(floor), floor.work, Object.values(floor.agents).map((a) => a.name)], ["games", "software", ["Generative Artist", "Game Developer", "Beta Tester"]]);
  assert.deepEqual(floor.agents["generative-artist"]!.media, undefined);
  await withGoogle(p);
  chooseMediaPeople(p, mediaPeople(p).filter((x) => x.suits));
  const stills = { pictures: "banana-1k", music: "lyria-4" };
  assert.deepEqual(readFloor(p, arcade).agents["generative-artist"]!.media, stills);
  assert.deepEqual(addFloor(p, "Second", "games").agents["generative-artist"]!.media, stills);
  assert.equal(addFloor(p, "Studio", "production").agents["generative-artist"]!.media?.clips, "omni-720p");
});

test("every team can become one for games, and go back", () => {
  const { p, arcade } = workspace();
  const site = readFloor(p, "websites");
  assert.deepEqual(changeOfTeam(site, "games"), { leave: ["researcher", "designer", "developer", "tester"], join: ["generative-artist", "game-developer", "beta-tester"] });
  assert.deepEqual([kindOf(changeKind(p, "websites", "games").floor), kindOf(changeKind(p, "websites", "software").floor)], ["games", "software"]);
  assert.deepEqual(canBecome(readFloor(p, arcade)), ["software", "production", "custom"]);

  hireType(p, "websites", "game-developer");
  assert.equal(kindOf(readFloor(p, "websites")), "software", "one more on a team for websites does not change what it is for");
  const plain = addFloor(p, "Office", "custom").id;
  assert.equal(outgrown(readFloor(p, plain)), null);
  hireType(p, plain, "game-developer");
  assert.equal(outgrown(readFloor(p, plain)), "games");
});

test("a game is made in seven steps, and everybody is told only their own part", () => {
  const { p } = workspace();
  const boss = told(p, "moth", "manager");
  const steps = ["Idea", "Looks", "Rough version", "Played until it works", "Art and sound", "Played again", "The owner plays it"].map((s, i) => boss.indexOf(`${i + 1}. **${s}**`));
  assert.deepEqual(steps, steps.toSorted((a, b) => a - b));
  assert.ok(steps[0]! > boss.indexOf(`# ${GAME_HEADING}`), "all of them are there");
  assert.match(boss, /\*\*Looks\*\* \(Generative Artist\)[\s\S]*\*\*Rough version\*\* \(Game Developer\)[\s\S]*\*\*Played until it works\*\* \(Beta Tester\)/);
  assert.match(boss, /There is no researcher/);
  assert.doesNotMatch(boss, /There is no (designer|developer|tester)|The owner added/, "the order of work names all of them");
  const parts = { "generative-artist": /# Pictures and sound for a game/, "game-developer": /# Building a game/, "beta-tester": /# Playing a game/ };
  for (const id of Object.keys(parts)) {
    const text = told(p, "moth", id);
    assert.doesNotMatch(text, /\{\{|undefined|\[object|moth/, id);
    for (const [whose, part] of Object.entries(parts)) assert.equal(part.test(text), whose === id, `${whose} for ${id}`);
  }
  assert.doesNotMatch(boss, /undefined|\[object/);
  for (const id of ["manager", "designer", "developer", "tester"]) assert.doesNotMatch(told(p, "bakery", id), /games\.py|Godot/, id);

  // On a floor for websites, somebody can make games besides, and the rest stays as it is.
  hireType(p, "websites", "game-developer");
  const both = told(p, "bakery", "manager");
  assert.match(both, new RegExp(`# ${GAME_HEADING}[\\s\\S]*\\*\\*Looks\\*\\* \\(Designer\\)[\\s\\S]*until it works\\*\\* \\(Tester\\)`));
  assert.match(both, /The check of a page/);
  assert.match(told(p, "bakery", "tester"), /# Playing a game/);
  assert.equal(firstOf(config(p, "bakery")), "screens");
});

test("with a service, the artist is told how to draw looks with it, and nobody hears of shots or narrators", async () => {
  const { p } = workspace();
  assert.doesNotMatch(told(p, "moth", "generative-artist"), /--like|media\.py/);
  await withGoogle(p);
  chooseMediaPeople(p, mediaPeople(p).filter((x) => x.suits));
  const artist = told(p, "moth", "generative-artist");
  assert.match(artist, /media\.py picture --with banana-1k --shape 16:9[\s\S]*`--like` for every other picture/);
  for (const text of [artist, told(p, "moth", "manager")]) assert.doesNotMatch(text, /list of shots|narrator|--go-on|You have no service/);
  // With clips of its own choice, it is told how to make them, and still of no narrator.
  changeAgent(p, loadProject(p, "moth").floor.id, "generative-artist", { media: { clips: "omni-720p", pictures: "banana-1k" } });
  const more = told(p, "moth", "generative-artist");
  assert.match(more, /--go-on/);
  assert.doesNotMatch(more, /# Who speaks/);
});

test("looks come first where somebody can draw them, and the chosen one goes to the team", () => {
  const { p, arcade } = workspace();
  const c = config(p, "moth");
  assert.deepEqual([firstOf(c), firstOf(c, 0), firstOf(config(p, "bakery"))], ["looks", "looks", "screens"]);
  const kickoff = (build: string) => renderKickoff(join(ROOT, "prompts"), config(p, build), { trigger: "manual", approval: "needed" });
  assert.match(kickoff("moth"), /Build nothing except the looks to choose from\./);
  const picked = { name: "Cut paper", pictures: ["paper-computer.jpg"], drawn: true };
  assert.match(pickedText(picked, "software", true), /^I choose the look "Cut paper" \(`paper-computer\.jpg`\)\. Everything that is drawn for the game belongs to it\./);
  assert.match(renderBuildAnswer("approve", { usd: 20, approval: "given", work: "software", game: true, picked }), /^I approve the plan\. I choose the look "Cut paper"[\s\S]*Build it\./);
  removeAgent(p, arcade, "generative-artist");
  assert.equal(firstOf(config(p, "moth")), "plan");
  assert.match(kickoff("moth"), /Build nothing\./);
});

test("only sessions of such a team get the program that plays games, and it is sent once", async () => {
  const { p } = workspace();
  const f = fakeClient();
  const sent: string[] = [];
  (f.client as any).files.upload = async ({ file }: { file: File }) => (sent.push(file.name), { id: `file_${sent.length}` });
  const start = async (name: string) => {
    await startSession({ client: f.client, paths: p, project: loadProject(p, name), capUsd: 5 });
    return f.calls.findLast((c) => c.op === "sessions.create")!.params.resources.filter((r: any) => r.type === "file").map((r: any) => [r.mount_path, r.file_id]);
  };
  const both = [["/pictures.py", "file_1"], ["/games.py", "file_2"]];
  assert.deepEqual(await start("moth"), both);
  assert.deepEqual(await start("moth"), both);
  assert.deepEqual(await start("bakery"), [["/pictures.py", "file_1"]]);
  assert.deepEqual(sent, ["pictures.py", "games.py"]);
});

test("a finished game is called one, also when the manager could not say so any more", () => {
  const out = (...names: string[]): Output[] => names.map((name, i) => ({ id: `f${i}`, name, size: 100, at: "2027-01-01T00:00:00Z" }) as unknown as Output);
  const files = out("moth-web.zip", "screen-flight-computer.png", "session-report.md");
  assert.equal(whatIsIt(files, { kind: "game", files: ["screen-flight-computer.png", "moth-web.zip"] }, "software", true).kind, "game");
  const cut = whatIsIt(files, null, "software", true);
  assert.deepEqual([cut.kind, cut.files.map((f) => f.name), cut.looks.length], ["game", ["moth-web.zip"], 1]);
  assert.equal(whatIsIt(files, null, "software").kind, "website");
});

// ---------------------------------------------------------------------------
// The program itself

const PROGRAM = join(ROOT, "tools", "games.py");
const noPython = spawnSync("python3", ["--version"]).error && "python3 is missing";

test("the program for games understands its steps and says what it cannot do", { skip: noPython }, () => {
  const check = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("games", sys.argv[1]); g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
def refused(f, *a):
    try: f(*a)
    except g.Unusable as e: return str(e)
state = {"scene": "res://game.tscn", "watched": {"Game": {"score": 3, "state": "won"}, "Player": {"alive": True}}}
print(json.dumps({
  "frames": [g.frames_of("2"), g.frames_of("0.5")], "odd": refused(g.frames_of, "soon"),
  "keys": [g.key_of("right")[0], g.key_of("a")[0]], "key": refused(g.key_of, "sideways"),
  "holds": [g.holds(state, t) for t in ("score>=3", "Game.score > 3", "state==won", "alive==false")], "value": refused(g.holds, state, "lives>1"),
}))`;
  const r = spawnSync("python3", ["-I", "-c", check, PROGRAM], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const said = JSON.parse(r.stdout);
  assert.deepEqual(said.frames, [120, 30]);
  assert.deepEqual(said.holds, [true, false, true, false]);
  assert.ok(said.odd && said.key, r.stdout);
  assert.match(said.value, /no node in the group "watch" has a value "lives"\. There is: alive, score, state/);
  const none = spawnSync("python3", ["-I", PROGRAM, "check", tempDir()], { encoding: "utf8", env: { ...process.env, GODOT: "/bin/echo" } });
  assert.equal(none.status, 2);
  assert.match(none.stdout + none.stderr, /project\.godot/);
});

const noGodot = noPython || ((!process.env.GODOT || !process.env.GODOT_WEB) && "set GODOT and GODOT_WEB to try it with the real Godot");

test("a real game is checked, played and exported", { skip: noGodot, timeout: 180_000 }, async () => {
  const dir = tempDir();
  const game = join(dir, "game");
  mkdirSync(game);
  const write = (script: string) => writeFileSync(join(game, "main.gd"), script);
  writeFileSync(join(game, "project.godot"), 'config_version=5\n\n[application]\nconfig/name="Count"\nrun/main_scene="res://main.tscn"\n\n[rendering]\nrenderer/rendering_method="gl_compatibility"\n');
  writeFileSync(join(game, "main.tscn"), '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node2D" groups=["watch"]]\nscript = ExtResource("1")\n');
  const good = 'extends Node2D\n\nvar score := 0\n\nfunc watch() -> Dictionary:\n\treturn {"score": score}\n\nfunc _unhandled_input(event: InputEvent) -> void:\n\tif event.is_action_pressed("ui_accept"):\n\t\tscore += 1\n\t\tif score == 3:\n\t\t\tget_node("Nothing").show()\n';
  write(good);
  const run = (...args: string[]) => new Promise<{ code: number; said: string }>((done) => execFile("python3", ["-I", PROGRAM, ...args], { cwd: dir, env: { ...process.env, HOME: dir } }, (e, stdout, stderr) => done({ code: Number(e?.code ?? 0), said: stdout + stderr })));

  const fine = await run("check", game);
  assert.equal(fine.code, 0, fine.said);
  assert.deepEqual(readdirSync(game).filter((f) => f === ".godot"), [], "the game itself is left alone");
  write(good.replace("score += 1", "score += "));
  const broken = await run("check", game);
  assert.equal(broken.code, 1, broken.said);
  assert.match(broken.said, /WRONG[\s\S]*main\.gd/);

  write(good);
  const name = `test-${process.pid}`;
  const opened = await run("play", game, "--name", name, "--shots", join(dir, "shots"));
  try {
    assert.equal(opened.code, 0, opened.said);
    const two = await run("do", "--name", name, "press enter", "press enter", "until score>=2 5", "look two");
    assert.match(two.said, /score[^\n]*2/, two.said);
    assert.ok(existsSync(join(dir, "shots", "two.png")));
    assert.match((await run("do", "--name", name, "press enter")).said, /SCRIPT ERROR[^\n]*main\.gd:12/, "a mistake is named with its place");
  } finally {
    await run("stop", "--name", name);
  }
  const out = join(dir, "play");
  const exported = await run("export", game, "--out", out);
  assert.equal(exported.code, 0, exported.said);
  for (const f of ["index.html", "index.pck", "index.wasm"]) assert.ok(existsSync(join(out, f)), f);
});
