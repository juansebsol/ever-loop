import { dice } from "../kit.tsx";
import type { Look } from "../../world/look.ts";
import { above, ball, both, cut, egg, grow, keep, melt, pebble, ring, strand, tipped, type Point, type Shape } from "./sculpt.ts";

/** Haircuts for a head that is a ball of size 1. `fitted` puts them on another one. */

interface Cut {
  /** The head, where it is not a ball. */
  skull?: Shape;
  /** How thick the hair lies on the head. */
  thick: number;
  /** How much its strands melt into each other. */
  soft: number;
  /** 1 is a normal haircut, more is a bigger one. */
  big: number;
}

const DEGREE = Math.PI / 180;
/** A place on the head: 0 is the face and 90 an ear, and 90 up is the top. */
const on = (around: number, up: number, far = 1): Point => [far * Math.cos(up * DEGREE) * Math.sin(around * DEGREE), far * Math.sin(up * DEGREE), far * Math.cos(up * DEGREE) * Math.cos(around * DEGREE)];
/** Round strands with fine lines between them. `where` counts them. */
const combed = (hair: Shape, deep: number, where: Shape): Shape => (x, y, z) => hair(x, y, z) - deep * (Math.abs(Math.sin(Math.PI * where(x, y, z))) ** 0.7 - 0.65);
const aroundHead: Shape = (x, _y, z) => (Math.atan2(x, z) * 11) / Math.PI;
/** Behind the forehead, and above the neck. */
const hairline: Shape = (_x, y, z) => -(0.8 * y - 0.6 * z + 0.06);

export function haircut(kind: Look["hair"], { skull = ball([0, 0, 0], 1), thick, soft, big }: Cut): Shape {
  const close = keep(0.05, grow(skull, thick), hairline);
  const sides = keep(0.05, grow(skull, thick * 0.6), hairline);
  switch (kind) {
    case "short": {
      // Parted on one side, and combed over to the other.
      const top = tipped(egg([0, 0.5, 0.06], [(0.86 + thick * 0.6) * big, (0.62 + thick) * big, (1 + thick * 0.6) * big]), [0, 0.44, 0], 0.03, 0.13);
      const parted: Shape = (x, y, z) => top(x, y, z) + (z > -0.35 ? 0.09 * Math.exp(-(((x - 0.44) / 0.055) ** 2)) : 0);
      const fringe: Shape = (x, y, z) => -(y - 0.4 * z - 0.05 - 0.09 * Math.abs(Math.sin(Math.PI * (x * 1.7 + 0.2))));
      return melt(soft, sides, combed(keep(0.12, parted, fringe), 0.05, (x, _y, z) => (x < 0.4 ? z + (x - 0.4) * 0.5 : z) * 2.5 + 0.2));
    }
    case "swept": {
      // Up and back, short at the sides.
      const top = melt(0.3, egg([0, 0.44, -0.06], [(0.84 + thick * 0.5) * big, (0.7 + thick) * big, (0.98 + thick * 0.5) * big]), egg([0.05, 0.9, 0.52], [0.6 * big, 0.4 * big, 0.5 * big]));
      return melt(soft, sides, combed(keep(0.14, top, (x, y, z) => -(y - 0.42 * z - 0.12 - 0.12 * x)), 0.055, (x, _y, z) => x * 2.6 + z * 0.3 + 0.4));
    }
    case "bun": {
      const strands = [-118, -88, -60, -32, -4, 24, 52, 82, 114].map((around) => {
        const from = on(around, Math.atan((0.6 * Math.cos(around * DEGREE) - 0.03) / 0.8) / DEGREE + 3, 1 + thick * 0.7);
        const to = on(180, 58, 1.04 + thick);
        const [x, y, z] = [from[0] + to[0], from[1] + to[1] + 0.35, from[2] + to[2]];
        const out = (1.03 + thick) / Math.hypot(x, y, z);
        return strand([from, [x * out, y * out, z * out], to], [0.1 * big, 0.13 * big, 0.09 * big]);
      });
      const knot = on(180, 62, 1.42 + thick);
      return melt(soft * 0.8, close, ...strands, melt(0.03, ball(knot, 0.36 * big), tipped(ring(knot, 0.25 * big, 0.16 * big), knot, -0.5)));
    }
    case "bob": {
      const all = melt(0.2, grow(skull, thick + 0.03), egg([0, -0.16, -0.06], [(1.08 + thick) * big, 0.74, (1 + thick) * big]));
      return cut(0.06, combed(keep(0.07, all, above(-0.68)), 0.035, aroundHead), pebble([0, -0.56, 1.02], [0.7, 0.8, 0.74], 3), egg([0, -0.95, 0.28], [0.74, 0.66, 0.86]));
    }
    case "long": {
      // Parted in the middle, over the shoulders.
      const falls = both(strand([[0.7, 0.55, 0.52], [0.98 + thick, 0, 0.34], [0.94 + thick, -0.65, 0.26], [0.7, -1.3, 0.46]], [0.16 * big, 0.17 * big, 0.2 * big, 0.1]));
      const all = melt(0.22, grow(skull, thick + 0.01), egg([0, -0.6, -0.46], [(0.84 + thick) * big, 1.1, 0.42 * big]), falls);
      const face = both(tipped(egg([0.27, -0.24, 1.03], [0.47, 0.9, 0.66]), [0.27, -0.24, 1.03], 0, 0.26));
      return cut(0.05, combed(all, 0.04, aroundHead), face, egg([0, -1.05, 0.5], [0.72, 0.85, 0.66]));
    }
    case "curls": {
      const random = dice(31);
      const curls: Shape[] = [];
      for (let i = 0; i < 62; i++) {
        const y = 1 - (i / 61) * 1.75;
        const out = Math.sqrt(Math.max(0, 1 - y * y));
        const [x, z] = [out * Math.sin(i * 2.39996), out * Math.cos(i * 2.39996)];
        if (0.8 * y - 0.6 * z < 0.02) continue; // the face
        const far = 1.08 + thick + (big - 1) * 0.2 + random() * 0.05;
        curls.push(ball([x * far, y * far, z * far], (0.24 + random() * 0.05) * big));
      }
      return melt(soft * 0.75, close, ...curls);
    }
  }
}
