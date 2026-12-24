import { memo } from "react";
import { DoubleSide, MeshPhysicalMaterial, PlaneGeometry } from "three";
import { Box, once, Rod, type Vec } from "../kit.tsx";
import type { Design } from "./design.ts";
import { brickwork, lamp, planks, slabs, STEEL, stone } from "./materials.ts";
import { Crew, Passer } from "./Passer.tsx";
import { Grass, RUST, Tree } from "./plants.tsx";
import { useRooms } from "./rooms.ts";
import { allAround, Bars, Block, Core, Fixed, Glass, Plate, railing, S, SLAB, straight, useOnce, Wall, X, Z, type Bar, type Hole } from "./shapes.tsx";
import { Base, Bench, Bollards, Doors, Planter, Table } from "./things.tsx";

/** A brick factory that became offices: tall steel windows, and a new hall of black steel and glass on the roof. */

/** The windows of the two sides that are seen most: how many, how far apart and how wide. */
const FRONT = { n: 5, step: (X * 2) / 5, w: 2.86 };
const SIDE = { n: 3, step: (Z * 2) / 3, w: 3.34 };
const [SILL, TALL] = [0.62, 2.12];
const holes = ({ n, step, w }: typeof FRONT): Hole[] => Array.from({ length: n }, (_, k) => ({ x: (k + 0.5 - n / 2) * step, y: SILL, w, h: TALL }));

function windows(face: typeof FRONT, turned: boolean): { steel: Bar[]; sills: Bar[]; piers: Bar[] } {
  const { n, step, w } = face;
  const put = (x: number, y: number, out: number, [a, b, c]: Vec): Bar => (turned ? { at: [X + out, y, -x], size: [c, b, a] } : { at: [x, y, Z + out], size: [a, b, c] });
  const columns = Math.round(w / 0.48);
  return {
    steel: holes(face).flatMap(({ x }) => [
      ...Array.from({ length: columns + 1 }, (_, k) => put(x - w / 2 + (k * w) / columns, SILL, -0.24, [k % 2 ? 0.024 : 0.05, TALL, 0.06])),
      ...[0, 1, 2, 3, 4].map((k) => put(x, SILL + (k * (TALL - 0.04)) / 4, -0.24, [w, k % 4 ? 0.026 : 0.06, 0.06])),
      put(x, SILL + TALL, 0, [w + 0.3, 0.17, 0.1]),
    ]),
    sills: holes(face).map(({ x }) => put(x, SILL - 0.09, 0.02, [w + 0.12, 0.09, 0.24])),
    piers: Array.from({ length: n + 1 }, (_, k) => put((k - n / 2) * step + (k === 0 ? 0.24 : k === n ? -0.24 : 0), 0, 0.05, [k % n ? 0.5 : 0.48, S, 0.14])),
  };
}

const Storey = memo(function Storey({ i, lit }: { i: number; lit: boolean }) {
  const front = useRooms(lit, { seed: i + 3, wide: FRONT.step, high: S - SLAB, from: SILL - SLAB });
  const side = useRooms(lit, { seed: i + 13, wide: SIDE.step, high: S - SLAB, from: SILL - SLAB });
  const { steel, sills, piers } = useOnce(() => {
    const [a, b] = [windows(FRONT, false), windows(SIDE, true)];
    return { steel: [...a.steel, ...b.steel], sills: [...a.sills, ...b.sills], piers: [...a.piers, ...b.piers] };
  });
  return (
    <>
      <Fixed>
        <Core w={X - 0.28} d={Z - 0.28} h={S} color="#26211f" />
        <group position={[0, 0, Z]}>
          <Wall length={X * 2} h={S} holes={holes(FRONT)} thick={0.34} material={brickwork()} />
        </group>
        <group position={[X, 0, 0]} rotation-y={Math.PI / 2}>
          <Wall length={Z * 2} h={S} holes={holes(SIDE)} thick={0.34} material={brickwork()} />
        </group>
        <group position={[0, 0, -Z]} rotation-y={Math.PI}>
          <Wall length={X * 2} h={S} holes={[]} thick={0.3} material={brickwork()} />
        </group>
        <group position={[-X, 0, 0]} rotation-y={-Math.PI / 2}>
          <Wall length={Z * 2} h={S} holes={[]} thick={0.3} material={brickwork()} />
        </group>
        {piers.map((p) => (
          <Plate key={p.at.join()} at={p.at} w={p.size[0] / 2} d={p.size[2] / 2} h={p.size[1]} r={0.004} material={brickwork()} soft={0.002} />
        ))}
      </Fixed>
      <Glass along={straight([-X, Z - 0.28], [X, Z - 0.28])} h={TALL} y={SILL} material={front} />
      <Glass along={straight([X - 0.28, Z], [X - 0.28, -Z])} h={TALL} y={SILL} material={side} />
      <Bars list={steel} material={STEEL()} />
      <Bars list={sills} material={stone("#b3a999")} />
      {lit && <Crew seed={i + 3} w={X - 0.28} d={Z - 0.28} y={SLAB} />}
    </>
  );
});

