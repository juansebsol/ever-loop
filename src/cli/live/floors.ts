import { EFFORT_NOTES, MODEL_NOTES, MODEL_PRICES, modelTitle } from "../../anthropic/pricing.ts";
import type { SessionSpend } from "../../budget/ledger.ts";
import { buildingStatus, changeLimits, closeFloorSafely, readLimits, type FloorStatus } from "../../building.ts";
import { ABILITIES, EFFORT_LEVELS, MODEL_IDS, READY_MADE, type Ability, type AgentSettings, type ReadyMade } from "../../config/schema.ts";
import { runsPrograms } from "../../anthropic/resources.ts";
import { addAgent, addFloor, changeAgent, changeFloor, listFloors, openFloor, readFloor, removeAgent, TEAMS, whoHas, WORK_TEXT, type Floor, type TeamKind } from "../../floors.ts";
import type { Paths } from "../../paths.ts";
import { createSkill, listSkills, readSkill, skillFolder } from "../../skills.ts";
import type { Entry } from "./app.ts";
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
  /** Open a file or folder on this computer. */
  open(path: string): void;
}

const LATER = "Its teams get it in a free update, offered before the next session.";
const CAN: Record<Ability, string> = { web: "search the web", files: "write files", programs: "run programs" };
const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));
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
        { id: "hire", label: "Add an agent", about: "One of the ready-made ones, or one you describe.", run: () => hire(s, id) },
        { id: "rules", label: "What everybody there must know", about: "Such as who your customers are, or how you want to sound.", run: () => houseRules(s, floor) },
        { id: "limits", label: "Most for one session", about: `Limits for a day and a month are for the whole building, under "${PLACES.limits.menu} › ${PLACES.limits.label}".`, gap: true, run: () => floorLimit(s, floor) },
        { id: "rename", label: "Rename it", about: "Its work and notes stay as they are.", run: async () => {
          const name = await s.ask("What should it be called?", { value: floor.name });
          if (name) s.done(`It is called ${changeFloor(s.paths, id, { name }).name} now.`);
        } },
        { id: "close floor", label: "Close this floor", about: f.projects.length ? "Starts nothing any more. Its work and notes are kept, and you can open it again." : "It never had any work, so it is removed.", run: async () => {
          if (!(await s.confirm(`Close ${floor.name}?`, "Yes, close it"))) return;
          const how = closeFloorSafely(s.paths, id, s.sessions());
          s.back();
          s.done(how === "removed" ? `${floor.name} is removed.` : `${floor.name} is closed. You can open it again at any time.`);
        } },
      ];
    },
    { detail: () => floorDetail(now()!) },
  );
}

