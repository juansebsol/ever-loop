import { test } from "node:test";
import assert from "node:assert/strict";
import type { ScreenItem } from "../server/types.ts";
import { BAR, boxOf, DOCK, firstDesk, frontOf, inside, moved, nextTo, PROGRAMS, pulled, sideBySide, sizeFor, type Box, type Desk, type Move } from "../world/computer.ts";

const DESKTOP = { w: 1072, h: 765 };
const after = (...moves: Move[]) => moves.reduce<Desk>(moved, []);
const names = (desk: Desk) => desk.map((w) => w.id);
const item = (kind: ScreenItem["kind"], n = 1) => ({ id: `${kind}${n}`, kind, title: "a", at: "" }) as ScreenItem;
const open = (program: "pictures" | "files" | "terminal" | "browser", id?: string, nth?: number): Move => ({ do: "open", shows: { program, item: id, nth } });

test("the same thing opens once, and comes to the front", () => {
  const desk = after(open("pictures"), open("pictures", "a"), open("pictures", "b"), open("pictures", "b", 1), open("pictures", "a"));
  assert.deepEqual(names(desk), ["pictures", "pictures 2", "pictures 3", "pictures 1"]);
  assert.equal(frontOf(desk)!.item, "a");
  // The name of one that was closed is free again.
  assert.deepEqual(names(moved(moved(desk, { do: "close", id: "pictures 2" }), open("pictures", "c"))), ["pictures", "pictures 3", "pictures 1", "pictures 2"]);
});

test("a window that is put away keeps its place, and the next one is in front", () => {
  const box = { x: 50, y: 60, w: 400, h: 300 };
  const away = after(open("pictures"), open("files"), { do: "place", id: "files", box }, { do: "minimize", id: "files" });
  assert.equal(frontOf(away)!.id, "pictures");
  const back = moved(away, { do: "raise", id: "files" });
  assert.equal(frontOf(back)!.id, "files");
  assert.deepEqual(boxOf(back.at(-1)!, DESKTOP), box);
  const hidden = moved(back, { do: "hide all" });
  assert.equal(frontOf(hidden), undefined);
  assert.equal(frontOf(moved(hidden, { do: "show all" }))!.id, "files");
  // Nothing is drawn again for a click on the one in front.
  assert.equal(moved(back, { do: "raise", id: "files" }), back);
});

test("a large window gets its own size back, also when it is moved", () => {
  const box = { x: 50, y: 60, w: 400, h: 300 };
  const large = after(open("files"), { do: "place", id: "files", box }, { do: "fill", id: "files" });
  assert.deepEqual(boxOf(large[0]!, DESKTOP), { x: 0, y: 0, w: DESKTOP.w, h: DESKTOP.h - DOCK });
  assert.deepEqual(boxOf(moved(large, { do: "fill", id: "files" })[0]!, DESKTOP), box);
  assert.equal(moved(large, { do: "place", id: "files", box })[0]!.full, false);
});

test("another picture in the same window leaves the window where it is", () => {
  const desk = after(open("pictures", "a", 2));
  const box = boxOf(desk[0]!, DESKTOP);
  const [win] = moved(desk, { do: "turn", id: "pictures 1", shows: { program: "pictures", item: "b" }, box });
  assert.deepEqual([win!.item, win!.nth, boxOf(win!, DESKTOP)], ["b", undefined, box]);
});

test("the first desk has what somebody works with, and the newest in front", () => {
  const items = [item("command"), item("file"), item("command", 2), item("picture"), item("web")];
  assert.deepEqual(names(firstDesk(items, "developer")), ["files", "terminal"]);
  assert.deepEqual(names(firstDesk(items, "designer")), ["pictures"]);
  assert.deepEqual(names(firstDesk([item("web")], undefined)), ["browser"]);
  assert.deepEqual(firstDesk([], "designer"), []);
});

test("every window can be reached, on a desktop of any size", () => {
  const places: Box[] = [{ x: -5000, y: -5000, w: 10, h: 10 }, { x: 5000, y: 5000, w: 9000, h: 9000 }, { x: 40, y: 700, w: 500, h: 400 }];
  for (const desktop of [DESKTOP, { w: 600, h: 420 }, { w: 1800, h: 1100 }]) {
    for (const place of places) {
      const { x, y, w } = inside(place, desktop);
      assert.ok(x + w >= 90 && x <= desktop.w - 90, "its bar is not beside the desktop");
      assert.ok(y >= 0 && y + BAR <= desktop.h - DOCK, "its bar is not behind the programs");
    }
    for (const { id: program } of PROGRAMS) {
      for (const shift of [-3, -2, 0, 2, 3]) {
        for (const picture of [undefined, { w: 1440, h: 900 }, { w: 390, h: 844 }, { w: 900, h: 9000 }, { w: 40, h: 40 }]) {
          const { x, y, w, h } = boxOf({ program, shift, full: false, item: picture && "a", picture }, desktop);
          assert.ok(x >= 0 && y >= 0 && x + w <= desktop.w + 0.01 && y + h <= desktop.h - DOCK + 0.01, `${program} is on the desktop`);
        }
      }
    }
  }
});

test("a picture gets a window of its own shape, and a long page one that scrolls", () => {
  const room = { w: 1072, h: 687 };
  const wide = sizeFor({ w: 1440, h: 900 }, room);
  assert.ok(Math.abs((wide.h - BAR) / wide.w - 900 / 1440) < 0.001);
  const phone = sizeFor({ w: 390, h: 844 }, room);
  assert.ok(phone.w < 300 && phone.h > 550);
  const page = sizeFor({ w: 1440, h: 9000 }, room);
  assert.ok(page.w > 700 && page.h < room.h);
});

test("pulling at one side leaves the other where it is, down to a smallest size", () => {
  const box = { x: 100, y: 100, w: 400, h: 300 };
  assert.deepEqual(pulled(box, "e", 50, 99), { ...box, w: 450 });
  assert.deepEqual(pulled(box, "nw", 20, 30), { x: 120, y: 130, w: 380, h: 270 });
  const least = pulled(box, "nw", 999, 999);
  assert.deepEqual([least.x + least.w, least.y + least.h], [500, 400]);
  assert.ok(least.w > 200 && least.h > 150);
});

test("side by side, nothing covers anything", () => {
  for (let n = 1; n <= 9; n++) {
    const boxes = [...sideBySide(Array.from({ length: n }, (_, i) => `w${i}`), DESKTOP).values()];
    assert.equal(boxes.length, n);
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= DESKTOP.w && a.y + a.h <= DESKTOP.h - DOCK);
      assert.deepEqual(inside(a, DESKTOP), a, "it stays as it was placed");
      for (const b of boxes.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
    }
  }
});

test("what comes before and after a picture", () => {
  const items = ["c", "b", "a"].map((id) => ({ id }));
  assert.deepEqual(nextTo(items, "b"), { newer: { id: "c" }, older: { id: "a" } });
  assert.deepEqual(nextTo(items, "c"), { newer: undefined, older: { id: "b" } });
  assert.deepEqual(nextTo(items, "x"), {});
});
