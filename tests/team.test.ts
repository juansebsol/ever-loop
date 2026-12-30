import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadProject } from "../src/config/load.ts";
import { paths, type Paths } from "../src/paths.ts";
import { readState, writeState } from "../src/state.ts";
import { provision } from "../src/anthropic/provision.ts";
import { applySchedule, planSchedule, setPaused } from "../src/anthropic/deployments.ts";
import { messageSession, PreflightError, scheduleReservation, StartError, startSession, watchSession } from "../src/anthropic/sessions.ts";
import { listLabSessions } from "../src/budget/ledger.ts";
import { addDirection } from "../src/topics.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace } from "./helpers.ts";

/** A copy of the workspace, without a harness so nothing needs packing. */
function workspace(): Paths {
  return paths(copyWorkspace({ harness: false }));
}

const video = (p: Paths) => loadProject(p, "video-upscaling");

test("provisioning creates the team before the manager and is idempotent", async () => {
  const p = workspace();
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: video(p) });
  const created = f.calls.filter((c) => c.op === "agents.create").map((c) => c.params);
  assert.deepEqual(created.map((a) => a.metadata.everloop_role), ["researcher", "developer", "manager"]);
  assert.deepEqual(created[2].multiagent.subagents.predefined_agents, [
    { type: "agent", id: "agent_researcher", version: 1 },
    { type: "agent", id: "agent_developer", version: 1 },
  ]);
  const st = readState(p, "video-upscaling");
  assert.equal(st.agent_id, "agent_manager");
  assert.equal(st.team.developer?.id, "agent_developer");

  f.calls.length = 0;
  const again = await provision({ client: f.client, paths: p, project: video(p) });
  assert.ok(again.steps.every((s) => s.action === "unchanged"), JSON.stringify(again.steps));
  assert.deepEqual(f.ops(), []);
});

test("changing a team member's instructions also moves the manager to the new version", async () => {
  const p = workspace();
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: video(p) });
  const file = join(p.prompts, "developer.md");
  writeFileSync(file, readFileSync(file, "utf8") + "\nOne more rule.\n");

  f.calls.length = 0;
  const plan = await provision({ client: f.client, paths: p, project: video(p), dryRun: true });
  assert.deepEqual(plan.steps.filter((s) => s.action === "update").map((s) => s.resource), ["memory layout", "developer", "manager"]);
  assert.deepEqual(f.ops(), [], "a dry run changes nothing");

  await provision({ client: f.client, paths: p, project: video(p) });
  assert.deepEqual(f.ops(), ["agents.update agent_developer", "agents.update agent_manager"]);
  assert.equal(f.calls[1]!.params.multiagent.subagents.predefined_agents[1].version, 2);
  assert.equal(readState(p, "video-upscaling").agent_version, 2);
});

test("a dry run before anything exists creates nothing", async () => {
  const p = workspace();
  const f = fakeClient();
  const { steps } = await provision({ client: f.client, paths: p, project: video(p), dryRun: true });
  assert.deepEqual(steps.filter((s) => s.action === "create").map((s) => s.resource), ["environment", "memory store", "researcher", "developer", "manager"]);
  assert.deepEqual(f.ops(), []);
});

test("starting a session hands over the owner's direction and the reduced cap", async () => {
  const p = workspace();
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: video(p) });
  addDirection(video(p).dir, "Focus on noisy footage");
  const r = await startSession({ client: f.client, paths: p, project: video(p), capUsd: 4, note: "be quick" });
  assert.equal(r.sessionId, "sesn_new");
  assert.match(f.memories.get("/direction.md")!.content, /Focus on noisy footage/);
  assert.match(f.memories.get("/state/session-context.md")!.content, /\$4\.00/);
  const sent = f.calls.find((c) => c.op === "sessions.create")!.params;
  assert.equal(sent.budget.max_list_cost.amount, "400");
  assert.match(sent.initial_events[0].content[0].text, /be quick/);
  await assert.rejects(startSession({ client: f.client, paths: p, project: video(p), capUsd: 50 }), StartError);
});

test("spend and running sessions of other topics count against the shared ceilings", async () => {
  const p = workspace();
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: video(p) });
  const start = () => startSession({ client: f.client, paths: p, project: video(p) });

  f.sessions.push(fakeSession({ id: "sesn_unrelated", usage: { list_cost: { amount: "99999" } } }));
  assert.equal((await start()).preflight.allowed, true, "sessions that are not EverLoop's are ignored");

  const other = fakeSession({ id: "sesn_other", metadata: { managed_by: "everloop", everloop_topic: "exploration" }, usage: { list_cost: { amount: "1" } } });
  f.sessions.push(other);
  await assert.rejects(start, PreflightError);
  other.usage = { list_cost: { amount: "0" } };
  other.status = "running";
  await assert.rejects(start, /\$10\.00 that sessions at work may still spend/, "a running session counts as if it had spent its whole cap");
  other.budget = { max_list_cost: { amount: "400" } };
  const start6 = (extra = {}) => startSession({ client: f.client, paths: p, project: video(p), capUsd: 6, ...extra });
  assert.equal((await start6()).preflight.allowed, true, "two sessions at once are fine when both fit");
  await assert.rejects(startSession({ client: f.client, paths: p, project: video(p), capUsd: 6.01 }), PreflightError);
  other.budget = null;
  await assert.rejects(start6({ ignoreDaily: true }), /without a cap/, "what it may spend is not known");
  other.metadata.everloop_topic = "video-upscaling";
  other.budget = { max_list_cost: { amount: "400" } };
  await assert.rejects(start6(), /working on video-upscaling already/);
  other.metadata.everloop_topic = "exploration";

  // A scheduled session may not carry our metadata; the manager's id identifies it.
  f.sessions.push(fakeSession({ id: "sesn_scheduled", agent: { id: "agent_manager" }, deployment_id: "depl_1" }));
  const listed = await listLabSessions(f.client, p);
  assert.deepEqual(new Map(listed.map((s) => [s.id, s.topic])), new Map([["sesn_other", "exploration"], ["sesn_scheduled", "video-upscaling"]]));
  assert.equal(f.calls.at(-1)!.params.include_archived, true, "archived sessions still count");
});

