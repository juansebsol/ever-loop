import type { ProjectConfig, ReadyMade } from "../config/schema.ts";
import { drawsGames, forGames, inGames, testsIn } from "./game.ts";
import { MODEL_PRICES, modelTitle } from "./pricing.ts";
import { agentName, displayName, member, roleOf, skillsOf, teamIds, toolsOf } from "./resources.ts";

/** What each skill is for, by its id. */
export type SkillTexts = Record<string, string>;

/**
 * The parts of the manager's instructions that depend on who is on the floor:
 * whom to call for what, who writes which files, and who does the work of a
 * role that nobody has.
 */

const FOR_BUILDS: Record<ReadyMade, string> = {
  researcher: "Finding out what a decision needs: comparable products, documentation, tools, facts. Has web access. Cannot run code.",
  designer: "Deciding how it looks, reads and feels, and judging finished screens.",
  developer: "Building one part completely, with its tests, and reporting what works.",
  tester: "Trying out a finished part as its user would, and finding what is wrong. Did not build it, and cannot be talked into believing it works.",
};

const FOR_RESEARCH: Record<ReadyMade, string> = {
  ...FOR_BUILDS,
  researcher: "Reading papers, documentation, datasets and existing code, and writing a cited brief. Has web access. Cannot run code.",
  developer: "Implementing and running one experiment or feasibility check, and reporting measured results.",
};

/** In a table cell: one line, without the character that ends a cell. */
const cell = (text: string) => text.replace(/\s+/g, " ").replace(/\|/g, "/").trim();

function clipped(text: string, max: number): string {
  if (text.length <= max) return text;
  const end = text.lastIndexOf(". ", max);
  return end > max / 3 ? text.slice(0, end + 1) : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** What an agent without ready-made instructions can use, in words. */
function abilities(c: ProjectConfig, id: string): string {
  const tools = toolsOf(c, id);
  const can = [tools.has("web_search") && c.agent.web_research && "search the web", tools.has("write") && "write files", tools.has("bash") && "run programs"].filter(Boolean);
  const cannot = [!(tools.has("web_search") && c.agent.web_research) && "search the web", !tools.has("write") && !tools.has("bash") && "write files", !tools.has("bash") && "run programs"].filter(Boolean);
  const list = (words: unknown[], last: string) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}` : String(words[0]));
  return [can.length ? `Can ${list(can, "and")}.` : "", cannot.length ? `Cannot ${list(cannot, "or")}.` : ""].filter(Boolean).join(" ");
}

function whatFor(c: ProjectConfig, id: string): string {
  const role = roleOf(c, id) as ReadyMade | null;
  const { job, model } = member(c, id);
  if (!role) return `${clipped(cell(job!), 500)} ${abilities(c, id)}`;
  // Two agents of the same kind differ in what the owner says about them, or in what they cost.
  const same = teamIds(c).filter((other) => roleOf(c, other) === role).length > 1;
  const p = MODEL_PRICES[model];
  const cost = same && p ? ` Runs on ${modelTitle(model)}, $${p.inputPerMTok} per million tokens read and $${p.outputPerMTok} written.` : "";
  return `${job ? `${clipped(cell(job), 400)} ` : ""}${(c.mode === "build" ? FOR_BUILDS : FOR_RESEARCH)[role]}${cost}`;
}

/** So that the manager gives a task to somebody who knows how. */
function knows(c: ProjectConfig, id: string, about: SkillTexts): string {
  const skills = skillsOf(c, id).map((s) => `\`${s}\`${about[s] ? ` (${clipped(cell(about[s]), 200).replace(/\.$/, "")})` : ""}`);
  return skills.length ? ` Skills: ${skills.join("; ")}.` : "";
}

