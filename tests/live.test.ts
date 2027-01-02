import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { approvalOf, createBuild } from "../src/builds.ts";
import { readLimits } from "../src/building.ts";
import { loadProject } from "../src/config/load.ts";
import { paths, projectStateDir, type Paths } from "../src/paths.ts";
import { provision } from "../src/anthropic/provision.ts";
import { raiseCap, stopSession, wrapUpRunning } from "../src/anthropic/sessions.ts";
import { Activity, describeStep, digest } from "../src/cli/live/activity.ts";
import { inShort, LiveScreen, parseUsd } from "../src/cli/live/app.ts";
import { inMenu, MENUS, PLACES, TYPED_ONLY, type Place } from "../src/cli/live/menu.ts";
import type { Key, Terminal } from "../src/cli/live/terminal.ts";
import { clean, clip, fold, markdown, width, wrap } from "../src/cli/live/text.ts";
import { latest, moneyLastsMs, renderHome } from "../src/cli/live/view.ts";
import { cmdDemo } from "../src/cli/commands.ts";
import { COMMANDS } from "../src/cli/main.ts";
import { capture, out, table, typed } from "../src/cli/ui.ts";
import { addFloor, changeAgent, readFloor } from "../src/floors.ts";
import { connectMedia, limitMedia, useMediaKey } from "../src/media/connection.ts";
import { chooseMediaPeople } from "../src/media/people.ts";
import { addRule, listRules } from "../src/rules.ts";
import { readState, writeState } from "../src/state.ts";
import { createTopic, setActiveTopic } from "../src/topics.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { fakeElevenLabs } from "./fake-elevenlabs.ts";
import { comeBack, fakeGoogle, KEY_FILE } from "./fake-google.ts";
import { copyWorkspace, writeSkill } from "./helpers.ts";

const MINE = { managed_by: "everloop", everloop_topic: "video-upscaling" };
const say = (text: string) => [{ type: "text", text }];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

class FakeTerminal implements Terminal {
  frame: string[] = [];
  isOpen = false;
  #onKey: (text: string | undefined, key: Key) => void = () => {};
  size = () => ({ columns: 100, rows: 45 });
  open(onKey: (text: string | undefined, key: Key) => void): void {
    this.isOpen = true;
    this.#onKey = onKey;
  }
  close(): void {
    this.isOpen = false;
  }
  draw(lines: string[]): void {
    this.frame = lines;
  }
  async pause(): Promise<void> {}

  get text(): string {
    return stripVTControlCharacters(this.frame.join("\n"));
  }
  press(name: string): void {
    this.#onKey(undefined, { name });
  }
  type(text: string): void {
    for (const ch of text) this.#onKey(ch, { sequence: ch });
  }
  /** Where the cursor is. */
  get selected(): string {
    return this.text.split("\n").find((l) => l.startsWith(" ❯ "))?.slice(3) ?? "";
  }
  /** Move down to an entry and press Enter. */
  async choose(label: string): Promise<void> {
    await sleep(10); // the previous action finishes
    for (let i = 0; i < 40 && !this.selected.startsWith(label); i++) this.press("down");
    assert.ok(this.selected.startsWith(label), `no entry "${label}" in:\n${this.text}`);
    this.press("return");
  }
  async sees(pattern: RegExp): Promise<void> {
    for (let i = 0; i < 500; i++) { // the screen refreshes every 3 seconds
      await sleep(10); // also lets the previous action finish
      if (pattern.test(this.text)) return;
    }
    assert.match(this.text, pattern);
  }
}

/** The live screen on a provisioned topic, with one session that is running or has stopped. */
async function screen(t: TestContext, status: "running" | "idle", prepare: (p: Paths, f: ReturnType<typeof fakeClient>) => Promise<void> = async () => {}, fetcher?: typeof fetch) {
  const p = paths(copyWorkspace({ harness: false }));
  // A place where it is not just past midnight: the session of half an hour ago has to count for today.
  const { lab } = p;
  const hour = new Date().getUTCHours();
  writeFileSync(lab, readFileSync(lab, "utf8").replace(/^  timezone: .*$/m, `  timezone: ${hour >= 1 && hour < 23 ? "UTC" : "Asia/Tokyo"}`));
  const f = fakeClient();
  await prepare(p, f);
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  const session = fakeSession({ id: "sesn_1", metadata: MINE, status, created_at: ago(30), budget: { max_list_cost: { amount: "600" } }, usage: { list_cost: { amount: "300" }, active_seconds: 1800 } });
  f.sessions.push(session);
  f.threads.push(
    { id: "t0", parent_thread_id: null, agent: { name: "everloop-video-upscaling-manager" }, status: "idle", created_at: ago(30), updated_at: ago(1), usage: { active_seconds: 240, list_cost: { amount: "120" } } },
    { id: "t1", parent_thread_id: "t0", agent: { name: "everloop-video-upscaling-developer" }, status: status === "running" ? "running" : "idle", created_at: ago(25), updated_at: ago(1), usage: { active_seconds: 1500, list_cost: { amount: "180" } } },
  );
  f.history.push(
    { id: "a", type: "session.status_running", processed_at: ago(30) },
    { id: "b", type: "session.thread_created", session_thread_id: "t1", agent_name: "everloop-video-upscaling-developer", processed_at: ago(25) },
    { id: "c", type: "agent.message", content: say("EXP-0004 looks \x1b[2Jpromising."), processed_at: ago(5) },
    ...(status === "idle" ? [{ id: "d", type: "session.status_idle", stop_reason: { type: "budget_reached" }, processed_at: ago(1) }] : []),
  );
  f.threadEvents.set("t1", [{ id: "s1", type: "agent.tool_use", name: "write", input: { file_path: "/mnt/memory/x/notes/probe.md" }, evaluated_permission: "allow", processed_at: ago(2) }]);
  f.calls.length = 0;
  const terminal = new FakeTerminal();
  const commands: string[][] = [];
  /** What a command prints and returns. */
  const answers: Record<string, [string, number]> = {};
  /** What a command changes on disk. */
  const effects: Record<string, () => void> = {};
  const command = async (argv: string[]) => {
    commands.push(argv);
    effects[argv.join(" ")]?.();
    const [text, code] = answers[argv[0]!] ?? [`printed by ${argv[0]}`, 0];
    out(text);
    return code;
  };
  const opened: string[] = [];
  const app = new LiveScreen({ client: f.client, paths: p, terminal, command, openPath: (path) => opened.push(path), fetcher });
  const over = app.run();
  t.after(async () => {
    app.close();
    await over;
    assert.equal(terminal.isOpen, false, "the terminal is given back");
  });
  await terminal.sees(/Developer/);
  await terminal.sees(status === "running" ? /Message the team/ : /Start something/);
  return { f, p, session, terminal, commands, answers, effects, opened, app, over };
}

test("every command is in the menus", async (t) => {
  assert.deepEqual(Object.keys(COMMANDS).filter((name) => !(name in PLACES)), TYPED_ONLY);
  const screens = { running: await screen(t, "running"), idle: await screen(t, "idle") };
  const seen: Record<string, string> = {};
  /** Open a menu and the ones in it, and come back. */
  const visit = async (terminal: FakeTerminal, path: string[]) => {
    const key = path.join(" › ");
    seen[key] = `${seen[key] ?? ""}${terminal.text}\n`;
    const inside = terminal.text.split("\n").map((l) => l.replace(/^ ❯? */, "").trimEnd().split(/ {2,}/)[0]);
    for (const menu of Object.values(MENUS).filter((m) => !path.includes(m) && inside.some((l) => l === m))) {
      await terminal.choose(menu);
      await visit(terminal, [...path, menu]);
      terminal.press("escape");
      assert.match(terminal.selected, new RegExp(`^${menu}`), "back where it was");
    }
  };
  for (const { terminal } of Object.values(screens)) await visit(terminal, []);
  writeState(screens.idle.p, "video-upscaling", { ...readState(screens.idle.p, "video-upscaling"), paused: true });
  await visit(screens.idle.terminal, []);
  // Each agent has its own menu.
  const { terminal: agent } = await screen(t, "idle");
  for (const step of [MENUS.settings, "Floors", "Research", "Its team", "Researcher"]) await agent.choose(step);
  await agent.sees(/Thinking/);
  seen[PLACES.skills.menu] = agent.text;

  // What can be done with one build is in the menu of that build.
  const { terminal: build } = await screen(t, "idle", plannedBuild);
  await build.choose(MENUS.builds);
  await build.choose("bakery-site");
  await build.sees(/One page that shows/);
  seen[MENUS.builds] += build.text;

  assert.deepEqual(Object.values(MENUS).filter((m) => !Object.keys(seen).some((key) => key.endsWith(m))), [], "every menu can be opened");
  const places: Record<string, Place> = PLACES;
  for (const [command, { menu = "", label }] of Object.entries(places)) assert.match(seen[menu] ?? "", new RegExp(`^ [ ❯] ${label}( |$)`, "m"), `${command}: "${label}" is not in ${menu || "the first menu"}`);
  for (const { terminal } of Object.values(screens)) {
    const entries = terminal.text.slice(terminal.text.indexOf("───\n")).split("\n").filter((l) => /^ [ ❯] \S/.test(l));
    assert.ok(entries.length <= 7, `the first menu stays short:\n${entries.join("\n")}`);
  }
});

