import type { BuildingInfo, FeedItem, FloorInfo, Kind, OfficeState, Person, ScreenItem, SessionInfo, Story } from "../server/types.ts";
import { planFor, type Team } from "./plan.ts";
import { World, type Wanted } from "./world.ts";

/**
 * Turns what happens in a session into what happens in the office: live, or
 * from the beginning when a session is watched again. It also knows which floor
 * of the building is open: one at a time, and none while the way leads to another.
 */

/** A message older than this is read in the updates; nobody walks over to say it again. */
const FRESH_MS = 90_000;
/** Seconds of the session per second of watching, while nobody talks. */
const REPLAY_SPEED = 30;
/** A manager who did nothing for this long is waiting for the others. */
const BUSY_MS = 25_000;
/** How long it takes to open or close a floor. */
const LID_SECONDS = 0.65;

export interface Replay {
  session: SessionInfo;
  feed: FeedItem[];
  screens: ScreenItem[];
  from: number;
  to: number;
  /** The moment of the session that is shown. */
  at: number;
  playing: boolean;
  speed: number;
}

/** Someone as shown now, live or at a moment of a session watched again. */
export interface Seen extends Wanted {
  seconds: number | null;
  costUsd: number | null;
  stopped: boolean;
}

/** What is on the board on the wall. */
export interface News {
  /** The session it is from, and what that worked on. Null when nothing was ever done on the floor. */
  session: string | null;
  topic: string | null;
  from: number;
  /** Null while the team works. */
  ended: number | null;
  /** What the manager told everybody, oldest first. The last one is the news. */
  told: Array<{ at: number; text: string }>;
  /** The newest picture on the team's computers when it was said. */
  picture: string | null;
}

/** Whether the manager said this to everybody. */
const isNews = (f: FeedItem) => Boolean(f.headline) && f.who === "Manager" && !f.to;

export class Stage {
  readonly world: World;
  state: OfficeState | null = null;
  /** Everything of the session shown live, in the order it happened. */
  feed: FeedItem[] = [];
  seq = 0;
  /** What was on their computers, in the order it became known. */
  #screens: ScreenItem[] = [];
  /** The last picture each of them looked at, up to the moment shown. */
  pictures = new Map<string, ScreenItem>();
  people: Seen[] = [];
  replay: Replay | null = null;
  /** Goes up when something changed that is shown outside the 3D view. */
  version = 0;
  /** The floor the owner wants to see. Null: the whole building. */
  going: string | null = null;
  /** How far the floor in `state` is open: 0 closed, 1 open. */
  lid = 0;
  /** What was read of another floor, while the last one still closes. */
  #arriving: OfficeState | null = null;
  /** Nothing moves before the office opens. */
  shut = false;
  #told = new Set<string>();
  #next = 0;

  constructor(world = new World()) {
    this.world = world;
  }

  /** The session shown, live or watched again. */
  get session(): SessionInfo | null {
    return this.replay?.session ?? this.state?.session ?? null;
  }

