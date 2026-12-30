import { GoogleError } from "../google.ts";
import { ConfigError } from "../config/load.ts";
import { FloorError } from "../floors.ts";
import { VoiceError } from "../elevenlabs.ts";
import { MediaError } from "../media/connection.ts";
import { SkillError } from "../skills.ts";
import { TopicError } from "../topics.ts";
import { describeApiError } from "../anthropic/client.ts";
import { createClient } from "../anthropic/client.ts";
import { loadEnvFile } from "../env.ts";
import * as cmd from "./commands.ts";
import { LiveScreen } from "./live/app.ts";
import { RealTerminal } from "./live/terminal.ts";
import { c, err, openPath, out, UserError } from "./ui.ts";
import Anthropic from "@anthropic-ai/sdk";

const VERSION = "0.1.0";

const GROUPS = ["Work", "Floors", "Topics", "Inspect", "Money and schedule", "Setup"] as const;

interface CommandSpec {
  run: (ctx: cmd.Ctx) => Promise<void>;
  usage: string;
  summary: string;
  group: (typeof GROUPS)[number];
}

export const COMMANDS: Record<string, CommandSpec> = {
  run: { run: cmd.cmdRun, usage: 'run [topic] [--note "TEXT"] [--cap USD] [--media-cap USD] [--ignore-daily] [--dry-run] [--no-watch] [--no-repo]', summary: "Start a session in Anthropic's cloud", group: "Work" },
  explore: { run: cmd.cmdExplore, usage: 'explore [--about "AREA"] [--cap USD] [--ignore-daily] [--dry-run] [--no-watch] [--no-repo]', summary: "Start a session that looks for new topics", group: "Work" },
  build: { run: cmd.cmdBuild, usage: 'build [list] | build new [name] --goal "TEXT" [--floor ID] [--title T] [--must "TEXT"] [--style "TEXT"] [--files FOLDER] [--repo URL] [--ask-first] | build plan <name> | build change <name> "TEXT" --cap USD | build continue <name> --cap USD [--note "TEXT"] | build approve <name> --cap USD [--note "TEXT"]', summary: "Have the team plan, design, build and test something", group: "Work" },
  preview: { run: cmd.cmdPreview, usage: "preview [build] [--public]", summary: "Put a build's website on Vercel and get a link to it", group: "Work" },
  continue: { run: cmd.cmdContinue, usage: 'continue [topic] [session] --wrap-up | --add USD [--media-cap USD]  [--note "TEXT"] [--ignore-daily] [--yes] [--no-watch]', summary: "Continue a stopped session: finish it up, or give it more money", group: "Work" },
  watch: { run: cmd.cmdWatch, usage: "watch [topic] [session]", summary: "Follow a session live (Ctrl-C detaches)", group: "Work" },
  tell: { run: cmd.cmdTell, usage: 'tell [topic] "TEXT" [--now]', summary: "Send a message to the session that is running", group: "Work" },
  stop: { run: cmd.cmdStop, usage: "stop [topic]", summary: "Stop the running session; it can be continued", group: "Work" },
  demo: { run: cmd.cmdDemo, usage: "demo [topic] [--quick] [--frames N]", summary: "Run the experiment harness offline with local memory", group: "Work" },

  floors: { run: cmd.cmdFloors, usage: "floors", summary: "The whole building: who is at work, and what every floor spent", group: "Floors" },
  floor: { run: cmd.cmdFloor, usage: cmd.FLOOR_USAGE.map((u) => u.replace("everloop ", "")).join(" | "), summary: "One floor and its team: add, change or remove agents, choose their models", group: "Floors" },
  models: { run: cmd.cmdModels, usage: "models", summary: "The models you can choose, with their prices", group: "Floors" },
  skills: { run: cmd.cmdSkills, usage: "skills", summary: "Skills you can turn on for an agent, and who has them", group: "Floors" },
  gpu: { run: cmd.cmdGpu, usage: cmd.GPU_USAGE, summary: "Let the team use the graphics cards in your Google plan", group: "Setup" },
  media: { run: cmd.cmdMedia, usage: cmd.MEDIA_USAGE, summary: "Let agents make clips, pictures and music with your credits at Google", group: "Setup" },
  limits: { run: cmd.cmdLimits, usage: "limits [--session USD] [--daily USD] [--monthly USD] [--yes]", summary: "How much all floors together may spend", group: "Money and schedule" },

  topic: { run: cmd.cmdTopic, usage: 'topic [list] | topic new [name] --goal "TEXT" [--title T] [--question Q] | topic new [name] --from IDEA-ID | topic switch <name> [--yes]', summary: "List, create or switch research topics", group: "Topics" },
  rules: { run: cmd.cmdRules, usage: 'rules [manager|researcher|designer|developer|tester] [--add "TEXT"] [--remove NUMBER]', summary: "Your own rules for each role, such as which frameworks to use", group: "Topics" },
  steer: { run: cmd.cmdSteer, usage: 'steer [topic] ["TEXT"]', summary: "Set the direction for the next sessions, or show it", group: "Topics" },
  ideas: { run: cmd.cmdIdeas, usage: 'ideas [IDEA-ID [--like | --dislike | --unmark] [--note "WHY"]] [--json] [--local]', summary: "Show the ideas that exploration proposed, and say which you like", group: "Topics" },

  brief: { run: cmd.cmdBrief, usage: "brief [topic] [session] [--out FILE]", summary: "What a session did, even if it was cut off (free)", group: "Inspect" },
  report: { run: cmd.cmdReport, usage: "report [topic] [--out FILE] [--json] [--local|--demo]", summary: "The whole topic: state, experiments, decisions", group: "Inspect" },
  status: { run: cmd.cmdStatus, usage: "status [topic]", summary: "Team, budget, schedule and recent sessions", group: "Inspect" },
  experiments: { run: cmd.cmdExperiments, usage: "experiments [topic] [--audit] [--json] [--local|--demo]", summary: "List experiments and integrity checks", group: "Inspect" },
  results: { run: cmd.cmdResults, usage: "results [topic] <EXP-ID> [--json] [--local|--demo]", summary: "Show one experiment in detail", group: "Inspect" },
  memory: { run: cmd.cmdMemory, usage: "memory [topic] [ls [prefix]|cat <path>|seed] [--local|--demo]", summary: "Browse a topic's memory", group: "Inspect" },
  sync: { run: cmd.cmdSync, usage: "sync [topic]", summary: "Copy memory and session outputs to this computer", group: "Inspect" },

  costs: { run: cmd.cmdCosts, usage: "costs [topic]", summary: "Spend per session against the budget", group: "Money and schedule" },
  schedule: { run: cmd.cmdSchedule, usage: "schedule [topic] [--apply] [--yes] [--verbose]", summary: "Plan or apply the scheduled deployment", group: "Money and schedule" },
  pause: { run: (ctx) => cmd.cmdPause(ctx, true), usage: "pause [topic]", summary: "Block new sessions and pause the schedule", group: "Money and schedule" },
  resume: { run: (ctx) => cmd.cmdPause(ctx, false), usage: "resume [topic]", summary: "Allow sessions and resume the schedule", group: "Money and schedule" },

  init: { run: cmd.cmdInit, usage: "init", summary: "Check the workspace and show next steps", group: "Setup" },
  login: { run: cmd.cmdLogin, usage: "login [--browser]", summary: "Show which accounts are connected, or sign in to Anthropic", group: "Setup" },
  doctor: { run: cmd.cmdDoctor, usage: "doctor [topic]", summary: "Check tools, credentials, settings and the results repository", group: "Setup" },
  provision: { run: cmd.cmdProvision, usage: "provision [topic] [--dry-run]", summary: "Create or update a team now; starting a session does it, too (free)", group: "Setup" },
  prompt: { run: cmd.cmdPrompt, usage: "prompt [topic] [agent]", summary: "Print a team member's instructions", group: "Setup" },
  agents: { run: cmd.cmdAgents, usage: "agents [--remove left-over|elsewhere] [--yes]", summary: "The teams in your Anthropic account, and removing copies nobody needs", group: "Setup" },
  providers: { run: cmd.cmdProviders, usage: "providers [simulate]", summary: "GPU providers, hardware and prices", group: "Setup" },
  schema: { run: cmd.cmdSchema, usage: "schema", summary: "Write schemas/experiment.schema.json", group: "Setup" },
};