/** The hall on the roof: its middle, half its size, and the saw teeth above it. */
const HALL = { x: 2.3, z: -1.9, w: 6.2, d: 3.3, h: 2.1 };
const TEETH = 4;
const TOOTH = { long: (HALL.w * 2) / TEETH, h: 1.05 };
/** The height people walk at up there. */
const TOP = SLAB + 0.3;

function hall(): Bar[] {
  const { x, z, w, d, h } = HALL;
  const steel: Bar[] = [];
  for (const s of [1, -1]) {
    for (let k = 0; k <= 16; k++) steel.push({ at: [x - w + (k * w * 2) / 16, TOP, z + s * (d + 0.02)], size: [k % 4 ? 0.035 : 0.09, h, 0.08] });
    for (let k = 0; k <= 8; k++) steel.push({ at: [x + s * (w + 0.02), TOP, z - d + (k * d * 2) / 8], size: [0.08, h, k % 4 ? 0.035 : 0.09] });
    for (const y of [0, h * 0.34, h - 0.05]) steel.push({ at: [x, TOP + y, z + s * (d + 0.02)], size: [w * 2, 0.06, 0.08] }, { at: [x + s * (w + 0.02), TOP + y, z], size: [0.08, 0.06, d * 2] });
  }
  const { long, h: rise } = TOOTH;
  for (let t = 0; t < TEETH; t++) {
    const from = x - w + t * long;
    // The steep side is glass, the flat side is a roof.
    steel.push({ at: [from + long / 2, TOP + h + rise / 2 + 0.05, z], size: [Math.hypot(long, rise) + 0.08, 0.07, d * 2 + 0.36], lean: -Math.atan2(rise, long) });
    for (let k = 0; k <= 8; k++) steel.push({ at: [from + 0.02, TOP + h, z - d + (k * d * 2) / 8], size: [0.05, rise, 0.04] });
    steel.push({ at: [from + 0.02, TOP + h + rise, z], size: [0.1, 0.08, d * 2 + 0.36] });
  }
  return steel;
}

const pane = () => once("roof pane", () => new MeshPhysicalMaterial({ color: "#8fa3a8", roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.42, side: DoubleSide }));

