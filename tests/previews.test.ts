import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { paths, projectStateDir } from "../src/paths.ts";
import { checkVercel, findSite, makePreview, openToAnyone, readPreview, type PreviewOptions } from "../src/previews.ts";
import { copyWorkspace } from "./helpers.ts";

const hash = (data: string) => createHash("sha1").update(data).digest("hex");
const NEXT_APP = { "package.json": '{"dependencies":{"next":"16"}}', "app/page.tsx": "export default () => null", "README.md": "# Bakery" };

/** GitHub and Vercel, as far as previews use them. The repository has a commit by "EverLoop", as in real life. */
function services(files: Record<string, string>) {
  const calls: Array<{ method: string; url: URL; json: any; auth: string | null }> = [];
  const uploads = new Map<string, string>();
  const vercel = {
    teams: [{ id: "team_1", slug: "me" }],
    project: null as null | { id: string; name: string; ssoProtection: { deploymentType: string } | null },
    state: "BUILDING",
    error: null as string | null,
    /** What people without the owner's account get. Null: as the project is set. */
    stranger: null as number | null,
    deployments: 0,
    key: "vercel-key",
  };
  const folder = "builds/2026-01-01-bakery";
  const tree = (entries: Record<string, string>, whole: boolean) => {
    const list = Object.entries(entries).map(([path, text]) => ({ path, mode: path.endsWith("link") ? "120000" : "100644", type: "blob", sha: `blob ${hash(text)}` }));
    return whole ? list : [...new Map(list.map((e) => [e.path.split("/")[0]!, e.path.includes("/") ? { ...e, path: e.path.split("/")[0]!, type: "tree" } : e])).values()];
  };
  const reply = (status: number, body: unknown = {}, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
  const fetcher = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const auth = new Headers(init.headers).get("authorization");
    const json = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method: init.method ?? "GET", url, json, auth });
    if (url.hostname === "api.github.com") {
      assert.equal(auth, "Bearer github-token");
      const [, what, encoded] = /\/repos\/me\/lab\/git\/(trees|blobs)\/(.+)$/.exec(url.pathname)!;
      const sha = decodeURIComponent(encoded!);
      if (what === "blobs") return reply(200, Object.values(files).find((text) => sha === `blob ${hash(text)}`)!);
      const version = `folder ${hash(JSON.stringify(files))}`;
      if (sha === "main") return reply(200, { sha: "root", tree: [{ path: "builds", mode: "040000", type: "tree", sha: "builds" }] });
      if (sha === "builds") return reply(200, { sha, tree: Object.keys(files).length ? [{ path: folder.split("/")[1], mode: "040000", type: "tree", sha: version }] : [] });
      assert.equal(sha, version);
      return reply(200, { sha, tree: tree(files, url.searchParams.has("recursive")) });
    }
    if (url.hostname === "bakery-1.vercel.app") {
      assert.equal(auth, null, "the address itself must be tried without any key");
      const status = vercel.stranger ?? (vercel.project!.ssoProtection ? 401 : 200);
      return status === 302 ? new Response(null, { status, headers: { location: "https://vercel.com/sso-api?url=x" } }) : reply(status);
    }
    assert.equal(url.hostname, "api.vercel.com");
    if (auth !== `Bearer ${vercel.key}`) return reply(403, { error: { code: "forbidden", message: "Not authorized" } });
    if (url.pathname === "/v2/teams") return reply(200, { teams: vercel.teams });
    if (url.pathname === "/v11/projects") {
      if (vercel.project) return reply(409, { error: { message: "exists" } });
      // Without a word about it, Vercel protects a new project.
      vercel.project = { id: "prj_1", name: json.name, ssoProtection: json.ssoProtection === undefined ? { deploymentType: "all" } : json.ssoProtection };
      return reply(200, vercel.project);
    }
    if (init.method === "PATCH" && url.pathname === "/v9/projects/prj_1") return reply(200, Object.assign(vercel.project!, json));
    if (url.pathname.startsWith("/v9/projects/")) return vercel.project && [vercel.project.id, vercel.project.name].includes(url.pathname.split("/")[3]!) ? reply(200, vercel.project) : reply(404, { error: { message: "gone" } });
    if (url.pathname === "/v10/projects") return reply(200, { projects: [] });
    if (url.pathname === "/v2/files") {
      const text = Buffer.from(init.body as Uint8Array).toString();
      assert.equal(new Headers(init.headers).get("x-vercel-digest"), hash(text));
      uploads.set(hash(text), text);
      return reply(200);
    }
    if (url.pathname === "/v13/deployments") return (vercel.state = "BUILDING"), reply(200, { id: `dpl_${++vercel.deployments}`, readyState: "QUEUED", url: "bakery-1.vercel.app" });
    if (url.pathname.startsWith("/v13/deployments/")) return reply(200, { id: "dpl", readyState: vercel.state, url: "bakery-1.vercel.app", errorMessage: vercel.error, inspectorUrl: "https://vercel.com/me/everloop-bakery/1" });
    throw new Error(`not expected: ${url}`);
  }) as typeof fetch;
  return { calls, uploads, vercel, fetcher, files, to: (path: string) => calls.filter((c) => c.url.pathname === path) };
}

