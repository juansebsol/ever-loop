import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { projectStateDir, type Paths } from "../paths.ts";
import { readAllStates } from "../state.ts";
import type { SpendSnapshot } from "./policy.ts";

/**
 * Spend accounting.
 *
 * Anthropic spend comes from the platform: each session's `usage.list_cost`
 * (public list prices, in cents, covering the whole team). Ceilings are
 * shared, so the sessions of every topic are counted. EverLoop never trusts its own estimates
 * when the platform figure exists.
 *
 * External spend (GPU providers) is recorded in a local append-only JSONL
 * ledger by the provider adapters.
 */

export interface SessionSpend {
  id: string;
  topic: string | null;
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
}

/** Calendar date (YYYY-MM-DD) of an instant in a timezone. */
export function localDate(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/**
 * Recent EverLoop sessions across all topics, newest first. A session is ours
 * if it runs a manager recorded in local state or carries EverLoop's metadata.
 * Archived sessions are included, because their spend still counts.
 */
export async function listLabSessions(client: Anthropic, paths: Paths, sinceDays = 32): Promise<SessionSpend[]> {
  const topicOf = new Map(readAllStates(paths).flatMap(({ topic, state }) => (state.agent_id ? [[state.agent_id, topic] as const] : [])));
  const since = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
  const out: SessionSpend[] = [];
  for await (const s of client.beta.sessions.list({ "created_at[gte]": since, include_archived: true })) {
    const topic = topicOf.get(s.agent.id) ?? (s.metadata?.managed_by === "everloop" ? (s.metadata.everloop_topic ?? null) : undefined);
    if (topic === undefined) continue;
    const u = s.usage;
    out.push({
      id: s.id,
      topic,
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

export function summarizeSpend(
  sessions: SessionSpend[],
  external: ExternalSpend[],
  timeZone: string,
  now: Date = new Date(),
): SpendSnapshot & { sessionsToday: number; sessionsThisMonth: number; unpricedSessions: number } {
  const today = localDate(now, timeZone);
  const month = today.slice(0, 7);
  let todayUsd = 0;
  let monthUsd = 0;
  let sessionsToday = 0;
  let sessionsThisMonth = 0;
  let unpricedSessions = 0;
  for (const s of sessions) {
    const day = localDate(s.createdAt, timeZone);
    // A session without a reported cost yet is counted at its cap (conservative).
    const cost = s.listCostUsd ?? s.budgetUsd ?? 0;
    if (s.listCostUsd === null) unpricedSessions++;
    if (day === today) {
      todayUsd += cost;
      sessionsToday++;
    }
    if (day.startsWith(month)) {
      monthUsd += cost;
      sessionsThisMonth++;
    }
  }
  const gpuMonthUsd = external
    .filter((e) => !e.simulated && localDate(e.ts, timeZone).startsWith(month))
    .reduce((sum, e) => sum + e.usd, 0);
  return { todayUsd, monthUsd, gpuMonthUsd, sessionsToday, sessionsThisMonth, unpricedSessions };
}
