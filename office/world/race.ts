import { GAME, LOUNGE, type RestSpot } from "./plan.ts";
import type { Place } from "./rally.ts";

/**
 * The board game: a race with dice. Everybody has a piece and a track of their own in
 * front of them, so that also short arms reach all of it. It only counts the time that
 * is shown, so nothing is missed while the page is not in view.
 */

/** The places at the table, in the order of `LOUNGE`. */
export type Chair = 0 | 1 | 2 | 3;
const CHAIRS: ReadonlyArray<RestSpot> = LOUNGE.filter((s) => s.kind === "board game");
/** Whose turn is after whose: around the table. */
const AROUND: readonly Chair[] = [0, 2, 1, 3];
export const chairOf = (at: { x: number; z: number }): Chair => CHAIRS.findIndex((c) => Math.hypot(c.x - at.x, c.z - at.z) < 0.05) as Chair;

/** The board lies on the table. */
export const TOP = GAME.top + 0.01;
/** Two rows, there and back. */
const ROW = 9;
export const FIELDS = ROW * 2;
const ROWS = [0.352, 0.294] as const;
const APART = 0.097;

/** A place on the board, seen from a chair: how far from the middle, and how far around to the right. */
export function spot(chair: Chair, far: number, around: number, up = 0): Place {
  const { face } = CHAIRS[chair]!;
  const [sin, cos, side, ahead] = [Math.sin(face), Math.cos(face), Math.sin(around) * far, -Math.cos(around) * far];
  return { x: GAME.x + cos * side + sin * ahead, y: TOP + up, z: GAME.z - sin * side + cos * ahead };
}

/** Where a field is, from the first one on the left to the last one behind it. */
export const field = (chair: Chair, n: number): Place => (n < ROW ? spot(chair, ROWS[0], (n - (ROW - 1) / 2) * APART) : spot(chair, ROWS[1], ((ROW - 1) / 2 - (n - ROW)) * APART));

export interface Die extends Place {
  /** The number on top. */
  shows: number;
  /** How it lies, as an angle around, and how far it still has to roll, in radians. */
  lies: number;
  rolls: number;
}

/** A hand on its way, and what it holds or takes. `sure` is 1 when it is exactly there, and 0 when it is back with its owner. */
export interface Hand {
  at: Place;
  sure: number;
}

interface Player {
  name: string;
  plays: boolean;
  field: number;
  die: Die;
}

interface Turn {
  chair: Chair;
  from: number;
  to: number;
  /** Where the die was, and where it will be. */
  before: Die;
  after: Die;
}

/** Seconds from the beginning of a turn: the die is taken, thrown, lies still, and the piece is taken. */
const TAKES = 0.7;
const THROWS = 1.55;
const LIES = 2.3;
const MOVES = 3.0;
/** For one field, and until the hand is back. */
const HOP = 0.32;
const BACK = 0.55;
/** After a game: somebody is glad, and then they put their pieces back, one after the other. */
const GLAD = 2.8;
const CARRIES = 0.8;
const NEXT = 1.5;
const PUTS = TAKES + CARRIES + BACK;

const limit = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => limit(n) ** 2 * (3 - 2 * limit(n));
/** From one place to another, in a bow. */
const between = (a: Place, b: Place, part: number, up = 0): Place => {
  const k = smooth(part);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + up * 4 * k * (1 - k), z: a.z + (b.z - a.z) * k };
};

