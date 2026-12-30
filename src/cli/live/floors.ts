import { EFFORT_NOTES, MODEL_NOTES, MODEL_PRICES, modelTitle } from "../../anthropic/pricing.ts";
import type { SessionSpend } from "../../budget/ledger.ts";
import { buildingStatus, changeKindSafely, changeLimits, closeFloorSafely, readLimits, type FloorStatus } from "../../building.ts";
import { ABILITIES, EFFORT_LEVELS, MODEL_IDS, type Ability, type AgentSettings } from "../../config/schema.ts";
import { runsPrograms } from "../../anthropic/resources.ts";
import { addAgent, addFloor, canAdd, changeAgent, changeFloor, hireType, openFloor, readFloor, removeAgent, TEAMS, whoHas, WORK_TEXT, type Floor } from "../../floors.ts";
import type { Paths } from "../../paths.ts";
import { AGENT_TYPES, agentType, canBecome, changeOfTeam, kindOf, sameType, type TeamKind } from "../../people.ts";
import { listSkills, readSkill, SKILL_GROUPS, SUITS } from "../../skills.ts";
import type { Entry } from "./app.ts";
import { personMedia } from "./media.ts";
import { MENUS, PLACES } from "./menu.ts";
import type { Detail, ListItem } from "./view.ts";

/** What the menus of the floors need from the screen. A question is answered with null when the owner cancels. */
export interface Asking {
  paths: Paths;
  sessions(): SessionSpend[];
  enter(title: string, entries: () => Entry[], more?: { at?: string; detail?: (id: string) => Detail }): void;
  /** Leave the menu on screen. */
  back(): void;
  ask(title: string, opts?: { value?: string; hint?: string; long?: boolean }): Promise<string | null>;
  askUsd(title: string, opts: { suggested: number; max: number; amounts?: number[] }): Promise<number | null>;
  choose(title: string, items: ListItem[], cursor?: number): Promise<number | null>;
  confirm(question: string, yes: string, opts?: { harmless?: boolean }): Promise<boolean>;
  done(text: string): void;
  /** Put a session at work on the first screen. */
  show(sessionId: string): void;
}

const LATER = "It counts from the next job on.";
const CAN: Record<Ability, string> = { web: "search the web", files: "write files", programs: "run programs" };
const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));
const skillsOn = (skills: string[] = []) => (skills.length ? `${skills.length} on` : undefined);
const line = (text: string) => text.replace(/\s+/g, " ").trim();

function price(model: string): string {
  const p = MODEL_PRICES[model]!;
  return `${usd(p.inputPerMTok)} read, ${usd(p.outputPerMTok)} written`;
}

const thinks = (a: { model: string; effort: string }) => `${modelTitle(a.model)}, ${EFFORT_NOTES[a.effort]!.title.toLowerCase()} thinking (${price(a.model)})`;

function state({ atWork, floor, spend }: FloorStatus): string {
  const month = `$${spend.monthUsd.toFixed(2)} this month`;
  return `${floor.closed ? "closed" : atWork.length ? `clocked in: ${atWork.map((s) => s.topic).join(", ")}` : "clocked out"} · ${month}`;
}

export function floorsMenu(s: Asking): void {
  const status = () => buildingStatus(s.paths, s.sessions());
  const of = (id: string) => status().floors.find((f) => f.floor.id === id)!;
  s.enter(
    MENUS.floors,
    () => [
      ...status().floors.map((f) => ({ id: f.floor.id, label: f.floor.name, hint: state(f), run: () => floorMenu(s, f.floor.id) })),
      { id: "new:floor", label: PLACES.floor.label, about: "Another team with its own agents, for another kind of work. Costs nothing until it works.", gap: true, run: () => newFloor(s) },
      { id: "new:models", label: PLACES.models.label, about: "What each model costs, and what it is good for.", run: () => modelsMenu(s) },
    ],
    { detail: (id) => (id.startsWith("new:") ? buildingDetail(s) : floorDetail(of(id))) },
  );
}

