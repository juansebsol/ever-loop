import { memo } from "react";
import { Box, paint, Rod, type Vec } from "../kit.tsx";
import type { Design } from "./design.ts";
import { gravel, lawn, planks, slabs, STEEL } from "./materials.ts";
import { Crew, Passer } from "./Passer.tsx";
import { Grass, SAGE, Tree } from "./plants.tsx";
import { useRooms } from "./rooms.ts";
import { allAround, around, Bars, Block, Core, Fixed, Glass, Plate, railing, rim, S, SLAB, useOnce, X, Z, type Bar } from "./shapes.tsx";
import { Base, Bench, Bollards, Planter, Table } from "./things.tsx";

/** An office of solid wood: deep balconies on round posts, thin fins, glass from floor to ceiling. */
const OAK = "#a07c58";
/** Half the size of a floor with its balconies. */
const [BX, BZ] = [X + 1.15, Z + 1.15];
const H = S - SLAB;

/** Fins stand close where it is sunny and wide where there is a view. */
function fins(i: number): Bar[] {
  const out: Bar[] = [];
  around(X + 0.16, Z + 0.16, [0.2578, 0.2578], (x, z, turn, k, side) => {
    const close = (Math.floor(k / 12) + (i + side) * 2) % 3 === 0;
    if (side < 2 ? close || k % 6 === 0 : k % 3 === 0) out.push({ at: [x, SLAB, z], size: [0.045, H, 0.2], turn });
  });
  return out;
}

function frames(): Bar[] {
  const out = [SLAB, S - 0.09].flatMap((y) => rim(X - 0.05, Z - 0.05, y, 0.09, 0.1));
  around(X - 0.06, Z - 0.06, [1.5467, 1.57], (x, z, turn) => out.push({ at: [x, SLAB, z], size: [0.05, H, 0.09], turn }));
  return out;
}

const Deck = ({ color }: { color: string }) => (
  <>
    <Plate w={BX} d={BZ} h={SLAB - 0.03} r={0.06} color={OAK} finish="wood" soft={0.012} />
    <Plate at={[0, SLAB - 0.03, 0]} w={BX + 0.03} d={BZ + 0.03} h={0.035} r={0.06} material={STEEL()} soft={0.006} />
    <Plate at={[0, SLAB, 0]} w={BX - 0.12} d={BZ - 0.12} h={0.012} r={0.05} material={planks(color)} soft={0.002} />
  </>
);

const Storey = memo(function Storey({ i, lit }: { i: number; lit: boolean }) {
  const glass = useRooms(lit, { seed: i + 2, wide: 3.093, high: H, tint: "#e3ece8" });
  const { wood, steel } = useOnce(() => ({ wood: fins(i), steel: [...frames(), ...(i ? railing(BX - 0.1, BZ - 0.1, SLAB, 0.98) : [])] }));
  return (
    <>
      <Fixed>
        <Deck color="#a08262" />
        <Core at={[0, SLAB, 0]} w={X - 0.1} d={Z - 0.1} h={H} color="#24282b" />
        {[-1, 1].flatMap((s) => [
          ...[-1, -0.6, -0.2, 0.2, 0.6, 1].map((x) => <Rod key={`${s} x ${x}`} at={[x * (X + 0.72), SLAB, s * (Z + 0.72)]} r={0.13} h={H} color={OAK} finish="satin" />),
          ...[-1 / 3, 1 / 3].map((z) => <Rod key={`${s} z ${z}`} at={[s * (X + 0.72), SLAB, z * (Z + 0.72)]} r={0.13} h={H} color={OAK} finish="satin" />),
        ])}
      </Fixed>
      <Glass along={allAround(X - 0.1, Z - 0.1)} h={H} y={SLAB} material={glass} />
      {lit && <Crew seed={i + 2} w={X - 0.1} d={Z - 0.1} y={SLAB} />}
      <Bars list={wood} material={paint("#a9865f", "wood")} />
      <Bars list={steel} material={STEEL()} />
    </>
  );
});