  /** The building as it was read last, also on the way to another floor. */
  get building(): BuildingInfo | null {
    return (this.#arriving ?? this.state)?.building ?? null;
  }

  /** The floors in use, from the ground up. */
  get storeys(): FloorInfo[] {
    return this.building?.floors.filter((f) => !f.closed) ?? [];
  }

  /** The floor that is open, or was open last. */
  get floor(): FloorInfo | null {
    return this.building?.floors.find((f) => f.id === this.state?.floor) ?? null;
  }

  /** How many floors are below it. */
  get level(): number {
    return Math.max(0, this.storeys.findIndex((f) => f.id === this.state?.floor));
  }

  /** Go to a floor, or step back to see the whole building. */
  go(floor: string | null): void {
    if (this.replay) this.backToNow();
    this.going = floor;
    this.version++;
  }

  /** What was said and done up to the moment shown. */
  get history(): FeedItem[] {
    return this.replay ? this.replay.feed.slice(0, this.#next) : this.feed;
  }

  /** For the board. What the manager is still on the way to say is not there yet. */
  get news(): News {
    const { session, replay, history } = this;
    if (!session) return { session: null, topic: null, from: 0, ended: null, told: [], picture: null };
    const all = history.filter(isNews);
    const told = all.slice(0, all.findIndex((f) => f.id === this.world.board) + 1);
    const last = told.at(-1);
    const from = Date.parse(session.people[0]?.joinedAt ?? session.createdAt);
    const over = replay ? replay.at >= replay.to : !session.running;
    return {
      session: session.id,
      topic: session.topic,
      from,
      ended: over ? (replay?.to ?? Date.parse(history.at(-1)?.at ?? session.createdAt)) : null,
      told: told.map((f) => ({ at: Date.parse(f.at), text: f.headline! })),
      picture: last ? (newestPicture(replay?.screens ?? this.#screens, Date.parse(last.at))?.id ?? null) : null,
    };
  }

  /** How much of `screens` is known already. */
  get seen(): number {
    return this.#screens.length;
  }

  /** What was on someone's computer up to the moment shown, latest first. */
  screenOf(name: string): ScreenItem[] {
    const { replay } = this;
    return (replay?.screens ?? this.#screens).filter((i) => i.who === name && (!replay || Date.parse(i.at) <= replay.at)).sort((a, b) => b.at.localeCompare(a.at));
  }

  /** Whose computer is on each desk: of whoever sits there, else of someone with the same job without a desk. */
  computers(): Map<string, string> {
    const at = new Map<string, string>();
    if (!this.session) return at;
    for (const a of this.world.actors.values()) if (a.desk) at.set(a.desk.id, a.name);
    const seated = new Set(at.values());
    for (const p of this.people) {
      const free = seated.has(p.name) ? undefined : this.world.plan.desks.find((d) => d.agent === p.agent && !at.has(d.id));
      if (free) at.set(free.id, p.name);
    }
    return at;
  }

  receive(state: OfficeState, now = Date.now()): void {
    const before = this.state;
    // A floor that was closed for good cannot be visited any more.
    if (!before || (this.going !== null && state.building && !state.building.floors.some((f) => f.id === this.going && !f.closed))) this.going = state.floor;
    if (before && before.floor !== state.floor && this.lid > 0 && !this.world.still) {
      this.#arriving = state;
      this.version++;
      return;
    }
    this.#arriving = null;
    const other = before === null || state.session?.id !== before.session?.id || state.floor !== before.floor;
    this.state = state;
    if (!before && this.#opens) this.lid = 1;
    if (other) {
      this.feed = [];
      this.#screens = [];
      this.seq = 0;
      this.#told.clear();
    }
    this.seq = Math.max(this.seq, ...state.feed.map((f) => f.seq));
    if (state.feed.length) this.feed = [...this.feed, ...state.feed].sort((a, b) => a.at.localeCompare(b.at));
    this.#screens.push(...state.screens);
    this.version++;
    if (this.replay) {
      // The floor was changed to watch a session that was there.
      if (before?.floor !== state.floor) this.#showThen(true);
      return;
    }
    this.#showLive(other, now);
    for (const item of state.feed.toSorted((a, b) => a.at.localeCompare(b.at))) this.#tell(item, now - Date.parse(item.at) < FRESH_MS);
  }

  #showLive(placed: boolean, now = Date.now()): void {
    this.pictures = lastPictures(this.#screens);
    const s = this.state!;
    const doing = new Map(this.feed.filter((f) => f.step).map((f) => [f.who, f.text]));
    const team = teamOf(this.floor);
    // Someone who does not belong to the floor is only here while a session runs: they left it since, or more were needed at once.
    const there = (s.session?.people ?? []).filter((p) => s.session!.running || team.some((t) => t.name === p.name));
    this.people = [
      ...there.map((p): Seen => ({ ...who(p), state: p.state === "stopped" ? "done" : p.state, doing: p.state === "working" ? (doing.get(p.name) ?? "") : "", seconds: p.seconds, costUsd: p.costUsd, stopped: p.state === "stopped" })),
      ...team.filter((t) => !there.some((p) => p.name === t.name)).map((t): Seen => ({ ...t, state: "done", doing: "", seconds: null, costUsd: null, stopped: false })),
    ];
    this.#want(placed, now);
  }

  /** Whether the floor that was read is the one the owner wants to see. */
  get #opens(): boolean {
    return this.going !== null && this.going === this.state?.floor && !this.state.loading && !this.#arriving;
  }

  /** Everybody who belongs to the floor or to the session at work, each with a desk. */
  #team(): Team {
    const team = new Map((this.floor?.agents ?? []).map((a) => [a.agent, { ...kind(a), count: a.count }]));
    const seen = new Map<string, number>();
    for (const p of this.replay || this.session?.running ? this.session!.people : []) {
      const n = (seen.get(p.agent) ?? 0) + 1;
      seen.set(p.agent, n);
      if (n > (team.get(p.agent)?.count ?? 0)) team.set(p.agent, { ...kind(p), count: n });
    }
    return [...team.values()];
  }

  /** The manager first, then whoever came last: they get a place in the lounge before the others. */
  #want(placed: boolean, now: number): void {
    const joined = new Map(this.session?.people.map((p) => [p.name, Math.min(now, Date.parse(p.joinedAt))]));
    const people = this.people.toSorted((a, b) => Number(b.role === "manager") - Number(a.role === "manager") || (joined.get(b.name) ?? 0) - (joined.get(a.name) ?? 0));
    const plan = planFor(this.#team());
    if (plan !== this.world.plan) {
      this.world.arrange(plan);
      // The desks were moved around them. Someone new still comes in through the door.
      if (!placed) this.world.want(people.filter((p) => this.world.actors.has(p.name)), true);
    }
    this.world.want(people, placed);
    if (placed) this.world.board = this.history.findLast(isNews)?.id ?? null;
  }

  #tell(item: FeedItem, aloud: boolean): void {
    if (!item.headline || this.#told.has(item.id)) return;
    this.#told.add(item.id);
    const owner = item.who === "You";
    if (!owner && !this.people.some((p) => p.name === item.who)) return;
    if (aloud) this.world.say({ id: item.id, from: owner ? null : item.who, to: item.to ?? (owner ? "Manager" : null), text: item.headline });
    else if (isNews(item)) this.world.board = item.id;
  }

  // -------------------------------------------------------------------------
  // Watching a session again

  watch({ session, feed, screens }: Story): void {
    const sorted = feed.toSorted((a, b) => a.at.localeCompare(b.at));
    const from = Date.parse(session.people[0]?.joinedAt ?? session.createdAt);
    const to = Math.max(from, ...sorted.slice(-1).map((f) => Date.parse(f.at)));
    this.replay = { session: { ...session, running: false }, feed: sorted, screens, from, to, at: from, playing: true, speed: 1 };
    this.seek(from);
  }

  seek(at: number): void {
    const r = this.replay;
    if (!r) return;
    r.at = Math.min(r.to, Math.max(r.from, at));
    this.#next = r.feed.findIndex((f) => Date.parse(f.at) > r.at);
    if (this.#next < 0) this.#next = r.feed.length;
    this.#showThen(true);
  }

  play(playing: boolean): void {
    const r = this.replay!;
    if (playing && r.at >= r.to) this.seek(r.from);
    r.playing = playing;
    this.version++;
  }

  speed(speed: number): void {
    this.replay!.speed = speed;
    this.version++;
  }

  backToNow(): void {
    this.replay = null;
    this.world.pace = 1;
    this.#showLive(true);
    this.version++;
  }

  #showThen(placed: boolean): void {
    const r = this.replay!;
    this.pictures = lastPictures(r.screens, r.at);
    this.people = peopleAt(r.session, r.feed.slice(0, this.#next), r.at, r.at >= r.to);
    this.#want(placed, r.at);
    this.version++;
  }

  tick(seconds: number): void {
    const open = this.#opens ? 1 : 0;
    if (this.lid !== open) {
      const step = this.world.still ? 1 : Math.min(seconds, 0.05) / LID_SECONDS;
      this.lid = open ? Math.min(1, this.lid + step) : Math.max(0, this.lid - step);
      if (this.lid === 0 || this.lid === 1) this.version++;
    }
    if (this.lid === 0 && this.#arriving) this.receive(this.#arriving);
    if (this.shut) return;
    const r = this.replay;
    if (r && this.lid === 1) {
      this.world.pace = r.playing ? r.speed : 0;
      // While people talk, time nearly stands still, or they would fall behind.
      const talks = this.world.talks;
      if (r.playing && r.at < r.to && talks < 3) {
        r.at = Math.min(r.to, r.at + Math.min(seconds, 0.1) * 1000 * REPLAY_SPEED * r.speed * (talks ? 0.1 : 1));
        const before = this.#next;
        const told: FeedItem[] = [];
        while (this.#next < r.feed.length && Date.parse(r.feed[this.#next]!.at) <= r.at) {
          const item = r.feed[this.#next++]!;
          told.push(item);
          if (item.headline) break; // one message at a time
        }
        if (this.#next !== before || r.at >= r.to) {
          this.#showThen(false);
          for (const { id, headline, who, to } of told) if (headline) this.world.say({ id, from: who === "You" ? null : who, to: to ?? (who === "You" ? "Manager" : null), text: headline });
        }
        if (r.at >= r.to) r.playing = this.world.talks > 0;
      } else if (r.playing && r.at >= r.to && !talks) {
        r.playing = false;
        this.version++;
      }
    }
    this.world.tick(seconds);
  }
}

function lastPictures(screens: readonly ScreenItem[], until = Infinity): Map<string, ScreenItem> {
  const last = new Map<string, ScreenItem>();
  for (const i of screens) if (i.kind === "picture" && Date.parse(i.at) <= until && i.at >= (last.get(i.who)?.at ?? "")) last.set(i.who, i);
  return last;
}

const newestPicture = (screens: readonly ScreenItem[], until: number): ScreenItem | null =>
  screens.reduce<ScreenItem | null>((best, i) => (i.kind === "picture" && Date.parse(i.at) <= until && i.at >= (best?.at ?? "") ? i : best), null);

const kind = ({ agent, role, color }: Kind): Kind => ({ agent, role, color });
const who = (p: Person) => ({ name: p.name, ...kind(p) });

/** Everybody on a floor by name. Of several with the same job, the second is "Developer 2". */
export const teamOf = (floor: FloorInfo | null): Array<Kind & { name: string }> =>
  (floor?.agents ?? []).flatMap((a) => Array.from({ length: a.count }, (_, i) => ({ name: i ? `${a.name} ${i + 1}` : a.name, ...kind(a) })));

/** Who was there at a moment of a session, and what they were doing. */
export function peopleAt(session: SessionInfo, feed: readonly FeedItem[], at: number, over: boolean): Seen[] {
  const step = new Map<string, string>();
  const task = new Map<string, number>();
  const report = new Map<string, number>();
  let manager = 0;
  for (const f of feed) {
    const time = Date.parse(f.at);
    if (f.step) step.set(f.who, f.text);
    if (f.who === "Manager") manager = time;
    if (f.who === "Manager" && f.to) task.set(f.to, time);
    if (f.to === "Manager" && f.who !== "You") report.set(f.who, time);
  }
  const present = session.people.filter((p) => Date.parse(p.joinedAt) <= at);
  const working = (p: Person) => !over && (task.get(p.name) ?? Date.parse(p.joinedAt)) >= (report.get(p.name) ?? 0);
  const others = present.some((p) => p.role !== "manager" && working(p));
  return present.map((p) => {
    const state = p.role !== "manager" ? (working(p) ? "working" : "done") : over ? "done" : others && at - manager > BUSY_MS ? "waiting" : "working";
    return { ...who(p), state, doing: state === "working" ? (step.get(p.name) ?? "") : "", seconds: null, costUsd: null, stopped: false };
  });
}
