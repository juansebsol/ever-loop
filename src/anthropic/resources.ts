import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { ProjectConfig } from "../config/schema.ts";
import { AGENT_TOOLS } from "../config/schema.ts";
import { usdToCents } from "../budget/policy.ts";

/**
 * Pure functions that translate a project configuration into Managed Agents
 * API requests. Keeping them free of I/O makes the mapping testable and lets
 * `--dry-run` print exactly what would be sent.
 */

type AgentCreate = Anthropic.Beta.Agents.AgentCreateParams;
type EnvironmentCreate = Anthropic.Beta.Environments.EnvironmentCreateParams;
type MemoryStoreCreate = Anthropic.Beta.MemoryStores.MemoryStoreCreateParams;
type SessionCreate = Anthropic.Beta.Sessions.SessionCreateParams;
type DeploymentCreate = Anthropic.Beta.Deployments.DeploymentCreateParams;

export const HARNESS_MOUNT = "/harness.tar.gz";
export const HARNESS_MOUNT_ABSOLUTE = "/mnt/session/uploads/harness.tar.gz";
export const LAB_REPO_MOUNT = "/workspace/lab";

export const METADATA_KEYS = { project: "everloop_project", managedBy: "managed_by" } as const;

export function resourceName(c: ProjectConfig): string {
  return `everloop-${c.name}`;
}

export function fingerprint(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 16);
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function buildEnvironmentParams(c: ProjectConfig): EnvironmentCreate {
  const env = c.environment;
  const packages = Object.fromEntries(Object.entries(env.packages).filter(([, list]) => list.length > 0));
  const hasPackages = Object.keys(packages).length > 0;
  return {
    name: resourceName(c),
    description: `EverLoop sandbox for research project ${c.name}`,
    config: {
      type: "cloud",
      networking:
        env.networking === "unrestricted"
          ? { type: "unrestricted" }
          : {
              type: "limited",
              allowed_hosts: env.allowed_hosts,
              allow_package_managers: env.allow_package_managers,
              allow_mcp_servers: false,
            },
      ...(hasPackages ? { packages: { type: "packages", ...packages } } : {}),
    },
    metadata: { [METADATA_KEYS.project]: c.name, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

export function buildMemoryStoreParams(c: ProjectConfig): MemoryStoreCreate {
  return {
    name: resourceName(c),
    description:
      `Long-term research memory for EverLoop project "${c.name}": objective, state, hypothesis backlog, ` +
      "experiment records and index, failures, discoveries, literature notes, decisions and session journal. " +
      "Start with README.md.",
    metadata: { [METADATA_KEYS.project]: c.name, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/** Permission policy per tool: sandbox-local tools run without prompts unless the project requires approval. */
export function buildToolset(c: ProjectConfig): Anthropic.Beta.Agents.BetaManagedAgentsAgentToolset20260401Params {
  const requireApproval = new Set(c.approvals.require_for);
  const configs = AGENT_TOOLS.map((name) => {
    const isWeb = name === "web_fetch" || name === "web_search";
    const enabled = isWeb ? c.agent.web_research : true;
    const policy = requireApproval.has(name) ? { type: "always_ask" as const } : { type: c.approvals.default_policy };
    return { name, type: name, enabled, permission_policy: policy };
  });
  return {
    type: "agent_toolset_20260401",
    default_config: { enabled: false, permission_policy: { type: c.approvals.default_policy } },
    configs,
  } as Anthropic.Beta.Agents.BetaManagedAgentsAgentToolset20260401Params;
}

export function buildAgentParams(c: ProjectConfig, systemPrompt: string): AgentCreate {
  return {
    name: resourceName(c),
    description: `Autonomous research agent for: ${c.title}`.slice(0, 2048),
    model: { id: c.agent.model, effort: c.agent.effort },
    system: systemPrompt,
    tools: [buildToolset(c)],
    metadata: { [METADATA_KEYS.project]: c.name, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

export interface SessionInputs {
  agentId: string;
  agentVersion?: number;
  environmentId: string;
  memoryStoreId: string;
  harnessFileId?: string;
  labRepoToken?: string;
  kickoff: string;
  title: string;
  trigger: "manual" | "scheduled";
}

export function buildResources(c: ProjectConfig, s: Omit<SessionInputs, "kickoff" | "title" | "trigger" | "agentId" | "agentVersion" | "environmentId">): NonNullable<SessionCreate["resources"]> {
  const resources: NonNullable<SessionCreate["resources"]> = [
    {
      type: "memory_store",
      memory_store_id: s.memoryStoreId,
      access: "read_write",
      instructions:
        "Your research memory. Read README.md, objective.md, state/session-context.md, state/current.md, " +
        "experiments/index.md and failures.md before anything else; update it as you work.",
    },
  ];
  if (s.harnessFileId) {
    resources.push({ type: "file", file_id: s.harnessFileId, mount_path: HARNESS_MOUNT });
  }
  if (c.lab_repository && s.labRepoToken) {
    resources.push({
      type: "github_repository",
      url: c.lab_repository.url,
      authorization_token: s.labRepoToken,
      mount_path: LAB_REPO_MOUNT,
      checkout: { type: "branch", name: c.lab_repository.branch },
    });
  }
  return resources;
}

export function buildSessionParams(c: ProjectConfig, s: SessionInputs): SessionCreate {
  return {
    agent: s.agentVersion ? { type: "agent", id: s.agentId, version: s.agentVersion } : s.agentId,
    environment_id: s.environmentId,
    title: s.title,
    budget: { type: "limit", max_list_cost: { amount: usdToCents(c.budget.session_usd), currency: "USD" } },
    ...(c.agent.async_tools ? { async_tools: { type: "enabled" as const } } : {}),
    resources: buildResources(c, s),
    metadata: { [METADATA_KEYS.project]: c.name, trigger: s.trigger, [METADATA_KEYS.managedBy]: "everloop" },
    initial_events: [{ type: "user.message", content: [{ type: "text", text: s.kickoff }] }],
  };
}

export function buildDeploymentParams(c: ProjectConfig, s: Omit<SessionInputs, "title" | "trigger">): DeploymentCreate {
  return {
    name: `${resourceName(c)}-schedule`,
    description: `Scheduled research sessions for ${c.name}. Each run is capped at $${c.budget.session_usd}.`,
    agent: s.agentVersion ? { type: "agent", id: s.agentId, version: s.agentVersion } : s.agentId,
    environment_id: s.environmentId,
    ...(c.agent.async_tools ? { async_tools: { type: "enabled" as const } } : {}),
    budget: { type: "limit", max_list_cost: { amount: usdToCents(c.budget.session_usd), currency: "USD" } },
    resources: buildResources(c, s),
    // Without `schedule` the deployment is manual-only: it never fires on its own.
    ...(c.schedule.enabled ? { schedule: { type: "cron" as const, expression: c.schedule.cron, timezone: c.schedule.timezone } } : {}),
    initial_events: [{ type: "user.message", content: [{ type: "text", text: s.kickoff }] }],
    metadata: { [METADATA_KEYS.project]: c.name, trigger: "scheduled", [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/** Remove secrets from a request before printing it (dry runs, logs). */
export function redact<T>(params: T): T {
  return JSON.parse(
    JSON.stringify(params, (key, value) => (key === "authorization_token" && typeof value === "string" ? "[redacted]" : value)),
  ) as T;
}