test("only the entry under the cursor is explained, in full, and the list does not move", () => {
  const home = { topic: "x", title: "X", timeZone: "UTC", targetMinutes: 90, session: null, budget: null, attention: null, loading: false };
  const items = [
    { label: "Read", about: "The brief, the updates, the full log and the team's notes of the session." },
    { label: "Close", about: "Ends it." },
    { label: "Tuesday", hint: "a fact beside it that is too long for a telephone" },
  ];
  const draw = (cursor: number, columns = 40, rows = 24) => renderHome(home, { kind: "list", items, cursor, keys: "Enter choose" }, null, { columns, rows }).map(stripVTControlCharacters);
  const text = (lines: string[]) => lines.join(" ").replace(/\s+/g, " ");
  assert.match(text(draw(0)), /The brief, the updates, the full log and the team's notes of the session\. Enter choose$/);
  assert.doesNotMatch(text(draw(0)), /Ends it/);
  assert.match(text(draw(1)), /Ends it\. Enter choose$/);
  assert.match(text(draw(2)), /a fact beside it that is…? .*a fact beside it that is too long for a telephone Enter choose$/);
  const top = (cursor: number) => draw(cursor).findIndex((l) => /Read/.test(l));
  assert.deepEqual([top(1), top(2)], [top(0), top(0)]);
  for (const rows of [4, 6, 8, 10]) assert.ok(draw(1, 40, rows).length === rows && draw(1, 40, rows).some((l) => l.startsWith(" ❯ Close")), `${rows} rows:\n${draw(1, 40, rows).join("\n")}`);
});

test("the live screen shows time, cost, pace and what each agent is doing", async (t) => {
  const { terminal } = await screen(t, "running");
  await terminal.sees(/Developer +working +25 min +\$1\.80 +writes notes\/probe\.md/);
  assert.match(terminal.text, /● running/);
  assert.match(terminal.text, /Time +(29|30) min +the team aims for about 90 min/);
  assert.match(terminal.text, /Cost +\$3\.00 of \$6\.00 .*the money lasts (29|30) min more/);
  assert.match(terminal.text, /Manager +waiting +4 min +\$1\.20 +for Developer/);
  assert.match(terminal.text, /[AP]M +Manager\n +EXP-0004 looks promising\./, "control codes from agents never reach the terminal");
  assert.doesNotMatch(terminal.text, /Start something/);
});

test("updates are listed with their headline and open in full", async (t) => {
  const report = "**Skipping unchanged areas saved no work**\n\nReal video changes almost everywhere.\n\n| Clip | Saved |\n|---|---|\n| a | 0% |";
  const { f, terminal } = await screen(t, "running", async (_, f) => {
    f.history.push({ id: "r", type: "agent.thread_message_received", from_session_thread_id: "t1", from_agent_name: "everloop-video-upscaling-developer", content: say(report), processed_at: ago(3) });
  });
  await terminal.sees(/Developer to Manager\n +Skipping unchanged areas saved no work\n +Real video changes almost everywhere\./);
  await terminal.choose("Read");
  await terminal.sees(/^ Read · video-upscaling/m);
  await terminal.choose("Updates");
  await terminal.sees(/❯ .*Developer to Manager +Skipping unchanged areas saved no work/);
  assert.match(terminal.text, /Manager +EXP-0004 looks promising\./);

  f.history.push({ id: "n", type: "agent.message", content: say("Newer."), processed_at: ago(2) });
  await terminal.sees(/Manager +Newer\./);
  assert.match(terminal.selected, /Developer to Manager/, "the cursor stays on its message when a new one arrives");
  terminal.press("return");
  await terminal.sees(/Clip +Saved\s+a +0%/);
  terminal.press("escape");
  await terminal.sees(/❯ .*Developer to Manager/);
  terminal.press("escape");
  await terminal.sees(/❯ Updates/);
});

test("raising the cap asks for the amount and a yes", async (t) => {
  const { f, terminal } = await screen(t, "running");
  await terminal.choose("Raise, stop or start another");
  await terminal.choose("Raise the cap");
  await terminal.sees(/Raise the cap of \$6\.00 by how much/);
  assert.match(terminal.selected, /^\$5 +to \$11\.00/);
  await terminal.choose("Another amount");
  await terminal.sees(/How many dollars/);
  terminal.type("99");
  terminal.press("return");
  await terminal.sees(/Please enter an amount between \$0\.50 and \$10/);
  terminal.press("backspace");
  terminal.press("backspace");
  terminal.type("3");
  terminal.press("return");
  await terminal.sees(/Tell the manager/);
  terminal.press("return");
  await terminal.sees(/up to \$9\.00 in total\?/);
  terminal.press("return"); // the cursor starts on No
  await terminal.sees(/Raise the cap +Now \$6\.00/);
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));

  await terminal.choose("Raise the cap");
  await terminal.sees(/by how much/);
  terminal.press("return");
  await terminal.sees(/Tell the manager/);
  terminal.press("return");
  await terminal.sees(/up to \$11\.00 in total\? This goes over today's limit of \$10: \$3\.00 is\s+spent\s+already/);
  await terminal.choose("Yes, raise it, over today's limit");
  await terminal.sees(/cap is now \$11\.00/);
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_1")!.params.budget.max_list_cost.amount, "1100");
  assert.ok(!f.ops().includes("events.send sesn_1"), "without a note the manager is not woken");
});

test("messages, stopping and leaving a question with Esc", async (t) => {
  const { f, terminal } = await screen(t, "running");
  await terminal.choose("Raise, stop or start another");
  await terminal.choose("Stop the session");
  await terminal.sees(/Stop the whole team now/);
  terminal.press("escape");
  await terminal.sees(/❯ Stop the session/);
  terminal.press("escape");
  await terminal.sees(/Message the team/);
  assert.equal(f.ops().filter((op) => op.startsWith("events.send")).length, 0);

  await terminal.choose("Message the team");
  terminal.type("Skip the GPU question");
  terminal.press("return");
  await terminal.sees(/When should it be read/);
  await terminal.choose("Now");
  await terminal.sees(/interrupted to read it/);
  assert.deepEqual(f.calls.find((c) => c.op === "events.send sesn_1")!.params.events.map((e: any) => e.type), ["user.interrupt", "user.message"]);
});

test("closing the screen waits for a change that is being sent", async (t) => {
  const { f, terminal, app, over } = await screen(t, "running");
  const sessions = (f.client as any).beta.sessions;
  const update = sessions.update;
  sessions.update = async (...args: unknown[]) => (await sleep(100), update(...args));
  await terminal.choose("Raise, stop or start another");
  await terminal.choose("Wrap up");
  await terminal.sees(/finish now/);
  await terminal.choose("Yes, wrap up");
  await terminal.sees(/Asking the team to finish/);
  app.close();
  await over;
  assert.deepEqual(f.ops().filter((op) => /sesn_1$/.test(op) && /update|send/.test(op)), ["sessions.update sesn_1", "events.send sesn_1"]);
});

