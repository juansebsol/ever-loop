import type { Kind, Role } from "../server/types.ts";

/**
 * The floor plan. Units are meters. x runs to the right, z towards the viewer.
 * The walls are at the back and on the left; the other two sides are open.
 * A direction is an angle: 0 looks at the viewer, FACE.right along x.
 */

export const ROOM = { left: -9, right: 9, back: -6, front: 6, height: 2.7 };
/** From one floor of the building to the next. */
export const LEVEL = 3.15;
export const FACE = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 };

export interface Point {
  x: number;
  z: number;
}

export interface Spot extends Point {
  face: number;
}

export interface Desk extends Spot, Kind {
  id: string;
  sit: Spot;
  /** Where others stand to talk to whoever sits here. */
  visit: Spot[];
}

/** Somebody on a floor, and how many of them. */
export type Team = ReadonlyArray<Kind & { count: number }>;

export interface Rug {
  x: number;
  z: number;
  w: number;
  d: number;
  /** Whose place it is. Null where different people sit together. */
  of: Kind | null;
}

/** How the desks stand for one team. */
export interface Plan {
  /** The same for teams that need the same desks. */
  key: string;
  desks: Desk[];
  rugs: Rug[];
  /** Nobody works in the middle, so there is a big table. */
  table: boolean;
  isFree(at: Point): boolean;
  /** The way from one place to another, around the furniture. Ends exactly at `to`. */
  way(from: Point, to: Point): Point[];
}

type Place = Spot & { visit: Spot[] };

const inFront = (x: number, z: number): Spot[] => [0, -0.75, 0.75].map((dx) => ({ x: x + dx, z: z + 0.95, face: FACE.back }));
const facing = (x: number, z: number): Place => ({ x, z, face: FACE.front, visit: inFront(x, z) });

/** One of the four parts of the room with desks. How they stand depends on how many there are. */
interface Zone {
  room: number;
  places(n: number): Place[];
  rug(n: number): Omit<Rug, "of">;
}

const ZONES = {
  back: {
    room: 4,
    places: (n) => Array.from({ length: n }, (_, i) => facing(4.55 + (i - (n - 1) / 2) * 1.9, -3.2)),
    rug: (n) => ({ x: 4.55, z: -3.4, w: n * 1.9 + 0.4, d: 2.4 }),
  },
  middle: {
    room: 4,
    // Two and two look at each other.
    places: (n) =>
      Array.from({ length: n }, (_, i) => {
        const x = n < 3 ? 2.4 : i < 2 ? 1.6 : 3.2;
        const side = n >= 3 && i > 1 ? 1 : -1;
        const visit = [{ x: x + side * 1.15, z: i % 2 ? 1.05 : -0.95, face: side > 0 ? FACE.left : FACE.right }];
        return i % 2 ? { x, z: 0.45, face: FACE.back, visit } : { x, z: -0.35, face: FACE.front, visit };
      }),
    rug: (n) => ({ x: 2.4, z: 0.05, w: n < 3 ? 2.5 : 4, d: 3.4 }),
  },
  right: {
    room: 2,
    places: (n) => (n === 1 ? [0.35] : [-0.6, 1.3]).map((z) => ({ x: 7.5, z, face: FACE.right, visit: [{ x: 6.0, z, face: FACE.right }] })),
    rug: (n) => ({ x: 7.1, z: 0.35, w: 2.9, d: n === 1 ? 2.6 : 4.3 }),
  },
  front: {
    room: 2,
    places: (n) => (n === 1 ? [5.75] : [4.7, 6.8]).map((x) => facing(x, 3.9)),
    rug: (n) => ({ x: 5.75, z: 3.6, w: n === 1 ? 2.5 : 4.4, d: 2.3 }),
  },
} satisfies Record<string, Zone>;

type ZoneId = keyof typeof ZONES;
const ZONE_IDS = Object.keys(ZONES) as ZoneId[];
const HOME: Partial<Record<Role, ZoneId>> = { researcher: "back", developer: "middle", designer: "right", tester: "front" };

/** All desks but the manager's. */
export const MAX_DESKS = ZONE_IDS.reduce((sum, id) => sum + ZONES[id].room, 0);

