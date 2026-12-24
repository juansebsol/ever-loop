import { memo, useMemo } from "react";
import { Box, paint, type Vec } from "../kit.tsx";
import type { Design } from "./design.ts";
import { BRONZE, gravel, lamp, slabs, stone as rock } from "./materials.ts";
import { Crew, Passer } from "./Passer.tsx";
import { Grass, Hedge, SAGE, Tree } from "./plants.tsx";
import { useRooms } from "./rooms.ts";
import { allAround, around, Bars, Block, Core, Fixed, Glass, Plate, rim, S, SLAB, useOnce, X, Z, type Bar } from "./shapes.tsx";
import { Base, Bench, Bollards, Doors, Table, Water } from "./things.tsx";

/** Slender stone pillars on every floor, moved by half a step each time. On top the hall stays open to the sky. */
const STONE = "#c2bcb0";
const BAND = 0.34;
const H = S - BAND;
/** Half the way between the pillars, and half the size of the slab they stand on. */
const [PX, PZ] = [X + 0.42, Z + 0.42];
const [EX, EZ] = [X + 0.72, Z + 0.72];

function pillars(h: number, half: boolean): Bar[] {
  const row = (n: number, long: number) => Array.from({ length: half ? n : n + 1 }, (_, k) => -long + ((k + (half ? 0.5 : 0)) * long * 2) / n);
  return [1, -1].flatMap((s): Bar[] => [
    ...row(14, PX).map((x): Bar => ({ at: [x, BAND, s * PZ], size: [0.2, h, 0.44] })),
    ...row(10, PZ).map((z): Bar => ({ at: [s * PX, BAND, z], size: [0.44, h, 0.2] })),
    // The corners always stand.
    ...[1, -1].map((t): Bar => ({ at: [s * PX, BAND, t * PZ], size: [0.34, h, 0.34] })),
  ]);
}

const Storey = memo(function Storey({ i, lit }: { i: number; lit: boolean }) {
  const glass = useRooms(lit, { seed: i + 4, wide: 3.093, high: H, tint: "#e6ebe6" });
  const standing = useMemo(() => pillars(H, i % 2 === 1), [i]);
  const frames = useOnce(() => {
    const out = [...rim(X - 0.08, Z - 0.08, BAND, 0.07, 0.09), ...rim(X - 0.08, Z - 0.08, S - 0.07, 0.07, 0.09), ...rim(X - 0.08, Z - 0.08, BAND + 0.42, 0.035, 0.09)];
    around(X - 0.08, Z - 0.08, [1.5467, 1.57], (x, z, turn) => out.push({ at: [x, BAND, z], size: [0.045, H, 0.09], turn }));
    return out;
  });
  return (
    <>
      <Fixed>
        <Plate w={EX} d={EZ} h={BAND} r={0.03} material={rock(STONE)} soft={0.012} />
        <Core at={[0, BAND, 0]} w={X - 0.12} d={Z - 0.12} h={H} color="#24282a" />
      </Fixed>
      <Glass along={allAround(X - 0.12, Z - 0.12)} h={H} y={BAND} material={glass} />
      {lit && <Crew seed={i + 4} w={X - 0.12} d={Z - 0.12} y={BAND} />}
      <Bars list={standing} material={rock(STONE)} />
      <Bars list={frames} material={BRONZE()} />
    </>
  );
});

const Roof = memo(function Roof({ n }: { n: number }) {
  const h = 2.5;
  const deep = 2.2;
  const standing = useMemo(() => pillars(h, n % 2 === 1), [n]);
  return (
    <>
      <Fixed>
        <Plate w={EX} d={EZ} h={BAND} r={0.03} material={rock(STONE)} soft={0.012} />
        <Plate at={[0, BAND, 0]} w={X} d={Z} h={0.015} r={0.02} material={slabs("#b1aba0", 1.2, 1.2)} soft={0.002} />
        {/* The roof is a frame around the garden. */}
        {[1, -1].map((s) => (
          <group key={s}>
            <Plate at={[0, BAND + h, s * (EZ - deep / 2)]} w={EX} d={deep / 2} h={BAND} r={0.02} material={rock(STONE)} soft={0.01} />
            <Plate at={[s * (EX - deep / 2), BAND + h, 0]} w={deep / 2} d={EZ - deep + 0.01} h={BAND} r={0.02} material={rock(STONE)} soft={0.01} />
            <Block at={[0, BAND + h - 0.022, s * (EZ - 1.2)]} size={[X * 1.9, 0.02, 0.09]} material={lamp("#ffe1b3", 2.4, 0.1)} />
          </group>
        ))}
        <Plate at={[1.2, BAND + 0.01, -0.6]} w={6} d={2.9} h={0.36} r={0.03} material={rock("#aca598")} soft={0.02} />
        <Plate at={[1.2, BAND + 0.34, -0.6]} w={5.8} d={2.7} h={0.05} r={0.03} color="#4a4236" />
        <Table at={[-6.2, BAND, 0.6]} turn={0.5} />
        <Table at={[-6.4, BAND, -2.2]} turn={1.2} />
        <Table at={[-6.1, BAND, 3.1]} turn={-0.4} />
      </Fixed>
      <Bars list={standing} material={rock(STONE)} />
      <Tree at={[-1.8, BAND + 0.36, -1]} h={3.7} r={1.75} seed={61} stems={3} colors={SAGE} />
      <Tree at={[3.6, BAND + 0.36, -0.3]} h={3.2} r={1.5} seed={62} stems={2} colors={SAGE} />
      <Grass seed={7} h={0.5} fields={[{ at: [1.2, BAND + 0.38, -0.6], w: 11, d: 5, dense: 5 }]} colors={["#7d8559", "#8f9268", "#6b754a", "#a19d73"]} />
      <Passer name="Leila" path={TALK[0]} y={BAND} turn={0.8} />
      <Passer name="Oskar" path={TALK[1]} y={BAND} turn={-2.3} start={0.3} />
      <Passer name="Yuki" path={ON_TOP} y={BAND} />
    </>
  );
});
const TALK = [[[-3.6, 4]], [[-2.8, 4.5]]] as const;
const ON_TOP = [[-8.4, 5.6], [8.5, 5.6], [8.6, -4.6], [8.2, -4.6], [8.1, 5.2], [-8.1, 5.3], [-8.2, -4.8], [-8.5, -4.8]] as const;

