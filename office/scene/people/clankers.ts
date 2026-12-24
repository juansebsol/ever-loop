import { TorusGeometry, type Group } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Role } from "../../server/types.ts";
import { colorOf, type Look } from "../../world/look.ts";
import { once, turned } from "../kit.tsx";
import { headphones } from "./clothes.ts";
import { arc, blink, brass, darker, disc, finish, group, INK, lit, moving, put, skeleton, sphere, vinyl, type Bones } from "./parts.ts";
import { above, ball, below, block, both, cut, egg, grow, keep, melt, pebble, ring, rod, sculpt, sole, type Shape } from "./sculpt.ts";
import type { Style, Who } from "./style.ts";

/** Little robots. They have no hair, so each haircut is another head. */

const BONES: Bones = { hip: 0.55, hips: 0.085, thigh: 0.22, shoulder: [0.172, 0.31], spread: 0.24, upperArm: 0.19, neck: 0.43 };
const BODY = melt(0.1, egg([0, 0.22, 0], [0.178, 0.19, 0.142]), egg([0, 0.08, 0], [0.13, 0.1, 0.115]));
const SHELLS = ["#f0ebe0", "#e4e5e4", "#f3e7d3", "#d5dcdf", "#e9e2d8"];

interface Head {
  shape: Shape;
  /** The dark window in front. */
  glass: Shape;
  /** How far to the side the ears are, to the front the eyes, and up the top. */
  ears: number;
  front: number;
  top: number;
  /** How far apart the eyes are, how high, and how much they look to the side. */
  apart?: number;
  high?: number;
  turned?: number;
}
const barrel: Shape = (x, y, z) => {
  const [p, q] = [Math.sqrt(x * x + z * z) - 0.15, Math.abs(y - 0.19) - 0.13];
  return Math.min(Math.max(p, q), 0) + Math.sqrt(Math.max(p, 0) ** 2 + Math.max(q, 0) ** 2) - 0.03;
};
const HEADS: Record<Look["hair"], Head> = {
  short: { shape: pebble([0, 0.19, 0], [0.215, 0.165, 0.165], 4.2), glass: pebble([0, 0.19, 0.12], [0.168, 0.116, 0.056], 4.2), ears: 0.215, front: 0.169, top: 0.355, turned: 0 },
  swept: { shape: pebble([0, 0.19, 0], [0.19, 0.18, 0.18], 2.4), glass: pebble([0, 0.2, 0.105], [0.158, 0.082, 0.085], 3), ears: 0.19, front: 0.183, top: 0.37 },
  bun: { shape: ball([0, 0.2, 0], 0.192), glass: egg([0, 0.205, 0.075], [0.148, 0.128, 0.125]), ears: 0.192, front: 0.193, top: 0.392 },
  curls: { shape: barrel, glass: (x, y, z) => Math.max(Math.sqrt(x * x + z * z) - 0.186, Math.abs(y - 0.205) - 0.07, 0.055 - z), ears: 0.18, front: 0.179, top: 0.35 },
  bob: { shape: keep(0.05, egg([0, 0.16, 0], [0.205, 0.225, 0.19]), above(0.025)), glass: pebble([0, 0.18, 0.09], [0.15, 0.1, 0.102], 2.6), ears: 0.2, front: 0.185, top: 0.385 },
  long: { shape: pebble([0, 0.215, 0], [0.165, 0.205, 0.165], 2.8), glass: pebble([0, 0.215, 0.085], [0.122, 0.145, 0.086], 3), ears: 0.165, front: 0.164, top: 0.42, apart: 0.048, high: 0.235 },
};

/** Bends like the tube of a vacuum cleaner. */
const tube = (r: number, long: number) => {
  const rings = Math.round(long / 0.021);
  return turned([[0.001, -long - 0.02], ...Array.from({ length: rings + 1 }, (_, i) => [r * (i % 2 ? 1 : 0.8), -long + (i / rings) * (long + 0.012)] as const), [0.001, 0.03]], 24);
};
const bar = (w: number, h: number, deep: number) => once(`bar ${w} ${h}`, () => new RoundedBoxGeometry(w, h, deep, 4, Math.min(w, h) * 0.45));
const glassy = () => once("glassy", () => Object.assign(vinyl("#101318").clone(), { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06 }));

