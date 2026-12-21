import { readFileSync, existsSync } from "node:fs";
import { z } from "zod";
import type { GpuJobSpec } from "./types.ts";

/**
 * Trusted benchmark registry.
 *
 * GPU jobs (and especially jobs on the owner's personal PC) may only run
 * benchmarks that a human has reviewed and registered here, pinned by code
 * hash, with every parameter validated against a declared rule. The agent
 * proposes parameters; it never ships code to a GPU worker.
 */

const paramRuleSchema = z
  .object({
    type: z.enum(["number", "integer", "string", "boolean", "string[]"]),
    min: z.number().optional(),
    max: z.number().optional(),
    enum: z.array(z.string()).optional(),
    maxItems: z.number().int().positive().optional(),
    required: z.boolean().default(false),
  })
  .strict();

export const trustedBenchmarkSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    version: z.string(),
    description: z.string(),
    /** SHA-256 of the reviewed benchmark source archive. */
    code_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    reviewed_by: z.string(),
    reviewed_at: z.string(),
    max_timeout_minutes: z.number().positive(),
    backends: z.array(z.string()).min(1),
    params: z.record(z.string(), paramRuleSchema),
  })
  .strict();

export const trustedRegistrySchema = z.object({ benchmarks: z.array(trustedBenchmarkSchema) }).strict();

export type TrustedBenchmark = z.infer<typeof trustedBenchmarkSchema>;
export type TrustedRegistry = z.infer<typeof trustedRegistrySchema>;

export function loadTrustedRegistry(file: string): TrustedRegistry {
  if (!existsSync(file)) return { benchmarks: [] };
  return trustedRegistrySchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

export function validateJob(spec: GpuJobSpec, registry: TrustedRegistry): string[] {
  const errors: string[] = [];
  const bench = registry.benchmarks.find((b) => b.id === spec.benchmark.id && b.version === spec.benchmark.version);
  if (!bench) {
    return [`benchmark ${spec.benchmark.id}@${spec.benchmark.version} is not in the trusted registry`];
  }
  if (spec.requirements.timeoutMinutes > bench.max_timeout_minutes) {
    errors.push(`timeout ${spec.requirements.timeoutMinutes} min exceeds the benchmark's limit of ${bench.max_timeout_minutes} min`);
  }
  if (spec.requirements.maxUsd <= 0) errors.push("maxUsd must be positive");
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(spec.jobId)) errors.push("jobId must be 6-64 characters of letters, digits, - or _");

  for (const key of Object.keys(spec.params)) {
    if (!(key in bench.params)) errors.push(`unknown parameter "${key}"`);
  }
  for (const [key, rule] of Object.entries(bench.params)) {
    const value = spec.params[key];
    if (value === undefined) {
      if (rule.required) errors.push(`missing required parameter "${key}"`);
      continue;
    }
    const err = checkParam(key, value, rule);
    if (err) errors.push(err);
  }
  return errors;
}

function checkParam(key: string, value: unknown, rule: z.infer<typeof paramRuleSchema>): string | null {
  switch (rule.type) {
    case "boolean":
      return typeof value === "boolean" ? null : `"${key}" must be a boolean`;
    case "number":
    case "integer": {
      if (typeof value !== "number" || !Number.isFinite(value)) return `"${key}" must be a number`;
      if (rule.type === "integer" && !Number.isInteger(value)) return `"${key}" must be an integer`;
      if (rule.min !== undefined && value < rule.min) return `"${key}" must be >= ${rule.min}`;
      if (rule.max !== undefined && value > rule.max) return `"${key}" must be <= ${rule.max}`;
      return null;
    }
    case "string": {
      if (typeof value !== "string") return `"${key}" must be a string`;
      if (rule.enum && !rule.enum.includes(value)) return `"${key}" must be one of ${rule.enum.join(", ")}`;
      if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) return `"${key}" contains characters that are not allowed`;
      return null;
    }
    case "string[]": {
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) return `"${key}" must be a list of strings`;
      if (rule.maxItems !== undefined && value.length > rule.maxItems) return `"${key}" has more than ${rule.maxItems} items`;
      if (rule.enum) {
        const bad = (value as string[]).filter((v) => !rule.enum!.includes(v));
        if (bad.length) return `"${key}" has values outside ${rule.enum.join(", ")}: ${bad.join(", ")}`;
      }
      return null;
    }
  }
}
