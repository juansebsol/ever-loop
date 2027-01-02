import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { listBuilds, listProjects, listTopics, loadProject, type LoadedProject } from "../config/load.ts";
import { maxRuns } from "../config/cron.ts";
import { isBuild, paths as resolvePaths, projectStateDir, type Paths } from "../paths.ts";
import { ACCOUNT_TEXT, ACCOUNTS, checkAccount, signIn } from "../accounts.ts";
import { loadEnvFile } from "../env.ts";
import { readState } from "../state.ts";
import { readTeam } from "../teams.ts";
import { createClient, credentialHint, describeApiError, sessionUrl } from "../anthropic/client.ts";
import { isSetUp, provision, renderAgentPrompt, seedMemory, staleResources, type Step } from "../anthropic/provision.ts";
import { answerBuild, canContinue, checkMoney, continueSession, downloadOutputs, isActive, messageSession, StartError, startSession, stopSession, watchSession, WRAP_UP_USD } from "../anthropic/sessions.ts";
import { accountTeams, countAgents, removable, removeTeams, type AccountTeam } from "../anthropic/leftovers.ts";
import { applySchedule, planSchedule, setPaused } from "../anthropic/deployments.ts";
import { changesSince, changeText } from "../anthropic/changes.ts";
import { Seats } from "../anthropic/seats.ts";
import { agentIds, displayName, mediaOffers, member, modelOf, namesFor, redact, ROLES, runsPrograms, teamIds, type Role } from "../anthropic/resources.ts";
import { findModel, MODEL_NOTES, MODEL_PRICES, modelTitle } from "../anthropic/pricing.ts";
import { buildingStatus, changeKindSafely, changeLimits, closeFloorSafely, readLimits, type FloorStatus } from "../building.ts";
import { ABILITIES, EFFORT_LEVELS, type Ability, type AgentSettings } from "../config/schema.ts";
import { addAgent, addFloor, changeAgent, changeFloor, hireType, openFloor, readFloor, removeAgent, TEAMS, whoHas, WORK_TEXT, type AgentChanges, type Floor } from "../floors.ts";
import { AGENT_TYPES, FIRST_USD, firstMediaPeople, kindOf, mediaFor, type TeamKind } from "../people.ts";
import { designsToPick } from "../results.ts";
import { settle } from "../setup.ts";
import { listSkills, readSkill, SKILL_GROUPS } from "../skills.ts";
import { connectMedia, connectVoices, disconnectMedia, disconnectVoices, limitMedia, listVoices, mediaStep, readMedia, servicesOn, useMediaKey, voicesOn } from "../media/connection.ts";
import { KIND_TEXT, KINDS, OFFER_IDS, offerOf, priceText, SERVICE_TEXT, TRY_USD, type MediaChoice, type OfferId } from "../media/offers.ts";
import { chooseMediaPeople, mediaPeople } from "../media/people.ts";
import { mediaUse, readMediaUse, tryMedia } from "../media/use.ts";
import { ELEVENLABS, LETTERS_PER_START, SPEECH, speaksText, voiceKey, type Speaks } from "../media/voices.ts";
import { approvalOf, changeSpeaks, codePlace, createBuild, nameFor, pathFromInput } from "../builds.ts";
import { choosePlan, chooseFloors, disconnect, isReady, planTitle, readConnection, readPlan, saveKey, startSignIn, stepOf } from "../colab/connection.ts";
import { colabPage } from "../colab/google.ts";
import { GoogleError, ownKey } from "../google.ts";
import { allowance, cardsOf, runningNow, stopAll, tryOut, watchMachines, type WatchOptions } from "../colab/machines.ts";
import { CARDS, COLAB_API, hoursOn, hoursText, KEY_PAGE, KEY_STEPS, PLAN_IDS, PLANS, plansFor, TIER_TEXT, unitsText, type PlanId } from "../colab/plans.ts";
import { checkResultsRepository } from "../github.ts";
import { checkVercel, makePreview, openToAnyone, PreviewError, readPreview, vercelSettings, waitForPreview, type PreviewOptions } from "../previews.ts";
import { addRule, listRules, removeRule, ROLE_PLURAL, rulesFile } from "../rules.ts";
import { siteOf } from "../site.ts";
import { firstOf } from "../anthropic/site.ts";
import { DIRECTION_PATH, PLAN_PATH } from "../memory/layout.ts";
import {
  activeTopic,
  addDirection,
  createTopic,
  EXPLORATION_TOPIC,
  FEEDBACK_PATH,
  IDEAS_PATH,
  markIdea,
  markText,
  orderIdeas,
  parseIdeas,
  parseMarks,
  readDirection,
  resolveTopic,
  setActiveTopic,
  topicFromIdea,
  VERDICT_TEXT,
  type Idea,
} from "../topics.ts";
import { LocalMemoryBackend, mirror, RemoteMemoryBackend, type MemoryBackend } from "../memory/backend.ts";
import { auditLedger, loadLedger } from "../experiments/ledger.ts";
import { experimentJsonSchema } from "../experiments/schema.ts";
import { listLabSessions, otherSpend, summarizeSpend, type SessionSpend } from "../budget/ledger.ts";
import { scheduleExposure } from "../budget/policy.ts";
import { buildSessionBrief, readStory } from "../reports/brief.ts";
import { buildProjectReport } from "../reports/render.ts";
import { createLocalSim, describeProviders, selectHardware } from "../providers/registry.ts";
import type { GpuJobSpec } from "../providers/types.ts";
import { askSecret, c, confirm, duration, err, heading, kv, mark, money, openPath, out, statusText, table, typed, UserError } from "./ui.ts";

export interface Flags {
  [key: string]: string | boolean | undefined;
}

export interface Ctx {
  paths: Paths;
  args: string[];
  flags: Flags;
}

let cachedClient: Anthropic | null = null;
function client(): Anthropic {
  cachedClient ??= createClient();
  return cachedClient;
}

/** After the owner signed in again or entered another key. */
export function useClient(next: Anthropic): void {
  cachedClient = next;
}

export function requireTopic(name: string, paths: Paths): LoadedProject {
  const project = loadProject(paths, name);
  const errors = project.findings.filter((f) => f.severity === "error");
  if (errors.length) {
    throw new UserError(`${project.file} has problems:\n${errors.map((f) => `  ${mark.fail()} ${f.message}`).join("\n")}`);
  }
  return project;
}

/** The topic named first in the arguments, or the active one, and up to `maxRest` further arguments. */
function topicArgs(ctx: Ctx, maxRest = 0): { project: LoadedProject; rest: string[] } {
  const { name, rest } = resolveTopic(ctx.paths, ctx.args, maxRest);
  return { project: requireTopic(name, ctx.paths), rest };
}

