/**
 * The one-click sign-ins of the website, for YouTube and for Google Colab.
 * Whoever runs the website makes a key at Google for all visitors. Its secret
 * half must never reach a browser, so it stays here: this adds it to what
 * Google is asked for, passes the answer on, and keeps nothing.
 *
 * It runs at Vercel, and only when somebody asks (`vercel.json` has its
 * addresses). Without the settings, visitors make a key of their own.
 *
 * https://developers.google.com/identity/protocols/oauth2/web-server
 */

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
/** The two things that can be asked for, and what Google needs for each. */
const NEEDS: Record<string, string[]> = { authorization_code: ["code", "code_verifier", "redirect_uri"], refresh_token: ["refresh_token"] };
const MOST_CHARACTERS = 8_000;

/** Google wants one key for the app itself and another one for what agents use. */
const forAgents = (request: Request) => new URL(request.url).pathname.endsWith("/colab");

const say = (value: unknown, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });

/** Vercel names the shortest address, also where that one leads on to the one with "www". */
const plain = (host: string | null) => host?.replace(/^www\./, "");

function keyFor(request: Request): { id: string; secret: string } | null {
  const { env } = process;
  const [id, secret] = forAgents(request) ? [env.GOOGLE_AGENT_CLIENT_ID, env.GOOGLE_AGENT_CLIENT_SECRET] : [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET];
  if (!id?.trim() || !secret?.trim()) return null;
  // Google brings people back only to the address it knows, and not to a preview or an old address of the website.
  const home = env.VERCEL_PROJECT_PRODUCTION_URL;
  if (home && plain(request.headers.get("host")) !== plain(home)) return null;
  return { id: id.trim(), secret: secret.trim() };
}

/**
 * Who may ask: the pages of this website. For Colab also Anthropic, which renews
 * the sign-in while a team works and no page is open. It is no browser, so it does
 * not say where it comes from, and it can only renew what it was given.
 */
function mayAsk(request: Request, grant: string): boolean {
  const from = request.headers.get("sec-fetch-site");
  return from === "same-origin" || (from === null && forAgents(request) && grant === "refresh_token");
}

/** Whether there is a sign-in for everybody. The id is no secret: it is in the address of Google's page. */
export function GET(request: Request): Response {
  return say({ id: keyFor(request)?.id ?? null });
}

export async function POST(request: Request): Promise<Response> {
  const text = await request.text();
  const asked = new URLSearchParams(text.length > MOST_CHARACTERS ? "" : text);
  const grant = asked.get("grant_type") ?? "";
  if (!mayAsk(request, grant)) return say({ error: "only_this_website" }, 403);
  const key = keyFor(request);
  if (!key) return say({ error: "not_set_up" }, 404);
  const needs = Object.hasOwn(NEEDS, grant) ? NEEDS[grant]! : [];
  if (!needs.length || needs.some((name) => !asked.get(name))) return say({ error: "invalid_request" }, 400);
  const body = new URLSearchParams({ grant_type: grant, ...Object.fromEntries(needs.map((name) => [name, asked.get(name)!])), client_id: key.id, client_secret: key.secret });
  try {
    const answer = await fetch(TOKEN_ENDPOINT, { method: "POST", body, signal: AbortSignal.timeout(20_000) });
    return say(await answer.json(), answer.status);
  } catch {
    return say({ error: "unreachable" }, 502);
  }
}
