import { ArrowRightLeft, BookMarked, Building2, CircleDollarSign, Clapperboard, DoorClosed, FlaskConical, Gamepad2, History, MonitorPlay, PanelsTopLeft, Phone, Plus, SlidersHorizontal, Tags, Trash2, UserRoundPlus, type LucideIcon } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { EFFORT_NOTES, MODEL_NOTES, MODEL_PRICES, modelTitle } from "../../src/anthropic/pricing.ts";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { AGENT_TYPES, agentType, canBecome, changeOfTeam, kindOf, KINDS, outgrown, sameType, type AgentType, type AgentTypeId, type TeamKind } from "../../src/people.ts";
import type { Action } from "../server/actions.ts";
import type { Ability, AgentInfo, BuildingInfo, FloorInfo, OfficeState, Role } from "../server/types.ts";
import { readList } from "./api.ts";
import { Item, Loaded, Menu, Portrait, usd, usdShort, useLoaded } from "./bits.tsx";
import { jobOn } from "./builds.tsx";
import { useOffice } from "./context.ts";
import { useLine } from "./line.ts";
import { keepAsIs, keptAsIs } from "./looks.ts";
import { FloorMenu } from "./FloorMenu.tsx";
import { SkillsField } from "./skills.tsx";
import { Choices, Confirm, dollars, Field, LEAST, SendButton, TextField } from "./forms.tsx";

/** The building: its floors, who works there, what they cost, and what is set on one floor. */

type Hire = Extract<Action, { action: "hire" }>;
type Model = Hire["model"];
type Effort = Hire["effort"];

/** Best first. */
const MODELS = Object.keys(MODEL_NOTES) as Model[];
const EFFORTS = Object.keys(EFFORT_NOTES) as Effort[];

export const ROLE_JOBS: Record<Role, string> = {
  manager: "Plans, gives out the work, decides and publishes",
  researcher: "Reads and finds out what a decision needs",
  designer: "Decides how things look, read and feel",
  developer: "Writes and runs the code",
  tester: "Tries out what was made, and finds what is wrong",
};

const CAN: Record<Ability, string> = { web: "Search the web", files: "Write files", programs: "Run programs" };

const LATER = "A session that is running keeps the team it started with.";

/** Whether money can be spent there right now. */
export function Sign({ floor }: { floor: Pick<FloorInfo, "atWork"> }) {
  const on = floor.atWork.length > 0;
  return (
    <span className="sign" data-on={on}>
      {on ? "Clocked in" : "Clocked out"}
    </span>
  );
}

/** Beside a floor of the building. */
export function Storey({ floor, level, waits }: { floor: FloorInfo; level: number; waits: boolean }) {
  return (
    <>
      <i>{level}</i>
      <span>
        <b>{floor.name}</b>
        <Sign floor={floor} />
        {waits && <em>Waits for you</em>}
      </span>
    </>
  );
}

/** Whether a plan or a video there needs an answer. */
export const waitsOn = (f: FloorInfo, state: OfficeState) => f.waiting.length > 0 || (f.videos && state.channel.waiting > 0);

