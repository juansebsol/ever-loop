import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { Mesh } from "three";
import { LOUNGE, type Rest } from "../world/plan.ts";
import { lookOf } from "../world/look.ts";
import type { Actor } from "../world/world.ts";
import { buildFigure, HIP } from "./figure.ts";

/** What someone sits on, or null when standing. */
export function seatOf(a: Actor): Seat | null {
  if (a.pose === "walk" || a.pose === "talk") return null;
  if (a.desk && Math.hypot(a.x - a.desk.sit.x, a.z - a.desk.sit.z) < 0.05) return "chair";
  const kind: Rest | undefined = LOUNGE.find((s) => Math.hypot(a.x - s.x, a.z - s.z) < 0.05)?.kind;
  return kind === "sofa" || kind === "armchair" || kind === "beanbag" ? kind : null;
}

type Seat = "chair" | "sofa" | "armchair" | "beanbag";
type Pair = [number, number];

/** How much lower the hip is than when standing. */
const DROP: Record<Seat, number> = { chair: 0.27, sofa: 0.33, armchair: 0.33, beanbag: 0.44 };
/** How long a tin head is in the air. */
const POP = 0.8;
/** Where names are shown, above the head. */
export const topOf = (a: Actor): number => {
  const seat = seatOf(a);
  return (a.clanker ? 2.08 : 1.84) - (seat ? DROP[seat] : 0);
};

export function Person({ actor, chosen, still, onChoose, onHover }: { actor: Actor; chosen: boolean; still: boolean; onChoose(): void; onHover(over: boolean): void }) {
  const { name, role, color } = actor;
  const figure = useMemo(() => buildFigure(lookOf(name, role), { role, color }), [name, role, color]);
  useEffect(() => figure.letGo, [figure]);
  const ring = useRef<Mesh>(null);
  /** Seconds since the tin head came off. */
  const bare = useRef(Infinity);
  const offset = useMemo(() => actor.name.length * 1.7 + actor.name.charCodeAt(actor.name.length - 1), [actor.name]);

  useFrame(({ clock }, delta) => {
    const a = actor;
    const f = figure;
    const t = (still ? 0 : clock.elapsedTime) + offset;
    f.root.position.set(a.x, 0, a.z);
    f.root.rotation.y = a.face;
    f.root.visible = a.queues <= 0;

    // Off it goes: up, around and gone.
    const off = (bare.current = a.clanker ? 0 : bare.current + delta);
    f.tin.visible = off < POP;
    f.tin.position.y = 0.215 + off * 3.1 - off * off * 3.4;
    f.tin.rotation.set(-off * 5, off * 7, 0);
    f.tin.scale.setScalar(Math.max(0.001, 1 - (off / POP) ** 4));

    const seat = seatOf(a);
    const breath = Math.sin(t * 1.7);
    const step = Math.sin(t * 8.4);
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

    if (seat) {
      leg = [-1.5, -1.5];
      knee = [1.46, 1.46];
      arm = [-0.42, -0.42];
      elbow = [-0.95, -0.95];
      if (seat === "beanbag") [leg, knee] = [[-1.82, -1.74], [1.16, 1.0]];
      if (seat !== "chair") {
        lean = seat === "beanbag" ? -0.4 : -0.2;
        shake = Math.sin(t * 0.4) * 0.34;
        // One leg over the other.
        if (seat === "armchair") [leg, knee] = [[-1.5, -1.78], [1.4, 1.2]];
      }
    }
    const marches = a.clanker && a.pose === "walk";
    switch (marches ? "march" : a.pose) {
      case "march": {
        // In step with the others, and in jerks, like a wind-up toy.
        const beat = Math.floor(clock.elapsedTime * 13) * 0.82;
        const swing = Math.sin(beat);
        arm = [swing * 0.75, -swing * 0.75];
        elbow = [-1.45, -1.45];
        leg = [-swing * 0.72 - 0.1, swing * 0.72 - 0.1];
        knee = [Math.max(0, Math.cos(beat)) * 0.9, Math.max(0, -Math.cos(beat)) * 0.9];
        lift = Math.abs(Math.cos(beat)) * 0.05 - 0.02;
        shake = Math.sign(Math.sin(beat * 0.25)) * 0.22;
        break;
      }
      case "walk":
        arm = [step * 0.5, -step * 0.5];
        elbow = [-0.35 - Math.max(0, -step) * 0.4, -0.35 - Math.max(0, step) * 0.4];
        leg = [-step * 0.52, step * 0.52];
        knee = [0.08 + Math.max(0, Math.cos(t * 8.4)) * 0.85, 0.08 + Math.max(0, -Math.cos(t * 8.4)) * 0.85];
        lift = Math.abs(Math.cos(t * 8.4)) * 0.022 - 0.012;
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
      case "table tennis":
        arm = [-0.35, -0.6 + Math.sin(t * 5) * 0.4];
        elbow = [-1.1, -1.0 + Math.sin(t * 5) * 0.3];
        knee = [0.35, 0.35];
        leg = [-0.2, -0.2];
        lift = -0.03 + Math.abs(Math.sin(t * 5)) * 0.02;
        lean = 0.14;
        twist = Math.sin(t * 5) * 0.14;
        break;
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

    const ease = still ? 1 : 1 - Math.exp(-delta * (marches ? 45 : a.pose === "walk" ? 16 : 9));
    const to = (from: number, goal: number) => from + (goal - from) * ease;
    // Fingers on keys are quicker than the easing would let through.
    const quick = still ? 1 : a.pose === "type" || a.pose === "table tennis" ? 0.4 : ease;
    for (const i of [0, 1] as const) {
      f.arms[i].rotation.x = to(f.arms[i].rotation.x, arm[i]);
      f.elbows[i].rotation.x += (elbow[i] - f.elbows[i].rotation.x) * quick;
      f.legs[i].rotation.x = to(f.legs[i].rotation.x, leg[i]);
      f.knees[i].rotation.x = to(f.knees[i].rotation.x, knee[i]);
    }
    f.body.position.y = to(f.body.position.y, HIP + lift - (seat ? DROP[seat] : 0));
    f.torso.rotation.set(to(f.torso.rotation.x, lean), to(f.torso.rotation.y, twist), 0);
    f.torso.scale.y = 1 + breath * 0.004;
    f.head.rotation.set(to(f.head.rotation.x, nod - lean * 0.7), to(f.head.rotation.y, shake - twist), 0);
    f.mouth.visible = a.pose === "talk";
    f.smile.visible = !f.mouth.visible;
    f.mouth.scale.y = 0.35 + Math.abs(Math.sin(t * 9)) * 0.75;
    f.mug.visible = a.pose === "coffee";
    f.paddle.visible = a.pose === "table tennis";
    f.phone.visible = a.pose === "listen" && a.bubble?.owner === true;
    ring.current?.position.set(a.x, 0.032, a.z);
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