function help(): void {
  out(`${c.bold("everloop")} ${VERSION}: a team of agents that researches and builds, on Claude Managed Agents`);
  out();
  out("Usage: everloop <command> [arguments] [flags], or npm start for the live screen");
  for (const group of GROUPS) {
    out();
    out(c.bold(group));
    for (const [name, spec] of Object.entries(COMMANDS)) {
      if (spec.group !== group) continue;
      out(`  ${name.padEnd(12)} ${spec.summary}`);
    }
  }
  out();
  out("Commands use the active topic unless you name one.");
  out(c.dim("Run `everloop <command> --help` for usage. Docs: README.md, docs/."));
}

/** Split argv into positionals and --flags (`--key value`, `--key=value`, `--switch`). */
export function parseArgv(argv: string[]): { args: string[]; flags: cmd.Flags } {
  const args: string[] = [];
  const flags: cmd.Flags = {};
  const valueFlags = new Set(["note", "title", "out", "frames", "goal", "question", "from", "about", "cap", "add", "must", "style", "files", "repo", "remove", "floor", "team", "name", "job", "can", "model", "effort", "count", "monthly", "session", "daily", "skills", "units", "limit", "media", "media-cap", "voice", "keep", "design"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      args.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const [key, inline] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (inline !== undefined) flags[key] = inline;
      else if (valueFlags.has(key)) {
        const v = argv[i + 1];
        if (v === undefined || v.startsWith("--")) throw new UserError(`--${key} needs a value`);
        flags[key] = v;
        i++;
      } else flags[key] = true;
    } else if (a === "-h") flags.help = true;
    else args.push(a);
  }
  return { args, flags };
}

