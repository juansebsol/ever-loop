import { cpSync, createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseDocument, stringify } from "yaml";
import { FILES_DIR, FILES_EXCLUDES, isExcluded, listFiles } from "./anthropic/attachment.ts";
import { listProjects, parseProjectConfig, type LoadedProject } from "./config/load.ts";
import type { ProjectConfig } from "./config/schema.ts";
import { localDate } from "./budget/ledger.ts";
import { changeFloor, isNew, listFloors, readFloor } from "./floors.ts";
import type { Finding } from "./budget/policy.ts";
import type { MemoryBackend } from "./memory/backend.ts";
import { changeMedia } from "./media/connection.ts";
import type { Speaks } from "./media/voices.ts";
import { APPROVAL_PATH, LEFT_TO_TEAM, notApproved, PLAN_PATH } from "./memory/layout.ts";
import { freeName, slugOf, titleFrom } from "./names.ts";
import { CONFIG_FILE, type Paths } from "./paths.ts";
import { readAllStates } from "./state.ts";
import { TopicError } from "./topics.ts";

/**
 * Builds: things the owner wants made, such as a website, an app or a tool.
 * A build is set up like a topic. Its team plans and then builds, without
 * asking or after the owner's yes to the plan. It runs beside the active topic, like exploration. Everything
 * about it stays in the git-ignored `builds/` folder, because it can be work
 * for a client.
 */

// ---------------------------------------------------------------------------
// How far the team may go

const APPROVAL_FILE = "approval.md";

/** `left`: the team decides and goes from start to finish. `needed`: it stops after the plan. `given`: the owner said yes. */
export type Approval = "left" | "needed" | "given";

export function approvalOf({ dir, config }: LoadedProject): Approval {
  if (existsSync(join(dir, APPROVAL_FILE))) return "given";
  return config.build?.ask_first ? "needed" : "left";
}

/** The same in words, for the team's memory. */
export function readApproval(project: LoadedProject): string {
  const approval = approvalOf(project);
  return approval === "given" ? readFileSync(join(project.dir, APPROVAL_FILE), "utf8") : approval === "needed" ? notApproved(project.config.work === "anything") : LEFT_TO_TEAM;
}

/** The checklist of a plan: its part "Done means". */
export function doneMeans(plan: string): string | null {
  return /^## Done means[^\n]*\n+([\s\S]*?)(?=\n## |$(?![\s\S]))/m.exec(plan)?.[1]?.trim() || null;
}

/** Record that the owner approved the plan in memory. The checklist is copied, so that it cannot change unnoticed later. */
/** `picked`: one of its designs was chosen. That is a yes too when the team stopped before it wrote a plan. Returns whether there is one. */
export async function approvePlan(buildDir: string, memory: MemoryBackend, note?: string, opts: { picked?: boolean; now?: Date } = {}): Promise<boolean> {
  const { now = new Date() } = opts;
  const plan = await memory.read(PLAN_PATH);
  if (plan === null && !opts.picked) throw new TopicError("there is no plan to approve yet");
  const text = `# The owner's answer to the plan

**Approved** on ${now.toISOString().slice(0, 16).replace("T", " ")} UTC.
${note?.trim() ? `\nThe owner added: ${note.trim()}\n` : ""}
## Done means, as approved

${(plan && doneMeans(plan)) ?? `${plan === null ? "There was no plan yet. Write one with a checklist" : "The plan had no checklist. Write one from the plan"} before building, and say so in the brief.`}
`;
  await memory.write(APPROVAL_PATH, text);
  writeFileSync(join(buildDir, APPROVAL_FILE), text);
  return plan !== null;
}

// ---------------------------------------------------------------------------
// Files from the owner

const MAX_FILES_BYTES = 100 * 1024 * 1024;