/** Who sits in which part of the room: known roles where they always sit, everybody else where there is room for them together. */
function seats(team: Team): Record<ZoneId, Array<Kind & { n: number }>> {
  const taken: Record<ZoneId, Array<Kind & { n: number }>> = { back: [], middle: [], right: [], front: [] };
  const free = (id: ZoneId) => ZONES[id].room - taken[id].length;
  const sit = (id: ZoneId, kind: Kind, from: number, many: number) => {
    for (let n = from; n < from + many; n++) taken[id].push({ agent: kind.agent, role: kind.role, color: kind.color, n });
  };
  const rest = team
    .filter((a) => a.role !== "manager")
    .map((a) => {
      const home = a.role && HOME[a.role];
      const many = home ? Math.min(a.count, free(home)) : 0;
      if (home) sit(home, a, 0, many);
      return { ...a, from: many, left: a.count - many };
    })
    .sort((a, b) => b.left - a.left);
  for (const a of rest) {
    while (a.left > 0) {
      const open = ZONE_IDS.filter((id) => free(id) > 0);
      if (!open.length) break; // more people than desks
      const fits = open.filter((id) => free(id) >= a.left);
      // Best a part of the room for themselves, and none that is much too big.
      const best = (fits.length ? fits : open).sort((x, y) => (fits.length ? Number(taken[x].length > 0) - Number(taken[y].length > 0) || free(x) - free(y) : free(y) - free(x)))[0]!;
      const many = Math.min(a.left, free(best));
      sit(best, a, a.from, many);
      a.from += many;
      a.left -= many;
    }
  }
  return taken;
}

const at = (place: Place, kind: Kind, id: string): Desk => ({ ...place, ...kind, id, sit: { x: place.x - Math.sin(place.face) * 0.62, z: place.z - Math.cos(place.face) * 0.62, face: place.face } });

/** The manager sits in the same place on every floor. */
export const MANAGER_DESK = at(facing(-6.2, -3.5), { agent: "manager", role: "manager", color: null }, "manager");

const plans = new Map<string, Plan>();

export function planFor(team: Team): Plan {
  const key = team.filter((a) => a.role !== "manager").map((a) => `${a.agent} ${a.color ?? ""} ${a.count}`).join(", ");
  let plan = plans.get(key);
  if (!plan) plans.set(key, (plan = { key, ...arrange(team) }));
  return plan;
}

function arrange(team: Team): Omit<Plan, "key"> {
  const taken = seats(team);
  const desks = [MANAGER_DESK];
  const rugs: Rug[] = [{ x: -6.2, z: -3.6, w: 3.5, d: 2.9, of: MANAGER_DESK }];
  for (const id of ZONE_IDS) {
    const people = taken[id];
    if (!people.length) continue;
    const zone: Zone = ZONES[id];
    const places = zone.places(people.length);
    people.forEach(({ n, ...kind }, i) => desks.push(at(places[i]!, kind, `${kind.agent} ${n}`)));
    rugs.push({ ...zone.rug(people.length), of: people.every((p) => p.agent === people[0]!.agent) ? people[0]! : null });
  }
  const table = !taken.middle.length;
  return { desks, rugs, table, ...walking([...desks.map(deskBox), ...(table ? [TABLE] : []), ...Object.values(FURNITURE).flat()]) };
}

/** What people do when they have nothing to do. */
export type Pastime = "board game" | "table tennis" | "book" | "console" | "chat";
/** That, and where the manager is while waiting. */
export type Rest = Pastime | "coffee" | "window" | "board" | "desk";
export type Seat = "sofa" | "armchair" | "beanbag" | "pouf";

export interface RestSpot<Kind = Rest> extends Spot {
  kind: Kind;
  /** What they sit on, unless they stand. */
  seat?: Seat;
}

/** The round table with the board game, on the free floor between the lounge and the desks. */
export const GAME = { x: -1.2, z: 0.45, r: 0.42, top: 0.48 };
/** How far from its edge a player of middle size sits. */
export const SIT = 0.4;
/** Somebody at the table, seen from its middle: 0 is at the back. */
const atGame = (around: number): RestSpot<Pastime> => {
  const far = GAME.r + SIT;
  return { kind: "board game", seat: "pouf", x: GAME.x + Math.sin(around) * far, z: GAME.z - Math.cos(around) * far, face: -around };
};

