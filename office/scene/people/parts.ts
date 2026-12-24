import { CatmullRomCurve3, Color, CylinderGeometry, Group, Mesh, MeshPhysicalMaterial, RepeatWrapping, SphereGeometry, TorusGeometry, TubeGeometry, Vector3, type BufferGeometry, type Material, type Texture } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { fuse, LIVE } from "../fuse.ts";
import { dice, drawn, once, paint, type Vec } from "../kit.tsx";
import { frontOf, type Shape } from "./sculpt.ts";
import type { Figure, Style } from "./style.ts";

/** What people of every style are put together from. */

export const INK = "#1c1e23";
/** The light shoes, whose soles need another color. */
export const WHITE_SHOES = "#f1efea";

// ---- Joints and parts

/** Moves on its own, or is not always there. */
export function moving<T extends Mesh | Group>(o: T): T {
  o.userData = LIVE;
  return o;
}

export function group(parent: Group, x = 0, y = 0, z = 0): Group {
  const g = moving(new Group());
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

export function put(parent: Group, geometry: BufferGeometry, material: Material, at: Vec = [0, 0, 0], scale: Vec | number = 1, turn: Vec = [0, 0, 0]): Mesh {
  const m = new Mesh(geometry, material);
  m.position.set(...at);
  if (typeof scale === "number") m.scale.setScalar(scale);
  else m.scale.set(...scale);
  m.rotation.set(...turn);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Where the joints are, in meters. */
export interface Bones {
  hip: number;
  /** From the middle to a leg. */
  hips: number;
  thigh: number;
  shoulder: readonly [side: number, height: number];
  /** How far the arms are from the body. */
  spread: number;
  upperArm: number;
  neck: number;
}

export function skeleton(b: Bones, size: number) {
  const root = new Group();
  root.scale.setScalar(size);
  const body = group(root, 0, b.hip);
  const legs = [-1, 1].map((s) => group(body, s * b.hips)) as [Group, Group];
  const knees = legs.map((leg) => group(leg, 0, -b.thigh)) as [Group, Group];
  const torso = group(body);
  const arms = [-1, 1].map((s) => {
    const arm = group(torso, s * b.shoulder[0], b.shoulder[1]);
    arm.rotation.z = s * b.spread;
    return arm;
  }) as [Group, Group];
  const elbows = arms.map((arm) => group(arm, 0, -b.upperArm)) as [Group, Group];
  const head = group(torso, 0, b.neck);
  return { root, body, legs, knees, torso, arms, elbows, head, own: group(head) };
}

/** What they hold now and then, the tin head, and fewer parts to draw. */
export function finish(joints: ReturnType<typeof skeleton>, { eyes, tin }: Pick<Style, "eyes" | "tin">, bones: Bones, hand: Vec, color: string, face: Figure["face"]): Figure {
  const [x, y, z] = hand;
  const [mug, paddle, phone] = [group(joints.elbows[1], x, y, z), group(joints.elbows[1], x, y - 0.08), group(joints.elbows[1], x, y - 0.02, z - 0.02)];
  const china = paint("#f3f0ea", "gloss");
  put(mug, once("p-mug", () => new CylinderGeometry(0.04, 0.034, 0.085, 28)), china, [0, 0, 0.01], 1, [Math.PI / 2, 0, 0]);
  put(mug, once("p-handle", () => new TorusGeometry(0.024, 0.006, 8, 20)), china, [0, -0.045, 0.01], 1, [0, Math.PI / 2, 0]);
  put(paddle, once("p-paddle", () => new CylinderGeometry(0.08, 0.08, 0.014, 28)), paint("#a83a34"), [0, 0, 0], 1, [0, 0, Math.PI / 2]);
  put(phone, once("p-phone", () => new RoundedBoxGeometry(0.07, 0.145, 0.012, 4, 0.006)), paint(INK, "gloss"));
  mug.visible = paddle.visible = phone.visible = false;
  let worn: Group | null = null;
  if (tin !== null) {
    const place = group(joints.head, 0, eyes - bones.hip - bones.neck + 0.02 * tin);
    place.scale.setScalar(tin);
    worn = tinHead(place, color);
    worn.visible = false;
  }
  return { ...joints, mug, paddle, phone, tin: worn, face, letGo: fuse(joints.root, true) };
}

function tinHead(parent: Group, color: string): Group {
  const tin = group(parent);
  const box = (w: number, h: number, d: number, r = 0.012) => once(`tin ${w} ${h} ${d}`, () => new RoundedBoxGeometry(w, h, d, 4, r));
  const [metal, dark, colored] = [paint("#c3cacf", "gloss"), paint(INK, "satin"), paint(color, "gloss")];
  put(tin, box(0.4, 0.4, 0.38, 0.05), metal);
  put(tin, disc(0.075, 0.075, 0.16), dark, [0, -0.24, 0]);
  put(tin, box(0.32, 0.15, 0.03), paint(INK, "gloss"), [0, 0.055, 0.183]);
  for (const s of [-1, 1]) {
    put(tin, sphere(0.044), paint("#ffc94d", "matte", 1.7), [s * 0.078, 0.055, 0.194], [1, 1, 0.45]);
    put(tin, once("tin ear", () => new CylinderGeometry(0.055, 0.055, 0.05, 24)), colored, [s * 0.215, 0.02, 0], 1, [0, 0, Math.PI / 2]);
  }
  for (const i of [-2, -1, 0, 1, 2]) put(tin, box(0.022, 0.062, 0.02, 0.008), dark, [i * 0.043, -0.108, 0.187]);
  put(tin, once("antenna", () => new CylinderGeometry(0.009, 0.013, 0.13, 12)), dark, [0, 0.255, 0]);
  put(tin, sphere(0.036), colored, [0, 0.335, 0]);
  return tin;
}

export const sphere = (r = 1) => once(`p-ball ${r}`, () => new SphereGeometry(r, 36, 26));
/** The upper half of a ball. */
export const dome = (r: number) => once(`p-dome ${r}`, () => new SphereGeometry(r, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2));
export const disc = (bottom: number, top: number, high: number) => once(`p-disc ${bottom} ${top} ${high}`, () => new CylinderGeometry(top, bottom, high, 36));
/** A part of a circle, open at the bottom. */
export const arc = (wide: number, thick: number, angle: number) => once(`p-arc ${wide} ${thick} ${angle}`, () => new TorusGeometry(wide, thick, 10, 28, angle).rotateZ(-angle / 2 + Math.PI / 2));

/** A line drawn on a face. It follows the shape. */
export const lineOn = (key: string, face: Shape, points: Array<readonly [x: number, y: number]>, thick: number) =>
  once(`line ${key}`, () => new TubeGeometry(new CatmullRomCurve3(points.map(([x, y]) => new Vector3(x, y, frontOf(face, x, y) + thick * 0.25))), 36, thick, 8));
/** `low` is the height of its middle, and `up` how much higher its ends are. */
export const smileOn = (key: string, face: Shape, low: number, wide: number, up: number, thick: number) => lineOn(`smile ${key}`, face, [-1, -0.75, -0.4, 0, 0.4, 0.75, 1].map((k) => [k * wide, low + up * k * k] as const), thick);

/** 1 when the eyes are closed. Everyone blinks at another time, because their `t` is another one. */
export function blink(t: number): number {
  const since = t % 3.7;
  return since < 0.14 ? Math.sin((since / 0.14) * Math.PI) : 0;
}

// ---- What they are made of

const toward = (color: string, other: string, by: number) => new Color(color).lerp(new Color(other), by);
export const darker = (color: string, by = 0.3) => `#${toward(color, "#14161c", by).getHexString()}`;
export const lighter = (color: string, by = 0.3) => `#${toward(color, "#ffffff", by).getHexString()}`;

/** Red cheeks. */
export const blush = (color: string) => `#${toward(color, "#e0685c", 0.2).getHexString()}`;

const stuff = (key: string, make: () => ConstructorParameters<typeof MeshPhysicalMaterial>[0]) => once(`stuff ${key}`, () => new MeshPhysicalMaterial(make()));

const stitches = (): Texture =>
  once("stitches", () => {
    const random = dice(3);
    const t = drawn(256, 256, (c) => {
      const px = c.createImageData(256, 256);
      for (let i = 0; i < 65536; i++) {
        // Rows of small V's.
        const v = Math.abs(((i % 256) % 16) / 16 - 0.5) * 2;
        const row = Math.sin((Math.floor(i / 256) + v * 7) * (Math.PI / 5));
        px.data.fill(88 + row * 60 + (1 - Math.abs(v - 0.5) * 2) * 50 + (random() - 0.5) * 24, i * 4, i * 4 + 3);
        px.data[i * 4 + 3] = 255;
      }
      c.putImageData(px, 0, 0);
    }, false);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(6, 4);
    return t;
  });

/** Standing grain with pores, light enough to take the color of any wood. */
const grain = (): Texture =>
  once("p-grain", () => {
    const random = dice(12);
    const t = drawn(1024, 512, (c) => {
      c.fillStyle = "#f7f4f0";
      c.fillRect(0, 0, 1024, 512);
      for (let i = 0; i < 420; i++) {
        const x = random() * 1024;
        const bend = (random() - 0.5) * 60;
        c.strokeStyle = `rgba(${random() < 0.75 ? "96,60,30" : "255,255,255"},${0.03 + random() * 0.09})`;
        c.lineWidth = 0.6 + random() * 3;
        c.beginPath();
        c.moveTo(x, 0);
        c.bezierCurveTo(x + bend, 170, x - bend, 340, x + bend * 0.4, 512);
        c.stroke();
      }
      for (let i = 0; i < 1400; i++) {
        c.fillStyle = `rgba(110,70,35,${0.05 + random() * 0.14})`;
        c.fillRect(random() * 1024, random() * 512, 1.3, 5 + random() * 13);
      }
    });
    t.wrapS = t.wrapT = RepeatWrapping;
    return t;
  });

export const skin = (color: string) => stuff(`skin ${color}`, () => ({ color, roughness: 0.52, sheen: 0.5, sheenRoughness: 0.45, sheenColor: toward(color, "#ff8a66", 0.5) }));
export const hairy = (color: string) => stuff(`hair ${color}`, () => ({ color, roughness: 0.46, sheen: 0.4, sheenRoughness: 0.35, sheenColor: toward(color, "#ffffff", 0.5) }));
export const cloth = (color: string) => paint(color, "cloth");
export const knit = (color: string) => stuff(`knit ${color}`, () => ({ color, roughness: 1, bumpMap: stitches(), bumpScale: 1.6, sheen: 0.6, sheenRoughness: 0.6, sheenColor: toward(color, "#ffffff", 0.35) }));
export const vinyl = (color: string) => stuff(`vinyl ${color}`, () => ({ color, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.32 }));
export const wood = (color: string) => stuff(`wood ${color}`, () => ({ color, map: grain(), roughness: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.5 }));
export const lacquer = (color: string) => stuff(`lacquer ${color}`, () => ({ color, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.22 }));
/** Lacquer with a picture painted on it. */
export const painted = (map: Texture) => stuff(`painted ${map.uuid}`, () => ({ map, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.22 }));
export const brass = (color = "#cf9f49") => stuff(`brass ${color}`, () => ({ color, metalness: 0.85, roughness: 0.3, clearcoat: 0.45, clearcoatRoughness: 0.32 }));
/** Only its own light, like a lamp. */
export const lit = (color: string, strength: number) => stuff(`lit ${color} ${strength}`, () => ({ color: "#000000", emissive: color, emissiveIntensity: strength, roughness: 1 }));
/** The light in an eye. */
export const glint = () => stuff("glint", () => ({ color: "#ffffff", emissive: "#ffffff", emissiveIntensity: 0.8, roughness: 0.5 }));
