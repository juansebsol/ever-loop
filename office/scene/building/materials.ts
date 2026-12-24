import { Color, MeshPhysicalMaterial, MeshStandardMaterial, RepeatWrapping } from "three";
import { dice, drawn, once } from "../kit.tsx";

/** What the buildings are made of. */

/** What the light of the moment means for windows and lamps, the time that passes outside, and how much is seen of the people there. */
export const mood = { night: { value: 0 }, sky: { value: new Color("#cfe6f2") }, time: { value: 0 }, people: { value: 1 } };

const metal = (key: string, color: string, metalness: number, roughness: number) => once(`metal ${key}`, () => new MeshPhysicalMaterial({ color, metalness, roughness }));
export const BRONZE = () => metal("bronze", "#5a4a3c", 0.62, 0.38);
export const STEEL = () => metal("steel", "#2b2e31", 0.4, 0.5);

const lamps: Array<{ material: MeshStandardMaterial; day: number; dark: number }> = [];
/** Glows at night, and hardly by day. */
export const lamp = (color: string, dark: number, day: number) =>
  once(`lamp ${color} ${dark} ${day}`, () => {
    const material = new MeshStandardMaterial({ color, emissive: new Color(color), roughness: 0.5 });
    lamps.push({ material, day, dark });
    return material;
  });

/** `night` goes from 0 to 1. */
export function setMood(night: number, sky: string): void {
  mood.night.value = night;
  mood.sky.value.set(sky);
  for (const { material, day, dark } of lamps) material.emissiveIntensity = day + (dark - day) * night;
}

/** A surface with a pattern that repeats after so many meters. */
const surface = (key: string, meters: number, roughness: number, draw: (c: CanvasRenderingContext2D, px: number) => void) =>
  once(`surface ${key}`, () => {
    const map = drawn(1024, 1024, (c) => draw(c, 1024));
    map.wrapS = map.wrapT = RepeatWrapping;
    map.repeat.set(1 / meters, 1 / meters);
    return new MeshPhysicalMaterial({ map, roughness });
  });

function fill(c: CanvasRenderingContext2D, px: number, color: string): void {
  c.fillStyle = color;
  c.fillRect(0, 0, px, px);
}

function speckle(c: CanvasRenderingContext2D, px: number, n: number, colors: string[], size: number, seed: number): void {
  const random = dice(seed);
  for (let i = 0; i < n; i++) {
    c.fillStyle = colors[Math.floor(random() * colors.length)]!;
    c.fillRect(random() * px, random() * px, size * (0.5 + random()), size * (0.5 + random()));
  }
}

/** Pale stone with faint layers. */
export const stone = (base: string) =>
  surface(`stone ${base}`, 3, 0.78, (c, px) => {
    fill(c, px, base);
    const random = dice(12);
    for (let i = 0; i < 420; i++) {
      const y = random() * px;
      c.fillStyle = random() < 0.55 ? "rgba(120,98,72,.055)" : "rgba(255,250,240,.09)";
      c.fillRect(random() < 0.4 ? random() * px : 0, y, px, 0.6 + random() * 4);
    }
    speckle(c, px, 1500, ["rgba(90,72,52,.10)", "rgba(255,255,255,.12)"], 3, 5);
  });

/** Stone slabs on the ground, of a size in meters. */
export const slabs = (base: string, wide = 1.2, long = 1.2) =>
  surface(`slabs ${base} ${wide} ${long}`, 4.8, 0.86, (c, px) => {
    const m = px / 4.8;
    const random = dice(31);
    fill(c, px, base);
    for (let row = 0, y = 0; y < px - 1; row++, y += wide * m) {
      for (let x = ((row % 2) * long * m) / 2 - long * m; x < px; x += long * m) {
        c.fillStyle = `rgba(${random() < 0.5 ? "60,50,38" : "255,250,240"},${random() * 0.09})`;
        c.fillRect(x, y, long * m, wide * m);
        c.strokeStyle = "rgba(60,52,42,.42)";
        c.lineWidth = 2.4;
        c.strokeRect(x, y, long * m, wide * m);
      }
    }
    speckle(c, px, 2600, ["rgba(70,60,48,.10)", "rgba(255,255,255,.10)"], 3, 9);
  });

export const lawn = () =>
  surface("lawn", 5, 0.92, (c, px) => {
    fill(c, px, "#66753f");
    speckle(c, px, 15_000, ["rgba(70,86,44,.4)", "rgba(132,145,84,.32)", "rgba(92,106,58,.4)"], 5, 17);
  });

export const gravel = () =>
  surface("gravel", 2.4, 0.92, (c, px) => {
    fill(c, px, "#a89f90");
    speckle(c, px, 16_000, ["#978e80", "#b9b0a1", "#857c6f", "#c6beb0"], 8, 21);
  });

export const planks = (base: string) =>
  surface(`planks ${base}`, 2.8, 0.72, (c, px) => {
    const random = dice(6);
    const wide = px / 20;
    fill(c, px, base);
    for (let y = 0; y < px - 1; y += wide) {
      c.fillStyle = `rgba(${random() < 0.5 ? "40,24,10" : "255,236,205"},${random() * 0.13})`;
      c.fillRect(0, y, px, wide);
      c.fillStyle = "rgba(60,38,18,.07)";
      for (let k = 0; k < 6; k++) c.fillRect(0, y + random() * wide, px, 1.4);
      c.fillStyle = "rgba(38,24,12,.62)";
      c.fillRect(0, y, px, 3);
    }
  });

export const brickwork = () =>
  surface("brickwork", 2.4, 0.92, (c, px) => {
    fill(c, px, "#93857a");
    const random = dice(23);
    const colors = ["#7a4f40", "#6d4538", "#855846", "#613d33", "#8d6250", "#744a3c", "#583a33"];
    const [w, h] = [px / 10, px / 32];
    for (let row = 0; row < 32; row++) {
      for (let k = -1; k < 11; k++) {
        // Those at the edges go on at the other side.
        c.fillStyle = k === -1 || k === 10 ? "#744a3c" : colors[Math.floor(random() * colors.length)]!;
        c.fillRect(k * w + (row % 2 ? w / 2 : 0) + 1.6, row * h + 1.6, w - 3.2, h - 3.2);
      }
    }
  });
