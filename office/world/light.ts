/** The light in the office follows the clock of whoever looks at it. */

export interface Light {
  /** 0 in full daylight, 1 at night. */
  night: number;
  /** Where the sun or the moon stands: degrees around the room and above the floor. */
  around: number;
  height: number;
  key: string;
  keyStrength: number;
  /** Light from everywhere: from above, and thrown back by the floor. */
  sky: string;
  ground: string;
  fill: number;
  /** Reflections on wood, metal and glass. */
  shine: number;
  /** The space around the room, in its middle and at its edges. */
  near: string;
  far: string;
  /** How strong the lamps shine. They are on where someone works. */
  lamps: number;
}

const NIGHT: Light = { night: 1, around: 212, height: 52, key: "#9db4e2", keyStrength: 0.58, sky: "#6c82ad", ground: "#2b2a35", fill: 0.36, shine: 0.13, near: "#2b3547", far: "#10151f", lamps: 1 };
const DAWN: Light = { night: 0.35, around: 200, height: 24, key: "#ffc9a1", keyStrength: 2.6, sky: "#b9c6dc", ground: "#8a7768", fill: 1.05, shine: 0.36, near: "#d9d3d2", far: "#8f9bb0", lamps: 0.55 };
const DAY: Light = { night: 0, around: 208, height: 46, key: "#fff1de", keyStrength: 3.5, sky: "#dfe9f2", ground: "#b3a898", fill: 1.25, shine: 0.5, near: "#eef2f3", far: "#c3ced4", lamps: 0.3 };
const DUSK: Light = { night: 0.4, around: 198, height: 20, key: "#ffb078", keyStrength: 3.1, sky: "#a9b2d2", ground: "#8c6f60", fill: 0.92, shine: 0.34, near: "#dcc4b6", far: "#7a7f9c", lamps: 0.7 };

/** Hour of the day, and the light at that hour. Between two of them it changes evenly. */
export const DAY_ROUND: ReadonlyArray<readonly [number, Light]> = [[0, NIGHT], [5.5, NIGHT], [7, DAWN], [9, DAY], [15.5, DAY], [17.5, DUSK], [19, NIGHT], [24, NIGHT]];

/**
 * The light when the whole building is shown. It stands in the open, so the night
 * is blue instead of black, and the sky is bright by day.
 */
const OUT_NIGHT: Light = { ...NIGHT, key: "#b3c2e6", keyStrength: 0.95, sky: "#8494bd", ground: "#4d4a57", fill: 0.7, shine: 0.2, near: "#44526f", far: "#171e2e" };
const OUT_DAWN: Light = { ...DAWN, keyStrength: 2.7, near: "#f1ddcd", far: "#9aa9c2" };
const OUT_DAY: Light = { ...DAY, keyStrength: 3.4, near: "#fbf8f2", far: "#c2d5df" };
const OUT_DUSK: Light = { ...DUSK, night: 0.42, key: "#ffb98a", keyStrength: 2.9, sky: "#b9bfd6", fill: 0.95, near: "#f4dcc4", far: "#8f9cb8" };

export const DAY_OUTSIDE: typeof DAY_ROUND = [[0, OUT_NIGHT], [5.5, OUT_NIGHT], [7, OUT_DAWN], [9, OUT_DAY], [15.5, OUT_DAY], [17.5, OUT_DUSK], [19, OUT_NIGHT], [24, OUT_NIGHT]];

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
const blend = (a: string, b: string, t: number) => `#${[0, 1, 2].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t).toString(16).padStart(2, "0")).join("")}`;

export function mix(a: Light, b: Light, t: number): Light {
  const out = {} as Record<string, unknown>;
  for (const k of Object.keys(a) as Array<keyof Light>) {
    const [from, to] = [a[k], b[k]];
    out[k] = typeof from === "string" ? blend(from, to as string, t) : from * (1 - t) + (to as number) * t;
  }
  return out as unknown as Light;
}

export function lightAt(hour: number, day = DAY_ROUND): Light {
  const h = ((hour % 24) + 24) % 24;
  const next = day.findIndex(([from]) => from > h);
  const [a, b] = [day[next - 1]!, day[next]!];
  return mix(a[1], b[1], (h - a[0]) / (b[0] - a[0]));
}

export function hourIn(timeZone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at);
  const of = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return of("hour") + of("minute") / 60;
}

/** The menus are dark when the room is. */
export const isDark = (light: Light): boolean => light.night > 0.5;
export const NOON = 12;
export const MIDNIGHT = 0;
