import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Euler, Group, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, PlaneGeometry, Quaternion, Vector3 } from "three";
import type { Kind } from "../server/types.ts";
import { colorOf } from "../world/look.ts";
import { DOOR, FACE, FURNITURE as F, LOUNGE, ROOM, TABLE, type Desk, type Plan, type Rug as Under } from "../world/plan.ts";
import type { World } from "../world/world.ts";
import { background, drawDesktop, painted, partsIn } from "./desktop.ts";
import { fuse, LIVE } from "./fuse.ts";
import { Ball, Box, dice, drawn, Many, once, paint, Rod, Shell, Turned, Wire, type Vec } from "./kit.tsx";

/** Things in the room that open something. */
export type Thing = "door" | "board" | "shelf" | "ideas" | "safe" | "phone";

const PLASTER = "#e9e6df";
const INK = "#24282f";
const OAK = "#c6a883";
const WALNUT = "#7b5a41";
const STEEL = "#b8bcc2";
const BRASS = "#c39a57";
const PAPER = "#f3f0ea";
const WOOL = "#cfc8bc";
const PETROL = "#2d4a52";
const COGNAC = "#96582f";
const LAMP = "#ffcf98";

const tint = (color: string, base: string, much: number) => `#${new Color(base).lerp(new Color(color), much).getHexString()}`;

// ---------------------------------------------------------------------------
// Floor and walls

const planks = () =>
  once("planks", () => {
    const random = dice(17);
    return drawn(3072, 2048, (c) => {
      const rows = 60;
      const h = 2048 / rows;
      for (let row = 0; row < rows; row++) {
        for (let x = -random() * 460; x < 3072; ) {
          const w = 330 + random() * 260;
          const shade = random();
          c.fillStyle = `rgb(${183 + shade * 17},${163 + shade * 17},${139 + shade * 17})`;
          c.fillRect(x, row * h, w, h);
          c.save();
          c.beginPath();
          c.rect(x, row * h, w, h);
          c.clip();
          for (let i = 0; i < 15; i++) {
            const y = (row + random()) * h;
            c.strokeStyle = `rgba(${random() < 0.65 ? "112,86,62" : "240,228,210"},${0.05 + random() * 0.1})`;
            c.lineWidth = 0.6 + random() * 1.8;
            c.beginPath();
            c.moveTo(x, y);
            c.bezierCurveTo(x + w * 0.3, y + (random() - 0.5) * 9, x + w * 0.7, y + (random() - 0.5) * 9, x + w, y + (random() - 0.5) * 5);
            c.stroke();
          }
          c.restore();
          c.fillStyle = "rgba(70,54,40,.32)";
          c.fillRect(x, row * h, 1.6, h);
          x += w;
        }
        c.fillStyle = "rgba(70,54,40,.28)";
        c.fillRect(0, row * h, 3072, 1.5);
      }
    });
  });

function Floor() {
  const [w, d] = [ROOM.right - ROOM.left, ROOM.front - ROOM.back];
  return (
    <>
      <Box at={[-0.1, -0.2, -0.1]} size={[w + 0.2, 0.19, d + 0.2]} color={INK} finish="satin" round={0.01} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshPhysicalMaterial map={planks()} roughness={0.5} clearcoat={0.12} clearcoatRoughness={0.4} />
      </mesh>
    </>
  );
}

/** Quiet wool, with a trace of the color of whoever works there. */
function Rug({ x, z, w, d, of }: Under) {
  return <Box at={[x, 0, z]} size={[w, 0.007, d]} color={of ? tint(colorOf(of), WOOL, 0.24) : WOOL} finish="cloth" round={0} castShadow={false} />;
}

/** The number of the floor, painted on the wall above the coffee bar. */
function Level({ level, name, font }: { level: number; name: string; font: string }) {
  const paint = useMemo(() => {
    const map = drawn(1024, 640, (c) => {
      c.fillStyle = INK;
      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      c.font = `760 470px ${font}`;
      c.letterSpacing = "-18px";
      c.fillText(String(level), 503, 410);
      c.letterSpacing = "-1px";
      let size = 84;
      do c.font = `560 ${size}px ${font}`;
      while (c.measureText(name).width > 980 && (size -= 4) > 40);
      c.fillText(name, 512, 540, 1000);
    });
    return new MeshBasicMaterial({ map, transparent: true, opacity: 0.86, depthWrite: false, toneMapped: true, polygonOffset: true, polygonOffsetFactor: -2 });
  }, [level, name, font]);
  useEffect(() => () => (paint.map?.dispose(), paint.dispose()), [paint]);
  return (
    <mesh position={[ROOM.left + 0.004, 1.86, -0.06]} rotation-y={Math.PI / 2} material={paint} userData={LIVE}>
      <planeGeometry args={[2.0, 1.25]} />
    </mesh>
  );
}

/** The walls are cut open like in an architect's drawing: dark where the cut goes through. */
function Walls() {
  const { left, right, back, front, height } = ROOM;
  const sill = 0.42;
  const top = 2.36;
  const windows = [{ from: -3.5, to: -1.4 }, { from: 1.35, to: 3.6 }] as const;
  const doorway = { from: DOOR.z - 0.55, to: DOOR.z + 0.55 };
  const glass = useMemo(() => new MeshPhysicalMaterial({ color: "#cfe0ea", transparent: true, opacity: 0.16, roughness: 0.05, depthWrite: false }), []);
  const piece = (from: number, to: number, y: number, h: number) => <Box key={`${from} ${y}`} at={[left - 0.1, y, (from + to) / 2]} size={[0.2, h, to - from]} color={PLASTER} round={0.002} />;
  return (
    <>
      <Box at={[0, 0, back - 0.1]} size={[right - left, height, 0.2]} color={PLASTER} round={0.002} />
      <Box at={[-0.1, height, back - 0.1]} size={[right - left + 0.2, 0.012, 0.2]} color={INK} round={0.002} />
      <Box at={[left - 0.1, height, (back + front) / 2]} size={[0.2, 0.012, front - back]} color={INK} round={0.002} />
      <Box at={[right + 0.006, 0, back - 0.1]} size={[0.012, height, 0.2]} color={INK} round={0.002} />
      <Box at={[left - 0.1, 0, front + 0.006]} size={[0.2, height, 0.012]} color={INK} round={0.002} />
      {piece(back - 0.2, windows[0].from, 0, height)}
      {piece(windows[0].to, windows[1].from, 0, height)}
      {piece(windows[1].to, doorway.from, 0, height)}
      {piece(doorway.from, doorway.to, 2.2, height - 2.2)}
      {piece(doorway.to, front, 0, height)}
      {windows.map(({ from, to }) => {
        const [middle, wide] = [(from + to) / 2, to - from];
        return (
          <group key={from}>
            {piece(from, to, 0, sill)}
            {piece(from, to, top, height - top)}
            <group position={[left - 0.1, sill, middle]}>
              {[0, top - sill - 0.045].map((y) => (
                <Box key={y} at={[0, y, 0]} size={[0.07, 0.045, wide]} color={INK} finish="satin" round={0.004} />
              ))}
              {[-0.5, -1 / 6, 1 / 6, 0.5].map((k) => (
                <Box key={k} at={[0, 0, k * (wide - 0.04)]} size={[0.07, top - sill, 0.04]} color={INK} finish="satin" round={0.004} />
              ))}
              <mesh position={[0, (top - sill) / 2, 0]} rotation-y={Math.PI / 2} material={glass}>
                <planeGeometry args={[wide, top - sill]} />
              </mesh>
              <Box at={[0.13, -0.03, 0]} size={[0.16, 0.03, wide + 0.06]} color={OAK} finish="wood" round={0.006} />
            </group>
          </group>
        );
      })}
      {/* A thin line where walls meet the floor. */}
      <Box at={[0, 0, back + 0.008]} size={[right - left, 0.07, 0.016]} color={PAPER} finish="satin" round={0.003} />
      <Slats />
    </>
  );
}