test("with no session running the screen shows how the last one ended and can start or continue", async (t) => {
  const { f, terminal } = await screen(t, "idle");
  await terminal.sees(/30 min of work|29 min of work/);
  assert.match(terminal.text, /○ not running/);
  assert.match(terminal.text, /cut off at its spending cap/);
  assert.doesNotMatch(terminal.text, /Wrap up/);

  await terminal.choose("Start something");
  assert.match(terminal.text, /❯ Build something/);
  await terminal.choose("Research your topic");
  await terminal.sees(/Left today: \$7\.00/);
  assert.match(terminal.selected, /^\$7 +all that is left/);
  assert.match(terminal.text, /\$10 +goes over today's limit/);
  terminal.press("return");
  await terminal.sees(/focus on/);
  terminal.type("Noisy footage");
  terminal.press("return");
  await terminal.sees(/may spend up to \$7\.00\?/);
  await terminal.choose("Yes, start it");
  await terminal.sees(/Started\./);
  const created = f.calls.find((c) => c.op === "sessions.create")!.params;
  assert.equal(created.budget.max_list_cost.amount, "700");
  assert.match(JSON.stringify(created), /Noisy footage/);

  await terminal.choose("Continue a session");
  await terminal.sees(/What should the session of .* do\?/);
  await terminal.choose("Finish up");
  await terminal.sees(/up to \$2\.00 more\?/);
  await terminal.choose("Yes, continue it");
  await terminal.sees(/running again/);
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_1")!.params.budget.max_list_cost.amount, "500");
});

test("whoever continues a session is told what changed since, and can start a new one with it instead", async (t) => {
  const { f, p, session, terminal } = await screen(t, "idle");
  session.agent = f.snapshot("agent_manager");
  changeAgent(p, "research", "developer", { count: 3, model: "claude-sonnet-5-6" });
  addRule(p, "researcher", "Only papers from the last two years");
  await terminal.choose("Continue a session");
  await terminal.sees(/keeps the team it started with\. Changed since then, and not used if you continue it:/);
  assert.match(terminal.text, /- Developer: Sonnet 5\.6 instead of Opus 5\.6; 3 at once instead of 1\n +- Your rules for researchers\n/);
  assert.match(terminal.selected, /^Start a new session with the changes/);
  await terminal.choose("Continue without them");
  await terminal.sees(/What should the session of .* do\?/);
  terminal.press("escape");

  // A new one gets the changes: the team is updated when it starts, without a question.
  await terminal.choose("Continue a session");
  await terminal.sees(/keeps the team it started with/);
  await terminal.choose("Start a new session with the changes");
  await terminal.sees(/How much may this session spend at most/);
  assert.ok(!f.ops().some((op) => /sessions\.(create|update)|agents\./.test(op)), "nothing was started, raised or updated");
});

test("an earlier session can go on after exploring", async (t) => {
  const { f, terminal, commands } = await screen(t, "idle", async (p, f) => {
    await provision({ client: f.client, paths: p, project: loadProject(p, "exploration") });
    const at = (id: string, topic: string, days: number, cents: string) => fakeSession({ id, metadata: { managed_by: "everloop", everloop_topic: topic }, created_at: ago(days * 24 * 60), usage: { list_cost: { amount: cents } } });
    f.sessions.push(at("sesn_explore", "exploration", 0.005, "200"), at("sesn_old", "video-upscaling", 3, "450"), at("sesn_expired", "video-upscaling", 8, "777"));
  });
  await terminal.sees(/Last session \(exploration\)/);
  assert.match(terminal.text, /EverLoop · video-upscaling/, "exploring does not change the topic");
  await terminal.choose("Continue a session");
  await terminal.sees(/Which session should go on/);
  const list = terminal.text.split("\n").filter((l) => / · \$/.test(l) && !/of work/.test(l));
  assert.equal(list.length, 3, list.join("\n"));
  assert.match(list[0]!, /exploration · \$2\.00/);
  assert.match(list[1]!, /video-upscaling · \$3\.00/);
  assert.match(list[2]!, /video-upscaling · \$4\.50/);
  terminal.press("up"); // the last one
  terminal.press("return");
  await terminal.sees(/What should the session of/);
  await terminal.choose("Finish up");
  await terminal.sees(/up to \$2\.00 more\?/);
  await terminal.choose("Yes, continue it");
  await terminal.sees(/running again/);
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_old")!.params.budget.max_list_cost.amount, "650");
  assert.deepEqual(commands, [], "the topic did not have to change");
});

test("continuing a session of another topic switches to it first", async (t) => {
  const { f, p, terminal, commands, effects } = await screen(t, "idle", async (p, f) => {
    createTopic(p, { name: "battery-life", title: "Battery life", objective: "Find what drains batteries", research_question: "What drains them?" });
    setActiveTopic(p, "video-upscaling");
    await provision({ client: f.client, paths: p, project: loadProject(p, "battery-life") });
    writeState(p, "battery-life", { ...readState(p, "battery-life"), paused: true });
    f.sessions.push(fakeSession({ id: "sesn_battery", metadata: { managed_by: "everloop", everloop_topic: "battery-life" }, created_at: ago(24 * 60) }));
  });
  effects["topic switch battery-life --yes"] = () => {
    setActiveTopic(p, "battery-life");
    writeState(p, "battery-life", { ...readState(p, "battery-life"), paused: false });
  };
  await terminal.choose("Continue a session");
  await terminal.sees(/Which session should go on/);
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/belongs to battery-life\. Switch to that topic/);
  await terminal.choose("Yes, switch");
  await terminal.sees(/What should the session of/);
  await terminal.choose("Finish up");
  await terminal.sees(/up to \$2\.00 more\?/);
  await terminal.choose("Yes, continue it");
  await terminal.sees(/running again/);
  assert.deepEqual(commands, [["topic", "switch", "battery-life", "--yes"]]);
  assert.ok(f.ops().includes("sessions.update sesn_battery"));
});

test("exploring starts beside the other kinds of work, also when it was paused", async (t) => {
  const { f, p, terminal, commands, effects } = await screen(t, "idle", async (p, f) => {
    await provision({ client: f.client, paths: p, project: loadProject(p, "exploration") });
    writeState(p, "exploration", { ...readState(p, "exploration"), paused: true });
  });
  effects["resume exploration"] = () => writeState(p, "exploration", { ...readState(p, "exploration"), paused: false });
  await terminal.choose("Start something");
  await terminal.choose("Explore new ideas");
  await terminal.sees(/How much may this session spend/);
  await terminal.choose("$2");
  await terminal.sees(/area you are curious about/);
  terminal.type("Games");
  terminal.press("return");
  await terminal.sees(/session on exploration that may spend up to \$2\.00/);
  await terminal.choose("Yes, start it");
  await terminal.sees(/Started\./);
  assert.deepEqual(commands, [["resume", "exploration"]]);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "sessions.create")!.params), /Look in this area: Games/);
});

test("ideas are read in full while moving through the list", async (t) => {
  const idea = (id: string, score: number, title: string) => ({
    id, slug: id.toLowerCase(), title, score, objective: `Goal of ${id}: ${"many words ".repeat(30)}`, research_question: "Does it work at all?", why: `Because of \x1b[2J${id}. ${"Truly. ".repeat(200)}`,
    first_experiment: "Try it on ten files.", risks: `It may fail. ${"Really. ".repeat(200)}The very end.`, needs_gpu: false, estimated_sessions: 4, proposed_at: "2026-12-22", sources: [{ title: "Paper", url: "https://example.org/a" }],
  });
  const { terminal, commands } = await screen(t, "idle", async (p, f) => {
    await provision({ client: f.client, paths: p, project: loadProject(p, "exploration") });
    const ideas = [idea("IDEA-001", 6, "Second best"), idea("IDEA-002", 8, "Best of all"), idea("IDEA-003", 11, "Impossible score")];
    f.memories.set("/ideas/shortlist.json", { id: "mem_ideas", path: "/ideas/shortlist.json", content: JSON.stringify({ ideas }) });
  });
  await terminal.choose("Research");
  await terminal.choose("Ideas found so far");
  await terminal.sees(/^ Best of all\n IDEA-002 · 8 of 10 · about 4 sessions/);
  assert.match(terminal.text, /Why +Because of IDEA-002\./);
  assert.match(terminal.selected, /^8\.0 Best of all/);
  assert.match(terminal.text, /cannot be read: entry 3: score/, "an idea that is left out is not left out silently");
  assert.doesNotMatch(terminal.text, /The very end/);
  terminal.type(" ");
  assert.match(terminal.text, /The very end\.\n Sources +Paper: https:\/\/example\.org\/a/, "Space shows the rest");
  terminal.press("down");
  assert.match(terminal.text, /^ Second best\n IDEA-001/, "the next idea starts at its top");
  assert.match(terminal.selected, /^6\.0 Second best/);
  terminal.press("return");
  await terminal.sees(/^ Second best[^]*IDEA-001: Second best/);
  await terminal.choose("Make it a topic");
  await terminal.sees(/is created\. Switch to it now/);
  assert.deepEqual(commands, [["topic", "new", "--from", "IDEA-001"]]);
});

