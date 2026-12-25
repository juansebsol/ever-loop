/**
 * Where each command is found in the live screen's menus. The menus take their
 * labels from here, and a test checks that no command is missing.
 */

export const MENUS = {
  start: "Start something",
  read: "Read",
  session: "Raise, stop or start another",
  builds: "Builds",
  research: "Research",
  team: "Team and settings",
  floors: "Floors",
  automatic: "Automatic sessions",
  tools: "More tools",
} as const;

const AUTOMATIC = `${MENUS.team} › ${MENUS.automatic}`;
const TOOLS = `${MENUS.team} › ${MENUS.tools}`;
const FLOORS = `${MENUS.team} › ${MENUS.floors}`;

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
  preview: { menu: MENUS.builds, label: "Preview it in the browser" },

  ideas: { menu: MENUS.research, label: "Ideas found so far" },
  experiments: { menu: MENUS.research, label: "Experiments" },
  results: { menu: MENUS.research, label: "Experiments" },
  report: { menu: MENUS.research, label: "Report on the whole topic" },
  memory: { menu: MENUS.research, label: "The team's notes" },
  steer: { menu: MENUS.research, label: "Change the direction" },
  topic: { menu: MENUS.research, label: "Switch topic" },
  "topic new": { menu: MENUS.research, label: "Create a topic" },

  floors: { menu: MENUS.team, label: MENUS.floors },
  floor: { menu: FLOORS, label: "Add a floor" },
  models: { menu: FLOORS, label: "Models and prices" },
  /** In the menu of each agent. */
  skills: { menu: `${FLOORS} › an agent`, label: "Skills" },
  limits: { menu: MENUS.team, label: "Spending limits" },
  gpu: { menu: MENUS.team, label: "GPU time" },
  rules: { menu: MENUS.team, label: "Rules for the team" },
  provision: { menu: MENUS.team, label: "Set up or update the team" },
  costs: { menu: MENUS.team, label: "Spending per session" },
  doctor: { menu: MENUS.team, label: "Check that everything works" },

  schedule: { menu: AUTOMATIC, label: "Plan for automatic sessions" },
  "schedule --apply": { menu: AUTOMATIC, label: "Turn on automatic sessions" },
  pause: { menu: AUTOMATIC, label: "Pause this topic" },
  resume: { menu: AUTOMATIC, label: "Resume this topic" },

  status: { menu: TOOLS, label: "Overview of team and sessions" },
  prompt: { menu: TOOLS, label: "Read the team's instructions" },
  agents: { menu: TOOLS, label: "Agents in your account" },
  login: { menu: TOOLS, label: "Sign-in to Anthropic" },
  init: { menu: TOOLS, label: "Where things are stored" },
  sync: { menu: TOOLS, label: "Copy everything to this computer" },
  demo: { menu: TOOLS, label: "Try an experiment offline" },
  providers: { menu: TOOLS, label: "GPU options and prices" },
  schema: { menu: TOOLS, label: "Write the record format file" },
} as const satisfies Record<string, Place>;

export type Command = keyof typeof PLACES;

/** Messages name commands to type. In the live screen, name the menu line instead. */
export function inMenu(text: string, topics: string[]): string {
  const names = topics.map((t) => `|${t}`).join("");
  const argument = ` (?:--[a-z-]+|\\d+|"[^"]*"|<[^>]+>|(?:EXP|IDEA)-\\w+|new|switch|list|plan|approve|change|continue|manager|researcher|designer|developer|tester${names})(?![\\w-])`;
  const command = new RegExp(`(["\`]?)(?:npm run everloop -- |(?<=^|[^\\w/-]|\\x1b\\[\\d+m)everloop )([a-z]+)((?:${argument})*)\\1`, "gm");
  return text
    .replace(command, (all, _quote, name: string, args: string) => {
      const places: Record<string, Place> = PLACES;
      const place = places[`${name}${args.startsWith(" new") ? " new" : args.includes(" --apply") ? " --apply" : ""}`] ?? places[name];
      return place ? `"${place.menu ? `${place.menu} › ` : ""}${place.label}"` : all;
    })
    .replace(/\b(?:run|use):? (?=")/g, "choose ")
    .replace(/\brun:$/gm, "choose:")
    .replace("to go ahead anyway, add --ignore-daily", "you can choose to go over it when you start");
}
