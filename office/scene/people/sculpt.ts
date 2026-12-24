import { BufferGeometry, Float32BufferAttribute } from "three";

/**
 * Shapes that melt into each other like clay. A shape says how far a point is from
 * its surface, less than 0 inside. `sculpt` makes something to draw of it.
 */
export type Shape = (x: number, y: number, z: number) => number;
export type Point = readonly [x: number, y: number, z: number];

const { sqrt, abs, min, max, sin, cos, ceil, floor } = Math;

export const ball = ([a, b, c]: Point, r: number): Shape => (x, y, z) => sqrt((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2) - r;

export const egg = ([a, b, c]: Point, [p, q, s]: Point): Shape => (x, y, z) => {
  const [u, v, w] = [(x - a) / p, (y - b) / q, (z - c) / s];
  const k = sqrt(u * u + v * v + w * w);
  const l = sqrt((u / p) ** 2 + (v / q) ** 2 + (w / s) ** 2);
  return l < 1e-9 ? -min(p, q, s) : (k * (k - 1)) / l;
};

/** Between an egg and a box: the higher `n`, the more like a box. */
export const pebble = ([a, b, c]: Point, [p, q, s]: Point, n = 2.6): Shape => (x, y, z) => ((abs((x - a) / p) ** n + abs((y - b) / q) ** n + abs((z - c) / s) ** n) ** (1 / n) - 1) * min(p, q, s);

/** From one point to another, `r` thick at the first and `s` at the second. */
export const rod = ([a, b, c]: Point, [d, e, f]: Point, r: number, s = r): Shape => {
  const [u, v, w] = [d - a, e - b, f - c];
  const long = u * u + v * v + w * w || 1e-9;
  return (x, y, z) => {
    const t = max(0, min(1, ((x - a) * u + (y - b) * v + (z - c) * w) / long));
    return sqrt((x - a - u * t) ** 2 + (y - b - v * t) ** 2 + (z - c - w * t) ** 2) - (r + (s - r) * t);
  };
};

/** `p`, `q` and `s` are half its sizes. */
export const block = ([a, b, c]: Point, [p, q, s]: Point, round = 0.01): Shape => (x, y, z) => {
  const [u, v, w] = [abs(x - a) - p + round, abs(y - b) - q + round, abs(z - c) - s + round];
  return sqrt(max(u, 0) ** 2 + max(v, 0) ** 2 + max(w, 0) ** 2) + min(max(u, v, w), 0) - round;
};

/** Lies flat, tipped to the front by `tipped`. */
export const ring = ([a, b, c]: Point, wide: number, thick: number, tipped = 0): Shape => {
  const [k, l] = [cos(tipped), sin(tipped)];
  return (x, y, z) => {
    const [u, v, w] = [x - a, (y - b) * k + (z - c) * l, (z - c) * k - (y - b) * l];
    return sqrt((sqrt(u * u + w * w) - wide) ** 2 + v * v) - thick;
  };
};

/** The sole of a shoe, from the heel to the toes, from `low` to `high`. */
export const sole = ([a, b]: readonly [x: number, z: number], [c, d]: readonly [x: number, z: number], heel: number, toes: number, low: number, high: number, round = 0.008): Shape => {
  const [u, w] = [c - a, d - b];
  return (x, y, z) => {
    const t = max(0, min(1, ((x - a) * u + (z - b) * w) / (u * u + w * w)));
    const p = sqrt((x - a - u * t) ** 2 + (z - b - w * t) ** 2) - (heel + (toes - heel) * t) + round;
    const q = abs(y - (low + high) / 2) - (high - low) / 2 + round;
    return min(max(p, q), 0) + sqrt(max(p, 0) ** 2 + max(q, 0) ** 2) - round;
  };
};

/** A lock of hair through some points, in one smooth bend. */
export const strand = (points: Point[], thick: number[], steps = 4): Shape => {
  const at = (list: number[], t: number) => {
    const i = min(list.length - 2, floor(t));
    const k = t - i;
    const [a, b, c, d] = [-1, 0, 1, 2].map((n) => list[max(0, min(list.length - 1, i + n))]!) as [number, number, number, number];
    return 0.5 * (2 * b + (c - a) * k + (2 * a - 5 * b + 4 * c - d) * k * k + (3 * b - a - 3 * c + d) * k * k * k);
  };
  const along = Array.from({ length: (points.length - 1) * steps + 1 }, (_, i) => {
    const [x, y, z] = [0, 1, 2].map((axis) => at(points.map((p) => p[axis]!), i / steps)) as [number, number, number];
    return { p: [x, y, z] as const, r: at(thick, i / steps) };
  });
  return any(...along.slice(1).map((to, i) => rod(along[i]!.p, to.p, along[i]!.r, to.r)));
};

/** The smaller one, with a soft change from one to the other. */
const softMin = (a: number, b: number, soft: number) => {
  if (soft <= 0) return min(a, b);
  const h = max(soft - abs(a - b), 0) / soft;
  return min(a, b) - (h * h * soft) / 4;
};

/** All of them side by side. */
export const any = (...shapes: Shape[]): Shape => (x, y, z) => {
  let d = Infinity;
  for (const s of shapes) d = min(d, s(x, y, z));
  return d;
};
/** All of them, melted together. */
export const melt = (soft: number, ...shapes: Shape[]): Shape => (x, y, z) => {
  let d = shapes[0]!(x, y, z);
  for (let i = 1; i < shapes.length; i++) d = softMin(d, shapes[i]!(x, y, z), soft);
  return d;
};
/** Only what is inside all of them. */
export const keep = (soft: number, ...shapes: Shape[]): Shape => (x, y, z) => {
  let d = -shapes[0]!(x, y, z);
  for (let i = 1; i < shapes.length; i++) d = softMin(d, -shapes[i]!(x, y, z), soft);
  return -d;
};
export const cut = (soft: number, shape: Shape, ...away: Shape[]): Shape => keep(soft, shape, ...away.map((s): Shape => (x, y, z) => -s(x, y, z)));

export const grow = (shape: Shape, by: number): Shape => (x, y, z) => shape(x, y, z) - by;
export const above = (height: number): Shape => (_x, y) => height - y;
export const below = (height: number): Shape => (_x, y) => y - height;
export const inFront = (from = 0): Shape => (_x, _y, z) => from - z;
/** Not further from the middle than this. */
export const within = (side: number): Shape => (x) => abs(x) - side;
/** The same on the left and on the right. */
export const both = (shape: Shape): Shape => (x, y, z) => shape(abs(x), y, z);

/** Turned at a point: to the front, and to the side. */
export const tipped = (shape: Shape, [a, b, c]: Point, front: number, side = 0): Shape => {
  const [k, l, m, n] = [cos(front), sin(front), cos(side), sin(side)];
  return (x, y, z) => {
    const [u, v, w] = [x - a, y - b, z - c];
    const [p, q] = [u * m + v * n, -u * n + v * m];
    return shape(a + p, b + q * k + w * l, c + w * k - q * l);
  };
};
/** Something made for a head that is a ball of size 1, on a head of another size. */
export const fitted = (shape: Shape, [a, b, c]: Point, [p, q, s]: Point): Shape => {
  const least = min(p, q, s);
  return (x, y, z) => shape((x - a) / p, (y - b) / q, (z - c) / s) * least;
};

/** How far to the front the surface is at this place. */
export function frontOf(shape: Shape, x: number, y: number): number {
  let z = 0.6;
  for (let i = 0; i < 90; i++) {
    const d = shape(x, y, z);
    if (d < 3e-4) break;
    z -= d * 0.7;
  }
  return z;
}

/** Points are looked at in blocks of blocks, because most of them are nowhere near the surface. */
const COARSE = 8;
const FINE = 2;
/** Melted and stretched shapes are not exact about how far away they are. */
const DOUBT = 1.7;

/**
 * Makes a surface of a shape, looking between two corners in steps of `cell`. It is
 * smooth, because every point is moved onto the shape and its light comes from there.
 */
export function sculpt(shape: Shape, from: Point, to: Point, cell: number): BufferGeometry {
  const [nx, ny, nz] = [0, 1, 2].map((axis) => ceil((to[axis]! - from[axis]!) / cell) + 1) as [number, number, number];
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const far = new Float32Array(nx * ny * nz);
  const measure = (i: number, j: number, k: number, size: number) => {
    if (size === 1) return void (far[at(i, j, k)] = shape(from[0] + i * cell, from[1] + j * cell, from[2] + k * cell));
    const half = (size - 1) / 2;
    const d = shape(from[0] + (i + half) * cell, from[1] + (j + half) * cell, from[2] + (k + half) * cell);
    const [iEnd, jEnd, kEnd] = [min(i + size, nx), min(j + size, ny), min(k + size, nz)];
    if (abs(d) > (half + 0.5) * 1.74 * DOUBT * cell) {
      for (let c = k; c < kEnd; c++) for (let b = j; b < jEnd; b++) far.fill(d, at(i, b, c), at(iEnd, b, c));
      return;
    }
    const next = size === COARSE ? FINE : 1;
    for (let c = k; c < kEnd; c += next) for (let b = j; b < jEnd; b += next) for (let a = i; a < iEnd; a += next) measure(a, b, c, next);
  };
  for (let k = 0; k < nz; k += COARSE) for (let j = 0; j < ny; j += COARSE) for (let i = 0; i < nx; i += COARSE) measure(i, j, k, COARSE);

  const point = new Int32Array(far.length).fill(-1);
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  // Four looks around a point tell both how far away the surface is, and where it faces.
  const e = cell * 0.12;
  const facing = { x: 0, y: 0, z: 0, d: 0 };
  const face = (x: number, y: number, z: number) => {
    const a = shape(x + e, y - e, z - e);
    const b = shape(x - e, y - e, z + e);
    const c = shape(x - e, y + e, z - e);
    const d = shape(x + e, y + e, z + e);
    facing.x = (a - b - c + d) / (4 * e);
    facing.y = (c - a - b + d) / (4 * e);
    facing.z = (b - a - c + d) / (4 * e);
    facing.d = (a + b + c + d) / 4;
  };
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const first = far[at(i, j, k)]!;
        if (abs(first) > cell * 1.74 * DOUBT) continue;
        let [n, x, y, z] = [0, 0, 0, 0];
        const edge = (a: number, b: number, c: number, d: number, g: number, h: number) => {
          const p = far[at(i + a, j + b, k + c)]!;
          const q = far[at(i + d, j + g, k + h)]!;
          if (p < 0 === q < 0) return;
          const t = p / (p - q);
          x += a + (d - a) * t;
          y += b + (g - b) * t;
          z += c + (h - c) * t;
          n++;
        };
        for (const [a, b] of CORNERS) {
          edge(0, a, b, 1, a, b);
          edge(a, 0, b, a, 1, b);
          edge(a, b, 0, a, b, 1);
        }
        if (!n) continue;
        const [sx, sy, sz] = [from[0] + (i + x / n) * cell, from[1] + (j + y / n) * cell, from[2] + (k + z / n) * cell];
        let [px, py, pz] = [sx, sy, sz];
        for (let turn = 0; turn < 2; turn++) {
          face(px, py, pz);
          const by = facing.d / max(0.04, facing.x ** 2 + facing.y ** 2 + facing.z ** 2);
          px -= facing.x * by;
          py -= facing.y * by;
          pz -= facing.z * by;
        }
        // Where the shape has a fold, the way to it can lead somewhere else.
        if ((px - sx) ** 2 + (py - sy) ** 2 + (pz - sz) ** 2 > (cell * 1.2) ** 2) [px, py, pz] = [sx, sy, sz];
        face(px, py, pz);
        const long = sqrt(facing.x ** 2 + facing.y ** 2 + facing.z ** 2) || 1;
        point[at(i, j, k)] = position.length / 3;
        position.push(px, py, pz);
        normal.push(facing.x / long, facing.y / long, facing.z / long);
        uv.push(Math.atan2(px, pz) / 6.2832, py / 0.6);
      }
    }
  }

  const square = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const inside = far[at(i, j, k)]! < 0;
        const p = (a: number, b: number, c: number) => point[at(i - a, j - b, k - c)]!;
        if (inside !== far[at(i + 1, j, k)]! < 0) square(p(0, 1, 1), p(0, 0, 1), p(0, 0, 0), p(0, 1, 0), !inside);
        if (inside !== far[at(i, j + 1, k)]! < 0) square(p(1, 0, 1), p(1, 0, 0), p(0, 0, 0), p(0, 0, 1), !inside);
        if (inside !== far[at(i, j, k + 1)]! < 0) square(p(1, 1, 0), p(0, 1, 0), p(0, 0, 0), p(1, 0, 0), !inside);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}
const CORNERS = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
