import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Color, MeshPhysicalMaterial, type Material } from "three";
import { dice, drawn, once } from "../kit.tsx";
import { mood } from "./materials.ts";

/**
 * Rooms behind the windows of closed floors. They are only painted, but the
 * paint knows from where it is looked at, so they have depth when the house is turned.
 */

/** Pictures of so many walls and as many sets of furniture, side by side. */
const CELLS = 4;
const [CW, CH] = [512, 490];
const M = CW / 3; // pixels for a meter

const walls = () =>
  once("room walls", () =>
    drawn(CW * CELLS, CH, (c) => {
      const random = dice(41);
      const books = ["#6d5a4a", "#8d8578", "#3f4a55", "#d9d2c4", "#59654f", "#a08c72", "#2f353b"];
      ["#ece7de", "#dfdcd5", "#e6e3dc", "#a57f5a"].forEach((color, i) => {
        c.save();
        c.translate(i * CW, 0);
        c.fillStyle = color;
        c.fillRect(0, 0, CW, CH);
        const shelf = (x: number, y: number, w: number, rows: number) => {
          c.fillStyle = "#8c6a48";
          c.fillRect(x - 6, y - 6, w + 12, rows * 74 + 10);
          for (let r = 0; r < rows; r++) {
            c.fillStyle = "#5b442f";
            c.fillRect(x, y + r * 74, w, 66);
            for (let bx = x + 4; bx < x + w - 14; ) {
              const bw = 8 + random() * 10;
              if (random() < 0.74) {
                const bh = 36 + random() * 22;
                c.fillStyle = books[Math.floor(random() * books.length)]!;
                c.fillRect(bx, y + r * 74 + 66 - bh, bw - 2, bh);
              }
              bx += bw;
            }
          }
        };
        if (i === 0) shelf(120, 120, 330, 5);
        if (i === 1) {
          c.fillStyle = "#2d3136";
          c.fillRect(150, 120, 210, 150);
          c.fillStyle = "#efece5";
          c.fillRect(158, 128, 194, 134);
          c.fillStyle = "#59636b";
          c.fillRect(158, 208, 194, 54);
          c.fillStyle = "#b9a98d";
          c.beginPath();
          c.arc(300, 186, 26, 0, Math.PI * 2);
          c.fill();
        }
        if (i === 2) {
          // A meeting room behind glass, with a screen.
          c.fillStyle = "#c9cdca";
          c.fillRect(0, 60, CW, CH);
          c.fillStyle = "#23282d";
          for (const x of [0, 168, 336, 504]) c.fillRect(x, 60, 7, CH);
          c.fillRect(0, 60, CW, 7);
          c.fillRect(196, 150, 120, 74);
        }
        if (i === 3) {
          // Walnut panels.
          for (let x = 0; x < CW; x += 64) {
            c.fillStyle = `rgba(50,30,15,${0.06 + random() * 0.14})`;
            c.fillRect(x, 0, 64, CH);
            c.fillStyle = "rgba(40,24,12,.5)";
            c.fillRect(x, 0, 2, CH);
          }
        }
        c.restore();
      });
    }),
  );

