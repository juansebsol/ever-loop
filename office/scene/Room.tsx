import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { CanvasTexture, Color, Group, InstancedMesh, Matrix4, Mesh, RepeatWrapping, SRGBColorSpace } from "three";
import { ROLE_COLORS } from "../world/look.ts";
import { DESKS, DOOR, FACE, FURNITURE as F, LOUNGE, ROOM, type Desk } from "../world/plan.ts";
import type { World } from "../world/world.ts";
import { Ball, Box, paint, Rod } from "./kit.tsx";

/** Things in the room that open something. */
export type Thing = "door" | "board" | "shelf" | "ideas" | "safe" | "phone";

const WHITE = "#fbfbf7";
const INK = "#26383a";
const WOOD = "#c99a63";
const PALE_WOOD = "#e3c394";
const LEAF = "#3f8f5b";

function drawn(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The cutting mat the model of the office stands on. One small square is half a meter. */
export const Mat = memo(function Mat() {
  const texture = useMemo(() => {
    const t = drawn(1024, 1024, (c) => {
      c.fillStyle = "#23695c";
      c.fillRect(0, 0, 1024, 1024);
      for (let i = 0; i <= 10; i++) {
        const p = i * 102.4;
        c.strokeStyle = i % 10 ? "rgba(214,240,226,.13)" : "rgba(214,240,226,.42)";
        c.lineWidth = i % 10 ? 2 : 5;
        c.beginPath();
        c.moveTo(p, 0);
        c.lineTo(p, 1024);
        c.moveTo(0, p);
        c.lineTo(1024, p);
        c.stroke();
      }
    });
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(24, 24);
    return t;
  }, []);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, -0.32, 0]} receiveShadow>
      <planeGeometry args={[120, 120]} />
      <meshStandardMaterial map={texture} roughness={0.95} />
    </mesh>
  );
});

function Floor() {
  const texture = useMemo(
    () =>
      drawn(1536, 1024, (c) => {
        const tones = ["#d9b482", "#d3ac78", "#deba8a", "#d6b07d"];
        const board = 1024 / 24;
        for (let row = 0; row < 24; row++) {
          for (let k = -1; k < 5; k++) {
            const x = k * 384 + ((row * 173) % 384);
            c.fillStyle = tones[(row * 5 + k * 3 + 8) % tones.length]!;
            c.fillRect(x, row * board, 384, board);
            c.fillStyle = "rgba(110,72,30,.28)";
            c.fillRect(x, row * board, 2, board);
          }
          c.fillStyle = "rgba(110,72,30,.2)";
          c.fillRect(0, row * board, 1536, 1.6);
        }
      }),
    [],
  );
  const [w, d] = [ROOM.right - ROOM.left, ROOM.front - ROOM.back];
  return (
    <>
      <Box at={[-0.1, -0.31, -0.1]} size={[w + 0.2, 0.3, d + 0.2]} color={WHITE} round={0.02} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial map={texture} roughness={0.7} />
      </mesh>
    </>
  );
}

function Rug({ x, z, w, d, color, round = false }: { x: number; z: number; w: number; d: number; color: string; round?: boolean }) {
  return round ? <Rod at={[x, 0, z]} r={w / 2} h={0.02} color={color} sides={48} castShadow={false} /> : <Box at={[x, 0, z]} size={[w, 0.02, d]} color={color} round={0.01} castShadow={false} />;
}

