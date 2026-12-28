import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

/** The git-ignored .env file: the owner's keys and a few settings of this computer. */

const fromFile = new Set<string>();

/**
 * Read EVERLOOP_* settings from the .env file. Variables already set in the
 * shell win. Other names are ignored on purpose: an empty ANTHROPIC_API_KEY
 * copied from .env.example would hide an `ant` sign-in. It can be read again
 * later: what came from the file follows the file.
 */
export function loadEnvFile(root: string): void {
  const file = join(root, ".env");
  if (!existsSync(file)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, "utf8")))) {
    if (!key.startsWith("EVERLOOP_") || !value || isFromShell(key)) continue;
    process.env[key] = value;
    fromFile.add(key);
  }
}

/** Set where EverLoop was started. It wins over the file. */
export const isFromShell = (name: string): boolean => Boolean(process.env[name]) && !fromFile.has(name);

/** Keep a key that the owner entered. */
export function keepSetting(root: string, name: string, value: string | null): void {
  if (value !== null && !/^[\w.-]+$/.test(value)) throw new Error("that does not look like a key: only letters, digits, dashes, dots and underscores belong in one");
  writeSetting(root, name, value);
}

/** With quotes where the value needs them. */
function lineFor(name: string, value: string): string {
  if (/^[\w.:/@+=-]*$/.test(value)) return `${name}=${value}\n`;
  const quote = ["'", "`", '"'].find((q) => !value.includes(q));
  if (!quote || /[\r\n]/.test(value)) throw new Error(`the value of ${name} cannot be written into the .env file`);
  return `${name}=${quote}${value}${quote}\n`;
}

/** Write one setting into the file, or take it out with null. Everything else in the file stays as it is. */
export function writeSetting(root: string, name: string, value: string | null): void {
  const link = join(root, ".env");
  const file = existsSync(link) ? realpathSync(link) : link;
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  const isIt = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
  const lines = before.split(/(?<=\n)/);
  const at = lines.findIndex((l) => isIt.test(l));
  const kept = lines.flatMap((l, i) => (!isIt.test(l) ? [l] : i === at && value !== null ? [lineFor(name, value)] : []));
  if (at < 0 && value !== null) kept.push(before && !before.endsWith("\n") ? "\n" : "", lineFor(name, value));
  const after = kept.join("");
  if (after !== before) {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, after, { mode: 0o600 });
    chmodSync(tmp, 0o600); // the mode above counts only for a new file
    renameSync(tmp, file);
  }
  if (value === null) {
    delete process.env[name];
    fromFile.delete(name);
  } else {
    process.env[name] = value;
    fromFile.add(name);
  }
}