function buildingDetail(s: Asking): Detail {
  const b = buildingStatus(s.paths, s.sessions());
  const open = b.floors.filter((f) => !f.floor.closed);
  const busy = open.filter((f) => f.atWork.length);
  return {
    title: "The whole building",
    facts: `${busy.length} of ${open.length} floors at work`,
    sections: [
      ["Today", `$${b.todayUsd.toFixed(2)} of ${usd(b.limits.dailyUsd)}`],
      ["This month", `$${b.monthUsd.toFixed(2)} of ${usd(b.limits.monthlyUsd)}`],
      ...(b.runningUsd ? [["Set aside", `$${b.runningUsd.toFixed(2)} that sessions at work may still spend`] as const] : []),
      ["Left for new work", `$${b.leftTodayUsd.toFixed(2)} today, $${b.leftMonthUsd.toFixed(2)} this month`],
    ],
  };
}

function floorDetail(f: FloorStatus): Detail {
  const { floor } = f;
  return {
    title: floor.name,
    facts: state(f),
    sections: [
      ["Works on", WORK_TEXT[floor.work]],
      ["Manager", thinks(floor.manager)],
      ...Object.values(floor.agents).map((a) => [`${a.name}${a.count > 1 ? ` × ${a.count}` : ""}`, thinks(a)] as const),
      ...(floor.house_rules ? [["Everybody knows", line(floor.house_rules)] as const] : []),
      ["Most for one session", floor.budget.session_usd ? usd(floor.budget.session_usd) : "As in the whole building"],
    ],
  };
}

function floorMenu(s: Asking, id: string): void {
  const now = () => buildingStatus(s.paths, s.sessions()).floors.find((f) => f.floor.id === id);
  s.enter(
    readFloor(s.paths, id).name,
    () => {
      const f = now();
      if (!f) return []; // it was removed
      const { floor } = f;
      if (floor.closed) {
        return [{ id: "open", label: "Open it again", about: "With the team and the work it had. Costs nothing until it works.", run: () => s.done(`${openFloor(s.paths, id).name} is open.`) }];
      }
      return [
        ...f.atWork.map((x) => ({ id: `show ${x.id}`, label: `Show the team on ${x.topic}`, about: "On the first screen, with its costs and messages.", run: () => s.show(x.id) })),
        { id: "team", label: "Its team", about: "Change models, thinking and jobs, or let somebody go.", gap: f.atWork.length > 0, run: () => teamMenu(s, id) },
        { id: "hire", label: "Add an agent", about: "A researcher, a designer, a video editor and others, or one you describe.", run: () => hire(s, id) },
        ...(canBecome(floor).length ? [{ id: "kind", label: "Change this floor", about: "For websites, for videos or for anything else. What was made there stays.", hint: TEAMS[kindOf(floor)].title, run: () => turn(s, id) }] : []),
        { id: "rules", label: "What everybody there must know", about: "Such as who your customers are, or how you want to sound.", run: () => houseRules(s, floor) },
        { id: "limits", label: "Most for one session", about: `Limits for a day and a month are for the whole building, under "${PLACES.limits.menu} › ${PLACES.limits.label}".`, gap: true, run: () => floorLimit(s, floor) },
        { id: "rename", label: "Rename it", about: "Its work and notes stay as they are.", run: async () => {
          const name = await s.ask("What should it be called?", { value: floor.name });
          if (name) s.done(`It is called ${changeFloor(s.paths, id, { name }).name} now.`);
        } },
        { id: "close floor", label: f.used ? "Close this floor" : "Remove this floor", about: f.used ? "Starts nothing any more. Its work and notes are kept, and you can open it again." : "It never had any work, so it is removed.", run: async () => {
          if (!(await s.confirm(`${f.used ? "Close" : "Remove"} ${floor.name}?`, f.used ? "Yes, close it" : "Yes, remove it"))) return;
          const how = closeFloorSafely(s.paths, id, s.sessions());
          s.back();
          s.done(how === "removed" ? `${floor.name} is removed.` : `${floor.name} is closed. You can open it again at any time.`);
        } },
      ];
    },
    { detail: () => floorDetail(now()!) },
  );
}

