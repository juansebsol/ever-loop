import { Building2, DollarSign, Plus, SlidersHorizontal, Tags } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { EFFORT_NOTES, MODEL_NOTES, MODEL_PRICES, modelTitle } from "../../src/anthropic/pricing.ts";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import type { Action } from "../server/actions.ts";
import type { Ability, AgentInfo, BuildingInfo, FloorInfo, Role, Work } from "../server/types.ts";
import { BOARDS, DESIGNS, STYLES } from "../world/designs.ts";
import { readList } from "./api.ts";
import { Item, Loaded, Menu, Portrait, usd, usdShort, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { SkillsField } from "./skills.tsx";
import { Amounts, Choices, Confirm, dollars, Field, LEAST, SendButton, TextField, useAmount } from "./forms.tsx";

/** The building: its floors, who works there, what they cost, and all their settings. */

type Hire = Extract<Action, { action: "hire" }>;
type Model = Hire["model"];
type Effort = Hire["effort"];
type ReadyMade = NonNullable<Hire["like"]>;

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

export const WORK_TEXT: Record<Work, string> = {
  software: "Websites, apps and tools",
  research: "Research topics, and new ideas",
  anything: "Any job you describe",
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
export function Storey({ floor, level }: { floor: FloorInfo; level: number }) {
  return (
    <>
      <i>{level}</i>
      <span>
        <b>{floor.name}</b>
        <Sign floor={floor} />
        {floor.waiting.length > 0 && <em>Waits for you</em>}
      </span>
    </>
  );
}

/** From one floor to another, like in an elevator: the top floor is on top. */
export function Elevator({ floors, at, onFloor }: { floors: FloorInfo[]; at: string; onFloor(floor: string | null): void }) {
  return (
    <div className="elevator" role="navigation" aria-label="Floors">
      <button type="button" onClick={() => onFloor(null)}>
        <Building2 size={16} strokeWidth={1.8} aria-hidden />
        The building
      </button>
      {floors
        .map((f, i) => (
          <button type="button" key={f.id} aria-pressed={f.id === at} data-lit={f.atWork.length > 0} onClick={() => onFloor(f.id)}>
            <i>{i + 1}</i>
            <span>{f.name}</span>
            {f.atWork.length > 0 && <small>Clocked in</small>}
            {f.waiting.length > 0 && !f.atWork.length && <small>Waits for you</small>}
          </button>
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

export function BuildingSide({ building: b, header, on }: { building: BuildingInfo; header: ReactNode; on: string | undefined }) {
  const { visit, open: show, act, busy } = useOffice();
  const open = b.floors.filter((f) => !f.closed);
  const closed = b.floors.filter((f) => f.closed);
  const lit = open.filter((f) => f.atWork.length);
  const most = Math.max(0.01, ...open.map((f) => f.monthUsd));
  const aside = [b.runningUsd > 0 && `${usd(b.runningUsd)} for sessions at work`, b.scheduledMonthUsd > 0 && `${usd(b.scheduledMonthUsd)} for automatic ones this month`].filter(Boolean);
  return (
    <>
      <header>
        <div>
          <h1>The building</h1>
          <p>{lit.length ? `${lit.length} of ${open.length} floors clocked in` : "Everybody is clocked out"}</p>
        </div>
        {header}
      </header>
      <div className="scrolls">
        <button type="button" className="meters" aria-label={`${PLACES.limits.label}: today ${usd(b.todayUsd)} of ${usd(b.dailyUsd)}, this month ${usd(b.monthUsd)} of ${usd(b.monthlyUsd)}`} onClick={() => show({ at: "limits" })}>
          <Meter when="Today" until="midnight" spent={b.todayUsd} aside={b.runningUsd + b.scheduledTodayUsd} limit={b.dailyUsd} />
          <Meter when="This month" until="next month" spent={b.monthUsd} aside={b.runningUsd + b.scheduledMonthUsd} limit={b.monthlyUsd} />
          {aside.length > 0 && (
            <p className="aside">
              <i data-aside />
              Set aside: {aside.join(", ")}
            </p>
          )}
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
                    {f.waiting.length > 0 && <em>Waits for you</em>}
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
        <Item icon={DollarSign} label={PLACES.costs.label} on={on === "costs"} onClick={() => show({ at: "costs" })} />
        <Item icon={SlidersHorizontal} label={MENUS.team} on={on === "team"} onClick={() => show({ at: "team" })} />
      </nav>
    </>
  );
}

/** Looks to choose from, each with its picture. A click changes it at once, and it is seen beside the choice. */
function Looks<T extends string>({ all, pictures, chosen, onChoose, children }: { all: Record<T, { name: string; about: string }>; pictures: string; chosen: T; onChoose(to: T): void; children: string }) {
  const name = useId();
  const [wanted, setWanted] = useState(chosen);
  // To build another look takes a moment, so what was clicked is marked first.
  useEffect(() => {
    if (wanted === chosen) return;
    const t = setTimeout(() => onChoose(wanted), 40);
    return () => clearTimeout(t);
  }, [wanted]);
  return (
    <fieldset className="designs">
      <legend>{children}</legend>
      {(Object.keys(all) as T[]).map((id) => (
        <label key={id} data-checked={id === wanted}>
          <input type="radio" name={name} checked={id === wanted} onChange={() => setWanted(id)} />
          <img src={`/${pictures}/${id}.jpg`} alt="" width={464} height={408} />
          <b>{all[id].name}</b>
          <small>{all[id].about}</small>
        </label>
      ))}
    </fieldset>
  );
}

export function BuildingDesign() {
  const { design, redesign } = useOffice();
  return (
    <Looks all={DESIGNS} pictures="buildings" chosen={design} onChoose={redesign}>
      All floors and teams stay as they are.
    </Looks>
  );
}

export function TeamStyle() {
  const { style, restyle } = useOffice();
  return (
    <Looks all={STYLES} pictures="people" chosen={style} onChoose={restyle}>
      For everybody in the building. Their names, colors and work stay as they are.
    </Looks>
  );
}

export function BoardChoice() {
  const { board, rehang } = useOffice();
  return (
    <Looks all={BOARDS} pictures="boards" chosen={board} onChoose={rehang}>
      It shows what the manager told everybody last, on every floor.
    </Looks>
  );
}

/** The floors as a list, for the menus. */
export function Floors() {
  const { state, visit, go } = useOffice();
  return (
    <Menu
      entries={[
        ...(state.building?.floors.filter((f) => !f.closed) ?? []).map((f) => ({ label: f.name, hint: f.atWork.length ? "Clocked in" : "Clocked out", about: WORK_TEXT[f.work], icon: Building2, onChoose: () => visit(f.id) })),
        { label: PLACES.floor.label, icon: Plus, about: "Another team, for another kind of work. Costs nothing until it works.", onChoose: () => go({ at: "add-floor" }) },
        { label: PLACES.models.label, icon: Tags, about: "What each model costs, and what it is good for.", onChoose: () => go({ at: "models" }) },
      ]}
    />
  );
}

export function AddFloor() {
  const { stage, act, visit } = useOffice();
  const teams = useLoaded(() => readList("teams"), "teams");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"software" | "marketing" | "reports" | "solo">("marketing");
  const missing = name.trim().length < 2 ? "Give it a name first" : null;
  return (
    <Loaded from={teams}>
      {(list) => (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (missing) return;
            const before = new Set(stage.storeys.map((f) => f.id));
            void act({ action: "add-floor", name, kind }).then((ok) => {
              const added = ok && stage.storeys.find((f) => !before.has(f.id));
              if (added) visit(added.id);
            });
          }}
        >
          <TextField label="What is the new floor called?" placeholder="Marketing" value={name} onChange={setName} />
          <Choices label="Which team should start there?" value={kind} onChange={setKind} options={list.map((t) => ({ value: t.kind, label: t.title, about: `${t.about}${t.agents.length ? `. With ${t.agents.join(", ")}` : ""}` }))} />
          <p>You can add, change and remove agents at any time. A floor costs nothing until its team works.</p>
          <SendButton label="Add the floor" missing={missing} />
        </form>
      )}
    </Loaded>
  );
}

// ---------------------------------------------------------------------------
// Money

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

const DAILY = [20, 40, 60, 100];

/** Of all floors together. The daily limit comes first, because it is changed most. */
export function Limits() {
  const { state, act } = useOffice();
  const b = state.building!;
  const now = { session: b.sessionUsd, day: b.dailyUsd, month: b.monthlyUsd };
  const ofDay = useAmount(b.dailyUsd, 10_000);
  const [typed, setTyped] = useState({ session: String(b.sessionUsd), month: String(b.monthlyUsd) });
  const [asking, setAsking] = useState(false);
  const day = ofDay.amount;
  const wanted = amount(typed.session);
  const month = amount(typed.month);
  // One session cannot have more than a day. It follows when the day gets smaller.
  const session = wanted !== null && day !== null ? Math.min(wanted, day) : wanted;
  const tooBig = b.floors.find((f) => day !== null && (f.sessionUsd ?? 0) > day);
  const missing =
    day === null || session === null || month === null ? `Enter an amount of at least ${usd(LEAST)}`
    : wanted! > 100 ? "One session can have up to $100"
    : month < day ? "A month cannot have less than a day"
    : tooBig ? `One session on ${tooBig.name} may have ${usdShort(tooBig.sessionUsd!)}. Lower that first`
    : session === now.session && day === now.day && month === now.month ? "Nothing changed yet"
    : null;
  const save = () => void act({ action: "limits", sessionUsd: session!, dailyUsd: day!, monthlyUsd: month! }, "stay").then((ok) => {
    setAsking(false);
    if (ok) setTyped({ ...typed, session: String(session) });
  });
  if (asking) {
    const more = ([["a day", now.day, day!], ["one session", now.session, session!], ["a month", now.month, month!]] as const).filter(([, before, after]) => after > before);
    return <Confirm question={`Allow ${more.map(([what, before, after]) => `up to ${usdShort(after)} for ${what} instead of ${usdShort(before)}`).join(", and ")}?`} yes="Yes, allow it" onNo={() => setAsking(false)} onYes={save} />;
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing) return;
        if (day! > now.day || session! > now.session || month! > now.month) setAsking(true);
        else save();
      }}
    >
      <Amounts label="Daily limit" about="For all floors together. When it is reached, nothing new starts until midnight." amounts={[...DAILY, b.dailyUsd]} of={ofDay}>
        {day !== null && b.runningUsd > 0 && day < b.todayUsd + b.runningUsd && (
          <p className="note">Sessions at work keep the limit they started with, and may still spend {usd(b.runningUsd)} today. To spend less, stop them.</p>
        )}
      </Amounts>
      <Dollars label="Monthly limit" hint="The limit in your Claude Console is separate, and holds whatever happens here." value={typed.month} onChange={(v) => setTyped({ ...typed, month: v })} />
      <Dollars label="Most for one session" hint="You choose the amount each time you start something, up to this." value={typed.session} onChange={(v) => setTyped({ ...typed, session: v })} />
      {session !== null && wanted !== null && session < wanted && <p className="note">One session can then have at most {usdShort(session)}, as much as the whole day.</p>}
      <SendButton label="Save the limits" missing={missing} />
    </form>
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
        <button type="button" className="link" onClick={() => go({ at: "limits" })}>
          Change them
        </button>
      </p>
    </form>
  );
}

const PRICES_ARE = "Dollars for a million tokens, which is about 750,000 words. Thinking counts as written.";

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
  <div className="price-head" aria-hidden>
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
      <p>{PRICES_ARE} You choose the model of each agent on its floor.</p>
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

export function FloorTeam({ floor }: { floor: FloorInfo }) {
  const { go } = useOffice();
  return (
    <>
      <p>{PRICES_ARE}</p>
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
    </>
  );
}

function ModelField({ value, onChange }: { value: Model; onChange(model: Model): void }) {
  const name = useId();
  return (
    <fieldset className="models">
      <legend>Which model?</legend>
      <p>{PRICES_ARE}</p>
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

/** Somebody new. */
export function HireAgent({ floor }: { floor: FloorInfo }) {
  const { act } = useOffice();
  const [like, setLike] = useState<ReadyMade | "own">("own");
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const [can, setCan] = useState<Ability[]>(["web", "files"]);
  const [model, setModel] = useState<Model>("claude-sonnet-5-6");
  const [effort, setEffort] = useState<Effort>("medium");
  const [count, setCount] = useState(1);
  const [skills, setSkills] = useState<string[]>([]);
  const own = like === "own";
  const missing = !name.trim() ? "Give it a name first" : own && job.trim().length < 10 ? "Describe its job first" : null;
  const choose = (next: ReadyMade | "own") => {
    // A name that nobody typed goes with the job.
    if (!name || name.toLowerCase() === like) setName(next === "own" ? "" : next.charAt(0).toUpperCase() + next.slice(1));
    setLike(next);
  };
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) void act({ action: "hire", floor: floor.id, name, model, effort, count, skills, ...(own ? { job, can } : { like, job: job.trim() || undefined }) });
      }}
    >
      <Choices
        label={`Who is needed on ${floor.name}?`}
        value={like}
        onChange={choose}
        options={[
          { value: "own", label: "Somebody new", about: "You describe the job" },
          ...(["researcher", "designer", "developer", "tester"] as const).map((r) => ({ value: r, label: `A ${r}`, about: ROLE_JOBS[r] })),
        ]}
      />
      <TextField label="Its name" placeholder="Fact checker" value={name} onChange={setName} />
      <TextField label={own ? "What does it do?" : "Anything special about its job here?"} hint={own ? JOB_HINT : "Leave it empty if there is nothing to add."} long={own ? 5 : 3} value={job} onChange={setJob} />
      {own && <CanField value={can} onChange={setCan} />}
      <SkillsField value={skills} onChange={setSkills} role={own ? null : like} can={can} />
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

export function CloseFloor({ floor }: { floor: FloorInfo }) {
  const { act, back, open, visit } = useOffice();
  if (floor.atWork.length) {
    return (
      <>
        <p>The team is at work. Wrap up or stop {floor.atWork.length > 1 ? "its sessions" : "its session"} first, then the floor can be closed.</p>
        <button type="button" className="wide" onClick={() => open({ at: "session" })}>
          {MENUS.session}
        </button>
      </>
    );
  }
  return (
    <Confirm
      question={floor.used ? `Close ${floor.name}? It starts nothing any more. Everything it made is kept, and you can open it again at any time.` : `Remove ${floor.name}? It never had any work, so nothing is lost.`}
      yes={floor.used ? "Yes, close it" : "Yes, remove it"}
      danger={!floor.used}
      onNo={back}
      onYes={() => void act({ action: "close-floor", floor: floor.id }).then((ok) => ok && visit(null))}
    />
  );
}