/** Walls are cut like cardboard: white edges, color only inside. */
function Walls() {
  const { left, right, back, front, height } = ROOM;
  const wall = "#bcd8d2";
  const sill = 1.0;
  const top = 2.2;
  const window1 = { from: -3.3, to: -1.1 };
  const window2 = { from: 1.6, to: 3.2 };
  const doorway = { from: DOOR.z - 0.55, to: DOOR.z + 0.55 };
  const piece = (from: number, to: number, y: number, h: number) => <LeftWall key={`${from} ${y}`} from={from} to={to} y={y} h={h} color={wall} />;
  return (
    <>
      <Box at={[(left + right) / 2 - 0.1, 0, back - 0.1]} size={[right - left + 0.2, height, 0.2]} color={WHITE} round={0.01} />
      <mesh position={[0, height / 2, back + 0.004]} receiveShadow>
        <planeGeometry args={[right - left, height]} />
        <meshStandardMaterial color={wall} roughness={0.9} />
      </mesh>
      {piece(back, window1.from, 0, height)}
      {piece(window1.from, window1.to, 0, sill)}
      {piece(window1.from, window1.to, top, height - top)}
      {piece(window1.to, window2.from, 0, height)}
      {piece(window2.from, window2.to, 0, sill)}
      {piece(window2.from, window2.to, top, height - top)}
      {piece(window2.to, doorway.from, 0, height)}
      {piece(doorway.from, doorway.to, top, height - top)}
      {piece(doorway.to, front, 0, height)}
      {[window1, window2].map(({ from, to }) => (
        <group key={from}>
          <Box at={[left - 0.1, sill, (from + to) / 2]} size={[0.06, 0.05, to - from]} color={WHITE} />
          <Box at={[left - 0.1, sill, (from + to) / 2]} size={[0.06, top - sill, 0.05]} color={WHITE} />
          <Box at={[left + 0.05, sill - 0.05, (from + to) / 2]} size={[0.24, 0.05, to - from + 0.2]} color={WHITE} />
          <mesh position={[left - 0.1, (sill + top) / 2, (from + to) / 2]} rotation-y={Math.PI / 2}>
            <planeGeometry args={[to - from, top - sill]} />
            <meshStandardMaterial color="#dff3f5" transparent opacity={0.35} />
          </mesh>
        </group>
      ))}
    </>
  );
}

function LeftWall({ from, to, y, h, color }: { from: number; to: number; y: number; h: number; color: string }) {
  return (
    <>
      <Box at={[ROOM.left - 0.1, y, (from + to) / 2]} size={[0.2, h, to - from]} color={WHITE} round={0.005} />
      <mesh position={[ROOM.left + 0.004, y + h / 2, (from + to) / 2]} rotation-y={Math.PI / 2} receiveShadow>
        <planeGeometry args={[to - from, h]} />
        <meshStandardMaterial color={color} roughness={0.9} />
      </mesh>
    </>
  );
}

function Door({ world }: { world: World }) {
  const leaf = useRef<Group>(null!);
  useFrame((_, delta) => {
    let near = false;
    for (const a of world.actors.values()) near ||= Math.hypot(a.x - ROOM.left, a.z - DOOR.z) < 1.5;
    leaf.current.rotation.y += ((near ? 1.75 : 0) - leaf.current.rotation.y) * Math.min(1, delta * 7);
  });
  return (
    <group position={[ROOM.left - 0.06, 0, DOOR.z - 0.52]} ref={leaf}>
      <Box at={[0, 0, 0.52]} size={[0.07, 2.16, 1.02]} color="#ffc83d" round={0.02} />
      <Ball at={[0.07, 1.02, 0.92]} r={0.045} color={INK} />
    </group>
  );
}

function Chair({ desk, world, color }: { desk: Desk; world: World; color: string }) {
  const seat = useRef<Group>(null!);
  useFrame((_, delta) => {
    let face = desk.sit.face;
    for (const a of world.actors.values()) if (a.desk === desk && Math.hypot(a.x - desk.sit.x, a.z - desk.sit.z) < 0.05 && a.pose !== "talk") face = a.face;
    const off = Math.atan2(Math.sin(face - seat.current.rotation.y), Math.cos(face - seat.current.rotation.y));
    seat.current.rotation.y += off * Math.min(1, delta * 14);
  });
  return (
    <group position={[desk.sit.x, 0, desk.sit.z]}>
      <Rod r={0.22} top={0.05} h={0.08} color={INK} />
      <Rod r={0.035} h={0.38} color={INK} />
      <group ref={seat} rotation-y={desk.sit.face}>
        <Box at={[0, 0.36, 0]} size={[0.44, 0.08, 0.42]} color={color} round={0.04} />
        <Box at={[0, 0.5, -0.24]} size={[0.4, 0.42, 0.07]} color={color} round={0.035} />
      </group>
    </group>
  );
}

