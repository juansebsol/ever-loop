import { useMemo } from "react";
import { BufferGeometry, Float32BufferAttribute, Matrix4, Quaternion, Vector3 } from "three";
import { Box, dice, Many, once, Wire, type Vec } from "../kit.tsx";
import { Fixed } from "./shapes.tsx";

/** Everything that grows. Each leaf and blade is a small face of its own. */

const [UP, FRONT] = [new Vector3(0, 1, 0), new Vector3(0, 0, 1)];

const flat = (points: number[][], index: number[]) => {
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(points.flat(), 3));
  g.setAttribute("normal", new Float32BufferAttribute(points.flatMap(() => [0, 0, 1]), 3));
  g.setAttribute("uv", new Float32BufferAttribute(points.flatMap(() => [0, 0]), 2));
  g.setIndex(index);
  return g;
};
const LEAF = () => once("leaf", () => flat([[0, -0.5, 0], [0.27, 0, 0.05], [0, 0.5, 0], [-0.27, 0, 0.05]], [0, 1, 2, 0, 2, 3]));
const BLADE = () => once("blade", () => flat([[-0.5, 0, 0], [0.5, 0, 0], [-0.36, 0.5, 0.06], [0.36, 0.5, 0.06], [0, 1, 0.24]], [0, 1, 3, 0, 3, 2, 2, 3, 4]));

export const OLIVE = ["#55633a", "#64724a", "#47552f", "#717d52", "#5b6a3f"];
export const SAGE = ["#6d7757", "#7f8869", "#5c674a", "#8b9276"];
export const DEEP = ["#394a2f", "#45573a", "#2f3f28", "#51633f"];
export const RUST = ["#8a6a3c", "#9a7846", "#7a5c36", "#a68a55"];

/** A tree with branches and an open crown. */
export function Tree({ at, h, r, seed, colors = OLIVE, trunk = "#5d4f42", stems = 1 }: { at: Vec; h: number; r: number; seed: number; colors?: string[]; trunk?: string; stems?: number }) {
  const { leaves, branches } = useMemo(() => {
    const random = dice(seed * 173 + 29);
    for (let i = 0; i < 6; i++) random();
    const branches: Vec[][] = [];
    const leaves: Array<{ m: Matrix4; color: string }> = [];
    const n = Math.round(12 + r * 7);
    const centre = new Vector3(0, h, 0);
    for (let i = 0; i < n; i++) {
      const u = 1 - (2 * (i + 0.5)) / n;
      const a = i * 2.39996 + random() * 0.7;
      const s = Math.sqrt(1 - u * u);
      const k = 0.42 + random() * 0.62;
      const c = new Vector3(Math.cos(a) * s * r * k, h + u * r * 1.12 * k + (random() - 0.4) * r * 0.2, Math.sin(a) * s * r * k);
      const stem = i % stems;
      const foot: Vec = stems > 1 ? [Math.cos(stem * 2.1) * 0.16, 0, Math.sin(stem * 2.1) * 0.16] : [0, 0, 0];
      const fork = new Vector3(foot[0] * 2.2 + c.x * 0.12, Math.min(h - r * 0.7 + random() * r * 0.5, c.y - 0.1), foot[2] * 2.2 + c.z * 0.12);
      branches.push([[fork.x, fork.y, fork.z], [(fork.x + c.x) / 2, (fork.y + c.y) / 2 + 0.05, (fork.z + c.z) / 2], [c.x, c.y, c.z]]);
      if (i < stems) branches.unshift([foot, [foot[0] * 1.5 + (random() - 0.5) * 0.08, h * 0.4, foot[2] * 1.5], [foot[0] * 2.2, h - r * 0.45, foot[2] * 2.2]]);
      const size = r * (0.22 + random() * 0.2);
      const count = Math.round(1150 * size * size + 45);
      for (let j = 0; j < count; j++) {
        const [v, b] = [random() * 2 - 1, random() * Math.PI * 2];
        const f = Math.sqrt(1 - v * v);
        const out = new Vector3(Math.cos(b) * f, v, Math.sin(b) * f);
        const p = c.clone().addScaledVector(out.clone().multiply(new Vector3(1.1, 0.62, 1.1)), size * Math.cbrt(random()) * 1.12);
        // Leaves look away from the middle of the tree, which gives the crown soft light and shade.
        const way = p.clone().sub(centre).normalize().multiplyScalar(1.1).add(out.multiplyScalar(0.6)).add(new Vector3(random() - 0.5, random() * 0.5, random() - 0.5)).normalize();
        const q = new Quaternion().setFromUnitVectors(FRONT, way).multiply(new Quaternion().setFromAxisAngle(FRONT, random() * 6.3));
        const big = 0.13 + random() * 0.1;
        leaves.push({ m: new Matrix4().compose(p, q, new Vector3(big, big, big)), color: colors[Math.floor(random() * colors.length)]! });
      }
    }
    return { leaves, branches };
  }, []);
  return (
    <group position={at}>
      <Fixed>{branches.map((b, i) => <Wire key={i} through={b} r={i < stems ? (0.05 + r * 0.032) / Math.sqrt(stems) : 0.022 + r * 0.006} color={trunk} />)}</Fixed>
      <Many geometry={LEAF()} things={leaves} finish="satin" sides />
    </group>
  );
}

