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
