/**
 * Agents often put many screenshots on one sheet, to compare them at a glance, with
 * pure red or magenta between them. On a computer in the office each of them is a
 * window of its own, so the sheet has to be cut apart again.
 */

export interface Part {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Smaller ones are not pictures, but what was left over. */
const LEAST = 24;
const EDGE = 3;
/** A line with a little of something else in it still separates: pictures are saved with losses. */
const PLAIN = 0.985;

/** Which pure color a pixel has, from 1 to 6, or 0. White, black and everything between them could belong to a picture. */
const pure = (r: number, g: number, b: number): number => {
  let color = 0;
  for (const v of [r, g, b]) {
    if (v > 40 && v < 215) return 0;
    color = color * 2 + (v < 128 ? 0 : 1);
  }
  return color % 7;
};

/** The pictures on a sheet, row by row. Empty when it is one picture, and no sheet. */
export function partsOf({ data, width, height }: { data: ArrayLike<number>; width: number; height: number }): Part[] {
  const at = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return pure(data[i]!, data[i + 1]!, data[i + 2]!);
  };
  // Lines across the whole picture meet everything that is between two pictures.
  const seen = [0, 0, 0, 0, 0, 0, 0];
  let looked = 0;
  for (let y = 0; y < height; y += Math.max(1, Math.floor(height / 24))) for (let x = 0; x < width; x++, looked++) seen[at(x, y)]!++;
  for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 24))) for (let y = 0; y < height; y++, looked++) seen[at(x, y)]!++;
  const sheet = seen.indexOf(Math.max(...seen.slice(1)), 1);
  if (seen[sheet]! < looked * 0.002) return [];

  const plainRow = ({ x, w }: Part, y: number) => {
    let other = w * (1 - PLAIN);
    for (let i = x; i < x + w && other >= 0; i++) if (at(i, y) !== sheet) other--;
    return other >= 0;
  };
  const plainColumn = ({ y, h }: Part, x: number) => {
    let other = h * (1 - PLAIN);
    for (let i = y; i < y + h && other >= 0; i++) if (at(x, i) !== sheet) other--;
    return other >= 0;
  };
  /** From where to where there is something, between lines of the sheet. */
  const runs = (from: number, long: number, plain: (i: number) => boolean) => {
    const found: Array<[from: number, long: number]> = [];
    let start = -1;
    for (let i = from; i <= from + long; i++) {
      const empty = i === from + long || plain(i);
      if (!empty && start < 0) start = i;
      if (empty && start >= 0) {
        if (i - start >= LEAST) found.push([start, i - start]);
        start = -1;
      }
    }
    return found;
  };
  const parts: Part[] = [];
  const split = (p: Part): void => {
    // Rows first, then the columns of each, until nothing more is found.
    const rows = runs(p.y, p.h, (y) => plainRow(p, y)).map(([y, h]) => ({ ...p, y, h }));
    const pieces = rows.flatMap((r) => runs(r.x, r.w, (x) => plainColumn(r, x)).map(([x, w]) => ({ ...r, x, w })));
    if (pieces.length === 1 && pieces[0]!.w === p.w && pieces[0]!.h === p.h) return void parts.push(p);
    pieces.forEach(split);
  };
  split({ x: 0, y: 0, w: width, h: height });
  // Pictures are full up to their edges. Words and logos on a red page are not, and such a page stays whole.
  const solid = ({ x, y, w, h }: Part) => {
    let empty = 0;
    for (let i = x; i < x + w; i++) empty += +(at(i, y + 2) === sheet) + +(at(i, y + h - 3) === sheet);
    for (let i = y; i < y + h; i++) empty += +(at(x + 2, i) === sheet) + +(at(x + w - 3, i) === sheet);
    return empty < w + h;
  };
  if (parts.filter(solid).length < parts.length * 0.75) return [];
  if (parts.length === 1 && parts[0]!.w === width && parts[0]!.h === height) return [];
  // The color of the sheet runs a little into the pictures, more so when they are made smaller.
  return parts.map(({ x, y, w, h }) => ({ x: x + EDGE, y: y + EDGE, w: w - 2 * EDGE, h: h - 2 * EDGE }));
}

/** A part of a picture, and where it is on the screen: from 0 to 1, to the right and down. */
export interface Pane extends Part {
  left: number;
  top: number;
  wide: number;
  high: number;
}

/** Between two of them, as a part of the height. */
const GAP = 0.035;
/** Of a long page only the top is shown, as in a browser. */
const TALLEST = 2.2;
const LONG_PAGE = 0.68;
/** Narrower than this it is the page of a phone. */
const PHONE = 700;

/** One picture that is no sheet. */
export const whole = (width: number, height: number): Part => ({ x: 0, y: 0, w: width, h: width < PHONE ? height : Math.min(height, width * LONG_PAGE) });

/** Side by side in the same order, as large as possible. `shape` is how much wider than high the screen is. */
export function arrange(parts: readonly Part[], shape: number): Pane[] {
  const shown = parts.map((p) => ({ ...p, h: Math.min(p.h, p.w * TALLEST) }));
  const all = shown.reduce((sum, p) => sum + p.w / p.h, 0);
  let best: { high: number; rows: Part[][] } = { high: 0, rows: [] };
  for (let n = 1; n <= shown.length; n++) {
    const rows: Part[][] = Array.from({ length: n }, () => []);
    let before = 0;
    for (const p of shown) {
      const long = p.w / p.h;
      rows[Math.min(n - 1, Math.floor(((before + long / 2) / all) * n))]!.push(p);
      before += long;
    }
    const high = Math.min((1 - GAP * (n + 1)) / n, ...rows.filter((r) => r.length).map((r) => (shape - GAP * (r.length + 1)) / r.reduce((sum, p) => sum + p.w / p.h, 0)));
    if (high > best.high) best = { high, rows };
  }
  const { high, rows } = best;
  const top = (1 - rows.length * high - (rows.length - 1) * GAP) / 2;
  return rows.flatMap((row, i) => {
    let left = (shape - row.reduce((sum, p) => sum + (p.w / p.h) * high, (row.length - 1) * GAP)) / 2;
    return row.map((p) => {
      const wide = (p.w / p.h) * high;
      const pane = { ...p, left: left / shape, top: top + i * (high + GAP), wide: wide / shape, high };
      left += wide + GAP;
      return pane;
    });
  });
}
