import type { Role } from "../server/types.ts";

/**
 * The floor plan. Units are meters. x runs to the right, z towards the viewer.
 * The walls are at the back and on the left; the other two sides are open.
 * A direction is an angle: 0 looks at the viewer, FACE.right along x.
 */

export const ROOM = { left: -9, right: 9, back: -6, front: 6, height: 2.7 };
export const FACE = { front: 0, right: Math.PI / 2, back: Math.PI, left: -Math.PI / 2 };

export interface Point {
  x: number;
  z: number;
}

export interface Spot extends Point {
  face: number;
}

export interface Desk extends Spot {
  id: string;
  role: Role;
  sit: Spot;
  /** Where others stand to talk to whoever sits here. */
  visit: Spot[];
}

function desk(id: string, role: Role, x: number, z: number, face: number, visit: Spot[]): Desk {
  return { id, role, x, z, face, sit: { x: x - Math.sin(face) * 0.62, z: z - Math.cos(face) * 0.62, face }, visit };
}

const inFront = (x: number, z: number): Spot[] => [0, -0.75, 0.75].map((dx) => ({ x: x + dx, z: z + 0.95, face: FACE.back }));

export const DESKS: Desk[] = [
  desk("manager", "manager", -6.2, -3.5, FACE.front, inFront(-6.2, -3.5)),
  ...[1.7, 3.6, 5.5, 7.4].map((x, i) => desk(`researcher ${i}`, "researcher", x, -3.2, FACE.front, inFront(x, -3.2))),
  desk("developer 0", "developer", 1.6, -0.35, FACE.front, [{ x: 0.45, z: -0.95, face: FACE.right }]),
  desk("developer 1", "developer", 1.6, 0.45, FACE.back, [{ x: 0.45, z: 1.05, face: FACE.right }]),
  desk("developer 2", "developer", 3.2, -0.35, FACE.front, [{ x: 4.35, z: -0.95, face: FACE.left }]),
  desk("developer 3", "developer", 3.2, 0.45, FACE.back, [{ x: 4.35, z: 1.05, face: FACE.left }]),
  desk("designer 0", "designer", 7.5, -0.6, FACE.right, [{ x: 6.0, z: -0.6, face: FACE.right }]),
  desk("designer 1", "designer", 7.5, 1.3, FACE.right, [{ x: 6.0, z: 1.3, face: FACE.right }]),
  desk("tester 0", "tester", 4.7, 3.9, FACE.front, inFront(4.7, 3.9)),
  desk("tester 1", "tester", 6.8, 3.9, FACE.front, inFront(6.8, 3.9)),
];

export type Rest = "sofa" | "armchair" | "beanbag" | "coffee" | "table tennis" | "window" | "board" | "desk";

export interface RestSpot extends Spot {
  kind: Rest;
}

/** Where people are when they have nothing to do, best places first. */
export const LOUNGE: RestSpot[] = [
  { kind: "sofa", x: -4.5, z: 1.0, face: FACE.front },
  { kind: "armchair", x: -6.75, z: 2.5, face: FACE.right },
  { kind: "table tennis", x: -0.85, z: 4.0, face: FACE.right },
  { kind: "table tennis", x: 2.05, z: 4.0, face: FACE.left },
  { kind: "sofa", x: -3.65, z: 1.0, face: FACE.front },
  { kind: "coffee", x: -7.75, z: -0.55, face: FACE.left },
  { kind: "beanbag", x: -3.0, z: 3.3, face: -2.3 },
  { kind: "sofa", x: -5.35, z: 1.0, face: FACE.front },
  { kind: "beanbag", x: -5.2, z: 4.1, face: 2.8 },
  { kind: "coffee", x: -7.75, z: 0.35, face: FACE.left },
];

/** Where the manager goes while the others work. */
export const STROLL: RestSpot[] = [
  { kind: "coffee", x: -7.75, z: -0.55, face: FACE.left },
  { kind: "window", x: -8.3, z: -2.2, face: FACE.left },
  { kind: "board", x: -2.2, z: -4.8, face: FACE.back },
  { kind: "desk", ...DESKS[0]!.sit },
];

export const BOARD: Spot = { x: -0.95, z: -5.25, face: -0.35 };
export const DOOR = { z: 4.6, inside: { x: -8.3, z: 4.6, face: FACE.right }, outside: { x: -10.4, z: 4.6, face: FACE.right } };

interface Box extends Point {
  /** Whole width along x and depth along z. */
  w: number;
  d: number;
}

const deskBox = (d: Desk): Box => (Math.abs(Math.sin(d.face)) > 0.5 ? { x: d.x, z: d.z, w: 0.75, d: 1.5 } : { x: d.x, z: d.z, w: 1.5, d: 0.75 });

export const FURNITURE = {
  shelf: { x: 4.55, z: -5.72, w: 6.9, d: 0.4 },
  counter: { x: -8.6, z: -0.1, w: 0.6, d: 2.2 },
  sofa: { x: -4.5, z: 0.85, w: 2.9, d: 0.8 },
  coffeeTable: { x: -4.6, z: 2.45, w: 1.3, d: 0.7 },
  armchair: { x: -6.85, z: 2.5, w: 0.85, d: 0.9 },
  lamp: { x: -6.25, z: 0.75, w: 0.3, d: 0.3 },
  tennis: { x: 0.6, z: 4.0, w: 2.1, d: 1.15 },
  safe: { x: -4.35, z: -5.6, w: 0.6, d: 0.55 },
  plantBack: { x: -8.45, z: -5.45, w: 0.6, d: 0.6 },
  plantRight: { x: 8.45, z: -5.35, w: 0.6, d: 0.6 },
  plantFront: { x: 8.4, z: 5.4, w: 0.6, d: 0.6 },
} satisfies Record<string, Box>;

const BODY = 0.2;
const CELL = 0.25;
const COLUMNS = Math.round((ROOM.right - ROOM.left) / CELL);
const ROWS = Math.round((ROOM.front - ROOM.back) / CELL);

const blocked: boolean[] = (() => {
  const boxes: Box[] = [...DESKS.map(deskBox), ...Object.values(FURNITURE)];
  return Array.from({ length: COLUMNS * ROWS }, (_, i) => {
    const { x, z } = center(i);
    return boxes.some((b) => Math.abs(x - b.x) < b.w / 2 + BODY && Math.abs(z - b.z) < b.d / 2 + BODY);
  });
})();

function center(cell: number): Point {
  return { x: ROOM.left + ((cell % COLUMNS) + 0.5) * CELL, z: ROOM.back + (Math.floor(cell / COLUMNS) + 0.5) * CELL };
}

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

export function isFree({ x, z }: Point): boolean {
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

/** The way from one place to another, around the furniture. Ends exactly at `to`. */
export function way(from: Point, to: Point): Point[] {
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
