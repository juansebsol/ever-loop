import { BufferGeometry, Matrix4, Mesh, type Material, type Object3D } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Hundreds of small parts take long to draw, one big part does not. So parts that
 * never move against each other and look the same become one. What moves or
 * changes on its own is marked with LIVE, and is only fused within itself.
 */
export const LIVE = { live: true };

function placed(geometry: BufferGeometry, at: Matrix4): BufferGeometry {
  const g = new BufferGeometry();
  for (const name of ["position", "normal", "uv"]) g.setAttribute(name, geometry.getAttribute(name).clone());
  g.setIndex(geometry.index ? geometry.index.clone() : Array.from({ length: geometry.getAttribute("position").count }, (_, i) => i));
  return g.applyMatrix4(at);
}

/**
 * Gives back how to undo it. The parts stay where they are, unseen, because clicks
 * are still meant for them. With `forGood` they are gone, and it cannot be undone.
 */
export function fuse(root: Object3D, forGood = false): () => void {
  root.updateWorldMatrix(true, true);
  const undo: Array<() => void> = [];
  const alike = new Map<string, Mesh[]>();
  const inside: Object3D[] = [];
  const look = (o: Object3D) => {
    for (const child of o.children) {
      if (child.userData.live) {
        inside.push(child);
        continue;
      }
      if (child instanceof Mesh && child.visible && !("isInstancedMesh" in child) && !child.children.length) {
        const key = `${(child.material as Material).uuid} ${child.castShadow} ${child.receiveShadow}`;
        alike.set(key, [...(alike.get(key) ?? []), child]);
      }
      look(child);
    }
  };
  look(root);
  const back = root.matrixWorld.clone().invert();
  for (const parts of alike.values()) {
    if (parts.length < 2) continue;
    const one = parts[0]!;
    const all = parts.map((p) => placed(p.geometry, new Matrix4().multiplyMatrices(back, p.matrixWorld)));
    const whole = new Mesh(mergeGeometries(all), one.material);
    whole.castShadow = one.castShadow;
    whole.receiveShadow = one.receiveShadow;
    if (!forGood) whole.raycast = () => {};
    for (const g of all) g.dispose();
    for (const p of parts) forGood ? p.removeFromParent() : (p.visible = p.matrixAutoUpdate = false);
    root.add(whole);
    undo.push(() => {
      whole.geometry.dispose();
      if (forGood) return;
      root.remove(whole);
      for (const p of parts) p.visible = p.matrixAutoUpdate = true;
    });
  }
  undo.push(...inside.map((o) => fuse(o, forGood)));
  return () => undo.forEach((u) => u());
}
