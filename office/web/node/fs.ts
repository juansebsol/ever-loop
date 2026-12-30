import { Buffer } from "./buffer.ts";
import { Readable, Writable } from "./stream.ts";

/**
 * `node:fs` in a browser: a disk in memory, with the functions EverLoop uses.
 * Reading and writing answer at once, as on a computer. What belongs to the
 * owner is also kept in the browser's own database (`keep` and `save`), so
 * that it is there again the next time. Large files stay in that database and
 * are read piece by piece.
 */

interface FileNode {
  /** Large files are a Blob, which the browser keeps outside of the memory. */
  data: Uint8Array | Blob;
  at: number;
  mode: number;
}
interface FolderNode {
  names: Map<string, Node>;
  at: number;
  mode: number;
}
type Node = FileNode | FolderNode;

/** From this size on, a file is a Blob. */
const LARGE = 256 * 1024;
/** How much is read or collected at a time. */
const PIECE = 256 * 1024;
const PART = 4 * 1024 * 1024;

declare const FileReaderSync: undefined | { new (): { readAsArrayBuffer(blob: Blob): ArrayBuffer } };
let useBlobs = typeof FileReaderSync !== "undefined";

const folder = (): FolderNode => ({ names: new Map(), at: Date.now(), mode: 0o755 });
/** A disk always has a place for temporary files, as every computer does. */
const root: FolderNode = { ...folder(), names: new Map([["tmp", folder()]]) };
const isFolder = (n: Node): n is FolderNode => "names" in n;
const sizeOf = (n: FileNode) => (n.data instanceof Uint8Array ? n.data.length : n.data.size);

const WHY: Record<string, string> = { ENOENT: "no such file or directory", EEXIST: "file already exists", EISDIR: "illegal operation on a directory", ENOTDIR: "not a directory", ENOTEMPTY: "directory not empty" };
const fail = (code: keyof typeof WHY, call: string, path: string) => Object.assign(new Error(`${code}: ${WHY[code]}, ${call} '${path}'`), { code, syscall: call, path });

/** Never the same twice, so that a change is always seen. */
let last = 0;
const now = () => (last = Math.max(last + 0.001, performance.timeOrigin + performance.now()));

type Path = string | URL;
export function partsOf(path: Path): string[] {
  const parts: string[] = [];
  for (const x of String(path).split("/")) {
    if (x === "..") parts.pop();
    else if (x && x !== ".") parts.push(x);
  }
  return parts;
}
const absolute = (path: Path) => `/${partsOf(path).join("/")}`;

function find(path: Path): Node | null {
  let at: Node = root;
  for (const name of partsOf(path)) {
    const next: Node | undefined = isFolder(at) ? at.names.get(name) : undefined;
    if (!next) return null;
    at = next;
  }
  return at;
}

function get(path: Path, call: string): Node {
  const node = find(path);
  if (!node) throw fail("ENOENT", call, String(path));
  return node;
}

/** The folder something is in, and its name there. */
function place(path: Path, call: string): { folder: FolderNode; name: string } {
  const parts = partsOf(path);
  const name = parts.pop();
  if (name === undefined) throw fail("EISDIR", call, String(path));
  const folder = find(parts.join("/"));
  if (!folder) throw fail("ENOENT", call, String(path));
  if (!isFolder(folder)) throw fail("ENOTDIR", call, String(path));
  return { folder, name };
}

const bytesOf = (data: string | ArrayBufferView | ArrayBuffer): Uint8Array =>
  typeof data === "string" ? Buffer.from(data, "utf8") : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/** Always a copy: whoever wrote it may go on using theirs. */
const pack = (bytes: Uint8Array): Uint8Array | Blob => (useBlobs && bytes.length > LARGE ? new Blob([bytes as BlobPart]) : new Uint8Array(bytes));

function piece(node: FileNode, from = 0, to = sizeOf(node)): Uint8Array {
  return node.data instanceof Uint8Array ? node.data.subarray(from, to) : new Uint8Array(new FileReaderSync!().readAsArrayBuffer(node.data.slice(from, to)));
}

// ---------------------------------------------------------------------------
// What is kept in the browser

let kept: (path: string) => boolean = () => false;
const changed = new Set<string>();
let onChange = (): void => {};

function touch(path: string): void {
  if (!kept(path)) return;
  changed.add(path);
  onChange();
}

