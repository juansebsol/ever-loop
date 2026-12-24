import { useEffect, useMemo } from "react";
import { CatmullRomCurve3, Color, MeshPhysicalMaterial, TubeGeometry, Vector3, type Material } from "three";
import { Box, once, Rod, type Vec } from "../kit.tsx";
import { lamp, mood } from "./materials.ts";
import { useRooms } from "./rooms.ts";
import { Bars, Block, Fixed, Glass, LAND, Plate, straight, type Bar } from "./shapes.tsx";

/** What stands around a house. */

/** The land is a thin plate, like under an architect's model. */
export const Base = ({ top, side = "#cfc8bb" }: { top: Material; side?: string }) => (
  <group position={[LAND.x, 0, LAND.z]}>
    <Plate at={[0, -0.12, 0]} w={LAND.w} d={LAND.d} h={0.12} r={0.12} material={top} soft={0.01} />
    <Plate at={[0, -0.62, 0]} w={LAND.w - 0.03} d={LAND.d - 0.03} h={0.5} r={0.1} color={side} soft={0.03} />
  </group>
);
export const Tube = ({ through, r, material }: { through: Vec[]; r: number; material: Material }) => (
  <mesh castShadow receiveShadow geometry={once(`ring ${through} ${r}`, () => new TubeGeometry(new CatmullRomCurve3(through.map((p) => new Vector3(...p)), true), 120, r, 14, true))} material={material} />
);

/** Water that moves a little. */
export function Water({ at, w, d, color, deep }: { at: Vec; w: number; d: number; color: string; deep: string }) {
  const material = useMemo(() => {
    const m = new MeshPhysicalMaterial({ color, roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { wTime: mood.time, wNight: mood.night, wDeep: { value: new Color(deep) } });
      sh.vertexShader = `varying vec3 wAt;\n${sh.vertexShader}`.replace("#include <begin_vertex>", "#include <begin_vertex>\nwAt = position;");
      sh.fragmentShader = `varying vec3 wAt; uniform float wTime, wNight; uniform vec3 wDeep;\n${sh.fragmentShader}`.replace(
        "#include <color_fragment>",
        `vec2 wp = wAt.xz * 1.5; float wl = 0.;
        for (int i = 0; i < 3; i++) { wp += vec2(sin(wp.y * 1.9 + wTime * .7), cos(wp.x * 1.6 - wTime * .6)) * .42; wl += pow(1. - abs(sin(wp.x + wp.y * .7)), 7.) / 3.; }
        diffuseColor.rgb = mix(wDeep, diffuseColor.rgb, .55 + .45 * sin(wAt.x * .7 + wAt.z)) + wl * .09;`,
      ).replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = diffuseColor.rgb * mix(.12, .75, wNight);");
    };
    m.customProgramCacheKey = () => "water";
    return m;
  }, [color, deep]);
  useEffect(() => () => material.dispose(), [material]);
  return <Plate at={at} w={w} d={d} h={0.06} r={0.02} material={material} soft={0.004} />;
}

/** Glass doors with the lobby behind them. x is their middle, z their outer side. */
export function Doors({ x, y, z, w, h, leaves = 4, seed, frame }: { x: number; y: number; z: number; w: number; h: number; leaves?: number; seed: number; frame: Material }) {
  const glass = useRooms(true, { seed, wide: 3, high: h });
  const bars = useMemo<Bar[]>(
    () => [
      ...Array.from({ length: leaves + 1 }, (_, k): Bar => ({ at: [-w / 2 + (k * w) / leaves, 0, 0.02], size: [0.06, h, 0.09] })),
      { at: [0, h - 0.06, 0.02], size: [w, 0.08, 0.1] },
      { at: [0, 0, 0.02], size: [w, 0.08, 0.1] },
      ...[-0.1, 0.1].map((dx): Bar => ({ at: [dx, h * 0.3, 0.1], size: [0.025, h * 0.42, 0.025] })),
    ],
    [],
  );
  return (
    <group position={[x, y, z]}>
      <Glass along={straight([-w / 2, 0], [w / 2, 0])} h={h} material={glass} />
      <Bars list={bars} material={frame} />
    </group>
  );
}

const DARK = "#2b2e31";

export const Bench = ({ at, long, wood = "#94704c" }: { at: Vec; long: number; wood?: string }) => (
  <group position={at}>
    {[-0.16, 0, 0.16].map((z) => <Box key={z} at={[0, 0.4, z]} size={[long, 0.05, 0.14]} color={wood} finish="wood" round={0.008} />)}
    {[-long / 2 + 0.3, long / 2 - 0.3].map((x) => <Box key={x} at={[x, 0, 0]} size={[0.06, 0.4, 0.44]} color={DARK} finish="satin" round={0.008} />)}
  </group>
);

/** A small table with two chairs. */
export const Table = ({ at, turn }: { at: Vec; turn: number }) => (
  <group position={at} rotation-y={turn}>
    <Rod r={0.03} h={0.72} color={DARK} finish="satin" />
    <Rod r={0.24} h={0.02} color={DARK} finish="satin" />
    <Rod at={[0, 0.72, 0]} r={0.4} h={0.03} color="#cfc8bb" finish="satin" />
    {[0, Math.PI].map((a) => (
      <group key={a} rotation-y={a}>
        <Box at={[0, 0.42, 0.68]} size={[0.44, 0.04, 0.42]} color="#3a3d40" finish="satin" round={0.02} />
        <Box at={[0, 0.46, 0.87]} size={[0.44, 0.36, 0.035]} color="#3a3d40" finish="satin" round={0.015} />
        {[-0.18, 0.18].flatMap((x) => [0.5, 0.86].map((z) => <Rod key={`${x} ${z}`} at={[x, 0, z]} r={0.012} h={0.43} color={DARK} sides={6} />))}
      </group>
    ))}
  </group>
);

/** Low lights beside a path. */
export const Bollards = ({ list }: { list: Vec[] }) => (
  <Fixed>
    {list.map(([x, y, z]) => (
      <group key={`${x} ${z}`} position={[x, y, z]}>
        <Box size={[0.1, 0.72, 0.1]} color={DARK} finish="satin" round={0.01} />
        <Block at={[0, 0.725, 0]} size={[0.1, 0.07, 0.1]} material={lamp("#ffe0b0", 5, 0.25)} />
      </group>
    ))}
  </Fixed>
);

/** A box of steel with earth in it. */
export const Planter = ({ at: [x, y, z], w, d, h, material }: { at: Vec; w: number; d: number; h: number; material: Material }) => (
  <>
    <Block at={[x, y, z]} size={[w, h, d]} material={material} />
    <Box at={[x, y + h - 0.04, z]} size={[w - 0.08, 0.06, d - 0.08]} color="#4a4034" />
  </>
);
