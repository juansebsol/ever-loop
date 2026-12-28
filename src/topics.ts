import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify } from "yaml";
import { z } from "zod";
import { listProjects, listTopics, loadProject, parseProjectConfig } from "./config/load.ts";
import type { Finding } from "./budget/policy.ts";
import { listFloors } from "./floors.ts";
import { CONFIG_FILE, projectDir, type Paths } from "./paths.ts";
import type { MemoryBackend } from "./memory/backend.ts";
import { NO_DIRECTION } from "./memory/layout.ts";

/**
 * Topics: which one is active, what the owner wants from it, and how new ones
 * are created, by hand or from an idea the exploration topic proposed.
 */

export const EXPLORATION_TOPIC = "exploration";

/** Problem with what the user asked for; the message is meant for the user. */
export class TopicError extends Error {}

// ---------------------------------------------------------------------------
// Active topic

function activeFile(p: Paths): string {
  return join(p.state, "active-topic");
}

/** The topic commands use when none is named: the one last switched to, or the only research topic. */
export function activeTopic(p: Paths): string | null {
  const known = listTopics(p);
  if (existsSync(activeFile(p))) {
    const name = readFileSync(activeFile(p), "utf8").trim();
    if (known.includes(name)) return name;
  }
  const research = known.filter((name) => name !== EXPLORATION_TOPIC);
  return research.length === 1 ? research[0]! : null;
}

export function setActiveTopic(p: Paths, name: string): void {
  mkdirSync(p.state, { recursive: true });
  writeFileSync(activeFile(p), `${name}\n`);
}

/**
 * Split arguments into a topic and the rest. The topic may be left out. More
 * arguments than the command takes is an error, so a mistyped topic name is
 * never silently replaced by the active topic.
 */
export function resolveTopic(p: Paths, args: string[], maxRest = 0): { name: string; rest: string[] } {
  const known = listProjects(p);
  const named = args[0] !== undefined && known.includes(args[0]);
  const rest = named ? args.slice(1) : args;
  if (rest.length > maxRest) {
    const extra = rest.slice(maxRest).map((a) => `"${a}"`).join(" ");
    throw new TopicError(`unexpected ${extra} (topics: ${known.join(", ") || "none"}; put text with spaces in quotes)`);
  }
  if (named) return { name: args[0]!, rest };
  const active = activeTopic(p);
  if (!active) throw new TopicError(`name a topic, or choose one with: everloop topic switch <name> (topics: ${known.join(", ") || "none"})`);
  return { name: active, rest };
}

// ---------------------------------------------------------------------------
// Direction

const DIRECTION_HEADER = `# Direction from the owner

The first entry is in force and outranks the backlog. Older entries are
history, kept for context only.
`;

function directionFile(topicDir: string): string {
  return join(topicDir, "direction.md");
}

/** The owner's direction, as kept in its folder, `direction.md`, and copied to memory. */
export function readDirection(topicDir: string): string {
  const file = directionFile(topicDir);
  return existsSync(file) ? readFileSync(file, "utf8") : NO_DIRECTION;
}