function touchAll(path: string, node: Node): void {
  touch(path);
  if (isFolder(node)) for (const [name, inside] of node.names) touchAll(`${path}/${name}`, inside);
}

export interface Keeper {
  load(): Promise<Array<[string, Kept]>>;
  /** All of it or nothing. Null: it is gone. */
  store(changes: Array<[string, Kept | null]>): Promise<void>;
  /** Whether it can keep a Blob. */
  blobs: boolean;
}
/** Without `data` it is a folder. */
export interface Kept {
  data?: Uint8Array | Blob;
  at: number;
  mode: number;
}

let keeper: Keeper | null = null;
let saving: Promise<void> = Promise.resolve();

/** Bring back what was kept, and keep what is `mine` from now on. */
export async function keep(by: Keeper, mine: (path: string) => boolean): Promise<void> {
  useBlobs &&= by.blobs;
  for (const [path, { data, at, mode }] of (await by.load()).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (data === undefined) mkdirSync(path, { recursive: true });
    else {
      mkdirSync(path.slice(0, path.lastIndexOf("/")) || "/", { recursive: true });
      const { folder, name } = place(path, "open");
      folder.names.set(name, { data, at, mode });
    }
    last = Math.max(last, at);
  }
  keeper = by;
  kept = mine;
  let soon: ReturnType<typeof setTimeout> | null = null;
  onChange = () => {
    soon ??= setTimeout(() => {
      soon = null;
      void save().catch(() => {}); // whoever asks for something next is told
    }, 50);
  };
}

/** Resolves once everything that was written is safe. */
export function save(): Promise<void> {
  const run = async () => {
    if (!keeper || !changed.size) return;
    const paths = [...changed];
    changed.clear();
    try {
      await keeper.store(
        paths.map((path) => {
          const node = find(path);
          return [path, !node ? null : isFolder(node) ? { at: node.at, mode: node.mode } : { data: node.data, at: node.at, mode: node.mode }];
        }),
      );
    } catch (e) {
      for (const path of paths) changed.add(path);
      throw e;
    }
  };
  const result = saving.then(run);
  saving = result.catch(() => {});
  return result;
}

/** Put a file there that comes with the app. */
export function put(path: string, data: Uint8Array): void {
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  const { folder, name } = place(path, "open");
  folder.names.set(name, { data, at: 1, mode: 0o644 });
}

/** A file as the browser knows it, to hand it on without reading it. */
export function blobOf(path: string, type = ""): Blob {
  const node = get(path, "open");
  if (isFolder(node)) throw fail("EISDIR", "read", path);
  return node.data instanceof Uint8Array ? new Blob([node.data as BlobPart], { type }) : node.data.slice(0, node.data.size, type);
}

// ---------------------------------------------------------------------------
// The functions of node:fs

type Encoding = BufferEncoding | null | undefined;
const encodingIn = (o: unknown): Encoding => (typeof o === "string" ? (o as BufferEncoding) : (o as { encoding?: Encoding } | undefined)?.encoding);

export const existsSync = (path: Path): boolean => find(path) !== null;

export function mkdirSync(path: Path, o?: { recursive?: boolean; mode?: number }): string | undefined {
  const there = find(path);
  if (there) {
    if (o?.recursive && isFolder(there)) return undefined;
    throw fail("EEXIST", "mkdir", String(path));
  }
  const parts = partsOf(path);
  const above = `/${parts.slice(0, -1).join("/")}`;
  const first = o?.recursive && !existsSync(above) ? mkdirSync(above, o) : undefined;
  const { folder, name } = place(path, "mkdir");
  folder.names.set(name, { names: new Map(), at: now(), mode: o?.mode ?? 0o755 });
  touch(absolute(path));
  return first ?? (o?.recursive ? absolute(path) : undefined);
}

export function readFileSync(path: Path, o: BufferEncoding | { encoding: BufferEncoding }): string;
export function readFileSync(path: Path, o?: unknown): Buffer;
export function readFileSync(path: Path, o?: unknown): string | Buffer {
  const node = get(path, "open");
  if (isFolder(node)) throw fail("EISDIR", "read", String(path));
  const b = Buffer.from(piece(node));
  const encoding = encodingIn(o);
  return encoding ? b.toString(encoding) : b;
}

