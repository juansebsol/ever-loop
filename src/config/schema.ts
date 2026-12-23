import { z } from "zod";

/**
 * Schema for a topic: `topics/<name>/everloop.yaml` merged over the shared
 * `lab.yaml` (see load.ts). The code calls a topic a "project".
 *
 * Every setting here maps to something EverLoop can actually enforce or pass
 * to a provider. Settings that are enforced only by the agent's instructions
 * (soft limits) are named and documented as such in docs/budget-management.md.
 */

export const MODEL_IDS = [
  "claude-opus-5-6",
  "claude-opus-5-5",
  "claude-sonnet-5-6",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
  "claude-fable-5-2",
] as const;

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

/** Tools of `agent_toolset_20260401`. */
export const AGENT_TOOLS = ["bash", "read", "write", "edit", "glob", "grep", "web_fetch", "web_search"] as const;

export const GPU_PROVIDER_IDS = ["local-sim", "modal", "salad", "local-rtx"] as const;

const slug = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,47}$/, "use lowercase letters, digits and dashes (2-48 chars, starting with a letter)");

const usd = z.number().nonnegative().finite();

const hostname = z
  .string()
  .regex(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i, "expected a hostname such as arxiv.org or *.github.com");

const teamMember = (model: (typeof MODEL_IDS)[number], effort: (typeof EFFORT_LEVELS)[number]) => ({
  model: z.enum(MODEL_IDS).default(model),
  effort: z.enum(EFFORT_LEVELS).default(effort),
});

/** How many of a role may work at once. Soft: the manager is told, the session budget is the hard stop. */
const headcount = (count: number) => z.number().int().min(1).max(5).default(count);

