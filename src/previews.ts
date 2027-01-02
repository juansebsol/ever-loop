import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LoadedProject } from "./config/load.ts";
import { projectStateDir, type Paths } from "./paths.ts";
import { siteOf } from "./site.ts";

/**
 * Previews: a build's website or game on Vercel, to click through while the team
 * is still working. The owner asks for one; the team has no key and puts nothing
 * online. The published folder goes from GitHub to Vercel, which builds it, so
 * no code of the team runs on this computer. It is sent as plain files, because
 * Vercel refuses commits of a private repository whose author is not a member
 * of the owner's Vercel team, and the team commits as "EverLoop".
 *
 * Endpoints: https://openapi.vercel.sh and https://docs.github.com/rest/git
 */

export const VERCEL_KEY = "EVERLOOP_VERCEL_TOKEN";
const VERCEL_TEAM = "EVERLOOP_VERCEL_TEAM";
export const VERCEL_KEY_PAGE = "https://vercel.com/account/tokens";

export class PreviewError extends Error {}

export interface PreviewOptions {
  paths: Paths;
  project: LoadedProject;
  githubToken: string | undefined;
  vercelToken?: string | undefined;
  /** A Vercel team, by id or by its name in addresses. Only needed when the key reaches several. */
  vercelTeam?: string | undefined;
  fetcher?: typeof fetch;
}

/** The last preview of a build, as remembered on this computer. */
interface Saved {
  project_id: string;
  team?: string;
  deployment_id?: string;
  /** Which version of the folder it shows. */
  version?: string;
  made_at?: string;
}

export interface Preview {
  state: "none" | "building" | "ready" | "failed";
  url: string | null;
  /** Its page at Vercel, with the full build log. */
  details: string | null;
  madeAt: string | null;
  /** Why it failed. */
  problem: string | null;
  /** The team has published something newer since. */
  outdated: boolean;
  /** Whether people without the owner's Vercel account can open it. Null when that is not known. */
  open: boolean | null;
}

const NONE: Preview = { state: "none", url: null, details: null, madeAt: null, problem: null, outdated: false, open: null };

export const vercelSettings = () => ({ vercelToken: process.env[VERCEL_KEY] || undefined, vercelTeam: process.env[VERCEL_TEAM] || undefined });

const savedFile = (o: PreviewOptions) => join(projectStateDir(o.paths, o.project.config.name), "preview.json");

function readSaved(o: PreviewOptions): Saved | null {
  return existsSync(savedFile(o)) ? (JSON.parse(readFileSync(savedFile(o), "utf8")) as Saved) : null;
}

function save(o: PreviewOptions, saved: Saved): void {
  mkdirSync(projectStateDir(o.paths, o.project.config.name), { recursive: true });
  writeFileSync(savedFile(o), JSON.stringify(saved, null, 2) + "\n");
}

// ---------------------------------------------------------------------------
// What the team published

interface PublishedFile {
  path: string;
  sha: string;
}

interface Tree {
  sha: string;
  truncated?: boolean;
  tree: Array<{ path: string; mode: string; type: string; sha: string }>;
}

function github(o: PreviewOptions) {
  const repo = o.project.config.results_repository;
  if (!repo) throw new PreviewError("this build has no repository, so there is nothing to make a preview from");
  if (!o.githubToken) throw new PreviewError(`${repo.token_env} is not set (run: everloop login)`);
  const base = `https://api.github.com/repos/${new URL(repo.url).pathname.slice(1).replace(/\.git$/, "")}`;
  const get = async (path: string, accept = "application/vnd.github+json"): Promise<Response> => {
    const res = await persistently(() => (o.fetcher ?? fetch)(`${base}${path}`, { headers: { authorization: `Bearer ${o.githubToken}`, accept, "user-agent": "everloop" }, signal: AbortSignal.timeout(300_000) }), "GitHub");
    if (!res.ok) throw new PreviewError(`GitHub answered ${res.status} for ${repo.url}`);
    return res;
  };
  return {
    tree: async (ref: string, whole = false) => (await (await get(`/git/trees/${encodeURIComponent(ref)}${whole ? "?recursive=1" : ""}`)).json()) as Tree,
    file: async (sha: string) => Buffer.from(await (await get(`/git/blobs/${sha}`, "application/vnd.github.raw+json")).arrayBuffer()),
    branch: repo.branch,
  };
}

