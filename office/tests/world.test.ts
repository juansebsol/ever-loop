import { test } from "node:test";
import assert from "node:assert/strict";
import { DESKS, DOOR, isFree, LOUNGE, STROLL, way, type Point } from "../world/plan.ts";
import { Stage } from "../world/stage.ts";
import { World, type Wanted } from "../world/world.ts";
import type { FeedItem, OfficeState, ScreenItem, SessionInfo } from "../server/types.ts";

const MANAGER: Wanted = { name: "Manager", role: "manager", state: "working", doing: "" };
const DEVELOPER: Wanted = { name: "Developer", role: "developer", state: "working", doing: "writes app.ts" };

function run(w: { tick(s: number): void }, seconds: number, each: () => void = () => {}): void {
  for (let i = 0; i < seconds * 60; i++) {
    w.tick(1 / 60);
    each();
  }
}

test("every place in the office can be reached without walking through furniture", () => {
  const places: Point[] = [...DESKS.flatMap((d) => [d.sit, ...d.visit]), ...LOUNGE, ...STROLL];
  for (const to of places) {
    const path = way(DOOR.outside, to);
    assert.deepEqual(path.at(-1), { x: to.x, z: to.z });
    assert.ok(Math.hypot(to.x - path.at(-2)!.x, to.z - path.at(-2)!.z) < 0.9, `the last step to ${JSON.stringify(to)} is ${JSON.stringify(path.slice(-2))}`);
    let from: Point = DOOR.inside;
    for (const p of path.slice(1, -1)) {
      for (let k = 1; k < 20; k++) assert.ok(isFree({ x: from.x + ((p.x - from.x) * k) / 20, z: from.z + ((p.z - from.z) * k) / 20 }), `blocked on the way to ${JSON.stringify(to)}`);
      from = p;
    }
  }
});

test("a new person comes in through the door and sits down at a desk of their role", () => {
  const w = new World(() => 0.5);
  w.want([MANAGER], true);
  assert.equal(w.actors.get("Manager")!.pose, "type");
  w.want([MANAGER, DEVELOPER]);
  const dev = w.actors.get("Developer")!;
  assert.equal(dev.x, DOOR.outside.x);
  w.tick(1 / 60);
  assert.equal(dev.pose, "walk");
  run(w, 14);
  assert.equal(dev.desk!.role, "developer");
  assert.deepEqual([dev.x, dev.z, dev.pose], [dev.desk!.sit.x, dev.desk!.sit.z, "type"]);
});

test("when the office opens, everyone clocks in: one after the other, with a tin head on until they are there", () => {
  const stage = new Stage(new World(() => 0.5));
  stage.shut = true;
  const session = { id: "sesn_1", mode: "build", running: true, people: [
    { name: "Manager", role: "manager", joinedAt: "2026-01-01T10:00:00Z", state: "working" },
    { name: "Developer", role: "developer", joinedAt: "2026-01-01T10:01:00Z", state: "working" },
    { name: "Tester", role: "tester", joinedAt: "2026-01-01T10:02:00Z", state: "done" },
  ] } as unknown as SessionInfo;
  stage.receive({ session, team: [], feed: [], screens: [] } as unknown as OfficeState);
  const people = [...stage.world.actors.values()];
  const places = people.map((a) => [a.x, a.z, a.pose]);
  run(stage, 2);
  assert.deepEqual(people.map((a) => [a.x, a.z, a.pose]), places, "nothing moves behind the closed door");

  stage.open();
  assert.ok(people.every((a) => a.x === DOOR.outside.x && a.clanker && a.queues > 0));
  const inside: string[] = [];
  run(stage, 14, () => {
    for (const a of people) {
      if (a.x > DOOR.inside.x && !inside.includes(a.name)) inside.push(a.name);
      if (a.pose === "walk") assert.ok(a.clanker);
    }
  });
  assert.deepEqual(inside, people.map((a) => a.name));
  assert.deepEqual(people.map((a) => [a.x, a.z, a.pose]), places);
  assert.ok(people.every((a) => !a.clanker));
  stage.open();
  assert.deepEqual(people.map((a) => [a.x, a.z, a.pose]), places, "the office opens once");
});

test("the manager walks over, says it, and goes back to work", () => {
  const w = new World(() => 0.5);
  w.want([MANAGER, DEVELOPER], true);
  w.say({ id: "1", from: "Manager", to: "Developer", text: "Build the page" });
  const [manager, dev] = [w.actors.get("Manager")!, w.actors.get("Developer")!];
  let spokeAt: Point | null = null;
  run(w, 25, () => {
    if (manager.bubble && !spokeAt) {
      spokeAt = { x: manager.x, z: manager.z };
      assert.equal(manager.bubble.text, "Build the page");
      assert.ok(Math.hypot(dev.x - manager.x, dev.z - manager.z) < 2, "stands next to the developer");
    }
  });
  assert.ok(spokeAt, "it was said");
  assert.equal(manager.bubble, null);
  assert.deepEqual([manager.pose, dev.pose, w.talks], ["type", "type", 0]);
});

test("nobody is in two conversations at once, and all of them are held in order", () => {
  const w = new World(() => 0.5);
  const others = [1, 2, 3].map((n): Wanted => ({ ...DEVELOPER, name: `Developer ${n}` }));
  w.want([MANAGER, ...others], true);
  for (const o of others) w.say({ id: `task ${o.name}`, from: "Manager", to: o.name, text: "Do it" });
  for (const o of others) w.say({ id: `report ${o.name}`, from: o.name, to: "Manager", text: "Done" });
  const heard: string[] = [];
  run(w, 150, () => {
    const said = [...w.actors.values()].flatMap((a) => (a.bubble ? [a.bubble.id] : []));
    assert.ok(said.length <= 1, said.join(" and "));
    if (said[0] && !heard.includes(said[0])) heard.push(said[0]);
  });
  assert.deepEqual(heard, ["task Developer 1", "task Developer 2", "task Developer 3", "report Developer 1", "report Developer 2", "report Developer 3"]);
  assert.equal(w.talks, 0);
});