export const clankers: Style = {
  hip: BONES.hip,
  sit: 0.02,
  rocks: 0.07,
  eyes: 1.18,
  tall: 1.5,
  portrait: 0.74,
  tin: null,
  build(look, who) {
    const main = colorOf(who);
    const f = skeleton(BONES, look.size);
    const shell = vinyl(SHELLS[(parseInt(look.hairColor.slice(1), 16) >> 3) % SHELLS.length]!);
    const [color, dark, rubber] = [vinyl(main), vinyl("#2a2d33"), vinyl("#3b3f46")];

    put(f.body, once("bot hips", () => sculpt(melt(0.03, egg([0, 0, 0], [0.128, 0.078, 0.106]), rod([-0.085, -0.02, 0], [0.085, -0.02, 0], 0.056)), [-0.17, -0.11, -0.13], [0.17, 0.1, 0.13], 0.013)), dark);
    const boot = () => sculpt(keep(0.02, melt(0.05, egg([0, -0.255, 0.04], [0.078, 0.07, 0.112]), rod([0, -0.24, -0.01], [0, -0.165, -0.008], 0.066, 0.06)), above(-0.3), below(-0.138)), [-0.11, -0.33, -0.11], [0.11, -0.11, 0.18], 0.0125);
    const under = () => sculpt(sole([0, -0.01], [0, 0.058], 0.07, 0.082, -0.335, -0.29, 0.014), [-0.1, -0.35, -0.1], [0.1, -0.27, 0.17], 0.011);
    const cuff = () => sculpt(keep(0.014, rod([0, -0.03, 0], [0, -0.13, 0], 0.036, 0.056), above(-0.15)), [-0.08, -0.2, -0.08], [0.08, 0.03, 0.08], 0.0105);
    const claw = () => sculpt(melt(0.018, ball([0, -0.165, 0], 0.036), rod([0, -0.185, -0.016], [0, -0.228, -0.006], 0.0175, 0.016), rod([0, -0.175, 0.022], [0, -0.214, 0.036], 0.0165, 0.0145)), [-0.05, -0.26, -0.06], [0.05, -0.11, 0.07], 0.0085);
    for (const i of [0, 1] as const) {
      const [leg, knee, arm, elbow] = [f.legs[i], f.knees[i], f.arms[i], f.elbows[i]];
      put(leg, tube(0.05, 0.19), rubber);
      put(knee, sphere(0.05), shell);
      put(knee, tube(0.044, 0.15), rubber);
      put(knee, once("bot boot", boot), shell);
      put(knee, once("bot sole", under), dark);
      put(arm, sphere(0.06), color, [i ? -0.008 : 0.008, 0, 0]);
      put(arm, tube(0.036, 0.17), rubber, [0, -0.02, 0]);
      put(elbow, sphere(0.038), shell);
      put(elbow, once("bot cuff", cuff), shell);
      put(elbow, once("bot claw", claw), dark);
    }
    put(f.torso, once("bot body", () => sculpt(BODY, [-0.22, -0.05, -0.18], [0.22, 0.45, 0.18], 0.014)), color);
    put(f.torso, once("bot belly", () => sculpt(keep(0.012, grow(BODY, 0.006), pebble([0, 0.2, 0.14], [0.098, 0.11, 0.09], 3.4)), [-0.13, 0.05, 0.02], [0.13, 0.35, 0.18], 0.0095)), shell);
    put(f.torso, turned([[0.001, 0.36], [0.07, 0.385], [0.052, 0.4], [0.062, 0.412], [0.05, 0.424], [0.06, 0.438], [0.05, 0.45], [0.001, 0.47]], 32), rubber);
    sign(f.torso, who, main);

    const head = f.own;
    const { shape, glass, ears, front, top, apart = 0.062, high = 0.205, turned: aside = 0.26 } = HEADS[look.hair];
    put(head, once(`bot head ${look.hair}`, () => sculpt(cut(0.014, shape, grow(glass, 0.002)), [-0.26, -0.02, -0.22], [0.26, 0.45, 0.24], 0.0078)), shell);
    put(head, once(`bot glass ${look.hair}`, () => sculpt(keep(0.012, grow(glass, 0.014), grow(shape, -0.009)), [-0.24, 0, -0.1], [0.24, 0.44, 0.24], 0.0085)), glassy());
    if (who.role === "developer") headphones(head, [ears + 0.004, 0.195, 0], top + 0.02, 1.25, main);
    else {
      for (const s of [-1, 1]) {
        put(head, disc(0.062, 0.054, 0.034), color, [s * (ears + 0.004), 0.195, 0], 1, [0, 0, (s * -Math.PI) / 2]);
        put(head, disc(0.03, 0.028, 0.012), dark, [s * (ears + 0.024), 0.195, 0], 1, [0, 0, (s * -Math.PI) / 2]);
      }
      if (who.role === "designer" || who.role === "tester") hat(head, who.role, top, main);
      else aerial(head, look.hair, top, main);
    }

    // Amber means at work, here as everywhere in the office.
    const [amber, calm] = [lit("#ff9c1a", 1.7), lit("#8fe3f2", 1.15)];
    const window = group(head, 0, high, front);
    const deep = aside ? -0.012 : 0;
    const eye = once("bot eye", () => sculpt(pebble([0, 0, 0], [0.0195, 0.031, 0.008], 3.2), [-0.03, -0.04, -0.012], [0.03, 0.04, 0.012], 0.0032));
    const awake = [-1, 1].map((s) => moving(put(window, eye, amber, [s * apart, 0, deep], 1, [0, s * aside, 0])));
    const resting = [-1, 1].map((s) => moving(put(window, arc(0.021, 0.0062, 2.7), calm, [s * apart, -0.008, deep + 0.004], 1, [0, s * aside, 0])));
    const mouth = moving(put(window, bar(0.056, 0.012, 0.012), amber, [0, -0.062, 0]));
    if (who.role === "researcher") put(head, once("monocle", () => new TorusGeometry(0.048, 0.0065, 12, 44)), brass(), [apart, high, front + 0.012 + deep], 1, [0, aside, 0]);

    return finish(f, clankers, BONES, [0, -0.22, 0.04], main, (t, { talks, works }) => {
      const closed = blink(t);
      const glance = Math.round(Math.sin(t * 0.9) * 1.4) * 0.007;
      awake.forEach((e, i) => {
        e.visible = works || talks;
        e.scale.y = Math.max(0.12, 1 - closed * 1.1);
        e.position.x = (i ? apart : -apart) + glance;
      });
      for (const e of resting) e.visible = !works && !talks;
      mouth.visible = talks;
      mouth.scale.set(0.6 + Math.abs(Math.sin(t * 7)) * 0.8, 0.7 + Math.abs(Math.sin(t * 11)) * 1.6, 1);
    });
  },
};

