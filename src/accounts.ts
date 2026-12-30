import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { parse } from "yaml";
import { z } from "zod";
import { ANTHROPIC_KEY, credentialHint, describeApiError } from "./anthropic/client.ts";
import { CONNECTIONS } from "./connections.ts";
import { listProjects, loadProject } from "./config/load.ts";
import { projectConfigSchema, type ProjectConfig } from "./config/schema.ts";
import { isFromShell, keepSetting, loadEnvFile } from "./env.ts";
import { checkResultsRepository } from "./github.ts";
import type { Paths } from "./paths.ts";
import { checkVercel, VERCEL_KEY, VERCEL_KEY_PAGE, vercelSettings } from "./previews.ts";
import { changeLab } from "./setup.ts";
import { readAllStates, readFloorTeams, readState } from "./state.ts";
import { activeTopic } from "./topics.ts";

/**
 * The owner's accounts whose keys can be entered in EverLoop: tried first, then
 * kept in the .env file. The others in `connections.ts` are connected in ways
 * of their own. No key ever goes to the browser or the team.
 */

export const ACCOUNTS = ["anthropic", "github", "vercel"] as const;
export type Account = (typeof ACCOUNTS)[number];

const RESULTS_NAME = "ever-loop-results";

export const ACCOUNT_TEXT: Record<Account, { title: string; for: string; page: string; steps: string[]; /** What there has to be before a key can be made. */ before?: { label: string; page: string; about: string } }> = {
  anthropic: {
    ...CONNECTIONS.anthropic,
    page: "https://platform.claude.com/keys/api-keys",
    steps: ['Create a key named "ever-loop".', "Copy it, and paste it here. It stays on this computer."],
  },
  github: {
    ...CONNECTIONS.github,
    page: "https://github.com/settings/personal-access-tokens/new?name=EverLoop+results&expires_in=90&contents=write",
    before: { label: "Create the repository", page: `https://github.com/new?name=${RESULTS_NAME}&visibility=private`, about: 'GitHub opens with the name filled in. Turn on "Add README", press "Create repository", and come back.' },
    steps: ['Under "Repository access", choose "Only select repositories" and pick only "ever-loop-results".', 'Leave the permission "Contents: Read and write" as it is, and press "Generate token".', "Copy it, and paste it here. It stays on this computer."],
  },
  vercel: {
    ...CONNECTIONS.vercel,
    page: VERCEL_KEY_PAGE,
    steps: ['Create a token named "ever-loop". A free account is enough for your own projects; for paid client work, Vercel asks for its paid plan.', "Copy it, and paste it here. It stays on this computer, and the team never gets it."],
  },
};

export interface AccountCheck {
  /** `unsure`: it could not be tried, such as without a connection. */
  state: "none" | "works" | "broken" | "unsure";
  says: string;
}

export interface AccountOptions {
  paths: Paths;
  client: Anthropic;
  /** For tests: what answers for the three services. */
  fetcher?: typeof fetch;
}

/** The repository for the results, from the settings of whatever can be read first. */
export function resultsRepository(paths: Paths): NonNullable<ProjectConfig["results_repository"]> | null {
  for (const name of [activeTopic(paths), ...listProjects(paths)]) {
    try {
      if (name) return loadProject(paths, name).config.results_repository ?? null;
    } catch {
      // Its settings have a problem, which is said elsewhere.
    }
  }
  try {
    return z.object({ results_repository: projectConfigSchema.shape.results_repository }).parse(parse(readFileSync(paths.lab, "utf8"))).results_repository ?? null;
  } catch {
    return null;
  }
}

export const repositoryName = (url: string): string => new URL(url).pathname.slice(1).replace(/\.git$/, "");

/** How to make a key. The repository for the results may be called differently from what is usual. */
export function stepsFor(paths: Paths, of: Account): string[] {
  const { url } = resultsRepository(paths) ?? {};
  return ACCOUNT_TEXT[of].steps.map((step) => (url ? step.replace(RESULTS_NAME, repositoryName(url).split("/").at(-1)!) : step));
}

