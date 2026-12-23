import { DirectionalLight, HemisphereLight, NeutralToneMapping, PerspectiveCamera, Scene, WebGLRenderer } from "three";
import type { Role } from "../server/types.ts";
import { lookOf } from "../world/look.ts";
import { buildFigure } from "./figure.ts";

/** Portraits of the people in the room, taken once each. */

const SIZE = 160;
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
    const camera = new PerspectiveCamera(19, 1, 0.1, 10);
    camera.position.set(0.42, 1.55, 1.62);
    camera.lookAt(0, 1.435, 0);
    return { gl, scene, camera };
  } catch {
    return null;
  }
}

/** Null where 3D graphics do not work. */
export function portraitOf(name: string, role: Role): HTMLCanvasElement | null {
  const key = `${role} ${name}`;
  if (taken.has(key)) return taken.get(key)!;
  if (studio === undefined) studio = open();
  if (!studio) return null;
  const { root, letGo } = buildFigure({ ...lookOf(name, role), size: 1 }, role);
  studio.scene.add(root);
  studio.gl.render(studio.scene, studio.camera);
  studio.scene.remove(root);
  letGo();
  const picture = document.createElement("canvas");
  picture.width = picture.height = SIZE;
  picture.getContext("2d")!.drawImage(studio.gl.domElement, 0, 0);
  taken.set(key, picture);
  return picture;
}
