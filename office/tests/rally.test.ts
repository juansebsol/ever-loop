import { test } from "node:test";
import assert from "node:assert/strict";
import { Group } from "three";
import type { Figure, Style } from "../scene/people/style.ts";
import { hold, LEAN, meets, stand, stroke, BLADE } from "../scene/tennis.ts";
import { FURNITURE, LOUNGE } from "../world/plan.ts";
import { BALL, BEAT, fly, Rally, sideOf, type Move, type Place, type Side } from "../world/rally.ts";
import type { Actor } from "../world/world.ts";

const { x: middle, w: long, d: wide, z: center } = FURNITURE.tennis;
const FRAME = 1 / 60;
const apart = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test("the ball flies over the net and touches the table once, on the other side", () => {
  for (const low of [0.8, 0.95, 1.2]) {
    for (const high of [0.8, 1, 1.2]) {
      const [a, b] = [{ x: middle - 1.13, y: low, z: center - 0.37 }, { x: middle + 1.3, y: high, z: center + 0.37 }];
      for (const [from, to] of [[a, b], [b, a]] as const) {
        assert.ok(apart(fly(from, to, 0), from) < 1e-9 && apart(fly(from, to, 1), to) < 1e-9);
        const way = Array.from({ length: 2001 }, (_, i) => fly(from, to, i / 2000));
        const over = way.filter((p) => Math.abs(p.x - middle) < long / 2);
        assert.ok(over.every((p) => p.y > 0.752 + BALL - 1e-9), "never in the table");
        const touches = over.filter((p, i) => p.y < 0.79 && over[i - 1] && over[i + 1] && p.y <= over[i - 1]!.y && p.y < over[i + 1]!.y);
        assert.equal(touches.length, 1);
        assert.equal(Math.sign(touches[0]!.x - middle), Math.sign(to.x - middle));
        assert.ok(Math.abs(touches[0]!.z - center) < wide / 2);
        assert.ok(fly(from, to, (middle - from.x) / (to.x - from.x)).y > 0.88 + BALL, "over the net");
      }
    }
  }
});

test("a game begins when two stand ready, and ends when one is called away", () => {
  const rally = new Rally();
  const at = (side: Side) => (move: Move): Place => ({ x: middle + (side ? 1.1 : -1.1), y: 1 + move.high * 0.05, z: center + move.across * 0.1 });
  let now = 100;
  const play = (seconds: number, ...sides: Side[]) => {
    let seen = 0;
    for (const end = now + seconds; now < end; now += FRAME) {
      for (const side of sides) rally.move(side, now, at(side));
      seen += Number(rally.ball(now) !== null);
    }
    return seen;
  };
  assert.equal(play(5, 0), 0, "nobody plays alone");
  assert.ok(Math.abs(rally.move(0, now, at(0)).swing) < 0.25);
  play(3 * BEAT, 0, 1);
  assert.ok(play(5, 0, 1) >= 299, "the ball stays in play");
  play(BEAT, 0);
  assert.equal(play(5, 0), 0);
  play(3 * BEAT, 0, 1);
  assert.ok(play(1, 0, 1) >= 59, "and they begin again");
  now += 60;
  assert.equal(rally.ball(now), null, "nothing hangs in the air after a pause");
});

test("the paddle is where the ball is, with long arms and short ones", () => {
  const person = (style: Style, size: number, spread: number): Figure => {
    const inside = (parent: Group, x = 0, y = 0, z = 0) => {
      const g = new Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };
    const root = new Group();
    root.scale.setScalar(size);
    const body = inside(root, 0, style.hip);
    const torso = inside(body);
    const arms = [-1, 1].map((s) => inside(torso, s * 0.15, 0.35)) as Figure["arms"];
    arms[1].rotation.z = spread;
    const elbows = arms.map((a) => inside(a, 0, -0.2)) as Figure["elbows"];
    return { root, body, torso, arms, elbows, paddle: inside(elbows[1], 0, -0.22, 0.02) } as Figure;
  };
  const places = LOUNGE.filter((s) => s.kind === "table tennis");
  assert.deepEqual(places.map(sideOf), [0, 1]);
  const players = ([[0.8, [-0.32, -1.33]], [0.36, [-2.2, -0.22, 0.82]]] as Array<[number, Style["hits"]]>).map(([hip, hits], side) => {
    const style = { hip, hits } as Style;
    const spread = hits[2] ?? 0.2;
    const f = person(style, 0.96 + side * 0.06, spread);
    hold(f, style, spread);
    return { a: places[side] as unknown as Actor, side: side as Side, style, spread, f };
  });
  const rally = new Rally();
  // Exactly at every hit, and a few times in between.
  let hits = 0;
  for (let n = 400; n < 440; n += 0.25) {
    const now = n * BEAT + 1e-9;
    for (const { a, f, side, style, spread } of players) {
      const move = rally.move(side, now, (m) => meets(f, style, spread, a, m));
      const s = stroke(style, move);
      stand(f, a, s.side, s.back);
      f.body.position.y = style.hip + s.lift;
      f.torso.rotation.set(LEAN, s.twist, 0);
      f.arms[1].rotation.x = s.arm;
      f.elbows[1].rotation.x = s.elbow;
    }
    const ball = rally.ball(now);
    if (!ball || n % 1) continue;
    const { f } = players[n % 2]!;
    f.root.updateMatrixWorld(true);
    const local = f.paddle.worldToLocal(f.root.position.clone().set(ball.x, ball.y, ball.z));
    assert.ok(local.distanceTo(local.clone().set(0, BLADE.up, BLADE.half + BALL)) < 1e-3, `hit ${n} misses the paddle`);
    const front = local.set(0, 0, 1).transformDirection(f.paddle.matrixWorld);
    assert.ok(front.x * (n % 2 ? -1 : 1) > 0.99, "the red side looks at the other player");
    hits++;
  }
  assert.ok(hits > 30);
});
