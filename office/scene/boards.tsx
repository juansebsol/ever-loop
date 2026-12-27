import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdditiveBlending, SRGBColorSpace, VideoTexture, type CanvasTexture, type MeshBasicMaterial, type MeshPhysicalMaterial } from "three";
import { pictureAt } from "../ui/api.ts";
import { clock, day, nameOf } from "../ui/bits.tsx";
import { useFilm } from "../ui/film.ts";
import type { BoardId } from "../world/designs.ts";
import { COLUMNS, flapsFor, LETTERS, LIT, ROWS } from "../world/flaps.ts";
import { ROOM, WALL } from "../world/plan.ts";
import { arrange } from "../world/sheet.ts";
import type { News } from "../world/stage.ts";
import { mood } from "./building/materials.ts";
import { partsIn } from "./desktop.ts";
import { Box, dice, drawn } from "./kit.tsx";

/** What hangs on the wall and says what the manager told everybody last. The owner chooses which. */

export interface BoardProps {
  news: News;
  /** What the floor is called. */
  floor: string;
  timeZone: string;
  font: string;
  /** Fewer movements. */
  still: boolean;
}

const BLACK = "#15181d";
const AMBER = "#f0a03c";

export function Board({ look, ...props }: BoardProps & { look: BoardId }) {
  const Look = { screen: WallScreen, flaps: FlapBoard }[look];
  return (
    <group position={[WALL, 0, ROOM.back]}>
      <Look {...props} />
    </group>
  );
}

/** The same words for every board. */
function wordsOf({ session, topic, told, from, ended }: News, floor: string, timeZone: string) {
  const last = told.at(-1);
  const today = ended === null || day(ended, timeZone) === day(Date.now(), timeZone);
  return {
    working: session !== null && ended === null,
    title: topic === null ? floor : nameOf(topic),
    text: last?.text ?? (session === null ? "Nothing planned yet" : ended === null ? "The team is getting started" : "Nothing was told to everybody"),
    began: session === null ? "" : clock(from, timeZone),
    /** When it was said, or when the work ended. */
    when: ended !== null ? (today ? clock(ended, timeZone) : day(ended, timeZone)) : last ? clock(last.at, timeZone) : "",
    today,
  };
}

function useTexture(make: () => CanvasTexture, needs: unknown[]): CanvasTexture {
  const texture = useMemo(make, needs);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

// ---------------------------------------------------------------------------
// A slim screen

/** As few lines as the words need, all of about the same length, in the largest letters that fit. */
function fitted(c: CanvasRenderingContext2D, text: string, font: string, width: number, height: number, [largest, smallest]: [number, number]): { size: number; lead: number; lines: string[] } {
  const broken = (within: number) => {
    const lines: string[] = [];
    for (const word of text.split(/\s+/)) {
      const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (!lines.length || c.measureText(longer).width > within) lines.push(word);
      else lines[lines.length - 1] = longer;
    }
    return lines;
  };
  const fits = (lines: string[], within: number) => lines.every((l) => c.measureText(l).width <= within);
  for (let size = largest; ; size -= 4) {
    c.font = `580 ${size}px ${font}`;
    c.letterSpacing = `${-0.022 * size}px`;
    const lead = size * 1.12;
    const lines = broken(width);
    const most = Math.floor(height / lead);
    if (size > smallest && (lines.length > most || !fits(lines, width))) continue;
    if (lines.length > most) return { size, lead, lines: [...lines.slice(0, most - 1), shortened(c, lines.slice(most - 1).join(" "), width)] };
    let [low, high] = [0, width];
    while (high - low > 4) {
      const middle = (low + high) / 2;
      const narrower = broken(middle);
      if (narrower.length > lines.length || !fits(narrower, middle)) low = middle;
      else high = middle;
    }
    return { size, lead, lines: broken(high) };
  }
}

function shortened(c: CanvasRenderingContext2D, text: string, width: number): string {
  if (c.measureText(text).width <= width) return text;
  let end = text.length;
  while (end && c.measureText(`${text.slice(0, end).trimEnd()}…`).width > width) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

/** The last one stays until the next one is there. */
function useImage(src: string | null): HTMLImageElement | null {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!src) return setImage(null);
    let current = true;
    const next = new Image();
    next.src = src;
    next.decode().then(
      () => current && setImage(next),
      () => current && setImage(null),
    );
    return () => void (current = false);
  }, [src]);
  return image;
}

/** Of a sheet with many pictures only the first are shown, large enough to see something. */
const MOST_PICTURES = 4;

