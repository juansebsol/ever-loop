import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { FILM_HEADING, NUMBERS_PATH } from "../src/anthropic/film.ts";
import { renderInstructions } from "../src/anthropic/prompt.ts";
import { startSession } from "../src/anthropic/sessions.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addFloor, hireType } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { changeChannel, connect, disconnect, saveKey, startSignIn } from "../src/posts/channel.ts";
import { numbersGiven, numbersOf, tidyNumbers } from "../src/posts/numbers.ts";
import { addPost, approvePost, listPosts, sendPost, type PostContext } from "../src/posts/posts.ts";
import { readState, writeState } from "../src/state.ts";
import { fakeClient } from "./fake-client.ts";
import { comeBack, fakeGoogle, KEY_FILE } from "./fake-google.ts";
import { copyWorkspace, ROOT, tempDir } from "./helpers.ts";

const DAY = 86_400_000;

function workspace() {
  const p = paths(copyWorkspace({ harness: false }));
  const studio = addFloor(p, "Studio", "production").id;
  const plain = addFloor(p, "Office", "custom").id;
  createBuild(p, { name: "bread-video", floor: studio, goal: "A video about baking bread", askFirst: false });
  createBuild(p, { name: "letters", floor: plain, goal: "Letters to all our customers", askFirst: false });
  return { p, studio, plain };
}

const told = (p: Paths, build: string, id: string) => renderInstructions(join(ROOT, "prompts"), loadProject(p, build).config, id, { attachmentPath: null, resultsMountPath: null });

