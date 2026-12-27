import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { Euler, Matrix4, Mesh, MeshPhysicalMaterial, Quaternion, Vector3, type Group } from "three";
import { colorOf } from "../world/look.ts";
import { FURNITURE, GAME } from "../world/plan.ts";
import { field, FIELDS, TOP } from "../world/race.ts";
import type { World } from "../world/world.ts";
import { LIVE } from "./fuse.ts";
import { Ball, Box, drawn, once, paint, Rod, Turned, type Vec } from "./kit.tsx";

/** The round table with the board game of those who rest, and their stools. `world/race.ts` has its rules. */

const INK = "#24282f";
const CHAIRS = [0, 1, 2, 3] as const;

/** As wide as the board, and what is printed on it. */
const BOARD = 0.388;
const printed = () => {
  const size = 1400;
  return drawn(size, size, (c) => {
    const at = ({ x, z }: { x: number; z: number }) => [((x - GAME.x) / BOARD / 2 + 0.5) * size, ((z - GAME.z) / BOARD / 2 + 0.5) * size] as const;
    const m = (meters: number) => (meters / BOARD / 2) * size;
    const [cream, gold] = ["#efe7d6", "#d9a54a"];
    c.fillStyle = "#25373d";
    c.fillRect(0, 0, size, size);
    c.lineCap = c.lineJoin = "round";
    const ring = (r: number, w: number, color: string) => {
      c.lineWidth = m(w);
      c.strokeStyle = color;
      c.beginPath();
      c.arc(size / 2, size / 2, m(r), 0, Math.PI * 2);
      c.stroke();
    };
    ring(0.378, 0.0022, gold);
    ring(0.16, 0.0016, "#5d7076");
    // The sign of the house.
    c.strokeStyle = gold;
    c.lineWidth = m(0.012);
    c.beginPath();
    for (let i = 0; i <= 120; i++) {
      const t = (i / 120) * Math.PI * 2;
      const k = m(0.085) / (1 + Math.sin(t) ** 2);
      c.lineTo(size / 2 + k * Math.cos(t), size / 2 + k * Math.sin(t) * Math.cos(t) * 1.25);
    }
    c.closePath();
    c.stroke();
    for (const chair of CHAIRS) {
      const fields = Array.from({ length: FIELDS }, (_, n) => at(field(chair, n)));
      c.strokeStyle = "#5d7076";
      c.lineWidth = m(0.003);
      c.beginPath();
      for (const [x, y] of fields) c.lineTo(x, y);
      c.stroke();
      fields.forEach(([x, y], n) => {
        const ends = n === FIELDS - 1;
        c.fillStyle = ends ? gold : cream;
        c.beginPath();
        c.arc(x, y, m(ends ? 0.0155 : 0.0128), 0, Math.PI * 2);
        c.fill();
        if (n) return;
        c.strokeStyle = gold;
        c.lineWidth = m(0.0028);
        c.beginPath();
        c.arc(x, y, m(0.0165), 0, Math.PI * 2);
        c.stroke();
      });
    }
  });
};

/** The faces of a die by their numbers: how each of them comes to the top, and where it is before. */
const FACES: ReadonlyArray<Vec> = [[0, 0, 0], [-Math.PI / 2, 0, 0], [0, 0, Math.PI / 2], [0, 0, -Math.PI / 2], [Math.PI / 2, 0, 0], [Math.PI, 0, 0]];
const PIPS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0, 0]],
  [[-1, -1], [1, 1]],
  [[-1, -1], [0, 0], [1, 1]],
  [[-1, -1], [1, 1], [-1, 1], [1, -1]],
  [[-1, -1], [1, 1], [-1, 1], [1, -1], [0, 0]],
  [[-1, -1], [1, 1], [-1, 1], [1, -1], [-1, 0], [1, 0]],
];
const DIE = 0.026;

