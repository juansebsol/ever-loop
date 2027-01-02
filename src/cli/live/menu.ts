/**
 * Where each command is found in the live screen's menus. The menus take their
 * labels from here, and a test checks that no command is missing. The office
 * has the same names in the same order; what is elsewhere there is in
 * `office/world/places.ts`.
 */

import { CONNECTIONS } from "../../connections.ts";

export const MENUS = {
  start: "Start something",
  read: "Read",
  session: "Raise, stop or start another",
  builds: "Builds",
  research: "Research",
  settings: "Settings",
  floors: "Floors",
  spending: "Spending",
  accounts: "Accounts",
  automatic: "Automatic sessions",
  tools: "Tools",
} as const;

const FLOORS = `${MENUS.settings} › ${MENUS.floors}`;
const SPENDING = `${MENUS.settings} › ${MENUS.spending}`;
const AUTOMATIC = `${MENUS.settings} › ${MENUS.automatic}`;
const ACCOUNTS = `${MENUS.settings} › ${MENUS.accounts}`;
const TOOLS = `${MENUS.settings} › ${MENUS.tools}`;

/** What the preview of a build is called where the team makes games. */
export const PLAY = "Play the game";

export interface Place {
  /** The menu it is in, with the ones on the way there; none means the first one. */
  menu?: string;
  label: string;
}

export const PLACES = {
  tell: { label: "Message the team" },
  continue: { label: "Continue a session" },

  run: { menu: MENUS.start, label: "Research your topic" },
  explore: { menu: MENUS.start, label: "Explore new ideas" },

  brief: { menu: MENUS.read, label: "The brief" },
  watch: { menu: MENUS.read, label: "The full log" },

  stop: { menu: MENUS.session, label: "Stop the session" },

  build: { label: MENUS.builds },
  "build new": { menu: MENUS.builds, label: "Start a new build" },
  preview: { menu: MENUS.builds, label: "Website preview" },

  ideas: { menu: MENUS.research, label: "Ideas found so far" },
  experiments: { menu: MENUS.research, label: "Experiments" },
  results: { menu: MENUS.research, label: "Experiments" },
  report: { menu: MENUS.research, label: "Report on the whole topic" },
  memory: { menu: MENUS.research, label: "The team's notes" },
  steer: { menu: MENUS.research, label: "Change the direction" },
  topic: { menu: MENUS.research, label: "Switch topic" },
  "topic new": { menu: MENUS.research, label: "Create a topic" },

  floors: { menu: MENUS.settings, label: MENUS.floors },
  floor: { menu: FLOORS, label: "Add a floor" },
  models: { menu: FLOORS, label: "Models and prices" },
  /** In the menu of each agent. */
  skills: { menu: `${FLOORS} › an agent`, label: "Skills" },
  limits: { menu: SPENDING, label: "Limits" },
  costs: { menu: SPENDING, label: "Sessions" },

  "schedule --apply": { menu: AUTOMATIC, label: "Turn them on" },
  schedule: { menu: AUTOMATIC, label: "The plan and its cost" },
  pause: { menu: AUTOMATIC, label: "Pause this topic" },
  resume: { menu: AUTOMATIC, label: "Resume this topic" },

  rules: { menu: MENUS.settings, label: "Rules for the team" },
  login: { menu: MENUS.settings, label: MENUS.accounts },
  media: { menu: ACCOUNTS, label: CONNECTIONS["ai-studio"].title },
  gpu: { menu: ACCOUNTS, label: CONNECTIONS.colab.title },

  doctor: { menu: TOOLS, label: "Check that everything works" },
  status: { menu: TOOLS, label: "Overview of team and sessions" },
  prompt: { menu: TOOLS, label: "What each agent is told" },
  agents: { menu: TOOLS, label: "Teams in your account" },
  sync: { menu: TOOLS, label: "Copy everything to this computer" },
  demo: { menu: TOOLS, label: "Try an experiment offline" },
} as const satisfies Record<string, Place>;

/** In no menu, because the owner has no use for them there: the folders, a team that gets ready by itself, prices of GPUs that are switched off, a file for developers. */
export const TYPED_ONLY = ["init", "provision", "providers", "schema"];

export type Command = keyof typeof PLACES;

/** Messages name commands to type. In the live screen, name the menu line instead. */
export function inMenu(text: string, topics: string[], places: Partial<Record<string, Place>> = PLACES): string {
  const names = topics.map((t) => `|${t}`).join("");
  const argument = ` (?:--[a-z-]+|\\d+|"[^"]*"|<[^>]+>|(?:EXP|IDEA)-\\w+|new|switch|list|plan|voice|left-over|elsewhere|approve|change|continue|manager|researcher|designer|developer|tester${names})(?![\\w-])`;
  const command = new RegExp(`(["\`]?)(?:npm run everloop -- |(?<=^|[^\\w/-]|\\x1b\\[\\d+m)everloop )([a-z]+)((?:${argument})*)\\1`, "gm");
  return text
    .replace(command, (all, _quote, name: string, args: string) => {
      const place = places[`${name}${args.startsWith(" new") ? " new" : args.includes(" --apply") ? " --apply" : ""}`] ?? places[name];
      return place ? `"${place.menu ? `${place.menu} › ` : ""}${place.label}"` : all;
    })
    .replace(/\b(?:run|use):? (?=")/g, "choose ")
    .replace(/\brun:$/gm, "choose:")
    .replace("to go ahead anyway, add --ignore-daily", "you can choose to go over it when you start");
}