test("a team for videos works in eight steps, and every one is told only its own part", () => {
  const { p, plain } = workspace();
  const boss = told(p, "bread-video", "manager");
  const steps = ["Idea", "Script", "Sound", "Pictures", "Clips", "Cut", "Two checks", "The owner"].map((s, i) => boss.indexOf(`${i + 1}. **${s}**`));
  assert.deepEqual(steps, steps.toSorted((a, b) => a - b));
  assert.ok(steps[0]! > boss.indexOf(`# ${FILM_HEADING}`), "all of them are there");
  assert.match(boss, /\*\*Script\*\* \(Script Writer\)[\s\S]*\*\*Clips\*\* \(Generative Artist\)[\s\S]*\*\*Cut\*\* \(Video Editor\)/);
  const parts = { "script-writer": /# How a script for a video is written/, "generative-artist": /# From the script to the clips/, "video-editor": /# The cut/ };
  for (const id of Object.keys(parts)) for (const [whose, part] of Object.entries(parts)) assert.equal(part.test(told(p, "bread-video", id)), whose === id, `${whose} for ${id}`);
  assert.doesNotMatch(told(p, "letters", "manager"), new RegExp(`${FILM_HEADING}|check_video`));
  assert.match(told(p, "bread-video", "script-writer"), /Plan every cut where you say what is seen/);
  assert.match(told(p, "bread-video", "video-editor"), /check_video\.py --clips[\s\S]*Sound crosses the cuts/);
  assert.doesNotMatch(told(p, "bread-video", "generative-artist"), /--like|--go-on|--clips/, "without a service there is nothing to continue");
  hireType(p, plain, "video-editor");
  assert.match(told(p, "letters", "manager"), new RegExp(FILM_HEADING));
});

test("facts are checked only if a job asks for it, by a Researcher", () => {
  const { p, studio } = workspace();
  assert.match(told(p, "bread-video", "manager"), /nobody checks whether they are true\. Facts are checked only if the job asks for it\. That needs a Researcher, and this team has none/);
  assert.match(told(p, "bread-video", "script-writer"), /A video can be made up: .* need no sources/);
  hireType(p, studio, "researcher");
  assert.match(told(p, "bread-video", "manager"), /only if the job asks for it\. Then Researcher does it/);
});

test("only sessions of such a team get the program that measures a video, and it is sent once", async () => {
  const { p } = workspace();
  const f = fakeClient();
  const sent: string[] = [];
  (f.client as any).files.upload = async ({ file }: { file: File }) => (sent.push(file.name), { id: `file_${sent.length}` });
  const start = async (name: string) => {
    await startSession({ client: f.client, paths: p, project: loadProject(p, name), capUsd: 5 });
    return f.calls.findLast((c) => c.op === "sessions.create")!.params.resources.filter((r: any) => r.type === "file").map((r: any) => [r.mount_path, r.file_id]);
  };
  assert.deepEqual(await start("bread-video"), [["/check_video.py", "file_1"]]);
  assert.deepEqual(await start("bread-video"), [["/check_video.py", "file_1"]]);
  assert.deepEqual(await start("letters"), []);
  assert.deepEqual(sent, ["check_video.py"]);
  writeFileSync(join(p.root, "tools", "check_video.py"), "print(1)");
  assert.deepEqual(await start("bread-video"), [["/check_video.py", "file_2"]]);
});

// ---------------------------------------------------------------------------
// How earlier videos did

/** A connected channel with one video of the team that has been out for `days`. */
async function posted(days: number) {
  const { p, studio } = workspace();
  const g = fakeGoogle();
  const f = fakeClient();
  const o: PostContext & { client: typeof f.client } = { paths: p, fetcher: g.fetcher, timeZone: "UTC", client: f.client };
  saveKey(p, KEY_FILE);
  const way = await startSignIn(o);
  await Promise.all([comeBack(way.url), way.done]);
  connect(p, { a_day: 1, floors: [studio] });
  const film = Buffer.concat([Buffer.from("\0\0\0\x20ftypisom", "latin1"), Buffer.alloc(2000, 7)]);
  const post = await addPost(p, { title: "Bread | in five steps", ai: true, type: "mp4", video: Readable.from([film]), from: { topic: "bread-video", session: "sesn_1", by: "Manager", name: "post-bread.json", file: "file_9" } });
  approvePost(o, post.id, null);
  await sendPost(o, post.id);
  const { youtube, ...rest } = listPosts(p)[0]!;
  const out = new Date(Date.now() - days * DAY).toISOString();
  writeFileSync(join(p.state, "posts", post.id, "post.json"), JSON.stringify({ ...rest, when: out, youtube: { ...youtube, at: out } }));
  const start = (name = "bread-video") => startSession({ client: f.client, paths: p, project: loadProject(p, name), capUsd: 5, fetcher: g.fetcher });
  const notes = () => [f.memories, ...f.stores.values()].flatMap((m) => [...m.values()]).filter((m) => m.path === NUMBERS_PATH);
  return { p, g, f, o, studio, start, notes };
}

test("the team learns how its videos did only if the owner allows it, and only after two days", async () => {
  const young = await posted(1);
  changeChannel(young.p, { numbers: true });
  assert.equal(await numbersOf(young.o, young.studio), null);

  const l = await posted(3);
  await l.start();
  assert.deepEqual(l.notes(), [], "it is off until the owner turns it on");
  changeChannel(l.p, { numbers: true });
  await l.start("letters");
  assert.deepEqual([l.notes(), await numbersOf(l.o, "office")], [[], null], "a floor sees only videos of its own");
  await l.start();
  assert.match(l.notes()[0]!.content, /\| Bread in five steps \| \d{4}-\d\d-\d\d \| 12 \| 3 \| hidden \|/);
  assert.match(told(l.p, "bread-video", "manager"), /If memory has `state\/videos\.md`, read it first/);

  l.g.youtube.on = false;
  await l.start();
  assert.equal(l.notes().length, 1, "a session starts also when YouTube does not answer");
});

test("the numbers are deleted for good when the owner turns it off or disconnects, and after four weeks", async () => {
  const l = await posted(3);
  changeChannel(l.p, { numbers: true });
  await l.start();
  await tidyNumbers(l.o);
  assert.equal(l.notes().length, 1);
  await tidyNumbers(l.o, Date.now() + 29 * DAY);
  assert.deepEqual([l.notes(), numbersGiven(l.p)], [[], []]);
  assert.match(l.f.ops().filter((op) => /^memor/.test(op) && !/create/.test(op)).join(), /^memories\.delete (mem_\d+),memoryVersions\.redact \1_v1$/, "with the versions that Anthropic keeps");

  await l.start();
  changeChannel(l.p, { numbers: false });
  const { delete: works } = (l.f.client as any).beta.memoryStores.memories;
  (l.f.client as any).beta.memoryStores.memories.delete = async () => assert.fail("offline");
  await tidyNumbers(l.o);
  assert.equal(numbersGiven(l.p).length, 1, "what could not be deleted is tried again");
  (l.f.client as any).beta.memoryStores.memories.delete = works;
  await tidyNumbers(l.o);
  assert.deepEqual([l.notes(), numbersGiven(l.p)], [[], []]);

  changeChannel(l.p, { numbers: true });
  await l.start();
  await disconnect(l.o);
  await tidyNumbers(l.o);
  assert.deepEqual(l.notes(), []);
  writeState(l.p, "bread-video", { ...readState(l.p, "bread-video"), memory_store_id: undefined, numbers_at: new Date().toISOString() });
  await tidyNumbers(l.o); // notes that were never made
});

// ---------------------------------------------------------------------------
// The program in the sandbox

const PYTHON = process.env.EVERLOOP_PYTHON ?? join(ROOT, ".venv", "bin", "python");
const skip = (!existsSync(PYTHON) && "Python venv missing (npm run setup:python)") || (spawnSync("ffmpeg", ["-version"]).error && "ffmpeg is not installed");

test("the program finds what is wrong with a video, and says what somebody has to decide", { skip }, async () => {
  const dir = tempDir();
  const film = (name: string, picture: string, sound: string | null, ...more: string[]) =>
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", picture, ...(sound ? ["-f", "lavfi", "-i", sound] : []), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", ...more, join(dir, name)]);
  const check = (...args: string[]) =>
    new Promise<{ code: number; said: string }>((done) => execFile(PYTHON, ["-I", join(ROOT, "tools", "check_video.py"), ...args], { cwd: dir }, (e, stdout, stderr) => done({ code: Number(e?.code ?? 0), said: stdout + stderr })));
  const FAST = ["-movflags", "+faststart"];
  film("good.mp4", "testsrc2=s=720x1280:r=25:d=3", "sine=f=440:d=3,volume=8dB,aresample=48000", ...FAST);
  film("bad.mp4", "color=black:s=720x1280:r=25:d=5", "sine=f=440:d=2,adelay=900,volume=-20dB");
  film("mute.mp4", "testsrc2=s=1280x720:r=25:d=2", null, ...FAST);
  writeFileSync(join(dir, "note.mp4"), "to be made later");

  const [good, bad, mute, silent, note, none] = await Promise.all([
    check("good.mp4", "--shape", "9:16", "--seconds", "3", "--sheet", "look/good"),
    check("bad.mp4", "--shape", "16:9", "--seconds", "20"),
    check("mute.mp4"),
    check("mute.mp4", "--silent"),
    check("note.mp4"),
    check("none.mp4"),
  ]);
  assert.equal(good.code, 0, good.said);
  assert.match(good.said, /3\.0 seconds, 720 by 1280[\s\S]*Nothing is wrong\./);
  assert.deepEqual(readdirSync(join(dir, "look")), ["good-01.jpg", "good-start.jpg"]);
  assert.equal(bad.code, 1);
  for (const wrong of [/not 16:9/, /too quiet/, /the picture is 5\.0 seconds long and the sound 2\.9/, /\+faststart/]) assert.match(bad.said, new RegExp(`^wrong: .*${wrong.source}`, "m"));
  for (const look of [/20 were planned/, /begins with a black picture/, /stands still/, /nothing is heard for the first 0\.9/]) assert.match(bad.said, new RegExp(`^look: .*${look.source}`, "m"));
  assert.doesNotMatch(bad.said, /damaged/);
  assert.match(mute.said, /^wrong: it has no sound/m);
  assert.equal(silent.code, 0, silent.said);
  assert.deepEqual([note.code, none.code], [2, 2]);
  assert.match(none.said, /no such file/);
});

