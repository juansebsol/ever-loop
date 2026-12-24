import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { BackSide, Color, NeutralToneMapping, PMREMGenerator, ShaderMaterial, SphereGeometry, Vector3, type DirectionalLight, type HemisphereLight, type Mesh, type PerspectiveCamera, type PointLight } from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mix, type Light } from "../world/light.ts";
import type { DesignId } from "../world/designs.ts";
import { LEVEL } from "../world/plan.ts";
import type { Stage } from "../world/stage.ts";
import { groundOf, heightOf, lampsOf } from "./Building.tsx";
import { mood, setMood } from "./building/materials.ts";
import { LAND } from "./building/shapes.tsx";
import { drawn } from "./kit.tsx";
import { Picture } from "./picture.ts";

/** So many desks, or lamps around the building, light up their surroundings. More would make drawing slow; their bulbs still glow. */
const LAMPS = 8;
const WARM = "#ffcb97";
const OUTSIDE = "#ffc98a";
/** Lamps that are always on: the arc lamp in the lounge, and the light under the shelf and at the coffee bar. */
const HOUSE_LIGHTS: ReadonlyArray<{ at: [number, number, number]; strength: number }> = [
  { at: [-4.75, 1.75, 2.3], strength: 8 },
  { at: [-7.9, 1.7, -0.1], strength: 4 },
  { at: [4.4, 1.6, -5.1], strength: 4.6 },
];

const lampOf = (desk: { x: number; z: number; face: number }) => new Vector3(desk.x + Math.sin(desk.face) * 0.2, 1.72, desk.z + Math.cos(desk.face) * 0.2);

/** Something a light can stand at. */
interface Spot {
  /** The desk or the lamp itself: the same one can move with the house. */
  of: object;
  at: Vector3;
  strength: number;
  reach: number;
  color: string;
}

export interface LightingProps {
  /** On a floor, and around the whole building. */
  inside: Light;
  outside: Light;
  stage: Stage;
  design: DesignId;
  still: boolean;
}

