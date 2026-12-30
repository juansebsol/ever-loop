import type Anthropic from "@anthropic-ai/sdk";
import type { LoadedProject } from "../config/load.ts";
import type { Paths } from "../paths.ts";
import { ROLE_PLURAL } from "../rules.ts";
import { readSkill } from "../skills.ts";
import { readSkillUploads, readState, type SkillUploads } from "../state.ts";
import { readTeam, teamOf } from "../teams.ts";
import { attachmentOf, contentHash } from "./attachment.ts";
import { EFFORT_NOTES, modelTitle } from "./pricing.ts";
import { madeText } from "../media/offers.ts";
import { MEDIA_HEADING } from "./prompt.ts";
import { renderAgentPrompt, skillRefs } from "./provision.ts";
import { agentIdIn, agentIds, buildAgentParams, displayName, MANAGER, mediaOf, member, roleOf, skillsOf, type Role } from "./resources.ts";

/**
 * What the owner changed after a session began. A session keeps the team it
 * was created with: the platform can only replace the tools of one that exists, not its
 * skills, models, instructions or agents. So whoever continues a session is told what
 * will not count. It is compared with the copy of the team that the session has.
 * What a job is about is no part of it: that is in its notes, so the team reads it again.
 */
export interface Change {
  /** Whom it is about, or null for the whole team. */
  who: string | null;
  what: string;
}

type Was = Pick<Anthropic.Beta.Sessions.BetaManagedAgentsSessionAgent, "description" | "mcp_servers" | "model" | "name" | "skills" | "system" | "tools">;

export async function changesSince(client: Anthropic, paths: Paths, project: LoadedProject, sessionId: string): Promise<Change[]> {
  const s = await client.beta.sessions.retrieve(sessionId);
  if (!s.agent.system) return [];
  const c = project.config;
  const { harness } = readState(paths, c.name);
  const base = teamOf(paths, project);
  const { team } = readTeam(paths, project, base);
  const uploads = readSkillUploads(paths);
  const refs = skillRefs(paths, c, uploads);
  const multi = s.agent.multiagent;
  const called = multi && "subagents" in multi && multi.subagents.type === "enabled" ? multi.subagents.predefined_agents : [];
  const before = new Map<string, Was>([[MANAGER, s.agent], ...called.map((a): [string, Was] => [agentIdIn(a.name, [c.name, c.floor], c), a])]);

  const people: Change[] = [];
  const rules = new Set<string>();
  const whole = { house: false, goal: false, rest: false };
  const gpu = { was: false, is: false };
  const attached = attachmentOf(paths, project);
  const files = attached !== null && (!harness || harness.sha256 !== contentHash(attached) || harness.uploaded_at > s.created_at);

  for (const id of agentIds(c)) {
    const who = displayName(c, id);
    const was = before.get(id);
    if (!was) {
      people.push({ who, what: "new on the team" });
      continue;
    }
    const is = buildAgentParams(base, id, renderAgentPrompt(paths, project, id, base), team, skillsOf(c, id).map((x) => refs.get(x)!));
    const role = roleOf(c, id);
    const can = abilities(was.tools, is.tools ?? []);
    const [old, now] = [partsOf(was.system ?? ""), partsOf(is.system ?? "")];
    const changed = (part: Part) => old[part] !== now[part];
    const rest = new Set([...old.body.keys(), ...now.body.keys()].filter((title) => old.body.get(title) !== now.body.get(title)));

    const media = id !== MANAGER && rest.has(MEDIA_HEADING);
    const list = [
      ...skills(paths, uploads, was.skills, skillsOf(c, id), new Map([...refs].map(([x, ref]) => [x, ref.version ?? null]))),
      ...model(was.model, is.model as { id: string; effort?: unknown }),
      ...(id === MANAGER ? [] : count(s.agent.system, was.name, member(c, id).count)),
      ...can,
      ...(media ? [!now.body.has(MEDIA_HEADING) ? "no AI clips, pictures or music any more" : `${old.body.has(MEDIA_HEADING) ? "another choice for AI" : "may make AI"} ${madeText(Object.values(mediaOf(c, id) ?? {}))}${old.body.has(MEDIA_HEADING) ? "" : " now"}`] : []),
      ...(changed("job") || (role === null && rest.has("Your job")) ? ["a new job description"] : []),
    ];
    if (list.length) people.push({ who, what: list.join("; ") });

    if (role && changed("rules")) rules.add(ROLE_PLURAL[role]);
    whole.house ||= changed("house");
    whole.goal ||= rest.has("The topic");
    gpu.was ||= was.mcp_servers.length > 0;
    gpu.is ||= (is.mcp_servers ?? []).length > 0;
    // The manager reads who is on the team, and the others begin with what the work is about. That is told already.
    const told = [id === MANAGER ? "Your team" : "", "The topic", "Your job", ...(c.mode === "build" ? [] : ["What the team works on"]), MEDIA_HEADING, ...(can.length || files ? ["The sandbox", "How to work"] : [])];
    whole.rest ||= [...rest].some((title) => !told.includes(title));
  }
  for (const id of before.keys()) if (!agentIds(c).includes(id)) people.push({ who: nameOf(id), what: "no longer on the team, but still in this session" });

  const all = [
    ...[...rules].map((who) => `Your rules for ${who}`),
    whole.house && "The house rules of this floor",
    whole.goal && "What you want from this topic",
    files && (attached.kind === "files" ? "Files you added for the team" : "The programs that come with this topic"),
    gpu.was !== gpu.is && (gpu.is ? "GPU time, which is on now" : "GPU time, which is off now, but not for this session"),
    // Everything about GPUs is in several places of the instructions.
    whole.rest && gpu.was === gpu.is && "Other instructions for the team, such as those of a newer EverLoop",
  ];
  return [...people, ...all.filter((x) => x !== false).map((what) => ({ who: null, what }))];
}