/** The live screen, for `npm start` and for the CLI without a command. */
async function live(): Promise<number> {
  const paths = cmd.resolveCtxPaths();
  loadEnvFile(paths.root);
  await new LiveScreen({ client: createClient(), paths, terminal: new RealTerminal(), command: main, openPath }).run();
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  if (!name && process.stdin.isTTY && process.stdout.isTTY) return live();
  if (!name || name === "help" || name === "--help" || name === "-h") {
    help();
    return 0;
  }
  if (name === "--version" || name === "version") {
    out(VERSION);
    return 0;
  }
  const spec = COMMANDS[name];
  if (!spec) {
    err(`${c.red("error")} unknown command "${name}"`);
    help();
    return 2;
  }
  try {
    const { args, flags } = parseArgv(rest);
    if (flags.help) {
      out(`Usage: everloop ${spec.usage}`);
      out(spec.summary);
      return 0;
    }
    const paths = cmd.resolveCtxPaths();
    loadEnvFile(paths.root);
    await spec.run({ paths, args, flags });
    return 0;
  } catch (e) {
    if (e instanceof UserError || e instanceof TopicError || e instanceof FloorError || e instanceof SkillError || e instanceof GoogleError || e instanceof MediaError || e instanceof VoiceError) {
      err(`${c.red("error")} ${e.message}`);
      return 1;
    }
    if (e instanceof ConfigError) {
      err(`${c.red("error")} ${e.message}`);
      for (const issue of e.issues) err(`  ${issue}`);
      return 1;
    }
    if (e instanceof Anthropic.APIError || (e instanceof Anthropic.AnthropicError && /resolve authentication/.test(e.message))) {
      err(`${c.red("error")} ${describeApiError(e)}`);
      return 1;
    }
    throw e;
  }
}

/** Run the CLI and exit. Used by bin/everloop.js and by `node src/cli/main.ts`. */
export function runCli(argv = process.argv.slice(2)): void {
  main(argv).then(
    (code) => process.exit(code),
    (e) => {
      err(`${c.red("unexpected error")} ${(e as Error).stack ?? e}`);
      process.exit(1);
    },
  );
}

if (import.meta.main) runCli();
