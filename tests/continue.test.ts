import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { paths, type Paths } from "../src/paths.ts";
import { loadProject } from "../src/config/load.ts";
import { readState, writeState } from "../src/state.ts";
import { continueSession, downloadOutputs, PreflightError, startSession, watchSession } from "../src/anthropic/sessions.ts";
import { provision } from "../src/anthropic/provision.ts";
import { CONTINUED_KEY, listLabSessions, parseContinued, summarizeSpend, type SessionSpend } from "../src/budget/ledger.ts";
import { preflight } from "../src/budget/policy.ts";
import { belongsToSession, buildSessionBrief, readStory } from "../src/reports/brief.ts";
import { RemoteMemoryBackend } from "../src/memory/backend.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { copyWorkspace, projectConfig } from "./helpers.ts";

const MINE = { managed_by: "everloop", everloop_topic: "video-upscaling" };
const video = (p: Paths) => loadProject(p, "video-upscaling");

function stopped(patch: Parameters<typeof fakeSession>[0]) {
  return fakeSession({ metadata: MINE, budget: { max_list_cost: { amount: "1000" } }, usage: { list_cost: { amount: "1055" }, active_seconds: 4560 }, ...patch });
}

test("continuing a stopped session raises its cap by the amount given and tells the manager what it is for", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  f.sessions.push(stopped({ id: "sesn_old" }));
  const go = (extra = {}) => continueSession({ client: f.client, paths: p, project: video(p), addUsd: 2, wrapUp: true, ...extra });

  await assert.rejects(go(), /today's limit is \$10, .*\(to go ahead anyway, add --ignore-daily\)/);
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")), "a refusal changes nothing");

  const r = await go({ ignoreDaily: true, note: "keep it short" });
  assert.equal(r.capUsd, 12.55);
  const update = f.calls.find((c) => c.op === "sessions.update sesn_old")!.params;
  assert.deepEqual(update.budget, { type: "limit", max_list_cost: { amount: "1255", currency: "USD" } });
  assert.equal(parseContinued(update.metadata[CONTINUED_KEY])[0]!.spentUsd, 10.55);
  const text = f.calls.find((c) => c.op === "events.send sesn_old")!.params.events[0].content[0].text;
  assert.match(text, /\$2\.00 more, only to finish up/);
  assert.match(text, /keep it short/);

  await go({ ignoreDaily: true, wrapUp: false });
  assert.match(f.calls.at(-1)!.params.events[0].content[0].text, /up to \$2\.00 more\. Continue where you stopped/);
});

test("a session is not continued when that would be unsafe or impossible", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  const go = (extra = {}) => continueSession({ client: f.client, paths: p, project: video(p), addUsd: 2, ignoreDaily: true, ...extra });
  await assert.rejects(go(), /no recent session/);
  await assert.rejects(go({ addUsd: 11 }), /between \$0\.50 and the configured session cap/);

  const s = stopped({ id: "sesn_a" });
  f.sessions.push(s);
  s.status = "running";
  await assert.rejects(go(), /still running/);
  s.status = "terminated";
  await assert.rejects(go(), /ended for good/);
  s.status = "idle";
  s.created_at = new Date(Date.now() - 8 * 86_400_000).toISOString();
  await assert.rejects(go(), /more than 7 days old/);
  s.created_at = new Date().toISOString();

  const other = stopped({ id: "sesn_b", metadata: { ...MINE, everloop_topic: "exploration" }, status: "running" });
  f.sessions.push(other);
  await assert.rejects(go({ sessionId: "sesn_b" }), /belongs to the topic exploration/);
  other.metadata.everloop_topic = "video-upscaling";
  await assert.rejects(go({ sessionId: "sesn_a" }), /working on video-upscaling already/, "two sessions never write the same notes");
  other.metadata.everloop_topic = "exploration";
  other.status = "idle";
  other.usage = { list_cost: { amount: "23900" } };
  await assert.rejects(go(), (e: Error) => e instanceof PreflightError && /this month's limit is/.test(e.message), "the monthly ceiling still applies");
  other.usage = { list_cost: { amount: "0" } };
  writeState(p, "video-upscaling", { ...readState(p, "video-upscaling"), paused: true });
  await assert.rejects(go(), /paused/);
  assert.ok(!f.ops().some((op) => op.startsWith("sessions.update")));
});

test("--ignore-daily starts a session past today's ceiling, never past the month's", async () => {
  const c = projectConfig();
  const spend = { todayUsd: 9, monthUsd: 9, gpuMonthUsd: 0 };
  assert.equal(preflight(c, spend).allowed, false);
  assert.equal(preflight(c, spend, { ignoreDaily: true }).allowed, true);
  assert.equal(preflight(c, { ...spend, monthUsd: 245 }, { ignoreDaily: true }).allowed, false);

  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: video(p) });
  f.sessions.push(stopped({ id: "sesn_today" }));
  const start = (ignoreDaily: boolean) => startSession({ client: f.client, paths: p, project: video(p), ignoreDaily });
  await assert.rejects(start(false), PreflightError);
  assert.equal((await start(true)).sessionId, "sesn_new");
});

