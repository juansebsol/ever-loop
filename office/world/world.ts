import type { Kind } from "../server/types.ts";
import { choose, count, LASTS, together, type Counts } from "./pastimes.ts";
import { BOARD, DOOR, LOUNGE, planFor, STROLL, type Desk, type Pastime, type Plan, type Point, type Rest, type RestSpot, type Spot } from "./plan.ts";
import { Race } from "./race.ts";
import { Rally } from "./rally.ts";

/**
 * The people in the office and what they are doing there. It knows nothing
 * about drawing: the scene reads positions and poses from it on every frame.
 */

/** What someone should be doing, as far as the session says. */
export interface Wanted extends Kind {
  name: string;
  state: "working" | "waiting" | "done";
  /** The latest step, in words. */
  doing: string;
}

export interface Talk {
  id: string;
  /** Null when the owner says it. */
  from: string | null;
  /** Null when it is said to everyone. */
  to: string | null;
  text: string;
}

export type Pose = "walk" | "type" | "read" | "think" | "talk" | "listen" | "stand" | Rest;

export interface Actor extends Spot, Kind {
  name: string;
  pose: Pose;
  state: Wanted["state"];
  doing: string;
  /** What it says, or what the owner says to it. */
  bubble: { id: string; text: string; owner: boolean } | null;
  path: Point[];
  goal: Goal | null;
  desk: Desk | null;
  /** Where they do something else, while there is no work for them. */
  rest: RestSpot<Pastime> | null;
  /** Until when they do that, or until when the manager stays where it is while waiting. */
  restUntil: number;
  /** When they get up to do something else. */
  getsUp: number;
}

interface Goal extends Spot {
  pose: Pose;
  /** Steps out of the door, and is gone. */
  leaves?: boolean;
}

interface Active extends Talk {
  at: Spot | null;
  /** Seconds of speaking left; null while people are on their way. */
  left: number | null;
  waited: number;
}

const WALK = 1.9;
/** The places at the board game. */
const GAMERS = LOUNGE.filter((s) => s.kind === "board game");
/** Seconds in which somebody who reads or plays alone would stop anyway, so they come along if others ask. */
const SOON = 45;
const same = (a: Spot | null, b: Spot | null) => a !== null && b !== null && a.x === b.x && a.z === b.z;

export class World {
  readonly actors = new Map<string, Actor>();
  /** How the desks stand. */
  plan: Plan;
  /** Those who went home, because the lounge is full. */
  readonly away = new Set<string>();
  /** Goes up when someone comes or goes. */
  version = 0;
  /** The id of what the manager told everyone last. It is on the board. */
  board: string | null = null;
  /** The games of those who have nothing to do. */
  readonly rally: Rally;
  readonly race: Race;
  /** Who is on the phone with the owner. They need a hand for it, so they do not play. */
  phone: string | null = null;
  /** How fast time passes. */
  pace = 1;
  /** Places instead of walks, for people who prefer less motion. */
  still = false;
  #wanted: Wanted[] = [];
  #queue: Talk[] = [];
  #active: Active[] = [];
  #now = 0;
  /** Before that, nobody else who rests begins with something new. */
  #calm = 0;
  readonly #random: () => number;

  constructor(random: () => number = Math.random, plan = planFor([])) {
    this.#random = random;
    this.race = new Race(random);
    this.rally = new Rally(random);
    this.plan = plan;
  }

  /** Other desks. Nobody has one after that, so say next who is there, and have them placed. */
  arrange(plan: Plan): void {
    this.plan = plan;
    for (const a of this.actors.values()) a.desk = null;
    this.version++;
  }

  /** Conversations under way or still to come. */
  get talks(): number {
    return this.#queue.length + this.#active.length;
  }

  say(talk: Talk): void {
    this.#queue.push(talk);
  }

  /** Forget all conversations, for example after a jump in time. */
  hush(): void {
    this.#queue = [];
    this.#active = [];
    for (const a of this.actors.values()) a.bubble = null;
  }

