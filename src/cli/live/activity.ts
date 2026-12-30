import type Anthropic from "@anthropic-ai/sdk";
import { Seats, type Seat } from "../../anthropic/seats.ts";
import { clean, plain } from "./text.ts";

/**
 * What the team is doing, built from the session's events. The session's own
 * list holds the manager's steps and all messages; the steps of everybody else
 * are only in the list of their own thread.
 */

type SessionEvent = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEvent;
type EventType = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEventType;
type Thread = Anthropic.Beta.Sessions.BetaManagedAgentsSessionThread;

/** Event types worth loading; tool results and usage spans are large and not shown. */
export const SESSION_EVENTS: EventType[] = [
  "user.message",
  "user.interrupt",
  "agent.message",
  "agent.tool_use",
  "agent.mcp_tool_use",
  "agent.thread_message_sent",
  "agent.thread_message_received",
  "session.thread_created",
  "session.thread_status_running",
  "session.thread_status_idle",
  "session.thread_status_terminated",
  "session.status_running",
  "session.status_idle",
  "session.status_terminated",
  "session.error",
];
export const THREAD_EVENTS: ReadonlySet<string> = new Set<EventType>(["agent.tool_use", "agent.mcp_tool_use", "agent.message"]);

export interface LogEntry {
  /** The id of its event. */
  id: string;
  at: string;
  who: string;
  to?: string;
  text: string;
  /** A single step, such as reading a file. Shown in the full log only. */
  step?: boolean;
}

/** A message, with what it says in short. */
export interface Update extends LogEntry {
  /** It starts with a headline of its own. If not, `headline` is just how the text begins. */
  titled: boolean;
  headline: string;
  /** What follows the headline, as running text. */
  more: string;
}

/** Somebody on the team, with everything they did in the session, however many copies of the agent that took. */
export interface Member {
  name: string;
  /** What the platform calls the agent. */
  agentName: string | null;
  joinedAt: string;
  state: "working" | "waiting" | "done" | "stopped";
  seconds: number | null;
  costUsd: number | null;
}

const label = ({ title, n }: Seat) => (n === 1 ? title : `${title} ${n}`);
export const agentName = (t: Thread): string | null => ("name" in t.agent ? t.agent.name : null);

const OWNER_PREFIX = "Message from the owner: ";
/** A team member that reported also ends its own turn with a note that it did. */
const CLOSING_NOTE_MS = 2 * 60_000;

export class Activity {
  #log: LogEntry[] = [];
  #updates: Update[] | null = null;
  #seen = new Set<string>();
  readonly #seats: Seats;
  #doing = new Map<string, LogEntry>();
  #newest = "";
  #workedMs = 0;
  #runningSince: number | null = null;
  /** Why the session last stopped; null while it runs. */
  stopReason: string | null = null;

  constructor(seats = new Seats()) {
    this.#seats = seats;
  }

  /** What stopped the team before it was done. Null while it works, and when it finished on its own. */
  get cutOff(): "owner" | "cap" | "platform" | null {
    if (this.stopReason === null) return null;
    if (this.stopReason === "budget_reached") return "cap";
    if (this.stopReason !== "end_turn") return "platform";
    return this.log.findLast((e) => !e.step && e.who !== "Session")?.text === "stopped the team" ? "owner" : null;
  }