const Roof = memo(function Roof() {
  const { x, z, w, d, h } = HALL;
  const glass = useRooms(true, { seed: 33, wide: 3.1, high: h });
  const steel = useOnce(() => [...hall(), ...railing(X - 0.42, Z - 0.42, 0.72, 0.5)]);
  return (
    <>
      <Fixed>
        <Plate w={X - 0.05} d={Z - 0.05} h={TOP} r={0.01} material={slabs("#8f897f", 0.6, 1.2)} soft={0.002} />
        {([[0, Z - 0.13, X, 0.2], [0, -Z + 0.13, X, 0.2], [X - 0.13, 0, 0.2, Z], [-X + 0.13, 0, 0.2, Z]] as const).map(([at, back, wide, deep]) => (
          <group key={`${at} ${back}`}>
            <Plate at={[at, 0, back]} w={wide} d={deep} h={0.92} r={0.004} material={brickwork()} soft={0.002} />
            <Plate at={[at, 0.92, back]} w={wide + 0.07} d={deep + 0.07} h={0.08} r={0.01} material={STEEL()} soft={0.01} />
          </group>
        ))}
        <Plate at={[-6.4, TOP, 1.4]} w={2.3} d={4} h={0.04} r={0.01} material={planks("#8d7355")} soft={0.004} />
        <Plate at={[1.6, TOP, 3.7]} w={5.5} d={1.7} h={0.04} r={0.01} material={planks("#8d7355")} soft={0.004} />
        <Core at={[x, TOP, z]} w={w} d={d} h={h} color="#26211f" />
        <Table at={[-7, TOP + 0.04, 3.4]} turn={0.5} />
        <Table at={[-6, TOP + 0.04, 0.8]} turn={1.4} />
        <Table at={[-1.4, TOP + 0.04, 3.7]} turn={0.2} />
        <Table at={[1.7, TOP + 0.04, 3.8]} turn={1.2} />
        <Planter at={[-7.6, TOP, -4.4]} w={2} d={1.4} h={0.7} material={STEEL()} />
        <Planter at={[7.4, TOP, 4.1]} w={1.7} d={1.7} h={0.7} material={STEEL()} />
        {/* The old chimney. */}
        <Rod at={[-3.9, TOP, -4.9]} r={0.5} h={2.9} color="#6d4538" />
        <Rod at={[-3.9, TOP + 2.9, -4.9]} r={0.56} h={0.14} color="#2b2e31" finish="satin" />
      </Fixed>
      <group position={[x, TOP, z]}>
        <Glass along={allAround(w, d)} h={h} material={glass} />
        <Crew seed={33} w={w} d={d} y={0} />
        {Array.from({ length: TEETH }, (_, t) => (
          <mesh key={t} position={[-w + t * TOOTH.long + 0.02, h + 0.52, 0]} rotation-y={Math.PI / 2} geometry={once("tooth", () => new PlaneGeometry(d * 2, 1.02))} material={t ? lamp("#ffe0ad", 1.5, 0.35) : pane()} />
        ))}
      </group>
      <Bars list={steel} material={STEEL()} />
      <Tree at={[-7.6, 1.2, -4.4]} h={2.1} r={1} seed={81} stems={3} colors={RUST} />
      <Grass seed={82} h={0.55} fields={[{ at: [-7.6, 1.22, -4.4], w: 1.7, d: 1.1, dense: 11 }, { at: [7.4, 1.22, 4.1], w: 1.4, d: 1.4, dense: 12 }]} />
      <Passer name="Nadia" path={TALK[0]} y={TOP + 0.04} turn={0.9} />
      <Passer name="Emil" path={TALK[1]} y={TOP + 0.04} turn={-2.3} start={0.6} />
      <Passer name="Yuki" path={ON_TOP} y={TOP + 0.04} />
    </>
  );
});
const TALK = [[[-4.4, 2.7]], [[-3.7, 3.3]]] as const;
const ON_TOP = [[-8.1, 4.9], [6.1, 5], [6.1, 4.8], [-4.8, 4.8], [-4.9, -0.8], [-8.2, -1]] as const;

const Door = memo(function Door() {
  return (
    <>
      <Fixed>
        <Block at={[0, 0, Z + 0.1]} size={[3, 2.72, 0.32]} material={STEEL()} />
        <Block at={[0, 2.775, Z + 1.1]} size={[4.4, 0.13, 2.1]} material={STEEL()} />
        <Block at={[0, 2.75, Z + 1.1]} size={[3.8, 0.02, 1.4]} material={lamp("#ffe0b0", 2.6, 0.2)} />
      </Fixed>
      <Doors x={0} y={0.06} z={Z + 0.29} w={2.76} h={2.5} seed={53} frame={STEEL()} />
    </>
  );
});

