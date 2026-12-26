import type { Role, ScreenItem } from "../server/types.ts";

/**
 * The small computer on which the owner sees what somebody worked with: its
 * programs, and which windows are open, where, and in what order. No graphics.
 */

export type ProgramId = "pictures" | "files" | "terminal" | "browser";

export interface Program {
  id: ProgramId;
  name: string;
  /** What it shows. */
  kind: ScreenItem["kind"];
  /** Its button is lit from above. */
  light: string;
  dark: string;
  /** What is drawn on it with a white line, 24 wide and high. */
  mark: string;
}

export const PROGRAMS: readonly Program[] = [
  { id: "pictures", name: "Pictures", kind: "picture", light: "#c7a6ff", dark: "#7b4fd6", mark: "M6.5 5h11A2.5 2.5 0 0 1 20 7.500v9a2.5 2.5 0 0 1-2.5 2.500h-11A2.5 2.5 0 0 1 4 16.500v-9A2.5 2.5 0 0 1 6.5 5ZM4.5 16.500l4.5-4.5 3.5 3.5 2.5-2.5 4.5 4M15 9.200v.01" },
  { id: "files", name: "Files", kind: "file", light: "#6fc3ff", dark: "#1f6fe0", mark: "M4 16.500v-9A2 2 0 0 1 6 5.500h3.200l2 2.500H18a2 2 0 0 1 2 2v6.500a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" },
  { id: "terminal", name: "Terminal", kind: "command", light: "#565d6b", dark: "#23272f", mark: "M6 8l4 4-4 4M12.5 16.500H18" },
  { id: "browser", name: "Browser", kind: "web", light: "#7fe3dc", dark: "#1c9aa0", mark: "M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0ZM4.3 12h15.400M12 4c-5 5-5 11 0 16M12 4c5 5 5 11 0 16" },
];
export const programOf = (id: ProgramId): Program => PROGRAMS.find((p) => p.id === id)!;

export interface Size {
  w: number;
  h: number;
}
export interface Box extends Size {
  x: number;
  y: number;
}

/** What is in a window. */
export interface Shows {
  program: ProgramId;
  /** Only this, in a window of its own. Without it, it is the whole program. */
  item?: string;
  /** How large that picture is, and which one is meant when it is a sheet of many. */
  picture?: Size;
  nth?: number;
}

export interface Win extends Shows {
  id: string;
  /** What is chosen in the program. Without it that is the newest, also when a newer one comes. */
  chosen?: string;
  /** Where the owner put it. Without it, it is where it fits, moved a little to be seen beside others. */
  box?: Box;
  shift: number;
  minimized: boolean;
  /** As large as the desktop. */
  full: boolean;
}

/** All windows, the one in front last. */
export type Desk = readonly Win[];

export type Move =
  | { do: "open"; shows: Shows }
  /** Something else in the same window, which stays where it is. */
  | { do: "turn"; id: string; shows: Shows; box: Box }
  | { do: "raise" | "minimize" | "close" | "fill"; id: string }
  | { do: "place"; id: string; box: Box }
  | { do: "choose"; id: string; item: string | undefined }
  | { do: "arrange"; boxes: ReadonlyMap<string, Box> }
  | { do: "hide all" | "show all" };

/** How far each new window is from the middle, so that they do not cover each other completely. */
const SHIFTS = [0, 1, 2, -1, -2];

export function moved(desk: Desk, move: Move): Desk {
  const change = (id: string, to: Partial<Win>) => desk.map((w) => (w.id === id ? { ...w, ...to } : w));
  const front = (id: string, to: Partial<Win> = {}) => desk.toSorted((a, b) => +(a.id === id) - +(b.id === id)).map((w) => (w.id === id ? { ...w, minimized: false, ...to } : w));
  switch (move.do) {
    case "open": {
      const { shows } = move;
      const open = desk.find((w) => w.program === shows.program && w.item === shows.item && w.nth === shows.nth);
      if (open) return front(open.id);
      let id: string = shows.program;
      for (let n = 1; shows.item !== undefined && (n === 1 || desk.some((w) => w.id === id)); n++) id = `${shows.program} ${n}`;
      const shift = SHIFTS.find((s) => !desk.some((w) => w.shift === s && !w.box)) ?? SHIFTS[desk.length % SHIFTS.length]!;
      return [...desk, { ...shows, id, shift, minimized: false, full: false }];
    }
    case "turn": {
      const { full } = desk.find((w) => w.id === move.id) ?? {};
      return change(move.id, { picture: undefined, nth: undefined, ...move.shows, ...(full ? {} : { box: move.box }) });
    }
    case "raise":
      return desk.at(-1)?.id === move.id && !desk.at(-1)!.minimized ? desk : front(move.id);
    case "minimize":
      return change(move.id, { minimized: true });
    case "close":
      return desk.filter((w) => w.id !== move.id);
    case "fill":
      return front(move.id, { full: !desk.find((w) => w.id === move.id)?.full });
    case "place":
      return change(move.id, { box: move.box, full: false });
    case "choose":
      return change(move.id, { chosen: move.item });
    case "arrange":
      return desk.map((w) => (move.boxes.has(w.id) ? { ...w, box: move.boxes.get(w.id)!, full: false } : w));
    case "hide all":
    case "show all":
      return desk.map((w) => ({ ...w, minimized: move.do === "hide all" }));
  }
}

/** The window that has the keyboard, and whose name is at the top. */
export const frontOf = (desk: Desk): Win | undefined => desk.findLast((w) => !w.minimized);

