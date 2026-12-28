import { test } from "node:test";
import assert from "node:assert/strict";
import { count, together } from "../world/pastimes.ts";
import { DOOR, LOUNGE, MAX_DESKS, planFor, STROLL, type Point, type Team } from "../world/plan.ts";
import { ENDS, openingAt, SEEN } from "../world/opening.ts";
import { fromTo } from "../world/look.ts";
import { Stage, teamOf } from "../world/stage.ts";
import { World, type Wanted } from "../world/world.ts";
import type { FeedItem, FloorInfo, Kind, OfficeState, Role, ScreenItem, SessionInfo } from "../server/types.ts";

const ready = (role: Role): Kind => ({ agent: role, role, color: null });
const own = (agent: string, color: Kind["color"] = "teal"): Kind => ({ agent, role: null, color });
const MANAGER: Wanted = { ...ready("manager"), name: "Manager", state: "working", doing: "" };
const DEVELOPER: Wanted = { ...ready("developer"), name: "Developer", state: "working", doing: "writes app.ts" };
const WEBSITES: Team = [{ ...ready("manager"), count: 1 }, { ...ready("researcher"), count: 2 }, { ...ready("designer"), count: 1 }, { ...ready("developer"), count: 2 }, { ...ready("tester"), count: 1 }];
const TEAMS: Record<string, Team> = {
  "the website team": WEBSITES,
  "a manager alone": [{ ...ready("manager"), count: 1 }],
  "agents of the owner": [{ ...ready("manager"), count: 1 }, { ...own("strategist"), count: 1 }, { ...own("copywriter", "pink"), count: 2 }, { ...ready("designer"), count: 1 }, { ...own("editor", "indigo"), count: 3 }],
  "a full floor": [{ ...ready("manager"), count: 1 }, { ...own("writer"), count: 5 }, { ...ready("developer"), count: 5 }, { ...own("checker", "olive"), count: 1 }],
};
const office = () => new World(() => 0.5, planFor(WEBSITES));

function run(w: { tick(s: number): void }, seconds: number, each: () => void = () => {}): void {
  for (let i = 0; i < seconds * 60; i++) {
    w.tick(1 / 60);
    each();
  }
}

