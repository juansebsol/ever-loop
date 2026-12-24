import { CylinderGeometry, type Group } from "three";
import { colorOf } from "../../world/look.ts";
import { once, turned } from "../kit.tsx";
import { dress, glasses, headphones } from "./clothes.ts";
import { haircut } from "./hair.ts";
import { blink, cloth, darker, dome, finish, glint, group, hairy, INK, knit, moving, put, skeleton, skin, smileOn, sphere, vinyl, WHITE_SHOES, type Bones } from "./parts.ts";
import { above, ball, both, cut, egg, fitted, frontOf, keep, melt, rod, sculpt, sole, type Point } from "./sculpt.ts";
import type { Style } from "./style.ts";

/** Like in an animated film: big eyes that blink, sculpted hair, real clothes. */

const BONES: Bones = { hip: 0.8, hips: 0.066, thigh: 0.36, shoulder: [0.143, 0.37], spread: 0.21, upperArm: 0.225, neck: 0.43 };
const BODY = melt(0.09, egg([0, 0.26, -0.002], [0.138, 0.16, 0.102]), egg([0, 0.05, 0], [0.142, 0.17, 0.112]), rod([-0.1, 0.362, -0.008], [0.1, 0.362, -0.008], 0.052), rod([0, 0.34, -0.01], [0, 0.45, -0.004], 0.056, 0.05));
/** The middle and the size of the skull. */
const SKULL: [Point, Point] = [[0, 0.24, -0.006], [0.17, 0.174, 0.168]];
const EAR = cut(0.012, egg([0.17, 0.2, -0.012], [0.022, 0.044, 0.032]), ball([0.196, 0.204, 0.006], 0.02));
const JAW = egg([0, 0.142, 0.032], [0.116, 0.094, 0.106]);
const NOSE = egg([0, 0.184, 0.176], [0.0215, 0.018, 0.022]);
const HEAD = melt(0.013, melt(0.03, melt(0.1, egg(...SKULL), JAW), rod([0, -0.03, -0.012], [0, 0.08, -0.006], 0.046)), both(EAR), NOSE);

const EYES = ["#5d3d26", "#40612f", "#3a5f7d", "#6b4a2a"];

/** Two fingers together, two more, and the thumb to the front. */
export const hand = () =>
  once("hand", () =>
    sculpt(
      melt(0.02, egg([0, -0.04, 0.002], [0.023, 0.043, 0.036]), rod([0, -0.066, -0.014], [0.002, -0.112, -0.008], 0.017, 0.013), rod([0, -0.068, 0.012], [0.002, -0.116, 0.014], 0.018, 0.0135), rod([0, -0.03, 0.026], [0.004, -0.068, 0.052], 0.0145, 0.0105)),
      [-0.05, -0.15, -0.06],
      [0.05, 0.03, 0.09],
      0.008,
    ),
  );

function trainer(foot: Group, color: string, low: number): void {
  const upper = () => sculpt(keep(0.013, melt(0.053, egg([0, -0.053, 0.093], [0.057, 0.042, 0.083]), egg([0, -0.028, -0.004], [0.051, 0.055, 0.058])), above(-0.072)), [-0.085, -0.095, -0.095], [0.085, 0.053, 0.212], 0.0105);
  put(foot, once("film shoe", upper), vinyl(color), [0, low, 0]);
  put(foot, once("film sole", () => sculpt(sole([0, -0.013], [0, 0.106], 0.05, 0.06, -0.089, -0.059, 0.011), [-0.085, -0.106, -0.095], [0.085, -0.042, 0.212], 0.009)), vinyl(color === WHITE_SHOES ? "#cfc6b6" : WHITE_SHOES), [0, low, 0]);
}