function drawPictures(c: CanvasRenderingContext2D, image: HTMLImageElement, x: number, w: number, h: number): void {
  c.fillStyle = "#39404b";
  c.fillRect(x, 0, w, h);
  c.imageSmoothingQuality = "high";
  const edge = 34;
  const [wide, high] = [w - 2 * edge, h - 2 * edge];
  for (const p of arrange(partsIn(image).slice(0, MOST_PICTURES), wide / high)) {
    const at = [x + edge + p.left * wide, edge + p.top * high, p.wide * wide, p.high * high] as const;
    c.save();
    c.beginPath();
    c.roundRect(...at, p.w < p.h ? 40 : 18);
    c.shadowColor = "rgba(0,0,0,.4)";
    c.shadowBlur = 60;
    c.shadowOffsetY = 20;
    c.fillStyle = "#ffffff";
    c.fill();
    c.shadowColor = "transparent";
    c.clip();
    c.drawImage(image, p.x, p.y, p.w, p.h, ...at);
    c.restore();
  }
}

function WallScreen({ news, floor, timeZone, font }: BoardProps) {
  const image = useImage(news.session && news.picture ? pictureAt(news.session, news.picture) : null);
  const words = wordsOf(news, floor, timeZone);
  const texture = useTexture(
    () =>
      drawn(2560, 1120, (c) => {
        const { width: W, height: H } = c.canvas;
        const edge = 104;
        const shade = c.createLinearGradient(0, 0, 0, H);
        shade.addColorStop(0, "#2b313b");
        shade.addColorStop(1, "#22272f");
        c.fillStyle = shade;
        c.fillRect(0, 0, W, H);
        const split = image ? 1400 : W;
        if (image) drawPictures(c, image, split, W - split, H);
        const width = split - edge * 2;

        c.fillStyle = "#a9b3c4";
        c.font = `540 50px ${font}`;
        c.letterSpacing = "-0.6px";
        c.fillText(shortened(c, words.title, width), edge, 142);
        const { size, lead, lines } = fitted(c, words.text, font, width, 600, [138, 66]);
        c.fillStyle = "#f5f7fa";
        lines.forEach((l, i) => c.fillText(l, edge - 5, 222 + size * 0.86 + i * lead));

        const last = news.told.at(-1);
        if (!last) return;
        // The session from its start to the last update, with a dot for each.
        const y = 934;
        const long = Math.max(1, last.at - news.from);
        c.fillStyle = "rgba(222,230,244,.2)";
        c.beginPath();
        c.roundRect(edge, y - 3, width, 6, 3);
        c.fill();
        const dot = (x: number, r: number, color: string) => {
          c.fillStyle = color;
          c.beginPath();
          c.arc(x, y, r, 0, Math.PI * 2);
          c.fill();
        };
        for (const u of news.told.slice(0, -1)) dot(edge + 9 + Math.max(0, (u.at - news.from) / long) * (width - 26), 9, "#dfe5ee");
        dot(edge + width - 17, 17, words.working ? AMBER : "#dfe5ee");
        c.font = `500 44px ${font}`;
        c.letterSpacing = "-0.4px";
        c.fillStyle = "#a9b3c4";
        c.fillText(words.began, edge, y + 84);
        c.textAlign = "right";
        c.fillStyle = "#f5f7fa";
        c.fillText(words.working ? words.when : `Ended ${words.today ? "at " : ""}${words.when}`, edge + width, y + 84);
      }),
    [JSON.stringify([words, news.told.map((u) => u.at), news.from]), image, font],
  );
  /** Its light on the wall. */
  const light = useTexture(
    () =>
      drawn(512, 256, (c) => {
        c.fillStyle = "#000000";
        c.fillRect(0, 0, 512, 256);
        c.filter = "blur(24px)";
        c.fillStyle = "#8fa6d8";
        c.fillRect(74, 56, 364, 144);
      }),
    [],
  );
  const glow = useRef<MeshBasicMaterial>(null!);
  useFrame(() => void (glow.current.opacity = 0.05 + 0.15 * mood.night.value));
  const [w, h] = [3.44, 1.505];
  const film = useFilm();
  return (
    <group position-y={0.84}>
      <mesh position={[0, h / 2, 0.004]}>
        <planeGeometry args={[(w * 512) / 364, (h * 256) / 144]} />
        <meshBasicMaterial ref={glow} map={light} transparent opacity={0.05} blending={AdditiveBlending} depthWrite={false} polygonOffset polygonOffsetFactor={-3} />
      </mesh>
      <Box at={[0, 0.3, 0.03]} size={[2.4, 0.9, 0.06]} color={BLACK} finish="satin" round={0.004} />
      <Box at={[0, 0, 0.075]} size={[w + 0.03, h + 0.03, 0.034]} color={BLACK} finish="metal" round={0.014} />
      <mesh position={[0, h / 2 + 0.015, 0.0932]}>
        <planeGeometry args={[w, h]} />
        <meshBasicMaterial map={texture} />
      </mesh>
      {film && (
        <group position={[0, h / 2 + 0.015, 0.0934]}>
          <Film video={film} width={w} height={h} />
        </group>
      )}
    </group>
  );
}

