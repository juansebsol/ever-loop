import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Color, Mesh, type MeshPhysicalMaterial } from "three";
import { lookOf } from "../../world/look.ts";
import { buildFigure } from "../figure.ts";
import { LIVE } from "../fuse.ts";
import { dice, once } from "../kit.tsx";
import { mood } from "./materials.ts";

export type Spot = readonly [x: number, z: number];

export interface PasserProps {
  /** Decides what they look like. */
  name: string;
  /** They walk around and around here. With one place only they stand there and talk. */
  path: readonly Spot[];
  /** How far along the way they begin, from 0 to 1. */
  start?: number;
  /** The height of the ground. */
  y?: number;
  /** Where someone who stands looks. */
  turn?: number;
  /** For how many seconds they stop at each place, and where they look then. */
  stops?: ReadonlyArray<{ rest: number; turn: number }>;
  /** Whether they are seen through a window. */
  indoors?: boolean;
}

const METERS_A_SECOND = 1.15;
/** Seconds to get going, and to stop. */
const EASE = 0.35;
/** The light of a room on whoever is in it. */
const ROOM_LIGHT = new Color(1.1, 0.94, 0.72);

/** They fade away while a floor is open, so they cannot share the paint of the team. */
const worn = (paint: MeshPhysicalMaterial, indoors: boolean): MeshPhysicalMaterial =>
  once(`worn ${paint.uuid} ${indoors}`, () => {
    const own = paint.clone();
    if (indoors) own.emissive.copy(own.color).multiply(ROOM_LIGHT);
    return own;
  });

/** Someone around the building. They are not on the team, so they wear no color of a role. */
export function Passer({ name, path, start = 0, y = 0, turn = 0, stops, indoors = false }: PasserProps) {
  const f = useMemo(() => buildFigure(lookOf(name, null), { role: null, color: "slate" }), [name]);
  useEffect(() => f.letGo, [f]);
  const parts = useMemo(() => {
    const all: Mesh<Mesh["geometry"], MeshPhysicalMaterial>[] = [];
    f.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.material = worn(o.material, indoors);
      // A room has its own light. They are drawn after the panes, or the painted room would cover them.
      if (indoors) Object.assign(o, { castShadow: false, receiveShadow: false, renderOrder: 2 });
      all.push(o);
    });
    return all;
  }, [f, indoors]);
  const ways = useMemo(() => {
    let end = 0;
    return path.map((a, i) => {
      const next = (i + 1) % path.length;
      const b = path[next]!;
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const walk = long / METERS_A_SECOND;
      const from = end;
      return { a, b, long, walk, from, to: (end += walk + (stops?.[next]!.rest ?? 0)), turn: Math.atan2(b[0] - a[0], b[1] - a[1]), then: stops?.[next]!.turn ?? 0 };
    });
  }, [path, stops]);
  useFrame((_, delta) => {
    const seen = mood.people.value;
    f.root.visible = seen > 0;
    if (!seen) return;
    for (const { material } of parts) {
      material.opacity = seen;
      material.transparent = seen < 1;
      if (indoors) material.emissiveIntensity = 0.16 + mood.night.value * 0.62;
    }
    if (!indoors) for (const p of parts) p.castShadow = seen > 0.5;
    const time = mood.time.value;
    /** How much of what they do is walking, and how much is standing around. */
    let going = 0;
    let steps = 0;
    let to = turn;
    if (path.length === 1) f.root.position.set(path[0]![0], y, path[0]![1]);
    else {
      const whole = ways.at(-1)!.to;
      const at = (time + start * whole) % whole;
      const way = ways.find((w) => at < w.to)!;
      const since = at - way.from;
      const k = Math.min(1, since / way.walk);
      f.root.position.set(way.a[0] + (way.b[0] - way.a[0]) * k, y, way.a[1] + (way.b[1] - way.a[1]) * k);
      going = stops ? Math.min(1, since / EASE, Math.max(0, (way.walk - since) / EASE)) : 1;
      steps = k * way.long;
      to = since < way.walk ? way.turn : way.then;
    }
    const by = to - f.root.rotation.y;
    f.root.rotation.y += Math.atan2(Math.sin(by), Math.cos(by)) * Math.min(1, delta * 6);
    const step = Math.sin(steps * 4.4) * going;
    const bend = Math.cos(steps * 4.4) * going;
    const idle = 1 - going;
    // Everyone has their own rhythm.
    const own = time * (0.85 + start * 0.3) + start * 9;
    f.legs[0].rotation.x = -step * 0.46;
    f.legs[1].rotation.x = step * 0.46;
    f.knees[0].rotation.x = 0.08 * going + Math.max(0, bend) * 0.75;
    f.knees[1].rotation.x = 0.08 * going + Math.max(0, -bend) * 0.75;
    f.arms[0].rotation.x = step * 0.4 + idle * Math.sin(own * 0.7) * 0.06;
    f.arms[1].rotation.x = -step * 0.4 + idle * (-0.35 + Math.sin(own * 1.6) * 0.08);
    f.elbows[0].rotation.x = -0.35 * going - idle * 0.2;
    f.elbows[1].rotation.x = -0.35 * going + idle * (-1.1 + Math.sin(own * 1.6) * 0.18);
    f.head.rotation.y = idle * Math.sin(own * 0.5) * 0.35;
    f.torso.rotation.set(0, idle * Math.sin(own * 0.4) * 0.12, idle * Math.sin(own * 0.6) * 0.03);
  });
  return <primitive object={f.root} userData={LIVE} />;
}

const NAMES = ["Ada", "Ben", "Cleo", "Dario", "Edda", "Felix", "Gina", "Hanno", "Ivy", "Jules", "Kaya", "Levi", "Mira", "Nils", "Orla", "Paul"];
/** How far behind the glass they walk. */
const [NEAR, DEEP] = [0.42, 0.78];

/**
 * People in a room with glass around it: two along its front and one along its right
 * side, the sides that are seen. `w` and `d` are half the size of the glass.
 */
export function Crew({ seed, w, d, y }: { seed: number; w: number; d: number; y: number }) {
  const crew = useMemo(() => {
    const random = dice(seed * 17 + 3);
    const between = (a: number, b: number) => a + random() * (b - a);
    const first = Math.floor(random() * NAMES.length);
    // Each has a part of the way for themselves, so that nobody walks through somebody.
    return ([[-w + 0.6, -0.25 * w, false], [0.05 * w, w - 1.3, false], [-d + 0.7, d - 1.3, true]] as const).map(([from, to, side], i) => {
      const places = [0.06, 0.62, 0.95, 0.4].map((k) => from + (to - from) * Math.min(1, Math.max(0, k + between(-0.06, 0.06))));
      const out = side ? Math.PI / 2 : 0;
      return {
        name: NAMES[(first + i * 5) % NAMES.length]!,
        path: places.map((at): Spot => (side ? [w - between(NEAR, DEEP), at] : [at, d - between(NEAR, DEEP)])),
        // They look out of the window, along it, or into the room.
        stops: places.map(() => ({ rest: between(2.5, 9), turn: out + between(-1, 1) * 2.2 })),
        start: random(),
      };
    });
  }, [seed, w, d]);
  return crew.map((c) => <Passer key={c.name} {...c} y={y} indoors />);
}
