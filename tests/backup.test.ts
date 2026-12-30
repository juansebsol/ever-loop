import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { provision } from "../src/anthropic/provision.ts";
import { readMedia } from "../src/media/connection.ts";
import { readSettings, stepOf } from "../src/posts/channel.ts";
import { backupState, checkKeyFile, connectBackup, isBackedUp, isUntouched, listBackups, makeBackup, makeKeyFile, restore, startFresh, teamReaches, type BackupOptions } from "../src/backup/backup.ts";
import { filesOf, placeOf } from "../src/backup/files.ts";
import { openKeyFile, writeKeyFile } from "../src/backup/keys.ts";
import { BACKUP_KEY } from "../src/backup/pages.ts";
import { addRule } from "../src/rules.ts";
import { createBuild } from "../src/builds.ts";
import { recordPhoneSpend, readPhoneSpend } from "../src/budget/phone.ts";
import { changeLimits, readLimits } from "../src/building.ts";
import { loadProject } from "../src/config/load.ts";
import { keepSetting, loadEnvFile, writeSetting } from "../src/env.ts";
import { addFloor, allFloors, hireType, isNew } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { settle } from "../src/setup.ts";
import { readState } from "../src/state.ts";
import { activeTopic, setActiveTopic } from "../src/topics.ts";
import { fakeClient } from "./fake-client.ts";
import { fakeGithub } from "./fake-github.ts";
import { copyWorkspace, newWorkspace } from "./helpers.ts";

const MINE = [BACKUP_KEY, "EVERLOOP_GITHUB_TOKEN", "EVERLOOP_VERCEL_TOKEN", "EVERLOOP_ODD"];
/** They are put together again from two places, so only what is in them is the same. */
const SPLIT = /youtube|media\.json|voices\.json/;
const NOON = new Date("2026-12-28T12:30:20Z");
const YOUTUBE = { key: { id: "id", secret: "very-secret-3", project: "ever-loop" }, refresh: "very-secret-1", channel: { id: "UC1", title: "Bread" }, connected: true, a_day: 2, time: "17:30", floors: ["films"] };
const MEDIA = { google: { key: "very-secret-4", limit: 40, credential_id: "cred_1" }, elevenlabs: { key: "very-secret-5", credential_id: "cred_2", since: "2026-12-01T00:00:00.000Z" }, speaks: { service: "elevenlabs" as const, id: "v1", name: "Ada" }, vault_id: "vlt_1" };
const ZONE = { timeZone: "UTC" };

/** Every file of a building with what is in it, as somebody would compare two computers. */
function everything(p: Paths): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory()) walk(join(dir, d.name));
      else out[relative(p.root, join(dir, d.name))] = readFileSync(join(dir, d.name)).toString("base64");
    }
  };
  walk(p.building);
  if (existsSync(p.state)) walk(p.state);
  delete out[".everloop/backup.json"];
  return out;
}