function textFlag(ctx: Ctx, name: string): string | undefined {
  const v = ctx.flags[name];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function resultsToken(project: LoadedProject): string | undefined {
  const env = project.config.results_repository?.token_env;
  return env ? process.env[env] || undefined : undefined;
}

function localMemoryDir(p: Paths, project: string, kind: "mirror" | "demo"): string {
  return join(projectStateDir(p, project), kind === "mirror" ? "memory-mirror" : "demo-memory");
}

/** Memory backend for read commands: remote store, or a local copy with --local / --demo. */
function memoryFor(ctx: Ctx, project: LoadedProject): MemoryBackend {
  if (ctx.flags.demo) return new LocalMemoryBackend(localMemoryDir(ctx.paths, project.config.name, "demo"));
  if (ctx.flags.local) return new LocalMemoryBackend(localMemoryDir(ctx.paths, project.config.name, "mirror"));
  const state = readState(ctx.paths, project.config.name);
  if (!state.memory_store_id) {
    throw new UserError(`the team has not worked on ${project.config.name} yet, so there are no notes (add --demo for the offline demo)`);
  }
  return new RemoteMemoryBackend(client(), state.memory_store_id);
}

function printFindings(project: LoadedProject): void {
  for (const f of project.findings) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.message}`);
}

// ---------------------------------------------------------------------------

export async function cmdInit(ctx: Ctx): Promise<void> {
  mkdirSync(ctx.paths.state, { recursive: true });
  heading("EverLoop workspace");
  kv([
    ["root", ctx.paths.root],
    ["topics", listTopics(ctx.paths).join(", ") || c.dim("none")],
    ["builds", listBuilds(ctx.paths).join(", ") || c.dim("none")],
    ["active topic", activeTopic(ctx.paths) ?? c.dim("none")],
    ["local state", ctx.paths.state],
    ["credentials", credentialHint()],
  ]);
  out();
  out("Next steps:");
  out(`  1. ${c.bold("everloop login")}           connect Anthropic, and GitHub for the results`);
  out(`  2. ${c.bold("everloop doctor")}          check tools, credentials and settings`);
  out(`  3. ${c.bold("everloop run")}             start a session (billed, capped)`);
}

async function checkAnthropic(ctx: Ctx): Promise<void> {
  const { state, says } = await checkAccount({ paths: ctx.paths, client: client() }, "anthropic");
  if (state === "broken") throw new UserError(says.replace(/\.$/, ""));
}

export async function cmdLogin(ctx: Ctx): Promise<void> {
  if (ctx.flags.browser) {
    await signIn(ctx.paths);
    useClient(createClient());
    await checkAnthropic(ctx);
    out(`${mark.ok()} You are signed in to Anthropic.`);
    return;
  }
  heading("Accounts");
  for (const of of ACCOUNTS) {
    const { state, says } = await checkAccount({ paths: ctx.paths, client: client() }, of);
    out(`  ${{ works: mark.ok(), broken: mark.fail(), unsure: mark.warn(), none: mark.info() }[state]} ${ACCOUNT_TEXT[of].title.padEnd(10)} ${says}`);
  }
  out(`  ${isReady(ctx.paths) ? mark.ok() : mark.info()} ${"Google".padEnd(10)} ${isReady(ctx.paths) ? "Connected." : "Not connected."} (run: everloop gpu)`);
  out();
  out(`Sign in to Anthropic with your browser: ${c.bold("everloop login --browser")}`);
  out("Enter keys in the office or the live screen, under Settings, Accounts. They are tried first, and kept in the .env file of this folder, which git ignores.");
  out(c.dim("Set an organization spend limit in the Claude Console as the outer safety net (see docs/budget-management.md)."));
  out(c.dim("Set EVERLOOP_WORKSPACE in .env to your Console workspace's ID so session links open in the right place."));
}

export async function cmdDoctor(ctx: Ctx): Promise<void> {
  heading("EverLoop doctor");
  const checks: Array<[boolean | "warn", string]> = [];
  // A website needs nothing of the computer.
  if (!siteOf()) {
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    checks.push([nodeMajor >= 24, `Node ${process.versions.node} (needs >= 24 for native TypeScript)`]);
    try {
      execFileSync("tar", ["--version"], { stdio: "ignore" });
      checks.push([true, "tar available (harness packaging)"]);
    } catch {
      checks.push([false, "tar not found (needed to package the experiment harness)"]);
    }
    const py = findPython(ctx.paths);
    if (py) {
      const r = spawnSync(py, ["-c", "import sys, numpy; print(sys.version.split()[0], numpy.__version__)"], { encoding: "utf8" });
      checks.push(r.status === 0 ? [true, `Python ${r.stdout.trim().replace(" ", " with numpy ")} (${py})`] : ["warn", `${py} found but numpy is missing (run: npm run setup:python)`]);
    } else checks.push(["warn", "Python 3.10+ not found (only needed for the offline demo and harness tests)"]);
  }

  const cred = credentialHint();
  if (cred === "none found") checks.push(["warn", "not connected to Anthropic (run: everloop login); the offline demo still works"]);
  else {
    try {
      await client().models.retrieve("claude-opus-5-6");
      checks.push([true, `Anthropic API reachable (credentials: ${cred})`]);
    } catch (e) {
      checks.push([false, `Anthropic API: ${describeApiError(e)}`]);
    }
  }
  const vercel = await checkVercel(vercelSettings());
  if (vercel.ok !== null) checks.push([vercel.ok, vercel.message]);
  for (const [ok, msg] of checks) out(`  ${ok === true ? mark.ok() : ok === "warn" ? mark.warn() : mark.fail()} ${msg}`);

  if (vercel.ok === null) out(`  ${mark.info()} ${vercel.message}`);

  const names = ctx.args[0] ? [ctx.args[0]] : listProjects(ctx.paths);
  const checkedRepos = new Map<string, Awaited<ReturnType<typeof checkResultsRepository>>>();
  for (const name of names) {
    out();
    heading(`${isBuild(ctx.paths, name) ? "Build" : "Topic"} ${name}`);
    try {
      const p = loadProject(ctx.paths, name);
      if (!p.findings.length) out(`  ${mark.ok()} configuration valid`);
      printFindings(p);
      const exp = scheduleExposure(p.config);
      out(
        `  ${mark.info()} schedule ${p.config.schedule.enabled ? "enabled" : "disabled"}: "${p.config.schedule.cron}" (${p.config.schedule.timezone}), worst case ${exp.runsPerDay} sessions/day = ${money(exp.dailyUsd)}/day, ${money(exp.monthlyUsd)}/month`,
      );
      const { agent_id, agent_version } = readTeam(ctx.paths, p);
      const ready = agent_id !== undefined && !staleResources(ctx.paths, p).length;
      out(`  ${ready ? mark.ok() : mark.info()} ${agent_id ? `team created (manager ${agent_id} v${agent_version})${ready ? "" : "; it gets your latest changes with its next session"}` : "team not created yet; that happens with its first session"}`);
      const repo = p.config.results_repository;
      if (!repo) out(`  ${mark.info()} no results repository: finished work stays in memory and session outputs (run: everloop login)`);
      else {
        const key = `${repo.url} ${repo.branch}`;
        if (!checkedRepos.has(key)) checkedRepos.set(key, await checkResultsRepository(repo.url, repo.branch, resultsToken(p), repo.token_env));
        for (const f of checkedRepos.get(key)!) out(`  ${f.ok === true ? mark.ok() : f.ok === "warn" ? mark.warn() : mark.fail()} ${f.message}`);
      }
    } catch (e) {
      out(`  ${mark.fail()} ${(e as Error).message}`);
      if ((e as { issues?: string[] }).issues) for (const i of (e as { issues: string[] }).issues) out(`      ${i}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Topics, direction and ideas

export async function cmdTopic(ctx: Ctx): Promise<void> {
  const [sub, ...args] = ctx.args;
  if (sub === undefined || sub === "list") return printTopics(ctx);
  if (sub === "new") return newTopic(ctx, args);
  if (sub === "switch") return switchTopic(ctx, args);
  throw new UserError(`unknown: topic ${sub} (use: topic list, topic new, topic switch)`);
}

function printTopics(ctx: Ctx): void {
  const active = activeTopic(ctx.paths);
  const rows = listTopics(ctx.paths).map((name) => {
    try {
      const p = loadProject(ctx.paths, name);
      const st = readState(ctx.paths, name);
      const mode = st.paused ? c.yellow("paused") : st.deployment_id && st.schedule ? "scheduled" : "manual";
      return [name === active ? "*" : "", name, p.config.title, st.agent_id ? "created" : "not created", mode];
    } catch (e) {
      return ["", name, c.red((e as Error).message), "", ""];
    }
  });
  if (!rows.length) return out('No topics. Create one with: everloop topic new <name> --goal "what you want to find out"');
  table(["", "TOPIC", "TITLE", "TEAM", "MODE"], rows, { maxWidth: [1, 24, 60, 12, 10] });
  out(c.dim("* is the active topic: commands use it when you do not name one."));
}

async function newTopic(ctx: Ctx, args: string[]): Promise<void> {
  if (args.length > 1) throw new UserError('usage: everloop topic new [name] --goal "..." [--title "..."] [--question "..."], or: topic new [name] --from IDEA-001');
  const from = textFlag(ctx, "from");
  let created;
  let name = args[0];
  if (from) {
    const { ideas } = await loadIdeas(ctx);
    const idea = ideas.find((i) => i.id.toLowerCase() === from.toLowerCase());
    if (!idea) throw new UserError(`no idea ${from} on the shortlist (see: everloop ideas)`);
    name ??= idea.slug;
    created = createTopic(ctx.paths, topicFromIdea(idea, name));
  } else {
    const goal = textFlag(ctx, "goal");
    if (!goal) throw new UserError('usage: everloop topic new [name] --goal "what you want to find out" [--title "..."] [--question "..."]');
    const made = nameFor(ctx.paths, goal, textFlag(ctx, "title"));
    const title = textFlag(ctx, "title") ?? name?.replace(/-/g, " ") ?? made.title;
    name ??= made.name;
    created = createTopic(ctx.paths, {
      name,
      title,
      objective: goal,
      research_question: textFlag(ctx, "question") ?? "What is the most promising way to reach this objective, and what evidence supports it?",
    });
  }
  out(`${mark.ok()} created ${created.file}`);
  for (const f of created.findings) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.message}`);
  out("Read it and adjust the objective if needed, then:");
  out(`  everloop topic switch ${name}`);
  out(`  everloop run${c.dim("     starts the first session (billed)")}`);
}

async function switchTopic(ctx: Ctx, args: string[]): Promise<void> {
  const [name] = args;
  if (!name || args.length > 1) throw new UserError("usage: everloop topic switch <name>");
  requireTopic(name, ctx.paths);
  if (isBuild(ctx.paths, name)) throw new UserError(`${name} is a build. It runs beside your topic, so there is nothing to switch (see: everloop build)`);
  const previous = activeTopic(ctx.paths);
  const next = readState(ctx.paths, name);

  // Resuming a topic can restart a schedule that spends money, so ask first.
  if (next.paused && next.deployment_id && next.schedule && !ctx.flags.yes) {
    const ok = await confirm(`${name} has a schedule ("${next.schedule.cron}", up to ${money(next.schedule.session_usd)} per run) that will start again. Continue?`);
    if (!ok) throw new UserError("cancelled; nothing changed");
  }
  if (previous && previous !== name) {
    const st = readState(ctx.paths, previous);
    if (!st.paused) await setPaused(st.deployment_id ? client() : null, ctx.paths, previous, true);
    out(`${mark.ok()} ${previous} paused; its memory and results are kept`);
  }
  if (next.paused) await setPaused(next.deployment_id ? client() : null, ctx.paths, name, false);
  setActiveTopic(ctx.paths, name);
  out(`${mark.ok()} active topic: ${c.bold(name)}`);
  if (previous && previous !== name) out(c.dim(`  A session of ${previous} that is already running finishes on its own.`));
}

/** The text of `steer` and `tell`. One word is far more likely a mistyped topic name than an instruction. */
function ownerText(ctx: Ctx, text: string | undefined): string | undefined {
  const t = text?.trim();
  if (t && !/\s/.test(t)) {
    throw new UserError(`"${t}" is not a topic (topics: ${listProjects(ctx.paths).join(", ")}); to send it as text, write a full sentence in quotes`);
  }
  return t || undefined;
}

export async function cmdSteer(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const name = project.config.name;
  const text = ownerText(ctx, rest[0]);
  if (!text) {
    out(readDirection(project.dir).trimEnd());
    return;
  }
  const direction = addDirection(project.dir, text);
  const st = readState(ctx.paths, name);
  if (st.memory_store_id) await new RemoteMemoryBackend(client(), st.memory_store_id).write(DIRECTION_PATH, direction);
  out(`${mark.ok()} new direction for ${name}, from the next session on, until you change it`);
  out(c.dim(`  Saved in ${join(project.dir, "direction.md")}${st.memory_store_id ? " and in the team's memory" : ""}.`));
  out(c.dim("  To redirect a session that is running now, use: everloop tell"));
}

export async function cmdTell(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const name = project.config.name;
  const text = ownerText(ctx, rest[0]);
  if (!text) throw new UserError('usage: everloop tell [topic] "message" [--now]');
  const running = (await listLabSessions(client(), ctx.paths, 7)).find((s) => s.topic === name && isActive(s));
  if (!running) throw new UserError(`no session of ${name} is running (to change what the next one does: everloop steer ${name} "...")`);
  const now = Boolean(ctx.flags.now);
  await messageSession(client(), running.id, text, { now });
  out(`${mark.ok()} sent to ${running.id}${now ? "; the team was interrupted to read it" : "; the manager reads it at its next step"}`);
}

export async function cmdStop(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const name = project.config.name;
  const running = (await listLabSessions(client(), ctx.paths, 7)).find((s) => s.topic === name && isActive(s));
  if (!running) throw new UserError(`no session of ${name} is running`);
  await stopSession(client(), running.id);
  out(`${mark.ok()} told the team to stop. What it saved so far is kept.`);
  out(c.dim(`  Let it write up and publish: everloop continue ${name} --wrap-up`));
}

/** The shortlist lives in the exploration topic's memory. */
async function loadIdeas(ctx: Ctx): Promise<{ ideas: Idea[]; problems: string[] }> {
  const project = requireTopic(EXPLORATION_TOPIC, ctx.paths);
  if (!ctx.flags.local && !readState(ctx.paths, EXPLORATION_TOPIC).memory_store_id) {
    throw new UserError(`no ideas yet. "everloop explore" starts a session that searches for some (billed)`);
  }
  const text = await memoryFor(ctx, project).read(IDEAS_PATH);
  return text === null ? { ideas: [], problems: [] } : parseIdeas(text);
}

export async function cmdIdeas(ctx: Ctx): Promise<void> {
  const [id, ...extra] = ctx.args;
  const marking = ["like", "dislike", "unmark"].filter((flag) => ctx.flags[flag]);
  if (extra.length || marking.length > 1 || (marking.length && !id)) throw new UserError('usage: everloop ideas [IDEA-001 [--like | --dislike | --unmark] [--note "why"]]');
  if (marking.length && ctx.flags.local) throw new UserError("marks are saved where the team reads them, so leave out --local");
  const { ideas, problems } = await loadIdeas(ctx);
  if (ctx.flags.json) return out(JSON.stringify(ideas, null, 2));
  const memory = memoryFor(ctx, requireTopic(EXPLORATION_TOPIC, ctx.paths));
  const { marks, problems: unreadable } = parseMarks(await memory.read(FEEDBACK_PATH));
  for (const p of unreadable) out(`  ${mark.warn()} cannot read ${p}`);
  for (const p of problems) out(`  ${mark.warn()} ${p}`);
  if (id) {
    const idea = ideas.find((i) => i.id.toLowerCase() === id.toLowerCase());
    if (!idea) throw new UserError(`no idea ${id} on the shortlist`);
    if (marking.length) {
      const verdict = marking[0] === "like" ? "more" : marking[0] === "dislike" ? "no" : null;
      await markIdea(memory, idea, verdict, textFlag(ctx, "note"));
      return out(verdict ? `${idea.id} is marked "${VERDICT_TEXT[verdict]}". The next exploration session reads that first.` : `${idea.id} has no mark any more.`);
    }
    const said = marks.find((m) => m.id === idea.id);
    heading(`${idea.id}: ${idea.title}`);
    kv([
      ["score", `${idea.score} of 10`],
      ["sessions", `about ${idea.estimated_sessions} (the team's guess)`],
      ["needs a GPU", idea.needs_gpu ? "yes" : "no"],
      ["proposed", idea.proposed_at],
      ["you said", said ? markText(said) : null],
    ]);
    for (const [label, text] of [...(idea.builds_on ? [["Builds on", idea.builds_on] as const] : []), ["Goal", idea.objective], ["Question", idea.research_question], ["Why", idea.why], ["First experiment", idea.first_experiment], ["Risks", idea.risks]] as const) {
      out();
      out(`  ${c.bold(label)}  ${text}`);
    }
    if (idea.sources.length) {
      out();
      out(`  ${c.bold("Sources")}`);
      for (const s of idea.sources) out(`  - ${s.title}  ${c.dim(s.url)}`);
    }
    out();
    out(`Research it with: everloop topic new --from ${idea.id}`);
    return;
  }
  if (!ideas.length) return out("No ideas yet. Run: everloop explore");
  const said = new Map(marks.map((m) => [m.id, VERDICT_TEXT[m.verdict]]));
  table(["ID", "SCORE", "IDEA", "SESSIONS", "GPU", "YOU SAID"], orderIdeas(ideas, marks).map((i) => [i.id, String(i.score), i.title, `~${i.estimated_sessions}`, i.needs_gpu ? "yes" : "no", said.get(i.id) ?? ""]), { maxWidth: [10, 5, 80, 8, 3, 14] });
  out(c.dim("Details: everloop ideas IDEA-001. Turn one into a topic: everloop topic new --from IDEA-001"));
  out(c.dim("Say what you like, for the next exploration: everloop ideas IDEA-001 --like (or --dislike), with --note \"why\""));
}

