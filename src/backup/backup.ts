import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { localDate, localTime } from "../budget/dates.ts";
import { listBuilds, listTopics } from "../config/load.ts";
import { isFromShell, keepSetting, loadEnvFile } from "../env.ts";
import type { Paths } from "../paths.ts";
import { holdSending } from "../posts/posts.ts";
import { settle } from "../setup.ts";
import { readAllStates, readFloorTeams } from "../state.ts";
import { EXPLORATION_TOPIC } from "../topics.ts";
import { blobSha, bytesOf, contentOf, filesOf, placeOf, type KeptFile } from "./files.ts";
import { BackupRepository, type Entry } from "./github.ts";
import { dropKeyless, dropSecrets, hasAll, openKeyFile, printOf, putBack, readSecrets, writeKeyFile, type Secrets } from "./keys.ts";
import { BACKUP_KEY } from "./pages.ts";

/**
 * Backup, restore and starting fresh. A backup is a folder in a private
 * repository of the owner, checked by reading it back. Keys are in a file of
 * their own that the owner keeps (`keys.ts`). Both together bring a building
 * back on any computer. Nothing here changes anything at Anthropic.
 */

export class BackupError extends Error {}

export interface BackupOptions {
  paths: Paths;
  /** For tests: what answers for GitHub. */
  fetcher?: typeof fetch;
}

const PLACE = "backup.json";
const LOOKS = "looks.json";

/** How the office looks and what is pinned, which is kept in the browser. */
export const looksSchema = z.record(z.string().max(40), z.string().max(4000)).refine((r) => Object.keys(r).length <= 20);
export type Looks = z.infer<typeof looksSchema>;

const manifestSchema = z.object({
  version: z.literal(1),
  made_at: z.string(),
  files: z.array(z.object({ path: z.string(), size: z.number().int().min(0), text: z.boolean(), pieces: z.array(z.object({ name: z.string(), sha: z.string() })).min(1) })),
});

// ---------------------------------------------------------------------------
// Where the backups are

const placeSchema = z.object({ repository: z.string(), /** The last one that was made and read back, and what was in it. */ last: z.object({ name: z.string(), at: z.string(), print: z.string() }).optional(), /** What was in the key file that was downloaded last, as a hash. */ keys: z.string().optional() });
type Place = z.infer<typeof placeSchema>;

function readPlace(p: Paths): Place | null {
  try {
    return placeSchema.parse(JSON.parse(readFileSync(join(p.state, PLACE), "utf8")));
  } catch {
    return null; // nothing is lost: it is found again with the key
  }
}

function writePlace(p: Paths, place: Place): void {
  mkdirSync(p.state, { recursive: true });
  writeFileSync(join(p.state, `${PLACE}.tmp`), JSON.stringify(place, null, 2) + "\n");
  renameSync(join(p.state, `${PLACE}.tmp`), join(p.state, PLACE));
}

const keyOf = (o: BackupOptions) => {
  loadEnvFile(o.paths.root);
  return process.env[BACKUP_KEY];
};

async function repositoryOf(o: BackupOptions): Promise<BackupRepository> {
  const key = keyOf(o);
  if (!key) throw new BackupError("connect GitHub for your backups first");
  const place = readPlace(o.paths);
  if (place) return new BackupRepository(place.repository, key, o.fetcher);
  const repo = await BackupRepository.of(key, o.fetcher);
  writePlace(o.paths, { repository: repo.name });
  return repo;
}

/** A key that was entered here counts first, because the one in a key file may have ended. */
async function repositoryFrom(o: BackupOptions, keys: Secrets | undefined): Promise<BackupRepository> {
  const key = keys?.keys[BACKUP_KEY];
  if (keys && !keyOf(o)) {
    if (!keys.repository || !key) throw new BackupError("this key file does not say where your backups are. Connect GitHub for them first, and choose the file again");
    return new BackupRepository(keys.repository, key, o.fetcher);
  }
  return repositoryOf(o);
}

/** Try a key for the backups and keep it. */
export async function connectBackup(o: BackupOptions, key: string): Promise<string> {
  if (isFromShell(BACKUP_KEY)) throw new BackupError(`${BACKUP_KEY} is set in the terminal where EverLoop was started, and that one counts. Change it there`);
  const repo = await BackupRepository.of(key, o.fetcher);
  keepSetting(o.paths.root, BACKUP_KEY, key);
  if (readPlace(o.paths)?.repository !== repo.name) writePlace(o.paths, { repository: repo.name });
  return repo.name;
}

/** Whether the key of the team reaches the backups too, which it should not. */
export async function teamReaches(o: BackupOptions): Promise<boolean> {
  const key = process.env.EVERLOOP_GITHUB_TOKEN;
  const place = readPlace(o.paths);
  if (!key || !place) return false;
  return new BackupRepository(place.repository, key, o.fetcher).check().then(() => true, () => false);
}