/** The back of a screen is dark; its front glows while someone works there. */
function Screen({ at, w = 0.62, h = 0.38, on, turn = 0 }: { at: [number, number, number]; w?: number; h?: number; on: boolean; turn?: number }) {
  return (
    <group position={at} rotation-y={turn}>
      <Rod r={0.09} h={0.02} color={INK} />
      <Rod r={0.02} h={0.2} color={INK} />
      <Box at={[0, 0.13, 0]} size={[w, h, 0.035]} color={INK} round={0.015} />
      <mesh position={[0, 0.13 + h / 2, -0.02]} rotation-y={Math.PI} material={on ? paint("#dff6f0", 0.55) : paint("#33494b")}>
        <planeGeometry args={[w - 0.05, h - 0.05]} />
      </mesh>
      {on &&
        [0.42, 0.3, 0.36, 0.22, 0.32].map((len, i) => (
          <mesh key={i} position={[w / 2 - 0.06 - (len * w) / 2, 0.13 + h - 0.08 - i * 0.055, -0.024]} rotation-y={Math.PI} material={paint(["#2f9e86", "#ee8a1d", "#3c7be0", "#2f9e86", "#a457c4"][i]!)}>
            <planeGeometry args={[len * w, 0.022]} />
          </mesh>
        ))}
    </group>
  );
}

function Workplace({ desk, world, on }: { desk: Desk; world: World; on: boolean }) {
  const { role } = desk;
  const color = ROLE_COLORS[role];
  const top = role === "manager" ? WOOD : WHITE;
  return (
    <>
      <Chair desk={desk} world={world} color={color} />
      {/* Built as seen by whoever sits there: they look towards +z. */}
      <group position={[desk.x, 0, desk.z]} rotation-y={desk.face}>
        <Box at={[0, 0.68, 0]} size={[role === "manager" ? 1.7 : 1.5, 0.05, 0.74]} color={top} round={0.02} />
        {role === "manager" ? (
          <Box at={[0, 0.02, 0.3]} size={[1.6, 0.66, 0.05]} color={WOOD} round={0.01} />
        ) : (
          [-0.68, 0.68].flatMap((x) => [-0.3, 0.3].map((z) => <Rod key={`${x} ${z}`} at={[x, 0, z]} r={0.028} h={0.69} color={INK} sides={10} />))
        )}
        {role === "manager" && (
          <>
            <Screen at={[0.42, 0.73, 0.12]} w={0.56} on={on} turn={0.25} />
            <Box at={[-0.1, 0.73, -0.08]} size={[0.3, 0.03, 0.22]} color="#ffffff" round={0.01} />
            <Box at={[-0.08, 0.76, -0.06]} size={[0.28, 0.02, 0.2]} color="#f6e3b0" round={0.01} rotation-y={0.2} />
          </>
        )}
        {role === "researcher" && (
          <>
            <Screen at={[-0.32, 0.73, 0.14]} w={0.5} h={0.34} on={on} turn={-0.2} />
            {["#3c7be0", "#d5405f", "#f0b73f", "#4f9d3a"].map((c, i) => (
              <Box key={c} at={[0.45, 0.73 + i * 0.05, 0.12]} size={[0.3 - i * 0.02, 0.05, 0.22]} color={c} round={0.01} rotation-y={i * 0.22 - 0.3} />
            ))}
            <Box at={[0.12, 0.73, -0.12]} size={[0.22, 0.012, 0.3]} color="#ffffff" round={0.005} rotation-y={0.15} />
          </>
        )}
        {role === "developer" && (
          <>
            <Screen at={[-0.34, 0.73, 0.14]} on={on} turn={-0.16} />
            <Screen at={[0.34, 0.73, 0.14]} on={on} turn={0.16} />
            <Box at={[0, 0.73, -0.16]} size={[0.44, 0.025, 0.15]} color={INK} round={0.01} />
            <Rod at={[0.6, 0.73, -0.14]} r={0.045} h={0.1} color="#ee8a1d" />
          </>
        )}
        {role === "designer" && (
          <>
            <Box at={[0, 0.74, 0.02]} size={[0.86, 0.03, 0.54]} color="#f7f1fa" round={0.01} rotation-x={-0.32} />
            <Box at={[-0.18, 0.82, 0.03]} size={[0.26, 0.012, 0.18]} color="#a457c4" round={0.005} rotation-x={-0.32} />
            <Box at={[0.18, 0.82, 0.03]} size={[0.26, 0.012, 0.18]} color="#ffc83d" round={0.005} rotation-x={-0.32} />
            <Rod at={[0.6, 0.73, 0.2]} r={0.05} h={0.12} color={INK} />
            {["#d5405f", "#3c7be0", "#f0b73f"].map((c, i) => (
              <Rod key={c} at={[0.58 + i * 0.02, 0.8, 0.19 + i * 0.01]} r={0.009} h={0.16} color={c} rotation-z={0.15 - i * 0.16} sides={8} />
            ))}
          </>
        )}
        {role === "tester" && (
          <>
            <Screen at={[-0.4, 0.73, 0.12]} w={0.48} h={0.32} on={on} turn={-0.2} />
            {[0.02, 0.2].map((x) => (
              <Box key={x} at={[x, 0.73, -0.02]} size={[0.11, 0.015, 0.21]} color={INK} round={0.007} />
            ))}
            <Box at={[0.5, 0.73, 0.02]} size={[0.24, 0.015, 0.33]} color={INK} round={0.007} />
            <Box at={[0.5, 0.74, 0.02]} size={[0.2, 0.01, 0.28]} color={on ? "#9fe08a" : "#4a5f60"} round={0.004} />
          </>
        )}
      </group>
    </>
  );
}

