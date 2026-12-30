import { buildDir, FILES_PATH, jobWord, RESULTS_MOUNT, speaksIn } from "../anthropic/resources.ts";
import type { ProjectConfig } from "../config/schema.ts";
import { experimentJsonSchema } from "../experiments/schema.ts";
import type { MemoryBackend, WriteResult } from "./backend.ts";

/**
 * Canonical layout of a project's research memory.
 *
 * Design goals:
 *  - A new session reads a small, fixed set of "orientation" files first
 *    (`ORIENTATION_FILES`, a few thousand tokens) and retrieves everything
 *    else selectively through indexes. The full history is never loaded.
 *  - History is append-only: journal entries and experiment records are new
 *    files, never rewritten. Summaries are added next to the originals.
 *  - Files have one owner: `cli` files are rewritten by EverLoop; `agent`
 *    files are maintained by the team; `seed` files are created once and then
 *    belong to the team.
 */

export const OBJECTIVE_PATH = "/objective.md";
export const DIRECTION_PATH = "/direction.md";

export const NO_DIRECTION = `# Direction from the owner

No special direction. Follow \`/state/backlog.md\` and the previous session's
recommendation.
`;

/** How far the team may go with a build, and the checklist if the owner approved it. */
export const APPROVAL_PATH = "/approval.md";

export const PLAN_PATH = "/plan.md";

export const notApproved = (job: boolean) => `# The owner's answer to the plan

**Not approved yet.** Plan, then stop. ${job ? "Build nothing except style sketches" : "Build nothing except the first screens the owner chooses from"}.
`;

export const LEFT_TO_TEAM = `# The owner's answer to the plan

**Left to you.** The owner does not want to be asked. Write the plan, then go on
from start to finish: build, test, publish, report.
`;

export type Owner = "cli" | "agent" | "seed";

export interface LayoutEntry {
  path: string;
  owner: Owner;
  purpose: string;
}

export const LAYOUT: readonly LayoutEntry[] = [
  { path: "/README.md", owner: "cli", purpose: "How this memory is organized and the rules for updating it" },
  { path: OBJECTIVE_PATH, owner: "cli", purpose: "Current research objective, question and constraints (from everloop.yaml)" },
  { path: "/direction.md", owner: "cli", purpose: "What the owner wants next. The first entry is in force and outranks the backlog" },
  { path: "/state/session-context.md", owner: "cli", purpose: "Budget, limits and permissions for the next session (rewritten before each manual run)" },
  { path: "/state/current.md", owner: "seed", purpose: "Latest meaningful state: where the research stands and the next recommended experiment" },
  { path: "/state/roadmap.md", owner: "seed", purpose: "Research directions with status (active, promising, stalled, abandoned)" },
  { path: "/state/backlog.md", owner: "seed", purpose: "Prioritized hypotheses not yet tested" },
  { path: "/state/problems.md", owner: "seed", purpose: "Unresolved problems and open questions" },
  { path: "/experiments/index.md", owner: "seed", purpose: "One line per experiment: id, status, verdict, key result. The entry point to experiment history" },
  { path: "/experiments/experiment.schema.json", owner: "cli", purpose: "JSON Schema every experiment record must match" },
  { path: "/experiments/EXP-NNNN.json", owner: "agent", purpose: "Full experiment record. Never rewritten after completion" },
  { path: "/failures.md", owner: "seed", purpose: "Approaches that failed, why, and what would have to change to justify retrying" },
  { path: "/discoveries.md", owner: "seed", purpose: "Findings supported by evidence, with experiment ids and evidence level" },
  { path: "/decisions.md", owner: "seed", purpose: "Decisions with the evidence behind them, including keep, explore or drop for every experiment" },
  { path: "/literature/index.md", owner: "seed", purpose: "Papers and implementations reviewed: link, license, relevance, takeaway" },
  { path: "/literature/<slug>.md", owner: "agent", purpose: "Detailed notes on one paper or repository" },
  { path: "/best/implementations.md", owner: "seed", purpose: "Best-performing implementations: metrics, evidence level, where the code lives" },
  { path: "/journal/YYYY-MM-DD-<session>.md", owner: "agent", purpose: "Session brief for the owner, kept current while the session runs. One file per session; earlier ones are never changed" },
  { path: "/journal/summary-YYYY-MM.md", owner: "agent", purpose: "Monthly rollup of journal entries (originals are kept)" },
];

