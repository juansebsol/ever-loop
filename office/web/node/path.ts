/** `node:path` for the paths of `fs.ts`, which begin with a slash. */

export const sep = "/";

export function normalize(path: string): string {
  const absolute = path.startsWith("/");
  const parts: string[] = [];
  for (const x of path.split("/")) {
    if (x === ".." && (parts.length ? parts.at(-1) !== ".." : absolute)) parts.pop();
    else if (x === ".." ? !absolute : x && x !== ".") parts.push(x);
  }
  const end = path.endsWith("/") && parts.length ? "/" : "";
  return (absolute ? "/" : "") + parts.join("/") + end || ".";
}

export const isAbsolute = (path: string): boolean => path.startsWith("/");
export const join = (...parts: string[]): string => normalize(parts.filter(Boolean).join("/") || ".");

export function resolve(...parts: string[]): string {
  let path = "";
  for (const x of parts.toReversed()) {
    if (x) path = path ? `${x}/${path}` : x;
    if (path.startsWith("/")) break;
  }
  const full = normalize(path.startsWith("/") ? path : `${process.cwd()}/${path}`);
  return full.length > 1 ? full.replace(/\/$/, "") : full;
}

export function dirname(path: string): string {
  const at = path.replace(/\/+$/, "").lastIndexOf("/");
  return at < 0 ? (isAbsolute(path) ? "/" : ".") : path.slice(0, at) || "/";
}

export function basename(path: string, end?: string): string {
  const name = path.replace(/\/+$/, "").split("/").at(-1)!;
  return end && name !== end && name.endsWith(end) ? name.slice(0, -end.length) : name;
}

export function extname(path: string): string {
  const name = basename(path);
  const at = name.lastIndexOf(".");
  return at > 0 && name !== ".." ? name.slice(at) : "";
}

export function relative(from: string, to: string): string {
  const [a, b] = [from, to].map((x) => resolve(x).split("/").filter(Boolean)) as [string[], string[]];
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

export function parse(path: string) {
  const [base, ext] = [basename(path), extname(path)];
  const dir = path.includes("/") ? dirname(path) : "";
  return { root: isAbsolute(path) ? "/" : "", dir, base, ext, name: ext ? base.slice(0, -ext.length) : base };
}
