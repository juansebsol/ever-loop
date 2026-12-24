import { CapsuleGeometry, CylinderGeometry, Group, Mesh, SphereGeometry, TorusGeometry, type BufferGeometry, type Material } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Kind } from "../server/types.ts";
import { colorOf, type Look } from "../world/look.ts";
import { fuse, LIVE } from "./fuse.ts";
import { dice, once, paint, turned, type Finish } from "./kit.tsx";

/** A person: body parts, and the joints they move at. 0 hangs down, negative angles point forward. */
export interface Figure {
  root: Group;
  /** Goes up and down, and leans. Its middle is the hip. */
  body: Group;
  torso: Group;
  head: Group;
  smile: Mesh;
  /** Open, for talking. */
  mouth: Mesh;
  arms: [Group, Group];
  elbows: [Group, Group];
  legs: [Group, Group];
  knees: [Group, Group];
  mug: Group;
  paddle: Group;
  phone: Group;
  /** A tin head to wear over the own one. */
  tin: Group;
  /** Frees the memory of the graphics chip. */
  letGo(): void;
}

export const HIP = 0.8;
const INK = "#23272e";

const ball = (r: number) => once(`f-ball ${r}`, () => new SphereGeometry(r, 36, 26));
const limb = (r: number, h: number) => once(`f-limb ${r} ${h}`, () => new CapsuleGeometry(r, h - r, 8, 18).translate(0, -h / 2, 0));

/** Narrower towards the hand or the foot. */
const tapered = (r: number, end: number, h: number): BufferGeometry =>
  turned([[0.001, -h - end * 0.7], [end * 0.75, -h - end * 0.4], [end, -h], [(r + end) / 2, -h / 2], [r, 0], [r * 0.8, r * 0.62], [0.001, r * 0.95]], 20);

