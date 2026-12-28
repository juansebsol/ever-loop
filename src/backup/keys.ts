import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { z } from "zod";
import { isFromShell, writeSetting } from "../env.ts";
import type { Paths } from "../paths.ts";
import { CONNECTED, joinFile, splitFile } from "./files.ts";

/**
 * The key file: every key and sign-in that was entered in EverLoop, and where
 * the backups are. The owner downloads it and keeps it; it is never sent
 * anywhere. Without a password, whoever has the file can use the accounts.
 */

/** Settings that are about this computer only. */
const HERE = ["EVERLOOP_HOME", "EVERLOOP_PYTHON"];
const isKey = (name: string) => /^EVERLOOP_[A-Z0-9_]+$/.test(name) && !HERE.includes(name);

const FILES = Object.keys(CONNECTED);

const secretsSchema = z
  .object({
    /** `owner/name` of the repository with the backups, once there is one. */
    repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/).nullable(),
    /** What is in the .env file. */
    keys: z.record(z.string().refine(isKey), z.string().max(4000)),
    /** The secret part of files in `.everloop/`. */
    files: z.partialRecord(z.enum(FILES), z.record(z.string(), z.unknown())),
  })
  .strict();

export type Secrets = z.infer<typeof secretsSchema>;

const KIND = "ever-loop keys";
const base64 = z.string().regex(/^[A-Za-z0-9+/]+=*$/);
const head = { kind: z.literal(KIND), version: z.literal(1), made_at: z.string() };
const fileSchema = z.discriminatedUnion("locked", [
  z.object({ ...head, locked: z.literal(false), secrets: secretsSchema }),
  z.object({ ...head, locked: z.literal(true), salt: base64, iv: base64, tag: base64, data: base64 }),
]);

export class KeyFileError extends Error {}

/** All that is saved in EverLoop now. What is set in the terminal is not. */
export function readSecrets(p: Paths, repository: string | null): Secrets {
  const env = join(p.root, ".env");
  const keys = existsSync(env) ? Object.entries(parseEnv(readFileSync(env, "utf8"))).filter((e): e is [string, string] => isKey(e[0]) && Boolean(e[1])) : [];
  const files = FILES.filter((name) => existsSync(join(p.state, name))).map((name) => [name, splitFile(p, name).secret] as const).filter(([, secret]) => Object.keys(secret).length);
  return secretsSchema.parse({ repository, keys: Object.fromEntries(keys), files: Object.fromEntries(files) });
}

/** A second or so of work for each password somebody tries. */
const keyFrom = (password: string, salt: Buffer) => scryptSync(password.normalize("NFKC"), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });

export function writeKeyFile(secrets: Secrets, password: string | null, now = new Date()): string {
  const about = { kind: KIND, version: 1, made_at: now.toISOString() };
  if (password === null) return JSON.stringify({ ...about, locked: false, secrets }, null, 2) + "\n";
  if (password.length < 8) throw new KeyFileError("the password needs at least 8 characters");
  const [salt, iv] = [randomBytes(16), randomBytes(12)];
  const c = createCipheriv("aes-256-gcm", keyFrom(password, salt), iv);
  const data = Buffer.concat([c.update(JSON.stringify(secrets), "utf8"), c.final()]);
  return JSON.stringify({ ...about, locked: true, salt: salt.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") }, null, 2) + "\n";
}

export function openKeyFile(text: string, password: string | null): Secrets {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  if ((raw as { kind?: unknown } | null)?.kind !== KIND) throw new KeyFileError("this is not a key file of EverLoop. Its name begins with ever-loop-keys");
  const r = fileSchema.safeParse(raw);
  if (!r.success) throw new KeyFileError("this key file is damaged, or was made by a newer EverLoop");
  const f = r.data;
  if (!f.locked) return f.secrets;
  if (!password) throw new KeyFileError("this key file has a password. Enter it first");
  try {
    const d = createDecipheriv("aes-256-gcm", keyFrom(password, Buffer.from(f.salt, "base64")), Buffer.from(f.iv, "base64"), { authTagLength: 16 });
    d.setAuthTag(Buffer.from(f.tag, "base64"));
    return secretsSchema.parse(JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, "base64")), d.final()]).toString("utf8")));
  } catch {
    throw new KeyFileError("the password is not the right one for this file");
  }
}

/** The same for the same secrets, whatever their order. */
export function printOf(s: Secrets): string {
  const sorted = (x: unknown): unknown => (typeof x === "object" && x !== null && !Array.isArray(x) ? Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]) : x);
  return createHash("sha256").update(JSON.stringify(sorted(s))).digest("hex");
}

/** Whether a key file still has everything that is saved in EverLoop now. */
export function hasAll(file: Secrets, now: Secrets): boolean {
  const same = (a: Record<string, unknown>, b: Record<string, unknown>) => Object.entries(b).every(([name, value]) => isDeepStrictEqual(a[name], value));
  return same(file.keys, now.keys) && same(file.files, now.files) && (now.repository === null || file.repository === now.repository);
}

/** Put them where they were, to the rest of each file that came from a backup. Returns the names that are set in the terminal, where that value counts. */
export function putBack(p: Paths, s: Secrets): string[] {
  mkdirSync(p.state, { recursive: true });
  for (const [name, value] of Object.entries(s.files)) {
    const file = join(p.state, name);
    const open = existsSync(file) ? splitFile(p, name).open : {};
    writeFileSync(`${file}.tmp`, JSON.stringify(joinFile(open, value!), null, 2) + "\n", { mode: 0o600 });
    chmodSync(`${file}.tmp`, 0o600);
    renameSync(`${file}.tmp`, file);
  }
  const skipped: string[] = [];
  for (const [name, value] of Object.entries(s.keys)) {
    if (isFromShell(name)) skipped.push(name);
    else writeSetting(p.root, name, value);
  }
  return skipped;
}

/** Without a key file, the services for clips, pictures and voices start from the beginning: what is known about them belongs to a key. */
export function dropKeyless(p: Paths): void {
  const file = join(p.state, "media.json");
  if (!existsSync(file)) return;
  const { google, elevenlabs, ...rest } = JSON.parse(readFileSync(file, "utf8")) as Record<"google" | "elevenlabs", { key?: string } | undefined>;
  const kept = { ...(google?.key ? { google } : {}), ...(elevenlabs?.key ? { elevenlabs } : {}), ...rest };
  if ((google && !google.key) || (elevenlabs && !elevenlabs.key)) writeFileSync(file, JSON.stringify(kept, null, 2) + "\n", { mode: 0o600 });
}

/** Forget all of them on this computer. */
export function dropSecrets(p: Paths): void {
  const { keys } = readSecrets(p, null);
  for (const name of Object.keys(keys)) if (!isFromShell(name)) writeSetting(p.root, name, null);
  for (const name of FILES) rmSync(join(p.state, name), { force: true });
}