async function turn(s: Asking, id: string): Promise<void> {
  const floor = readFloor(s.paths, id);
  const kinds = canBecome(floor);
  const at = await s.choose(`What should ${floor.name} be for? It is a ${TEAMS[kindOf(floor)].title} floor now.`, kinds.map((k) => ({ label: TEAMS[k].title, hint: k === "custom" ? "Everybody stays. You add and remove people yourself" : TEAMS[k].about })));
  if (at === null) return;
  const to = kinds[at]!;
  const { leave, join } = changeOfTeam(floor, to);
  const keep: string[] = [];
  for (;;) {
    const going = leave.filter((x) => !keep.includes(x));
    const name = (x: string) => floor.agents[x]!.name;
    const parts = [going.length && `${list(going.map(name))} ${going.length > 1 ? "leave" : "leaves"}`, join.length && `${list(join.map((x) => agentType(x).name))} ${join.length > 1 ? "join" : "joins"}`].filter(Boolean);
    const answer = await s.choose(`Make ${floor.name} a ${TEAMS[to].title} floor? ${parts.length ? `${parts.join(", and ")}.` : "Everybody stays."} What was made there stays.`, [{ label: "No, go back" }, { label: "Yes, change it" }, ...going.map((x) => ({ label: `Keep the ${name(x)}` }))]);
    if (!answer) return;
    if (answer > 1) {
      keep.push(going[answer - 2]!);
      continue;
    }
    changeKindSafely(s.paths, id, to, { keep }, s.sessions());
    return s.done(`${floor.name} is a ${TEAMS[to].title} floor now. ${LATER}`);
  }
}

async function newFloor(s: Asking): Promise<void> {
  const kinds = (Object.keys(TEAMS) as TeamKind[]).filter((k) => canAdd(s.paths, k));
  const at = await s.choose("Which team should start there? You can change it at any time.", kinds.map((k) => ({ label: TEAMS[k].title, hint: TEAMS[k].about })));
  if (at === null) return;
  const kind = kinds[at]!;
  const name = await s.ask("What is the new floor called?", { value: kind === "custom" ? "" : TEAMS[kind].title });
  if (!name) return;
  const f = addFloor(s.paths, name, kind);
  floorMenu(s, f.id);
  s.done(`${f.name} is there. Give it work under "${MENUS.builds}". It costs nothing until then.`);
}

async function houseRules(s: Asking, floor: Floor): Promise<void> {
  const text = await s.ask(`What does everybody on ${floor.name} have to know?`, { value: floor.house_rules ?? "", hint: "Such as who your customers are, what you sell and how you want to sound. Leave it empty to remove it.", long: true });
  if (text === null) return;
  changeFloor(s.paths, floor.id, { houseRules: text });
  s.done(`Saved. ${LATER}`);
}

async function floorLimit(s: Asking, floor: Floor): Promise<void> {
  const l = readLimits(s.paths);
  const own = floor.budget.session_usd;
  if (own) {
    const which = await s.choose(`One session on ${floor.name} may have up to ${usd(own)}.`, [{ label: "Change it" }, { label: "No limit of its own", hint: `Then it is ${usd(l.sessionUsd)}, as in the whole building` }]);
    if (which === null) return;
    if (which === 1) {
      changeFloor(s.paths, floor.id, { sessionUsd: null });
      return s.done("Saved. It counts from the next start on.");
    }
  }
  const amount = await s.askUsd("How much may one session there have at most?", { suggested: own ?? l.sessionUsd, max: Math.min(100, l.dailyUsd) });
  if (amount === null) return;
  changeFloor(s.paths, floor.id, { sessionUsd: amount });
  s.done("Saved. It counts from the next start on.");
}