/** Oak slats behind the manager. Painted: real ones this thin make patterns from afar. */
const slats = () =>
  once("slats", () => {
    const random = dice(23);
    const texture = drawn(2080, 1024, (c) => {
      c.fillStyle = "#2f241c";
      c.fillRect(0, 0, 2080, 1024);
      for (let x = 0; x < 2080; x += 40) {
        const shade = random() * 16;
        const [r, g, b] = [186 + shade, 156 + shade, 119 + shade];
        const round = c.createLinearGradient(x + 6, 0, x + 34, 0);
        round.addColorStop(0, `rgb(${r * 0.72},${g * 0.7},${b * 0.68})`);
        round.addColorStop(0.25, `rgb(${r},${g},${b})`);
        round.addColorStop(0.8, `rgb(${r * 0.94},${g * 0.93},${b * 0.92})`);
        round.addColorStop(1, `rgb(${r * 0.6},${g * 0.58},${b * 0.56})`);
        c.fillStyle = round;
        c.fillRect(x + 6, 0, 28, 1024);
        for (let i = 0; i < 7; i++) {
          c.fillStyle = `rgba(104,76,50,${0.05 + random() * 0.09})`;
          c.fillRect(x + 7 + random() * 25, 0, 0.8 + random() * 1.4, 1024);
        }
      }
    });
    return new MeshPhysicalMaterial({ map: texture, roughness: 0.6 });
  });

function Slats() {
  return (
    <>
      <Box at={[-6.3, 0.07, ROOM.back]} size={[3.44, 2.42, 0.06]} color="#4a392c" finish="satin" round={0.004} />
      <mesh position={[-6.3, 1.28, ROOM.back + 0.061]} material={slats()} receiveShadow>
        <planeGeometry args={[3.42, 2.4]} />
      </mesh>
    </>
  );
}

function Door({ world }: { world: World }) {
  const leaf = useRef<Group>(null!);
  useFrame((_, delta) => {
    let near = false;
    for (const a of world.actors.values()) near ||= Math.hypot(a.x - ROOM.left, a.z - DOOR.z) < 1.5;
    leaf.current.rotation.y += ((near ? 1.75 : 0) - leaf.current.rotation.y) * Math.min(1, delta * 5);
  });
  return (
    <group position={[ROOM.left - 0.06, 0, DOOR.z - 0.54]} ref={leaf} userData={LIVE}>
      <Box at={[0, 0.01, 0.54]} size={[0.055, 2.17, 1.06]} color={OAK} finish="wood" round={0.006} />
      <Box at={[0.055, 0.86, 0.96]} size={[0.02, 0.44, 0.022]} color={INK} finish="metal" round={0.008} />
    </group>
  );
}

// ---------------------------------------------------------------------------
// Workplaces

function Chair({ desk, world }: { desk: Desk; world: World }) {
  const seat = useRef<Group>(null!);
  const color = tint(colorOf(desk), "#34373e", 0.16);
  useFrame((_, delta) => {
    let face = desk.sit.face;
    for (const a of world.actors.values()) if (a.desk === desk && Math.hypot(a.x - desk.sit.x, a.z - desk.sit.z) < 0.05 && a.pose !== "talk") face = a.face;
    const off = Math.atan2(Math.sin(face - seat.current.rotation.y), Math.cos(face - seat.current.rotation.y));
    seat.current.rotation.y += off * Math.min(1, delta * 14);
  });
  return (
    <group position={[desk.sit.x, 0, desk.sit.z]}>
      {[0, Math.PI / 2].map((turn) => (
        <Box key={turn} at={[0, 0.02, 0]} size={[0.56, 0.026, 0.045]} color={STEEL} finish="metal" round={0.012} rotation-y={turn + 0.5} />
      ))}
      <Rod r={0.022} h={0.4} color={STEEL} finish="metal" />
      <group ref={seat} rotation-y={desk.sit.face} userData={LIVE}>
        <Box at={[0, 0.39, 0.01]} size={[0.46, 0.075, 0.45]} color={color} finish="cloth" round={0.036} />
        <Shell at={[0, 0.5, 0.05]} r={0.29} thick={0.05} h={0.3} reach={2.2} color={color} finish="cloth" rotation-x={0.1} />
        <Box at={[0, 0.4, -0.23]} size={[0.05, 0.16, 0.022]} color={INK} finish="satin" round={0.01} />
      </group>
    </group>
  );
}

