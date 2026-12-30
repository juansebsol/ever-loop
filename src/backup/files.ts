import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONNECTIONS } from "../google.ts";
import type { Paths } from "../paths.ts";

/**
 * What belongs to a building: all of `building/`, and from `.everloop/` what
 * EverLoop remembers, such as which team in the owner's account belongs to
 * which floor. Keys and sign-ins are never part of it (`keys.ts` has those),
 * and what can be loaded again is left out too.
 */

const REMEMBERED = ["active-topic", "skills.json", "tools.json", "gpu-use.json", "media-use.json", "scripts.json", "ideas.json", "phone", "posts", "queue", "teams", "topics"];
/** In the folder of a topic: copies of results, of the notes at Anthropic, and the offline demo. */
const COPIES = /^topics\/[^/]+\/(sessions|memory-mirror|demo-[^/]*)$/;
const JUNK = /^(\.DS_Store|Thumbs\.db|.*\.tmp)$/;

/**
 * Files with a key or a sign-in in them, and what in them is no secret: only
 * that is in a backup. Everything else, also what may be added one day, is in
 * the key file.
 */
export const CONNECTED: Record<string, string[]> = {
  [CONNECTIONS.colab]: ["ended", "read_at", "tier", "cards", "plan", "units", "limit", "floors", "vault_id", "credential_id"],
  [CONNECTIONS.youtube]: ["ended", "connected", "a_day", "time", "kids", "unasked", "numbers", "floors"],
  "media.json": ["google.limit", "google.credential_id", "elevenlabs.credential_id", "elevenlabs.since", "speaks", "vault_id", "tool"],
  "voices.json": ["chosen"],
};

type Fields = Record<string, unknown>;
const isFields = (x: unknown): x is Fields => typeof x === "object" && x !== null && !Array.isArray(x);

/** The two parts of such a file. */
export function splitFile(p: Paths, name: string): { open: Fields; secret: Fields } {
  let all: unknown;
  try {
    all = JSON.parse(readFileSync(join(p.state, name), "utf8"));
  } catch {
    all = null;
  }
  if (!isFields(all)) throw new Error(`${join(p.state, name)} cannot be read. Delete it, and connect the service again`);
  const part = (from: Fields, wanted: boolean, at = ""): Fields =>
    Object.fromEntries(
      Object.entries(from).flatMap(([key, value]) => {
        const path = `${at}${key}`;
        if (isFields(value) && CONNECTED[name]!.some((x) => x.startsWith(`${path}.`))) {
          const inside = part(value, wanted, `${path}.`);
          return Object.keys(inside).length ? [[key, inside]] : [];
        }
        return CONNECTED[name]!.includes(path) === wanted ? [[key, value]] : [];
      }),
    );
  return { open: part(all, true), secret: part(all, false) };
}

/** Both parts together again. */
export const joinFile = (open: Fields, secret: Fields): Fields =>
  Object.fromEntries([...new Set([...Object.keys(open), ...Object.keys(secret)])].map((key) => {
    const [a, b] = [open[key], secret[key]];
    return [key, isFields(a) && isFields(b) ? joinFile(a, b) : key in secret ? b : a];
  }));

const nameIn = (path: string) => (path.startsWith("state/") && Object.hasOwn(CONNECTED, path.slice(6)) ? path.slice(6) : null);
const openPart = (p: Paths, name: string) => JSON.stringify(splitFile(p, name).open, null, 2) + "\n";

/** GitHub takes text. Everything else, and what is very long, goes there as Base64 in parts of this size. */
const PART = 3_000_000;
/** A setup has dozens of files. With many thousands, something is there that does not belong. */
const MOST_FILES = 20_000;

/** One text as it is stored in a backup, with the hash Git gives it. */
export interface Piece {
  name: string;
  sha: string;
}

export interface KeptFile {
  /** `building/...` or `state/...` */
  path: string;
  size: number;
  /** Stored as it is, under its own name. */
  text: boolean;
  pieces: Piece[];
}

export const blobSha = (content: Buffer | string): string => {
  const data = Buffer.from(content);
  return createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
};

