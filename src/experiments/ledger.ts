import { experimentRecordSchema, type ExperimentRecord } from "./schema.ts";
import type { MemoryBackend } from "../memory/backend.ts";

export interface InvalidRecord {
  path: string;
  issues: string[];
}

export interface Ledger {
  records: ExperimentRecord[];
  invalid: InvalidRecord[];
}

const RECORD_PATH = /^\/experiments\/EXP-\d{4,}\.json$/;

export async function loadLedger(backend: MemoryBackend): Promise<Ledger> {
  const records: ExperimentRecord[] = [];
  const invalid: InvalidRecord[] = [];
  for (const entry of await backend.list("/experiments/")) {
    if (!RECORD_PATH.test(entry.path)) continue;
    const text = await backend.read(entry.path);
    if (text === null) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      invalid.push({ path: entry.path, issues: [`invalid JSON: ${(e as Error).message}`] });
      continue;
    }
    const parsed = experimentRecordSchema.safeParse(raw);
    if (parsed.success) records.push(parsed.data);
    else invalid.push({ path: entry.path, issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) });
  }
  records.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { records, invalid };
}

export interface AuditFinding {
  experiment: string;
  severity: "error" | "warning";
  message: string;
}

/**
 * Integrity checks across the whole history:
 *  - the same experiment definition (fingerprint) run again as "new"
 *  - success criteria changed after the proposal
 *  - a "supported" verdict whose criteria results do not all pass
 *  - claims of speedup from simulated evidence (flagged, not rejected)
 */
export function auditLedger(ledger: Ledger): AuditFinding[] {
  const out: AuditFinding[] = [];
  const seen = new Map<string, string>();
  for (const r of ledger.records) {
    const prior = seen.get(r.fingerprint);
    if (prior && r.novelty.kind === "new") {
      out.push({
        experiment: r.id,
        severity: "error",
        message: `identical definition to ${prior} but marked as new; mark it a reproduction or change the methodology`,
      });
    }
    if (!prior) seen.set(r.fingerprint, r.id);

    if (!r.outcome.criteria_intact) {
      out.push({ experiment: r.id, severity: "warning", message: "success criteria were changed after the proposal; verdict is not trustworthy" });
    }
    if (r.outcome.verdict === "supported") {
      const failed = r.outcome.criteria_results.filter((c) => c.passed !== true);
      if (failed.length > 0) {
        out.push({
          experiment: r.id,
          severity: "error",
          message: `marked supported but criteria ${failed.map((c) => c.id).join(", ")} did not pass`,
        });
      }
    }
    if (r.evidence_level === "simulated" || r.evidence_level === "theoretical") {
      const speedClaim = r.conclusions.some((c) => /\b(faster|speed-?up|\d+(\.\d+)?x)\b/i.test(c));
      if (speedClaim) {
        out.push({
          experiment: r.id,
          severity: "warning",
          message: `conclusions mention speed but evidence is ${r.evidence_level}; validate on real hardware before claiming it`,
        });
      }
    }
  }
  for (const bad of ledger.invalid) {
    out.push({ experiment: bad.path, severity: "error", message: `record does not match the schema: ${bad.issues.slice(0, 3).join("; ")}` });
  }
  return out;
}

export function renderIndexTable(records: ExperimentRecord[]): string {
  const header = "| Id | Date | Status | Evidence | Verdict | Question | Key result |\n|---|---|---|---|---|---|---|";
  const rows = records.map((r) => {
    const cells = [
      r.id,
      r.created_at.slice(0, 10),
      r.status,
      r.evidence_level,
      r.outcome.verdict,
      oneLine(r.research_question, 80),
      oneLine(r.outcome.summary, 120),
    ];
    return `| ${cells.join(" | ")} |`;
  });
  return [header, ...rows].join("\n");
}

function oneLine(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").replace(/\|/g, "/").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
