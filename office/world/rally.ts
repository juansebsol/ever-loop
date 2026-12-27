import { FURNITURE, type Point } from "./plan.ts";

/**
 * The game of table tennis. The ball does not look for the players: their arms say
 * where the paddle will be at the next hit, and the ball flies exactly there. So
 * the two always meet, however long somebody's arms are.
 */

/** The ones who play, by the end of the table they stand at. */
export type Side = 0 | 1;
export const sideOf = (at: Point): Side => (at.x < FURNITURE.tennis.x ? 0 : 1);

export interface Place extends Point {
  y: number;
}

/** What a player does at a moment. */
export interface Move {
  /** -1 is drawn back, 0 is where the paddle meets the ball, 1 is after it. */
  swing: number;
  /** How far to the side and how high they hit, from -1 to 1. */
  across: number;
  high: number;
  /** A small jump to the next place, from 0 to 1. */
  hop: number;
}

/** Seconds from one hit to the next. */
export const BEAT = 0.72;
const GRAVITY = 9.81;
export const BALL = 0.022;
/** Where the ball is when it touches the table. */
const LOW = 0.752 + BALL;
/** How far behind the net it does that. */
const BOUNCE = 0.56;
/** How much of the time between two hits an arm needs from drawn back to the hit. */
const STROKE = 0.38;

const limit = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => limit(n) ** 2 * (3 - 2 * limit(n));

/** Hits are different, and always the same for the same number. */
const across = (hit: number) => Math.sin(hit * 2.3);
const high = (hit: number) => Math.sin(hit * 1.7 + 1);

/** `since` is the time since their last hit. The next one is at 2, because the other player hits in between. */
function swingAt(since: number): number {
  const near = since > 1 ? since - 2 : since;
  if (Math.abs(near) < STROKE) return 2 * smooth((near + STROKE) / (2 * STROKE)) - 1;
  return 1 - 2 * smooth((since - STROKE) / (2 - 2 * STROKE));
}

/** From one paddle over the net to the other, with one touch of the table. `part` goes from 0 to 1. */
export function fly(from: Place, to: Place, part: number): Place {
  const touch = (FURNITURE.tennis.x + Math.sign(to.x - from.x) * BOUNCE - from.x) / (to.x - from.x);
  const [a, b, passed, all] = part < touch ? [from.y, LOW, part, touch] : [LOW, to.y, part - touch, 1 - touch];
  return {
    x: from.x + (to.x - from.x) * part,
    y: a + ((b - a) * passed) / all + (GRAVITY / 2) * passed * (all - passed) * BEAT ** 2,
    z: from.z + (to.z - from.z) * part,
  };
}

export class Rally {
  /** The number of the first hit, or null while somebody is missing. Player 0 has the even ones. */
  #first: number | null = null;
  /** Where the paddle is at each of the latest and next hits. */
  readonly #meets = new Map<number, Place>();
  readonly #seen: [number, number] = [-Infinity, -Infinity];

  /**
   * Whoever plays asks on every frame, and whoever stops asking has left the game.
   * `meet` says where the front of their paddle is when they hit like this.
   */
  move(side: Side, seconds: number, meet: (move: Move) => Place): Move {
    const now = seconds / BEAT;
    this.#seen[side] = now;
    if (now - this.#seen[side ? 0 : 1] > 0.5) {
      this.#first = null;
      this.#meets.clear();
    } else this.#first ??= Math.ceil(now) + 2;

    const last = Math.floor((now - side) / 2) * 2 + side;
    const next = last + 2;
    const since = now - last;
    // They begin to swing a moment before the first ball. Alone, they only keep moving a bit.
    const plays = this.#first === null ? 0 : smooth(now - this.#first + 2);
    const goes = smooth((since - 0.7) / 0.6);
    const aim = (of: (hit: number) => number) => plays * (of(last) + (of(next) - of(last)) * goes);
    if (this.#first !== null) {
      for (const hit of [last, next]) {
        if (hit >= this.#first && !this.#meets.has(hit)) this.#meets.set(hit, meet({ swing: 0, across: across(hit), high: high(hit), hop: 0 }));
      }
      this.#meets.delete(last - 2);
    }
    return { swing: plays * swingAt(since) + (1 - plays) * 0.2 * Math.sin(now * 1.1), across: aim(across), high: aim(high), hop: plays * Math.sin(Math.PI * limit((since - 0.7) / 0.6)) };
  }

  /** Where the ball is, or null while nobody plays. */
  ball(seconds: number): Place | null {
    const now = seconds / BEAT;
    if (this.#first === null || now < this.#first || now - Math.min(...this.#seen) > 0.5) return null;
    const hit = Math.floor(now);
    const [from, to] = [this.#meets.get(hit), this.#meets.get(hit + 1)];
    return from && to ? fly(from, to, now - hit) : null;
  }
}