test("the owner marks ideas, and the next exploration reads it", async (t) => {
  const idea = (id: string, score: number, title: string) => ({
    id, slug: id.toLowerCase(), title, score, builds_on: `A paper on ${title}`, objective: "Something that can be measured", research_question: "Does it work at all?", why: "Because.",
    first_experiment: "Try it.", risks: "It may fail.", needs_gpu: false, estimated_sessions: 4, proposed_at: "2026-12-22", sources: [],
  });
  const { f, terminal } = await screen(t, "idle", async (p, f) => {
    await provision({ client: f.client, paths: p, project: loadProject(p, "exploration") });
    f.memories.set("/ideas/shortlist.json", { id: "mem_ideas", path: "/ideas/shortlist.json", content: JSON.stringify({ ideas: [idea("IDEA-001", 9, "Maps"), idea("IDEA-002", 8, "Sounds")] }) });
  });
  const saved = () => JSON.parse(f.memories.get("/ideas/feedback.json")!.content).feedback.map((m: any) => [m.id, m.verdict, m.note]);
  assert.deepEqual(saved(), [], "provisioning creates the file");
  await terminal.choose("Research");
  await terminal.choose("Ideas found so far");
  await terminal.sees(/Builds on +A paper on Maps/);
  terminal.press("return");
  await terminal.choose("Not for me");
  await terminal.sees(/What is wrong with it\?/);
  terminal.press("escape");
  await terminal.sees(/^ Maps[^]*❯ 9\.0 Maps/);
  assert.deepEqual(saved(), [], "Esc saves nothing");
  terminal.press("return");
  await terminal.choose("Not for me");
  await terminal.sees(/What is wrong with it\?/);
  terminal.type("Too dry");
  terminal.press("return");
  await terminal.sees(/Saved: not for me/);
  assert.match(terminal.text, /You said +not for me: Too dry/);
  assert.match(terminal.selected, /^- 9\.0 Maps/, "the list stays in place");
  await terminal.choose("· 8.0 Sounds");
  await terminal.choose("More like this");
  await terminal.sees(/What do you like about it\?/);
  terminal.press("return");
  await terminal.sees(/Saved: more like this/);
  assert.deepEqual(saved(), [["IDEA-001", "no", "Too dry"], ["IDEA-002", "more", undefined]]);
  terminal.press("escape");
  await terminal.choose("Ideas found so far");
  await terminal.sees(/^ Sounds[^]*\+ 8\.0 Sounds *\n +- 9\.0 Maps/);
  await terminal.choose("- 9.0 Maps");
  await terminal.choose("Remove my mark");
  await terminal.sees(/Your mark is removed/);
  assert.deepEqual(saved(), [["IDEA-002", "more", undefined]]);
});

const PLAN = `# Plan

## In short

One page that shows what the bakery sells.

## Done means

- [ ] A visitor can send the form
`;

/** A build whose team planned and then stopped. */
async function plannedBuild(p: Paths, f: ReturnType<typeof fakeClient>, repository?: string): Promise<void> {
  createBuild(p, { name: "bakery-site", goal: "A website for a small bakery, with a form to order cakes.", askFirst: true, repository });
  await provision({ client: f.client, paths: p, project: loadProject(p, "bakery-site") });
  f.memories.set("/plan.md", { id: "mem_plan", path: "/plan.md", content: PLAN });
  f.sessions.push(fakeSession({ id: "sesn_build", agent: { id: "agent_manager" }, metadata: { managed_by: "everloop", everloop_topic: "bakery-site" }, created_at: ago(5), budget: { max_list_cost: { amount: "300" } }, usage: { list_cost: { amount: "150" } } }));
}

test("a build is described in one go and made without asking, once the amount is confirmed", async (t) => {
  const { f, p, terminal, commands } = await screen(t, "idle");
  await terminal.choose("Builds");
  await terminal.sees(/2 The manager[\s\S]*Your part +None, until it is done/);
  await terminal.choose("Start a new build");
  await terminal.sees(/What should the team build/);
  terminal.type("A site");
  terminal.press("return");
  await terminal.sees(/Please say a little more/);
  terminal.type(" for a small bakery in Porto.");
  terminal.press("paste-start");
  terminal.press("return");
  terminal.type("It must work on phones.");
  terminal.press("paste-end");
  await terminal.sees(/ > A site for a small bakery in Porto\. *\n +It must work on phones\./);
  terminal.press("return");
  await terminal.sees(/Files for the team[\s\S]*Nothing confidential/);
  terminal.type("/no/such/folder");
  terminal.press("return");
  await terminal.sees(/There is nothing at \/no\/such\/folder/);
  for (let i = 0; i < 15; i++) terminal.press("backspace");
  terminal.press("return");
  await terminal.sees(/Where should the code go/);
  terminal.press("return");
  await terminal.sees(/How should the team work/);
  assert.match(terminal.selected, /^Show me three first screens/, "a team with a designer shows what it could look like first");
  await terminal.choose("From start to finish");
  await terminal.sees(/site-for-a-small-bakery is saved\. Start the team now/);
  const project = loadProject(p, "site-for-a-small-bakery");
  assert.equal(project.config.title, "Site for a small bakery");
  assert.equal(project.config.objective.trim(), "A site for a small bakery in Porto.\nIt must work on phones.", "a pasted prompt keeps its lines");
  assert.equal(approvalOf(project), "left");
  assert.ok(!f.ops().includes("sessions.create"), "saving is free");
  terminal.press("escape");
  await terminal.sees(/You can start the team at any time/);
  assert.match(terminal.text, /site-for-a-small-bakery +not started/);
  assert.ok(!f.ops().includes("agents.create"), "nobody is hired for it yet");

  await terminal.choose("site-for-a-small-bakery");
  await terminal.choose("Start the team");
  await terminal.sees(/How much may the whole job cost at most/);
  terminal.press("return");
  await terminal.sees(/Let the team make site-for-a-small-bakery from start to finish, for up to \$/);
  assert.match(terminal.selected, /^No/, "spending starts on No");
  assert.ok(!f.ops().includes("sessions.create"));
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/The manager has your job and is in charge/);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "sessions.create")!.params), /does not want to be asked/);
  assert.equal(f.ops().filter((op) => op === "agents.create").length, 5, "the team of the floor is there now, for this job and the next");
  assert.deepEqual(commands, []);
});

test("the owner's rules are read, added and removed in the live screen", async (t) => {
  const { p, terminal, opened } = await screen(t, "idle");
  await terminal.choose("Settings");
  await terminal.choose("Rules for the team");
  await terminal.sees(/Your rules for the manager[\s\S]*You have not set any/);
  for (const name of ["Manager", "Researcher", "Designer", "Developer", "Tester"]) assert.match(terminal.text, new RegExp(` ${name} +No rules of yours yet`));
  await terminal.choose("Developer");
  await terminal.choose("Add a rule");
  await terminal.sees(/What must developers always, or never, do/);
  terminal.type("Use PostgreSQL for data");
  terminal.press("return");
  await terminal.sees(/Added\. Every team gets it before its next session/);
  assert.match(terminal.text, /Your rules for developers[\s\S]*- Use PostgreSQL for data/);
  assert.deepEqual(listRules(p, "developer"), ["Use PostgreSQL for data"]);
  await terminal.choose("Edit the file");
  assert.deepEqual(opened, [join(p.rules, "developer.md")]);
  await terminal.choose("Remove a rule");
  await terminal.sees(/Which rule should go/);
  terminal.press("return");
  await terminal.sees(/Removed: Use PostgreSQL for data/);
  assert.deepEqual(listRules(p, "developer"), []);
});

test("a plan is read in full, and building starts only after a yes and an amount", async (t) => {
  const { f, p, terminal } = await screen(t, "idle", plannedBuild);
  await terminal.sees(/The plan for bakery-site is waiting for your answer/);
  assert.match(terminal.text, /EverLoop · video-upscaling/, "a build does not change the topic");
  await terminal.choose("Builds");
  await terminal.sees(/bakery-site +waiting for your answer/);
  await terminal.choose("bakery-site");
  await terminal.sees(/One page that shows what the bakery sells/);
  assert.match(terminal.text, /A visitor can send the form/);
  await terminal.choose("Approve the plan, and build it");
  await terminal.sees(/Anything to add/);
  terminal.type("Call it Pão Quente");
  terminal.press("return");
  await terminal.sees(/How much may building it cost/);
  terminal.press("return");
  await terminal.sees(/let the team build bakery-site for up to/);
  assert.match(terminal.selected, /^No/, "spending starts on No");
  assert.equal(approvalOf(loadProject(p, "bakery-site")), "needed");
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/The team is building/);
  assert.equal(approvalOf(loadProject(p, "bakery-site")), "given");
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_build")!.params), /I approve the plan[\s\S]*Pão Quente/);
  assert.ok(!f.ops().includes("sessions.create"));
});