/** From one floor to another, like in an elevator: the top floor is on top. */
export function Elevator({ floors, at, onFloor }: { floors: FloorInfo[]; at: string; onFloor(floor: string | null): void }) {
  const { state } = useOffice();
  return (
    <div className="elevator" role="navigation" aria-label="Floors">
      <button type="button" className="way" onClick={() => onFloor(null)}>
        <Building2 size={16} strokeWidth={1.8} aria-hidden />
        The building
      </button>
      {floors
        .map((f, i) => (
          <div key={f.id}>
            <button type="button" className="way" aria-pressed={f.id === at} data-lit={f.atWork.length > 0} onClick={() => onFloor(f.id)}>
              <i>{i + 1}</i>
              <span>{f.name}</span>
              {f.atWork.length > 0 && <small>Clocked in</small>}
              {waitsOn(f, state) && !f.atWork.length && <small>Waits for you</small>}
            </button>
            <FloorMenu floor={f} />
          </div>
        ))
        .toReversed()}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The whole building

/** Whether so little is left of a limit that no session fits any more. */
export const reached = (spent: number, limit: number) => limit - spent < LEAST;

/** What was spent of a limit, and what is set aside because it may still be spent. */
function Meter({ when, until, spent, aside, limit }: { when: string; until: string; spent: number; aside: number; limit: number }) {
  const part = (n: number) => `${Math.min(100, (n / Math.max(limit, 0.01)) * 100)}%`;
  const left = Math.max(0, limit - spent - aside);
  const says = reached(spent, limit) ? `Limit reached. Nothing new starts until ${until}.` : left < LEAST ? "The rest is set aside, so nothing new starts" : `${usd(left)} left for new work`;
  return (
    <div className="meter" data-reached={reached(spent, limit)}>
      <p>
        <span>{when}</span>
        <span>
          <b>{usd(spent)}</b> of {usdShort(limit)}
        </span>
      </p>
      <span className="bar" title={`${usd(spent)} spent, ${usd(aside)} set aside, ${usd(left)} left`}>
        <i style={{ width: part(spent) }} />
        {aside > 0 && <i data-aside style={{ width: part(Math.min(aside, Math.max(0, limit - spent))) }} />}
      </span>
      <small>{says}</small>
    </div>
  );
}

/** The two limits of the building, with what is left. */
export const Meters = ({ building: b }: { building: BuildingInfo }) => (
  <>
    <Meter when="Today" until="midnight" spent={b.todayUsd} aside={b.runningUsd + b.scheduledTodayUsd} limit={b.dailyUsd} />
    <Meter when="This month" until="next month" spent={b.monthUsd} aside={b.runningUsd + b.scheduledMonthUsd} limit={b.monthlyUsd} />
    <Aside building={b} />
  </>
);

function Aside({ building: b }: { building: BuildingInfo }) {
  const aside = [b.runningUsd > 0 && `${usd(b.runningUsd)} for sessions at work`, b.scheduledMonthUsd > 0 && `${usd(b.scheduledMonthUsd)} for automatic ones this month`].filter(Boolean);
  return aside.length ? (
    <p className="aside">
      <i data-aside />
      Set aside: {aside.join(", ")}
    </p>
  ) : null;
}

export function BuildingSide({ building: b, header, reminder, on }: { building: BuildingInfo; header: ReactNode; reminder: ReactNode; on: string | undefined }) {
  const { state, visit, open: show, act, busy } = useOffice();
  const open = b.floors.filter((f) => !f.closed);
  const closed = b.floors.filter((f) => f.closed);
  const lit = open.filter((f) => f.atWork.length);
  const most = Math.max(0.01, ...open.map((f) => f.monthUsd));
  return (
    <>
      <header>
        <div>
          <h1>The building</h1>
          <p>{lit.length ? `${lit.length} of ${open.length} floors clocked in` : "Everybody is clocked out"}</p>
        </div>
        {header}
      </header>
      {reminder}
      <div className="scrolls">
        <button type="button" className="meters" aria-label={`${MENUS.spending}: today ${usd(b.todayUsd)} of ${usd(b.dailyUsd)}, this month ${usd(b.monthUsd)} of ${usd(b.monthlyUsd)}`} onClick={() => show({ at: "spending" })}>
          <Meters building={b} />
          <span className="link">Change the limits</span>
        </button>
        <ul className="floors" aria-label="Floors, and what they cost this month">
          {open
            .map((f, i) => (
              <li key={f.id}>
                <button type="button" onClick={() => visit(f.id)}>
                  <i>{i + 1}</i>
                  <span>
                    <b>{f.name}</b>
                    <span>{usd(f.monthUsd)}</span>
                    <span className="bar">{f.monthUsd > 0 && <i style={{ width: `${Math.max(2, (f.monthUsd / most) * 100)}%` }} />}</span>
                    <Sign floor={f} />
                    {waitsOn(f, state) && <em>Waits for you</em>}
                    {f.atWork.map((s) => (
                      <small key={s.id}>{s.title}</small>
                    ))}
                  </span>
                </button>
              </li>
            ))
            .toReversed()}
          {closed.map((f) => (
            <li key={f.id} className="shut">
              <span>
                <b>{f.name}</b> is closed
              </span>
              <button type="button" disabled={busy} onClick={() => void act({ action: "open-floor", floor: f.id }, "stay")}>
                Open it again
              </button>
            </li>
          ))}
        </ul>
      </div>
      <nav aria-label="Menu">
        <Item icon={Plus} label={PLACES.floor.label} on={on === "add-floor"} onClick={() => show({ at: "add-floor" })} />
        <Item icon={Tags} label={PLACES.models.label} on={on === "models"} onClick={() => show({ at: "models" })} />
        <Item icon={SlidersHorizontal} label={MENUS.settings} on={on === "settings" || on === "spending"} onClick={() => show({ at: "settings" })} />
      </nav>
    </>
  );
}

const aboutTeam = (t: { about: string; agents: string[] }) => `${t.about}${t.agents.length ? `. With ${t.agents.join(", ")}` : ""}`;

export const FIRST_FLOOR = "Choose your first floor";
export const TEAM_ICONS: Record<TeamKind, LucideIcon> = { software: PanelsTopLeft, games: Gamepad2, research: FlaskConical, production: Clapperboard, custom: UserRoundPlus };

/** One click furnishes the first floor, and the owner is there. Resolves to false when it failed. */
export function useFirstFloor() {
  const { stage, act, visit } = useOffice();
  return async (kind: TeamKind, title: string): Promise<boolean> => {
    const before = new Set(stage.storeys.map((f) => f.id));
    if (!(await act({ action: "add-floor", name: kind === "custom" ? "First floor" : title, kind }))) return false;
    visit((stage.storeys.find((f) => !before.has(f.id)) ?? stage.storeys[0]!).id);
    return true;
  };
}

/** A new building has a manager and nothing else. The guide asks the same, and this is for those who closed it. */
function FirstFloor() {
  const { open, go } = useOffice();
  const teams = useLoaded(() => readList("teams"), "teams");
  const add = useFirstFloor();
  const begin = async (kind: TeamKind, title: string) => {
    if (!(await add(kind, title)) || kind !== "custom") return;
    // After each one, the owner is back at the team and can add the next.
    open({ at: "team" });
    go({ at: "hire" });
  };
  return (
    <>
      <p>Your manager is here already. Who should work with them? You can change everything later.</p>
      <Loaded from={teams}>{(list) => <Menu entries={list.map((t) => ({ label: t.title, about: aboutTeam(t), icon: TEAM_ICONS[t.kind], onChoose: () => void begin(t.kind, t.title) }))} />}</Loaded>
      <Menu entries={[{ label: "Bring back a backup", about: "If you used EverLoop before", icon: History, onChoose: () => go({ at: "restore" }) }]} />
    </>
  );
}

export function AddFloor({ team }: { team?: TeamKind }) {
  return useOffice().state.building?.fresh ? <FirstFloor /> : <OneMore team={team} />;
}

function OneMore({ team }: { team?: TeamKind }) {
  const { stage, act, visit } = useOffice();
  const teams = useLoaded(() => readList("teams"), "teams");
  const [name, setName] = useState<string | null>(null);
  const [chosen, setKind] = useState(team);
  return (
    <Loaded from={teams}>
      {(list) => {
        const kind = list.find((t) => t.kind === chosen) ?? list[0]!;
        // Until somebody types one, the name goes with the team.
        const called = name ?? (kind.agents.length ? kind.title : "");
        const missing = called.trim().length < 2 ? "Give it a name first" : null;
        return (
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (missing) return;
              const before = new Set(stage.storeys.map((f) => f.id));
              void act({ action: "add-floor", name: called, kind: kind.kind }).then((ok) => {
                const added = ok && stage.storeys.find((f) => !before.has(f.id));
                if (added) visit(added.id);
              });
            }}
          >
            <Choices label="Which team should start there?" value={kind.kind} onChange={setKind} options={list.map((t) => ({ value: t.kind, label: t.title, about: aboutTeam(t) }))} />
            <TextField label="What is the new floor called?" value={called} onChange={setName} />
            <p>You can add, change and remove agents at any time. A floor costs nothing until its team works.</p>
            <SendButton label="Add the floor" missing={missing} />
          </form>
        );
      }}
    </Loaded>
  );
}

