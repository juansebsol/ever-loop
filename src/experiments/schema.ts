import { z } from "zod";

/**
 * Experiment record: the reproducible unit of research.
 *
 * A topic's harness writes these records (research/<name>/src/*\/records.py);
 * a topic without one gets the JSON Schema in its memory and the manager
 * writes them. The CLI reads, validates and indexes them. `schemas/experiment.schema.json`
 * is generated from this definition (`everloop schema`) so both sides share
 * one contract.
 */

export const EXPERIMENT_STATUSES = ["proposed", "queued", "running", "completed", "failed", "inconclusive", "cancelled"] as const;

/**
 * How strong the evidence behind a measurement is. Never mix levels when
 * claiming an improvement: a simulated tile reduction is not a speedup.
 */
export const EVIDENCE_LEVELS = [
  "theoretical", // analysis or estimate, nothing executed
  "simulated", // op counts or cached outputs; no real inference timing
  "cpu_proxy", // real CPU execution of a stand-in model with matched structure
  "cpu_model", // real CPU execution of the actual model
  "gpu_measured", // real GPU execution on stated hardware
] as const;

export const VERDICTS = ["supported", "refuted", "inconclusive", "not_evaluated"] as const;

const isoDate = z.string().datetime({ offset: true });

export const criterionSchema = z
  .object({
    id: z.string().min(1),
    metric: z.string().min(1),
    /** Which strategy/scenario group the metric is taken from, e.g. "reuse_anchored@static_camera". */
    scope: z.string().default("*"),
    op: z.enum([">=", "<=", ">", "<", "=="]),
    threshold: z.number(),
    rationale: z.string().default(""),
  })
  .strict();

export const criterionResultSchema = z
  .object({
    id: z.string(),
    observed: z.number().nullable(),
    passed: z.boolean().nullable(),
    note: z.string().default(""),
  })
  .strict();

export const experimentRecordSchema = z
  .object({
    schema_version: z.literal(1),
    id: z.string().regex(/^EXP-\d{4,}$/),
    project_id: z.string(),
    agent_id: z.string(),
    session_id: z.string(),
    created_at: isoDate,
    updated_at: isoDate,
    status: z.enum(EXPERIMENT_STATUSES),

    research_question: z.string().min(1),
    hypothesis: z
      .object({
        statement: z.string().min(1),
        prediction: z.string().min(1),
        falsified_if: z.string().min(1),
      })
      .strict(),

    /** Frozen at proposal time. `criteria_sha256` must match at evaluation. */
    success_criteria: z.array(criterionSchema).min(1),
    criteria_sha256: z.string().regex(/^[a-f0-9]{64}$/),

    baseline: z
      .object({
        strategy: z.string(),
        description: z.string(),
      })
      .strict(),

    implementation: z
      .object({
        description: z.string(),
        entrypoint: z.string(),
        strategies: z.array(z.string()).min(1),
        parameters: z.record(z.string(), z.unknown()).default({}),
      })
      .strict(),

    source_revision: z
      .object({
        harness_version: z.string(),
        code_sha256: z.string(),
        git_commit: z.string().nullable().default(null),
      })
      .strict(),

    /** Deterministic hash of everything that defines the experiment (not its results). */
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    novelty: z
      .object({
        kind: z.enum(["new", "reproduction", "changed_methodology"]),
        related_experiments: z.array(z.string()).default([]),
        justification: z.string().default(""),
      })
      .strict(),

    environment: z
      .object({
        platform: z.string(),
        hardware: z
          .object({
            kind: z.enum(["cpu", "gpu"]),
            cpu_model: z.string().nullable().default(null),
            logical_cpus: z.number().int().nullable().default(null),
            ram_gb: z.number().nullable().default(null),
            gpu_model: z.string().nullable().default(null),
            vram_gb: z.number().nullable().default(null),
          })
          .strict(),
        software: z.record(z.string(), z.string()),
      })
      .strict(),

    dataset: z
      .object({
        name: z.string(),
        scenarios: z.array(z.string()).min(1),
        // Video and image upscaling only.
        frames: z.number().int().positive().optional(),
        lr_size: z.tuple([z.number().int(), z.number().int()]).optional(),
        scale: z.number().int().positive().optional(),
        sources: z.array(z.string()).default([]),
      })
      .strict(),
    seed: z.number().int().nullable(),

    evidence_level: z.enum(EVIDENCE_LEVELS),

    /** measurements[strategy][scenario][metric] = value */
    measurements: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.number().nullable()))).default({}),
    /** Aggregates over scenario groups: summary[strategy][group][metric]. */
    summary: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.number().nullable()))).default({}),

    resources: z
      .object({
        wall_time_s: z.number().nonnegative().nullable(),
        peak_traced_mb: z.number().nonnegative().nullable(),
        peak_rss_mb: z.number().nonnegative().nullable(),
        peak_vram_mb: z.number().nonnegative().nullable(),
      })
      .strict(),

    cost: z
      .object({
        estimated_usd: z.number().nonnegative().nullable(),
        actual_usd: z.number().nonnegative().nullable(),
        notes: z.string().default(""),
      })
      .strict(),

    outcome: z
      .object({
        verdict: z.enum(VERDICTS),
        criteria_results: z.array(criterionResultSchema).default([]),
        criteria_intact: z.boolean(),
        summary: z.string(),
      })
      .strict(),

    conclusions: z.array(z.string()).default([]),
    limitations: z.array(z.string()).default([]),
    next_steps: z.array(z.string()).default([]),
    artifacts: z
      .array(z.object({ path: z.string(), description: z.string() }).strict())
      .default([]),
  })
  .strict()
  .superRefine((rec, ctx) => {
    if (rec.status === "completed" && rec.outcome.verdict === "not_evaluated") {
      ctx.addIssue({ code: "custom", path: ["outcome", "verdict"], message: "a completed experiment must be evaluated" });
    }
    if (!rec.outcome.criteria_intact && rec.outcome.verdict === "supported") {
      ctx.addIssue({
        code: "custom",
        path: ["outcome", "verdict"],
        message: "success criteria changed after the proposal; the experiment cannot be marked supported",
      });
    }
    if (rec.novelty.kind !== "new" && rec.novelty.justification.trim().length < 10) {
      ctx.addIssue({
        code: "custom",
        path: ["novelty", "justification"],
        message: "a reproduction or methodology change must say what is different and why",
      });
    }
  });

export type ExperimentRecord = z.infer<typeof experimentRecordSchema>;
export type ExperimentStatus = (typeof EXPERIMENT_STATUSES)[number];

export function experimentJsonSchema(): unknown {
  return z.toJSONSchema(experimentRecordSchema, { target: "draft-2020-12", unrepresentable: "any" });
}
