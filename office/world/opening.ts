/**
 * The office opens: the sign of EverLoop is drawn, its name comes out beside it,
 * then the sign turns into a window that one goes through. What it looks like
 * at a moment follows from the seconds since it began, and from nothing else.
 */

/** The endless loop, around the middle and 240 wide with its line. */
export const LOOP = "M0,0 C20,-26 40,-50 70,-50 A50,50 0 0 1 70,50 C40,50 20,26 0,0 C-20,-26 -40,-50 -70,-50 A50,50 0 0 0 -70,50 C-40,50 -20,26 0,0 Z";

const DRAWN = [0.1, 1.3] as const;
const NAMED = [1, 1.7] as const;
const LEAVES = 2.6;
/** From here on enough of the office is seen for everything else to appear. */
export const SEEN = 3.45;
export const ENDS = 4.1;
/** How much bigger the window is when nothing is left around it. */
const FULL = 150;

export interface Moment {
  /** How much of the sign is drawn. */
  pen: number;
  /** How far the name is out. */
  name: number;
  /** From the sign, in its color, to a window. */
  window: number;
  /** How thick the line of the sign is, and how much bigger all of it. */
  line: number;
  zoom: number;
  /** How near the camera still is. 0 is where it stays. */
  near: number;
  /** How much of the sheet is there. */
  sheet: number;
}

const part = (t: number, from: number, to: number) => Math.min(1, Math.max(0, (t - from) / (to - from)));
const smooth = (k: number) => k * k * (3 - 2 * k);
const smoother = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);

export function openingAt(t: number): Moment {
  const back = smoother(part(t, LEAVES - 0.5, LEAVES + 0.05));
  return {
    pen: smoother(part(t, ...DRAWN)),
    name: 1 - (1 - part(t, ...NAMED)) ** 4 - back,
    window: smooth(part(t, LEAVES - 0.35, LEAVES + 0.25)),
    line: 21 + 3 * back,
    zoom: FULL ** (part(t, LEAVES - 0.1, ENDS - 0.1) ** 3),
    near: 1 - smoother(part(t, LEAVES - 0.25, ENDS)),
    sheet: 1 - part(t, ENDS - 0.35, ENDS - 0.05),
  };
}
