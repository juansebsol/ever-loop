import type { ThreeElements } from "@react-three/fiber";
import { useLayoutEffect, useRef } from "react";
import {
  BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, LatheGeometry, Matrix4, MeshPhysicalMaterial, RepeatWrapping, Shape, SphereGeometry, SplineCurve, SRGBColorSpace, TubeGeometry, Vector2, Vector3,
  type InstancedMesh, type Texture,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/** The shapes and materials everything in the office is made of. Equal ones are shared. */

export type Vec = [number, number, number];
export type Finish = "matte" | "satin" | "gloss" | "cloth" | "leather" | "wood" | "metal";

const kept = new Map<string, unknown>();
export function once<T>(key: string, make: () => T): T {
  if (!kept.has(key)) kept.set(key, make());
  return kept.get(key) as T;
}

/** The same "random" numbers each time. */
export function dice(seed: number): () => number {
  let n = seed;
  return () => (n = (n * 1103515245 + 12345) % 2147483648) / 2147483648;
}

export function drawn(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void, color = true): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const t = new CanvasTexture(canvas);
  if (color) t.colorSpace = SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

const weave = (): Texture =>
  once("weave", () => {
    const random = dice(5);
    const t = drawn(256, 256, (c) => {
      const px = c.createImageData(256, 256);
      for (let i = 0; i < 65536; i++) {
        const thread = Math.sin((i % 256) * 1.57) * Math.sin(Math.floor(i / 256) * 1.57) * 46;
        px.data.fill(128 + thread + (random() - 0.5) * 120, i * 4, i * 4 + 3);
        px.data[i * 4 + 3] = 255;
      }
      c.putImageData(px, 0, 0);
    }, false);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(3, 3);
    return t;
  });

/** Light grain, so that it can take the color of any wood. */
const grain = (): Texture =>
  once("grain", () => {
    const random = dice(9);
    return drawn(1024, 256, (c) => {
      c.fillStyle = "#f2f2f2";
      c.fillRect(0, 0, 1024, 256);
      for (let i = 0; i < 260; i++) {
        const y = random() * 256;
        const bend = (random() - 0.5) * 16;
        c.strokeStyle = `rgba(${random() < 0.7 ? "90,70,50" : "255,255,255"},${0.025 + random() * 0.06})`;
        c.lineWidth = 0.5 + random() * 1.8;
        c.beginPath();
        c.moveTo(0, y);
        c.bezierCurveTo(340, y + bend, 680, y - bend, 1024, y + bend * 0.4);
        c.stroke();
      }
    });
  });

export function paint(color: string, finish: Finish = "matte", glow = 0): MeshPhysicalMaterial {
  return once(`paint ${color} ${finish} ${glow}`, () => {
    const m = new MeshPhysicalMaterial({ color, emissive: new Color(color), emissiveIntensity: glow });
    switch (finish) {
      case "matte":
        m.roughness = 0.9;
        break;
      case "satin":
        m.roughness = 0.48;
        break;
      case "gloss":
        Object.assign(m, { roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.18 });
        break;
      case "cloth":
        Object.assign(m, { roughness: 1, bumpMap: weave(), bumpScale: 0.5, sheen: 0.35, sheenRoughness: 0.7, sheenColor: new Color(color).lerp(new Color("#ffffff"), 0.35) });
        break;
      case "leather":
        Object.assign(m, { roughness: 0.5, clearcoat: 0.18, clearcoatRoughness: 0.5 });
        break;
      case "wood":
        Object.assign(m, { roughness: 0.52, map: grain() });
        break;
      case "metal":
        Object.assign(m, { roughness: 0.3, metalness: 0.95 });
        break;
    }
    return m;
  });
}

type Rest = Omit<ThreeElements["mesh"], "position" | "geometry" | "material" | "args">;

interface Common extends Rest {
  /** Where its middle stands; y is its underside. */
  at?: Vec;
  color: string;
  finish?: Finish;
  glow?: number;
}

export function Box({ at = [0, 0, 0], size, color, finish, glow, round = 0.012, ...rest }: Common & { size: Vec; round?: number }) {
  const [w, h, d] = size;
  const r = Math.min(round, w / 2, h / 2, d / 2);
  return <mesh castShadow receiveShadow {...rest} position={[at[0], at[1] + h / 2, at[2]]} geometry={once(`box ${size} ${r}`, () => new RoundedBoxGeometry(w, h, d, r > 0.03 ? 6 : 3, r))} material={paint(color, finish, glow)} />;
}

export function Rod({ at = [0, 0, 0], r, top = r, h, color, finish, glow, sides = 28, ...rest }: Common & { r: number; top?: number; h: number; sides?: number }) {
  return <mesh castShadow receiveShadow {...rest} position={[at[0], at[1] + h / 2, at[2]]} geometry={once(`rod ${r} ${top} ${h} ${sides}`, () => new CylinderGeometry(top, r, h, sides))} material={paint(color, finish, glow)} />;
}

/** Its position is its middle. */
export function Ball({ at = [0, 0, 0], r, color, finish, glow, ...rest }: Common & { r: number }) {
  return <mesh castShadow receiveShadow {...rest} position={at} geometry={once(`ball ${r}`, () => new SphereGeometry(r, 32, 22))} material={paint(color, finish, glow)} />;
}

export const turned = (line: ReadonlyArray<readonly [number, number]>, sides = 36): BufferGeometry =>
  once(`turned ${line.join(" ")}`, () => new LatheGeometry(new SplineCurve(line.map(([r, y]) => new Vector2(r, y))).getPoints(line.length * 5), sides));

/** Turned like a vase: a smooth line of [radius, height], from the bottom up. */
export function Turned({ at = [0, 0, 0], line, color, finish, glow, ...rest }: Common & { line: ReadonlyArray<readonly [number, number]> }) {
  return <mesh castShadow receiveShadow {...rest} position={at} geometry={turned(line)} material={paint(color, finish, glow)} />;
}

/** A thin tube through some points. */
export function Wire({ through, r, color, finish, glow, ...rest }: Omit<Common, "at"> & { through: ReadonlyArray<Vec>; r: number }) {
  return <mesh castShadow receiveShadow {...rest} geometry={once(`wire ${through.join(" ")} ${r}`, () => new TubeGeometry(new CatmullRomCurve3(through.map((p) => new Vector3(...p))), 40, r, 10))} material={paint(color, finish, glow)} />;
}

/** Bent around whoever sits in it, open towards +z. `reach` is how far it goes around, in radians. */
export function Shell({ at = [0, 0, 0], r, thick, h, reach = 2.6, color, finish, glow, ...rest }: Common & { r: number; thick: number; h: number; reach?: number }) {
  const geometry = once(`shell ${r} ${thick} ${h} ${reach}`, () => {
    const s = new Shape();
    const from = Math.PI / 2 - reach / 2;
    const [outer, inner] = [r - 0.02, r - thick + 0.02];
    s.absarc(0, 0, outer, from, from + reach, false);
    s.absarc(0, 0, inner, from + reach, from, true);
    const g = new ExtrudeGeometry(s, { depth: Math.max(0.001, h - 0.04), bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 4, curveSegments: 28 });
    // Drawn flat, then stood up: its back is at -z.
    return g.rotateX(-Math.PI / 2).translate(0, 0.02, 0);
  });
  return <mesh castShadow receiveShadow {...rest} position={at} geometry={geometry} material={paint(color, finish, glow)} />;
}

/** Many equal things at once, such as books or leaves. */
export function Many({ geometry, color = "#ffffff", finish = "matte", things, sides = false, shadow = true }: { geometry: BufferGeometry; color?: string; finish?: Finish; things: ReadonlyArray<{ m: Matrix4; color?: string }>; sides?: boolean; shadow?: boolean }) {
  const ref = useRef<InstancedMesh>(null!);
  useLayoutEffect(() => {
    const c = new Color();
    things.forEach((t, i) => {
      ref.current.setMatrixAt(i, t.m);
      if (t.color) ref.current.setColorAt(i, c.set(t.color));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [things]);
  const material = once(`many ${color} ${finish} ${sides}`, () => {
    const m = paint(color, finish).clone();
    if (sides) m.side = DoubleSide;
    return m;
  });
  return <instancedMesh key={things.length} ref={ref} args={[geometry, material, things.length]} castShadow={shadow} receiveShadow={shadow} />;
}
