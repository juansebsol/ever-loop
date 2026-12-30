import { Activity, Archive, AudioLines, BookMarked, Bot, CalendarClock, Cpu, DollarSign, Download, FolderGit2, Globe, HeartPulse, KeyRound, ListChecks, LogIn, MonitorPlay, Palette, Sparkles, Unplug, Wrench, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useId, useState, type ReactNode } from "react";
import type { Account } from "../../src/accounts.ts";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { ACCOUNT_GROUPS, CONNECTION_IDS, CONNECTIONS, connectionsFor, type AccountGroup, type ConnectionId } from "../../src/connections.ts";
import type { AccountInfo, BackupInfo, BuildingInfo, TeamRow } from "../server/types.ts";
import { BOARDS, DESIGNS, STYLES } from "../world/designs.ts";
import { APPEARANCE, BACKUP } from "../world/places.ts";
import { readList, send } from "./api.ts";
import { clock, day, Loaded, Menu, nameOf, usd, usdShort, useLoaded } from "./bits.tsx";
import { Faces, together } from "./builds.tsx";
import { useOffice, type LimitOf, type Look, type View } from "./context.ts";
import { Meters } from "./floors.tsx";
import { Amounts, Confirm, LEAST, SendButton, useAmount } from "./forms.tsx";
import { Name, Outside, Stages } from "./google.tsx";
import { SITE } from "./site.ts";

/** What is set for the whole building. */

const backupState = (b: BackupInfo | null) => b && (!b.repository ? "Off" : b.changed ? "Changed since" : "Up to date");

export function Settings() {
  const { state, go, broken } = useOffice();
  const backup = useLoaded(() => readList("backup"), "backup").value;
  return (
    <>
      <Menu
        entries={[
          { label: MENUS.spending, hint: state.building && `${usdShort(state.building.dailyUsd)} a day`, icon: DollarSign, onChoose: () => go({ at: "spending" }) },
          state.topic && { label: MENUS.automatic, hint: state.topic.automatic, icon: CalendarClock, onChoose: () => go({ at: "automatic" }) },
        ]}
      />
      <Menu
        entries={[
          { label: PLACES.rules.label, icon: ListChecks, onChoose: () => go({ at: "rules" }) },
          { label: PLACES.login.label, hint: `${state.accounts.length} of ${CONNECTION_IDS.length}`, lit: broken.length ? "bad" : undefined, icon: KeyRound, onChoose: () => go({ at: "accounts" }) },
          { label: BACKUP, hint: backupState(backup), icon: Archive, onChoose: () => go({ at: "backup" }) },
        ]}
      />
      <Menu entries={[{ label: APPEARANCE, icon: Palette, onChoose: () => go({ at: "appearance", tab: "building" }) }]} />
      <Menu entries={[{ label: MENUS.tools, icon: Wrench, onChoose: () => go({ at: "tools" }) }]} />
    </>
  );
}

/** `about`: the topic or build whose team is meant. */
export function Tools({ about }: { about: string | undefined }) {
  const { go, act } = useOffice();
  const page = (title: string, query: Record<string, string>) => () => go({ at: "page", title, query });
  return (
    <>
      <Menu
        entries={[
          { label: PLACES.doctor.label, icon: HeartPulse, onChoose: page(PLACES.doctor.label, { name: "doctor" }) },
        ]}
      />
      <Menu
        entries={[
          { label: PLACES.status.label, icon: Activity, onChoose: page(PLACES.status.label, { name: "status", ...(about && { topic: about }) }) },
          about !== undefined && { label: PLACES.prompt.label, icon: BookMarked, onChoose: () => go({ at: "instructions" }) },
          { label: PLACES.agents.label, icon: Bot, onChoose: () => go({ at: "account-teams" }) },
          about !== undefined && { label: PLACES.sync.label, icon: Download, onChoose: () => void act({ action: "sync", topic: about }, "stay") },
        ]}
      />
    </>
  );
}