  /** Who should be here and doing what. With `placed`, everyone is there at once instead of walking. */
  want(people: Wanted[], placed = false): void {
    this.#wanted = people;
    const names = new Set(people.map((p) => p.name));
    for (const name of this.actors.keys()) if (!names.has(name)) this.#remove(name);
    for (const name of this.away) if (!names.has(name)) this.away.delete(name);
    for (const p of people) {
      const a = this.actors.get(p.name);
      if (a) {
        Object.assign(a, { agent: p.agent, role: p.role, color: p.color });
        a.doing = p.doing;
        if (a.state !== p.state) {
          a.state = p.state;
          a.restUntil = a.getsUp = 0;
          if (p.state === "done") a.desk = null;
        }
      } else if (placed || p.state !== "done" || !this.away.has(p.name)) {
        this.actors.set(p.name, { ...DOOR.outside, ...p, pose: "stand", bubble: null, path: [], goal: null, desk: null, rest: null, restUntil: 0, getsUp: 0 });
        this.away.delete(p.name);
        this.version++;
      }
    }
    this.#share([], placed);
    if (!placed && !this.still) return;
    if (placed) this.hush();
    // Those at work choose their desks before the others look for a place to rest.
    for (const a of [...this.actors.values()].sort((x, y) => Number(x.state === "done") - Number(y.state === "done"))) {
      if (!placed && a.goal) continue;
      a.goal = null;
      const goal = this.#goalOf(a);
      Object.assign(a, { goal, path: [], x: goal.x, z: goal.z, face: goal.face, pose: goal.pose });
      if (goal.leaves) this.#leave(a);
    }
  }

  tick(seconds: number): void {
    const dt = Math.min(seconds, 0.1) * this.pace;
    this.#now += dt;
    this.#talk(dt);
    for (const a of [...this.actors.values()]) {
      const talk = this.#active.find((t) => t.from === a.name || t.to === a.name);
      if (talk && this.#inTalk(a, talk, dt)) continue;
      const goal = this.#goalOf(a);
      if (!same(goal, a.goal)) a.path = this.plan.way(a, goal);
      a.goal = goal;
      if (!this.#walk(a, dt)) continue;
      if (goal.leaves) this.#leave(a);
      else {
        a.pose = goal.pose;
        this.#turn(a, goal.face, dt);
      }
    }
    this.#rotate();
    this.race.tick(this.still ? 0 : Math.min(seconds, 0.1), GAMERS.map((s) => {
      const a = [...this.actors.values()].find((x) => same(x, s));
      return a ? { name: a.name, plays: a.pose === "board game" && a.rest === s && a.name !== this.phone } : null;
    }));
  }

  /** Whether it is their turn to say something over a coffee. */
  chats(a: Actor, seconds: number): boolean {
    const other = [...this.actors.values()].find((x) => x !== a && x.pose === "chat");
    // Some have more to say than others.
    return other !== undefined && (Math.sin(seconds * 0.9) + 0.5 * Math.sin(seconds * 0.37) > 0) === (a.z < other.z);
  }

  #remove(name: string): void {
    this.actors.delete(name);
    this.version++;
    this.#queue = this.#queue.filter((t) => t.from !== name && t.to !== name);
    this.#active = this.#active.filter((t) => t.from !== name && t.to !== name);
  }

  #leave(a: Actor): void {
    this.away.add(a.name);
    this.#remove(a.name);
  }

  // -------------------------------------------------------------------------
  // Where people want to be

