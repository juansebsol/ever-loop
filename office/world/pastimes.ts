import { LOUNGE, type Pastime } from "./plan.ts";

/**
 * What people do while there is no work for them, and what they do after that. It
 * only knows how many do what. Who it is, and when, is in `world.ts`.
 */

export type Counts = Record<Pastime, number>;

export const count = (kinds: Iterable<Pastime>): Counts => {
  const all: Counts = { "board game": 0, "table tennis": 0, chat: 0, book: 0, console: 0 };
  for (const kind of kinds) all[kind]++;
  return all;
};

/** Those who do something alone, of each kind. */
export type Alone = Pick<Counts, "book" | "console">;

/** How many can do what. */
const PLACES = count(LOUNGE.map((s) => s.kind));
export const together = (kind: Pastime): boolean => kind !== "book" && kind !== "console";

/** For how long, in seconds. A game goes on until somebody has won. */
export const LASTS: Record<Pastime, readonly [least: number, most: number]> = {
  "board game": [30, 90],
  "table tennis": [45, 100],
  chat: [40, 80],
  book: [50, 130],
  console: [45, 110],
};

export interface Change {
  /** What those who look for something else have just done, all of them the same. */
  tired?: Pastime | undefined;
  /** How many of those who read or play alone would come along if somebody asks them. */
  asks: Alone;
  /** Whether others can still join the board game. */
  joins: boolean;
  /** Whether there is room at the coffee machine. */
  coffee: boolean;
}

/**
 * What `n` people do next, when `stay` go on with what they do. Nobody is left alone in a game or in a
 * chat, and whoever has had enough of something does not begin with it again. Null if there is no such way.
 */
export function choose(n: number, stay: Counts, { tired, asks, joins, coffee }: Change, random: () => number): { to: Counts; asked: Alone } | null {
  const ways: Array<{ to: Counts; asked: Alone; weight: number }> = [];
  for (const board of [0, 2, 3, 4]) {
    if (board < stay["board game"] || (!joins && stay["board game"] && board > stay["board game"])) continue;
    for (const tennis of [0, 2]) {
      for (const chat of coffee ? [0, 2] : [0]) {
        if (tennis < stay["table tennis"] || chat < stay.chat) continue;
        for (let playing = 0; playing <= PLACES.console; playing++) {
          const to: Counts = { "board game": board, "table tennis": tennis, chat, console: playing, book: n - board - tennis - chat - playing };
          if (to.book < 0 || to.book > PLACES.book) continue;
          const asked: Alone = { book: Math.max(0, stay.book - to.book), console: Math.max(0, stay.console - to.console) };
          // Only somebody else can go on with what the others have had enough of. On a full floor they swap places.
          const again = tired ? Math.max(0, to[tired] - stay[tired]) : 0;
          for (const kind of ["book", "console"] as const) if (kind !== tired) asked[kind] += Math.min(Math.max(0, again - asked.book - asked.console), Math.max(0, asks[kind] - asked[kind]));
          const many = asked.book + asked.console;
          if (asked.book > asks.book || asked.console > asks.console || again > many) continue;
          // Games are nice to look at, a room full of readers is not, and it is calmer when few get up.
          const weight = (board ? 2.6 : 1) * (tennis ? 2.6 : 1) * (chat ? 1.5 : 1) * 0.4 ** many * 0.55 ** Math.max(0, to.book + to.console - 2) * (again ? 0.4 : 1);
          ways.push({ to, asked, weight });
        }
      }
    }
  }
  let left = random() * ways.reduce((sum, w) => sum + w.weight, 0);
  return ways.find((w) => (left -= w.weight) < 0) ?? ways.at(-1) ?? null;
}
