import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GAME_RESULT } from "../src/anthropic/game.ts";
import { renderInstructions } from "../src/anthropic/prompt.ts";
import type { SessionSpend } from "../src/budget/ledger.ts";
import { createBuild, doneMeans } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import type { Work } from "../src/config/schema.ts";
import type { Output } from "../src/handin.ts";
import { paths } from "../src/paths.ts";
import { checklistOf, isSeen, keepOutput, looksOf, markSeen, readEnding, readMade, RESULT_KINDS, whatIsIt } from "../src/results.ts";
import { fakeClient } from "./fake-client.ts";
import { copyWorkspace, ROOT, tempDir } from "./helpers.ts";

const out = (...names: string[]): Output[] => names.map((name, i) => ({ id: `file_${i}`, name, size: 100 + i, at: "2027-01-01T00:00:00Z" }));
const names = (files: Array<Output | null>) => files.map((f) => f?.name ?? null);

test("the names of the files say what was made when the manager did not", () => {
  const kind = (files: string[], work: Work = "software") => whatIsIt(out(...files), null, work).kind;
  assert.equal(kind(["screen-home-computer.png", "style-a-phone.png", "session-report.md"]), "website");
  assert.equal(kind(["style-a-phone.png", "style-b-phone.png"]), "design");
  assert.equal(kind(["script-porto.json", "script-porto.md"], "anything"), "scripts");
  assert.equal(kind(["script-porto.json", "porto.mp4", "post-porto.json", "still.png"], "anything"), "video", "the video is more than the script it was made from");
  assert.equal(kind(["niches.md", "chart.png"], "anything"), "text");
  assert.equal(kind(["poster.png"], "anything"), "pictures");
  assert.equal(kind(["prices.xlsx"], "anything"), "files");
  assert.equal(kind(["session-report.md", "session-report.json", "EXP-0004.json", "curve.png"], "research"), "report");
  assert.equal(kind(["curve.png"], "research"), null);
  assert.equal(kind(["session-report.md", "media-use.json", "result.json"]), "report", "the brief is all there is to read");
  assert.equal(kind([]), null);
});

test("what the manager says comes first, as long as there is something to show for it", () => {
  const files = out("tiles-computer.png", "tiles-phone.png", "poster-computer.png", "poster-phone.png", "notes.md", "session-report.md");
  const design = whatIsIt(files, { kind: "design", note: "I would take Tiles.\x1b[2J", choices: [{ name: "Tiles", files: ["tiles-computer.png", "/mnt/session/outputs/tiles-phone.png"] }, { name: "Poster", files: ["poster-computer.png"] }, { name: "Gone", files: ["gone.png"] }] }, "software");
  assert.equal(design.kind, "design");
  assert.doesNotMatch(design.note!, /\x1b/);
  assert.deepEqual(design.designs.map((d) => [d.name, ...d.looks.flatMap((l) => names([l.wide, l.tall]))]), [["Tiles", "tiles-computer.png", "tiles-phone.png"], ["Poster", "poster-computer.png", null]]);

  const site = whatIsIt(files, { kind: "website", note: "Done.", files: ["poster-computer.png"] }, "software");
  assert.deepEqual([site.kind, names(site.looks.map((l) => l.wide))], ["website", ["poster-computer.png"]], "only what it named is shown");

  assert.equal(whatIsIt(files, { kind: "video", files: ["porto.mp4"] }, "software").kind, "text", "there is no video");
  assert.equal(whatIsIt(files, { kind: "a poem" }, "software").kind, "text");
  assert.equal(whatIsIt(files, { kind: "text", note: 7, files: "notes.md", choices: null }, "software").note, null, "a note that cannot be read does not spoil the rest");
  assert.equal(whatIsIt(out("a.svg"), { kind: "pictures", files: ["a.svg"] }, "anything").kind, "files", "a browser could run something in an SVG");
});

test("a design without names is called after its files, and the same screen at two widths is one", () => {
  const { designs } = whatIsIt(out("style-a-computer.png", "style-a-phone.png", "style-b-phone.png"), null, "software");
  assert.deepEqual(designs.map((d) => [d.name, ...names([d.looks[0]!.wide, d.looks[0]!.tall])]), [["Design A", "style-a-computer.png", "style-a-phone.png"], ["Design B", null, "style-b-phone.png"]]);
  assert.deepEqual(looksOf(out("screen-home-computer.png", "screen-home-phone.png", "screen-order_form.png")).map((l) => [l.name, l.wide?.name ?? null, l.tall?.name ?? null]), [["Home", "screen-home-computer.png", "screen-home-phone.png"], ["Order form", "screen-order_form.png", null]]);
});