/** Every agent that EverLoop made in the owner's account, and a way to remove those that nobody needs. */
export function AccountTeams() {
  const { act } = useOffice();
  const teams = useLoaded(() => readList("account-teams"), "account teams");
  const [asking, ask] = useState<"leftOver" | "elsewhere" | null>(null);
  return (
    <Loaded from={teams}>
      {(t) => {
        const count = (rows: TeamRow[]) => rows.filter((r) => r.free).reduce((n, r) => n + r.people.length, 0);
        const agents = (n: number) => `${n} agent${n === 1 ? "" : "s"}`;
        if (asking) {
          const n = count(t[asking]);
          return (
            <Confirm
              question={asking === "leftOver" ? `Remove the ${agents(n)} that ${n === 1 ? "is" : "are"} left over?` : `Remove ${agents(n)} that this office does not know?`}
              about={asking === "leftOver" ? "Your team, your jobs and their results stay. Anthropic cannot bring removed agents back." : "If you use EverLoop on another computer or website with this account, they are its team. It makes new ones with its next job. Anthropic cannot bring removed agents back."}
              yes="Yes, remove them"
              danger={asking === "elsewhere"}
              onNo={() => ask(null)}
              onYes={() => void act({ action: "remove-teams", group: asking }, "stay").then((ok) => ok && (ask(null), teams.again()))}
            />
          );
        }
        const list = (rows: TeamRow[], about: (r: TeamRow) => string, old = false) => (
          <ul className="account-teams" data-old={old}>
            {rows.map((r, i) => (
              <li key={i}>
                <Faces people={r.people.map((p) => (p.role === "manager" ? { ...p, name: "Manager" } : p))} size={34} />
                <p>
                  <span>
                    <b>{r.title}</b>
                    {r.state && <em data-ready={r.state === "Ready"}>{r.state}</em>}
                  </span>
                  <small>{about(r)}</small>
                </p>
              </li>
            ))}
          </ul>
        );
        const group = (what: "leftOver" | "elsewhere", title: string, about: string, each: string) =>
          t[what].length > 0 && (
            <>
              <h3>{title}</h3>
              {about && <p>{about}</p>}
              {list(t[what], (r) => `${each}, ${agents(r.people.length)}`, true)}
              {count(t[what]) > 0 && (
                <button type="button" className="wide" onClick={() => ask(what)}>
                  {count(t[what]) === 1 ? "Remove this agent" : `Remove all ${agents(count(t[what]))}`}
                </button>
              )}
            </>
          );
        return (
          <>
            <p>Agents cost nothing while they rest.</p>
            <h3>In use</h3>
            {t.inUse.length ? list(t.inUse, (r) => together(r.people.map((p) => p.name))) : <p>There are none yet. Your first floor brings its team.</p>}
            {group("leftOver", "Left over", "", "Copy of your team from before")}
            {group("elsewhere", "From somewhere else", "Made by EverLoop on another computer or website with this account, or by a building you no longer have.", "Not used here")}
          </>
        );
      }}
    </Loaded>
  );
}

// ---------------------------------------------------------------------------
// Money

const LIMITS: Record<LimitOf, { row: string; title: string; about: string; key: "dailyUsd" | "monthlyUsd" | "sessionUsd"; amounts: number[]; what: string }> = {
  day: { row: "In a day", title: "Limit for a day", about: "When it is reached, nothing new starts until midnight.", key: "dailyUsd", amounts: [20, 40, 60, 100], what: "a day" },
  month: { row: "In a month", title: "Limit for a month", about: "The limit in your Claude Console is separate, and holds whatever happens here.", key: "monthlyUsd", amounts: [100, 250, 400, 500], what: "a month" },
  session: { row: "For one session", title: "Limit for one session", about: "You choose the amount each time you start something, up to this.", key: "sessionUsd", amounts: [10, 20, 40, 60], what: "one session" },
};

export const limitTitle = (of: LimitOf) => LIMITS[of].title;

