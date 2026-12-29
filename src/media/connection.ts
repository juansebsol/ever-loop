import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NotFoundError } from "@anthropic-ai/sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { speaksSchema } from "../config/schema.ts";
import { ElevenLabs } from "../elevenlabs.ts";
import { GoogleError, type Net } from "../google.ts";
import type { Paths } from "../paths.ts";
import { checkKey } from "./google.ts";
import { SERVICE_TEXT, SERVICES, type Service } from "./offers.ts";
import { ELEVENLABS, GOOGLE_VOICES, type Speaks, type VoiceOption, type VoiceService } from "./voices.ts";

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
    /** For a narrator only. Its credits are limited at ElevenLabs. */
    elevenlabs: z
      .object({
        key: z.string(),
        credential_id: z.string().optional(),
        /** Sessions that began earlier do not have the key. */
        since: z.string().optional(),
      })
      .strict()
      .optional(),
    /** Who speaks in the videos, as the owner chose it last. */
    speaks: speaksSchema.optional(),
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
    return []; // the page of the account says what is wrong
  }
}

/** Try a key and keep it. One that works already is replaced only by one that works too. */
export async function useMediaKey(o: MediaOptions, key: string, service: Service = "google"): Promise<void> {
  await checkKey(o, key);
  const c = readMedia(o.paths);
  changeMedia(o.paths, { [service]: { ...c[service], key } });
  if (mediaStep(c, service) === "ready") await putIntoVault(o, service);
}

/** Whether the service has stopped accepting the key that is kept. False also when that cannot be found out now. */
export async function isRefused(o: Pick<MediaOptions, "paths" | "fetcher">, service: Service = "google"): Promise<boolean> {
  const key = readMedia(o.paths)[service]?.key;
  if (!key) return false;
  return checkKey(o, key).then(
    () => false,
    (e) => e instanceof GoogleError && e.problem === "signed-out",
  );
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

async function putIntoVault(o: MediaOptions, service: Service | "elevenlabs"): Promise<string> {
  const { vaults } = o.client.beta;
  const { title, hosts, secret } = service === "elevenlabs" ? ELEVENLABS : SERVICE_TEXT[service];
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
  changeMedia(o.paths, { [service]: { ...s, credential_id: credential.id, ...(service === "elevenlabs" ? { since: new Date().toISOString() } : {}) } });
  return vault!;
}

/** The vault for a session that starts now. What somebody deleted in the account is made again. */
export async function vaultForSession(o: MediaOptions): Promise<string> {
  for (const service of ["google", "elevenlabs"] as const) {
    const c = readMedia(o.paths);
    const s = c[service];
    if (!s) continue;
    try {
      await o.client.beta.vaults.credentials.retrieve(s.credential_id!, { vault_id: c.vault_id! });
    } catch (e) {
      if (!(e instanceof NotFoundError)) throw e;
      await putIntoVault(o, service);
    }
  }
  return readMedia(o.paths).vault_id!;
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

// ---------------------------------------------------------------------------
// Voices for a narrator

/** Whose voices the teams can use now. */
export function voicesOn(p: Paths): VoiceService[] {
  if (!servicesOn(p).includes("google")) return [];
  return readMedia(p).elevenlabs?.credential_id ? ["google", "elevenlabs"] : ["google"];
}

/** Let the teams use the voices of the owner's ElevenLabs account: the key goes into the vault, beside the one for Google. */
export async function connectVoices(o: MediaOptions, key: string): Promise<void> {
  if (!servicesOn(o.paths).includes("google")) throw new MediaError(`connect ${SERVICE_TEXT.google.title} first. The narrator is made with the same program as clips and pictures`);
  const [first] = await new ElevenLabs(key, o.fetcher).voices(); // tries the key, too
  if (!first) throw new MediaError("there is no voice in that ElevenLabs account");
  const { elevenlabs, speaks } = readMedia(o.paths);
  changeMedia(o.paths, { elevenlabs: { ...elevenlabs, key } });
  try {
    await putIntoVault(o, "elevenlabs");
  } catch (e) {
    changeMedia(o.paths, { elevenlabs });
    throw e;
  }
  // They connected it to use it.
  if (typeof speaks !== "object" || speaks.service !== "elevenlabs") changeMedia(o.paths, { speaks: { service: "elevenlabs", id: first.id, name: first.name.slice(0, 100) } });
}

/** Take the key for ElevenLabs out of the vault, and forget it here. */
export async function disconnectVoices(o: MediaOptions): Promise<void> {
  const { elevenlabs, vault_id, speaks } = readMedia(o.paths);
  if (elevenlabs?.credential_id && vault_id) {
    await o.client.beta.vaults.credentials.delete(elevenlabs.credential_id, { vault_id }).catch((e: unknown) => {
      if (!(e instanceof NotFoundError)) throw e;
    });
  }
  changeMedia(o.paths, { elevenlabs: undefined, ...(typeof speaks === "object" && speaks.service === "elevenlabs" ? { speaks: undefined } : {}) });
}

export interface VoiceList {
  voices: Array<VoiceOption & { sample?: string }>;
  /** Why those of ElevenLabs are missing. */
  problem: string | null;
}

/** Every voice a narrator can have. Those of ElevenLabs come first: who connected it wants them. */
export async function listVoices(o: Net & { paths: Paths }): Promise<VoiceList> {
  const on = voicesOn(o.paths);
  const google = on.includes("google") ? GOOGLE_VOICES : [];
  if (!on.includes("elevenlabs")) return { voices: [...google], problem: null };
  try {
    const own = await new ElevenLabs(readMedia(o.paths).elevenlabs!.key, o.fetcher).voices();
    return { voices: [...own.flatMap(({ id, name, about, sample }) => (/^[\w-]{1,80}$/.test(id) ? [{ service: "elevenlabs" as const, id, name: name.slice(0, 100), about, sample }] : [])), ...google], problem: null };
  } catch (e) {
    return { voices: [...google], problem: (e as Error).message };
  }
}

/** What a new job begins with: what was chosen last, as long as it is there. Null: nobody can read a script. */
export function usualSpeaks(p: Paths): Speaks | null {
  const on = voicesOn(p);
  if (!on.length) return null;
  const { speaks } = readMedia(p);
  if (speaks && (speaks === "clips" || on.includes(speaks.service))) return speaks;
  const { service, id, name } = GOOGLE_VOICES[0]!;
  return { service, id, name };
}
