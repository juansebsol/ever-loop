import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { projectConfigSchema, type ProjectConfig } from "./schema.ts";
import { checkBudgetConfig, type Finding } from "../budget/policy.ts";
import { projectDir, type Paths } from "../paths.ts";

export const CONFIG_FILE = "everloop.yaml";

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

export function listProjects(p: Paths): string[] {
  if (!existsSync(p.projects)) return [];
  return readdirSync(p.projects, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(p.projects, d.name, CONFIG_FILE)))
    .map((d) => d.name)
    .sort();
}

export function parseProjectConfig(text: string, source = CONFIG_FILE): { config: ProjectConfig; findings: Finding[] } {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new ConfigError(`${source}: invalid YAML: ${(e as Error).message}`);
  }
  const result = projectConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new ConfigError(`${source}: invalid project configuration`, formatZodIssues(result.error));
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
      `no project named "${name}"` + (known.length ? ` (known: ${known.join(", ")})` : " (run: everloop create <name>)"),
    );
  }
  const { config, findings } = parseProjectConfig(readFileSync(file, "utf8"), file);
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
      message: "unrestricted networking gives the sandbox full egress; prefer limited with an allowed_hosts list",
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

function formatZodIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
}