export function writeFileSync(path: Path, data: string | ArrayBufferView, o?: BufferEncoding | { mode?: number; flag?: string; encoding?: Encoding }): void {
  const { folder, name } = place(path, "open");
  const { mode, flag } = typeof o === "object" ? o : {};
  const there = folder.names.get(name);
  if (there && isFolder(there)) throw fail("EISDIR", "open", String(path));
  if (there && flag?.includes("x")) throw fail("EEXIST", "open", String(path));
  folder.names.set(name, { data: pack(bytesOf(data)), at: now(), mode: there?.mode ?? mode ?? 0o644 });
  touch(absolute(path));
}

export function appendFileSync(path: Path, data: string | Uint8Array, o?: BufferEncoding | { mode?: number }): void {
  writeFileSync(path, existsSync(path) ? Buffer.concat([readFileSync(path), Buffer.from(bytesOf(data))]) : data, o);
}

class Stats {
  readonly size: number;
  readonly mtimeMs: number;
  readonly mode: number;
  readonly #folder: boolean;
  constructor(node: Node) {
    this.#folder = isFolder(node);
    this.size = isFolder(node) ? 0 : sizeOf(node);
    this.mtimeMs = node.at;
    this.mode = (this.#folder ? 0o040000 : 0o100000) | node.mode;
  }
  get mtime(): Date {
    return new Date(this.mtimeMs);
  }
  isFile = () => !this.#folder;
  isDirectory = () => this.#folder;
  isSymbolicLink = () => false;
}

export function statSync(path: Path, o?: { throwIfNoEntry?: boolean }): Stats | undefined {
  if (o?.throwIfNoEntry === false && !existsSync(path)) return undefined;
  return new Stats(get(path, "stat"));
}
export const lstatSync = statSync;

class Dirent extends Stats {
  readonly name: string;
  readonly parentPath: string;
  constructor(name: string, parentPath: string, node: Node) {
    super(node);
    this.name = name;
    this.parentPath = parentPath;
  }
}

export function readdirSync(path: Path, o: { withFileTypes: true }): Dirent[];
export function readdirSync(path: Path, o?: unknown): string[];
export function readdirSync(path: Path, o?: unknown): string[] | Dirent[] {
  const node = get(path, "scandir");
  if (!isFolder(node)) throw fail("ENOTDIR", "scandir", String(path));
  const all = [...node.names].sort(([a], [b]) => (a < b ? -1 : 1));
  return (o as { withFileTypes?: boolean } | undefined)?.withFileTypes ? all.map(([name, n]) => new Dirent(name, String(path), n)) : all.map(([name]) => name);
}

export function rmSync(path: Path, o?: { recursive?: boolean; force?: boolean }): void {
  const node = find(path);
  if (!node) {
    if (o?.force) return;
    throw fail("ENOENT", "rm", String(path));
  }
  if (isFolder(node) && !o?.recursive) throw Object.assign(fail("EISDIR", "rm", String(path)), { code: "ERR_FS_EISDIR" });
  const { folder, name } = place(path, "rm");
  folder.names.delete(name);
  touchAll(absolute(path), node);
}

export function unlinkSync(path: Path): void {
  if (isFolder(get(path, "unlink"))) throw fail("EISDIR", "unlink", String(path));
  rmSync(path);
}

export function rmdirSync(path: Path): void {
  const node = get(path, "rmdir");
  if (!isFolder(node)) throw fail("ENOTDIR", "rmdir", String(path));
  if (node.names.size) throw fail("ENOTEMPTY", "rmdir", String(path));
  rmSync(path, { recursive: true });
}

export function renameSync(from: Path, to: Path): void {
  const node = get(from, "rename");
  const [a, b] = [place(from, "rename"), place(to, "rename")];
  const there = b.folder.names.get(b.name);
  if (there === node) return;
  if (there && isFolder(there) && !isFolder(node)) throw fail("EISDIR", "rename", String(to));
  if (there && !isFolder(there) && isFolder(node)) throw fail("ENOTDIR", "rename", String(to));
  if (there && isFolder(there) && there.names.size) throw fail("ENOTEMPTY", "rename", String(to));
  a.folder.names.delete(a.name);
  b.folder.names.set(b.name, node);
  touchAll(absolute(from), node);
  touchAll(absolute(to), node);
}

export function cpSync(from: Path, to: Path, o?: { recursive?: boolean; filter?(from: string, to: string): boolean }): void {
  if (o?.filter && !o.filter(String(from), String(to))) return;
  const node = get(from, "cp");
  if (isFolder(node)) {
    if (!o?.recursive) throw fail("EISDIR", "cp", String(from));
    mkdirSync(to, { recursive: true });
    for (const name of [...node.names.keys()]) cpSync(`${from}/${name}`, `${to}/${name}`, o);
    return;
  }
  mkdirSync(`/${partsOf(to).slice(0, -1).join("/")}`, { recursive: true });
  const { folder, name } = place(to, "cp");
  folder.names.set(name, { data: node.data, at: now(), mode: node.mode });
  touch(absolute(to));
}

export function chmodSync(path: Path, mode: number): void {
  get(path, "chmod").mode = mode;
  touch(absolute(path));
}

export const realpathSync = (path: Path): string => (get(path, "realpath"), absolute(path));

export function mkdtempSync(prefix: string): string {
  const path = prefix + Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => "abcdefghijklmnopqrstuvwxyz0123456789"[n % 36]).join("");
  mkdirSync(path);
  return path;
}

