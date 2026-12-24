import { test } from "node:test";
import assert from "node:assert/strict";
import { arrange, partsOf, whole, type Part } from "../world/sheet.ts";

type Rgb = readonly [number, number, number];
const RED: Rgb = [255, 0, 0];
const GREY: Rgb = [120, 110, 100];

/** A picture with these in it, all of one color. */
function picture(width: number, height: number, under: Rgb, parts: readonly Part[], color: Rgb = GREY) {
  const data = new Uint8ClampedArray(width * height * 4);
  const fill = ({ x, y, w, h }: Part, rgb: Rgb) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data.set([...rgb, 255], (j * width + i) * 4);
  };
  fill({ x: 0, y: 0, w: width, h: height }, under);
  for (const p of parts) fill(p, color);
  return { data, width, height };
}
/** They come back a little smaller, without the color of the sheet at their edges. */
const inside = (parts: readonly Part[]) => parts.map(({ x, y, w, h }) => ({ x: x + 3, y: y + 3, w: w - 6, h: h - 6 }));

test("a sheet of screenshots is cut into its pictures, row by row", () => {
  const parts = [
    { x: 0, y: 0, w: 200, h: 120 },
    { x: 205, y: 0, w: 80, h: 180 },
    { x: 0, y: 185, w: 150, h: 90 },
    { x: 155, y: 185, w: 150, h: 60 },
  ];
  assert.deepEqual(partsOf(picture(400, 300, RED, parts)), inside(parts));
  assert.deepEqual(partsOf(picture(400, 300, [255, 0, 255], parts)), inside(parts));
});

test("a picture that is no sheet stays whole", () => {
  assert.deepEqual(partsOf(picture(400, 300, GREY, [])), []);
  assert.deepEqual(partsOf(picture(400, 300, [255, 255, 255], [{ x: 20, y: 20, w: 100, h: 100 }])), [], "white between pictures could be a page");
  assert.deepEqual(partsOf(picture(400, 300, GREY, [{ x: 50, y: 50, w: 90, h: 40 }], RED)), [], "a red button");
});

test("a red page with words on it is not cut apart", () => {
  const letters = Array.from({ length: 8 }, (_, i) => [
    { x: 40 + i * 30, y: 60, w: 6, h: 50 },
    { x: 46 + i * 30, y: 80, w: 14, h: 6 },
  ]).flat();
  assert.deepEqual(partsOf(picture(400, 300, RED, letters, [255, 255, 255])), []);
});

test("windows are on the screen, keep their shape and do not cover each other", () => {
  const sheets: Part[][] = [
    [whole(1440, 900)],
    [whole(1440, 9000)],
    [whole(390, 5000)],
    Array.from({ length: 5 }, (_, i) => ({ x: i * 400, y: 0, w: 390, h: 844 })),
    Array.from({ length: 24 }, (_, i) => ({ x: 0, y: i * 10, w: i % 3 ? 640 : 200, h: 400 })),
    [{ x: 0, y: 0, w: 3000, h: 40 }, { x: 0, y: 50, w: 40, h: 3000 }],
  ];
  for (const parts of sheets) {
    for (const shape of [1.6, 0.6]) {
      const panes = arrange(parts, shape);
      assert.equal(panes.length, parts.length);
      for (const [i, p] of panes.entries()) {
        assert.ok(p.left > 0 && p.top > 0 && p.left + p.wide < 1 && p.top + p.high < 1, "on the screen");
        assert.ok(Math.abs((p.wide * shape) / p.high - p.w / p.h) < 1e-6, "in its own shape");
        for (const q of panes.slice(i + 1)) assert.ok(q.left >= p.left + p.wide || q.top >= p.top + p.high, "beside or below the one before");
      }
    }
  }
});
