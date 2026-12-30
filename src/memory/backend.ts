import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

/**
 * A research memory is a tree of small text files addressed by absolute
 * paths such as `/state/current.md`. Two implementations share this
 * interface:
 *
 *  - RemoteMemoryBackend: an Anthropic memory store (what the agent sees
 *    mounted at /mnt/memory/<store>/ during a session).
 *  - LocalMemoryBackend: a directory on disk. Used by the offline demo,
 *    by tests, and as the local mirror that `everloop sync` maintains so the
 *    full history survives the store's 30-day version retention.
 */

export const MAX_MEMORY_BYTES = 100_000;

export interface MemoryEntry {
  path: string;
  bytes: number;
  sha256: string;
  updatedAt: string | null;
}

export type WriteResult = "created" | "updated" | "unchanged" | "skipped";

export interface MemoryBackend {
  readonly kind: "local" | "remote";
  list(prefix?: string): Promise<MemoryEntry[]>;
  read(path: string): Promise<string | null>;
  /** `ifAbsent`: write only when no memory exists at the path (used for seeding). */
  write(path: string, content: string, opts?: { ifAbsent?: boolean }): Promise<WriteResult>;
}

export function normalizeMemoryPath(path: string): string {
  if (!path.startsWith("/")) path = `/${path}`;
  if (path.includes("..") || path.includes("\\") || path.endsWith("/")) {
    throw new Error(`invalid memory path: ${path}`);
  }
  return path.replace(/\/+/g, "/");
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function checkSize(path: string, content: string): void {
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > MAX_MEMORY_BYTES) {
    throw new Error(`memory ${path} is ${bytes} bytes; the limit is ${MAX_MEMORY_BYTES} (split it into smaller files)`);
  }
}

export class LocalMemoryBackend implements MemoryBackend {
  readonly kind = "local" as const;
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private file(path: string): string {
    return join(this.root, ...normalizeMemoryPath(path).split("/").filter(Boolean));
  }

  async list(prefix = "/"): Promise<MemoryEntry[]> {
    if (!existsSync(this.root)) return [];
    const out: MemoryEntry[] = [];
    const walk = (dir: string): void => {
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, d.name);
        if (d.isDirectory()) walk(full);
        else if (d.isFile() && !d.name.endsWith(".tmp")) {
          const path = "/" + relative(this.root, full).split(sep).join("/");
          if (!path.startsWith(prefix)) continue;
          const content = readFileSync(full, "utf8");
          out.push({ path, bytes: Buffer.byteLength(content), sha256: sha256(content), updatedAt: statSync(full).mtime.toISOString() });
        }
      }
    };
    walk(this.root);
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async read(path: string): Promise<string | null> {
    const f = this.file(path);
    return existsSync(f) ? readFileSync(f, "utf8") : null;
  }

  async write(path: string, content: string, opts: { ifAbsent?: boolean } = {}): Promise<WriteResult> {
    path = normalizeMemoryPath(path);
    checkSize(path, content);
    const f = this.file(path);
    const existing = existsSync(f) ? readFileSync(f, "utf8") : null;
    if (existing !== null && opts.ifAbsent) return "skipped";
    if (existing === content) return "unchanged";
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(`${f}.tmp`, content);
    renameSync(`${f}.tmp`, f);
    return existing === null ? "created" : "updated";
  }
}

export class RemoteMemoryBackend implements MemoryBackend {
  readonly kind = "remote" as const;
  private readonly client: Anthropic;
  readonly storeId: string;

  constructor(client: Anthropic, storeId: string) {
    this.client = client;
    this.storeId = storeId;
  }

  private async findByPath(path: string): Promise<{ id: string; sha256: string } | null> {
    const parent = path.slice(0, path.lastIndexOf("/") + 1) || "/";
    for await (const item of this.client.beta.memoryStores.memories.list(this.storeId, { path_prefix: parent, depth: 1 })) {
      if (item.type === "memory" && item.path === path) return { id: item.id, sha256: item.content_sha256 };
    }
    return null;
  }

  async list(prefix = "/"): Promise<MemoryEntry[]> {
    const out: MemoryEntry[] = [];
    const params = prefix === "/" ? {} : { path_prefix: prefix.endsWith("/") ? prefix : prefix.slice(0, prefix.lastIndexOf("/") + 1) };
    for await (const item of this.client.beta.memoryStores.memories.list(this.storeId, params)) {
      if (item.type !== "memory" || !item.path.startsWith(prefix)) continue;
      out.push({ path: item.path, bytes: item.content_size_bytes, sha256: item.content_sha256, updatedAt: item.updated_at });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async read(path: string): Promise<string | null> {
    path = normalizeMemoryPath(path);
    const found = await this.findByPath(path);
    if (!found) return null;
    const mem = await this.client.beta.memoryStores.memories.retrieve(found.id, { memory_store_id: this.storeId });
    return mem.content ?? "";
  }

  async write(path: string, content: string, opts: { ifAbsent?: boolean } = {}): Promise<WriteResult> {
    path = normalizeMemoryPath(path);
    checkSize(path, content);
    const found = await this.findByPath(path);
    if (found && opts.ifAbsent) return "skipped";
    if (found && found.sha256 === sha256(content)) return "unchanged";
    if (!found) {
      await this.client.beta.memoryStores.memories.create(this.storeId, { path, content });
      return "created";
    }
    await this.client.beta.memoryStores.memories.update(found.id, {
      memory_store_id: this.storeId,
      content,
      precondition: { type: "content_sha256", content_sha256: found.sha256 },
    });
    return "updated";
  }

  /** Delete a file together with its earlier versions, which would stay for 30 days otherwise. */
  async erase(path: string): Promise<void> {
    const found = await this.findByPath(normalizeMemoryPath(path));
    if (!found) return;
    const { memories, memoryVersions } = this.client.beta.memoryStores;
    await memories.delete(found.id, { memory_store_id: this.storeId });
    for await (const v of memoryVersions.list(this.storeId, { memory_id: found.id })) {
      if (v.operation !== "deleted" && !v.redacted_at) await memoryVersions.redact(v.id, { memory_store_id: this.storeId });
    }
  }
}

/** Copy every memory from one backend to another (used by `everloop sync`). */
export async function mirror(from: MemoryBackend, to: MemoryBackend, prefix = "/"): Promise<Record<WriteResult, number>> {
  const counts: Record<WriteResult, number> = { created: 0, updated: 0, unchanged: 0, skipped: 0 };
  for (const entry of await from.list(prefix)) {
    const content = await from.read(entry.path);
    if (content === null) continue;
    counts[await to.write(entry.path, content)]++;
  }
  return counts;
}
