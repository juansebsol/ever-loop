"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Fog, PCFShadowMap, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { StepIcon } from "../ui/bits.tsx";
import { ROLE_COLORS } from "../world/look.ts";
import { ROOM } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import { Person, seatOf } from "./Person.tsx";
import { Mat, Room, THING_AT, type Thing } from "./Room.tsx";

/** Room the panels take at the edges, in pixels. The office is centered in what is left. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface SceneProps {
  stage: Stage;
  insets: Insets;
  chosen: string | null;
  /** Fewer movements, for people who asked their computer for that. */
  still: boolean;
  things: Record<Thing, string>;
  onChoose(name: string): void;
  onThing(thing: Thing): void;
  /** The message in a bubble was clicked. */
  onMessage(id: string): void;
  /** Something changed that is shown outside the 3D view. */
  onChange(): void;
}

const FONT = '"Gabarito Variable", sans-serif';

export function Scene(props: SceneProps) {
  const { stage, chosen, things, onChoose, onMessage } = props;
  const [, redraw] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [thing, setThing] = useState<Thing | null>(null);
  const [font, setFont] = useState("sans-serif");
  const labels = useRef(new Map<string, HTMLElement>());
  const { world } = stage;

  useEffect(() => {
    let current = true;
    void document.fonts.load(`600 72px ${FONT}`).then(() => current && setFont(FONT));
    return () => void (current = false);
  }, []);

  // The room moves under a mouse that stays where it is, so nothing is pointed at any more.
  useEffect(() => {
    const clear = () => (setHovered(null), setThing(null));
    clear();
    const settled = setTimeout(clear, 900);
    return () => clearTimeout(settled);
  }, [props.insets, chosen]);

  const label = (name: string) => (el: HTMLElement | null) => {
    if (el) labels.current.set(name, el);
    else labels.current.delete(name);
  };

  return (
    <div className="scene" data-pointing={hovered !== null || thing !== null}>
      <Canvas shadows={{ type: PCFShadowMap }} flat dpr={[1, 2]} camera={{ fov: 26, near: 1, far: 260, position: [14, 18, 22] }}>
        <Loop {...props} labels={labels} onRedraw={() => redraw((n) => n + 1)} />
        <Rig stage={stage} insets={props.insets} chosen={chosen} />
        <color attach="background" args={["#23695c"]} />
        <fog attach="fog" args={["#23695c", 48, 95]} />
        <hemisphereLight args={["#f2fbff", "#8a9f86", 1.75]} />
        <directionalLight position={[9, 17, 11]} intensity={2.1} color="#fff3dc" castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.03} shadow-camera-left={-14} shadow-camera-right={14} shadow-camera-top={12} shadow-camera-bottom={-12} shadow-camera-far={50} />
        <Mat />
        <Room
          world={world}
          busy={new Set([...world.actors.values()].flatMap((a) => (a.desk && a.state === "working" ? [a.desk.id] : [])))}
          board={world.board}
          font={font}
          onThing={props.onThing}
          onHover={setThing}
        />
        {[...world.actors.values()].map((a) => (
          <Person key={a.name} actor={a} chosen={a.name === chosen} still={props.still} onChoose={() => onChoose(a.name)} onHover={(over) => setHovered(over ? a.name : null)} />
        ))}
      </Canvas>
      <div className="labels">
        {[...world.actors.values()].map((a) => (
          <div key={a.name} ref={label(a.name)} className="label" data-front={hovered === a.name || a.name === chosen || a.bubble !== null} data-quiet={a.state === "done" && world.actors.size > CROWD}>
            {a.bubble ? (
              <button type="button" className="bubble" data-owner={a.bubble.owner} onClick={() => onMessage(a.bubble!.id)}>
                <strong style={{ "--role": ROLE_COLORS[a.role] } as React.CSSProperties}>{a.bubble.owner ? "You" : a.name}</strong>
                {a.bubble.text}
              </button>
            ) : (
              <span className="tag" style={{ "--role": ROLE_COLORS[a.role] } as React.CSSProperties}>
                {a.name}
                <StepIcon doing={a.doing} state={a.state} />
                {hovered === a.name && a.doing && <em>{a.doing}</em>}
              </span>
            )}
          </div>
        ))}
        {thing && (
          <div key={thing} ref={label(`thing ${thing}`)} className="label" data-front>
            <span className="tag" data-thing>
              {things[thing]}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** From this many people on, those who rest show their name only when pointed at. */
const CROWD = 8;

const DROP = { chair: 0, sofa: 0.06, armchair: 0.06, beanbag: 0.2 };

/** Lets time pass, and keeps names and bubbles above heads. */
function Loop({ stage, insets, still, labels, onRedraw, onChange }: SceneProps & { labels: RefObject<Map<string, HTMLElement>>; onRedraw(): void }) {
  const shown = useRef("");
  const version = useRef(-1);
  const at = useMemo(() => new Vector3(), []);
  const lifted = useMemo(() => new WeakMap<HTMLElement, number>(), []);
  const { camera, size } = useThree();
  useFrame((_, delta) => {
    const { world } = stage;
    world.still = still;
    stage.tick(delta);
    const now = [world.version, world.board, ...[...world.actors.values()].map((a) => `${a.name} ${a.bubble?.id} ${a.state} ${a.doing} ${a.desk?.id}`)].join("|");
    if (now !== shown.current) {
      shown.current = now;
      onRedraw();
    }
    if (stage.version !== version.current) {
      version.current = stage.version;
      onChange();
    }
    const placed: Array<{ el: HTMLElement; x: number; y: number; w: number; h: number; z: number; front: boolean }> = [];
    for (const [name, el] of labels.current) {
      const a = world.actors.get(name);
      if (a) {
        const seat = seatOf(a);
        at.set(a.x, 1.6 - (seat ? DROP[seat] : 0), a.z);
      } else if (name.startsWith("thing ")) at.set(...THING_AT[name.slice(6) as Thing]);
      else continue;
      at.project(camera);
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      let x = (at.x * 0.5 + 0.5) * size.width;
      let y = (0.5 - at.y * 0.5) * size.height;
      // What is said stays readable at the edges.
      if (a?.bubble) {
        x = Math.min(Math.max(x, w / 2 + 8), size.width - insets.right - w / 2 - 8);
        y = Math.max(y, insets.top + h);
      }
      placed.push({ el, x, y, w, h, z: at.z, front: el.dataset.front === "true" });
    }
    // Names do not cover each other: the one further back moves up.
    placed.sort((a, b) => b.y - a.y);
    placed.forEach((l, i) => {
      let y = l.y;
      for (const other of placed.slice(0, i)) if (Math.abs(l.x - other.x) < (l.w + other.w) / 2 + 3 && y > other.y - other.h - 3 && y - l.h < other.y) y = other.y - other.h - 3;
      const up = (lifted.get(l.el) ?? 0) + (l.y - y - (lifted.get(l.el) ?? 0)) * Math.min(1, delta * 10);
      lifted.set(l.el, up);
      l.y = l.y - up;
      l.el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px) translate(-50%, -100%)`;
      l.el.style.zIndex = String(Math.round((1 - l.z) * 1e5) + (l.front ? 1e5 : 0));
    });
  });
  return null;
}

const MIDDLE = new Vector3(0, 0.6, 0);
/** On a tall screen the long side of the room goes up instead of across. */
const direction = (width: number, height: number) => (width < height * 0.9 ? new Vector3().setFromSphericalCoords(1, 0.72, 1.12) : new Vector3().setFromSphericalCoords(1, 0.93, 0.6));
const CLEAR_AIR = 12;

/** The camera: shows the whole office, or goes to someone who was chosen. */
function Rig({ stage, insets, chosen }: { stage: Stage; insets: Insets; chosen: string | null }) {
  const { gl, size } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  const controls = useRef<OrbitControls | null>(null);
  const goal = useRef<{ name: string | null } | null>({ name: null });
  const offset = useRef({ x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 });
  const first = useRef(true);

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    controls.current = c;
    c.target.copy(MIDDLE);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.minDistance = 7;
    c.maxDistance = 130;
    c.minPolarAngle = 0.35;
    c.maxPolarAngle = 1.35;
    // The open sides stay in front.
    c.minAzimuthAngle = -0.35;
    c.maxAzimuthAngle = Math.PI / 2 + 0.2;
    camera.position.copy(direction(size.width, size.height)).multiplyScalar(40).add(MIDDLE);
    const taken = () => (goal.current = null);
    c.addEventListener("start", taken);
    return () => c.dispose();
  }, [camera, gl]);

  useEffect(() => void (goal.current = { name: chosen }), [chosen]);
  // Another size or another panel: show the whole office again, unless the owner looks at something.
  useEffect(() => void (goal.current ??= first.current ? { name: null } : null), [size.width, size.height]);

  useFrame((_, delta) => {
    const c = controls.current;
    if (!c) return;
    const ease = first.current ? 1 : 1 - Math.exp(-delta * 5);
    const o = offset.current;
    o.x += ((insets.right - insets.left) / 2 - o.x) * ease;
    o.y += ((insets.bottom - insets.top) / 2 - o.y) * ease;
    camera.setViewOffset(size.width, size.height, o.x, o.y, size.width, size.height);
    if (goal.current) {
      const a = goal.current.name === null ? undefined : stage.world.actors.get(goal.current.name);
      const target = a ? new Vector3(a.x, 0.8, a.z) : MIDDLE;
      const whole = direction(size.width, size.height);
      const distance = a ? 15 : fit(whole, size.width - insets.right - insets.left, size.height - insets.top - insets.bottom, size.height, camera.fov);
      const from = camera.position.clone().sub(c.target);
      if (!a) from.normalize().lerp(whole, ease).setLength(camera.position.distanceTo(c.target));
      c.target.lerp(target, ease);
      from.setLength(from.length() + (distance - from.length()) * ease);
      camera.position.copy(c.target).add(from);
    }
    first.current = false;
    c.update();
    // The mat fades out behind the room, however far away the camera is.
    if (scene.fog instanceof Fog) {
      scene.fog.near = c.getDistance() + CLEAR_AIR;
      scene.fog.far = scene.fog.near + 48;
    }
  });
  return null;
}

/** How far away the camera has to be for the whole room to fit into the free part of the view. */
export function fit(from: Vector3, width: number, height: number, full: number, fov: number): number {
  const eye = new PerspectiveCamera(fov, 1, 1, 200);
  const perPixel = (2 * Math.tan((fov * Math.PI) / 360)) / full;
  const corners = [ROOM.left - 0.3, ROOM.right + 0.3].flatMap((x) => [-0.6, ROOM.height + 0.3].flatMap((y) => [ROOM.back - 0.3, ROOM.front + 0.3].map((z) => new Vector3(x, y, z))));
  for (let d = 16; d < 120; d += 0.5) {
    eye.position.copy(from).multiplyScalar(d).add(MIDDLE);
    eye.lookAt(MIDDLE);
    eye.updateMatrixWorld();
    const fits = corners.every((corner) => {
      const v = corner.clone().applyMatrix4(eye.matrixWorldInverse);
      return Math.abs(v.x / -v.z) < (width / 2) * perPixel && Math.abs(v.y / -v.z) < (height / 2) * perPixel;
    });
    if (fits) return d;
  }
  return 120;
}
