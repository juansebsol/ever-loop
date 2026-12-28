import { Activity, Archive, BookMarked, Bot, CalendarClock, Cpu, DollarSign, Download, ExternalLink, HeartPulse, KeyRound, ListChecks, MonitorPlay, Palette, RefreshCw, Sparkles, Wrench } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { Account } from "../../src/accounts.ts";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import type { AccountInfo, BuildingInfo } from "../server/types.ts";
import { BOARDS, DESIGNS, STYLES } from "../world/designs.ts";
import { APPEARANCE, BACKUP } from "../world/places.ts";
import { readList, send } from "./api.ts";
import { clock, day, Loaded, Menu, nameOf, usd, usdShort, useLoaded } from "./bits.tsx";
import { useOffice, type LimitOf, type Look } from "./context.ts";
import { Meters } from "./floors.tsx";
import { Amounts, Confirm, LEAST, SendButton, useAmount } from "./forms.tsx";
import { SITE } from "./site.ts";

/** What is set for the whole building. */

export function Settings() {
  const { state, go } = useOffice();
  const accounts = useLoaded(() => readList("accounts"), "accounts").value;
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
          { label: PLACES.media.label, hint: state.media ? "Google" : "Off", icon: Sparkles, onChoose: () => go({ at: "media" }) },
          { label: PLACES.gpu.label, hint: state.gpu ? "Connected" : "Off", icon: Cpu, onChoose: () => go({ at: "gpu" }) },
          { label: "YouTube", hint: state.channel.connected ? "Connected" : "Off", icon: MonitorPlay, onChoose: () => go({ at: "channel" }) },
          { label: PLACES.login.label, hint: accounts && `${accounts.filter((a) => a.how).length} of ${accounts.length}`, icon: KeyRound, onChoose: () => go({ at: "accounts" }) },
          { label: BACKUP, hint: backup && (!backup.repository ? "Off" : backup.changed ? "Changed since" : "Up to date"), icon: Archive, onChoose: () => go({ at: "backup" }) },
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
          about !== undefined && { label: PLACES.provision.label, hint: nameOf(about), icon: RefreshCw, onChoose: () => void act({ action: "update-team", topic: about }, "stay") },
        ]}
      />
      <Menu
        entries={[
          { label: PLACES.status.label, icon: Activity, onChoose: page(PLACES.status.label, { name: "status", ...(about && { topic: about }) }) },
          about !== undefined && { label: PLACES.prompt.label, icon: BookMarked, onChoose: () => go({ at: "instructions" }) },
          { label: PLACES.agents.label, icon: Bot, onChoose: page(PLACES.agents.label, { name: "agents" }) },
          about !== undefined && { label: PLACES.sync.label, icon: Download, onChoose: () => void act({ action: "sync", topic: about }, "stay") },
        ]}
      />
    </>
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

const TRIED = ["anthropic", "github", "vercel"] as const satisfies Account[];

/** All keys and sign-ins in one place. Whether they still work is found out while the list is there already. */
export function Accounts() {
  const { go } = useOffice();
  const accounts = useLoaded(() => readList("accounts"), "accounts");
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let here = true;
    for (const id of TRIED) {
      readList("account", { of: id }).then(
        ({ state }) => here && state === "broken" && setBroken((before) => new Set([...before, id])),
        () => {}, // its own page says why
      );
    }
    return () => void (here = false);
  }, []);
  return (
    <Loaded from={accounts}>
      {(list) => (
        <Menu
          entries={list.map(({ id, title, for: what, how }) => ({
            label: title,
            about: what,
            hint: broken.has(id) ? "Does not work" : (how ?? "Connect"),
            lit: broken.has(id) ? "bad" : how ? "good" : undefined,
            onChoose: () => go(id === "google" ? { at: "gpu" } : id === "ai-studio" ? { at: "media-service" } : { at: "account", of: id }),
          }))}
        />
      )}
    </Loaded>
  );
}

export function AccountPage({ of }: { of: Account }) {
  const account = useLoaded(() => readList("account", { of }), of);
  // Keyed, so that the form is empty again after a key was saved.
  return <Loaded from={account}>{(a) => <OneAccount key={`${a.state} ${a.says}`} account={a} again={account.again} />}</Loaded>;
}

function OneAccount({ account: a, again }: { account: AccountInfo; again(): void }) {
  const title = { anthropic: "Anthropic", github: "GitHub", vercel: "Vercel" }[a.id];
  const missing = a.state === "none" || a.state === "broken";
  const [key, setKey] = useState("");
  const [doing, setDoing] = useState<"key" | "sign-in" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  // The sign-in needs a program on the computer, so a website only takes a key.
  const signIn = a.id === "anthropic" && !SITE;
  const [withKey, setWithKey] = useState(missing && (!signIn || a.own));

  const ask = async (what: "key" | "sign-in", action: Parameters<typeof send>[0]) => {
    setDoing(what);
    setProblem(null);
    try {
      await send(action);
      again();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setDoing(null);
    }
  };

  if (leaving) {
    return <Confirm question={`Remove the key for ${title} from this computer?`} yes="Yes, remove it" danger onNo={() => setLeaving(false)} onYes={() => (setLeaving(false), void ask("key", { action: "account-forget", of: a.id }))} />;
  }
  return (
    <div className="form account">
      {a.state !== "none" && (
        <p className="state" data-state={a.state}>
          {a.says}
        </p>
      )}
      {signIn && (
        <>
          <button type="button" className={missing ? "primary wide" : "wide"} disabled={doing !== null} onClick={() => void ask("sign-in", { action: "account-sign-in" })}>
            {doing === "sign-in" ? "Waiting for you in the browser" : a.signedIn ? "Sign in again" : "Sign in with your browser"}
          </button>
          {doing === "sign-in" && <p>Anthropic's page opens by itself. If it does not, look into the terminal where the office runs.</p>}
        </>
      )}
      {!withKey && (
        <button type="button" className="wide" disabled={doing !== null} onClick={() => setWithKey(true)}>
          {signIn && !a.own ? "Use a key instead" : "Use another key"}
        </button>
      )}
      {withKey && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim() && !doing) void ask("key", { action: "account-key", of: a.id, key: key.trim() });
          }}
        >
          {a.before && (
            <>
              <p>First, a place for the results. {a.before.about}</p>
              <a className="wide" href={a.before.page} target="_blank" rel="noreferrer noopener">
                {a.before.label}
                <ExternalLink size={16} strokeWidth={1.9} aria-hidden />
              </a>
            </>
          )}
          <Steps steps={a.steps} />
          <a className="wide" href={a.page} target="_blank" rel="noreferrer noopener">
            Make a key at {title}
            <ExternalLink size={16} strokeWidth={1.9} aria-hidden />
          </a>
          <div className="field">
            <label htmlFor="account-key">Your key</label>
            <input id="account-key" type="password" value={key} autoComplete="off" spellCheck={false} placeholder="Paste it here" onChange={(e) => setKey(e.target.value)} />
          </div>
          <button type="submit" className={signIn ? "wide" : "primary wide"} aria-disabled={!key.trim() || doing !== null}>
            {doing === "key" ? "Trying it" : "Save the key"}
          </button>
        </form>
      )}
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
      {a.own && (
        <button type="button" className="link" disabled={doing !== null} onClick={() => setLeaving(true)}>
          Remove the key
        </button>
      )}
    </div>
  );
}

const Steps = ({ steps }: { steps: ReactNode[] }) => (
  <ol className="how">
    {steps.map((step, i) => (
      <li key={i}>{step}</li>
    ))}
  </ol>
);
