import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Tier } from "./plans.ts";

/**
 * Everything EverLoop asks Google: the sign-in, what the account may use, and
 * its machines.
 *
 * Colab: https://colaboratory.googleapis.com/$discovery/rest?version=v1beta
 * Sign-in: https://developers.google.com/identity/protocols/oauth2/native-app
 */

const COLAB = "https://colaboratory.googleapis.com";
/** Where agents use Colab. EverLoop takes the same way to try it out. */
export const COLAB_MCP = `${COLAB}/mcp`;
const COLAB_SERVICE = "colaboratory.googleapis.com";
/** The only thing EverLoop asks for: no name, no mail, no files. */
const SCOPE = "https://www.googleapis.com/auth/colaboratory";
const SIGN_IN = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";

/** Where the owner turns Colab on for their key. */
export const colabPage = (project: string) => `https://console.cloud.google.com/apis/library/${COLAB_SERVICE}?project=${encodeURIComponent(project)}`;

export type GoogleProblem = "signed-out" | "colab-off" | "other";

/** The message is meant for the owner. */
export class GoogleError extends Error {
  readonly problem: GoogleProblem;
  constructor(message: string, problem: GoogleProblem = "other") {
    super(message);
    this.problem = problem;
  }
}

/** A key the owner made at Google. It says which app asks, and opens nothing without a sign-in. */
export interface Key {
  id: string;
  secret: string;
  project: string;
}

/** Read the file Google offers for download. Addresses in it are not used. */
export function parseKey(text: string): Key {
  let file: { installed?: Record<string, unknown>; web?: unknown; type?: unknown };
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new GoogleError("That is not the file from Google. Its name begins with client_secret and ends with .json");
  }
  if (file?.web) throw new GoogleError('That key is for a website. Make another one, and choose "Desktop app" as the application type');
  if (file?.type === "service_account") throw new GoogleError('That is the key of a service account. Make one for a "Desktop app" on the page above');
  const { client_id: id, client_secret: secret, project_id: project } = file?.installed ?? {};
  if (typeof id !== "string" || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id) || typeof secret !== "string" || !secret || typeof project !== "string" || !/^[a-z0-9:.-]+$/.test(project)) {
    throw new GoogleError("That file has no complete key in it. Download it again from Google");
  }
  return { id, secret, project };
}

export interface Net {
  fetcher?: typeof fetch;
}