/** A path as typed, or as a terminal writes it when a folder is dragged into the window. */
export function pathFromInput(text: string): string {
  let path = text.trim();
  const quoted = /^(['"])(.*)\1$/.exec(path);
  if (quoted) path = quoted[2]!;
  else if (path.startsWith("file://")) return fileURLToPath(path);
  else if (process.platform !== "win32") path = path.replace(/\\(.)/g, "$1");
  return resolve(path.replace(/^~(?=\/|$)/, homedir()));
}

/** What is wrong with a file or folder the owner wants to attach, or null. */
export function filesProblem(source: string): string | null {
  if (!existsSync(source)) return `there is nothing at ${source}`;
  if (statSync(source).isFile()) return isExcluded(basename(source), FILES_EXCLUDES) ? `${basename(source)} looks like a file with secrets, so it is not attached` : sizeProblem(statSync(source).size);
  const files = listFiles(source, FILES_EXCLUDES);
  if (!files.length) return `${source} has no files that can be attached`;
  return sizeProblem(files.reduce((sum, f) => sum + statSync(join(source, f)).size, 0));
}

function sizeProblem(bytes: number): string | null {
  return bytes > MAX_FILES_BYTES ? `that is ${Math.ceil(bytes / 1024 / 1024)} MB, and at most ${MAX_FILES_BYTES / 1024 / 1024} MB can be attached` : null;
}

export function filesDir(buildDir: string): string {
  return join(buildDir, FILES_DIR);
}

/** Copy a file or folder of the owner into the build. Returns how many files the build has now. */
function addFiles(source: string, buildDir: string): number {
  const target = filesDir(buildDir);
  mkdirSync(target, { recursive: true });
  const allowed = (path: string) => !lstatSync(path).isSymbolicLink() && !isExcluded(basename(path), FILES_EXCLUDES);
  if (statSync(source).isFile()) cpSync(source, join(target, basename(source)));
  else for (const name of readdirSync(source)) cpSync(join(source, name), join(target, name), { recursive: true, filter: allowed });
  return listFiles(target, FILES_EXCLUDES).length;
}

/** Keep a file that the owner chose in the browser. `path` can have folders in it. */
export async function keepFile(buildDir: string, path: string, data: Readable): Promise<void> {
  const parts = path.split("/");
  if (parts.some((x) => !x || x === "." || x === ".." || /[\\\0]/.test(x))) throw new TopicError("that is not a name for a file");
  if (parts.some((x) => isExcluded(x, FILES_EXCLUDES))) throw new TopicError(`${parts.at(-1)} looks like a file with secrets, so it is not attached`);
  const target = filesDir(buildDir);
  const file = join(target, ...parts);
  mkdirSync(dirname(file), { recursive: true });
  await pipeline(data, createWriteStream(file));
  const problem = filesProblem(target);
  if (!problem) return;
  rmSync(file);
  throw new TopicError(problem);
}

// ---------------------------------------------------------------------------
// Creating builds

export interface NewBuild {
  name: string;
  /** Who does it. Default: the first floor that takes such work. */
  floor?: string;
  title?: string;
  /** What to build, for whom, and what it must do. */
  goal: string;
  mustHave?: string;
  style?: string;
  /** Stop after the plan and wait for the owner's yes. */
  askFirst?: boolean;
  /** A file or folder to copy for the team. */
  files?: string;
  /** Who speaks, if it is a video. */
  speaks?: Speaks;
  /** Its own repository. Default: a folder in the shared results repository. */
  repository?: string;
}

/** Where the code of a build ends up, in words. */
export function codePlace(c: ProjectConfig): string {
  if (!c.results_repository) return "the files of its sessions (no repository is connected)";
  return c.build!.folder === "." ? c.results_repository.url : `${c.results_repository.url}, folder ${c.build!.folder}`;
}

/** What is wrong with a name for something new, or null. */
export function nameProblem(p: Paths, name: string): string | null {
  if (!/^[a-z][a-z0-9-]{1,47}$/.test(name)) return "use lowercase letters, digits and dashes, starting with a letter";
  return listProjects(p).includes(name) ? `${name} exists already` : null;
}

/** Names that something has or had, whose notes would otherwise be mixed with those of a new one. */
export const takenNames = (p: Paths): string[] => [...new Set([...listProjects(p), ...readAllStates(p).map((s) => s.topic)])];

/** Title and name for new work, from what the owner wrote about it. */
export function nameFor(p: Paths, goal: string, title?: string): { name: string; title: string } {
  const words = title?.trim() || titleFrom(goal) || "New job";
  return { title: words, name: freeName(slugOf(words), takenNames(p)) };
}

export function createBuild(p: Paths, b: NewBuild, now = new Date()): { dir: string; findings: Finding[]; files: number } {
  const problem = nameProblem(p, b.name) ?? (b.files ? filesProblem(b.files) : null);
  if (problem) throw new TopicError(problem);
  const floor = b.floor ? readFloor(p, b.floor) : listFloors(p).find((f) => f.work !== "research");
  if (!floor) throw new TopicError("no floor takes such work yet. Add one first");
  if (floor.closed) throw new TopicError(`the floor ${floor.name} is closed. Open it again, or give this to another floor`);
  if (floor.work === "research") throw new TopicError(`${floor.name} works on research topics. Give this to another floor`);
  const what = floor.work === "anything" ? "job" : "build";
  const text = `# ${what === "job" ? "A job for the team" : "Something to build"}. Git ignores this folder, so nothing about it is
# published with EverLoop. The team of its floor does it, and the budget comes
# from lab.yaml. With other agents set here, this ${what} gets a team of its own.
${stringify(
  {
    name: b.name,
    mode: "build",
    floor: floor.id,
    title: b.title ?? b.name.replace(/-/g, " ").replace(/^./, (ch) => ch.toUpperCase()),
    objective: b.goal.trim(),
    build: {
      folder: b.repository ? "." : `${what}s/${localDate(now, Intl.DateTimeFormat().resolvedOptions().timeZone)}-${b.name}`,
      ask_first: b.askFirst ?? false,
      ...(b.mustHave?.trim() ? { must_have: b.mustHave.trim() } : {}),
      ...(b.style?.trim() ? { style: b.style.trim() } : {}),
      ...(b.speaks ? { speaks: b.speaks } : {}),
    },
    ...(b.repository ? { results_repository: { url: b.repository } } : {}),
  },
  { lineWidth: 80 },
)}
# ${what === "job" ? "The work needs facts and examples" : "Building needs documentation, examples and packages"} from anywhere, so this
# team can open any website. Attach nothing confidential.
environment:
  networking: unrestricted
`;
  const dir = join(p.builds, b.name);
  const file = join(dir, CONFIG_FILE);
  // Validate before writing, so a too short description leaves nothing behind.
  const { findings } = parseProjectConfig(p, text, file);
  if (isNew(p)) changeFloor(p, floor.id, {}); // the first floor is kept once it has work
  mkdirSync(dirname(file), { recursive: true });
  const files = b.files ? addFiles(b.files, dir) : 0;
  writeFileSync(file, text);
  if (b.speaks) changeMedia(p, { speaks: b.speaks }); // the next one begins with it
  return { dir, findings, files };
}

/** Choose who speaks in the videos of a build. Whoever wrote something into its file keeps it. */
export function changeSpeaks(p: Paths, project: LoadedProject, speaks: Speaks): void {
  const file = join(project.dir, CONFIG_FILE);
  const doc = parseDocument(readFileSync(file, "utf8"));
  doc.setIn(["build", "speaks"], doc.createNode(speaks));
  const text = doc.toString({ lineWidth: 80 });
  parseProjectConfig(p, text, file);
  writeFileSync(file, text);
  changeMedia(p, { speaks });
}
