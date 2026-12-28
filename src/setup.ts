import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";
import { addFloor, isNew } from "./floors.ts";
import type { Paths } from "./paths.ts";

/**
 * The folder `building/` holds everything the owner set up. A new one gets the
 * settings in `defaults/`. Until December 2026 its parts were in the main folder,
 * where Git kept them: whatever is still there moves in, with nothing changed.
 */

const PARTS = ["lab.yaml", "floors", "rules", "topics", "builds"] as const;

/** Make sure there is a building. Called once, when EverLoop starts. */
export function settle(p: Paths): void {
  if (existsSync(p.building) || !existsSync(p.defaults)) return;
  // Under another name until it is complete, so that a stop in between can go on.
  const half = `${p.building}.new`;
  mkdirSync(half, { recursive: true });
  for (const part of PARTS) if (existsSync(join(p.root, part)) && !existsSync(join(half, part))) renameSync(join(p.root, part), join(half, part));
  if (!existsSync(join(half, "lab.yaml"))) {
    cpSync(join(p.defaults, "lab.yaml"), join(half, "lab.yaml"));
    changeLab(join(half, "lab.yaml"), ["schedule", "timezone"], Intl.DateTimeFormat().resolvedOptions().timeZone);
  }
  renameSync(half, p.building);
  // Work from before floors had files belongs to the two there were then.
  if (isNew(p) && (existsSync(p.topics) || existsSync(p.builds))) {
    addFloor(p, "Websites", "software");
    addFloor(p, "Research", "research");
  }
}

/** Change one value in the shared settings. The comments stay. */
export function changeLab(file: string, at: string[], value: unknown): void {
  const doc = parseDocument(readFileSync(file, "utf8"));
  doc.setIn(at, value);
  writeFileSync(`${file}.tmp`, doc.toString({ lineWidth: 0 }));
  renameSync(`${file}.tmp`, file);
}
