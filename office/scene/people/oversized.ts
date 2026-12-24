import { CylinderGeometry, TorusGeometry } from "three";
import { colorOf } from "../../world/look.ts";
import { once, paint, turned } from "../kit.tsx";
import { dress, glasses, headphones } from "./clothes.ts";
import { hand } from "./film.ts";
import { haircut } from "./hair.ts";
import { brass, cloth, darker, finish, hairy, INK, knit, lineOn, moving, put, skeleton, skin, vinyl, WHITE_SHOES, type Bones } from "./parts.ts";
import { above, block, both, egg, fitted, frontOf, keep, melt, rod, sculpt, sole, type Point } from "./sculpt.ts";
import type { Style } from "./style.ts";

/** Like a fashion drawing: tall and slim, in clothes that are much too big. */

const BONES: Bones = { hip: 1, hips: 0.088, thigh: 0.465, shoulder: [0.168, 0.372], spread: 0.2, upperArm: 0.28, neck: 0.5 };
const SHOULDERS = both(rod([0.02, 0.45, -0.01], [0.17, 0.372, -0.004], 0.044, 0.074));
const BODY = melt(0.1, block([0, 0.23, 0], [0.176, 0.2, 0.108], 0.095), block([0, 0.06, 0], [0.182, 0.13, 0.118], 0.095), SHOULDERS, rod([0, 0.4, -0.01], [0, 0.52, -0.004], 0.056, 0.042));
const SKULL: [Point, Point] = [[0, 0.2, -0.004], [0.098, 0.116, 0.11]];
const NECK = rod([0, -0.07, -0.014], [0, 0.1, -0.004], 0.04, 0.038);
const NOSE = rod([0, 0.214, 0.101], [0, 0.17, 0.128], 0.007, 0.0135);
const HEAD = melt(0.014, melt(0.03, melt(0.06, egg(...SKULL), egg([0, 0.124, 0.026], [0.066, 0.064, 0.072])), NECK), both(egg([0.099, 0.176, -0.006], [0.012, 0.026, 0.018])), NOSE);

