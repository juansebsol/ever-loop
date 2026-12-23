/**
 * Where each command is found in the live screen's menus. The menus take their
 * labels from here, and a test checks that no command is missing.
 */

export const MENUS = {
  builds: "Build something",
  rules: "Rules for the team",
  results: "Results",
  topics: "Topics and direction",
  money: "Money and schedule",
  setup: "Setup and checks",
} as const;

export interface Place {
  /** The menu it is in; none means the first one. */
  menu?: string;
  label: string;
}

export const PLACES = {
  run: { label: "Start a session" },
  continue: { label: "Continue a session" },
  tell: { label: "Message the team" },
  stop: { label: "Stop the session" },
  build: { label: MENUS.builds },
  "build new": { menu: MENUS.builds, label: "Start a new build" },
  rules: { label: MENUS.rules },
  brief: { label: "Read the brief" },
  watch: { label: "Full log" },

  experiments: { menu: MENUS.results, label: "Experiments" },
  results: { menu: MENUS.results, label: "Experiments" },
  report: { menu: MENUS.results, label: "Report on the whole topic" },
  memory: { menu: MENUS.results, label: "The team's notes" },
  sync: { menu: MENUS.results, label: "Copy everything to this computer" },

  steer: { menu: MENUS.topics, label: "Change the direction" },
  topic: { menu: MENUS.topics, label: "Switch topic" },
  "topic new": { menu: MENUS.topics, label: "Create a topic" },
  explore: { menu: MENUS.topics, label: "Explore new ideas" },
  ideas: { menu: MENUS.topics, label: "Ideas found so far" },

  costs: { menu: MENUS.money, label: "Spending per session" },
  schedule: { menu: MENUS.money, label: "Plan for automatic sessions" },
  "schedule --apply": { menu: MENUS.money, label: "Turn on automatic sessions" },
  pause: { menu: MENUS.money, label: "Pause this topic" },
  resume: { menu: MENUS.money, label: "Resume this topic" },

  doctor: { menu: MENUS.setup, label: "Check that everything works" },
  status: { menu: MENUS.setup, label: "Overview of team and sessions" },
  login: { menu: MENUS.setup, label: "Sign-in to Anthropic" },
  provision: { menu: MENUS.setup, label: "Set up or update the team" },
  prompt: { menu: MENUS.setup, label: "Read the team's instructions" },
  agents: { menu: MENUS.setup, label: "Agents in your account" },
  providers: { menu: MENUS.setup, label: "GPU options and prices" },
  demo: { menu: MENUS.setup, label: "Try an experiment offline" },
  init: { menu: MENUS.setup, label: "Where things are stored" },
  schema: { menu: MENUS.setup, label: "Write the record format file" },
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