/** An office that was used for a while, with GitHub connected for backups. */
async function used(t: TestContext) {
  const p = paths(copyWorkspace({ harness: false }));
  const before = MINE.map((name) => [name, process.env[name]] as const);
  for (const name of MINE) delete process.env[name];
  t.after(() => {
    for (const name of MINE) writeSetting(p.root, name, null);
    for (const [name, value] of before) if (value !== undefined) process.env[name] = value;
  });
  const f = fakeClient();
  await provision({ client: f.client, paths: p, project: loadProject(p, "video-upscaling") });
  setActiveTopic(p, "video-upscaling");
  const studio = addFloor(p, "Films", "production").id;
  hireType(p, studio, "designer");
  addRule(p, "designer", "Never use a gradient.");
  changeLimits(p, { monthlyUsd: 333 });
  createBuild(p, { name: "bread-video", floor: studio, goal: "A video about baking bread at home" });
  const files = join(p.builds, "bread-video/files");
  mkdirSync(join(files, ".git"), { recursive: true });
  writeFileSync(join(files, "logo.png"), randomBytes(5000));
  writeFileSync(join(files, "long.mov"), randomBytes(7_000_000));
  writeFileSync(join(files, "empty.txt"), "");
  writeFileSync(join(files, "Grüße, 1.txt"), "ä\r\nno end of line");
  writeFileSync(join(files, ".git/config"), "a name that Git refuses");
  writeFileSync(join(files, "clip.mp4"), randomBytes(10));
  mkdirSync(join(p.state, "posts/abcdefabcdef"), { recursive: true });
  writeFileSync(join(p.state, "posts/abcdefabcdef/video.mp4"), randomBytes(100));
  recordPhoneSpend(p, { at: "2026-12-28T10:00:00Z", floor: studio, usd: 0.02 });
  // What does not belong in a backup.
  mkdirSync(join(p.state, "topics/video-upscaling/sessions/sesn_1"), { recursive: true });
  writeFileSync(join(p.state, "topics/video-upscaling/sessions/sesn_1/brief.md"), "a copy");
  mkdirSync(join(p.state, "voices"));
  writeFileSync(join(p.state, "voices/big.bin"), "a download");
  writeFileSync(join(p.building, ".DS_Store"), "junk");
  writeFileSync(join(p.state, "youtube.json"), JSON.stringify(YOUTUBE));
  writeFileSync(join(p.state, "media.json"), JSON.stringify(MEDIA));
  writeFileSync(join(p.state, "voices.json"), JSON.stringify({ key: "very-secret-2" }));
  keepSetting(p.root, "EVERLOOP_GITHUB_TOKEN", "github_pat_other");
  writeSetting(p.root, "EVERLOOP_ODD", "with 'spaces' #1");
  const g = fakeGithub();
  const o: BackupOptions = { paths: p, fetcher: g.fetcher };
  await connectBackup(o, "github_pat_backup");
  return { p, f, g, o, studio, files };
}

/** EverLoop on another computer: nothing in the environment, and no .env file. */
function otherComputer(old: Paths): Paths {
  for (const name of MINE) if (process.env[name]) writeSetting(old.root, name, null);
  const p = paths(newWorkspace());
  settle(p);
  return p;
}

test("a building comes back on another computer from GitHub and the key file, with every file as it was", async (t) => {
  const { p, g, o } = await used(t);
  assert.deepEqual([backupState(p).last, backupState(p).changed], [null, true]);
  const made = await makeBackup({ ...o, ...ZONE, now: NOON, looks: { "office people": "toys" } });
  assert.equal(made.name, "2026-12-28 12-30");
  assert.equal(backupState(p).changed, false);
  const stored = [...g.files()];
  assert.ok(stored.some(([path]) => path === "2026-12-28 12-30/building/floors/films.yaml"), "somebody can read it on GitHub");
  assert.match(g.files().get("README.md")!, /EverLoop backups/);
  assert.doesNotMatch(stored.map(([path, text]) => path + text).join("\n"), /very-secret|github_pat|a download|a copy|DS_Store/, "no keys, and nothing that can be loaded again");
  assert.equal(g.message(), "Backup 2026-12-28 12-30");

  assert.equal(backupState(p).keyFile, "none");
  const { name, text } = await makeKeyFile(o, null, NOON);
  assert.equal(backupState(p).keyFile, "current");
  assert.match(name, /^ever-loop-keys-2026-12-2\d\.json$/);
  const old = everything(p);
  const env = readFileSync(join(p.root, ".env"), "utf8");

  const q = otherComputer(p);
  const back = await restore({ paths: q, fetcher: g.fetcher, keys: openKeyFile(text, null) });
  assert.deepEqual([back.name, back.looks, back.skipped], ["2026-12-28 12-30", { "office people": "toys" }, []]);
  const now = everything(q);
  const left = Object.keys(old).filter((x) => now[x] !== old[x] && !SPLIT.test(x)).sort();
  assert.deepEqual(left, [".everloop/topics/video-upscaling/sessions/sesn_1/brief.md", ".everloop/voices/big.bin", "building/.DS_Store"], "only what can be loaded again is missing");
  assert.deepEqual(Object.keys(now).filter((x) => !(x in old)), []);
  assert.deepEqual(JSON.parse(readFileSync(join(q.state, "youtube.json"), "utf8")), YOUTUBE);
  assert.deepEqual(readMedia(q), MEDIA);
  assert.deepEqual(JSON.parse(g.files("2026-12-28 12-30/state/").get("youtube.json")!), { connected: true, a_day: 2, time: "17:30", floors: ["films"] }, "settings are no secret");
  assert.doesNotMatch(text, /17:30/, "so the key file does not get old when they change");
  assert.equal(statSync(join(q.state, "youtube.json")).mode & 0o777, 0o600);
  assert.deepEqual(readFileSync(join(q.root, ".env"), "utf8").split("\n").sort(), env.split("\n").sort());
  assert.equal(process.env.EVERLOOP_ODD, "with 'spaces' #1");
  assert.equal(activeTopic(q), "video-upscaling");
  assert.equal(readLimits(q).monthlyUsd, 333);
  assert.equal(readState(q, "video-upscaling").agent_id, readState(p, "video-upscaling").agent_id, "the same team in the same account");
  assert.equal(backupState(q).changed, false);
  assert.equal(existsSync(join(q.state, "restoring")), false);
});

