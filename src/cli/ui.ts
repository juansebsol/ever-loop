import { styleText } from "node:util";
import { basename } from "node:path";
import { createInterface } from "node:readline/promises";

/**
 * Minimal terminal UI: plain status marks, aligned tables, color only on a TTY
 * and never when NO_COLOR is set.
 */

type Style = Parameters<typeof styleText>[0];

const useColor = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";

export function style(s: Style, text: string): string {
  return useColor ? styleText(s, text) : text;
}

export const c = {
  dim: (t: string) => style("dim", t),
  bold: (t: string) => style("bold", t),
  green: (t: string) => style("green", t),
  red: (t: string) => style("red", t),
  yellow: (t: string) => style("yellow", t),
  cyan: (t: string) => style("cyan", t),
};

export const mark = {
  ok: () => c.green("✓"),
  fail: () => c.red("✗"),
  warn: () => c.yellow("!"),
  info: () => c.dim("·"),
};

/**
 * Hints name commands as `everloop run`. Show them the way they can be typed:
 * from the project folder through npm, unless `everloop` itself was started
 * as a command (after `npm link`).
 */
const linked = basename(process.argv[1] ?? "") === "everloop";

export function typed(text: string): string {
  return linked ? text : text.replace(/(?<![\w/-]|npm run )everloop (?=[a-z<])/g, "npm run everloop -- ");
}

export function out(line = ""): void {
  process.stdout.write((/^[[{]/.test(line) ? line : typed(line)) + "\n"); // JSON stays as it is
}

export function err(line: string): void {
  process.stderr.write(typed(line) + "\n");
}

export function heading(text: string): void {
  out(c.bold(text));
}

export function kv(rows: Array<[string, string | number | null | undefined]>, indent = 2): void {
  const width = Math.max(...rows.map(([k]) => k.length));
  for (const [k, v] of rows) out(`${" ".repeat(indent)}${c.dim(k.padEnd(width))}  ${v ?? c.dim("—")}`);
}

const ANSI = /\x1b\[[0-9;]*m/g;
const visible = (s: string) => s.replace(ANSI, "").length;

export function table(headers: string[], rows: Array<Array<string | number | null | undefined>>, opts: { maxWidth?: number[] } = {}): void {
  const cells = rows.map((r) =>
    r.map((v, i) => {
      let s = v === null || v === undefined || v === "" ? c.dim("—") : String(v);
      const max = opts.maxWidth?.[i];
      if (max && visible(s) > max) s = s.replace(ANSI, "").slice(0, max - 1) + "…";
      return s;
    }),
  );
  const widths = headers.map((h, i) => Math.max(h.length, ...cells.map((r) => visible(r[i] ?? ""))));
  const fmt = (r: string[]) => "  " + r.map((s, i) => s + " ".repeat(Math.max(0, widths[i]! - visible(s)))).join("  ");
  out(c.dim(fmt(headers)));
  for (const r of cells) out(fmt(r));
}

export function money(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return c.dim("—");
  return `$${usd.toFixed(2)}`;
}

export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return c.dim("—");
  if (seconds < 90) return `${Math.round(seconds)}s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

export function statusText(status: string): string {
  switch (status) {
    case "running":
    case "rescheduling":
      return c.cyan(status);
    case "completed":
    case "supported":
    case "succeeded":
      return c.green(status);
    case "failed":
    case "refuted":
    case "terminated":
      return c.red(status);
    case "inconclusive":
    case "cancelled":
      return c.yellow(status);
    default:
      return status;
  }
}

export async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

export class UserError extends Error {}
