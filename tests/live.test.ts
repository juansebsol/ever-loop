import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { stripVTControlCharacters } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { loadProject } from "../src/config/load.ts";
import { paths } from "../src/paths.ts";
import { provision } from "../src/anthropic/provision.ts";
import { raiseCap, stopSession, wrapUpRunning } from "../src/anthropic/sessions.ts";
import { Activity, describeStep } from "../src/cli/live/activity.ts";
import { inShort, LiveScreen, parseUsd, splitCommand } from "../src/cli/live/app.ts";
import type { Key, Terminal } from "../src/cli/live/terminal.ts";
import { clean, clip, markdown, width, wrap } from "../src/cli/live/text.ts";
import { moneyLastsMs } from "../src/cli/live/view.ts";
import { typed } from "../src/cli/ui.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace } from "./helpers.ts";

const MINE = { managed_by: "everloop", everloop_topic: "video-upscaling" };
const say = (text: string) => [{ type: "text", text }];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

class FakeTerminal implements Terminal {
  frame: string[] = [];
  isOpen = false;
  #onKey: (text: string | undefined, key: Key) => void = () => {};
  size = () => ({ columns: 100, rows: 30 });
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
  async sees(pattern: RegExp): Promise<void> {
    for (let i = 0; i < 200; i++) {
      await sleep(10); // also lets the previous action finish
      if (pattern.test(this.text)) return;
    }
    assert.match(this.text, pattern);
  }
}

/** The live screen on a provisioned topic, with one session that is running or has stopped. */
async function screen(t: TestContext, status: "running" | "idle") {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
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
  const app = new LiveScreen({ client: f.client, paths: p, terminal, command: async (argv) => (commands.push(argv), 0) });
  const over = app.run();
  t.after(async () => {
    terminal.press("escape");
    terminal.press("escape");
    terminal.type("q");
    await over;
    assert.equal(terminal.isOpen, false, "the terminal is given back");
  });
  await terminal.sees(/Developer/);
  return { f, session, terminal, commands, over };
}

test("the live screen shows time, cost, pace and what each agent is doing", async (t) => {
  const { terminal } = await screen(t, "running");
  await terminal.sees(/Developer +working +25 min +\$1\.80 +writes notes\/probe\.md/);
  assert.match(terminal.text, /● running/);
  assert.match(terminal.text, /Time +(29|30) min +the team aims for about 90 min/);
  assert.match(terminal.text, /Cost +\$3\.00 of \$6\.00 .*the money lasts (29|30) min more/);
  assert.match(terminal.text, /Manager +waiting +4 min +\$1\.20 +for Developer/);
  assert.match(terminal.text, /Manager {2}EXP-0004 looks promising\./, "control codes from agents never reach the terminal");
  assert.doesNotMatch(terminal.text, /start a session/);
});

test("raising the cap from the live screen asks for the amount and a yes", async (t) => {
  const { f, terminal } = await screen(t, "running");
  terminal.type("+");
  await terminal.sees(/Raise the cap of \$6\.00 by how much/);
  terminal.press("backspace");
  terminal.type("99");
  terminal.press("return");
  await terminal.sees(/between \$0\.50 and \$10/);
  terminal.press("backspace");
  terminal.press("backspace");
  terminal.type("3");
  terminal.press("return");
  await terminal.sees(/Tell the manager/);
  terminal.press("return");
  await terminal.sees(/up to \$9\.00 in total\. Go ahead\?/);
  terminal.press("return"); // Enter alone is not a yes
  await terminal.sees(/\[\+\] raise the cap/);
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));

  terminal.type("+");
  await terminal.sees(/by how much/);
  terminal.press("return");
  await terminal.sees(/Tell the manager/);
  terminal.press("return");
  await terminal.sees(/up to \$11\.00 in total\. This goes over today's limit of \$10: \$3\.00 is\s+spent\s+already\. Go ahead anyway\?/);
  terminal.type("y");
  await terminal.sees(/cap is now \$11\.00/);
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_1")!.params.budget.max_list_cost.amount, "1100");
  assert.ok(!f.ops().includes("events.send sesn_1"), "without a note the manager is not woken");
});

