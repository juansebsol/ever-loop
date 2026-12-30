import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import type { Paths } from "./paths.ts";
import { returnTo, siteOf } from "./site.ts";

/**
 * Signing in at Google with a key the owner made there. GPU time (`colab/`)
 * and the channel (`posts/`) each ask for their own permission, and each
 * keep their own sign-in. On the website, both can also be connected with
 * keys that are there for all visitors.
 *
 * https://developers.google.com/identity/protocols/oauth2/native-app
 */

const SIGN_IN = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";

/** Where the owner turns on a service of Google for their key. */
export const servicePage = (service: string, project: string) => `https://console.cloud.google.com/apis/library/${service}?project=${encodeURIComponent(project)}`;

/** What a connection may do, and what the owner is told if they did not allow it. */
export interface Permission {
  scope: string;
  missing: string;
  /** Where the website adds the secret half of its key for this. Not below `/api/`, which is the office in the browser. */
  oneClick: string;
}

/** `off`: the service is not turned on for the key. `unreachable`: trying again later may help. */
export type GoogleProblem = "signed-out" | "off" | "unreachable" | "other";

/** The message is meant for the owner. */
export class GoogleError extends Error {
  readonly problem: GoogleProblem;
  constructor(message: string, problem: GoogleProblem = "other") {
    super(message);
    this.problem = problem;
  }
}

/** A key the owner made at Google. It says which app asks, and opens nothing without a sign-in. */
export const keySchema = z.object({
  id: z.string(),
  secret: z.string(),
  project: z.string(),
  /** Only for EverLoop as a website: the one it was made for. Google sends nobody back to another. */
  site: z.string().optional(),
});
export type Key = z.infer<typeof keySchema>;

/** The key that whoever runs the website made for all its visitors. Its secret half stays there (`api/sign-in.ts`). */
export const sharedKeySchema = z.object({ id: z.string(), shared: z.literal(true) });
export type SharedKey = z.infer<typeof sharedKeySchema>;
const CLIENT_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/;
export const isShared = (key: Key | SharedKey): key is SharedKey => "shared" in key;
/** The key the owner made at Google, if they connect manually. */
export const ownKey = ({ key }: { key?: Key | SharedKey }): Key | null => (key && !isShared(key) ? key : null);

/** Read the file Google offers for download. Addresses in it are not used. */
export function parseKey(text: string): Key {
  const site = siteOf();
  let file: { installed?: Record<string, unknown>; web?: Record<string, unknown>; type?: unknown };
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new GoogleError("That is not the file from Google. Its name begins with client_secret and ends with .json");
  }
  if (site && file?.installed) throw new GoogleError('That key is for a program on a computer. Make another one, and choose "Web application" as the application type');
  if (site && file?.web && !(file.web.redirect_uris as unknown[] | undefined)?.includes(returnTo(site))) throw new GoogleError(`That key does not know this website yet. Add ${returnTo(site)} to its "Authorized redirect URIs" at Google, and download it again`);
  if (!site && file?.web) throw new GoogleError('That key is for a website. Make another one, and choose "Desktop app" as the application type');
  if (file?.type === "service_account") throw new GoogleError(`That is the key of a service account. Make one for a "${site ? "Web application" : "Desktop app"}" on the page above`);
  const { client_id: id, client_secret: secret, project_id: project } = (site ? file?.web : file?.installed) ?? {};
  if (typeof id !== "string" || !CLIENT_ID.test(id) || typeof secret !== "string" || !secret || typeof project !== "string" || !/^[a-z0-9:.-]+$/.test(project)) {
    throw new GoogleError("That file has no complete key in it. Download it again from Google");
  }
  return { id, secret, project, ...(site && { site }) };
}

export interface Net {
  fetcher?: typeof fetch;
}

