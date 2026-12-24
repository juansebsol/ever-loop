import { useFrame } from "@react-three/fiber";
import { createContext, useContext, useEffect, useMemo } from "react";
import { Mesh, type MeshPhysicalMaterial } from "three";
import { lookOf } from "../../world/look.ts";
import { LIVE } from "../fuse.ts";
import { once } from "../kit.tsx";
import { film } from "../people/film.ts";
import type { Style } from "../people/style.ts";
import { mood } from "./materials.ts";

type Spot = readonly [x: number, z: number];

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
}

/** They look like the people inside. */
export const PasserStyle = createContext<Style>(film);

const METERS_A_SECOND = 1.15;

/** They fade away while a floor is open, so they cannot share the paint of the team. */
const worn = (paint: MeshPhysicalMaterial): MeshPhysicalMaterial => once(`worn ${paint.uuid}`, () => paint.clone());

/** Someone around the building. They are not on the team, so they wear no color of a role. */
export function Passer({ name, path, start = 0, y = 0, turn = 0 }: PasserProps) {
  const style = useContext(PasserStyle);
  const f = useMemo(() => style.build(lookOf(name, null), { role: null, color: null }), [style, name]);
  useEffect(() => f.letGo, [f]);
  const parts = useMemo(() => {
    const all: Mesh<Mesh["geometry"], MeshPhysicalMaterial>[] = [];
    f.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.material = worn(o.material);
      all.push(o);
    });
    return all;
  }, [f]);
  const ways = useMemo(() => {
    let long = 0;
    return path.map((a, i) => {
      const b = path[(i + 1) % path.length]!;
      const from = long;
      return { a, b, from, to: (long += Math.hypot(b[0] - a[0], b[1] - a[1])), turn: Math.atan2(b[0] - a[0], b[1] - a[1]) };
    });
  }, [path]);
  useFrame((_, delta) => {
    const seen = mood.people.value;
    f.root.visible = seen > 0;
    if (!seen) return;
    for (const p of parts) {
      p.material.opacity = seen;
      p.material.transparent = seen < 1;
      p.castShadow = seen > 0.5;
    }
    const time = mood.time.value;
    f.face(time + start * 9 + name.length, { talks: path.length === 1 && Math.sin(time * 0.5 + (turn > 0 ? 0 : Math.PI)) > 0.2, works: false });
    if (path.length === 1) {
      f.root.position.set(path[0]![0], y, path[0]![1]);
      f.root.rotation.y = turn + Math.sin(time * 0.4 + start * 9) * 0.08;
      f.head.rotation.y = Math.sin(time * 0.5 + start * 5) * 0.3;
      f.torso.rotation.z = Math.sin(time * 0.6 + start * 9) * 0.03;
      f.arms[1].rotation.x = -0.35 + Math.sin(time * 1.6 + start * 9) * 0.08;
      f.elbows[1].rotation.x = -1.1 + Math.sin(time * 1.6 + start * 9) * 0.18;
      return;
    }
    const whole = ways.at(-1)!.to;
    const at = (time * METERS_A_SECOND + start * whole) % whole;
    const way = ways.find((w) => at < w.to)!;
    const k = (at - way.from) / (way.to - way.from);
    f.root.position.set(way.a[0] + (way.b[0] - way.a[0]) * k, y, way.a[1] + (way.b[1] - way.a[1]) * k);
    const by = way.turn - f.root.rotation.y;
    f.root.rotation.y += Math.atan2(Math.sin(by), Math.cos(by)) * Math.min(1, delta * 6);
    const stride = 3.5 / Math.max(0.5, style.hip);
    const step = Math.sin(at * stride);
    const bend = Math.cos(at * stride);
    f.body.rotation.z = step * style.rocks;
    f.head.rotation.z = -step * style.rocks * 0.6;
    f.legs[0].rotation.x = -step * 0.46;
    f.legs[1].rotation.x = step * 0.46;
    f.knees[0].rotation.x = 0.08 + Math.max(0, bend) * 0.75;
    f.knees[1].rotation.x = 0.08 + Math.max(0, -bend) * 0.75;
    f.arms[0].rotation.x = step * 0.4;
    f.arms[1].rotation.x = -step * 0.4;
    f.elbows[0].rotation.x = f.elbows[1].rotation.x = -0.35;
  });
  return <primitive object={f.root} userData={LIVE} />;
}
