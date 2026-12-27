/** How the building can look from outside, the people in it, and the board on the wall. The owner chooses all three under "Settings", "Appearance". */
export const DESIGNS = {
  brick: { name: "Brick works" },
  timber: { name: "Timber house" },
  bronze: { name: "Bronze tower" },
  stone: { name: "Stone hall" },
} as const;

export const STYLES = {
  film: { name: "Animated film" },
  toys: { name: "Art toys" },
  oversized: { name: "Oversized" },
  wooden: { name: "Wooden figures" },
  clankers: { name: "Clankers" },
} as const;

export const BOARDS = {
  screen: { name: "Wall screen" },
  flaps: { name: "Split-flap board" },
} as const;

export type DesignId = keyof typeof DESIGNS;
export type StyleId = keyof typeof STYLES;
export type BoardId = keyof typeof BOARDS;

/** What was chosen, or the first one. Also for something that was chosen once and does not exist any more. */
const chosen = <T extends object>(from: T, id: unknown): keyof T => (typeof id === "string" && Object.hasOwn(from, id) ? id : Object.keys(from)[0]) as keyof T;
export const designOf = (id: unknown): DesignId => chosen(DESIGNS, id);
export const styleOf = (id: unknown): StyleId => chosen(STYLES, id);
export const boardOf = (id: unknown): BoardId => chosen(BOARDS, id);
