import { DirectionalLight, HemisphereLight, NeutralToneMapping, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from "three";
import type { Kind } from "../server/types.ts";
import type { StyleId } from "../world/designs.ts";
import { lookOf } from "../world/look.ts";
import { PEOPLE } from "./people/index.ts";

/** Portraits of the people in the room, taken once each. */

const SIZE = 160;
const FROM = new Vector3(0.42, 0.12, 1.62).normalize();
/** How many meters away a camera has to be to see one meter. */
const AWAY = 3;
const taken = new Map<string, HTMLCanvasElement | null>();
let studio: { gl: WebGLRenderer; scene: Scene; camera: PerspectiveCamera } | null | undefined;

function open(): typeof studio {
  try {
    const gl = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    gl.setSize(SIZE, SIZE, false);
    gl.toneMapping = NeutralToneMapping;
    const scene = new Scene();
    const key = new DirectionalLight("#fff0df", 3.1);
    key.position.set(-1.6, 2.4, 2.4);
    const rim = new DirectionalLight("#b9cdf5", 2.2);
    rim.position.set(2.4, 1.6, -1.8);
    scene.add(key, rim, new HemisphereLight("#eaf1fa", "#8d8078", 1.5));
    return { gl, scene, camera: new PerspectiveCamera((Math.atan(0.5 / AWAY) * 360) / Math.PI, 1, 0.1, 20) };
  } catch {
    return null;
  }
}

/** What somebody does in a picture. When they clock in they wear their tin heads. */
export type Doing = "works" | "rests" | "clocks in";

/** Null where 3D graphics do not work. */
export function portraitOf(style: StyleId, name: string, { role, color }: Pick<Kind, "role" | "color">, doing: Doing = "rests"): HTMLCanvasElement | null {
  const key = `${style} ${role ?? color} ${name} ${doing}`;
  if (taken.has(key)) return taken.get(key)!;
  if (studio === undefined) studio = open();
  if (!studio) return null;
  const { eyes, portrait, tin, build } = PEOPLE[style];
  const figure = build({ ...lookOf(name, role), size: 1 }, { role, color });
  const covered = doing === "clocks in" && figure.tin !== null;
  figure.own.visible = !covered;
  if (figure.tin) figure.tin.visible = covered;
  figure.face(1, { talks: false, works: doing !== "rests" });
  // The tin head is bigger, so it is taken from further away.
  const seen = covered ? Math.max(portrait, tin! * 0.98) : portrait;
  const middle = new Vector3(0, eyes - (covered ? seen * 0.06 : 0), 0);
  studio.camera.position.copy(FROM).multiplyScalar(seen * AWAY).add(middle);
  studio.camera.lookAt(middle);
  studio.scene.add(figure.root);
  studio.gl.render(studio.scene, studio.camera);
  studio.scene.remove(figure.root);
  figure.letGo();
  const picture = document.createElement("canvas");
  picture.width = picture.height = SIZE;
  picture.getContext("2d")!.drawImage(studio.gl.domElement, 0, 0);
  taken.set(key, picture);
  return picture;
}
