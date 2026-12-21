import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  estimateOfferCost,
  TERMINAL_STATES,
  type Availability,
  type CostEstimate,
  type GpuJobSpec,
  type GpuProvider,
  type HardwareOffer,
  type JobResult,
  type JobStatus,
} from "./types.ts";
import { validateJob, type TrustedRegistry } from "./trusted.ts";

/**
 * Local simulation of a GPU provider and its job queue.
 *
 * Jobs are JSON files moving through queue directories, exactly as a real
 * outbound-polling worker would see them. Execution is simulated: results
 * are deterministic functions of the job spec and are always marked
 * `simulated: true`, so they can never be mistaken for measurements.
 *
 * This exists to develop and test the queue protocol, validation, timeouts,
 * cancellation and cost accounting without provisioning anything.
 */

const OFFER: HardwareOffer = {
  provider: "local-sim",
  id: "sim-8gb",
  gpu: { model: "Simulated 8 GB GPU", architecture: "simulated", vramGb: 8 },
  vcpus: 8,
  ramGb: 16,
  usdPerHour: 0.5,
  overheadSeconds: 30,
  preemptible: false,
  backends: ["cuda", "vulkan", "cpu"],
  priceSource: "simulated price for testing cost accounting",
};

interface QueueRecord {
  spec: GpuJobSpec;
  status: JobStatus;
  result: JobResult | null;
}

export class LocalSimProvider implements GpuProvider {
  readonly id = "local-sim";
  readonly displayName = "Local simulation";
  readonly implemented = true;
  readonly simulated = true;
  private readonly dir: string;
  private readonly registry: TrustedRegistry;
  private readonly now: () => Date;

  constructor(opts: { queueDir: string; registry: TrustedRegistry; now?: () => Date }) {
    this.dir = opts.queueDir;
    this.registry = opts.registry;
    this.now = opts.now ?? (() => new Date());
    for (const s of ["pending", "running", "done"]) mkdirSync(join(this.dir, s), { recursive: true });
  }

  async checkAvailability(): Promise<Availability> {
    return { available: true, reason: "simulation is always available" };
  }

  async listHardware(): Promise<HardwareOffer[]> {
    return [OFFER];
  }

  estimateCost(spec: GpuJobSpec, offer: HardwareOffer): CostEstimate {
    return estimateOfferCost(spec, offer);
  }

  async submit(spec: GpuJobSpec, offer: HardwareOffer): Promise<JobStatus> {
    const errors = validateJob(spec, this.registry);
    if (errors.length) throw new Error(`job rejected: ${errors.join("; ")}`);
    if (this.find(spec.jobId)) throw new Error(`job ${spec.jobId} already exists`);
    const estimate = this.estimateCost(spec, offer);
    if (estimate.usd > spec.requirements.maxUsd) {
      throw new Error(`estimated cost $${estimate.usd.toFixed(4)} exceeds the job limit $${spec.requirements.maxUsd}`);
    }
    const now = this.now();
    const status: JobStatus = {
      jobId: spec.jobId,
      provider: this.id,
      hardware: offer.id,
      state: "queued",
      submittedAt: now.toISOString(),
      startedAt: null,
      finishedAt: null,
      deadline: new Date(now.getTime() + spec.requirements.timeoutMinutes * 60_000).toISOString(),
      estimatedUsd: estimate.usd,
      actualUsd: null,
      simulated: true,
      message: "queued",
    };
    this.save("pending", { spec, status, result: null });
    return status;
  }

  async status(jobId: string): Promise<JobStatus> {
    const found = this.require(jobId);
    return this.enforceDeadline(found.where, found.record).status;
  }

  async results(jobId: string): Promise<JobResult | null> {
    return this.require(jobId).record.result;
  }

  async cancel(jobId: string): Promise<JobStatus> {
    const { where, record } = this.require(jobId);
    if (TERMINAL_STATES.has(record.status.state)) return record.status;
    record.status = { ...record.status, state: "cancelled", finishedAt: this.now().toISOString(), actualUsd: 0, message: "cancelled" };
    this.move(where, "done", record);
    return record.status;
  }