test("backups are kept side by side, and what did not change is not sent again", async (t) => {
  const { p, g, o } = await used(t);
  await makeBackup({ ...o, ...ZONE, now: NOON });
  const first = g.sent;
  assert.ok(first > 9_000_000);
  addFloor(p, "One more", "custom");
  assert.equal(backupState(p).changed, true);
  assert.equal(await isBackedUp(o), false);
  const parts: number[] = [];
  assert.equal((await makeBackup({ ...o, ...ZONE, now: NOON, progress: (n) => parts.push(n) })).name, "2026-12-28 12-30-20", "in the same minute");
  assert.ok(g.sent - first < 30_000, `sent ${g.sent - first} characters again`);
  assert.equal(parts.at(-1), 1);
  assert.equal(await isBackedUp(o), true);
  await makeBackup({ ...o, ...ZONE, now: new Date("2027-01-02T08:05:00Z") });
  assert.deepEqual(await listBackups(o), [
    { name: "2027-01-02 08-05", floors: 4, topics: 2, builds: 1 },
    { name: "2026-12-28 12-30-20", floors: 4, topics: 2, builds: 1 },
    { name: "2026-12-28 12-30", floors: 3, topics: 2, builds: 1 },
  ]);
  const { text } = await makeKeyFile(o, null);
  const q = otherComputer(p);
  await restore({ paths: q, fetcher: g.fetcher, keys: openKeyFile(text, null), name: "2026-12-28 12-30" });
  assert.deepEqual(allFloors(q).map((f) => f.name), ["Websites", "Research", "Films"], "an older one can be chosen");
});

