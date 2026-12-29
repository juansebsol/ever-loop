"use client";

import { Canvas, events, useFrame, useThree } from "@react-three/fiber";
import { PhoneCall } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { PCFShadowMap, PerspectiveCamera, Vector3, type Group } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { pictureAt } from "../ui/api.ts";
import { StepIcon } from "../ui/bits.tsx";
import type { FloorInfo } from "../server/types.ts";
import type { BoardId, DesignId, StyleId } from "../world/designs.ts";
import { isDark, type Light } from "../world/light.ts";
import { calledOn, colorOf } from "../world/look.ts";
import { LEVEL, ROOM, WALL } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import { ADD, beside, Building, groundOf, heightOf } from "./Building.tsx";
import { LAND, X, Z } from "./building/shapes.tsx";
import { Lighting } from "./Light.tsx";
import { PEOPLE } from "./people/index.ts";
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
  /** The light on a floor, and around the whole building. */
  light: Light;
  daylight: Light;
  design: DesignId;
  style: StyleId;
  board: BoardId;
  chosen: string | null;
  /** The camera goes to the board on the wall. */
  facing: boolean;
  /** Fewer movements, for people who asked their computer for that. */
  still: boolean;
  /** While the office opens: how near the camera still is, from 1 to 0. */
  near: RefObject<number>;
  things: Record<Thing, string>;
  /** Counts up when the whole office should be shown again. */
  home: number;
  /** Whether the owner moved the camera, or it is back where it belongs. */
  onMoved(moved: boolean): void;
  onChoose(name: string): void;
  /** The name of a floor was clicked. */
  onFloor(floor: string): void;
  onAddFloor(): void;
  /** What is written beside a floor when the whole building is shown. */
  storey(floor: FloorInfo): ReactNode;
  /** What else can be done with a floor, at the end of its name. */
  more(floor: FloorInfo): ReactNode;
  onThing(thing: Thing): void;
  /** The computer of this person was clicked. */
  onComputer(name: string): void;
  /** The message in a bubble was clicked. */
  onMessage(id: string): void;
  /** Something changed that is shown outside the 3D view. */
  onChange(): void;
  /** The room is drawn, and runs smoothly from here on. */
  onReady(): void;
  /** Who is on the phone with the owner, and what they say right now. */
  call: { who: string; caption: string | null } | null;
  onCall(): void;
}

/** On a narrow screen the whole building is only seen from far away. */
const FURTHEST = 420;
const FAR = FURTHEST + 70;

const FONT = '"Mona Sans Variable", sans-serif';

