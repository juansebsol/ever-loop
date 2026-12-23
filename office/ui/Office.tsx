"use client";

import { ArrowLeft, BookOpen, FlaskConical, Hammer, MessageCircle, Pause, Play, RotateCw, SlidersHorizontal, Sparkles, Timer, Users, X } from "lucide-react";
import { Component, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Scene } from "../scene/Scene.tsx";
import type { Thing } from "../scene/Room.tsx";
import type { Action } from "../server/actions.ts";
import type { FeedItem, OfficeState, SessionInfo } from "../server/types.ts";
import { Stage, type Replay, type Seen } from "../world/stage.ts";
import { readState, readStory, send } from "./api.ts";
import { clock, day, minutes, Portrait, usd, usdShort } from "./bits.tsx";
import { OfficeProvider, type OfficeTools, type View } from "./context.ts";
import { Panel, titleOf } from "./Panel.tsx";

const ASK_EVERY_MS = 3_000;
const PANEL = 460;

/** The keyboard goes on where the owner looks. */
const takeFocus = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const m = matchMedia(query);
      m.addEventListener("change", changed);
      return () => m.removeEventListener("change", changed);
    },
    () => matchMedia(query).matches,
  );
}

export function Office() {
  const [stage] = useState(() => new Stage());
  const [, changed] = useState(0);
  const redraw = useCallback(() => changed((n) => n + 1), []);
  const [views, setViews] = useState<View[]>([]);
  const [notice, setNotice] = useState<{ text: string; wrong: boolean } | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const small = useMedia("(max-width: 820px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const ask = useRef<() => Promise<void>>(async () => {});

  // Ask what is new, but only while someone looks.
  useEffect(() => {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Promise<void> = Promise.resolve();
    const once = async () => {
      try {
        const state = await readState(stage.state?.session?.id ?? null, stage.seq, stop.signal);
        if (stop.signal.aborted) return;
        stage.receive(state);
        setOffline(null);
      } catch (e) {
        if (stop.signal.aborted) return;
        setOffline((e as Error).message);
      }
      redraw();
    };
    const now = () => (last = last.then(once));
    const again = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      void now().then(() => !stop.signal.aborted && (timer = setTimeout(again, ASK_EVERY_MS)));
    };
    ask.current = now;
    again();
    document.addEventListener("visibilitychange", again);
    return () => {
      stop.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [stage, redraw]);

  useEffect(() => {
    if (!notice || notice.wrong) return;
    const t = setTimeout(() => setNotice(null), 9_000);
    return () => clearTimeout(t);
  }, [notice]);

  const { state } = stage;
  const back = useCallback(() => setViews((v) => v.slice(0, -1)), []);
  const open = useCallback((view: View) => setViews([view]), []);

  const act = async (action: Action, after: "close" | "stay" | "back" = "close"): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setNotice(null);
    try {
      const said = await send(action);
      await ask.current();
      setNotice({ text: said, wrong: false });
      if (after === "close") setViews([]);
      if (after === "back") back();
      return true;
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const watch = async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      stage.watch(await readStory(id));
      setViews([]);
    } catch (e) {
      setNotice({ text: (e as Error).message, wrong: true });
    } finally {
      setBusy(false);
      redraw();
    }
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && back();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [back]);

  const view = views.at(-1) ?? null;
  const [dock, setDock] = useState(130);
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const sizes = new ResizeObserver(() => setDock(el.offsetHeight));
    sizes.observe(el);
    return () => sizes.disconnect();
  }, []);
  const insets = useMemo(() => (small ? { top: 130, right: 0, bottom: view ? innerHeight * 0.6 : dock, left: 0 } : { top: 24, right: view ? PANEL : 0, bottom: dock + 10, left: 130 }), [small, view !== null, dock]);

  if (!state) return <p className="opening">{offline ?? "Opening the office"}</p>;

  const session = state.session;
  const running = session?.running ?? false;
  const tools: OfficeTools = { stage, state, session, go: (v) => setViews((all) => [...all, v]), back, act, busy, watch };

  const things: Record<Thing, string> = {
    door: running ? "Raise, wrap up or stop" : "Start something",
    board: "The updates",
    shelf: "The team's notes",
    ideas: "Ideas found so far",
    safe: "Spending per session",
    phone: running ? "Message the team" : "Read",
  };
  const onThing = (thing: Thing) => {
    const notes = session?.topic ?? state.topic?.name;
    if (thing === "door") open({ at: running ? "session" : "start" });
    else if (thing === "board") open({ at: "updates" });
    else if (thing === "shelf") notes && open({ at: "notes", topic: notes });
    else if (thing === "ideas") open({ at: "ideas" });
    else if (thing === "safe") open({ at: "costs" });
    else open({ at: running ? "tell" : "read" });
  };
  const chosen = view?.at === "person" ? view.name : null;

  return (
    <OfficeProvider value={tools}>
      <main className="office" data-panel={view !== null} style={{ "--dock": `${dock}px` } as CSSProperties}>
        <NoPicture>
          <Scene
            stage={stage}
            insets={insets}
            chosen={chosen}
            still={still}
            things={things}
            onChoose={(name) => open({ at: "person", name })}
            onThing={onThing}
            onMessage={(id) => open({ at: "message", id })}
            onChange={redraw}
          />
        </NoPicture>

        <div className="top">
          <Heading stage={stage} state={state} onMessage={(id) => open({ at: "message", id })} onAll={() => open({ at: "updates" })} onAttention={(v) => open(v)} />
          <MoneyCard state={state} watched={stage.replay?.session ?? null} onOpen={() => open({ at: "costs" })} />
        </div>

        <footer className="dock" ref={measure}>
          {stage.replay && <Player stage={stage} replay={stage.replay} timeZone={state.timeZone} redraw={redraw} />}
          <Team people={stage.people} chosen={chosen} onChoose={(name) => open({ at: "person", name })} />
          <nav aria-label="Menu">
            {running ? (
              <Item icon={MessageCircle} label="Message the team" main on={view?.at === "tell"} onClick={() => open({ at: "tell" })} />
            ) : (
              <Item icon={Sparkles} label="Start something" main on={view?.at === "start"} onClick={() => open({ at: "start" })} />
            )}
            {running && <Item icon={Timer} label="Raise, wrap up or stop" on={view?.at === "session"} onClick={() => open({ at: "session" })} />}
            {!running && state.canContinue && <Item icon={RotateCw} label="Continue a session" on={view?.at === "continue"} onClick={() => open({ at: "continue" })} />}
            <Item icon={BookOpen} label="Read" on={views[0]?.at === "read"} onClick={() => open({ at: "read" })} />
            <Item icon={Hammer} label="Builds" on={views[0]?.at === "builds"} badge={state.waiting.length} onClick={() => open({ at: "builds" })} />
            <Item icon={FlaskConical} label="Research" on={views[0]?.at === "research"} onClick={() => open({ at: "research" })} />
            <Item icon={SlidersHorizontal} label="Team and settings" on={views[0]?.at === "team"} onClick={() => open({ at: "team" })} />
          </nav>
        </footer>

        {(notice || offline || state.problem) && (
          <div className="notice" data-wrong={notice?.wrong ?? true} role="status">
            <p>{notice?.text ?? offline ?? state.problem}</p>
            {notice && (
              <button type="button" aria-label="Close this message" onClick={() => setNotice(null)}>
                <X size={18} aria-hidden />
              </button>
            )}
          </div>
        )}

        {view && (
          <aside className="panel" aria-label={titleOf(view, tools)}>
            <header>
              {views.length > 1 && (
                <button type="button" aria-label="Back" onClick={back}>
                  <ArrowLeft size={22} aria-hidden />
                </button>
              )}
              <h2>{titleOf(view, tools)}</h2>
              <button type="button" aria-label="Close" onClick={() => setViews([])}>
                <X size={22} aria-hidden />
              </button>
            </header>
            {/* A new view starts at its top, with empty fields. */}
            <div className="body" key={`${views.length} ${JSON.stringify(view)}`} tabIndex={-1} ref={takeFocus}>
              <Panel view={view} />
            </div>
          </aside>
        )}
      </main>
    </OfficeProvider>
  );
}

