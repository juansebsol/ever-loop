import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";

/** A key the owner entered under "Accounts". It is in the git-ignored .env file and nowhere else. */
export const ANTHROPIC_KEY = "EVERLOOP_ANTHROPIC_KEY";

/**
 * A key entered in EverLoop counts first. Without one, the official SDK finds
 * the credentials, in this order: ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, the
 * active `ant auth login` profile, workload identity federation.
 * `credentialHint()` only reports which source is likely to be used; a real API
 * call (`everloop doctor`) confirms it works.
 */
export function createClient(): Anthropic {
  const apiKey = process.env[ANTHROPIC_KEY];
  return new Anthropic({ maxRetries: 4, ...(apiKey && { apiKey }) });
}

export type CredentialSource = typeof ANTHROPIC_KEY | "ANTHROPIC_API_KEY" | "ANTHROPIC_AUTH_TOKEN" | "ant profile" | "workload identity" | "none found";

export function credentialHint(): CredentialSource {
  if (process.env[ANTHROPIC_KEY]) return ANTHROPIC_KEY;
  if (process.env.ANTHROPIC_API_KEY) return "ANTHROPIC_API_KEY";
  if (process.env.ANTHROPIC_AUTH_TOKEN) return "ANTHROPIC_AUTH_TOKEN";
  const configDir = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  if (process.env.ANTHROPIC_PROFILE || existsSync(join(configDir, "anthropic"))) return "ant profile";
  if (process.env.ANTHROPIC_FEDERATION_RULE_ID) return "workload identity";
  return "none found";
}

/** Console link for a session. The workspace is "default" unless configured. */
export function sessionUrl(sessionId: string): string {
  const ws = process.env.EVERLOOP_WORKSPACE || "default";
  return `https://platform.claude.com/workspaces/${ws}/agents/sessions/${sessionId}`;
}

export function describeApiError(e: unknown): string {
  if (e instanceof Anthropic.APIError) {
    const status = e.status ?? "network";
    if (e instanceof Anthropic.AuthenticationError) return `authentication failed (${status}): sign in again or enter a new key (run: everloop login)`;
    if (e instanceof Anthropic.PermissionDeniedError) return `permission denied (${status}): ${e.message}`;
    if (e instanceof Anthropic.NotFoundError) return `not found (${status}): ${e.message}`;
    if (e instanceof Anthropic.RateLimitError) return `rate limited (${status}); try again shortly`;
    if (e instanceof Anthropic.BadRequestError) return `request rejected (${status}): ${e.message}`;
    return `API error (${status}): ${e.message}`;
  }
  // The SDK found no key and no sign-in.
  if (e instanceof Error && /resolve authentication/.test(e.message)) return "Anthropic is not connected yet (run: everloop login)";
  return e instanceof Error ? e.message : String(e);
}
