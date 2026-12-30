import { z } from "zod";
import { OFFER_IDS, OFFERS, SERVICES, type MediaKind, type OfferId } from "../media/offers.ts";
import { VOICE_SERVICES } from "../media/voices.ts";

/**
 * Schema for a topic: `topics/<name>/everloop.yaml` merged over its floor and
 * the shared `lab.yaml` (see load.ts). The code calls a topic a "project".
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

/** Agents with instructions of their own in `prompts/`. All others are described by the owner. */
export const READY_MADE = ["researcher", "designer", "developer", "tester"] as const;
export type ReadyMade = (typeof READY_MADE)[number];

/** What an agent the owner described may use, besides reading files. */
export const ABILITIES = ["web", "files", "programs"] as const;
export type Ability = (typeof ABILITIES)[number];

/** What a floor is for: `software` makes websites, apps and tools; `research` works on topics; `anything` takes every other job. */
export const WORK = ["software", "research", "anything"] as const;
export type Work = (typeof WORK)[number];

/** In the office. The ready-made ones have their own. */
export const AGENT_COLORS = ["teal", "pink", "indigo", "olive", "rust", "slate"] as const;

/** A floor has a desk for each of them, and the platform runs at most 25 at once. */
export const MAX_PEOPLE = 12;

export const GPU_PROVIDER_IDS = ["local-sim", "modal", "salad", "local-rtx"] as const;

const slug = z
  .string()
  .regex(/^[a-z][a-z0-9-]{1,47}$/, "use lowercase letters, digits and dashes (2-48 chars, starting with a letter)");

const usd = z.number().nonnegative().finite();

const hostname = z
  .string()
  .regex(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i, "expected a hostname such as arxiv.org or *.github.com");

const thinks = { model: z.enum(MODEL_IDS), effort: z.enum(EFFORT_LEVELS) };

/** The name of a folder in `skills/`. The platform allows no other names. */
export const skillId = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "use lowercase letters, digits and single dashes")
  .refine((s) => !/claude|anthropic/.test(s), 'a name cannot contain "claude" or "anthropic"');

/** What somebody can look up when a task needs it. Every skill takes room in each conversation, so there is a limit. */
const skills = z.array(skillId).max(20, "20 skills are the most one agent can have").optional();

/** The offers for one kind of media, as a choice. */
const offer = (kind: MediaKind) => z.enum(OFFER_IDS.filter((id) => OFFERS[id].kind === kind) as [OfferId, ...OfferId[]]).optional();

/** Who speaks in videos: a voice that reads the script, or only what comes with the clips. */
export const speaksSchema = z.union([
  z.literal("clips"),
  z.object({ service: z.enum(VOICE_SERVICES), id: z.string().regex(/^[\w-]{1,80}$/), name: z.string().min(1).max(100) }).strict(),
]);

/** Which service somebody makes clips, pictures and music with. It has to run programs for that. */
export const mediaSchema = z.object({ clips: offer("clips"), pictures: offer("pictures"), music: offer("music") }).strict();

/** What somebody is called in messages and in the office. */
const personName = z.string().trim().min(1).max(32).regex(/^[\p{L}][\p{L}\d '&/-]*$/u, "use letters, digits and spaces, starting with a letter");

/** `name`: only what the owner sees instead of "Manager". Nothing else goes by it. */
export const managerSchema = z.object({ name: personName.optional(), ...thinks, skills }).strict();

export const agentSchema = z
  .object({
    name: personName,
    /** Works by the ready-made instructions of this role. */
    like: z.enum(READY_MADE).optional(),
    /** What it does, in the owner's words. Needed without `like`; with it, it comes on top. */
    job: z.string().trim().max(8000).optional(),
    /** Only without `like`. */
    can: z.array(z.enum(ABILITIES)).optional(),
    /** How many of it may work at once. Soft: the manager is told, the session budget is the hard stop. */
    count: z.number().int().min(1).max(5).default(1),
    ...thinks,
    skills,
    media: mediaSchema.optional(),
    color: z.enum(AGENT_COLORS).optional(),
  })
  .strict()
  .refine((a) => a.like || (a.job?.length ?? 0) >= 10, { path: ["job"], message: "say in a sentence what it does" });

export type AgentSettings = z.infer<typeof agentSchema>;

/** Ids that mean something else in the state of a topic. */
export const RESERVED_IDS = ["manager", "environment", "harness", "files", "deployment"];

/** Whom the manager can call on, by a short id that never changes. */
export const agentsSchema = z.record(slug, agentSchema).superRefine((agents, ctx) => {
  const names = new Map<string, string>();
  for (const [id, a] of Object.entries(agents)) {
    const name = a.name.toLowerCase();
    if (RESERVED_IDS.includes(id) && id !== "manager") ctx.addIssue({ code: "custom", path: [id], message: `"${id}" cannot be the id of an agent` });
    if (id === "manager" || name === "manager") ctx.addIssue({ code: "custom", path: [id], message: "every floor has one manager already" });
    if (/ \d+$/.test(name)) ctx.addIssue({ code: "custom", path: [id, "name"], message: "a name cannot end with a number: several of the same kind are numbered already" });
    if (names.has(name)) ctx.addIssue({ code: "custom", path: [id, "name"], message: `there is already somebody called ${a.name}` });
    names.set(name, id);
  }
  const people = Object.values(agents).reduce((sum, a) => sum + a.count, 0);
  if (people > MAX_PEOPLE) ctx.addIssue({ code: "custom", message: `a floor has room for ${MAX_PEOPLE} besides the manager, and this would be ${people}` });
});

export const houseRules = z.string().trim().max(8000);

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
        /** Who speaks, if it is a video and the team can make clips. */
        speaks: speaksSchema.optional(),
      })
      .strict()
      .optional(),

    /** The floor its team works on, in `floors/<id>.yaml`. The next three come from there. */
    floor: slug,
    work: z.enum(WORK),
    /** What everyone on the floor has to know. */
    house_rules: houseRules.optional(),
    /** The team hands in videos for the owner's channel. Not a setting: it is filled in from the connection to YouTube. */
    hands_in_videos: z.boolean().default(false),
    /** Somebody on the team writes scripts, so the owner reads them before a video is made. Filled in from the team. */
    hands_in_scripts: z.boolean().default(false),
    /** The services for clips, pictures and music that are connected. Filled in, too. */
    media_services: z.array(z.enum(SERVICES)).default([]),
    /** Whose voices can read a script. Filled in, too. */
    voice_services: z.array(z.enum(VOICE_SERVICES)).default([]),
    /** These are not the settings of one job: the floor's team is made from them, and does all of its jobs. Filled in, too. */
    whole_floor: z.boolean().default(false),

    team: z.object({ manager: managerSchema, agents: agentsSchema }).strict(),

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
        /** The team has the tools for GPUs in Google Colab. Not a setting: it is filled in from the connection to Google. */
        colab: z.boolean().default(false),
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
    if ((c.mode === "build") === (c.work === "research")) ctx.addIssue({ code: "custom", path: ["floor"], message: c.mode === "build" ? "this floor only does research; put the work on another floor" : "topics belong on the research floor" });
    if ((c.mode === "build") !== Boolean(c.build)) ctx.addIssue({ code: "custom", path: ["build"], message: "belongs to mode: build, and is required there" });
  });

export type ProjectConfig = z.infer<typeof projectConfigSchema>;
export type ProjectConfigInput = z.input<typeof projectConfigSchema>;