async function reach(net: Net, url: string, init: RequestInit, ms = 30_000): Promise<Response> {
  try {
    return await (net.fetcher ?? fetch)(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch {
    throw new GoogleError("Google could not be reached. Check your connection and try again");
  }
}

const json = async (res: Response): Promise<any> => res.json().catch(() => null);

// ---------------------------------------------------------------------------
// Signing in

export interface Tokens {
  access: string;
  expiresAt: string;
  /** Only after signing in, not after every renewal. */
  refresh?: string;
}

async function token(net: Net, form: Record<string, string>): Promise<Tokens> {
  const res = await reach(net, TOKEN_ENDPOINT, { method: "POST", body: new URLSearchParams(form) });
  const said = await json(res);
  if (!res.ok || typeof said?.access_token !== "string") {
    if (said?.error === "invalid_grant") throw new GoogleError("Google has ended this sign-in. Sign in again", "signed-out");
    if (said?.error === "invalid_client" || said?.error === "deleted_client") throw new GoogleError("Google does not know the key any more. Start again with a new one", "signed-out");
    throw new GoogleError(`Google refused the sign-in (${String(said?.error_description ?? said?.error ?? res.status)})`);
  }
  if (typeof said.scope === "string" && !said.scope.split(" ").includes(SCOPE)) throw new GoogleError("Google was not allowed to share Colab. Sign in again, and leave the box for Colab ticked");
  return {
    access: said.access_token,
    expiresAt: new Date(Date.now() + Number(said.expires_in ?? 3600) * 1000).toISOString(),
    ...(typeof said.refresh_token === "string" ? { refresh: said.refresh_token } : {}),
  };
}

export const renew = (net: Net, key: Key, refresh: string) => token(net, { grant_type: "refresh_token", refresh_token: refresh, client_id: key.id, client_secret: key.secret });

/** Tell Google to forget the sign-in. One that is over already is fine. */
export async function signOut(net: Net, refresh: string): Promise<void> {
  await reach(net, REVOKE, { method: "POST", body: new URLSearchParams({ token: refresh }) });
}

export interface SigningIn {
  /** Google's page, to open in a browser on this computer. */
  url: string;
  done: Promise<Tokens & { refresh: string }>;
  cancel(): void;
}

const SIGN_IN_WITHIN_MS = 10 * 60_000;

const page = (title: string, text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>:root{color-scheme:light dark}body{display:grid;place-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;font:17px/1.5 system-ui,sans-serif;background:light-dark(#dde3e6,#141a25);color:light-dark(#191e26,#eceff5)}h1{margin:0 0 6px;font-size:28px;line-height:1.2;letter-spacing:-.02em}p{margin:0;max-width:34ch}</style>
<h1>${title}</h1><p>${text}</p></html>`;

/**
 * Wait for the owner to sign in on Google's page. Google sends the browser back to an address
 * on this computer, which is there only for that. The password never comes near EverLoop.
 */
export async function signIn(net: Net, key: Key): Promise<SigningIn> {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const server = createServer();
  await new Promise<void>((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cancel = (): void => {};
  const done = new Promise<Tokens & { refresh: string }>((resolve, reject) => {
    const timer = setTimeout(() => cancel(), SIGN_IN_WITHIN_MS);
    timer.unref();
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      server.close();
      settle();
    };
    cancel = () => finish(() => reject(new GoogleError("The sign-in was not finished")));
    server.on("request", (req, res) => {
      const q = new URL(req.url ?? "/", address).searchParams;
      const show = (status: number, title: string, text: string) =>
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Referrer-Policy": "no-referrer", Connection: "close" }).end(page(title, text));
      // Browsers also ask for an icon, and any website could send somebody here.
      if (req.method !== "GET" || req.headers.host !== address.slice(7) || q.get("state") !== state) return void show(404, "Nothing here", "Go back to EverLoop.");
      const code = q.get("code");
      if (!code) {
        show(200, "Not connected", "Nothing was shared. You can close this tab and try again in EverLoop.");
        return finish(() => reject(new GoogleError(q.get("error") === "access_denied" ? "You did not allow it, so nothing is connected" : `Google refused the sign-in (${String(q.get("error")).slice(0, 80)})`)));
      }
      token(net, { grant_type: "authorization_code", code, redirect_uri: address, client_id: key.id, client_secret: key.secret, code_verifier: verifier })
        .then((t) => {
          const { refresh } = t;
          if (!refresh) throw new GoogleError("Google gave no lasting sign-in. Try again");
          show(200, "You are signed in", "You can close this tab and go back to EverLoop.");
          finish(() => resolve({ ...t, refresh }));
        })
        .catch((e: GoogleError) => {
          show(200, "Not connected", "Go back to EverLoop, which says why.");
          finish(() => reject(e));
        });
    });
  });
  done.catch(() => {}); // whoever waits for it gets the error; nobody has to
  const url = `${SIGN_IN}?${new URLSearchParams({
    client_id: key.id,
    redirect_uri: address,
    response_type: "code",
    scope: SCOPE,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    // Without it, Google gives a lasting sign-in only the first time.
    prompt: "consent",
  })}`;
  return { url, done, cancel: () => cancel() };
}

// ---------------------------------------------------------------------------
// Colab

function problemIn(status: number, said: any): GoogleError {
  const reasons: unknown[] = Array.isArray(said?.error?.details) ? said.error.details.map((d: any) => d?.reason) : [];
  if (reasons.includes("SERVICE_DISABLED")) return new GoogleError("Colab is not turned on for your key yet", "colab-off");
  if (status === 401) return new GoogleError("Google has ended this sign-in. Sign in again", "signed-out");
  return new GoogleError(`Google says: ${String(said?.error?.message ?? `error ${status}`).slice(0, 300)}`);
}

async function colab(net: Net, access: string, path: string, method = "GET"): Promise<any> {
  const res = await reach(net, `${COLAB}/v1beta/${path}`, { method, headers: { authorization: `Bearer ${access}` } });
  const said = await json(res);
  if (!res.ok) throw problemIn(res.status, said);
  return said;
}

const TIERS: Record<string, Tier> = { SUBSCRIPTION_TIER_FREE: "free", SUBSCRIPTION_TIER_PRO: "pro", SUBSCRIPTION_TIER_PRO_PLUS: "pro-plus" };

/** The plan as far as Google tells, and the cards this account may use. */
export async function readAccount(net: Net, access: string): Promise<{ tier: Tier | null; cards: string[] }> {
  const [subscription, specs] = [await colab(net, access, "subscription"), await colab(net, access, "runtimespecs")];
  const all = Array.isArray(specs?.runtimeSpecs) ? (specs.runtimeSpecs as any[]) : [];
  const cards = all.filter((s) => s?.eligible === true && s.key?.variant === "VARIANT_GPU" && /^[\w-]{1,20}$/.test(String(s.key?.accelerator))).map((s) => String(s.key.accelerator));
  return { tier: TIERS[String(subscription?.tier)] ?? null, cards: [...new Set(cards)] };
}

/** Machines of agents are called so. Everything else in the account is the owner's, and never touched. */
export const MACHINE_PREFIX = "everloop-";

export interface Machine {
  id: string;
  card: string;
}

/** The machines that agents started and that still exist. */
export async function listMachines(net: Net, access: string): Promise<Machine[]> {
  const said = await colab(net, access, "runtimes");
  return ((said?.runtimes ?? []) as any[])
    .map((r) => ({ id: String(r?.name ?? "").replace(/^runtimes\//, ""), card: String(r?.runtimeSpec?.key?.accelerator ?? "") }))
    .filter((m) => m.id.startsWith(MACHINE_PREFIX) && /^[a-z0-9-]+$/.test(m.id));
}

export async function stopMachine(net: Net, access: string, id: string): Promise<void> {
  if (!id.startsWith(MACHINE_PREFIX) || !/^[a-z0-9-]+$/.test(id)) throw new GoogleError(`${id} was not started by EverLoop`);
  await colab(net, access, `runtimes/${id}?allowMissing=true`, "DELETE");
}

/** Use one of the tools the agents have, in the same way. */
async function tool(net: Net, access: string, name: string, args: Record<string, unknown>): Promise<any> {
  const res = await reach(
    net,
    COLAB_MCP,
    {
      method: "POST",
      headers: { authorization: `Bearer ${access}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    },
    240_000,
  );
  const text = await res.text().catch(() => "");
  // The answer comes at once, or as the last of several events.
  const parts = (res.headers.get("content-type") ?? "").includes("event-stream") ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)) : [text];
  const said = parts.map((p) => { try { return JSON.parse(p) as any; } catch { return null; } }).findLast((m) => m?.result || m?.error);
  if (!res.ok) throw problemIn(res.status, said);
  const result = said?.result;
  const words = (result?.content as any[] | undefined)?.map((c) => (c?.type === "text" ? c.text : "")).join(" ").trim();
  if (said?.error || !result || result.isError) throw new GoogleError(`Google says: ${String(said?.error?.message ?? (words || "no answer")).slice(0, 300)}`);
  return result.structuredContent ?? JSON.parse(words || "{}");
}