/** Tall grass in a field of the given size. y is the ground. */
export function Grass({ fields, seed, colors = ["#8d8a5c", "#a09a6b", "#767c4c", "#b0a778"], h = 0.7 }: { fields: Array<{ at: Vec; w: number; d: number; dense?: number; h?: number }>; seed: number; colors?: string[]; h?: number }) {
  const blades = useMemo(() => {
    const random = dice(seed * 67 + 3);
    for (let i = 0; i < 6; i++) random();
    return fields.flatMap((f) =>
      Array.from({ length: Math.round(f.w * f.d * (f.dense ?? 8)) }, () => ({ x: f.at[0] + (random() - 0.5) * f.w, z: f.at[2] + (random() - 0.5) * f.d, s: 0.7 + random() * 0.6 })).flatMap((t) =>
        Array.from({ length: 16 }, () => {
          const a = random() * 6.283;
          const q = new Quaternion().setFromAxisAngle(UP, a).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.1 + random() * 0.6));
          const long = (f.h ?? h) * t.s * (0.6 + random() * 0.55);
          return { m: new Matrix4().compose(new Vector3(t.x + Math.sin(a) * 0.04, f.at[1], t.z + Math.cos(a) * 0.04), q, new Vector3(0.028, long, long * 0.9)), color: colors[Math.floor(random() * colors.length)]! };
        }),
      ),
    );
  }, []);
  return <Many geometry={BLADE()} things={blades} sides />;
}

/** A clipped hedge. */
export function Hedge({ list, seed, colors = DEEP }: { list: Array<{ at: Vec; size: Vec }>; seed: number; colors?: string[] }) {
  const leaves = useMemo(() => {
    const random = dice(seed * 41 + 13);
    for (let i = 0; i < 6; i++) random();
    return list.flatMap(({ at, size: [w, h, d] }) => {
      const faces: Array<[number, () => Vec, Vector3]> = [
        [w * d, () => [(random() - 0.5) * w, h, (random() - 0.5) * d], new Vector3(0, 1, 0)],
        [w * h, () => [(random() - 0.5) * w, random() * h, d / 2], new Vector3(0, 0, 1)],
        [w * h, () => [(random() - 0.5) * w, random() * h, -d / 2], new Vector3(0, 0, -1)],
        [d * h, () => [w / 2, random() * h, (random() - 0.5) * d], new Vector3(1, 0, 0)],
        [d * h, () => [-w / 2, random() * h, (random() - 0.5) * d], new Vector3(-1, 0, 0)],
      ];
      return faces.flatMap(([area, place, out]) =>
        Array.from({ length: Math.round(area * 150) }, () => {
          const p = place();
          const q = new Quaternion().setFromUnitVectors(FRONT, out.clone().add(new Vector3(random() - 0.5, random() * 0.5, random() - 0.5).multiplyScalar(0.9)).normalize()).multiply(new Quaternion().setFromAxisAngle(FRONT, random() * 6.3));
          const s = 0.1 + random() * 0.05;
          return { m: new Matrix4().compose(new Vector3(at[0] + p[0], at[1] + p[1], at[2] + p[2]), q, new Vector3(s, s, s)), color: colors[Math.floor(random() * colors.length)]! };
        }),
      );
    });
  }, []);
  return (
    <>
      {list.map((b, i) => <Box key={i} at={b.at} size={b.size} color={colors[2]!} round={0.03} />)}
      <Many geometry={LEAF()} things={leaves} finish="satin" sides />
    </>
  );
}
