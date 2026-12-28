import { blobSha } from "./files.ts";
import { BACKUP_NAME } from "./pages.ts";

/**
 * The private repository with the backups, through GitHub's REST API (read in
 * December 2026 on docs.github.com/en/rest). It has a key of its own that
 * reaches nothing else, so that the key of the team never touches a backup.
 */

export type GithubProblem = "key" | "missing" | "offline";

export class GithubError extends Error {
  readonly problem: GithubProblem | null;
  constructor(message: string, problem: GithubProblem | null = null) {
    super(message);
    this.problem = problem;
  }
}

/** What is stored: a text, or one that is in the repository already. */
export type Entry = { path: string; content: string } | { path: string; sha: string };

/** Much more than this in one request takes GitHub too long. */
const AT_ONCE = { characters: 4_500_000, entries: 400 };
const PATIENCE_MS = 120_000;
/** GitHub says how long to wait when it had too many requests. */
const MOST_WAIT_S = 90;

interface TreeEntry {
  path: string;
  type: "blob" | "tree" | "commit";
  sha: string;
}

export class BackupRepository {
  readonly name: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;
  #branch: string | null = null;

  constructor(name: string, token: string, fetcher: typeof fetch = fetch) {
    this.name = name;
    this.#token = token;
    this.#fetch = fetcher;
  }

  /** The one of whoever the key belongs to. */
  static async of(token: string, fetcher?: typeof fetch): Promise<BackupRepository> {
    const { login } = (await ask(fetcher ?? fetch, token, "GET", "/user")).body as { login?: string };
    if (!login) throw new GithubError("GitHub did not say whose key this is");
    const repo = new BackupRepository(`${login}/${BACKUP_NAME}`, token, fetcher);
    await repo.check();
    return repo;
  }

  /** It is there, and nobody else can see it. */
  async check(): Promise<void> {
    const r = await this.#ask("GET", "");
    if (r.status === 404 || r.status === 403) throw new GithubError(`this key does not reach ${this.name}. Create the repository first, and choose it when you make the key`, "missing");
    const about = this.#fine(r) as { private?: boolean; default_branch?: string };
    if (about.private !== true) throw new GithubError(`${this.name} is public, so anybody could read your setup. Make it private on GitHub first`);
    this.#branch = about.default_branch ?? "main";
  }

  /** The folders of all backups, by name, with the hash of what is in them. */
  async folders(): Promise<Map<string, string>> {
    const head = await this.#head();
    return head ? this.#folders(head.tree) : new Map();
  }