/** On one line, for the terminal. */
export const changeText = (c: Change): string => (c.who ? `${c.who}: ${c.what}` : c.what);

const nameOf = (id: string) => id.replace(/-/g, " ").replace(/^./, (ch) => ch.toUpperCase());

// ---------------------------------------------------------------------------
// One person

function skills(paths: Paths, uploads: SkillUploads, was: Was["skills"], is: string[], versions: Map<string, string | null>): string[] {
  const idOf = new Map(Object.entries(uploads).map(([id, u]) => [u.skill_id, id]));
  const had = new Map(was.map((s) => [idOf.get(s.skill_id) ?? s.skill_id, s.version]));
  const title = (id: string) => readSkill(paths, id)?.title ?? id;
  const say = (ids: string[], what: string) => (ids.length ? [`${ids.length === 1 ? "1 skill" : `${ids.length} skills`} ${what} (${ids.map(title).join(", ")})`] : []);
  return [
    ...say(is.filter((id) => !had.has(id)), "added"),
    ...say([...had.keys()].filter((id) => !is.includes(id)), "removed"),
    ...say(is.filter((id) => had.has(id) && had.get(id) !== versions.get(id)), "updated"),
  ];
}

function model(was: Was["model"], is: { id: string; effort?: unknown }): string[] {
  const old = typeof was.effort === "string" ? was.effort : was.effort?.type;
  const level = (effort: string) => (EFFORT_NOTES[effort as keyof typeof EFFORT_NOTES]?.title ?? effort).toLowerCase();
  return [
    ...(was.id === is.id ? [] : [`${modelTitle(is.id)} instead of ${modelTitle(was.id)}`]),
    ...(old && old !== is.effort ? [`${level(String(is.effort))} thinking instead of ${level(old)}`] : []),
  ];
}

/** How many of them may work at once is only in the manager's table of the team. */
function count(system: string, agent: string, is: number): string[] {
  const was = Number(system.split(`| \`${agent}\` | `)[1]?.split(" ")[0]);
  return was > 0 && was !== is ? [`${is} at once instead of ${was}`] : [];
}

const ABILITIES = [["bash", "run programs"], ["web_search", "search the web"], ["write", "write files"]] as const;

function abilities(was: Was["tools"], is: NonNullable<Anthropic.Beta.Agents.AgentCreateParams["tools"]>): string[] {
  const enabled = (tools: ReadonlyArray<Was["tools"][number] | (typeof is)[number]>) =>
    new Set(tools.flatMap((t) => (t.type === "agent_toolset_20260401" ? (t.configs ?? []).filter((x) => x.enabled).map((x) => x.name as string) : [])));
  const [old, now] = [enabled(was), enabled(is)];
  return ABILITIES.filter(([tool]) => old.has(tool) !== now.has(tool)).map(([tool, what]) => (now.has(tool) ? `may ${what} now` : `may not ${what} any more`));
}

// ---------------------------------------------------------------------------
// Instructions

/** The parts that `renderInstructions` adds at the end, in its order, by how their headings begin. */
const ADDED = [
  ["gpu", "The GPU"],
  ["team", "This team"],
  ["job", "Your job on this team"],
  ["house", "What everybody on this team has to know"],
  ["skills", "Your skills"],
  ["rules", "The owner's rules for "],
] as const;
type Part = (typeof ADDED)[number][0];

/** Instructions, taken apart: what comes from the owner's settings, and the sections before it by their headings. */
function partsOf(system: string): Record<Part, string> & { body: Map<string, string> } {
  const found: Array<[Part | "body", number]> = [["body", 0]];
  for (const [part, heading] of ADDED) {
    const at = system.indexOf(`\n# ${heading}`, found.at(-1)![1]);
    if (at >= 0) found.push([part, at]);
  }
  const parts = Object.fromEntries(found.map(([part, at], i) => [part, system.slice(at, found[i + 1]?.[1]).trim()]));
  const body = new Map((parts.body ?? "").split(/^(?=# )/m).map((text) => [/^# (.*)/.exec(text)?.[1] ?? "", text.trim()]));
  // Whoever is no manager begins with what the topic is about.
  if (!body.has("The job") && !body.has("The topic")) body.delete("");
  // The manager gets the rules of the others as well, after its own. They are told once, for whom they are.
  const rules = (parts.rules ?? "").split("# The owner's rules for your team")[0]!.trim();
  return { gpu: "", team: "", job: "", house: "", skills: "", ...parts, rules, body };
}
