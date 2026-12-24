import { CylinderGeometry, LatheGeometry, Vector2, type BufferGeometry, type Texture } from "three";
import { colorOf } from "../../world/look.ts";
import { drawn, once } from "../kit.tsx";
import { glasses, headphones } from "./clothes.ts";
import { haircut } from "./hair.ts";
import { blink, brass, darker, finish, INK, lacquer, lighter, moving, painted, put, skeleton, smileOn, sphere, wood, type Bones } from "./parts.ts";
import { egg, fitted, frontOf, sculpt, type Point } from "./sculpt.ts";
import type { Style, Who } from "./style.ts";

/** Turned from wood and painted, with joints of brass. */

const BONES: Bones = { hip: 0.6, hips: 0.07, thigh: 0.26, shoulder: [0.136, 0.372], spread: 0.2, upperArm: 0.215, neck: 0.455 };
const SKULL: [Point, Point] = [[0, 0.172, 0], [0.15, 0.158, 0.15]];
const HEAD = egg(...SKULL);

/** Every skin has its kind of wood, from maple to walnut. */
const WOODS: Record<string, string> = { "#efc6a4": "#f0cfa0", "#e8b792": "#e5bd88", "#dba57b": "#d3a066", "#bd8358": "#b67b4a", "#9a643f": "#8a5a38", "#70452c": "#5f3f2b" };

/** Turned on a lathe, as a line of [radius, height] with rounded corners. The middle of what is painted on it is at the front. */
const lathe = (key: string, line: Array<[number, number]>, round = 0.008): BufferGeometry =>
  once(`lathe ${key}`, () => {
    const points: Vector2[] = [];
    line.forEach(([r, y], i) => {
      const corner = new Vector2(r, y);
      const [before, after] = [line[i - 1], line[i + 1]];
      if (!before || !after) return void points.push(corner);
      const [a, b] = [new Vector2(...before).sub(corner), new Vector2(...after).sub(corner)];
      const reach = Math.min(round, a.length() / 2.1, b.length() / 2.1);
      a.setLength(reach).add(corner);
      b.setLength(reach).add(corner);
      for (let k = 0; k <= 4; k++) points.push(new Vector2().lerpVectors(a, corner, k / 4).lerp(new Vector2().lerpVectors(corner, b, k / 4), k / 4));
    });
    const g = new LatheGeometry(points, 56);
    const [low, high] = [line[0]![1], line.at(-1)![1]];
    const [position, uv] = [g.getAttribute("position"), g.getAttribute("uv")];
    for (let i = 0; i < position.count; i++) uv.setY(i, (position.getY(i) - low) / (high - low));
    return g.rotateY(Math.PI);
  });

/** What is painted on the body: 1024 around, 512 from top to bottom. */
const outfit = ({ role, color }: Who, main: string, trousers: string): Texture =>
  once(`outfit ${role} ${color} ${trousers}`, () =>
    drawn(1024, 512, (c) => {
      const white = "#f4eee2";
      const shape = (fill: string, ...points: Array<[number, number]>) => {
        c.fillStyle = fill;
        c.beginPath();
        for (const [x, y] of points) c.lineTo(x, y);
        c.fill();
      };
      const band = (fill: string, x: number, y: number, w: number, h: number) => {
        c.fillStyle = fill;
        c.fillRect(x, y, w, h);
      };
      const button = (x: number, y: number, r = 9, fill = white) => {
        c.fillStyle = fill;
        c.beginPath();
        c.arc(x, y, r, 0, 7);
        c.fill();
      };
      const stroke = (width: number, ...points: Array<[number, number]>) => {
        Object.assign(c, { strokeStyle: white, lineWidth: width, lineCap: "round", lineJoin: "round" });
        c.beginPath();
        for (const [x, y] of points) c.lineTo(x, y);
        c.stroke();
      };
      band(main, 0, 0, 1024, 512);
      switch (role) {
        case "manager": {
          const [tie, lapel] = [darker(main, 0.55), darker(main, 0.25)];
          shape(white, [410, 0], [614, 0], [512, 300]);
          shape(tie, [492, 0], [532, 0], [524, 60], [542, 205], [512, 245], [482, 205], [500, 60]);
          shape(lapel, [390, 0], [418, 0], [520, 296], [512, 318], [440, 150], [400, 128], [424, 100]);
          shape(lapel, [634, 0], [606, 0], [504, 296], [512, 318], [584, 150], [624, 128], [600, 100]);
          for (const y of [350, 410]) button(512, y);
          break;
        }
        case "researcher": {
          const trim = darker(main, 0.28);
          shape(white, [420, 0], [604, 0], [512, 190]);
          band(trim, 505, 190, 14, 322);
          for (const y of [240, 310, 380]) button(534, y);
          for (const x of [380, 644]) band(trim, x - 46, 330, 92, 12);
          break;
        }
        case "designer":
          for (let y = 118; y < 512; y += 62) band(white, 0, y, 1024, 26);
          break;
        case "developer": {
          const shade = darker(main, 0.18);
          band(shade, 0, 452, 1024, 60);
          shape(shade, [420, 440], [446, 318], [578, 318], [604, 440]);
          for (const x of [482, 542]) stroke(10, [x, 20], [x, 176]);
          break;
        }
        case "tester":
          band(trousers, 0, 360, 1024, 152);
          band(trousers, 408, 176, 208, 200);
          for (const x of [408, 584]) {
            band(trousers, x, 0, 32, 200);
            button(x + 16, 200, 11, "#e2b65c");
          }
          stroke(13, [478, 288], [504, 316], [552, 252]);
          break;
        default:
          if (color) band(white, 0, 214, 1024, 62);
          band(darker(main, 0.3), 0, 290, 1024, 18);
      }
    }),
  );