export const oversized: Style = {
  hip: BONES.hip,
  sit: 0.03,
  rocks: 0,
  eyes: 1.69,
  tall: 1.92,
  portrait: 0.48,
  tin: 0.74,
  build(look, who) {
    const main = colorOf(who);
    const f = skeleton(BONES, look.size);
    const [trousers, bare] = [cloth(look.trousers), skin(look.skin)];
    const sleeve = who.role === "manager" || who.role === "developer" || who.role === "tester" ? cloth(main) : knit(main);

    put(f.body, once("oversized hips", () => sculpt(egg([0, -0.01, 0], [0.17, 0.12, 0.118]), [-0.2, -0.15, -0.15], [0.2, 0.13, 0.15], 0.016)), trousers);
    const shoe = () => sculpt(keep(0.014, melt(0.05, egg([0, -0.475, 0.1], [0.062, 0.052, 0.09]), egg([0, -0.443, 0], [0.055, 0.075, 0.06])), above(-0.5)), [-0.09, -0.54, -0.09], [0.09, -0.34, 0.21], 0.0115);
    const under = () => sculpt(sole([0, -0.012], [0, 0.11], 0.058, 0.068, -0.535, -0.485, 0.012), [-0.09, -0.56, -0.1], [0.09, -0.45, 0.2], 0.0105);
    for (const i of [0, 1] as const) {
      const [leg, knee, arm, elbow] = [f.legs[i], f.knees[i], f.arms[i], f.elbows[i]];
      put(leg, turned([[0.001, -0.53], [0.06, -0.52], [0.092, -0.45], [0.092, -0.25], [0.095, 0], [0.08, 0.06], [0.001, 0.09]], 32), trousers);
      // Wide at the bottom, over the shoe, and dark inside.
      put(knee, turned([[0.1, -0.365], [0.112, -0.407], [0.12, -0.409], [0.122, -0.401], [0.108, -0.25], [0.094, -0.08], [0.09, 0], [0.07, 0.06], [0.001, 0.085]], 32), trousers);
      put(knee, once("oversized inside", () => new CylinderGeometry(0.108, 0.108, 0.01, 32)), cloth(darker(look.trousers, 0.5)), [0, -0.39, 0]);
      put(knee, once("oversized shoe", shoe), vinyl(look.shoes));
      put(knee, once("oversized sole", under), vinyl(look.shoes === WHITE_SHOES ? "#d8d0c2" : INK));
      put(arm, turned([[0.001, -0.355], [0.05, -0.34], [0.076, -0.28], [0.08, -0.12], [0.08, 0], [0.062, 0.05], [0.001, 0.076]], 32), sleeve);
      put(elbow, turned([[0.044, -0.21], [0.05, -0.222], [0.056, -0.216], [0.058, -0.185], [0.08, -0.155], [0.08, -0.08], [0.075, 0], [0.058, 0.05], [0.001, 0.072]], 32), sleeve);
      put(elbow, turned([[0.001, -0.205], [0.044, -0.206]], 24), cloth(darker(main, 0.5)));
      put(elbow, hand(), bare, [0, -0.206, 0], [i ? -0.94 : 0.94, 1.05, 0.88]);
    }
    dress(f.torso, { key: "oversized", body: BODY, neck: 0.468, collar: 0.068, deep: 0.22, hem: -0.03, thick: 0.013, from: [-0.29, -0.13, -0.24], to: [0.29, 0.6, 0.22], cell: 0.0105, material: cloth, wool: knit }, who, main, look.trousers);

    const head = f.own;
    put(head, once("oversized head", () => sculpt(HEAD, [-0.14, -0.1, -0.14], [0.14, 0.34, 0.16], 0.0082)), bare);
    put(head, once(`oversized hair ${look.hair}`, () => sculpt(fitted(haircut(look.hair, { thick: 0.13, soft: 0.08, big: 1.12 }), ...SKULL), [-0.2, -0.04, -0.24], [0.2, 0.46, 0.22], 0.0078)), hairy(look.hairColor));
    for (const s of [-1, 1]) {
      // The eyes are only a line, as if they looked down.
      const line = (points: Array<[number, number]>) => points.map(([x, y]) => [s * x, y] as const);
      put(head, lineOn(`oversized eye ${s}`, HEAD, line([[0.021, 0.196], [0.03, 0.1895], [0.041, 0.188], [0.052, 0.1905], [0.063, 0.199]]), 0.0036), paint(INK));
      put(head, lineOn(`oversized brow ${s}`, HEAD, line([[0.02, 0.229], [0.033, 0.236], [0.05, 0.236], [0.066, 0.226]]), 0.0042), hairy(darker(look.hairColor, 0.2)));
      if (look.hair !== "short" && look.hair !== "swept") put(head, once("earring", () => new TorusGeometry(0.017, 0.0032, 10, 28)), brass("#d9a94a"), [s * 0.105, 0.132, -0.002], 1, [0, Math.PI / 2, 0]);
    }
    const lips = once("oversized mouth", () => sculpt(egg([0, 0, 0], [0.0165, 0.0058, 0.006]), [-0.03, -0.02, -0.02], [0.03, 0.02, 0.02], 0.003));
    const mouth = moving(put(head, lips, skin("#a5493f"), [0, 0.126, frontOf(HEAD, 0, 0.126) + 0.001]));
    if (look.glasses) glasses(head, [0.043, 0.202, 0.115], 0.036, 0.0052, 0.106);
    if (who.role === "developer") headphones(head, [0.113, 0.185, -0.004], 0.352, 0.92);

    return finish(f, oversized, BONES, [0, -0.27, 0.05], main, (t, { talks }) => (mouth.scale.y = talks ? 1 + Math.abs(Math.sin(t * 9)) * 1.6 : 1));
  },
};
