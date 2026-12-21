import { ConfigError } from "../config/load.ts";
import { describeApiError } from "../anthropic/client.ts";
import * as cmd from "./commands.ts";
import { c, err, out, UserError } from "./ui.ts";
import Anthropic from "@anthropic-ai/sdk";

const VERSION = "0.1.0";

interface CommandSpec {
  run: (ctx: cmd.Ctx) => Promise<void>;
  usage: string;
  summary: string;
  group: "Setup" | "Research" | "Inspect" | "Operate";
}

const COMMANDS: Record<string, CommandSpec> = {
  init: { run: cmd.cmdInit, usage: "init", summary: "Check the workspace and show next steps", group: "Setup" },
  login: { run: cmd.cmdLogin, usage: "login", summary: "Explain and verify Anthropic credentials", group: "Setup" },
  doctor: { run: cmd.cmdDoctor, usage: "doctor [project]", summary: "Check tools, credentials, configs and budget math", group: "Setup" },
  create: { run: cmd.cmdCreate, usage: "create <name> [--title T]", summary: "Scaffold a new research project", group: "Setup" },
  provision: { run: cmd.cmdProvision, usage: "provision <project> [--dry-run]", summary: "Create or update the agent, environment and memory store", group: "Setup" },
  prompt: { run: cmd.cmdPrompt, usage: "prompt <project>", summary: "Print the agent's rendered system prompt", group: "Setup" },

  run: { run: cmd.cmdRun, usage: "run <project> [--note TEXT] [--dry-run] [--no-watch]", summary: "Start a research session in Anthropic's cloud", group: "Research" },
  watch: { run: cmd.cmdWatch, usage: "watch <project> [session]", summary: "Follow a session live (Ctrl-C detaches)", group: "Research" },
  demo: { run: cmd.cmdDemo, usage: "demo [project] [--quick] [--frames N]", summary: "Run the experiment harness offline with local memory", group: "Research" },

  projects: { run: cmd.cmdProjects, usage: "projects", summary: "List research projects", group: "Inspect" },
  agents: { run: cmd.cmdAgents, usage: "agents", summary: "List EverLoop agents in the workspace", group: "Inspect" },
  status: { run: cmd.cmdStatus, usage: "status <project>", summary: "Resources, budget, schedule and recent sessions", group: "Inspect" },
  experiments: { run: cmd.cmdExperiments, usage: "experiments <project> [--audit] [--json] [--local|--demo]", summary: "List experiments and integrity checks", group: "Inspect" },
  results: { run: cmd.cmdResults, usage: "results <project> <EXP-ID> [--json] [--local|--demo]", summary: "Show one experiment in detail", group: "Inspect" },
  memory: { run: cmd.cmdMemory, usage: "memory <project> [ls [prefix]|cat <path>|seed] [--local|--demo]", summary: "Browse the research memory", group: "Inspect" },
  report: { run: cmd.cmdReport, usage: "report <project> [--out FILE] [--json] [--local|--demo]", summary: "Morning report: state, latest session, experiments", group: "Inspect" },
  costs: { run: cmd.cmdCosts, usage: "costs <project>", summary: "Spend per session against the budget", group: "Inspect" },

  sync: { run: cmd.cmdSync, usage: "sync <project>", summary: "Mirror memory locally and download session outputs", group: "Operate" },
  schedule: { run: cmd.cmdSchedule, usage: "schedule <project> [--apply] [--yes] [--verbose]", summary: "Plan or apply the scheduled deployment", group: "Operate" },
  pause: { run: (ctx) => cmd.cmdPause(ctx, true), usage: "pause <project>", summary: "Block new sessions and pause the schedule", group: "Operate" },
  resume: { run: (ctx) => cmd.cmdPause(ctx, false), usage: "resume <project>", summary: "Allow sessions and resume the schedule", group: "Operate" },
  providers: { run: cmd.cmdProviders, usage: "providers [simulate]", summary: "GPU providers, hardware and prices", group: "Operate" },
  schema: { run: cmd.cmdSchema, usage: "schema", summary: "Write schemas/experiment.schema.json", group: "Operate" },
};

function help(): void {
  out(`${c.bold("everloop")} ${VERSION}: autonomous research on Claude Managed Agents`);
  out();
  out(`Usage: everloop <command> [arguments] [flags]`);
  for (const group of ["Setup", "Research", "Inspect", "Operate"] as const) {
    out();
    out(c.bold(group));
    for (const [name, spec] of Object.entries(COMMANDS)) {
      if (spec.group !== group) continue;
      out(`  ${name.padEnd(12)} ${spec.summary}`);
    }
  }
  out();
  out(c.dim("Run `everloop <command> --help` for usage. Docs: README.md, docs/."));
}

/** Split argv into positionals and --flags (`--key value`, `--key=value`, `--switch`). */
export function parseArgv(argv: string[]): { args: string[]; flags: cmd.Flags } {
  const args: string[] = [];
  const flags: cmd.Flags = {};
  const valueFlags = new Set(["note", "title", "out", "frames"]);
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

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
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
    await spec.run({ paths: cmd.resolveCtxPaths(), args, flags });
    return 0;
  } catch (e) {
    if (e instanceof UserError) {
      err(`${c.red("error")} ${e.message}`);
      return 1;
    }
    if (e instanceof ConfigError) {
      err(`${c.red("error")} ${e.message}`);
      for (const issue of e.issues) err(`  ${issue}`);
      return 1;
    }
    if (e instanceof Anthropic.APIError) {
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
