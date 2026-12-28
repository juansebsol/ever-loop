import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Paths } from "../paths.ts";

export const newId = () => randomBytes(6).toString("hex");

/** A list in one small file of this computer. */
export function listFile<T extends z.ZodType>(name: string, item: T) {
  const schema = z.array(item);
  const read = (p: Paths): Array<z.output<T>> => {
    const file = join(p.state, name);
    if (!existsSync(file)) return [];
    try {
      return schema.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      // Never taken for an empty one, because the next change would then replace it.
      throw new Error(`${file} cannot be read. Somebody may have changed it`);
    }
  };
  const write = (p: Paths, list: Array<z.output<T>>): void => {
    const file = join(p.state, name);
    mkdirSync(p.state, { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 2) + "\n");
    renameSync(`${file}.tmp`, file);
  };
  return { read, write };
}
