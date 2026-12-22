import type Anthropic from "@anthropic-ai/sdk";

/**
 * What the team is doing, built from the session's events. The session's own
 * list holds the manager's steps and all messages; the steps of researchers
 * and developers are only in the list of their own thread.
 */

type SessionEvent = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEvent;
type EventType = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEventType;

/** Event types worth loading; tool results and usage spans are large and not shown. */
export const SESSION_EVENTS: EventType[] = [
  "user.message",
  "user.interrupt",
  "agent.message",
  "agent.tool_use",
  "agent.thread_message_sent",
  "agent.thread_message_received",
  "session.thread_created",
  "session.status_running",
  "session.status_idle",
  "session.status_terminated",
  "session.error",
];
export const THREAD_EVENTS: ReadonlySet<string> = new Set<EventType>(["agent.tool_use", "agent.message"]);

export interface LogEntry {
  at: string;
  who: string;
  to?: string;
  text: string;
  /** A single step, such as reading a file. Shown in the full log only. */
  step?: boolean;
}

const OWNER_PREFIX = "Message from the owner: ";

export class Activity {
  #log: LogEntry[] = [];
  #seen = new Set<string>();
  #names = new Map<string, string>();
  #perRole = new Map<string, number>();
  #doing = new Map<string, LogEntry>();
  #newest = "";
  #workedMs = 0;
  #runningSince: number | null = null;
  /** Why the session last stopped; null while it runs. */
  stopReason: string | null = null;

  /** "Manager", "Developer", or "Developer 2" when there are several. */
  name(threadId: string, agentName?: string | null): string {
    let label = this.#names.get(threadId);
    if (!label) {
      const role = /(researcher|developer)$/.exec(agentName ?? "")?.[1];
      const title = role ? role[0]!.toUpperCase() + role.slice(1) : "Agent";
      const n = (this.#perRole.get(title) ?? 0) + 1;
      this.#perRole.set(title, n);
      label = n === 1 ? title : `${title} ${n}`;
      this.#names.set(threadId, label);
    }
    return label;
  }

  /** All entries, oldest first. */
  get log(): readonly LogEntry[] {
    return this.#log;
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
    const by = threadId ? this.name(threadId) : "Manager";
    for (const e of events) {
      const at = "processed_at" in e ? e.processed_at : undefined;
      if (!at || this.#seen.has(e.id)) continue; // without a time it is still queued and comes again later
      this.#seen.add(e.id);
      if (!threadId && at > this.#newest) this.#newest = at;
      this.#take(e, at, by);
    }
    this.#log.sort((a, b) => a.at.localeCompare(b.at));
  }

  #take(e: SessionEvent, at: string, by: string): void {
    const entry = (who: string, text: string, extra: Partial<LogEntry> = {}): void => {
      if (!text) return;
      const item = { at, who, text, ...extra };
      this.#log.push(item);
      if (at >= (this.#doing.get(who)?.at ?? "")) this.#doing.set(who, item);
    };
    switch (e.type) {
      case "agent.message":
        entry(by, textOf(e.content));
        break;
      case "agent.tool_use":
        entry(by, e.evaluated_permission === "ask" ? `waits for your approval: ${describeStep(e.name, e.input)}` : describeStep(e.name, e.input), { step: true });
        break;
      case "session.thread_created":
        this.name(e.session_thread_id, e.agent_name);
        break;
      case "agent.thread_message_sent":
        entry("Manager", textOf(e.content), { to: this.name(e.to_session_thread_id, e.to_agent_name) });
        break;
      case "agent.thread_message_received":
        entry(this.name(e.from_session_thread_id, e.from_agent_name), textOf(e.content), { to: "Manager" });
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
    default:
      return `uses ${tool}`;
  }
}