/** The program someone works with, by job. Lines and blocks: nobody can read it from here. */
const program = ({ role, color: own }: Pick<Kind, "role" | "color">) =>
  once(`program ${role ?? own}`, () => {
    const random = dice((role ?? own ?? "").length * 7);
    const color = colorOf({ role, color: own });
    return painted(512, 320, (c) => {
      const dark = role === "developer" || role === "tester";
      c.fillStyle = dark ? "#171c26" : "#eef1f4";
      c.fillRect(0, 0, 512, 320);
      const line = (x: number, y: number, w: number, h: number, fill: string) => ((c.fillStyle = fill), c.beginPath(), c.roundRect(x, y, w, h, h / 2), c.fill());
      if (role === "developer") {
        c.fillStyle = "#10141c";
        c.fillRect(0, 0, 112, 320);
        for (let i = 0; i < 9; i++) line(16, 24 + i * 24, 40 + random() * 44, 6, "#49566c");
        for (let i = 0, deep = 0; i < 14; i++) {
          deep = Math.max(0, Math.min(4, deep + Math.floor(random() * 3) - 1));
          let x = 136 + deep * 18;
          for (const tone of ["#e0a45c", "#8fb3e8", "#c4ccd8"].slice(0, 1 + Math.floor(random() * 3))) {
            const w = 24 + random() * 74;
            line(x, 22 + i * 20, w, 7, tone);
            x += w + 10;
          }
        }
      } else if (role === "tester") {
        for (let i = 0; i < 9; i++) {
          line(28, 26 + i * 31, 14, 14, i === 5 ? "#e0635a" : "#5fc088");
          line(58, 29 + i * 31, 120 + random() * 220, 8, "#aab4c4");
        }
      } else if (role === "designer") {
        line(24, 24, 200, 16, "#22262e");
        for (const [x, y, w, h, fill] of [[24, 60, 288, 232, "#d9cfe6"], [330, 60, 158, 108, color], [330, 184, 158, 108, "#efd9b4"]] as const) ((c.fillStyle = fill), c.beginPath(), c.roundRect(x, y, w, h, 10), c.fill());
      } else if (!role) {
        c.fillStyle = color;
        c.fillRect(0, 0, 512, 54);
        line(24, 21, 150, 12, "#ffffff");
        for (let i = 0; i < 6; i++) line(24, 82 + i * 38, 210 + random() * 60, 9, i % 3 ? "#a3abb7" : "#3a4049");
        for (const y of [82, 196]) ((c.fillStyle = y > 100 ? "#dfe3e8" : tint(color, "#ffffff", 0.35)), c.beginPath(), c.roundRect(330, y, 158, 100, 10), c.fill());
      } else {
        line(40, 34, 210, 15, "#22262e");
        for (let i = 0; i < 10; i++) line(40, 76 + i * 22, i % 5 === 4 ? 120 : 260 + random() * 150, 7, "#9aa3af");
        if (role === "manager") for (let i = 0; i < 6; i++) line(330 + i * 26, 250 - i * 22, 14, 30 + i * 22, color);
      }
    });
  });

/** How many dots a monitor has from left to right. */
const DOTS = 800;

/** Their desktop with the program on it. */
const onScreen = (of: Pick<Kind, "role" | "color">) =>
  once(`screen ${of.role ?? of.color}`, () => {
    const image = program(of);
    const show = (photo: HTMLImageElement | null) => (c: CanvasRenderingContext2D) => drawDesktop(c, photo, { image, parts: [{ x: 0, y: 0, w: image.width, h: image.height }] });
    const material = new MeshBasicMaterial({ map: drawn(DOTS, DOTS * 0.6, show(null)) });
    void background().then((photo) => {
      show(photo)((material.map!.image as HTMLCanvasElement).getContext("2d")!);
      material.map!.needsUpdate = true;
    });
    return material;
  });

const LOOKS_UP = 0.06;

/** A computer on a desk: whose it is, and the last picture they looked at. */
export interface Computer {
  name: string;
  picture: string | null;
}

/** For the screens of one desk. */
const OnDesk = createContext<{ picture: string | null; click?(): void; point?(at: boolean): void }>({ picture: null });

/** What they looked at, in windows on their desktop. */
function usePicture(src: string | null, shape: number): MeshBasicMaterial | null {
  const [shown, setShown] = useState<MeshBasicMaterial | null>(null);
  useEffect(() => {
    if (!src) return setShown(null);
    let current = true;
    const image = new Image();
    image.src = src;
    Promise.all([background(), image.decode()]).then(
      ([photo]) => {
        if (current) setShown(new MeshBasicMaterial({ map: drawn(DOTS, Math.round(DOTS / shape), (c) => drawDesktop(c, photo, { image, parts: partsIn(image) })) }));
      },
      () => {}, // the last one stays
    );
    return () => void (current = false);
  }, [src, shape]);
  useEffect(() => () => (shown?.map?.dispose(), shown?.dispose()), [shown]);
  return shown;
}

function Screen({ at, w = 0.62, on, of, turn = 0, second }: { at: Vec; w?: number; on: boolean; of: Kind; turn?: number; /** Beside the main one: it never shows the picture. */ second?: boolean }) {
  const h = w * 0.6;
  const { picture, click, point } = useContext(OnDesk);
  const real = usePicture(second ? null : picture, (w - 0.028) / (h - 0.028));
  return (
    <group
      position={at}
      rotation-y={turn}
      onClick={
        click &&
        ((e: ThreeEvent<MouseEvent>) => {
          if (e.delta > 4) return; // the view was turned
          e.stopPropagation();
          click();
        })
      }
      onPointerOver={point && ((e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), point(true)))}
      onPointerOut={point && (() => point(false))}
    >
      {/* Unseen, and a little larger, so that it is easy to hit. */}
      <mesh position={[0, 0.1 + h / 2, 0]} visible={false}>
        <boxGeometry args={[w + 0.16, h + 0.26, 0.2]} />
      </mesh>
      <Box at={[0, 0, 0.05]} size={[0.2, 0.01, 0.16]} color={STEEL} finish="metal" round={0.004} />
      <Box at={[0, 0, 0.06]} size={[0.07, 0.22, 0.012]} color={STEEL} finish="metal" round={0.005} />
      <group position={[0, 0.12, 0]} rotation-x={LOOKS_UP}>
        <Box size={[w, h, 0.018]} color={STEEL} finish="metal" round={0.008} />
        <mesh position={[0, h / 2, -0.0098]} rotation-y={Math.PI} material={paint("#0d0f13", "gloss")}>
          <planeGeometry args={[w - 0.004, h - 0.004]} />
        </mesh>
        {(on || real) && (
          <mesh position={[0, h / 2, -0.0106]} rotation-y={Math.PI} material={real ?? onScreen(of)} userData={LIVE}>
            <planeGeometry args={[w - 0.028, h - 0.028]} />
          </mesh>
        )}
      </group>
    </group>
  );
}

