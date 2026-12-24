import { memo } from "react";
import { Box, type Vec } from "../kit.tsx";
import type { Design } from "./design.ts";
import { BRONZE, lamp, slabs, STEEL, stone } from "./materials.ts";
import { Crew, Passer } from "./Passer.tsx";
import { Hedge, Tree } from "./plants.tsx";
import { useRooms } from "./rooms.ts";
import { allAround, around, Bars, Block, Core, Fixed, Glass, Plate, rim, S, SLAB, useOnce, X, Z, type Bar } from "./shapes.tsx";
import { Base, Bench, Doors, Tube, Water } from "./things.tsx";

/** Bronze and warm glass, after the great office towers of the fifties. Lines run from the ground to the roof. */
const BAND = 0.5;
const H = S - BAND;
const TRAVERTINE = "#b9b2a5";
const WOOD = "#8a6a4a";

/** An I-beam at every pane, and square ones at the corners. */
function beams(h: number): Bar[] {
  const out: Bar[] = [];
  around(X, Z, [0.7733, 0.785], (x, z, turn, _, side) => {
    const [ox, oz] = ([[0, 1], [1, 0], [0, -1], [-1, 0]] as const)[side]!;
    out.push({ at: [x + ox * 0.1, 0, z + oz * 0.1], size: [0.026, h, 0.2], turn }, { at: [x + ox * 0.2, 0, z + oz * 0.2], size: [0.1, h, 0.024], turn });
  });
  for (const s of [1, -1]) for (const t of [1, -1]) out.push({ at: [s * (X + 0.04), 0, t * (Z + 0.04)], size: [0.36, h, 0.36] });
  return out;
}

const Storey = memo(function Storey({ i, lit }: { i: number; lit: boolean }) {
  const glass = useRooms(lit, { seed: i + 5, wide: 3.0933, high: H, tint: "#ecdcc2" });
  const bars = useOnce(() => [...beams(S), ...rim(X, Z, BAND, 0.05, 0.08), ...rim(X, Z, S - 0.05, 0.05, 0.08), ...rim(X + 0.02, Z + 0.02, BAND * 0.5, 0.03, 0.06)]);
  return (
    <>
      <Fixed>
        <Plate w={X} d={Z} h={BAND} r={0.02} material={BRONZE()} soft={0.004} />
        <Core at={[0, BAND, 0]} w={X} d={Z} h={H} color="#231f1b" />
      </Fixed>
      <Glass along={allAround(X, Z)} h={H} y={BAND} material={glass} />
      {lit && <Crew seed={i + 5} w={X} d={Z} y={BAND} />}
      <Bars list={bars} material={BRONZE()} />
    </>
  );
});

const FLOOR = 0.32;

const Roof = memo(function Roof() {
  const bars = useOnce(() => {
    const out = [...beams(1.15), ...rim(X - 0.06, Z - 0.06, 0, 1.1, 0.12), ...rim(X + 0.06, Z + 0.06, 1.105, 0.05, 0.4)];
    around(5.6, 2.5, [0.2, 0.2], (x, z, turn) => out.push({ at: [x + 2.6, 0.3, z - 2.7], size: [0.03, 2.2, 0.16], turn }));
    return out;
  });
  return (
    <>
      <Fixed>
        <Plate w={X - 0.05} d={Z - 0.05} h={FLOOR} r={0.02} material={slabs("#a39c90", 1.2, 1.2)} soft={0.004} />
        <Box at={[2.6, 0.3, -2.7]} size={[11, 2.15, 4.8]} color="#2a2520" round={0.01} />
        <Block at={[2.6, 2.48, -2.7]} size={[11.6, 0.12, 5.4]} material={BRONZE()} />
        <Bench at={[-6, FLOOR, 1.2]} long={2.6} wood={WOOD} />
        <Bench at={[-6, FLOOR, 3.6]} long={2.6} wood={WOOD} />
        <Bench at={[1.6, FLOOR, 2.9]} long={2.6} wood={WOOD} />
      </Fixed>
      <Bars list={bars} material={BRONZE()} />
      <Hedge seed={3} list={[{ at: [-6, FLOOR, 5.3], size: [5, 0.75, 0.8] }, { at: [3.6, FLOOR, 5.3], size: [10, 0.75, 0.8] }, { at: [-8.3, FLOOR, -1.6], size: [0.8, 0.75, 7] }]} />
      <Passer name="Ruth" path={TALK[0]} y={FLOOR} turn={0.9} />
      <Passer name="Tomas" path={TALK[1]} y={FLOOR} turn={-2.2} start={0.4} />
      <Passer name="Yuki" path={ON_TOP} y={FLOOR} />
    </>
  );
});
const TALK = [[[-4, 2.4]], [[-3.3, 3]]] as const;
const ON_TOP = [[-7.4, 4.5], [8.4, 4.4], [8.4, 4.2], [-2, 4.2], [-4.4, 4.2], [-4.6, -4.8], [-7.2, -4.8]] as const;

