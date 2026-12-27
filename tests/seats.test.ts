import assert from "node:assert/strict";
import { test } from "node:test";
import { Seats } from "../src/anthropic/seats.ts";
import { Activity } from "../src/cli/live/activity.ts";

const at = (minute: number) => `2026-12-26T10:${String(minute).padStart(2, "0")}:00.000000Z`;
let n = 0;
const event = (type: string, minute: number, extra: object): any => ({ id: `e${++n}`, type, processed_at: at(minute), ...extra });
const name = (role: string) => `everloop-site-${role}`;
const called = (t: string, role: string, m: number) => event("session.thread_created", m, { session_thread_id: t, agent_name: name(role) });
const told = (t: string, role: string, m: number) => event("agent.thread_message_sent", m, { to_session_thread_id: t, to_agent_name: name(role), content: [{ type: "text", text: "Do it." }] });
const finished = (t: string, role: string, m: number, reason = "end_turn") => event("session.thread_status_idle", m, { session_thread_id: t, agent_name: name(role), stop_reason: { type: reason } });
const thread = (id: string, role: string, m: number, cents: number, status = "idle"): any => ({ id, parent_thread_id: role === "manager" ? null : "m", agent: { name: name(role) }, status, created_at: at(m), updated_at: at(m), usage: { active_seconds: 60, list_cost: { amount: String(cents) } } });

/** What matters of the settings: the names, and how many of each the owner set. */
const settings = (counts: Record<string, number>): any => ({ team: { agents: Object.fromEntries(Object.entries(counts).map(([id, count]) => [id, { name: `${id[0]!.toUpperCase()}${id.slice(1)}`, like: id, count }])) } });
const crew = (counts: Record<string, number>) => new Activity(new Seats("site", settings(counts)));

test("a fresh copy for a new task is the same employee", () => {
  const a = crew({ developer: 2, designer: 1 });
  a.add([called("d1", "developer", 1), told("d1", "developer", 1), called("d2", "developer", 1), called("g1", "designer", 2)]);
  a.add([finished("d2", "developer", 5), finished("d1", "developer", 9), finished("g1", "designer", 9)]);
  // The next day the manager calls three new ones.
  a.add([called("g2", "designer", 20), called("d3", "developer", 21), called("d4", "developer", 22), told("d4", "developer", 22)]);
  assert.deepEqual(["d1", "d2", "g1", "g2", "d3", "d4"].map((t) => a.name(t)), ["Developer", "Developer 2", "Designer", "Designer", "Developer 2", "Developer"]);
  assert.equal(a.log.at(-1)!.to, "Developer");

  // What the copies did and cost is added up, and one that works is enough.
  const threads = [thread("m", "manager", 0, 300), thread("d1", "developer", 1, 100), thread("d2", "developer", 1, 50), thread("g1", "designer", 2, 10), thread("g2", "designer", 20, 20), thread("d3", "developer", 21, 5), thread("d4", "developer", 22, 7, "running")];
  assert.deepEqual(a.members(threads, true).map((m) => [m.name, m.state, m.costUsd!.toFixed(2), m.seconds, m.joinedAt]), [
    ["Manager", "waiting", "3.00", 60, at(0)],
    ["Developer", "working", "1.07", 120, at(1)],
    ["Developer 2", "done", "0.55", 120, at(1)],
    ["Designer", "done", "0.30", 120, at(2)],
  ]);
});

test("there is one more only when more of them really work at once", () => {
  const a = crew({ tester: 1 });
  a.add([called("t1", "tester", 1), called("t2", "tester", 2)]);
  assert.deepEqual([a.name("t1"), a.name("t2")], ["Tester", "Tester 2"]);
  // Both are free: the place the owner set comes first.
  a.add([finished("t2", "tester", 3), finished("t1", "tester", 4), called("t3", "tester", 5)]);
  assert.equal(a.name("t3"), "Tester");
});

test("a task that was cut off at the cap keeps its place, because it goes on", () => {
  const a = crew({ developer: 1 });
  a.add([called("d1", "developer", 1), finished("d1", "developer", 5, "budget_reached"), called("d2", "developer", 9)]);
  assert.equal(a.name("d2"), "Developer 2");
});

test("somebody who is called again while a copy sits at their place works beside them", () => {
  const a = crew({ developer: 2 });
  a.add([called("d1", "developer", 1), called("d2", "developer", 1), finished("d1", "developer", 3), finished("d2", "developer", 5), called("d3", "developer", 10), told("d1", "developer", 12)]);
  assert.deepEqual([a.name("d3"), a.name("d1")], ["Developer", "Developer 2"]);
  // Their steps are read later, and belong to who they were at that time.
  const step = (minute: number): any => event("agent.tool_use", minute, { name: "read", input: { file_path: `/w/${minute}.md` } });
  a.add([step(2), step(13)], "d1");
  assert.deepEqual(a.log.filter((e) => e.step).map((e) => [e.who, e.text]), [["Developer", "reads w/2.md"], ["Developer 2", "reads w/13.md"]]);
  assert.equal(a.members([thread("m", "manager", 0, 0), thread("d1", "developer", 1, 100, "running"), thread("d2", "developer", 1, 100), thread("d3", "developer", 10, 100, "running")], true).filter((m) => m.state === "working").length, 2);
});

test("the manager has no place among the others", () => {
  const seats = new Seats("site", settings({ developer: 1 }));
  seats.take(event("session.thread_status_running", 1, { session_thread_id: "m", agent_name: name("manager") }));
  seats.take(finished("m", "manager", 2));
  assert.equal(seats.has("m"), false);
});