export interface Tried {
  /** The card as it calls itself. */
  card: string;
  memoryGb: number;
  /** From asking for it to its answer. */
  seconds: number;
}

/** Start a small machine, ask its card who it is, and stop it again. `onStart` gets its id first, so that it is never forgotten. */
export async function tryMachine(net: Net, access: string, card: string, onStart: (id: string) => void): Promise<Tried> {
  const id = `${MACHINE_PREFIX}try-${randomBytes(4).toString("hex")}`;
  const from = Date.now();
  onStart(id);
  try {
    await tool(net, access, "create_runtime", { runtimeId: id, requestId: randomUUID(), runtime: { runtimeSpec: { key: { variant: "VARIANT_GPU", accelerator: card, shape: "SHAPE_STANDARD" } } } });
    const said = await tool(net, access, "execute_code", {
      session: `runtimes/${id}/sessions/main`,
      executionId: randomUUID(),
      code: 'import subprocess\nprint(subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True).stdout)',
    });
    const [, name, mib] = /^\s*(.+?),\s*(\d+)/.exec(String(said?.stdout ?? "")) ?? [];
    if (!name) throw new GoogleError("The machine started, but its graphics card did not answer. Try again");
    return { card: name, memoryGb: Math.round(Number(mib) / 1024), seconds: Math.round((Date.now() - from) / 1000) };
  } finally {
    await stopMachine(net, access, id);
  }
}
