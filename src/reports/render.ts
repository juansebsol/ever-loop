import type { ProjectConfig } from "../config/schema.ts";
import type { MemoryBackend } from "../memory/backend.ts";
import { auditLedger, loadLedger, renderIndexTable } from "../experiments/ledger.ts";
import type { SessionSpend } from "../budget/ledger.ts";

/**
 * The project report: what the owner reads in the morning. Built entirely
 * from research memory (plus spend, when available), so it works for both
 * the cloud memory store and a local mirror.
 */

export interface ProjectReport {
  markdown: string;
  json: Record<string, unknown>;
}

export async function journalEntries(memory: MemoryBackend): Promise<string[]> {
  return (await memory.list("/journal/"))
    .map((e) => e.path)
    .filter((p) => /\/journal\/\d{4}-\d{2}-\d{2}-.+\.md$/.test(p))
    .sort();
}

export async function buildProjectReport(
  config: ProjectConfig,
  memory: MemoryBackend,
  opts: { sessions?: SessionSpend[]; spend?: { todayUsd: number; monthUsd: number } } = {},
): Promise<ProjectReport> {
  const ledger = await loadLedger(memory);
  const audit = auditLedger(ledger);
  const journals = await journalEntries(memory);
  const latestJournalPath = journals.at(-1) ?? null;
  const latestJournal = latestJournalPath ? await memory.read(latestJournalPath) : null;
  const current = (await memory.read("/state/current.md")) ?? "_No state recorded yet._";
  const discoveries = (await memory.read("/discoveries.md")) ?? "";

  const counts: Record<string, number> = {};
  for (const r of ledger.records) counts[r.status] = (counts[r.status] ?? 0) + 1;

  const lines: string[] = [];
  lines.push(`# EverLoop report: ${config.title}`, "");
  lines.push(`Project \`${config.name}\` · generated ${new Date().toISOString()} · memory: ${memory.kind}`, "");
  if (opts.spend) {
    lines.push("## Spend", "");
    lines.push(`| | Spent | Ceiling |`, `|---|---|---|`);
    lines.push(`| Today | $${opts.spend.todayUsd.toFixed(2)} | $${config.budget.daily_usd.toFixed(2)} |`);
    lines.push(`| This month | $${opts.spend.monthUsd.toFixed(2)} | $${config.budget.monthly_usd.toFixed(2)} |`, "");
  }
  lines.push("## Current state", "", stripHeading(current).trim(), "");
  if (latestJournal) lines.push(`## Latest session (${latestJournalPath})`, "", demoteHeadings(latestJournal).trim(), "");
  lines.push("## Experiments", "");
  lines.push(
    ledger.records.length
      ? `${ledger.records.length} recorded (${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(", ")}).`
      : "No experiment records yet.",
    "",
  );
  if (ledger.records.length) lines.push(renderIndexTable(ledger.records), "");
  if (audit.length) {
    lines.push("## Integrity checks", "");
    for (const f of audit) lines.push(`- **${f.severity}** ${f.experiment}: ${f.message}`);
    lines.push("");
  }
  if (discoveries.trim()) lines.push("## Discoveries", "", stripHeading(discoveries).trim(), "");
  lines.push(`Journal entries: ${journals.length}.`, "");

  const json = {
    project: config.name,
    generated_at: new Date().toISOString(),
    memory: memory.kind,
    spend: opts.spend ?? null,
    experiments: ledger.records.map((r) => ({
      id: r.id,
      status: r.status,
      verdict: r.outcome.verdict,
      evidence_level: r.evidence_level,
      question: r.research_question,
      summary: r.outcome.summary,
    })),
    invalid_records: ledger.invalid,
    audit,
    latest_journal: latestJournalPath,
    journal_entries: journals.length,
  };
  return { markdown: lines.join("\n"), json };
}

function stripHeading(md: string): string {
  return md.replace(/^#\s+.*\n+/, "");
}

function demoteHeadings(md: string): string {
  return stripHeading(md).replace(/^(#{1,4})\s/gm, (_, h: string) => `${h}## `);
}
