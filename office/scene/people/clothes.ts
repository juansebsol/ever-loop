import { CylinderGeometry, TorusGeometry, type Group, type Material } from "three";
import { once, type Vec } from "../kit.tsx";
import { darker, INK, put, vinyl } from "./parts.ts";
import { above, any, below, both, cut, egg, grow, inFront, keep, melt, ring, sculpt, strand, within, type Point, type Shape } from "./sculpt.ts";
import type { Who } from "./style.ts";

/** What each role wears, cut to fit any body. */

export interface Measures {
  /** Tells apart the bodies of the styles. */
  key: string;
  body: Shape;
  /** The height where the neck comes out, and how wide it is there. */
  neck: number;
  collar: number;
  /** How far down a neckline goes, and a jumper. */
  deep: number;
  hem: number;
  /** How thick the cloth is. */
  thick: number;
  /** Two corners with the whole body between them, and how fine to work. */
  from: Point;
  to: Point;
  cell: number;
  material(color: string): Material;
  /** For what is knitted. */
  wool(color: string): Material;
}

const WHITE = "#f1ede4";

export function dress(torso: Group, m: Measures, { role, color }: Who, main: string, trousers: string): void {
  const { body, neck, collar, deep, hem, thick } = m;
  const high = neck - hem;
  const steep = collar / (neck - deep);
  const piece = (what: string, shape: Shape, material: Material) => put(torso, once(`${m.key} ${role} ${what}`, () => sculpt(shape, m.from, m.to, m.cell)), material);
  /** Open at the front, like a V from this height up. */
  const opening = (from: number, wide = steep): Shape => (x, y, z) => Math.max((Math.abs(x) - (y - from) * wide) / Math.sqrt(1 + wide * wide), -z - 0.01);
  /** Along both edges of an opening. */
  const along = (edge: Shape, wide: number): Shape => (x, y, z) => Math.abs(edge(x, y, z) - wide) - wide;
  const jumper = keep(thick * 1.2, grow(body, thick), above(hem));
  const cuff = keep(thick * 0.6, grow(body, thick * 1.5), above(hem - thick), below(hem + thick * 3.2));
  const collarRing = (r: number, up: number, tip = 0.2) => ring([0, neck + up, 0], collar, r, tip);

  switch (role) {
    case "manager": {
      const v = opening(deep);
      piece("shirt", melt(thick, keep(thick, grow(body, thick * 0.3), above(deep - 0.04)), collarRing(thick * 1.1, thick * 0.4)), m.material(WHITE));
      piece("tie", keep(thick * 0.5, grow(body, thick * 1.1), inFront(), below(neck - thick * 0.6), above(deep - 0.02), (x, y) => Math.abs(x) - collar * 0.2 - (neck - y) * 0.07), m.material(darker(main, 0.62)));
      piece("jacket", cut(thick * 0.7, keep(thick * 1.2, grow(body, thick * 1.35), above(hem - 0.035)), v), m.material(main));
      piece("lapels", keep(thick * 0.6, grow(body, thick * 2.5), along(v, collar * 0.32), inFront(-0.03), above(deep + 0.01)), m.material(darker(main, 0.12)));
      break;
    }
    case "researcher": {
      const low = deep - 0.05;
      const v = opening(low);
      piece("shirt", keep(thick, grow(body, thick * 0.3), above(low - 0.05)), m.material(WHITE));
      piece("shirt collar", keep(thick * 0.6, grow(body, thick * 1.6), along(opening(neck - collar * 0.75, 1.1), collar * 0.24), inFront(), above(neck - collar * 0.95), within(collar * 1.02)), m.material(WHITE));
      piece("cardigan", cut(thick * 0.7, jumper, v), m.wool(main));
      const edge = keep(thick * 0.5, grow(body, thick * 2), along(v, collar * 0.13), inFront(-0.02), above(low));
      const buttons = keep(thick * 0.5, grow(body, thick * 2), inFront(), above(hem), below(low + 0.01), within(collar * 0.15));
      piece("trim", any(edge, buttons), m.wool(darker(main, 0.24)));
      break;
    }
    case "developer": {
      const hood = melt(collar * 0.6, ring([0, neck + collar * 0.1, -collar * 0.15], collar * 1.22, collar * 0.42, 0.34), egg([0, neck - collar * 0.7, -collar * 1.55], [collar * 1.15, collar * 1.2, collar * 0.7]));
      piece("hoodie", melt(thick * 1.5, jumper, hood), m.material(main));
      piece("cuff", cuff, m.material(darker(main, 0.12)));
      piece("pocket", keep(thick * 1.2, grow(body, thick * 2.2), inFront(), above(hem + thick * 4), below(hem + high * 0.38), (x, y) => Math.abs(x) - collar * 1.35 + (y - hem) * 0.35), m.material(darker(main, 0.06)));
      piece("strings", both(keep(thick * 0.4, grow(body, thick * 2.6), inFront(), below(neck - collar * 0.35), above(neck - high * 0.4), (x) => Math.abs(x - collar * 0.42) - thick * 0.55)), m.material(WHITE));
      break;
    }
    case "designer":
      piece("turtleneck", melt(thick * 0.7, jumper, collarRing(collar * 0.27, collar * 0.1, 0.12), collarRing(collar * 0.25, collar * 0.5, 0.12)), m.wool(main));
      piece("cuff", cuff, m.wool(darker(main, 0.1)));
      break;
    case "tester": {
      const top = neck - high * 0.36;
      const wide = collar * 1.42;
      piece("t-shirt", melt(thick, jumper, collarRing(thick * 1.2, -thick * 0.4)), m.material(main));
      const bib = keep(thick * 0.6, any((x, y, z) => Math.max(Math.abs(x) - wide, y - top, -z), below(hem + high * 0.24)), above(hem - 0.03));
      const straps: Shape = (x, y) => Math.max(Math.abs(Math.abs(x) - wide + collar * 0.2) - collar * 0.2, hem - y);
      piece("dungarees", keep(thick * 0.6, grow(body, thick * 2.1), any(bib, straps)), m.material(trousers));
      piece("pocket", keep(thick * 0.6, grow(body, thick * 2.7), inFront(), below(top - thick * 2.5), above(top - collar * 1.3), within(collar * 0.7)), m.material(darker(trousers, 0.25)));
      break;
    }
    default:
      piece("jumper", melt(thick, jumper, collarRing(thick * 1.5, -thick * 0.2)), m.wool(main));
      if (color) piece("stripe", keep(thick * 0.4, grow(body, thick * 1.35), below(neck - high * 0.36), above(neck - high * 0.52)), m.wool(WHITE));
      piece("cuff", cuff, m.wool(darker(main, 0.1)));
  }
}