/** What is open when the owner looks at a computer for the first time. `items` has the latest first. */
export function firstDesk(items: readonly ScreenItem[], role: Role | null | undefined): Desk {
  // Who works with pictures has those open.
  const kinds = (role === "designer" || role === "tester") && items.some((i) => i.kind === "picture") ? ["picture"] : [...new Set(items.map((i) => i.kind))].slice(0, 2);
  const programs = kinds.map((kind) => PROGRAMS.find((p) => p.kind === kind)!.id);
  return programs.map((program, i) => ({ id: program, program, shift: programs.length < 2 ? 0 : i ? -3 : 3, minimized: false, full: false })).toReversed();
}

/** The bar of a window, and the programs at the bottom with the space around them. */
export const BAR = 38;
export const DOCK = 78;
/** Below this there is one window at a time, as on a phone. */
export const SMALL = 560;
const LEAST: Size = { w: 280, h: 190 };
/** So much of a window can always be reached. */
const HANDLE = 96;

/** Of the room above the programs. */
const PROGRAM_SIZE: Record<ProgramId, Size> = { pictures: { w: 0.9, h: 0.92 }, files: { w: 0.76, h: 0.8 }, terminal: { w: 0.66, h: 0.72 }, browser: { w: 0.56, h: 0.66 } };

/** From here on a picture is a page that was photographed from top to bottom, and scrolls. */
const LONG = 1.25;
const LONG_PHONE = 2.4;
/** The page of a phone is not wider, also when it was taken twice as sharp. */
const PHONE = 900;

/** How large the window of a picture is: all of it if that can be read, otherwise its top. */
export function sizeFor({ w, h }: Size, room: Size): Size {
  const long = h / w;
  const phone = w < PHONE && long > 1.5;
  const shown = long <= (phone ? LONG_PHONE : LONG) ? long : phone ? 2.1 : 0.72;
  const wide = Math.min(w, room.w * 0.84, (room.h * 0.9 - BAR) / shown);
  return { w: Math.max(LEAST.w, wide), h: Math.max(LEAST.h, wide * shown + BAR) };
}

/** A window can be moved partly out of view, but never so far that it cannot be moved back. */
export function inside(box: Box, desktop: Size): Box {
  const w = Math.min(Math.max(LEAST.w, box.w), Math.max(LEAST.w, desktop.w));
  const h = Math.min(Math.max(LEAST.h, box.h), Math.max(LEAST.h, desktop.h));
  return {
    w,
    h,
    x: Math.min(desktop.w - HANDLE, Math.max(HANDLE - w, box.x)),
    y: Math.max(0, Math.min(desktop.h - DOCK - BAR, box.y)),
  };
}

/** Pulled by an edge: "e" is the right one, "sw" the corner at the bottom left. The other side stays where it is. */
export function pulled(box: Box, edge: string, dx: number, dy: number): Box {
  const w = Math.max(LEAST.w, box.w + (edge.includes("e") ? dx : edge.includes("w") ? -dx : 0));
  const h = Math.max(LEAST.h, box.h + (edge.includes("s") ? dy : edge.includes("n") ? -dy : 0));
  return { w, h, x: edge.includes("w") ? box.x + box.w - w : box.x, y: edge.includes("n") ? box.y + box.h - h : box.y };
}

/** Where a window is on a desktop of this size, which begins below the menus. */
export function boxOf(win: Pick<Win, "program" | "item" | "picture" | "box" | "shift" | "full">, desktop: Size): Box {
  const room = { w: desktop.w, h: desktop.h - DOCK };
  if (win.full || desktop.w < SMALL) return { x: 0, y: 0, ...room };
  if (win.box) return inside(win.box, desktop);
  const part = PROGRAM_SIZE[win.program];
  const own = win.item === undefined ? { w: room.w * part.w, h: room.h * part.h } : win.picture ? sizeFor(win.picture, room) : { w: room.w * 0.62, h: room.h * 0.74 };
  const { w, h } = { w: Math.min(room.w, Math.max(LEAST.w, own.w)), h: Math.min(room.h, Math.max(LEAST.h, own.h)) };
  const at = (free: number, step: number) => Math.min(free, Math.max(0, free / 2 + win.shift * step));
  return { x: at(room.w - w, 34), y: at(room.h - h, 26), w, h };
}

/** Between windows that lie side by side. */
const GAP = 10;

/** All of them next to each other, in rows that fill the desktop. */
export function sideBySide(ids: readonly string[], desktop: Size): Map<string, Box> {
  const rows = Math.max(1, Math.round(Math.sqrt(ids.length)));
  const h = (desktop.h - DOCK - GAP) / rows - GAP;
  return new Map(
    Array.from({ length: rows }, (_, row) => ids.slice(Math.round((row * ids.length) / rows), Math.round(((row + 1) * ids.length) / rows))).flatMap((row, i) => {
      const w = (desktop.w - GAP) / row.length - GAP;
      return row.map((id, k): [string, Box] => [id, { x: GAP + k * (w + GAP), y: GAP + i * (h + GAP), w, h }]);
    }),
  );
}

/** What comes before and after the one shown, in a list with the latest first. */
export function nextTo<T extends { id: string }>(items: readonly T[], id: string): { newer?: T; older?: T } {
  const at = items.findIndex((i) => i.id === id);
  return at < 0 ? {} : { newer: items[at - 1], older: items[at + 1] };
}