const Plot = memo(function Plot() {
  return (
    <>
      <Fixed>
        <Base top={slabs("#9b958b", 0.4, 0.8)} side="#a39d92" />
        <Plate at={[0, -0.03, 0]} w={X + 0.9} d={Z + 0.9} h={0.06} r={0.01} material={slabs("#b0a99d", 1.2, 1.2)} soft={0.004} />
        <Planter at={[-10.6, 0, 10]} w={3} d={1.5} h={0.46} material={STEEL()} />
        <Planter at={[9.4, 0, 10]} w={5.4} d={1.5} h={0.46} material={STEEL()} />
        <Planter at={[12.6, 0, 0.6]} w={1.5} d={7.4} h={0.46} material={STEEL()} />
        <Bench at={[4.4, 0, 10]} long={3} />
        <Bench at={[-6, 0, 10]} long={3} />
      </Fixed>
      <Grass seed={88} h={0.6} fields={[{ at: [-10.6, 0.46, 10], w: 2.7, d: 1.2, dense: 9 }, { at: [9.4, 0.46, 10], w: 5, d: 1.2, dense: 9 }, { at: [12.6, 0.46, 0.6], w: 1.2, d: 7, dense: 9 }]} />
      <Bollards list={[-3, 3].flatMap((x) => [9, 11.6].map((z): Vec => [x, 0, z]))} />
      <Passer name="Sofia" path={PAST} />
      <Passer name="Priya" path={BACK} start={0.4} />
      <Passer name="Bruno" path={IN_AND_OUT} start={0.15} />
      <Passer name="Tess" path={BESIDE} start={0.3} />
    </>
  );
});
/** Along the street, there and back, from the door to a bench, and around the corner. */
const PAST = [[-14, 12], [14, 12.3], [14, 12.5], [-14, 12.3]] as const;
const BACK = [[14, 11.6], [3.6, 11.9], [-13.6, 11.6], [-13.6, 11.4], [3.6, 11.5], [14, 11.3]] as const;
const IN_AND_OUT = [[0.4, 7.2], [0.5, 10.8], [-8, 11], [-0.4, 10.5], [-0.4, 7.2]] as const;
const BESIDE = [[3.6, 8.4], [11, 8.3], [11.1, -7.6], [10.8, -7.6], [10.7, 7.9], [3.6, 8]] as const;

const Trees = memo(function Trees() {
  return (
    <>
      <Tree at={[-10.7, 0.44, 10]} h={3.9} r={1.55} seed={83} stems={2} />
      <Tree at={[10.4, 0.44, 10]} h={3.6} r={1.4} seed={84} stems={2} />
      <Tree at={[12.6, 0.44, -1.4]} h={4.2} r={1.55} seed={85} stems={3} />
      <Tree at={[-12.7, 0, 2.4]} h={4.9} r={1.85} seed={86} />
      <Tree at={[-12.7, 0, -5.4]} h={4.6} r={1.7} seed={87} />
    </>
  );
});

export const brick: Design = {
  high: 3.8,
  lamps: [
    { at: [-5.2, 2.6, 2.4], strength: 14, reach: 9, up: true },
    { at: [2, 2.4, 3.6], strength: 12, reach: 8, up: true },
    { at: [0, 2.3, 8], strength: 13, reach: 8 },
    { at: [9.6, 2.8, 8.6], strength: 12, reach: 9 },
    { at: [-9.6, 2.8, 8.6], strength: 11, reach: 9 },
  ],
  Storey,
  Slab: () => <Plate at={[0, 0.005, 0]} w={X - 0.01} d={Z - 0.01} h={SLAB - 0.005} r={0.01} material={stone("#b3a999")} soft={0.01} />,
  Door,
  Roof,
  Plot,
  Trees,
};