const amount = (text: string) => dollars(text, 100_000);

function Dollars({ label, hint, value, placeholder, onChange }: { label: string; hint?: string; value: string; placeholder?: string; onChange(value: string): void }) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) => (
        <span className="dollars">
          <input id={id} aria-describedby={hintId} inputMode="decimal" autoComplete="off" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        </span>
      )}
    </Field>
  );
}

/** Days and months belong to the building. A floor only says how much one of its sessions may have. */
export function FloorLimit({ floor }: { floor: FloorInfo }) {
  const { state, act, go } = useOffice();
  const b = state.building!;
  const [typed, setTyped] = useState(String(floor.sessionUsd ?? ""));
  const session = typed.trim() ? amount(typed) : null;
  const missing =
    typed.trim() && session === null ? `Enter an amount of at least ${usd(LEAST)}`
    : (session ?? 0) > 100 ? "One session can have up to $100"
    : (session ?? 0) > b.dailyUsd ? `The whole building has ${usdShort(b.dailyUsd)} a day`
    : session === floor.sessionUsd ? "Nothing changed yet"
    : null;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) void act({ action: "change-floor", floor: floor.id, sessionUsd: session }, "back");
      }}
    >
      <Dollars label={`The most one session on ${floor.name} may have`} hint={`You choose the amount each time you start something, up to this. Empty means ${usdShort(b.sessionUsd)}, as in the whole building.`} placeholder={String(b.sessionUsd)} value={typed} onChange={setTyped} />
      <SendButton label="Save" missing={missing} />
      <p>
        The daily limit of {usdShort(b.dailyUsd)} and the monthly limit of {usdShort(b.monthlyUsd)} are for the whole building.{" "}
        <button type="button" className="link" onClick={() => go({ at: "spending" })}>
          Change them
        </button>
      </p>
    </form>
  );
}

