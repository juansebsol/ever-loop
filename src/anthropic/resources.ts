import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import type { ProjectConfig } from "../config/schema.ts";
import { AGENT_TOOLS } from "../config/schema.ts";
import type { ProjectState } from "../state.ts";
import { usdToCents } from "../budget/policy.ts";

/**
 * Pure functions that translate a topic's configuration into Managed Agents
 * API requests. Keeping them free of I/O makes the mapping testable and lets
 * `--dry-run` print exactly what would be sent.
 */

type AgentCreate = Anthropic.Beta.Agents.AgentCreateParams;
type EnvironmentCreate = Anthropic.Beta.Environments.EnvironmentCreateParams;
type MemoryStoreCreate = Anthropic.Beta.MemoryStores.MemoryStoreCreateParams;
type SessionCreate = Anthropic.Beta.Sessions.SessionCreateParams;
type DeploymentCreate = Anthropic.Beta.Deployments.DeploymentCreateParams;

/** Where the harness, or the files of a build, are mounted, below `/mnt/session/uploads`. */
export function attachmentMount(c: ProjectConfig): string {
  return c.mode === "build" ? "/files.tar.gz" : "/harness.tar.gz";
}
export const RESULTS_MOUNT = "/workspace/results";

export const METADATA_KEYS = { topic: "everloop_topic", role: "everloop_role", managedBy: "managed_by" } as const;

/**
 * The team. Sessions run the manager; it calls on the others, several
 * copies at a time if needed. All of them share one sandbox and one budget.
 */
export type TeamRole = "researcher" | "designer" | "developer" | "tester";
export type Role = "manager" | TeamRole;
export const ROLES = ["manager", "researcher", "designer", "developer", "tester"] as const satisfies readonly Role[];

/** Whom the manager can call on. Only builds need designers and testers. */
export function teamRoles(c: ProjectConfig): readonly TeamRole[] {
  return c.mode === "build" ? ["researcher", "designer", "developer", "tester"] : ["researcher", "developer"];
}

export function rolesOf(c: ProjectConfig): readonly Role[] {
  return ["manager", ...teamRoles(c)];
}

const TEAM_KEYS = { researcher: "researchers", designer: "designers", developer: "developers", tester: "testers" } as const satisfies Record<TeamRole, keyof ProjectConfig["team"]>;

/** Model, effort and count of a team member. */
export function memberSettings(c: ProjectConfig, role: TeamRole): ProjectConfig["team"]["researchers"] {
  return c.team[TEAM_KEYS[role]];
}

/** Tools per role. Researchers get no shell, so they cannot run code or push to the results repository. Testers judge what is there. */
const ROLE_TOOLS: Record<Role, ReadonlySet<string>> = {
  manager: new Set(AGENT_TOOLS),
  researcher: new Set(["read", "write", "edit", "glob", "grep", "web_fetch", "web_search"]),
  designer: new Set(AGENT_TOOLS),
  developer: new Set(["bash", "read", "write", "edit", "glob", "grep", "web_fetch"]),
  tester: new Set(["bash", "read", "write", "glob", "grep"]),
};

export function resourceName(c: ProjectConfig): string {
  return `everloop-${c.name}`;
}

/** The manager sees these names and uses them to pick whom to call. */
export function agentName(c: ProjectConfig, role: Role): string {
  return `${resourceName(c)}-${role}`;
}

