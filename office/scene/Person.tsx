import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { Mesh } from "three";
import { GAME, LOUNGE, SIT, type Seat } from "../world/plan.ts";
import { lookOf } from "../world/look.ts";
import { chairOf } from "../world/race.ts";
import { sideOf, waiting, type Place } from "../world/rally.ts";
import type { Actor, World } from "../world/world.ts";
import { atTable, grasp, onKnee, reach, stand, TURN, type Arm, type Pair } from "./limbs.ts";
import { BOOK, CONSOLE } from "./people/parts.ts";
import type { Figure, Style } from "./people/style.ts";
import { Feet, hold, LEAN, meets, stroke } from "./tennis.ts";

/** What someone sits on, or null when standing. */
export function seatOf(a: Actor): Seat | "chair" | null {
  if (a.pose === "walk" || a.pose === "talk") return null;
  if (a.desk && Math.hypot(a.x - a.desk.sit.x, a.z - a.desk.sit.z) < 0.05) return "chair";
  return LOUNGE.find((s) => Math.hypot(a.x - s.x, a.z - s.z) < 0.05)?.seat ?? null;
}

/** How high the hip of a slim person is on each of them. */
const HEIGHT: Record<Seat | "chair", number> = { chair: 0.53, sofa: 0.47, armchair: 0.47, beanbag: 0.36, pouf: 0.47 };
/** How many steps they make: long legs make fewer. */
const paceOf = ({ hip }: Style) => Math.min(12.5, 6.7 / hip);
/** Where names are shown, above the head. */
export const topOf = (a: Actor, style: Style): number => {
  const seat = seatOf(a);
  return style.tall + 0.1 - (seat ? style.hip - HEIGHT[seat] - style.sit : 0);
};

const limit = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
const mix = (a: number, b: number, part: number) => a + (b - a) * part;

/** Both arms with something in front of the chest. `w` is how wide it is. */
function holds(f: Figure, what: Figure["book"], w: number, low: number) {
  const { y, z } = what.position;
  const size = what.scale.x;
  const [left, right] = ([0, 1] as const).map((i) => grasp(f, i, (i ? 1 : -1) * (w / 2) * size, y - low * size, z));
  return { arm: [left![0], right![0]] as Pair, out: [left![1], right![1]] as Pair, elbow: [left![2], right![2]] as Pair };
}

/** How far above something small the palm is that holds it. */
const GRIP = 0.055;
/** How far they bend over the board, at least and at most. */
const OVER: Pair = [0.14, 0.85];