/** Of all floors together. */
export async function limitsMenu(s: Asking): Promise<void> {
  const l = readLimits(s.paths);
  const which = await s.choose("Which limit, for all floors together? The one in your Claude Console is separate.", [
    { label: "For a day", hint: `Now ${usd(l.dailyUsd)}. When it is reached, nothing new starts until midnight` },
    { label: "For a month", hint: `Now ${usd(l.monthlyUsd)}` },
    { label: "Most for one session", hint: `Now ${usd(l.sessionUsd)}. You choose the amount each time you start something` },
  ]);
  if (which === null) return;
  const key = (["dailyUsd", "monthlyUsd", "sessionUsd"] as const)[which]!;
  const amount = await s.askUsd("How much at most?", { suggested: l[key], max: key === "sessionUsd" ? 100 : 10_000, amounts: [[20, 40, 60, 100], [100, 250, 400, 500], undefined][which] });
  if (amount === null) return;
  const what = ["a day", "a month", "one session"][which];
  if (amount > l[key] && !(await s.confirm(`Allow up to ${usd(amount)} for ${what}, instead of ${usd(l[key])}?`, "Yes, allow it"))) return;
  // One session cannot have more than a day. It follows when the day gets smaller.
  const follows = key === "dailyUsd" && amount < l.sessionUsd;
  changeLimits(s.paths, { [key]: amount, ...(follows ? { sessionUsd: amount } : {}) });
  s.done(`Saved: ${usd(amount)} for ${what}${follows ? ", and at most as much for one session" : ""}.`);
}

function modelsMenu(s: Asking): void {
  s.enter(
    PLACES.models.label,
    () => MODEL_IDS.map((id) => ({ id, label: modelTitle(id), hint: price(id), run: () => {} })),
    { detail: (id) => ({ title: modelTitle(id), facts: `${price(id)}, for a million tokens each. That is about 750,000 words.`, sections: [["Good for", MODEL_NOTES[id]!], ["Good to know", "Thinking is writing, so a higher thinking level costs more with every model. What an agent has read before costs a tenth or less."]] }) },
  );
}

// ---------------------------------------------------------------------------
// The people

async function askModel(s: Asking, now?: string): Promise<AgentSettings["model"] | null> {
  const at = await s.choose("Which model? Prices are for a million tokens, about 750,000 words.", MODEL_IDS.map((id) => ({ label: modelTitle(id), hint: `${price(id)}. ${MODEL_NOTES[id]}` })), Math.max(0, MODEL_IDS.indexOf(now as (typeof MODEL_IDS)[number])));
  return at === null ? null : MODEL_IDS[at]!;
}

async function askEffort(s: Asking, now: AgentSettings["effort"]): Promise<AgentSettings["effort"] | null> {
  const at = await s.choose("How much should it think?", EFFORT_LEVELS.map((e) => ({ label: EFFORT_NOTES[e]!.title, hint: EFFORT_NOTES[e]!.about })), EFFORT_LEVELS.indexOf(now));
  return at === null ? null : EFFORT_LEVELS[at]!;
}

async function askCan(s: Asking): Promise<Ability[] | null> {
  const sets: Ability[][] = [["web", "files"], ["files"], [...ABILITIES], ["files", "programs"], ["web"], []];
  const at = await s.choose("What may it do? It can always read what the others made.", sets.map((can) => ({ label: can.length ? list(can.map((a) => CAN[a])).replace(/^./, (ch) => ch.toUpperCase()) : "Only read and answer" })));
  return at === null ? null : sets[at]!;
}

const jobOf = (a: AgentSettings) => (a.like ? AGENT_TYPES.find((t) => t.id === a.like)!.about : a.job!);

