import { arrange, partsOf, whole, type Part } from "../world/sheet.ts";
import { once } from "./kit.tsx";

/** The desktop of the team's computers: a photo, and on it in windows what they work with. */

/** Null when it could not be loaded: then the desktop has one color. */
export const background = () =>
  once("desktop", () => {
    const image = new Image();
    image.src = "/desktop.jpg";
    return image.decode().then(
      () => image,
      () => null,
    );
  });

const known = new Map<string, Part[]>();
/** Empty when it is one picture, and no sheet with many of them. */
export function sheetIn(image: HTMLImageElement): Part[] {
  const { src, naturalWidth: width, naturalHeight: height } = image;
  if (!known.has(src)) {
    const canvas = painted(width, height, (c) => c.drawImage(image, 0, 0), true);
    known.set(src, partsOf(canvas.getContext("2d")!.getImageData(0, 0, width, height)));
  }
  return known.get(src)!;
}
export const partsIn = (image: HTMLImageElement): Part[] => {
  const parts = sheetIn(image);
  return parts.length ? parts : [whole(image.naturalWidth, image.naturalHeight)];
};

export function painted(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void, readBack = false): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d", { willReadFrequently: readBack })!);
  return canvas;
}

const MENUS = ["Browser", "File", "Edit", "View", "History", "Window", "Help"];
const APPS = [["#6fc3ff", "#1f6fe0"], ["#ffffff", "#d5dae2"], ["#ffd166", "#f08a24"], ["#8ee39a", "#28a55a"], ["#565d6b", "#23272f"], ["#ff9aa8", "#dd3e5c"], ["#c7a6ff", "#7b4fd6"], ["#7fe3dc", "#1c9aa0"]] as const;

/** `parts` of the picture, each in a window of its own. */
export function drawDesktop(c: CanvasRenderingContext2D, photo: HTMLImageElement | null, { image, parts }: { image: CanvasImageSource; parts: Part[] }): void {
  const { width, height } = c.canvas;
  c.imageSmoothingQuality = "high";
  /** One hundredth of the height. */
  const u = height / 100;
  c.fillStyle = "#4b4766";
  c.fillRect(0, 0, width, height);
  if (photo) {
    const size = Math.max(width / photo.width, height / photo.height);
    c.drawImage(photo, (width - photo.width * size) / 2, (height - photo.height * size) / 2, photo.width * size, photo.height * size);
  }
  const block = (x: number, y: number, w: number, h: number, round: number, fill: string | CanvasGradient) => {
    c.fillStyle = fill;
    c.beginPath();
    c.roundRect(x, y, w, h, round);
    c.fill();
  };

  // The bar at the top: menus on the left, the battery and the connection on the right.
  block(0, 0, width, 4.6 * u, 0, "rgba(24,20,38,.42)");
  const middle = 2.35 * u;
  block(2.2 * u, middle - 0.9 * u, 1.8 * u, 1.8 * u, 0.9 * u, "#ffffff");
  c.textBaseline = "middle";
  let x = 6 * u;
  for (const [i, word] of MENUS.entries()) {
    c.font = `${i ? 450 : 700} ${2.15 * u}px system-ui, sans-serif`;
    c.fillText(word, x, middle);
    x += c.measureText(word).width + 2.7 * u;
  }
  c.strokeStyle = "#ffffff";
  c.lineWidth = 0.22 * u;
  c.beginPath();
  c.roundRect(width - 6 * u, middle - 0.9 * u, 3.4 * u, 1.8 * u, 0.55 * u);
  c.stroke();
  block(width - 5.65 * u, middle - 0.55 * u, 2.1 * u, 1.1 * u, 0.25 * u, "#ffffff");
  c.lineWidth = 0.34 * u;
  for (const r of [0.5, 1.15, 1.8]) {
    c.beginPath();
    c.arc(width - 9.2 * u, middle + 0.85 * u, r * u, -Math.PI * 0.75, -Math.PI * 0.25);
    c.stroke();
  }

  // The windows, between the bar and the programs.
  const room = { top: 5.5 * u, high: 82 * u };
  const single = parts.length === 1;
  const bar = single ? 3.6 * u : 0;
  // One alone leaves something of the photo around it.
  const size = single ? 0.9 : 1;
  const area = { wide: width * size, high: (room.high - bar) * size };
  for (const p of arrange(parts, area.wide / area.high)) {
    const [w, h] = [p.wide * area.wide, p.high * area.high + bar];
    const [left, top] = [(width - area.wide) / 2 + p.left * area.wide, room.top + (room.high - bar - area.high) / 2 + p.top * area.high];
    const round = single ? 1.5 * u : 0.9 * u;
    c.save();
    c.shadowColor = "rgba(8,5,20,.55)";
    c.shadowBlur = single ? 6 * u : 3 * u;
    c.shadowOffsetY = single ? 2 * u : 1 * u;
    block(left, top, w, h, round, "#eceef1");
    c.restore();
    c.save();
    c.beginPath();
    c.roundRect(left, top, w, h, round);
    c.clip();
    c.drawImage(image, p.x, p.y, p.w, p.h, left, top + bar, w, h - bar);
    c.restore();
    if (single) for (const [i, color] of ["#f2635a", "#f3bc45", "#57c454"].entries()) block(left + (1.5 + i * 2.1) * u, top + 1.1 * u, 1.4 * u, 1.4 * u, u, color);
  }

  // The programs at the bottom.
  const [icon, gap] = [6.2 * u, 1.3 * u];
  const long = APPS.length * (icon + gap) + gap;
  const from = (width - long) / 2;
  block(from, height - 10.2 * u, long, icon + gap * 2, 2.4 * u, "rgba(236,232,246,.34)");
  for (const [i, [light, dark]] of APPS.entries()) {
    const at = { x: from + gap + i * (icon + gap), y: height - 10.2 * u + gap };
    const shade = c.createLinearGradient(0, at.y, 0, at.y + icon);
    shade.addColorStop(0, light);
    shade.addColorStop(1, dark);
    block(at.x, at.y, icon, icon, 1.5 * u, shade);
    // Something round on some and square on others, so that they are not all the same.
    const mark = i === 1 ? "#5b84c9" : "rgba(255,255,255,.88)";
    if (i % 2) block(at.x + icon * 0.28, at.y + icon * 0.28, icon * 0.44, icon * 0.44, icon * 0.22, mark);
    else for (const row of [0.3, 0.46, 0.62]) block(at.x + icon * 0.24, at.y + icon * row, icon * (row === 0.62 ? 0.3 : 0.52), icon * 0.09, icon * 0.05, mark);
  }
}
