import { existsSync } from "node:fs";
import { planSchedule } from "../../src/anthropic/deployments.ts";
import { codePlace, filesDir } from "../../src/builds.ts";
import { resultsToken } from "../../src/cli/commands.ts";
import { clean } from "../../src/cli/live/text.ts";
import { listBuilds, listTopics, loadProject } from "../../src/config/load.ts";
import { loadLedger } from "../../src/experiments/ledger.ts";
import { layoutFor, PLAN_PATH } from "../../src/memory/layout.ts";
import { isActive } from "../../src/anthropic/sessions.ts";
import { ROLES, rolesOf, type Role } from "../../src/anthropic/resources.ts";
import { listRules, ROLE_PLURAL } from "../../src/rules.ts";
import { readState } from "../../src/state.ts";
import { activeTopic, EXPLORATION_TOPIC, FEEDBACK_PATH, IDEAS_PATH, orderIdeas, parseIdeas, parseMarks, readDirection } from "../../src/topics.ts";
import type { Office } from "./office.ts";
import type { BuildInfo, BuildRow, IdeaRow, Page } from "./types.ts";

/** What the panels of the office show. Nothing here changes anything. */

type Query = URLSearchParams;

function need(q: Query, key: string): string {
  const value = q.get(key);
  if (!value) throw new Error(`${key} is missing`);
  return value;
}

/** What a command prints, as a page. The browser names a page, never a command. */
const output = (title: string, argv: (o: Office, q: Query) => string[], kind: Page["kind"] = "text") => async (o: Office, q: Query): Promise<Page> => ({ title, kind, text: await o.run(argv(o, q)) });

const project = (o: Office) => {
  if (!o.project) throw new Error("there is no topic yet; create one first");
  return o.project.config.name;
};

const PAGES: Record<string, (o: Office, q: Query) => Promise<Page>> = {
  brief: async (o, q) => ({ title: "Brief", kind: "markdown", text: o.say(clean(await o.brief(q.get("session") ?? undefined))) }),
  note: async (o, q) => {
    const path = need(q, "path");
    const text = await o.memory(need(q, "topic")).read(path);
    if (text === null) throw new Error(`${path} is gone`);
    return { title: path.slice(1), kind: path.endsWith(".md") ? "markdown" : "text", text: clean(text) };
  },
  direction: async (o, q) => ({ title: "Direction", kind: "markdown", text: readDirection(loadProject(o.paths, need(q, "topic")).dir) }),
  report: output("Report", (_o, q) => ["report", need(q, "topic")], "markdown"),
  experiment: output("Experiment", (_o, q) => ["results", need(q, "topic"), need(q, "id")]),
  audit: output("All experiments, with checks", (_o, q) => ["experiments", need(q, "topic"), "--audit"]),
  costs: output("Spending per session", (o) => ["costs", project(o)]),
  doctor: output("Check that everything works", (o) => ["doctor", ...(o.project ? [project(o)] : [])]),
  schedule: output("Plan for automatic sessions", (_o, q) => ["schedule", need(q, "topic")]),
  status: output("Overview of team and sessions", (o) => ["status", project(o)]),
  "update-plan": output("What an update would change", (o) => ["provision", project(o), "--dry-run"]),
  instructions: output("Instructions", (o, q) => {
    const role = need(q, "role");
    if (!rolesOf(o.project!.config).includes(role as Role)) throw new Error(`this team has no ${role}`);
    return ["prompt", project(o), role];
  }, "markdown"),
  preview: output("Preview, not sent", (o) => ["run", project(o), "--dry-run"]),
  agents: output("Agents in your account", () => ["agents"]),
  login: output("Sign-in to Anthropic", () => ["login"]),
  init: output("Where things are stored", () => ["init"]),
  providers: output("GPU options and prices", () => ["providers"]),
  "gpu-try": output("GPU queue, simulated", () => ["providers", "simulate"]),
};

export async function readPage(o: Office, q: Query): Promise<Page> {
  const page = PAGES[need(q, "name")];
  if (!page) throw new Error("there is no such page");
  return page(o, q);
}