function setUp(files: Record<string, string>, patch: Partial<PreviewOptions> = {}) {
  const p = paths(copyWorkspace({ harness: false }));
  createBuild(p, { name: "bakery", goal: "A small website for a bakery.", repository: "https://github.com/me/lab" });
  const project = loadProject(p, "bakery");
  project.config.build!.folder = "builds/2026-01-01-bakery";
  const s = services(files);
  const o: PreviewOptions = { paths: p, project, githubToken: "github-token", vercelToken: "vercel-key", fetcher: s.fetcher, ...patch };
  return { ...s, o };
}

test("a preview uploads what was published, and anyone with the link can open it", async () => {
  const { o, to, uploads, vercel } = setUp({ ...NEXT_APP, ".env": "KEY=secret", ".env.example": "KEY=", "node_modules/x/index.js": "x", "out-link": "/etc/passwd" });
  assert.equal((await readPreview(o)).state, "none");
  await makePreview(o);

  const project = to("/v11/projects")[0]!;
  assert.deepEqual(project.json, { name: "everloop-bakery", ssoProtection: null });
  const { json, url } = to("/v13/deployments")[0]!;
  assert.deepEqual(json.files.map((f: any) => f.file).sort(), [".env.example", "README.md", "app/page.tsx", "package.json"]);
  for (const f of json.files) assert.equal(uploads.get(f.sha)!.length, f.size);
  assert.deepEqual(json.projectSettings, { framework: "nextjs", rootDirectory: null });
  // Nothing says "production", and nothing about git, whose author Vercel would refuse.
  assert.deepEqual(Object.keys(json).sort(), ["files", "name", "project", "projectSettings"]);
  assert.equal(url.searchParams.get("teamId"), "team_1");

  assert.deepEqual(await readPreview(o).then(({ state, url: at }) => ({ state, at })), { state: "building", at: null });
  vercel.state = "READY";
  for (const [stranger, open] of [[401, false], [302, false], [200, true], [null, true]] as const) {
    vercel.stranger = stranger;
    const p = await readPreview(o);
    assert.deepEqual([p.state, p.url, p.open, p.outdated], ["ready", "https://bakery-1.vercel.app", open, false]);
  }
  assert.doesNotMatch(readFileSync(join(projectStateDir(o.paths, "bakery"), "preview.json"), "utf8"), /vercel-key|github-token/);
});

test("the same version is uploaded once, a newer one again", async () => {
  const { o, to, files, vercel } = setUp({ ...NEXT_APP });
  await makePreview(o);
  await makePreview(o); // still building
  vercel.state = "READY";
  await makePreview(o);
  assert.equal(to("/v13/deployments").length, 1);

  files["app/page.tsx"] = "export default () => 'new'";
  assert.equal((await readPreview(o)).outdated, true);
  await makePreview(o);
  assert.equal(to("/v13/deployments").length, 2);
  assert.equal(to("/v11/projects").length, 1);

  // One that failed can be tried again.
  vercel.state = "ERROR";
  vercel.error = 'Command "npm run build" exited with 1';
  assert.match((await readPreview(o)).problem!, /npm run build/);
  await makePreview(o);
  assert.equal(to("/v13/deployments").length, 3);
});