/** The folder of the build as it is in the repository, or null if nothing was published yet. `version` changes with every change in it. */
async function findPublished(o: PreviewOptions): Promise<{ version: string } | null> {
  const { tree, branch } = github(o);
  let { sha, tree: entries } = await tree(branch);
  const folder = o.project.config.build?.folder ?? ".";
  for (const part of folder === "." ? [] : folder.split("/")) {
    const next = entries.find((e) => e.type === "tree" && e.path === part);
    if (!next) return null;
    ({ sha, tree: entries } = await tree(next.sha));
  }
  // A repository of its own starts with nothing but a README.
  return entries.some((e) => !/^(readme|license)/i.test(e.path)) ? { version: sha } : null;
}

const wanted = (path: string) => !path.split("/").some((part) => part === "node_modules" || part === ".git" || (part.startsWith(".env") && part !== ".env.example"));

async function listFiles(o: PreviewOptions, version: string): Promise<PublishedFile[]> {
  const all = await github(o).tree(version, true);
  if (all.truncated) throw new PreviewError("the build has too many files for a preview");
  // Links (mode 120000) could point anywhere.
  return all.tree.filter((e) => e.type === "blob" && e.mode !== "120000" && wanted(e.path)).map(({ path, sha }) => ({ path, sha }));
}

const FRAMEWORKS = [["next", "nextjs"], ["nuxt", "nuxtjs"], ["astro", "astro"], ["@sveltejs/kit", "sveltekit"], ["gatsby", "gatsby"], ["vite", "vite"]] as const;

/** Where in the folder the website is, and what it is made with. Null if there is none that Vercel can show. */
export async function findSite(files: ReadonlyArray<{ path: string }>, read: (path: string) => Promise<string>): Promise<{ root: string; framework: string | null } | null> {
  const named = (name: string) =>
    files
      .map((f) => f.path)
      .filter((p) => p === name || p.endsWith(`/${name}`))
      .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");
  for (const path of named("package.json").slice(0, 10)) {
    let uses: Record<string, unknown> = {};
    try {
      const { dependencies, devDependencies } = JSON.parse(await read(path)) as Record<string, Record<string, unknown> | undefined>;
      uses = { ...dependencies, ...devDependencies };
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
    }
    const framework = FRAMEWORKS.find(([name]) => name in uses)?.[1];
    if (framework) return { root: folderOf(path), framework };
  }
  // Godot puts a game beside its page. Its project, which lies there too, has no page.
  const pages = named("index.html");
  const page = pages.find((p) => files.some((f) => f.path === p.replace(/html$/, "pck"))) ?? pages[0];
  return page === undefined ? null : { root: folderOf(page).replace(/(^|\/)public$/, ""), framework: null };
}

// ---------------------------------------------------------------------------
// Vercel

type Query = Record<string, string | undefined>;