test("the program says where a clip can be used, and where a cut or a join shows", { skip }, async () => {
  const dir = tempDir();
  const make = (name: string, picture: string, filter: string, ...more: string[]) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", picture, "-vf", filter, "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p", ...more, join(dir, name)]);
  // A picture that a camera moves over. `x` is where it is at the second `t`.
  const pan = (name: string, seconds: number, x: string, ...more: string[]) => make(name, `mandelbrot=s=1600x360:r=24:end_scale=0.3:end_pts=1000000,trim=end_frame=1,loop=-1:1,setpts=N/24/TB,trim=duration=${seconds}`, `crop=640:360:x='${x}':y=0`, ...more);
  const check = (...args: string[]) => {
    const r = spawnSync(PYTHON, ["-I", join(ROOT, "tools", "check_video.py"), ...args], { cwd: dir, encoding: "utf8" });
    return { code: r.status, said: r.stdout + r.stderr };
  };
  pan("dies.mp4", 5, "400+if(lt(t,3.5),t*150,525+25*(1-exp(-(t-3.5)*6)))");
  pan("moves.mp4", 4, "300+t*150");
  pan("rests.mp4", 6, "250+if(lt(t,3),t*120,if(lt(t,3.5),360,360+(t-3.5)*120))");
  pan("still.mp4", 2, "100");
  execFileSync("ffmpeg", ["-v", "error", "-i", join(dir, "dies.mp4"), "-i", join(dir, "moves.mp4"), "-filter_complex", "[1:v]negate[b];[0:v][b]concat=n=2", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", join(dir, "film.mp4")]);
  execFileSync("ffmpeg", ["-v", "error", "-i", join(dir, "moves.mp4"), "-r", "30", "-c:v", "libx264", "-preset", "ultrafast", join(dir, "stutters.mp4")]);

  const clips = check("--clips", "dies.mp4", "moves.mp4", "still.mp4", "film.mp4", "none.mp4");
  assert.equal(clips.code, 2, "one of them is not there");
  const about = Object.fromEntries(clips.said.split(/^(?=\S)/m).map((part) => [part.split("\n")[0], part]));
  assert.match(about["dies.mp4"]!, /5\.0 seconds, 24 pictures a second\n +use it from 0\.0 to 3\.\d: after 3\.\d the movement dies away\n +begins with y=\d+ u=\d+ v=\d+, ends with y=\d+/);
  assert.match(about["moves.mp4"]!, /something moves from the beginning to the end/);
  assert.match(about["still.mp4"]!, /nearly nothing moves/);
  assert.match(about["film.mp4"]!, /cuts by itself at 0:05\.0, so it has 2 shots/);
  assert.match(about["none.mp4"]!, /no such file/);

  const film = check("film.mp4", "--silent", "--sheet", "look/film");
  assert.match(film.said, /^look: .*already stopped before the cut at 0:0(4\.9|5\.0)/m, film.said);
  assert.match(film.said, /film-cuts-01\.jpg: .* at 0:05\.0/);
  assert.ok(readdirSync(join(dir, "look")).includes("film-cuts-01.jpg"));
  assert.match(check("rests.mp4", "--silent").said, /^look: .*halts for a moment at 0:03\.\d/m);
  assert.match(check("stutters.mp4", "--silent").said, /^look: .*many single pictures come twice/m);
  assert.doesNotMatch(check("moves.mp4", "--silent").said, /halts|twice|already stopped/);
  assert.equal(check("film.mp4", "moves.mp4").code, 2, "a finished video is measured alone");
});
