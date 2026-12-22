import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectConfig } from "../config/schema.ts";
import type { Role } from "./resources.ts";

/**
 * Renders the system prompt of each team member and the per-session kickoff
 * message from the templates in `prompts/`. System prompts are stable per
 * topic (they live on the versioned agents); everything that changes per
 * session goes into the kickoff message or into memory.
 */

const PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

export function renderTemplate(template: string, vars: Record<string, string>): string {
  const missing = new Set<string>();
  const out = template.replace(PLACEHOLDER, (_, key: string) => {
    if (!(key in vars)) {
      missing.add(key);
      return "";
    }
    return vars[key]!;
  });
  if (missing.size) throw new Error(`template variables without values: ${[...missing].join(", ")}`);
  return out.replace(/\n{3,}/g, "\n\n");
}

function bullets(items: string[]): string {
  return items.length ? items.map((i) => `- ${i}`).join("\n") : "- (none)";
}

/** Who the team's commits are from. The address is reserved, so it can never belong to a GitHub user. */
const COMMIT_NAME = "EverLoop";
const COMMIT_EMAIL = "everloop@noreply.invalid";

export interface PromptContext {
  harnessMountPath: string | null;
  resultsMountPath: string | null;
  agentNames: { researcher: string; developer: string };
}

function harnessSection(c: ProjectConfig, ctx: PromptContext, role: Role): string {
  if (c.mode === "explore") {
    const rule = "- This is exploration: no experiments and no experiment records, only quick feasibility checks.";
    if (role !== "manager") return rule;
    return c.harness && ctx.harnessMountPath
      ? `${rule}\n- The paper tool is uploaded as \`${ctx.harnessMountPath}\` (read-only). Unpack it once with \`mkdir -p /workspace/tools && tar -xzf ${ctx.harnessMountPath} -C /workspace/tools\`. It needs nothing installed.`
      : `${rule}\n- The paper tool is not available for this topic. Have the researchers collect recent papers from the web instead.`;
  }
  if (!c.harness || !ctx.harnessMountPath) {
    return role === "manager"
      ? "- There is no experiment harness for this topic yet. Have a developer build the minimal evaluation code first, keep it separate from experimental code, and describe it in `decisions.md`. You write the experiment records yourself, as `experiments/EXP-NNNN.json` in memory with the next free number. They must match `experiments/experiment.schema.json`. Compute `criteria_sha256` over the success criteria and `fingerprint` over the whole definition (SHA-256 of the JSON with sorted keys) when you freeze them, and check the first one again at review."
      : "- There is no experiment harness for this topic yet. Keep evaluation code (metrics, baselines, data) in its own folder, separate from the code under test.";
  }
  const unpack = role === "manager" ? "`/workspace/harness`" : "your own working directory, so that two developers never share a copy,";
  const usage =
    role === "manager"
      ? "Use it to pre-register experiments (`propose`), which assigns the experiment id. Its README is all you need to write a definition and read a record; leave its source code to the developers."
      : "Use it to run the pre-registered definition (`run`). Put new experimental strategies in its `experimental/` package; do not edit its evaluation modules.";
  return (
    `- The topic's trusted experiment harness is uploaded as \`${ctx.harnessMountPath}\` (read-only). Unpack it into ${unpack} and install it from there with \`${c.harness.install}\`. ` +
    `Its README explains the commands and the evidence level each produces. ${usage} ` +
    "Harness commands take `--memory <memory directory>`, `--outputs <directory>` and `--session-id <session label>`, so records land in memory and full results in the outputs."
  );
}

function resultsSection(c: ProjectConfig, ctx: PromptContext): string {
  const folder = `topics/${c.name}/`;
  const content =
    c.mode === "explore"
      ? "- `ideas/YYYY-MM-DD-<session-label>.md`: the ranked shortlist, readable without any other file.\n- `README.md`: add or update the link to the latest shortlist."
      : `- \`${folder}README.md\`: a plain-language summary of where the topic stands, the best results so far with their evidence level, and what comes next.
- \`${folder}experiments/<EXP-id>/\`: for work you decided to keep. Its code, the definition and the record, small result files, and a \`README.md\` with what it shows, its limits and the commands to reproduce it.
- \`${folder}dropped.md\`: one line for every idea that was dropped, and why, so that nobody repeats it.
- \`${folder}reports/YYYY-MM-DD-<session-label>.md\`: this session's brief. Update it whenever the brief changes.
- \`README.md\` at the root: one row per topic with its status and best result. Update only this topic's row.`;
  const rules =
    "Do not publish other people's papers, datasets, weights or code; link to them, and credit every idea you built on. Keep each file under 5 MB.";
  if (!ctx.resultsMountPath) {
    return `No results repository is connected. Prepare the same content under \`/workspace/results/\` and pack it into \`/mnt/session/outputs/results-<session-label>.tar.gz\`:

${content}

${
      c.mode === "explore"
        ? ""
        : "Also copy the source of any successful or best-so-far implementation into memory under `artifacts/<EXP-id>/` (small text files only, each under 100 KB), so that the next session can build on it.\n\n"
    }${rules}`;
  }
  return `The results repository is cloned at \`${ctx.resultsMountPath}\`. It is what the owner reads and what other people may see. Only you commit and push to it, and only after your review:

${content}

Before the first commit, set the lab's own identity in that clone: \`git config user.name "${COMMIT_NAME}" && git config user.email "${COMMIT_EMAIL}"\`. Never commit under the owner's name, and never mention an AI model, vendor or assistant in commit messages, not even as co-author.

Commit with a short message that says what was learned and push to the checked-out branch. Never force-push, never rewrite history, and change nothing that belongs to another topic. If a push is rejected, run \`git pull --rebase\` and try once more. If it still fails, save the work to \`/mnt/session/outputs/\` as a \`git bundle\` and say so in the report.

${rules}`;
}

