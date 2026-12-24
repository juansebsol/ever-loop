import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { BoxGeometry, EdgesGeometry, LineBasicMaterial, LineSegments, type Group } from "three";
import type { FloorInfo } from "../server/types.ts";
import type { DesignId, StyleId } from "../world/designs.ts";
import { LEVEL } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import type { Lamp } from "./building/design.ts";
import { LOOKS } from "./building/index.ts";
import { mood } from "./building/materials.ts";
import { PasserStyle } from "./building/Passer.tsx";
import { SLAB, X, Z } from "./building/shapes.tsx";
import { once, type Vec } from "./kit.tsx";
import { PEOPLE } from "./people/index.ts";

/**
 * The building from outside, in the design the owner chose. The floor that is open
 * stands at height 0; those below it stay where they are, and everything above it is
 * lifted off like the lid of a box. Whoever works on a closed floor has the light on.
 */

/** A room begins so far above the underside of its floor of the building. */
const UNDER = 0.2 + SLAB;
/** How high the lid goes: out of sight. */
const AWAY = 26;

/** Where the building stands: the ground is so far below the floor that is open. */
export const groundOf = (stage: Stage): number => -stage.level * LEVEL - UNDER;
/** From the ground to the highest thing on the roof. */
export const heightOf = (stage: Stage, design: DesignId): number => Math.max(1, stage.storeys.length) * LEVEL + LOOKS[design].high;

/** The windows of the ground floor throw light on the land while someone works there. */
const WINDOWS: readonly Lamp[] = [
  { at: [0, 2.8, Z + 3.4], strength: 14, reach: 11 },
  { at: [X + 3.2, 2.8, -0.5], strength: 11, reach: 10 },
];

/** Everything outside that throws light. */
export const lampsOf = (stage: Stage, design: DesignId): readonly Lamp[] => (stage.storeys[0]?.atWork.length ? [...LOOKS[design].lamps, ...WINDOWS] : LOOKS[design].lamps);

export interface BuildingProps {
  stage: Stage;
  design: DesignId;
  /** How the people around it look. */
  style: StyleId;
  dark: boolean;
  /** The floor whose name is pointed at. The building itself is only looked at. */
  hovered: string | null;
}

/** So many seconds the people around the building take to fade away. */
const LEAVE = 0.4;

/** From this height on, an open floor looks over the trees. */
const OVER_TREES = 2;

/** The place for one more floor, below the roof that makes room for it. */
function Free({ dark }: { dark: boolean }) {
  const lines = useMemo(() => new LineSegments(once("edges", () => new EdgesGeometry(new BoxGeometry(X * 2, LEVEL - 0.2, Z * 2)))), []);
  const material = useMemo(() => new LineBasicMaterial({ color: dark ? "#dfe5f0" : "#3a4150" }), [dark]);
  useEffect(() => () => material.dispose(), [material]);
  lines.material = material;
  return <primitive object={lines} position={[0, LEVEL / 2, 0]} raycast={() => {}} />;
}

export const ADD = "add a floor";

export function Building({ stage, design, style, dark, hovered }: BuildingProps) {
  const { storeys, level } = stage;
  const { Storey, Slab, Door, Roof, Plot, Trees } = LOOKS[design];
  const house = useRef<Group>(null!);
  const lid = useRef<Group>(null!);
  const roof = useRef<Group>(null!);
  const free = useRef<Group>(null!);
  const trees = useRef<Group>(null!);
  const drawers = useRef(new Map<string, Group>());
  const top = storeys.length * LEVEL;
  useFrame((_, delta) => {
    house.current.position.y = groundOf(stage);
    const k = stage.lid;
    lid.current.position.y = k * k * (0.35 + 0.65 * k) * AWAY;
    lid.current.visible = k < 1;
    // They would stand between the owner and a low floor.
    const grown = stage.level < OVER_TREES ? 1 - k : 1;
    trees.current.visible = grown > 0;
    trees.current.scale.y = Math.max(grown, 0.001);
    // On an open floor only its own team is seen. The others are back when the house is nearly closed.
    const seen = stage.going === null && k < 0.6 ? 1 : 0;
    mood.people.value += Math.max(-delta / LEAVE, Math.min(delta / LEAVE, seen - mood.people.value));
    // The floor pointed at comes out a little, like a drawer.
    const ease = Math.min(1, delta * 9);
    for (const [id, g] of drawers.current) g.position.z += ((id === hovered && stage.going === null ? 0.7 : 0) - g.position.z) * ease;
    const up = roof.current.position;
    up.y += ((hovered === ADD && stage.going === null ? LEVEL : 0) - up.y) * ease;
    free.current.visible = up.y > LEVEL * 0.6;
  });
  const storey = (f: FloorInfo, i: number): ReactNode => (
    <group key={f.id} position-y={i * LEVEL}>
      <group ref={(g) => void (g ? drawers.current.set(f.id, g) : drawers.current.delete(f.id))}>
        <Storey i={i} lit={f.atWork.length > 0} />
        {i === 0 && <Door />}
      </group>
    </group>
  );
  return (
    <PasserStyle value={PEOPLE[style]}>
      <group ref={house} key={design}>
        <Plot />
        <group ref={trees}>
          <Trees />
        </group>
        <group position-y={level * LEVEL}>
          <Slab />
        </group>
        {storeys.slice(0, level).map(storey)}
        <group ref={lid}>
          {storeys.slice(level).map((f, i) => storey(f, level + i))}
          <group position-y={top}>
            <group ref={roof}>
              <Roof n={storeys.length} />
            </group>
            <group ref={free} visible={false}>
              <Free dark={dark} />
            </group>
          </group>
        </group>
      </group>
    </PasserStyle>
  );
}

/** Where the name of a floor is shown: beside the corner of the house that is furthest to the right. */
export const beside = (stage: Stage, i: number): Vec => [X + 0.9, groundOf(stage) + (i + 0.5) * LEVEL, -Z - 0.6];