export const wooden: Style = {
  hip: BONES.hip,
  sit: 0.01,
  rocks: 0.05,
  eyes: 1.24,
  tall: 1.5,
  portrait: 0.6,
  tin: 0.98,
  build(look, who) {
    const main = colorOf(who);
    const f = skeleton(BONES, look.size);
    const kind = WOODS[look.skin] ?? "#e5bd88";
    const [timber, joint, trousers, shirt] = [wood(kind), brass("#b98a45"), lacquer(look.trousers), lacquer(main)];

    put(f.body, lathe("hips", [[0.001, -0.075], [0.105, -0.07], [0.146, -0.012], [0.146, 0.012], [0.001, 0.014]], 0.02), trousers);
    const shoe = () => new LatheGeometry([[0.001, 0], [0.066, 0], [0.078, 0.01], [0.082, 0.026], [0.074, 0.052], [0.05, 0.076], [0.02, 0.086], [0.001, 0.087]].map(([r, y]) => new Vector2(r, y)), 40);
    for (const i of [0, 1] as const) {
      const [leg, knee, arm, elbow] = [f.legs[i], f.knees[i], f.arms[i], f.elbows[i]];
      put(leg, lathe("thigh", [[0.001, -0.225], [0.044, -0.222], [0.055, 0], [0.001, 0.05]], 0.02), trousers);
      put(leg, sphere(0.036), joint, [0, -BONES.thigh, 0]);
      put(knee, lathe("shin", [[0.001, -0.232], [0.036, -0.23], [0.046, -0.035], [0.001, -0.03]], 0.012), timber);
      put(knee, lathe("sock", [[0.001, -0.215], [0.0425, -0.214], [0.0438, -0.15], [0.001, -0.149]], 0.004), shirt);
      put(knee, once("wooden shoe", shoe), lacquer(look.shoes === "#a9764c" ? "#8d5a35" : look.shoes), [0, -0.34, 0.036], [0.84, 1.25, 1.42]);
      put(arm, sphere(0.05), shirt);
      put(arm, lathe("upper arm", [[0.001, -0.185], [0.03, -0.183], [0.044, 0], [0.001, 0.02]], 0.012), shirt);
      put(arm, sphere(0.029), joint, [0, -BONES.upperArm, 0]);
      put(elbow, lathe("lower arm", [[0.001, -0.17], [0.036, -0.168], [0.03, -0.03], [0.001, -0.026]], 0.01), shirt);
      put(elbow, sphere(0.044), timber, [0, -0.206, 0], [0.92, 1.12, 1]);
    }
    put(f.torso, lathe("body", [[0.001, 0.012], [0.158, 0.014], [0.16, 0.05], [0.112, 0.4], [0.07, 0.432], [0.001, 0.434]], 0.022), painted(outfit(who, main, look.trousers)));

    const head = f.own;
    put(head, once("wooden neck", () => new CylinderGeometry(0.04, 0.046, 0.07, 32)), timber);
    put(head, sphere(), timber, [...SKULL[0]], [...SKULL[1]]);
    for (const s of [-1, 1]) put(head, sphere(0.026), timber, [s * 0.152, 0.158, 0], [0.55, 1.1, 0.9]);
    put(head, sphere(0.0175), wood(lighter(kind, 0.12)), [0, 0.152, 0.152]);
    put(head, once(`wooden hair ${look.hair}`, () => sculpt(fitted(haircut(look.hair, { thick: 0.05, soft: 0.05, big: 0.97 }), ...SKULL), [-0.26, -0.12, -0.28], [0.26, 0.46, 0.26], 0.0095)), lacquer(look.hairColor));
    const eyes = [-1, 1].map((s) => moving(put(head, sphere(0.0155), lacquer(INK), [s * 0.054, 0.186, 0.1385], [0.95, 1.2, 0.35], [-0.09, s * 0.36, 0])));
    const smile = moving(put(head, smileOn("wooden", HEAD, 0.104, 0.043, 0.019, 0.0046), lacquer("#a8443a")));
    const mouth = moving(put(head, sphere(0.017), lacquer("#7e2f2a"), [0, 0.108, frontOf(HEAD, 0, 0.108)], [1.1, 0.8, 0.3], [0.4, 0, 0]));
    if (look.glasses) glasses(head, [0.056, 0.184, 0.158], 0.04, 0.0048, 0.15, "#c99a45");
    if (who.role === "developer") headphones(head, [0.166, 0.165, 0], 0.358, 1.02);

    return finish(f, wooden, BONES, [0, -0.22, 0.045], main, (t, { talks }) => {
      const closed = blink(t);
      for (const e of eyes) e.scale.y = 1.2 * (1 - closed * 0.85);
      smile.visible = !talks;
      mouth.visible = talks;
      mouth.scale.y = 0.35 + Math.abs(Math.sin(t * 9)) * 0.75;
    });
  },
};