function Books() {
  const ref = useRef<InstancedMesh>(null!);
  const books = useMemo(() => {
    const colors = ["#3c7be0", "#d5405f", "#f0b73f", "#4f9d3a", "#a457c4", "#ee8a1d", "#fbfbf7", "#2f6f8f"];
    const list: Array<{ x: number; y: number; w: number; h: number; color: string }> = [];
    let n = 11;
    const random = () => (n = (n * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (const y of [0.1, 0.68, 1.26]) {
      for (let x = -3.3; x < 3.25; ) {
        const w = 0.045 + random() * 0.05;
        // Room for something else now and then.
        if (random() < 0.045) x += 0.25 + random() * 0.3;
        if (x + w > 3.3) break;
        if (Math.abs(((x + 3.35) % 1.675) - 0.02) > 0.06) list.push({ x: x + w / 2, y, w: w - 0.008, h: 0.3 + random() * 0.16, color: colors[Math.floor(random() * colors.length)]! });
        x += w;
      }
    }
    return list;
  }, []);
  useLayoutEffect(() => {
    const m = new Matrix4();
    books.forEach((b, i) => {
      m.makeScale(b.w, b.h, 0.24).setPosition(b.x, b.y + b.h / 2, 0.03);
      ref.current.setMatrixAt(i, m);
      ref.current.setColorAt(i, new Color(b.color));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [books]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, books.length]} castShadow receiveShadow>
      <boxGeometry />
      <meshStandardMaterial roughness={0.85} />
    </instancedMesh>
  );
}

function Shelf() {
  return (
    <group position={[F.shelf.x, 0, F.shelf.z]}>
      <Box at={[0, 0, -0.16]} size={[6.8, 1.9, 0.04]} color={PALE_WOOD} round={0.005} />
      {[0.04, 0.62, 1.2, 1.84].map((y) => (
        <Box key={y} at={[0, y, 0]} size={[6.8, 0.06, 0.36]} color={WOOD} round={0.01} />
      ))}
      {[-3.37, -1.675, 0, 1.675, 3.37].map((x) => (
        <Box key={x} at={[x, 0, 0]} size={[0.06, 1.88, 0.36]} color={WOOD} round={0.01} />
      ))}
      <Books />
      <Plant at={[-2.6, 1.9, 0]} size={0.55} />
      <Rod at={[1.2, 1.9, 0]} r={0.12} h={0.02} color={INK} />
      <Ball at={[1.2, 2.08, 0]} r={0.15} color="#3c7be0" />
    </group>
  );
}

function Plant({ at, size = 1 }: { at: [number, number, number]; size?: number }) {
  return (
    <group position={at} scale={size}>
      <Rod r={0.17} top={0.23} h={0.36} color={WHITE} />
      {[[0, 0.95, 0, 0], [0.16, 0.8, 0.1, 0.5], [-0.17, 0.82, 0.06, -0.5], [0.04, 0.78, -0.17, 0.2], [-0.06, 0.72, 0.2, -0.15]].map(([x, y, z, lean], i) => (
        <Ball key={i} at={[x!, y!, z!]} r={0.2} color={i % 2 ? "#5aa973" : LEAF} scale={[0.62, 1.75, 0.3]} rotation={[z! * 1.4, i * 1.2, lean!]} />
      ))}
    </group>
  );
}

function Lounge() {
  const sofa = "#2f6f8f";
  return (
    <>
      <Rug x={-4.6} z={2.6} w={4.6} d={4.6} color="#f0b73f" round />
      <Rug x={-4.6} z={2.6} w={3.9} d={3.9} color="#f6cd73" round />
      <group position={[F.sofa.x, 0, F.sofa.z]}>
        <Box at={[0, 0.08, 0.05]} size={[2.9, 0.32, 0.8]} color={sofa} round={0.08} />
        <Box at={[0, 0.3, -0.3]} size={[2.9, 0.55, 0.22]} color={sofa} round={0.09} />
        {[-1.38, 1.38].map((x) => (
          <Box key={x} at={[x, 0.2, 0.05]} size={[0.2, 0.42, 0.8]} color={sofa} round={0.08} />
        ))}
        <Box at={[-1.1, 0.42, -0.12]} size={[0.34, 0.32, 0.12]} color="#ffc83d" round={0.06} rotation={[-0.3, 0.3, 0]} />
      </group>
      <group position={[F.coffeeTable.x, 0, F.coffeeTable.z]}>
        <Box at={[0, 0.3, 0]} size={[1.3, 0.05, 0.7]} color={WOOD} round={0.02} />
        {[-0.55, 0.55].flatMap((x) => [-0.25, 0.25].map((z) => <Rod key={`${x}${z}`} at={[x, 0, z]} r={0.025} h={0.3} color={INK} sides={8} />))}
        <Box at={[0.25, 0.35, 0.05]} size={[0.3, 0.02, 0.22]} color="#d5405f" round={0.005} rotation-y={0.4} />
        <Rod at={[-0.3, 0.35, -0.05]} r={0.13} top={0.17} h={0.07} color={WHITE} />
        <Ball at={[-0.33, 0.44, -0.05]} r={0.055} color="#d5405f" />
        <Ball at={[-0.25, 0.44, -0.01]} r={0.055} color="#4f9d3a" />
      </group>
      <group position={[F.armchair.x, 0, F.armchair.z]} rotation-y={FACE.right}>
        <Box at={[0, 0.08, 0.05]} size={[0.86, 0.32, 0.76]} color="#d5405f" round={0.08} />
        <Box at={[0, 0.3, -0.27]} size={[0.86, 0.58, 0.2]} color="#d5405f" round={0.09} />
        {[-0.38, 0.38].map((x) => (
          <Box key={x} at={[x, 0.2, 0.05]} size={[0.16, 0.38, 0.76]} color="#d5405f" round={0.07} />
        ))}
      </group>
      {LOUNGE.filter((s) => s.kind === "beanbag").map((s, i) => (
        <group key={s.x} position={[s.x - Math.sin(s.face) * 0.08, 0, s.z - Math.cos(s.face) * 0.08]} rotation-y={s.face}>
          <Ball at={[0, 0.16, 0]} r={0.45} color={i ? "#4f9d3a" : "#a457c4"} scale={[1, 0.5, 1]} />
          <Ball at={[0, 0.32, -0.24]} r={0.32} color={i ? "#4f9d3a" : "#a457c4"} scale={[1.05, 0.95, 0.6]} />
        </group>
      ))}
      <group position={[F.counter.x, 0, F.counter.z]}>
        <Box size={[0.6, 0.86, 2.2]} color={WHITE} round={0.02} />
        <Box at={[0, 0.86, 0]} size={[0.66, 0.05, 2.28]} color={WOOD} round={0.02} />
        <Box at={[-0.08, 0.91, -0.45]} size={[0.32, 0.42, 0.36]} color="#d5405f" round={0.05} />
        <Box at={[0.1, 0.93, -0.45]} size={[0.14, 0.03, 0.26]} color={INK} round={0.01} />
        {[0.1, 0.28, 0.46].map((z) => (
          <Rod key={z} at={[0.02, 0.91, z]} r={0.05} h={0.1} color={z === 0.28 ? "#3c7be0" : "#ffffff"} />
        ))}
        <Plant at={[-0.05, 0.91, 0.9]} size={0.4} />
      </group>
    </>
  );
}

/** Two people with nothing to do play a game. */
function TableTennis({ world }: { world: World }) {
  const ball = useRef<Mesh>(null!);
  useFrame(({ clock }) => {
    const players = [...world.actors.values()].filter((a) => a.pose === "table tennis");
    ball.current.visible = players.length === 2 && !world.still;
    const t = clock.elapsedTime * 1.25;
    const there = t % 2 < 1;
    const p = t % 1;
    ball.current.position.set((there ? -1 : 1) * (1.15 - 2.3 * p), 0.8 + Math.abs(Math.sin(p * Math.PI * 1.5)) * 0.34, Math.sin(Math.floor(t) * 2.3) * 0.3 * p + Math.sin((Math.floor(t) - 1) * 2.3) * 0.3 * (1 - p));
  });
  return (
    <group position={[F.tennis.x, 0, F.tennis.z]}>
      <Box at={[0, 0.7, 0]} size={[2.1, 0.05, 1.15]} color="#2c62a8" round={0.01} />
      <Box at={[0, 0.752, 0]} size={[2.06, 0.002, 0.025]} color="#ffffff" round={0} castShadow={false} />
      <Box at={[0, 0.75, 0]} size={[0.02, 0.14, 1.25]} color="#ffffff" round={0.005} />
      {[-0.85, 0.85].flatMap((x) => [-0.45, 0.45].map((z) => <Rod key={`${x}${z}`} at={[x, 0, z]} r={0.03} h={0.7} color={INK} sides={8} />))}
      <Ball ref={ball} r={0.035} color="#ffffff" />
    </group>
  );
}

function WhiteBoard({ text, font }: { text: string; font: string }) {
  const texture = useMemo(
    () =>
      drawn(1024, 512, (c) => {
        c.fillStyle = "#ffffff";
        c.fillRect(0, 0, 1024, 512);
        c.fillStyle = "#1f3f73";
        const size = text.length > 90 ? 58 : 72;
        c.font = `600 ${size}px ${font}`;
        c.textBaseline = "top";
        const lines: string[] = [];
        for (const word of (text || "Nothing planned yet").split(" ")) {
          const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
          if (!lines.length || c.measureText(longer).width > 900) lines.push(word);
          else lines[lines.length - 1] = longer;
        }
        lines.slice(0, 5).forEach((l, i) => c.fillText(l, 62, 52 + i * size * 1.22));
        c.strokeStyle = "#d5405f";
        c.lineWidth = 9;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(62, 460);
        c.bezierCurveTo(200, 440, 320, 480, 470, 456);
        c.stroke();
      }),
    [text, font],
  );
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[-2.3, 0.78, ROOM.back]}>
      <Box at={[0, 0, 0.04]} size={[3.0, 1.52, 0.06]} color="#d9e2df" round={0.02} />
      <mesh position={[0, 0.76, 0.075]}>
        <planeGeometry args={[2.86, 1.4]} />
        <meshStandardMaterial map={texture} roughness={0.4} />
      </mesh>
      <Box at={[0, -0.02, 0.1]} size={[1.1, 0.04, 0.12]} color="#d9e2df" round={0.01} />
      {["#d5405f", "#3c7be0", "#4f9d3a"].map((c, i) => (
        <Rod key={c} at={[-0.3 + i * 0.2, 0.02, 0.1]} r={0.018} h={0.14} color={c} rotation-z={Math.PI / 2} sides={8} />
      ))}
    </group>
  );
}

function PinBoard() {
  const notes = ["#ffc83d", "#9fd8ea", "#f7b3c2", "#bfe3a5", "#ffc83d", "#d9bdea", "#9fd8ea"];
  return (
    <group position={[ROOM.left + 0.04, 0.95, -4.45]} rotation-y={FACE.right}>
      <Box size={[1.5, 1.05, 0.05]} color={WOOD} round={0.01} />
      <Box at={[0, 0.05, 0.02]} size={[1.4, 0.95, 0.03]} color="#d8a871" round={0.005} />
      {notes.map((c, i) => (
        <Box key={i} at={[-0.5 + (i % 4) * 0.33, i < 4 ? 0.56 : 0.18, 0.045]} size={[0.24, 0.24, 0.012]} color={c} round={0.004} rotation-z={((i * 37) % 11) / 40 - 0.12} />
      ))}
    </group>
  );
}

function Safe() {
  return (
    <group position={[F.safe.x, 0, F.safe.z]}>
      <Box size={[0.58, 0.66, 0.52]} color="#3e5a63" round={0.04} />
      <Box at={[0, 0.06, 0.25]} size={[0.46, 0.54, 0.04]} color="#56757f" round={0.02} />
      <Rod at={[0, 0.28, 0.29]} r={0.09} h={0.04} color="#ffc83d" rotation-x={Math.PI / 2} />
      <Plant at={[0, 0.66, 0]} size={0.35} />
    </group>
  );
}

function Phone() {
  return (
    <group position={[-6.86, 0.73, -3.42]} rotation-y={0.35}>
      <Box size={[0.24, 0.07, 0.24]} color="#ffc83d" round={0.02} />
      <Box at={[0, 0.07, -0.07]} size={[0.28, 0.05, 0.07]} color={INK} round={0.02} />
    </group>
  );
}

const Fixed = memo(function Fixed({ world }: { world: World }) {
  return (
    <>
      <Floor />
      <Walls />
      <Rug x={-6.2} z={-3.6} w={3.3} d={2.8} color="#dc8a9a" />
      <Rug x={2.4} z={0.05} w={3.9} d={3.3} color="#f3bd7f" />
      <Rug x={7.1} z={0.35} w={2.9} d={4.3} color="#cfa6e0" />
      <Rug x={5.75} z={3.6} w={4.3} d={2.2} color="#a5cf96" />
      <Rug x={4.55} z={-3.4} w={7.6} d={2.3} color="#9dbfee" />
      <Lounge />
      <TableTennis world={world} />
      <Plant at={[F.plantBack.x, 0, F.plantBack.z]} size={1.25} />
      <Plant at={[F.plantRight.x, 0, F.plantRight.z]} size={1.3} />
      <Plant at={[F.plantFront.x, 0, F.plantFront.z]} size={1.1} />
    </>
  );
});

export function Room({ world, busy, board, font, onThing, onHover }: { world: World; busy: ReadonlySet<string>; board: string; font: string; onThing(thing: Thing): void; onHover(thing: Thing | null): void }) {
  const thing = (name: Thing, children: ReactNode) => (
    <group
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 4) return; // the view was turned
        e.stopPropagation();
        onThing(name);
      }}
      onPointerOver={(e) => (e.stopPropagation(), onHover(name))}
      onPointerOut={() => onHover(null)}
    >
      {children}
    </group>
  );
  return (
    <>
      <Fixed world={world} />
      {DESKS.map((d) => (
        <Workplace key={d.id} desk={d} world={world} on={busy.has(d.id)} />
      ))}
      {thing("door", <Door world={world} />)}
      {thing("board", <WhiteBoard text={board} font={font} />)}
      {thing("shelf", <Shelf />)}
      {thing("ideas", <PinBoard />)}
      {thing("safe", <Safe />)}
      {thing("phone", <Phone />)}
    </>
  );
}

/** Where the name of a thing is shown. */
export const THING_AT: Record<Thing, [number, number, number]> = {
  door: [ROOM.left, 2.3, DOOR.z],
  board: [-2.3, 2.4, ROOM.back],
  shelf: [F.shelf.x, 2.3, F.shelf.z],
  ideas: [ROOM.left, 2.1, -4.45],
  safe: [F.safe.x, 1.2, F.safe.z],
  phone: [-6.86, 1.1, -3.42],
};
