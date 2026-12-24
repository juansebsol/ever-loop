import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { BoxGeometry, BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Matrix4, MeshBasicMaterial, Path, Quaternion, Shape, Vector3, type Group, type InstancedMesh, type Material } from "three";
import { LEVEL, ROOM } from "../../world/plan.ts";
import { fuse, LIVE } from "../fuse.ts";
import { Box, once, paint, type Finish, type Vec } from "../kit.tsx";

/** The shapes the buildings are put together from. */

/** Half the width and depth of a floor: just enough to go over a room and its walls. */
export const [X, Z] = [ROOM.right + 0.28, ROOM.front + 0.28];
/** From one floor to the next, and the part of it that is the slab below. */
export const S = LEVEL;
export const SLAB = 0.22;
/** The land around the house: its middle, and half its size. */
export const LAND = { x: 0.2, z: 1.2, w: 15.2, d: 12 };

interface Point {
  x: number;
  z: number;
  /** The direction to the outside. */
  nx: number;
  nz: number;
}

/** Around a rectangle with round corners, seen from outside from left to right: front, right, back, left. */
function outline(w: number, d: number, r: number, steps: number): Point[] {
  const corner = (x: number, z: number, from: number) =>
    Array.from({ length: steps + 1 }, (_, k) => {
      const a = from + (k / steps) * (Math.PI / 2);
      return { x: x + r * Math.sin(a), z: z + r * Math.cos(a), nx: Math.sin(a), nz: Math.cos(a) };
    });
  return [{ x: -w + r, z: d, nx: 0, nz: 1 }, ...corner(w - r, d - r, 0), ...corner(w - r, -d + r, Math.PI / 2), ...corner(-w + r, -d + r, Math.PI), ...corner(-w + r, d - r, Math.PI * 1.5)];
}

/** All four sides of a room of glass. */
export const allAround = (w: number, d: number): Point[] => once(`around ${w} ${d}`, () => outline(w, d, 0.01, 1));
/** One side, from its left end to its right end. */
export const straight = (from: readonly [number, number], to: readonly [number, number]): Point[] =>
  once(`straight ${from} ${to}`, () => {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return [from, to].map(([x, z]) => ({ x, z, nx: (from[1] - to[1]) / long, nz: (to[0] - from[0]) / long }));
  });

/** What is dark behind the panes of a room. It leaves a way along them, and is closed at the top. `w` and `d` are half the size of the glass. */
export const Core = ({ at = [0, 0, 0], w, d, h, color }: { at?: Vec; w: number; d: number; h: number; color: string }) => (
  <group position={at}>
    <Box at={[0, 0, 0]} size={[(w - WAY) * 2, h, (d - WAY) * 2]} color={color} round={0.004} />
    <Box at={[0, h - 0.04, 0]} size={[(w - 0.2) * 2, 0.04, (d - 0.2) * 2]} color={color} round={0.004} />
  </group>
);
const WAY = 1.35;

/** Panes along a line. Their uv are meters, which the rooms behind them need. */
export function Glass({ along, h, y = 0, material }: { along: Point[]; h: number; y?: number; material: Material }) {
  const geometry = once(`glass ${along.map((p) => `${p.x} ${p.z}`)} ${h}`, () => {
    const [position, normal, uv, index]: [number[], number[], number[], number[]] = [[], [], [], []];
    let far = 0;
    along.forEach((p, i) => {
      if (i) far += Math.hypot(p.x - along[i - 1]!.x, p.z - along[i - 1]!.z);
      for (const up of [0, h]) {
        position.push(p.x, up, p.z);
        normal.push(p.nx, 0, p.nz);
        uv.push(far, up);
      }
      if (i) index.push(i * 2 - 2, i * 2, i * 2 + 1, i * 2 - 2, i * 2 + 1, i * 2 - 1);
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(position, 3));
    g.setAttribute("normal", new Float32BufferAttribute(normal, 3));
    g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    return g.setIndex(index);
  });
  return (
    <group position-y={y} userData={LIVE}>
      <mesh geometry={geometry} material={material} renderOrder={1} receiveShadow userData={LIVE} />
      {/* Once whoever is behind the panes is drawn, they close, or the corners of the dark room behind would throw shade on them. */}
      <mesh geometry={geometry} material={once("closed", () => new MeshBasicMaterial({ colorWrite: false, transparent: true }))} renderOrder={3} userData={LIVE} />
    </group>
  );
}

/** A flat slab. `w` and `d` are half its size; y is its underside. */
export function Plate({ at = [0, 0, 0], w, d, h, r = 0.05, soft = 0.02, color = "#ffffff", finish, material }: { at?: Vec; w: number; d: number; h: number; r?: number; soft?: number; color?: string; finish?: Finish; material?: Material }) {
  const b = Math.min(soft, h / 2.5);
  const geometry = once(`plate ${w} ${d} ${h} ${r} ${b}`, () => {
    const s = new Shape();
    outline(w - b, d - b, Math.max(0.001, r - b), 14).forEach((p, i) => (i ? s.lineTo(p.x, -p.z) : s.moveTo(p.x, -p.z)));
    return new ExtrudeGeometry(s, { depth: h - b * 2, bevelSize: b, bevelThickness: b, bevelSegments: 2 }).rotateX(-Math.PI / 2).translate(0, b, 0);
  });
  return <mesh castShadow receiveShadow position={at} geometry={geometry} material={material ?? paint(color, finish)} />;
}

export interface Hole {
  /** Its middle, along the wall. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A straight wall with holes in it. Its middle is at x 0, its outer side at z 0. */
export function Wall({ length, h, holes, thick, material }: { length: number; h: number; holes: Hole[]; thick: number; material: Material }) {
  const geometry = once(`wall ${length} ${h} ${thick} ${JSON.stringify(holes)}`, () => {
    const around = <T extends Path>(p: T, l: number, low: number, r: number, high: number): T => p.moveTo(l, low).lineTo(r, low).lineTo(r, high).lineTo(l, high).lineTo(l, low) as T;
    const s = around(new Shape(), -length / 2, 0, length / 2, h);
    s.holes.push(...holes.map((o) => around(new Path(), o.x - o.w / 2, o.y, o.x + o.w / 2, o.y + o.h)));
    return new ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }).translate(0, 0, -thick);
  });
  return <mesh castShadow receiveShadow geometry={geometry} material={material} />;
}