const Price = ({ model }: { model: string }) => {
  const p = MODEL_PRICES[model]!;
  return (
    <>
      <span className="price">{usdShort(p.inputPerMTok)}</span>
      <span className="price">{usdShort(p.outputPerMTok)}</span>
    </>
  );
};

const PriceHead = () => (
  <div className="price-head">
    <span>For a million tokens</span>
    <span>Read</span>
    <span>Written</span>
  </div>
);

/** All models with their prices, and who uses them. */
export function Models() {
  const { state } = useOffice();
  const floors = state.building?.floors.filter((f) => !f.closed) ?? [];
  return (
    <>
      <p>A million tokens is about 750,000 words. Thinking counts as written. You choose the model of each agent on its floor.</p>
      <div className="models">
        <PriceHead />
        {MODELS.map((id) => {
          const users = floors.flatMap((f) => {
            const names = f.agents.filter((a) => a.model === id).map((a) => a.name);
            return names.length ? [{ floor: f.name, names: names.join(", ") }] : [];
          });
          return (
            <div key={id}>
              <span>
                <b>{modelTitle(id)}</b>
                <small>{MODEL_NOTES[id]}</small>
                {users.map((u) => (
                  <small className="users" key={u.floor}>
                    <b>{u.floor}</b> {u.names}
                  </small>
                ))}
              </span>
              <Price model={id} />
            </div>
          );
        })}
      </div>
      <p>What an agent has read before costs a tenth or less when it comes back to it. A session also costs $0.08 for every hour of work, and a web search 1 cent.</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// The people of a floor

/** "Opus 5.6, medium thinking" */
export const thinks = (a: Pick<AgentInfo, "model" | "effort">) => `${modelTitle(a.model)}, ${EFFORT_NOTES[a.effort]!.title.toLowerCase()} thinking`;
export const priceOf = (model: string) => `${usdShort(MODEL_PRICES[model]!.inputPerMTok)} read, ${usdShort(MODEL_PRICES[model]!.outputPerMTok)} written`;

const SOUND = { elevenlabs: "ElevenLabs", free: "Free voices" };

/** Who works on a floor, and the few things that are set only there. */
export function FloorTeam({ floor }: { floor: FloorInfo }) {
  const { state, go } = useOffice();
  const line = useLine();
  useEffect(() => void line.readVoices(floor.id).catch(() => {}), [floor.id]);
  const voices = line.voices.get(floor.id);
  return (
    <>
      {floor.work !== "research" && <p className="ready">Ready. This team does every {jobOn(floor).one} on this floor, and what you change here counts from the next one on.</p>}
      <Outgrown floor={floor} />
      <PriceHead />
      <ul className="crew">
        {floor.agents.map((a) => (
          <li key={a.agent}>
            <button type="button" onClick={() => go({ at: "agent", agent: a.agent })}>
              <Portrait name={a.name} kind={a} />
              <span>
                <b>
                  {a.name}
                  {a.count > 1 && ` × ${a.count}`}
                </b>
                <small>
                  {thinks(a)}
                  {a.skills.length > 0 && `, ${a.skills.length} skill${a.skills.length === 1 ? "" : "s"}`}
                </small>
              </span>
              <Price model={a.model} />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="primary wide" onClick={() => go({ at: "hire" })}>
        Add an agent
      </button>
      <Menu
        entries={[
          mayChange(floor) && { label: "Change this floor", hint: KINDS[kindOf(teamOn(floor))].title, icon: ArrowRightLeft, onChoose: () => go({ at: "change-floor" }) },
          { label: "House rules", icon: BookMarked, onChoose: () => go({ at: "house-rules" }) },
          { label: "Most for one session", hint: state.building && usdShort(floor.sessionUsd ?? state.building.sessionUsd), icon: CircleDollarSign, onChoose: () => go({ at: "floor-limit" }) },
          { label: "Voices for calls", hint: voices && (voices.engine ? SOUND[voices.engine] : "Off"), icon: Phone, onChoose: () => go({ at: "voices" }) },
          (floor.work === "anything" || floor.handsIn) && { label: "Videos for YouTube", hint: state.channel.connected ? (floor.handsIn ? "On" : "Off") : "Not connected", icon: MonitorPlay, onChoose: () => go({ at: state.channel.connected ? "floor-videos" : "channel" }) },
        ]}
      />
      <Menu entries={[!state.building?.fresh && { label: closeTitle(floor), icon: floor.used ? DoorClosed : Trash2, onChoose: () => go({ at: "close-floor" }) }]} />
    </>
  );
}

function ModelField({ value, onChange }: { value: Model; onChange(model: Model): void }) {
  const name = useId();
  return (
    <fieldset className="models">
      <legend>Which model?</legend>
      <PriceHead />
      {MODELS.map((id) => (
        <label key={id} data-checked={id === value}>
          <input type="radio" name={name} checked={id === value} onChange={() => onChange(id)} />
          <span>
            <b>{modelTitle(id)}</b>
            <small>{MODEL_NOTES[id]}</small>
          </span>
          <Price model={id} />
        </label>
      ))}
    </fieldset>
  );
}

function Pills<T extends string | number>({ label, value, options, about, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; about?: string; onChange(value: T): void }) {
  const name = useId();
  return (
    <fieldset className="amounts">
      <legend>{label}</legend>
      <div>
        {options.map((o) => (
          <label key={o.value} data-checked={o.value === value}>
            <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
      {about && <p>{about}</p>}
    </fieldset>
  );
}

const EffortField = ({ value, onChange }: { value: Effort; onChange(effort: Effort): void }) => (
  <Pills label="How much should it think?" value={value} options={EFFORTS.map((e) => ({ value: e, label: EFFORT_NOTES[e]!.title }))} about={EFFORT_NOTES[value]!.about} onChange={onChange} />
);

const CountField = ({ value, onChange }: { value: number; onChange(count: number): void }) => (
  <Pills label="How many may work at once?" value={value} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))} about="They share the budget, so more of them spend it faster." onChange={onChange} />
);

function CanField({ value, onChange }: { value: Ability[]; onChange(can: Ability[]): void }) {
  return (
    <fieldset className="checks">
      <legend>What may it do?</legend>
      <p>It can always read what the others made. Nobody here has a login to post, send or buy anything.</p>
      {(Object.keys(CAN) as Ability[]).map((a) => (
        <label key={a}>
          <input type="checkbox" checked={value.includes(a)} onChange={(e) => onChange(e.target.checked ? [...value, a] : value.filter((x) => x !== a))} />
          {CAN[a]}
        </label>
      ))}
    </fieldset>
  );
}

const JOB_HINT = "What it is good at, what it must watch out for, what it never does. A few sentences are enough.";

/** Somebody new: one of the types, which come with everything, or one the owner describes. */
export function HireAgent({ floor, as }: { floor: FloorInfo; as?: AgentTypeId }) {
  const [kind, setKind] = useState<AgentTypeId | "custom">(as ?? AGENT_TYPES[0]!.id);
  const type = AGENT_TYPES.find((t) => t.id === kind);
  return (
    <>
      {!as && (
        <div className="form">
          <Choices
            label={`Who is needed on ${floor.name}?`}
            value={kind}
            onChange={setKind}
            options={[...AGENT_TYPES.map((t) => ({ value: t.id, label: t.name, about: t.about })), { value: "custom", label: "Custom", about: "You describe the job" }]}
          />
        </div>
      )}
      {type ? <HireType key={type.id} floor={floor} type={type} /> : <HireOwn floor={floor} />}
    </>
  );
}

function HireType({ floor, type }: { floor: FloorInfo; type: AgentType }) {
  const { act } = useOffice();
  const here = sameType(type, floor.agents);
  const [model, setModel] = useState<Model>(type.model);
  const [effort, setEffort] = useState<Effort>(type.effort);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        void act({ action: "hire-type", floor: floor.id, type: type.id, ...(here ? {} : { model, effort }) }, "back");
      }}
    >
      {here ? (
        <p>
          {here.count > 1 ? `${here.count} of them are` : "One is"} here already. One more works beside {here.count > 1 ? "them" : "it"}, with the same settings.
        </p>
      ) : (
        <>
          {type.job && <p>{type.job}</p>}
          <ModelField value={model} onChange={setModel} />
          <EffortField value={effort} onChange={setEffort} />
          <p>Its job and its skills can be changed on its page.</p>
        </>
      )}
      {floor.atWork.length > 0 && <p>{LATER}</p>}
      <SendButton label={here ? `Add one more ${type.name}` : `Add the ${type.name}`} missing={null} />
    </form>
  );
}

function HireOwn({ floor }: { floor: FloorInfo }) {
  const { act } = useOffice();
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const [can, setCan] = useState<Ability[]>(["web", "files"]);
  const [model, setModel] = useState<Model>("claude-sonnet-5-6");
  const [effort, setEffort] = useState<Effort>("medium");
  const [count, setCount] = useState(1);
  const [skills, setSkills] = useState<string[]>([]);
  const missing = !name.trim() ? "Give it a name first" : job.trim().length < 10 ? "Describe its job first" : null;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) void act({ action: "hire", floor: floor.id, name, job, can, model, effort, count, skills }, "back");
      }}
    >
      <TextField label="Its name" value={name} onChange={setName} />
      <TextField label="What does it do?" hint={JOB_HINT} long={5} value={job} onChange={setJob} />
      <CanField value={can} onChange={setCan} />
      <SkillsField value={skills} onChange={setSkills} role={null} can={can} />
      <ModelField value={model} onChange={setModel} />
      <EffortField value={effort} onChange={setEffort} />
      <CountField value={count} onChange={setCount} />
      {floor.atWork.length > 0 && <p>{LATER}</p>}
      <SendButton label={name.trim() ? `Add the ${name.trim()}` : "Add the agent"} missing={missing} />
    </form>
  );
}

