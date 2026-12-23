import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { Group } from "three";
import { LOUNGE, type Rest } from "../world/plan.ts";
import { lookOf, ROLE_COLORS, type Look } from "../world/look.ts";
import type { Actor } from "../world/world.ts";
import { Ball, Box, Limb, Rod } from "./kit.tsx";

/** What someone sits on, or null when standing. */
export function seatOf(a: Actor): "chair" | "sofa" | "armchair" | "beanbag" | null {
  if (a.pose === "walk" || a.pose === "talk") return null;
  if (a.desk && Math.hypot(a.x - a.desk.sit.x, a.z - a.desk.sit.z) < 0.05) return "chair";
  const kind: Rest | undefined = LOUNGE.find((s) => Math.hypot(a.x - s.x, a.z - s.z) < 0.05)?.kind;
  return kind === "sofa" || kind === "armchair" || kind === "beanbag" ? kind : null;
}

const HIP = 0.52;
const SHOULDER = 0.88;
const DROP = { chair: 0, sofa: 0.06, armchair: 0.06, beanbag: 0.2 };

export function Person({ actor, chosen, still, onChoose, onHover }: { actor: Actor; chosen: boolean; still: boolean; onChoose(): void; onHover(over: boolean): void }) {
  const look = useMemo(() => lookOf(actor.name, actor.role), [actor.name, actor.role]);
  const shirt = ROLE_COLORS[actor.role];
  const root = useRef<Group>(null!);
  const body = useRef<Group>(null!);
  const head = useRef<Group>(null!);
  const mouth = useRef<Group>(null!);
  const arms = [useRef<Group>(null!), useRef<Group>(null!)] as const;
  const legs = [useRef<Group>(null!), useRef<Group>(null!)] as const;
  const knees = [useRef<Group>(null!), useRef<Group>(null!)] as const;
  const mug = useRef<Group>(null!);
  const paddle = useRef<Group>(null!);
  const phone = useRef<Group>(null!);
  const offset = useMemo(() => actor.name.length * 1.7 + actor.name.charCodeAt(actor.name.length - 1), [actor.name]);

  useFrame(({ clock }, delta) => {
    const a = actor;
    const t = (still ? 0 : clock.elapsedTime) + offset;
    const ease = still ? 1 : 1 - Math.exp(-delta * 12);
    root.current.position.set(a.x, 0, a.z);
    root.current.rotation.y = a.face;

    const seat = seatOf(a);
    const step = Math.sin(t * 10);
    // Angles: 0 hangs down, negative points forward.
    let arm: [number, number] = [0.05 + Math.sin(t * 1.6) * 0.03, 0.05 - Math.sin(t * 1.6) * 0.03];
    let leg: [number, number] = [0, 0];
    let knee: [number, number] = [0, 0];
    let nod = 0;
    let shake = 0;
    let lean = 0;
    let lift = Math.sin(t * 1.8) * 0.006;

    if (seat) {
      leg = [-1.5, -1.5];
      knee = [1.45, 1.45];
      if (seat === "beanbag") [leg, knee] = [[-1.75, -1.75], [0.9, 0.9]];
      if (seat !== "chair") lean = seat === "beanbag" ? -0.42 : -0.16;
      arm = [-0.55, -0.55];
      if (seat !== "chair") shake = Math.sin(t * 0.45) * 0.35;
    }
    switch (a.pose) {
      case "walk":
        arm = [step * 0.7, -step * 0.7];
        leg = [-step * 0.65, step * 0.65];
        knee = [Math.max(0, step) * 0.7, Math.max(0, -step) * 0.7];
        lift = Math.abs(Math.cos(t * 10)) * 0.035;
        break;
      case "type":
        arm = [-1.05 + Math.sin(t * 17) * 0.09, -1.05 + Math.sin(t * 17 + 2) * 0.09];
        nod = 0.12 + Math.sin(t * 0.9) * 0.05;
        break;
      case "read":
        arm = [-1.15, -0.9 + Math.sin(t * 0.7) * 0.12];
        nod = 0.28;
        shake = Math.sin(t * 1.1) * 0.16;
        break;
      case "think":
        arm = [-2.25, -0.75];
        nod = -0.08 + Math.sin(t * 0.8) * 0.05;
        shake = 0.18;
        break;
      case "talk":
        arm = [-0.75 + Math.sin(t * 5) * 0.4, -0.5 + Math.sin(t * 3.7 + 1) * 0.35];
        nod = Math.sin(t * 4) * 0.07;
        break;
      case "listen":
        nod = Math.max(0, Math.sin(t * 2.2)) * 0.14;
        if (a.bubble?.owner) arm = [arm[0], -2.45];
        break;
      case "coffee":
        arm = [arm[0], -1.35 - Math.max(0, Math.sin(t * 0.8)) * 0.75];
        break;
      case "table tennis":
        arm = [-0.3, -1.1 + Math.sin(t * 5) * 0.55];
        lift = Math.abs(Math.sin(t * 5)) * 0.03;
        break;
      case "window":
      case "board":
        arm = [0.35, 0.35];
        nod = -0.1;
        break;
      default:
        break;
    }

    const to = (from: number, goal: number) => from + (goal - from) * ease;
    // Typing and walking are quick, so they are not smoothed away.
    const quick = a.pose === "type" || a.pose === "walk" || a.pose === "talk" || a.pose === "table tennis";
    for (const i of [0, 1] as const) {
      arms[i].current.rotation.x = quick ? arms[i].current.rotation.x + (arm[i] - arms[i].current.rotation.x) * (still ? 1 : 0.5) : to(arms[i].current.rotation.x, arm[i]);
      legs[i].current.rotation.x = to(legs[i].current.rotation.x, leg[i]);
      knees[i].current.rotation.x = to(knees[i].current.rotation.x, knee[i]);
    }
    body.current.position.y = to(body.current.position.y, lift - (seat ? DROP[seat] : 0));
    body.current.rotation.x = to(body.current.rotation.x, lean);
    head.current.rotation.set(to(head.current.rotation.x, nod - lean * 0.6), to(head.current.rotation.y, shake), 0);
    mouth.current.scale.y = a.pose === "talk" ? 0.6 + Math.abs(Math.sin(t * 11)) * 1.6 : 0.5;
    mug.current.visible = a.pose === "coffee";
    paddle.current.visible = a.pose === "table tennis";
    phone.current.visible = a.pose === "listen" && a.bubble?.owner === true;
  });

  const choose = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return; // the view was turned
    e.stopPropagation();
    onChoose();
  };

  return (
    <group
      ref={root}
      onClick={choose}
      onPointerOver={(e) => (e.stopPropagation(), onHover(true))}
      onPointerOut={() => onHover(false)}
    >
      {chosen && (
        <mesh rotation-x={-Math.PI / 2} position-y={0.03}>
          <ringGeometry args={[0.36, 0.44, 40]} />
          <meshBasicMaterial color="#ffc83d" />
        </mesh>
      )}
      <group ref={body}>
        {([-1, 1] as const).map((side, i) => (
          <group key={side} ref={legs[i]} position={[side * 0.09, HIP, 0]}>
            <Limb r={0.075} h={0.3} color={look.trousers} />
            <group ref={knees[i]} position={[0, -0.26, 0]}>
              <Limb r={0.065} h={0.24} color={look.trousers} />
              <Box at={[0, -0.27, 0.035]} size={[0.12, 0.08, 0.21]} color="#f4f4ef" round={0.035} />
            </group>
          </group>
        ))}
        <Limb at={[0, 0.98, 0]} r={0.185} h={0.55} color={shirt} />
        {actor.role === "manager" && (
          <>
            <Box at={[0, 0.7, 0.18]} size={[0.13, 0.22, 0.02]} color="#ffffff" round={0.01} />
            <Box at={[0, 0.68, 0.19]} size={[0.045, 0.21, 0.02]} color="#23323a" round={0.01} />
          </>
        )}
        {([-1, 1] as const).map((side, i) => (
          <group key={side} ref={arms[i]} position={[side * 0.215, SHOULDER, 0]} rotation-z={side * 0.12}>
            <Limb r={0.058} h={0.31} color={shirt} />
            <Ball at={[0, -0.34, 0]} r={0.06} color={look.skin} />
            {side === 1 && (
              <>
                <group ref={mug} position={[0, -0.38, 0.05]} rotation-x={1.35}>
                  <Rod r={0.045} h={0.1} color="#ffffff" />
                </group>
                <group ref={paddle} position={[0, -0.46, 0]}>
                  <Rod r={0.1} h={0.02} color="#c93636" rotation-x={Math.PI / 2} />
                </group>
                <group ref={phone} position={[0, -0.36, 0.04]}>
                  <Box size={[0.05, 0.2, 0.05]} color="#23323a" />
                </group>
              </>
            )}
          </group>
        ))}
        <group ref={head} position={[0, 1.0, 0]}>
          <Head look={look} role={actor.role} mouth={mouth} />
        </group>
      </group>
    </group>
  );
}

