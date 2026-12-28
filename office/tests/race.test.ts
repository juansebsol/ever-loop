import { test } from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three";
import { atTable, onKnee, reach, stand, TURN } from "../scene/limbs.ts";
import type { Figure } from "../scene/people/style.ts";
import { GAME, LOUNGE, SIT } from "../world/plan.ts";
import { chairOf, field, FIELDS, Race, TOP, type Chair } from "../world/race.ts";
import type { Place } from "../world/rally.ts";
import type { Actor } from "../world/world.ts";

const FRAME = 1 / 60;
const CHAIRS = [0, 1, 2, 3] as const;
const apart = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** The same numbers every time. */
const numbers = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const all = (n: number, phone = -1) => CHAIRS.map((c) => (c < n ? { name: `P${c}`, plays: c !== phone } : null));

test("the board game: turns go around the table, pieces go as far as the die says, and somebody wins", () => {
  for (const n of [2, 3, 4]) {
    const race = new Race(numbers(n));
    const order: Chair[] = [];
    let wins = 0;
    let before: Array<Place | null> = [];
    const stood = [0, 0, 0, 0];
    for (let i = 0; i < 60 * 240; i++) {
      const won = race.winner;
      race.tick(FRAME, all(n));
      const busy = CHAIRS.filter((c) => race.hand(c));
      if (race.winner === null) assert.ok(busy.length <= 1, "one after the other");
      if (busy.length === 1 && race.winner === null && order.at(-1) !== busy[0]) order.push(busy[0]!);
      const pieces = CHAIRS.map((c) => race.piece(c));
      pieces.forEach((p, c) => {
        assert.equal(p !== null, c < n);
        if (p && before[c]) assert.ok(apart(p, before[c]!) < 0.02, "a piece never jumps");
        // Nothing moves without a hand on it.
        if (p && before[c] && apart(p, before[c]!) > 1e-6) assert.equal(race.hand(c as Chair)?.sure, 1);
        const at = race.players[c]?.field ?? 0;
        if (at > stood[c]!) assert.equal(at, Math.min(FIELDS - 1, stood[c]! + race.players[c]!.die.shows));
        stood[c] = at;
      });
      before = pieces;
      if (race.winner !== null && won === null) {
        wins++;
        assert.equal(race.players[race.winner]!.field, FIELDS - 1);
      }
    }
    assert.ok(wins >= 2, `${wins} games in four minutes`);
    const around = [0, 2, 1, 3].filter((c) => c < n);
    order.forEach((c, i) => i && assert.equal(c, around[(around.indexOf(order[i - 1]!) + 1) % n]));
  }
});

test("nobody plays the board game alone, and whoever is called away does not hold up the others", () => {
  const race = new Race(numbers(5));
  const moves = (seconds: number, there: ReturnType<typeof all>) => {
    const seen = new Set<number>();
    for (let t = 0; t < seconds; t += FRAME) {
      race.tick(FRAME, there);
      for (const c of CHAIRS) if (race.hand(c)) seen.add(c);
    }
    return [...seen].sort();
  };
  assert.deepEqual(moves(10, all(1)), []);
  assert.deepEqual(moves(12, all(3)), [0, 1, 2]);
  assert.deepEqual(moves(12, all(3, 1)), [0, 2], "on the phone");
  // A move that has begun is finished.
  moves(6, all(2, 1));
  assert.deepEqual(moves(12, all(2, 1)), [], "the other one waits");
  assert.deepEqual(moves(12, all(3)), [0, 1, 2]);
  assert.equal(race.players[3], null);
});

test("the last game is played to its end, and then nobody takes the die", () => {
  const race = new Race(numbers(4));
  const until = (is: () => boolean) => {
    for (let i = 0; i < 60 * 200 && !is(); i++) race.tick(FRAME, all(3));
    assert.ok(is());
  };
  until(() => CHAIRS.some((c) => (race.players[c]?.field ?? 0) > 5));
  race.last = true;
  assert.equal(race.over, false);
  until(() => race.winner !== null);
  until(() => race.over);
  for (let i = 0; i < 300; i++) {
    race.tick(FRAME, all(3));
    assert.ok(race.over && CHAIRS.every((c) => !race.hand(c)));
  }
  race.last = false;
  until(() => CHAIRS.some((c) => race.hand(c) !== null));
});