test("with a service for pictures a new website begins with four ideas, and the yes names both amounts", async (t) => {
  const g = fakeGoogle();
  const { f, p, terminal } = await screen(t, "idle", undefined, g.fetcher as typeof fetch);
  const o = { client: f.client, paths: p, fetcher: g.fetcher as typeof fetch };
  await useMediaKey(o, "good-key");
  limitMedia(p, 25);
  await connectMedia(o);
  createBuild(p, { name: "bakery-site", goal: "A website for a small bakery in Porto", askFirst: true });
  await terminal.choose("Builds");
  await terminal.choose("bakery-site");
  await terminal.choose("Start the team");
  await terminal.sees(/How much may the ideas cost at most\?[\s\S]*picked one/);
  assert.match(terminal.selected, /^\$7 +all that is left/);
  terminal.press("return");
  await terminal.sees(/how much for pictures, from your credits at Google\?/);
  assert.match(terminal.selected, /^\$3/);
  assert.doesNotMatch(terminal.text, /Nothing +It works without/, "ideas cannot be drawn without it");
  terminal.press("return");
  await terminal.sees(/draw four ideas for bakery-site for up to \$7\.00[\s\S]*\$3[\s\S]*before you pick one/);
  assert.match(terminal.selected, /^No/, "spending starts on No");
  assert.ok(!f.ops().includes("sessions.create"));
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/The manager has your job/);
  assert.match(f.notes(readState(p, "bakery-site").memory_store_id!).get("/state/session-context.md")!.content, /up to \$3\.00 at Google/);
});

test("a new game begins with four looks, with or without money for pictures", async (t) => {
  const g = fakeGoogle();
  const { f, p, terminal } = await screen(t, "idle", undefined, g.fetcher as typeof fetch);
  const o = { client: f.client, paths: p, fetcher: g.fetcher as typeof fetch };
  await useMediaKey(o, "good-key");
  limitMedia(p, 25);
  await connectMedia(o);
  const arcade = addFloor(p, "Arcade", "games").id;
  createBuild(p, { name: "moth", floor: arcade, goal: "A small game about a moth", askFirst: true });
  await terminal.choose("Builds");
  await terminal.choose("moth");
  await terminal.choose("Start the team");
  await terminal.sees(/How much may the looks cost at most\?[\s\S]*picked one/);
  terminal.press("return");
  await terminal.sees(/how much for pictures and music, from your credits at Google\?/);
  assert.match(terminal.selected, /^\$3/);
  assert.match(terminal.text, /Nothing +It works without/, "looks can be drawn with code, too");
  terminal.press("return");
  await terminal.sees(/draw four looks for moth for up to \$7\.00[\s\S]*\$3/);
  assert.match(terminal.selected, /^No/, "spending starts on No");
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/The manager has your job/);
});

test("a plan that comes with first screens is approved by picking one", async (t) => {
  const { f, terminal } = await screen(t, "idle", async (p, f) => {
    await plannedBuild(p, f);
    const file = (filename: string, content = filename) => f.files.push({ id: `file_${filename}`, scope: "sesn_build", filename, content, size_bytes: content.length, created_at: ago(5), downloadable: true });
    for (const name of ["oven.png", "map.png"]) file(name);
    file("result.json", JSON.stringify({ kind: "design", choices: [{ name: "Oven", files: ["oven.png"] }, { name: "Map", files: ["map.png"] }] }));
  });
  await terminal.choose("Builds");
  await terminal.choose("bakery-site");
  await terminal.choose("Approve the plan, and build it");
  await terminal.sees(/Which one should the team build\?[\s\S]*Oven +oven\.png[\s\S]*Map +map\.png/);
  await terminal.choose("Map");
  await terminal.sees(/Anything to add/);
  terminal.press("return");
  await terminal.sees(/How much may building it cost/);
  terminal.press("return");
  await terminal.sees(/let the team build bakery-site[\s\S]*for up to/);
  assert.ok(!f.ops().some((op) => op.startsWith("events.send")));
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/The team is building/);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_build")!.params), /I choose the first screen \\"Map\\" \(`map\.png`\)/);
});

test("changes to a plan go back to the team, which plans again", async (t) => {
  const { f, p, terminal, opened } = await screen(t, "idle", plannedBuild);
  await terminal.choose("Builds");
  await terminal.choose("bakery-site");
  await terminal.sees(/One page that shows/);
  await terminal.choose("Add files for the team");
  await terminal.sees(/Nothing confidential/);
  assert.deepEqual(opened, [join(p.builds, "bakery-site", "files")]);
  assert.ok(existsSync(opened[0]!));
  await terminal.choose("Ask for changes to the plan");
  await terminal.sees(/What should change in the plan/);
  terminal.type("No form, only a phone number");
  terminal.press("return");
  await terminal.sees(/How much may that cost at most/);
  terminal.press("return");
  await terminal.sees(/Let the team change the plan for up to \$2\.00/);
  terminal.press("down");
  terminal.press("return");
  await terminal.sees(/The team is planning, for up to \$2\.00/);
  assert.match(JSON.stringify(f.calls.find((c) => c.op === "events.send sesn_build")!.params), /Build nothing yet: No form, only a phone number/);
  assert.equal(approvalOf(loadProject(p, "bakery-site")), "needed");
});

