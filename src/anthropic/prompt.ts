import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ProjectConfig } from "../config/schema.ts";

/**
 * Renders the agent's system prompt and the per-session kickoff message from
 * the templates in `prompts/`. The system prompt is stable per project (it
 * lives on the versioned agent object); everything that changes per session
 * goes into the kickoff message or the `state/session-context.md` memory.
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

export interface PromptContext {
  harnessMountPath: string | null;
  labRepoMountPath: string | null;
}

export function systemPromptVars(c: ProjectConfig, ctx: PromptContext): Record<string, string> {
  const cons = c.constraints;
  const constraints = bullets([
    ...(cons.target_vram_gb.length ? [`Target GPU memory: ${cons.target_vram_gb.join(", ")} GB VRAM`] : []),
    `Production code should eventually be ${cons.preferred_language}`,
    ...(cons.local_inference ? ["Solutions must be able to run locally on consumer computers"] : []),
    ...cons.notes,
  ]);
  const subjects = bullets(c.subjects.map((s) => `${s.name}: ${s.url} (${s.access})${s.notes ? `. ${s.notes}` : ""}`));

  const harness = c.harness && ctx.harnessMountPath
    ? `- The project's trusted experiment harness is uploaded as \`${ctx.harnessMountPath}\` (read-only). Unpack it into \`/workspace/harness\` and install it with \`${c.harness.install}\` from that directory. Its README explains the commands for proposing, running and evaluating experiments and the evidence level each produces. Harness commands take \`--memory <your memory directory>\`, \`--outputs /mnt/session/outputs\` and \`--session-id <session label>\`, so records land in memory and full results in the outputs. Long runs exceed the bash tool's time limit: start them with \`nohup ... > run.log 2>&1 &\` and poll the log. Put new experimental strategies in its \`experimental/\` package; do not edit its evaluation modules to change results.`
    : "- There is no experiment harness for this project yet. Build the minimal evaluation code you need first, keep it separate from experimental code, and describe it in `decisions.md`.";

  const storage = ctx.labRepoMountPath
    ? `- The lab repository is cloned at \`${ctx.labRepoMountPath}\`. Commit source code and small result files there on branch \`everloop/${c.name}\` and push at the end of each experiment, so successful implementations are preserved and reproducible. Never force-push. Put large outputs (over ~5 MB) in \`/mnt/session/outputs/\` instead.`
    : "- No lab repository is attached. Preserve code that matters: copy the source of any successful or best-so-far implementation into memory under `artifacts/EXP-NNNN/` (small text files only, each under 100 KB) and full outputs into `/mnt/session/outputs/`. Record in the experiment record where the code was saved.";

  const web = c.agent.web_research
    ? "- You can search the web and fetch pages, restricted to an allowlist of research and package hosts. A blocked host returns an error; note it in `state/problems.md` if it matters instead of looking for ways around it."
    : "- Web search and fetch are disabled for this project.";

  const compute = c.compute.gpu_enabled
    ? `GPU benchmarks are possible only by submitting a structured job for a trusted, reviewed benchmark (providers: ${c.compute.providers.join(", ")}). Describe such jobs in the experiment record and the report; do not assume their results until they arrive.`
    : "GPU execution is disabled for this project. Design CPU experiments, and when a question truly needs a GPU, write the job you would run (benchmark, parameters, expected cost) into `state/backlog.md` for a human to approve.";

  const licensing = cons.licenses_allowed.length
    ? `- Only adopt code, models or weights whose license is one of: ${cons.licenses_allowed.join(", ")}. Record the license of everything you evaluate. When work is intended for a subject project with a clean-room policy, do not read source code under GPL, LGPL or AGPL licenses; work from papers instead.`
    : "- Record the license of every piece of code, model or dataset you evaluate.";

  return {
    project_name: c.name,
    title: c.title,
    objective: c.objective.trim(),
    research_question: c.research_question.trim(),
    constraints,
    subjects,
    harness_section: harness,
    storage_section: storage,
    web_section: web,
    compute_section: compute,
    licensing_section: licensing,
    max_experiments: String(c.limits.max_experiments_per_session),
    max_session_minutes: String(c.limits.max_session_minutes),
  };
}

export function renderSystemPrompt(promptsDir: string, c: ProjectConfig, ctx: PromptContext): string {
  const template = readFileSync(join(promptsDir, "research-agent.md"), "utf8");
  return renderTemplate(template, systemPromptVars(c, ctx)).trim() + "\n";
}

export function renderKickoff(
  promptsDir: string,
  c: ProjectConfig,
  opts: { trigger: "manual" | "scheduled"; extra?: string },
): string {
  const template = readFileSync(join(promptsDir, "session-kickoff.md"), "utf8");
  return renderTemplate(template, {
    project_name: c.name,
    trigger: opts.trigger === "manual" ? "started manually by the project owner" : "scheduled run (nobody is watching; do not wait for input)",
    max_experiments: String(c.limits.max_experiments_per_session),
    max_session_minutes: String(c.limits.max_session_minutes),
    session_budget_usd: c.budget.session_usd.toFixed(2),
    extra: opts.extra ? `\nNote from the project owner: ${opts.extra}\n` : "",
  }).trim();
}
