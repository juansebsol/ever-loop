import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { BoxGeometry, EdgesGeometry, LineBasicMaterial, LineDashedMaterial, LineSegments, MeshPhysicalMaterial, type Group } from "three";
import type { FloorInfo } from "../server/types.ts";
import type { Light } from "../world/light.ts";
import { LEVEL, ROOM } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import { fuse, LIVE } from "./fuse.ts";
import { Box, dice, drawn, once, type Vec } from "./kit.tsx";

/**
 * The building from outside. The floor that is open stands at height 0; those
 * below it stay where they are, and everything above it is lifted off like the
 * lid of a box. Whoever works on a closed floor has the light on.
 */

const PLASTER = "#e9e6df";
const INK = "#24282f";
/** Half its width and depth: just enough to go over a room and its walls. */
const [X, Z] = [ROOM.right + 0.28, ROOM.front + 0.28];
/** From the underside of a room to the slab above it. */
const [LOW, HIGH] = [-0.2, LEVEL - 0.42];
/** How high the lid goes: out of sight. */
const AWAY = 26;

/** Where the building stands: the ground is so far below the floor that is open. */
export const groundOf = (stage: Stage): number => -stage.level * LEVEL + LOW - 0.22;
/** From the ground to above the place for one more floor. */
export const heightOf = (stage: Stage): number => (Math.max(1, stage.storeys.length) + 1) * LEVEL;

export interface BuildingProps {
  stage: Stage;
  light: Light;
  /** The floor pointed at. */
  hovered: string | null;
  onHover(floor: string | null): void;
  onFloor(floor: string): void;
  onAdd(): void;
}

/** What can be seen of a floor through its windows, by day or with the light on. */
const inside = (seed: number, meters: number, lit: boolean) =>
  once(`inside ${seed} ${meters} ${lit}`, () => {
    const random = dice(seed * 31 + Math.round(meters));
    const m = 110;
    const [w, h] = [Math.round(meters * m), Math.round((HIGH - LOW) * m)];
    return drawn(w, h, (c) => {
      const wall = c.createLinearGradient(0, 0, 0, h);
      wall.addColorStop(0, lit ? "#ffd9a0" : "#596a79");
      wall.addColorStop(0.75, lit ? "#e0a566" : "#3d4a57");
      wall.addColorStop(1, lit ? "#a8713f" : "#2c3640");
      c.fillStyle = wall;
      c.fillRect(0, 0, w, h);
      const dark = (much: number) => (lit ? `rgba(74,42,20,${much})` : `rgba(20,27,35,${much})`);
      const floor = h - 0.24 * m;
      c.fillStyle = dark(0.5);
      c.fillRect(0, floor, w, h);
      for (let x = 0.5 + random() * 0.6; x < meters - 1.6; ) {
        const kind = random();
        const at = x * m;
        if (kind < 0.3) {
          // A shelf.
          const wide = 1.3 * m;
          c.fillStyle = dark(0.28);
          c.fillRect(at, floor - 1.9 * m, wide, 1.9 * m);
          for (let row = 0; row < 4; row++) {
            for (let b = 0; b < 12; b++) {
              c.fillStyle = dark(0.12 + random() * 0.5);
              if (random() < 0.8) c.fillRect(at + 5 + b * 11, floor - (0.12 + row * 0.46) * m - 34, 8, 34 - random() * 9);
            }
          }
          x += 1.5;
        } else if (kind < 0.48) {
          // A plant.
          c.fillStyle = dark(0.62);
          c.fillRect(at + 16, floor - 40, 36, 40);
          for (let i = 0; i < 15; i++) {
            c.save();
            c.translate(at + 34 + (random() - 0.5) * 46, floor - 66 - random() * 92);
            c.rotate((random() - 0.5) * 2.4);
            c.beginPath();
            c.ellipse(0, 0, 9, 25, 0, 0, Math.PI * 2);
            c.fill();
            c.restore();
          }
          x += 0.8;
        } else {
          // A desk, and with the light on somebody at it.
          c.fillStyle = dark(0.72);
          c.fillRect(at, floor - 0.74 * m, 1.5 * m, 5);
          c.fillRect(at + 8, floor - 0.74 * m, 4, 0.74 * m);
          c.fillRect(at + 1.5 * m - 12, floor - 0.74 * m, 4, 0.74 * m);
          c.fillStyle = lit ? "#dcebff" : dark(0.8);
          c.fillRect(at + 88, floor - 1.17 * m, 58, 36);
          if (lit && random() < 0.75) {
            c.fillStyle = dark(0.86);
            c.beginPath();
            c.arc(at + 48, floor - 1.24 * m, 13, 0, Math.PI * 2);
            c.roundRect(at + 29, floor - 1.08 * m, 38, 74, 17);
            c.fill();
          }
          x += 2;
        }
        x += 0.25 + random() * 0.5;
      }
      if (lit) {
        for (let x = 1.4; x < meters; x += 2.6) {
          const [lx, ly] = [x * m, 0.62 * m];
          const glow = c.createRadialGradient(lx, ly, 0, lx, ly, 130);
          glow.addColorStop(0, "rgba(255,247,226,.95)");
          glow.addColorStop(0.16, "rgba(255,232,190,.6)");
          glow.addColorStop(1, "rgba(255,220,170,0)");
          c.fillStyle = glow;
          c.fillRect(lx - 130, ly - 130, 260, 260);
          c.fillStyle = dark(0.8);
          c.fillRect(lx - 1, 0, 2, ly - 8);
        }
      } else {
        // The sky in the glass.
        c.fillStyle = "rgba(255,255,255,.05)";
        for (let x = -h; x < w; x += 190 + random() * 260) {
          const wide = 40 + random() * 110;
          c.beginPath();
          c.moveTo(x, h);
          c.lineTo(x + h * 0.9, 0);
          c.lineTo(x + h * 0.9 + wide, 0);
          c.lineTo(x + wide, h);
          c.fill();
        }
      }
    });
  });