const Door = memo(function Door() {
  return (
    <>
      <Fixed>
        <Block at={[-3.87, 2.7, Z + 1.3]} size={[6.4, 0.16, 2.4]} material={BRONZE()} />
        <Block at={[-3.87, 2.68, Z + 1.3]} size={[5.6, 0.02, 1.7]} material={lamp("#ffe2b4", 2.6, 0.2)} />
        {[-6.7, -1.04].map((x) => (
          <Block key={x} at={[x, 0, Z + 2.2]} size={[0.16, 2.72, 0.16]} material={BRONZE()} />
        ))}
        <Block at={[-3.87, 0, Z + 0.16]} size={[3.1, 2.6, 0.3]} material={BRONZE()} />
      </Fixed>
      <Doors x={-3.87} y={0.05} z={Z + 0.34} w={2.9} h={2.4} seed={51} frame={BRONZE()} />
    </>
  );
});

/** What EverLoop is about, as a sculpture. */
const LOOP = Array.from({ length: 40 }, (_, k): Vec => {
  const a = (k / 40) * Math.PI * 2;
  const s = 1 + Math.sin(a) ** 2;
  return [(1.5 * Math.cos(a)) / s, (1.75 * Math.sin(a) * Math.cos(a)) / s, Math.sin(a) * 0.22];
});

const PITS = [[-12.4, 9.2], [-12.4, 4.4], [-12.4, -0.4], [-12.4, -5.2], [12.8, -5.6], [12.8, -0.8], [12.8, 4]] as const;

const Plot = memo(function Plot() {
  return (
    <>
      <Fixed>
        <Base top={slabs(TRAVERTINE, 1.2, 1.2)} side="#b5aea1" />
        <Plate at={[0, -0.02, 0]} w={X + 1.3} d={Z + 1.3} h={0.05} r={0.02} material={stone(TRAVERTINE)} soft={0.006} />
        {/* The pool, with a low edge. */}
        <Block at={[7.4, -0.1, 10.5]} size={[11, 0.36, 3.3]} material={stone("#aea698")} />
        <Block at={[7.4, 0.135, 10.5]} size={[10.4, 0.13, 2.7]} material={STEEL()} />
        {PITS.map(([x, z]) => (
          <Box key={`${x} ${z}`} at={[x, 0, z]} size={[1.5, 0.02, 1.5]} color="#4a4338" round={0.004} />
        ))}
        <Bench at={[-9, 0, 11.2]} long={2.8} wood={WOOD} />
        <Block at={[4.7, 0.07, 10.5]} size={[1.1, 0.5, 1.1]} material={stone("#a29a8c")} />
        <group position={[4.7, 1.36, 10.5]} rotation-y={0.5}>
          <Tube through={LOOP} r={0.13} material={BRONZE()} />
        </group>
      </Fixed>
      <Water at={[7.4, 0.24, 10.5]} w={5.18} d={1.33} color="#4c6064" deep="#26383d" />
      <Hedge seed={9} list={[{ at: [3.4, 0, 7.3], size: [9.6, 0.62, 0.7] }, { at: [10.35, 0, 0.6], size: [0.7, 0.62, 10] }]} />
      <Passer name="Clara" path={PAST} />
      <Passer name="Priya" path={BACK} start={0.4} />
      <Passer name="Henry" path={IN_AND_OUT} start={0.2} />
      <Passer name="Tess" path={BESIDE} start={0.6} />
    </>
  );
});
const PAST = [[-14, 11.9], [-1, 12.6], [14, 12.7], [14, 12.9], [-1, 12.8], [-14, 12.2]] as const;
const BACK = [[13.8, 8], [0.6, 8.3], [0.4, 12.2], [-13.4, 12.6], [-13.4, 12.4], [0.1, 12], [0.4, 8.1], [13.8, 7.8]] as const;
const IN_AND_OUT = [[-3.9, 7.2], [-3.4, 10.4], [-10.8, 10], [-10.8, -4], [-10.9, 9.4], [-4.4, 9.8]] as const;
const BESIDE = [[11.4, 8.2], [11.4, -8], [11.7, -8], [11.7, 8.2]] as const;

const Trees = memo(function Trees() {
  return PITS.map(([x, z], k) => <Tree key={k} at={[x, 0, z]} h={4.1 + (k % 3) * 0.25} r={1.5 + (k % 2) * 0.12} seed={40 + k} />);
});

export const bronze: Design = {
  high: 2.8,
  lamps: [
    { at: [-4.4, 2.6, 2.6], strength: 14, reach: 9, up: true },
    { at: [4.6, 2.4, 2.6], strength: 11, reach: 8, up: true },
    { at: [-3.9, 2.3, 8.2], strength: 13, reach: 8 },
    { at: [7.4, 1.7, 10.4], strength: 8, reach: 8, color: "#bfe0e4" },
  ],
  Storey,
  Slab: () => <Plate at={[0, 0.005, 0]} w={X - 0.01} d={Z - 0.01} h={SLAB - 0.005} r={0.02} material={BRONZE()} soft={0.004} />,
  Door,
  Roof,
  Plot,
  Trees,
};