export function Scene(props: SceneProps) {
  const { stage, chosen, things, onChoose, onMessage } = props;
  const [, redraw] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const [thing, setThing] = useState<Thing | null>(null);
  /** The desk whose computer is pointed at. */
  const [desk, setDesk] = useState<string | null>(null);
  /** The floor whose name is pointed at. */
  const [storey, setStorey] = useState<string | null>(null);
  const [font, setFont] = useState("sans-serif");
  const [sharpness, setSharpness] = useState(2);
  const labels = useRef(new Map<string, HTMLElement>());
  const { world, storeys } = stage;
  /** People and things can only be pointed at once the floor is open. */
  const inside = stage.lid === 1;
  const outside = stage.going === null && stage.lid === 0;
  const people = inside ? [...world.actors.values()] : [];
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
    const clear = () => (setHovered(null), setThing(null), setDesk(null), setStorey(null));
    clear();
    const settled = setTimeout(clear, 900);
    return () => clearTimeout(settled);
  }, [props.insets, chosen, stage.going]);

  // Clicks go through walls, and the team is behind them also while the building is closed.
  const pointing = useMemo<typeof events>(() => (store) => ({ ...events(store), filter: (hits) => (stage.lid === 1 ? hits : []) }), [stage]);

  const called = calledOn(stage.floor);
  const label = (name: string) => (el: HTMLElement | null) => {
    if (el) labels.current.set(name, el);
    else labels.current.delete(name);
  };

  return (
    <div className="scene" data-pointing={hovered !== null || thing !== null || desk !== null || storey !== null}>
      <Canvas shadows={{ type: PCFShadowMap }} gl={{ antialias: false, powerPreference: "high-performance" }} dpr={[1, sharpness]} camera={{ fov: 21, near: 4, far: FAR, position: [14, 18, 22] }} events={pointing}>
        <Loop {...props} labels={labels} onRedraw={() => redraw((n) => n + 1)} />
        <Rig {...props} />
        <Pace sharpness={sharpness} onSharpness={setSharpness} />
        <Lighting inside={props.light} outside={props.daylight} stage={stage} design={props.design} still={props.still} />
        <Building stage={stage} design={props.design} style={props.style} dark={isDark(props.light)} hovered={storey} />
        <Inside stage={stage}>
          <Room
            world={world}
            busy={new Set([...world.actors.values()].flatMap((a) => (a.desk && a.state === "working" ? [a.desk.id] : [])))}
            level={stage.level + 1}
            name={stage.floor?.name ?? ""}
            board={props.board}
            news={stage.news}
            timeZone={stage.state?.timeZone ?? "UTC"}
            font={font}
            computers={computers}
            onThing={props.onThing}
            onComputer={props.onComputer}
            onHover={setThing}
            onDesk={setDesk}
          />
          {[...world.actors.values()].map((a) => (
            <Person key={a.name} actor={a} style={PEOPLE[props.style]} world={world} chosen={a.name === chosen} call={props.call?.who !== a.name ? null : props.call.caption === null ? "listens" : "speaks"} still={props.still} onChoose={() => onChoose(a.name)} onHover={(over) => setHovered(over ? a.name : null)} />
          ))}
        </Inside>
      </Canvas>
      <div className="labels">
        {outside &&
          storeys.map((f, i) => (
            <div key={f.id} ref={label(`storey ${i}`)} className="storey" onPointerEnter={() => setStorey(f.id)} onPointerLeave={() => setStorey(null)}>
              <button type="button" className="way" data-on={storey === f.id} onClick={() => props.onFloor(f.id)}>
                {props.storey(f)}
              </button>
              {props.more(f)}
            </div>
          ))}
        {outside && (
          <div ref={label(`storey ${storeys.length}`)} className="storey" data-free>
            <button type="button" className="way" data-on={storey === ADD} onClick={props.onAddFloor} onPointerEnter={() => setStorey(ADD)} onPointerLeave={() => setStorey(null)}>
              <b>Add a floor</b>
            </button>
          </div>
        )}
        {people.map((a) => (
          <div key={a.name} ref={label(a.name)} className="label" data-front={hovered === a.name || a.name === chosen || a.bubble !== null || props.call?.who === a.name} data-wide={a.bubble !== null || props.call?.who === a.name} data-quiet={a.state === "done" && world.actors.size > CROWD}>
            {props.call?.who === a.name ? (
              <button type="button" className={props.call.caption === null ? "tag" : "bubble"} style={{ "--role": colorOf(a) } as React.CSSProperties} onClick={props.onCall}>
                {props.call.caption === null ? (
                  <>
                    {called(a.name)}
                    <PhoneCall size={12} strokeWidth={2.2} aria-label="On the phone with you" />
                  </>
                ) : (
                  <>
                    <strong>{called(a.name)}</strong>
                    {props.call.caption}
                  </>
                )}
              </button>
            ) : a.bubble ? (
              <button type="button" className="bubble" data-owner={a.bubble.owner} onClick={() => onMessage(a.bubble!.id)}>
                <strong style={{ "--role": colorOf(a) } as React.CSSProperties}>{a.bubble.owner ? "You" : called(a.name)}</strong>
                {a.bubble.text}
              </button>
            ) : (
              // Not a stop for the Tab key: the list on the left has the same people.
              <button
                type="button"
                className="tag"
                tabIndex={-1}
                style={{ "--role": colorOf(a) } as React.CSSProperties}
                onClick={() => onChoose(a.name)}
                onPointerEnter={() => setHovered(a.name)}
                onPointerLeave={() => setHovered(null)}
              >
                {called(a.name)}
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
              {called(computers.get(desk)!.name)}'s computer
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** From this many people on, those who rest show their name only when pointed at. */
const CROWD = 8;

/** The open floor. Behind closed windows there is nothing to draw. */
function Inside({ stage, children }: { stage: Stage; children: ReactNode }) {
  const all = useRef<Group>(null!);
  useFrame(() => void (all.current.visible = stage.lid > 0));
  return <group ref={all}>{children}</group>;
}

/** Lets time pass, and keeps names and bubbles above heads. */
function Loop({ stage, style, insets, still, call, labels, onRedraw, onChange, onReady }: SceneProps & { labels: RefObject<Map<string, HTMLElement>>; onRedraw(): void }) {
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
    world.phone = call?.who ?? null;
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
    // The floors from the ground up. When the building is small, their names need more room than they do.
    for (let i = 0, lowest = Infinity; ; i++) {
      const el = labels.current.get(`storey ${i}`);
      if (!el) break;
      at.set(...beside(stage, i)).project(camera);
      const y = Math.min((0.5 - at.y * 0.5) * size.height, lowest - el.offsetHeight / 2);
      lowest = y - el.offsetHeight / 2 - 5;
      el.style.transform = `translate(${((at.x * 0.5 + 0.5) * size.width).toFixed(1)}px, ${y.toFixed(1)}px) translateY(-50%)`;
    }
    const placed: Array<{ el: HTMLElement; x: number; y: number; w: number; h: number; z: number; front: boolean }> = [];
    for (const [name, el] of labels.current) {
      const a = world.actors.get(name);
      if (a) {
        at.set(a.x, topOf(a, PEOPLE[style]), a.z);
      } else if (name.startsWith("desk ")) {
        const d = world.plan.desks.find((x) => x.id === name.slice(5));
        if (!d) continue;
        at.set(d.x, 1.3, d.z);
      } else if (name.startsWith("thing ")) at.set(...THING_AT[name.slice(6) as Thing]);
      else continue;
      at.project(camera);
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      let x = (at.x * 0.5 + 0.5) * size.width;
      let y = (0.5 - at.y * 0.5) * size.height;
      // What is said stays readable at the edges.
      if (el.dataset.wide === "true") {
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

/** What the camera shows when nobody is chosen: the open floor, or the whole building. */
interface Whole {
  middle: Vector3;
  /** From where. */
  from: Vector3;
  corners: Vector3[];
  /** Whether the camera may look beside the middle, so that there is as much room on one side as on the other. */
  even: boolean;
}

const cornersOf = (xs: number[], ys: number[], zs: number[]) => xs.flatMap((x) => ys.flatMap((y) => zs.map((z) => new Vector3(x, y, z))));
const OPEN_FLOOR = cornersOf([ROOM.left - 0.3, ROOM.right + 0.3], [-0.6, ROOM.height + 0.3], [ROOM.back - 0.3, ROOM.front + 0.3]);

function wholeOf(stage: Stage, design: DesignId, width: number, height: number): Whole {
  if (stage.going !== null) return { middle: MIDDLE, from: direction(width, height), corners: OPEN_FLOOR, even: false };
  const [low, high] = [groundOf(stage), heightOf(stage, design)];
  const land = cornersOf([LAND.x - LAND.w, LAND.x + LAND.w], [low - 0.5], [LAND.z - LAND.d, LAND.z + LAND.d]);
  return { middle: new Vector3(0, low + high / 2, 0), from: OUTSIDE, corners: [...land, ...cornersOf([-X - 1.2, X + 1.2], [low + high], [-Z - 1.2, Z + 1.2])], even: true };
}
const OUTSIDE = new Vector3().setFromSphericalCoords(1, 1.2, 0.66);

/** The wall with the board, as someone sees it who stands in the room. */
const AT_BOARD = { middle: new Vector3(WALL, 1.45, ROOM.back), from: new Vector3().setFromSphericalCoords(1, 1.3, 0.34) };
/** So many meters of the wall are seen. */
const AROUND = { wide: 4.6, high: 3 };

/** The camera: shows the whole office or building, or goes to someone who was chosen, or to the board. */
function Rig({ stage, design, insets, chosen, facing, still, near, home, onMoved }: Pick<SceneProps, "stage" | "design" | "insets" | "chosen" | "facing" | "still" | "near" | "home" | "onMoved">) {
  const { gl, size } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const controls = useRef<OrbitControls | null>(null);
  const goal = useRef<{ name: string | null } | null>({ name: null });
  const offset = useRef({ x: (insets.right - insets.left) / 2, y: (insets.bottom - insets.top) / 2 });
  const first = useRef(true);
  const level = useRef(stage.level);
  const { going } = stage;

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    controls.current = c;
    c.target.copy(MIDDLE);
    c.enableDamping = true;
    c.dampingFactor = 0.12;
    c.minDistance = 8;
    c.maxDistance = FURTHEST;
    c.minPolarAngle = 0.35;
    c.maxPolarAngle = 1.35;
    // The open sides stay in front.
    c.minAzimuthAngle = -0.35;
    c.maxAzimuthAngle = Math.PI / 2 + 0.2;
    camera.position.copy(direction(size.width, size.height)).multiplyScalar(40).add(MIDDLE);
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
  }, [chosen, facing, home, going, onMoved]);
  // Another size or another panel: show the whole office again, unless the owner looks at something.
  useEffect(() => void (goal.current ??= first.current ? { name: null } : null), [size.width, size.height]);

  useFrame((_, delta) => {
    const c = controls.current;
    if (!c) return;
    // The floor that opens stands at height 0. The camera moves with the house, so nobody sees it jump.
    if (level.current !== stage.level) {
      const by = (level.current - stage.level) * LEVEL;
      level.current = stage.level;
      camera.position.y += by;
      c.target.y += by;
    }
    const ease = first.current || still ? 1 : 1 - Math.exp(-delta * (stage.lid < 1 ? 3.6 : 5));
    const o = offset.current;
    o.x += ((insets.right - insets.left) / 2 - o.x) * ease;
    o.y += ((insets.bottom - insets.top) / 2 - o.y) * ease;
    // While the office opens, its middle is in the middle of the sign.
    const opening = still ? 0 : near.current;
    camera.setViewOffset(size.width, size.height, o.x * (1 - opening), o.y * (1 - opening), size.width, size.height);
    if (goal.current) {
      const a = goal.current.name === null ? undefined : stage.world.actors.get(goal.current.name);
      const free = { width: size.width - insets.right - insets.left, height: size.height - insets.top - insets.bottom };
      const perMeter = size.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
      const whole = wholeOf(stage, design, size.width, size.height);
      const all = facing ? { middle: AT_BOARD.middle, distance: Math.max((AROUND.wide * perMeter) / free.width, (AROUND.high * perMeter) / free.height, 8) } : fit(whole, free.width, free.height, size.height, camera.fov);
      const target = a ? new Vector3(a.x, 0.8, a.z) : all.middle;
      const distance = a ? 14 : all.distance;
      const from = camera.position.clone().sub(c.target);
      if (!a) from.normalize().lerp(facing ? AT_BOARD.from : whole.from, ease).setLength(camera.position.distanceTo(c.target));
      c.target.lerp(target, ease);
      from.setLength(from.length() + (distance - from.length()) * ease);
      camera.position.copy(c.target).add(from);
    }
    first.current = false;
    if (opening > 0) {
      const whole = wholeOf(stage, design, size.width, size.height);
      const to = fit(whole, size.width - insets.right - insets.left, size.height - insets.top - insets.bottom, size.height, camera.fov);
      camera.position.copy(whole.from).multiplyScalar(to.distance * (1 - opening * 0.16)).add(to.middle);
    }
    c.update();
  });
  return null;
}

/** From how near all of it fits into the free part of the view, and what the camera looks at. */
function fit({ from, middle, corners, even }: Whole, width: number, height: number, full: number, fov: number): { middle: Vector3; distance: number } {
  const perPixel = (2 * Math.tan((fov * Math.PI) / 360)) / full;
  const right = new Vector3().crossVectors(UP, from).normalize();
  const up = new Vector3().crossVectors(from, right);
  const at = middle.clone();
  let distance = 18;
  for (const [axis, half] of [[right, (width / 2) * perPixel], [up, (height / 2) * perPixel]] as const) {
    // A corner is at the edge of the view when it is `half` as far to the side as it is in front of the camera.
    const reach = (side: number) => Math.max(...corners.map((c) => c.clone().sub(middle)).map((c) => (side * c.dot(axis)) / half + c.dot(from)));
    const [a, b] = [reach(1), reach(-1)];
    distance = Math.max(distance, even ? (a + b) / 2 : Math.max(a, b));
    if (even) at.addScaledVector(axis, (half * (a - b)) / 2);
  }
  return { middle: at, distance: Math.min(distance, FURTHEST) };
}