class Refused extends PreviewError {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function vercel(o: PreviewOptions, team?: string) {
  if (!o.vercelToken) throw new PreviewError("previews need a key from Vercel (run: everloop login)");
  const forTeam: Query = !team ? {} : team.startsWith("team_") ? { teamId: team } : { slug: team };
  return async <T>(method: string, path: string, opts: { query?: Query; json?: unknown; file?: Buffer } = {}): Promise<T> => {
    const url = new URL(`https://api.vercel.com${path}`);
    for (const [key, value] of Object.entries({ ...forTeam, ...opts.query })) if (value !== undefined) url.searchParams.set(key, value);
    const headers: Record<string, string> = { authorization: `Bearer ${o.vercelToken}` };
    if (opts.json !== undefined) headers["content-type"] = "application/json";
    if (opts.file) Object.assign(headers, { "content-type": "application/octet-stream", "x-vercel-digest": sha1(opts.file) });
    const body = opts.file ? new Uint8Array(opts.file) : opts.json === undefined ? undefined : JSON.stringify(opts.json);
    // Only what can be repeated without harm is tried again.
    // A game has one file of 32 MB, which takes a while on a slow line.
    const send = () => (o.fetcher ?? fetch)(url, { method, headers, body, signal: AbortSignal.timeout(opts.file ? 600_000 : 120_000) });
    const res = await (method === "GET" || opts.file ? persistently(send, "Vercel") : reach(send, "Vercel"));
    const text = await res.text();
    if (res.ok) return (text ? JSON.parse(text) : {}) as T;
    let said = "";
    try {
      said = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? "";
    } catch {
      // Not every error is JSON.
    }
    if (res.status === 401 || res.status === 403) throw new Refused(res.status, `Vercel did not accept the key: it is mistyped, expired or not allowed to do this${said ? ` ("${said}")` : ""}`);
    throw new Refused(res.status, `Vercel answered ${res.status}${said ? `: ${said}` : ""}`);
  };
}

const sha1 = (data: Buffer) => createHash("sha1").update(data).digest("hex");

async function reach(send: () => Promise<Response>, who: string): Promise<Response> {
  try {
    return await send();
  } catch (e) {
    throw new PreviewError(`could not reach ${who} (${(e as Error).message})`);
  }
}

async function persistently(send: () => Promise<Response>, who: string): Promise<Response> {
  for (let wait = 500; ; wait *= 3) {
    const last = wait > 2000;
    const res = await reach(send, who).catch((e: unknown) => {
      if (last) throw e;
      return null;
    });
    if (res && (last || (res.status < 500 && res.status !== 429))) return res;
    await new Promise((r) => setTimeout(r, wait));
  }
}

/** Which Vercel team the preview belongs to. The owner has to choose when there are several, because one of them pays for it. */
async function chooseTeam(o: PreviewOptions): Promise<string | undefined> {
  if (o.vercelTeam) return o.vercelTeam;
  try {
    const { teams } = await vercel(o)<{ teams: Array<{ id: string; slug: string }> }>("GET", "/v2/teams");
    if (teams.length > 1) throw new PreviewError(`the Vercel key reaches several teams (${teams.map((t) => t.slug).join(", ")}). Say which one to use, in .env: ${VERCEL_TEAM}=${teams[0]!.slug}`);
    return teams[0]?.id;
  } catch (e) {
    // A key for a single project or team may not list teams. What it may do shows in the next request.
    if (e instanceof Refused && e.status === 403) return undefined;
    throw e;
  }
}

interface VercelProject {
  id: string;
  /** Who has to sign in at Vercel to see it. Null: nobody. */
  ssoProtection?: unknown;
}

/**
 * The build's own project at Vercel. Anyone with the link can open a new one,
 * which is what the owner wants; Vercel would ask visitors to sign in unless
 * told so. One that is there already stays as it is, because the owner may have
 * closed it to others at Vercel.
 */
async function ensureProject(o: PreviewOptions): Promise<Saved> {
  const saved = readSaved(o);
  if (saved) {
    try {
      await vercel(o, saved.team)<VercelProject>("GET", `/v9/projects/${saved.project_id}`);
      return saved;
    } catch (e) {
      if (!(e instanceof Refused && e.status === 404)) throw e; // else the owner deleted it
    }
  }
  const team = await chooseTeam(o);
  const api = vercel(o, team);
  const name = projectName(o);
  let made: VercelProject;
  try {
    made = await api<VercelProject>("POST", "/v11/projects", { json: { name, ssoProtection: null } });
  } catch (e) {
    if (!(e instanceof Refused && e.status === 409)) throw e;
    made = await api<VercelProject>("GET", `/v9/projects/${name}`); // from an earlier copy of this workspace
  }
  const fresh: Saved = { project_id: made.id, ...(team ? { team } : {}) };
  save(o, fresh);
  return fresh;
}

const projectName = (o: PreviewOptions) => `everloop-${o.project.config.name}`;

interface Deployment {
  id: string;
  url?: string;
  readyState: string;
  errorMessage?: string | null;
  inspectorUrl?: string | null;
}

async function each<T>(items: readonly T[], atOnce: number, run: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let item = left.shift(); item !== undefined; item = left.shift()) await run(item);
  }));
}

/** Upload what the team published last, unless that is already there. Vercel then builds it, which takes a minute or two. */
export async function makePreview(o: PreviewOptions): Promise<void> {
  vercel(o); // without a key, say so first
  const published = await findPublished(o);
  if (!published) throw new PreviewError("the team has not published anything of this build yet. It does after each finished part");
  const project = await ensureProject(o);
  const api = vercel(o, project.team);
  if (project.deployment_id && project.version === published.version && stateOf(await deployment(o, project)) !== "failed") return;

  const files = await listFiles(o, published.version);
  const { file } = github(o);
  const shas = new Map(files.map((f) => [f.path, f.sha]));
  const site = await findSite(files, async (path) => (await file(shas.get(path)!)).toString("utf8"));
  if (!site) throw new PreviewError("there is no website or game in this build. Previews work for Next.js, Nuxt, Astro, SvelteKit, Gatsby, Vite, plain HTML and games that were exported for the web");
  // What is built at Vercel can need anything in the folder. Plain pages need only what lies beside them.
  const sent = site.framework ? files : files.filter((f) => !site.root || f.path.startsWith(`${site.root}/`));

  const uploaded: Array<{ file: string; sha: string; size: number }> = [];
  await each(sent, 8, async ({ path, sha }) => {
    const data = await file(sha);
    await api("POST", "/v2/files", { file: data });
    uploaded.push({ file: path, sha: sha1(data), size: data.length });
  });
  const made = await api<Deployment>("POST", "/v13/deployments", {
    query: { skipAutoDetectionConfirmation: "1", forceNew: "1" },
    json: { name: projectName(o), project: project.project_id, files: uploaded, projectSettings: { framework: site.framework, rootDirectory: site.root || null } },
  });
  save(o, { ...project, deployment_id: made.id, version: published.version, made_at: new Date().toISOString() });
}