function useGlass(seed: number, meters: number): MeshPhysicalMaterial {
  const glass = useMemo(() => new MeshPhysicalMaterial({ map: inside(seed, meters, false), emissiveMap: inside(seed, meters, true), emissive: "#ffffff", emissiveIntensity: 0, roughness: 0.16, clearcoat: 0.8, clearcoatRoughness: 0.06 }), [seed, meters]);
  useEffect(() => () => glass.dispose(), [glass]);
  return glass;
}

/** The slab a floor stands on. */
const Slab = ({ y }: { y: number }) => <Box at={[0, y + LOW - 0.22, 0]} size={[X * 2 + 0.36, 0.22, Z * 2 + 0.36]} color={PLASTER} round={0.02} />;

/** One closed floor. */
const Shell = memo(function Shell({ seed, lit }: { seed: number; lit: boolean }) {
  const all = useRef<Group>(null!);
  useLayoutEffect(() => fuse(all.current), []);
  const front = useGlass(seed, X * 2);
  const side = useGlass(seed + 7, Z * 2);
  useFrame((_, delta) => {
    for (const glass of [front, side]) glass.emissiveIntensity += ((lit ? 1 : 0) - glass.emissiveIntensity) * Math.min(1, delta * 5);
  });
  const h = HIGH - LOW;
  const y = LOW + h / 2;
  const posts = (half: number, n: number) => Array.from({ length: n + 1 }, (_, i) => -half + (i * half * 2) / n);
  return (
    <group ref={all}>
      <Box at={[0, LOW, 0]} size={[X * 2, h, Z * 2]} color={PLASTER} round={0.004} />
      <mesh position={[0, y, Z + 0.006]} material={front} userData={LIVE} receiveShadow>
        <planeGeometry args={[X * 2, h]} />
      </mesh>
      <mesh position={[X + 0.006, y, 0]} rotation-y={Math.PI / 2} material={side} userData={LIVE} receiveShadow>
        <planeGeometry args={[Z * 2, h]} />
      </mesh>
      {posts(X, 12).map((x) => (
        <Box key={x} at={[x, LOW, Z + 0.045]} size={[0.07, h, 0.09]} color={INK} finish="satin" round={0.006} />
      ))}
      {posts(Z, 8).map((z) => (
        <Box key={z} at={[X + 0.045, LOW, z]} size={[0.09, h, 0.07]} color={INK} finish="satin" round={0.006} />
      ))}
      {[LOW, HIGH - 0.09].map((at) => (
        <group key={at}>
          <Box at={[0, at, Z + 0.03]} size={[X * 2, 0.09, 0.06]} color={INK} finish="satin" round={0.006} />
          <Box at={[X + 0.03, at, 0]} size={[0.06, 0.09, Z * 2]} color={INK} finish="satin" round={0.006} />
        </group>
      ))}
    </group>
  );
});

/** The top of the house. */
function Roof({ y }: { y: number }) {
  const all = useRef<Group>(null!);
  useLayoutEffect(() => fuse(all.current), []);
  const top = LOW;
  return (
    <group position-y={y}>
      <group ref={all}>
        <Slab y={0} />
        <Box at={[0, top, 0]} size={[X * 2 - 0.1, 0.03, Z * 2 - 0.1]} color="#b9b3a7" round={0.004} />
        {([[0, Z + 0.09, X * 2 + 0.36, 0.18], [0, -Z - 0.09, X * 2 + 0.36, 0.18]] as const).map(([x, z, w, d]) => (
          <Box key={z} at={[x, top, z]} size={[w, 0.3, d]} color={PLASTER} round={0.012} />
        ))}
        {[X + 0.09, -X - 0.09].map((x) => (
          <Box key={x} at={[x, top, 0]} size={[0.18, 0.3, Z * 2]} color={PLASTER} round={0.012} />
        ))}
        {/* The way up, the air conditioning, and power from the sun. */}
        <Box at={[-X + 2.1, top, -Z + 1.5]} size={[2.6, 1.7, 1.9]} color={PLASTER} round={0.02} />
        <Box at={[-X + 2.1, top + 1.7, -Z + 1.5]} size={[2.8, 0.1, 2.1]} color={INK} finish="satin" round={0.01} />
        <Box at={[-X + 2.5, top, -Z + 2.46]} size={[0.85, 1.4, 0.04]} color={INK} finish="satin" round={0.01} />
        {[0, 1].map((i) => (
          <group key={i} position={[-X + 5.2 + i * 1.7, 0, -Z + 1.4]}>
            <Box at={[0, top + 0.12, 0]} size={[1.25, 0.72, 1]} color="#cfd0cd" finish="satin" round={0.03} />
            <Box at={[0, top + 0.84, 0]} size={[0.8, 0.05, 0.8]} color={INK} finish="satin" round={0.02} />
          </group>
        ))}
        {[0, 1, 2, 3].map((i) => (
          <group key={i} position={[X - 6.4 + i * 1.55, top + 0.32, -Z + 2.2]} rotation-x={0.42}>
            <Box at={[0, 0, 0]} size={[1.42, 0.05, 2.3]} color="#1f2c40" finish="satin" round={0.01} />
          </group>
        ))}
      </group>
    </group>
  );
}