export async function reach(net: Net, url: string, init: RequestInit, ms = 30_000): Promise<Response> {
  try {
    return await (net.fetcher ?? fetch)(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch {
    throw new GoogleError("Google could not be reached. Check your connection and try again", "unreachable");
  }
}

export const json = async (res: Response): Promise<any> => res.json().catch(() => null);

// ---------------------------------------------------------------------------
// Signing in

export interface Tokens {
  access: string;
  expiresAt: string;
  /** Only after signing in, not after every renewal. */
  refresh?: string;
}

/** The key for all visitors, or null if there is none here. */
export async function readSharedKey(net: Net, { oneClick }: Permission): Promise<SharedKey | null> {
  const site = siteOf();
  if (!site) return null;
  const said = await json(await reach(net, site + oneClick, {}, 5_000));
  return typeof said?.id === "string" && CLIENT_ID.test(said.id) ? { id: said.id, shared: true } : null;
}

/** Whether there is one. It is asked until the website answers, which does not change while somebody has it open. */
export function offersOneClick(net: Net, permission: Permission): () => Promise<boolean> {
  let known: Promise<boolean> | null = null;
  return () => (known ??= readSharedKey(net, permission).then(Boolean, () => ((known = null), false)));
}

const ELSEWHERE = "This was connected on the website. Disconnect it, and connect it here with a key of your own";

/** Where a sign-in with this key is renewed, and the secret half of the key, if that is not already there. */
export function renewalOf(key: Key | SharedKey, { oneClick }: Permission): { endpoint: string; secret: string | null } {
  if (!isShared(key)) return { endpoint: TOKEN_ENDPOINT, secret: key.secret };
  const site = siteOf();
  if (!site) throw new GoogleError(ELSEWHERE, "signed-out");
  return { endpoint: site + oneClick, secret: null };
}

async function token(net: Net, permission: Permission, key: Key | SharedKey, form: Record<string, string>): Promise<Tokens> {
  const { scope, missing } = permission;
  const { endpoint, secret } = renewalOf(key, permission);
  const res = await reach(net, endpoint, { method: "POST", body: new URLSearchParams(secret === null ? form : { ...form, client_id: key.id, client_secret: secret }) });
  if (res.status >= 500) throw new GoogleError("Google does not answer right now. Try again in a moment", "unreachable");
  const said = await json(res);
  if (!res.ok || typeof said?.access_token !== "string") {
    // The second one: this website has another key by now than the one that somebody signed in with.
    if (said?.error === "invalid_grant" || said?.error === "unauthorized_client") throw new GoogleError("Google has ended this sign-in. Sign in again", "signed-out");
    // The visitor can do nothing about that, and their sign-in is still good.
    if (isShared(key)) throw new GoogleError(`The one-click sign-in of this website does not work right now (${String(said?.error ?? res.status).slice(0, 80)}). Try again later, or connect manually`);
    if (said?.error === "invalid_client" || said?.error === "deleted_client") throw new GoogleError("Google does not know the key any more. Start again with a new one", "signed-out");
    throw new GoogleError(`Google refused the sign-in (${String(said?.error_description ?? said?.error ?? res.status)})`);
  }
  if (typeof said.scope === "string" && !said.scope.split(" ").includes(scope)) throw new GoogleError(missing);
  return {
    access: said.access_token,
    expiresAt: new Date(Date.now() + Number(said.expires_in ?? 3600) * 1000).toISOString(),
    ...(typeof said.refresh_token === "string" ? { refresh: said.refresh_token } : {}),
  };
}

/** They are short-lived, so they are only kept in memory. */
const passes = new Map<string, Tokens>();

export const keepPass = (t: Tokens & { refresh: string }) => void passes.set(t.refresh, t);
export const forgetPass = (refresh: string) => void passes.delete(refresh);

/** A pass for a lasting sign-in, good for a few more minutes at least. */
export async function passFor(net: Net, permission: Permission, key: Key | SharedKey, refresh: string): Promise<Tokens> {
  const known = passes.get(refresh);
  if (known && Date.parse(known.expiresAt) - Date.now() > 5 * 60_000) return known;
  const fresh = await token(net, permission, key, { grant_type: "refresh_token", refresh_token: refresh });
  passes.set(refresh, fresh);
  return fresh;
}

/** Where each connection keeps its key and its sign-in, in `.everloop/`. */
export const CONNECTIONS = { colab: "google.json", youtube: "youtube.json" } as const;

/** Google ends everything at once that somebody allowed one project, whatever key they signed in with. The website has both of its keys in one. */
const sameProject = (a: Key | SharedKey, b: Key | SharedKey): boolean => a.id === b.id || (isShared(a) ? isShared(b) : !isShared(b) && a.project === b.project);

/** Whether the other connection would end too if Google forgot the sign-in with this key. */
export function keyInUse(p: Paths, key: Key | SharedKey, by: keyof typeof CONNECTIONS): boolean {
  const file = join(p.state, CONNECTIONS[by]);
  if (!existsSync(file)) return false;
  try {
    const other = JSON.parse(readFileSync(file, "utf8")) as { key?: Key | SharedKey; refresh?: string };
    return Boolean(other.key && other.refresh) && sameProject(other.key!, key);
  } catch {
    return false; // its own page says what is wrong
  }
}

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
export async function signIn(net: Net, permission: Permission, key: Key | SharedKey): Promise<SigningIn> {
  const site = siteOf();
  if (isShared(key)) {
    if (!site) throw new GoogleError(ELSEWHERE);
  } else if (site !== key.site) throw new GoogleError(site ? "This key was made for EverLoop somewhere else, and Google brings nobody back here with it. Disconnect, and get a key for this website" : "This key was made for EverLoop as a website. Disconnect, and get one for this computer");
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const server = createServer();
  await new Promise<void>((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
  const address = site ? returnTo(site) : `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
      if (req.method !== "GET" || req.headers.host !== new URL(address).host || q.get("state") !== state) return void show(404, "Nothing here", "Go back to EverLoop.");
      const code = q.get("code");
      if (!code) {
        show(200, "Not connected", "Nothing was shared. You can close this tab and try again in EverLoop.");
        return finish(() => reject(new GoogleError(q.get("error") === "access_denied" ? "You did not allow it, so nothing is connected" : `Google refused the sign-in (${String(q.get("error")).slice(0, 80)})`)));
      }
      token(net, permission, key, { grant_type: "authorization_code", code, redirect_uri: address, code_verifier: verifier })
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
    scope: permission.scope,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    // Without it, Google gives a lasting sign-in only the first time.
    prompt: "consent",
  })}`;
  return { url, done, cancel: () => cancel() };
}
