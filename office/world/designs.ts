/** How the building can look from outside. The owner chooses in the settings. */
export const DESIGNS = {
  brick: { name: "Brick works", about: "An old factory turned into offices: dark brick, tall steel windows and a glass hall on top." },
  timber: { name: "Timber house", about: "Solid wood, deep balconies and full-height glass, with a glass pavilion on the roof." },
  bronze: { name: "Bronze tower", about: "Dark bronze and warm glass, a stone plaza with a long pool, and a bronze loop as sculpture." },
  stone: { name: "Stone hall", about: "Slim stone pillars on every floor. The top stays open, with a garden inside." },
} as const;

export type DesignId = keyof typeof DESIGNS;

export const isDesign = (id: unknown): id is DesignId => typeof id === "string" && Object.hasOwn(DESIGNS, id);
/** Also for a design that was chosen once and does not exist any more. */
export const designOf = (id: unknown): DesignId => (isDesign(id) ? id : "brick");