test("the managers are told about the same kinds, and research is told nothing", () => {
  const rules = readFileSync(join(ROOT, "prompts/shared-result.md"), "utf8");
  assert.deepEqual([...rules.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]).filter((k) => k !== "kind"), RESULT_KINDS.filter((k) => k !== GAME_RESULT), "only teams for games hear of theirs, in `game.ts`");
  const p = paths(copyWorkspace({ harness: false }));
  createBuild(p, { name: "bakery", goal: "A small website for a bakery." });
  const told = (name: string) => renderInstructions(join(ROOT, "prompts"), loadProject(p, name).config, "manager", { attachmentPath: null, resultsMountPath: null });
  assert.match(told("bakery"), /# What the owner sees first[\s\S]*result\.json[\s\S]*# Publishing/);
  assert.doesNotMatch(told("video-upscaling"), /result\.json/);
});

test("a session says how it ended with its last few events", async () => {
  const end = async (...events: object[]) => {
    const f = fakeClient();
    for (let i = 0; i < 70; i++) f.history.push({ id: `old${i}`, type: "agent.message", content: [{ type: "text", text: `Step ${i}` }], processed_at: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString() });
    events.forEach((e, i) => f.history.push({ id: `e${i}`, processed_at: new Date(Date.UTC(2027, 0, 1, 3, i)).toISOString(), ...e }));
    return readEnding(f.client, "sesn_1");
  };
  const say = { type: "agent.message", content: [{ type: "text", text: "The bakery site is finished.\n\nThe menu and the form work. Two photos are still drawings." }] };
  const idle = (type: string) => ({ type: "session.status_idle", stop_reason: { type } });
  assert.deepEqual(await end(say, idle("end_turn")), { early: null, at: "2027-01-01T03:01:00.000Z", said: "The bakery site is finished. The menu and the form work. Two photos are still drawings." });
  assert.equal((await end(say, idle("budget_reached"))).early, "cap");
  assert.equal((await end(say, { type: "user.interrupt" }, idle("end_turn"))).early, "owner");
  assert.equal((await end(say, { type: "session.status_terminated" })).early, "platform");
});

test("the note is read from the outputs, and a copy of a file is loaded once", async () => {
  const p = paths(tempDir());
  const f = fakeClient();
  const file = (id: string, filename: string, content: string) => f.files.push({ id, filename, content, size_bytes: content.length, created_at: "2027-01-01T00:00:00Z", downloadable: true });
  file("r1", "result.json", '{"kind": "website", "note": "It works on phones."}');
  file("s1", "screen-home.png", "a picture");
  const { made, outputs } = await readMade(f.client, "sesn_1", "software");
  assert.deepEqual([made.kind, made.said, made.note, made.files], ["website", true, "It works on phones.", []]);
  const picture = outputs.find((x) => x.id === "s1")!;
  const [a, b] = await Promise.all([keepOutput(f.client, p, "bakery", "sesn_1", picture), keepOutput(f.client, p, "bakery", "sesn_1", picture)]);
  assert.equal(a, b);
  assert.match(a, /shown\/s1\.png$/);
  assert.equal(readFileSync(a, "utf8"), "a picture");
  f.files.length = 0;
  assert.equal(await keepOutput(f.client, p, "bakery", "sesn_1", picture), a);

  f.files.push({ id: "r2", filename: "result.json", content: "{not json", size_bytes: 9, created_at: "2027-01-02T00:00:00Z", downloadable: true });
  assert.deepEqual([(await readMade(f.client, "sesn_1", "software")).made.kind, (await readMade(f.client, "sesn_1", "software")).made.said], [null, false]);
});

test("a result is new until it was opened, and again when the session went on", () => {
  const p = paths(tempDir());
  const s = { id: "sesn_1", topic: "bakery", continued: [] as unknown[] } as unknown as SessionSpend;
  assert.equal(isSeen(p, s), false);
  markSeen(p, s);
  assert.equal(isSeen(p, s), true);
  assert.equal(isSeen(p, { ...s, continued: [{}] } as unknown as SessionSpend), false);
});

test("the checklist of a plan is counted", () => {
  const plan = "# Plan\n\n## Done means\n\n- [x] The **menu** is there\n- [X] It works on a phone\n- [ ] The form in `order.tsx` sends a mail\n\n## Later\n\n- [ ] Something else\n";
  assert.deepEqual(checklistOf(doneMeans(plan)), { done: 2, of: 3, open: ["The form in order.tsx sends a mail"] });
  assert.equal(checklistOf(null), null);
  assert.equal(checklistOf("Just words"), null);
});