async function hire(s: Asking, floorId: string): Promise<void> {
  const f = readFloor(s.paths, floorId);
  const agents = Object.values(f.agents);
  const kind = await s.choose("Who is needed?", [...AGENT_TYPES.map((t) => ({ label: t.name, hint: sameType(t, agents) ? `One more. ${t.about}` : t.about })), { label: "Custom", hint: "You describe the job" }]);
  if (kind === null) return;
  const type = AGENT_TYPES[kind];
  if (type) {
    const { floor, id } = hireType(s.paths, floorId, type.id);
    const a = floor.agents[id]!;
    return s.done(`${a.count > 1 ? `Up to ${a.count} × ${a.name} work` : `${a.name} works`} on ${floor.name} now, with ${thinks(a)}. ${LATER}`);
  }
  const name = await s.ask("What is it called?");
  if (!name) return;
  const job = await s.ask(`What does the ${name} do?`, { hint: "What it is good at, what it must watch out for, what it never does. A few sentences are enough.", long: true });
  if (!job) return;
  const can = await askCan(s);
  if (can === null) return;
  const model = await askModel(s, "claude-sonnet-5-6");
  if (!model) return;
  const effort = await askEffort(s, "medium");
  if (!effort) return;
  const { floor, id } = addAgent(s.paths, floorId, { name, job, can, model, effort });
  s.done(`${floor.agents[id]!.name} works on ${floor.name} now. ${LATER}`);
}

function teamMenu(s: Asking, floorId: string): void {
  const floor = () => readFloor(s.paths, floorId);
  const detail = (id: string): Detail => {
    const f = floor();
    const has = (a: { skills?: string[] }) => (a.skills?.length ? [["Skills", a.skills.map((x) => readSkill(s.paths, x)?.title ?? x).join(", ")] as const] : []);
    if (id === "manager") return { title: "Manager", facts: thinks(f.manager), sections: [["Job", "Leads the team: plans, gives out the work, checks it and publishes"], ...has(f.manager)] };
    const a = f.agents[id]!;
    return {
      title: `${a.name}${a.count > 1 ? `, up to ${a.count} at once` : ""}`,
      facts: thinks(a),
      sections: [["Job", jobOf(a)], ...(a.like && a.job ? [["Here", a.job] as const] : []), ...(a.like ? [] : [["May", list((a.can ?? []).map((x) => CAN[x])) || "only read and answer"] as const]), ...has(a)],
    };
  };
  s.enter(
    `The team on ${floor().name}`,
    () => ["manager", ...Object.keys(floor().agents)].map((id) => {
      const a = id === "manager" ? { name: "Manager", count: 1, ...floor().manager } : floor().agents[id]!;
      return { id, label: `${a.name}${a.count > 1 ? ` × ${a.count}` : ""}`, hint: `${modelTitle(a.model)}, ${price(a.model)}`, run: () => personMenu(s, floorId, id, detail) };
    }),
    { detail },
  );
}

function personMenu(s: Asking, floorId: string, id: string, detail: (id: string) => Detail): void {
  const now = () => (id === "manager" ? null : readFloor(s.paths, floorId).agents[id]);
  const thinking = () => now() ?? readFloor(s.paths, floorId).manager;
  const change = (c: Parameters<typeof changeAgent>[3]) => {
    changeAgent(s.paths, floorId, id, c);
    s.done(`Saved. ${LATER}`);
  };
  s.enter(
    detail(id).title,
    () => {
      const a = now();
      if (a === undefined) return []; // let go
      return [
        { id: "model", label: "Model", about: "Each has its price.", run: async () => {
          const model = await askModel(s, thinking().model);
          if (model) change({ model });
        } },
        { id: "effort", label: "Thinking", about: "More thinking gives better results and costs more.", run: async () => {
          const effort = await askEffort(s, thinking().effort);
          if (effort) change({ effort });
        } },
        { id: "skills", label: PLACES.skills.label, about: "Know-how from specialists that it looks up when a task needs it. Turn on what fits its job.", hint: skillsOn(thinking().skills), run: () => personSkills(s, floorId, id) },
        ...personMedia(s, floorId, id),
        ...(a
          ? [
              { id: "count", label: "How many at once", about: "They share the budget, so more of them spend it faster.", run: async () => {
                const n = await s.choose(`How many ${a.name}s may work at once?`, [1, 2, 3, 4, 5].map((x) => ({ label: String(x) })), a.count - 1);
                if (n !== null) change({ count: n + 1 });
              } },
              { id: "job", label: a.like ? "What is special about its job here" : "Its job", about: "In your own words.", gap: true, run: async () => {
                const job = await s.ask(a.like ? `What should the ${a.name} do differently here?` : `What does the ${a.name} do?`, { value: a.job ?? "", long: true });
                if (job !== null) change({ job });
              } },
              ...(a.like ? [] : [{ id: "can", label: "What it may do", about: "Search the web, write files, run programs.", run: async () => {
                const can = await askCan(s);
                if (can) change({ can });
              } }]),
              { id: "name", label: "Its name", about: "Its notes and work stay as they are.", run: async () => {
                const name = await s.ask("What is it called?", { value: a.name });
                if (name) change({ name });
              } },
              { id: "dismiss", label: "Let it go", about: "What it did is kept.", gap: true, run: async () => {
                if (!(await s.confirm(`Take ${a.name} off this floor?`, "Yes, let it go"))) return;
                removeAgent(s.paths, floorId, id);
                s.back();
                s.done(`${a.name} left. What it did is kept.`);
              } },
            ]
          : []),
      ];
    },
    { detail: () => detail(id) },
  );
}