async function newFloor(s: Asking): Promise<void> {
  const name = await s.ask("What is the new floor called?", { hint: "Such as Marketing, or Client work." });
  if (!name) return;
  const kinds = Object.keys(TEAMS) as TeamKind[];
  const kind = await s.choose("Which team should start there? You can change it at any time.", kinds.map((k) => ({ label: TEAMS[k].title, hint: TEAMS[k].about })));
  if (kind === null) return;
  const f = addFloor(s.paths, name, kinds[kind]!);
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

const READY_JOBS: Record<ReadyMade, string> = {
  researcher: "Reads and finds out what a decision needs",
  designer: "Decides how things look, read and feel",
  developer: "Writes and runs code",
  tester: "Tries out what others made, and finds what is wrong",
};

async function hire(s: Asking, floorId: string): Promise<void> {
  const kind = await s.choose("Who is needed?", [{ label: "Somebody new", hint: "You describe the job" }, ...READY_MADE.map((r) => ({ label: `A ${r}`, hint: READY_JOBS[r] }))]);
  if (kind === null) return;
  const like = kind === 0 ? undefined : READY_MADE[kind - 1];
  const name = await s.ask("What is it called?", { value: like ? like.charAt(0).toUpperCase() + like.slice(1) : "", hint: "Such as Copywriter, or Fact checker." });
  if (!name) return;
  const job = like ? "" : await s.ask(`What does the ${name} do?`, { hint: "What it is good at, what it must watch out for, what it never does. A few sentences are enough.", long: true });
  if (job === null || (!like && !job)) return;
  const can = like ? undefined : await askCan(s);
  if (can === null) return;
  const model = await askModel(s, "claude-sonnet-5-6");
  if (!model) return;
  const effort = await askEffort(s, "medium");
  if (!effort) return;
  const { floor, id } = addAgent(s.paths, floorId, { name, like, job, can, model, effort });
  s.done(`${floor.agents[id]!.name} works on ${floor.name} now. ${LATER}`);
}

function teamMenu(s: Asking, floorId: string): void {
  const floor = () => readFloor(s.paths, floorId);
  const detail = (id: string): Detail => {
    const f = floor();
    const has = (a: { skills?: string[] }) => (a.skills?.length ? [["Skills", a.skills.join(", ")] as const] : []);
    if (id === "manager") return { title: "Manager", facts: thinks(f.manager), sections: [["Job", "Leads the team: plans, gives out the work, checks it and publishes"], ...has(f.manager)] };
    const a = f.agents[id]!;
    return {
      title: `${a.name}${a.count > 1 ? `, up to ${a.count} at once` : ""}`,
      facts: thinks(a),
      sections: [["Job", a.like ? READY_JOBS[a.like] : a.job!], ...(a.like && a.job ? [["Here", a.job] as const] : []), ...(a.like ? [] : [["May", list((a.can ?? []).map((x) => CAN[x])) || "only read and answer"] as const]), ...has(a)],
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
        { id: "skills", label: PLACES.skills.label, about: "Know-how it looks up when a task needs it. You choose from a list.", hint: thinking().skills?.join(", "), run: () => personSkills(s, floorId, id) },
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

/** The entry for a new skill. No skill can have this name. */
const NEW = "new skill";

const ABOUT_SKILLS: Detail = {
  title: "Skills",
  facts: "Know-how that single agents look up when a task needs it",
  sections: [
    ["Rules or skills", "Rules are always in an agent's mind. A skill can be long and bring examples, templates and programs, because it is only opened when it fits."],
    ["Take care", "An agent works by what a skill says and can run its programs, so use only ones you wrote or have read."],
  ],
};

function skillDetail(s: Asking, id: string): Detail {
  const skill = readSkill(s.paths, id);
  if (!skill) return { title: id, facts: `Its folder skills/${id} is gone`, sections: [["What to do", "Put the folder back, or take the skill away from whoever has it."]] };
  const who = whoHas(s.paths, skill.id).map((w) => `${w.names.join(", ")} (${w.floor})`);
  return {
    title: skill.title,
    facts: skill.ready ? "Ready-made by Anthropic" : `Yours, ${skill.files.length} file${skill.files.length === 1 ? "" : "s"} in skills/${skill.id}`,
    sections: [
      ...(skill.problem ? [["Cannot be used", skill.problem] as const] : []),
      ...(skill.about ? [["For", skill.about] as const] : []),
      ["Who has it", who.join("; ") || "Nobody yet"],
      ...(skill.programs ? [["Good to know", "It brings programs, so its agent has to be able to run them."] as const] : []),
    ],
  };
}

/** Give a skill to somebody, or take it away. */
function toggle(s: Asking, floorId: string, id: string, skill: string): void {
  const f = readFloor(s.paths, floorId);
  const a = id === "manager" ? { name: "The manager", ...f.manager } : f.agents[id]!;
  const had = a.skills ?? [];
  const has = !had.includes(skill);
  changeAgent(s.paths, floorId, id, { skills: has ? [...had, skill] : had.filter((x) => x !== skill) });
  const known = readSkill(s.paths, skill);
  const idle = has && known?.programs && !runsPrograms(id === "manager" ? null : f.agents[id]!);
  s.done(`${a.name} ${has ? "has" : "no longer has"} the skill ${known?.title ?? skill}${idle ? ", but cannot run the programs it brings" : ""}. ${LATER}`);
}

/** All skills there are, for one agent. */
function personSkills(s: Asking, floorId: string, id: string): void {
  const had = () => (id === "manager" ? readFloor(s.paths, floorId).manager : readFloor(s.paths, floorId).agents[id])?.skills ?? [];
  s.enter(
    "Which skills should it have?",
    () => {
      const all = listSkills(s.paths);
      const gone = had().filter((x) => !all.some((k) => k.id === x));
      return [
        ...all.map((k) => ({ id: k.id, label: k.title, hint: had().includes(k.id) ? "has it" : k.problem ? "cannot be used" : undefined, run: () => toggle(s, floorId, id, k.id) })),
        ...gone.map((x) => ({ id: x, label: x, hint: "has it, but its folder is gone", run: () => toggle(s, floorId, id, x) })),
        { id: NEW, label: "Write a new one", gap: true, run: () => newSkill(s) },
      ];
    },
    { detail: (x) => (x === NEW ? ABOUT_SKILLS : skillDetail(s, x)) },
  );
}

/** All skills there are, and who has them. */
export function skillsMenu(s: Asking): void {
  s.enter(
    PLACES.skills.label,
    () => [
      ...listSkills(s.paths)
        .sort((a, b) => Number(a.ready) - Number(b.ready))
        .map((k) => {
          const who = whoHas(s.paths, k.id).flatMap((w) => w.names);
          return { id: k.id, label: k.title, hint: k.problem ? "cannot be used" : who.length ? [...new Set(who)].join(", ") : "nobody has it", run: () => skillMenu(s, k.id) };
        }),
      { id: NEW, label: "Write a new one", gap: true, run: () => newSkill(s) },
    ],
    { detail: (id) => (id === NEW ? ABOUT_SKILLS : skillDetail(s, id)) },
  );
}

/** Who has it. */
function skillMenu(s: Asking, id: string): void {
  const { ready, title } = readSkill(s.paths, id)!;
  s.enter(
    title,
    () => [
      ...listFloors(s.paths).flatMap((f) =>
        [["manager", { name: "Manager", ...f.manager }] as const, ...Object.entries(f.agents)].map(([who, a]) => ({
          id: `${f.id} ${who}`,
          label: `${f.name}: ${a.name}`,
          hint: a.skills?.includes(id) ? "has it" : undefined,
          run: () => toggle(s, f.id, who, id),
        })),
      ),
      ...(ready
        ? []
        : [{ id: "open", label: "Open its folder", gap: true, run: () => {
            s.open(skillFolder(s.paths, id));
            s.done(`Opened skills/${id}. Everything in it belongs to the skill, and SKILL.md is what an agent reads first.`);
          } }]),
    ],
    { detail: () => skillDetail(s, id) },
  );
}

async function newSkill(s: Asking): Promise<void> {
  const name = await s.ask("What is the skill called?", { hint: "Such as House style, or Launch checklist." });
  if (!name) return;
  const about = await s.ask("When should an agent use it?", { hint: "Such as: whenever you write or change a text that customers will read. Agents decide by this sentence." });
  if (!about) return;
  const text = await s.ask("What does it say?", { hint: "How it is done, step by step, with examples. Leave it empty to write it in the file.", long: true });
  if (text === null) return;
  const skill = createSkill(s.paths, { name, about, text });
  if (!text) s.open(skillFolder(s.paths, skill.id));
  skillMenu(s, skill.id);
  s.done(`${skill.id} is there. Choose who should have it.`);
}