test("messages, stopping and leaving a question with Esc", async (t) => {
  const { f, terminal } = await screen(t, "running");
  terminal.type("x");
  await terminal.sees(/Stop the whole team now/);
  terminal.press("escape");
  await terminal.sees(/\[x\] stop/);
  assert.equal(f.ops().filter((op) => op.startsWith("events.send")).length, 0);

  terminal.type("m");
  terminal.type("Skip the GPU question");
  terminal.press("return");
  await terminal.sees(/When should it be read/);
  terminal.type("2");
  await terminal.sees(/interrupted to read it/);
  assert.deepEqual(f.calls.find((c) => c.op === "events.send sesn_1")!.params.events.map((e: any) => e.type), ["user.interrupt", "user.message"]);
});

test("closing the screen waits for a change that is being sent", async (t) => {
  const { f, terminal, over } = await screen(t, "running");
  const sessions = (f.client as any).beta.sessions;
  const update = sessions.update;
  sessions.update = async (...args: unknown[]) => (await sleep(100), update(...args));
  terminal.type("w");
  await terminal.sees(/finish now/);
  terminal.type("y");
  await terminal.sees(/Asking the team to finish/);
  terminal.type("q");
  await over;
  assert.deepEqual(f.ops().filter((op) => /sesn_1$/.test(op) && /update|send/.test(op)), ["sessions.update sesn_1", "events.send sesn_1"]);
});

test("with no session running the screen shows how the last one ended and can start or continue", async (t) => {
  const { f, terminal, commands } = await screen(t, "idle");
  await terminal.sees(/30 min of work|29 min of work/);
  assert.match(terminal.text, /○ not running/);
  assert.match(terminal.text, /cut off at its spending cap/);
  assert.doesNotMatch(terminal.text, /wrap up/);

  await terminal.sees(/\[s\] start a session/);
  terminal.type("s");
  await terminal.sees(/Left today: \$7\.00\s+> 7 /);
  terminal.press("return");
  await terminal.sees(/focus on/);
  terminal.type("Noisy footage");
  terminal.press("return");
  await terminal.sees(/may spend up to \$7\.00\. Go ahead\?/);
  terminal.type("y");
  await terminal.sees(/Started\./);
  const created = f.calls.find((c) => c.op === "sessions.create")!.params;
  assert.equal(created.budget.max_list_cost.amount, "700");
  assert.match(JSON.stringify(created), /Noisy footage/);

  terminal.type("c");
  await terminal.sees(/What should the last session do/);
  terminal.type("1");
  await terminal.sees(/up to \$2\.00 more\. Go ahead\?/);
  terminal.type("y");
  await terminal.sees(/running again/);
  assert.equal(f.calls.find((c) => c.op === "sessions.update sesn_1")!.params.budget.max_list_cost.amount, "500");

  terminal.type(":");
  await terminal.sees(/Command:/);
  terminal.type('everloop steer "Try noisy footage"');
  terminal.press("return");
  await terminal.sees(/\[:\] other commands/);
  assert.deepEqual(commands, [["steer", "Try noisy footage"]]);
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
  await assert.rejects(raise(), /daily ceiling/);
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
  assert.deepEqual(splitCommand(`topic new x --goal "two words" 'a b'`), ["topic", "new", "x", "--goal", "two words", "a b"]);
  assert.equal(parseUsd("$7,5"), 7.5);
  assert.equal(parseUsd("abc"), null);
  assert.equal(parseUsd(" "), null);
  assert.equal(moneyLastsMs({ costUsd: 2, capUsd: 6, workedMs: 10 * 60_000 }), 20 * 60_000);
  assert.equal(moneyLastsMs({ costUsd: 2, capUsd: 6, workedMs: 60_000 }), null, "too early to say");
  assert.equal(inShort("# X\n\n## In short\n\nIt failed.\n\n## Still open\n\nMore"), "It failed.");
  assert.equal(typed("run: everloop provision x, or npm run everloop -- run"), "run: npm run everloop -- provision x, or npm run everloop -- run");
  assert.equal(typed("everloop-video-upscaling EverLoop everloop 0.1"), "everloop-video-upscaling EverLoop everloop 0.1");
});
