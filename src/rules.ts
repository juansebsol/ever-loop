import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Role } from "./anthropic/resources.ts";
import type { Paths } from "./paths.ts";
import { TopicError } from "./topics.ts";

/**
 * The owner's own rules for each role, in `rules/<role>.md`. They become part
 * of that role's instructions in every topic and build, after the instructions
 * in `prompts/`. The files are plain Markdown, so they can be edited by hand.
 */

export const ROLE_PLURAL: Record<Role, string> = { manager: "the manager", researcher: "researchers", designer: "designers", developer: "developers", tester: "testers" };

/** Where rules added one by one go, so that they never end up under a heading they do not belong to. */
const ADDED = "## Added by you";

export function rulesFile(p: Paths, role: Role): string {
  return join(p.rules, `${role}.md`);
}

/** The rules as the team gets them: without the title and without notes to the owner. Empty if there are none. */
export function readRules(p: Paths, role: Role): string {
  const file = rulesFile(p, role);
  if (!existsSync(file)) return "";
  const text = readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "").replace(/^\s*# .*\n/, "").trim();
  return /^(?!#).*\S/m.test(text) ? text : "";
}

/** Create the file if there is none yet, so that it can be opened. */
export function ensureRules(p: Paths, role: Role): string {
  const file = rulesFile(p, role);
  if (!existsSync(file)) {
    mkdirSync(p.rules, { recursive: true });
    writeFileSync(file, `# Rules for ${ROLE_PLURAL[role]}\n\n${ADDED}\n`);
  }
  return file;
}

/** The start and end line of every rule: a list entry with the lines that belong to it. */
function ruleLines(lines: string[]): Array<{ from: number; to: number }> {
  const found: Array<{ from: number; to: number }> = [];
  let comment = false;
  lines.forEach((line, i) => {
    if (line.includes("<!--")) comment = true;
    if (!comment && /^[-*] /.test(line)) found.push({ from: i, to: i + 1 });
    else if (!comment && /^\s+\S/.test(line) && found.at(-1)?.to === i) found.at(-1)!.to = i + 1;
    if (line.includes("-->")) comment = false;
  });
  return found;
}

const linesOf = (p: Paths, role: Role) => (existsSync(rulesFile(p, role)) ? readFileSync(rulesFile(p, role), "utf8").split("\n") : []);

/** Every single rule, in the order of the file. */
export function listRules(p: Paths, role: Role): string[] {
  const lines = linesOf(p, role);
  return ruleLines(lines).map(({ from, to }) => lines.slice(from, to).join(" ").replace(/^[-*] /, "").replace(/\s+/g, " ").trim());
}

export function addRule(p: Paths, role: Role, text: string): void {
  const rule = text.replace(/\s+/g, " ").trim().replace(/^[-*] /, "");
  if (!rule) throw new TopicError("a rule needs some text");
  const lines = readFileSync(ensureRules(p, role), "utf8").trimEnd().split("\n");
  let at = lines.indexOf(ADDED);
  if (at < 0) at = lines.push("", ADDED) - 1;
  const next = lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  const section = lines.slice(at + 1, next < 0 ? undefined : next).join("\n").trim();
  lines.splice(at + 1, (next < 0 ? lines.length : next) - at - 1, "", ...(section ? [section] : []), `- ${rule}`, ...(next < 0 ? [] : [""]));
  writeFileSync(rulesFile(p, role), `${lines.join("\n").trimEnd()}\n`);
}

/** Remove one rule, counted from 0 as in `listRules`. Returns its text. */
export function removeRule(p: Paths, role: Role, index: number): string {
  const lines = linesOf(p, role);
  const where = ruleLines(lines)[index];
  if (!where) throw new TopicError(`there is no rule ${index + 1} for ${ROLE_PLURAL[role]}`);
  const text = listRules(p, role)[index]!;
  lines.splice(where.from, where.to - where.from);
  writeFileSync(rulesFile(p, role), lines.join("\n"));
  return text;
}
