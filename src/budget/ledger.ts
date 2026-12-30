import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { floorIdOf } from "../config/load.ts";
import { projectStateDir, type Paths } from "../paths.ts";
import { readAllStates, readFloorTeams } from "../state.ts";
import { localDate } from "./dates.ts";
import { phoneTotals, readPhoneSpend, type PhoneSpend } from "./phone.ts";
import type { SpendSnapshot } from "./policy.ts";

export { localDate };

/**
 * Spend accounting.
 *
 * Anthropic spend comes from the platform: each session's `usage.list_cost`
 * (public list prices, in cents, covering the whole team). Ceilings are
 * shared, so the sessions of every topic are counted. EverLoop never trusts its own estimates
 * when the platform figure exists.
 *
 * External spend (GPU providers) is recorded in a local append-only JSONL
 * ledger by the provider adapters, and what the owner's phone costs in another
 * one (`phone.ts`).
 */

export interface SessionSpend {
  id: string;
  topic: string | null;
  /** The manager it runs. */
  agentId: string;
  /** The version of that manager. A session keeps the instructions it started with. */
  agentVersion: number | null;
  title: string | null;
  status: string;
  createdAt: string;
  listCostUsd: number | null;
  activeSeconds: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  budgetUsd: number | null;
  deploymentId: string | null;
  /** When `everloop continue` raised the cap, and what the session had cost by then. */
  continued: Array<{ at: string; spentUsd: number }>;
  /** Its team can start GPU machines on the owner's Google plan. */
  gpu?: boolean;
  /** Its team can make clips, pictures and music with a service of the owner. */
  media?: boolean;
  /** When something last happened in it. */
  updatedAt?: string;
}

const ACTIVE = new Set(["running", "rescheduling"]);

/** At work right now, so it can still spend. */
export function isActive(s: Pick<SessionSpend, "status">): boolean {
  return ACTIVE.has(s.status);
}

/**
 * What the sessions at work may still spend under their caps. Several may work
 * at once as long as the ceilings would hold if each one used up its cap. A
 * session without a reported cost already counts at its cap (summarizeSpend).
 */
export function runningReserve(sessions: SessionSpend[]): number {
  return sessions.filter((s) => isActive(s) && s.listCostUsd !== null).reduce((sum, s) => sum + Math.max(0, (s.budgetUsd ?? 0) - s.listCostUsd!), 0);
}

/** Session metadata key: `<ISO time>=<cents spent by then>`, separated by `;`. */
export const CONTINUED_KEY = "everloop_continued";
export const GPU_KEY = "everloop_gpu";
export const MEDIA_KEY = "everloop_media";

export function parseContinued(value: string | undefined): SessionSpend["continued"] {
  return (value ?? "").split(";").flatMap((entry) => {
    const [at, cents] = entry.split("=");
    return at && cents && !Number.isNaN(Date.parse(at)) && Number.isFinite(Number(cents)) ? [{ at, spentUsd: Number(cents) / 100 }] : [];
  });
}

export function formatContinued(marks: SessionSpend["continued"]): string {
  return marks.map((m) => `${m.at}=${Math.round(m.spentUsd * 100)}`).join(";");
}

/** Older sessions cannot be continued, so every session that can still spend stays inside the listing window. */
export const CONTINUE_WITHIN_DAYS = 7;

/**
 * Recent EverLoop sessions across all topics, newest first. A session is ours
 * if it carries EverLoop's metadata or runs a manager recorded in local state. The
 * metadata comes first, because the manager of a floor does many jobs.
 * Archived sessions are included, because their spend still counts.
 */