/** Where people are when they have nothing to do: the places for each pastime, best ones first. */
export const LOUNGE: Array<RestSpot<Pastime>> = [
  atGame(0),
  atGame(Math.PI),
  atGame(Math.PI / 2),
  atGame(-Math.PI / 2),
  { kind: "table tennis", x: -0.85, z: 4.0, face: FACE.right },
  { kind: "table tennis", x: 2.05, z: 4.0, face: FACE.left },
  { kind: "book", seat: "armchair", x: -6.75, z: 2.5, face: FACE.right },
  { kind: "book", seat: "sofa", x: -5.35, z: 1.0, face: FACE.front },
  { kind: "book", seat: "sofa", x: -3.65, z: 1.0, face: FACE.front },
  { kind: "console", seat: "beanbag", x: -3.0, z: 3.3, face: -2.3 },
  { kind: "console", seat: "beanbag", x: -5.2, z: 4.1, face: 2.8 },
  // They look at each other, and a bit into the room.
  { kind: "chat", x: -7.75, z: -0.55, face: 0.3 },
  { kind: "chat", x: -7.75, z: 0.35, face: Math.PI - 0.3 },
];

/** Who does what when `n` people rest. Nobody is left alone in a game or in a chat. */
export function pastimes(n: number, chat = true): Record<Pastime, number> {
  const tennis = n < 4 ? 0 : 2;
  const board = n < 2 ? 0 : Math.min(4, n - tennis);
  const talk = chat && n - tennis - board > 2 ? 2 : 0;
  const alone = n - tennis - board - talk;
  const consoles = Math.min(2, Math.max(0, alone - 1));
  return { "board game": board, "table tennis": tennis, book: alone - consoles, console: consoles, chat: talk };
}

/** The middle of the free wall, between the wood and the shelf, where the board hangs. */
export const WALL = -1.8;

/** Where the manager goes while the others work. */
export const STROLL: RestSpot[] = [
  { kind: "coffee", x: -7.75, z: -0.55, face: FACE.left },
  { kind: "window", x: -8.3, z: -2.2, face: FACE.left },
  { kind: "board", x: WALL, z: -4.8, face: FACE.back },
  { kind: "desk", ...MANAGER_DESK.sit },
];

/** Beside the board, for whoever says something to everybody. */
export const BOARD: Spot = { x: 0.45, z: -5.2, face: -0.35 };
export const DOOR = { z: 4.6, inside: { x: -8.3, z: 4.6, face: FACE.right }, outside: { x: -10.4, z: 4.6, face: FACE.right } };

interface Box extends Point {
  /** Whole width along x and depth along z. */
  w: number;
  d: number;
}

const deskBox = (d: Desk): Box => (Math.abs(Math.sin(d.face)) > 0.5 ? { x: d.x, z: d.z, w: 0.75, d: 1.5 } : { x: d.x, z: d.z, w: 1.5, d: 0.75 });

/** For everybody together, where nobody has a desk. */
export const TABLE: Box = { x: 2.4, z: 0.05, w: 2.9, d: 1.1 };

export const FURNITURE = {
  shelf: { x: 4.55, z: -5.72, w: 6.9, d: 0.4 },
  counter: { x: -8.6, z: -0.1, w: 0.6, d: 2.2 },
  sofa: { x: -4.5, z: 0.85, w: 2.9, d: 0.8 },
  coffeeTable: { x: -4.6, z: 2.45, w: 1.3, d: 0.7 },
  game: { x: GAME.x, z: GAME.z, w: GAME.r * 2, d: GAME.r * 2 },
  // A little closer to the table than whoever sits there, because short people sit further forward.
  poufs: LOUNGE.filter((s) => s.seat === "pouf").map((s) => ({ x: s.x + Math.sin(s.face) * 0.06, z: s.z + Math.cos(s.face) * 0.06, w: 0.46, d: 0.46 })),
  armchair: { x: -6.85, z: 2.5, w: 0.85, d: 0.9 },
  lamp: { x: -6.25, z: 0.75, w: 0.3, d: 0.3 },
  tennis: { x: 0.6, z: 4.0, w: 2.1, d: 1.15 },
  safe: { x: -4.35, z: -5.6, w: 0.6, d: 0.55 },
  plantBack: { x: -8.45, z: -5.45, w: 0.6, d: 0.6 },
  plantRight: { x: 8.45, z: -5.35, w: 0.6, d: 0.6 },
  plantFront: { x: 8.4, z: 5.4, w: 0.6, d: 0.6 },
} satisfies Record<string, Box | Box[]>;

