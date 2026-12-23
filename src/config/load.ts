import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { projectConfigSchema, type ProjectConfig } from "./schema.ts";
import { checkBudgetConfig, type Finding } from "../budget/policy.ts";
import { CONFIG_FILE, projectDir, type Paths } from "../paths.ts";

export class ConfigError extends Error {
  readonly issues: string[];
  constructor(message: string, issues: string[] = []) {
    super(message);
    this.issues = issues;
  }
}

export interface LoadedProject {
  config: ProjectConfig;
  dir: string;
  file: string;
  findings: Finding[];
}

function configured(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(folder, d.name, CONFIG_FILE)))
    .map((d) => d.name)
    .sort();
}

export function listTopics(p: Paths): string[] {
  return configured(p.topics);
}

export function listBuilds(p: Paths): string[] {
  return configured(p.builds);
}

/** Everything a session can work on. */
export function listProjects(p: Paths): string[] {
  return [...listTopics(p), ...listBuilds(p)];
}

function parseYamlFile(text: string, source: string): unknown {
  try {
    return parseYaml(text);
  } catch (e) {
    throw new ConfigError(`${source}: invalid YAML: ${(e as Error).message}`);
  }
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Topic settings win over lab settings. Maps merge key by key; lists and plain values are replaced. */
export function mergeConfig(lab: unknown, topic: unknown): unknown {
  if (topic === undefined || topic === null) return lab;
  if (!isMap(lab) || !isMap(topic)) return topic;
  const out: Record<string, unknown> = { ...lab };
  for (const [k, v] of Object.entries(topic)) out[k] = mergeConfig(lab[k], v);
  return out;
}

export function readLab(p: Paths): string | undefined {
  return existsSync(p.lab) ? readFileSync(p.lab, "utf8") : undefined;
}

export function parseProjectConfig(text: string, source = CONFIG_FILE, labText?: string): { config: ProjectConfig; findings: Finding[] } {
  const topic = parseYamlFile(text, source);
  const raw = labText === undefined ? topic : mergeConfig(parseYamlFile(labText, "lab.yaml"), topic);
  const result = projectConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new ConfigError(`${source}${labText === undefined ? "" : " (merged with lab.yaml)"}: invalid configuration`, formatZodIssues(result.error));
  }
  const config = result.data;
  const findings = [...checkBudgetConfig(config), ...checkCapabilities(config)];
  return { config, findings };
}

export function loadProject(p: Paths, name: string): LoadedProject {
  const dir = projectDir(p, name);
  const file = join(dir, CONFIG_FILE);
  if (!existsSync(file)) {
    const known = listProjects(p);
    throw new ConfigError(
      `no topic named "${name}"` + (known.length ? ` (known: ${known.join(", ")})` : " (run: everloop topic new <name> --goal \"...\")"),
    );
  }
  const { config, findings } = parseProjectConfig(readFileSync(file, "utf8"), file, readLab(p));
  if (config.name !== name) {
    throw new ConfigError(`${file}: name "${config.name}" does not match its directory "${name}"`);
  }
  return { config, dir, file, findings };
}

/**
 * Map settings onto what the providers actually support. Anything a provider
 * cannot do is reported here instead of being silently ignored.
 */
export function checkCapabilities(config: ProjectConfig): Finding[] {
  const f: Finding[] = [];
  const env = config.environment;

  if (env.networking === "unrestricted") {
    f.push({
      severity: "warning",
      code: "env.unrestricted",
      message:
        config.mode === "build"
          ? "this team can open any website, so attach nothing confidential"
          : "unrestricted networking gives the sandbox full egress; prefer limited with an allowed_hosts list",
    });
  }
  const hasPackages = Object.values(env.packages).some((list) => list.length > 0);
  if (env.networking === "limited" && hasPackages && !env.allow_package_managers) {
    f.push({
      severity: "error",
      code: "env.packages_need_managers",
      message: "packages under limited networking require allow_package_managers: true (the API rejects this combination)",
    });
  }
  if (config.agent.web_research && env.networking === "limited" && env.allowed_hosts.length === 0) {
    f.push({
      severity: "warning",
      code: "env.web_without_hosts",
      message: "web_research is on but allowed_hosts is empty: under limited networking web_search and web_fetch return nothing",
    });
  }
  const results = config.results_repository && repoKey(config.results_repository.url);
  const clash = config.subjects.find((s) => repoKey(s.url) === results);
  if (results && clash) {
    f.push({
      severity: "error",
      code: "results.is_subject",
      message: `results_repository points at the read-only subject ${clash.name}; use a separate repository`,
    });
  }
  if (config.compute.gpu_enabled) {
    const paid = config.compute.providers.filter((p) => p === "modal" || p === "salad");
    if (paid.length > 0) {
      f.push({
        severity: "error",
        code: "compute.provider_unavailable",
        message: `GPU providers ${paid.join(", ")} are not implemented yet (Phase 3); only local-sim is available`,
      });
    }
  }
  if (config.approvals.require_for.length > 0 && config.schedule.enabled) {
    f.push({
      severity: "warning",
      code: "approvals.unattended",
      message: `scheduled sessions run with nobody attached; calls to ${config.approvals.require_for.join(", ")} will wait until you approve them with everloop watch`,
    });
  }
  if (config.limits.max_session_minutes > 240) {
    f.push({
      severity: "warning",
      code: "limits.long_session",
      message: "max_session_minutes is a soft limit stated to the agent; the session budget is the only hard stop",
    });
  }
  return f;
}

/** Compare repository URLs regardless of case, a trailing slash or `.git`. */
function repoKey(url: string): string {
  return url.toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
}

function formatZodIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
}