  #goalOf(a: Actor): Goal {
    if (a.state === "working") {
      a.desk ??= this.#freeDesk(a.agent);
      if (a.desk) return { ...a.desk.sit, pose: poseFor(a.doing) };
      return { ...BOARD, pose: "read" };
    }
    if (a.state === "waiting") {
      a.desk ??= this.#freeDesk(a.agent); // the desk stays theirs meanwhile
      if (a.goal && (a.path.length || this.#now < a.restUntil)) return a.goal;
      const others = STROLL.filter((s) => !same(s, a.goal) && !this.#taken(s, a));
      const { kind, ...spot } = others[Math.floor(this.#random() * others.length)] ?? STROLL.at(-1)!;
      a.restUntil = this.#now + 18 + this.#random() * 14;
      return { ...spot, pose: kind };
    }
    if (a.goal && this.#now < a.getsUp) return a.goal;
    if (!a.rest) return { ...DOOR.outside, pose: "stand", leaves: true };
    const { x, z, face, kind } = a.rest;
    return { x, z, face, pose: kind };
  }

  /** Now and then somebody has had enough of what they do. A game ends for all who play it, and there is always some time between two changes. */
  #rotate(): void {
    const resting = [...this.actors.values()].filter((a) => a.state === "done" && a.rest);
    const who = (kind: Pastime) => resting.filter((a) => a.rest!.kind === kind);
    const enough = (a: Actor) => a.restUntil <= this.#now;
    const players = who("table tennis");
    this.race.last = who("board game").some(enough);
    this.rally.last = players.some(enough) || players.length < 2 || !players.every((a) => a.pose === "table tennis" && same(a, a.rest));
    if (this.still || this.#now < this.#calm) return;
    for (const a of resting.filter(enough).sort((x, y) => x.restUntil - y.restUntil)) {
      const { kind } = a.rest!;
      const group = together(kind) ? who(kind) : [a];
      if ((kind === "board game" && !this.race.over) || (kind === "table tennis" && !this.rally.over) || group.some((x) => this.#busy(x))) continue;
      if (!this.#share(group)) for (const x of group) x.restUntil = this.#now + 30;
      this.#calm = this.#now + 11 + this.#random() * 11;
      return;
    }
  }

  /** On the way, in a conversation or on the phone. */
  #busy(a: Actor): boolean {
    return a.path.length > 0 || a.name === this.phone || this.#active.some((t) => t.from === a.name || t.to === a.name);
  }

  /** Finds something to do for those who rest and have nothing, and something else for those who have had `enough`. False if there is nothing else. */
  #share(enough: Actor[] = [], placed = false): boolean {
    const all = [...this.actors.values()];
    for (const a of all) if (a.state !== "done") a.rest = null;
    const resting = this.#wanted.map((p) => this.actors.get(p.name)).filter((a) => a?.state === "done") as Actor[];
    const coffee = !all.some((a) => a.state !== "done" && LOUNGE.some((s) => s.kind === "chat" && same(a.goal, s)));
    const n = Math.min(resting.length, LOUNGE.filter((s) => coffee || s.kind !== "chat").length);
    const having = resting.filter((a) => a.rest && !enough.includes(a));
    // Nobody is left alone in a game.
    let stay = having.filter((a) => !together(a.rest!.kind) || having.some((b) => b !== a && b.rest!.kind === a.rest!.kind));
    if (stay.length >= n) return true;

    const tired = enough[0]?.rest?.kind;
    const counted = (people: Actor[]) => count(people.map((a) => a.rest!.kind));
    const now = counted(stay);
    const free = stay.filter((a) => !this.#busy(a));
    const ways = (asks: Counts, joins = !this.race.last) => choose(n, now, { tired, asks, joins, coffee }, this.#random);
    // On a full floor there is only room if somebody else gets up too.
    const way = ways(counted(free.filter((a) => a.restUntil - this.#now < SOON))) ?? ways(counted(free)) ?? (tired ? null : ways(now, true));
    if (!way) return false;

    const asked: Actor[] = [];
    for (const kind of ["book", "console"] as const) {
      const here = stay.filter((a) => a.rest!.kind === kind).sort((a, b) => Number(this.#busy(a)) - Number(this.#busy(b)) || a.restUntil - b.restUntil);
      asked.push(...here.slice(0, way.asked[kind]));
    }
    stay = stay.filter((a) => !asked.includes(a));
    // What the others have had enough of comes first, because those who were asked choose first.
    const open = (Object.entries(way.to) as Array<[Pastime, number]>)
      .sort(([a], [b]) => Number(b === tired) - Number(a === tired))
      .flatMap(([kind, many]) => {
        const there = stay.filter((a) => a.rest!.kind === kind);
        const places = LOUNGE.filter((s) => s.kind === kind && !there.some((a) => a.rest === s));
        const until = there[0]?.restUntil ?? this.#until(kind, placed);
        return (together(kind) ? places : this.#mixed(places)).slice(0, many - there.length).map((spot) => ({ spot, until: together(kind) ? until : this.#until(kind, placed) }));
      });
    const others = resting.filter((a) => !stay.includes(a) && !asked.includes(a));
    const chosen = [...asked, ...this.#mixed(others.slice(0, open.length - asked.length))];
    for (const a of others) {
      // Whoever only lost the others stays, if somebody else comes.
      const mine = tired ? -1 : open.findIndex((o) => o.spot === a.rest);
      a.rest = mine < 0 ? null : a.rest;
      if (mine >= 0) a.restUntil = open.splice(mine, 1)[0]!.until;
    }
    let up = 0;
    for (const a of chosen) {
      if (a.rest && !asked.includes(a)) continue;
      const { spot, until } = open.shift()!;
      Object.assign(a, { rest: spot, restUntil: until });
      // Not all in the same moment.
      if (tired) a.getsUp = this.#now + (up++ + this.#random()) * 0.5;
    }
    return true;
  }

  /** When they will have had enough of it. Those who were here before the owner looked have done it for a while. */
  #until(kind: Pastime, placed: boolean): number {
    const [least, most] = LASTS[kind];
    const lasts = least + this.#random() * (most - least);
    return this.#now + (placed ? lasts * (0.2 + 0.8 * this.#random()) : lasts);
  }

  #mixed<T>(list: readonly T[]): T[] {
    return list.map((value) => ({ value, at: this.#random() })).sort((a, b) => a.at - b.at).map((x) => x.value);
  }

  #taken(spot: Spot, by: Actor): boolean {
    for (const a of this.actors.values()) if (a !== by && same(a.goal, spot)) return true;
    return false;
  }

  #freeDesk(agent: string): Desk | null {
    const taken = new Set([...this.actors.values()].map((a) => a.desk?.id));
    const free = this.plan.desks.filter((d) => !taken.has(d.id));
    return free.find((d) => d.agent === agent) ?? free.find((d) => d.role !== "manager") ?? null;
  }

  // -------------------------------------------------------------------------
  // Moving

  /** Go on along the path. True once there. */
  #walk(a: Actor, dt: number): boolean {
    if (this.still && a.path.length) {
      const end = a.path.at(-1)!;
      a.x = end.x;
      a.z = end.z;
      a.path = [];
    }
    let room = WALK * dt;
    while (a.path.length) {
      const next = a.path[0]!;
      const dx = next.x - a.x;
      const dz = next.z - a.z;
      const distance = Math.hypot(dx, dz);
      if (distance <= room) {
        a.x = next.x;
        a.z = next.z;
        a.path.shift();
        room -= distance;
        continue;
      }
      a.x += (dx / distance) * room;
      a.z += (dz / distance) * room;
      this.#turn(a, Math.atan2(dx, dz), dt);
      a.pose = "walk";
      return false;
    }
    return true;
  }

  #turn(a: Actor, face: number, dt: number): void {
    const off = Math.atan2(Math.sin(face - a.face), Math.cos(face - a.face));
    a.face += off * Math.min(1, dt * 9);
  }

  // -------------------------------------------------------------------------
  // Talking

  #talk(dt: number): void {
    // Two conversations can go on at once, but nobody is in two, and nobody hears things in the wrong order.
    const busy = new Set(this.#active.flatMap((t) => [t.from, t.to]).filter((n) => n !== null));
    this.#queue = this.#queue.filter((t) => {
      const who = [t.from, t.to].filter((n) => n !== null);
      const free = who.every((n) => !busy.has(n));
      for (const n of who) busy.add(n);
      if (!free) return true;
      if (who.every((n) => this.actors.has(n))) {
        this.#active.push({ ...t, at: null, left: null, waited: 0 });
        const listener = t.to === null ? null : this.actors.get(t.to)!;
        if (listener?.state === "waiting") this.#sitDown(listener);
      }
      return false;
    });

    for (const t of this.#active) {
      const from = t.from === null ? null : this.actors.get(t.from)!;
      const to = t.to === null ? null : this.actors.get(t.to)!;
      if (t.left === null) {
        t.waited += dt;
        const ready = [from, to].every((a) => !a || a.path.length === 0) && (t.at !== null || !from);
        // Someone who takes too long to get there is talked to from afar.
        if (!ready && t.waited < 14) continue;
        for (const a of [from, to]) {
          if (!a?.path.length) continue;
          a.path = [];
          a.goal = null;
        }
        t.left = Math.min(9, Math.max(3.5, t.text.length * 0.075));
        const speaker = from ?? to;
        if (speaker) speaker.bubble = { id: t.id, text: t.text, owner: !from };
        if (from?.role === "manager" && !to) this.board = t.id;
      } else {
        t.left -= dt;
        if (t.left <= 0) for (const a of [from, to]) if (a?.bubble?.id === t.id) a.bubble = null;
      }
    }
    this.#active = this.#active.filter((t) => t.left === null || t.left > 0);
  }

  /** Someone who waits goes back to the desk to hear a report. */
  #sitDown(a: Actor): void {
    a.desk ??= this.#freeDesk(a.agent);
    if (!a.desk) return;
    a.goal = { ...a.desk.sit, pose: "desk" };
    a.path = this.plan.way(a, a.goal);
    a.restUntil = this.#now + 20;
  }

  /** What a conversation asks of someone in it. False if they go on with their own things. */
  #inTalk(a: Actor, t: Active, dt: number): boolean {
    if (t.from === a.name) {
      if (t.left !== null) {
        a.pose = "talk";
        const to = t.to === null ? null : this.actors.get(t.to)!;
        this.#turn(a, to ? Math.atan2(to.x - a.x, to.z - a.z) : BOARD.face, dt);
        return true;
      }
      if (!t.at) {
        t.at = this.#meetingPlace(a, t.to);
        a.path = this.plan.way(a, t.at);
        a.goal = null;
      }
      if (this.#walk(a, dt)) a.pose = "stand";
      return true;
    }
    if (t.left === null) return false;
    // A visitor in front of the desk is looked at without turning the chair around.
    a.pose = "listen";
    const from = t.from === null ? null : this.actors.get(t.from)!;
    if (from) this.#turn(a, Math.atan2(from.x - a.x, from.z - a.z), dt);
    return true;
  }

  #meetingPlace(from: Actor, to: string | null): Spot {
    if (to === null) return BOARD;
    const other = this.actors.get(to)!;
    const used = this.#active.map((t) => t.at);
    const goal = other.goal ?? this.#goalOf(other);
    if (other.desk && same(goal, other.desk.sit)) return other.desk.visit.find((s) => !used.some((u) => same(u, s))) ?? other.desk.visit[0]!;
    // Next to where they are or where they are going, on the side the speaker comes from.
    const angle = Math.atan2(from.x - goal.x, from.z - goal.z);
    for (const turn of [0, 0.7, -0.7, 1.4, -1.4, 2.1, -2.1, Math.PI]) {
      const spot = { x: goal.x + Math.sin(angle + turn) * 1.05, z: goal.z + Math.cos(angle + turn) * 1.05, face: angle + turn + Math.PI };
      if (this.plan.isFree(spot)) return spot;
    }
    return { ...DOOR.inside };
  }
}

function poseFor(doing: string): Pose {
  if (/^(reads|opens|searches)\b/.test(doing)) return "read";
  return /^waits\b/.test(doing) ? "think" : "type";
}