/** The finished picture of the room makes dark colors darker (Khronos' neutral tone mapping). A video should look as it is, so this does the opposite first. */
const asItIs = (shader: { fragmentShader: string }) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    `#include <map_fragment>
    float darkest = min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b));
    diffuseColor.rgb += darkest < 0.04 ? sqrt(darkest / 6.25) - darkest : 0.04;`,
  );
};

/** The video that is open in the panel, as large as it fits. */
function Film({ video, width, height }: { video: HTMLVideoElement; width: number; height: number }) {
  const [shape, setShape] = useState(0);
  const texture = useMemo(() => {
    const t = new VideoTexture(video);
    t.colorSpace = SRGBColorSpace;
    return t;
  }, [video]);
  useEffect(() => {
    // While it plays, the texture notices every picture itself. A picture that was there before it is missed.
    const draw = () => {
      if (video.readyState < 2) return;
      setShape(video.videoWidth / video.videoHeight);
      texture.needsUpdate = true;
    };
    const kinds = ["loadeddata", "seeked", "pause"] as const;
    for (const kind of kinds) video.addEventListener(kind, draw);
    draw();
    return () => {
      for (const kind of kinds) video.removeEventListener(kind, draw);
      texture.dispose();
    };
  }, [video, texture]);
  return (
    <>
      <mesh>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial color="#05080d" />
      </mesh>
      {shape > 0 && (
        <mesh position-z={0.0004}>
          <planeGeometry args={[Math.min(width, height * shape), Math.min(height, width / shape)]} />
          <meshBasicMaterial map={texture} onBeforeCompile={asItIs} />
        </mesh>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// The board of a train station

const CELL = { w: 96, h: 160 };
const CELLS = COLUMNS * ROWS;
/** How long one flap falls, in seconds. */
const FALL = 0.075;
/** How long a page of a long text stays. */
const PAGE_MS = 9_000;

const PLAIN = { upper: ["#343941", "#2a2e35"], lower: ["#23272d", "#2c3138"] } as const;
const WORK = { upper: ["#f7b04f", "#ee9d38"], lower: ["#e08f2b", "#ec9a35"] } as const;

/** One place on the board: `was` falls and shows `next`. `k` says how far, from 0 to 1. */
function drawCell(c: CanvasRenderingContext2D, font: string, i: number, was: string, next: string, k: number): void {
  const [x, y] = [(i % COLUMNS) * CELL.w, Math.floor(i / COLUMNS) * CELL.h];
  const half = CELL.h / 2;
  /** One half of a flap with its half of the letter. It gets lower while it falls. */
  const leaf = (char: string, part: "upper" | "lower", tall: number) => {
    const high = half - 5;
    const shade = c.createLinearGradient(0, part === "upper" ? -high : 0, 0, part === "upper" ? 0 : high);
    const [from, to] = (char === LIT ? WORK : PLAIN)[part];
    shade.addColorStop(0, from);
    shade.addColorStop(1, to);
    c.save();
    c.translate(x, y + half);
    c.scale(1, tall);
    c.fillStyle = shade;
    c.beginPath();
    if (part === "upper") c.roundRect(5, -high, CELL.w - 10, high - 1.5, [9, 9, 2, 2]);
    else c.roundRect(5, 1.5, CELL.w - 10, high - 1.5, [2, 2, 9, 9]);
    c.fill();
    c.clip();
    if (char !== LIT && char !== " ") {
      c.fillStyle = "#f4f0e6";
      c.font = `600 122px ${font}`;
      c.textAlign = "center";
      c.fillText(char, CELL.w / 2, 44, CELL.w - 18);
    }
    c.restore();
  };
  c.fillStyle = "#0e1013";
  c.fillRect(x, y, CELL.w, CELL.h);
  leaf(next, "upper", 1);
  leaf(k < 1 ? was : next, "lower", 1);
  if (k < 0.5) leaf(was, "upper", Math.max(0.02, Math.cos(k * Math.PI)));
  else if (k < 1) leaf(next, "lower", Math.max(0.02, -Math.cos(k * Math.PI)));
  // What the flaps hang on.
  c.fillStyle = "#0a0b0d";
  c.fillRect(x + 2, y + half - 11, 5, 22);
  c.fillRect(x + CELL.w - 7, y + half - 11, 5, 22);
}

function FlapBoard({ news, floor, timeZone, font, still }: BoardProps) {
  const words = wordsOf(news, floor, timeZone);
  // Without the day of the week there is more room for the name.
  const pages = flapsFor({ lit: words.working, when: words.today ? words.when : words.when.replace(/^\w+, /, ""), title: words.title, text: words.text });
  const all = pages.join("");
  const [turned, setTurned] = useState({ of: all, pages: 0 });
  useEffect(() => {
    setTurned({ of: all, pages: 0 });
    if (all.length === CELLS) return;
    const t = setInterval(() => setTurned((now) => ({ of: all, pages: now.pages + 1 })), PAGE_MS);
    return () => clearInterval(t);
  }, [all]);
  // A new text starts with its first page.
  const text = pages[turned.of === all ? turned.pages % pages.length : 0]!;
  const board = useMemo(
    () => ({
      texture: drawn(COLUMNS * CELL.w, ROWS * CELL.h, () => {}),
      shows: null as string | null,
      /** The places that turn: which letters they go through, and from when. */
      turning: new Map<number, { letters: string[]; from: number }>(),
      time: 0,
    }),
    [font],
  );
  const cell = (i: number, was: string, next: string, k: number) => drawCell((board.texture.image as HTMLCanvasElement).getContext("2d")!, font, i, was, next, k);
  useEffect(() => () => board.texture.dispose(), [board]);
  useEffect(() => {
    const random = dice(text.charCodeAt(COLUMNS * 2) * 31 + news.told.length);
    for (let i = 0; i < CELLS; i++) {
      if (board.shows === null || still) {
        cell(i, text[i]!, text[i]!, 1);
        continue;
      }
      const was = board.turning.get(i)?.letters.at(-1) ?? board.shows[i]!;
      if (was === text[i]) continue;
      const column = i % COLUMNS;
      const between = 3 + Math.floor(random() * 5) + Math.floor(column / 3);
      // From left to right, and each one a little out of step.
      board.turning.set(i, {
        letters: [was, ...Array.from({ length: between }, () => LETTERS[Math.floor(random() * LETTERS.length)]!), text[i]!],
        from: board.time + column * 0.028 + Math.floor(i / COLUMNS) * 0.05 + random() * 0.05,
      });
    }
    if (still) board.turning.clear();
    board.shows = text;
    board.texture.needsUpdate = true;
  }, [board, text, still]);
  const face = useRef<MeshPhysicalMaterial>(null!);
  useFrame((_, delta) => {
    face.current.emissiveIntensity = 0.22 + 0.28 * mood.night.value;
    board.time += Math.min(delta, 0.05);
    if (!board.turning.size) return;
    for (const [i, { letters, from }] of board.turning) {
      const k = Math.max(0, (board.time - from) / FALL);
      const at = Math.min(letters.length - 2, Math.floor(k));
      const done = k >= letters.length - 1;
      cell(i, letters[at]!, letters[at + 1]!, done ? 1 : k - at);
      if (done) board.turning.delete(i);
    }
    board.texture.needsUpdate = true;
  });
  const w = 3.24;
  const h = (w * ROWS * CELL.h) / (COLUMNS * CELL.w);
  return (
    <group position-y={0.8}>
      <Box at={[0, 0, 0.055]} size={[w + 0.17, h + 0.17, 0.11]} color="#1b1e23" finish="satin" round={0.022} />
      <Box at={[0, 0.06, 0.1105]} size={[w + 0.05, h + 0.05, 0.004]} color="#0e1013" round={0.002} castShadow={false} />
      <mesh position={[0, h / 2 + 0.085, 0.1135]} receiveShadow>
        <planeGeometry args={[w, h]} />
        <meshPhysicalMaterial ref={face} map={board.texture} emissiveMap={board.texture} emissive="#ffffff" emissiveIntensity={0.22} roughness={0.6} />
      </mesh>
    </group>
  );
}