const edges = () => once("edges", () => new EdgesGeometry(new BoxGeometry(X * 2, HIGH - LOW, Z * 2)));

/** Where one more floor would be. */
function Free({ y, dark, hovered }: { y: number; dark: boolean; hovered: boolean }) {
  const lines = useMemo(() => new LineSegments(edges()).computeLineDistances(), []);
  const [dashed, whole] = useMemo(() => {
    const color = dark ? "#dfe5f0" : "#3a4150";
    return [new LineDashedMaterial({ color, dashSize: 0.42, gapSize: 0.3, transparent: true, opacity: 0.55, depthWrite: false }), new LineBasicMaterial({ color })];
  }, [dark]);
  useEffect(() => () => (dashed.dispose(), whole.dispose()), [dashed, whole]);
  lines.material = hovered ? whole : dashed;
  return (
    <>
      <primitive object={lines} position={[0, y + (LOW + HIGH) / 2 + 0.3, 0]} raycast={() => {}} />
      <mesh position={[0, y + (LOW + HIGH) / 2 + 0.3, 0]} visible={false}>
        <boxGeometry args={[X * 2, HIGH - LOW, Z * 2]} />
      </mesh>
    </>
  );
}

export const ADD = "add a floor";

export function Building({ stage, light, hovered, onHover, onFloor, onAdd }: BuildingProps) {
  const { storeys, level } = stage;
  const house = useRef<Group>(null!);
  const lid = useRef<Group>(null!);
  const inFront = useRef(new Map<string, Group>());
  useFrame((_, delta) => {
    house.current.position.y = -stage.level * LEVEL;
    const k = stage.lid;
    lid.current.position.y = k * k * (0.35 + 0.65 * k) * AWAY;
    lid.current.visible = k < 1;
    // The floor pointed at comes out a little, like a drawer.
    for (const [id, g] of inFront.current) g.position.z += ((id === hovered && stage.going === null ? 0.7 : 0) - g.position.z) * Math.min(1, delta * 9);
  });
  const storey = (f: FloorInfo, i: number): ReactNode => (
    <group key={f.id} position-y={i * LEVEL}>
      <group ref={(g) => void (g ? inFront.current.set(f.id, g) : inFront.current.delete(f.id))} {...pointed(f.id, () => onFloor(f.id))}>
        <Shell seed={seedOf(f.id)} lit={f.atWork.length > 0} />
      </group>
    </group>
  );
  const pointed = (id: string, choose: () => void) => ({
    onClick: (e: ThreeEvent<MouseEvent>) => {
      if (e.delta > 4) return; // the view was turned
      e.stopPropagation();
      choose();
    },
    onPointerOver: (e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), onHover(id)),
    onPointerOut: () => onHover(null),
  });
  const top = storeys.length * LEVEL;
  return (
    <group ref={house}>
      {storeys.map((f, i) => (
        <group key={f.id} position-y={i * LEVEL}>
          {i <= level && <Slab y={0} />}
        </group>
      ))}
      {storeys.slice(0, level).map(storey)}
      <group ref={lid}>
        {storeys.slice(level).map((f, i) => (
          <group key={f.id}>
            {storey(f, level + i)}
            {i > 0 && <Slab y={(level + i) * LEVEL} />}
          </group>
        ))}
        <Roof y={top} />
        {stage.going === null && stage.lid === 0 && (
          <group {...pointed(ADD, onAdd)}>
            <Free y={top} dark={light.night > 0.5} hovered={hovered === ADD} />
          </group>
        )}
      </group>
    </group>
  );
}

/** Not all floors look the same from outside. */
const seedOf = (id: string) => [...id].reduce((n, ch) => (n * 7 + ch.charCodeAt(0)) % 97, 3);

/** Where the name of a floor is shown: beside the corner of the house that is furthest to the right. */
export const beside = (stage: Stage, i: number): Vec => [X + 0.2, (i - stage.level) * LEVEL + (LOW + HIGH) / 2 + (i === stage.storeys.length ? 0.3 : 0), -Z - 0.2];