const Door = memo(function Door() {
  return (
    <>
      <Fixed>
        <Block at={[-2.07, 0.07, Z + 0.02]} size={[2.5, 2.7, 0.2]} material={BRONZE()} />
      </Fixed>
      <Doors x={-2.07} y={0.14} z={Z + 0.14} w={2.3} h={2.46} leaves={2} seed={52} frame={BRONZE()} />
    </>
  );
});

const Plot = memo(function Plot() {
  return (
    <>
      <Fixed>
        <Base top={gravel()} />
        {/* Two steps up to the house. */}
        <Plate at={[0, -0.03, 0.3]} w={X + 2} d={Z + 2.2} h={0.12} r={0.02} material={slabs("#b1aba0", 1.2, 1.2)} soft={0.01} />
        <Plate at={[0, 0.02, 0.1]} w={X + 1.55} d={Z + 1.6} h={0.12} r={0.02} material={slabs("#b6b0a5", 1.2, 1.2)} soft={0.01} />
        <Plate at={[-2.07, -0.05, 11]} w={2.1} d={2.2} h={0.08} r={0.02} material={slabs("#b1aba0", 0.6, 1.2)} soft={0.006} />
        <Block at={[7.6, -0.1, 11]} size={[9.4, 0.28, 2.6]} material={rock("#a49d90")} />
        <Block at={[7.6, 0.07, 11]} size={[9, 0.12, 2.2]} material={paint("#2c3536")} />
        <Bench at={[-7.6, 0, 10.6]} long={3} />
      </Fixed>
      <Water at={[7.6, 0.16, 11]} w={4.48} d={1.08} color="#4f6466" deep="#2a3d41" />
      <Hedge seed={14} list={[{ at: [-12.7, 0, 5.8], size: [1.1, 1, 8.4] }, { at: [-12.7, 0, -4.6], size: [1.1, 1, 8.4] }, { at: [13, 0, -4.6], size: [1.1, 1, 8.4] }, { at: [13, 0, 5], size: [1.1, 1, 7] }]} />
      <Bollards list={[-4.8, 0.7].flatMap((x) => [9.6, 12].map((z): Vec => [x, 0, z]))} />
      <Passer name="Clara" path={PAST} start={0.7} />
      <Passer name="Priya" path={IN_AND_OUT} />
      <Passer name="Hugo" path={BESIDE} start={0.5} />
    </>
  );
});
const PAST = [[-14.2, 12.7], [14, 12.8], [14, 12.6], [-14.2, 12.5]] as const;
const IN_AND_OUT = [[-2.5, 9], [-2.5, 12.2], [-11, 12.1], [-11, 9.6], [-2.4, 9.4]] as const;
const BESIDE = [[-1.6, 12.2], [-1.6, 9.3], [1.6, 9.2], [11.9, 9], [12, -8], [11.7, -8], [11.6, 9.1], [1.6, 9.3]] as const;

const Trees = memo(function Trees() {
  return (
    <>
      <Tree at={[-13.2, 0, 11]} h={4.4} r={1.75} seed={71} stems={2} />
      <Tree at={[-13.6, 0, 0.6]} h={5.2} r={1.9} seed={72} />
      <Tree at={[13.9, 0, 0]} h={5} r={1.8} seed={73} />
      <Tree at={[13.7, 0, -8.4]} h={4.2} r={1.5} seed={74} stems={3} />
    </>
  );
});

export const stone: Design = {
  high: 5.8,
  lamps: [
    { at: [-4.4, 2.3, 3], strength: 13, reach: 9, up: true },
    { at: [4.4, 2.3, 3.2], strength: 13, reach: 9, up: true },
    { at: [-2, 2.6, 9.4], strength: 14, reach: 9 },
    { at: [7.6, 1.7, 10.8], strength: 8, reach: 8, color: "#cfe3e2" },
  ],
  Storey,
  Slab: () => <Plate at={[0, 0.005, 0]} w={EX - 0.01} d={EZ - 0.01} h={SLAB - 0.005} r={0.03} material={rock(STONE)} soft={0.012} />,
  Door,
  Roof,
  Plot,
  Trees,
};