/** The pavilion on the roof: its middle, and half its size. */
const [PX, PZ, PW, PD, PH] = [2.6, -2.4, 4.6, 2.5, 2.5];

const Roof = memo(function Roof() {
  const glass = useRooms(true, { seed: 31, wide: 3.07, high: PH });
  const { posts, rail } = useOnce(() => {
    const posts: Bar[] = [];
    around(PW + 0.05, PD + 0.05, [1.533, 1.25], (x, z, turn) => posts.push({ at: [PX + x, SLAB, PZ + z], size: [0.09, PH, 0.12], turn }));
    return { posts, rail: railing(BX - 0.1, BZ - 0.1, SLAB, 0.98) };
  });
  return (
    <>
      <Fixed>
        <Deck color="#8d7355" />
        <Plate at={[PX, SLAB + PH, PZ]} w={PW + 1.1} d={PD + 1.1} h={0.2} r={0.05} color={OAK} finish="wood" soft={0.012} />
        <Plate at={[PX, SLAB + PH + 0.2, PZ]} w={PW + 1.13} d={PD + 1.13} h={0.04} r={0.05} material={STEEL()} soft={0.006} />
        <Core at={[PX, SLAB, PZ]} w={PW} d={PD} h={PH} color="#24282b" />
        <Planter at={[-7.6, SLAB, -4.9]} w={3.6} d={2.2} h={0.54} material={STEEL()} />
        <Planter at={[-9.4, SLAB, 1.6]} w={1} d={5.2} h={0.54} material={STEEL()} />
        <Planter at={[3.4, SLAB, 6.35]} w={7} d={0.9} h={0.54} material={STEEL()} />
        <Table at={[-5.4, SLAB, 1.2]} turn={0.4} />
        <Table at={[-3.2, SLAB, 3.4]} turn={1.3} />
        <Table at={[-5.9, SLAB, 4.2]} turn={-0.3} />
        <Bench at={[4.4, SLAB, 4.6]} long={3} />
      </Fixed>
      <group position={[PX, SLAB, PZ]}>
        <Glass along={allAround(PW, PD)} h={PH} material={glass} />
        <Crew seed={31} w={PW} d={PD} y={0} />
      </group>
      <Bars list={posts} material={paint(OAK, "wood")} />
      <Bars list={rail} material={STEEL()} />
      <Tree at={[-7.9, SLAB + 0.5, -4.9]} h={2.5} r={1.25} seed={4} stems={3} colors={SAGE} />
      <Grass seed={5} h={0.62} fields={[{ at: [-7.6, SLAB + 0.55, -4.9], w: 3.3, d: 1.9 }, { at: [-9.4, SLAB + 0.55, 1.6], w: 0.8, d: 4.9, dense: 11 }, { at: [3.4, SLAB + 0.55, 6.35], w: 6.7, d: 0.7, dense: 11 }]} />
      <Passer name="Marek" path={TALK[0]} y={SLAB} turn={1.2} />
      <Passer name="Alma" path={TALK[1]} y={SLAB} turn={-1.7} start={0.5} />
      <Passer name="Yuki" path={ON_TOP} y={SLAB} />
    </>
  );
});
const TALK = [[[2.6, 3.4]], [[3.5, 3.7]]] as const;
const ON_TOP = [[-8.2, 5.7], [8.9, 5.5], [9, 5.3], [-7.6, 5.4], [-7.7, -1.4], [-8.2, -1.4]] as const;

const Door = memo(function Door() {
  return (
    <Fixed>
      <Box at={[-1.55, 0, Z + 0.86]} size={[3.4, SLAB * 0.6, 0.7]} color="#b9b1a4" round={0.01} />
      <Block at={[-1.55, SLAB, Z + 0.3]} size={[2.1, 2.5, 0.12]} material={STEEL()} />
      <Box at={[-1.55, SLAB + 0.02, Z + 0.33]} size={[1.86, 2.36, 0.09]} color="#8f6a45" finish="wood" round={0.01} />
      <Box at={[-1.55, SLAB + 0.02, Z + 0.36]} size={[0.02, 2.36, 0.06]} color="#2b2e31" round={0.002} />
      {[-0.14, 0.14].map((x) => (
        <Box key={x} at={[-1.55 + x, SLAB + 0.7, Z + 0.42]} size={[0.03, 1, 0.03]} color="#2b2e31" round={0.01} />
      ))}
    </Fixed>
  );
});