test("a fresh start needs a backup and a key file that have everything, and going back undoes it", async (t) => {
  const { p, g, o } = await used(t);
  const old = everything(p);
  const { text } = await makeKeyFile(o, "correct horse");
  const fresh = (keyFile = text, password: string | null = "correct horse") => startFresh({ ...o, keyFile, password });
  await assert.rejects(fresh(), /Back up again first/);
  await makeBackup({ ...o, ...ZONE, now: NOON });
  await assert.rejects(fresh(text, null), /has a password/);
  await assert.rejects(fresh(text, "wrong horse"), /not the right one/);
  await assert.rejects(fresh("{}"), /not a key file/);
  keepSetting(p.root, "EVERLOOP_VERCEL_TOKEN", "new-key");
  assert.equal(backupState(p).keyFile, "old");
  await assert.rejects(fresh(), /older than your keys/);
  keepSetting(p.root, "EVERLOOP_VERCEL_TOKEN", null);
  addRule(p, "tester", "Look twice.");
  await assert.rejects(fresh(), /Back up again first/);
  await makeBackup({ ...o, ...ZONE, now: new Date("2026-12-28T13:00:00Z") });
  g.edit("2026-12-28 13-00/building/rules/tester.md", null);
  await assert.rejects(fresh(), /Back up again first/, "GitHub is asked, not the note about the last one");
  assert.deepEqual(Object.keys(everything(p)).filter((x) => !(x in old)), ["building/rules/tester.md"], "nothing was removed until now");
  await makeBackup({ ...o, ...ZONE, now: new Date("2026-12-28T14:00:00Z") });

  const spent = readPhoneSpend(p);
  await fresh();
  assert.equal(isNew(p), true);
  assert.deepEqual(readdirSync(p.building), ["lab.yaml"]);
  assert.deepEqual(MINE.filter((name) => process.env[name]), []);
  assert.doesNotMatch(readFileSync(join(p.root, ".env"), "utf8"), /EVERLOOP/);
  assert.deepEqual(readdirSync(p.state).sort(), ["phone", "topics", "voices"]);
  assert.deepEqual(readPhoneSpend(p), spent, "what was spent still counts");
  assert.equal(readState(p, "video-upscaling").agent_id, undefined);

  // Somebody looks around, and the phone costs something.
  addFloor(p, "Just looking", "software");
  recordPhoneSpend(p, { at: "2026-12-28T15:00:00Z", floor: "websites", usd: 0.03 });
  assert.equal(isUntouched(p), true);
  await restore({ ...o, keys: openKeyFile(text, "correct horse") });
  assert.deepEqual(readPhoneSpend(p).map((s) => s.usd), [0.02, 0.03], "nothing is forgotten, and nothing counts twice");
  const now = everything(p);
  assert.deepEqual(Object.keys(old).filter((x) => now[x] !== old[x]).filter((x) => !/spend|DS_Store/.test(x) && !SPLIT.test(x)), []);
  assert.deepEqual([readSettings(p).time, readMedia(p)], ["17:30", MEDIA]);
  await assert.rejects(restore({ ...o, keys: openKeyFile(text, "correct horse") }), /in use/, "never over a building that is used");
});

test("without a key file, or when its key for GitHub has ended, a new key leads to the backups", async (t) => {
  const { p, g, o } = await used(t);
  await makeBackup({ ...o, ...ZONE, now: NOON });
  const { text } = await makeKeyFile(o, null);
  const q = otherComputer(p);
  const there: BackupOptions = { paths: q, fetcher: g.fetcher };
  g.keys = new Set(["github_pat_new"]);
  await assert.rejects(restore({ ...there, keys: openKeyFile(text, null) }), /does not accept this key/);
  assert.equal(isNew(q), true);
  await connectBackup(there, "github_pat_new");
  await restore({ ...there, keys: openKeyFile(text, null) });
  assert.equal(process.env[BACKUP_KEY], "github_pat_new", "the one that works stays");
  assert.equal(process.env.EVERLOOP_GITHUB_TOKEN, "github_pat_other");

  const r = otherComputer(q);
  await connectBackup({ ...there, paths: r }, "github_pat_new");
  await restore({ ...there, paths: r });
  assert.equal(allFloors(r).length, 3);
  assert.equal(process.env.EVERLOOP_GITHUB_TOKEN, undefined, "the keys have to be entered again then");
  assert.deepEqual([stepOf(readSettings(r)), readSettings(r).time, readMedia(r)], ["key", "17:30", { speaks: MEDIA.speaks, vault_id: "vlt_1" }]);
});