export class Race {
  /** They finish this game, and then no other one begins. */
  last = false;
  readonly players: [Player | null, Player | null, Player | null, Player | null] = [null, null, null, null];
  #turn: Turn | null = null;
  /** Who has just won. */
  winner: Chair | null = null;
  /** Who puts their piece back after that, in this order. */
  #order: Chair[] = [];
  /** Seconds since the turn began, or since somebody won. */
  #since = 0;
  #last: Chair = 3;
  readonly #random: () => number;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  /** `there` is who sits on which chair, and whether they have time to play. */
  tick(seconds: number, there: ReadonlyArray<{ name: string; plays: boolean } | null>): void {
    there.forEach((p, i) => {
      const chair = i as Chair;
      const old = this.players[chair];
      if (!p) this.players[chair] = null;
      else if (old?.name === p.name) old.plays = p.plays;
      else this.players[chair] = { ...p, field: 0, die: this.#thrown(chair) };
    });
    this.#since += seconds;

    const { winner } = this;
    if (winner !== null) {
      if (this.players[winner] && this.#since < GLAD + (this.#order.length - 1) * NEXT + PUTS) return;
      for (const p of this.players) if (p) p.field = 0;
      this.winner = null;
      this.#since = 0;
    }
    const turn = this.#turn;
    if (turn) {
      const p = this.players[turn.chair];
      // Somebody who is called away does not finish.
      if (p?.plays && this.#since < this.#ends(turn)) return;
      this.#turn = null;
      this.#last = turn.chair;
      this.#since = 0;
      if (p?.plays) {
        p.field = turn.to;
        p.die = turn.after;
        if (turn.to === FIELDS - 1) {
          this.winner = turn.chair;
          this.#order = this.#after(turn.chair).filter((c) => (this.players[c]?.field ?? 0) > 0);
          return;
        }
      }
    }
    if (this.over || this.players.filter((p) => p?.plays).length < 2) return;
    const next = this.#after(this.#last).find((c) => this.players[c]?.plays)!;
    const p = this.players[next]!;
    const after = this.#thrown(next);
    this.#turn = { chair: next, from: p.field, to: Math.min(FIELDS - 1, p.field + after.shows), before: p.die, after };
    this.#since = 0;
  }

  /** True once the last game has ended, and the pieces are back where they began. */
  get over(): boolean {
    return this.last && !this.#turn && this.winner === null && this.players.every((p) => !p?.field);
  }

  /** All chairs, beginning with the one after this. */
  #after = (chair: Chair): Chair[] => [1, 2, 3, 4].map((n) => AROUND[(AROUND.indexOf(chair) + n) % 4]!);

  /** Seconds since somebody began to put their piece back. */
  #puts = (chair: Chair): number => (this.#order.includes(chair) ? this.#since - GLAD - this.#order.indexOf(chair) * NEXT : -1);

  /** Where a die ends up: on the right of the track. */
  #thrown(chair: Chair): Die {
    return { ...spot(chair, 0.25 + this.#random() * 0.07, 0.63 + this.#random() * 0.09), shows: 1 + Math.floor(this.#random() * 6), lies: this.#random() * Math.PI * 2, rolls: 0 };
  }

  #ends = ({ from, to }: Turn) => MOVES + (to - from) * HOP + BACK;

  /** Above the inner row, where the die is shaken and let go. */
  #shaken(chair: Chair): Place {
    const t = this.#since - TAKES;
    const by = smooth(t / 0.25) * smooth((THROWS - this.#since) / 0.15) * 0.011;
    return spot(chair, 0.28 + Math.sin(t * 41) * by, 0.42 + Math.cos(t * 33) * by * 2, 0.1 + Math.sin(t * 37) * by);
  }

  /** Where somebody's right hand is, or null while it has nothing to do in the game. */
  hand(chair: Chair): Hand | null {
    const { players, winner } = this;
    const p = players[chair];
    if (!p?.plays) return null;
    if (winner !== null) {
      const t = this.#puts(chair);
      return t > 0 && t < PUTS ? { at: this.piece(chair)!, sure: smooth(t / TAKES) * smooth((PUTS - t) / BACK) } : null;
    }
    const turn = this.#turn;
    if (turn?.chair !== chair) return null;
    const t = this.#since;
    const ends = this.#ends(turn);
    if (t < TAKES) return { at: turn.before, sure: smooth(t / TAKES) };
    if (t < TAKES + 0.3) return { at: between(turn.before, this.#shaken(chair), (t - TAKES) / 0.3), sure: 1 };
    if (t < THROWS) return { at: this.#shaken(chair), sure: 1 };
    // It follows the die a little, waits for it, and goes on to the piece.
    const open = between(spot(chair, 0.28, 0.42, 0.1), spot(chair, 0.27, 0.5, 0.07), (t - THROWS) / 0.25);
    if (t < MOVES) return { at: between(open, field(chair, turn.from), (t - LIES + 0.1) / (MOVES - LIES - 0.1), 0.02), sure: 1 };
    return { at: this.piece(chair)!, sure: smooth((ends - t) / BACK) };
  }

  /** Where somebody's piece stands. */
  piece(chair: Chair): Place | null {
    const p = this.players[chair];
    if (!p) return null;
    if (this.winner !== null) return between(field(chair, p.field), field(chair, 0), (this.#puts(chair) - TAKES) / CARRIES, 0.05);
    const turn = this.#turn;
    if (turn?.chair !== chair || this.#since < MOVES) return field(chair, p.field);
    const done = Math.min(turn.to - turn.from, (this.#since - MOVES) / HOP);
    const n = Math.min(turn.to - 1, turn.from + Math.floor(done));
    // It stands on every field for a moment.
    return between(field(chair, n), field(chair, n + 1), (turn.from + done - n) / 0.8, 0.028);
  }

  /** Null while nobody sees it, in a hand. */
  die(chair: Chair): Die | null {
    const p = this.players[chair];
    if (!p) return null;
    const turn = this.#turn;
    const t = this.#since;
    if (turn?.chair !== chair || t < TAKES) return p.die;
    if (t < THROWS) return null;
    const { after } = turn;
    const part = limit((t - THROWS) / (LIES - THROWS));
    const from = spot(chair, 0.28, 0.42, 0.1);
    const way = 1 - (1 - part) ** 2;
    // It falls, and jumps twice.
    const [a, b, high] = part < 0.35 ? [-0.35, 0.35, 0.1] : part < 0.68 ? [0.35, 0.68, 0.028] : part < 0.88 ? [0.68, 0.88, 0.007] : [0, 1, 0];
    const up = high * 4 * ((part - a) / (b - a)) * ((b - part) / (b - a));
    return { ...after, x: from.x + (after.x - from.x) * way, y: TOP + up, z: from.z + (after.z - from.z) * way, rolls: (1 - way) * 9 };
  }

  /** What everybody looks at. */
  get eyes(): Place {
    const { winner } = this;
    if (winner !== null) {
      if (this.#since < GLAD) return { ...CHAIRS[winner]!, y: 1.2 };
      return this.piece(this.#order.findLast((c) => this.#puts(c) > 0 && this.players[c]) ?? winner)!;
    }
    const turn = this.#turn;
    if (!turn) return { x: GAME.x, y: TOP, z: GAME.z };
    const t = this.#since;
    return t < THROWS ? (this.hand(turn.chair)?.at ?? turn.before) : t < LIES + 0.2 ? this.die(turn.chair)! : this.piece(turn.chair)!;
  }

  /** 1 while somebody is glad that they won, and 0 before and after that. */
  glad(chair: Chair): number {
    return this.winner === chair ? smooth(this.#since / 0.35) * smooth((GLAD - this.#since) / 0.5) : 0;
  }
}