/** What all floors together may spend and did spend, on one page. */
export function Spending({ building: b }: { building: BuildingInfo }) {
  const { state, go } = useOffice();
  const rows = useLoaded(() => readList("sessions"), "spending");
  return (
    <>
      <div className="meters">
        <Meters building={b} />
      </div>
      <h3>{PLACES.limits.label}</h3>
      <Menu entries={(Object.keys(LIMITS) as LimitOf[]).map((of) => ({ label: LIMITS[of].row, hint: usdShort(b[LIMITS[of].key]), onChoose: () => go({ at: "limit", of }) }))} />
      <h3>{PLACES.costs.label}</h3>
      <Loaded from={rows}>
        {(list) =>
          list.length ? (
            <table className="amounts-table">
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">
                      {nameOf(s.topic)}
                      <small>
                        {s.floor && `${b.floors.find((f) => f.id === s.floor)?.name ?? s.floor}, `}
                        {day(s.createdAt, state.timeZone)}, {clock(s.createdAt, state.timeZone)}
                        {s.running && ", running now"}
                      </small>
                    </th>
                    <td>
                      <b>{s.costUsd === null ? "Not known yet" : usd(s.costUsd)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>There is no session yet.</p>
          )
        }
      </Loaded>
    </>
  );
}

/** One limit of all floors together. */
export function Limit({ of, building: b }: { of: LimitOf; building: BuildingInfo }) {
  const { act } = useOffice();
  const { key, about, amounts, what } = LIMITS[of];
  const now = b[key];
  const chosen = useAmount(now, 10_000);
  const [asking, setAsking] = useState(false);
  const { amount } = chosen;
  const tooBig = b.floors.find((f) => amount !== null && of === "day" && (f.sessionUsd ?? 0) > amount);
  const missing =
    amount === null ? `Enter an amount of at least ${usd(LEAST)}`
    : of === "session" && amount > 100 ? "One session can have up to $100"
    : of === "session" && amount > b.dailyUsd ? `A day has ${usdShort(b.dailyUsd)} for everything`
    : of === "month" && amount < b.dailyUsd ? `A month cannot have less than a day, ${usdShort(b.dailyUsd)}`
    : of === "day" && amount > b.monthlyUsd ? `A month has ${usdShort(b.monthlyUsd)} for everything`
    : tooBig ? `One session on ${tooBig.name} may have ${usdShort(tooBig.sessionUsd!)}. Lower that first`
    : amount === now ? "Nothing changed yet"
    : null;
  // One session cannot have more than a day. It follows when the day gets smaller.
  const follows = of === "day" && amount !== null && amount < b.sessionUsd;
  const save = () =>
    void act({ action: "limits", sessionUsd: b.sessionUsd, dailyUsd: b.dailyUsd, monthlyUsd: b.monthlyUsd, [key]: amount!, ...(follows && { sessionUsd: amount! }) }, "back").then((ok) => ok || setAsking(false));
  if (asking) return <Confirm question={`Allow up to ${usdShort(amount!)} for ${what}, instead of ${usdShort(now)}?`} yes="Yes, allow it" onNo={() => setAsking(false)} onYes={save} />;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing) return;
        if (amount! > now) setAsking(true);
        else save();
      }}
    >
      <Amounts label="At most" about={`${of === "session" ? "" : "For all floors together. "}${about}`} amounts={[...amounts, now].filter((a) => of !== "session" || a <= b.dailyUsd)} of={chosen}>
        {of === "day" && amount !== null && b.runningUsd > 0 && amount < b.todayUsd + b.runningUsd && <p className="note">Sessions at work keep the limit they started with, and may still spend {usd(b.runningUsd)} today. To spend less, stop them.</p>}
        {follows && !missing && <p className="note">One session can then have at most {usdShort(amount!)}, as much as the whole day.</p>}
      </Amounts>
      <SendButton label="Save" missing={missing} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Appearance

/** Looks to choose from, each with its picture. A click changes it at once, and it is seen beside the choice. */
function Looks<T extends string>({ all, pictures, chosen, onChoose, label }: { all: Record<T, { name: string }>; pictures: string; chosen: T; onChoose(to: T): void; label: string }) {
  const name = useId();
  const [wanted, setWanted] = useState(chosen);
  // To build another look takes a moment, so what was clicked is marked first.
  useEffect(() => {
    if (wanted === chosen) return;
    const t = setTimeout(() => onChoose(wanted), 40);
    return () => clearTimeout(t);
  }, [wanted]);
  return (
    <fieldset className="designs" aria-label={label}>
      {(Object.keys(all) as T[]).map((id) => (
        <label key={id} data-checked={id === wanted}>
          <input type="radio" name={name} checked={id === wanted} onChange={() => setWanted(id)} />
          <img src={`/${pictures}/${id}.jpg`} alt="" width={464} height={408} />
          <b>{all[id].name}</b>
        </label>
      ))}
    </fieldset>
  );
}

const TABS: Record<Look, string> = { building: "Building", team: "Team", board: "Wall board" };

