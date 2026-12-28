import type { FloorInfo } from "../server/types.ts";

/**
 * What the office can do, as apps. Every floor has the same ones in the same
 * order, and four of them are pinned to the menu on the left. Which four is
 * about looks only, so it is kept in the browser like the building.
 */

export const APPS = ["work", "scripts", "calendar", "posts", "ideas", "research", "read", "phone", "team", "rules", "gpu", "spending"] as const;
export type AppId = (typeof APPS)[number];

/** With "All apps" and "Settings" the menu has six lines. */
export const MOST = 4;

type Of = Pick<FloorInfo, "work" | "writes" | "videos">;

/** What is pinned until the owner chooses. */
export const startPins = ({ work, writes }: Pick<Of, "work" | "writes">): AppId[] =>
  work === "research" ? ["research", "ideas", "read", "phone"] : work === "anything" && writes ? ["calendar", "scripts", "ideas", "posts"] : ["work", "read", "phone", "team"];

/** Nobody on this floor works with it. It stays in its place, so that every floor looks the same, and says who could. */
export const isIdle = (app: AppId, { work, writes, videos }: Of): boolean => (app === "work" ? work === "research" : app === "research" ? work !== "research" : app === "scripts" ? !writes : app === "posts" ? !videos : false);

/** What the owner pinned, by floor. */
export type Pins = Record<string, AppId[]>;

const isApp = (id: unknown): id is AppId => (APPS as readonly unknown[]).includes(id);

export function readPins(kept: string | null): Pins {
  try {
    const all: unknown = JSON.parse(kept ?? "{}");
    if (typeof all !== "object" || all === null) return {};
    return Object.fromEntries(Object.entries(all).flatMap(([floor, list]) => (Array.isArray(list) ? [[floor, [...new Set(list.filter(isApp))].slice(0, MOST)]] : [])));
  } catch {
    return {};
  }
}

/** Put an app at a place. It takes the place of the one there, or both change places if it was pinned already. */
export function pinAt(pins: AppId[], app: AppId, place: number): AppId[] {
  const list = [...pins];
  const from = list.indexOf(app);
  if (from < 0) list[Math.min(place, list.length)] = app;
  else if (place < list.length) [list[from], list[place]] = [list[place]!, app];
  return list.slice(0, MOST);
}

export const unpin = (pins: AppId[], app: AppId): AppId[] => pins.filter((a) => a !== app);

/** What waits in the apps that are not in the menu, so that nothing is missed. */
export const waitingElsewhere = (pins: AppId[], waiting: Partial<Record<AppId, number>>): number => APPS.reduce((sum, app) => sum + (pins.includes(app) ? 0 : (waiting[app] ?? 0)), 0);