/** Everything about somebody who works here. */
export function AgentSettings({ floor, agent }: { floor: FloorInfo; agent: string }) {
  const found = floor.agents.find((a) => a.agent === agent);
  if (!found) return <p>Nobody with this job works on {floor.name} any more.</p>;
  return <ChangeAgent floor={floor} agent={found} />;
}

function ChangeAgent({ floor, agent: a }: { floor: FloorInfo; agent: AgentInfo }) {
  const { act } = useOffice();
  const [name, setName] = useState(a.name);
  const [job, setJob] = useState(a.job ?? "");
  const [can, setCan] = useState(a.can);
  const [model, setModel] = useState(a.model as Model);
  const [effort, setEffort] = useState(a.effort as Effort);
  const [count, setCount] = useState(a.count);
  const [skills, setSkills] = useState(a.skills);
  const [leaving, setLeaving] = useState(false);
  const boss = a.role === "manager";
  const changes = {
    ...(name.trim() !== a.name && { name }),
    ...(job.trim() !== (a.job ?? "") && { job }),
    ...([...can].sort().join() !== [...a.can].sort().join() && { can }),
    ...(model !== a.model && { model }),
    ...(effort !== a.effort && { effort }),
    ...(count !== a.count && { count }),
    ...([...skills].sort().join() !== [...a.skills].sort().join() && { skills }),
  };
  const missing = !name.trim() ? "Give it a name first" : !a.role && job.trim().length < 10 ? "Describe its job first" : Object.keys(changes).length ? null : "Nothing changed yet";
  if (leaving) {
    return <Confirm question={`Take ${a.name} off ${floor.name}? What it did is kept.`} yes="Yes, let it go" danger onNo={() => setLeaving(false)} onYes={() => void act({ action: "dismiss", floor: floor.id, agent: a.agent })} />;
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) void act({ action: "change-agent", floor: floor.id, agent: a.agent, ...changes }, "back");
      }}
    >
      <div className="person">
        <Portrait name={a.name} kind={a} size={64} />
        <p>{a.role ? ROLE_JOBS[a.role] : `Works on ${floor.name}, by the job you described below`}</p>
      </div>
      <ModelField value={model} onChange={setModel} />
      <EffortField value={effort} onChange={setEffort} />
      {!boss && (
        <>
          <CountField value={count} onChange={setCount} />
          <TextField label={a.role ? "Anything special about its job here?" : "What does it do?"} hint={a.role ? `On top of what every ${a.role} does.` : JOB_HINT} long={a.role ? 3 : 6} value={job} onChange={setJob} />
          {!a.role && <CanField value={can} onChange={setCan} />}
          <TextField label="Its name" value={name} onChange={setName} />
        </>
      )}
      <SkillsField value={skills} onChange={setSkills} role={a.role} can={can} />
      {floor.atWork.length > 0 && <p>{LATER}</p>}
      <SendButton label="Save" missing={missing} />
      {!boss && (
        <button type="button" onClick={() => setLeaving(true)}>
          Let it go
        </button>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// The floor itself

export function HouseRules({ floor }: { floor: FloorInfo }) {
  const { act } = useOffice();
  const [name, setName] = useState(floor.name);
  const [text, setText] = useState(floor.houseRules);
  const changes = { ...(name.trim() !== floor.name && { name }), ...(text.trim() !== floor.houseRules.trim() && { houseRules: text }) };
  const missing = name.trim().length < 2 ? "Give it a name first" : Object.keys(changes).length ? null : "Nothing changed yet";
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), void (missing || act({ action: "change-floor", floor: floor.id, ...changes }, "back")))}>
      <TextField label="What is this floor called?" value={name} onChange={setName} />
      <TextField label="What does everybody here have to know?" hint="Such as who your customers are, what you sell and how you want to sound. Nothing secret: the team can open websites." long={9} value={text} onChange={setText} />
      <SendButton label="Save" missing={missing} />
    </form>
  );
}