// ---------------------------------------------------------------------------
// Skills

function skillDetail(s: Asking, id: string, runs: boolean): Detail {
  const skill = readSkill(s.paths, id);
  if (!skill) return { title: id, facts: `Its folder skills/${id} is gone`, sections: [["What to do", "Put the folder back, or turn the skill off with Enter."]] };
  const who = whoHas(s.paths, id).map((w) => `${w.names.join(", ")} (${w.floor})`);
  return {
    title: skill.title,
    facts: skill.source ? `${SKILL_GROUPS[skill.group]}, by ${skill.source.by}` : `${skill.files.length} file${skill.files.length === 1 ? "" : "s"} in skills/${id}`,
    sections: [
      ...(skill.problem ? [["Cannot be used", skill.problem] as const] : []),
      ["What it gives", skill.what],
      ...(who.length ? [["On for", who.join("; ")] as const] : []),
      ...(skill.programs && !runs ? [["Good to know", "It brings programs, and this agent cannot run any. It can still read the rest."] as const] : []),
      ...(skill.source ? [["From", skill.source.url] as const] : []),
    ],
  };
}

/** All skills there are, each on or off for one agent. Those that suit it best come first. */
function personSkills(s: Asking, floorId: string, id: string): void {
  const now = () => {
    const f = readFloor(s.paths, floorId);
    return { agent: id === "manager" ? null : f.agents[id]!, name: id === "manager" ? "the manager" : f.agents[id]!.name, had: (id === "manager" ? f.manager : f.agents[id]!).skills ?? [] };
  };
  const toggle = (skill: string, title: string) => {
    const { had, name } = now();
    const on = !had.includes(skill);
    changeAgent(s.paths, floorId, id, { skills: on ? [...had, skill] : had.filter((x) => x !== skill) });
    s.done(`${title} is ${on ? "on" : "off"} for ${name}. ${LATER}`);
  };
  const { agent } = now();
  const best = SUITS[id === "manager" ? "manager" : (agent!.like ?? "own")];
  s.enter(
    `Skills for ${now().name}`,
    () => {
      const { had } = now();
      const all = listSkills(s.paths);
      const sorted = [...all.filter((k) => k.group === best), ...all.filter((k) => k.group !== best)];
      const gone = had.filter((x) => !all.some((k) => k.id === x));
      return [
        ...gone.map((x) => ({ id: x, label: x, hint: "on, but its folder is gone", run: () => toggle(x, x) })),
        ...sorted.map((k, i) => ({ id: k.id, label: k.title, gap: i > 0 && k.group !== sorted[i - 1]!.group, hint: had.includes(k.id) ? "on" : k.problem ? "cannot be used" : undefined, run: () => toggle(k.id, k.title) })),
      ];
    },
    { detail: (x) => skillDetail(s, x, runsPrograms(now().agent)) },
  );
}