test("two teams work at once: the other one is named, and can be shown or joined by a third", async (t) => {
  const { f, terminal } = await screen(t, "running", async (p, f) => {
    f.sessions.push(fakeSession({ id: "sesn_explore", metadata: { managed_by: "everloop", everloop_topic: "exploration" }, status: "running", created_at: ago(40), budget: { max_list_cost: { amount: "250" } }, usage: { list_cost: { amount: "150" } } }));
    await provision({ client: f.client, paths: p, project: loadProject(p, "exploration") });
  });
  await terminal.sees(/EverLoop · video-upscaling · Research floor/);
  assert.match(terminal.text, /Also at work: exploration \(\$1\.50 of \$2\.50\)/);
  await terminal.choose("Raise, stop or start another");
  await terminal.choose("Raise the cap");
  await terminal.choose("$2");
  await terminal.sees(/Tell the manager/);
  terminal.press("return");
  await terminal.sees(/up to \$8\.00 in total\?/);
  assert.match(terminal.text.replace(/\s+/g, " "), /goes over today's limit of \$10: \$4\.50 is spent already, and other sessions at work may spend \$1\.00 more\./);
  terminal.press("escape");
  await terminal.choose("Start something");
  assert.doesNotMatch(terminal.text, /Research your topic|Explore new ideas/, "both have their team at work");
  assert.match(terminal.text, /Build something/);
  terminal.press("escape");
  await terminal.choose("Show the team on exploration");
  await terminal.sees(/EverLoop · exploration/);
  assert.match(terminal.text, /Also at work: video-upscaling/);
  assert.ok(!f.ops().includes("sessions.create"));
});

test("floors: add one, hire somebody with a model and its price, and see who is clocked in", async (t) => {
  const { p, f, terminal } = await screen(t, "running");
  await terminal.choose("Settings");
  await terminal.choose("Floors");
  await terminal.sees(/❯ Websites +clocked out/);
  assert.match(terminal.text, /Research +clocked in: video-upscaling · \$3\.00 this month/);
  await terminal.choose("Add a floor");
  await terminal.sees(/Which team should start there/);
  assert.doesNotMatch(terminal.text, /tests ideas with experiments/, "research has its floor already");
  await terminal.choose("Custom");
  await terminal.sees(/What is the new floor called/);
  terminal.type("Social media");
  terminal.press("return");
  await terminal.sees(/Social media is there/);
  await terminal.choose("Change this floor");
  await terminal.sees(/What should Social media be for\? It is a Custom floor now/);
  await terminal.choose("Production");
  await terminal.sees(/Script Writer, Generative Artist and Video Editor join/);
  await terminal.choose("Yes, change it");
  await terminal.sees(/Social media is a Production floor now/);
  await terminal.choose("Change this floor");
  await terminal.choose("Websites");
  await terminal.sees(/Script Writer, Generative Artist and Video Editor leave, and\s+Researcher, Designer, Developer and Tester join/);
  await terminal.choose("Keep the Script Writer");
  await terminal.sees(/Generative Artist and Video Editor leave/);
  await terminal.choose("Yes, change it");
  await terminal.sees(/Social media is a Websites floor now/);
  assert.deepEqual(Object.keys(readFloor(p, "social-media").agents), ["researcher", "designer", "developer", "tester", "script-writer"]);
  await terminal.choose("Add an agent");
  await terminal.sees(/Who is needed/);
  await terminal.choose("Custom");
  terminal.type("Trend scout");
  terminal.press("return");
  await terminal.sees(/What does the Trend scout do/);
  terminal.type("Finds what people talk about this week, with a link for each");
  terminal.press("return");
  await terminal.sees(/What may it do/);
  await terminal.choose("Search the web");
  await terminal.sees(/Haiku 5\.5 +\$0\.10 read, \$0\.50 written/);
  await terminal.choose("Haiku 5.5");
  await terminal.sees(/How much should it think/);
  await terminal.choose("Low");
  await terminal.sees(/Trend scout works on Social media now/);
  const floor = readFloor(p, "social-media");
  assert.deepEqual([floor.agents["trend-scout"]!.model, floor.agents["trend-scout"]!.effort], ["claude-haiku-5-5", "low"]);
  await terminal.choose("Its team");
  await terminal.choose("Trend scout");
  await terminal.choose("Let it go");
  await terminal.choose("Yes, let it go");
  await terminal.sees(/Trend scout left/);
  terminal.press("escape");
  await terminal.choose("Remove this floor");
  await terminal.choose("Yes, remove it");
  await terminal.sees(/Social media is removed/);
  assert.ok(terminal.isOpen);
  assert.ok(!f.ops().some((op) => /create|update|send/.test(op)), "nothing of this reaches the account");
});

test("skills are turned on and off for one agent, in its own menu", async (t) => {
  const { p, f, terminal } = await screen(t, "idle", async ({ root }) => {
    writeSkill(root, "house-style", "Whenever you write a text that customers will read");
    writeSkill(root, "charts", "Whenever numbers become a picture", { "draw.py": "print(1)" });
  });
  await terminal.choose("Settings");
  assert.doesNotMatch(terminal.text, /Skills/, "there is one place for them");
  await terminal.choose("Floors");
  await terminal.choose("Research");
  await terminal.choose("Its team");
  await terminal.choose("Researcher");
  await terminal.choose("Skills");
  await terminal.sees(/Skills for Researcher/);
  await terminal.choose("House style");
  await terminal.sees(/House style is on for Researcher\. /);
  await terminal.sees(/House style +on/);
  assert.deepEqual(readFloor(p, "research").agents.researcher!.skills, ["house-style"]);
  await terminal.choose("House style");
  await terminal.sees(/House style is off for Researcher/);
  assert.equal(readFloor(p, "research").agents.researcher!.skills, undefined);
  await terminal.choose("Charts");
  await terminal.sees(/On for +Researcher \(Research\)[\s\S]*this agent cannot run any/);
  terminal.press("escape");
  await terminal.sees(/Skills +1 on/);
  assert.ok(!f.ops().some((op) => /create|update|send/.test(op)), "nothing of this reaches the account");
});

test("the daily limit is set in one place, asks before it goes up, and is named when it is reached", async (t) => {
  const { p, terminal } = await screen(t, "idle");
  const now = () => [readLimits(p).dailyUsd, readLimits(p).sessionUsd];
  assert.doesNotMatch(terminal.text, /daily limit reached/);
  await terminal.choose("Settings");
  assert.match(terminal.text, /Spending +\$10 a day/);
  await terminal.choose("Spending");
  await terminal.choose("Limits");
  await terminal.choose("For a day");
  await terminal.choose("$60");
  await terminal.sees(/Allow up to \$60 for a day, instead of \$10\?/);
  assert.match(terminal.selected, /^No/);
  assert.deepEqual(now(), [10, 10], "nothing changes before the yes");
  await terminal.choose("Yes, allow it");
  await terminal.sees(/Saved: \$60 for a day/);
  assert.deepEqual(now(), [60, 10]);
  // Less than one session may have: that follows. $3 were spent today.
  await terminal.choose("Limits");
  await terminal.choose("For a day");
  await terminal.choose("Another amount");
  terminal.type("3");
  terminal.press("return");
  await terminal.sees(/Saved: \$3 for a day, and at most as much for one session/);
  assert.deepEqual(now(), [3, 3]);
  await terminal.sees(/\$3\.00 of \$3\.00 +daily limit reached/);
});

test("while a build runs, the research menu stays with the topic, and the session's menu closes when it ends", async (t) => {
  const { f, p, terminal, commands } = await screen(t, "idle", plannedBuild);
  const build = f.sessions.find((s: any) => s.id === "sesn_build") as any;
  build.status = "running";
  await terminal.choose("Settings"); // an update reads everything again at once
  await terminal.choose("Tools");
  await terminal.choose("Copy everything to this computer");
  await terminal.sees(/printed by sync/);
  terminal.press("escape");
  terminal.press("escape");
  terminal.press("escape");
  await terminal.sees(/EverLoop · bakery-site/);
  await terminal.choose("Research");
  await terminal.sees(/^ Research · video-upscaling/m);
  await terminal.choose("Change the direction");
  await terminal.sees(/What should the next sessions focus on/);
  terminal.type("Noisy footage");
  terminal.press("return");
  await terminal.sees(/Saved\. It applies from the next session on/);
  assert.match(readFileSync(join(loadProject(p, "video-upscaling").dir, "direction.md"), "utf8"), /Noisy footage/);
  assert.ok(!existsSync(join(p.builds, "bakery-site", "direction.md")) || !/Noisy footage/.test(readFileSync(join(p.builds, "bakery-site", "direction.md"), "utf8")));
  terminal.press("down");
  assert.doesNotMatch(terminal.text, /Saved\. It applies/, "what was done is not shown longer than needed");
  terminal.press("escape");

  await terminal.choose("Raise, stop or start another");
  await terminal.sees(/Raise the cap +Now \$3\.00/);
  build.status = "idle";
  await terminal.sees(/The session is over/);
  await terminal.sees(/❯ Start something/);
  assert.deepEqual(commands, [["sync", "video-upscaling"]]);
});

test("commands open as pages, and their hints name the menus", async (t) => {
  const { terminal, commands, answers } = await screen(t, "idle");
  answers.costs = ["\x1b[1mSpending\x1b[22m so far\x1b[2J, next: everloop agents", 0];
  await terminal.choose("Settings");
  await terminal.choose("Spending");
  await terminal.choose("Sessions");
  await terminal.sees(/Spending so far, next: "Settings › Tools › Teams in your account"/);
  assert.deepEqual(commands, [["costs", "video-upscaling"]]);
  terminal.press("escape");
  await terminal.sees(/❯ Sessions/);
  terminal.press("escape");

  answers.pause = ["\x1b[31merror\x1b[39m that is not possible (run: everloop status)", 1];
  await terminal.choose("Automatic sessions");
  await terminal.choose("Pause this topic");
  await terminal.sees(/That is not possible \(choose "Settings › Tools › Overview of team and sessions"\)/);

  await terminal.choose("Turn them on");
  await terminal.sees(/switched off in building\/topics\/video-upscaling\/everloop\.yaml/);
  assert.ok(!commands.some((argv) => argv.includes("--apply")));
});

test("a new topic is created from one question, and switching is offered", async (t) => {
  const { terminal, commands } = await screen(t, "idle");
  await terminal.choose("Research");
  await terminal.choose("Create a topic");
  await terminal.sees(/find out/);
  terminal.type("What drains batteries");
  terminal.press("return");
  await terminal.sees(/what-drains-batteries is created\. Switch to it now/);
  await terminal.choose("No, go back");
  await terminal.sees(/You can switch to it at any time/);
  assert.deepEqual(commands, [["topic", "new", "what-drains-batteries", "--title", "What drains batteries", "--goal", "What drains batteries"]]);
});

test("a list longer than the screen follows the cursor", () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ label: `entry ${i + 1}` }));
  const home = { topic: "x", title: "X", timeZone: "UTC", targetMinutes: 90, session: null, budget: null, attention: null, loading: false };
  const frame = renderHome(home, { kind: "list", title: "Many", items, cursor: 24, keys: "Esc back", tall: true }, null, { columns: 60, rows: 14 }).map(stripVTControlCharacters);
  assert.equal(frame.length, 14);
  assert.ok(frame.some((l) => l.startsWith(" ❯ entry 25")), frame.join("\n"));
  assert.match(frame.at(-1)!, /Esc back {3}\(25 of 30\)/);
});

test("the cap of a running session: wrapping up lowers it, raising respects the ceilings", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  const project = loadProject(p, "video-upscaling");
  const s = fakeSession({ id: "sesn_1", metadata: MINE, status: "running", budget: { max_list_cost: { amount: "1000" } }, usage: { list_cost: { amount: "300" } } });
  f.sessions.push(s);
  const base = { client: f.client, paths: p, sessionId: "sesn_1" };

  assert.equal((await wrapUpRunning(base)).capUsd, 5);
  assert.match(f.calls.at(-1)!.params.events[0].content[0].text, /finished now\. The team has about \$2\.00 left, only to finish up/);
  s.usage = { list_cost: { amount: "950" } };
  f.calls.length = 0;
  assert.equal((await wrapUpRunning(base)).capUsd, 10, "never raises the cap");
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));

  // $3 spent, $7 still allowed: $1 more could take today to $11.
  s.usage = { list_cost: { amount: "300" } };
  const raise = (extra = {}) => raiseCap({ ...base, project, addUsd: 1, ...extra });
  await assert.rejects(raise(), /today's limit is/);
  assert.equal((await raise({ ignoreDaily: true })).capUsd, 11);
  await assert.rejects(raise({ ignoreDaily: true, addUsd: 11 }), /between \$0\.50/);

  await stopSession(f.client, "sesn_1");
  assert.deepEqual(f.calls.at(-1)!.params.events, [{ type: "user.interrupt" }]);
  s.status = "idle";
  await assert.rejects(raise({ ignoreDaily: true }), /already stopped/);
  await assert.rejects(wrapUpRunning(base), /already stopped/);
});