const LISTS = {
  sessions: async (o: Office) => o.rows(),

  notes: async (o: Office, q: Query) => {
    const { config } = loadProject(o.paths, need(q, "topic"));
    const about = new Map(layoutFor(config).map((l) => [l.path, l.purpose]));
    const files = await o.memory(config.name).list("/");
    return files.map((f) => ({
      path: f.path,
      about: about.get(f.path) ?? (f.path.startsWith("/journal/") ? "Brief of one session" : f.path.startsWith("/experiments/") ? "Record of one experiment" : /^\/(literature|notes)\//.test(f.path) ? "What a researcher found out" : ""),
    }));
  },

  experiments: async (o: Office, q: Query) => {
    const { records, invalid } = await loadLedger(o.memory(need(q, "topic")));
    return {
      records: records.toReversed().map((r) => ({ id: r.id, verdict: r.outcome.verdict === "not_evaluated" ? r.status : r.outcome.verdict, question: clean(r.research_question) })),
      unreadable: invalid.length,
    };
  },

  ideas: async (o: Office): Promise<{ ideas: IdeaRow[]; problem: string | null }> => {
    if (!listTopics(o.paths).includes(EXPLORATION_TOPIC) || !readState(o.paths, EXPLORATION_TOPIC).memory_store_id) return { ideas: [], problem: null };
    const memory = o.memory(EXPLORATION_TOPIC);
    const [text, said] = await Promise.all([memory.read(IDEAS_PATH), memory.read(FEEDBACK_PATH)]);
    const { ideas, problems } = text === null ? { ideas: [], problems: [] } : parseIdeas(clean(text));
    const mine = parseMarks(said);
    problems.push(...mine.problems);
    const marks = new Map(mine.marks.map((m) => [m.id, m]));
    return {
      ideas: orderIdeas(ideas, mine.marks).map((i) => {
        const mark = marks.get(i.id);
        return {
          id: i.id,
          title: i.title,
          score: i.score,
          facts: `About ${i.estimated_sessions} sessions, ${i.needs_gpu ? "needs a GPU" : "no GPU needed"}, found ${i.proposed_at}`,
          sections: [
            ...(i.builds_on ? [["Builds on", i.builds_on] as [string, string]] : []),
            ["Goal", i.objective],
            ["Question", i.research_question],
            ["Why", i.why],
            ["First test", i.first_experiment],
            ["Risks", i.risks],
          ],
          sources: i.sources,
          mark: mark ? { verdict: mark.verdict, note: mark.note } : null,
        };
      }),
      problem: problems.length ? `Something here cannot be read: ${problems.join("; ")}.` : null,
    };
  },

  builds: async (o: Office): Promise<BuildRow[]> => {
    const newest = (name: string) => o.sessions.find((s) => s.topic === name)?.createdAt ?? "~"; // one without a session is new
    return listBuilds(o.paths)
      .sort((a, b) => newest(b).localeCompare(newest(a)))
      .map((name) => {
        try {
          return { name, title: loadProject(o.paths, name).config.title, state: buildState(o, name) };
        } catch (e) {
          return { name, title: name, state: "its settings have a problem", problem: (e as Error).message };
        }
      });
  },

  build: async (o: Office, q: Query): Promise<BuildInfo> => {
    const name = need(q, "name");
    const { config, dir } = loadProject(o.paths, name);
    const sessions = o.sessions.filter((s) => s.topic === name);
    const spent = sessions.reduce((sum, s) => sum + (s.listCostUsd ?? 0), 0);
    const plan = readState(o.paths, name).memory_store_id ? await o.memory(name).read(PLAN_PATH) : null;
    return {
      name,
      title: config.title,
      facts: `${buildState(o, name)}${spent ? `, $${spent.toFixed(2)} spent in the last month` : ""}`,
      sections: [
        ["You asked for", config.objective.trim()],
        ...(config.build!.must_have ? [["It must", config.build!.must_have.trim()] as [string, string]] : []),
        ...(config.build!.style ? [["You like", config.build!.style.trim()] as [string, string]] : []),
        ...(existsSync(filesDir(dir)) ? [["Your files", filesDir(dir)] as [string, string]] : []),
        ["The code", codePlace(config)],
      ],
      plan: plan && clean(plan).replace(/^#\s+.*\n+/, ""),
      needsApproval: o.approval(name) === "needed",
      running: sessions.some(isActive),
      lastSession: sessions[0]?.id ?? null,
    };
  },

  preview: async (o: Office, q: Query) => o.preview(need(q, "name")),
  screen: async (o: Office, q: Query) => (await o.screens(need(q, "session"))).text(need(q, "id")),

  rules: async (o: Office) => ROLES.map((role) => ({ role, who: ROLE_PLURAL[role], rules: listRules(o.paths, role) })),

  topics: async (o: Office) => {
    const active = activeTopic(o.paths);
    return listTopics(o.paths).map((name) => {
      let title = "its settings have a problem";
      try {
        title = loadProject(o.paths, name).config.title;
      } catch {
        // Said in the title.
      }
      return { name, title, active: name === active };
    });
  },

  schedule: async (o: Office, q: Query) => {
    const loaded = loadProject(o.paths, need(q, "topic"));
    const { schedule } = loaded.config;
    const plan = planSchedule(o.paths, loaded, resultsToken(loaded));
    return { enabled: schedule.enabled, cron: schedule.cron, timezone: schedule.timezone, monthlyUsd: plan.exposure.monthlyUsd, errors: plan.errors.map((e) => o.say(e)) };
  },

  roles: async (o: Office) => (o.project ? [...rolesOf(o.project.config)] : []),
  ready: async (o: Office, q: Query) => o.ready(need(q, "topic")),
};

export type Lists = { [K in keyof typeof LISTS]: Awaited<ReturnType<(typeof LISTS)[K]>> };

export async function readList(o: Office, q: Query): Promise<unknown> {
  const name = need(q, "name");
  // "build" needs the name of the build too, so that one is called `of`.
  if (!Object.hasOwn(LISTS, name)) throw new Error("there is no such list");
  const args = new URLSearchParams(q);
  if (q.has("of")) args.set("name", q.get("of")!);
  return LISTS[name as keyof typeof LISTS](o, args);
}

function buildState(o: Office, name: string): string {
  const last = o.sessions.find((s) => s.topic === name);
  if (!last) return "Not started";
  const planning = o.approval(name) === "needed";
  if (isActive(last)) return planning ? "Planning now" : "Being built now";
  return planning ? "Waiting for your answer to the plan" : `Last worked on ${new Date(last.createdAt).toLocaleDateString("en-US", { timeZone: o.timeZone, month: "short", day: "numeric" })}`;
}

