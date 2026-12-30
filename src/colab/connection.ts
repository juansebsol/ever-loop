import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NotFoundError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Paths } from "../paths.ts";
import { CONNECTIONS, forgetPass, GoogleError, keepPass, keyInUse, keySchema, ownKey, parseKey, passFor, readSharedKey, renewalOf, sharedKeySchema, signIn, signOut, type Net, type SigningIn } from "../google.ts";
import { COLAB_MCP, COLAB_PERMISSION, readAccount } from "./google.ts";
import { PLAN_IDS, PLANS, type PlanId } from "./plans.ts";

/**
 * The owner's Google account, connected for the GPU time its plan includes.
 * Whoever runs EverLoop connects their own. What is needed for that is in
 * `.everloop/google.json`, which git ignores and only this user can read.
 *
 * Agents use Colab through Google's own endpoint. The sign-in for it lies in a
 * vault of the owner's Anthropic account: Anthropic adds it to their calls
 * outside the sandbox, so no agent ever sees it, and it works while this
 * computer is off. Anthropic also renews it: at Google, or through the website
 * if it was made there with the key for all visitors.
 */

const schema = z
  .object({
    /** One the owner made, or the one of the website for all its visitors. */
    key: z.union([sharedKeySchema, keySchema]).optional(),
    /** The lasting sign-in. */
    refresh: z.string().optional(),
    /** Google does not accept it any more. */
    ended: z.boolean().optional(),
    /** When Google last said what the account may use. Missing until Colab is turned on for the key. */
    read_at: z.string().optional(),
    tier: z.enum(["free", "pro", "pro-plus"]).nullable().optional(),
    cards: z.array(z.string()).default([]),
    plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]).optional(),
    /** What the plan includes in a month. */
    units: z.number().positive().optional(),
    /** How much of that the teams may use in a month. */
    limit: z.number().positive().optional(),
    /** The floors whose teams may use it. */
    floors: z.array(z.string()).default(["research"]),
    vault_id: z.string().optional(),
    credential_id: z.string().optional(),
  })
  .strict();

export type Connection = z.infer<typeof schema>;

export interface ColabOptions extends Net {
  client: Anthropic;
  paths: Paths;
}

const fileOf = (p: Paths) => join(p.state, CONNECTIONS.colab);

export function readConnection(p: Paths): Connection {
  if (!existsSync(fileOf(p))) return schema.parse({});
  const found = schema.safeParse(JSON.parse(readFileSync(fileOf(p), "utf8")));
  if (!found.success) throw new GoogleError(`${fileOf(p)} cannot be read. Delete it, and connect Google again`);
  return found.data;
}