const BODY = 0.2;
const CELL = 0.25;
const COLUMNS = Math.round((ROOM.right - ROOM.left) / CELL);
const ROWS = Math.round((ROOM.front - ROOM.back) / CELL);

function center(cell: number): Point {
  return { x: ROOM.left + ((cell % COLUMNS) + 0.5) * CELL, z: ROOM.back + (Math.floor(cell / COLUMNS) + 0.5) * CELL };
}

/** Finds ways around what stands in the room. */
function walking(boxes: readonly Box[]): Pick<Plan, "isFree" | "way"> {
  const blocked = Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const { x, z } = center(i);
    return boxes.some((b) => Math.abs(x - b.x) < b.w / 2 + BODY && Math.abs(z - b.z) < b.d / 2 + BODY);
  });

  function nearestFree({ x, z }: Point): number {
    let best = 0;
    let least = Infinity;
    for (let i = 0; i < blocked.length; i++) {
      if (blocked[i]) continue;
      const c = center(i);
      const d = (c.x - x) ** 2 + (c.z - z) ** 2;
      if (d < least) [best, least] = [i, d];
    }
    return best;
  }

  function isFree({ x, z }: Point): boolean {
    const column = Math.floor((x - ROOM.left) / CELL);
    const row = Math.floor((z - ROOM.back) / CELL);
    return column >= 0 && column < COLUMNS && row >= 0 && row < ROWS && !blocked[row * COLUMNS + column];
  }

  /** Also a little to both sides, so that nobody brushes against a corner. */
  function clearLine(a: Point, b: Point): boolean {
    const long = Math.hypot(b.x - a.x, b.z - a.z);
    const [dx, dz] = [(b.x - a.x) / long, (b.z - a.z) / long];
    for (let at = 0.02; at < long; at += 0.02) for (const side of [-0.02, 0.02]) if (!isFree({ x: a.x + dx * at - dz * side, z: a.z + dz * at + dx * side })) return false;
    return true;
  }

  function way(from: Point, to: Point): Point[] {
    // The hall behind the door is not part of the room.
    if (from.x < ROOM.left) return [DOOR.inside, ...(to.x < ROOM.left ? [to] : way(DOOR.inside, to))];
    if (to.x < ROOM.left) return [...way(from, DOOR.inside), to];
    const start = nearestFree(from);
    const goal = nearestFree(to);
    const end = center(goal);
    const cost = new Map([[start, 0]]);
    const came = new Map<number, number>();
    const open = new Set([start]);
    const guess = (i: number) => Math.hypot(center(i).x - end.x, center(i).z - end.z);
    while (open.size) {
      let here = -1;
      let least = Infinity;
      for (const i of open) {
        const f = cost.get(i)! + guess(i);
        if (f < least) [here, least] = [i, f];
      }
      if (here === goal) break;
      open.delete(here);
      const column = here % COLUMNS;
      const row = Math.floor(here / COLUMNS);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const [c, r] = [column + dx, row + dz];
        if (c < 0 || c >= COLUMNS || r < 0 || r >= ROWS) continue;
        const next = r * COLUMNS + c;
        if (blocked[next] || (dx && dz && (blocked[row * COLUMNS + c] || blocked[r * COLUMNS + column]))) continue;
        const total = cost.get(here)! + (dx && dz ? Math.SQRT2 : 1) * CELL;
        if (total >= (cost.get(next) ?? Infinity)) continue;
        cost.set(next, total);
        came.set(next, here);
        open.add(next);
      }
    }
    const cells = [end];
    for (let i = goal; came.has(i); ) cells.unshift(center((i = came.get(i)!)));
    if (isFree(from)) cells[0] = from;
    // Straight lines instead of steps from cell to cell.
    const path: Point[] = [];
    for (let i = 0; i < cells.length - 1; ) {
      let far = cells.length - 1;
      while (far > i + 1 && !clearLine(cells[i]!, cells[far]!)) far--;
      path.push(cells[far]!);
      i = far;
    }
    return [...path, { x: to.x, z: to.z }];
  }

  return { isFree, way };
}