/** A sign of the job on the belly. */
function sign(torso: Group, { role, color }: Who, main: string): void {
  const ink = vinyl(darker(main, 0.45));
  if (role === "manager") {
    const bow = () => sculpt(melt(0.012, both(rod([0.012, 0, 0], [0.05, 0, 0], 0.011, 0.027)), ball([0, 0, 0], 0.016)), [-0.085, -0.04, -0.04], [0.085, 0.04, 0.04], 0.0075);
    put(torso, once("bot bow tie", bow), ink, [0, 0.355, 0.112], [1, 1, 0.7], [-0.5, 0, 0]);
  }
  if (role === "tester") {
    put(torso, bar(0.018, 0.05, 0.014), ink, [-0.026, 0.198, 0.149], 1, [0, 0, 0.75]);
    put(torso, bar(0.018, 0.094, 0.014), ink, [0.014, 0.212, 0.149], 1, [0, 0, -0.65]);
  } else if (role || color) for (const [i, wide] of [0.075, 0.05].entries()) put(torso, bar(wide, 0.013, 0.012), ink, [(wide - 0.075) / 2, 0.225 - i * 0.03, 0.148]);
}

/** A beret for designers, and a helmet for testers. */
function hat(head: Group, role: Extract<Role, "designer" | "tester">, top: number, color: string): void {
  if (role === "designer") {
    const beret = () => sculpt(melt(0.02, egg([0.03, 0.035, -0.01], [0.17, 0.052, 0.158]), ring([0, 0, 0], 0.118, 0.018), rod([0.03, 0.08, -0.01], [0.036, 0.112, -0.01], 0.009, 0.007)), [-0.2, -0.05, -0.2], [0.24, 0.14, 0.2], 0.0115);
    put(head, once("beret", beret), vinyl(color), [0.012, top - 0.028, -0.012], 1, [-0.06, 0, -0.13]);
    return;
  }
  const helmet = () => {
    const dome = keep(0.008, egg([0, 0, 0], [0.172, 0.125, 0.175]), above(0));
    const brim = keep(0.008, egg([0, 0.004, 0.05], [0.178, 0.016, 0.2]), above(-0.006));
    const ridge = keep(0.01, egg([0, 0, 0], [0.03, 0.138, 0.186]), above(0));
    return sculpt(melt(0.012, dome, brim, ridge), [-0.2, -0.03, -0.2], [0.2, 0.16, 0.27], 0.0105);
  };
  put(head, once("helmet", helmet), vinyl(color), [0, top - 0.062, -0.004], 1.02, [-0.08, 0, 0]);
}

/** What stands on the other heads, so that no two are alike. */
function aerial(head: Group, kind: Look["hair"], top: number, color: string): void {
  const [paint, dark] = [vinyl(color), vinyl(INK)];
  const wire = (x: number, long: number, lean: number) => {
    const g = group(head, x, top - 0.012);
    g.rotation.z = lean;
    put(g, disc(0.026, 0.018, 0.022), dark, [0, 0.008, 0]);
    put(g, disc(0.0065, 0.0055, long), dark, [0, long / 2, 0]);
    put(g, sphere(0.021), paint, [0, long + 0.012, 0]);
  };
  switch (kind) {
    case "short":
      wire(-0.06, 0.11, 0.42);
      wire(0.06, 0.11, -0.42);
      break;
    case "bun":
      wire(0, 0.1, 0);
      break;
    case "long":
      wire(0.05, 0.13, -0.12);
      break;
    case "bob":
      put(head, disc(0.05, 0.03, 0.03), paint, [0, top - 0.002, 0]);
      break;
    case "curls":
      put(head, turned([[0.001, 0], [0.06, 0], [0.055, 0.014], [0.02, 0.024], [0.018, 0.038], [0.028, 0.05], [0.022, 0.068], [0.001, 0.075]], 32), paint, [0, top - 0.004, 0]);
      break;
    case "swept":
      put(head, once("fin", () => sculpt(keep(0.01, egg([0, 0, 0], [0.018, 0.07, 0.13]), above(-0.03)), [-0.04, -0.05, -0.15], [0.04, 0.09, 0.15], 0.009)), paint, [0, top - 0.004, -0.02]);
      break;
  }
}