export function teamTable(c: ProjectConfig, about: SkillTexts = {}): string {
  const ids = teamIds(c);
  if (!ids.length) return "You work alone: there is nobody to call. Where these instructions give work to others, do it yourself, one piece after the other. Be as strict with your own work as you would be with somebody else's.";
  return `| Agent to call | At most at once | For |
|---|---|---|
${ids.map((id) => `| \`${agentName(c, id)}\` | ${member(c, id).count} | ${whatFor(c, id)}${knows(c, id, about)} |`).join("\n")}`;
}

export function writersTable(c: ProjectConfig): string {
  const build = c.mode === "build";
  const rows: Array<[string, string]> = [
    ["You", build ? "All shared memory files (plan, state, decisions, journal), and every commit" : "All shared memory files (state, indexes, decisions, journal), the session report, the results repository"],
  ];
  const written: Record<ReadyMade, [string, string]> = build
    ? {
        researcher: ["Researchers", "`/workspace/briefs/<slug>.md`, and `notes/<slug>.md` in memory"],
        designer: ["Designers", "`design.md` in memory, `/workspace/sketches/`, and pictures"],
        developer: ["Developers", "The files their task names, in the folder of the build"],
        tester: ["Testers", "`/workspace/tests/`, and pictures in `/workspace/shots/`"],
      }
    : {
        researcher: ["Researchers", "`/workspace/briefs/<slug>.md`, and `literature/<slug>.md` in memory"],
        designer: ["Designers", "`/workspace/sketches/`"],
        developer: ["Developers", "`/workspace/exp/<EXP-id>/`, `/mnt/session/outputs/<EXP-id>/`, and their experiment's record through the harness"],
        tester: ["Testers", "`/workspace/tests/`"],
      };
  const seen = new Set<string>();
  for (const id of teamIds(c)) {
    const role = roleOf(c, id) as ReadyMade | null;
    if (role && seen.has(role)) continue;
    if (role) seen.add(role);
    const tools = toolsOf(c, id);
    rows.push(role ? written[role] : [cell(displayName(c, id)), tools.has("write") || tools.has("bash") ? "The files their task names, normally in `/workspace/drafts/`" : "Nothing. Their report is the result"]);
  }
  return `| Who | Writes |\n|---|---|\n${rows.map(([who, what]) => `| ${who} | ${what} |`).join("\n")}`;
}

const WITHOUT: Record<ReadyMade, { build: string; research: string }> = {
  researcher: { build: "Look things up yourself, within the same limits, and only what a decision needs.", research: "Read the few sources yourself that the next experiment needs." },
  designer: { build: "When looks matter, write a short `design.md` yourself before screens are built, and keep the look plain and careful.", research: "" },
  developer: { build: "Build the product yourself, part by part.", research: "Write and run the experiments yourself. Freeze each definition before you run it." },
  tester: { build: "A part counts only after somebody who did not make it has used it. Give that to another agent, or do it yourself with fresh eyes.", research: "" },
};

/** Bullets for the list "Who gets what": who takes over for roles that are missing, and what to do with agents the protocol does not name. */
export function rosterNotes(c: ProjectConfig): string {
  const ids = teamIds(c);
  if (!ids.length) return "";
  const notes: string[] = [];
  if (c.work !== "anything") {
    const usual: ReadyMade[] = c.mode === "build" ? ["researcher", "designer", "developer", "tester"] : ["researcher", "developer"];
    // Whoever makes games does these in the order of work for a game.
    const covered: Partial<Record<ReadyMade, boolean>> = forGames(c) ? { designer: drawsGames(c), developer: true, tester: testsIn(c) } : {};
    for (const role of usual) {
      if (!covered[role] && !ids.some((id) => roleOf(c, id) === role)) notes.push(`There is no ${role} on this team. ${WITHOUT[role][c.mode === "build" ? "build" : "research"]}`);
    }
  }
  const own = ids.filter((id) => roleOf(c, id) === null || (c.mode !== "build" && ["designer", "tester"].includes(roleOf(c, id)!))).filter((id) => !inGames(c, id));
  if (own.length && c.work !== "anything") {
    notes.push(`The owner added ${own.map((id) => displayName(c, id)).join(", ")} to this team on purpose. The protocol below does not name ${own.length > 1 ? "them" : "this agent"}; decide in the plan where ${own.length > 1 ? "their" : "its"} work belongs, and use ${own.length > 1 ? "them" : "it"} when a job needs it.`);
  }
  const twice = [...new Set(ids.map((id) => roleOf(c, id)).filter((r, i, all) => r && all.indexOf(r) !== i))];
  if (twice.length) notes.push(`There is more than one kind of ${twice.join(" and ")}. Give the simple parts to the cheaper one, and what is hard or cannot go wrong to the other.`);
  if (ids.some((id) => skillsOf(c, id).length)) notes.push("A skill is know-how the owner gave to an agent. Give work that fits a skill to somebody who has it. They look it up themselves, so do not explain it in the task; only name it when they could overlook it.");
  return notes.map((n) => `\n- ${n}`).join("");
}
