"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { PCFShadowMap, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { pictureAt } from "../ui/api.ts";
import { StepIcon } from "../ui/bits.tsx";
import type { Light } from "../world/light.ts";
import { ROLE_COLORS } from "../world/look.ts";
import { DESKS, ROOM } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import { Lighting } from "./Light.tsx";
import { Person, topOf } from "./Person.tsx";
import { Room, THING_AT, type Thing } from "./Room.tsx";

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
  light: Light;
  chosen: string | null;
  /** Fewer movements, for people who asked their computer for that. */
  still: boolean;
  things: Record<Thing, string>;
  /** Counts up when the whole office should be shown again. */
  home: number;
  /** Whether the owner moved the camera, or it is back where it belongs. */
  onMoved(moved: boolean): void;
  onChoose(name: string): void;
  onThing(thing: Thing): void;
  /** The computer of this person was clicked. */
  onComputer(name: string): void;
  /** The message in a bubble was clicked. */
  onMessage(id: string): void;
  /** Something changed that is shown outside the 3D view. */
  onChange(): void;
  /** The room is drawn, and runs smoothly from here on. */
  onReady(): void;
}

const FONT = '"Mona Sans Variable", sans-serif';

export function Scene(props: SceneProps) {
  const { stage, chosen, things, onChoose, onMessage } = props;
  const [, redraw] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [thing, setThing] = useState<Thing | null>(null);
  /** The desk whose computer is pointed at. */
  const [desk, setDesk] = useState<string | null>(null);
  const [font, setFont] = useState("sans-serif");
  const [sharpness, setSharpness] = useState(2);
  const labels = useRef(new Map<string, HTMLElement>());
  const { world } = stage;
  const computers = new Map(
    [...stage.computers()].map(([id, name]) => {
      const picture = stage.pictures.get(name);
      return [id, { name, picture: picture ? pictureAt(stage.session!.id, picture.id) : null }];
    }),
  );

  useEffect(() => {
    let current = true;
    void document.fonts.load(`600 72px ${FONT}`).then(() => current && setFont(FONT));
    return () => void (current = false);
  }, []);

  // The room moves under a mouse that stays where it is, so nothing is pointed at any more.
  useEffect(() => {
    const clear = () => (setHovered(null), setThing(null), setDesk(null));
    clear();
    const settled = setTimeout(clear, 900);
    return () => clearTimeout(settled);
  }, [props.insets, chosen]);

  const label = (name: string) => (el: HTMLElement | null) => {
    if (el) labels.current.set(name, el);
    else labels.current.delete(name);
  };

  return (
    <div className="scene" data-pointing={hovered !== null || thing !== null || desk !== null}>
      <Canvas shadows={{ type: PCFShadowMap }} gl={{ antialias: false, powerPreference: "high-performance" }} dpr={[1, sharpness]} camera={{ fov: 21, near: 4, far: 220, position: [14, 18, 22] }}>
        <Loop {...props} labels={labels} onRedraw={() => redraw((n) => n + 1)} />
        <Rig {...props} />
        <Pace sharpness={sharpness} onSharpness={setSharpness} />
        <Lighting goal={props.light} world={world} />
        <Room
          world={world}
          busy={new Set([...world.actors.values()].flatMap((a) => (a.desk && a.state === "working" ? [a.desk.id] : [])))}
          board={world.board}
          font={font}
          computers={computers}
          onThing={props.onThing}
          onComputer={props.onComputer}
          onHover={setThing}
          onDesk={setDesk}
        />
        {[...world.actors.values()].map((a) => (
          <Person key={a.name} actor={a} chosen={a.name === chosen} still={props.still} onChoose={() => onChoose(a.name)} onHover={(over) => setHovered(over ? a.name : null)} />
        ))}
      </Canvas>
      <div className="labels">
        {[...world.actors.values()].filter((a) => a.queues <= 0).map((a) => (
          <div key={a.name} ref={label(a.name)} className="label" data-front={hovered === a.name || a.name === chosen || a.bubble !== null} data-quiet={a.state === "done" && world.actors.size > CROWD}>
            {a.bubble ? (
              <button type="button" className="bubble" data-owner={a.bubble.owner} onClick={() => onMessage(a.bubble!.id)}>
                <strong style={{ "--role": ROLE_COLORS[a.role] } as React.CSSProperties}>{a.bubble.owner ? "You" : a.name}</strong>
                {a.bubble.text}
              </button>
            ) : (
              // Not a stop for the Tab key: the list on the left has the same people.
              <button
                type="button"
                className="tag"
                tabIndex={-1}
                style={{ "--role": ROLE_COLORS[a.role] } as React.CSSProperties}
                onClick={() => onChoose(a.name)}
                onPointerEnter={() => setHovered(a.name)}
                onPointerLeave={() => setHovered(null)}
              >
                {a.name}
                <StepIcon doing={a.doing} state={a.state} />
                {hovered === a.name && a.doing && <em>{a.doing}</em>}
              </button>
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
        {desk && computers.has(desk) && (
          <div key={desk} ref={label(`desk ${desk}`)} className="label" data-front>
            <span className="tag" data-thing>
              {computers.get(desk)!.name}'s computer
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** From this many people on, those who rest show their name only when pointed at. */
const CROWD = 8;

/** Lets time pass, and keeps names and bubbles above heads. */
function Loop({ stage, insets, still, labels, onRedraw, onChange, onReady }: SceneProps & { labels: RefObject<Map<string, HTMLElement>>; onRedraw(): void }) {
  const shown = useRef("");
  const version = useRef(-1);
  const drawn = useRef(0);
  const at = useMemo(() => new Vector3(), []);
  const lifted = useMemo(() => new WeakMap<HTMLElement, number>(), []);
  const { camera, size } = useThree();
  useFrame((_, delta) => {
    const { world } = stage;
    // The first pictures take long, because everything is sent to the graphics chip.
    if (++drawn.current === 6) onReady();
    world.still = still;
    stage.tick(delta);
    const now = [world.version, world.board, ...[...world.actors.values()].map((a) => `${a.name} ${a.bubble?.id} ${a.state} ${a.doing} ${a.desk?.id}`), ...[...stage.pictures.values()].map((p) => p.id)].join("|");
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
        at.set(a.x, topOf(a), a.z);
      } else if (name.startsWith("desk ")) {
        const d = DESKS.find((x) => x.id === name.slice(5))!;
        at.set(d.x, 1.3, d.z);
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

/** On a slow computer the picture gets less sharp, so that it stays smooth. */
function Pace({ sharpness, onSharpness }: { sharpness: number; onSharpness(sharpness: number): void }) {
  const seen = useRef({ pictures: 0, seconds: 0, before: 0, done: false });
  useFrame((_, delta) => {
    const s = seen.current;
    // Nothing is drawn while the tab is hidden.
    if (s.done || delta > 0.25) return;
    // The first ones after a change are always slow.
    if (++s.pictures > 30) s.seconds += delta;
    if (s.pictures < 150) return;
    const each = s.seconds / (s.pictures - 30);
    s.pictures = s.seconds = 0;
    if (s.before && each > s.before * 0.9) {
      // It did not help, so sharpness was not the reason.
      s.done = true;
      onSharpness(sharpness + 0.5);
    } else if (each > 1 / 45 && sharpness > 1) {
      s.before = each;
      onSharpness(sharpness - 0.5);
    } else s.done = s.before > 0;
  });
  return null;
}

const MIDDLE = new Vector3(0, 0.6, 0);
const UP = new Vector3(0, 1, 0);
/** On a tall screen the long side of the room goes up instead of across. */
const direction = (width: number, height: number) => (width < height * 0.9 ? new Vector3().setFromSphericalCoords(1, 0.72, 1.12) : new Vector3().setFromSphericalCoords(1, 1.0, 0.62));

/** The camera: shows the whole office, or goes to someone who was chosen. */
function Rig({ stage, insets, chosen, still, home, onMoved }: Pick<SceneProps, "stage" | "insets" | "chosen" | "still" | "home" | "onMoved">) {
  const { gl, size } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const controls = useRef<OrbitControls | null>(null);
  const goal = useRef<{ name: string | null } | null>({ name: null });
  const offset = useRef({ x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 });
  const first = useRef(true);
  /** Goes from 1 to 0 while the camera comes in. */
  const opening = useRef(0);

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    controls.current = c;
    c.target.copy(MIDDLE);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.minDistance = 8;
    c.maxDistance = 150;
    c.minPolarAngle = 0.35;
    c.maxPolarAngle = 1.35;
    // The open sides stay in front.
    c.minAzimuthAngle = -0.35;
    c.maxAzimuthAngle = Math.PI / 2 + 0.2;
    camera.position.copy(direction(size.width, size.height)).multiplyScalar(40).add(MIDDLE);
    if (!still) opening.current = 1;
    // The owner looks around. A click alone does not count.
    const el = gl.domElement;
    let down: { x: number; y: number } | null = null;
    const taken = () => {
      if (!goal.current) return;
      goal.current = null;
      onMoved(true);
    };
    const press = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const move = (e: PointerEvent) => down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 && taken();
    const release = () => (down = null);
    el.addEventListener("pointerdown", press);
    el.addEventListener("wheel", taken, { passive: true });
    addEventListener("pointermove", move);
    addEventListener("pointerup", release);
    addEventListener("pointercancel", release);
    return () => {
      c.dispose();
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("wheel", taken);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
    };
  }, [camera, gl, onMoved]);

  useEffect(() => {
    goal.current = { name: chosen };
    onMoved(false);
  }, [chosen, home, onMoved]);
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
      const distance = a ? 14 : fit(whole, size.width - insets.right - insets.left, size.height - insets.top - insets.bottom, size.height, camera.fov);
      const from = camera.position.clone().sub(c.target);
      if (!a) from.normalize().lerp(whole, ease).setLength(camera.position.distanceTo(c.target));
      c.target.lerp(target, ease);
      from.setLength(from.length() + (distance - from.length()) * ease);
      camera.position.copy(c.target).add(from);
    }
    first.current = false;
    if (opening.current > 0) {
      if (!stage.shut) opening.current = Math.max(0, opening.current - Math.min(delta, 0.05) / 2.2);
      const far = opening.current ** 3;
      const whole = direction(size.width, size.height);
      const to = fit(whole, size.width - insets.right - insets.left, size.height - insets.top - insets.bottom, size.height, camera.fov);
      camera.position.copy(whole.applyAxisAngle(UP, -0.5 * far)).multiplyScalar(to * (1 + far * 0.35)).add(MIDDLE);
    }
    c.update();
  });
  return null;
}

/** How far away the camera has to be for the whole room to fit into the free part of the view. */
export function fit(from: Vector3, width: number, height: number, full: number, fov: number): number {
  const eye = new PerspectiveCamera(fov, 1, 1, 220);
  const perPixel = (2 * Math.tan((fov * Math.PI) / 360)) / full;
  const corners = [ROOM.left - 0.3, ROOM.right + 0.3].flatMap((x) => [-0.6, ROOM.height + 0.3].flatMap((y) => [ROOM.back - 0.3, ROOM.front + 0.3].map((z) => new Vector3(x, y, z))));
  for (let d = 18; d < 150; d += 0.5) {
    eye.position.copy(from).multiplyScalar(d).add(MIDDLE);
    eye.lookAt(MIDDLE);
    eye.updateMatrixWorld();
    const fits = corners.every((corner) => {
      const v = corner.clone().applyMatrix4(eye.matrixWorldInverse);
      return Math.abs(v.x / -v.z) < (width / 2) * perPixel && Math.abs(v.y / -v.z) < (height / 2) * perPixel;
    });
    if (fits) return d;
  }
  return 150;
}
