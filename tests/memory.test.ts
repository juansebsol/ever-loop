import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { LocalMemoryBackend, mirror, normalizeMemoryPath } from "../src/memory/backend.ts";
import { syncLayout, ORIENTATION_FILES } from "../src/memory/layout.ts";
import { seedMemory } from "../src/anthropic/provision.ts";
import { paths } from "../src/paths.ts";
import { EXAMPLE, projectConfig, starter, tempDir } from "./helpers.ts";

test("local backend: write, ifAbsent, unchanged, list", async () => {
  const m = new LocalMemoryBackend(tempDir());
  assert.equal(await m.write("/a/b.md", "one"), "created");
  assert.equal(await m.write("/a/b.md", "two", { ifAbsent: true }), "skipped");
  assert.equal(await m.write("/a/b.md", "one"), "unchanged");
  assert.equal(await m.write("/a/b.md", "two"), "updated");
  assert.equal(await m.read("/a/b.md"), "two");
  assert.deepEqual((await m.list("/a/")).map((e) => e.path), ["/a/b.md"]);
  await assert.rejects(m.write("/big.md", "x".repeat(100_001)));
  assert.throws(() => normalizeMemoryPath("../escape"));
});

test("layout: CLI files are rewritten, seed files only created once", async () => {
  const m = new LocalMemoryBackend(tempDir());
  const c = projectConfig();
  await syncLayout(m, c);
  for (const f of ORIENTATION_FILES.filter((p) => p !== "/state/session-context.md")) assert.notEqual(await m.read(f), null, f);
  await m.write("/state/current.md", "agent wrote this");
  await m.write("/objective.md", "stale");
  await syncLayout(m, c);
  assert.equal(await m.read("/state/current.md"), "agent wrote this");
  assert.notEqual(await m.read("/objective.md"), "stale");
});

test("project memory seed takes precedence over generic defaults", async () => {
  const m = new LocalMemoryBackend(tempDir());
  await seedMemory(m, paths(tempDir()), { config: projectConfig(), floor: starter("research"), dir: EXAMPLE, file: "", findings: [] });
  assert.match((await m.read("/state/backlog.md")) ?? "", /Anchored tile reuse/);
  assert.match((await m.read("/literature/repixel.md")) ?? "", /receptive radius 34/i);
});

test("mirror copies a store", async () => {
  const a = new LocalMemoryBackend(tempDir());
  const b = new LocalMemoryBackend(tempDir());
  await a.write("/x.md", "1");
  await a.write("/d/y.md", "2");
  const counts = await mirror(a, b);
  assert.equal(counts.created, 2);
  assert.equal(await b.read("/d/y.md"), "2");
});