export function Person({ actor, style, world, chosen, call, still, onChoose, onHover }: { actor: Actor; style: Style; world: World; chosen: boolean; /** On the phone with the owner. */ call: "speaks" | "listens" | null; still: boolean; onChoose(): void; onHover(over: boolean): void }) {
  const { name, role, color } = actor;
  const figure = useMemo(() => style.build(lookOf(name, role), { role, color }), [style, name, role, color]);
  /** How far the arm with the paddle is from the body, always and in a game. */
  const [usual, spread] = useMemo(() => [figure.arms[1].rotation.z, style.hits[2] ?? figure.arms[1].rotation.z], [figure, style]);
  useEffect(() => {
    hold(figure, style, spread);
    steady.current = 0;
    return figure.letGo;
  }, [figure, style, spread]);
  const ring = useRef<Mesh>(null);
  const [book, console] = useMemo(() => [holds(figure, figure.book, BOOK.w * 1.7, 0.03), holds(figure, figure.console, CONSOLE.w, 0.012)], [figure]);
  /** 1 once they have found into the game of table tennis. */
  const steady = useRef(0);
  const feet = useMemo(() => new Feet(), []);
  /** How far beside and behind their place they are. */
  const away = useRef<Pair>([0, 0]);
  const pace = paceOf(style);
  const offset = useMemo(() => actor.name.length * 1.7 + actor.name.charCodeAt(actor.name.length - 1), [actor.name]);

  useFrame(({ clock }, delta) => {
    const a = actor;
    const f = figure;
    const t = (still ? 0 : clock.elapsedTime) + offset;
    const { rally, race } = world;
    const plays = a.pose === "table tennis" && !call;
    const seat = seatOf(a);
    /** Where their hip is. */
    const high = seat ? HEIGHT[seat] + style.sit : style.hip;
    const breath = Math.sin(t * 1.7);
    const step = Math.sin(t * pace);
    // Angles: 0 hangs down, negative points forward.
    let arm: Pair = [0.04 + breath * 0.02, 0.04 - breath * 0.02];
    let elbow: Pair = [-0.18, -0.18];
    let leg: Pair = [0, 0];
    let knee: Pair = [0.03, 0.03];
    let nod = 0;
    let shake = Math.sin(t * 0.37) * 0.1;
    let lean = 0;
    let twist = 0;
    let lift = breath * 0.003;
    let rock = 0;
    let [side, back, going] = [0, 0, 0];
    let apart: Pair = [0, 0];
    /** How far the arms are from the body. */
    let out: Pair = [-usual, usual];
    /** How far their elbows point to the side. */
    let turned: Pair = [0, 0];
    /** How exactly they do what is asked, from 0 to 1: a hand that holds something must not be late. */
    let sure = 0;
    let talks = a.pose === "talk" || call === "speaks";
    /** Both arms in the air, for whoever has won. */
    const cheer = (glad: number) => {
      const cheers = Math.sin(t * 13) * 0.12;
      arm = [mix(arm[0], -2.7 + cheers, glad), mix(arm[1], -2.7 + cheers, glad)];
      out = [mix(out[0], -spread - 0.25, glad), mix(out[1], spread + 0.25, glad)];
      elbow = [mix(elbow[0], -0.4, glad), mix(elbow[1], -0.4, glad)];
      turned = [mix(turned[0], 0, glad), mix(turned[1], 0, glad)];
    };
    /** Turns the head to a place in the room. */
    const watch = (at: Place, most: number) => {
      const [dx, dz] = [at.x - a.x, at.z - a.z];
      const around = Math.atan2(dx, dz) - a.face;
      shake = limit(Math.atan2(Math.sin(around), Math.cos(around)), -most, most);
      return Math.atan2(style.eyes - style.hip + high - at.y, Math.hypot(dx, dz));
    };

    if (seat) {
      leg = [-1.5, -1.5];
      knee = style.dangles ? [0.35, 0.28] : [1.46, 1.46];
      arm = [-0.42, -0.42];
      elbow = [-0.95, -0.95];
      if (seat === "beanbag") [leg, knee] = [[-1.82, -1.74], style.dangles ? [0.3, 0.2] : [1.16, 1.0]];
      if (seat !== "chair" && seat !== "pouf") {
        lean = seat === "beanbag" ? -0.4 : -0.2;
        shake = Math.sin(t * 0.4) * 0.34;
        // One leg over the other.
        if (seat === "armchair") [leg, knee] = [[-1.5, -1.78], style.dangles ? [0.3, 0.2] : [1.4, 1.2]];
      }
    }
    switch (a.pose) {
      case "walk":
        arm = [step * 0.5, -step * 0.5];
        elbow = [-0.35 - Math.max(0, -step) * 0.4, -0.35 - Math.max(0, step) * 0.4];
        leg = [-step * 0.52, step * 0.52];
        knee = [0.08 + Math.max(0, Math.cos(t * pace)) * 0.85, 0.08 + Math.max(0, -Math.cos(t * pace)) * 0.85];
        lift = (Math.abs(Math.cos(t * pace)) * 0.0275 - 0.015) * style.hip;
        rock = step * style.rocks;
        lean = 0.05;
        twist = step * 0.09;
        shake = 0;
        break;
      case "type":
        arm = [-0.5 + Math.sin(t * 2.1) * 0.02, -0.5 + Math.sin(t * 1.7) * 0.02];
        elbow = [-1.2 + Math.sin(t * 15) * 0.05, -1.2 + Math.sin(t * 15 + 2) * 0.05];
        lean = 0.1;
        nod = 0.08 + Math.sin(t * 0.7) * 0.04;
        shake = Math.sin(t * 0.5) * 0.14;
        break;
      case "read":
        arm = [-0.62, -0.5 + Math.sin(t * 0.6) * 0.06];
        elbow = [-1.25, -1.1];
        lean = 0.07;
        nod = 0.2;
        shake = Math.sin(t * 0.9) * 0.13;
        break;
      case "think":
        arm = [-0.75, -0.5];
        elbow = [-2.15, -1.15];
        lean = 0.05;
        nod = 0.04 + Math.sin(t * 0.6) * 0.05;
        shake = 0.16;
        break;
      case "talk":
        arm = [-0.3 + Math.sin(t * 2.9) * 0.18, -0.24 + Math.sin(t * 2.2 + 1) * 0.16];
        elbow = [-1.2 + Math.sin(t * 3.7) * 0.32, -1.05 + Math.sin(t * 3.1 + 2) * 0.32];
        nod = Math.sin(t * 2.7) * 0.05;
        break;
      case "listen":
        nod = Math.max(0, Math.sin(t * 1.9)) * 0.1;
        shake = 0;
        if (a.bubble?.owner) [arm, elbow] = [[arm[0], -0.85], [elbow[0], -2.3]];
        break;
      case "chat":
      case "coffee": {
        const speaks = a.pose === "chat" && !still && world.chats(a, clock.elapsedTime);
        talks ||= speaks;
        const sip = speaks ? 0 : Math.max(0, Math.sin(t * 0.7) - 0.55) * 1.6;
        arm = [arm[0], -0.35 - sip * 0.55];
        elbow = [elbow[0], -1.35 - sip * 0.95];
        nod = -sip * 0.12;
        if (a.pose === "coffee") break;
        shake *= 0.6;
        if (speaks) [arm[0], elbow[0], nod] = [-0.3 + Math.sin(t * 2.9) * 0.18, -1.2 + Math.sin(t * 3.7) * 0.32, Math.sin(t * 2.7) * 0.05];
        else nod += Math.max(0, Math.sin(t * 1.9)) * 0.08;
        break;
      }
      case "book": {
        ({ arm, out, elbow } = { arm: [...book.arm], out: book.out, elbow: [...book.elbow] });
        // The eyes go along the lines. Every now and then a page is turned.
        shake = Math.sin(t * 1.3) * 0.07;
        nod = 0.42;
        const turns = limit(((t % 11) - 9) / 0.9, 0, 1);
        f.page.visible = turns > 0 && turns < 1;
        f.page.rotation.z = BOOK.open + (Math.PI - 2 * BOOK.open) * turns * turns * (3 - 2 * turns);
        const hand = Math.sin(Math.PI * turns);
        arm[1] -= hand * 0.14;
        elbow[1] -= hand * 0.2;
        break;
      }
      case "console":
        ({ arm, out, elbow } = console);
        // Around the curves with the whole body.
        twist = Math.sin(t * 1.3) * 0.07 + Math.sin(t * 2.9) * 0.03;
        elbow = [elbow[0] + Math.sin(t * 9) * 0.02, elbow[1] + Math.sin(t * 11 + 1) * 0.02];
        shake = twist * 0.5;
        nod = 0.4;
        break;
      case "board game": {
        const chair = chairOf(a);
        // Long legs need room in front of the table. Whoever has short ones sits closer, and lets them hang.
        apart = [-0.25, 0.25];
        back = atTable(f, GAME.r, apart[1]) - SIT;
        if (style.dangles) knee = [1.2, 1.2];
        lift = 0;
        // Now and then they want to see it from closer by. Big heads would touch each other.
        lean = style.dangles ? -0.1 : OVER[0] + Math.max(0, Math.sin(t * 0.31)) * 0.12;
        const down = watch(race.eyes, 0.8);
        const glad = race.glad(chair);
        const hand = call ? null : race.hand(chair);
        const it = hand && reach(f, a, high, back, { ...hand.at, y: hand.at.y + GRIP }, ...OVER);
        sure = hand?.sure ?? glad * 0.3;
        if (it) [lean, twist] = [mix(lean, it.lean, sure), TURN * sure];
        if (glad) lean = mix(lean, -0.12, glad);
        const [left, right] = ([0, 1] as const).map((i) => onKnee(f, i, apart[i], lean, twist)) as [Arm, Arm];
        const to = (i: 0 | 1 | 2 | 3): Pair => [left[i], it ? mix(right[i], it.arm[i], sure) : right[i]];
        [arm, out, elbow, turned] = [to(0), to(1), to(2), to(3)];
        if (glad) cheer(glad);
        nod = glad ? -0.1 : limit(down * 0.85 - lean * 0.3, -0.1, 0.65);
        break;
      }
      case "table tennis": {
        const move = still || call ? waiting(0) : rally.move(sideOf(a), clock.elapsedTime, (hit) => meets(f, style, spread, a, hit));
        // In a game the arm is exactly where the ball goes. Before the first ball there is time to find into it.
        sure = steady.current = move.plays ? Math.min(1, steady.current + delta * 2) : 0;
        const s = stroke(style, move);
        out = [out[0], spread];
        arm = [-0.35, s.arm];
        elbow = [-1.1, s.elbow];
        lean = LEAN;
        ({ lift, twist, side, back, to: going } = s);
        // Eyes on the ball.
        const ball = still || call ? null : rally.ball(clock.elapsedTime);
        shake = 0;
        nod = ball ? limit(watch(ball, 0.6) * 0.5, 0, 0.3) : 0.1;
        const glad = still || call ? 0 : rally.glad(sideOf(a), clock.elapsedTime);
        if (!glad) break;
        cheer(glad);
        [lean, nod] = [mix(lean, 0.03, glad), mix(nod, -0.1, glad)];
        break;
      }
      case "window":
      case "board":
        // Hands in the pockets.
        arm = [0.12, 0.12];
        elbow = [-0.42, -0.42];
        nod = -0.06;
        break;
      default:
        break;
    }

    // Whatever else they do, one hand holds the phone.
    if (call) {
      [arm, elbow] = [[arm[0], -0.85], [elbow[0], -2.3]];
      if (call === "listens") nod += Math.max(0, Math.sin(t * 1.9)) * 0.08;
      const gestures = call === "speaks" && a.pose !== "type" && a.pose !== "walk";
      if (gestures) arm[0] = -0.3 + Math.sin(t * 2.9) * 0.16;
      // The other one stays on the knee while they listen.
      [out, turned] = turned[0] && !gestures ? [[out[0], usual], [turned[0], 0]] : [[-usual, usual], [0, 0]];
      if (a.pose === "book" || a.pose === "console") nod = 0.05;
    }

    const ease = still ? 1 : 1 - Math.exp(-delta * (a.pose === "walk" ? 16 : 9));
    const exact = Math.max(ease, sure);
    const to = (from: number, goal: number, by = exact) => from + (goal - from) * by;
    // Fingers on keys are quicker than the easing would let through.
    const quick = still ? 1 : a.pose === "type" ? 0.4 : exact;
    f.body.position.y = to(f.body.position.y, high + lift);
    away.current = [to(away.current[0], side), to(away.current[1], back)];
    stand(f, a, ...away.current);
    if (!plays) steady.current = 0;
    if (plays) ({ leg, knee, apart } = feet.angles(f, style, a, going, back, still ? Infinity : delta));
    else feet.leave();
    for (const i of [0, 1] as const) {
      f.arms[i].rotation.x = to(f.arms[i].rotation.x, arm[i]);
      f.arms[i].rotation.y = to(f.arms[i].rotation.y, turned[i]);
      f.arms[i].rotation.z = to(f.arms[i].rotation.z, out[i]);
      f.elbows[i].rotation.x += (elbow[i] - f.elbows[i].rotation.x) * quick;
      f.legs[i].rotation.x = to(f.legs[i].rotation.x, leg[i]);
      f.legs[i].rotation.z = to(f.legs[i].rotation.z, apart[i]);
      f.knees[i].rotation.x = to(f.knees[i].rotation.x, knee[i]);
    }
    f.body.rotation.z = to(f.body.rotation.z, rock);
    f.torso.rotation.set(to(f.torso.rotation.x, lean), to(f.torso.rotation.y, twist), 0);
    f.torso.scale.y = sure ? 1 : 1 + breath * 0.004;
    f.head.rotation.set(to(f.head.rotation.x, nod - lean * 0.7, ease), to(f.head.rotation.y, shake - twist, ease), -rock * 0.6);
    f.face(t, { talks, works: a.state === "working" });
    f.mug.visible = (a.pose === "coffee" || a.pose === "chat") && !call;
    f.book.visible = a.pose === "book" && !call;
    f.console.visible = a.pose === "console" && !call;
    f.paddle.visible = plays;
    f.phone.visible = call !== null || (a.pose === "listen" && a.bubble?.owner === true);
    ring.current?.position.set(f.root.position.x, 0.032, f.root.position.z);
  });

  const choose = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return; // the view was turned
    e.stopPropagation();
    onChoose();
  };

  return (
    <>
      <primitive object={figure.root} onClick={choose} onPointerOver={(e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), onHover(true))} onPointerOut={() => onHover(false)} />
      {chosen && (
        <mesh ref={ring} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.4, 0.425, 72]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.9} depthWrite={false} />
        </mesh>
      )}
    </>
  );
}
