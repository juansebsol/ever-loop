import { stripVTControlCharacters } from "node:util";
import { c } from "../ui.ts";

/** Fitting text into terminal columns. */

const ESCAPE = /\x1b\[[0-9;]*m/y;

/** Text from agents, papers and web pages must not be able to send control codes to the terminal. */
export function clean(text: string): string {
  return stripVTControlCharacters(text)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "  ")
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "");
}

function charWidth(ch: string): number {
  const n = ch.codePointAt(0)!;
  if (/\p{Mark}/u.test(ch) || n === 0x200d || (n >= 0xfe00 && n <= 0xfe0f)) return 0;
  const wide =
    (n >= 0x1100 && n <= 0x115f) || (n >= 0x2e80 && n <= 0xa4cf) || (n >= 0xac00 && n <= 0xd7a3) || (n >= 0xf900 && n <= 0xfaff) ||
    (n >= 0xfe30 && n <= 0xfe6f) || (n >= 0xff00 && n <= 0xff60) || (n >= 0x1f300 && n <= 0x1faff) || n >= 0x20000;
  return wide ? 2 : 1;
}

/** Columns a text takes, not counting color codes. */
export function width(text: string): number {
  let w = 0;
  for (const ch of text.replace(/\x1b\[[0-9;]*m/g, "")) w += charWidth(ch);
  return w;
}

/** Cut to `max` columns, keeping color codes intact. */
export function clip(text: string, max: number): string {
  if (width(text) <= max) return text;
  let out = "";
  let w = 0;
  let styled = false;
  for (let i = 0; i < text.length; ) {
    ESCAPE.lastIndex = i;
    const code = ESCAPE.exec(text)?.[0];
    if (code) {
      out += code;
      styled = true;
      i += code.length;
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    if (w + charWidth(ch) > max - 1) break;
    out += ch;
    w += charWidth(ch);
    i += ch.length;
  }
  return max < 1 ? "" : `${out}…${styled ? "\x1b[0m" : ""}`;
}

export function pad(text: string, to: number): string {
  return text + " ".repeat(Math.max(0, to - width(text)));
}

/** The first line with content, for one-line summaries. */
export function firstLine(text: string): string {
  return plain(clean(text).split("\n").find((l) => l.trim() && !/^[-=|#\s]*$/.test(l)) ?? "").replace(/^#+\s*/, "");
}

/** Markdown without its marks. */
export function plain(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1").trim();
}

/** Wrap one paragraph, showing **bold** as bold. */
export function wrap(text: string, max: number): string[] {
  const words: Array<{ text: string; bold: boolean; space: boolean }> = [];
  let space = false;
  text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .split("**")
    .forEach((part, i) => {
      for (const piece of part.split(/(\s+)/)) {
        if (!piece) continue;
        if (!piece.trim()) space = true;
        else {
          words.push({ text: piece, bold: i % 2 === 1, space });
          space = false;
        }
      }
    });

  const limit = Math.max(8, max);
  const lines: string[] = [];
  let line = "";
  let used = 0;
  const next = () => {
    lines.push(line);
    line = "";
    used = 0;
  };
  for (const word of words) {
    let rest = word.text;
    if (used && word.space) {
      if (used + 1 + width(rest) > limit) next();
      else {
        line += " ";
        used++;
      }
    }
    // A word longer than the line, such as a path, is cut into pieces.
    while (rest) {
      if (used >= limit) next();
      let piece = "";
      for (const ch of rest) {
        if (piece && used + width(piece + ch) > limit) break;
        piece += ch;
      }
      line += word.bold ? c.bold(piece) : piece;
      used += width(piece);
      rest = rest.slice(piece.length);
    }
  }
  if (used) lines.push(line);
  return lines;
}

/** Fold a line that commands print: keeps its colors and spacing, and lines up what follows. */
export function fold(text: string, max: number): string[] {
  const line = text
    .split(/(\x1b\[[0-9;]*m)/)
    .map((part, i) => (i % 2 ? part : clean(part)))
    .join("");
  if (width(line) <= max) return [line];
  const lead = /^\s*(?:\S+(?: \S+)*\s{2,})?(?:- )?/.exec(line.replace(/\x1b\[[0-9;]*m/g, ""))![0];
  const hang = " ".repeat(Math.min(width(lead), Math.floor(max / 2)));
  const lines: string[] = [];
  let current = "";
  let used = 0;
  let fresh = true; // nothing but the indent so far
  let color = "";
  const next = () => {
    lines.push(color ? `${current}\x1b[0m` : current);
    current = hang + color;
    used = hang.length;
    fresh = true;
  };
  for (const token of line.match(/\x1b\[[0-9;]*m|\s+|[^\s\x1b]+/g) ?? []) {
    if (token.startsWith("\x1b")) {
      color = /\[(?:0|22|27|39)?m/.test(token) ? "" : color + token;
      current += token;
      continue;
    }
    let rest = token;
    if (!fresh && used + width(rest) > max) {
      next();
      if (!rest.trim()) continue;
    }
    while (used + width(rest) > max) {
      let piece = "";
      for (const ch of rest) {
        if (piece && used + width(piece + ch) > max) break;
        piece += ch;
      }
      current += piece;
      rest = rest.slice(piece.length);
      next();
    }
    current += rest;
    used += width(rest);
    if (rest.trim()) fresh = false;
  }
  if (!fresh) lines.push(current);
  return lines;
}

/** Enough Markdown for briefs and reports: headings, lists, quotes, tables, bold. */
export function markdown(source: string, max: number): string[] {
  const out: string[] = [];
  const input = clean(source).split("\n");
  for (let i = 0; i < input.length; i++) {
    const raw = input[i]!;
    const heading = /^(#+)\s+(.*)$/.exec(raw);
    const item = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(raw);
    const quote = /^>\s?(.*)$/.exec(raw);
    if (heading) out.push(...wrap(heading[2]!.replaceAll("**", ""), max).map((l) => c.bold(l)));
    else if (raw.trim().startsWith("|")) {
      const rows: string[][] = [];
      for (; i < input.length && input[i]!.trim().startsWith("|"); i++) {
        rows.push(input[i]!.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
      }
      i--;
      out.push(...table(rows, max));
    } else if (item) {
      const lead = `${item[1]}${item[2] === "*" ? "-" : item[2]} `;
      const hang = " ".repeat(lead.length);
      out.push(...wrap(item[3]!, max - lead.length).map((l, k) => (k ? hang : lead) + l));
    } else if (quote) out.push(...(quote[1] ? wrap(quote[1], max - 2) : [""]).map((l) => c.dim("│ ") + l));
    else if (!raw.trim()) out.push("");
    else {
      const indent = /^\s*/.exec(raw)![0];
      out.push(...wrap(raw.replace(/^_(.+)_$/, "$1"), max - indent.length).map((l) => indent + l));
    }
  }
  return out;
}

function table(rows: string[][], max: number): string[] {
  const body = rows.filter((r) => !r.every((cell) => /^:?-*:?$/.test(cell)) || r.every((cell) => !cell));
  const columns = Math.max(...body.map((r) => r.length));
  const widths = Array.from({ length: columns }, (_, i) => Math.max(1, ...body.map((r) => width(plain(r[i] ?? "")))));
  const room = max - 2 * (columns - 1);
  // Take space from the widest column until the table fits.
  while (widths.reduce((a, b) => a + b, 0) > room && Math.max(...widths) > 10) widths[widths.indexOf(Math.max(...widths))]!--;
  return body.flatMap((r, n) => {
    const cells = widths.map((w, i) => wrap(r[i] ?? "", w));
    const height = Math.max(1, ...cells.map((lines) => lines.length));
    return Array.from({ length: height }, (_, k) => {
      const line = cells.map((lines, i) => pad(lines[k] ?? "", widths[i]!)).join("  ").trimEnd();
      return n === 0 ? c.dim(line) : line;
    });
  });
}