export function promptVars(c: ProjectConfig, ctx: PromptContext, role: Role): Record<string, string> {
  const cons = c.constraints;
  const constraints = bullets([
    ...(cons.target_vram_gb.length ? [`Target GPU memory: ${cons.target_vram_gb.join(", ")} GB VRAM`] : []),
    ...(cons.preferred_language ? [`Production code should eventually be ${cons.preferred_language}`] : []),
    ...(cons.local_inference ? ["Solutions must be able to run locally on consumer computers"] : []),
    ...cons.notes,
  ]);
  const subjects = bullets(c.subjects.map((s) => `${s.name}: ${s.url} (${s.access})${s.notes ? `. ${s.notes.trim()}` : ""}`));

  const blocked = "restricted to an allowlist of research and package hosts. A blocked host returns an error; mention it if it matters instead of looking for ways around it.";
  const web = !c.agent.web_research
    ? "- Web search and fetch are disabled for this topic."
    : role === "developer"
      ? `- You can fetch web pages such as documentation, ${blocked}`
      : `- You can search the web and fetch pages, ${blocked}`;

  const compute = c.mode === "explore"
    ? "Say so when an idea would need one."
    : c.compute.gpu_enabled
    ? `GPU benchmarks are possible only by submitting a structured job for a trusted, reviewed benchmark (providers: ${c.compute.providers.join(", ")}). Describe such jobs in the experiment record and the report; do not assume their results until they arrive.`
    : "GPU execution is disabled for this topic. Design CPU experiments, and when a question truly needs a GPU, write the job you would run (benchmark, parameters, expected cost) into `state/backlog.md` for a human to approve.";

  const licensing = cons.licenses_allowed.length
    ? `- Only adopt code, models or weights whose license is one of: ${cons.licenses_allowed.join(", ")}. Record the license of everything you evaluate. When work is intended for a subject with a clean-room policy, do not read source code under GPL, LGPL or AGPL licenses; work from papers instead.`
    : "- Record the license of every piece of code, model or dataset you evaluate.";

  return {
    topic_name: c.name,
    title: c.title,
    objective: c.objective.trim(),
    research_question: c.research_question.trim(),
    constraints,
    subjects,
    researcher_name: ctx.agentNames.researcher,
    researcher_count: String(c.team.researchers.count),
    developer_name: ctx.agentNames.developer,
    developer_count: String(c.team.developers.count),
    harness_section: harnessSection(c, ctx, role),
    results_section: resultsSection(c, ctx),
    web_section: web,
    compute_section: compute,
    licensing_section: licensing,
    when_to_stop:
      c.mode === "explore"
        ? "Do not stop after the first round. Go on as the protocol describes, until about 70% of the cap is used or a whole round adds nothing worth proposing."
        : "Stop when the session's goal is met. Unused budget is fine; do not invent work to use it.",
    session_limits:
      (c.mode === "explore" ? "" : `at most ${c.limits.max_experiments_per_session} experiments and `) + `about ${c.limits.max_session_minutes} minutes of work`,
  };
}

export function renderRolePrompt(promptsDir: string, c: ProjectConfig, role: Role, ctx: PromptContext): string {
  const read = (name: string) => readFileSync(join(promptsDir, `${name}.md`), "utf8");
  const vars = promptVars(c, ctx, role);
  if (role === "manager") vars.protocol = renderTemplate(read(`protocol-${c.mode}`), vars).trim();
  return renderTemplate(read(role), vars).trim() + "\n";
}

/**
 * The message that lets a session finish without starting new work. Complete
 * in itself, because that session may run older instructions.
 */
export function renderWrapUp(promptsDir: string, opts: { leftUsd: number; running?: boolean; note?: string }): string {
  const left = `$${opts.leftUsd.toFixed(2)}`;
  return renderTemplate(readFileSync(join(promptsDir, "wrap-up.md"), "utf8"), {
    situation: opts.running
      ? `The owner wants this session finished now. The team has about ${left} left, only to finish up.`
      : `The session had stopped. You now have ${left} more, only to finish up.`,
    note: opts.note ? `\nNote from the owner: ${opts.note}\n` : "",
  }).trim();
}

export interface KickoffOptions {
  trigger: "manual" | "scheduled";
  extra?: string;
  /** This session's cap when it differs from budget.session_usd. */
  capUsd?: number;
  /** Shown to exploration sessions, so they do not propose existing topics. */
  otherTopics?: string[];
}

export function renderKickoff(promptsDir: string, c: ProjectConfig, opts: KickoffOptions): string {
  const template = readFileSync(join(promptsDir, `kickoff-${c.mode}.md`), "utf8");
  return renderTemplate(template, {
    topic_name: c.name,
    trigger: opts.trigger === "manual" ? "started manually by the owner" : "scheduled run (nobody is watching; do not wait for input)",
    max_experiments: String(c.limits.max_experiments_per_session),
    max_session_minutes: String(c.limits.max_session_minutes),
    session_budget_usd: (opts.capUsd ?? c.budget.session_usd).toFixed(2),
    other_topics: bullets(opts.otherTopics ?? []),
    extra: opts.extra ? `\nNote from the owner: ${opts.extra}\n` : "",
  }).trim();
}
