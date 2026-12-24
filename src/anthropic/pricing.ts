/**
 * Public list prices used for estimates and for reports when a session's
 * authoritative `usage.list_cost` is not available yet.
 *
 * Source: platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-21).
 * Update this table when prices change; the platform's list_cost is always
 * preferred over these numbers.
 */

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
}

export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-opus-5-6": { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2 },
  "claude-opus-5-5": { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2 },
  "claude-sonnet-5-6": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1 },
  "claude-sonnet-5-5": { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1 },
  // Haiku 5.5: prompts up to 100K tokens; $0.50 / $2.50 beyond.
  "claude-haiku-5-5": { inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01 },
  "claude-fable-5-2": { inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2 },
};

/** "Opus 5.6" for claude-opus-5-6. */
export function modelTitle(id: string): string {
  return id.replace(/^claude-/, "").replace(/-(\d+)-(\d+)$/, " $1.$2").replace(/^./, (ch) => ch.toUpperCase());
}

/** The full id for "Opus 5.6", "opus-5-6" or "claude-opus-5-6"; null if there is no such model. */
export function findModel(text: string): string | null {
  const key = text.trim().toLowerCase().replace(/^claude[- ]/, "").replace(/[ .]/g, "-");
  return Object.keys(MODEL_PRICES).find((id) => id === `claude-${key}`) ?? null;
}

/** What each model is good for, in a sentence, best first. */
export const MODEL_NOTES: Record<string, string> = {
  "claude-fable-5-2": "The strongest. For the hardest work, at twice the price of Opus.",
  "claude-opus-5-6": "The newest Opus. For work that has to be right: leading, building, designing.",
  "claude-opus-5-5": "The Opus before it, at the same price.",
  "claude-sonnet-5-6": "Fast and good, at half the price of Opus. For research, testing and writing.",
  "claude-sonnet-5-5": "The Sonnet before it, at the same price.",
  "claude-haiku-5-5": "The cheapest by far. For simple, clear tasks. Costs five times as much once it has more than about 75,000 words in its head.",
};

/** How long an agent thinks before it acts. Thinking is billed as writing. */
export const EFFORT_NOTES: Record<string, { title: string; about: string }> = {
  low: { title: "Low", about: "Answers quickly. Fine for simple tasks, and the cheapest." },
  medium: { title: "Medium", about: "Thinks when it has to. Good for most tasks." },
  high: { title: "High", about: "Thinks things through. For work that has to be right." },
  xhigh: { title: "Very high", about: "Thinks longer before it acts, and costs more." },
  max: { title: "Maximum", about: "Thinks as long as it takes. Costs the most." },
};

/** Cache writes: 1.25x input for 5-minute entries, 2x for 1-hour entries. */
export const CACHE_WRITE_MULTIPLIER = { "5m": 1.25, "1h": 2 } as const;
export const SESSION_RUNTIME_USD_PER_HOUR = 0.08;
export const WEB_SEARCH_USD_EACH = 0.01;

export interface UsageLike {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
  active_seconds?: number;
  web_search_requests?: number;
}

export interface CostBreakdown {
  inputUsd: number;
  outputUsd: number;
  cacheReadUsd: number;
  cacheWriteUsd: number;
  runtimeUsd: number;
  webSearchUsd: number;
  totalUsd: number;
}

export function estimateCost(model: string, u: UsageLike): CostBreakdown {
  const p = MODEL_PRICES[model];
  if (!p) throw new Error(`no list price for model ${model}`);
  const m = 1_000_000;
  const inputUsd = ((u.input_tokens ?? 0) * p.inputPerMTok) / m;
  const outputUsd = ((u.output_tokens ?? 0) * p.outputPerMTok) / m;
  const cacheReadUsd = ((u.cache_read_input_tokens ?? 0) * p.cacheReadPerMTok) / m;
  const cacheWriteUsd =
    (((u.cache_creation?.ephemeral_5m_input_tokens ?? 0) * CACHE_WRITE_MULTIPLIER["5m"] +
      (u.cache_creation?.ephemeral_1h_input_tokens ?? 0) * CACHE_WRITE_MULTIPLIER["1h"]) *
      p.inputPerMTok) /
    m;
  const runtimeUsd = ((u.active_seconds ?? 0) / 3600) * SESSION_RUNTIME_USD_PER_HOUR;
  const webSearchUsd = (u.web_search_requests ?? 0) * WEB_SEARCH_USD_EACH;
  const totalUsd = inputUsd + outputUsd + cacheReadUsd + cacheWriteUsd + runtimeUsd + webSearchUsd;
  return { inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd, runtimeUsd, webSearchUsd, totalUsd };
}