test("when the lounge is full, the others go home, and come back for new work", () => {
  const w = new World(() => 0.5);
  const team = (state: Wanted["state"]) => [{ ...MANAGER, state }, ...Array.from({ length: 16 }, (_, i): Wanted => ({ name: `Researcher ${i}`, role: "researcher", state, doing: "" }))];
  w.want(team("done"), true);
  assert.equal(w.actors.size, LOUNGE.length);
  assert.equal(w.away.size, 17 - LOUNGE.length);
  assert.ok(w.actors.has("Manager"));
  assert.equal(new Set([...w.actors.values()].map((a) => `${a.x} ${a.z}`)).size, LOUNGE.length, "everyone has a place of their own");
  const back = [...w.away][0]!;
  w.want(team("done").map((p) => (p.name === back ? { ...p, state: "working" } : p)));
  assert.ok(w.actors.has(back));
});

const at = (s: number) => new Date(Date.parse("2026-12-22T10:00:00Z") + s * 1000).toISOString();
const PEOPLE: SessionInfo["people"] = [
  { name: "Manager", role: "manager", joinedAt: at(0), state: "waiting", seconds: 60, costUsd: 1 },
  { name: "Developer", role: "developer", joinedAt: at(60), state: "working", seconds: 60, costUsd: 1 },
];
const SESSION = { id: "s1", topic: "bakery", title: "Bakery", mode: "build", running: true, createdAt: at(0), people: PEOPLE } as SessionInfo;
const FEED: FeedItem[] = [
  { seq: 1, id: "e1", at: at(5), who: "Manager", text: "reads README.md", step: true },
  { seq: 2, id: "e2", at: at(60), who: "Manager", to: "Developer", text: "Build the page", headline: "Build the page" },
  { seq: 3, id: "e3", at: at(100), who: "Developer", text: "writes app.ts", step: true },
  { seq: 4, id: "e4", at: at(900), who: "Developer", to: "Manager", text: "The page is done", headline: "The page is done" },
];
const state = (patch: Partial<OfficeState>) => ({ session: SESSION, feed: [], screens: [], team: [], ...patch }) as OfficeState;

test("live, only what was just said is acted out", () => {
  const s = new Stage(new World(() => 0.5));
  s.receive(state({ feed: FEED.slice(0, 3) }), Date.parse(at(600)));
  assert.equal(s.world.talks, 0, "the task was given ten minutes ago");
  assert.deepEqual(s.people.map((p) => [p.name, p.state, p.doing]), [["Manager", "waiting", ""], ["Developer", "working", "writes app.ts"]]);
  s.receive(state({ feed: FEED.slice(3) }), Date.parse(at(905)));
  assert.equal(s.world.talks, 1);
  s.receive(state({}), Date.parse(at(908)));
  assert.equal(s.world.talks, 1, "it is told once");
  assert.equal(s.feed.length, 4);
});

test("a session watched again shows everything in order, and ends with everyone resting", () => {
  const s = new Stage(new World(() => 0.5));
  s.receive(state({ feed: FEED }), Date.parse(at(2000)));
  s.watch({ session: SESSION, feed: FEED, screens: [] });
  assert.deepEqual([...s.world.actors.keys()], ["Manager"], "the developer has not come yet");
  const heard: string[] = [];
  let working = false;
  run(s, 120, () => {
    for (const a of s.world.actors.values()) if (a.bubble && !heard.includes(a.bubble.id)) heard.push(a.bubble.id);
    working ||= s.people.find((p) => p.name === "Developer")?.doing === "writes app.ts";
  });
  assert.deepEqual(heard, ["e2", "e4"]);
  assert.ok(working);
  assert.equal(s.replay!.playing, false);
  assert.deepEqual(s.people.map((p) => p.state), ["done", "done"]);
  s.backToNow();
  assert.deepEqual(s.people.map((p) => p.state), ["waiting", "working"]);
});

test("a computer shows what was on it at the moment that is watched", () => {
  const picture = (id: string, seconds: number): ScreenItem => ({ id, at: at(seconds), who: "Developer", kind: "picture", title: `/shots/${id}.png` });
  const [early, late] = [picture("p1", 300), picture("p2", 800)];
  const s = new Stage(new World(() => 0.5));
  assert.equal(s.computers().size, 0, "nobody was here yet");
  // Lists of different people are read at the same time, so the order is not the order in time.
  s.receive(state({ feed: FEED, screens: [late, early] }), Date.parse(at(2000)));
  assert.equal(s.seen, 2);
  assert.deepEqual(s.screenOf("Developer").map((i) => i.id), ["p2", "p1"]);
  assert.equal(s.pictures.get("Developer")?.id, "p2");
  assert.deepEqual([...s.computers()], [["manager", "Manager"], ["developer 0", "Developer"]]);

  s.watch({ session: SESSION, feed: FEED, screens: [late, early] });
  assert.deepEqual(s.screenOf("Developer"), []);
  s.seek(Date.parse(at(500)));
  assert.deepEqual(s.screenOf("Developer").map((i) => i.id), ["p1"]);
  assert.equal(s.pictures.get("Developer")?.id, "p1");
  s.backToNow();
  assert.equal(s.pictures.get("Developer")?.id, "p2");
});
