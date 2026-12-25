import { Check, ExternalLink, FileDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CARDS, COLAB_API, hoursOn, hoursText, KEY_PAGE, KEY_STEPS, LEAST_UNITS, PLANS, plansFor, TIER_TEXT, unitsText, type PlanId } from "../../src/colab/plans.ts";
import type { Action } from "../server/actions.ts";
import type { GpuInfo } from "../server/types.ts";
import { readList, send } from "./api.ts";
import { Loaded, minutes, nameOf, useLoaded } from "./bits.tsx";
import { Choices, Confirm } from "./forms.tsx";

const COLAB = "https://colab.research.google.com";

type Do = (action: Action) => Promise<boolean>;

/** The owner's Google plan: connecting it in four steps, and then what is left of it. */
export function Gpu() {
  const loaded = useLoaded(() => readList("gpu"), "gpu");
  // What was known stays on screen while it is read again.
  const [info, setInfo] = useState<GpuInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { value, again } = loaded;
  useEffect(() => {
    if (value) setInfo(value);
  }, [value]);

  // The owner does most of it on Google's pages. This page notices what happened there.
  useEffect(() => {
    const look = () => document.hidden || again();
    const timer = setInterval(look, 3000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  // Not through `act`: the rest of the office can be used meanwhile, such as to stop a team.
  const ask: Do = async (action) => {
    setProblem(null);
    try {
      await send(action);
      setInfo(await readList("gpu"));
      return true;
    } catch (e) {
      setProblem((e as Error).message);
      return false;
    }
  };

  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  const wrong = problem ?? info.problem ?? loaded.error;
  return (
    <div className="gpu">
      <GraphicsCard step={info.step} busy={info.running.length > 0} />
      {wrong && (
        <p className="note" role="alert">
          {wrong}
        </p>
      )}
      {info.step === "ready" ? <Connected info={info} ask={ask} /> : info.ended && info.limit !== null ? <SignInAgain info={info} ask={ask} /> : <Connect info={info} ask={ask} />}
    </div>
  );
}

const LIFT: Record<GpuInfo["step"], number> = { key: 34, "sign-in": 25, colab: 17, plan: 8, ready: -5 };

/** With every step it sinks further into its slot. Once it is in, its light is on, and its fans turn while a machine runs. */
function GraphicsCard({ step, busy }: { step: GpuInfo["step"]; busy: boolean }) {
  const on = step === "ready";
  const [first] = useState(step);
  return (
    <svg className="graphics-card" viewBox="0 -10 382 158" role="img" aria-label={busy ? "A graphics card at work" : on ? "A graphics card, plugged in" : "A graphics card above its slot"} data-on={on} data-busy={busy} data-fresh={on && first !== "ready"}>
      <g className="card" style={{ transform: `translateY(${-LIFT[step]}px)` }}>
        <g className="contacts">
          <rect x="96" y="121" width="38" height="16" />
          <rect x="140" y="121" width="112" height="16" />
        </g>
        <rect className="board" x="40" y="110" width="298" height="13" rx="2" />
        <path className="shroud" d="M46 38h262l26 18v50a6 6 0 0 1-6 6H46a6 6 0 0 1-6-6V44a6 6 0 0 1 6-6Z" />
        <path className="shade" d="M40 84c80-22 190 14 294-14v36a6 6 0 0 1-6 6H46a6 6 0 0 1-6-6Z" />
        <path className="edge" d="M46 38.7h262l26 18" />
        <path className="bracket" d="M30 30h-11M30 30v104" />
        <Fan x={112} />
        <Fan x={226} />
        <path className="vents" d="M284 62v38M293 62v38M302 62v38M311 65v35M320 71v29" />
        <path className="light" d="M150 47h38" />
      </g>
      <path className="slot" d="M76 129h200a4 4 0 0 1 4 4v13H72v-13a4 4 0 0 1 4-4Z" />
      <path className="ground" d="M0 146h382" />
    </svg>
  );
}

function Fan({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 78)`}>
      <circle className="well" r="30" />
      <g className="blades">
        {Array.from({ length: 9 }, (_, i) => (
          <path key={i} d="M-2.4-7C-9-15-7-24 1.5-28 6-27 8.5-25.6 10.5-24.4 3.5-20.5 1-14 3-7Z" transform={`rotate(${i * 40})`} />
        ))}
      </g>
      <circle className="hub" r="8.5" />
    </g>
  );
}

const STEPS: Array<{ step: GpuInfo["step"]; title: string; done(info: GpuInfo): string }> = [
  { step: "key", title: "Get a key from Google", done: (i) => `The key of ${i.project}` },
  { step: "sign-in", title: "Sign in at Google", done: () => "Signed in" },
  { step: "colab", title: "Turn on Colab", done: () => "It is on" },
  { step: "plan", title: "Say what the team may use", done: () => "" },
];

function Connect({ info, ask }: { info: GpuInfo; ask: Do }) {
  const now = STEPS.findIndex((s) => s.step === info.step);
  const [first] = useState(now);
  const here = useRef<HTMLLIElement>(null);
  // What comes next may be further down than the screen reaches.
  useEffect(() => {
    if (now !== first) here.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [now]);
  return (
    <>
      <p>Google's AI plans include hours on graphics cards. Connect yours, and your team can use them for experiments. When they are used up, Google stops. It does not bill you.</p>
      <ol className="stages">
        {STEPS.map(({ step, title, done }, i) => (
          <li key={step} ref={i === now ? here : undefined} data-state={i < now ? "done" : i === now ? "now" : "later"} aria-current={i === now ? "step" : undefined}>
            <i aria-hidden>{i < now ? <Check size={14} strokeWidth={3} /> : i + 1}</i>
            <div>
              <h3>{title}</h3>
              {i < now && (
                <p className="facts">
                  {done(info)}
                  {step === "key" && (
                    <>
                      .{" "}
                      <button type="button" className="link" onClick={() => void ask({ action: "gpu-disconnect" })}>
                        Use another one
                      </button>
                    </>
                  )}
                </p>
              )}
              {i === now && (step === "key" ? <GetKey ask={ask} /> : step === "sign-in" ? <SignIn info={info} /> : step === "colab" ? <TurnOn info={info} /> : <PlanForm info={info} ask={ask} button="Connect" />)}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

/** A page of Google, in another tab. */
function Outside({ href, main = true, children }: { href: string; main?: boolean; children: ReactNode }) {
  return (
    <a className={main ? "primary wide" : "wide"} href={href} target="_blank" rel="noreferrer noopener">
      {children}
      <ExternalLink size={17} strokeWidth={1.9} aria-hidden />
    </a>
  );
}

function GetKey({ ask }: { ask: Do }) {
  const [over, setOver] = useState(false);
  const take = async (file: File | undefined) => {
    if (file) await ask({ action: "gpu-key", file: file.size > 20_000 ? "" : await file.text() });
  };
  // The file can be dropped anywhere. Without this, the browser would open it instead of the office.
  useEffect(() => {
    const drag = (e: DragEvent) => {
      e.preventDefault();
      setOver(e.type === "dragover");
      if (e.type === "drop") void take(e.dataTransfer?.files[0]);
    };
    const kinds = ["dragover", "dragleave", "drop"] as const;
    for (const kind of kinds) window.addEventListener(kind, drag);
    return () => {
      for (const kind of kinds) window.removeEventListener(kind, drag);
    };
  }, []);
  return (
    <>
      <p>It is free and takes about two minutes. It is yours alone, so do not share the file.</p>
      <Outside href={KEY_PAGE}>Open Google's page</Outside>
      <ul className="to-do">
        {KEY_STEPS.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <label className="drop" data-over={over}>
        <FileDown size={22} strokeWidth={1.6} aria-hidden />
        <span>
          <b>Drop the file here, or choose it</b>
          <small>Its name begins with client_secret</small>
        </span>
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = ""; // the same file can be chosen again
          }}
        />
      </label>
    </>
  );
}

function SignIn({ info }: { info: GpuInfo }) {
  return (
    <>
      <p>Choose the account that made the key. Google asks whether EverLoop may use Colab, and nothing else: not your mail, files or photos. Your password stays with Google.</p>
      <p className="facts">The key and the sign-in are kept on this computer, and in a vault of your own Anthropic account, because your team works there. The agents never see them.</p>
      <Outside href="/api/google" main={!info.signingIn}>
        {info.signingIn ? "Open Google's page again" : "Sign in at Google"}
      </Outside>
      {info.signingIn && <Waiting>Waiting for you on Google's page. This goes on by itself.</Waiting>}
    </>
  );
}

function TurnOn({ info }: { info: GpuInfo }) {
  return (
    <>
      <p>
        Colab is off for a new key. Open this page, check that it says <b>{COLAB_API}</b>, and choose <b>Enable</b>.
      </p>
      <Outside href={info.colabPage!}>Open the page</Outside>
      <Waiting>Looking whether it is on. This goes on by itself.</Waiting>
    </>
  );
}

const Waiting = ({ children }: { children: ReactNode }) => (
  <p className="waiting" role="status">
    <i aria-hidden />
    {children}
  </p>
);

/** How long some units last, on one card or another. */
function Hours({ units, cards }: { units: number; cards: string[] }) {
  return (
    <dl className="hours">
      {cards.map((id) => (
        <div key={id}>
          <dt>
            {CARDS[id]!.title} <small>{CARDS[id]!.memoryGb} GB</small>
          </dt>
          <dd>{hoursText(hoursOn(id, units))}</dd>
        </div>
      ))}
    </dl>
  );
}

function PlanForm({ info, ask, button, onDone }: { info: GpuInfo; ask: Do; button: string; onDone?(): void }) {
  const { likely, others } = plansFor(info.tier);
  const [plan, choose] = useState<PlanId | null>(info.plan ?? likely[0] ?? null);
  const [all, showAll] = useState(info.tier === null || (info.plan !== null && !likely.includes(info.plan)));
  /** As typed, when it is not what the plan usually has. */
  const [typed, type] = useState<string | null>(info.plan && info.units !== PLANS[info.plan].units ? String(info.units) : null);
  const [part, setPart] = useState(info.limit && info.units ? Math.round((info.limit / info.units) * 100) : 100);
  const [saving, setSaving] = useState(false);
  const id = useId();
  const usual = plan && PLANS[plan].units;
  const asks = plan !== null && (typed !== null || usual === null);
  const units = asks ? Math.round(Number(typed?.replaceAll(",", ""))) || 0 : (usual ?? 0);
  const limit = Math.max(1, Math.round((units * part) / 100));
  const missing = !plan ? "Choose your plan" : !(units >= 1 && units <= 100_000) ? "Enter how many units you have a month" : null;

  if (!info.cards.length) return <p>Google offers this account no graphics cards right now. This page keeps looking.</p>;
  if (info.tier === "free" && !all) {
    return (
      <>
        <p>Google says that this account has no plan. If yours is on another Google account, make a key with that one. A key works only for the account that made it.</p>
        <button type="button" className="primary wide" onClick={() => void ask({ action: "gpu-disconnect" })}>
          Use another account
        </button>
        <button type="button" className="link" onClick={() => showAll(true)}>
          I do have a plan, or bought units
        </button>
      </>
    );
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing || saving) return;
        setSaving(true);
        void ask({ action: "gpu-plan", plan: plan!, units, limit }).then((ok) => {
          setSaving(false);
          if (ok) onDone?.();
        });
      }}
    >
      <div>
        <Choices
          label={info.tier === null || info.tier === "free" ? "Which plan do you have?" : `Google says you have ${TIER_TEXT[info.tier]}. Which one is it?`}
          value={plan ?? ""}
          options={(all ? [...likely, ...others] : likely).map((p) => ({ value: p, label: PLANS[p].title, about: PLANS[p].units ? `${unitsText(PLANS[p].units)} units a month` : "Such as units you bought once" }))}
          onChange={(p) => {
            choose(p as PlanId);
            type(null);
          }}
        />
        <p className="facts">
          {!all && (
            <button type="button" className="link" onClick={() => showAll(true)}>
              Show all plans
            </button>
          )}
          {plan && !asks && (
            <button type="button" className="link" onClick={() => type(String(usual))}>
              Mine has another number of units
            </button>
          )}
        </p>
      </div>
      {asks && (
        <div className="field">
          <label htmlFor={`${id}-units`}>Units a month</label>
          <p>
            <a className="link" href={COLAB} target="_blank" rel="noreferrer noopener">
              Colab
            </a>{" "}
            shows them under Settings, Subscription.
          </p>
          <input id={`${id}-units`} inputMode="numeric" autoComplete="off" value={typed ?? ""} placeholder="100" onChange={(e) => type(e.target.value)} />
        </div>
      )}
      {units >= 1 && (
        <div className="share">
          <label htmlFor={`${id}-part`}>
            How much may the team use?
            <b>
              {unitsText(limit)} of {unitsText(units)} units
            </b>
          </label>
          <input id={`${id}-part`} type="range" min={5} max={100} step={5} value={part} style={{ "--done": `${((part - 5) / 95) * 100}%` } as CSSProperties} aria-valuetext={`${unitsText(limit)} of ${unitsText(units)} units`} onChange={(e) => setPart(Number(e.target.value))} />
          <p className="facts">Larger cards use units up faster. Every month, that is one of these:</p>
          <Hours units={limit} cards={info.cards} />
        </div>
      )}
      <button type="submit" className="primary wide" disabled={saving} aria-disabled={missing !== null}>
        {saving ? "One moment" : (missing ?? button)}
      </button>
      {onDone && (
        <button type="button" className="link" onClick={onDone}>
          Go back without a change
        </button>
      )}
    </form>
  );
}

function SignInAgain({ info, ask }: { info: GpuInfo; ask: Do }) {
  const [leaving, setLeaving] = useState(false);
  if (leaving) return <Leave ask={ask} onBack={() => setLeaving(false)} />;
  return (
    <>
      <h3>Google has ended the sign-in</h3>
      <p>That happens after half a year without use, or when you remove EverLoop from your Google account. Your team works without graphics cards until you sign in again. Your plan and your limit are still here.</p>
      <SignIn info={info} />
      <button type="button" className="link" onClick={() => setLeaving(true)}>
        Disconnect Google
      </button>
    </>
  );
}

function Connected({ info, ask }: { info: GpuInfo; ask: Do }) {
  const [at, setAt] = useState<"plan" | "try" | "leave" | null>(null);
  const [busy, setBusy] = useState(false);
  const back = () => setAt(null);
  const left = Math.max(0, info.limit! - info.used);
  const out = left < LEAST_UNITS;
  if (at === "plan") return <PlanForm info={info} ask={ask} button="Save" onDone={back} />;
  if (at === "leave") return <Leave ask={ask} onBack={back} />;
  if (at === "try") {
    return (
      <Confirm
        question="Start a small machine at Google, to see that it works? It runs for about two minutes and uses less than one unit of your plan."
        yes="Yes, try it"
        onNo={back}
        onYes={() => {
          back();
          void ask({ action: "gpu-try" });
        }}
      />
    );
  }
  return (
    <>
      <section>
        <div className="meter" data-reached={out}>
          <p>
            <span>Used by the team this month</span>
            <span>
              <b>{unitsText(info.used)}</b> of {unitsText(info.limit!)} units
            </span>
          </p>
          <span className="bar">
            <i style={{ width: `${Math.min(100, (info.used / info.limit!) * 100)}%` }} />
          </span>
          {out && <small>Used up. The team works without graphics cards until next month{info.limit! < info.units! ? ", or until you raise the limit" : ""}.</small>}
        </div>
        {out ? null : info.cards.length ? (
          <>
            <p className="facts">Left for the team, as one of these:</p>
            <Hours units={left} cards={info.cards} />
          </>
        ) : (
          <p className="facts">Google offers this account no graphics cards right now.</p>
        )}
      </section>

      {info.running.length > 0 && (
        <section>
          <h3>Running now</h3>
          <ul className="machines">
            {info.running.map((m) => (
              <li key={m.id}>
                <span>
                  <b>{CARDS[m.card]?.title ?? m.card}</b> for {m.by ? nameOf(m.by) : "your try"}
                </span>
                <small>{minutes(Date.now() - Date.parse(m.since))}</small>
              </li>
            ))}
          </ul>
          {!info.trying && (
            <button
              type="button"
              className="wide"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void ask({ action: "gpu-stop" }).then(() => setBusy(false));
              }}
            >
              {busy ? "One moment" : info.running.length > 1 ? "Stop them" : "Stop it"}
            </button>
          )}
        </section>
      )}

      <fieldset className="checks">
        <legend>Floors that may use it</legend>
        <p>Whoever runs programs there can start a machine. A team gets a change in a free update, offered before its next session.</p>
        {info.floors.map((f) => (
          <label key={f.id}>
            <input type="checkbox" checked={f.on} disabled={busy} onChange={() => void ask({ action: "gpu-floors", floors: info.floors.filter((x) => (x.id === f.id ? !x.on : x.on)).map((x) => x.id) })} />
            {f.name}
          </label>
        ))}
      </fieldset>

      <section>
        {info.trying ? (
          <Waiting>Google is starting a small machine. That takes a minute or two.</Waiting>
        ) : (
          <>
            {info.tried && (
              <p className="works" role="status">
                <Check size={17} strokeWidth={2.4} aria-hidden />
                {info.tried}
              </p>
            )}
            {info.cards.length > 0 && !out && (
              <button type="button" className={info.used || info.tried ? "wide" : "primary wide"} onClick={() => setAt("try")}>
                {info.tried ? "Try it again" : "Try whether it works"}
              </button>
            )}
          </>
        )}
        <button type="button" className="wide" onClick={() => setAt("plan")}>
          Change the plan or the limit
        </button>
        <button type="button" className="link" onClick={() => setAt("leave")}>
          Disconnect Google
        </button>
      </section>
      <p className="facts">
        {PLANS[info.plan!].title}, {unitsText(info.units!)} units a month. EverLoop counts how long machines ran, so its numbers are close, not exact.{" "}
        <a className="link" href={COLAB} target="_blank" rel="noreferrer noopener">
          Colab
        </a>{" "}
        shows the exact balance under Settings, Subscription.
      </p>
    </>
  );
}

const Leave = ({ ask, onBack }: { ask: Do; onBack(): void }) => (
  <Confirm question="Disconnect Google? Your team can use no graphics cards then. EverLoop, Google and Anthropic forget the sign-in." yes="Yes, disconnect" danger onNo={onBack} onYes={() => void ask({ action: "gpu-disconnect" }).then(onBack)} />
);
