import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NotFoundError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Net } from "../google.ts";
import type { Paths } from "../paths.ts";
import { checkKey } from "./google.ts";
import { SERVICE_TEXT, SERVICES, type Service } from "./offers.ts";

/**
 * The owner's key for a service that makes clips, pictures and music. It is in
 * `.everloop/media.json`, which git ignores and only this user can read, and in
 * a vault of the owner's Anthropic account. The sandbox of a session gets a
 * stand-in for it, and Anthropic puts the key into requests to that service
 * outside the sandbox. So no agent ever sees it.
 *
 * What it may cost is only counted here. The lock that holds is the owner's own
 * limit at the service, which is why connecting asks for that one too.
 */

/** The message is meant for the owner. */
export class MediaError extends Error {}

const schema = z
  .object({
    google: z
      .object({
        key: z.string(),
        /** Dollars a month, for all teams together. */
        limit: z.number().positive().optional(),
        credential_id: z.string().optional(),
      })
      .strict()
      .optional(),
    vault_id: z.string().optional(),
    /** The program the team makes them with, as it was uploaded last. */
    tool: z.object({ file_id: z.string(), sha256: z.string() }).strict().optional(),
  })
  .strict();

export type MediaConnection = z.infer<typeof schema>;

export interface MediaOptions extends Net {
  client: Anthropic;
  paths: Paths;
}

const fileOf = (p: Paths) => join(p.state, "media.json");

export function readMedia(p: Paths): MediaConnection {
  if (!existsSync(fileOf(p))) return {};
  let found;
  try {
    found = schema.safeParse(JSON.parse(readFileSync(fileOf(p), "utf8")));
  } catch {
    // Said below.
  }
  if (!found?.success) throw new MediaError(`${fileOf(p)} cannot be read. Delete it, and connect the service again`);
  return found.data;
}

function save(p: Paths, c: MediaConnection): MediaConnection {
  mkdirSync(p.state, { recursive: true });
  const tmp = `${fileOf(p)}.tmp`;
  writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600); // the mode above counts only for a new file
  renameSync(tmp, fileOf(p));
  return c;
}

export const changeMedia = (p: Paths, patch: Partial<MediaConnection>): MediaConnection => save(p, { ...readMedia(p), ...patch });

/** What the owner has to do next: a key, the most for a month, and who uses it. */
export type MediaStep = "key" | "limit" | "people" | "ready";

export function mediaStep(c: MediaConnection, service: Service = "google"): MediaStep {
  const s = c[service];
  return !s ? "key" : !s.limit ? "limit" : !c.vault_id || !s.credential_id ? "people" : "ready";
}

/** The services the teams can use now. */
export function servicesOn(p: Paths): Service[] {
  try {
    const c = readMedia(p);
    return SERVICES.filter((s) => mediaStep(c, s) === "ready");
  } catch {
    return []; // the page about AI media says what is wrong
  }
}

/** Try a key and keep it. One that works already is replaced only by one that works too. */
export async function useMediaKey(o: MediaOptions, key: string, service: Service = "google"): Promise<void> {
  await checkKey(o, key);
  const c = readMedia(o.paths);
  changeMedia(o.paths, { [service]: { ...c[service], key } });
  if (mediaStep(c, service) === "ready") await putIntoVault(o, service);
}

export function limitMedia(p: Paths, usd: number, service: Service = "google"): void {
  const s = readMedia(p)[service];
  if (!s) throw new MediaError(`enter a key from ${SERVICE_TEXT[service].title} first`);
  if (!(usd >= 1 && usd <= 10_000)) throw new MediaError("choose between $1 and $10,000 a month");
  changeMedia(p, { [service]: { ...s, limit: Math.round(usd * 100) / 100 } });
}

/** The last step: from now on, a session can get the key. */
export async function connectMedia(o: MediaOptions, service: Service = "google"): Promise<void> {
  const step = mediaStep(readMedia(o.paths), service);
  if (step === "key" || step === "limit") throw new MediaError(step === "key" ? "enter a key first" : "choose the most for a month first");
  if (step === "people") await putIntoVault(o, service);
}

async function putIntoVault(o: MediaOptions, service: Service): Promise<string> {
  const { vaults } = o.client.beta;
  const { title, hosts, secret } = SERVICE_TEXT[service];
  const c = readMedia(o.paths);
  const s = c[service]!;
  let vault = c.vault_id;
  if (vault && s.credential_id) {
    // Sessions at work take over the new key by themselves.
    try {
      await vaults.credentials.update(s.credential_id, { vault_id: vault, auth: { type: "environment_variable", secret_value: s.key } });
      return vault;
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw e;
    }
  }
  const put = (id: string) =>
    vaults.credentials.create(id, {
      display_name: `${title}, for AI media`,
      auth: { type: "environment_variable", secret_name: secret, secret_value: s.key, networking: { type: "limited", allowed_hosts: hosts }, injection_location: { header: true } },
    });
  const make = async () => {
    vault = (await vaults.create({ display_name: "EverLoop: AI media", metadata: { managed_by: "everloop" } })).id;
    changeMedia(o.paths, { vault_id: vault }); // at once, so that it is never forgotten
    return put(vault);
  };
  let credential;
  try {
    credential = vault ? await put(vault) : await make();
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
    credential = await make(); // the vault was deleted in the account
  }
  changeMedia(o.paths, { [service]: { ...s, credential_id: credential.id } });
  return vault!;
}

/** The vault for a session that starts now. Made again if somebody deleted it in the account. */
export async function vaultForSession(o: MediaOptions, service: Service = "google"): Promise<string> {
  const c = readMedia(o.paths);
  try {
    await o.client.beta.vaults.credentials.retrieve(c[service]!.credential_id!, { vault_id: c.vault_id! });
    return c.vault_id!;
  } catch (e) {
    if (!(e instanceof NotFoundError)) throw e;
    return putIntoVault(o, service);
  }
}

/** Take the key out of the vault and forget it here. Sessions at work lose it a little later. */
export async function disconnectMedia(o: MediaOptions): Promise<void> {
  const { vault_id } = readMedia(o.paths);
  if (vault_id) {
    await o.client.beta.vaults.delete(vault_id).catch((e: unknown) => {
      if (!(e instanceof NotFoundError)) throw e;
    });
  }
  rmSync(fileOf(o.paths), { force: true });
}
