/** How the building can look from outside, the people in it, and the board on the wall. The owner chooses all three in the settings. */
export const DESIGNS = {
  brick: { name: "Brick works", about: "An old factory turned into offices: dark brick, tall steel windows and a glass hall on top." },
  timber: { name: "Timber house", about: "Solid wood, deep balconies and full-height glass, with a glass pavilion on the roof." },
  bronze: { name: "Bronze tower", about: "Dark bronze and warm glass, a stone plaza with a long pool, and a bronze loop as sculpture." },
  stone: { name: "Stone hall", about: "Slim stone pillars on every floor. The top stays open, with a garden inside." },
} as const;

export const STYLES = {
  film: { name: "Animated film", about: "Big eyes that blink, sculpted hair and real clothes." },
  toys: { name: "Art toys", about: "Vinyl figures to collect: a big head, tiny legs, hardly a face." },
  oversized: { name: "Oversized", about: "Tall and slim in clothes that are much too big, like a fashion drawing." },
  wooden: { name: "Wooden figures", about: "Turned from wood and painted, with joints of brass." },
  clankers: { name: "Clankers", about: "Little robots, each with another head. Their eyes glow amber while they work." },
} as const;

export const BOARDS = {
  screen: { name: "Wall screen", about: "The latest update, the picture that goes with it, and the session as a line of dots." },
  flaps: { name: "Split-flap board", about: "From an old train station. The letters flip over when there is news." },
} as const;

export type DesignId = keyof typeof DESIGNS;
export type StyleId = keyof typeof STYLES;
export type BoardId = keyof typeof BOARDS;

/** What was chosen, or the first one. Also for something that was chosen once and does not exist any more. */
const chosen = <T extends object>(from: T, id: unknown): keyof T => (typeof id === "string" && Object.hasOwn(from, id) ? id : Object.keys(from)[0]) as keyof T;
export const designOf = (id: unknown): DesignId => chosen(DESIGNS, id);
export const styleOf = (id: unknown): StyleId => chosen(STYLES, id);
export const boardOf = (id: unknown): BoardId => chosen(BOARDS, id);
