import { PLACES, type Command, type Place } from "../../src/cli/live/menu.ts";

/** The names of the menus that only the office has. */
export const TEAM = "Team";
export const APPEARANCE = "Appearance";
export const BUILDING = "The building";
export const BACKUP = "Backup";

/** Where commands are found in the office. The names are those of the live screen, only what belongs to floors is elsewhere. */
export const HERE: Partial<Record<Command, Place>> = {
  ...PLACES,
  floors: { label: BUILDING },
  floor: { ...PLACES.floor, menu: BUILDING },
  models: { ...PLACES.models, menu: BUILDING },
  skills: { ...PLACES.skills, menu: `${TEAM} › an agent` },
  demo: undefined, // runs on this computer, in a terminal
};