function Item({ icon: Icon, label, main, on, badge, onClick }: { icon: typeof Users; label: string; main?: boolean; on: boolean; badge?: number; onClick(): void }) {
  return (
    <button type="button" data-main={main} aria-pressed={on} onClick={onClick}>
      <Icon size={22} aria-hidden />
      <span>{label}</span>
      {badge ? <b aria-label={`${badge} waiting for your answer`}>{badge}</b> : null}
    </button>
  );
}

/** What the team works on, and what it said last. */
function Heading({ stage, state, onMessage, onAll, onAttention }: { stage: Stage; state: OfficeState; onMessage(id: string): void; onAll(): void; onAttention(view: View): void }) {
  const s = stage.session;
  const { replay } = stage;
  const latest = stage.history.filter((f): f is FeedItem & { headline: string } => Boolean(f.headline)).slice(-3).toReversed();
  return (
    <section className="heading">
      <h1>{s ? s.title : (state.topic?.title ?? "EverLoop")}</h1>
      <p>
        {replay ? `Watching the session of ${day(replay.from, state.timeZone)} again` : !s ? "The team has not started yet" : s.running ? `At work for ${minutes(s.workedMs)}` : `${s.ending.charAt(0).toUpperCase()}${s.ending.slice(1)}, ${day(s.createdAt, state.timeZone)}`}
      </p>
      {latest.length > 0 && (
        <ol aria-label="What they said last">
          {latest.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => onMessage(f.id)}>
                <b>
                  {f.who}
                  {f.to && ` to ${f.to}`}
                </b>
                {f.headline}
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="all" onClick={onAll}>
              All updates
            </button>
          </li>
        </ol>
      )}
      {!replay && state.waiting.map((name) => (
        <button type="button" className="attention" key={name} onClick={() => onAttention({ at: "build", name })}>
          The plan for {name} is waiting for your answer
        </button>
      ))}
      {!replay && state.attention && <p className="attention">{state.attention}</p>}
    </section>
  );
}