/** How the office looks. It is kept in this browser and changes nothing about the work. */
export function Appearance({ tab }: { tab: Look }) {
  const { design, redesign, style, restyle, board, rehang, swap } = useOffice();
  return (
    <>
      <div className="tabs" role="group" aria-label="What should look different?">
        {(Object.keys(TABS) as Look[]).map((id) => (
          <button type="button" key={id} aria-pressed={id === tab} onClick={() => swap({ at: "appearance", tab: id })}>
            {TABS[id]}
          </button>
        ))}
      </div>
      {tab === "building" ? (
        <Looks key={tab} all={DESIGNS} pictures="buildings" chosen={design} onChoose={redesign} label="How the building looks" />
      ) : tab === "team" ? (
        <Looks key={tab} all={STYLES} pictures="people" chosen={style} onChoose={restyle} label="How the team looks" />
      ) : (
        <Looks key={tab} all={BOARDS} pictures="boards" chosen={board} onChoose={rehang} label="The board on the wall" />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Accounts

export const ACCOUNT_ICONS: Record<ConnectionId, LucideIcon> = { anthropic: Bot, github: FolderGit2, vercel: Globe, "ai-studio": Sparkles, elevenlabs: AudioLines, youtube: MonitorPlay, colab: Cpu };

/** The page of each account. Everything about it is there, such as what it may cost and who uses it. */
export const ACCOUNT_VIEWS: Record<ConnectionId, View> = {
  anthropic: { at: "account", of: "anthropic" },
  github: { at: "account", of: "github" },
  vercel: { at: "account", of: "vercel" },
  "ai-studio": { at: "media-service" },
  elevenlabs: { at: "account", of: "elevenlabs" },
  youtube: { at: "channel" },
  colab: { at: "gpu" },
};

/** All keys and sign-ins in one place. Whether they still work is found out while the list is there already. */
export function Accounts() {
  const { go, broken, recheck } = useOffice();
  const accounts = useLoaded(() => readList("accounts"), "accounts");
  useEffect(() => void recheck(), []);
  return (
    <Loaded from={accounts}>
      {(list) =>
        (Object.keys(ACCOUNT_GROUPS) as AccountGroup[]).map((group) => (
          <Fragment key={group}>
            <h3>{ACCOUNT_GROUPS[group]}</h3>
            <Menu
              entries={connectionsFor(group).map((id) => {
                const how = list.find((a) => a.id === id)?.how;
                const wrong = broken.includes(id);
                return { label: CONNECTIONS[id].title, about: CONNECTIONS[id].for, icon: ACCOUNT_ICONS[id], hint: wrong ? "Does not work" : (how ?? "Connect"), lit: wrong ? "bad" : how ? "good" : undefined, onChoose: () => go(ACCOUNT_VIEWS[id]) };
              })}
            />
          </Fragment>
        ))
      }
    </Loaded>
  );
}

/** `onReady`: it is connected now. */
export function AccountPage({ of, onReady }: { of: Account; onReady?(): void | Promise<void> }) {
  const account = useLoaded(() => readList("account", { of }), of);
  // Keyed, so that the form is empty again after a key was saved.
  return <Loaded from={account}>{(a) => <OneAccount key={`${a.state} ${a.says}`} account={a} again={account.again} onReady={onReady} />}</Loaded>;
}

function OneAccount({ account: a, again, onReady }: { account: AccountInfo; again(): void; onReady?(): void | Promise<void> }) {
  const { recheck } = useOffice();
  const { title } = CONNECTIONS[a.id];
  const missing = a.state === "none" || a.state === "broken";
  // The sign-in needs a program on the computer, so a website only takes a key.
  const signIn = a.id === "anthropic" && !SITE;
  const [at, setAt] = useState<"key" | "leave" | null>(missing && (!signIn || a.own) ? "key" : null);
  const [step, setStep] = useState<"place" | "key">("place");
  const [key, setKey] = useState("");
  const [doing, setDoing] = useState<"key" | "sign-in" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const ask = async (what: "key" | "sign-in", action: Parameters<typeof send>[0], done?: () => void | Promise<void>) => {
    setDoing(what);
    setProblem(null);
    try {
      await send(action);
      void recheck();
      if (done) await done();
      else again();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setDoing(null);
    }
  };

  if (at === "leave") {
    return (
      <Confirm
        question={`Disconnect ${title}? ${{ anthropic: "Your team cannot work then. ", github: "Your team cannot save what it makes then. ", vercel: "" }[a.id]}The key is removed from this computer.`}
        yes="Yes, disconnect"
        danger
        onNo={() => setAt(null)}
        onYes={() => (setAt(null), void ask("key", { action: "account-forget", of: a.id }))}
      />
    );
  }
  const form = (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim() && !doing) void ask("key", { action: "account-key", of: a.id, key: key.trim() }, onReady);
      }}
    >
      <Outside href={a.page} main={!key && !signIn}>
        {a.id === "github" ? "Make the key at GitHub" : `Open ${title}`}
      </Outside>
      <ol className="to-do">
        {a.steps.map((text) => (
          <li key={text}>{withNames(text)}</li>
        ))}
      </ol>
      <div className="field">
        <label htmlFor="account-key">Your key</label>
        <input id="account-key" type="password" value={key} autoComplete="off" spellCheck={false} placeholder="Paste it here" onChange={(e) => setKey(e.target.value)} />
      </div>
      <button type="submit" className={key ? "primary wide" : "wide"} aria-disabled={!key.trim() || doing !== null}>
        {doing === "key" ? "Trying it" : "Connect"}
      </button>
    </form>
  );
  return (
    <div className="google account">
      {a.state !== "none" && (
        <p className="state" data-state={a.state}>
          {a.says}
        </p>
      )}
      {signIn && missing && (
        <section>
          <button type="button" className="primary wide" disabled={doing !== null} onClick={() => void ask("sign-in", { action: "account-sign-in" }, onReady)}>
            {doing === "sign-in" ? "Waiting for you in the browser" : a.signedIn ? "Sign in again" : "Sign in with your browser"}
          </button>
          {doing === "sign-in" && <p>Anthropic's page opens by itself. If it does not, look into the terminal where the office runs.</p>}
          {at !== "key" && (
            <button type="button" className="link" disabled={doing !== null} onClick={() => setAt("key")}>
              Use a key instead
            </button>
          )}
        </section>
      )}
      {at === "key" &&
        (a.before ? (
          <Stages
            now={step}
            steps={[
              {
                step: "place",
                title: a.before.label,
                done: (
                  <a className="link" href={a.before.page} target="_blank" rel="noreferrer noopener">
                    Open the page again
                  </a>
                ),
                body: (
                  <>
                    <p>{a.before.about}</p>
                    <Outside href={a.before.page} onOpen={() => setStep("key")}>
                      Open {title}
                    </Outside>
                    <button type="button" className="link" onClick={() => setStep("key")}>
                      I have it already
                    </button>
                  </>
                ),
              },
              { step: "key", title: "Make a key for it", body: form },
            ]}
          />
        ) : (
          form
        ))}
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
      {!missing && at === null && (
        <>
          {a.id === "github" && <Kept place={a.place} />}
          <Menu
            entries={[
              signIn && { label: a.signedIn ? "Sign in again" : "Sign in with your browser", hint: doing === "sign-in" ? "Waiting for you" : null, icon: LogIn, onChoose: () => void (doing || ask("sign-in", { action: "account-sign-in" })) },
              { label: signIn && !a.own ? "Use a key instead" : "Use another key", icon: KeyRound, onChoose: () => setAt("key") },
              a.own && { label: "Disconnect", icon: Unplug, onChoose: () => setAt("leave") },
            ]}
          />
        </>
      )}
    </div>
  );
}

/** What is on GitHub: what the team makes, and the backups. Those have a key of their own, which no team can reach. */
function Kept({ place }: { place: string | null }) {
  const { go } = useOffice();
  const backup = useLoaded(() => readList("backup"), "backup").value;
  return (
    <Menu
      entries={[
        place !== null && { label: "Results of your team", hint: place.split("/").at(-1)!.replace(/\.git$/, ""), icon: FolderGit2, onChoose: () => void window.open(place, "_blank", "noopener") },
        { label: "Backup of your building", hint: backupState(backup), icon: Archive, onChoose: () => go({ at: "backup" }) },
      ]}
    />
  );
}

/** What has to be entered somewhere else stands in quotes, in one word. It can be copied with a click. */
const withNames = (text: string): ReactNode[] => text.split(/"([a-z][\w.-]*)"/).map((part, i) => (i % 2 ? <Name key={i}>{part}</Name> : part));