const Plot = memo(function Plot() {
  return (
    <>
      <Fixed>
        <Base top={lawn()} />
        <Plate at={[0, -0.03, 0]} w={BX + 0.7} d={BZ + 0.7} h={0.05} r={0.06} material={gravel()} soft={0.004} />
        <Plate at={[-1.55, -0.02, 10.4]} w={1.7} d={2.8} h={0.06} r={0.04} material={slabs("#b5ada0", 0.8, 1.6)} soft={0.006} />
        <Plate at={[0.2, -0.025, 11.6]} w={15.1} d={0.85} h={0.05} r={0.02} material={slabs("#b5ada0", 0.8, 1.6)} soft={0.006} />
        <Bench at={[5.4, 0, 10]} long={3.2} />
        <Bench at={[-7.6, 0, 10]} long={3.2} />
      </Fixed>
      <Grass seed={12} fields={[{ at: [-6.5, 0, 8.7], w: 6.6, d: 0.7 }, { at: [6.4, 0, 8.7], w: 11, d: 0.7 }, { at: [12.2, 0, 1.6], w: 0.8, d: 8.6 }, { at: [12.9, 0, 8.6], w: 2.4, d: 1.6, dense: 4 }]} />
      <Bollards list={[-4, 0.9].flatMap((x) => [9.4, 10.9].map((z): Vec => [x, 0, z]))} />
      <Passer name="Ines" path={PAST} />
      <Passer name="Priya" path={BACK} start={0.45} />
      <Passer name="Jonas" path={IN_AND_OUT} start={0.3} />
    </>
  );
});
const PAST = [[-14, 11.5], [14.2, 11.7], [14.2, 11.3], [-14, 11.9]] as const;
const BACK = [[14, 12.1], [-13.8, 12.2], [-13.8, 12], [14, 11.9]] as const;
const IN_AND_OUT = [[-1.9, 8.2], [-1.9, 11.6], [9, 11.5], [-1.2, 11.2], [-1.2, 8.2]] as const;

const Trees = memo(function Trees() {
  const birch = "#b9b2a4";
  return (
    <>
      <Tree at={[-13.2, 0, 7.6]} h={4.6} r={1.9} seed={21} stems={3} trunk={birch} />
      <Tree at={[-13.3, 0, -1.2]} h={5.4} r={2.1} seed={22} stems={2} trunk={birch} />
      <Tree at={[-12.9, 0, -7.6]} h={4.4} r={1.7} seed={26} trunk={birch} />
      <Tree at={[13.3, 0, -6.4]} h={5} r={2} seed={23} stems={2} trunk={birch} />
      <Tree at={[13.2, 0, 7.8]} h={3.7} r={1.45} seed={25} stems={3} trunk={birch} />
    </>
  );
});

export const timber: Design = {
  high: 4,
  lamps: [
    { at: [-4.6, 2.6, 2.4], strength: 13, reach: 9, up: true },
    { at: [3, 2.2, 1.6], strength: 14, reach: 8, up: true },
    { at: [-9, 3, 10.4], strength: 12, reach: 10 },
    { at: [8.6, 3, 10.6], strength: 12, reach: 10 },
  ],
  Storey,
  Slab: () => (
    <>
      <Plate at={[0, 0.005, 0]} w={BX - 0.01} d={BZ - 0.01} h={SLAB - 0.04} r={0.06} color={OAK} finish="wood" soft={0.012} />
      <Plate at={[0, SLAB - 0.035, 0]} w={BX - 0.02} d={BZ - 0.02} h={0.035} r={0.06} material={planks("#a08262")} soft={0.002} />
    </>
  ),
  Door,
  Roof,
  Plot,
  Trees,
};