test("the working clock leaves out pauses, and events count once", () => {
  const a = new Activity();
  const at = (time: string) => `2026-12-22T${time}Z`;
  const events: any[] = [
    { id: "1", type: "session.status_running", processed_at: at("05:00:00") },
    { id: "2", type: "session.status_idle", stop_reason: { type: "budget_reached" }, processed_at: at("05:10:00") },
    { id: "3", type: "session.status_running", processed_at: at("06:00:00") },
    { id: "4", type: "user.message", content: say("Message from the owner: go on"), processed_at: at("06:00:01") },
    { id: "5", type: "user.message", content: say("queued"), processed_at: null },
  ];
  a.add(events);
  a.add(events);
  assert.equal(a.workedMs(Date.parse(at("06:05:00"))), 15 * 60_000);
  assert.equal(a.stopReason, null);
  assert.equal(a.since(), "2026-12-22T05:59:01.000Z");
  assert.deepEqual(a.log.map((e) => [e.who, e.to, e.text]), [["You", "Manager", "go on"]]);
  assert.equal(a.name("t1", "everloop-x-developer"), "Developer");
  assert.equal(a.name("t2", "everloop-x-developer"), "Developer 2");
});

test("updates say what a message is about", () => {
  const titled = digest("**It works on 3 of 4 clips.**\n\nThe fourth is too dark, e.g. at night. We go on.\n\nPaths: /workspace/x");
  assert.deepEqual([titled.titled, titled.headline], [true, "It works on 3 of 4 clips."]);
  assert.match(titled.more, /^The fourth is too dark, e\.g\. at night\. We go on\. Paths/);
  assert.equal(digest("Brief: /workspace/briefs/a.md (memory: literature/a.md).\nOne idea survived. It is about reading old handwritten rain records.").headline, "One idea survived. It is about reading old handwritten rain records.");
  assert.equal(digest("Brief: /workspace/briefs/a.md").headline, "Brief: /workspace/briefs/a.md", "better than nothing");

  const a = new Activity();
  const at = (minute: number) => `2026-12-22T05:${String(minute).padStart(2, "0")}:00Z`;
  const task = (id: string, n: string, text: string): any => ({ id, type: "agent.thread_message_sent", to_session_thread_id: n, to_agent_name: "x-researcher", content: say(`EverLoop is a small lab. Its owner wants ideas. ${text}`), processed_at: at(1) });
  a.add([task("1", "t1", "Look for games that nobody has made yet, and say who would play them."), task("2", "t2", "Look for tools that people keep asking for, and say who would use them.")]);
  a.add([{ id: "3", type: "agent.thread_message_received", from_session_thread_id: "t1", from_agent_name: "x-researcher", content: say("Two games found.\n\nBoth are small."), processed_at: at(9) }] as any);
  a.add([{ id: "4", type: "agent.message", content: say("I sent the report."), processed_at: at(9) }] as any, "t1");
  a.add([{ id: "5", type: "agent.message", content: say("I cannot open the site."), processed_at: at(9) }] as any, "t2");
  assert.deepEqual(a.updates.map((u) => u.headline), [
    "Look for games that nobody has made yet, and say who would play them.",
    "Look for tools that people keep asking for, and say who would use them.",
    "Two games found.",
    "I cannot open the site.",
  ]);
  assert.equal(a.log.length, 5, "the full log leaves nothing out");

  for (const [columns, rows] of [[100, 30], [100, 9], [60, 5], [40, 1], [40, 0]] as const) {
    const shown = latest(a.updates, "UTC", columns, rows).map(stripVTControlCharacters);
    assert.ok(shown.length <= rows && shown.every((l) => width(l) <= columns), `${columns}x${rows}:\n${shown.join("\n")}`);
    assert.equal(shown.length > 0, rows > 0);
  }
});

test("steps are described in plain words", () => {
  assert.equal(describeStep("bash", { command: "cd /work\nFOO=1\npython run_clip.py --clip vidyo1" }), "runs: python run_clip.py --clip vidyo1");
  assert.equal(describeStep("bash", { command: "for i in $(seq 23); do sleep 10; done" }), "waits for a running job");
  assert.equal(describeStep("read", { file_path: "/mnt/memory/store/state/current.md" }), "reads state/current.md");
  assert.equal(describeStep("web_search", { query: "video super-resolution" }), "searches the web: video super-resolution");
});

test("text fits the terminal and cannot control it", () => {
  assert.equal(clean("a\x1b[31mred\x1b[0m\x07\tb\u202e"), "ared  b");
  assert.equal(width("日本é"), 5);
  assert.equal(clip("日本語", 4), "日…");
  assert.deepEqual(wrap("one **two three** four", 9), ["one two", "three", "four"]);
  assert.deepEqual(wrap("**bold**: rest", 40), ["bold: rest"]);
  assert.deepEqual(wrap("abcdefghijkl", 8), ["abcdefgh", "ijkl"]);
  const lines = markdown("## Title\n\n| A | Long column |\n|---|---|\n| 1 | some words that need more room |\n\n- item one that wraps around\n", 24);
  assert.ok(lines.every((l) => width(l) <= 24), lines.join("\n"));
  assert.deepEqual(lines.slice(-3).map((l) => l.trimEnd()), ["- item one that wraps", "  around", ""]);
});

test("small helpers of the live screen", () => {
  assert.equal(parseUsd("$7,5"), 7.5);
  assert.equal(parseUsd("abc"), null);
  assert.equal(parseUsd(" "), null);
  assert.equal(moneyLastsMs({ costUsd: 2, capUsd: 6, workedMs: 10 * 60_000 }), 20 * 60_000);
  assert.equal(moneyLastsMs({ costUsd: 2, capUsd: 6, workedMs: 60_000 }), null, "too early to say");
  assert.equal(inShort("# X\n\n## In short\n\nIt failed.\n\n## Still open\n\nMore"), "It failed.");
  assert.equal(typed("run: everloop provision x, or npm run everloop -- run"), "run: npm run everloop -- provision x, or npm run everloop -- run");
  assert.equal(typed("everloop-video-upscaling EverLoop everloop 0.1"), "everloop-video-upscaling EverLoop everloop 0.1");
});

test("command output fits the page and names the menus", async () => {
  assert.deepEqual(fold("  label  one two three four", 18), ["  label  one two ", "         three ", "         four"]);
  assert.deepEqual(fold("\x1b[2mone two three\x1b[22m", 8), ["\x1b[2mone two \x1b[0m", "\x1b[2mthree\x1b[22m"]);
  assert.deepEqual(fold("a\x1b[2Jb\x1b]0;title\x07c", 40), ["abc"]);
  const { lines } = await capture(40, async () => table(["ID", "QUESTION"], [["EXP-0001", "How much of the work can be skipped on real video?"]]));
  assert.ok(lines.every((l) => width(l) <= 40), lines.join("\n"));

  const topics = ["battery-life", "video-upscaling"];
  assert.equal(inMenu("(run: everloop status battery-life)", topics), '(choose "Settings › Tools › Overview of team and sessions")');
  assert.equal(inMenu("To remove them: everloop agents --remove left-over", topics), 'To remove them: "Settings › Tools › Teams in your account"');
  assert.equal(inMenu("`npm run everloop -- continue video-upscaling --add 10`", topics), '"Continue a session"');
  assert.equal(inMenu("Approve it: `everloop build approve bakery-site --cap 15`", [...topics, "bakery-site"]), 'Approve it: "Builds"');
  assert.equal(inMenu('then run "everloop explore" (billed)', topics), 'then choose "Start something › Explore new ideas" (billed)');
  assert.equal(inMenu("  2. \x1b[1meverloop doctor\x1b[22m", topics), '  2. \x1b[1m"Settings › Tools › Check that everything works"\x1b[22m');
  assert.equal(inMenu("EverLoop doctor, everloop-video-upscaling-manager", topics), "EverLoop doctor, everloop-video-upscaling-manager");
});