/** `ear` is where the right one sits, and `top` the height of the band. */
export function headphones(head: Group, [x, y, z]: Vec, top: number, size = 1, color = INK): void {
  const wide = x + 0.012 * size;
  const points = Array.from({ length: 13 }, (_, i): Point => [Math.cos((i / 12) * Math.PI) * wide, y + Math.sin((i / 12) * Math.PI) * (top - y), 0]);
  const band = once(`headband ${x} ${y} ${top}`, () => sculpt(strand(points, Array(13).fill(0.011 * size), 1), [-wide - 0.03, y - 0.03, -0.03], [wide + 0.03, top + 0.03, 0.03], 0.0055 * size));
  put(head, band, vinyl(color), [0, 0, z], [1, 1, 1.5]);
  for (const s of [-1, 1]) {
    put(head, once(`ear pad ${size}`, () => new CylinderGeometry(0.046 * size, 0.05 * size, 0.036 * size, 32)), vinyl(color), [s * (x + 0.016 * size), y, z], 1, [0, 0, (s * -Math.PI) / 2]);
    put(head, once(`ear lid ${size}`, () => new CylinderGeometry(0.03 * size, 0.03 * size, 0.01 * size, 28)), vinyl("#d9d4c9"), [s * (x + 0.036 * size), y, z], 1, [0, 0, Math.PI / 2]);
  }
}

/** `at` is the middle of the right lens, and `side` how wide the head is at the ears. */
export function glasses(head: Group, [x, y, z]: Vec, r: number, thick: number, side: number, color = INK): void {
  const frame = vinyl(color);
  for (const s of [-1, 1]) {
    put(head, once(`lens ${r} ${thick}`, () => new TorusGeometry(r, thick, 12, 40)), frame, [s * x, y, z], 1, [0, s * 0.12, 0]);
    put(head, once(`temple ${thick}`, () => new CylinderGeometry(thick * 0.8, thick * 0.8, 1, 8).rotateX(Math.PI / 2)), frame, [s * ((x + r + side) / 2), y + r * 0.2, z / 2], [1, 1, z * 1.04], [0, s * Math.atan2(x + r - side, z), 0]);
  }
  put(head, once(`bridge ${x} ${r}`, () => new CylinderGeometry(thick, thick, (x - r) * 2 + thick, 8).rotateZ(Math.PI / 2)), frame, [0, y + r * 0.25, z + thick]);
}
