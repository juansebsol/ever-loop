import type Anthropic from "@anthropic-ai/sdk";
import { namesFor } from "../anthropic/resources.ts";
import { localDate, type SessionSpend } from "../budget/ledger.ts";
import { loadLedger } from "../experiments/ledger.ts";
import type { MemoryBackend } from "../memory/backend.ts";
import { journalEntries } from "./render.ts";

/**
 * What one session did, for the owner. The manager keeps a brief in the
 * journal while it works, but a session can stop at its cap at any moment.
 * This therefore also reports, from the platform's own records and at no
 * cost, how the session ended and what the manager had not looked at yet.
 */

/** The manager names its files after the UTC minute in which it started, a moment after the session was created. */
const LABEL = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/;
const LABEL_WINDOW_MS = 20 * 60_000;

export function belongsToSession(text: string, session: Pick<SessionSpend, "createdAt">): boolean {
  const m = LABEL.exec(text);
  if (!m) return false;
  const started = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:59Z`);
  const created = Date.parse(session.createdAt);
  return started >= created && started <= created + LABEL_WINDOW_MS;
}

export interface SessionStory {
  /** The manager's own messages, oldest first. */
  messages: Array<{ at: string; text: string }>;
  /** Reports from the team, oldest first. */
  reports: Array<{ at: string; from: string; text: string }>;
  stopReason: string | null;
}

/** `nameOf`: what the agents of this session are called on their floor. */
export async function readStory(client: Anthropic, sessionId: string, nameOf = namesFor(null, null)): Promise<SessionStory> {
  const story: SessionStory = { messages: [], reports: [], stopReason: null };
  const text = (content: ReadonlyArray<{ type: string }>) => content.map((b) => (b.type === "text" ? (b as { type: "text"; text: string }).text : "")).join("").trim();
  for await (const e of client.beta.sessions.events.list(sessionId)) {
    if (e.type === "agent.message" && text(e.content)) story.messages.push({ at: e.processed_at ?? "", text: text(e.content) });
    if (e.type === "agent.thread_message_received") story.reports.push({ at: e.processed_at ?? "", from: nameOf(e.from_agent_name), text: text(e.content) });
    if (e.type === "session.status_running") story.stopReason = null;
    if (e.type === "session.status_idle") story.stopReason = e.stop_reason.type;
    if (e.type === "session.status_terminated") story.stopReason = "terminated";
  }
  return story;
}

function ending(session: SessionSpend, story: SessionStory): string {
  switch (story.stopReason) {
    case null:
      return "It is still running, so this brief is not final.";
    case "budget_reached":
      return "**It was cut off at its spending cap before the team was finished.**";
    case "end_turn":
      return "The team finished and stopped on its own.";
    case "terminated":
      return "**It ended because of an error on the platform and cannot be continued.**";
    default:
      return `It stopped with the reason \`${story.stopReason}\` (status ${session.status}).`;
  }
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const paragraph = cut.lastIndexOf("\n\n");
  return `${cut.slice(0, paragraph > max / 4 ? paragraph : Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". ") + 1)).trimEnd()}\n\n(shortened)`;
}

const quote = (text: string) => text.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n");

export async function buildSessionBrief(opts: {
  topic: { name: string; title: string };
  /** The owner has not approved the plan of this build yet. */
  planWaiting?: boolean;
  session: SessionSpend;
  story: SessionStory;
  memory: MemoryBackend;
  timeZone: string;
}): Promise<string> {
  const { topic, session, story, memory, timeZone } = opts;
  const clock = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const lines: string[] = [`# What happened: ${topic.title}`, ""];
  const facts = [
    `Started ${localDate(session.createdAt, timeZone)} at ${clock(session.createdAt)}`,
    ...(session.activeSeconds === null ? [] : [`${Math.round(session.activeSeconds / 60)} minutes of work`]),
    ...(session.listCostUsd === null ? [] : [`$${session.listCostUsd.toFixed(2)}${session.budgetUsd === null ? "" : ` of a $${session.budgetUsd.toFixed(2)} cap`}`]),
  ];
  lines.push(`${facts.join(" · ")}. ${ending(session, story)}`, "");

  const journalPath = (await journalEntries(memory)).filter((p) => belongsToSession(p, session)).at(-1);
  const journal = journalPath ? await memory.read(journalPath) : null;
  if (journal) {
    lines.push(journal.replace(/^#\s+.*\n+/, "").trim(), "");
  } else {
    lines.push("The manager had not written a brief. What follows comes from the session's records.", "");
  }

  const lastWord = story.messages.at(-1)?.at ?? "";
  const records = (await loadLedger(memory)).records.filter((r) => belongsToSession(r.session_id, session));
  if (records.length) {
    lines.push("## Experiments on record", "");
    for (const r of records) {
      const finished = r.status === "completed" || r.status === "inconclusive" || r.status === "failed";
      const unseen = finished && story.stopReason !== null && Date.parse(r.updated_at) > (Date.parse(lastWord) || 0);
      const result = !finished ? `not finished (${r.status})` : r.outcome.verdict === "not_evaluated" ? r.status : r.outcome.verdict;
      lines.push(`- **${r.id}: ${result}.** ${r.research_question}`);
      if (finished) lines.push(`  ${r.outcome.summary}`);
      if (unseen) lines.push("  The session stopped before the manager reviewed this one.");
    }
    lines.push("");
  }

  if (!journal && story.messages.length) {
    lines.push("## What the manager said along the way", "");
    for (const m of story.messages) lines.push(`**${clock(m.at)}** ${clip(m.text, 1200)}`, "");
  }

  const unread = story.stopReason === null ? [] : story.reports.filter((r) => r.at > lastWord);
  if (unread.length) {
    lines.push("## Reported, but not reviewed by the manager", "");
    for (const r of unread) lines.push(`From the ${r.from.toLowerCase()} at ${clock(r.at)}:`, "", quote(clip(r.text, 1500)), "");
  }

  if (story.stopReason === "budget_reached") {
    lines.push(
      "## Your options",
      "",
      `- Let it review, write up and publish what it has: \`everloop continue ${topic.name} --wrap-up\``,
      `- Give it more money to go on: \`everloop continue ${topic.name} --add 10\``,
      `- Leave it. The next \`everloop run ${topic.name}\` starts from what is in memory.`,
      "",
    );
  }
  if (opts.planWaiting && story.stopReason === "end_turn") {
    lines.push(
      "## The plan is waiting for you",
      "",
      `- Read it: \`everloop build plan ${topic.name}\``,
      `- Approve it and let the team build: \`everloop build approve ${topic.name} --cap 15\``,
      `- Ask for changes: \`everloop build change ${topic.name} "what should change" --cap 5\``,
      "",
    );
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