for (const [who, team] of Object.entries(TEAMS)) {
  test(`${who}: everyone has a desk, and every place can be reached without walking through furniture`, () => {
    const { desks, isFree, way } = planFor(team);
    const others = team.reduce((sum, a) => sum + (a.role === "manager" ? 0 : a.count), 0);
    assert.equal(desks.length, 1 + Math.min(others, MAX_DESKS));
    for (const a of team) if (a.role !== "manager") assert.deepEqual(desks.filter((d) => d.agent === a.agent).map((d) => d.id).sort(), Array.from({ length: a.count }, (_, n) => `${a.agent} ${n}`));
    for (const [i, a] of desks.entries()) for (const b of desks.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 0.7, `${a.id} stands in ${b.id}`);

    const places: Point[] = [...desks.flatMap((d) => [d.sit, ...d.visit]), ...LOUNGE, ...STROLL];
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
}

test("the same team always sits the same way, whoever asks", () => {
  assert.equal(planFor(WEBSITES), planFor(structuredClone(WEBSITES) as Team));
  assert.equal(planFor(TEAMS["a manager alone"]!).table, true);
  assert.equal(planFor(WEBSITES).table, false);
});

test("a new person comes in through the door and sits down at a desk of their role", () => {
  const w = office();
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

test("nobody moves before the office opens", () => {
  const stage = new Stage(office());
  stage.shut = true;
  const session = { id: "sesn_1", mode: "build", running: true, people: [
    { ...ready("manager"), name: "Manager", joinedAt: "2026-01-01T10:00:00Z", state: "working" },
    { ...ready("developer"), name: "Developer", joinedAt: "2026-01-01T10:01:00Z", state: "working" },
  ] } as unknown as SessionInfo;
  stage.receive({ session, floor: "websites", building: null, loading: false, feed: [], screens: [] } as unknown as OfficeState);
  const manager = stage.world.actors.get("Manager")!;
  const place = [manager.x, manager.z];
  assert.deepEqual(place, [manager.desk!.sit.x, manager.desk!.sit.z], "they are at their desks already");
  stage.world.say({ id: "1", from: "Manager", to: "Developer", text: "Build the page" });
  run(stage, 3);
  assert.deepEqual([manager.x, manager.z], place);
  stage.shut = false;
  run(stage, 3);
  assert.notDeepEqual([manager.x, manager.z], place);
});

test("the office opens: the sign, its name, a window, and then nothing is in front of it", () => {
  const all = Array.from({ length: Math.round(ENDS * 60) + 1 }, (_, i) => openingAt(i / 60));
  const [first, last] = [all[0]!, all.at(-1)!];
  assert.deepEqual([first.pen, first.name, first.window, first.zoom, first.near, first.sheet], [0, 0, 0, 1, 1, 1]);
  assert.deepEqual([last.pen, last.name, last.window, last.near, last.sheet], [1, 0, 1, 0, 0]);
  const named = all.filter((m) => m.name > 0);
  assert.ok(named.every((m) => m.pen > 0.5 && m.name <= 1), "first the sign, then the name");
  assert.ok(named.some((m) => m.name > 0.99), "the name can be read");
  for (let i = 1; i < all.length; i++) for (const k of ["pen", "window", "zoom"] as const) assert.ok(all[i]![k] >= all[i - 1]![k], k);
  assert.ok(openingAt(SEEN).window === 1 && openingAt(SEEN).sheet === 1);
});

test("the manager walks over, says it, and goes back to work", () => {
  const w = office();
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
  const w = office();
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

/** The same numbers every time. */
const numbers = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const resting = (n: number, busy: number[] = []) => Array.from({ length: n }, (_, i): Wanted => ({ ...(i ? { ...DEVELOPER, name: `Developer ${i}` } : MANAGER), state: busy.includes(i) ? "working" : "done" }));
const doing = (w: World) => count([...w.actors.values()].flatMap((a) => (a.rest ? [a.rest.kind] : [])));
/** Nobody alone in a game or a chat, and nobody on somebody else's place. */
function fits(w: World, n: number): void {
  const all = doing(w);
  for (const kind of ["board game", "table tennis", "chat"] as const) assert.notEqual(all[kind], 1, `${n} people: ${kind}`);
  const places = [...w.actors.values()].flatMap((a) => a.rest ?? []);
  assert.equal(places.length, n);
  assert.equal(new Set(places).size, n);
}

test("whoever rests has something to do, nobody is added for it, and nobody is left alone in a game", () => {
  for (let n = 1; n <= LOUNGE.length; n++) {
    for (let seed = 1; seed < 9; seed++) {
      const w = new World(numbers(seed), planFor(WEBSITES));
      w.want(resting(n), true);
      assert.equal(w.actors.size, n);
      fits(w, n);
      for (const a of w.actors.values()) assert.equal(a.pose, a.rest!.kind);
    }
  }
});

test("when somebody gets work, only those who played with them do something else", () => {
  for (let seed = 1; seed < 40; seed++) {
    const w = new World(numbers(seed), planFor(WEBSITES));
    w.want(resting(5), true);
    const before = new Map([...w.actors.values()].map((a) => [a, a.rest!]));
    const called = [...w.actors.values()][seed % 5]!;
    const number = called.role === "manager" ? 0 : Number(called.name.slice(-1));
    w.want(resting(5, [number]));
    assert.equal(called.rest, null);
    fits(w, 4);
    const { kind } = before.get(called)!;
    const left = together(kind) ? [...before].filter(([a, r]) => a !== called && r.kind === kind).length : 0;
    // One who is left alone may ask somebody along who reads or plays alone.
    for (const [a, rest] of before) if (a !== called && left !== 1) assert.equal(a.rest, rest);
    for (const [a, rest] of before) if (a !== called && a.rest !== rest) assert.ok(rest.kind === kind || !together(rest.kind));
    w.want(resting(5));
    fits(w, 5);
  }
});

test("they do something else now and then: a game ends for all who play it, and never two things at once", () => {
  for (const n of [1, 2, 4, 7, 13]) {
    const w = new World(numbers(n), planFor(WEBSITES));
    w.want(resting(n), true);
    const did = new Map([...w.actors.values()].map((a) => [a, new Set([a.rest!.kind])]));
    let before = new Map([...w.actors.values()].map((a) => [a, a.rest!]));
    let last = -Infinity;
    let changes = 0;
    for (let i = 0; i < 60 * 60 * 20; i++) {
      w.tick(1 / 60);
      const moved = [...before].filter(([a, rest]) => a.rest !== rest);
      if (!moved.length) continue;
      const now = i / 60;
      fits(w, n);
      assert.ok(now - last > 10, `${n} people: two changes in ${(now - last).toFixed(1)} seconds`);
      // Everybody in a game stops with it, and nobody leaves one that goes on.
      const over = new Set(moved.map(([, rest]) => rest.kind).filter(together));
      assert.ok(over.size <= 1);
      for (const [a, rest] of before) if (over.has(rest.kind)) assert.notEqual(a.rest!.kind, rest.kind);
      for (const [a] of moved) did.get(a)!.add(a.rest!.kind);
      [before, last] = [new Map([...before.keys()].map((a) => [a, a.rest!])), now];
      changes++;
    }
    assert.ok(changes > 10, `${changes} changes in 20 minutes`);
    for (const [a, kinds] of did) assert.ok(kinds.size >= (n === 1 ? 2 : 4), `${a.name} only did ${[...kinds].join(", ")}`);
  }
});

test("nobody gets up in the middle of a board game, on the phone, or when less motion is wanted", () => {
  const w = new World(numbers(3), planFor(WEBSITES));
  w.want(resting(6), true);
  const players = () => [...w.actors.values()].filter((a) => a.rest?.kind === "board game");
  while (players().length < 2) run(w, 5);
  const group = players();
  run(w, 8);
  for (const a of group) a.restUntil = 0;
  const wins = { seen: false };
  for (let i = 0; i < 60 * 200 && group.every((a) => a.rest!.kind === "board game"); i++) {
    w.tick(1 / 60);
    wins.seen ||= w.race.winner !== null;
  }
  assert.ok(wins.seen, "somebody has won before");
  assert.ok(group.every((a) => a.rest!.kind !== "board game"));

  const alone = new World(numbers(1), planFor(WEBSITES));
  alone.want(resting(1), true);
  const [a] = [...alone.actors.values()];
  const { rest } = a!;
  alone.phone = a!.name;
  run(alone, 300);
  assert.equal(a!.rest, rest);
  [alone.phone, alone.still] = [null, true];
  run(alone, 300);
  assert.equal(a!.rest, rest);
  alone.still = false;
  run(alone, 5);
  assert.notEqual(a!.rest, rest);
});

test("when the lounge is full, the others go home, and come back for new work", () => {
  const w = office();
  const team = (state: Wanted["state"]) => [{ ...MANAGER, state }, ...Array.from({ length: 16 }, (_, i): Wanted => ({ ...ready("researcher"), name: `Researcher ${i}`, state, doing: "" }))];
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
  { ...ready("manager"), name: "Manager", joinedAt: at(0), state: "waiting", seconds: 60, costUsd: 1 },
  { ...ready("developer"), name: "Developer", joinedAt: at(60), state: "working", seconds: 60, costUsd: 1 },
];
const SESSION = { id: "s1", topic: "bakery", title: "Bakery", mode: "build", running: true, createdAt: at(0), people: PEOPLE } as SessionInfo;
const FEED: FeedItem[] = [
  { seq: 1, id: "e1", at: at(5), who: "Manager", text: "reads README.md", step: true },
  { seq: 2, id: "e2", at: at(60), who: "Manager", to: "Developer", text: "Build the page", headline: "Build the page" },
  { seq: 3, id: "e3", at: at(100), who: "Developer", text: "writes app.ts", step: true },
  { seq: 4, id: "e4", at: at(900), who: "Developer", to: "Manager", text: "The page is done", headline: "The page is done" },
];
const state = (patch: Partial<OfficeState>) => ({ session: SESSION, floor: "websites", building: null, loading: false, feed: [], screens: [], ...patch }) as OfficeState;

test("live, only what was just said is acted out", () => {
  const s = new Stage(office());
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
  const s = new Stage(office());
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
  const s = new Stage(office());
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

const floor = (id: string, team: Team): FloorInfo =>
  ({ id, name: id, work: "anything", closed: null, atWork: [], waiting: [], agents: team.map((a) => ({ ...a, name: a.role === "manager" ? "Manager" : a.agent, can: [], job: null, model: "", effort: "" })) }) as unknown as FloorInfo;
const FLOORS = [floor("websites", WEBSITES), floor("marketing", TEAMS["agents of the owner"]!)];
const on = (id: string, patch: Partial<OfficeState> = {}) => state({ floor: id, building: { floors: FLOORS } as OfficeState["building"], session: null, ...patch });

test("the board shows what the manager told everybody, when they have said it, with the picture of that moment", () => {
  const s = new Stage(office());
  const say = (seq: number, seconds: number, text: string, more: Partial<FeedItem> = {}): FeedItem => ({ seq, id: `n${seq}`, at: at(seconds), who: "Manager", text, headline: text, ...more });
  const shot = (id: string, seconds: number): ScreenItem => ({ id, at: at(seconds), who: "Developer", kind: "picture", title: id });
  s.receive(state({ session: null }));
  assert.deepEqual([s.news.session, s.news.told], [null, []]);

  const feed = [say(1, 60, "The plan is ready"), say(2, 70, "Build the page", { to: "Developer" }), say(3, 300, "The page stands"), say(4, 310, "Go on", { who: "You" })];
  s.receive(state({ feed, screens: [shot("p2", 500), shot("p1", 200)] }), Date.parse(at(1000)));
  assert.deepEqual(s.news.told.map((u) => u.text), ["The plan is ready", "The page stands"]);
  assert.deepEqual([s.news.topic, s.news.ended, s.news.picture], ["bakery", null, "p1"], "a picture from later belongs to the next update");

  // Said just now: the manager walks to the board first.
  s.receive(state({ feed: [say(5, 1500, "All is checked")] }), Date.parse(at(1505)));
  assert.equal(s.news.told.at(-1)!.text, "The page stands");
  run(s, 20);
  assert.deepEqual([s.news.told.at(-1), s.news.picture], [{ at: Date.parse(at(1500)), text: "All is checked" }, "p2"]);
  s.receive(state({ session: { ...SESSION, running: false } }), Date.parse(at(1600)));
  assert.equal(s.news.ended, Date.parse(at(1500)));

  s.watch({ session: SESSION, feed: s.feed, screens: [shot("p1", 200)] });
  assert.deepEqual([s.news.told, s.news.ended], [[], null], "watched again, it is empty at first");
  s.seek(Date.parse(at(400)));
  assert.deepEqual([s.news.told.length, s.news.picture], [2, "p1"]);
});

test("going to another floor closes one, opens the other, and shows its own team at its own desks", () => {
  const s = new Stage(office());
  s.receive(on("websites"));
  assert.equal(s.lid, 1, "the first floor is open from the start");
  assert.deepEqual([...s.world.actors.keys()].sort(), teamOf(FLOORS[0]!).map((p) => p.name).sort());
  assert.equal(s.level, 0);

  s.go("marketing");
  run(s, 0.2);
  assert.ok(s.lid < 1 && s.lid > 0);
  s.receive(on("marketing"));
  assert.equal(s.floor!.id, "websites", "the old floor stays until it is closed");
  let both = false;
  run(s, 2, () => (both ||= s.floor!.id === "marketing" && s.world.actors.has("developer")));
  assert.equal(both, false, "nobody of the old team is seen on the new floor");
  assert.deepEqual([s.lid, s.level, s.floor!.id], [1, 1, "marketing"]);
  assert.deepEqual(s.people.map((p) => p.name).sort(), teamOf(FLOORS[1]!).map((p) => p.name).sort());
  assert.equal(s.world.plan.desks.length, 8);

  s.go(null);
  run(s, 2);
  assert.equal(s.lid, 0, "seen from outside, every floor is closed");
  s.go("marketing");
  run(s, 2);
  assert.equal(s.lid, 1);
});

test("a floor that was closed for good cannot be visited any more", () => {
  const s = new Stage(office());
  s.receive(on("websites"));
  s.go("marketing");
  s.receive(on("marketing"));
  run(s, 2);
  s.receive(on("websites", { building: { floors: [FLOORS[0]!, { ...FLOORS[1]!, closed: at(0) }] } as OfficeState["building"] }));
  run(s, 2);
  assert.deepEqual([s.going, s.floor!.id, s.lid, s.storeys.length], ["websites", "websites", 1, 1]);
});

test("another session on the same floor starts with updates of its own", () => {
  const s = new Stage(office());
  s.receive(on("websites", { session: SESSION, feed: FEED }), Date.parse(at(2000)));
  assert.equal(s.feed.length, 4);
  s.receive(on("websites", { session: { ...SESSION, id: "s2" }, feed: [{ ...FEED[0]!, id: "other" }] }), Date.parse(at(2000)));
  assert.deepEqual(s.feed.map((f) => f.id), ["other"]);
});

test("a floor that rests shows the team the owner set, also when more were needed for a while", () => {
  const s = new Stage(office());
  const people = ["developer", "developer 2", "developer 3"].map((name) => ({ ...ready("developer"), name, joinedAt: at(0), state: "done", seconds: 60, costUsd: 1 }));
  const session = { ...SESSION, people } as SessionInfo;
  s.receive(on("websites", { session }));
  assert.ok(s.people.some((p) => p.name === "developer 3"), "while the session runs, nobody is hidden");
  assert.equal(s.world.plan.desks.filter((d) => d.agent === "developer").length, 3);
  s.receive(on("websites", { session: { ...session, running: false } }));
  assert.deepEqual(s.people.map((p) => p.name).sort(), teamOf(FLOORS[0]!).map((p) => p.name).sort());
  assert.equal(s.world.plan.desks.filter((d) => d.agent === "developer").length, 2);
});

test("someone new on the floor comes in through the door, and gets a desk", () => {
  const s = new Stage(office());
  s.receive(on("websites"));
  const more = floor("websites", [...WEBSITES, { ...own("translator"), count: 1 }]);
  s.receive(on("websites", { building: { floors: [more, FLOORS[1]!] } as OfficeState["building"] }));
  const translator = s.world.actors.get("translator")!;
  assert.equal(translator.x, DOOR.outside.x);
  assert.ok(s.world.plan.desks.some((d) => d.agent === "translator"));
  assert.ok([...s.world.actors.values()].every((a) => a === translator || a.x > DOOR.inside.x - 0.5), "the others are not sent out");
});

test("a floor can call its manager something else", () => {
  const studio = { managerName: "Studio Manager" };
  assert.equal(fromTo({ who: "Video Editor", to: "Manager" }, studio), "Video Editor to Studio Manager");
  assert.equal(fromTo({ who: "Manager" }, studio), "Studio Manager");
  assert.equal(fromTo({ who: "You", to: "Manager" }, null), "You to Manager");
});
