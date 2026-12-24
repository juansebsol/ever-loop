import { colorOf } from "../../world/look.ts";
import { once, turned } from "../kit.tsx";
import { dress, glasses, headphones } from "./clothes.ts";
import { haircut } from "./hair.ts";
import { blink, blush, darker, finish, glint, INK, moving, put, skeleton, smileOn, sphere, vinyl, WHITE_SHOES, type Bones } from "./parts.ts";
import { above, ball, below, both, egg, fitted, frontOf, keep, melt, pebble, rod, sculpt, sole, type Point, type Shape } from "./sculpt.ts";
import type { Style } from "./style.ts";

/** Collectible vinyl figures: a big head, tiny legs, hardly a face. */

const BONES: Bones = { hip: 0.36, hips: 0.088, thigh: 0.13, shoulder: [0.142, 0.285], spread: 0.34, upperArm: 0.125, neck: 0.37 };
const BODY = melt(0.12, egg([0, 0.1, 0], [0.172, 0.16, 0.148]), egg([0, 0.27, 0], [0.128, 0.13, 0.108]));
const SKULL: [Point, Point] = [[0, 0.262, 0], [0.318, 0.288, 0.282]];
const HEAD = melt(0.02, pebble(...SKULL, 2.5), both(egg([0.316, 0.2, 0], [0.03, 0.056, 0.046])));

/** Something small on the face. */
const mark = (key: string, shape: Shape) => once(`toys ${key}`, () => sculpt(shape, [-0.06, -0.06, -0.06], [0.06, 0.06, 0.06], 0.0055));

export const toys: Style = {
  hip: BONES.hip,
  sit: 0.05,
  dangles: true,
  rocks: 0.13,
  eyes: 0.97,
  tall: 1.38,
  portrait: 1.04,
  tin: 1.72,
  build(look, who) {
    const main = colorOf(who);
    const f = skeleton(BONES, look.size);
    const [trousers, bare, shirt] = [vinyl(look.trousers), vinyl(look.skin), vinyl(main)];

    put(f.body, once("toys hips", () => sculpt(keep(0.03, egg([0, 0.03, 0], [0.168, 0.13, 0.144]), below(0.05)), [-0.2, -0.13, -0.18], [0.2, 0.08, 0.18], 0.015)), trousers);
    const shoe = () => sculpt(keep(0.02, melt(0.05, egg([0, -0.16, 0.05], [0.082, 0.064, 0.104]), egg([0, -0.14, -0.005], [0.074, 0.06, 0.074])), above(-0.205)), [-0.1, -0.23, -0.1], [0.1, -0.06, 0.18], 0.012);
    const under = () => sculpt(sole([0, -0.005], [0, 0.06], 0.074, 0.084, -0.228, -0.192, 0.014), [-0.11, -0.25, -0.1], [0.11, -0.17, 0.17], 0.011);
    const fist = () => sculpt(melt(0.02, ball([0, -0.135, 0], 0.05), rod([0, -0.12, 0.034], [0, -0.142, 0.06], 0.019, 0.016)), [-0.07, -0.2, -0.07], [0.07, -0.07, 0.1], 0.0095);
    for (const i of [0, 1] as const) {
      const [leg, knee, arm, elbow] = [f.legs[i], f.knees[i], f.arms[i], f.elbows[i]];
      put(leg, turned([[0.001, -0.19], [0.05, -0.17], [0.072, -0.13], [0.08, 0], [0.06, 0.05], [0.001, 0.07]], 28), trousers);
      put(knee, turned([[0.001, -0.136], [0.06, -0.136], [0.074, -0.124], [0.074, -0.06], [0.072, 0], [0.055, 0.045], [0.001, 0.07]], 28), trousers);
      put(knee, once("toys shoe", shoe), vinyl(look.shoes));
      put(knee, once("toys sole", under), vinyl(look.shoes === WHITE_SHOES ? "#cfc6b6" : WHITE_SHOES));
      put(arm, turned([[0.001, -0.18], [0.044, -0.165], [0.056, -0.125], [0.058, 0], [0.045, 0.036], [0.001, 0.056]], 28), shirt);
      put(elbow, turned([[0.001, -0.106], [0.05, -0.108], [0.062, -0.1], [0.062, -0.078], [0.056, -0.062], [0.056, 0], [0.042, 0.036], [0.001, 0.055]], 28), shirt);
      put(elbow, once("toys hand", fist), bare, [0, 0, 0], [i ? -1 : 1, 1, 1]);
    }
    dress(f.torso, { key: "toys", body: BODY, neck: 0.372, collar: 0.092, deep: 0.18, hem: 0.03, thick: 0.011, from: [-0.24, -0.05, -0.26], to: [0.24, 0.48, 0.22], cell: 0.009, material: vinyl, wool: vinyl }, who, main, look.trousers);

    const head = f.own;
    const cut = haircut(look.hair, { skull: pebble([0, 0, 0], [1, 1, 1], 2.5), thick: 0.075, soft: 0.09, big: 1.07 });
    put(head, once("toys head", () => sculpt(HEAD, [-0.38, -0.06, -0.32], [0.38, 0.58, 0.32], 0.018)), bare);
    put(head, once(`toys hair ${look.hair}`, () => sculpt(fitted(cut, ...SKULL), [-0.5, -0.24, -0.56], [0.5, 0.84, 0.52], 0.0165)), vinyl(look.hairColor));
    const eyes = [-1, 1].map((s) => {
      put(head, mark("cheek", egg([0, 0, 0], [0.034, 0.02, 0.006])), vinyl(blush(look.skin)), [s * 0.188, 0.142, 0.2455], 1, [0.16, s * 0.5, 0]);
      put(head, sphere(0.006), glint(), [s * 0.122 + 0.008, 0.216, 0.2845], [1, 1, 0.4]);
      return moving(put(head, mark("eye", egg([0, 0, 0], [0.0195, 0.029, 0.011])), vinyl(INK), [s * 0.122, 0.204, 0.272], 1, [0.06, s * 0.28, 0]));
    });
    const lips = vinyl(darker(look.skin, 0.62));
    const mouth = moving(put(head, mark("mouth", egg([0, 0, 0], [0.018, 0.007, 0.007])), lips, [0, 0.136, frontOf(HEAD, 0, 0.136)], 1, [0.2, 0, 0]));
    const smile = moving(put(head, smileOn("toys", HEAD, 0.13, 0.036, 0.015, 0.0052), lips));
    if (look.glasses) glasses(head, [0.122, 0.205, 0.288], 0.07, 0.0095, 0.31);
    if (who.role === "developer") headphones(head, [0.334, 0.23, 0], 0.612, 1.75);

    return finish(f, toys, BONES, [0, -0.17, 0.045], main, (t, { talks }) => {
      const closed = blink(t);
      for (const e of eyes) e.scale.y = 1 - closed * 0.88;
      mouth.visible = talks;
      smile.visible = !talks;
      mouth.scale.y = 1 + Math.abs(Math.sin(t * 9)) * 2.4;
    });
  },
};