test("a backup that is not whole changes nothing, and none can write anywhere else", async (t) => {
  const { p, g, o } = await used(t);
  const { name } = await makeBackup({ ...o, ...ZONE, now: NOON });
  const keys = openKeyFile((await makeKeyFile(o, null)).text, null);
  const q = otherComputer(p);
  const fresh = everything(q);
  const tries = () => restore({ paths: q, fetcher: g.fetcher, keys });
  const good = g.head;
  const about = g.files().get(`${name}/backup.json`)!;
  for (const [path, content, says] of [
    ["building/floors/films.yaml", "name: Other\n", /was changed/],
    ["building/floors/films.yaml", null, /missing/],
    ["backup.json", about.replace('"building/lab.yaml"', '"building/../../../evil"'), /does not belong/],
    ["backup.json", about.replace('"building/lab.yaml"', '"state/voices/x"'), /does not belong/],
    ["backup.json", about.replace('"version": 1', '"version": 2'), /newer EverLoop/],
    ["backup.json", null, /missing/],
  ] as const) {
    g.edit(`${name}/${path}`, content);
    await assert.rejects(tries(), says);
    g.head = good;
  }
  // The line breaks while the files arrive.
  let left = 9;
  g.instead = (_, path) => (path.startsWith("/git/blobs/") && left-- <= 0 ? new Response("", { status: 500 }) : null);
  await assert.rejects(tries(), /answered 500/);
  assert.deepEqual(everything(q), fresh);
  g.instead = null;
  await tries();
  for (const bad of ["building", "building/", "building/../x", "/etc/passwd", "state/voices/x", "state/google.json/x", "state/backup.json", "state/topics/x/sessions/y/z", "x/y", "building/a\\b"]) assert.throws(() => placeOf(q, bad), /does not belong/, bad);
});

test("GitHub is told no more than needed, and its answers are understood", async (t) => {
  const { p, g, o } = await used(t);
  assert.equal(await teamReaches(o), false);
  g.keys.add("github_pat_other");
  assert.equal(await teamReaches(o), true, "the key of the team should not reach the backups");
  await assert.rejects(connectBackup(o, "wrong"), /does not accept this key/);
  g.isPrivate = false;
  await assert.rejects(connectBackup(o, "github_pat_backup"), /public/);
  await assert.rejects(makeBackup({ ...o, ...ZONE }), /public/);
  g.isPrivate = true;
  g.exists = false;
  await assert.rejects(connectBackup(o, "github_pat_backup"), /Create the repository first/);
  g.exists = true;
  assert.equal(g.head, null, "nothing was written by any of that");
  // Too many requests for a moment, and somebody else commits in between.
  let busy = 1;
  let moved = 1;
  g.instead = (method, path) => {
    if (method === "POST" && path === "/git/trees" && busy-- > 0) return new Response("{}", { status: 429, headers: { "retry-after": "0.01" } });
    if (method === "PATCH" && moved-- > 0) g.edit("README.md", "changed by hand");
    return null;
  };
  await makeBackup({ ...o, ...ZONE, now: NOON });
  assert.equal(g.files().get("README.md"), "changed by hand");
  assert.equal(await isBackedUp(o), true);
  symlinkSync(p.root, join(p.builds, "bread-video/files/link"));
  await assert.rejects(makeBackup({ ...o, ...ZONE }), /only points to something else: building\/builds\/bread-video\/files\/link/);
});