/** A soft pool of light. */
const pool = () =>
  once("pool", () => {
    const map = drawn(256, 256, (c) => {
      const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
      g.addColorStop(0, "rgba(255,206,150,.85)");
      g.addColorStop(0.45, "rgba(255,190,125,.3)");
      g.addColorStop(1, "rgba(255,180,110,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    });
    return new MeshBasicMaterial({ map, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  });

/** On while someone works at the desk. */
function DeskLamp({ at, side, on }: { at: Vec; side: 1 | -1; on: boolean }) {
  return (
    <group position={at}>
      <Rod r={0.075} h={0.014} color={INK} finish="satin" />
      <Wire through={[[0, 0.01, 0], [0, 0.26, 0.01], [-side * 0.06, 0.4, 0], [-side * 0.24, 0.43, -0.02]]} r={0.006} color={INK} finish="satin" />
      <group position={[-side * 0.25, 0.375, -0.02]} rotation-z={side * 0.12}>
        <Turned line={[[0.082, 0], [0.076, 0.03], [0.052, 0.062], [0.02, 0.078], [0.001, 0.08]]} color={INK} finish="satin" />
        <mesh position-y={0.006} rotation-x={Math.PI / 2} material={on ? paint(LAMP, "matte", 5) : paint(PAPER)} userData={LIVE}>
          <circleGeometry args={[0.072, 28]} />
        </mesh>
      </group>
      {on && (
        <mesh position={[-side * 0.27, 0.004, -0.03]} rotation-x={-Math.PI / 2} material={pool()} userData={LIVE}>
          <planeGeometry args={[0.95, 0.6]} />
        </mesh>
      )}
    </group>
  );
}

const Keyboard = ({ x = 0 }: { x?: number }) => (
  <>
    <Box at={[x, 0.75, -0.2]} size={[0.32, 0.012, 0.11]} color={PAPER} finish="satin" round={0.005} />
    <Ball at={[x + 0.25, 0.758, -0.2]} r={0.024} color={PAPER} finish="gloss" scale={[0.9, 0.5, 1.5]} />
  </>
);

const Mug = ({ at, color }: { at: Vec; color: string }) => <Rod at={at} r={0.032} top={0.038} h={0.085} color={color} finish="gloss" />;

function Workplace({ desk, world, on }: { desk: Desk; world: World; on: boolean }) {
  const { role } = desk;
  const color = colorOf(desk);
  const boss = role === "manager";
  const wide = boss ? 1.8 : 1.5;
  return (
    <>
      <Chair desk={desk} world={world} />
      {/* Built as seen by whoever sits there: they look towards +z. */}
      <group position={[desk.x, 0, desk.z]} rotation-y={desk.face}>
        <Box at={[0, 0.715, 0]} size={[wide, 0.032, 0.74]} color={boss ? WALNUT : role === "designer" ? PAPER : OAK} finish={role === "designer" ? "satin" : "wood"} round={0.01} />
        {[-1, 1].map((s) => (
          <group key={s} position={[s * (wide / 2 - 0.12), 0, 0]}>
            {[-0.3, 0.3].map((z) => (
              <Box key={z} at={[0, 0, z]} size={[0.026, 0.715, 0.026]} color={INK} finish="satin" round={0.004} />
            ))}
            <Box at={[0, 0.689, 0]} size={[0.026, 0.026, 0.62]} color={INK} finish="satin" round={0.004} />
          </group>
        ))}
        {boss && <Box at={[0, 0.36, 0.33]} size={[1.52, 0.355, 0.02]} color={WALNUT} finish="wood" round={0.004} />}
        <DeskLamp at={[boss ? -0.72 : role === "tester" ? 0.62 : -0.62, 0.747, 0.2]} side={role === "tester" ? 1 : -1} on={on} />
        {boss && (
          <>
            <Screen at={[0.26, 0.747, 0.14]} w={0.6} on={on} of={desk} turn={0.12} />
            <Keyboard x={0.16} />
            <Box at={[-0.34, 0.747, -0.14]} size={[0.21, 0.018, 0.29]} color={INK} finish="leather" round={0.006} rotation-y={0.12} />
            <Mug at={[0.74, 0.747, -0.05]} color={PAPER} />
          </>
        )}
        {role === "researcher" && (
          <>
            <Screen at={[0.02, 0.747, 0.16]} w={0.52} on={on} of={desk} />
            <Keyboard />
            {(["#4a5a6a", "#b58a4a", "#e4ddd0", "#8a4a42"] as const).map((c, i) => (
              <Box key={c} at={[0.54, 0.747 + i * 0.032, 0.14]} size={[0.24 - i * 0.012, 0.032, 0.17]} color={c} finish="cloth" round={0.004} rotation-y={i * 0.16 - 0.22} />
            ))}
            <Box at={[-0.36, 0.747, -0.14]} size={[0.21, 0.004, 0.29]} color={PAPER} round={0.001} rotation-y={-0.14} />
            <Box at={[-0.33, 0.751, -0.12]} size={[0.21, 0.004, 0.29]} color="#ffffff" round={0.001} rotation-y={0.08} />
          </>
        )}
        {role === "developer" && (
          <>
            <Screen at={[-0.18, 0.747, 0.15]} w={0.6} on={on} of={desk} turn={-0.1} />
            <Screen at={[0.42, 0.747, 0.1]} w={0.44} on={on} of={desk} turn={0.34} second />
            <Keyboard x={-0.08} />
            <Mug at={[0.62, 0.747, -0.18]} color="#5b6b74" />
          </>
        )}
        {role === "designer" && (
          <>
            <Screen at={[-0.12, 0.747, 0.18]} w={0.66} on={on} of={desk} />
            <Box at={[-0.08, 0.75, -0.17]} size={[0.38, 0.01, 0.26]} color={INK} finish="gloss" round={0.004} />
            {([["#d9b06a", 0], ["#7f9c8c", 1], ["#b8705a", 2], ["#5f6f92", 3]] as const).map(([c, i]) => (
              <Box key={c} at={[0.44 + (i % 2) * 0.13, 0.747, -0.05 - Math.floor(i / 2) * 0.16]} size={[0.1, 0.006, 0.13]} color={c} round={0.002} rotation-y={0.05 * i - 0.06} />
            ))}
            <Rod at={[0.6, 0.747, 0.2]} r={0.035} h={0.1} color={INK} finish="satin" />
            {[0.16, -0.1, 0.02].map((lean, i) => (
              <Rod key={lean} at={[0.6 + lean * 0.12, 0.8, 0.2 + (i - 1) * 0.012]} r={0.005} h={0.15} color={[color, BRASS, PAPER][i]!} finish="satin" rotation-z={-lean} sides={8} />
            ))}
          </>
        )}
        {role === "tester" && (
          <>
            <Screen at={[-0.14, 0.747, 0.16]} w={0.54} on={on} of={desk} turn={-0.06} />
            <Keyboard x={-0.12} />
            {[0.3, 0.41].map((x, i) => (
              <group key={x} position={[x, 0.747, -0.1]} rotation-y={0.08 - i * 0.1}>
                <Box size={[0.076, 0.009, 0.155]} color={INK} finish="gloss" round={0.004} />
                {on && (
                  <mesh position-y={0.0096} rotation-x={-Math.PI / 2} material={onScreen({ role: "designer", color: null })}>
                    <planeGeometry args={[0.068, 0.146]} />
                  </mesh>
                )}
              </group>
            ))}
            <Box at={[-0.58, 0.747, -0.06]} size={[0.18, 0.009, 0.25]} color={STEEL} finish="metal" round={0.004} />
          </>
        )}
        {!role && (
          <>
            <Screen at={[-0.06, 0.747, 0.16]} w={0.58} on={on} of={desk} turn={-0.04} />
            <Keyboard x={-0.08} />
            {/* Not everybody has the same things on the desk. */}
            {desk.agent.length % 2 ? (
              <>
                <Box at={[0.5, 0.747, -0.08]} size={[0.2, 0.016, 0.27]} color={color} finish="cloth" round={0.005} rotation-y={-0.14} />
                <Rod at={[0.52, 0.768, -0.1]} r={0.005} h={0.15} color={INK} finish="satin" rotation={[Math.PI / 2, 0, 0.5]} sides={8} />
                <Mug at={[0.56, 0.747, 0.2]} color={PAPER} />
              </>
            ) : (
              <>
                <Fern at={[0.56, 0.747, 0.16]} size={0.9} seed={desk.agent.length} />
                <Mug at={[0.42, 0.747, -0.16]} color={color} />
                <Box at={[-0.52, 0.747, -0.12]} size={[0.21, 0.006, 0.29]} color={PAPER} round={0.001} rotation-y={0.16} />
              </>
            )}
          </>
        )}
      </group>
    </>
  );
}

// ---------------------------------------------------------------------------
// Plants

/** One leaf, from its stalk at the origin upwards. It bends towards +z. */
const leaf = (slim: number): BufferGeometry =>
  once(`leaf ${slim}`, () => {
    const g = new PlaneGeometry(1, 1, 6, 10);
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const t = p.getY(i) + 0.5;
      const wide = Math.pow(Math.sin(Math.PI * Math.min(0.985, Math.pow(t, 0.82) + 0.012)), 0.78) * slim;
      const x = p.getX(i) * wide;
      p.setXYZ(i, x, t * (1 - t * 0.14), t * t * 0.34 + Math.abs(x) * 0.42);
    }
    g.computeVertexNormals();
    return g;
  });

function leaves(count: number, seed: number, place: (i: number, random: () => number) => { at: Vector3; around: number; down: number; long: number }, greens: readonly string[]): Array<{ m: Matrix4; color: string }> {
  const random = dice(seed);
  return Array.from({ length: count }, (_, i) => {
    const { at, around, down, long } = place(i, random);
    const turn = new Quaternion().setFromEuler(new Euler(down, around, 0, "YXZ"));
    return { m: new Matrix4().compose(at, turn, new Vector3(long, long, long)), color: greens[Math.floor(random() * greens.length)]! };
  });
}

const GREENS = ["#3f6b4a", "#355c41", "#4c7a54", "#5a8659"];
const OLIVES = ["#71856a", "#5f7558", "#87977a", "#667d63"];

const Pot = ({ r, h, color }: { r: number; h: number; color: string }) => <Turned line={[[0.001, 0], [r * 0.72, 0.002], [r * 0.82, h * 0.2], [r, h * 0.8], [r, h], [r * 0.9, h], [r * 0.88, h * 0.9], [0.001, h * 0.89]]} color={color} finish="matte" />;

/** Big leaves on a stem. */
function Fig({ at, tall = 1.7, seed = 3 }: { at: Vec; tall?: number; seed?: number }) {
  const things = useMemo(
    () =>
      leaves(30, seed, (i, random) => {
        const k = i / 30;
        const around = i * 2.4 + random() * 0.5;
        return { at: new Vector3(Math.sin(around) * 0.03, 0.62 + k * (tall - 0.78), Math.cos(around) * 0.03), around, down: 1.25 - k * 0.95 + random() * 0.2, long: 0.4 - k * 0.13 + random() * 0.05 };
      }, GREENS),
    [seed, tall],
  );
  return (
    <group position={at}>
      <Pot r={0.24} h={0.4} color="#d6d0c5" />
      <Rod at={[0, 0.34, 0]} r={0.018} top={0.01} h={tall - 0.5} color="#6b5442" />
      <Many geometry={leaf(0.62)} things={things} finish="satin" sides />
    </group>
  );
}

/** A small tree with a light crown. */
function Olive({ at, seed = 8 }: { at: Vec; seed?: number }) {
  const things = useMemo(
    () =>
      leaves(420, seed, (_, random) => {
        const around = random() * Math.PI * 2;
        const up = Math.acos(1 - random() * 1.8);
        const r = 0.24 + random() * 0.3;
        return { at: new Vector3(Math.sin(up) * Math.sin(around) * r, 1.48 + Math.cos(up) * r * 1.06, Math.sin(up) * Math.cos(around) * r), around: around + random() - 0.5, down: up * 0.8 + random() * 0.7, long: 0.13 + random() * 0.07 };
      }, OLIVES),
    [seed],
  );
  return (
    <group position={at}>
      <Pot r={0.27} h={0.46} color="#5b5f63" />
      <Wire through={[[0, 0.36, 0], [0.03, 0.75, 0.02], [-0.02, 1.1, 0], [0.02, 1.55, 0.01]]} r={0.022} color="#7d6a55" />
      <Wire through={[[-0.01, 1.05, 0], [0.12, 1.3, 0.05], [0.22, 1.55, 0.08]]} r={0.011} color="#7d6a55" />
      <Wire through={[[-0.01, 1.0, 0], [-0.14, 1.28, -0.04], [-0.2, 1.52, -0.1]]} r={0.011} color="#7d6a55" />
      <Many geometry={leaf(0.34)} things={things} finish="satin" sides />
    </group>
  );
}

/** For shelves and tables. */
function Fern({ at, size = 1, seed = 4 }: { at: Vec; size?: number; seed?: number }) {
  const things = useMemo(() => leaves(34, seed, (i, random) => ({ at: new Vector3(0, 0.15, 0), around: i * 2.4, down: 0.35 + random() * 1.2, long: 0.2 + random() * 0.12 }), GREENS), [seed]);
  return (
    <group position={at} scale={size}>
      <Pot r={0.09} h={0.17} color={PAPER} />
      <Many geometry={leaf(0.3)} things={things} finish="satin" sides />
    </group>
  );
}

// ---------------------------------------------------------------------------
// The shelf, the lounge and the rest

const SPINES = ["#e6dfd2", "#c8bda9", "#2f3a44", "#5b6b74", "#a86a45", "#d9c3a0", "#7f8b7c", "#8a4038", "#efe9dd", "#404046", "#b99a5b"];
const LEVELS = [0.09, 0.55, 1.01, 1.47];

function Books() {
  const things = useMemo(() => {
    const random = dice(23);
    const list: Array<{ m: Matrix4; color: string }> = [];
    for (const [level, y] of LEVELS.entries()) {
      for (let bay = 0; bay < 4; bay++) {
        const from = -3.32 + bay * 1.675;
        // Books in one part of each bay, and air in the rest.
        const full = 0.55 + random() * 0.75;
        const start = random() < 0.5 ? from : from + 1.56 - full;
        for (let x = start; x < start + full; ) {
          const w = 0.024 + random() * 0.034;
          const h = 0.23 + random() * 0.12;
          const d = 0.2 + random() * 0.05;
          const color = SPINES[Math.floor(random() * random() * 1.3 * SPINES.length) % SPINES.length]!;
          if (!(level === 1 && bay === 2)) list.push({ m: new Matrix4().makeScale(w - 0.003, h, d).setPosition(x + w / 2, y + h / 2, 0.02), color });
          x += w;
        }
      }
    }
    return list;
  }, []);
  return <Many geometry={once("book", () => new BoxGeometry(1, 1, 1))} things={things} finish="matte" />;
}

function Shelf() {
  return (
    <group position={[F.shelf.x, 0, F.shelf.z]}>
      {[0.05, 0.51, 0.97, 1.43, 1.89].map((y) => (
        <Box key={y} at={[0, y, 0]} size={[6.8, 0.036, 0.36]} color={OAK} finish="wood" round={0.004} />
      ))}
      {[-3.38, -1.69, 0, 1.69, 3.38].map((x) => (
        <Box key={x} at={[x, 0, 0]} size={[0.022, 1.92, 0.34]} color={INK} finish="satin" round={0.003} />
      ))}
      {/* Light under the boards. */}
      {[0.505, 0.965, 1.425, 1.885].map((y) => (
        <Box key={y} at={[0, y, -0.14]} size={[6.7, 0.005, 0.012]} color={LAMP} glow={2.6} round={0} castShadow={false} />
      ))}
      <Books />
      <Turned at={[0.55, 0.546, 0]} line={[[0.001, 0], [0.05, 0], [0.09, 0.09], [0.05, 0.2], [0.03, 0.25], [0.042, 0.28]]} color="#a86a45" finish="matte" />
      <Ball at={[1.05, 0.66, 0]} r={0.11} color={INK} finish="gloss" />
      <Box at={[-2.55, 1.926, 0.02]} size={[0.34, 0.03, 0.24]} color="#e6dfd2" round={0.003} />
      <Box at={[-2.54, 1.956, 0.02]} size={[0.3, 0.03, 0.22]} color="#2f3a44" round={0.003} rotation-y={0.1} />
      <Fern at={[-1.3, 1.926, 0.02]} size={1.25} />
      <Turned at={[1.9, 1.926, 0]} line={[[0.001, 0], [0.06, 0], [0.1, 0.12], [0.085, 0.26], [0.035, 0.36], [0.04, 0.4]]} color={PETROL} finish="gloss" />
      <Turned at={[2.2, 1.926, 0.03]} line={[[0.001, 0], [0.05, 0], [0.075, 0.06], [0.06, 0.13], [0.066, 0.15]]} color="#d6d0c5" finish="matte" />
    </group>
  );
}

function Lounge() {
  const flutes = useMemo(() => Array.from({ length: 44 }, (_, i) => ({ m: new Matrix4().setPosition(0.29, 0.43, -1.08 + i * 0.0502) })), []);
  return (
    <>
      <Rod at={[-4.6, 0, 2.55]} r={2.25} h={0.02} color="#d8d1c4" finish="cloth" sides={96} castShadow={false} />
      <Rod at={[-4.6, 0.004, 2.55]} r={1.98} h={0.02} color="#c4bbab" finish="cloth" sides={96} castShadow={false} />
      <group position={[F.sofa.x, 0, F.sofa.z]}>
        {[-1.25, 1.25].flatMap((x) => [-0.26, 0.32].map((z) => <Rod key={`${x} ${z}`} at={[x, 0, z]} r={0.014} h={0.12} color={INK} finish="satin" sides={12} />))}
        <Box at={[0, 0.11, 0.03]} size={[2.84, 0.13, 0.8]} color={PETROL} finish="cloth" round={0.04} />
        {[-0.86, 0, 0.86].map((x) => (
          <group key={x}>
            <Box at={[x, 0.22, 0.09]} size={[0.845, 0.2, 0.68]} color={PETROL} finish="cloth" round={0.07} />
            <Box at={[x, 0.36, -0.27]} size={[0.82, 0.4, 0.2]} color={PETROL} finish="cloth" round={0.085} rotation-x={-0.14} />
          </group>
        ))}
        {[-1.37, 1.37].map((x) => (
          <Box key={x} at={[x, 0.14, 0.03]} size={[0.13, 0.42, 0.8]} color={PETROL} finish="cloth" round={0.055} />
        ))}
        <Box at={[1.12, 0.43, -0.1]} size={[0.38, 0.36, 0.12]} color="#c98f52" finish="cloth" round={0.06} rotation={[-0.32, -0.3, 0.04]} />
        <Box at={[-1.16, 0.43, -0.11]} size={[0.36, 0.34, 0.12]} color="#d8d1c4" finish="cloth" round={0.06} rotation={[-0.3, 0.26, -0.05]} />
      </group>
      <ArcLamp />
      <group position={[F.coffeeTable.x, 0, F.coffeeTable.z]}>
        <Rod at={[0, 0.3, 0]} r={0.5} h={0.034} color={WALNUT} finish="wood" sides={64} scale={[1.26, 1, 0.72]} />
        {[[-0.36, 0], [0.32, 0.18], [0.32, -0.18]].map(([x, z]) => (
          <Rod key={`${x} ${z}`} at={[x!, 0, z!]} r={0.02} top={0.026} h={0.3} color={WALNUT} finish="wood" sides={16} />
        ))}
        <Box at={[0.26, 0.334, 0.03]} size={[0.3, 0.026, 0.22]} color="#e6dfd2" round={0.003} rotation-y={0.35} />
        <Box at={[0.27, 0.36, 0.03]} size={[0.25, 0.022, 0.19]} color="#8a4038" round={0.003} rotation-y={0.2} />
        <Turned at={[-0.26, 0.334, -0.02]} line={[[0.001, 0.008], [0.05, 0], [0.12, 0.035], [0.155, 0.075], [0.148, 0.078], [0.11, 0.045], [0.001, 0.022]]} color={INK} finish="satin" />
      </group>
      {/* The leather chair. */}
      <group position={[F.armchair.x, 0, F.armchair.z]} rotation-y={FACE.right}>
        {[-0.28, 0.28].flatMap((x) => [-0.24, 0.26].map((z) => <Rod key={`${x} ${z}`} at={[x, 0, z]} r={0.011} top={0.017} h={0.2} color={WALNUT} finish="wood" sides={12} />))}
        <Box at={[0, 0.19, 0.03]} size={[0.68, 0.17, 0.66]} color={COGNAC} finish="leather" round={0.07} />
        <Shell at={[0, 0.2, 0.04]} r={0.44} thick={0.11} h={0.46} reach={3.5} color={COGNAC} finish="leather" />
      </group>
      {LOUNGE.filter((s) => s.kind === "beanbag").map((s, i) => (
        <group key={s.x} position={[s.x - Math.sin(s.face) * 0.05, 0, s.z - Math.cos(s.face) * 0.05]} rotation-y={s.face}>
          <Turned line={[[0.001, 0], [0.34, 0.01], [0.44, 0.1], [0.42, 0.22], [0.28, 0.27], [0.001, 0.26]]} color={i ? "#a99c88" : "#7f8b7c"} finish="cloth" />
          <Shell at={[0, 0.1, 0.03]} r={0.47} thick={0.17} h={0.4} reach={2.3} color={i ? "#a99c88" : "#7f8b7c"} finish="cloth" />
        </group>
      ))}
      <group position={[F.counter.x, 0, F.counter.z]}>
        <Box at={[0, 0.05, 0]} size={[0.56, 0.8, 2.2]} color="#5b4433" finish="wood" round={0.004} />
        <Many geometry={once("flute", () => new CylinderGeometry(0.023, 0.023, 0.8, 12))} color={OAK} finish="wood" things={flutes} />
        <Box at={[0.02, 0.85, 0]} size={[0.68, 0.04, 2.28]} color="#dedbd4" finish="gloss" round={0.006} />
        {/* The espresso machine. */}
        <group position={[-0.06, 0.89, -0.5]}>
          <Box at={[-0.02, 0.06, 0]} size={[0.32, 0.3, 0.46]} color={STEEL} finish="metal" round={0.03} />
          <Box at={[0.1, 0, 0]} size={[0.36, 0.045, 0.44]} color={INK} finish="satin" round={0.01} />
          <Rod at={[0.19, 0.17, -0.09]} r={0.03} h={0.05} color={INK} finish="satin" />
          <Rod at={[0.19, 0.17, 0.09]} r={0.03} h={0.05} color={INK} finish="satin" />
          {[-0.12, 0, 0.12].map((z) => (
            <Mug key={z} at={[-0.02, 0.36, z]} color={PAPER} />
          ))}
        </group>
        {[0.14, 0.26, 0.38].map((z, i) => (
          <Mug key={z} at={[0.05 + (i % 2) * 0.09, 0.89, z]} color={i === 1 ? PETROL : PAPER} />
        ))}
        <Fern at={[-0.06, 0.89, 0.86]} size={1.1} seed={12} />
      </group>
    </>
  );
}

function ArcLamp() {
  const { x, z } = F.lamp;
  return (
    <group position={[x, 0, z]}>
      <Rod r={0.17} h={0.05} color="#dedbd4" finish="gloss" sides={48} />
      <Wire through={[[0, 0.03, 0], [0, 1.25, 0], [0.22, 1.95, 0.22], [0.85, 2.24, 0.85], [1.42, 2.04, 1.42]]} r={0.012} color={BRASS} finish="metal" />
      <group position={[1.46, 1.83, 1.46]}>
        <Turned line={[[0.21, 0], [0.205, 0.06], [0.16, 0.15], [0.08, 0.2], [0.001, 0.212]]} color={BRASS} finish="metal" />
        <Ball at={[0, 0.05, 0]} r={0.08} color={LAMP} glow={4} castShadow={false} />
      </group>
    </group>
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
  const green = "#2f4c46";
  return (
    <group position={[F.tennis.x, 0, F.tennis.z]}>
      <Box at={[0, 0.72, 0]} size={[2.1, 0.03, 1.15]} color={green} finish="satin" round={0.004} />
      <Box at={[0, 0.7505, 0]} size={[2.1, 0.0015, 0.012]} color={PAPER} round={0} castShadow={false} />
      {[-0.565, 0.565].map((z) => (
        <Box key={z} at={[0, 0.7505, z]} size={[2.1, 0.0015, 0.016]} color={PAPER} round={0} castShadow={false} />
      ))}
      <Box at={[0, 0.75, 0]} size={[0.006, 0.13, 1.26]} color={PAPER} round={0.002} />
      {[-0.66, 0.66].map((x) => (
        <group key={x} position={[x, 0, 0]}>
          {[-0.4, 0.4].map((z) => (
            <Box key={z} at={[0, 0, z]} size={[0.05, 0.72, 0.05]} color={OAK} finish="wood" round={0.008} />
          ))}
          <Box at={[0, 0.62, 0]} size={[0.04, 0.05, 0.8]} color={OAK} finish="wood" round={0.008} />
        </group>
      ))}
      <Ball ref={ball} r={0.022} color="#ffffff" userData={LIVE} />
    </group>
  );
}

function WhiteBoard({ text, font }: { text: string; font: string }) {
  const texture = useMemo(
    () =>
      drawn(1536, 768, (c) => {
        c.fillStyle = "#f6f6f4";
        c.fillRect(0, 0, 1536, 768);
        c.fillStyle = "#23272e";
        const size = text.length > 90 ? 84 : 104;
        c.font = `600 ${size}px ${font}`;
        c.letterSpacing = "-2px";
        c.textBaseline = "top";
        const lines: string[] = [];
        for (const word of (text || "Nothing planned yet").split(" ")) {
          const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
          if (!lines.length || c.measureText(longer).width > 1330) lines.push(word);
          else lines[lines.length - 1] = longer;
        }
        lines.slice(0, 6).forEach((l, i) => c.fillText(l, 92, 88 + i * size * 1.16));
      }),
    [text, font],
  );
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <group position={[-2.3, 0.82, ROOM.back]}>
      <Box at={[0, 0, 0.03]} size={[2.96, 1.48, 0.03]} color={STEEL} finish="metal" round={0.008} />
      <mesh position={[0, 0.74, 0.0465]} receiveShadow>
        <planeGeometry args={[2.92, 1.44]} />
        <meshPhysicalMaterial map={texture} roughness={0.25} clearcoat={0.5} clearcoatRoughness={0.1} />
      </mesh>
      <Box at={[0, -0.05, 0.07]} size={[0.9, 0.018, 0.08]} color={STEEL} finish="metal" round={0.005} />
      {[INK, "#b8465e", PETROL].map((c, i) => (
        <Rod key={c} at={[-0.24 + i * 0.17, -0.09, 0.08]} r={0.011} h={0.13} color={c} finish="satin" rotation-z={Math.PI / 2} sides={12} />
      ))}
    </group>
  );
}

function PinBoard() {
  const notes: ReadonlyArray<readonly [number, number, number, number, string]> = [[-0.5, 0.5, 0.26, 0.34, PAPER], [-0.18, 0.56, 0.24, 0.24, "#e2bd74"], [0.16, 0.48, 0.3, 0.38, "#dfe5e6"], [0.52, 0.58, 0.22, 0.22, "#c98f7c"], [-0.46, 0.14, 0.3, 0.24, "#9fb1a4"], [-0.06, 0.12, 0.24, 0.3, PAPER], [0.42, 0.14, 0.34, 0.3, "#e6dfd2"]];
  return (
    <group position={[ROOM.left, 0.98, -4.55]} rotation-y={FACE.right}>
      <Box at={[0, 0, 0.018]} size={[1.52, 1.06, 0.036]} color={OAK} finish="wood" round={0.004} />
      <Box at={[0, 0.03, 0.032]} size={[1.46, 1.0, 0.02]} color="#8f8a80" finish="cloth" round={0.003} />
      {notes.map(([x, y, w, h, c], i) => (
        <Box key={i} at={[x, y, 0.046]} size={[w, h, 0.004]} color={c} round={0.001} rotation-z={((i * 37) % 11) / 90 - 0.05} />
      ))}
    </group>
  );
}

function Safe() {
  return (
    <group position={[F.safe.x, 0, F.safe.z]}>
      <Box at={[0, 0.03, 0]} size={[0.54, 0.62, 0.5]} color="#33404a" finish="satin" round={0.02} />
      <Box at={[0, 0.07, 0.244]} size={[0.46, 0.54, 0.02]} color="#3c4b56" finish="satin" round={0.012} />
      <Rod at={[0.06, 0.32, 0.262]} r={0.062} h={0.024} color={BRASS} finish="metal" rotation-x={Math.PI / 2} />
      <Box at={[-0.13, 0.27, 0.262]} size={[0.018, 0.13, 0.022]} color={BRASS} finish="metal" round={0.006} />
      <Fern at={[0.04, 0.65, 0]} size={1.2} seed={6} />
    </group>
  );
}

/** For calls with several people. */
function Phone() {
  return (
    <group position={[-6.52, 0.747, -3.62]}>
      <Turned line={[[0.001, 0], [0.085, 0], [0.092, 0.014], [0.07, 0.034], [0.001, 0.04]]} color={INK} finish="satin" />
      <mesh position-y={0.036} rotation-x={-Math.PI / 2} material={paint(LAMP, "matte", 3)}>
        <ringGeometry args={[0.03, 0.036, 36]} />
      </mesh>
    </group>
  );
}

/** For everybody together, where nobody has a desk of their own. */
function Table() {
  return (
    <group position={[TABLE.x, 0, TABLE.z]}>
      <Rod at={[0, 0.7, 0]} r={0.55} h={0.036} color={WALNUT} finish="wood" sides={72} scale={[2.6, 1, 1]} />
      {[-0.8, 0.8].map((x) => (
        <Turned key={x} at={[x, 0, 0]} line={[[0.001, 0], [0.26, 0.004], [0.24, 0.03], [0.07, 0.1], [0.055, 0.4], [0.08, 0.7]]} color={INK} finish="satin" />
      ))}
      {[-1, 1].flatMap((side) =>
        [-0.8, 0, 0.8].map((x) => (
          <group key={`${side} ${x}`} position={[x, 0, side * 0.7]}>
            <Rod r={0.15} h={0.02} color={INK} finish="satin" />
            <Rod r={0.018} h={0.42} color={STEEL} finish="metal" />
            <Rod at={[0, 0.42, 0]} r={0.19} h={0.055} color={side > 0 ? "#8f8a80" : "#a99c88"} finish="cloth" />
          </group>
        )),
      )}
      <Box at={[-0.62, 0.737, 0.1]} size={[0.42, 0.004, 0.3]} color={PAPER} round={0.001} rotation-y={0.12} />
      <Box at={[-0.5, 0.741, -0.02]} size={[0.3, 0.004, 0.21]} color="#ffffff" round={0.001} rotation-y={-0.22} />
      <Turned at={[0.2, 0.737, 0]} line={[[0.001, 0.008], [0.06, 0], [0.13, 0.05], [0.17, 0.1], [0.162, 0.103], [0.12, 0.06], [0.001, 0.02]]} color="#d6d0c5" finish="matte" />
      <Mug at={[0.85, 0.737, 0.16]} color={PETROL} />
      <Mug at={[0.98, 0.737, -0.12]} color={PAPER} />
    </group>
  );
}

const Fixed = memo(function Fixed({ world }: { world: World }) {
  return (
    <>
      <Floor />
      <Walls />
      <Lounge />
      <TableTennis world={world} />
      <Fig at={[F.plantBack.x, 0, F.plantBack.z]} tall={1.95} />
      <Olive at={[F.plantRight.x, 0, F.plantRight.z]} />
      <Fig at={[F.plantFront.x, 0, F.plantFront.z]} tall={1.35} seed={7} />
    </>
  );
});

export interface RoomProps {
  world: World;
  busy: ReadonlySet<string>;
  /** By desk. */
  computers: ReadonlyMap<string, Computer>;
  /** The number of the floor, and what it is called. */
  level: number;
  name: string;
  board: string;
  font: string;
  onThing(thing: Thing): void;
  onComputer(name: string): void;
  onHover(thing: Thing | null): void;
  onDesk(desk: string | null): void;
}

export function Room({ world, busy, computers, level, name, board, font, onThing, onComputer, onHover, onDesk }: RoomProps) {
  const thing = (which: Thing, children: ReactNode) => (
    <group
      onClick={(e: ThreeEvent<MouseEvent>) => {
        if (e.delta > 4) return; // the view was turned
        e.stopPropagation();
        onThing(which);
      }}
      onPointerOver={(e) => (e.stopPropagation(), onHover(which))}
      onPointerOut={() => onHover(null)}
    >
      {children}
    </group>
  );
  const { plan } = world;
  return (
    <>
      <Fused>
        <Fixed world={world} />
        <Level level={level} name={name} font={font} />
        {thing("door", <Door world={world} />)}
        {thing("board", <WhiteBoard text={board} font={font} />)}
        {thing("shelf", <Shelf />)}
        {thing("ideas", <PinBoard />)}
        {thing("safe", <Safe />)}
        {thing("phone", <Phone />)}
      </Fused>
      {/* The desks are put up anew when the team changes. */}
      <Fused key={plan.key}>
        <Rugs plan={plan} />
        {plan.table && <Table />}
        {plan.desks.map((d) => {
          const mine = computers.get(d.id);
          return (
            <OnDesk key={d.id} value={mine ? { picture: mine.picture, click: () => onComputer(mine.name), point: (at) => onDesk(at ? d.id : null) } : { picture: null }}>
              <Workplace desk={d} world={world} on={busy.has(d.id)} />
            </OnDesk>
          );
        })}
      </Fused>
    </>
  );
}

const Rugs = memo(function Rugs({ plan }: { plan: Plan }) {
  return plan.rugs.map((r) => <Rug key={`${r.x} ${r.z}`} {...r} />);
});

/** What stays where it is for as long as this is on screen. */
function Fused({ children }: { children: ReactNode }) {
  const all = useRef<Group>(null!);
  useLayoutEffect(() => fuse(all.current), []);
  return <group ref={all}>{children}</group>;
}

/** Where the name of a thing is shown. */
export const THING_AT: Record<Thing, Vec> = {
  door: [ROOM.left, 2.35, DOOR.z],
  board: [-2.3, 2.42, ROOM.back],
  shelf: [F.shelf.x, 2.45, F.shelf.z],
  ideas: [ROOM.left, 2.15, -4.55],
  safe: [F.safe.x, 1.25, F.safe.z],
  phone: [-6.52, 1.1, -3.62],
};