export async function cmdExplore(ctx: Ctx): Promise<void> {
  if (ctx.args.length) throw new UserError('usage: everloop explore [--about "an area you are curious about"]');
  const about = textFlag(ctx, "about");
  await runSession(ctx, requireTopic(EXPLORATION_TOPIC, ctx.paths), about ? `Look in this area: ${about}` : undefined);
}

// ---------------------------------------------------------------------------
// Builds

const BUILD_USAGE = `usage:
  everloop build                                      your builds
  everloop build new [name] --goal "what to build and for whom" [--floor ID] [--title T] [--must "TEXT"] [--style "TEXT"] [--files FOLDER] [--repo URL] [--voice NAME|clips] [--ask-first]
  everloop build plan <name>                          read the plan
  everloop build change <name> "what should change" --cap 5
  everloop build continue <name> --cap 10 [--note "TEXT"]
  everloop build approve <name> --cap 15 [--design "NAME"] [--note "TEXT"]   only with --ask-first
  everloop build voice <name> [NAME|clips]            who speaks in its videos: a narrator, or only the clips

--media-cap 10 lets a team that makes AI clips, pictures or music spend up to $10 at Google besides
A narrator from ElevenLabs may read up to ${LETTERS_PER_START.toLocaleString("en-US")} letters there each time you start the team`;
const ANSWERS = { approve: "approve", change: "change", continue: "more" } as const;

export async function cmdBuild(ctx: Ctx): Promise<void> {
  const [sub, name, ...rest] = ctx.args;
  if ((sub === undefined || sub === "list") && !name) return printBuilds(ctx);
  if (sub === "new" && !rest.length) return newBuild(ctx, name);
  if (sub === "voice" && name && rest.length <= 1) return speaksOf(ctx, name, rest[0]);
  if (!name || !["plan", ...Object.keys(ANSWERS)].includes(sub!) || rest.length !== (sub === "change" ? 1 : 0)) throw new UserError(BUILD_USAGE);
  if (!isBuild(ctx.paths, name)) throw new UserError(`no build named "${name}" (builds: ${listBuilds(ctx.paths).join(", ") || "none"})`);
  const project = requireTopic(name, ctx.paths);
  if (sub === "plan") {
    const plan = readState(ctx.paths, name).memory_store_id ? await memoryFor(ctx, project).read(PLAN_PATH) : null;
    if (plan === null) throw new UserError(`there is no plan yet (start the team with: everloop run ${name})`);
    return out(plan.trimEnd());
  }
  // The amount is never assumed: this is where it starts to cost money.
  const usd = usdFlag(ctx, "cap");
  if (usd === undefined) throw new UserError(`say what it may spend at most, such as: everloop build ${sub} ${name}${sub === "change" ? ' "..."' : ""} --cap ${sub === "change" ? 5 : 15}`);
  if (!readState(ctx.paths, name).memory_store_id) throw new UserError(`the team has not worked on ${name} yet (start it with: everloop run ${name})`);
  const token = sessionToken(ctx, project, false);
  const picked = sub === "approve" ? await pickedDesign(ctx, project) : undefined;
  let r;
  try {
    r = await answerBuild({ client: client(), paths: ctx.paths, project, kind: ANSWERS[sub as keyof typeof ANSWERS], note: rest[0] ?? textFlag(ctx, "note"), picked, usd, mediaUsd: usdFlag(ctx, "media-cap"), resultsToken: token, ignoreDaily: Boolean(ctx.flags["ignore-daily"]) });
  } catch (e) {
    if (e instanceof StartError) throw new UserError(e.message);
    throw e;
  }
  out(`${mark.ok()} ${sub === "approve" ? "plan approved" : "sent"}; the team is working in ${c.bold(r.sessionId)}, for up to ${money(usd)}`);
  out(`  ${c.dim(sessionUrl(r.sessionId))}`);
  if (ctx.flags["no-watch"]) return;
  out();
  await followSession(ctx, project, r.sessionId, r.earlierEvents);
}

/** Which of the designs that came with a plan is meant. With several, it has to be said. */
async function pickedDesign(ctx: Ctx, project: LoadedProject) {
  const said = textFlag(ctx, "design");
  const designs = await designsToPick(client(), await listLabSessions(client(), ctx.paths), project);
  const names = designs.map((d) => `"${d.name}"`).join(", ");
  const found = designs.find((d) => d.name.toLowerCase() === said?.trim().toLowerCase());
  if (said && !found) throw new UserError(designs.length ? `there is no design "${said}" (designs: ${names})` : "this plan came without designs to choose from");
  if (!found && designs.length) throw new UserError(`the team made ${designs.length} designs. Say which one with --design: ${names}`);
  return found;
}

export function previewOptions(paths: Paths, project: LoadedProject): PreviewOptions {
  loadEnvFile(paths.root); // the key may be new, while the live screen or the office is open
  return { paths, project, githubToken: resultsToken(project), ...vercelSettings() };
}

export async function cmdPreview(ctx: Ctx): Promise<void> {
  const builds = listBuilds(ctx.paths);
  const name = ctx.args[0] ?? (builds.length === 1 ? builds[0]! : undefined);
  if (!name || ctx.args.length > 1 || !builds.includes(name)) throw new UserError(`${name ? `no build named "${name}"` : "say which build"} (builds: ${builds.join(", ") || "none"})`);
  const o = previewOptions(ctx.paths, requireTopic(name, ctx.paths));
  try {
    if (o.vercelToken) out("Sending what the team published last to Vercel, which builds it. That takes a minute or two.");
    await makePreview(o);
    let p = await waitForPreview(o);
    if (ctx.flags.public && p.open === false) {
      await openToAnyone(o);
      p = await readPreview(o);
    }
    if (p.state === "building") return out(`Vercel is still building it. Look again with: everloop preview ${name}`);
    if (p.state !== "ready") throw new UserError(`Vercel could not build it: ${p.problem}${p.details ? `\n  The whole log: ${p.details}` : ""}`);
    out(`${mark.ok()} ${p.url}`);
    if (p.open !== null) out(c.dim(p.open ? "  Anyone who has the link can open it." : `  Only you can open it, signed in to the Vercel account of your key. To let anyone with the link open it: everloop preview ${name} --public`));
  } catch (e) {
    throw e instanceof PreviewError ? new UserError(e.message) : e;
  }
}

function printBuilds(ctx: Ctx): void {
  const rows = listBuilds(ctx.paths).map((name) => {
    try {
      const p = loadProject(ctx.paths, name);
      return [name, p.floor.name, p.config.title, { left: "left to the team", needed: "needs your yes", given: "approved" }[approvalOf(p)], codePlace(p.config).replace("https://github.com/", "")];
    } catch (e) {
      return [name, "", c.red((e as Error).message), "", ""];
    }
  });
  if (!rows.length) return out('No builds yet. Start one with: everloop build new [name] --goal "what to build and for whom"');
  table(["BUILD", "FLOOR", "TITLE", "PLAN", "CODE"], rows, { maxWidth: [30, 20, 60, 16, 80] });
}