export async function listLabSessions(client: Anthropic, paths: Paths, sinceDays = 31 + CONTINUE_WITHIN_DAYS + 1): Promise<SessionSpend[]> {
  const topicOf = new Map(readAllStates(paths).flatMap(({ topic, state }) => (state.agent_id ? [[state.agent_id, topic] as const] : [])));
  const floorManagers = new Set(readFloorTeams(paths).map(({ state }) => state.agent_id));
  const since = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
  const out: SessionSpend[] = [];
  for await (const s of client.beta.sessions.list({ "created_at[gte]": since, include_archived: true })) {
    const ours = s.metadata?.managed_by === "everloop";
    const topic = (ours ? s.metadata.everloop_topic : undefined) ?? topicOf.get(s.agent.id) ?? (ours || floorManagers.has(s.agent.id) ? null : undefined);
    if (topic === undefined) continue;
    const u = s.usage;
    out.push({
      id: s.id,
      topic,
      agentId: s.agent.id,
      agentVersion: s.agent.version ?? null,
      title: s.title ?? null,
      status: s.status,
      createdAt: s.created_at,
      listCostUsd: u?.list_cost ? Number(u.list_cost.amount) / 100 : null,
      activeSeconds: u?.active_seconds ?? null,
      inputTokens: u?.input_tokens ?? 0,
      outputTokens: u?.output_tokens ?? 0,
      cacheReadTokens: u?.cache_read_input_tokens ?? 0,
      budgetUsd: s.budget ? Number(s.budget.max_list_cost.amount) / 100 : null,
      deploymentId: s.deployment_id ?? null,
      continued: parseContinued(s.metadata?.[CONTINUED_KEY]),
      gpu: s.metadata?.[GPU_KEY] === "colab",
      media: s.metadata?.[MEDIA_KEY] === "on",
      updatedAt: s.updated_at,
    });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface ExternalSpend {
  ts: string;
  provider: string;
  usd: number;
  ref: string;
  simulated: boolean;
}

function externalLedgerPath(p: Paths, project: string): string {
  return join(projectStateDir(p, project), "external-spend.jsonl");
}

export function recordExternalSpend(p: Paths, project: string, entry: ExternalSpend): void {
  mkdirSync(projectStateDir(p, project), { recursive: true });
  appendFileSync(externalLedgerPath(p, project), JSON.stringify(entry) + "\n");
}

export function readExternalSpend(p: Paths, project: string): ExternalSpend[] {
  const file = externalLedgerPath(p, project);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as ExternalSpend);
}

/** What was spent besides sessions. */
export interface OtherSpend {
  gpu: ExternalSpend[];
  phone: PhoneSpend[];
}

/** For the limits of a topic or build. The phone counts for all of them, because the limits are shared. */
export const otherSpend = (p: Paths, project: string): OtherSpend => ({ gpu: readExternalSpend(p, project), phone: readPhoneSpend(p) });

export function summarizeSpend(
  sessions: SessionSpend[],
  other: OtherSpend,
  timeZone: string,
  now: Date = new Date(),
): SpendSnapshot & { phoneTodayUsd: number; phoneMonthUsd: number; sessionsToday: number; sessionsThisMonth: number; unpricedSessions: number } {
  const today = localDate(now, timeZone);
  const month = today.slice(0, 7);
  const phone = phoneTotals(other.phone, timeZone, now);
  let { todayUsd, monthUsd } = phone;
  let sessionsToday = 0;
  let sessionsThisMonth = 0;
  let unpricedSessions = 0;
  for (const s of sessions) {
    // A session without a reported cost yet is counted at its cap (conservative).
    const cost = s.listCostUsd ?? s.budgetUsd ?? 0;
    if (s.listCostUsd === null) unpricedSessions++;
    // A continued session spends in several parts, each counted on the day it started.
    const starts = [{ at: s.createdAt, spentUsd: 0 }, ...s.continued];
    const parts = starts.map((p, i) => ({ day: localDate(p.at, timeZone), usd: Math.max(0, (starts[i + 1]?.spentUsd ?? cost) - p.spentUsd) }));
    for (const p of parts) {
      if (p.day === today) todayUsd += p.usd;
      if (p.day.startsWith(month)) monthUsd += p.usd;
    }
    if (parts.some((p) => p.day === today)) sessionsToday++;
    if (parts.some((p) => p.day.startsWith(month))) sessionsThisMonth++;
  }
  const gpuMonthUsd = other.gpu
    .filter((e) => !e.simulated && localDate(e.ts, timeZone).startsWith(month))
    .reduce((sum, e) => sum + e.usd, 0);
  return { todayUsd, monthUsd, gpuMonthUsd, phoneTodayUsd: phone.todayUsd, phoneMonthUsd: phone.monthUsd, sessionsToday, sessionsThisMonth, unpricedSessions };
}

export interface FloorSpend {
  todayUsd: number;
  monthUsd: number;
  /** What its sessions at work may still spend. */
  runningUsd: number;
}

/** The sessions of the topics and builds that belong to a floor. */
export function sessionsOn(p: Paths, sessions: SessionSpend[], floor: string): SessionSpend[] {
  const floors = new Map<string, string | null>();
  return sessions.filter((s) => {
    if (!s.topic) return false;
    if (!floors.has(s.topic)) floors.set(s.topic, floorIdOf(p, s.topic));
    return floors.get(s.topic) === floor;
  });
}

export function floorSpend(p: Paths, sessions: SessionSpend[], floor: string, timeZone: string, now = new Date()): FloorSpend {
  const own = sessionsOn(p, sessions, floor);
  const { todayUsd, monthUsd } = summarizeSpend(own, { gpu: [], phone: readPhoneSpend(p, floor) }, timeZone, now);
  return { todayUsd, monthUsd, runningUsd: runningReserve(own) };
}