export function disconnectBackup(p: Paths): void {
  keepSetting(p.root, BACKUP_KEY, null);
  rmSync(join(p.state, PLACE), { force: true });
}

// ---------------------------------------------------------------------------
// Making one

const print = (files: KeptFile[]) => blobSha(files.flatMap((f) => [f.path, ...f.pieces.map((x) => x.sha)]).join("\n"));

export interface BackupState {
  /** `owner/name`, once GitHub is connected. */
  repository: string | null;
  last: { name: string; at: string } | null;
  /** Something is different from the last backup. */
  changed: boolean;
  /** Whether a key file was downloaded, and whether keys were added or changed since. */
  keyFile: "none" | "current" | "old";
  files: number;
  bytes: number;
}

/** What is known without asking GitHub. */
export function backupState(p: Paths): BackupState {
  const place = keyOf({ paths: p }) ? readPlace(p) : null;
  const { files } = filesOf(p);
  return {
    repository: place?.repository ?? null,
    last: place?.last ? { name: place.last.name, at: place.last.at } : null,
    changed: place?.last?.print !== print(files),
    keyFile: !place?.keys ? "none" : place.keys === printOf(readSecrets(p, place.repository)) ? "current" : "old",
    files: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
  };
}

const entriesOf = (files: KeptFile[]) => new Map(files.flatMap((f) => f.pieces.map((x, i) => [x.name, { sha: x.sha, file: f, i }] as const)));

export async function makeBackup(o: BackupOptions & { timeZone: string; looks?: Looks; now?: Date; progress?(part: number): void }): Promise<{ name: string; repository: string; files: number }> {
  const { paths: p, now = new Date() } = o;
  const repo = await repositoryOf(o);
  await repo.check(); // it may have been made public
  const { files, strange } = filesOf(p);
  if (strange.length) throw new BackupError(`this cannot be in a backup, because it only points to something else: ${strange.slice(0, 3).join(", ")}. Put the real files there, or remove it`);
  const wanted = entriesOf(files);
  const before = await repo.folders();
  // What an earlier backup has already is not sent again.
  const newest = [...before.keys()].sort().at(-1);
  const there = new Set(newest ? (await repo.filesIn(before.get(newest)!)).values() : []);
  const minute = `${localDate(now, o.timeZone)} ${localTime(now, o.timeZone).replace(":", "-")}`;
  const name = before.has(minute) ? `${minute}-${String(now.getUTCSeconds()).padStart(2, "0")}` : minute;
  if (before.has(name)) throw new BackupError("there is a backup of this moment already");
  const manifest = JSON.stringify({ version: 1, made_at: now.toISOString(), files } satisfies z.infer<typeof manifestSchema>, null, 2) + "\n";
  const looks = JSON.stringify(o.looks ?? {}, null, 2) + "\n";
  const extra: Array<[string, string]> = [[PLACE, manifest], [LOOKS, looks]];
  const all = wanted.size + extra.length;
  function* entries(): Generator<Entry> {
    for (const [path, content] of extra) yield { path, content };
    for (const [path, { sha, file, i }] of wanted) {
      if (there.has(sha)) {
        yield { path, sha };
        continue;
      }
      const content = contentOf(p, file, i);
      if (blobSha(content) !== sha) throw new BackupError(`${file.path} changed while the backup was made. Try again`);
      yield { path, content };
    }
  }
  await repo.store(name, entries(), `Backup ${name}`, (done) => o.progress?.(done / all));
  // Only what GitHub gives back counts.
  const found = await readBack(repo, name);
  for (const [path, sha] of [...[...wanted].map(([n, e]) => [n, e.sha] as const), ...extra.map(([n, content]) => [n, blobSha(content)] as const)]) {
    if (found.get(path) !== sha) throw new BackupError(`GitHub did not keep ${path} as it is, so this backup cannot be trusted. Try again`);
  }
  writePlace(p, { ...readPlace(p), repository: repo.name, last: { name, at: now.toISOString(), print: print(files) } });
  return { name, repository: repo.name, files: files.length };
}

