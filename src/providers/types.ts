/**
 * Common interface for external compute providers (GPU benchmark execution).
 *
 * The research agent never talks to a provider directly. It proposes a
 * structured job (a trusted benchmark id plus validated parameters); EverLoop
 * validates the job, selects hardware within budget, submits it, enforces the
 * timeout, and records the result and its cost. Adding a provider means
 * implementing this interface; nothing in the agent or the research loop
 * changes.
 */

export type ComputeBackend = "cuda" | "vulkan" | "metal" | "directml" | "cpu";

export interface HardwareOffer {
  provider: string;
  /** Provider-specific hardware id, e.g. "T4" or "rtx3070". */
  id: string;
  gpu: { model: string; architecture: string; vramGb: number } | null;
  vcpus: number;
  ramGb: number;
  /** Price for the whole offer (GPU + the stated CPU and RAM). */
  usdPerHour: number;
  /** Extra billed seconds per job: cold start, scale-down idle window, image pull. */
  overheadSeconds: number;
  preemptible: boolean;
  backends: ComputeBackend[];
  /** Where the price comes from and how sure we are. */
  priceSource: string;
  notes?: string;
}

export interface JobRequirements {
  minVramGb: number;
  backends: ComputeBackend[];
  /** Expected run time of the benchmark itself, excluding provider overhead. */
  estimatedMinutes: number;
  /** Hard wall-clock limit; the job is cancelled when exceeded. */
  timeoutMinutes: number;
  /** Hard cost limit for this job. */
  maxUsd: number;
}

export interface GpuJobSpec {
  jobId: string;
  project: string;
  /** Id of the experiment this job belongs to. */
  experimentId: string;
  benchmark: { id: string; version: string };
  params: Record<string, unknown>;
  requirements: JobRequirements;
  /** Inputs by content hash, so results are reproducible. */
  inputs: Array<{ uri: string; sha256: string }>;
}

export type JobState = "queued" | "provisioning" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out";

export const TERMINAL_STATES: ReadonlySet<JobState> = new Set(["succeeded", "failed", "cancelled", "timed_out"]);

export interface JobStatus {
  jobId: string;
  provider: string;
  hardware: string;
  state: JobState;
  submittedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  deadline: string;
  estimatedUsd: number;
  actualUsd: number | null;
  simulated: boolean;
  message: string;
}

export interface JobResult {
  jobId: string;
  status: JobStatus;
  /** Benchmark output (metrics), as produced by the trusted benchmark. */
  metrics: Record<string, number | null>;
  hardwareReport: Record<string, string | number | null>;
  artifacts: Array<{ uri: string; sha256: string }>;
}

export interface CostEstimate {
  usd: number;
  billedSeconds: number;
  breakdown: string;
}

export interface Availability {
  available: boolean;
  reason: string;
}

export interface GpuProvider {
  readonly id: string;
  readonly displayName: string;
  /** False for providers that are designed but not wired to a real API yet. */
  readonly implemented: boolean;
  readonly simulated: boolean;
  checkAvailability(): Promise<Availability>;
  listHardware(): Promise<HardwareOffer[]>;
  estimateCost(spec: GpuJobSpec, offer: HardwareOffer): CostEstimate;
  submit(spec: GpuJobSpec, offer: HardwareOffer): Promise<JobStatus>;
  status(jobId: string): Promise<JobStatus>;
  results(jobId: string): Promise<JobResult | null>;
  cancel(jobId: string): Promise<JobStatus>;
  /** Release any compute still held for the job (idempotent). */
  release(jobId: string): Promise<void>;
}

export function estimateOfferCost(spec: GpuJobSpec, offer: HardwareOffer): CostEstimate {
  const runSeconds = spec.requirements.estimatedMinutes * 60;
  const billedSeconds = runSeconds + offer.overheadSeconds;
  const usd = (billedSeconds / 3600) * offer.usdPerHour;
  return {
    usd,
    billedSeconds,
    breakdown: `${Math.round(runSeconds)}s run + ${offer.overheadSeconds}s overhead at $${offer.usdPerHour.toFixed(3)}/h`,
  };
}