function save(p: Paths, c: Connection): Connection {
  mkdirSync(p.state, { recursive: true });
  const tmp = `${fileOf(p)}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600); // the mode above counts only for a new file
  renameSync(tmp, fileOf(p));
  return c;
}

const change = (p: Paths, patch: Partial<Connection>) => save(p, { ...readConnection(p), ...patch });

/** What the owner has to do next. */
export type Step = "key" | "sign-in" | "colab" | "plan" | "ready";

export function stepOf(c: Connection): Step {
  if (!c.key) return "key";
  if (!c.refresh || c.ended) return "sign-in";
  if (!c.read_at) return "colab";
  return c.vault_id && c.limit ? "ready" : "plan";
}

/** Whether the teams can use it now. */
export function isReady(p: Paths): boolean {
  try {
    return stepOf(readConnection(p)) === "ready";
  } catch {
    return false; // its page says what is wrong
  }
}

/** It was connected, and Google has ended the sign-in since. */
export function hasEnded(p: Paths): boolean {
  try {
    const c = readConnection(p);
    return Boolean(c.vault_id && c.limit && c.ended);
  } catch {
    return false; // its page says what is wrong
  }
}

/**
 * Whether the team of a floor has the tools for it. A sign-in that has ended does not
 * count here: the team stays as it is, and gets no GPU until the owner signs in again.
 */
export function colabOn(p: Paths, floor: string): boolean {
  try {
    const c = readConnection(p);
    return Boolean(c.vault_id) && c.floors.includes(floor);
  } catch {
    return false; // its page says what is wrong
  }
}

// ---------------------------------------------------------------------------
// Connecting

/** Take the file the owner downloaded from Google. */
export function saveKey(p: Paths, text: string): Connection {
  const key = parseKey(text);
  const c = readConnection(p);
  if (c.vault_id) throw new GoogleError("Google is connected already. Disconnect it first to use another key");
  return save(p, { cards: [], floors: c.floors, key });
}

/** A pass for Google's machines that is good for a few more minutes at least. */
export async function access(o: Pick<ColabOptions, "paths" | "fetcher">): Promise<string> {
  return (await currentPass(o)).access;
}

async function currentPass(o: Pick<ColabOptions, "paths" | "fetcher">) {
  const { key, refresh, ended } = readConnection(o.paths);
  if (!key || !refresh) throw new GoogleError("Google is not connected", "signed-out");
  try {
    const pass = await passFor(o, COLAB_PERMISSION, key, refresh);
    if (ended) change(o.paths, { ended: undefined });
    return pass;
  } catch (e) {
    if (e instanceof GoogleError && e.problem === "signed-out") change(o.paths, { ended: true });
    throw e;
  }
}

const isOff = (e: unknown) => e instanceof GoogleError && e.problem === "off";

/** Open the way to Google's sign-in page: with the owner's key, or else with the one of the website. Once the owner has signed in there, everything Google tells is read. */
export async function startSignIn(o: ColabOptions): Promise<SigningIn> {
  const saved = readConnection(o.paths);
  const own = ownKey(saved);
  const key = own ?? (await readSharedKey(o, COLAB_PERMISSION)) ?? saved.key;
  if (!key) throw new GoogleError("There is no key from Google yet");
  const way = await signIn(o, COLAB_PERMISSION, key);
  const done = way.done.then(async (t) => {
    // Nobody but whoever runs the website can turn Colab on for its key, so without that nothing is kept.
    const account = own ? null : await readAccount(o, t.access).catch((e: unknown) => {
      throw isOff(e) ? new GoogleError("The one-click sign-in of this website is not ready: Colab is still off for its key. Until whoever runs it turns that on, connect manually") : e;
    });
    keepPass(t);
    const c = change(o.paths, { key, refresh: t.refresh, ended: undefined, read_at: undefined, ...(account && told(account)) });
    if (c.vault_id) await putIntoVault(o);
    // Colab may still be off for the owner's key. That is the next step then, not a failed sign-in.
    if (own) await readPlan(o).catch((e: unknown) => {
      if (!isOff(e)) throw e;
    });
    return t;
  });
  done.catch(() => {});
  return { ...way, done };
}

const told = ({ tier, cards }: Awaited<ReturnType<typeof readAccount>>) => ({ tier, cards, read_at: new Date().toISOString() });

/** Ask Google which plan and which cards the account has. */
export async function readPlan(o: Pick<ColabOptions, "paths" | "fetcher">): Promise<Connection> {
  return change(o.paths, told(await readAccount(o, await access(o))));
}

export interface PlanChoice {
  plan: PlanId;
  units: number;
  limit: number;
}

/** Save the plan and how much of it the teams may use, and give them the sign-in if they have none yet. */
export async function choosePlan(o: ColabOptions, { plan, units, limit }: PlanChoice): Promise<Connection> {
  const c = readConnection(o.paths);
  if (!c.read_at || c.ended) throw new GoogleError("Sign in to Google first");
  if (!c.cards.length) throw new GoogleError("Google offers this account no graphics cards right now");
  if (!(units >= 1 && units <= 100_000)) throw new GoogleError("Enter how many units your plan has in a month");
  if (!(limit >= 1 && limit <= units)) throw new GoogleError(`The team can have between 1 and ${units} units`);
  change(o.paths, { plan, units, limit });
  return c.vault_id ? readConnection(o.paths) : putIntoVault(o);
}

export function chooseFloors(p: Paths, floors: string[]): Connection {
  return change(p, { floors: [...new Set(floors)] });
}

async function putIntoVault(o: ColabOptions): Promise<Connection> {
  const { vaults } = o.client.beta;
  const pass = await currentPass(o);
  const c = readConnection(o.paths);
  const { key, refresh } = c;
  const { endpoint, secret } = renewalOf(key!, COLAB_PERMISSION);
  let vault = c.vault_id;
  if (vault && c.credential_id) {
    // Its key can never be changed, so a new sign-in takes the place of the old one.
    await vaults.credentials.delete(c.credential_id, { vault_id: vault }).catch((e: unknown) => {
      if (!(e instanceof NotFoundError)) throw e;
    });
  }
  const put = (id: string) =>
    vaults.credentials.create(id, {
      display_name: "Google Colab",
      auth: {
        type: "mcp_oauth",
        mcp_server_url: COLAB_MCP,
        access_token: pass.access,
        expires_at: pass.expiresAt,
        refresh: { client_id: key!.id, refresh_token: refresh!, token_endpoint: endpoint, token_endpoint_auth: secret === null ? { type: "none" } : { type: "client_secret_post", client_secret: secret } },
      },
    });
  const make = async () => {
    vault = (await vaults.create({ display_name: "EverLoop: Google Colab", metadata: { managed_by: "everloop" } })).id;
    change(o.paths, { vault_id: vault, credential_id: undefined }); // at once, so that it is never forgotten
    return put(vault);
  };
  let credential;
  try {
    credential = vault ? await put(vault) : await make();
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
    credential = await make(); // the vault was deleted in the account
  }
  return change(o.paths, { credential_id: credential.id });
}

/** Take the sign-in out of the vault, tell Google to forget it, and forget everything here. False if Google has to keep it, because the channel would end with it. */
export async function disconnect(o: ColabOptions): Promise<boolean> {
  const c = readConnection(o.paths);
  if (c.vault_id) {
    await o.client.beta.vaults.delete(c.vault_id).catch((e: unknown) => {
      if (!(e instanceof NotFoundError)) throw e;
    });
  }
  const shared = Boolean(c.refresh) && keyInUse(o.paths, c.key!, "youtube");
  if (c.refresh) {
    if (!shared) await signOut(o, c.refresh).catch(() => {}); // Google's own page can end it too
    forgetPass(c.refresh);
  }
  rmSync(fileOf(o.paths), { force: true });
  return !shared;
}

export const planTitle = (c: Connection): string => (c.plan ? PLANS[c.plan].title : "");
