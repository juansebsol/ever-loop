import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { renderBuildAnswer, renderInstructions } from "../src/anthropic/prompt.ts";
import { provision } from "../src/anthropic/provision.ts";
import { answerBuild, startSession } from "../src/anthropic/sessions.ts";
import { firstOf, IDEAS_HEADING, SITE_HEADING } from "../src/anthropic/site.ts";
import { approvalOf, createBuild, readApproval } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addFloor, changeAgent, readFloor } from "../src/floors.ts";
import { APPROVAL_PATH, PLAN_PATH } from "../src/memory/layout.ts";
import { paths, type Paths } from "../src/paths.ts";
import { AGENT_TYPES, FIRST_USD, mediaFor, TASTE } from "../src/people.ts";
import { connectMedia, limitMedia, useMediaKey } from "../src/media/connection.ts";
import { forOneJob } from "../src/media/offers.ts";
import { chooseMediaPeople, mediaPeople } from "../src/media/people.ts";
import { ALLOWANCE_PATH } from "../src/media/use.ts";
import { designsToPick, pickedOf, whatIsIt } from "../src/results.ts";
import { requireSkill } from "../src/skills.ts";
import { listLabSessions } from "../src/budget/ledger.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { fakeGoogle } from "./fake-google.ts";
import { copyWorkspace, ROOT, tempDir } from "./helpers.ts";


function workspace() {
  const p = paths(copyWorkspace({ harness: false }));
  const plain = addFloor(p, "Office", "custom").id;
  createBuild(p, { name: "bakery-site", goal: "A website for a small bakery in Porto", askFirst: true });
  createBuild(p, { name: "letters", floor: plain, goal: "Letters to all our customers", askFirst: true });
  return p;
}

const told = (p: Paths, build: string, id: string) => renderInstructions(join(ROOT, "prompts"), loadProject(p, build).config, id, { attachmentPath: null, resultsMountPath: null });