test("the die falls onto the board, and stays on it", () => {
  const race = new Race(numbers(9));
  for (let i = 0; i < 60 * 60; i++) {
    race.tick(FRAME, all(4));
    for (const c of CHAIRS) {
      const die = race.die(c);
      if (!die) continue;
      assert.ok(die.y >= TOP - 1e-9 && die.y < TOP + 0.12 && die.shows >= 1 && die.shows <= 6);
      assert.ok(Math.hypot(die.x - GAME.x, die.z - GAME.z) < 0.36);
      for (const o of CHAIRS) for (let n = 0; n < FIELDS && !die.rolls; n++) assert.ok(apart(die, field(o, n)) > 0.028, "not on a field");
    }
  }
});

test("long and short arms reach the die and every field, and rest on the knees", () => {
  // Hip while sitting, thigh, shoulder, upper arm and hand of the tallest and the shortest people.
  const bodies = [[0.5, 0.465, [0.168, 0.372], 0.28, [0.27, 0.05]], [0.52, 0.13, [0.142, 0.285], 0.125, [0.17, 0.045]]] as const;
  const inside = (parent: Group | null, x = 0, y = 0, z = 0) => {
    const g = new Group();
    g.position.set(x, y, z);
    parent?.add(g);
    return g;
  };
  for (const [high, thigh, [wide, up], upper, [down, ahead]] of bodies) {
    for (const size of [0.94, 1.06]) {
      const root = inside(null);
      root.scale.setScalar(size);
      const body = inside(root, 0, high);
      const torso = inside(body);
      const legs = [-1, 1].map((s) => inside(body, s * 0.088)) as Figure["legs"];
      const knees = legs.map((leg) => inside(leg, 0, -thigh)) as Figure["knees"];
      const arms = [-1, 1].map((s) => inside(torso, s * wide, up)) as Figure["arms"];
      const elbows = arms.map((a) => inside(a, 0, -upper)) as Figure["elbows"];
      const f = { root, body, torso, legs, knees, arms, elbows, mug: inside(elbows[1], 0, -down, ahead) } as unknown as Figure;
      const back = atTable(f, GAME.r, 0.25) - SIT;
      const race = new Race(numbers(3));
      race.tick(0, all(4));
      for (const seat of LOUNGE.filter((s) => s.kind === "board game")) {
        const a = { ...seat } as unknown as Actor;
        const c = chairOf(a);
        for (const place of [...Array.from({ length: FIELDS }, (_, n) => field(c, n)), race.die(c)!]) {
          const at = { x: place.x, y: place.y + 0.055, z: place.z };
          const { lean, arm } = reach(f, a, high, back, at, 0.14, 0.85);
          stand(f, a, 0, back);
          torso.rotation.set(lean, TURN, 0);
          arms[1].rotation.set(arm[0], 0, arm[1]);
          elbows[1].rotation.x = arm[2];
          root.updateMatrixWorld(true);
          const hand = f.mug.getWorldPosition(new Vector3());
          assert.ok(apart(hand, at) < 0.004, `${thigh} misses by ${apart(hand, at).toFixed(3)}`);
        }
      }
      // While they wait, and while the other hand reaches.
      for (const [lean, twist] of [[0.14, 0], [0.3, -0.2], [0.14, TURN], [0.6, TURN]] as const) {
        const [swing, side, bent, turn] = onKnee(f, 0, -0.25, lean, twist);
        torso.rotation.set(lean, twist, 0);
        arms[0].rotation.set(swing, turn, side);
        elbows[0].rotation.x = bent;
        body.updateWorldMatrix(true, true);
        const hand = body.worldToLocal(elbows[0].localToWorld(new Vector3(0, -down, ahead)));
        const knee = new Vector3(legs[0].position.x - thigh * 0.8 * Math.sin(0.25) - 0.03, 0.09, thigh * 0.8 * Math.cos(0.25));
        assert.ok(hand.distanceTo(knee) < 0.004, "the hand lies on the knee");
        const elbow = torso.worldToLocal(elbows[0].getWorldPosition(new Vector3()));
        assert.ok(elbow.x < -wide, `the elbow is beside the body and not in it: ${elbow.x.toFixed(3)}`);
      }
    }
  }
});