test("a continued session counts on the days it spent the money", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  f.sessions.push(
    stopped({ id: "sesn_old", created_at: "2026-12-30T20:00:00Z", metadata: { ...MINE, [CONTINUED_KEY]: "2026-12-31T20:00:00Z=1000;2027-01-02T20:00:00Z=1200" }, usage: { list_cost: { amount: "1500" } } }),
  );
  const [s] = await listLabSessions(f.client, p);
  const at = (iso: string) => {
    const r = summarizeSpend([s!], { gpu: [], phone: [] }, "UTC", new Date(iso));
    return [r.todayUsd, r.monthUsd, r.sessionsToday];
  };
  assert.deepEqual(at("2026-12-30T23:00:00Z"), [10, 12, 1]);
  assert.deepEqual(at("2026-12-31T23:00:00Z"), [2, 12, 1]);
  assert.deepEqual(at("2027-01-01T23:00:00Z"), [0, 3, 0]);
  assert.deepEqual(at("2027-01-02T23:00:00Z"), [3, 3, 1]);
  assert.deepEqual(parseContinued("nonsense;=5;2026-12-31T20:00:00Z=x"), []);
});

test("watching a continued session ignores that it had stopped before", async () => {
  const f = fakeClient();
  f.sessions.push(stopped({ id: "sesn_1" }));
  const at = { processed_at: "2026-12-22T06:23:17Z" };
  f.history.push(
    { id: "e1", type: "session.thread_created", session_thread_id: "t1", agent_name: "everloop-x-developer", ...at },
    { id: "e2", type: "session.status_idle", stop_reason: { type: "budget_reached" }, ...at },
  );
  f.streams.push([
    { id: "e3", type: "session.status_running", ...at },
    { id: "e4", type: "agent.tool_use", name: "bash", input: { command: "ls" }, session_thread_id: "t1", ...at },
    { id: "e5", type: "session.status_idle", stop_reason: { type: "end_turn" }, ...at },
  ]);
  const lines: string[] = [];
  const summary = await watchSession(f.client, "sesn_1", { line: (t) => lines.push(t.trim()) }, { settleMs: 0, skip: new Set(["e1", "e2"]) });
  assert.equal(summary.stopReason, "end_turn");
  assert.deepEqual(lines, ["- running", "developer 1: > bash       ls"]);
});

test("a session that was cut off still gets a brief from its records", async () => {
  const f = fakeClient();
  const created = "2026-12-22T05:07:42Z";
  const session: SessionSpend = {
    id: "sesn_1", topic: "video-upscaling", agentId: "agent_manager", agentVersion: null, title: null, status: "idle", createdAt: created, listCostUsd: 10.55, activeSeconds: 4560,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, budgetUsd: 10, deploymentId: null, continued: [],
  };
  const say = (text: string) => [{ type: "text", text }];
  f.history.push(
    { id: "a", type: "session.status_running", processed_at: created },
    { id: "b", type: "agent.message", content: say("The first idea does not work."), processed_at: "2026-12-22T05:40:00Z" },
    { id: "c", type: "agent.thread_message_received", from_agent_name: "everloop-video-upscaling-developer", content: say("The second idea fails too."), processed_at: "2026-12-22T06:23:04Z" },
    { id: "d", type: "session.status_idle", stop_reason: { type: "budget_reached" }, processed_at: "2026-12-22T06:23:17Z" },
  );
  const memory = new RemoteMemoryBackend(f.client, "memstore_1");
  const brief = async () => buildSessionBrief({ topic: { name: "video-upscaling", title: "Video" }, session, story: await readStory(f.client, "sesn_1"), memory, timeZone: "America/Los_Angeles" });

  const without = await brief();
  assert.match(without, /Started 2026-12-21 at 9:07\sPM · 76 minutes of work · \$10\.55 of a \$10\.00 cap/);
  assert.match(without, /cut off at its spending cap/);
  assert.match(without, /The first idea does not work/);
  assert.match(without, /not reviewed by the manager[\s\S]*The second idea fails too/);
  assert.match(without, /everloop continue video-upscaling --wrap-up/);

  await memory.write("/journal/2026-12-22-20261222-0507.md", "# Brief\n\n## In short\n\nTwo ideas failed.\n");
  await memory.write("/journal/2026-12-21-20261221-0507.md", "# Brief\n\nAnother session.\n");
  const withJournal = await brief();
  assert.match(withJournal, /Two ideas failed/);
  assert.doesNotMatch(withJournal, /Another session|along the way/);
  assert.match(withJournal, /The second idea fails too/, "work the brief cannot cover yet is still shown");
});

test("downloaded files with the same name do not overwrite each other", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const f = fakeClient();
  const file = (id: string, filename: string, time: string) => ({ id, filename, created_at: `2026-12-22T${time}.5Z`, downloadable: true });
  f.files.push(
    file("f1", "per_frame.csv", "05:24:07"),
    file("f3", "per_frame.csv", "06:22:29"),
    file("f2", "per_frame.csv", "05:37:41"),
    file("f4", "per_frame.csv", "05:37:41"),
    file("f5", "../../report.md", "06:42:55"),
  );
  const saved = await downloadOutputs(f.client, p, "video-upscaling", "sesn_1");
  const root = join(p.root, ".everloop/topics/video-upscaling/sessions/sesn_1/outputs");
  assert.deepEqual(Object.fromEntries(saved.map((s) => [relative(root, s), readFileSync(s, "utf8")])), {
    "report.md": "f5",
    "per_frame.csv": "f3",
    "per_frame.20261222-053741.csv": "f2",
    "per_frame.20261222-053741.f4.csv": "f4",
    "per_frame.20261222-052407.csv": "f1",
  });
});

test("a session's files are recognised by the minute it started", () => {
  const s = { createdAt: "2026-12-22T05:07:42Z" };
  assert.equal(belongsToSession("20261222-0507", s), true);
  assert.equal(belongsToSession("/journal/2026-12-22-20261222-0510.md", s), true);
  assert.equal(belongsToSession("20261222-0506", s), false);
  assert.equal(belongsToSession("20261222-0907", s), false);
  assert.equal(belongsToSession("unlabeled", s), false);
});