test("a website begins with three first screens, and the manager adds no taste of its own", () => {
  const p = workspace();
  const boss = told(p, "bakery-site", "manager");
  assert.match(boss, /three first screens\*\* before any product code/);
  assert.match(boss, /word for word, and add no taste of your own/);
  assert.match(boss, /write `result\.json` with the kind `design` and one entry in `choices` for each/);
  assert.match(boss, /write none, unless there are designs to choose from/);
  const designer = told(p, "bakery-site", "designer");
  assert.match(designer, /# First screens[\s\S]*One that is only clean and correct has failed/);
  assert.match(designer, /# Pictures[\s\S]*pictures\.py find/);
  assert.match(readApproval(loadProject(p, "bakery-site")), /except the ideas or first screens the owner chooses from/);
  assert.match(readApproval(loadProject(p, "letters")), /except style sketches/);
  assert.doesNotMatch(told(p, "letters", "manager"), /first screen|pictures\.py|look\.mjs/);
});

test("Taste leads every page while the designer has it, and its check has to pass", () => {
  const p = workspace();
  assert.deepEqual(readFloor(p, "websites").agents.designer!.skills, [TASTE], "a designer starts with it");
  assert.match(told(p, "bakery-site", "designer"), new RegExp(`# ${SITE_HEADING}[\\s\\S]*leads the design of every page[\\s\\S]*/workspace/skills/${TASTE}/scripts/look\\.mjs[\\s\\S]*A page has passed when it ends with 0`));
  assert.doesNotMatch(told(p, "bakery-site", "designer"), /other design skills/);
  assert.match(told(p, "bakery-site", "manager"), new RegExp(`# ${SITE_HEADING}\\n\\nDesigner has a program`));
  for (const id of ["developer", "tester", "researcher"]) assert.doesNotMatch(told(p, "bakery-site", id), /look\.mjs/);
  changeAgent(p, "websites", "designer", { skills: [] });
  for (const id of ["manager", "designer"]) assert.doesNotMatch(told(p, "bakery-site", id), new RegExp(SITE_HEADING));
});

test("the real skill can be uploaded: one SKILL.md, and the program that the instructions name", () => {
  const { files, problem } = requireSkill(paths(ROOT), TASTE);
  assert.equal(problem, null);
  assert.deepEqual(files.filter((f) => f.endsWith("SKILL.md")), ["SKILL.md"], "the platform documents one for a skill");
  assert.ok(files.includes("scripts/look.mjs"));
  const catalogue = readFileSync(join(ROOT, "skills", TASTE, "scripts/lib/style-catalogue.mjs"), "utf8");
  assert.match(catalogue, /'\/GUIDE\.md'/);
  assert.ok(files.includes("subskills/space/GUIDE.md"));
  assert.ok(AGENT_TYPES.every((t) => (t.skills ?? []).every((s) => requireSkill(paths(ROOT), s))));
});

test("only a team with a designer gets the program for pictures", async () => {
  const p = workspace();
  const f = fakeClient();
  const start = async (name: string) => {
    await startSession({ client: f.client, paths: p, project: loadProject(p, name), capUsd: 3 });
    return f.calls.findLast((c) => c.op === "sessions.create")!.params.resources.filter((r: any) => r.type === "file").map((r: any) => r.mount_path);
  };
  assert.deepEqual(await start("bakery-site"), ["/pictures.py"]);
  assert.deepEqual(await start("letters"), []);
});

/** A plan that waits, with three first screens in the outputs of its session. */
async function waiting(opts: { minutesAgo?: number } = {}) {
  const p = workspace();
  const f = fakeClient();
  const project = loadProject(p, "bakery-site");
  await provision({ client: f.client, paths: p, project });
  f.memories.set(PLAN_PATH, { id: "mem_plan", path: PLAN_PATH, content: "# Plan\n\n## Done means\n\n- [ ] The form works\n" });
  const session = (id: string, minutesAgo: number) => f.sessions.push(fakeSession({ id, agent: { id: "agent_manager" }, created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(), metadata: { managed_by: "everloop", everloop_topic: "bakery-site" }, budget: { max_list_cost: { amount: "500" } }, usage: { list_cost: { amount: "210" } } }));
  session("sesn_plan", opts.minutesAgo ?? 5);
  const names = ["oven", "map", "counter"];
  const file = (filename: string, content = filename) => f.files.push({ id: `file_${filename}`, scope: "sesn_plan", filename, content, size_bytes: content.length, created_at: new Date().toISOString(), downloadable: true } as never);
  for (const n of names) for (const size of ["computer", "phone"]) file(`${n}-${size}.png`);
  file("result.json", JSON.stringify({ kind: "design", note: "I would take Oven.", choices: names.map((n) => ({ name: n[0]!.toUpperCase() + n.slice(1), files: [`${n}-computer.png`, `${n}-phone.png`] })) }));
  f.calls.length = 0;
  return { p, f, project, session };
}

test("the owner picks one of them with the yes to the plan, and every later session knows which", async () => {
  const { p, f, project, session } = await waiting();
  const designs = await designsToPick(f.client, await listLabSessions(f.client, p), project);
  assert.deepEqual(designs.map((d) => d.name), ["Oven", "Map", "Counter"]);
  assert.deepEqual(designs[1], { name: "Map", pictures: ["map-computer.png", "map-phone.png"] });
  session("sesn_empty", 1);
  assert.equal((await designsToPick(f.client, await listLabSessions(f.client, p), project)).length, 3, "a session that left nothing hides none");
  f.sessions.pop();

  await answerBuild({ client: f.client, paths: p, project, kind: "approve", picked: designs[1], note: "With the prices", usd: 6 });
  const message = f.calls.find((c) => c.op === "events.send sesn_plan")!.params.events[0].content[0].text as string;
  assert.match(message, /I approve the plan\. I choose the first screen "Map" \(`map-computer\.png`, `map-phone\.png`\)\.[\s\S]*`first-screens\/`[\s\S]*Build it\.[\s\S]*With the prices/);
  assert.match(f.memories.get(APPROVAL_PATH)!.content, /The owner added: I choose the first screen "Map"[\s\S]*With the prices[\s\S]*The form works/);
  assert.deepEqual(await designsToPick(f.client, await listLabSessions(f.client, p), project), [], "after the yes there is nothing to pick");
});

test("picking one is a yes too when the team stopped before it wrote the plan", async () => {
  const { p, f, project } = await waiting();
  f.memories.delete(PLAN_PATH);
  await assert.rejects(answerBuild({ client: f.client, paths: p, project, kind: "approve", usd: 6 }), /no plan to approve/);
  assert.equal(approvalOf(project), "needed");
  await answerBuild({ client: f.client, paths: p, project, kind: "approve", picked: { name: "Map", pictures: [] }, usd: 6 });
  assert.equal(approvalOf(project), "given");
  assert.match(f.memories.get(APPROVAL_PATH)!.content, /I choose the first screen "Map"[\s\S]*There was no plan yet\. Write one with a checklist before building/);
  const message = f.calls.find((c) => c.op === "events.send sesn_plan")!.params.events[0].content[0].text as string;
  assert.match(message, /I choose the first screen "Map"\.[\s\S]*Build it\. There is no plan yet: write `plan\.md`/);
  assert.doesNotMatch(message, /I approve the plan/);
});

test("a yes that starts a new session names the first screen too", async () => {
  const { p, f, project } = await waiting({ minutesAgo: 9 * 1440 });
  const { continued } = await answerBuild({ client: f.client, paths: p, project, kind: "approve", picked: { name: "Map", pictures: ["map-phone.png"] }, usd: 6 });
  assert.equal(continued, false);
  assert.match(f.calls.find((c) => c.op === "sessions.create")!.params.initial_events[0].content[0].text, /I choose the first screen "Map" \(`map-phone\.png`\)/);
});

test("without anything to pick, an answer reads as it did", () => {
  assert.match(renderBuildAnswer("approve", { usd: 6, approval: "given" }), /^I approve the plan\. Build it\. The checklist/);
  assert.match(renderBuildAnswer("approve", { usd: 6, approval: "given", work: "anything", picked: { name: "Tiles", pictures: [] } }), /^I approve the plan\. I choose the design "Tiles"\. Go on with it, and leave the other ones out\. Go ahead with it\./);
});

// ---------------------------------------------------------------------------
// With a service for pictures: four ideas are drawn before anything is built

/** The same, with a service for pictures connected. */
async function drawing() {
  const p = workspace();
  const f = fakeClient();
  const o = { client: f.client, paths: p, fetcher: fakeGoogle().fetcher };
  await useMediaKey(o, "good-key");
  limitMedia(p, 25);
  await connectMedia(o);
  return { p, f, o };
}

test("what a team shows first depends on its work, its designer and the money for pictures", async () => {
  const { p } = await drawing();
  const first = (name: string, left?: number) => firstOf(loadProject(p, name).config, left);
  assert.deepEqual([first("bakery-site"), first("bakery-site", 0.5), first("letters")], ["ideas", "screens", "plan"]);
  const who = () => mediaPeople(p).find((x) => x.agent === "designer")!;
  assert.deepEqual([who().on, who().suits, who().chosen], [true, true, false], "a designer draws from the start, and nobody has to turn it on");
  assert.equal(readFloor(p, "websites").agents.designer!.media, undefined);

  chooseMediaPeople(p, mediaPeople(p).filter((x) => x.agent !== "designer"));
  assert.deepEqual([first("bakery-site"), who().on, readFloor(p, "websites").agents.designer!.media], ["screens", false, {}], "the owner's no is kept");
  chooseMediaPeople(p, mediaPeople(p).filter((x) => x.agent === "designer"));
  assert.deepEqual([first("bakery-site"), readFloor(p, "websites").agents.designer!.media], ["ideas", { pictures: "banana-4k" }], "no clips and no music");

  const { agents } = readFloor(p, "websites");
  assert.deepEqual(mediaFor({ like: "designer" }, "software"), { pictures: "banana-4k" });
  assert.deepEqual([mediaFor({ like: "designer" }, "anything"), mediaFor({ like: "developer" }, "software")], [undefined, undefined]);
  assert.ok(agents.designer && FIRST_USD.plan < FIRST_USD.ideas && FIRST_USD.ideas < FIRST_USD.screens);
  assert.deepEqual(forOneJob(["banana-4k"]), { amounts: [1, 3, 5], usual: 3 });
  assert.equal(forOneJob(["omni-720p", "banana-4k"]).usual, 10);
});

test("the team is told to draw four ideas, and nothing about clips or a narrator", async () => {
  const { p } = await drawing();
  const boss = told(p, "bakery-site", "manager");
  assert.match(boss, new RegExp(`# ${IDEAS_HEADING}[\\s\\S]*takes the place of the three first screens[\\s\\S]*"drawn": true`));
  const designer = told(p, "bakery-site", "designer");
  assert.match(designer, new RegExp(`# ${IDEAS_HEADING}[\\s\\S]*media\\.py picture --with banana-4k --shape 1:4[\\s\\S]*pictures\\.py beside`));
  assert.match(designer, /the request of each idea into `design\.md` in memory/, "a new session has an empty disk, and not everybody has a repository");
  for (const text of [boss, designer]) assert.doesNotMatch(text, /narrator|list of shots|frames\/03/i);
  for (const id of ["developer", "tester", "researcher"]) assert.doesNotMatch(told(p, "bakery-site", id), new RegExp(`${IDEAS_HEADING}|media\\.py`));
  assert.doesNotMatch(told(p, "letters", "manager"), /media\.py|Ideas are drawn/);

  chooseMediaPeople(p, []);
  assert.deepEqual(["manager", "designer"].map((id) => told(p, "bakery-site", id)), ["manager", "designer"].map((id) => told(workspace(), "bakery-site", id)), "turned off, everything is as without a service");
});

test("the ideas have money for pictures while the team plans, and without it three screens are built", async () => {
  const { p, f, o } = await drawing();
  const project = loadProject(p, "bakery-site");
  const context = () => f.memories.get("/state/session-context.md")!.content;
  await startSession({ ...o, project, capUsd: 10, mediaUsd: 3 });
  assert.match(context(), /up to \$3\.00 at Google/);
  assert.match(f.calls.findLast((c) => c.op === "sessions.create")!.params.initial_events[0].content[0].text, /nothing except the ideas or first screens to choose from/);
  assert.equal(JSON.parse(f.memories.get(ALLOWANCE_PATH)!.content).usd, 3);
  await startSession({ ...o, project, capUsd: 10 });
  assert.match(context(), /nothing while you plan, so have three first screens built/);
});

test("a picked idea is one that still has to be built", async () => {
  const outputs = ["market", "oven", "street", "night"].map((n) => ({ id: n, name: `${n}-computer.jpg`, size: 9, at: "" }));
  const said = { kind: "design", drawn: true, choices: outputs.map((x) => ({ name: x.id, files: [x.name] })) };
  const made = whatIsIt(outputs, said, "software");
  assert.deepEqual([made.kind, made.drawn, made.designs.length], ["design", true, 4]);
  assert.equal(whatIsIt(outputs, { ...said, drawn: undefined }, "software").drawn, false);
  assert.equal(whatIsIt(outputs, { ...said, drawn: "yes" }, "software").kind, "design", "a wrong word does not hide the designs");
  const picked = pickedOf(made, made.designs[1]!);
  assert.deepEqual(picked, { name: "oven", pictures: ["oven-computer.jpg"], drawn: true });
  assert.match(renderBuildAnswer("approve", { usd: 6, approval: "given", work: "software", picked }), /^I approve the plan\. I choose the idea "oven" \(`oven-computer\.jpg`\)\. Make it real: first the pictures it needs, then the page/);
});

// ---------------------------------------------------------------------------
// The program that finds pictures

const PYTHON = process.env.EVERLOOP_PYTHON ?? join(ROOT, ".venv", "bin", "python");
const skip = !existsSync(PYTHON) && "Python venv missing (npm run setup:python)";

/** Runs some Python with the program as `p` and pretend libraries: `web` has an answer for a part of an address. */
function python(code: string) {
  const dir = tempDir();
  const file = join(dir, "try.py");
  writeFileSync(
    file,
    `import contextlib, importlib.util, io, json, os, sys, urllib.error
sys.dont_write_bytecode = True
s = importlib.util.spec_from_file_location("pictures", ${JSON.stringify(join(ROOT, "tools", "pictures.py"))})
p = importlib.util.module_from_spec(s); s.loader.exec_module(p)
os.chdir(${JSON.stringify(dir)})
p.time.sleep = lambda n: None
web, asked = {}, []
class Answer(io.BytesIO):
    def __init__(self, data, kind):
        super().__init__(data); self.kind = kind; self.headers = self
    def get_content_type(self): return self.kind
def open_url(url, seconds=0):
    asked.append(url)
    for part, answer in web.items():
        if part in url:
            if isinstance(answer, list): answer = answer.pop(0) if len(answer) > 1 else answer[0]
            if isinstance(answer, int): raise urllib.error.HTTPError(url, answer, "no", {}, None)
            return Answer(answer, "image/jpeg") if isinstance(answer, bytes) else Answer(json.dumps(answer).encode(), "application/json")
    raise urllib.error.HTTPError(url, 404, "no", {}, None)
p.open_url = open_url
def run(*args):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err): code = p.main(list(args))
    return code, out.getvalue(), err.getvalue()
def photo(n, license, **more):
    meta = {"LicenseShortName": {"value": license}, "LicenseUrl": {"value": "https://creativecommons.org/" + str(n)}, "Artist": {"value": '<a href="//x">Ana | Silva</a>'}, **more}
    return {"pageid": n, "index": n, "title": f"File:Oven {n}.jpg", "imageinfo": [{"url": f"https://files/{n}.jpg", "thumburl": f"https://files/small-{n}.jpg", "descriptionurl": f"https://commons/{n}", "width": 4000, "height": 3000, "mime": "image/jpeg", "extmetadata": meta}]}
pages = lambda *x: {"query": {"pages": list(x)}}
${code}
`,
  );
  const r = spawnSync(PYTHON, ["-I", file], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test("only pictures that a business may use and change are shown, and a busy library is asked again", { skip }, () => {
  const [code, out, asked] = python(`
web["commons.wikimedia.org"] = [503, {"error": {"info": "too busy"}}, pages(photo(1, "CC BY-SA 4.0"), photo(2, "CC BY-NC 4.0"), photo(3, "CC0"), photo(4, "Fair use"), photo(5, "Public domain"), photo(6, "CC BY-ND 2.0"), photo(7, "CC BY 2.0 de"))]
code, out, err = run("find", "wood oven")
print(json.dumps([code, out, len(asked)]))`);
  assert.equal(code, 0);
  assert.deepEqual([...(out as string).matchAll(/commons:(\d)/g)].map((m) => m[1]), ["1", "3", "5", "7"]);
  assert.match(out, /4000 by 3000, CC BY-SA 4\.0, by Ana \| Silva/);
  assert.equal(asked, 3);
});

test("the second library steps in when the first one has nothing, and both can fail in plain words", { skip }, () => {
  const [found, small, nothing] = python(`
one = {"id": "4c49d4fa-1d4b-40e1-b782-7e1403a69d3f", "title": "BYD", "creator": "Ana", "license": "by", "license_version": "4.0", "foreign_landing_url": "https://x", "width": 2000, "height": 1500, "url": "https://upload.wikimedia.org/wikipedia/commons/0/01/BYD.jpg?utm_source=x", "thumbnail": "https://api/thumb/"}
web["commons.wikimedia.org"] = pages()
web["api.openverse.org"] = {"results": [one, {**one, "license": "by-nc"}]}
found = run("find", "BYD Song Plus")
small = p.of_openverse(one)["small"]
web["api.openverse.org"] = 429
print(json.dumps([found, small, run("find", "nothing at all")]))`);
  assert.deepEqual([found[0], (found[1] as string).match(/openverse:/g)?.length], [0, 1]);
  assert.equal(small, "https://upload.wikimedia.org/wikipedia/commons/thumb/0/01/BYD.jpg/500px-BYD.jpg");
  assert.equal(nothing[0], 1);
  assert.match(nothing[2], /^no picture found\. Wikimedia Commons: nothing that fits; Openverse: error 429\. Try fewer or other words/);
});

test("a picture comes with its credit, once for each file, and never against its license", { skip }, () => {
  const [first, credits, again, refused, unknown, kind] = python(`
web["commons.wikimedia.org"] = pages(photo(1, "CC BY-SA 4.0", Restrictions={"value": "trademarked"}))
web["https://files/"] = b"jpeg"
first = run("get", "commons:1", "--out", "site/photos/oven.png", "--credits", "site/CREDITS.md")
open("site/CREDITS.md", "a").write("\\nThanks to everybody.\\n")
run("get", "commons:1", "--out", "site/photos/other.jpg", "--credits", "site/CREDITS.md")
run("get", "commons:1", "--out", "site/photos/oven.jpg", "--credits", "site/CREDITS.md")
credits = open("site/CREDITS.md").read()
web["commons.wikimedia.org"] = pages(photo(2, "CC BY-NC 4.0"))
refused = run("get", "commons:2", "--out", "a.jpg", "--credits", "CREDITS.md")
web["commons.wikimedia.org"] = pages(photo(1, "CC0")); web["https://files/"] = {"a": "page"}
kind = run("get", "commons:1", "--out", "b.jpg", "--credits", "CREDITS.md")
print(json.dumps([first, credits, os.path.exists("site/photos/oven.jpg"), refused, run("get", "../../etc", "--out", "a.jpg", "--credits", "C.md"), [kind, os.path.exists("b.jpg"), os.path.exists("CREDITS.md")]]))`);
  assert.equal(first[0], 0);
  assert.match(first[1], /^site\/photos\/oven\.jpg: .*asks for the name of the photographer[\s\S]*stays under the same license[\s\S]*trademarked/s);
  assert.equal(again, true, "the ending says what the file is");
  assert.equal((credits as string).match(/`photos\/oven\.jpg`/g)?.length, 1);
  assert.match(credits, /^# Credits\n\n\| File [\s\S]*\| `photos\/other\.jpg` \| Oven 1 \| Ana \/ Silva \| \[CC BY-SA 4\.0\]\(https:\/\/creativecommons\.org\/1\) \| \[Original\]\(https:\/\/commons\/1\) \|[\s\S]*Thanks to everybody\.\n$/);
  assert.deepEqual([refused[0], unknown[0]], [1, 1]);
  assert.match(refused[2], /its license does not allow it/);
  assert.match(unknown[2], /is no picture that `find` printed/);
  assert.deepEqual([kind[0][0], kind[1], kind[2]], [1, false, false], "a page in place of a picture is not kept");
});

test("a long page can be read in columns, and laid beside the picture it was built from", { skip }, (t) => {
  // A test installs nothing. The program does it by itself, the first time somebody uses it.
  if (!python(`sys.path.insert(0, os.path.join(p.HOME, f"python{sys.version_info[0]}.{sys.version_info[1]}")); print(json.dumps(importlib.util.find_spec("PIL") is not None))`)) return t.skip("Pillow is not there yet");
  const [sizes, seen, uneven, wrong] = python(`
p.need("pillow")
from PIL import Image
page = Image.new("RGB", (400, 1600), "white")
page.paste("red", (0, 1500, 400, 1600))
page.save("idea.png"); Image.new("RGB", (800, 3200), "blue").save("page.png"); Image.new("RGB", (400, 400), "blue").save("short.png")
size = lambda f: Image.open(f).size
made = [run("columns", "idea.png", "--out", "a/columns.jpg", "--many", "4"), run("fit", "page.png", "--width", "400", "--out", "small.webp"), run("fit", "idea.png", "--width", "9000", "--out", "same.jpg"), run("beside", "idea.png", "page.png", "--out", "beside.png")]
last = Image.open("a/columns.jpg").convert("RGB").getpixel((4 * 424 - 224, 400))
both = Image.open("beside-1.png")
print(json.dumps([[m[0] for m in made] + [size("a/columns.jpg"), size("small.webp"), size("same.jpg"), both.size], [last[0] > 200 and last[1] < 60, both.getpixel((10, 10)), both.getpixel((1900, 10)), sorted(x for x in os.listdir() if x.startswith("beside"))], run("beside", "idea.png", "short.png", "--out", "x.png", "--part", "1")[1], [run("columns", "nothing.png", "--out", "x.jpg"), run("fit", "idea.png", "--width", "100", "--out", "x.gif")]]))`);
  assert.deepEqual(sizes, [0, 0, 0, 0, [1672, 440], [400, 1600], [400, 1600], [1944, 1280]]);
  assert.deepEqual(seen, [true, [255, 255, 255], [0, 0, 255], ["beside-1.png", "beside-2.png", "beside-3.png"]]);
  assert.match(uneven, /look: one is 3840 high and the other one 960/);
  assert.deepEqual(wrong.map((x: [number]) => x[0]), [1, 1]);
  assert.match(wrong[1][2], /has to end in \.jpg, \.webp or \.png/);
});
