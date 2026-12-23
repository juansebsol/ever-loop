import type { ThreeElements } from "@react-three/fiber";
import { BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, MeshStandardMaterial, SphereGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/** The few shapes everything in the office is made of. Equal ones share their geometry and material. */

const shapes = new Map<string, BufferGeometry>();
const paints = new Map<string, MeshStandardMaterial>();

function shape(key: string, make: () => BufferGeometry): BufferGeometry {
  let g = shapes.get(key);
  if (!g) shapes.set(key, (g = make()));
  return g;
}

export function paint(color: string, glow = 0): MeshStandardMaterial {
  const key = `${color} ${glow}`;
  let m = paints.get(key);
  if (!m) paints.set(key, (m = new MeshStandardMaterial({ color, roughness: 0.82, emissive: new Color(color), emissiveIntensity: glow })));
  return m;
}

type Vec = [number, number, number];
type Rest = Omit<ThreeElements["mesh"], "position" | "geometry" | "material" | "args">;

interface Common extends Rest {
  /** Where its middle stands; y is its underside. */
  at?: Vec;
  color: string;
  glow?: number;
}

export function Box({ at = [0, 0, 0], size, color, glow, round = 0.03, ...rest }: Common & { size: Vec; round?: number }) {
  const [w, h, d] = size;
  const r = Math.min(round, w / 2, h / 2, d / 2);
  return <mesh castShadow receiveShadow {...rest} position={[at[0], at[1] + h / 2, at[2]]} geometry={shape(`box ${size} ${r}`, () => new RoundedBoxGeometry(w, h, d, 2, r))} material={paint(color, glow)} />;
}

export function Rod({ at = [0, 0, 0], r, top = r, h, color, glow, sides = 20, ...rest }: Common & { r: number; top?: number; h: number; sides?: number }) {
  return <mesh castShadow receiveShadow {...rest} position={[at[0], at[1] + h / 2, at[2]]} geometry={shape(`rod ${r} ${top} ${h} ${sides}`, () => new CylinderGeometry(top, r, h, sides))} material={paint(color, glow)} />;
}

/** Its position is its middle. */
export function Ball({ at = [0, 0, 0], r, color, glow, ...rest }: Common & { r: number }) {
  return <mesh castShadow {...rest} position={at} geometry={shape(`ball ${r}`, () => new SphereGeometry(r, 20, 14))} material={paint(color, glow)} />;
}

/** Hangs down from its position, like an arm. */
export function Limb({ at = [0, 0, 0], r, h, color, glow, ...rest }: Common & { r: number; h: number }) {
  return <mesh castShadow {...rest} position={[at[0], at[1] - h / 2, at[2]]} geometry={shape(`limb ${r} ${h}`, () => new CapsuleGeometry(r, Math.max(0.001, h - r), 4, 12))} material={paint(color, glow)} />;
}