  async release(_jobId: string): Promise<void> {
    // Nothing is held in the simulation; real adapters stop containers here.
  }

  /**
   * Worker side: take the oldest pending job, "run" it, and store results.
   * Returns null when the queue is empty.
   */
  async processNext(opts: { simulatedMinutes?: number } = {}): Promise<JobStatus | null> {
    const pending = readdirSync(join(this.dir, "pending")).filter((f) => f.endsWith(".json")).sort();
    const file = pending[0];
    if (!file) return null;
    const record = JSON.parse(readFileSync(join(this.dir, "pending", file), "utf8")) as QueueRecord;
    const started = this.now();
    record.status = { ...record.status, state: "running", startedAt: started.toISOString(), message: "running" };
    this.move("pending", "running", record);

    const minutes = opts.simulatedMinutes ?? record.spec.requirements.estimatedMinutes;
    const finished = new Date(started.getTime() + minutes * 60_000);
    const offer = OFFER;
    if (finished.getTime() > new Date(record.status.deadline).getTime()) {
      const billed = (new Date(record.status.deadline).getTime() - started.getTime()) / 1000 + offer.overheadSeconds;
      record.status = {
        ...record.status,
        state: "timed_out",
        finishedAt: record.status.deadline,
        actualUsd: (billed / 3600) * offer.usdPerHour,
        message: `exceeded timeout of ${record.spec.requirements.timeoutMinutes} min`,
      };
      this.move("running", "done", record);
      return record.status;
    }
    const billedSeconds = minutes * 60 + offer.overheadSeconds;
    record.status = {
      ...record.status,
      state: "succeeded",
      finishedAt: finished.toISOString(),
      actualUsd: (billedSeconds / 3600) * offer.usdPerHour,
      message: "simulated run complete",
    };
    record.result = {
      jobId: record.spec.jobId,
      status: record.status,
      metrics: simulatedMetrics(record.spec),
      hardwareReport: { gpu: offer.gpu!.model, vram_gb: offer.gpu!.vramGb, simulated: 1 },
      artifacts: [],
    };
    this.move("running", "done", record);
    return record.status;
  }

  private enforceDeadline(where: string, record: QueueRecord): QueueRecord {
    if (TERMINAL_STATES.has(record.status.state)) return record;
    if (this.now().getTime() > new Date(record.status.deadline).getTime()) {
      record.status = { ...record.status, state: "timed_out", finishedAt: this.now().toISOString(), message: "deadline passed before completion" };
      this.move(where, "done", record);
    }
    return record;
  }

  private find(jobId: string): { where: string; record: QueueRecord } | null {
    for (const where of ["pending", "running", "done"]) {
      const f = join(this.dir, where, `${jobId}.json`);
      if (existsSync(f)) return { where, record: JSON.parse(readFileSync(f, "utf8")) as QueueRecord };
    }
    return null;
  }

  private require(jobId: string): { where: string; record: QueueRecord } {
    const found = this.find(jobId);
    if (!found) throw new Error(`unknown job ${jobId}`);
    return found;
  }

  private save(where: string, record: QueueRecord): void {
    const f = join(this.dir, where, `${record.spec.jobId}.json`);
    writeFileSync(`${f}.tmp`, JSON.stringify(record, null, 2));
    renameSync(`${f}.tmp`, f);
  }

  private move(from: string, to: string, record: QueueRecord): void {
    this.save(to, record);
    if (from !== to) {
      const old = join(this.dir, from, `${record.spec.jobId}.json`);
      if (existsSync(old)) unlinkSync(old);
    }
  }
}

/** Deterministic placeholder metrics, derived from the spec hash. Clearly not measurements. */
function simulatedMetrics(spec: GpuJobSpec): Record<string, number | null> {
  const h = createHash("sha256").update(JSON.stringify({ b: spec.benchmark, p: spec.params })).digest();
  const u = (i: number) => h[i]! / 255;
  return {
    simulated: 1,
    frames_per_second: Math.round((2 + u(0) * 8) * 100) / 100,
    peak_vram_mb: Math.round(1500 + u(1) * 5000),
    psnr_vs_reference_db: Math.round((35 + u(2) * 10) * 100) / 100,
  };
}