test("a project that is closed to others stays closed until the owner opens it", async () => {
  const { o, to, vercel, files, calls } = setUp({ ...NEXT_APP });
  await assert.rejects(openToAnyone(o), /no preview of this build yet/);
  vercel.project = { id: "prj_1", name: "everloop-bakery", ssoProtection: { deploymentType: "all" } };
  await makePreview(o);
  vercel.state = "READY";
  assert.equal((await readPreview(o)).open, false);
  files["app/page.tsx"] = "export default () => 'new'";
  await makePreview(o);
  assert.deepEqual([to("/v13/deployments").length, vercel.project.ssoProtection], [2, { deploymentType: "all" }]);

  await openToAnyone(o);
  const change = calls.find((c) => c.method === "PATCH")!;
  assert.deepEqual([change.json, change.url.searchParams.get("teamId")], [{ ssoProtection: null }, "team_1"]);
  vercel.state = "READY";
  assert.equal((await readPreview(o)).open, true);

  vercel.stranger = 401; // Vercel says yes, but still asks visitors to sign in
  await assert.rejects(openToAnyone(o, { everyMs: 1, tries: 2 }), /still asks visitors to sign in/);
});

test("on a website, Vercel says whether a preview is open, because a browser cannot see it", async () => {
  const { o, vercel, calls } = setUp({ ...NEXT_APP });
  process.env.EVERLOOP_SITE = "https://everloop.example";
  try {
    await makePreview(o);
    vercel.state = "READY";
    assert.equal((await readPreview(o)).open, true);
    vercel.project!.ssoProtection = { deploymentType: "all" };
    assert.equal((await readPreview(o)).open, false);
    assert.ok(!calls.some((c) => c.url.hostname === "bakery-1.vercel.app"));
  } finally {
    delete process.env.EVERLOOP_SITE;
  }
});

test("problems are said in words, before anything is uploaded", async () => {
  const { o, vercel, to } = setUp({ ...NEXT_APP });
  await assert.rejects(makePreview({ ...o, vercelToken: undefined }), /previews need a key from Vercel \(run: everloop login\)/);
  await assert.rejects(makePreview({ ...o, githubToken: undefined }), /EVERLOOP_GITHUB_TOKEN is not set/);
  await assert.rejects(makePreview({ ...o, vercelToken: "old" }), /did not accept the key/);
  vercel.teams.push({ id: "team_2", slug: "client" });
  await assert.rejects(makePreview(o), /several teams \(me, client\).*EVERLOOP_VERCEL_TEAM=me/);
  assert.equal(to("/v11/projects").length, 1); // the refused one
  await makePreview({ ...o, vercelTeam: "client" });
  assert.equal(to("/v13/deployments")[0]!.url.searchParams.get("slug"), "client");

  await assert.rejects(makePreview(setUp({}).o), /not published anything/);
  await assert.rejects(makePreview(setUp({ "README.md": "# Tool", "src/main.rs": "fn main() {}" }).o), /no website or game in this build/);

  assert.equal((await checkVercel({})).ok, null);
  assert.equal((await checkVercel({ vercelToken: "vercel-key", vercelTeam: "me", fetcher: o.fetcher })).ok, true);
  assert.equal((await checkVercel({ vercelToken: "old", fetcher: o.fetcher })).ok, false);
});

test("the website is found, also in a folder of its own", async () => {
  const look = (files: Record<string, string>) => findSite(Object.keys(files).map((path) => ({ path })), async (path) => files[path]!);
  assert.deepEqual(await look({ "package.json": '{"workspaces":["apps/*"]}', "apps/web/package.json": '{"dependencies":{"next":"16"},"devDependencies":{"vite":"7"}}' }), { root: "apps/web", framework: "nextjs" });
  assert.deepEqual(await look({ "public/index.html": "", "package.json": "not json" }), { root: "", framework: null });
  assert.deepEqual(await look({ "site/index.html": "", "docs/old/index.html": "" }), { root: "site", framework: null });
  assert.deepEqual(await look({ "first-screens/index.html": "", "first-screens/oven/index.html": "", "first-screens/map/index.html": "" }), { root: "first-screens", framework: null }, "before anything is built, the designs to choose from");
  assert.deepEqual(await look({ "first-screens/index.html": "", "package.json": '{"dependencies":{"next":"16"}}' }), { root: "", framework: "nextjs" }, "and then the website itself");
  assert.deepEqual(await look({ "index.html": "", "play/index.html": "", "play/index.pck": "", "game/project.godot": "" }), { root: "play", framework: null }, "a game lies beside its page");
  assert.equal(await look({ "main.py": "" }), null);
});