/** The one of whoever the key belongs to. It is always called the same, so that nobody has to enter it. */
async function findRepository(token: string, token_env: string, fetcher: typeof fetch = fetch): Promise<NonNullable<ProjectConfig["results_repository"]>> {
  let login: string | undefined;
  try {
    const res = await fetcher("https://api.github.com/user", { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "everloop" }, signal: AbortSignal.timeout(10_000) });
    if (res.status === 401) throw new Error("GitHub rejected the token (expired or mistyped)");
    ({ login } = (await res.json()) as { login?: string });
  } catch (e) {
    throw /rejected/.test((e as Error).message) ? e : new Unreachable(`could not reach GitHub (${(e as Error).message})`);
  }
  if (!login) throw new Error("GitHub did not say whose key this is");
  return { url: `https://github.com/${login}/${RESULTS_NAME}`, branch: "main", token_env };
}

const settingOf = (paths: Paths, of: Account): string => (of === "anthropic" ? ANTHROPIC_KEY : of === "vercel" ? VERCEL_KEY : (resultsRepository(paths)?.token_env ?? "EVERLOOP_GITHUB_TOKEN"));

/** Whether there is a key or a sign-in at all. Asks nobody. */
export function hasAccount(paths: Paths, of: Account): boolean {
  return of === "anthropic" ? credentialHint() !== "none found" : Boolean(process.env[settingOf(paths, of)]);
}

/** In a word, for a list. Null if it is not connected. */
export function howConnected(paths: Paths, of: Account): "Signed in" | "Connected" | null {
  if (!hasAccount(paths, of)) return null;
  return of === "anthropic" && credentialHint() === "ant profile" ? "Signed in" : "Connected";
}

/** The key was entered in EverLoop, so it can be removed there too. */
export function isOwnKey(paths: Paths, of: Account): boolean {
  const name = settingOf(paths, of);
  return Boolean(process.env[name]) && !isFromShell(name);
}

/** Try it, without changing or spending anything. */
export async function checkAccount(o: AccountOptions, of: Account): Promise<AccountCheck> {
  loadEnvFile(o.paths.root); // it may have been changed by hand
  if (!hasAccount(o.paths, of)) return { state: "none", says: "Not connected." };
  switch (of) {
    case "anthropic": {
      const how = credentialHint();
      const by = how === "ant profile" ? "You are signed in with your browser." : isOwnKey(o.paths, of) ? "The key you entered works." : `It works, with ${how} from your terminal.`;
      return tried(async () => (await tryAnthropic(o.paths, o.client), by));
    }
    case "github":
      if (!resultsRepository(o.paths)) return { state: "unsure", says: "There is a key, but no repository for the results yet. Enter the key again, and it is found." };
      return tried(() => tryGithub(o, process.env[settingOf(o.paths, of)]!));
    case "vercel":
      return tried(() => tryVercel(o, vercelSettings().vercelToken!));
  }
}

/** Try a key and keep it. If it does not work, nothing changes. For Anthropic, a new client is needed then. */
export async function useKey(o: AccountOptions, of: Account, key: string): Promise<string> {
  const { root } = o.paths;
  loadEnvFile(root);
  const name = settingOf(o.paths, of);
  if (isFromShell(name)) throw new Error(`${name} is set in the terminal where EverLoop was started, and that one counts. Change it there`);
  if (!name.startsWith("EVERLOOP_")) throw new Error(`building/lab.yaml wants this key in ${name}, which is only read from your terminal. Set it there`);
  const says =
    of === "anthropic" ? (await tryAnthropic(o.paths, new Anthropic({ apiKey: key, ...(o.fetcher && { fetch: o.fetcher }) })), "The key works.")
    : of === "github" ? await tryGithub(o, key, { keep: true })
    : await tryVercel(o, key);
  keepSetting(root, name, key);
  return `${says} It is saved on this computer.`;
}

export function forgetKey(paths: Paths, of: Account): void {
  if (!isOwnKey(paths, of)) throw new Error("there is no key of this account to remove");
  keepSetting(paths.root, settingOf(paths, of), null);
}

/** Set in the terminal, these win over a sign-in, so it would change nothing. */
const fromTerminal = () => ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].find((name) => process.env[name]);

export interface SignInOptions {
  /** For tests. */
  command?: readonly [string, ...string[]];
  signal?: AbortSignal;
  /** Do not write into the terminal, because a screen is drawn there. */
  quiet?: boolean;
}

