import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { fuse, LIVE } from "../scene/fuse.ts";
import { ball, sculpt } from "../scene/people/sculpt.ts";
import { designOf, DESIGNS, styleOf, STYLES } from "../world/designs.ts";
import { DAY_OUTSIDE, DAY_ROUND, hourIn, isDark, lightAt, mix } from "../world/light.ts";

test("the light goes around the day without jumps", () => {
  assert.equal(isDark(lightAt(2)), true);
  assert.equal(isDark(lightAt(12)), false);
  assert.equal(isDark(lightAt(22.5)), true);
  assert.deepEqual(lightAt(0), lightAt(24));
  for (const day of [DAY_ROUND, DAY_OUTSIDE]) {
    for (const [hour, light] of day) assert.deepEqual(lightAt(hour, day), light);
    for (let h = 0; h < 24; h += 0.05) {
      const [a, b] = [lightAt(h, day), lightAt(h + 0.05, day)];
      assert.ok(Math.abs(a.night - b.night) < 0.05 && Math.abs(a.keyStrength - b.keyStrength) < 0.12, `a jump at ${h.toFixed(2)}`);
      assert.match(a.near, /^#[0-9a-f]{6}$/);
      // The menus follow the light on the floor, also while the whole building is shown.
      assert.ok(Math.abs(a.night - lightAt(h).night) < 0.05, `another time of day outside at ${h.toFixed(2)}`);
    }
  }
  assert.deepEqual(mix(lightAt(0), lightAt(12), 1), lightAt(12));
});

test("the building is Brick works until the owner chooses, and each design has its picture", () => {
  assert.equal(designOf(null), "brick");
  assert.equal(designOf("bronze"), "bronze");
  for (const gone of ["a design from before", "toString", ""]) assert.equal(designOf(gone), "brick");
  for (const id of Object.keys(DESIGNS)) assert.ok(existsSync(join(import.meta.dirname, `../public/buildings/${id}.jpg`)), id);
});

test("the people are from an animated film until the owner chooses, and each style has its picture", () => {
  assert.equal(styleOf(null), "film");
  assert.equal(styleOf("clankers"), "clankers");
  for (const gone of ["a style from before", "toString", ""]) assert.equal(styleOf(gone), "film");
  for (const id of Object.keys(STYLES)) assert.ok(existsSync(join(import.meta.dirname, `../public/people/${id}.jpg`)), id);
});

test("a sculpted shape is closed, lies on its surface, and faces outward", () => {
  const g = sculpt(ball([0.02, 0, 0], 0.1), [-0.15, -0.15, -0.15], [0.17, 0.15, 0.15], 0.01);
  const [position, normal, index] = [g.getAttribute("position"), g.getAttribute("normal"), g.getIndex()!];
  const middle = new Vector3(0.02, 0, 0);
  const at = (i: number) => new Vector3().fromBufferAttribute(position, i).sub(middle);
  for (let i = 0; i < position.count; i++) {
    assert.ok(Math.abs(at(i).length() - 0.1) < 1e-3);
    assert.ok(at(i).normalize().dot(new Vector3().fromBufferAttribute(normal, i)) > 0.99);
  }
  // In a closed surface every edge belongs to two triangles, once in each direction.
  const edges = new Set<string>();
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    assert.ok(at(b).sub(at(a)).cross(at(c).sub(at(a))).dot(at(a)) > -1e-9);
    for (const edge of [`${a} ${b}`, `${b} ${c}`, `${c} ${a}`]) assert.ok(!edges.has(edge)), edges.add(edge);
  }
  for (const edge of edges) assert.ok(edges.has(edge.split(" ").reverse().join(" ")));
});

test("the light follows the clock of the owner's timezone", () => {
  const at = Date.parse("2026-12-22T18:30:00Z");
  assert.equal(hourIn("UTC", at), 18.5);
  assert.equal(hourIn("America/Los_Angeles", at), 10.5);
  assert.equal(hourIn("Europe/Madrid", at), 19.5);
});

test("parts that never move are drawn as one, and clicks still find them", () => {
  const wood = new MeshBasicMaterial();
  const box = new BoxGeometry(1, 1, 1);
  const part = (parent: Group, x: number, material = wood) => {
    const m = new Mesh(box, material);
    m.position.x = x;
    parent.add(m);
    return m;
  };
  const drawnIn = (root: Group) => {
    let n = 0;
    root.traverseVisible((o) => void (n += Number(o instanceof Mesh)));
    return n;
  };
  const room = new Group();
  const table = new Group();
  table.position.x = 10;
  room.add(table);
  const parts = [part(room, 0), part(room, 2), part(table, 1)];
  part(room, 4, new MeshBasicMaterial());
  const door = new Group();
  door.userData = LIVE;
  room.add(door);
  part(door, 20);
  part(door, 21);
  const lamp = part(room, 30);
  lamp.userData = LIVE;

  const undo = fuse(room);
  // The wood, the one other material, the door and the lamp.
  assert.equal(drawnIn(room), 4);
  const whole = room.children.at(-1) as Mesh;
  whole.geometry.computeBoundingBox();
  assert.deepEqual([whole.geometry.boundingBox!.min.x, whole.geometry.boundingBox!.max.x], [-0.5, 11.5]);

  // The door still moves as a whole, and only its own parts were fused.
  assert.equal(drawnIn(door), 1);

  const hits = new Raycaster(new Vector3(11, 0, 5), new Vector3(0, 0, -1)).intersectObject(room, true);
  assert.deepEqual([...new Set(hits.map((h) => h.object))], [parts[2]]);

  undo();
  assert.equal(drawnIn(room), 7);
});