/** Only for topics in `explore` mode. */
export const EXPLORE_LAYOUT: readonly LayoutEntry[] = [
  { path: "/ideas/shortlist.json", owner: "seed", purpose: "Every proposed topic still open to the owner, ranked by score. `everloop ideas` reads it" },
  { path: "/ideas/feedback.json", owner: "cli", purpose: "What the owner thinks of the ideas: `more` like this, or `no`, not for me" },
  { path: "/ideas/rejected.md", owner: "seed", purpose: "Topics considered and not proposed, or withdrawn, with the reason" },
  { path: "/papers/seen.txt", owner: "agent", purpose: "Papers earlier sessions looked at. Written by the paper tool; do not read it" },
];

/** Everything there is for a topic in `build` mode. It has no experiments. */
export const BUILD_LAYOUT: readonly LayoutEntry[] = [
  { path: "/README.md", owner: "cli", purpose: "How this memory is organized and the rules for updating it" },
  { path: OBJECTIVE_PATH, owner: "cli", purpose: "The job itself: what the owner wants, in their words, and where the work goes" },
  { path: DIRECTION_PATH, owner: "cli", purpose: "What the owner asked for later. The first entry is in force and outranks the plan" },
  { path: APPROVAL_PATH, owner: "cli", purpose: "Whether the plan is left to the team, needs the owner's yes, or is approved, with the checklist as approved" },
  { path: "/state/session-context.md", owner: "cli", purpose: "Budget and limits for the next session (rewritten before each session)" },
  { path: "/state/current.md", owner: "seed", purpose: "Where the build stands: what works, what is half done, the next step" },
  { path: PLAN_PATH, owner: "agent", purpose: "The plan everybody works from, with the checklist of what done means" },
  { path: "/design.md", owner: "agent", purpose: "How it looks, reads and feels: what developers build from. Written by a designer" },
  { path: "/decisions.md", owner: "seed", purpose: "Decisions with their reason, including every change to the plan once building has begun" },
  { path: "/state/problems.md", owner: "seed", purpose: "Unresolved problems, and what is needed from the owner" },
  { path: "/notes/<slug>.md", owner: "agent", purpose: "What a researcher found out, with sources" },
  { path: "/journal/YYYY-MM-DD-<session>.md", owner: "agent", purpose: "Session brief for the owner, kept current while the session runs. One file per session; earlier ones are never changed" },
];

export function layoutFor(c: ProjectConfig): readonly LayoutEntry[] {
  if (c.mode === "build") {
    const media = c.media_services.length > 0 && Object.values(c.team.agents).some((a) => a.media);
    return media ? [...BUILD_LAYOUT, { path: "/state/media.json", owner: "cli", purpose: "What this session may spend on AI clips, pictures and music. Read by the program that makes them" }] : BUILD_LAYOUT;
  }
  return c.mode === "explore" ? [...LAYOUT, ...EXPLORE_LAYOUT] : LAYOUT;
}

/** Files every session reads before doing anything else. Keep them short. */
export const ORIENTATION_FILES = [
  "/README.md",
  "/objective.md",
  "/direction.md",
  "/state/session-context.md",
  "/state/current.md",
  "/experiments/index.md",
  "/failures.md",
] as const;

function orientationFor(c: ProjectConfig): readonly string[] {
  if (c.mode === "build") return BUILD_LAYOUT.slice(0, BUILD_LAYOUT.findIndex((e) => e.path === PLAN_PATH) + 1).map((e) => e.path);
  if (c.mode !== "explore") return ORIENTATION_FILES;
  const shared = ORIENTATION_FILES.filter((f) => f !== "/experiments/index.md" && f !== "/failures.md");
  return [...shared, ...EXPLORE_LAYOUT.map((e) => e.path).filter((path) => path.startsWith("/ideas/"))];
}

function bullet(items: readonly string[], empty = "_(none)_"): string {
  return items.length ? items.map((i) => `- ${i}`).join("\n") : empty;
}