// ---- Piece by piece ----

const opened = new Map<number, FileNode>();
let next = 10;

export function openSync(path: Path, _flags?: string): number {
  const node = get(path, "open");
  if (isFolder(node)) throw fail("EISDIR", "open", String(path));
  opened.set(++next, node);
  return next;
}
export const closeSync = (fd: number): void => void opened.delete(fd);

function readInto(node: FileNode, into: Uint8Array, offset: number, length: number, position: number): number {
  const bytes = piece(node, Math.min(position, sizeOf(node)), Math.min(position + length, sizeOf(node)));
  into.set(bytes, offset);
  return bytes.length;
}

export function readSync(fd: number, into: Uint8Array, offset: number, length: number, position: number): number {
  const node = opened.get(fd);
  if (!node) throw Object.assign(new Error("EBADF: bad file descriptor, read"), { code: "EBADF" });
  return readInto(node, into, offset, length, position);
}

/** `open` of node:fs/promises, as far as it is used. */
export async function open(path: Path) {
  const node = get(path, "open");
  if (isFolder(node)) throw fail("EISDIR", "open", String(path));
  return {
    async read(into: Uint8Array, offset: number, length: number, position: number) {
      const from = Math.min(position, sizeOf(node));
      const to = Math.min(position + length, sizeOf(node));
      const bytes = node.data instanceof Uint8Array ? node.data.subarray(from, to) : new Uint8Array(await node.data.slice(from, to).arrayBuffer());
      into.set(bytes, offset);
      return { bytesRead: bytes.length, buffer: into };
    },
    async close() {},
  };
}

export function createReadStream(path: Path, { start = 0, end = Infinity }: { start?: number; end?: number } = {}): Readable {
  let at = start;
  const file = open(path);
  file.catch(() => {}); // the first read says it
  return new Readable({
    highWaterMark: PIECE,
    read() {
      void (async () => {
        const length = Math.min(PIECE, end - at + 1);
        const into = Buffer.alloc(Math.max(0, length));
        const { bytesRead } = length > 0 ? await (await file).read(into, 0, length, at) : { bytesRead: 0 };
        at += bytesRead;
        this.push(bytesRead ? into.subarray(0, bytesRead) : null);
      })().catch((e: Error) => this.destroy(e));
    },
  });
}

export function createWriteStream(path: Path, o?: { mode?: number }): Writable {
  writeFileSync(path, "", o);
  const parts: Array<Uint8Array | Blob> = [];
  let waiting: Uint8Array[] = [];
  let size = 0;
  let loose = 0;
  // What was collected goes to the browser, so that a film does not have to fit into the memory.
  const settle = () => {
    parts.push(...(useBlobs ? [new Blob(waiting as BlobPart[])] : waiting));
    waiting = [];
    loose = 0;
  };
  return new Writable({
    highWaterMark: PIECE,
    write(chunk: Uint8Array | string, _encoding, done) {
      const bytes = new Uint8Array(bytesOf(chunk));
      waiting.push(bytes);
      size += bytes.length;
      if ((loose += bytes.length) >= PART) settle();
      done();
    },
    final(done) {
      try {
        const node = get(path, "write") as FileNode;
        node.data = useBlobs && size > LARGE ? new Blob([...parts, ...waiting] as BlobPart[]) : new Uint8Array(Buffer.concat([...(parts as Uint8Array[]), ...waiting]));
        node.at = now();
        touch(absolute(path));
        done();
      } catch (e) {
        done(e as Error);
      }
    },
  });
}