/** GitHub can take a moment until everybody sees a new commit. */
async function readBack(repo: BackupRepository, name: string): Promise<Map<string, string>> {
  for (let tries = 0; ; tries++) {
    const tree = (await repo.folders()).get(name);
    if (tree) return repo.filesIn(tree);
    if (tries === 4) throw new BackupError("GitHub took the backup but does not show it. Look into the repository, and try again");
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export interface OneBackup {
  /** Its folder: date and time. */
  name: string;
  floors: number;
  topics: number;
  builds: number;
}

/** How many are looked into. The older ones are there by name only. */
const LOOKED_INTO = 12;

export type ListedBackup = OneBackup | Pick<OneBackup, "name">;

/** The newest first. `keys`: a key file that says where they are. */
export async function listBackups(o: BackupOptions, keys?: Secrets): Promise<ListedBackup[]> {
  const repo = await repositoryFrom(o, keys);
  const folders = [...(await repo.folders())].sort(([a], [b]) => (a < b ? 1 : -1));
  return Promise.all(
    folders.map(async ([name, tree], i) => {
      if (i >= LOOKED_INTO) return { name };
      const paths = [...(await repo.filesIn(tree)).keys()];
      const count = (what: RegExp) => paths.filter((x) => what.test(x)).length;
      return { name, floors: count(/^building\/floors\/[^/]+\.yaml$/), topics: count(/^building\/topics\/[^/]+\/everloop\.yaml$/), builds: count(/^building\/builds\/[^/]+\/everloop\.yaml$/) };
    }),
  );
}

// ---------------------------------------------------------------------------
// The key file

/** Its text, and the name to save it under. */
export async function makeKeyFile(o: BackupOptions, password: string | null, now = new Date()): Promise<{ name: string; text: string }> {
  const { name: repository } = await repositoryOf(o); // without it, the file would lead nowhere
  const secrets = readSecrets(o.paths, repository);
  const text = writeKeyFile(secrets, password, now);
  writePlace(o.paths, { ...readPlace(o.paths)!, keys: printOf(secrets) });
  return { name: `ever-loop-keys-${localDate(now, Intl.DateTimeFormat().resolvedOptions().timeZone)}.json`, text };
}

/** Whether it has everything that is saved in EverLoop now. */
export function checkKeyFile(p: Paths, text: string, password: string | null): Secrets {
  const s = openKeyFile(text, password);
  loadEnvFile(p.root);
  if (!hasAll(s, readSecrets(p, readPlace(p)?.repository ?? null))) throw new BackupError("this key file is older than your keys: some were added or changed since. Download a new one");
  return s;
}

// ---------------------------------------------------------------------------
// Going back to one

/** What was spent is kept through all of this, so that no limit starts from zero again. */
const SPENT = /^(phone\/spend\.jsonl|media-use\.json|gpu-use\.json|topics\/[^/]+\/external-spend\.jsonl)$/;

/** Whether nothing would be lost if another building took the place of this one. */
export function isUntouched(p: Paths): boolean {
  const { files } = filesOf(p);
  return (
    !readAllStates(p).some(({ state }) => state.agent_id || state.memory_store_id) &&
    !readFloorTeams(p).length &&
    !listBuilds(p).length &&
    listTopics(p).every((t) => t === EXPLORATION_TOPIC) &&
    !files.some((f) => /^state\/(posts\/|scripts\.json|ideas\.json)/.test(f.path))
  );
}

/** With a key file, its keys come back first, and they lead to the backups. */
export async function restore(o: BackupOptions & { name?: string; keys?: Secrets; progress?(part: number): void }): Promise<{ name: string; looks: Looks; skipped: string[] }> {
  const { paths: p } = o;
  if (!isUntouched(p)) throw new BackupError("this building is in use, and going back would replace it. Start fresh first, which makes sure that it is in a backup");
  const entered = keyOf(o);
  const repo = await repositoryFrom(o, o.keys);
  await repo.check();
  const folders = await repo.folders();
  const name = o.name ?? [...folders.keys()].sort().at(-1);
  if (!name) throw new BackupError(`there is no backup in ${repo.name} yet`);
  if (!folders.has(name)) throw new BackupError(`there is no backup ${name} in ${repo.name}`);

  const found = await repo.filesIn(folders.get(name)!);
  const text = async (file: string) => {
    const sha = found.get(file);
    if (!sha) throw new BackupError(`${file} is missing in this backup, so it cannot be used. Choose another one`);
    return JSON.parse((await repo.read(sha)).toString("utf8")) as unknown;
  };
  const about = manifestSchema.safeParse(await text(PLACE));
  if (!about.success) throw new BackupError("this backup was made by a newer EverLoop, or somebody changed it. Update EverLoop first, or choose another one");
  const looks = found.has(LOOKS) ? (looksSchema.safeParse(await text(LOOKS)).data ?? {}) : {};
  for (const f of about.data.files) {
    placeOf(p, f.path); // refuses every other place
    for (const x of f.pieces) if (found.get(x.name) !== x.sha) throw new BackupError(`${f.path} is missing or was changed in this backup. Choose another one`);
  }

  // Everything is loaded before anything is replaced.
  const waiting = join(p.state, "restoring");
  rmSync(waiting, { recursive: true, force: true });
  const staged: Paths = { ...p, building: join(waiting, "building"), state: join(waiting, "state") };
  mkdirSync(staged.building, { recursive: true });
  mkdirSync(staged.state, { recursive: true });
  try {
    let done = 0;
    await inParallel(about.data.files, async (f) => {
      const parts: Buffer[] = [];
      for (const x of f.pieces) parts.push(bytesOf(f, await repo.read(x.sha)));
      const file = placeOf(staged, f.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.concat(parts), { mode: f.path.startsWith("state/") ? 0o600 : 0o644 });
      o.progress?.(++done / about.data.files.length);
    });
    for (const f of about.data.files.filter((x) => x.path.startsWith("state/"))) {
      const [from, to] = [placeOf(staged, f.path), placeOf(p, f.path)];
      if (SPENT.test(f.path.slice(6)) && existsSync(to)) writeFileSync(from, (f.path.endsWith(".jsonl") ? lines : records)(readFileSync(from, "utf8"), readFileSync(to, "utf8")));
      mkdirSync(dirname(to), { recursive: true });
      renameSync(from, to);
    }
    const skipped = o.keys ? putBack(p, entered ? { ...o.keys, keys: { ...o.keys.keys, [BACKUP_KEY]: entered } } : o.keys) : [];
    // The building comes last: until then, all of this can simply be done again.
    if (existsSync(p.building)) renameSync(p.building, join(waiting, "before"));
    renameSync(staged.building, p.building);
    holdSending(p);
    dropKeyless(p);
    writePlace(p, { repository: repo.name, last: { name, at: about.data.made_at, print: print(about.data.files) }, ...(o.keys && { keys: printOf(readSecrets(p, repo.name)) }) });
    return { name, looks, skipped };
  } finally {
    rmSync(waiting, { recursive: true, force: true });
  }
}

/** Two records of what was spent become one, without counting anything twice. */
const lines = (a: string, b: string): string => [...new Set([...a.split("\n"), ...b.split("\n")])].filter(Boolean).join("\n") + "\n";

function records(a: string, b: string): string {
  type Uses = Record<string, Record<string, unknown>>;
  const [x, y] = [JSON.parse(a) as Uses, JSON.parse(b) as Uses];
  for (const [id, now] of Object.entries(y)) {
    const before = x[id] ?? {};
    const lists = Object.entries(now).filter((e): e is [string, Array<{ id: string }>] => Array.isArray(e[1]));
    x[id] = { ...before, ...now, ...Object.fromEntries(lists.map(([k, list]) => [k, [...((before[k] as typeof list | undefined) ?? []).filter((e) => !list.some((l) => l.id === e.id)), ...list]])) };
  }
  return JSON.stringify(x, null, 2) + "\n";
}

async function inParallel<T>(list: T[], run: (x: T) => Promise<void>): Promise<void> {
  const rest = [...list];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let x = rest.shift(); x !== undefined; x = rest.shift()) await run(x);
  }));
}

