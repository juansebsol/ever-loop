import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LocalMemoryBackend } from "../src/memory/backend.ts";
import { auditLedger, loadLedger } from "../src/experiments/ledger.ts";
import { experimentRecordSchema } from "../src/experiments/schema.ts";
import { ROOT, tempDir } from "./helpers.ts";

const PYTHON = process.env.EVERLOOP_PYTHON ?? join(ROOT, ".venv", "bin", "python");
const HARNESS = join(ROOT, "research", "video-upscaling");

test("records written by the Python harness validate against the TypeScript schema", { skip: !existsSync(PYTHON) && "Python venv missing (npm run setup:python)" }, async () => {
  const dir = tempDir();
  const defn = JSON.parse(readFileSync(join(HARNESS, "experiments", "EXP-0001.json"), "utf8"));
  defn.dataset = { ...defn.dataset, scenarios: ["static", "moving_foreground", "fast_pan", "lighting_change"], frames: 4, lr_size: [64, 48] };
  defn.model = { ...defn.model, channels: 4, body: 4 };
  defn.tiling = { core: 16 };
  writeFileSync(join(dir, "exp.json"), JSON.stringify(defn));
  execFileSync(PYTHON, ["-m", "vreuse", "run", join(dir, "exp.json"), "--memory", join(dir, "mem"), "--outputs", join(dir, "out"), "--session-id", "ts-test"], {
    cwd: HARNESS,
    stdio: "pipe",
    env: { ...process.env, PYTHONPATH: join(HARNESS, "src") },
  });
  const ledger = await loadLedger(new LocalMemoryBackend(join(dir, "mem")));
  assert.deepEqual(ledger.invalid, []);
  assert.equal(ledger.records.length, 1);
  const rec = ledger.records[0]!;
  assert.equal(rec.id, "EXP-0001");
  assert.notEqual(rec.outcome.verdict, "not_evaluated");
  assert.ok(experimentRecordSchema.safeParse(JSON.parse(readFileSync(join(dir, "out", "EXP-0001", "record-full.json"), "utf8"))).success);

  // A copy of the same definition claimed as "new" is caught by the audit.
  const mem = new LocalMemoryBackend(join(dir, "mem"));
  await mem.write("/experiments/EXP-0002.json", JSON.stringify({ ...rec, id: "EXP-0002" }));
  const audit = auditLedger(await loadLedger(mem));
  assert.ok(audit.some((f) => f.experiment === "EXP-0002" && f.severity === "error"));
});