/** Who writes what here, besides the manager. The usual team has fixed files; everybody else keeps notes. */
function whoWrites(c: ProjectConfig): string {
  const agents = Object.values(c.team.agents);
  if (agents.every((a) => a.like)) {
    return c.mode === "build"
      ? "Researchers write only `/notes/<slug>.md`, designers only `/design.md`.\nDevelopers and testers write nothing here."
      : "Researchers write only `/literature/<slug>.md`. Developers write experiment\nrecords only through the experiment harness. This avoids two agents\noverwriting each other.";
  }
  return c.mode === "build"
    ? "Everybody else writes only what the manager names in a task: `/notes/<slug>.md`,\nand a designer `/design.md`."
    : "Researchers write only `/literature/<slug>.md`, developers write experiment\nrecords only through the experiment harness, and everybody else only what the\nmanager names in a task.";
}

export function renderReadme(c: ProjectConfig): string {
  const rows = layoutFor(c).map((e) => `| \`${e.path}\` | ${e.owner} | ${e.purpose} |`).join("\n");
  if (c.mode === "build") return renderBuildReadme(c, rows);
  return `# Research memory

This store is the long-term memory of one EverLoop topic. It survives
between sessions; the sandbox does not.

## Read first, every session

${orientationFor(c).map((f) => `1. \`${f}\``).join("\n")}

Then read only what the next experiment needs: specific experiment records,
literature notes, or journal entries found through the indexes.

## Layout

| Path | Owner | Purpose |
|---|---|---|
${rows}

Owners: **cli** files are written by EverLoop on the owner's behalf; do not
edit them. **seed** files were created once and are yours to maintain.
**agent** files are created by you.

The manager maintains the shared files (state, indexes, decisions, journal).
${whoWrites(c)}

## Rules

1. Never delete or rewrite history. Experiment records are final once
   completed or failed; corrections go in a new record or in a note that
   references the old one. Journal entries are one new file per session.
2. Keep orientation files short (under ~8 KB each). When \`/state/current.md\`
   or an index grows, summarize older content into a dated summary file and
   keep a link to it.
3. Every claim in \`/discoveries.md\` cites an experiment id and an evidence
   level (theoretical, simulated, cpu_proxy, cpu_model, gpu_measured).
4. Before proposing an experiment, check \`/experiments/index.md\` and
   \`/failures.md\`. Repeating an approach requires a stated methodology
   change or a reproducibility purpose.
5. One file per memory, at most 100 KB. Prefer many small files.
6. Never write credentials, tokens or personal data here.
`;
}

function renderBuildReadme(c: ProjectConfig, rows: string): string {
  const job = c.work === "anything";
  return `# Memory of a ${job ? "job" : "build"}

This store is the long-term memory of one ${job ? "job EverLoop does" : "thing EverLoop builds"} for its
owner. It survives between sessions; the sandbox does not. The ${job ? "finished work" : "code"} is in the
repository, not here.

## Read first, every session

${orientationFor(c).map((f) => `1. \`${f}\``).join("\n")}

\`/plan.md\` does not exist before the first plan is written.

## Layout

| Path | Owner | Purpose |
|---|---|---|
${rows}

Owners: **cli** files are written by EverLoop on the owner's behalf; do not
edit them. **seed** files were created once and are yours to maintain.
**agent** files are created by you.

The manager maintains the shared files (plan, state, decisions, journal).
${whoWrites(c)}

## Rules

1. Journal entries are one new file per session. Never rewrite earlier ones.
2. Keep the files that are read first short (under ~8 KB each).
3. One file per memory, at most 100 KB. No code, except a few lines.
4. Never write credentials, tokens or personal data here.
`;
}

export const SPEAKS_HEADING = "Who speaks in the videos";

function speaksText(c: ProjectConfig): string | undefined {
  const speaks = speaksIn(c);
  return speaks ? (speaks === "clips" ? "The clips themselves. The owner wants no narrator." : "A narrator: one voice, which the owner chose, reads the script over every video.") : undefined;
}

/** The team's instructions say what belongs into that folder, and how it is published. */
function placeOf(c: ProjectConfig): string {
  const folder = `The folder of this ${jobWord(c)} is \`${buildDir(c)}\`.`;
  if (!c.results_repository) return `${folder} No repository is connected, so the owner gets it packed, as \`/mnt/session/outputs/${c.name}.tar.gz\`.`;
  return c.build!.folder === "."
    ? `${folder} It is the clone of a repository that belongs to this ${jobWord(c)} alone.`
    : `${folder} It is one of several in the owner's repository, which is cloned at \`${RESULTS_MOUNT}\`.`;
}

