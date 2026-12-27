import type { Point } from "../world/plan.ts";
import type { Place } from "../world/rally.ts";
import type { Actor } from "../world/world.ts";
import type { Figure } from "./people/style.ts";

/** How arms and legs bend, so that hands and feet are where they should be. */

export type Pair = [number, number];

const limit = (n: number, most = 1) => Math.min(most, Math.max(-most, n));

/**
 * The angles of a limb that hangs down when they are 0, for its end to be at x, y, z from its
 * beginning: the upper joint forward and to the side, and the lower one. Knees bend to the back
 * (`way` 1) and elbows to the front (-1). What is too far away is pointed at.
 */
export function bend(x: number, y: number, z: number, upper: number, lower: number, way: 1 | -1 = 1): [swing: number, side: number, bend: number] {
  const angle = way * Math.acos(limit((x * x + y * y + z * z - upper ** 2 - lower ** 2) / (2 * upper * lower)));
  const [down, behind] = [upper + lower * Math.cos(angle), lower * Math.sin(angle)];
  const side = Math.asin(limit(x / down));
  const swing = Math.atan2(-behind, down * Math.cos(side)) - Math.atan2(z, -y);
  // The short way around.
  return [Math.atan2(Math.sin(swing), Math.cos(swing)), side, angle];
}

/** A point beside and in front of their place, as they see it. */
export function near(a: Actor, side: number, ahead: number): Point {
  const [sin, cos] = [Math.sin(a.face), Math.cos(a.face)];
  return { x: a.x + cos * side + sin * ahead, z: a.z - sin * side + cos * ahead };
}

/** Puts them beside and behind their place. */
export function stand(f: Figure, a: Actor, side: number, back: number): void {
  const { x, z } = near(a, side, -back);
  f.root.position.set(x, 0, z);
  f.root.rotation.y = a.face;
}

/** The angles of an arm: shoulder forward and to the side, and elbow. */
export type Arm = [arm: number, side: number, elbow: number];

/** How they hold something that is at x, y, z from the lower end of their upper body. */
export function grasp(f: Figure, i: 0 | 1, x: number, y: number, z: number): Arm {
  const shoulder = f.arms[i].position;
  // The palm is in front of the lower arm. The mug is held with it.
  const { y: down, z: ahead } = f.mug.position;
  const [arm, side, elbow] = bend(x - shoulder.x, y - shoulder.y, z - shoulder.z, -f.elbows[i].position.y, Math.hypot(down, ahead), -1);
  return [arm, side, elbow + Math.atan2(ahead, -down)];
}

type Spot = [x: number, y: number, z: number];

/** The same place, once from the hip and once from the lower end of an upper body that leans and turns. */
function leaned([x, y, z]: Spot, lean: number, twist: number): Spot {
  const ahead = z * Math.cos(lean) - y * Math.sin(lean);
  return [x * Math.cos(twist) - ahead * Math.sin(twist), y * Math.cos(lean) + z * Math.sin(lean), x * Math.sin(twist) + ahead * Math.cos(twist)];
}

/** How far from the edge of a round table their hip is, so that their knees just do not touch it. */
export function atTable(f: Figure, r: number, apart: number): number {
  const thigh = -f.knees[1].position.y;
  const side = f.legs[1].position.x + thigh * Math.sin(apart);
  // A knee is about a fifth as thick as a thigh is long. Beside the middle the edge is further away.
  return Math.max(0.205, thigh * Math.cos(apart) + thigh * 0.2 + 0.025 - (r - Math.sqrt(r ** 2 - side ** 2)));
}

/** A hand on the knee of somebody who sits with their legs `apart`. */
export function onKnee(f: Figure, i: 0 | 1, apart: number, lean: number, twist: number): Arm {
  const thigh = -f.knees[i].position.y * 0.8;
  return grasp(f, i, ...leaned([f.legs[i].position.x + thigh * Math.sin(apart), 0.1, thigh * Math.cos(apart)], lean, twist));
}

/** How far somebody turns their right shoulder forward to reach something. */
export const TURN = -0.55;

/**
 * How somebody who sits takes something in the room with the right hand: they turn, and lean forward
 * only as far as they need to. `high` is where their hip is, and `back` how far behind their place.
 */
export function reach(f: Figure, a: Actor, high: number, back: number, at: Place, least: number, most: number): { lean: number; arm: Arm } {
  const size = f.root.scale.x;
  const [sin, cos] = [Math.sin(a.face), Math.cos(a.face)];
  const from = near(a, 0, -back);
  const [dx, dz] = [(at.x - from.x) / size, (at.z - from.z) / size];
  const place: Spot = [cos * dx - sin * dz, at.y / size - high, sin * dx + cos * dz];
  const shoulder = f.arms[1].position;
  // Almost stretched.
  const long = 0.96 * (Math.hypot(f.mug.position.y, f.mug.position.z) - f.elbows[1].position.y);
  const far = (lean: number) => {
    const [x, y, z] = leaned(place, lean, TURN);
    return Math.hypot(x - shoulder.x, y - shoulder.y, z - shoulder.z) > long;
  };
  let lean = least;
  if (far(least)) {
    let step = (most - least) / 2;
    lean = least + step;
    for (let i = 0; i < 11; i++) lean += (far(lean) ? 1 : -1) * (step /= 2);
  }
  return { lean, arm: grasp(f, 1, ...leaned(place, lean, TURN)) };
}
