import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { Mesh } from "three";
import { LOUNGE, type Rest } from "../world/plan.ts";
import { lookOf } from "../world/look.ts";
import { sideOf, waiting, type Rally } from "../world/rally.ts";
import type { Actor } from "../world/world.ts";
import type { Style } from "./people/style.ts";
import { Feet, hold, LEAN, meets, stand, stroke } from "./tennis.ts";

/** What someone sits on, or null when standing. */
export function seatOf(a: Actor): Seat | null {
  if (a.pose === "walk" || a.pose === "talk") return null;
  if (a.desk && Math.hypot(a.x - a.desk.sit.x, a.z - a.desk.sit.z) < 0.05) return "chair";
  const kind: Rest | undefined = LOUNGE.find((s) => Math.hypot(a.x - s.x, a.z - s.z) < 0.05)?.kind;
  return kind === "sofa" || kind === "armchair" || kind === "beanbag" ? kind : null;
}

type Seat = "chair" | "sofa" | "armchair" | "beanbag";
type Pair = [number, number];

/** How high the hip of a slim person is on each of them. */
const HEIGHT: Record<Seat, number> = { chair: 0.53, sofa: 0.47, armchair: 0.47, beanbag: 0.36 };
/** How many steps they make: long legs make fewer. */
const paceOf = ({ hip }: Style) => Math.min(12.5, 6.7 / hip);
/** Where names are shown, above the head. */
export const topOf = (a: Actor, style: Style): number => {
  const seat = seatOf(a);
  return style.tall + 0.1 - (seat ? style.hip - HEIGHT[seat] - style.sit : 0);
};

export function Person({ actor, style, rally, chosen, call, still, onChoose, onHover }: { actor: Actor; style: Style; rally: Rally; chosen: boolean; /** On the phone with the owner. */ call: "speaks" | "listens" | null; still: boolean; onChoose(): void; onHover(over: boolean): void }) {
  const { name, role, color } = actor;
  const figure = useMemo(() => style.build(lookOf(name, role), { role, color }), [style, name, role, color]);
  /** How far the arm with the paddle is from the body, always and in a game. */
  const [usual, spread] = useMemo(() => [figure.arms[1].rotation.z, style.hits[2] ?? figure.arms[1].rotation.z], [figure, style]);
  useEffect(() => {
    hold(figure, style, spread);
    ready.current = 0;
    return figure.letGo;
  }, [figure, style, spread]);
  const ring = useRef<Mesh>(null);
  /** 1 once they have taken the paddle and stand ready to play. */
  const ready = useRef(0);
  const inGame = useRef(false);
  const feet = useMemo(() => new Feet(), []);
  /** How far beside and behind their place they are. */
  const away = useRef<Pair>([0, 0]);
  const pace = paceOf(style);
  const offset = useMemo(() => actor.name.length * 1.7 + actor.name.charCodeAt(actor.name.length - 1), [actor.name]);

  useFrame(({ clock }, delta) => {
    const a = actor;
    const f = figure;
    const t = (still ? 0 : clock.elapsedTime) + offset;
    const plays = a.pose === "table tennis" && !call;
    ready.current = plays ? Math.min(1, ready.current + delta * 2) : 0;

    const seat = seatOf(a);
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

    if (seat) {
      leg = [-1.5, -1.5];
      knee = style.dangles ? [0.35, 0.28] : [1.46, 1.46];
      arm = [-0.42, -0.42];
      elbow = [-0.95, -0.95];
      if (seat === "beanbag") [leg, knee] = [[-1.82, -1.74], style.dangles ? [0.3, 0.2] : [1.16, 1.0]];
      if (seat !== "chair") {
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
      case "coffee": {
        const sip = Math.max(0, Math.sin(t * 0.7) - 0.55) * 1.6;
        arm = [arm[0], -0.35 - sip * 0.55];
        elbow = [elbow[0], -1.35 - sip * 0.95];
        nod = -sip * 0.12;
        break;
      }
      case "table tennis": {
        const game = ready.current === 1 && !still;
        const move = game ? rally.move(sideOf(a), clock.elapsedTime, (hit) => meets(f, style, spread, a, hit)) : waiting(still ? 0 : clock.elapsedTime);
        // When the other one is called away, they calm down instead of standing still at once.
        if (inGame.current && !move.plays) ready.current = 0;
        inGame.current = move.plays;
        const s = stroke(style, move);
        arm = [-0.35, s.arm];
        elbow = [-1.1, s.elbow];
        lean = LEAN;
        ({ lift, twist, side, back, to: going } = s);
        // Eyes on the ball.
        const ball = game ? rally.ball(clock.elapsedTime) : null;
        const [dx, dz] = ball ? [ball.x - a.x, ball.z - a.z] : [Math.sin(a.face), Math.cos(a.face)];
        shake = Math.max(-0.6, Math.min(0.6, Math.sin(Math.atan2(dx, dz) - a.face)));
        nod = ball ? Math.max(0, Math.min(0.3, Math.atan2(style.eyes - ball.y, Math.hypot(dx, dz)) * 0.5)) : 0.1;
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
      if (call === "speaks" && a.pose !== "type" && a.pose !== "walk") arm[0] = -0.3 + Math.sin(t * 2.9) * 0.16;
    }

    const ease = still ? 1 : 1 - Math.exp(-delta * (a.pose === "walk" ? 16 : 9));
    // In a game the arm is exactly where the ball goes.
    const exact = plays ? Math.max(ease, ready.current) : ease;
    const to = (from: number, goal: number, by = exact) => from + (goal - from) * by;
    // Fingers on keys are quicker than the easing would let through.
    const quick = still ? 1 : a.pose === "type" ? 0.4 : exact;
    f.body.position.y = to(f.body.position.y, (seat ? HEIGHT[seat] + style.sit : style.hip) + lift);
    away.current = [to(away.current[0], side), to(away.current[1], back)];
    stand(f, a, ...away.current);
    let apart: Pair = [0, 0];
    if (plays) ({ leg, knee, apart } = feet.angles(f, style, a, going, back, still ? Infinity : delta));
    else feet.leave();
    for (const i of [0, 1] as const) {
      f.arms[i].rotation.x = to(f.arms[i].rotation.x, arm[i]);
      f.elbows[i].rotation.x += (elbow[i] - f.elbows[i].rotation.x) * quick;
      f.legs[i].rotation.x = to(f.legs[i].rotation.x, leg[i]);
      f.legs[i].rotation.z = to(f.legs[i].rotation.z, apart[i]);
      f.knees[i].rotation.x = to(f.knees[i].rotation.x, knee[i]);
    }
    f.arms[1].rotation.z = to(f.arms[1].rotation.z, plays ? spread : usual);
    f.body.rotation.z = to(f.body.rotation.z, rock);
    f.torso.rotation.set(to(f.torso.rotation.x, lean), to(f.torso.rotation.y, twist), 0);
    f.torso.scale.y = plays ? 1 : 1 + breath * 0.004;
    f.head.rotation.set(to(f.head.rotation.x, nod - lean * 0.7, ease), to(f.head.rotation.y, shake - twist, ease), -rock * 0.6);
    f.face(t, { talks: a.pose === "talk" || call === "speaks", works: a.state === "working" });
    f.mug.visible = a.pose === "coffee" && !call;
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