test("a key file is for its owner only", () => {
  const secrets = { repository: "sam/ever-loop-backup", keys: { EVERLOOP_ANTHROPIC_KEY: "sk-1" }, files: { "youtube.json": { refresh: "r" } } };
  const open = writeKeyFile(secrets, null);
  assert.deepEqual(openKeyFile(open, null), secrets);
  const locked = writeKeyFile(secrets, "Straße nach Rom");
  assert.doesNotMatch(locked, /sk-1|youtube|ever-loop-backup/);
  assert.deepEqual(openKeyFile(locked, "Straße nach Rom"), secrets);
  assert.notEqual(writeKeyFile(secrets, "Straße nach Rom"), locked);
  const flip = JSON.parse(locked) as Record<string, string>;
  flip.data = (flip.data!.startsWith("A") ? "B" : "A") + flip.data!.slice(1);
  assert.throws(() => openKeyFile(JSON.stringify(flip), "Straße nach Rom"), /not the right one/);
  assert.throws(() => writeKeyFile(secrets, "short"), /at least 8/);
  assert.throws(() => openKeyFile("not json", null), /not a key file/);
  for (const bad of [{ keys: { PATH: "/evil" } }, { keys: { EVERLOOP_HOME: "/evil" } }, { files: { "../x.json": {} } }, { repository: "https://evil" }]) {
    assert.throws(() => openKeyFile(open.replace(/"secrets": [\s\S]*\}\s*$/, `"secrets": ${JSON.stringify({ ...secrets, ...bad })}}`), null), /damaged/, JSON.stringify(bad));
  }
});

test("every file EverLoop remembers something in is either in a backup, in the key file, or can be loaded again", async (t) => {
  const { p } = await used(t);
  const inBackup = new Set(filesOf(p).files.map((f) => f.path));
  assert.ok(inBackup.has("state/topics/video-upscaling/state.json") && inBackup.has("state/active-topic") && inBackup.has("state/phone/spend.jsonl"));
  loadEnvFile(p.root);
  assert.deepEqual(Object.keys(checkKeyFile(p, writeKeyFile({ repository: "sam/ever-loop-backup", keys: { [BACKUP_KEY]: "github_pat_backup", EVERLOOP_GITHUB_TOKEN: "github_pat_other", EVERLOOP_ODD: "with 'spaces' #1" }, files: { "youtube.json": { key: YOUTUBE.key, refresh: YOUTUBE.refresh, channel: YOUTUBE.channel }, "media.json": { google: { key: MEDIA.google.key }, elevenlabs: { key: MEDIA.elevenlabs.key } }, "voices.json": { key: "very-secret-2" } } }, null), null).files), ["youtube.json", "media.json", "voices.json"]);
  // A name in the code that is in neither list is something new that was forgotten.
  const source = ["src", "office/server"].flatMap((dir) => readdirSync(join(import.meta.dirname, "..", dir), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => readFileSync(join(import.meta.dirname, "..", dir, f), "utf8"))).join("\n");
  const names = [...source.matchAll(/(?:p|paths)\.state, "([\w.-]+)"/g)].map((m) => m[1]!);
  const known = ["topics", "teams", "skills.json", "tools.json", "active-topic", "posts", "queue", "gpu-use.json", "media.json", "media-use.json", "media-try.jpg", "voice-samples", "phone", "voices", "voices.json", "restoring", "state"];
  assert.deepEqual([...new Set(names)].filter((n) => !known.includes(n)), [], "decide in src/backup/files.ts where it belongs");
});

test("a team that went on after the backup is updated from where it is now", async (t) => {
  const { p, f } = await used(t);
  const project = loadProject(p, "video-upscaling");
  const known = readState(p, "video-upscaling").agent_version!;
  const agents = (f.client as any).beta.agents;
  const { update } = agents;
  const asked: Array<number | undefined> = [];
  agents.retrieve = async (id: string) => ({ id, version: known + 4 });
  agents.update = async (id: string, q: { version?: number }) => {
    asked.push(q.version);
    if (q.version !== known + 4) throw new Error("the version is not the current one");
    return { ...(await update(id, q)), version: known + 5 };
  };
  addRule(p, "manager", "Say the price first.");
  await provision({ client: f.client, paths: p, project });
  assert.deepEqual(asked, [known, known + 4]);
  assert.equal(readState(p, "video-upscaling").agent_version, known + 5);
});