/** Where a file of a backup is on this computer. Only the two known places, and never outside of them. */
export function placeOf(p: Paths, path: string): string {
  const [top, ...parts] = path.split("/");
  const root = top === "building" ? p.building : top === "state" ? p.state : null;
  const fine = parts.length > 0 && parts.every((x) => x && x !== "." && x !== ".." && !/[\\\0]/.test(x));
  if (!root || !fine || (top === "state" && !belongs(parts.join("/")))) throw new Error(`the backup has a file in a place where it does not belong: ${path.slice(0, 100)}`);
  return join(root, ...parts);
}

const belongs = (path: string) => (REMEMBERED.includes(path.split("/")[0]!) || Object.hasOwn(CONNECTED, path)) && !COPIES.test(path.split("/").slice(0, 3).join("/"));

/** Everything a backup has to have. `strange`: what cannot be in one, such as a link to another folder. `anew`: read files again that seem to be the same. */
export function filesOf(p: Paths, { anew }: { anew?: boolean } = {}): { files: KeptFile[]; strange: string[] } {
  if (anew) known.clear();
  const files: KeptFile[] = [];
  const strange: string[] = [];
  const walk = (dir: string, path: string) => {
    if (!existsSync(dir)) return;
    for (const d of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = path ? `${path}/${d.name}` : d.name;
      if (JUNK.test(d.name) || (at.startsWith("state/") && !belongs(at.slice(6)))) continue;
      const connected = nameIn(at);
      if (d.isDirectory()) walk(join(dir, d.name), at);
      else if (d.isFile() && connected) files.push(plain(at, openPart(p, connected)));
      else if (d.isFile()) files.push(describe(join(dir, d.name), at));
      else strange.push(at);
    }
  };
  walk(p.building, "building");
  walk(p.state, "state");
  if (files.length > MOST_FILES) throw new Error(`there are ${files.length} files in this building, too many for a backup. Look into ${p.builds}: something large may be there that does not belong`);
  return { files, strange };
}

const plain = (path: string, text: string): KeptFile => ({ path, size: Buffer.byteLength(text), text: true, pieces: [{ name: path, sha: blobSha(text) }] });

const known = new Map<string, { at: string; file: KeptFile }>();

function describe(file: string, path: string): KeptFile {
  const { size, mtimeMs } = statSync(file);
  const at = `${size} ${mtimeMs}`;
  const before = known.get(file);
  if (before?.at === at && before.file.path === path) return before.file;
  const text = size <= PART ? textOf(readFileSync(file), path) : null;
  const kept: KeptFile = text !== null ? plain(path, text) : { path, size, text: false, pieces: [] };
  if (text === null) {
    // Named by what is in it, so that no name can be one that Git refuses.
    const whole = createHash("sha256");
    const parts = Array.from({ length: Math.max(1, Math.ceil(size / PART)) }, (_, i) => partOf(file, i));
    for (const x of parts) whole.update(x);
    const name = whole.digest("hex").slice(0, 32);
    kept.pieces = parts.map((x, i) => ({ name: `packed/${name}.${String(i + 1).padStart(3, "0")}`, sha: blobSha(x) }));
  }
  known.set(file, { at, file: kept });
  return kept;
}

/** Null if it is no plain text, or its name is one that Git refuses. */
function textOf(data: Buffer, path: string): string | null {
  const text = data.toString("utf8");
  return !text.includes("\0") && Buffer.from(text).equals(data) && !path.split("/").some((x) => /^\.git$/i.test(x) || /[\\\n]/.test(x)) ? text : null;
}

function partOf(file: string, i: number): string {
  const f = openSync(file, "r");
  try {
    const data = Buffer.alloc(PART);
    return data.subarray(0, readSync(f, data, 0, PART, i * PART)).toString("base64");
  } finally {
    closeSync(f);
  }
}

/** What to store for one piece of a file. */
export function contentOf(p: Paths, file: KeptFile, i: number): string {
  const connected = nameIn(file.path);
  if (connected) return openPart(p, connected);
  return file.text ? readFileSync(placeOf(p, file.path), "utf8") : partOf(placeOf(p, file.path), i);
}

/** The way back: the bytes of one piece. */
export const bytesOf = (file: Pick<KeptFile, "text">, content: Buffer): Buffer => (file.text ? content : Buffer.from(content.toString("latin1"), "base64"));