test("the shortened demo does not collide with the whole experiment", async () => {
  const root = copyWorkspace();
  const p = paths(root);
  const demo = async (flags: Record<string, string | boolean>) => (await capture(200, () => cmdDemo({ paths: p, args: ["video-upscaling"], flags }).catch((e) => out(String(e))))).lines.join("\n");
  const python = process.env.EVERLOOP_PYTHON;
  process.env.EVERLOOP_PYTHON = "/usr/bin/true"; // stands in for Python; only the folders matter here
  try {
    assert.match(await demo({}), /--memory \S+demo-memory --outputs \S+demo-outputs /);
    assert.match(await demo({ quick: true }), /--memory \S+demo-memory-quick --outputs \S+demo-outputs-quick /);
  } finally {
    if (python === undefined) delete process.env.EVERLOOP_PYTHON;
    else process.env.EVERLOOP_PYTHON = python;
  }
});

test("a preview of a build says what is missing before anything is sent", async (t) => {
  const before = process.env.EVERLOOP_VERCEL_TOKEN;
  delete process.env.EVERLOOP_VERCEL_TOKEN;
  t.after(() => before === undefined || (process.env.EVERLOOP_VERCEL_TOKEN = before));
  const { terminal, opened } = await screen(t, "idle", plannedBuild);
  await terminal.choose("Builds");
  await terminal.choose("bakery-site");
  await terminal.sees(/One page that shows/);
  await terminal.choose("Website preview");
  await terminal.sees(/Previews need a key from Vercel/);
  assert.deepEqual(opened, []);
});

test("a preview that is closed to others is opened to anyone only after a yes", async (t) => {
  const keys = { EVERLOOP_VERCEL_TOKEN: "vercel-key", EVERLOOP_GITHUB_TOKEN: "github-token" };
  const before = Object.keys(keys).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, keys);
  t.after(() => before.forEach(([key, value]) => (value === undefined ? delete process.env[key] : (process.env[key] = value))));
  const { terminal, opened } = await screen(t, "idle", async (at, f) => {
    await plannedBuild(at, f, "https://github.com/me/bakery");
    writeFileSync(join(projectStateDir(at, "bakery-site"), "preview.json"), JSON.stringify({ project_id: "prj_1", deployment_id: "dpl_1", version: "v1" }));
  });
  let isPublic = false;
  const answer = (path: string, method = "GET"): unknown => {
    if (path.includes("/git/trees/")) return { sha: "v1", tree: [{ path: "index.html", mode: "100644", type: "blob", sha: "b" }] };
    if (method === "PATCH") isPublic = true;
    return path.startsWith("/v13/deployments/") ? { id: "dpl_1", readyState: "READY", url: "bakery-1.vercel.app" } : { id: "prj_1" };
  };
  t.mock.method(globalThis, "fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    return url.hostname === "bakery-1.vercel.app" ? new Response("", { status: isPublic ? 200 : 401 }) : new Response(JSON.stringify(answer(url.pathname, init?.method)));
  });
  const choosePreview = async () => {
    await terminal.sees(/One page that shows/);
    await terminal.choose("Website preview");
  };
  await terminal.choose("Builds");
  await terminal.choose("bakery-site");
  await choosePreview();
  await terminal.sees(/only the Vercel account of your key/);
  terminal.press("return"); // the cursor starts on what changes nothing
  await terminal.sees(/Opened https:\/\/bakery-1/);
  assert.deepEqual([isPublic, opened], [false, ["https://bakery-1.vercel.app"]]);

  await choosePreview();
  await terminal.sees(/only the Vercel account of your key/);
  await terminal.choose("Let anyone with the link open it");
  await terminal.sees(/Opened https:\/\/bakery-1/);
  assert.deepEqual([isPublic, opened.length], [true, 2]);
});

test("Google is connected step by step from the menu, and tried out", async (t) => {
  const g = fakeGoogle();
  const { terminal, opened, p } = await screen(t, "idle", undefined, g.fetcher);
  await terminal.choose(MENUS.settings);
  await terminal.choose("Accounts");
  await terminal.sees(/Google Colab +Connect/);
  await terminal.choose("Google Colab");
  await terminal.sees(/Step 1 of 4/);
  await terminal.choose("Open Google's page");
  assert.match(opened.at(-1)!, /^https:\/\/console\.cloud\.google\.com\/auth\/overview\/personal\?clientType=desktop&isAgent=true$/);
  await terminal.choose("I have the file");
  const file = join(p.root, "client_secret_1.json");
  terminal.type(join(p.root, "nothing.json"));
  terminal.press("return");
  await terminal.sees(/There is no such file/);
  terminal.press("escape");
  writeFileSync(file, KEY_FILE);
  g.account.colabOn = false;
  await terminal.choose("I have the file");
  terminal.type(file);
  terminal.press("return");
  await terminal.sees(/This goes on by itself/);
  await comeBack(opened.at(-1)!);
  await terminal.sees(/Step 3 of 4/);
  await terminal.choose("It is on now");
  await terminal.sees(/not turned on for your key yet/);
  g.account.colabOn = true;
  await terminal.choose("It is on now");
  await terminal.sees(/Your plan is Pro\. Google does not name/);
  await terminal.choose("Choose your plan");
  await terminal.choose("Google AI Pro");
  await terminal.sees(/173 hours on T4/);
  await terminal.choose("100 units");
  await terminal.sees(/Connected\. It counts from/);
  await terminal.sees(/about 0 of 100 units/);
  await terminal.choose("Try it");
  await terminal.choose("Yes, try it");
  await terminal.sees(/It works: Tesla T4 with 15 GB/);
  await terminal.choose("Which floors may use it");
  await terminal.choose("Websites");
  await terminal.sees(/Websites +On/);
  terminal.press("escape");
  await terminal.choose("Disconnect Google");
  await terminal.choose("Yes, disconnect it");
  await terminal.sees(/Step 1 of 4/);
});

test("a job for a video asks who speaks, and the answer can be changed", async (t) => {
  const [g, xi] = [fakeGoogle(), fakeElevenLabs()];
  const fetcher = ((url: string, init?: RequestInit) => (/googleapis\.com$/.test(new URL(url).hostname) ? g : xi).fetcher(url, init)) as typeof fetch;
  const { f, p, terminal } = await screen(t, "idle", undefined, fetcher);
  addFloor(p, "Studio", "production");
  const o = { client: f.client, paths: p, fetcher };
  await useMediaKey(o, "good-key");
  limitMedia(p, 25);
  await connectMedia(o);
  chooseMediaPeople(p, [{ floor: "studio", agent: "generative-artist" }]);
  const speaks = () => loadProject(p, "tour-video").config.build!.speaks;

  await terminal.choose("Settings");
  await terminal.choose("Accounts");
  await terminal.choose("Google AI Studio");
  await terminal.sees(/Voices for a narrator +Google/);
  await terminal.choose("Voices for a narrator");
  await terminal.sees(/free plan does\s+not allow commercial videos/);
  await terminal.choose("Enter the key");
  await terminal.sees(/Your key from ElevenLabs/);
  terminal.type("xi_wrong_key");
  terminal.press("return");
  await terminal.sees(/does not accept/);
  for (let i = 0; i < 12; i++) terminal.press("backspace");
  terminal.type(xi.key);
  assert.doesNotMatch(terminal.text, /xi_good/);
  terminal.press("return");
  await terminal.sees(/Voices for a narrator +Google and ElevenLabs/);
  for (let i = 0; i < 3; i++) terminal.press("escape");

  await terminal.choose("Builds");
  await terminal.choose("Start a new build");
  await terminal.sees(/Which floor should do it/);
  await terminal.choose("Studio");
  await terminal.sees(/What should the team on Studio do/);
  terminal.type("Tour video.");
  terminal.press("return");
  await terminal.sees(/Please say a little more/);
  terminal.type(" It shows the office.");
  terminal.press("return");
  await terminal.sees(/Files for the team/);
  terminal.press("return");
  await terminal.sees(/Where should the/);
  terminal.press("return");
  await terminal.sees(/How should the team work/);
  await terminal.choose("From start to finish");
  await terminal.sees(/Who speaks in the video/);
  assert.match(terminal.selected, /^A narrator: Ada/);
  await terminal.choose("A narrator with another voice");
  await terminal.sees(/Which voice/);
  await terminal.choose("Kore");
  await terminal.sees(/tour-video is saved/);
  assert.deepEqual(speaks(), { service: "google", id: "Kore", name: "Kore" });
  await terminal.choose("No, go back");

  await terminal.choose("tour-video");
  await terminal.sees(/Who speaks +Kore, a voice from Google/);
  await terminal.choose("Who speaks");
  await terminal.choose("The clips themselves");
  await terminal.sees(/Saved: The clips' own sound/);
  assert.equal(speaks(), "clips");
  await terminal.sees(/Who speaks +The clips' own sound/);
});