// ---------------------------------------------------------------------------
// Starting fresh

/** Whether the newest backup is this building as it is now. Asks GitHub, not the note about the last one. */
export async function isBackedUp(o: BackupOptions): Promise<boolean> {
  const repo = await repositoryOf(o);
  await repo.check();
  const folders = await repo.folders();
  const newest = [...folders.keys()].sort().at(-1);
  if (!newest) return false;
  const found = await repo.filesIn(folders.get(newest)!);
  const { files, strange } = filesOf(o.paths, { anew: true });
  const wanted = entriesOf(files);
  return !strange.length && [...wanted].every(([name, { sha }]) => found.get(name) === sha) && [...found.keys()].every((name) => name === PLACE || name === LOOKS || wanted.has(name));
}

/**
 * Remove the setup and all keys from this computer. Only what a backup and the
 * key file have, and only after both were read just now. What was spent stays
 * on record, and so do downloaded results and voices.
 */
export async function startFresh(o: BackupOptions & { keyFile: string; password: string | null }): Promise<void> {
  const { paths: p } = o;
  checkKeyFile(p, o.keyFile, o.password);
  if (!(await isBackedUp(o))) throw new BackupError("something changed since the last backup. Back up again first");
  const { files } = filesOf(p);
  dropSecrets(p);
  for (const f of files) if (f.path.startsWith("state/") && !SPENT.test(f.path.slice(6))) rmSync(placeOf(p, f.path), { force: true });
  rmSync(join(p.state, PLACE), { force: true });
  dropEmpty(p.state);
  rmSync(p.building, { recursive: true, force: true });
  settle(p);
}

function dropEmpty(dir: string): void {
  if (!existsSync(dir)) return;
  for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) dropEmpty(join(dir, d.name));
  if (!readdirSync(dir).length) rmdirSync(dir);
}