/**
 * Sign in to Anthropic with the browser, through Anthropic's own program. What
 * it says or asks is in the terminal where EverLoop was started. Afterwards a
 * new client is needed.
 */
export async function signIn(paths: Paths, { command = ["ant", "auth", "login"], signal, quiet }: SignInOptions = {}): Promise<void> {
  const other = fromTerminal();
  if (other) throw new Error(`${other} is set in the terminal where EverLoop was started, and that one counts. Remove it there first`);
  const [program, ...args] = command;
  const typed = command.join(" ");
  await new Promise<void>((done, failed) => {
    const child = spawn(program, args, { stdio: quiet ? "ignore" : "inherit", signal });
    child.on("error", (e: NodeJS.ErrnoException) =>
      failed(new Error(e.code === "ENOENT" ? `Anthropic's program for signing in, "${program}", is not on this computer. Use a key instead` : signal?.aborted ? "nobody signed in, so nothing changed" : e.message)),
    );
    child.on("exit", (code) => (code === 0 ? done() : failed(new Error(`the sign-in did not work. Try it in a terminal, which says why: ${typed}`))));
  });
  // A key would win over the sign-in the owner just asked for.
  if (isOwnKey(paths, "anthropic")) forgetKey(paths, "anthropic");
}

// ---------------------------------------------------------------------------

class Unreachable extends Error {}

async function tried(run: () => Promise<string>): Promise<AccountCheck> {
  try {
    return { state: "works", says: await run() };
  } catch (e) {
    const text = describeApiError(e);
    return { state: e instanceof Unreachable || e instanceof Anthropic.APIConnectionError ? "unsure" : "broken", says: `${text.charAt(0).toUpperCase()}${text.slice(1)}.` };
  }
}

/** Somebody waits for the answer. */
const SOON = { timeout: 10_000, maxRetries: 1 };

/** The team belongs to one workspace: with a key of another one, it and all its notes would seem to be gone. */
async function tryAnthropic(paths: Paths, client: Anthropic): Promise<void> {
  const team = [...readFloorTeams(paths), ...readAllStates(paths)].map(({ state }) => state.agent_id).find((id) => id !== undefined);
  try {
    if (team) await client.beta.agents.retrieve(team, {}, SOON);
    else await client.models.retrieve("claude-opus-5-6", {}, SOON);
  } catch (e) {
    if (team && e instanceof Anthropic.NotFoundError) throw new Error("this is another workspace or account than the one of your team. Its agents and notes are not there, so use a key from the same workspace");
    if (e instanceof Anthropic.AuthenticationError) throw new Error("Anthropic did not accept it: it is mistyped, expired or was deleted");
    throw e;
  }
}

/** `keep`: a repository that was found with the key is the one for the results from now on. */
async function tryGithub(o: AccountOptions, token: string, { keep }: { keep?: boolean } = {}): Promise<string> {
  const known = resultsRepository(o.paths);
  const repo = known ?? (await findRepository(token, "EVERLOOP_GITHUB_TOKEN", o.fetcher));
  const findings = await checkResultsRepository(repo.url, repo.branch, token, repo.token_env, o.fetcher);
  const plain = (text: string) => text.replace(/^results repository: /, "");
  const wrong = findings.find((f) => f.ok === false);
  if (wrong) throw new Error(plain(wrong.message));
  const works = findings.find((f) => f.ok === true);
  if (!works) throw new Unreachable(plain(findings.at(-1)!.message));
  if (!known && keep) changeLab(o.paths.lab, ["results_repository"], repo);
  const notes = findings.filter((f) => f.ok === "warn").map((f) => ` But ${plain(f.message)}.`);
  return `It reaches your repository ${repositoryName(repo.url)}.${notes.join("")}`;
}

async function tryVercel(o: AccountOptions, vercelToken: string): Promise<string> {
  const { ok, message } = await checkVercel({ vercelToken, vercelTeam: vercelSettings().vercelTeam, fetcher: o.fetcher });
  if (!ok) throw /could not reach|answered 5\d\d/.test(message) ? new Unreachable(message) : new Error(message);
  return "The key works.";
}
