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

export function lightAt(hour: number): Light {
  const h = ((hour % 24) + 24) % 24;
  const next = DAY_ROUND.findIndex(([from]) => from > h);
  const [a, b] = [DAY_ROUND[next - 1]!, DAY_ROUND[next]!];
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