/** The same as in the floor's file, so that the same rules can be asked about it. */
const teamOn = (f: FloorInfo) => ({ work: f.work, agents: Object.fromEntries(f.agents.flatMap(({ agent, role, name, can }) => (role === "manager" ? [] : [[agent, { name, like: role ?? undefined, can }]]))) });

/** Research works with topics, so it stays what it is. */
export const mayChange = (floor: FloorInfo): boolean => floor.work !== "research";

const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

/** For whoever hired and let go people one by one, until the floor has another kind of team than before. */
function Outgrown({ floor }: { floor: FloorInfo }) {
  const { act, busy } = useOffice();
  const [kept, setKept] = useState(() => keptAsIs().includes(floor.id));
  const to = outgrown(teamOn(floor));
  if (!to || kept || floor.atWork.length) return null;
  const { title } = KINDS[to];
  return (
    <div className="offer">
      <p>
        <b>This is a team for {{ software: "websites", games: "games", production: "videos" }[to]} now</b>
        Make {floor.name} a {title} floor, and you give {{ software: "builds and can open previews", games: "builds and can play them", production: "jobs instead of builds" }[to]}. Everybody stays.
      </p>
      <div>
        <button type="button" className="primary" disabled={busy} onClick={() => void act({ action: "change-kind", floor: floor.id, kind: to, asIs: true }, "stay", { action: "undo-kind", floor: floor.id })}>
          Make it a {title} floor
        </button>
        <button type="button" onClick={() => (keepAsIs(floor.id, true), setKept(true))}>
          Not now
        </button>
      </div>
    </div>
  );
}