function Head({ look, role, mouth }: { look: Look; role: Actor["role"]; mouth: React.RefObject<Group> }) {
  return (
    <>
      <Ball at={[0, 0.22, 0]} r={0.225} color={look.skin} />
      {[-1, 1].map((s) => (
        <Ball key={s} at={[s * 0.08, 0.235, 0.203]} r={0.024} color="#1d2524" />
      ))}
      <group ref={mouth} position={[0, 0.145, 0.205]}>
        <Ball r={0.018} color="#8c3d38" />
      </group>
      {look.glasses &&
        [-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.082, 0.235, 0.222]}>
            <torusGeometry args={[0.055, 0.009, 8, 24]} />
            <meshStandardMaterial color="#23323a" />
          </mesh>
        ))}
      <Hair look={look} />
      {role === "designer" && (
        <>
          <Ball at={[0.05, 0.42, -0.02]} r={0.19} color="#7d3b99" scale={[1.15, 0.42, 1.1]} />
          <Rod at={[0.05, 0.48, -0.02]} r={0.015} h={0.05} color="#7d3b99" />
        </>
      )}
      {role === "developer" && (
        <>
          {[-1, 1].map((s) => (
            <Rod key={s} at={[s * 0.235, 0.18, 0]} r={0.07} h={0.05} color="#23323a" rotation-z={Math.PI / 2} />
          ))}
          <mesh position={[0, 0.225, 0]}>
            <torusGeometry args={[0.245, 0.018, 8, 28, Math.PI]} />
            <meshStandardMaterial color="#23323a" />
          </mesh>
        </>
      )}
      {role === "tester" && <Box at={[0, 0.3, 0.05]} size={[0.47, 0.055, 0.4]} color="#4f9d3a" round={0.027} />}
    </>
  );
}