  /** Every file in a folder, with its hash. */
  async filesIn(tree: string): Promise<Map<string, string>> {
    const { entries } = await this.#tree(tree, true);
    return new Map(entries.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
  }

  async read(sha: string): Promise<Buffer> {
    const r = await this.#ask("GET", `/git/blobs/${sha}`, undefined, "application/vnd.github.raw+json");
    if (r.status !== 200) this.#fine(r);
    if (blobSha(r.data) !== sha) throw new GithubError("a file arrived damaged. Try again");
    return r.data;
  }

  /** Store a folder with one commit. Either all of it is there afterwards, or nothing. */
  async store(folder: string, entries: Iterable<Entry>, message: string, progress: (done: number) => void = () => {}): Promise<void> {
    if (!(await this.#head())) await this.#begin();
    let tree: string | undefined;
    let done = 0;
    for (const part of inParts(entries)) {
      const body = { ...(tree && { base_tree: tree }), tree: part.map((e) => ({ mode: "100644", type: "blob", ...e })) };
      tree = (this.#fine(await this.#ask("POST", "/git/trees", body)) as { sha: string }).sha;
      progress((done += part.length));
    }
    // Somebody may have changed the repository meanwhile.
    for (let again = true; ; again = false) {
      const head = (await this.#head())!;
      const root = this.#fine(await this.#ask("POST", "/git/trees", { base_tree: head.tree, tree: [{ path: folder, mode: "040000", type: "tree", sha: tree }] })) as { sha: string };
      const commit = this.#fine(await this.#ask("POST", "/git/commits", { message, tree: root.sha, parents: [head.commit] })) as { sha: string };
      const moved = await this.#ask("PATCH", `/git/refs/heads/${this.#branch}`, { sha: commit.sha });
      if (moved.status === 422 && again) continue;
      this.#fine(moved);
      return;
    }
  }

  /** The newest commit and its files. Null while the repository is empty. */
  async #head(): Promise<{ commit: string; tree: string } | null> {
    if (!this.#branch) await this.check();
    const r = await this.#ask("GET", `/git/ref/heads/${this.#branch}`);
    if (r.status === 404 || r.status === 409) return null;
    const { object } = this.#fine(r) as { object: { sha: string } };
    const commit = this.#fine(await this.#ask("GET", `/git/commits/${object.sha}`)) as { tree: { sha: string } };
    return { commit: object.sha, tree: commit.tree.sha };
  }

  /** The other calls need a first commit. */
  async #begin(): Promise<void> {
    const text = `# EverLoop backups\n\nEach folder is one backup of a building, named by its date and time: floors,\nagents, rules, topics, builds and what EverLoop remembers. There are no keys\nin it. To go back to one, open "Settings", "Backup" in the office.\n`;
    const r = await this.#ask("PUT", "/contents/README.md", { message: "Start", content: Buffer.from(text).toString("base64") });
    if (r.status === 404 || r.status === 409) throw new GithubError(`${this.name} is still empty. Add a README there on GitHub, then try again`);
    this.#fine(r);
  }

  async #folders(tree: string): Promise<Map<string, string>> {
    const { entries } = await this.#tree(tree, false);
    return new Map(entries.filter((e) => e.type === "tree" && FOLDER.test(e.path)).map((e) => [e.path, e.sha]));
  }

  async #tree(sha: string, all: boolean): Promise<{ entries: TreeEntry[] }> {
    const { tree, truncated } = this.#fine(await this.#ask("GET", `/git/trees/${sha}${all ? "?recursive=1" : ""}`)) as { tree: TreeEntry[]; truncated: boolean };
    if (truncated) throw new GithubError("there are too many files in this backup to read them");
    return { entries: tree };
  }

  #ask(method: string, path: string, body?: unknown, accept?: string): Promise<Answer> {
    return ask(this.#fetch, this.#token, method, `/repos/${this.name}${path}`, body, accept);
  }

  #fine(r: Answer): unknown {
    if (r.status >= 200 && r.status < 300) return r.body;
    if (r.status === 403 || r.status === 404) throw new GithubError(`GitHub refused it. The key for ${this.name} needs "Contents: Read and write"`, "missing");
    throw new GithubError(`GitHub answered ${r.status}${r.said ? `: ${r.said}` : ""}`);
  }
}

/** Such as "2026-12-28 14-30", and with seconds if there is one of that minute already. */
export const FOLDER = /^\d{4}-\d\d-\d\d \d\d-\d\d(-\d\d)?$/;

function* inParts(entries: Iterable<Entry>): Generator<Entry[]> {
  let part: Entry[] = [];
  let characters = 0;
  for (const e of entries) {
    const long = "content" in e ? e.content.length : 0;
    if (part.length && (part.length === AT_ONCE.entries || characters + long > AT_ONCE.characters)) {
      yield part;
      [part, characters] = [[], 0];
    }
    part.push(e);
    characters += long;
  }
  if (part.length) yield part;
}

interface Answer {
  status: number;
  data: Buffer;
  body: unknown;
  /** GitHub's own words about a problem. */
  said: string;
}

async function ask(fetcher: typeof fetch, token: string, method: string, path: string, body?: unknown, accept = "application/vnd.github+json"): Promise<Answer> {
  for (let tries = 0; ; tries++) {
    let res: Response;
    let data: Buffer;
    try {
      res = await fetcher(`https://api.github.com${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept, "x-github-api-version": "2026-03-10", "user-agent": "everloop", ...(body !== undefined && { "content-type": "application/json" }) },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(PATIENCE_MS),
      });
      data = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      // Only questions are asked again: nobody knows whether anything else arrived.
      if (method === "GET" && tries < 2) continue;
      throw new GithubError(`could not reach GitHub (${(e as Error).message})`, "offline");
    }
    const { status } = res;
    if (status === 401) throw new GithubError("GitHub does not accept this key: it is mistyped, has expired or was deleted", "key");
    const wait = Number(res.headers.get("retry-after"));
    if ((status === 429 || status === 403) && wait) {
      if (wait > MOST_WAIT_S || tries >= 3) throw new GithubError(`GitHub had too many requests from this account. Try again in ${Math.ceil(wait / 60)} minutes`);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (status >= 500 && method === "GET" && tries < 2) continue;
    let parsed: unknown = null;
    if (accept.includes("raw") && status === 200) return { status, data, body: null, said: "" };
    try {
      parsed = JSON.parse(data.toString("utf8"));
    } catch {
      // Not every answer has a body.
    }
    return { status, data, body: parsed, said: String((parsed as { message?: unknown } | null)?.message ?? "").slice(0, 200) };
  }
}
