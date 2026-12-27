import { Euler, Quaternion, Vector3 } from "three";
import type { Point } from "../world/plan.ts";
import { BALL, type Move, type Place } from "../world/rally.ts";
import type { Actor } from "../world/world.ts";
import type { Figure, Style } from "./people/style.ts";

/** How a player's body follows the game of `world/rally.ts`. */

/** How far they lean over the table. */
export const LEAN = 0.14;
/** The middle of the blade above the hand, and half of how thick it is. */
export const BLADE = { up: 0.118, half: 0.007 };

/** How much lower the hip is than when they stand, as a part of its height. */
const CROUCH = 0.06;

/** The angles of a stroke, as in `Person`, and how far from their place they stand. */
export function stroke({ hip, hits: [arm, elbow] }: Style, { swing, across, high, to }: Move) {
  // Short arms come from above, so they go down to hit, not up. Whoever has them also has a big head, which needs room in front of the table.
  const above = arm < -Math.PI / 2;
  /** How far they go to the side, in meters. */
  const reach = Math.min(0.16, hip * 0.2);
  return {
    arm: arm - swing * (above ? -0.24 : 0.4) - high * 0.07,
    // It stretches while it hits.
    elbow: elbow + swing * 0.22,
    twist: swing * -0.24,
    // The push comes from the legs.
    lift: hip * CROUCH * (0.35 * swing - 1),
    side: across * reach,
    to: to * reach,
    back: above ? 0.12 : 0,
  };
}

/** A point beside and in front of their place, as they see it. */
function near(a: Actor, side: number, ahead: number): Point {
  const [sin, cos] = [Math.sin(a.face), Math.cos(a.face)];
  return { x: a.x + cos * side + sin * ahead, z: a.z - sin * side + cos * ahead };
}

/** Puts them beside and behind their place. */
export function stand(f: Figure, a: Actor, side: number, back: number): void {
  const { x, z } = near(a, side, -back);
  f.root.position.set(x, 0, z);
  f.root.rotation.y = a.face;
}

type Pair = [number, number];
const limit = (n: number, most = 1) => Math.min(most, Math.max(-most, n));

/** Seconds for one step, and how high the foot goes at most. */
const STEP = { time: 0.24, high: 0.05 };

/** Two feet that stay where they are on the floor until they make a step, one after the other. */
export class Feet {
  #at: [Point, Point] | null = null;
  #step: { foot: 0 | 1; from: Point; to: Point; done: number } | null = null;

  /** They walk away. */
  leave(): void {
    this.#at = this.#step = null;
  }

  /** The angles of the legs of someone whose body is where `f` says, and who wants to be at `side`. */
  angles(f: Figure, { hip }: Style, a: Actor, side: number, back: number, seconds: number): { leg: Pair; knee: Pair; apart: Pair } {
    const size = f.root.scale.x;
    const thigh = -f.knees[0].position.y;
    const shin = hip - thigh;
    const [sin, cos] = [Math.sin(a.face), Math.cos(a.face)];
    // So far forward that the lower leg is almost upright, and a bit wider than the hips.
    const ahead = 0.8 * Math.sqrt(thigh ** 2 - (thigh - hip * CROUCH) ** 2);
    const wide = f.legs[1].position.x + hip * 0.06;
    const home = ([-1, 1] as const).map((s) => near(a, side + s * wide * size, ahead * size - back)) as [Point, Point];
    const at = (this.#at ??= f.legs.map((leg) => ({ x: f.root.position.x + cos * leg.position.x * size, z: f.root.position.z - sin * leg.position.x * size })) as [Point, Point]);

    if (!this.#step) {
      const [left, right] = at.map((p, i) => Math.hypot(home[i]!.x - p.x, home[i]!.z - p.z) > 0.02) as [boolean, boolean];
      // The foot on the side they go to is the first.
      const way = at.reduce((sum, p, i) => sum + cos * (home[i]!.x - p.x) - sin * (home[i]!.z - p.z), 0);
      const foot = left && right ? (way > 0 ? 1 : 0) : left ? 0 : right ? 1 : null;
      if (foot !== null) this.#step = { foot, from: at[foot], to: home[foot], done: 0 };
    }
    let up = 0;
    const step = this.#step;
    if (step) {
      step.done = Math.min(1, step.done + seconds / STEP.time);
      const part = step.done ** 2 * (3 - 2 * step.done);
      const [dx, dz] = [step.to.x - step.from.x, step.to.z - step.from.z];
      at[step.foot] = { x: step.from.x + dx * part, z: step.from.z + dz * part };
      up = Math.sin(Math.PI * step.done) * Math.min(STEP.high, hip * 0.08, 0.02 + Math.hypot(dx, dz) * 0.3);
      if (step.done === 1) this.#step = null;
    }

    const [leg, knee, apart]: [Pair, Pair, Pair] = [[0, 0], [0, 0], [0, 0]];
    for (const i of [0, 1] as const) {
      // From the hip to the sole, in the size and the direction of the body.
      const [rx, rz] = [(at[i].x - f.root.position.x) / size, (at[i].z - f.root.position.z) / size];
      const x = cos * rx - sin * rz - f.legs[i].position.x;
      const y = (step?.foot === i ? up / size : 0) - f.body.position.y;
      const z = sin * rx + cos * rz;
      const bend = Math.acos(limit((x * x + y * y + z * z - thigh ** 2 - shin ** 2) / (2 * thigh * shin)));
      const [down, behind] = [thigh + shin * Math.cos(bend), shin * Math.sin(bend)];
      knee[i] = bend;
      apart[i] = Math.asin(limit(x / down));
      leg[i] = Math.atan2(-behind, down * Math.cos(apart[i])) - Math.atan2(z, -y);
    }
    return { leg, knee, apart };
  }
}

const turned = (x: number, z = 0) => new Quaternion().setFromEuler(new Euler(x, 0, z));

/** The hand holds the paddle so that it looks at the other player in the moment of the hit, a bit outward. `spread` is how far the arm is from the body. */
export function hold({ paddle }: Figure, { hits: [arm, elbow] }: Style, spread: number): void {
  paddle.quaternion.copy(turned(LEAN).multiply(turned(arm, spread)).multiply(turned(elbow)).invert().multiply(turned(0, -0.5)));
}

const front = new Vector3();

/** Where the ball touches the paddle in this move. It bends the joints, so set them again afterwards. */
export function meets(f: Figure, style: Style, spread: number, a: Actor, move: Move): Place {
  const { arm, elbow, twist, lift, side, back } = stroke(style, move);
  stand(f, a, side, back);
  f.body.position.y = style.hip + lift;
  f.body.rotation.z = 0;
  f.torso.rotation.set(LEAN, twist, 0);
  f.torso.scale.y = 1;
  f.arms[1].rotation.set(arm, 0, spread);
  f.elbows[1].rotation.x = elbow;
  front.set(0, BLADE.up, BLADE.half + BALL);
  for (const joint of [f.paddle, f.elbows[1], f.arms[1], f.torso, f.body, f.root]) {
    joint.updateMatrix();
    front.applyMatrix4(joint.matrix);
  }
  return { x: front.x, y: front.y, z: front.z };
}