function Hair({ look: { hair, hairColor: c } }: { look: Look }) {
  const cap = <Ball at={[0, 0.265, -0.035]} r={0.235} color={c} scale={[1, 0.95, 0.96]} />;
  switch (hair) {
    case "short":
      return cap;
    case "bob":
      return (
        <>
          {cap}
          {[-1, 1].map((s) => (
            <Ball key={s} at={[s * 0.185, 0.14, -0.05]} r={0.105} color={c} scale={[0.75, 1.3, 1.2]} />
          ))}
        </>
      );
    case "long":
      return (
        <>
          {cap}
          <Ball at={[0, 0.06, -0.15]} r={0.19} color={c} scale={[1.05, 1.45, 0.55]} />
        </>
      );
    case "bun":
      return (
        <>
          {cap}
          <Ball at={[0, 0.5, -0.1]} r={0.1} color={c} />
        </>
      );
    case "curls":
      return (
        <>
          {[[0, 0.42, 0.03], [-0.13, 0.37, 0.05], [0.13, 0.37, 0.05], [-0.18, 0.27, -0.08], [0.18, 0.27, -0.08], [0, 0.4, -0.13], [-0.1, 0.24, -0.18], [0.1, 0.24, -0.18]].map(([x, y, z], i) => (
            <Ball key={i} at={[x!, y!, z!]} r={0.115} color={c} />
          ))}
        </>
      );
    case "cap":
      return (
        <>
          {cap}
          <Ball at={[0, 0.31, 0.02]} r={0.2} color={c} scale={[1.05, 0.75, 1]} />
        </>
      );
  }
}