function constraintsOf({ constraints: cons }: ProjectConfig): string[] {
  return [
    ...(cons.target_vram_gb.length ? [`Target GPU memory: ${cons.target_vram_gb.join(", ")} GB VRAM`] : []),
    ...(cons.preferred_language ? [`Production code should eventually be ${cons.preferred_language}`] : []),
    ...(cons.local_inference ? ["Solutions must be able to run locally on consumer computers"] : []),
    ...cons.notes,
  ];
}

const subjectText = (s: ProjectConfig["subjects"][number]) => `- ${s.name}: ${s.url} (${s.access})${s.notes ? `. ${s.notes.trim()}` : ""}`;

/** What a job is about. The instructions of a team say nothing about it, because the same people do the next one. */
function renderJob(c: ProjectConfig, files: boolean): string {
  const { must_have, style } = c.build!;
  const section = (title: string, text: string | undefined) => (text ? `## ${title}\n\n${text.trim()}\n\n` : "");
  return `# ${c.work === "anything" ? "The job" : "What to build"}: ${c.title}

Name: \`${c.name}\`

${section("What the owner wants", c.objective)}${section("It must have, or must never do", must_have)}${section(c.work === "anything" ? "Examples and styles the owner likes" : "Sites, apps or styles the owner likes", style)}${section("Constraints", constraintsOf(c).map((n) => `- ${n}`).join("\n"))}${section("Existing work to look at (read-only)", c.subjects.map(subjectText).join("\n"))}${section(SPEAKS_HEADING, speaksText(c))}${section("Files from the owner", files ? `Packed as \`${FILES_PATH}\`, which is read-only.` : "None.")}${section("Where the work goes", placeOf(c))}_This file is generated from the owner's settings. Later wishes are in \`/direction.md\`._
`;
}

/** `files`: whether the owner attached any to this job. */
export function renderObjective(c: ProjectConfig, files = false): string {
  if (c.mode === "build") return renderJob(c, files);
  const cons = c.constraints;
  const lines = [
    `# Objective: ${c.title}`,
    "",
    `Topic id: \`${c.name}\``,
    "",
    "## Objective",
    "",
    c.objective.trim(),
    "",
    "## Research question",
    "",
    c.research_question!.trim(),
    "",
    "## Constraints",
    "",
    bullet([
      ...(cons.target_vram_gb.length ? [`Target VRAM: ${cons.target_vram_gb.join(", ")} GB`] : []),
      ...(cons.preferred_language ? [`Preferred implementation language for production code: ${cons.preferred_language}`] : []),
      ...(cons.local_inference ? ["Must run locally on consumer hardware"] : []),
      ...(cons.licenses_allowed.length ? [`Licenses acceptable for adopted code and weights: ${cons.licenses_allowed.join(", ")}`] : []),
      ...cons.notes,
    ]),
    "",
    "## Research subjects (read-only)",
    "",
    bullet(c.subjects.map((s) => `${s.name}: ${s.url} (${s.access})${s.notes ? ` - ${s.notes}` : ""}`)),
    "",
    "_This file is generated from everloop.yaml. Edit the topic file, not this memory._",
    "",
  ];
  return lines.join("\n");
}

export interface SessionContext {
  sessionBudgetUsd: number;
  remainingTodayUsd: number | null;
  remainingMonthUsd: number | null;
  /** Null for a build. */
  maxExperiments: number | null;
  maxMinutes: number;
  /** What there is instead of a CPU only. Null: nothing. */
  gpu: string | null;
  /** What may be spent on clips, pictures and music. Left out where nobody makes any. */
  media?: string;
  generatedAt: string;
  trigger: "manual" | "scheduled";
}

export function renderSessionContext(ctx: SessionContext): string {
  const money = (v: number | null) => (v === null ? "unknown (scheduled run)" : `$${v.toFixed(2)}`);
  return `# Session context

Generated ${ctx.generatedAt} for a ${ctx.trigger} session.

| Item | Value |
|---|---|
| Hard spend cap for this session, shared by the whole team (platform-enforced) | $${ctx.sessionBudgetUsd.toFixed(2)} |
| Budget remaining today, before this session | ${money(ctx.remainingTodayUsd)} |
| Budget remaining this month, before this session | ${money(ctx.remainingMonthUsd)} |
${ctx.maxExperiments === null ? "" : `| Maximum experiments this session | ${ctx.maxExperiments} |\n`}| Time box | ${ctx.maxMinutes} minutes |
| GPU execution | ${ctx.gpu ?? "disabled: CPU only"} |${ctx.media ? `\n| AI clips, pictures and music | ${ctx.media} |` : ""}

When the session cap is reached the platform pauses every agent mid-step. Save
progress to memory early and often, and finish the session report before
you are close to the cap.

If this file is older than the current session (scheduled runs do not
rewrite it), treat the money rows as unknown and use the limits above.
`;
}