test("only one topic can have an active schedule, and its runs are reserved", async () => {
  const p = workspace();
  const f = fakeClient();
  writeFileSync(p.lab, readFileSync(p.lab, "utf8").replace("enabled: false ", "enabled: true "));
  await provision({ client: f.client, paths: p, project: video(p) });
  await applySchedule(f.client, p, video(p));
  const st = readState(p, "video-upscaling");
  assert.deepEqual(st.schedule, { cron: "0 6 * * 1-5", timezone: "America/Los_Angeles", session_usd: 10 });
  // Monday 21 December 2026, 04:00 in Los Angeles: today's run and 8 more this month.
  const now = new Date("2026-12-21T12:00:00Z");
  assert.deepEqual(scheduleReservation(p, now), { todayUsd: 10, monthUsd: 90 });

  const clash = () => planSchedule(p, loadProject(p, "exploration")).errors.some((e) => /already has an active schedule/.test(e));
  assert.equal(clash(), true);
  await setPaused(f.client, p, "video-upscaling", true);
  assert.equal(clash(), false);
  assert.deepEqual(scheduleReservation(p, now), { todayUsd: 0, monthUsd: 0 });

  // Resuming must not lead to two running schedules either.
  writeState(p, "exploration", { ...readState(p, "exploration"), deployment_id: "depl_2", schedule: st.schedule });
  await assert.rejects(setPaused(f.client, p, "video-upscaling", false), /only one may be active/);
  assert.equal(readState(p, "video-upscaling").paused, true);
});

test("a pause that the platform refuses is not recorded as paused", async () => {
  const p = workspace();
  const f = fakeClient();
  writeState(p, "video-upscaling", { ...readState(p, "video-upscaling"), deployment_id: "depl_1" });
  f.client.beta.deployments.pause = (() => Promise.reject(new Error("refused"))) as never;
  await assert.rejects(setPaused(f.client, p, "video-upscaling", true), /refused/);
  assert.equal(readState(p, "video-upscaling").paused, false);
});

test("a session starts with a team that matches the settings", async () => {
  const p = workspace();
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: video(p) });
  writeFileSync(p.lab, readFileSync(p.lab, "utf8") + "\nresults_repository:\n  url: https://github.com/example/results\n");
  const start = () => startSession({ client: f.client, paths: p, project: video(p), resultsToken: "t" });
  assert.equal((await start()).sessionId, "sesn_new");
  const did = f.ops().filter((op) => /agents\.|sessions\.create/.test(op)).slice(-2);
  assert.deepEqual(did, ["agents.update agent_manager", "sessions.create"], "it is brought up to date right before, without a question");
  f.calls.length = 0;
  await start();
  assert.ok(!f.ops().some((op) => op.startsWith("agents.")), "and left alone while nothing changed");
});

test("messages reach a running session, with an interrupt only when asked", async () => {
  const f = fakeClient();
  await messageSession(f.client, "sesn_1", "try ffmpeg instead");
  await messageSession(f.client, "sesn_1", "stop that", { now: true });
  assert.deepEqual(f.calls.map((c) => c.params.events.map((e: any) => e.type)), [["user.message"], ["user.interrupt", "user.message"]]);
  assert.equal(f.calls[0]!.params.events[0].content[0].text, "Message from the owner: try ffmpeg instead");
});

test("watching shows who does what, and survives an interrupt followed by a message", async () => {
  const f = fakeClient();
  const text = (t: string) => [{ type: "text", text: t }];
  const at = "2026-12-21T12:00:00Z";
  const session = fakeSession({ id: "sesn_1", status: "running", usage: { list_cost: { amount: "250" }, active_seconds: 60 } });
  f.sessions.push(session);
  f.streams.push(
    [
      { type: "session.thread_created", id: "e1", processed_at: at, session_thread_id: "sthr_a", agent_name: "everloop-video-upscaling-researcher" },
      { type: "agent.thread_message_sent", id: "e2", processed_at: at, to_session_thread_id: "sthr_a", to_agent_name: "everloop-video-upscaling-researcher", content: text("Find noise-robust change detection\nmore") },
      { type: "session.thread_created", id: "e3", processed_at: at, session_thread_id: "sthr_b", agent_name: "everloop-video-upscaling-researcher" },
      { type: "agent.thread_message_received", id: "e4", processed_at: at, from_session_thread_id: "sthr_a", from_agent_name: "everloop-video-upscaling-researcher", content: text("Brief written") },
      { type: "session.status_idle", id: "e5", processed_at: at, stop_reason: { type: "end_turn" } },
    ],
    [
      { type: "user.message", id: "e6", processed_at: at, content: text("Message from the owner: go on") },
      { type: "session.status_idle", id: "e7", processed_at: at, stop_reason: { type: "budget_reached" } },
    ],
  );
  const lines: string[] = [];
  const summary = await watchSession(f.client, "sesn_1", { line: (t) => lines.push(t.trim()) }, { settleMs: 0 });
  assert.deepEqual(lines, [
    "+ researcher 1 joined",
    "manager -> researcher 1: Find noise-robust change detection",
    "+ researcher 2 joined",
    "researcher 1 -> manager: Brief written",
    "owner -> manager: Message from the owner: go on",
  ]);
  assert.equal(summary.stopReason, "budget_reached");
  assert.equal(summary.listCostUsd, 2.5);
});