const furniture = () =>
  once("room furniture", () =>
    drawn(CW * CELLS, CH * 2, (c) => {
      const random = dice(77);
      const plant = (x: number, floor: number, big: number) => {
        c.fillStyle = "#d8d3c8";
        c.fillRect(x - 19, floor - 48, 38, 48);
        for (let i = 0; i < 30; i++) {
          c.fillStyle = ["#4c5f42", "#5d7050", "#3c4d36", "#6d7f5c"][i % 4]!;
          c.save();
          c.translate(x, floor - 50);
          c.rotate((random() - 0.5) * 2.3);
          c.beginPath();
          c.ellipse(0, -(30 + random() * 70) * big, 8, 24, 0, 0, Math.PI * 2);
          c.fill();
          c.restore();
        }
      };
      const desk = (x: number, floor: number, w: number, on: boolean) => {
        c.fillStyle = "#b08e68";
        c.fillRect(x, floor - 0.74 * M, w, 7);
        c.fillStyle = "#2a2e33";
        for (const lx of [x + 8, x + w - 12]) c.fillRect(lx, floor - 0.7 * M, 4, 0.7 * M);
        for (let k = 0; k < Math.round(w / 150); k++) {
          const sx = x + 38 + k * 150;
          c.fillStyle = "#23272c";
          c.fillRect(sx + 36, floor - 0.86 * M, 6, 0.13 * M);
          c.fillRect(sx, floor - 1.2 * M, 78, 50);
          if (on) {
            c.fillStyle = "#dbe6ec";
            c.fillRect(sx + 3, floor - 1.2 * M + 3, 72, 42);
          }
        }
      };
      const line = (x: number, w: number) => {
        c.fillStyle = "#2a2e33";
        c.fillRect(x + 20, 0, 2, 96);
        c.fillRect(x + w - 22, 0, 2, 96);
        c.fillStyle = "#f4ead6";
        c.fillRect(x, 96, w, 9);
      };
      for (const on of [true, false]) {
        const top = on ? 0 : CH;
        for (let i = 0; i < CELLS; i++) {
          c.save();
          c.beginPath();
          c.rect(i * CW, top, CW, CH);
          c.clip();
          c.translate(i * CW, top);
          const floor = CH - 14;
          if (i === 0) {
            desk(70, floor, 330, on);
            line(110, 240);
            plant(462, floor, 0.9);
          } else if (i === 1) {
            c.fillStyle = "#8c6a48";
            c.fillRect(60, floor - 0.74 * M, 380, 12);
            c.fillStyle = "#2a2e33";
            c.fillRect(120, floor - 0.7 * M, 8, 0.7 * M);
            c.fillRect(370, floor - 0.7 * M, 8, 0.7 * M);
            line(100, 300);
          } else if (i === 2) {
            c.fillStyle = "#6f7672";
            c.beginPath();
            c.roundRect(120, floor - 0.76 * M, 300, 0.6 * M, 12);
            c.fill();
            c.fillStyle = "#5f6662";
            c.beginPath();
            c.roundRect(108, floor - 0.42 * M, 324, 0.3 * M, 10);
            c.fill();
            plant(58, floor, 1.35);
          } else {
            desk(150, floor, 330, on);
            line(180, 260);
          }
          c.restore();
        }
      }
    }),
  );

const ROOMS = /* glsl */ `
varying vec2 rAt; varying vec3 rDir;
uniform float rLit, rNight, rWide, rHigh, rDeep, rSeed;
uniform sampler2D rWalls, rThings;
uniform vec3 rSky, rTint;
float rRnd(float n) { return fract(sin(n * 91.7 + rSeed * 13.3) * 43758.5); }
vec3 rRoom(vec2 p, vec3 d) {
  float cell = floor(p.x / rWide);
  vec3 o = vec3(p.x - cell * rWide, p.y, 0.);
  // Looking level or straight ahead, a direction is zero. It keeps its side, or the room behind the eye is drawn: a streak of light.
  d = vec3(d.x > 0. ? max(d.x, 1e-4) : min(d.x, -1e-4), d.y > 0. ? max(d.y, 1e-4) : min(d.y, -1e-4), min(d.z, -1e-4));
  // How much of a picture a point covers. Asking the card for it leaves pale lines where one wall meets the next.
  vec2 e = fwidth(p) / vec2(rWide * 4., rHigh);
  vec3 s = vec3(d.x > 0. ? rWide : 0., d.y > 0. ? rHigh : 0., -rDeep);
  vec3 t = (s - o) / d;
  float n = min(t.x, min(t.y, t.z));
  vec3 q = o + d * n;
  float pick = floor(rRnd(cell) * 4.);
  vec3 c;
  if (n == t.z) c = textureGrad(rWalls, vec2((clamp(q.x / rWide, .004, .996) + pick) / 4., q.y / rHigh), vec2(e.x, 0.), vec2(0., e.y)).rgb;
  else if (n == t.x) c = textureLod(rWalls, vec2((pick + .02) / 4., .97), 0.).rgb * .86;
  else if (d.y > 0.) {
    vec2 g = abs(fract(vec2(q.x / rWide * 2., -q.z / 1.5)) - .5);
    // Seen from the side, its lamps are thinner than a point and would flash.
    c = vec3(.8, .78, .74) + rLit * vec3(4., 3.6, 2.9) * mix(.03, step(g.x, .42) * step(g.y, .05), smoothstep(.02, .14, d.y));
  } else c = mix(vec3(.42, .36, .3), vec3(.46, .4, .33), step(.5, fract(q.x * 1.7)));
  c *= mix(1., .55, -q.z / rDeep);
  float m = -.7 / d.z;
  if (m < n) {
    vec3 h = o + d * m;
    vec4 k = textureGrad(rThings, vec2((clamp(h.x / rWide, .004, .996) + floor(rRnd(cell + 7.) * 4.)) / 4., (clamp(h.y / rHigh, .004, .996) + (rLit > .5 ? 1. : 0.)) / 2.), vec2(e.x, 0.), vec2(0., e.y / 2.));
    c = mix(c, k.rgb / max(k.a, .01) * .82, smoothstep(.3, .7, k.a));
  }
  return c;
}`;