function group(parent: Group, x = 0, y = 0, z = 0): Group {
  const g = new Group();
  g.userData = LIVE;
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

function put(parent: Group, geometry: BufferGeometry, color: string, finish: Finish = "matte", at: [number, number, number] = [0, 0, 0], scale: [number, number, number] = [1, 1, 1], turn: [number, number, number] = [0, 0, 0]): Mesh {
  const m = new Mesh<BufferGeometry, Material>(geometry, paint(color, finish));
  m.position.set(...at);
  m.scale.set(...scale);
  m.rotation.set(...turn);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

const TORSO = turned([[0.001, -0.1], [0.1, -0.085], [0.145, -0.03], [0.146, 0.05], [0.136, 0.16], [0.146, 0.28], [0.166, 0.38], [0.158, 0.44], [0.115, 0.487], [0.062, 0.506], [0.052, 0.512]], 40);
const COLLAR = () => once("collar", () => new TorusGeometry(0.056, 0.015, 12, 32));

export function buildFigure(look: Look, { role, color }: Pick<Kind, "role" | "color">): Figure {
  const shirt = colorOf({ role, color });
  const root = new Group();
  root.scale.setScalar(look.size);
  const body = group(root, 0, HIP, 0);

  const legs = [-1, 1].map((s) => group(body, s * 0.076, -0.02, 0)) as [Group, Group];
  const knees = legs.map((leg) => {
    put(leg, tapered(0.082, 0.062, 0.36), look.trousers, "cloth");
    const knee = group(leg, 0, -0.37, 0);
    put(knee, tapered(0.063, 0.05, 0.31), look.trousers, "cloth");
    put(knee, once("shoe", () => new RoundedBoxGeometry(0.088, 0.075, 0.225, 6, 0.036)), look.shoes, "satin", [0, -0.372, 0.04]);
    return knee;
  }) as [Group, Group];

  const torso = group(body);
  put(torso, TORSO, shirt, "cloth", [0, 0, 0], [1, 1, 0.7]);
  put(torso, COLLAR(), role === "manager" ? "#f3f0ea" : shirt, "cloth", [0, 0.503, 0.004], [1, 0.86, 1], [Math.PI / 2 - 0.16, 0, 0]);
  if (role === "manager") {
    // A jacket over a white shirt.
    put(torso, once("lapel", () => new RoundedBoxGeometry(0.07, 0.2, 0.02, 4, 0.01)), "#f3f0ea", "cloth", [0, 0.39, 0.107], [1, 1, 1], [-0.1, 0, 0]);
    for (const s of [-1, 1]) put(torso, once("lapel side", () => new RoundedBoxGeometry(0.05, 0.25, 0.022, 4, 0.01)), shirt, "cloth", [s * 0.042, 0.375, 0.114], [1, 1, 1], [-0.1, 0, s * -0.24]);
  }

  const arms = [-1, 1].map((s) => {
    const arm = group(torso, s * 0.172, 0.425, 0);
    arm.rotation.z = s * 0.13;
    return arm;
  }) as [Group, Group];
  const elbows = arms.map((arm) => {
    put(arm, tapered(0.056, 0.045, 0.25), shirt, "cloth");
    const elbow = group(arm, 0, -0.255, 0);
    put(elbow, tapered(0.045, 0.034, 0.2), shirt, "cloth");
    put(elbow, ball(0.04), look.skin, "satin", [0, -0.245, 0], [0.82, 1.2, 1]);
    return elbow;
  }) as [Group, Group];

  const mug = group(elbows[1], 0, -0.25, 0.05);
  put(mug, once("mug", () => new CylinderGeometry(0.036, 0.03, 0.08, 24)), "#f3f0ea", "gloss", [0, 0, 0.01], [1, 1, 1], [Math.PI / 2, 0, 0]);
  const paddle = group(elbows[1], 0, -0.33, 0);
  put(paddle, once("paddle", () => new CylinderGeometry(0.08, 0.08, 0.014, 28)), "#a83a34", "matte", [0, 0, 0], [1, 1, 1], [0, 0, Math.PI / 2]);
  const phone = group(elbows[1], 0, -0.27, 0.03);
  put(phone, once("phone", () => new RoundedBoxGeometry(0.07, 0.145, 0.012, 4, 0.006)), INK, "gloss");
  mug.visible = paddle.visible = phone.visible = false;

  const head = group(torso, 0, 0.505, 0);
  put(head, limb(0.048, 0.14), look.skin, "satin", [0, 0.09, 0]);
  put(head, ball(0.138), look.skin, "satin", [0, 0.185, 0.006], [0.92, 1.1, 0.98]);
  put(head, ball(0.017), look.skin, "satin", [0, 0.17, 0.143], [0.8, 1.15, 1]);
  for (const s of [-1, 1]) {
    put(head, ball(0.028), look.skin, "satin", [s * 0.126, 0.175, 0], [0.45, 1, 0.8]);
    put(head, ball(0.0125), "#1b1d21", "gloss", [s * 0.046, 0.196, 0.131], [0.85, 1.25, 0.5]);
  }
  const smile = put(head, once("smile", () => new TorusGeometry(0.031, 0.0042, 10, 24, 1.7).rotateZ(-Math.PI / 2 - 0.85)), "#8a4540", "satin", [0, 0.149, 0.133], [1, 0.92, 1], [0.24, 0, 0]);
  const mouth = put(head, ball(0.016), "#7c3934", "satin", [0, 0.122, 0.129], [1.3, 0.4, 0.4]);
  mouth.visible = false;
  smile.userData = mouth.userData = LIVE;

  if (look.glasses) {
    for (const s of [-1, 1]) put(head, once("lens", () => new TorusGeometry(0.034, 0.0042, 10, 36)), INK, "gloss", [s * 0.047, 0.195, 0.142]);
    put(head, once("bridge", () => new CylinderGeometry(0.004, 0.004, 0.03, 8)), INK, "gloss", [0, 0.2, 0.145], [1, 1, 1], [0, 0, Math.PI / 2]);
  }
  if (role === "developer") {
    put(head, once("headband", () => new TorusGeometry(0.152, 0.0095, 12, 48, Math.PI)), INK, "satin", [0, 0.2, -0.012], [0.96, 1.02, 1.6]);
    for (const s of [-1, 1]) put(head, once("ear pad", () => new CylinderGeometry(0.046, 0.046, 0.034, 28)), INK, "leather", [s * 0.144, 0.182, -0.008], [1, 1, 0.86], [0, 0, Math.PI / 2]);
  }
  hair(head, look);
  const tin = tinHead(head, shirt);
  tin.visible = false;
  return { root, body, torso, head, smile, mouth, arms, elbows, legs, knees, mug, paddle, phone, tin, letGo: fuse(root, true) };
}

function tinHead(head: Group, color: string): Group {
  const tin = group(head, 0, 0.215, 0);
  const box = (w: number, h: number, d: number, r = 0.012) => once(`tin ${w} ${h} ${d}`, () => new RoundedBoxGeometry(w, h, d, 4, r));
  const TIN = "#c3cacf";
  put(tin, box(0.4, 0.4, 0.38, 0.05), TIN, "gloss");
  put(tin, box(0.32, 0.15, 0.03), INK, "gloss", [0, 0.055, 0.183]);
  for (const s of [-1, 1]) {
    put(tin, ball(0.044), "#ffd877", "matte", [s * 0.078, 0.055, 0.194], [1, 1, 0.45]).material = paint("#ffc94d", "matte", 1.7);
    put(tin, once("tin ear", () => new CylinderGeometry(0.055, 0.055, 0.05, 24)), color, "gloss", [s * 0.215, 0.02, 0], [1, 1, 1], [0, 0, Math.PI / 2]);
  }
  for (const i of [-2, -1, 0, 1, 2]) put(tin, box(0.022, 0.062, 0.02, 0.008), INK, "satin", [i * 0.043, -0.108, 0.187]);
  put(tin, once("antenna", () => new CylinderGeometry(0.009, 0.013, 0.13, 12)), INK, "satin", [0, 0.255, 0]);
  put(tin, ball(0.036), color, "gloss", [0, 0.335, 0]);
  return tin;
}

/** A cap that leaves the face free: a part of a ball, tilted back. */
const cap = (r: number, down: number) => once(`hair ${r} ${down}`, () => new SphereGeometry(r, 40, 26, 0, Math.PI * 2, 0, down));

function hair(head: Group, { hair: kind, hairColor: c }: Look): void {
  const on = (geometry: BufferGeometry, at: [number, number, number], scale?: [number, number, number], turn?: [number, number, number]) => put(head, geometry, c, "satin", at, scale, turn);
  const top = (down = 1.62, tilt = -0.56) => on(cap(0.146, down), [0, 0.196, -0.004], [0.95, 1.09, 1.02], [tilt, 0, 0]);
  switch (kind) {
    case "short":
      top(1.5, -0.62);
      on(ball(0.07), [0.022, 0.305, 0.074], [1.5, 0.5, 0.75], [0.35, 0, -0.12]);
      break;
    case "swept":
      top(1.55, -0.6);
      on(ball(0.08), [-0.02, 0.322, 0.052], [1.42, 0.62, 1.05], [0.2, 0, 0.22]);
      on(ball(0.06), [0.07, 0.3, 0.05], [1, 0.7, 1.1], [0.2, 0, -0.5]);
      break;
    case "bun":
      top(1.62, -0.52);
      on(ball(0.058), [0, 0.348, -0.085], [1, 0.9, 1]);
      break;
    case "bob":
      top(1.62, -0.5);
      on(cap(0.152, 2.05), [0, 0.176, -0.022], [0.99, 1.08, 0.98], [-0.86, 0, 0]);
      for (const s of [-1, 1]) on(ball(0.062), [s * 0.112, 0.128, -0.012], [0.62, 1.3, 1.15]);
      break;
    case "long":
      top(1.62, -0.5);
      on(ball(0.12), [0, 0.06, -0.082], [1.12, 1.62, 0.6], [0.1, 0, 0]);
      for (const s of [-1, 1]) on(ball(0.052), [s * 0.114, 0.1, -0.022], [0.62, 1.9, 1.05]);
      break;
    case "curls": {
      top(1.5, -0.6);
      const random = dice(31);
      for (let i = 0; i < 26; i++) {
        const around = i * 2.4;
        const down = 0.15 + (i / 26) * 1.35;
        const [x, y, z] = [Math.sin(down) * Math.sin(around), Math.cos(down), Math.sin(down) * Math.cos(around)];
        if (z > 0.35 && y < 0.62) continue; // the face
        on(ball(0.044), [x * 0.132, 0.2 + y * 0.146, z * 0.134 - 0.012], [1, 0.85 + random() * 0.3, 1]);
      }
      break;
    }
  }
}