export const projectConfigSchema = z
  .object({
    name: slug,
    title: z.string().min(1).max(200),
    objective: z.string().min(20).max(20_000),
    /** Required, except for a build. */
    research_question: z.string().min(10).max(2000).optional(),

    /**
     * `research` runs experiments on the topic; `explore` looks for new topics to
     * propose; `build` plans something and makes it.
     */
    mode: z.enum(["research", "explore", "build"]).default("research"),

    /** Only for `mode: build`; `objective` says what to build. */
    build: z
      .object({
        /** Its folder in the results repository; "." when the repository is only for this build. */
        folder: z.string().regex(/^(\.|[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*)$/, "use lowercase letters, digits, dashes and slashes, or a single dot"),
        /** Stop after the plan and wait for the owner's yes, instead of going from start to finish. */
        ask_first: z.boolean().default(false),
        /** What it must have or never do. */
        must_have: z.string().max(4000).optional(),
        /** Sites, apps or styles the owner likes. */
        style: z.string().max(4000).optional(),
      })
      .strict()
      .optional(),

    team: z
      .object({
        manager: z.object(teamMember("claude-opus-5-6", "high")).strict().prefault({}),
        researchers: z.object({ count: headcount(2), ...teamMember("claude-sonnet-5-6", "medium") }).strict().prefault({}),
        developers: z.object({ count: headcount(2), ...teamMember("claude-opus-5-6", "high") }).strict().prefault({}),
        /** Designers and testers work only on builds. */
        designers: z.object({ count: headcount(1), ...teamMember("claude-opus-5-6", "high") }).strict().prefault({}),
        testers: z.object({ count: headcount(1), ...teamMember("claude-sonnet-5-6", "high") }).strict().prefault({}),
      })
      .strict()
      .prefault({}),

    agent: z
      .object({
        provider: z.literal("anthropic").default("anthropic"),
        execution: z.literal("managed").default("managed"),
        web_research: z.boolean().default(true),
        async_tools: z.boolean().default(true),
      })
      .strict()
      .prefault({}),

    budget: z
      .object({
        /** Hard cap per session for the whole team, enforced by the platform (`budget.max_list_cost`). */
        session_usd: usd.min(0.5).max(100),
        /** Daily ceiling for all topics together. Enforced by preflight checks and by schedule math. */
        daily_usd: usd,
        /** Monthly ceiling for Anthropic spend by all topics together. */
        monthly_usd: usd,
        /** Monthly ceiling for external GPU spend by this project. */
        gpu_monthly_usd: usd.default(0),
        /** Monthly Anthropic credits available to the whole organization (informational). */
        anthropic_monthly_credits_usd: usd.optional(),
      })
      .strict(),

    limits: z
      .object({
        /** Soft limit, stated in the session kickoff and checked in reports. */
        max_experiments_per_session: z.number().int().min(1).max(20).default(3),
        /** Soft limit, stated in the session kickoff. The hard limit is the session budget. */
        max_session_minutes: z.number().int().min(10).max(600).default(90),
      })
      .strict()
      .prefault({}),

    schedule: z
      .object({
        enabled: z.boolean().default(false),
        timezone: z.string().default("UTC"),
        cron: z.string().default("0 6,18 * * *"),
      })
      .strict()
      .prefault({}),

    compute: z
      .object({
        cpu_enabled: z.boolean().default(true),
        gpu_enabled: z.boolean().default(false),
        providers: z.array(z.enum(GPU_PROVIDER_IDS)).default(["local-sim"]),
      })
      .strict()
      .prefault({}),

    constraints: z
      .object({
        target_vram_gb: z.array(z.number().positive()).default([]),
        preferred_language: z.string().optional(),
        local_inference: z.boolean().default(false),
        licenses_allowed: z.array(z.string()).default([]),
        notes: z.array(z.string()).default([]),
      })
      .strict()
      .prefault({}),

    environment: z
      .object({
        networking: z.enum(["limited", "unrestricted"]).default("limited"),
        allowed_hosts: z.array(hostname).max(256).default([]),
        allow_package_managers: z.boolean().default(true),
        packages: z
          .object({
            pip: z.array(z.string()).default([]),
            apt: z.array(z.string()).default([]),
            cargo: z.array(z.string()).default([]),
            npm: z.array(z.string()).default([]),
          })
          .strict()
          .prefault({}),
      })
      .strict()
      .prefault({}),

    harness: z
      .object({
        /** Path (relative to the repository root) of the trusted experiment harness. */
        path: z.string().min(1),
        /** Command a developer runs to install the harness inside the sandbox. */
        install: z.string().default("python -m pip install -e ."),
      })
      .strict()
      .optional(),

    /** Where the manager publishes finished work, one folder per topic. */
    results_repository: z
      .object({
        url: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, "expected https://github.com/<owner>/<repository>"),
        branch: z.string().default("main"),
        /** Name of the environment variable holding a fine-grained PAT for this repo only. */
        token_env: z.string().default("EVERLOOP_GITHUB_TOKEN"),
      })
      .strict()
      .optional(),

    approvals: z
      .object({
        /**
         * Policy for tools not listed in `require_for`.
         *  - always_allow: calls run without review. Safe only because the sandbox holds no
         *    secrets and egress is limited to an allowlist. Never stalls unattended runs.
         *  - auto: the platform evaluates each call and may deny it or pause it for approval;
         *    a paused call waits until someone answers (everloop watch).
         */
        default_policy: z.enum(["always_allow", "auto"]).default("always_allow"),
        /** Tools whose every call waits for a human decision (`always_ask`). */
        require_for: z.array(z.enum(AGENT_TOOLS)).default([]),
      })
      .strict()
      .prefault({}),

    subjects: z
      .array(
        z
          .object({
            name: slug,
            url: z.string().url(),
            access: z.literal("read-only").default("read-only"),
            notes: z.string().optional(),
          })
          .strict(),
      )
      .default([]),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.mode !== "build" && !c.research_question) ctx.addIssue({ code: "custom", path: ["research_question"], message: "required" });
    if ((c.mode === "build") !== Boolean(c.build)) ctx.addIssue({ code: "custom", path: ["build"], message: "belongs to mode: build, and is required there" });
  });

export type ProjectConfig = z.infer<typeof projectConfigSchema>;
export type ProjectConfigInput = z.input<typeof projectConfigSchema>;
