import { createHash } from "node:crypto";
import { blobSha } from "../src/backup/files.ts";

interface FakeGithub {
  /** What GitHub was asked, such as "POST /git/trees". */
  calls: string[];
  /** How many characters of files were sent. */
  sent: number;
  head: string | null;
  isPrivate: boolean;
  exists: boolean;
  keys: Set<string>;
  /** Answers a call instead of GitHub. */
  instead: ((method: string, path: string) => Response | null) | null;
  message(): string;
  /** The files of a folder, or of all. */
  files(folder?: string): Map<string, string>;
  /** Somebody changes a file on GitHub. */
  edit(path: string, content: string | null): void;
  fetcher: typeof fetch;
}

/** GitHub as far as backups need it: one repository in memory, with the answers its documentation describes. */
export function fakeGithub(name = "sam/ever-loop-backup"): FakeGithub {
  type Tree = Map<string, { type: "blob" | "tree"; sha: string }>;
  const blobs = new Map<string, Buffer>();
  const trees = new Map<string, Tree>();
  const commits = new Map<string, { tree: string; message: string; parents: string[] }>();
  const g: FakeGithub = {
    calls: [],
    sent: 0,
    head: null,
    isPrivate: true,
    exists: true,
    keys: new Set(["github_pat_backup"]),
    instead: null,
    message: () => commits.get(g.head!)!.message,
    files: (folder = "") => new Map([...flat(commits.get(g.head!)!.tree)].filter(([p]) => p.startsWith(folder)).map(([p, sha]) => [p.slice(folder.length), blobs.get(sha)!.toString("utf8")])),
    edit(path, content) {
      const root = commits.get(g.head!)!.tree;
      const all = flat(root);
      if (content === null) all.delete(path);
      else all.set(path, blob(content));
      g.head = commit(write([...all].map(([p, sha]) => ({ path: p, sha, type: "blob" as const })), new Map()), "by hand", [g.head!]);
    },
    fetcher: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const method = init.method ?? "GET";
      const headers = new Headers(init.headers);
      if (url.hostname !== "api.github.com") throw new TypeError(`nobody answers at ${url.hostname}`);
      const path = url.pathname.replace(`/repos/${name}`, "");
      g.calls.push(`${method} ${path}`);
      const other = g.instead?.(method, path);
      if (other) return other;
      if (!g.keys.has((headers.get("authorization") ?? "").replace("Bearer ", ""))) return json(headers.get("authorization")?.includes("_other") && url.pathname !== "/user" ? 404 : 401, { message: "Bad credentials" });
      if (url.pathname === "/user") return json(200, { login: name.split("/")[0] });
      if (!g.exists || !url.pathname.startsWith(`/repos/${name}`)) return json(404, { message: "Not Found" });
      const body = init.body ? JSON.parse(String(init.body)) : {};
      if (path === "") return json(200, { private: g.isPrivate, default_branch: "main" });
      if (path === "/contents/README.md" && method === "PUT") {
        g.head = commit(write([{ path: "README.md", type: "blob", sha: blob(Buffer.from(body.content, "base64")) }], new Map()), body.message, g.head ? [g.head] : []);
        return json(201, {});
      }
      if (!g.head) return json(409, { message: "Git Repository is empty." });
      if (path === "/git/ref/heads/main") return json(200, { object: { sha: g.head } });
      if (path === "/git/refs/heads/main" && method === "PATCH") {
        if (commits.get(body.sha)?.parents[0] !== g.head) return json(422, { message: "Update is not a fast forward" });
        g.head = body.sha;
        return json(200, {});
      }
      if (path === "/git/commits" && method === "POST") return json(201, { sha: commit(body.tree, body.message, body.parents) });
      if (path.startsWith("/git/commits/")) return json(200, { tree: { sha: commits.get(path.slice(13))!.tree } });
      if (path === "/git/trees" && method === "POST") {
        for (const e of body.tree) {
          if ((e.sha === undefined) === (e.content === undefined)) return json(422, { message: "Must supply either tree.sha or tree.content" });
          if (e.path.split("/").some((x: string) => !x || x.toLowerCase() === ".git" || x === "..")) return json(422, { message: "tree.path contains a malformed path component" });
          if (e.sha && !(e.type === "tree" ? trees : blobs).has(e.sha)) return json(422, { message: "tree.sha is not valid" });
          if (e.content !== undefined) {
            g.sent += e.content.length;
            e.sha = blob(e.content);
          }
        }
        return json(201, { sha: write(body.tree, body.base_tree ? flat(body.base_tree) : new Map()) });
      }
      if (path.startsWith("/git/trees/")) {
        const tree = trees.get(path.slice(11));
        if (!tree) return json(404, { message: "Not Found" });
        const list = url.searchParams.has("recursive") ? [...flat(path.slice(11))].map(([p, sha]) => ({ path: p, type: "blob", sha })) : [...tree].map(([p, e]) => ({ path: p, ...e }));
        return json(200, { tree: list, truncated: false });
      }
      if (path.startsWith("/git/blobs/")) {
        const data = blobs.get(path.slice(11));
        if (!data) return json(404, { message: "Not Found" });
        return headers.get("accept") === "application/vnd.github.raw+json" ? new Response(new Uint8Array(data)) : json(200, { content: data.toString("base64"), encoding: "base64" });
      }
      return json(404, { message: "Not Found" });
    }) as typeof fetch,
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const blob = (content: string | Buffer) => {
    const sha = blobSha(content);
    blobs.set(sha, Buffer.from(content));
    return sha;
  };
  const id = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("hex");
  const commit = (tree: string, message: string, parents: string[]) => {
    const sha = id([tree, message, parents, commits.size]);
    commits.set(sha, { tree, message, parents });
    return sha;
  };
  function flat(sha: string, at = ""): Map<string, string> {
    return new Map([...trees.get(sha)!].flatMap(([n, e]) => (e.type === "tree" ? [...flat(e.sha, `${at}${n}/`)] : [[`${at}${n}`, e.sha] as [string, string]])));
  }
  /** Entries on top of the files that are there. */
  function write(entries: Array<{ path: string; type: "blob" | "tree"; sha: string }>, files: Map<string, string>): string {
    for (const e of entries) for (const [p, sha] of e.type === "tree" ? [...flat(e.sha)].map(([x, s]) => [`${e.path}/${x}`, s] as const) : [[e.path, e.sha] as const]) files.set(p, sha);
    const make = (list: Array<[string, string]>): string => {
      const tree: Tree = new Map();
      const below = new Map<string, Array<[string, string]>>();
      for (const [p, sha] of list) {
        const cut = p.indexOf("/");
        if (cut < 0) tree.set(p, { type: "blob", sha });
        else below.set(p.slice(0, cut), [...(below.get(p.slice(0, cut)) ?? []), [p.slice(cut + 1), sha]]);
      }
      for (const [n, l] of below) tree.set(n, { type: "tree", sha: make(l) });
      const sha = id([...tree].sort());
      trees.set(sha, tree);
      return sha;
    };
    return make([...files]);
  }
  return g;
}
