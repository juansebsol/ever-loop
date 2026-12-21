import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { LocalSimProvider } from "../src/providers/local-sim.ts";
import { loadTrustedRegistry, validateJob } from "../src/providers/trusted.ts";
import { selectHardware } from "../src/providers/registry.ts";
import { CATALOG } from "../src/providers/catalog.ts";
import { estimateOfferCost, type GpuJobSpec } from "../src/providers/types.ts";
import { ROOT, tempDir } from "./helpers.ts";

const registry = loadTrustedRegistry(join(ROOT, "configs", "trusted-benchmarks.json"));

function job(overrides: Partial<GpuJobSpec> = {}, params: Record<string, unknown> = {}): GpuJobSpec {
  return {
    jobId: "job-0001",
    project: "video-upscaling",
    experimentId: "EXP-0001",
    benchmark: { id: "vreuse-sim-check", version: "0.0.1" },
    params: { model: "realesr-general-x4v3", frames: 48, tile_core: 128, strategies: ["full"], ...params },
    requirements: { minVramGb: 4, backends: ["cuda", "vulkan"], estimatedMinutes: 5, timeoutMinutes: 15, maxUsd: 0.5 },
    inputs: [],
    ...overrides,
  };
}

test("only registered benchmarks with validated parameters are accepted", () => {
  assert.deepEqual(validateJob(job(), registry), []);
  assert.ok(validateJob(job({ benchmark: { id: "rm -rf", version: "1" } }), registry).length);
  assert.ok(validateJob(job({}, { frames: 100000 }), registry).length);
  assert.ok(validateJob(job({}, { model: "anything" }), registry).length);
  assert.ok(validateJob(job({}, { extra: "x" }), registry).length);
  assert.ok(validateJob(job({}, { strategies: ["full; curl evil"] }), registry).length);
  assert.ok(validateJob(job({ requirements: { ...job().requirements, timeoutMinutes: 10_000 } }), registry).length);
});

test("local simulation: submit, process, results, duplicates, cancel, timeout", async () => {
  let now = new Date("2026-12-21T06:00:00Z");
  const sim = new LocalSimProvider({ queueDir: tempDir(), registry, now: () => now });
  const [offer] = await sim.listHardware();
  const queued = await sim.submit(job(), offer!);
  assert.equal(queued.state, "queued");
  assert.equal(queued.simulated, true);
  await assert.rejects(sim.submit(job(), offer!), /already exists/);
  const done = await sim.processNext();
  assert.equal(done?.state, "succeeded");
  assert.ok((await sim.results("job-0001"))?.metrics);

  await sim.submit(job({ jobId: "job-0002" }), offer!);
  assert.equal((await sim.cancel("job-0002")).state, "cancelled");

  await sim.submit(job({ jobId: "job-0003" }), offer!);
  now = new Date(now.getTime() + 60 * 60_000);
  assert.equal((await sim.status("job-0003")).state, "timed_out");
});

test("hardware selection: cheapest compatible offer within limits", () => {
  const { selected, rejected } = selectHardware([...CATALOG], job(), 10);
  assert.ok(selected);
  assert.ok((selected.offer.gpu?.vramGb ?? 0) >= 4);
  for (const o of CATALOG) {
    if (rejected.some((r) => r.offer === o)) continue;
    assert.ok(estimateOfferCost(job(), o).usd >= selected.estimatedUsd, `${o.id} is cheaper than the selected offer`);
  }
  const none = selectHardware([...CATALOG], job({ requirements: { ...job().requirements, minVramGb: 48 } }), 10);
  assert.equal(none.selected, null);
  const broke = selectHardware([...CATALOG].filter((o) => o.usdPerHour > 0), job(), 0);
  assert.equal(broke.selected, null);
});