export const film: Style = {
  hip: BONES.hip,
  sit: 0,
  rocks: 0,
  eyes: 1.46,
  tall: 1.76,
  portrait: 0.66,
  tin: 1.16,
  build(look, who) {
    const main = colorOf(who);
    const f = skeleton(BONES, look.size);
    const [trousers, bare] = [cloth(look.trousers), skin(look.skin)];
    const sleeve = who.role === "manager" || who.role === "developer" || who.role === "tester" ? cloth(main) : knit(main);
    const rolledUp = who.role === "tester" || who.role === null;

    put(f.body, once("film hips", () => sculpt(egg([0, 0, 0], [0.124, 0.085, 0.098]), [-0.16, -0.12, -0.12], [0.16, 0.11, 0.12], 0.015)), trousers);
    for (const i of [0, 1] as const) {
      const [leg, knee, arm, elbow] = [f.legs[i], f.knees[i], f.arms[i], f.elbows[i]];
      put(leg, turned([[0.001, -0.42], [0.045, -0.41], [0.062, -0.36], [0.065, -0.2], [0.07, 0], [0.058, 0.045], [0.001, 0.068]], 24), trousers);
      put(knee, turned([[0.001, -0.29], [0.045, -0.292], [0.06, -0.296], [0.062, -0.27], [0.058, -0.24], [0.06, -0.1], [0.064, 0], [0.05, 0.045], [0.001, 0.062]], 24), trousers);
      put(knee, once("film ankle", () => new CylinderGeometry(0.034, 0.034, 0.12, 20)), bare, [0, -0.32, 0]);
      trainer(knee, look.shoes, -0.35);
      put(arm, turned([[0.001, -0.268], [0.035, -0.255], [0.045, -0.225], [0.047, -0.12], [0.056, 0], [0.047, 0.036], [0.001, 0.056]], 24), sleeve);
      if (rolledUp) {
        put(elbow, turned([[0.001, -0.2], [0.026, -0.195], [0.03, -0.1], [0.036, 0], [0.028, 0.026], [0.001, 0.036]], 24), bare);
        put(elbow, turned([[0.001, -0.046], [0.044, -0.048], [0.051, -0.036], [0.051, -0.008], [0.046, 0.012], [0.001, 0.04]], 24), cloth(darker(main, 0.1)));
      } else put(elbow, turned([[0.001, -0.17], [0.032, -0.172], [0.043, -0.176], [0.044, -0.155], [0.039, -0.14], [0.042, -0.08], [0.045, 0], [0.034, 0.032], [0.001, 0.044]], 24), sleeve);
      put(elbow, hand(), bare, [0, -0.176, 0], [i ? -1 : 1, 1, 1]);
    }
    dress(f.torso, { key: "film", body: BODY, neck: 0.432, collar: 0.064, deep: 0.24, hem: -0.045, thick: 0.0085, from: [-0.24, -0.12, -0.19], to: [0.24, 0.53, 0.2], cell: 0.0085, material: cloth, wool: knit }, who, main, look.trousers);

    const head = f.own;
    put(head, once("film head", () => sculpt(HEAD, [-0.24, -0.06, -0.22], [0.24, 0.46, 0.23], 0.0115)), bare);
    put(head, once(`film hair ${look.hair}`, () => sculpt(fitted(haircut(look.hair, { thick: 0.075, soft: 0.08, big: 1 }), ...SKULL), [-0.3, -0.11, -0.34], [0.3, 0.58, 0.29], 0.0105)), hairy(look.hairColor));
    const lids = [-1, 1].map((s) => {
      const eye = group(head, s * 0.0625, 0.23, 0.12);
      eye.rotation.y = s * 0.24;
      put(eye, sphere(0.041), vinyl("#fbf8f3"), [0, 0, 0], [0.94, 1.14, 1]);
      put(eye, sphere(0.0268), vinyl(EYES[look.hairColor.charCodeAt(3) % EYES.length]!), [-s * 0.0075, 0, 0.0232], [1, 1.12, 0.73]);
      put(eye, sphere(0.0165), vinyl("#17130f"), [-s * 0.0085, 0, 0.0322], [1, 1.12, 0.68]);
      put(eye, sphere(0.0066), glint(), [-s * 0.0085 + 0.009, 0.0125, 0.0405], [1, 1, 0.5]);
      return put(group(eye), dome(0.0436), bare, [0, 0, 0], [0.95, 1.13, 1]);
    });
    const brow = () => sculpt(rod([-0.026, 0.002, 0], [0.028, -0.003, -0.006], 0.0095, 0.0062), [-0.045, -0.02, -0.02], [0.045, 0.02, 0.02], 0.0035);
    const brows = [-1, 1].map((s) => put(group(head, s * 0.066, 0.308, 0.147), once("film brow", brow), hairy(darker(look.hairColor, 0.15)), [0, 0, 0], [s, 1, 1], [0.1, s * 0.34, s * -0.1]));
    const smile = moving(put(head, smileOn("film", HEAD, 0.118, 0.043, 0.02, 0.0052), skin("#8a3d36")));
    const mouth = moving(put(head, sphere(0.024), skin("#6e2c2b"), [0, 0.124, frontOf(HEAD, 0, 0.124) - 0.004], [1.25, 0.6, 0.45]));
    const tongue = moving(put(head, sphere(0.0135), skin("#cf6f68"), [0, 0.115, frontOf(HEAD, 0, 0.115)], [1.2, 0.5, 0.5]));
    if (look.glasses) glasses(head, [0.066, 0.228, 0.172], 0.054, 0.0056, 0.176);
    if (who.role === "developer") headphones(head, [0.188, 0.21, -0.008], 0.458, 1.2, INK);

    return finish(f, film, BONES, [0, -0.24, 0.05], main, (t, { talks, works }) => {
      const closed = blink(t);
      // They look down a little at their screens.
      for (const lid of lids) lid.rotation.x = (works ? -0.74 : -0.86) + closed * 2.35;
      brows.forEach((b, i) => (b.position.y = (talks ? Math.max(0, Math.sin(t * 1.3 + i * 0.2)) * 0.012 : 0) - closed * 0.004));
      smile.visible = !talks;
      mouth.visible = tongue.visible = talks;
      mouth.scale.y = 0.3 + Math.abs(Math.sin(t * 9)) * 0.75;
    });
  },
};