/** Put a new direction on top of the earlier ones and return the whole file. */
export function addDirection(topicDir: string, text: string, now = new Date()): string {
  const file = directionFile(topicDir);
  const previous = existsSync(file) ? readFileSync(file, "utf8") : "";
  const firstEntry = previous.search(/^## /m);
  const history = firstEntry >= 0 ? previous.slice(firstEntry).trim() : "";
  const stamp = `${now.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const next = [DIRECTION_HEADER, `## ${stamp}\n\n${text.trim()}\n`, ...(history ? [`${history}\n`] : [])].join("\n");
  writeFileSync(file, next);
  return next;
}

/** Whether the owner gave a direction after a moment. A team that began before has read the older one. */
export function directedSince(topicDir: string, at: string): boolean {
  const stamp = /^## (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/m.exec(readDirection(topicDir));
  return stamp !== null && `${stamp[1]}T${stamp[2]}` >= at.slice(0, 16);
}

/** One more wish, beside what is in force already: a new entry alone would end that. */
export function extendDirection(topicDir: string, text: string, now = new Date()): string {
  const file = directionFile(topicDir);
  const [, current] = (existsSync(file) ? readFileSync(file, "utf8") : "").split(/^## .*\n/m);
  return addDirection(topicDir, current?.trim() ? `${current.trim()}\n\nAlso: ${text.trim()}` : text, now);
}

// ---------------------------------------------------------------------------
// Ideas proposed by the exploration topic

export const IDEAS_PATH = "/ideas/shortlist.json";

const line = (max: number) => z.string().trim().min(1).max(max);

export const ideaSchema = z.object({
  id: z.string().regex(/^IDEA-\d{3,}$/),
  // Repaired instead of refused: a short name with a mistake must not hide the idea.
  slug: z.string().transform((s) => {
    const name = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "");
    return (/^[a-z]/.test(name) ? name : `idea-${name}`).slice(0, 48).replace(/-$/, "");
  }),
  title: line(200),
  /** The paper it starts from and what it showed. Ideas from before exploring started from papers lack it. */
  builds_on: line(2000).optional(),
  objective: z.string().trim().min(20).max(4000),
  research_question: z.string().trim().min(10).max(2000),
  why: line(2000),
  first_experiment: line(2000),
  risks: line(2000),
  needs_gpu: z.boolean(),
  estimated_sessions: z.number().int().min(1).max(500),
  /** 1 (weak) to 10 (strong), as judged by the manager. */
  score: z.number().min(1).max(10),
  proposed_at: z.string(),
  sources: z.array(z.object({ title: line(500), url: z.string().regex(/^https?:\/\//) })).max(50),
});

export type Idea = z.infer<typeof ideaSchema>;

/** Parse the shortlist an agent wrote. Entries that do not match are reported, not dropped silently. */
export function parseIdeas(text: string): { ideas: Idea[]; problems: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ideas: [], problems: [`the shortlist is not valid JSON: ${(e as Error).message}`] };
  }
  const list = (raw as { ideas?: unknown } | null)?.ideas;
  if (!Array.isArray(list)) return { ideas: [], problems: ["the shortlist has no `ideas` list"] };
  const ideas: Idea[] = [];
  const problems: string[] = [];
  list.forEach((entry, i) => {
    const r = ideaSchema.safeParse(entry);
    if (r.success) ideas.push(r.data);
    else problems.push(`entry ${i + 1}: ${r.error.issues.map((x) => `${x.path.join(".") || "entry"} ${x.message}`).join("; ")}`);
  });
  return { ideas: ideas.sort((a, b) => b.score - a.score), problems };
}

/** What the owner thinks of the ideas. The next exploration session reads it first. */
export const FEEDBACK_PATH = "/ideas/feedback.json";

const markSchema = z.object({
  id: z.string(),
  /** Kept, because an idea that is not wanted leaves the shortlist. */
  title: z.string(),
  verdict: z.enum(["more", "no"]),
  note: z.string().optional(),
  at: z.string(),
});

export type IdeaMark = z.infer<typeof markSchema>;

export const VERDICT_TEXT: Record<IdeaMark["verdict"], string> = { more: "more like this", no: "not for me" };

export function parseMarks(text: string | null): { marks: IdeaMark[]; problems: string[] } {
  if (text === null) return { marks: [], problems: [] };
  try {
    return { marks: z.object({ feedback: z.array(markSchema) }).parse(JSON.parse(text)).feedback, problems: [] };
  } catch {
    return { marks: [], problems: [`your marks on the ideas (${FEEDBACK_PATH} in memory)`] };
  }
}

/** Set the owner's mark on an idea, or remove it when there is no verdict. */
export async function markIdea(memory: MemoryBackend, idea: Idea, verdict: IdeaMark["verdict"] | null, note?: string): Promise<IdeaMark | null> {
  const { marks, problems } = parseMarks(await memory.read(FEEDBACK_PATH));
  if (problems.length) throw new TopicError(`nothing was saved, because the earlier marks (${FEEDBACK_PATH} in memory) cannot be read`);
  const mark = verdict && { id: idea.id, title: idea.title, verdict, ...(note?.trim() ? { note: note.trim() } : {}), at: new Date().toISOString().slice(0, 10) };
  await memory.write(FEEDBACK_PATH, JSON.stringify({ feedback: [...marks.filter((m) => m.id !== idea.id), ...(mark ? [mark] : [])] }, null, 2) + "\n");
  return mark;
}

export function markText(mark: IdeaMark): string {
  return `${VERDICT_TEXT[mark.verdict]}${mark.note ? `: ${mark.note}` : ""}`;
}

/** Best first, with those the owner does not want at the end. */
export function orderIdeas(ideas: Idea[], marks: IdeaMark[]): Idea[] {
  const unwanted = new Set(marks.filter((m) => m.verdict === "no").map((m) => m.id));
  return [...ideas.filter((i) => !unwanted.has(i.id)), ...ideas.filter((i) => unwanted.has(i.id))];
}

// ---------------------------------------------------------------------------
// Creating topics

export interface NewTopic {
  name: string;
  title: string;
  objective: string;
  research_question: string;
  /** Starting backlog, copied into the topic's memory. */
  backlog?: string;
}

export function topicFromIdea(idea: Idea, name = idea.slug): NewTopic {
  const sources = idea.sources.map((s) => `- [${s.title}](${s.url})`).join("\n");
  return {
    name,
    title: idea.title,
    objective: idea.objective,
    research_question: idea.research_question,
    backlog: `# Hypothesis backlog

Ordered by priority. Each item: hypothesis, why it is promising, the cheapest
test that could falsify it, and an estimated cost.

## First experiment, as proposed in ${idea.id}

${idea.first_experiment}

${idea.builds_on ? `- **Builds on**: ${idea.builds_on}\n` : ""}- **Why it looked promising**: ${idea.why}
- **Known risks**: ${idea.risks}

Sources found during exploration (not yet checked in depth):

${sources || "- none recorded"}
`,
  };
}

export function createTopic(p: Paths, topic: NewTopic): { file: string; findings: Finding[] } {
  const dir = projectDir(p, topic.name);
  const file = join(dir, CONFIG_FILE);
  if (existsSync(file)) throw new TopicError(`topic ${topic.name} already exists (${file})`);
  if (!listFloors(p).some((f) => f.work === "research")) throw new TopicError("research needs a floor of its own. Add one first");
  const body = stringify(
    { name: topic.name, title: topic.title, objective: topic.objective, research_question: topic.research_question },
    { lineWidth: 80 },
  );
  const text = `# The team comes from the floor for research. Budget, schedule and
# results repository come from lab.yaml.
# Anything set here overrides it for this topic.
${body}
# Optional: repositories the team may read but never change.
subjects: []
`;
  // Validate before writing, so a bad name or a too short goal leaves nothing behind.
  const { findings } = parseProjectConfig(p, text, file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, text);
  if (topic.backlog) {
    mkdirSync(join(dir, "memory-seed", "state"), { recursive: true });
    writeFileSync(join(dir, "memory-seed", "state", "backlog.md"), topic.backlog);
  }
  return { file, findings };
}

/** Titles of the other topics, so exploration does not propose them again. Builds can be client work, so they are not mentioned. */
export function otherTopics(p: Paths, except: string): string[] {
  return listTopics(p)
    .filter((name) => name !== except)
    .map((name) => {
      try {
        return `${name}: ${loadProject(p, name).config.title}`;
      } catch {
        return name;
      }
    });
}