/** What a floor is for. Its team changes with it, and the owner sees first who leaves and who joins. */
export function ChangeFloor({ floor }: { floor: FloorInfo }) {
  const { act, state } = useOffice();
  const team = teamOn(floor);
  const now = kindOf(team);
  const [to, setTo] = useState<TeamKind>(now);
  const [keep, setKeep] = useState<string[]>([]);
  if (!mayChange(floor)) return <p>Research works with topics and experiments, so it has a floor of its own.</p>;
  if (floor.atWork.length) return <AtWork floor={floor} then="the floor can be changed" />;
  const { leave, join } = changeOfTeam(team, to);
  const going = floor.agents.filter((a) => leave.includes(a.agent) && !keep.includes(a.agent));
  const staying = floor.agents.filter((a) => !going.includes(a));
  const kinds = canBecome(team);
  const gives = { software: floor.work === "software" ? "You can open a preview of every website." : "You give builds instead of jobs, and you can open a preview of the website.", games: floor.work === "software" ? "You play every game in your browser." : "You give builds instead of jobs, and you play them in your browser.", custom: "You give jobs instead of builds, for whatever this team can do." };
  const posts = state.channel.connected && !state.channel.unasked;
  const videos = `${floor.work === "software" ? `You give jobs instead of builds${posts ? ", and finished" : "."}` : posts ? "Finished" : ""}${posts ? " videos wait for your yes in Posts." : ""}`;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (to === now || to === "research") return;
        // A team for websites that gets jobs is what the owner wants here, so the page about the team does not ask.
        keepAsIs(floor.id, to === "custom");
        void act({ action: "change-kind", floor: floor.id, kind: to, keep }, "back", { action: "undo-kind", floor: floor.id });
      }}
    >
      <Choices
        label={`What should ${floor.name} be for?`}
        value={to}
        onChange={(kind) => (setTo(kind), setKeep([]))}
        options={(["software", "games", "production", "custom"] as const)
          .filter((k) => k === now || kinds.includes(k))
          .map((k) => ({ value: k, label: KINDS[k].title, about: k === "custom" ? "Everybody stays. You add and remove people yourself" : KINDS[k].about, tag: k === now ? "Now" : undefined }))}
      />
      {to === now ? (
        <p>Research works with topics and experiments, so it has a floor of its own.</p>
      ) : (
        <>
          {going.length > 0 && (
            <section className="cluster">
              <h3>Leaving</h3>
              <ul>
                {going.map((a) => (
                  <li key={a.agent}>
                    <Portrait name={a.name} kind={a} size={32} />
                    <b>{a.name}</b>
                    <button type="button" aria-label={`Keep the ${a.name}`} onClick={() => setKeep([...keep, a.agent])}>
                      Keep
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Cluster title="Joining" people={join.map(agentType).map((t) => ({ name: t.name, role: t.like ?? null, color: t.like ? null : t.color! }))} />
          <Cluster title="Staying" people={staying} />
          <p>{[to === "production" ? videos : gives[to as keyof typeof gives], "What was made here before stays."].filter(Boolean).join(" ")}</p>
          <SendButton label={`Change to ${KINDS[to].title}`} missing={null} />
        </>
      )}
    </form>
  );
}

function Cluster({ title, people }: { title: string; people: Array<Pick<AgentInfo, "name" | "role" | "color">> }) {
  if (!people.length) return null;
  return (
    <section className="cluster">
      <h3>{title}</h3>
      <div>
        <span className="faces">
          {people.map((a, i) => (
            <Portrait key={i} name={a.name} kind={a} size={32} />
          ))}
        </span>
        <p>{and(people.map((a) => a.name))}</p>
      </div>
    </section>
  );
}

/** Whether what a floor makes is meant for the channel. */
export function FloorVideos({ floor }: { floor: FloorInfo }) {
  const { act, state } = useOffice();
  const [on, setOn] = useState(floor.handsIn);
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), void (on !== floor.handsIn && act({ action: "floor-videos", floor: floor.id, on }, "back")))}>
      <Choices
        label="Does this floor make videos for your channel?"
        value={on ? "yes" : "no"}
        onChange={(v) => setOn(v === "yes")}
        options={[
          { value: "yes", label: "Yes", about: state.channel.unasked ? "Finished videos go out at your usual time, because you chose that nobody asks" : "Finished videos wait in Posts, and nothing goes out without your yes" },
          { value: "no", label: "No", about: "Videos stay with the results of their job" },
        ]}
      />
      <SendButton label="Save" missing={on === floor.handsIn ? "Nothing changed yet" : null} />
    </form>
  );
}