  /** "Developer", or "Developer 2" for the second one. `at`: who it was at that moment. */
  name(threadId: string, agentName?: string | null, at?: string): string {
    return label(this.#seats.of(threadId, agentName, at));
  }

  /** Everybody in the session once, in the order they came. */
  members(threads: readonly Thread[], running: boolean): Member[] {
    const all = new Map<string, Member>();
    const add = (name: string, t: Thread, joinedAt: string): Member => {
      if (!all.has(name)) all.set(name, { name, agentName: agentName(t), joinedAt, state: !running && this.stopReason === "budget_reached" ? "stopped" : "done", seconds: null, costUsd: null });
      return all.get(name)!;
    };
    for (const t of threads.toSorted((a, b) => a.created_at.localeCompare(b.created_at))) {
      const manager = !t.parent_thread_id;
      const now = manager ? "Manager" : this.name(t.id, agentName(t));
      const names = manager ? [now] : this.#seats.stays(t.id).map((s) => label(s.seat));
      const members = names.map((name, i) => add(name, t, i ? this.#seats.stays(t.id)[i]!.since : t.created_at));
      // What a copy did and cost is known only as a whole, so it counts where it began.
      const first = members[0]!;
      if (t.usage?.active_seconds != null) first.seconds = (first.seconds ?? 0) + t.usage.active_seconds;
      if (t.usage?.list_cost) first.costUsd = (first.costUsd ?? 0) + Number(t.usage.list_cost.amount) / 100;
      if (t.status !== "idle" && t.status !== "terminated") all.get(now)!.state = "working";
      else if (manager && running) first.state = "waiting";
    }
    return [...all.values()];
  }

  /** All entries, oldest first. */
  get log(): readonly LogEntry[] {
    return this.#log;
  }

  /** The messages worth reading, oldest first: no steps, and no notes that only say a report was sent. */
  get updates(): readonly Update[] {
    if (this.#updates) return this.#updates;
    const messages = this.#log.filter((e) => !e.step);
    const reports = messages.filter((e) => e.to === "Manager");
    const isNote = (e: LogEntry) => !e.to && reports.some((r) => r.who === e.who && Math.abs(Date.parse(r.at) - Date.parse(e.at)) < CLOSING_NOTE_MS);
    // What the manager tells several people is background, not the task.
    const told = new Map<string, number>();
    for (const e of messages) if (e.who === "Manager" && e.to) for (const s of new Set(sentences(e.text))) told.set(s, (told.get(s) ?? 0) + 1);
    this.#updates = messages.filter((e) => !isNote(e)).map((e) => ({ ...e, ...digest(e.text, (s) => (told.get(s) ?? 0) > 1) }));
    return this.#updates;
  }

  /** The last thing a team member did. */
  doing(name: string): LogEntry | undefined {
    return this.#doing.get(name);
  }

  /** Time the session has been running, without the pauses in between. */
  workedMs(now: number): number {
    return this.#workedMs + (this.#runningSince === null ? 0 : Math.max(0, now - this.#runningSince));
  }

  /** From when to ask for new events of the session. Overlaps, because team members finish steps out of order. */
  since(): string | undefined {
    return this.#newest ? new Date(Date.parse(this.#newest) - 60_000).toISOString() : undefined;
  }

  /** Take in events of the session, or of one team member's thread. */
  add(events: readonly SessionEvent[], threadId?: string): void {
    for (const e of events) {
      const at = "processed_at" in e ? e.processed_at : undefined;
      if (!at || this.#seen.has(e.id)) continue; // without a time it is still queued and comes again later
      this.#seen.add(e.id);
      if (!threadId && at > this.#newest) this.#newest = at;
      this.#seats.take(e);
      this.#take(e, at, threadId ? this.name(threadId, null, at) : "Manager");
    }
    this.#log.sort((a, b) => a.at.localeCompare(b.at));
    this.#updates = null;
  }

  #take(e: SessionEvent, at: string, by: string): void {
    const entry = (who: string, text: string, extra: Partial<LogEntry> = {}): void => {
      if (!text) return;
      const item = { id: e.id, at, who, text, ...extra };
      this.#log.push(item);
      if (at >= (this.#doing.get(who)?.at ?? "")) this.#doing.set(who, item);
    };
    switch (e.type) {
      case "agent.message":
        entry(by, textOf(e.content));
        break;
      case "agent.tool_use":
      case "agent.mcp_tool_use":
        entry(by, e.evaluated_permission === "ask" ? `waits for your approval: ${describeStep(e.name, e.input)}` : describeStep(e.name, e.input), { step: true });
        break;
      case "agent.thread_message_sent":
        entry("Manager", textOf(e.content), { to: this.name(e.to_session_thread_id, e.to_agent_name, at) });
        break;
      case "agent.thread_message_received":
        entry(this.name(e.from_session_thread_id, e.from_agent_name, at), textOf(e.content), { to: "Manager" });
        break;
      case "user.message": {
        const text = textOf(e.content);
        if (text.startsWith(OWNER_PREFIX)) entry("You", text.slice(OWNER_PREFIX.length), { to: "Manager" });
        break;
      }
      case "user.interrupt":
        entry("You", "stopped the team");
        break;
      case "session.error":
        entry("Session", `problem on the platform: ${JSON.stringify(e.error).slice(0, 300)}`);
        break;
      case "session.status_running":
        this.#runningSince ??= Date.parse(at);
        this.stopReason = null;
        break;
      case "session.status_idle":
      case "session.status_terminated":
        if (e.type === "session.status_idle" && e.stop_reason.type === "requires_action") break;
        this.#workedMs = this.workedMs(Date.parse(at));
        this.#runningSince = null;
        this.stopReason = e.type === "session.status_idle" ? e.stop_reason.type : "terminated";
        break;
      default:
        break;
    }
  }
}

function textOf(content: ReadonlyArray<{ type: string }>): string {
  return content.map((b) => (b.type === "text" ? (b as { type: "text"; text: string }).text : "")).join("\n").trim();
}

const lines = (text: string) => clean(text).split("\n").filter((l) => l.trim() && !/^[-=|#`~\s]*$|^\s*(\||```)/.test(l));

/** Sentences of running text. A new line always starts a new one. */
function sentences(text: string): string[] {
  return lines(text).flatMap((l) => plain(l.replace(/^\s*(#+|[-*>])\s+/, "")).split(/(?<!(?:^|[\s(])(?:\d+|e\.g|i\.e|vs|approx|[Nn]o|[Ff]ig|al)\.)(?<=[.!?]["”')]*)\s+(?=["“'(]*[A-Z0-9])/));
}

/**
 * What a message says in short. The team starts its messages with a headline
 * on a line of its own. Older ones have none: there the first sentences serve,
 * without file paths and without the background every task repeats.
 */
export function digest(text: string, isBackground: (sentence: string) => boolean = () => false): Pick<Update, "titled" | "headline" | "more"> {
  const all = sentences(text);
  const says = (s: string) => !/^(brief|memory|report)\b[^.]{0,20}[:;] *\S*\//i.test(s) && !/^EverLoop is\b/.test(s);
  const first = clean(text).trimStart().split("\n");
  let start = 0;
  let end = 1;
  const own = plain(first[0]!.replace(/^#+\s+/, ""));
  const titled = first.length > 1 && !first[1]!.trim() && own.length <= 140 && says(own);
  if (titled) end = sentences(first[0]!).length;
  else {
    start = Math.max(0, all.findIndex((s) => says(s) && !isBackground(s)));
    end = start + 1;
    while (end < all.length && all.slice(start, end).join(" ").length < 60) end++;
  }
  return { titled, headline: all.slice(start, end).join(" "), more: all.slice(end, end + 12).join(" ") };
}

/** One step in plain words, for example "reads failures.md". */
export function describeStep(tool: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const str = (key: string) => (typeof i[key] === "string" ? (i[key] as string) : "");
  const file = (str("file_path") || str("path")).split("/").filter(Boolean).slice(-2).join("/");
  switch (tool) {
    case "bash": {
      if (/\b(for|while|until)\b[\s\S]*\bsleep\b/.test(str("command")) || /^\s*sleep\b/.test(str("command"))) return "waits for a running job";
      // Skip the parts that say nothing: changing folder, comments, waiting.
      const parts = str("command").split(/\n|&&|;/).map((l) => l.trim());
      const useful = parts.find((l) => l && !/^(cd|mkdir|set|export|source|echo|sleep|#)\b|^#|^[A-Z_]+=\S*$/.test(l)) ?? parts.find(Boolean) ?? "a command";
      return `runs: ${useful}`;
    }
    case "read":
      return `reads ${file}`;
    case "write":
      return `writes ${file}`;
    case "edit":
      return `edits ${file}`;
    case "glob":
    case "grep":
      return `searches files for ${str("pattern")}`;
    case "web_search":
      return `searches the web: ${str("query")}`;
    case "web_fetch":
      return `opens ${str("url").replace(/^https?:\/\//, "")}`;
    case "create_runtime": {
      const card = (i.runtime as { runtimeSpec?: { accelerator?: unknown } } | undefined)?.runtimeSpec?.accelerator;
      return `starts a GPU machine${typeof card === "string" ? ` (${card})` : ""}`;
    }
    case "get_runtime":
      return "connects to the GPU machine";
    case "execute_code":
      return `runs on the GPU: ${str("code").split("\n").find((l) => l.trim() && !/^\s*(#|import\b|from\b)/.test(l))?.trim() ?? "code"}`;
    case "delete_runtime":
      return "stops the GPU machine";
    default:
      return `uses ${tool}`;
  }
}