function modelFor(c: ProjectConfig, role: Role): { id: string; effort: ProjectConfig["team"]["manager"]["effort"] } {
  const m = role === "manager" ? c.team.manager : memberSettings(c, role);
  return { id: m.model, effort: m.effort };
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
    description: `EverLoop sandbox for topic ${c.name}`,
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
    metadata: { [METADATA_KEYS.topic]: c.name, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

export function buildMemoryStoreParams(c: ProjectConfig): MemoryStoreCreate {
  return {
    name: resourceName(c),
    description:
      c.mode === "build"
        ? `Long-term memory of the EverLoop build "${c.name}": what the owner wants, the plan and whether it is approved, state, notes, decisions and session journal. Start with README.md.`
        : `Long-term research memory for EverLoop topic "${c.name}": objective, direction, state, hypothesis backlog, ` +
          "experiment records and index, failures, discoveries, literature notes, decisions and session journal. " +
          "Start with README.md.",
    metadata: { [METADATA_KEYS.topic]: c.name, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/** Permission policy per tool: sandbox-local tools run without prompts unless the topic requires approval. */
export function buildToolset(c: ProjectConfig, role: Role): Anthropic.Beta.Agents.BetaManagedAgentsAgentToolset20260401Params {
  const requireApproval = new Set(c.approvals.require_for);
  const configs = AGENT_TOOLS.map((name) => {
    const isWeb = name === "web_fetch" || name === "web_search";
    const enabled = ROLE_TOOLS[role].has(name) && (!isWeb || c.agent.web_research);
    const policy = requireApproval.has(name) ? { type: "always_ask" as const } : { type: c.approvals.default_policy };
    return { name, type: name, enabled, permission_policy: policy };
  });
  return {
    type: "agent_toolset_20260401",
    default_config: { enabled: false, permission_policy: { type: c.approvals.default_policy } },
    configs,
  } as Anthropic.Beta.Agents.BetaManagedAgentsAgentToolset20260401Params;
}

const BUILD_DESCRIPTIONS: Record<Role, (c: ProjectConfig) => string> = {
  manager: (c) => `Leads the team that builds: ${c.title}. Plans, delegates, checks results by using them and publishes.`,
  researcher: () =>
    "Finds out what a decision needs: comparable products, documentation, tools, facts. Cannot run code. " +
    "Give it one self-contained question, what to read or avoid, a limit on the number of sources, and the file to write.",
  designer: () =>
    "Decides how the product looks, reads and feels: sketches, the design developers follow, and a look at finished screens. " +
    "Give it who the product is for, the owner's wishes and files, the briefs to read, and what to deliver.",
  developer: () =>
    "Builds one part of the product completely, tries it out and reports what works. " +
    "Give it the folder, what the part must do, the files it may change, the design to follow, and how to check it.",
  tester: () =>
    "Tries out a finished part as its user would and reports what is wrong. Did not build it and changes nothing. " +
    "Give it how to start the product, what the part is for, the checklist items to try, and the design to compare with.",
};

const DESCRIPTIONS: Partial<typeof BUILD_DESCRIPTIONS> = {
  manager: (c) => `Research manager for: ${c.title}. Plans, delegates, checks results and publishes.`,
  researcher: () =>
    "Reads papers, documentation, datasets and existing code, and writes a cited brief. Cannot run code. " +
    "Give it one self-contained question, what to read or avoid, a limit on the number of sources, and the file to write.",
  developer: () =>
    "Implements and runs one experiment or feasibility check and reports measured results. " +
    "Give it the experiment id, the frozen definition, the brief to read, its working directory, and the time limit.",
};

export function buildAgentParams(c: ProjectConfig, role: Role, systemPrompt: string, team: ProjectState["team"] = {}): AgentCreate {
  return {
    name: agentName(c, role),
    description: ((c.mode === "build" ? undefined : DESCRIPTIONS[role]) ?? BUILD_DESCRIPTIONS[role])(c).slice(0, 2048),
    model: modelFor(c, role),
    system: systemPrompt,
    tools: [buildToolset(c, role)],
    ...(role === "manager" ? { multiagent: buildTeam(c, team) } : {}),
    metadata: { [METADATA_KEYS.topic]: c.name, [METADATA_KEYS.role]: role, [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/**
 * The manager may call only on the listed agents, at pinned versions. Agents
 * it would invent itself and dynamic workflows are switched off, because both
 * can start many more agents than the team in the configuration.
 */
function buildTeam(c: ProjectConfig, team: ProjectState["team"]): NonNullable<AgentCreate["multiagent"]> {
  return {
    type: "multiagent_20261001",
    subagents: {
      type: "enabled",
      predefined_agents: teamRoles(c).map((role) => {
        const agent = team[role];
        return agent ? { type: "agent" as const, id: agent.id, version: agent.version } : `<${role} id, after provision>`;
      }),
      inline_agents: { type: "disabled" },
    },
    workflows: { type: "disabled" },
  };
}

export interface SessionInputs {
  agentId: string;
  agentVersion?: number;
  environmentId: string;
  memoryStoreId: string;
  /** The uploaded harness, or the files of a build. */
  attachmentId?: string;
  resultsToken?: string;
  /** Overrides budget.session_usd for one session. */
  capUsd?: number;
  kickoff: string;
  title: string;
  trigger: "manual" | "scheduled";
}

export function buildResources(c: ProjectConfig, s: Pick<SessionInputs, "memoryStoreId" | "attachmentId" | "resultsToken">): NonNullable<SessionCreate["resources"]> {
  const resources: NonNullable<SessionCreate["resources"]> = [
    {
      type: "memory_store",
      memory_store_id: s.memoryStoreId,
      access: "read_write",
      instructions:
        `The ${c.mode === "build" ? "memory of this build" : "topic's research memory"}. Read README.md first: it lists what to read before anything else and who ` +
        "writes which file. Update it as you work.",
    },
  ];
  if (s.attachmentId) {
    resources.push({ type: "file", file_id: s.attachmentId, mount_path: attachmentMount(c) });
  }
  if (c.results_repository && s.resultsToken) {
    resources.push({
      type: "github_repository",
      url: c.results_repository.url,
      authorization_token: s.resultsToken,
      mount_path: RESULTS_MOUNT,
      checkout: { type: "branch", name: c.results_repository.branch },
    });
  }
  return resources;
}

export function buildSessionParams(c: ProjectConfig, s: SessionInputs): SessionCreate {
  return {
    agent: s.agentVersion ? { type: "agent", id: s.agentId, version: s.agentVersion } : s.agentId,
    environment_id: s.environmentId,
    title: s.title,
    budget: { type: "limit", max_list_cost: { amount: usdToCents(s.capUsd ?? c.budget.session_usd), currency: "USD" } },
    ...(c.agent.async_tools ? { async_tools: { type: "enabled" as const } } : {}),
    resources: buildResources(c, s),
    metadata: { [METADATA_KEYS.topic]: c.name, trigger: s.trigger, [METADATA_KEYS.managedBy]: "everloop" },
    initial_events: [{ type: "user.message", content: [{ type: "text", text: s.kickoff }] }],
  };
}

export function buildDeploymentParams(c: ProjectConfig, s: Omit<SessionInputs, "title" | "trigger" | "capUsd">): DeploymentCreate {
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
    metadata: { [METADATA_KEYS.topic]: c.name, trigger: "scheduled", [METADATA_KEYS.managedBy]: "everloop" },
  };
}

/** Remove secrets from a request before printing it (dry runs, logs). */
export function redact<T>(params: T): T {
  return JSON.parse(
    JSON.stringify(params, (key, value) => (key === "authorization_token" && typeof value === "string" ? "[redacted]" : value)),
  ) as T;
}