export function BoardGame({ world: { race, actors } }: { world: World }) {
  const pieces = useRef<Array<Group | null>>([]);
  const dies = useRef<Array<Group | null>>([]);
  const owners = useRef<Array<string | null>>([]);
  const [q, axis, m] = useMemo(() => [new Quaternion(), new Vector3(), new Matrix4()], []);
  const top = useMemo(() => new MeshPhysicalMaterial({ map: once("board game", printed), roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4 }), []);
  useFrame((_, delta) => {
    for (const chair of CHAIRS) {
      const [piece, die] = [pieces.current[chair]!, dies.current[chair]!];
      const at = race.piece(chair);
      piece.visible = at !== null;
      if (at) {
        const owner = race.players[chair]!.name;
        const came = owners.current[chair] !== owner;
        if (came) piece.traverse((o) => o instanceof Mesh && (o.material = paint(colorOf(actors.get(owner)!), "gloss")));
        owners.current[chair] = owner;
        // Without a hand it does not jump, for example when somebody was called away in the middle of a move.
        const by = came || race.hand(chair)?.sure === 1 ? 1 : 1 - Math.exp(-delta * 8);
        piece.position.lerp(axis.set(at.x - GAME.x, at.y, at.z - GAME.z), by);
      } else owners.current[chair] = null;

      const lies = race.die(chair);
      die.visible = lies !== null;
      if (!lies) continue;
      const [x, y, z] = FACES[lies.shows - 1]!;
      die.rotation.set(x, y, z);
      die.quaternion.premultiply(q.setFromAxisAngle(axis.set(0, 1, 0), lies.lies)).premultiply(q.setFromAxisAngle(axis.set(Math.cos(lies.lies), 0, Math.sin(lies.lies)), lies.rolls));
      // On an edge its middle is higher than on a face.
      const e = m.makeRotationFromQuaternion(die.quaternion).elements;
      die.position.set(lies.x - GAME.x, lies.y + (DIE / 2) * (Math.abs(e[1]) + Math.abs(e[5]) + Math.abs(e[9])), lies.z - GAME.z);
    }
  });
  return (
    <group position={[GAME.x, 0, GAME.z]}>
      {FURNITURE.poufs.map((p) => (
        <Turned key={`${p.x} ${p.z}`} at={[p.x - GAME.x, 0, p.z - GAME.z]} line={[[0.001, 0], [0.22, 0], [0.252, 0.03], [0.262, 0.2], [0.252, 0.37], [0.21, 0.41], [0.001, 0.418]]} color="#b3a692" finish="cloth" />
      ))}
      <Rod at={[0, GAME.top - 0.034, 0]} r={GAME.r} h={0.034} color="#7b5a41" finish="wood" sides={96} />
      <Turned line={[[0.001, 0], [0.2, 0], [0.205, 0.012], [0.12, 0.03], [0.045, 0.08], [0.036, 0.24], [0.05, 0.4], [0.12, GAME.top - 0.034]]} color={INK} finish="satin" />
      <Rod at={[0, GAME.top, 0]} r={BOARD + 0.003} h={TOP - GAME.top - 0.0005} color="#1b282d" finish="satin" sides={96} />
      <mesh position-y={TOP} rotation-x={-Math.PI / 2} material={top} receiveShadow>
        <circleGeometry args={[BOARD, 96]} />
      </mesh>
      {CHAIRS.map((chair) => (
        <group key={chair} ref={(g) => void (pieces.current[chair] = g)} userData={LIVE}>
          <Turned line={[[0.001, 0], [0.0135, 0], [0.0135, 0.004], [0.007, 0.012], [0.0048, 0.026], [0.0075, 0.03], [0.001, 0.032]]} color="#f3f0ea" finish="gloss" />
          <Ball at={[0, 0.037, 0]} r={0.0088} color="#f3f0ea" finish="gloss" />
        </group>
      ))}
      {CHAIRS.map((chair) => (
        <group key={chair} ref={(g) => void (dies.current[chair] = g)} userData={LIVE}>
          <Box at={[0, -DIE / 2, 0]} size={[DIE, DIE, DIE]} color="#f6f2e9" finish="gloss" round={0.004} />
          {PIPS.map((pips, i) => {
            // Where this face is now, is where it comes to the top from.
            const [x, , z] = FACES[i]!;
            return (
              <group key={i} rotation={new Euler().setFromQuaternion(new Quaternion().setFromEuler(new Euler(x, 0, z)).invert())}>
                {pips.map(([px, pz]) => (
                  <Rod key={`${px} ${pz}`} at={[px * 0.0068, DIE / 2 - 0.0008, pz * 0.0068]} r={0.0024} h={0.0012} color={INK} sides={12} castShadow={false} />
                ))}
              </group>
            );
          })}
        </group>
      ))}
    </group>
  );
}