/** Nothing about a floor changes below the feet of a team at work. */
function AtWork({ floor, then, onDone }: { floor: FloorInfo; then: string; onDone?(): void }) {
  const { floor: here, open, visit } = useOffice();
  const there = floor.id === here?.id;
  return (
    <div className="confirm">
      <p>The team is at work</p>
      <small>
        Wrap up or stop {floor.atWork.length > 1 ? "its sessions" : "its session"} first, then {then}.
      </small>
      <button type="button" className="wide" onClick={() => (onDone?.(), there ? open({ at: "session" }) : visit(floor.id))}>
        {there ? MENUS.session : `Go to ${floor.name}`}
      </button>
    </div>
  );
}

/** One that never had work is gone afterwards. */
export const closeTitle = (floor: FloorInfo) => `${floor.used ? "Close this floor" : "Remove this floor and its team"}`;

/** `onDone`: also when the owner changed their mind. Without it, this is a page of the panel. */
export function CloseFloor({ floor, onDone }: { floor: FloorInfo; onDone?(): void }) {
  const { stage, floor: here, act, back, open, visit } = useOffice();
  if (floor.atWork.length) return <AtWork floor={floor} then="the floor can be closed" onDone={onDone} />;
  if (stage.storeys.length === 1) {
    return (
      <div className="confirm">
        <p>This is your only floor</p>
        <small>A building needs one. Add another floor first, then this one can go.</small>
        <button type="button" className="wide" onClick={() => (onDone?.(), open({ at: "add-floor" }))}>
          {PLACES.floor.label}
        </button>
      </div>
    );
  }
  const people = floor.agents.reduce((n, a) => n + a.count, 0);
  return (
    <Confirm
      question={`${floor.used ? "Close" : "Remove"} ${floor.name}?`}
      about={floor.used ? "Its team stops working here. Everything it made is kept, and you can open it again." : `${people > 1 ? `Its ${people} people leave` : "Its manager leaves"} with it. Nobody has worked here yet, so nothing is lost.`}
      yes={floor.used ? "Yes, close it" : "Yes, remove it"}
      no="No"
      danger={!floor.used}
      onNo={onDone ?? back}
      onYes={() => {
        onDone?.();
        void act({ action: "close-floor", floor: floor.id }, onDone ? "stay" : "close", { action: "undo-close", floor: floor.id }).then((ok) => ok && floor.id === here?.id && visit(null));
      }}
    />
  );
}