const BUILD_SEEDS: Record<string, string> = {
  "/state/current.md": `# Current state

_No sessions have run yet._ There is no plan and no code.
`,
  "/state/problems.md": `# Unresolved problems, and what is needed from the owner

_(none yet)_
`,
  "/decisions.md": `# Decisions

| Date | Decision | Reason |
|---|---|---|
`,
};

export function seedFiles(c: ProjectConfig): Record<string, string> {
  if (c.mode === "build") return BUILD_SEEDS;
  return {
    "/state/current.md": `# Current state

_No sessions have run yet._

## Where the research stands

Nothing has been tested. Start from \`/state/backlog.md\`.

## Next recommended experiment

The top item in \`/state/backlog.md\`.
`,
    "/state/roadmap.md": `# Roadmap

| Direction | Status | Evidence | Notes |
|---|---|---|---|
`,
    "/state/backlog.md": `# Hypothesis backlog

Ordered by priority. Each item: hypothesis, why it is promising, the cheapest
test that could falsify it, and an estimated cost.

_(empty)_
`,
    "/state/problems.md": `# Unresolved problems

_(none yet)_
`,
    "/experiments/index.md": `# Experiment index

| Id | Date | Status | Evidence | Verdict | Question | Key result |
|---|---|---|---|---|---|---|
`,
    "/failures.md": `# Failed approaches

Each entry: approach, experiment ids, why it failed, and what would have to
change to justify trying again.

_(none yet)_
`,
    "/discoveries.md": `# Discoveries

Each entry cites experiment ids and an evidence level.

_(none yet)_
`,
    "/decisions.md": `# Decisions

| Date | Decision | Evidence | Alternatives considered |
|---|---|---|---|
`,
    "/literature/index.md": `# Literature and implementations reviewed

| Title | Link | License | Relevance | Takeaway | Notes file |
|---|---|---|---|---|---|
`,
    ...(c.mode === "explore"
      ? {
          "/ideas/shortlist.json": `{ "ideas": [] }\n`,
          "/ideas/feedback.json": `{ "feedback": [] }\n`,
          "/ideas/rejected.md": `# Topics not proposed

| Date | Topic | Reason |
|---|---|---|
`,
        }
      : {}),
    "/best/implementations.md": `# Best implementations

| Task | Implementation | Key metrics | Evidence | Experiment | Code location |
|---|---|---|---|---|---|
`,
  };
}

/**
 * Bring a memory up to date with the layout. CLI-owned files are rewritten;
 * seed files are created only if absent, so agent edits are never clobbered.
 */
export async function syncLayout(
  backend: MemoryBackend,
  c: ProjectConfig,
  extra: { backlog?: string; sessionContext?: SessionContext; direction?: string; approval?: string; files?: boolean } = {},
): Promise<Record<string, WriteResult>> {
  const results: Record<string, WriteResult> = {};
  results["/README.md"] = await backend.write("/README.md", renderReadme(c));
  results[OBJECTIVE_PATH] = await backend.write(OBJECTIVE_PATH, renderObjective(c, extra.files));
  if (c.mode === "build") results[APPROVAL_PATH] = await backend.write(APPROVAL_PATH, extra.approval ?? notApproved(c.work === "anything"));
  else {
    results["/experiments/experiment.schema.json"] = await backend.write(
      "/experiments/experiment.schema.json",
      JSON.stringify(experimentJsonSchema(), null, 1) + "\n",
    );
  }
  results[DIRECTION_PATH] = await backend.write(DIRECTION_PATH, extra.direction ?? NO_DIRECTION);
  if (extra.sessionContext) {
    results["/state/session-context.md"] = await backend.write("/state/session-context.md", renderSessionContext(extra.sessionContext));
  }
  const seeds = seedFiles(c);
  if (extra.backlog) seeds["/state/backlog.md"] = extra.backlog;
  for (const [path, content] of Object.entries(seeds)) {
    results[path] = await backend.write(path, content, { ifAbsent: true });
  }
  return results;
}