export interface Rooms {
  /** Which rooms these are. */
  seed: number;
  wide: number;
  high: number;
  tint?: string;
  /** How far above the floor the glass begins. */
  from?: number;
}

/** Glass with rooms behind it. Nobody is in them: people behind windows only distract. */
export function useRooms(lit: boolean, { seed, wide, high, tint = "#e6ece8", from = 0 }: Rooms): Material {
  const [material, own] = useMemo(() => {
    const own = { rLit: { value: lit ? 1 : 0 }, rWide: { value: wide }, rHigh: { value: high }, rDeep: { value: 3.6 }, rSeed: { value: seed }, rTint: { value: new Color(tint) }, rFrom: { value: from } };
    // The panes draw their own reflections, so lamps must not leave dots on them.
    const m = new MeshPhysicalMaterial({ color: "#0c1418", roughness: 1, specularIntensity: 0 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, own, { rNight: mood.night, rSky: mood.sky, rWalls: { value: walls() }, rThings: { value: furniture() } });
      sh.vertexShader = `varying vec2 rAt; varying vec3 rDir; uniform float rFrom;\n${sh.vertexShader}`.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec3 rTo = position - (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz;
        rAt = uv + vec2(0., rFrom);
        rDir = vec3(dot(rTo, normalize(cross(vec3(0., 1., 0.), normal))), rTo.y, dot(rTo, normal));`,
      );
      sh.fragmentShader = `${ROOMS}\n${sh.fragmentShader}`.replace(
        "#include <emissivemap_fragment>",
        `vec3 rSeen = rRoom(rAt, normalize(rDir)) * mix(mix(.4, .05, rNight) * mix(vec3(.8, .95, 1.1), rTint, .5), mix(1.3, 1.35, rNight) * vec3(1.1, .94, .72), rLit);
        // Every pane hangs a little differently, so each one mirrors something else.
        vec3 rTurn = normalize(rDir);
        float rPane = rRnd(floor(rAt.x / rWide * 2.) + 3.);
        float rUp = rTurn.y + rPane * .28 + rAt.y * .05 + .05 * sin(rAt.x * 1.3 + rPane * 6.);
        vec3 rMirror = mix(vec3(.3, .34, .33), mix(rSky, vec3(1.), .25), smoothstep(-.55, .05, rUp));
        float rHow = .1 + .5 * pow(1. - abs(rTurn.z), 3.) + .1 * rPane;
        totalEmissiveRadiance = mix(rSeen, rMirror * mix(.85, .05, rNight), rHow * mix(1., .55, rLit * rNight));`,
      );
    };
    m.customProgramCacheKey = () => "rooms";
    return [m, own] as const;
  }, [seed, wide, high, tint, from]);
  useEffect(() => () => material.dispose(), [material]);
  useFrame((_, delta) => void (own.rLit.value += ((lit ? 1 : 0) - own.rLit.value) * Math.min(1, delta * 5)));
  return material;
}