/** All light in the scene. It moves slowly to where it should be, also when day is turned into night. */
export function Lighting({ inside, outside, stage, design, still }: LightingProps) {
  const { world } = stage;
  const { gl, scene } = useThree();
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const key = useRef<DirectionalLight>(null!);
  const fill = useRef<HemisphereLight>(null!);
  const lamps = useRef<Array<PointLight | null>>([]);
  const stands = useRef<object[]>([]);
  const house = useRef<Array<PointLight | null>>([]);
  const goal = useMemo(() => [inside, outside] as const, [inside, outside]);
  const change = useRef({ from: goal, to: goal, done: 1, now: goal });
  const pictures = useRef(0);
  const ground = useRef<Mesh>(null!);
  /** 0 while the light is on one floor, 1 while it is on the whole building. */
  const whole = useRef(-1);
  const picture = useMemo(() => new Picture(), []);
  const backdrop = useMemo(
    () =>
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        toneMapped: false,
        uniforms: { near: { value: new Color() }, far: { value: new Color() }, view: { value: 1 } },
        vertexShader: "varying vec4 p; void main() { p = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); gl_Position = p.xyww; }",
        fragmentShader: "varying vec4 p; uniform vec3 near, far; uniform float view; void main() { vec2 q = p.xy / p.w * vec2(min(view, 1.7), 1.) * vec2(.62, .9) + vec2(0., .12); float d = smoothstep(0., 1.25, length(q)); gl_FragColor = vec4(mix(near, far, d), 1.); }",
      }),
    [],
  );

  useEffect(() => {
    gl.toneMapping = NeutralToneMapping;
    gl.shadowMap.autoUpdate = false;
    const maker = new PMREMGenerator(gl);
    const room = maker.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = room.texture;
    maker.dispose();
    return () => {
      scene.environment = null;
      room.dispose();
      picture.dispose();
    };
  }, [gl, scene, picture]);

  // Drawing happens here, after everything else has moved.
  useFrame((_, delta) => {
    const c = change.current;
    if (c.to !== goal) Object.assign(c, { from: c.now, to: goal, done: 0 });
    if (c.done < 1) {
      c.done = Math.min(1, c.done + delta / 1.8);
      const t = c.done * c.done * (3 - 2 * c.done);
      c.now = [mix(c.from[0], c.to[0], t), mix(c.from[1], c.to[1], t)];
    }
    const to = stage.going === null ? 1 : 0;
    const k = (whole.current = whole.current < 0 || Math.abs(to - whole.current) < 0.002 ? to : whole.current + (to - whole.current) * Math.min(1, delta * 5));
    const l = k === 0 ? c.now[0] : k === 1 ? c.now[1] : mix(c.now[0], c.now[1], k);
    const dark = Math.min(1, l.night * 1.25);
    setMood(dark, l.sky);
    if (!still) mood.time.value += Math.min(delta, 0.1);
    const [a, h] = [(l.around * Math.PI) / 180, (l.height * Math.PI) / 180];
    key.current.position.set(Math.cos(a) * Math.cos(h), Math.sin(h), -Math.sin(a) * Math.cos(h)).multiplyScalar(26 + 14 * k);
    const [low, high] = [groundOf(stage), heightOf(stage, design)];
    ground.current.position.y = low - 0.75;
    const middle = (low + high / 2) * k;
    key.current.position.y += middle;
    key.current.target.position.y = middle;
    key.current.target.updateMatrixWorld();
    const eye = key.current.shadow.camera;
    const [across, up] = [13 + 6 * k, 11 + (2 + high / 2) * k];
    if (Math.abs(eye.top - up) > 0.01) {
      Object.assign(eye, { left: -across, right: across, top: up, bottom: -up, far: 48 + (32 + high) * k });
      eye.updateProjectionMatrix();
    }
    key.current.color.set(l.key);
    key.current.intensity = l.keyStrength;
    fill.current.color.set(l.sky);
    fill.current.groundColor.set(l.ground);
    fill.current.intensity = l.fill;
    scene.environmentIntensity = l.shine;
    backdrop.uniforms.near!.value.set(l.near);
    backdrop.uniforms.far!.value.set(l.far);
    backdrop.uniforms.view!.value = camera.aspect;

    const busy = world.plan.desks.filter((d) => [...world.actors.values()].some((p) => p.desk === d && p.state === "working"));
    const spots: Spot[] =
      stage.lid > 0.5
        ? busy.map((d) => ({ of: d, at: lampOf(d), strength: 6 * l.lamps * (stage.lid * 2 - 1), reach: 6.5, color: WARM }))
        : lampsOf(stage, design).map((o) => ({ of: o, at: new Vector3(o.at[0], low + o.at[1] + (o.up ? stage.storeys.length * LEVEL : 0), o.at[2]), strength: o.strength * dark * (1 - stage.lid * 2), reach: o.reach, color: o.color ?? OUTSIDE }));
    lamps.current.forEach((lamp, i) => {
      if (!lamp) return;
      const spot = spots[i];
      // A lamp goes dark before it is used somewhere else.
      const there = spot !== undefined && stands.current[i] === spot.of;
      lamp.intensity += ((there ? spot.strength : 0) - lamp.intensity) * Math.min(1, delta * 6);
      if (!spot || (!there && lamp.intensity >= 0.05)) return;
      stands.current[i] = spot.of;
      lamp.position.copy(spot.at);
      lamp.distance = spot.reach;
      lamp.color.set(spot.color);
    });
    house.current.forEach((lamp, i) => lamp && (lamp.intensity = HOUSE_LIGHTS[i]!.strength * l.lamps * stage.lid));
    // Nobody sees that shadows move in every second picture only, and they take half the time.
    gl.shadowMap.needsUpdate = pictures.current++ % 2 === 0;
    // White walls in the sun must not glow.
    picture.take(gl, scene, camera, (0.35 + l.night * 0.65) * (1 - k) + (0.1 + dark * 0.75) * k);
  }, 1);

  return (
    <>
      <hemisphereLight ref={fill} />
      <directionalLight
        ref={key}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.025}
        shadow-radius={3.2}
        shadow-camera-left={-13}
        shadow-camera-right={13}
        shadow-camera-top={11}
        shadow-camera-bottom={-11}
        shadow-camera-near={4}
        shadow-camera-far={48}
      />
      {Array.from({ length: LAMPS }, (_, i) => (
        <pointLight key={i} ref={(el) => void (lamps.current[i] = el)} color={WARM} intensity={0} distance={6.5} decay={1.5} position={[0, 1.3, 0]} />
      ))}
      {HOUSE_LIGHTS.map(({ at }, i) => (
        <pointLight key={i} ref={(el) => void (house.current[i] = el)} color={WARM} intensity={0} distance={7} decay={1.7} position={at} />
      ))}
      <mesh geometry={useMemo(() => new SphereGeometry(1, 16, 12), [])} material={backdrop} renderOrder={-10} frustumCulled={false} />
      <Ground at={ground} />
    </>
  );
}

/** The land floats a little above nothing. Only its soft shadow says where the ground is. */
function Ground({ at }: { at: RefObject<Mesh> }) {
  const shadow = useMemo(
    () =>
      drawn(512, 384, (c) => {
        c.filter = "blur(34px)";
        c.fillStyle = "rgba(0,0,0,.75)";
        c.fillRect(92, 84, 328, 216);
      }),
    [],
  );
  return (
    <mesh ref={at} rotation-x={-Math.PI / 2} position={[LAND.x, 0, LAND.z]} renderOrder={-5}>
      <planeGeometry args={[(LAND.w * 2 * 512) / 328, (LAND.d * 2 * 384) / 216]} />
      <meshBasicMaterial map={shadow} transparent opacity={0.3} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}