/** What Vercel says about the last upload. Null when it is gone. */
async function deployment(o: PreviewOptions, saved: Saved): Promise<Deployment | null> {
  try {
    return await vercel(o, saved.team)<Deployment>("GET", `/v13/deployments/${saved.deployment_id}`);
  } catch (e) {
    if (e instanceof Refused && e.status === 404) return null;
    throw e;
  }
}

function stateOf(d: Deployment | null): Preview["state"] {
  return d === null || ["ERROR", "CANCELED", "BLOCKED"].includes(d.readyState) ? "failed" : d.readyState === "READY" ? "ready" : "building";
}

const address = (url: string | null | undefined) => (url && /^[\w.-]+$/.test(url) ? `https://${url}` : null);

/** The last preview, and whether there is something newer to show. */
export async function readPreview(o: PreviewOptions): Promise<Preview> {
  const saved = readSaved(o);
  if (!saved?.deployment_id) return NONE;
  const d = await deployment(o, saved);
  const state = stateOf(d);
  if (d === null) return NONE;
  const url = address(d.url);
  return {
    state,
    url: state === "ready" ? url : null,
    details: d.inspectorUrl?.startsWith("https://vercel.com/") ? d.inspectorUrl : null,
    madeAt: saved.made_at ?? null,
    problem: state === "failed" ? d.errorMessage || `Vercel could not build it (${d.readyState.toLowerCase()})` : null,
    outdated: state !== "building" && (await findPublished(o))?.version !== saved.version,
    open: state === "ready" && url ? await isOpen(o, saved, url) : null,
  };
}

/** Try the address the way a stranger would. Vercel answers those with its sign-in. */
async function isOpen(o: PreviewOptions, saved: Saved, url: string): Promise<boolean | null> {
  try {
    // A browser does not tell a website how another one answered, so there the settings of the project have to do.
    if (siteOf()) return !(await vercel(o, saved.team)<VercelProject>("GET", `/v9/projects/${saved.project_id}`)).ssoProtection;
    const res = await (o.fetcher ?? fetch)(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
    return res.status !== 401 && res.status !== 403 && !/^https:\/\/vercel\.com\//.test(res.headers.get("location") ?? "");
  } catch {
    return null;
  }
}

/** Turn off Vercel's sign-in for a build, so that anyone with the link can open its previews. Only on the owner's yes. */
export async function openToAnyone(o: PreviewOptions, { everyMs = 1000, tries = 10 } = {}): Promise<void> {
  const saved = readSaved(o);
  if (!saved?.deployment_id) throw new PreviewError("there is no preview of this build yet");
  await vercel(o, saved.team)("PATCH", `/v9/projects/${saved.project_id}`, { json: { ssoProtection: null } });
  const url = address((await deployment(o, saved))?.url);
  if (!url) return;
  for (let i = 0; i < tries; i++) {
    if (await isOpen(o, saved, url)) return;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  throw new PreviewError("Vercel still asks visitors to sign in. Look again in a minute, or check Deployment Protection in the settings of the project there");
}

/** Wait until Vercel has built it, or failed. After `limitMs` it is given back as it is then. */
export async function waitForPreview(o: PreviewOptions, { everyMs = 3000, limitMs = 10 * 60_000 } = {}): Promise<Preview> {
  for (const end = Date.now() + limitMs; ; ) {
    const preview = await readPreview(o);
    if (preview.state !== "building" || Date.now() > end) return preview;
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

/** For `everloop doctor`. */
export async function checkVercel(o: Pick<PreviewOptions, "vercelToken" | "vercelTeam" | "fetcher">): Promise<{ ok: boolean | null; message: string }> {
  if (!o.vercelToken) return { ok: null, message: "no key from Vercel, so builds have no previews (run: everloop login)" };
  try {
    const all = o as PreviewOptions;
    await vercel(all, await chooseTeam(all))("GET", "/v10/projects", { query: { limit: "1" } });
    return { ok: true, message: "Vercel: the key for previews works" };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
