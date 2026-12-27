import { Euler, Quaternion, Vector3 } from "three";
import { BALL, type Move, type Place } from "../world/rally.ts";
import type { Actor } from "../world/world.ts";
import type { Figure, Style } from "./people/style.ts";

/** How a player's body follows the game of `world/rally.ts`. */

/** How far they lean over the table. */
export const LEAN = 0.14;
/** The middle of the blade above the hand, and half of how thick it is. */
export const BLADE = { up: 0.118, half: 0.007 };

/** The angles of a stroke, as in `Person`, and how far from their place they stand. */
export function stroke({ hits: [arm, elbow] }: Style, { swing, across, high, hop }: Move) {
  // Short arms come from above, so they go down to hit, not up. Whoever has them also has a big head, which needs room in front of the table.
  const above = arm < -Math.PI / 2;
  return {
    arm: arm - swing * (above ? -0.24 : 0.4) - high * 0.07,
    // It stretches while it hits.
    elbow: elbow + swing * 0.22,
    twist: swing * -0.24,
    lift: hop * 0.03 - 0.03,
    side: across * 0.13,
    back: above ? 0.12 : 0,
  };
}

/** Puts them beside and behind their place. */
export function stand(f: Figure, a: Actor, side: number, back: number): void {
  const [sin, cos] = [Math.sin(a.face), Math.cos(a.face)];
  f.root.position.set(a.x + cos * side - sin * back, 0, a.z - sin * side - cos * back);
  f.root.rotation.y = a.face;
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
