import { test } from "node:test";
import assert from "node:assert/strict";
import { Group, Vector3 } from "three";
import { stand } from "../scene/limbs.ts";
import type { Figure, Style } from "../scene/people/style.ts";
import { BLADE, Feet, hold, LEAN, meets, stroke } from "../scene/tennis.ts";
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
  // Another tab, or a slow moment: then no picture is drawn for a while.
  for (const pause of [0.3, 0.45, 5, 600]) {
    now += pause;
    play(4 * BEAT, 0, 1);
    assert.ok(play(5, 0, 1) >= 299, `they go on after ${pause} seconds`);
  }
});

test("the last ball goes into the net, stays on the table, and the other one is glad", () => {
  for (const loser of [0, 1] as const) {
    const rally = new Rally(() => (loser ? 0.9 : 0.1));
    const at = (side: Side) => (move: Move): Place => ({ x: middle + (side ? 1.12 : -1.12), y: 1 + move.high * 0.05, z: center + (side ? 0.37 : -0.37) + move.across * 0.1 });
    let now = 100 * BEAT;
    const step = () => {
      now += FRAME;
      return ([0, 1] as const).map((side) => rally.move(side, now, at(side)));
    };
    for (let i = 0; i < 300; i++) step();
    assert.ok(!rally.over && rally.glad(0, now) + rally.glad(1, now) === 0);
    rally.last = true;
    let before = rally.ball(now)!;
    let fastest = 0;
    const glad = [0, 0];
    let swings = step().map((m) => m.swing);
    for (let i = 0; i < 60 * 8 && !rally.over; i++) {
      const moves = step();
      for (const side of [0, 1] as const) {
        glad[side] = Math.max(glad[side]!, rally.glad(side, now));
        if (!rally.over) assert.ok(Math.abs(moves[side]!.swing - swings[side]!) < 0.2, "an arm never jumps");
      }
      swings = moves.map((m) => m.swing);
      const ball = rally.ball(now);
      if (!ball) continue;
      fastest = Math.max(fastest, apart(ball, before));
      if (Math.abs(ball.x - middle) < long / 2) assert.ok(ball.y > 0.752 + BALL - 1e-6, "never in the table");
      before = ball;
    }
    assert.ok(rally.over);
    assert.ok(fastest < 0.12, `the ball jumps ${fastest.toFixed(2)} m`);
    // It lies on the side of whoever hit it, and that is not the one who is glad.
    assert.ok(before.y < 0.752 + BALL + 1e-6 && Math.abs(before.z - center) < wide / 2);
    const lost: Side = before.x < middle ? 0 : 1;
    assert.deepEqual(glad.map((g) => g > 0.9), [lost === 1, lost === 0]);
    for (let i = 0; i < 120; i++) assert.ok(step().every((m) => !m.plays) && rally.over && rally.ball(now) === null, "no other game begins");
    rally.last = false;
    for (let i = 0; i < 300; i++) step();
    assert.ok(rally.ball(now), "until somebody wants to play");
  }
});

/** Only the joints. */
function person(style: Style, size: number, spread: number): Figure {
  const inside = (parent: Group, x = 0, y = 0, z = 0) => {
    const g = new Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const root = new Group();
  root.scale.setScalar(size);
  const body = inside(root, 0, style.hip);
  const legs = [-1, 1].map((s) => inside(body, s * 0.08)) as Figure["legs"];
  const knees = legs.map((leg) => inside(leg, 0, -0.42 * style.hip)) as Figure["knees"];
  const torso = inside(body);
  const arms = [-1, 1].map((s) => inside(torso, s * 0.15, 0.35)) as Figure["arms"];
  arms[1].rotation.z = spread;
  const elbows = arms.map((a) => inside(a, 0, -0.2)) as Figure["elbows"];
  return { root, body, legs, knees, torso, arms, elbows, paddle: inside(elbows[1], 0, -0.22, 0.02) } as Figure;
}

test("the feet stay on the floor and step one after the other", () => {
  for (const hip of [1, 0.8, 0.36]) {
    const style = { hip, hits: [-0.3, -1.3] as Style["hits"] } as Style;
    const f = person(style, 1.04, 0.2);
    const a = { ...LOUNGE.find((s) => s.kind === "table tennis")! } as unknown as Actor;
    const rally = new Rally();
    const feet = new Feet();
    let before: Vector3[] = [];
    let steps = 0;
    let up = [false, false];
    for (let frame = 0; frame < 60 * 30; frame++) {
      const now = 50 + frame * FRAME;
      rally.move(1, now, () => ({ x: middle + 1.1, y: 1, z: center }));
      const s = stroke(style, rally.move(0, now, (m) => meets(f, style, 0.2, a, m)));
      stand(f, a, s.side, s.back);
      f.body.position.y = hip + s.lift;
      const { leg, knee, apart } = feet.angles(f, style, a, s.to, s.back, FRAME);
      for (const i of [0, 1] as const) {
        f.legs[i].rotation.set(leg[i], 0, apart[i]);
        f.knees[i].rotation.x = knee[i];
        assert.ok(knee[i] > 0.1 && knee[i] < 1.5 && Math.abs(apart[i]) < 0.45, `a leg at ${[leg[i], knee[i], apart[i]].map((n) => n.toFixed(2))}`);
      }
      f.root.updateMatrixWorld(true);
      const soles = f.knees.map((k) => k.localToWorld(new Vector3(0, -0.58 * hip, 0)));
      const air = soles.map((p) => p.y > 1e-6);
      assert.ok(soles.every((p) => p.y > -1e-6), "not through the floor");
      assert.ok(!(air[0] && air[1]), "one foot is always on the floor");
      if (before.length) for (const i of [0, 1]) if (!air[i] && !up[i]) assert.ok(soles[i]!.distanceTo(before[i]!) < 1e-6, "a foot on the floor does not slide");
      steps += air.filter((is, i) => is && !up[i]).length;
      [before, up] = [soles, air];
    }
    assert.ok(steps > 20, `${steps} steps in half a minute`);
  }
});

test("the paddle is where the ball is, with long arms and short ones", () => {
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