function MoneyCard({ state: { session, money }, watched, onOpen }: { state: OfficeState; watched: SessionInfo | null; onOpen(): void }) {
  if (!money) return null;
  const cost = !watched && session?.running && session.costUsd !== null && session.capUsd ? { spent: session.costUsd, cap: session.capUsd } : null;
  return (
    <button type="button" className="money" onClick={onOpen}>
      {watched && watched.costUsd !== null && (
        <span className="spent">
          <b>{usd(watched.costUsd)}</b> for this session
        </span>
      )}
      {cost && (
        <>
          <span className="spent">
            <b>{usd(cost.spent)}</b> of {usdShort(cost.cap)}
          </span>
          <span className="bar" data-high={cost.spent / cost.cap > 0.8}>
            <i style={{ width: `${Math.min(100, (cost.spent / cost.cap) * 100)}%` }} />
          </span>
          {session!.lastsMs !== null && <span>Lasts about {minutes(session!.lastsMs)} more</span>}
        </>
      )}
      <span className="limits">
        <span data-over={money.todayUsd > money.dailyUsd}>
          Today <b>{usd(money.todayUsd)}</b> of {usdShort(money.dailyUsd)}
        </span>
        <span>
          This month <b>{usd(money.monthUsd)}</b> of {usdShort(money.monthlyUsd)}
        </span>
      </span>
    </button>
  );
}

const STATE_TEXT = { working: "Working", waiting: "Waiting for the others", done: "Resting" };
export const doingOf = (p: Seen) => (p.stopped ? "Stopped at the cap" : p.state === "working" && p.doing ? p.doing : STATE_TEXT[p.state]);

function Team({ people, chosen, onChoose }: { people: Seen[]; chosen: string | null; onChoose(name: string): void }) {
  // Who is at work comes first. Everyone else keeps their order.
  const sorted = people.toSorted((a, b) => Number(b.role === "manager") - Number(a.role === "manager") || Number(a.state === "done") - Number(b.state === "done"));
  return (
    <ul className="team" aria-label="The team">
      {sorted.map((p) => (
        <li key={p.name}>
          <button type="button" aria-pressed={p.name === chosen} data-state={p.state} onClick={() => onChoose(p.name)}>
            <Portrait name={p.name} role={p.role} />
            <span>
              <b>{p.name}</b>
              <small>{doingOf(p)}</small>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** For a session that is watched again. */
function Player({ stage, replay, timeZone, redraw }: { stage: Stage; replay: Replay; timeZone: string; redraw(): void }) {
  // The time runs on without anything happening, so the slider asks for it.
  useEffect(() => {
    const t = setInterval(redraw, 250);
    return () => clearInterval(t);
  }, [redraw]);
  const { at, from, to, playing, speed } = replay;
  return (
    <section className="player" aria-label="Watch again">
      <button type="button" aria-label={playing ? "Pause" : "Play"} onClick={() => (stage.play(!playing), redraw())}>
        {playing ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
      </button>
      <time>{clock(at, timeZone)}</time>
      <input type="range" aria-label="Moment of the session" min={from} max={to} step={1000} value={at} onChange={(e) => (stage.seek(Number(e.target.value)), redraw())} />
      <div className="speeds" role="group" aria-label="Speed">
        {[1, 2, 4].map((n) => (
          <button type="button" key={n} aria-pressed={speed === n} onClick={() => (stage.speed(n), redraw())}>
            {n}x
          </button>
        ))}
      </div>
      <button type="button" onClick={() => (stage.backToNow(), redraw())}>
        Back to now
      </button>
    </section>
  );
}

/** Without 3D graphics everything else still works. */
class NoPicture extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <p className="opening">This browser cannot draw the office in 3D. The team and the menus below work without it.</p> : this.props.children;
  }
}