export interface Bar {
  /** Its middle; y is its underside, unless it leans. */
  at: Vec;
  size: Vec;
  turn?: number;
  lean?: number;
}

/** Many boxes of one material. */
export function Bars({ list, material }: { list: Bar[]; material: Material }) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    list.forEach(({ at, size, turn = 0, lean }, i) => {
      const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), turn);
      if (lean) q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), lean));
      ref.current.setMatrixAt(i, new Matrix4().compose(new Vector3(at[0], at[1] + (lean ? 0 : size[1] / 2), at[2]), q, new Vector3(...size)));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [list]);
  return <instancedMesh key={list.length} ref={ref} args={[once("unit box", () => new BoxGeometry(1, 1, 1)), material, list.length]} castShadow receiveShadow />;
}

/** A box of a building material. y is its underside. */
export const Block = ({ at, size, material }: { at: Vec; size: Vec; material: Material }) => (
  <mesh castShadow receiveShadow position={[at[0], at[1] + size[1] / 2, at[2]]} geometry={once(`block ${size}`, () => new BoxGeometry(...size))} material={material} />
);

/** Parts that never move become one. */
export function Fixed({ children }: { children: ReactNode }) {
  const all = useRef<Group>(null!);
  useLayoutEffect(() => fuse(all.current), []);
  return <group ref={all}>{children}</group>;
}

/** Something at even steps around a rectangle. `side` counts from the front to the right. */
export function around(w: number, d: number, step: readonly [number, number], each: (x: number, z: number, turn: number, k: number, side: number) => void): void {
  for (const side of [0, 1, 2, 3]) {
    const n = Math.round(((side % 2 ? d : w) * 2) / step[side % 2]!);
    for (let k = 0; k <= n; k++) {
      const t = -1 + (2 * k) / n;
      const [x, z] = [[t * w, d], [w, -t * d], [-t * w, -d], [-w, t * d]][side]!;
      each(x!, z!, (side * Math.PI) / 2, k, side);
    }
  }
}

/** A bar along all four sides, closed at the corners. */
export const rim = (w: number, d: number, y: number, high: number, thick: number): Bar[] =>
  [1, -1].flatMap((s): Bar[] => [
    { at: [0, y, s * d], size: [w * 2 + thick, high, thick] },
    { at: [s * w, y, 0], size: [thick, high, d * 2] },
  ]);

/** A thin rail with posts and wires. */
export function railing(w: number, d: number, y: number, h: number): Bar[] {
  const posts: Bar[] = [];
  around(w, d, [1.16, 1.14], (x, z, turn) => posts.push({ at: [x, y, z], size: [0.028, h, 0.028], turn }));
  return [...posts, ...[0.25, 0.5, 0.75].flatMap((up) => rim(w, d, y + h * up, 0.012, 0.012)), ...rim(w, d, y + h, 0.03, 0.06)];
}

/** For something that is worked out once. */
export const useOnce = <T,>(make: () => T): T => useMemo(make, []);