async function newBuild(ctx: Ctx, given?: string): Promise<void> {
  const goal = textFlag(ctx, "goal");
  if (!goal) throw new UserError(BUILD_USAGE);
  const made = nameFor(ctx.paths, goal, textFlag(ctx, "title"));
  const name = given ?? made.name;
  const files = textFlag(ctx, "files");
  const voice = textFlag(ctx, "voice");
  const { dir, findings } = createBuild(ctx.paths, {
    name,
    goal,
    floor: textFlag(ctx, "floor"),
    title: textFlag(ctx, "title") ?? (given ? undefined : made.title),
    mustHave: textFlag(ctx, "must"),
    style: textFlag(ctx, "style"),
    files: files && pathFromInput(files),
    repository: textFlag(ctx, "repo"),
    speaks: voice === undefined ? undefined : await speaksCalled(ctx.paths, voice),
    askFirst: Boolean(ctx.flags["ask-first"]),
  });
  out(`${mark.ok()} created ${dir}`);
  for (const f of findings) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.message}`);
  out("Next:");
  const { config } = requireTopic(name, ctx.paths);
  const first = firstOf(config);
  out(`  everloop run ${name} --cap ${ctx.flags["ask-first"] ? `${FIRST_USD[first]}${first === "ideas" || (first === "looks" && mediaOffers(config).length) ? " --media-cap 3" : ""}${c.dim(`  the team ${{ ideas: "draws four ideas", screens: "makes three first screens", looks: "draws four looks", plan: "plans" }[first]}, then waits for your yes (billed)`)}` : `20${c.dim("  the team works from start to finish (billed)")}`}`);
}

/** Who is meant by a name, such as "Kore", or "clips" for no narrator. */
async function speaksCalled(paths: Paths, text: string): Promise<Speaks> {
  if (text.toLowerCase() === "clips") return "clips";
  const { voices, problem } = await listVoices({ paths });
  const found = voices.filter((v) => [v.name, v.id, voiceKey(v)].some((x) => x.toLowerCase() === text.toLowerCase()));
  if (found.length === 1) return { service: found[0]!.service, id: found[0]!.id, name: found[0]!.name };
  if (found.length) throw new UserError(`several voices are called ${text}. Say which: ${found.map(voiceKey).join(", ")}`);
  throw new UserError(problem ?? (voices.length ? `there is no voice called ${text} (see: everloop media voices)` : "no voice is there yet. Connect a service first (run: everloop media)"));
}

async function speaksOf(ctx: Ctx, name: string, wanted: string | undefined): Promise<void> {
  if (!isBuild(ctx.paths, name)) throw new UserError(`no build named "${name}" (builds: ${listBuilds(ctx.paths).join(", ") || "none"})`);
  const project = requireTopic(name, ctx.paths);
  if (wanted === undefined) return out(project.config.build?.speaks ? speaksText(project.config.build.speaks) : "Nothing is chosen. The team decides.");
  const speaks = await speaksCalled(ctx.paths, wanted);
  changeSpeaks(ctx.paths, project, speaks);
  out(`${mark.ok()} ${speaksText(speaks)}. That counts from the next time the team starts.`);
}

// ---------------------------------------------------------------------------
// The owner's rules

export async function cmdRules(ctx: Ctx): Promise<void> {
  const [role, ...rest] = ctx.args;
  const { add, remove } = ctx.flags;
  if (rest.length || (role && !(ROLES as readonly string[]).includes(role)) || (!role && (add || remove))) {
    throw new UserError(`usage: everloop rules [${ROLES.join("|")}] [--add "TEXT"] [--remove NUMBER]`);
  }
  if (add !== undefined) {
    addRule(ctx.paths, role as Role, textFlag(ctx, "add") ?? "");
    out(`${mark.ok()} added for ${ROLE_PLURAL[role as Role]}`);
  } else if (remove !== undefined) {
    out(`${mark.ok()} removed: ${removeRule(ctx.paths, role as Role, Number(remove) - 1)}`);
  } else {
    for (const r of role ? [role as Role] : ROLES) {
      const rules = listRules(ctx.paths, r);
      heading(`Rules for ${ROLE_PLURAL[r]}`);
      rules.forEach((text, i) => out(`${String(i + 1).padStart(3)}. ${text}`));
      out(rules.length ? c.dim(`Edit them in ${rulesFile(ctx.paths, r)}`) : c.dim("  none of your own yet"));
      out();
    }
    return;
  }
  out(c.dim("Every team gets it with its next update, which is free and offered before its next session."));
}

// ---------------------------------------------------------------------------
// Floors, their teams and the limits of the building

const dollars = (usd: number) => (Number.isInteger(usd) ? `$${usd}` : money(usd));

function clockedIn({ atWork, floor }: FloorStatus): string {
  if (floor.closed) return c.dim("closed");
  return atWork.length ? c.yellow(`clocked in: ${atWork.map((s) => s.topic).join(", ")}`) : c.dim("clocked out");
}

export async function cmdFloors(ctx: Ctx): Promise<void> {
  if (ctx.args.length) throw new UserError("usage: everloop floors (one floor: everloop floor <id>)");
  const b = buildingStatus(ctx.paths, await listLabSessions(client(), ctx.paths));
  const { limits } = b;
  const busy = b.floors.filter((f) => f.atWork.length).length;
  heading(busy ? `${busy} of ${b.floors.filter((f) => !f.floor.closed).length} floors at work` : "Everybody has clocked out");
  kv([
    ["today", `${money(b.todayUsd)} of ${dollars(limits.dailyUsd)}`],
    ["this month", `${money(b.monthUsd)} of ${dollars(limits.monthlyUsd)}`],
    ...(b.runningUsd ? ([["set aside", `${money(b.runningUsd)} that sessions at work may still spend`]] as Array<[string, string]>) : []),
    ["left for new work", `${money(b.leftTodayUsd)} today, ${money(b.leftMonthUsd)} this month`],
  ]);
  out();
  table(
    ["FLOOR", "NAME", "NOW", "TODAY", "THIS MONTH", "TEAM"],
    b.floors.map((f) => {
      const people = 1 + Object.values(f.floor.agents).reduce((sum, a) => sum + a.count, 0);
      return [f.floor.id, f.floor.name, clockedIn(f), money(f.spend.todayUsd), money(f.spend.monthUsd), `${people} ${people === 1 ? "agent" : "agents"}`];
    }),
  );
  out();
  out(c.dim("One floor, with its team and models: everloop floor <id>"));
}

export const FLOOR_USAGE = [
  "everloop floor <id>",
  `everloop floor new "NAME" [--team ${Object.keys(TEAMS).join("|")}]`,
  'everloop floor set <id> [--name "NAME"] [--cap USD|none] [--about "WHAT EVERYBODY THERE MUST KNOW"]',
  "everloop floor turn <id> software|games|production|custom [--keep AGENTS]",
  "everloop floor close <id>",
  "everloop floor open <id>",
  `everloop floor hire <id> ${AGENT_TYPES.map((t) => t.id).join("|")} [--model MODEL] [--effort LEVEL] [--count N]`,
  `everloop floor hire <id> "NAME" --job "WHAT IT DOES" [--can ${ABILITIES.join(",")}] [--model MODEL] [--effort LEVEL] [--count N] [--skills LIST]`,
  'everloop floor change <id> <agent> [--model MODEL] [--effort LEVEL] [--count N] [--name "NAME"] [--job "TEXT"] [--can LIST] [--skills LIST|none] [--media LIST|none]',
  "everloop floor dismiss <id> <agent>",
];

function agentFlags(ctx: Ctx): AgentChanges {
  const model = textFlag(ctx, "model");
  const id = model ? findModel(model) : undefined;
  if (id === null) throw new UserError(`there is no model "${model}" (see: everloop models)`);
  const effort = textFlag(ctx, "effort");
  if (effort && !(EFFORT_LEVELS as readonly string[]).includes(effort)) throw new UserError(`--effort is one of ${EFFORT_LEVELS.join(", ")}`);
  const can = textFlag(ctx, "can")?.split(/[\s,]+/).filter((x) => x && x !== "none");
  const odd = can?.find((x) => !(ABILITIES as readonly string[]).includes(x));
  if (odd) throw new UserError(`--can takes ${ABILITIES.join(", ")}, separated by commas, or none; not "${odd}"`);
  const count = textFlag(ctx, "count");
  const skills = textFlag(ctx, "skills")?.split(/[\s,]+/).filter((x) => x && x !== "none");
  const offers = textFlag(ctx, "media")?.split(/[\s,]+/).filter((x) => x && x !== "none");
  const unknown = offers?.find((x) => !(OFFER_IDS as string[]).includes(x));
  if (unknown) throw new UserError(`--media takes ${OFFER_IDS.join(", ")}, separated by commas, or none; not "${unknown}"`);
  const changes: AgentChanges = {
    media: offers && (Object.fromEntries(offers.map((x) => [offerOf(x as OfferId).kind, x])) as MediaChoice),
    name: textFlag(ctx, "name"),
    job: textFlag(ctx, "job"),
    model: id as AgentSettings["model"] | undefined,
    effort: effort as AgentSettings["effort"] | undefined,
    can: can as Ability[] | undefined,
    count: count === undefined ? undefined : Number(count),
    skills,
  };
  return Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
}

function printFloor(p: Paths, f: Floor): void {
  heading(`${f.name}${f.closed ? c.yellow(" (closed)") : ""}`);
  kv([
    ["team for", TEAMS[kindOf(f)].title],
    ["works on", WORK_TEXT[f.work]],
    ["one session", f.budget.session_usd ? `up to ${dollars(f.budget.session_usd)}` : "the limit of the building"],
    ...(f.house_rules ? ([["everybody knows", f.house_rules.replace(/\s+/g, " ")]] as Array<[string, string]>) : []),
  ]);
  out();
  const price = (model: string) => `${dollars(MODEL_PRICES[model]!.inputPerMTok)} / ${dollars(MODEL_PRICES[model]!.outputPerMTok)}`;
  table(
    ["AGENT", "NAME", "COUNT", "MODEL", "THINKING", "READ / WRITE", "WHAT"],
    [
      ["manager", "Manager", 1, modelTitle(f.manager.model), f.manager.effort, price(f.manager.model), "leads the team"],
      ...Object.entries(f.agents).map(([id, a]) => [id, a.name, a.count, modelTitle(a.model), a.effort, price(a.model), a.job ?? `ready-made ${a.like}`]),
    ],
    { maxWidth: [16, 20, 5, 12, 8, 14, 60] },
  );
  for (const a of [{ name: "Manager", ...f.manager }, ...Object.values(f.agents)]) if (a.skills?.length) out(`  Skills of ${a.name}: ${a.skills.join(", ")}`);
  for (const a of Object.values(f.agents)) {
    const media = (servicesOn(p).length ? mediaFor(a, f.work) : a.media) ?? {};
    const made = KINDS.filter((k) => media[k]).map((k) => `${KIND_TEXT[k].title.toLowerCase()} with ${media[k]}`);
    if (made.length) out(`  ${a.name} makes ${made.join(", ")}`);
  }
  out(c.dim("  Prices are for a million tokens, about 750,000 words. All models: everloop models"));
}

export async function cmdFloor(ctx: Ctx): Promise<void> {
  const [sub, id, agent, ...rest] = ctx.args;
  const wants = (n: number) => {
    if (!id || (n > 1 && !agent) || (n === 1 && agent) || rest.length) throw new UserError(`usage: ${FLOOR_USAGE.find((u) => u.startsWith(`everloop floor ${sub}`))}`);
  };
  const p = ctx.paths;
  const later = () => out(c.dim("It counts from the next session on."));
  const unused = (a: Pick<AgentSettings, "name" | "like" | "can" | "skills">) => {
    const idle = (a.skills ?? []).filter((s) => readSkill(p, s)?.programs);
    if (idle.length && !runsPrograms(a)) out(`${mark.warn()} ${idle.join(", ")} ${idle.length > 1 ? "bring" : "brings"} programs, and ${a.name} cannot run any`);
  };
  switch (sub) {
    case undefined:
      throw new UserError(`usage:\n  ${FLOOR_USAGE.join("\n  ")}`);
    case "new": {
      wants(1);
      const kind = textFlag(ctx, "team") ?? "custom";
      if (!Object.hasOwn(TEAMS, kind)) throw new UserError(`--team is one of ${Object.keys(TEAMS).join(", ")}`);
      const f = addFloor(p, id!, kind as TeamKind);
      out(`${mark.ok()} added the floor ${c.bold(f.name)} (${f.id}). It costs nothing until you give it work`);
      out();
      printFloor(p, f);
      out();
      out("Next:");
      out(`  everloop floor hire ${f.id} developer${c.dim("   adds an agent")}`);
      return out(`  everloop build new <name> --floor ${f.id} --goal "..."${c.dim("   gives it work")}`);
    }
    case "set": {
      wants(1);
      changeFloor(p, id!, { name: textFlag(ctx, "name"), sessionUsd: textFlag(ctx, "cap") === "none" ? null : usdFlag(ctx, "cap"), houseRules: textFlag(ctx, "about") });
      out(`${mark.ok()} saved`);
      return printFloor(p, readFloor(p, id!));
    }
    case "turn": {
      wants(2);
      const keep = textFlag(ctx, "keep")?.split(/[\s,]+/).filter(Boolean) ?? [];
      const team = readFloor(p, id!).agents;
      const unknown = keep.find((x) => !team[x]);
      if (unknown) throw new UserError(`there is no agent "${unknown}" on this floor (agents: ${Object.keys(team).join(", ") || "none"})`);
      if (!Object.hasOwn(TEAMS, agent!)) throw new UserError(`usage: ${FLOOR_USAGE.find((u) => u.startsWith("everloop floor turn"))}`);
      const { floor } = changeKindSafely(p, id!, agent as TeamKind, { keep }, await listLabSessions(client(), p));
      const names = (list: string[]) => list.join(", ");
      const [left, came] = [Object.keys(team).filter((x) => !floor.agents[x]), Object.keys(floor.agents).filter((x) => !team[x])];
      out(`${mark.ok()} ${floor.name} is a ${TEAMS[agent as TeamKind].title} floor now`);
      if (left.length) out(`  left:   ${names(left.map((x) => team[x]!.name))}`);
      if (came.length) out(`  joined: ${names(came.map((x) => floor.agents[x]!.name))}`);
      return later();
    }
    case "close": {
      wants(1);
      const { name } = readFloor(p, id!);
      const how = closeFloorSafely(p, id!, await listLabSessions(client(), p));
      return out(`${mark.ok()} ${how === "removed" ? `removed ${name}; it never had any work` : `closed ${name}. Its work and notes are kept, and it can be opened again: everloop floor open ${id}`}`);
    }
    case "open":
      wants(1);
      return out(`${mark.ok()} ${openFloor(p, id!).name} is open`);
    case "hire": {
      wants(2);
      const { name: _, ...flags } = agentFlags(ctx);
      const type = AGENT_TYPES.find((t) => t.id === agent);
      if (type && flags.job) throw new UserError(`a ${type.name} has a job already. Change it afterwards: everloop floor change ${id} ${type.id} --job "TEXT"`);
      if (!type && !flags.job) throw new UserError(`say what it does with --job, or add one of these: ${AGENT_TYPES.map((t) => t.id).join(", ")}`);
      const { floor, id: added } = type ? hireType(p, id!, type.id, flags) : addAgent(p, id!, { model: "claude-sonnet-5-6", effort: "medium", ...flags, name: agent! });
      const who = floor.agents[added]!;
      out(`${mark.ok()} ${who.name} works on ${floor.name} now`);
      unused(who);
      return later();
    }
    case "change": {
      wants(2);
      const changed = changeAgent(p, id!, agent!, agentFlags(ctx)).agents[agent!];
      out(`${mark.ok()} saved`);
      if (changed) unused(changed);
      return later();
    }
    case "dismiss": {
      wants(2);
      removeAgent(p, id!, agent!);
      out(`${mark.ok()} ${agent} left. What it did is kept`);
      return later();
    }
    default:
      if (id) throw new UserError(`usage:\n  ${FLOOR_USAGE.join("\n  ")}`);
      return printFloor(p, readFloor(p, sub));
  }
}

export async function cmdSkills(ctx: Ctx): Promise<void> {
  if (ctx.args.length) throw new UserError("usage: everloop skills");
  const all = listSkills(ctx.paths);
  for (const [group, title] of Object.entries(SKILL_GROUPS)) {
    const skills = all.filter((s) => s.group === group);
    if (!skills.length) continue;
    heading(title);
    for (const s of skills) {
      const who = whoHas(ctx.paths, s.id).map((w) => `${w.names.join(", ")} (${w.floor})`);
      out(`  ${c.bold(s.id)}  ${s.problem ? c.yellow(`cannot be used: ${s.problem}`) : s.what}`);
      out(c.dim(`    ${[s.source && `by ${s.source.by}, ${s.source.url}`, who.length ? `on for ${who.join("; ")}` : ""].filter(Boolean).join(". ")}`));
    }
    out();
  }
  if (!all.length) return out(`There are no skills in ${ctx.paths.skills}`);
  out("Turn skills on for an agent, naming all it should have:");
  out(`  everloop floor change <floor> <agent> --skills ${all[0]!.id}`);
}

export async function cmdModels(_ctx: Ctx): Promise<void> {
  table(
    ["MODEL", "READING", "WRITING"],
    Object.keys(MODEL_NOTES).map((id) => [modelTitle(id), dollars(MODEL_PRICES[id]!.inputPerMTok), dollars(MODEL_PRICES[id]!.outputPerMTok)]),
  );
  out();
  for (const [id, about] of Object.entries(MODEL_NOTES)) out(`${c.bold(modelTitle(id))}  ${about}`);
  out();
  out(c.dim("Prices are for a million tokens, about 750,000 words. What an agent has read before costs a tenth or less."));
  out(c.dim("Thinking is writing, so a higher thinking level costs more with every model."));
}

export async function cmdLimits(ctx: Ctx): Promise<void> {
  const amounts = { sessionUsd: usdFlag(ctx, "session"), dailyUsd: usdFlag(ctx, "daily"), monthlyUsd: usdFlag(ctx, "monthly") };
  if (ctx.args.length) throw new UserError("usage: everloop limits [--session USD] [--daily USD] [--monthly USD] [--yes]");
  const before = readLimits(ctx.paths);
  const higher = (["sessionUsd", "dailyUsd", "monthlyUsd"] as const).filter((k) => (amounts[k] ?? 0) > before[k]);
  if (higher.length && !ctx.flags.yes && !(await confirm(`Allow all floors together up to ${dollars(amounts.dailyUsd ?? before.dailyUsd)} a day and ${dollars(amounts.monthlyUsd ?? before.monthlyUsd)} a month?`))) throw new UserError("cancelled; nothing changed");
  const l = Object.values(amounts).some((v) => v !== undefined) ? changeLimits(ctx.paths, amounts) : before;
  heading("Spending limits, for all floors together");
  kv([
    ["a day", dollars(l.dailyUsd)],
    ["a month", dollars(l.monthlyUsd)],
    ["one session", `${dollars(l.sessionUsd)} at most. You choose the amount when you start one`],
  ]);
  out(c.dim("  The limit you set in the Claude Console is separate, and stops everything when it is reached."));
}

// ---------------------------------------------------------------------------
// GPU time from the owner's Google plan

export const GPU_USAGE = `gpu | gpu connect [KEY.json] | gpu plan ${PLAN_IDS.join("|")} [--units N] [--limit N] | gpu floors [ID ...] | gpu try [--yes] | gpu stop | gpu disconnect [--yes]`;

function numberFlag(ctx: Ctx, name: "units" | "limit"): number | undefined {
  const raw = textFlag(ctx, name);
  if (raw !== undefined && !Number.isFinite(Number(raw))) throw new UserError(`--${name} needs a number, got "${raw}"`);
  return raw === undefined ? undefined : Number(raw);
}

export async function cmdGpu(ctx: Ctx): Promise<void> {
  const { paths } = ctx;
  const [sub, ...rest] = ctx.args;
  const all = async (): Promise<WatchOptions> => ({ client: client(), paths, sessions: await listLabSessions(client(), paths), timeZone: readLimits(paths).timeZone });
  if (sub === "connect" && rest.length <= 1) {
    if (rest[0]) saveKey(paths, readFileSync(pathFromInput(rest[0]), "utf8"));
    return connectGoogle(ctx);
  }
  if (sub === "plan" && rest.length === 1) {
    const plan = rest[0] as PlanId;
    if (!PLAN_IDS.includes(plan)) throw new UserError(`there is no plan "${plan}" (plans: ${PLAN_IDS.join(", ")})`);
    const units = numberFlag(ctx, "units") ?? PLANS[plan].units;
    if (units === null) throw new UserError("say how many units you have a month, with --units N");
    await choosePlan({ client: client(), paths }, { plan, units, limit: numberFlag(ctx, "limit") ?? units });
    return printGpu(paths);
  }
  if (sub === "floors") {
    for (const id of rest) readFloor(paths, id);
    chooseFloors(paths, rest);
    return printGpu(paths);
  }
  if (rest.length) throw new UserError(`usage: everloop ${GPU_USAGE}`);
  switch (sub) {
    case undefined:
      if (stepOf(readConnection(paths)) === "ready") await watchMachines(await all());
      return printGpu(paths);
    case "try": {
      if (!ctx.flags.yes && !(await confirm("Start a small machine at Google for about two minutes? It uses less than one unit of your plan."))) throw new UserError("cancelled; nothing was started");
      out("Asking Google for a machine. That takes a minute or two.");
      const r = await tryOut(await all());
      return out(`${mark.ok()} It works: ${r.card} with ${r.memoryGb} GB, after ${duration(r.seconds)}. The machine is stopped again.`);
    }
    case "stop": {
      const n = await stopAll({ paths });
      return out(n ? `${mark.ok()} stopped ${n} ${n === 1 ? "machine" : "machines"}` : "No machine of the team is running.");
    }
    case "disconnect":
      if (!ctx.flags.yes && !(await confirm("Disconnect Google? The team can use no graphics cards then."))) throw new UserError("cancelled; nothing changed");
      const gone = await disconnect({ client: client(), paths });
      return out(`${mark.ok()} disconnected. ${gone ? "Google and Anthropic have forgotten the sign-in. The key itself is still at Google; you can delete it there." : "Anthropic has forgotten the sign-in. Google still has it, because YouTube would end with it."}`);
    default:
      throw new UserError(`usage: everloop ${GPU_USAGE}`);
  }
}

/** Go on with connecting, as far as it goes without the owner. */
async function connectGoogle({ paths }: Ctx): Promise<void> {
  const o = { client: client(), paths };
  const step = () => stepOf(readConnection(paths));
  if (step() === "key") {
    heading("Get a key from Google");
    out(`  Open ${KEY_PAGE}`);
    KEY_STEPS.forEach((text, i) => out(`  ${i + 1}. ${text}`));
    out("Then: everloop gpu connect <the file>");
    return;
  }
  if (step() === "sign-in") {
    const way = await startSignIn(o);
    out("Sign in on Google's page, which opens in your browser. If it does not, open this:");
    out(`  ${way.url}`);
    openPath(way.url);
    await way.done;
    out(`${mark.ok()} signed in`);
  }
  if (step() === "colab") {
    try {
      await readPlan(o);
    } catch (e) {
      if (!(e instanceof GoogleError) || e.problem !== "off") throw e;
      out(`One switch is left at Google. Open this page, make sure it says ${COLAB_API}, and choose Enable:`);
      out(`  ${colabPage(ownKey(readConnection(paths))!.project)}`);
      out("Then: everloop gpu connect");
      return;
    }
  }
  if (step() === "ready") return printGpu(paths);
  const { tier } = readConnection(paths);
  const { likely, others } = plansFor(tier);
  heading("Which plan do you have?");
  out(tier ? `  Google says: ${TIER_TEXT[tier]}. It does not name the exact plan.` : "  Google does not say.");
  table(["PLAN", "", "UNITS A MONTH"], [...likely, ...others].map((id) => [id, PLANS[id].title, PLANS[id].units ?? "you say how many"]));
  out(`Then: everloop gpu plan ${likely[0] ?? "ai-pro"} --limit 100${c.dim("   what the team may use of it in a month")}`);
}

function printGpu(paths: Paths): void {
  const g = readConnection(paths);
  const step = stepOf(g);
  heading("GPU time from your Google plan");
  if (step !== "ready") {
    out(g.ended ? "  Google has ended the sign-in. Sign in again: everloop gpu connect" : "  Not connected. Google's AI plans and Colab plans include time on graphics cards. To use it: everloop gpu connect");
    return;
  }
  const { used, limit, left } = allowance(paths, readLimits(paths).timeZone);
  const running = runningNow(paths);
  kv([
    ["plan", `${planTitle(g)}, ${unitsText(g.units!)} units a month`],
    ["the team", `used about ${unitsText(used)} of ${unitsText(limit)} units this month`],
    ["left for it", cardsOf(g.cards).map((id) => `${hoursText(hoursOn(id, left))} on ${CARDS[id]!.title}`).join(", or ") || "Google offers no graphics cards right now"],
    ["floors", g.floors.join(", ") || "none"],
    ["running now", running.map((m) => `${m.card} (${m.id})`).join(", ") || "nothing"],
  ]);
  out(c.dim("  Counted from how long machines ran. Colab shows the exact balance under Settings, Subscription."));
}

// ---------------------------------------------------------------------------
// Clips, pictures and music

export const MEDIA_USAGE = "media | media connect | media limit USD | media agents [FLOOR/AGENT ...|none] | media voices [connect|disconnect] | media try [--yes] | media disconnect [--yes]";

export async function cmdMedia(ctx: Ctx): Promise<void> {
  const { paths } = ctx;
  const [sub, ...rest] = ctx.args;
  const google = SERVICE_TEXT.google;
  const known = async () => ({ client: client(), paths, sessions: await listLabSessions(client(), paths), timeZone: readLimits(paths).timeZone });
  if (sub === "agents") {
    const all = mediaPeople(paths);
    const wrong = rest.find((x) => x !== "none" && !all.some((y) => x === `${y.floor}/${y.agent}`));
    if (wrong) throw new UserError(`there is no "${wrong}" that could use it. These can, because they run programs: ${all.map((x) => `${x.floor}/${x.agent}`).join(", ") || "nobody"}`);
    if (rest.length) chooseMediaPeople(paths, all.filter((x) => rest.includes(`${x.floor}/${x.agent}`)));
    table(["AGENT", "NAME", "USES IT"], mediaPeople(paths).map((x) => [`${x.floor}/${x.agent}`, x.name, x.on ? "yes" : "no"]));
    return out(c.dim("Choose them, naming everybody who should have it: everloop media agents <floor>/<agent>"));
  }
  if (sub === "limit" && rest.length === 1) {
    const usd = Number(rest[0]!.replace(/^\$/, ""));
    const now = readMedia(paths).google?.limit;
    if (now && usd > now && !ctx.flags.yes && !(await confirm(`Allow up to ${money(usd)} a month at ${google.title}, instead of ${money(now)}?`))) throw new UserError("cancelled; nothing changed");
    limitMedia(paths, usd);
    out(`${mark.ok()} EverLoop stops at ${money(usd)} a month`);
    out(`  The real lock is at ${google.title}. Set the same amount there, under "Monthly spend cap": ${google.capPage}`);
    return mediaStep(readMedia(paths)) === "ready" ? undefined : out("Then: everloop media connect");
  }
  if (sub === "voices" && rest.length <= 1) return mediaVoices(ctx, rest[0]);
  if (rest.length) throw new UserError(`usage: everloop ${MEDIA_USAGE}`);
  switch (sub) {
    case undefined:
      if (mediaStep(readMedia(paths)) === "ready") await readMediaUse(await known());
      return printMedia(paths, mediaStep(readMedia(paths)) === "ready" ? await listLabSessions(client(), paths) : []);
    case "connect": {
      if (mediaStep(readMedia(paths)) === "key") {
        heading(`Get a key from ${google.keyPageTitle}`);
        out(`  Open ${google.keyPage}`);
        google.keySteps.forEach((text, i) => out(`  ${i + 1}. ${text}`));
        const key = await askSecret("The key (it is not shown):");
        if (!key) return;
        await useMediaKey({ client: client(), paths }, key);
        out(`${mark.ok()} ${google.title} accepts the key`);
      }
      if (mediaStep(readMedia(paths)) === "limit") return out("Then say how much the team may spend there in a month: everloop media limit 25");
      const first = mediaStep(readMedia(paths)) !== "ready";
      await connectMedia({ client: client(), paths });
      const all = mediaPeople(paths);
      if (first) chooseMediaPeople(paths, firstMediaPeople(all));
      out(`${mark.ok()} connected`);
      return printMedia(paths, await listLabSessions(client(), paths));
    }
    case "try": {
      if (!ctx.flags.yes && !(await confirm(`Let ${google.title} make a small picture? It costs about ${priceText(TRY_USD)}.`))) throw new UserError("cancelled; nothing was made");
      out("Making the picture. That takes up to a minute.");
      return out(`${mark.ok()} It works. The picture is in ${await tryMedia(await known())}`);
    }
    case "disconnect":
      if (!ctx.flags.yes && !(await confirm(`Disconnect ${google.title}? The team can make no clips, pictures and music with it then.`))) throw new UserError("cancelled; nothing changed");
      await disconnectMedia({ client: client(), paths });
      return out(`${mark.ok()} disconnected. The key is forgotten here and at Anthropic; you can delete it at ${google.title} too.`);
    default:
      throw new UserError(`usage: everloop ${MEDIA_USAGE}`);
  }
}

/** The voices for a narrator, and those of ElevenLabs among them. */
async function mediaVoices(ctx: Ctx, what: string | undefined): Promise<void> {
  const { paths } = ctx;
  if (what === "connect") {
    heading(`Get a key from ${ELEVENLABS.title}`);
    out(`  Open ${ELEVENLABS.keyPage}`);
    ELEVENLABS.keySteps.forEach((text, i) => out(`  ${i + 1}. ${text}`));
    const key = await askSecret("The key (it is not shown):");
    if (!key) return;
    await connectVoices({ client: client(), paths }, key);
    return out(`${mark.ok()} Your team can use the voices of your ${ELEVENLABS.title} account`);
  }
  if (what === "disconnect") {
    if (!voicesOn(paths).includes("elevenlabs")) return out(`${ELEVENLABS.title} is not connected for your team.`);
    if (!ctx.flags.yes && !(await confirm(`Take the voices of ${ELEVENLABS.title} away from your team?`))) throw new UserError("cancelled; nothing changed");
    await disconnectVoices({ client: client(), paths });
    return out(`${mark.ok()} disconnected. The key is forgotten here and at Anthropic; you can delete it at ${ELEVENLABS.title} too.`);
  }
  if (what) throw new UserError(`usage: everloop ${MEDIA_USAGE}`);
  const { voices, problem } = await listVoices({ paths });
  if (problem) out(`${mark.warn()} ${problem}`);
  if (!voices.length) return out("No voices yet. They come with the service for clips and pictures: everloop media connect");
  table(["VOICE", "HOW IT SOUNDS", "FROM"], voices.map((v) => [v.name, v.about, SPEECH[v.service].title]));
  out(c.dim("Choose one for a video: everloop build voice <name> <voice>"));
  if (!voicesOn(paths).includes("elevenlabs")) out(c.dim(`With an account at ${ELEVENLABS.title}, its voices can be here too: everloop media voices connect`));
}

function printMedia(paths: Paths, sessions: SessionSpend[]): void {
  heading("AI clips, pictures and music");
  if (mediaStep(readMedia(paths)) !== "ready") return out(`  Not connected. ${SERVICE_TEXT.google.title} can make them from your credits there: everloop media connect`);
  const { used, reserved, limit, byKind, letters } = mediaUse(paths, sessions, readLimits(paths).timeZone);
  kv([
    ["this month", `${money(used)} of ${money(limit)}${reserved ? `, and sessions may still use ${money(reserved)}` : ""}`],
    ["for", [...KINDS.map((k) => `${KIND_TEXT[k].title.toLowerCase()} ${money(byKind[k].usd)}`), `voices ${money(byKind.voice.usd)}`].join(", ")],
    ...(letters || voicesOn(paths).includes("elevenlabs") ? [["read at ElevenLabs", `${letters.toLocaleString("en-US")} letters`] as [string, string]] : []),
    ["who uses it", mediaPeople(paths).filter((x) => x.on).map((x) => `${x.name} (${x.floor}/${x.agent})`).join(", ") || "nobody"],
  ]);
  out();
  table(["MODEL", "", "PRICE"], OFFER_IDS.map((id) => [id, `${offerOf(id).title}, ${offerOf(id).detail}`, `$${offerOf(id).usd} ${KIND_TEXT[offerOf(id).kind].one}`]));
  out(c.dim("  EverLoop's own count. What really stops it is the monthly spend cap that you set at Google."));
}

/** What each group of agents is called on the command line, and what is said about it. */
const AGENT_GROUPS = {
  "left-over": { group: "leftOver", title: "Left over", about: "Copies of your team from before. Nobody needs them any more." },
  elsewhere: { group: "elsewhere", title: "From somewhere else", about: "Made by EverLoop on another computer or website with this account, or in a building that is gone." },
} as const;

export async function cmdAgents(ctx: Ctx): Promise<void> {
  const remove = textFlag(ctx, "remove");
  if (remove !== undefined && !Object.hasOwn(AGENT_GROUPS, remove)) throw new UserError("usage: everloop agents [--remove left-over|elsewhere] [--yes]");
  const sessions = await listLabSessions(client(), ctx.paths, 31);
  const teams = await accountTeams(client(), ctx.paths, sessions);
  if (remove) {
    const { group } = AGENT_GROUPS[remove as keyof typeof AGENT_GROUPS];
    const n = countAgents(removable(teams[group]));
    if (!n) return out("There is nothing to remove.");
    if (!ctx.flags.yes && !(await confirm(`Remove ${n} agent${n === 1 ? "" : "s"}? Anthropic cannot bring them back. Your team, your jobs and their results stay.`))) throw new UserError("cancelled; nothing changed");
    const gone = await removeTeams(client(), ctx.paths, group, sessions);
    return out(`${mark.ok()} removed ${gone} agent${gone === 1 ? "" : "s"}`);
  }
  const rows = (list: AccountTeam[]) => list.map((t) => [t.title, t.agents.map((a) => a.name).join(", "), t.busy ?? ""]);
  if (!Object.values(teams).some((t) => t.length)) return out("There are no agents in your account yet. The first session makes the team.");
  heading("In use");
  if (teams.inUse.length) table(["TEAM", "AGENTS", ""], rows(teams.inUse));
  else out("None yet. The next session makes the team.");
  for (const [name, { group, title, about }] of Object.entries(AGENT_GROUPS)) {
    if (!teams[group].length) continue;
    out();
    heading(title);
    out(c.dim(about));
    table(["TEAM", "AGENTS", ""], rows(teams[group]));
    if (removable(teams[group]).length) out(`To remove them: everloop agents --remove ${name}`);
  }
  out();
  out(c.dim("Agents cost nothing while they rest."));
}

export async function cmdPrompt(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const id = rest[0] ?? "manager";
  const ids = agentIds(project.config);
  if (!ids.includes(id)) throw new UserError(`the team of ${project.config.name} has no "${id}" (agents: ${ids.join(", ")})`);
  out(renderAgentPrompt(ctx.paths, project, id));
}

export async function cmdProvision(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const dryRun = Boolean(ctx.flags["dry-run"]);
  heading(`${dryRun ? "Plan for" : "Setting up"} ${project.config.name}`);
  printFindings(project);
  await provision({
    client: client(),
    paths: ctx.paths,
    project,
    dryRun,
    onStep: printStep,
  });
  if (!dryRun) out(c.dim("This is free, and happens by itself when a session starts."));
}

function printStep(s: Step): void {
  const action = s.action === "unchanged" ? c.dim(s.action) : c.cyan(s.action);
  out(`  ${s.action === "unchanged" ? mark.info() : mark.ok()} ${s.resource.padEnd(14)} ${action.padEnd(9)} ${s.id ?? ""} ${s.detail ? c.dim(s.detail) : ""}`);
}

export async function cmdRun(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  await runSession(ctx, project, textFlag(ctx, "note"));
}

function usdFlag(ctx: Ctx, name: "cap" | "add" | "monthly" | "session" | "daily" | "media-cap"): number | undefined {
  const raw = textFlag(ctx, name);
  if (raw === undefined) return undefined;
  const usd = Number(raw.replace(/^\$/, ""));
  if (!Number.isFinite(usd)) throw new UserError(`--${name} needs an amount in dollars, got "${raw}"`);
  return usd;
}

export async function cmdContinue(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const name = project.config.name;
  const wrapUp = Boolean(ctx.flags["wrap-up"]);
  const addUsd = usdFlag(ctx, "add") ?? (wrapUp ? WRAP_UP_USD : undefined);
  if (addUsd === undefined) {
    throw new UserError(
      `say what the money is for:\n  everloop continue ${name} --wrap-up   review, write up and publish what is there (up to ${money(WRAP_UP_USD)})\n  everloop continue ${name} --add 10     go on with the work (up to $10 more)`,
    );
  }
  const picked = sessionArg(rest[0]);
  const last = (await listLabSessions(client(), ctx.paths)).find((s) => s.topic === name && (!picked || s.id === picked));
  const changes = last && canContinue(last) ? await changesSince(client(), ctx.paths, project, last.id) : [];
  if (changes.length) {
    out(`${mark.warn()} This session keeps the team it started with. Changed since then, and not used if you continue it:`);
    for (const x of changes) out(`  - ${changeText(x)}`);
    out(c.dim(`  A new session uses them: ${typed(project.config.mode === "build" ? `everloop build continue ${name} --cap 5` : `everloop run ${name}`)}`));
    if (!ctx.flags.yes && !(await confirm("Continue it without them?"))) throw new UserError("nothing was started. To continue without these changes, add --yes");
  }
  let r;
  try {
    r = await continueSession({ client: client(), paths: ctx.paths, project, sessionId: picked, addUsd, mediaUsd: usdFlag(ctx, "media-cap"), wrapUp, note: textFlag(ctx, "note"), ignoreDaily: Boolean(ctx.flags["ignore-daily"]) });
  } catch (e) {
    if (e instanceof StartError) throw new UserError(e.message);
    throw e;
  }
  out(`${mark.ok()} continuing ${c.bold(r.sessionId)}: ${money(r.spentUsd)} spent so far, new cap ${money(r.capUsd)}`);
  out(`  ${c.dim(sessionUrl(r.sessionId))}`);
  if (ctx.flags["no-watch"]) return;
  out();
  await followSession(ctx, project, r.sessionId, r.earlierEvents);
}

function sessionArg(sid: string | undefined): string | undefined {
  if (sid && !/^se(sn|ssion)_/.test(sid)) throw new UserError(`"${sid}" is neither a topic nor a session id`);
  return sid;
}

/** The token for publishing. Without one, a session starts only if the owner said so. */
function sessionToken(ctx: Ctx, project: LoadedProject, dryRun: boolean): string | undefined {
  const repo = project.config.results_repository;
  const token = ctx.flags["no-repo"] ? undefined : resultsToken(project);
  if (repo && !token && !ctx.flags["no-repo"]) {
    const problem = `${repo.token_env} is not set, so the team could not publish to ${repo.url}`;
    if (!dryRun) throw new UserError(`${problem}\n  Or pass --no-repo to run without publishing.`);
    out(`${mark.warn()} ${problem}`);
  }
  return token;
}

async function runSession(ctx: Ctx, project: LoadedProject, note: string | undefined): Promise<void> {
  const cfg = project.config;
  const name = cfg.name;
  const dryRun = Boolean(ctx.flags["dry-run"]);
  const token = sessionToken(ctx, project, dryRun);
  let result;
  try {
    result = await startSession({
      client: dryRun && !isSetUp(ctx.paths, project) ? null : client(),
      paths: ctx.paths,
      project,
      dryRun,
      note,
      resultsToken: token,
      capUsd: usdFlag(ctx, "cap"),
      mediaUsd: usdFlag(ctx, "media-cap"),
      ignoreDaily: Boolean(ctx.flags["ignore-daily"]),
      onStep: (s) => s.action !== "unchanged" && printStep(s),
    });
  } catch (e) {
    if (e instanceof StartError) throw new UserError(e.message);
    throw e;
  }
  const pf = result.preflight;
  heading(`${dryRun ? "Dry run" : "Session"} for ${name}`);
  kv([
    ["team", teamText(project)],
    ["session cap", `${money(result.capUsd)} for the whole team`],
    ["left today", result.spendKnown ? `${money(pf.remainingTodayUsd)} of ${money(cfg.budget.daily_usd)}` : c.dim("unknown until the team is created")],
    ["left this month", result.spendKnown ? `${money(pf.remainingMonthUsd)} of ${money(cfg.budget.monthly_usd)}` : c.dim("unknown until the team is created")],
    ...(result.noGpu ? [["GPU", c.yellow(`none: ${result.noGpu}`)] as [string, string]] : []),
    ["budget check", pf.allowed ? c.green("ok") : c.red(pf.reasons.join("; "))],
  ]);
  if (dryRun) {
    out();
    out(JSON.stringify(result.request, null, 2));
    return;
  }
  const sid = result.sessionId!;
  out(`  ${mark.ok()} started ${c.bold(sid)}`);
  out(`  ${c.dim(sessionUrl(sid))}`);
  out(c.dim("  The session runs in Anthropic's cloud until the team is done or the cap is reached. You can close this terminal."));
  if (ctx.flags["no-watch"]) return;
  out();
  await followSession(ctx, project, sid);
}

function teamText(project: LoadedProject): string {
  const cfg = project.config;
  return agentIds(cfg).map((id) => {
    const count = id === "manager" ? 1 : member(cfg, id).count;
    return `${count > 1 ? `${count} × ` : ""}${displayName(cfg, id)} (${modelTitle(modelOf(cfg, id).model)})`;
  }).join(", ");
}

async function followSession(ctx: Ctx, loaded: LoadedProject, sid: string, skip?: ReadonlySet<string>): Promise<void> {
  const project = loaded.config.name;
  const interactive = process.stdin.isTTY && !ctx.flags["no-approve"];
  const ac = new AbortController();
  const onSigint = () => {
    out(c.dim("\nDetached. The session keeps running; re-attach with: everloop watch " + project + " " + sid));
    ac.abort();
  };
  process.once("SIGINT", onSigint);
  try {
    const summary = await watchSession(
      client(),
      sid,
      {
        line: (t) => out(t),
        ...(interactive ? { approve: (call) => confirm(`  Allow ${call.name}: ${call.summary}?`) } : {}),
      },
      { signal: ac.signal, skip, seats: new Seats(project, loaded.config) },
    );
    if (ac.signal.aborted) return;
    out();
    heading("Session finished");
    kv([
      ["stop reason", summary.stopReason],
      ["status", summary.status],
      ["spend", money(summary.listCostUsd)],
      ["active time", duration(summary.activeSeconds)],
      ["tool calls", `${summary.toolCalls} (${summary.toolErrors} errors)`],
    ]);
    const files = await downloadOutputs(client(), ctx.paths, project, sid);
    if (files.length) out(`  ${mark.ok()} downloaded ${files.length} output file(s) to ${join(projectStateDir(ctx.paths, project), "sessions", sid, "outputs")}`);
    if (summary.stopReason === "budget_reached") out(`  ${mark.warn()} the session was cut off at its spending cap; what it saved up to then is kept`);
    const session = (await listLabSessions(client(), ctx.paths)).find((s) => s.id === sid);
    if (session) {
      const brief = await writeBrief(client(), ctx.paths, loaded, session);
      out();
      out(brief.markdown);
      out(c.dim(`Saved to ${brief.file}. Show it again with: everloop brief ${project}`));
    }
    if (project === EXPLORATION_TOPIC) out(c.dim("The ideas it found: everloop ideas"));
  } finally {
    process.off("SIGINT", onSigint);
  }
}

export async function cmdWatch(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const name = project.config.name;
  let sid = sessionArg(rest[0]);
  if (!sid) {
    sid = (await listLabSessions(client(), ctx.paths, 7)).find((s) => s.topic === name)?.id;
    if (!sid) throw new UserError(`no sessions of ${name} in the last 7 days`);
  }
  out(c.dim(sessionUrl(sid)));
  await followSession(ctx, project, sid);
}

/** Build a session's brief from its records and keep a copy next to its downloaded files. */
export async function writeBrief(api: Anthropic, paths: Paths, project: LoadedProject, session: SessionSpend): Promise<{ markdown: string; file: string }> {
  const { name, title, schedule } = project.config;
  const store = readState(paths, name).memory_store_id;
  if (!store) throw new UserError(`the team has no notes on ${name} here`);
  const markdown = typed(
    await buildSessionBrief({
      topic: { name, title },
      planWaiting: project.config.mode === "build" && approvalOf(project) === "needed",
      session,
      story: await readStory(api, session.id, namesFor(name, project.config)),
      memory: new RemoteMemoryBackend(api, store),
      timeZone: schedule.timezone,
    }),
  );
  const dir = join(projectStateDir(paths, name), "sessions", session.id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "brief.md");
  writeFileSync(file, markdown);
  return { markdown, file };
}

export async function cmdBrief(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const name = project.config.name;
  const sid = sessionArg(rest[0]);
  const session = (await listLabSessions(client(), ctx.paths)).find((s) => s.topic === name && (!sid || s.id === sid));
  if (!session) throw new UserError(sid ? `${sid} is not a recent session of ${name}` : `no recent session of ${name}`);
  const brief = await writeBrief(client(), ctx.paths, project, session);
  if (typeof ctx.flags.out === "string") {
    writeFileSync(ctx.flags.out, brief.markdown);
    return out(`${mark.ok()} wrote ${ctx.flags.out}`);
  }
  out(brief.markdown);
  out(c.dim(`Saved to ${brief.file}`));
}

export async function cmdStatus(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const cfg = project.config;
  const st = readState(ctx.paths, cfg.name);
  const team = readTeam(ctx.paths, project);
  heading(`${cfg.title}`);
  kv([
    ["topic", `${cfg.name}${activeTopic(ctx.paths) === cfg.name ? " (active)" : ""}`],
    ["floor", `${project.floor.name}${project.floor.closed ? c.yellow(" (closed)") : ""}`],
    ["team", teamText(project)],
    ["manager", team.agent_id ? `${team.agent_id} v${team.agent_version}` : null],
    ...teamIds(cfg).map((id): [string, string | null] => [id, team.team[id] ? `${team.team[id].id} v${team.team[id].version}` : null]),
    ["results", cfg.results_repository?.url ?? "memory and session outputs only"],
    ["environment", team.environment_id],
    ["memory store", st.memory_store_id],
    [cfg.mode === "build" ? "files" : "harness", st.harness ? `${st.harness.file_id} (${st.harness.sha256.slice(0, 12)})` : null],
    ["schedule", st.deployment_id ? `${st.deployment_id} ${st.schedule ? `"${st.schedule.cron}" ${st.schedule.timezone}` : "(manual only)"}` : cfg.schedule.enabled ? "configured, not applied" : "disabled"],
    ["paused", st.paused ? c.yellow("yes") : "no"],
  ]);
  printFindings(project);
  if (!st.memory_store_id) return;
  const all = await listLabSessions(client(), ctx.paths);
  const sessions = all.filter((s) => s.topic === cfg.name);
  const spend = summarizeSpend(all, otherSpend(ctx.paths, cfg.name), cfg.schedule.timezone);
  const next = checkMoney(ctx.paths, project, all, { paused: st.paused, capUsd: cfg.budget.session_usd });
  out();
  heading("Budget (all floors)");
  kv([
    ["today", `${money(spend.todayUsd)} of ${money(cfg.budget.daily_usd)} (${spend.sessionsToday} sessions)`],
    ["this month", `${money(spend.monthUsd)} of ${money(cfg.budget.monthly_usd)} (${spend.sessionsThisMonth} sessions)`],
    ["GPU this month", `${money(spend.gpuMonthUsd)} of ${money(cfg.budget.gpu_monthly_usd)}`],
    ["next session", next.allowed ? c.green("allowed") : c.red(`blocked: ${next.reasons.join("; ")}`)],
  ]);
  if (st.deployment_id) {
    try {
      const d = await client().beta.deployments.retrieve(st.deployment_id);
      out();
      heading("Schedule");
      kv([
        ["status", d.status + (d.paused_reason ? ` (${JSON.stringify(d.paused_reason)})` : "")],
        ["next runs", (d.schedule?.upcoming_runs_at ?? []).slice(0, 3).join(", ") || null],
        ["last run", d.schedule?.last_run_at ?? null],
      ]);
    } catch (e) {
      out(`  ${mark.warn()} deployment: ${describeApiError(e)}`);
    }
  }
  out();
  heading("Recent sessions of this topic");
  if (!sessions.length) return out("  none yet");
  table(
    ["SESSION", "CREATED", "STATUS", "SPEND", "CAP", "ACTIVE", "TRIGGER"],
    sessions.slice(0, 10).map((s) => [s.id, s.createdAt.slice(0, 16).replace("T", " "), statusText(s.status), money(s.listCostUsd), money(s.budgetUsd), duration(s.activeSeconds), s.deploymentId ? "scheduled" : "manual"]),
  );
}

export async function cmdExperiments(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const ledger = await loadLedger(memoryFor(ctx, project));
  if (ctx.flags.json) return out(JSON.stringify(ledger.records, null, 2));
  if (!ledger.records.length && !ledger.invalid.length) return out("No experiments recorded yet.");
  table(
    ["ID", "DATE", "STATUS", "EVIDENCE", "VERDICT", "QUESTION"],
    ledger.records.map((r) => [r.id, r.created_at.slice(0, 10), statusText(r.status), r.evidence_level, statusText(r.outcome.verdict), r.research_question]),
    { maxWidth: [10, 10, 12, 12, 14, 70] },
  );
  const audit = auditLedger(ledger);
  if (audit.length || ctx.flags.audit) {
    out();
    heading("Integrity checks");
    if (!audit.length) out(`  ${mark.ok()} no problems found`);
    for (const f of audit) out(`  ${f.severity === "error" ? mark.fail() : mark.warn()} ${f.experiment}: ${f.message}`);
  }
}

export async function cmdResults(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 1);
  const id = rest[0];
  if (!id) throw new UserError("usage: everloop results [topic] <EXP-NNNN>");
  const ledger = await loadLedger(memoryFor(ctx, project));
  const r = ledger.records.find((x) => x.id === id);
  if (!r) throw new UserError(`no valid record ${id}`);
  if (ctx.flags.json) return out(JSON.stringify(r, null, 2));
  heading(`${r.id}: ${r.research_question}`);
  kv([
    ["status", statusText(r.status)],
    ["verdict", statusText(r.outcome.verdict)],
    ["evidence", r.evidence_level],
    ["created", r.created_at],
    ["session", r.session_id],
    ["harness", `${r.source_revision.harness_version} (${r.source_revision.code_sha256.slice(0, 12)})`],
    ["platform", `${r.environment.platform}, ${r.environment.hardware.logical_cpus ?? "?"} CPUs, ${r.environment.hardware.ram_gb ?? "?"} GB`],
    ["wall time", duration(r.resources.wall_time_s)],
  ]);
  out();
  out(`  ${c.bold("Hypothesis")}  ${r.hypothesis.statement}`);
  out(`  ${c.bold("Falsified if")}  ${r.hypothesis.falsified_if}`);
  out();
  heading("Criteria (frozen at proposal)");
  table(
    ["ID", "METRIC", "SCOPE", "THRESHOLD", "OBSERVED", "RESULT"],
    r.success_criteria.map((cr) => {
      const res = r.outcome.criteria_results.find((x) => x.id === cr.id);
      return [cr.id, cr.metric, cr.scope, `${cr.op} ${cr.threshold}`, res?.observed?.toFixed(4) ?? null, res?.passed === true ? c.green("pass") : res?.passed === false ? c.red("fail") : c.dim("n/a")];
    }),
  );
  if (!r.outcome.criteria_intact) out(`  ${mark.fail()} criteria changed after proposal`);
  out();
  out(`  ${r.outcome.summary}`);
  if (r.conclusions.length) {
    out();
    heading("Conclusions");
    for (const x of r.conclusions) out(`  - ${x}`);
  }
  if (r.limitations.length) {
    out();
    heading("Limitations");
    for (const x of r.limitations) out(`  - ${x}`);
  }
  const groups = Object.keys(r.summary);
  if (groups.length) {
    out();
    heading("Summary by strategy and scenario group");
    const metrics = ["reuse_ratio", "work_saved_vs_tiled", "time_fraction_vs_tiled", "min:psnr_vs_full_db", "max:max_seam_excess_255", "ghost_mae_255"];
    const rows: Array<Array<string | null>> = [];
    for (const strategy of groups) {
      for (const [group, m] of Object.entries(r.summary[strategy]!)) {
        rows.push([strategy, group, ...metrics.map((k) => (m[k] === undefined || m[k] === null ? null : m[k]!.toFixed(3)))]);
      }
    }
    table(["STRATEGY", "GROUP", ...metrics.map((m) => m.replace(/_255$/, "").replace(/^(min|max):/, "$1 ").toUpperCase())], rows);
  }
}

export async function cmdMemory(ctx: Ctx): Promise<void> {
  const { project, rest } = topicArgs(ctx, 2);
  const mem = memoryFor(ctx, project);
  const sub = rest[0] ?? "ls";
  if (sub === "ls") {
    const prefix = rest[1] ?? "/";
    const entries = await mem.list(prefix);
    table(["PATH", "BYTES", "UPDATED"], entries.map((e) => [e.path, e.bytes, e.updatedAt?.slice(0, 16).replace("T", " ") ?? null]));
    return;
  }
  if (sub === "cat") {
    const path = rest[1];
    if (!path) throw new UserError("usage: everloop memory [topic] cat <path>");
    const text = await mem.read(path);
    if (text === null) throw new UserError(`no memory at ${path}`);
    process.stdout.write(text.endsWith("\n") ? text : text + "\n");
    return;
  }
  if (sub === "seed") {
    const results = await seedMemory(mem, ctx.paths, project);
    for (const [path, r] of Object.entries(results)) out(`  ${r === "created" || r === "updated" ? mark.ok() : mark.info()} ${path} ${c.dim(r)}`);
    return;
  }
  throw new UserError("usage: everloop memory [topic] [ls [prefix] | cat <path> | seed] [--local|--demo]");
}

export async function cmdSync(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const name = project.config.name;
  const st = readState(ctx.paths, name);
  if (!st.memory_store_id) throw new UserError(`the team has not worked on ${name} yet, so there is nothing to copy`);
  const dir = localMemoryDir(ctx.paths, name, "mirror");
  const counts = await mirror(new RemoteMemoryBackend(client(), st.memory_store_id), new LocalMemoryBackend(dir));
  out(`${mark.ok()} memory mirrored to ${dir}: ${counts.created} new, ${counts.updated} updated, ${counts.unchanged} unchanged`);
  out(c.dim("  The mirror keeps files after the store's 30-day version retention; commit it to keep a permanent record."));
  const sessions = (await listLabSessions(client(), ctx.paths, 31)).filter((s) => s.topic === name);
  let total = 0;
  for (const s of sessions.filter((x) => x.status !== "running")) {
    const target = join(projectStateDir(ctx.paths, name), "sessions", s.id, "outputs");
    // A session continued since then may have written more.
    if (existsSync(target) && statSync(target).mtimeMs > Date.parse(s.continued.at(-1)?.at ?? s.createdAt)) continue;
    total += (await downloadOutputs(client(), ctx.paths, name, s.id)).length;
  }
  out(`${mark.ok()} downloaded ${total} new output file(s) from ${sessions.length} recent session(s)`);
}

export async function cmdCosts(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const cfg = project.config;
  const st = readState(ctx.paths, cfg.name);
  const exp = scheduleExposure(cfg);
  heading("Costs (all floors)");
  kv([
    ["session cap", `${money(cfg.budget.session_usd)} (hard, platform-enforced)`],
    ["daily ceiling", money(cfg.budget.daily_usd)],
    ["monthly ceiling", money(cfg.budget.monthly_usd)],
    ["GPU monthly", money(cfg.budget.gpu_monthly_usd)],
    ["schedule exposure", `${exp.runsPerDay}/day → ${money(exp.dailyUsd)}/day, ${money(exp.monthlyUsd)}/31 days${cfg.schedule.enabled ? "" : c.dim(" (schedule disabled)")}`],
  ]);
  if (!st.memory_store_id) return;
  const sessions = await listLabSessions(client(), ctx.paths);
  const spend = summarizeSpend(sessions, otherSpend(ctx.paths, cfg.name), cfg.schedule.timezone);
  out();
  kv([
    ["spent today", money(spend.todayUsd)],
    ["spent this month", money(spend.monthUsd)],
    ["external GPU", money(spend.gpuMonthUsd)],
    ...(spend.phoneMonthUsd ? ([["of that, the phone", `${money(spend.phoneTodayUsd)} today, ${money(spend.phoneMonthUsd)} this month`]] as Array<[string, string]>) : []),
    ...(spend.unpricedSessions ? ([["note", `${spend.unpricedSessions} session(s) not priced yet; counted at their cap`]] as Array<[string, string]>) : []),
  ]);
  if (cfg.budget.anthropic_monthly_credits_usd !== undefined) {
    out(c.dim(`  Organization credits: ${money(cfg.budget.anthropic_monthly_credits_usd)}/month. The credit balance is not exposed by the API; check Console → Billing.`));
  }
  out();
  table(
    ["SESSION", "TOPIC", "DATE", "SPEND", "INPUT", "OUTPUT", "CACHE READ", "ACTIVE"],
    sessions.map((s) => [s.id, s.topic, s.createdAt.slice(0, 10), money(s.listCostUsd), s.inputTokens, s.outputTokens, s.cacheReadTokens, duration(s.activeSeconds)]),
  );
}

export async function cmdReport(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const mem = memoryFor(ctx, project);
  let spend: { todayUsd: number; monthUsd: number } | undefined;
  if (mem.kind === "remote") {
    const s = summarizeSpend(await listLabSessions(client(), ctx.paths), otherSpend(ctx.paths, project.config.name), project.config.schedule.timezone);
    spend = { todayUsd: s.todayUsd, monthUsd: s.monthUsd };
  }
  const report = await buildProjectReport(project.config, mem, { spend });
  if (ctx.flags.json) return out(JSON.stringify(report.json, null, 2));
  if (typeof ctx.flags.out === "string") {
    writeFileSync(ctx.flags.out, report.markdown);
    writeFileSync(ctx.flags.out.replace(/\.md$/, "") + ".json", JSON.stringify(report.json, null, 2));
    out(`${mark.ok()} wrote ${ctx.flags.out} and its .json`);
    return;
  }
  out(report.markdown);
}

export async function cmdSchedule(ctx: Ctx): Promise<void> {
  const { project } = topicArgs(ctx);
  const cfg = project.config;
  const plan = planSchedule(ctx.paths, project, resultsToken(project));
  heading(`Schedule for ${cfg.name}`);
  const runs = maxRuns(cfg.schedule.cron);
  kv([
    ["cron", `"${cfg.schedule.cron}" in ${cfg.schedule.timezone}${cfg.schedule.enabled ? "" : c.dim(" (disabled: deployment would be manual-only)")}`],
    ["worst case", `${runs.perDay} sessions/day × ${money(cfg.budget.session_usd)} = ${money(plan.exposure.dailyUsd)}/day; ${money(plan.exposure.monthlyUsd)} per 31 days`],
    ["ceilings", `${money(cfg.budget.daily_usd)}/day, ${money(cfg.budget.monthly_usd)}/month`],
    ["action", plan.action],
  ]);
  for (const e of plan.errors) out(`  ${mark.fail()} ${e}`);
  if (!ctx.flags.apply) {
    out();
    out(c.dim("Nothing was created. A scheduled deployment starts billable sessions on its own; review the plan, then run:"));
    out(`  everloop schedule ${cfg.name} --apply`);
    if (ctx.flags.verbose) out(JSON.stringify(redact(plan.request), null, 2));
    return;
  }
  if (plan.errors.length) throw new UserError("fix the problems above first");
  if (cfg.schedule.enabled && !ctx.flags.yes) {
    const ok = await confirm(`Create a recurring deployment that can spend up to ${money(plan.exposure.monthlyUsd)} per month?`);
    if (!ok) throw new UserError("cancelled");
  }
  const r = await applySchedule(client(), ctx.paths, project, resultsToken(project));
  out(`${mark.ok()} deployment ${r.id} ${r.action === "create" ? "created" : "updated"}`);
  if (r.upcoming.length) out(`  next runs: ${r.upcoming.slice(0, 3).join(", ")}`);
}

export async function cmdPause(ctx: Ctx, paused: boolean): Promise<void> {
  const { project } = topicArgs(ctx);
  const st = readState(ctx.paths, project.config.name);
  const r = await setPaused(st.deployment_id ? client() : null, ctx.paths, project.config.name, paused);
  out(`${mark.ok()} ${project.config.name} ${paused ? "paused" : "resumed"}${r.deploymentId ? ` (deployment ${r.deploymentId} ${paused ? "paused" : "unpaused"})` : ""}`);
  if (!paused && r.deploymentId) out(c.dim("  Missed scheduled runs are not backfilled."));
}

export async function cmdProviders(ctx: Ctx): Promise<void> {
  if (ctx.args[0] === "simulate") return simulateJob(ctx);
  const providers = await describeProviders(ctx.paths);
  for (const p of providers) {
    out(`${p.implemented ? mark.ok() : mark.info()} ${c.bold(p.displayName)} ${c.dim(`(${p.id})`)}  ${p.status}`);
    table(
      ["HARDWARE", "GPU", "VRAM", "$/HOUR", "OVERHEAD", "BACKENDS", "PRICE SOURCE"],
      p.offers.map((o) => [o.id, o.gpu?.model ?? "cpu", o.gpu ? `${o.gpu.vramGb} GB` : null, o.usdPerHour.toFixed(3), `${o.overheadSeconds}s`, o.backends.join(","), o.priceSource]),
      { maxWidth: [14, 22, 6, 7, 8, 24, 48] },
    );
    out();
  }
  out(c.dim("Paid providers stay disabled until a provider-side spend cap is configured (docs/infrastructure.md)."));
}

async function simulateJob(ctx: Ctx): Promise<void> {
  const sim = createLocalSim(ctx.paths);
  const spec: GpuJobSpec = {
    jobId: `sim-${Date.now()}`,
    project: "video-upscaling",
    experimentId: "EXP-0000",
    benchmark: { id: "vreuse-sim-check", version: "0.0.1" },
    params: { model: "realesr-general-x4v3", frames: 48, tile_core: 128, strategies: ["full", "reuse_exact"] },
    requirements: { minVramGb: 4, backends: ["cuda", "vulkan"], estimatedMinutes: 5, timeoutMinutes: 15, maxUsd: 0.5 },
    inputs: [],
  };
  const { selected, rejected } = selectHardware(await sim.listHardware(), spec, 10);
  if (!selected) throw new UserError(`no hardware fits: ${rejected.map((r) => r.reason).join("; ")}`);
  out(`${mark.info()} selected ${selected.offer.id}: ${selected.reason}`);
  const queued = await sim.submit(spec, selected.offer);
  out(`${mark.ok()} submitted ${queued.jobId} (estimate ${money(queued.estimatedUsd)}, deadline ${queued.deadline})`);
  const done = await sim.processNext();
  out(`${mark.ok()} worker finished: ${done?.state} (${done?.message}), cost ${money(done?.actualUsd)} ${c.dim("[simulated]")}`);
  const res = await sim.results(spec.jobId);
  out(`  metrics ${JSON.stringify(res?.metrics)}`);
}

export function findPython(p: Paths): string | null {
  const candidates = [process.env.EVERLOOP_PYTHON, join(p.root, ".venv", "bin", "python"), join(p.root, ".venv", "Scripts", "python.exe"), "python3", "python"].filter(Boolean) as string[];
  for (const py of candidates) {
    const r = spawnSync(py, ["-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"], { stdio: "ignore" });
    if (r.status === 0) return py;
  }
  return null;
}

export async function cmdDemo(ctx: Ctx): Promise<void> {
  const name = ctx.args[0] ?? "video-upscaling";
  // Without a topic of that name, it is the one in `examples/`.
  const project = loadProject(listTopics(ctx.paths).includes(name) ? ctx.paths : { ...ctx.paths, topics: join(ctx.paths.root, "examples", "topics") }, name);
  if (!project.config.harness || project.config.mode !== "research") throw new UserError(`topic ${name} has no experiment harness`);
  const py = findPython(ctx.paths);
  if (!py) throw new UserError("Python 3.10+ with numpy is required for the demo (run: npm run setup:python)");
  // A shortened run has other settings, and the harness refuses to record those under the same experiment.
  const short = typeof ctx.flags.frames === "string" ? `-${Number(ctx.flags.frames)}-frames` : ctx.flags.quick ? "-quick" : "";
  const memDir = localMemoryDir(ctx.paths, name, "demo") + short;
  const outputs = join(projectStateDir(ctx.paths, name), `demo-outputs${short}`);
  const memory = new LocalMemoryBackend(memDir);
  heading(`Offline demo: ${project.config.title}`);
  out(c.dim("No API calls. The harness runs locally and writes to a local copy of the research memory,"));
  out(c.dim("exactly as the agent does in the cloud sandbox. No agent reasoning happens here."));
  out();
  await seedMemory(memory, ctx.paths, project);
  out(`  ${mark.ok()} memory seeded at ${memDir}`);
  const harnessDir = join(ctx.paths.root, project.config.harness.path);
  const args = ["-m", "vreuse", "demo", "--memory", memDir, "--outputs", outputs, "--session-id", `local-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "")}`];
  if (typeof ctx.flags.frames === "string") args.push("--frames", ctx.flags.frames);
  if (ctx.flags.quick) args.push("--quick");
  out(`  ${mark.info()} ${py} ${args.join(" ")}`);
  out();
  const r = spawnSync(py, args, { cwd: harnessDir, stdio: "inherit", env: { ...process.env, PYTHONPATH: join(harnessDir, "src") } });
  if (r.status !== 0) throw new UserError(`harness exited with status ${r.status}`);
  out();
  const report = await buildProjectReport(project.config, memory);
  writeFileSync(join(outputs, "project-report.md"), report.markdown);
  writeFileSync(join(outputs, "project-report.json"), JSON.stringify(report.json, null, 2));
  out(`${mark.ok()} report: ${join(outputs, "project-report.md")}`);
  if (!short) out(c.dim(`  Inspect with: everloop experiments ${name} --demo   ·   everloop results ${name} EXP-0001 --demo`));
}

export async function cmdSchema(ctx: Ctx): Promise<void> {
  const dir = join(ctx.paths.root, "schemas");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "experiment.schema.json");
  writeFileSync(file, JSON.stringify(experimentJsonSchema(), null, 2) + "\n");
  out(`${mark.ok()} wrote ${file}`);
}

export function resolveCtxPaths(): Paths {
  const p = resolvePaths();
  settle(p);
  return p;
}

export { err };
