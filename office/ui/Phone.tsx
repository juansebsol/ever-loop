import { ArrowUp, AudioLines, BatteryFull, Check, ChevronDown, ChevronLeft, Hand, Mic, MicOff, Phone as Handset, PhoneOff, SlidersHorizontal, Wifi, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PhoneInfo, PhoneMessage } from "../server/types.ts";
import { calledOn, colorOf } from "../world/look.ts";
import { pictureAt } from "./api.ts";
import { clock, day, Portrait, Prose, usd } from "./bits.tsx";
import type { Call, CallState } from "./call.ts";
import { useOffice } from "./context.ts";
import { Confirm } from "./forms.tsx";
import { useLine } from "./line.ts";
import { doingOf, everybody } from "./Office.tsx";
import { Picture } from "./Picture.tsx";

/** The owner's phone: everybody on the floor, what was written, and calls. */

export function Phone({ view }: { view: { at: "phone" } | { at: "chat" | "call"; name: string } }) {
  const { floor, back, open, close, deep } = useOffice();
  const line = useLine();
  const { call } = line;
  useEffect(() => {
    if (!floor) return;
    void line.read(floor.id).catch(() => {});
    void line.readVoices(floor.id).catch(() => {});
  }, [floor?.id]);

  const calling = view.at === "call" && call?.who === view.name;
  const home = () => (view.at === "phone" ? close() : open({ at: "phone" }));
  return (
    <div className="phone" data-dark={calling} style={calling ? ({ "--role": colorOf(call.kind) } as CSSProperties) : undefined}>
      <StatusBar />
      {call && !calling && call.state !== "over" && (
        <button type="button" className="return" onClick={() => open({ at: "call", name: call.who })}>
          Back to the call with <Callee call={call} />, <Lasted call={call} />
        </button>
      )}
      {!floor && !calling ? (
        <p className="nobody">Go to a floor to see who works there.</p>
      ) : calling ? (
        <OnCall call={call} />
      ) : view.at === "phone" ? (
        <Contacts />
      ) : (
        <Chat key={`${floor!.id} ${view.name}`} name={view.name} onBack={() => (deep ? back() : open({ at: "phone" }))} />
      )}
      <button type="button" className="home" aria-label={view.at === "phone" ? "Put the phone away" : "All contacts"} onClick={home} />
    </div>
  );
}

function StatusBar() {
  const { state } = useOffice();
  return (
    <div className="status">
      <time>{clock(Date.now(), state.timeZone).replace(/ [AP]M$/, "")}</time>
      <i aria-hidden />
      <span aria-hidden>
        <Wifi size={16} strokeWidth={2.4} />
        <BatteryFull size={22} strokeWidth={1.7} />
      </span>
    </div>
  );
}

/** Calls somebody, or says first that there are no voices yet. */
export function useRing(): (who: string) => void {
  const { stage, floor, session, go } = useOffice();
  const line = useLine();
  return (who) => {
    const kind = everybody(stage, floor).find((p) => p.name === who);
    if (!floor || !kind) return;
    if (line.call?.who === who && line.call.floor === floor.id && line.call.state !== "over") return go({ at: "call", name: who });
    if (line.voices.get(floor.id)?.engine === null) return go({ at: "voices" });
    line.ring({ floor: floor.id, session: session?.id ?? null, who, kind });
    go({ at: "call", name: who });
  };
}

/** Only the list itself moves, and nothing is returned: what browsers return here, React would take for something else. */
function toEnd(end: HTMLElement | null): void {
  const list = end?.parentElement;
  if (list) list.scrollTop = list.scrollHeight;
}

// ---- Everybody ----

function Contacts() {
  const { stage, state, floor, go, close } = useOffice();
  const line = useLine();
  const ring = useRing();
  const info = line.info.get(floor!.id);
  const people = everybody(stage, floor);
  const last = (name: string) => info?.messages.findLast((m) => m.with === name);
  return (
    <section className="app">
      <header>
        <h2>{floor!.name}</h2>
        <button type="button" className="plain" aria-label="Voices for calls" title="Voices for calls" onClick={() => go({ at: "voices" })}>
          <SlidersHorizontal size={18} strokeWidth={1.8} aria-hidden />
        </button>
        <button type="button" className="plain" aria-label="Put the phone away" onClick={close}>
          <X size={19} strokeWidth={1.8} aria-hidden />
        </button>
      </header>
      <ul className="contacts">
        {people.map((p) => {
          const m = last(p.name);
          const w = line.writing.get(`${floor!.id}/${p.name}`);
          return (
            <li key={p.name}>
              <button type="button" onClick={() => go({ at: "chat", name: p.name })}>
                <Portrait name={p.name} kind={p} state={p.state} size={50} />
                <span>
                  <b>{calledOn(floor)(p.name)}</b>
                  {m && <time>{when(m.at, state.timeZone)}</time>}
                  <small>{w && !w.problem ? "Writing" : m ? `${m.from === "owner" ? "You: " : ""}${plain(m.text)}` : doingOf(p)}</small>
                </span>
              </button>
              <button type="button" className="ring" aria-label={`Call ${calledOn(floor)(p.name)}`} title={`Call ${calledOn(floor)(p.name)}`} onClick={() => ring(p.name)}>
                <Handset size={18} strokeWidth={1.9} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      {info && info.todayUsd > 0 && <p className="spent">The phone cost {info.todayUsd < 0.01 ? "less than a cent" : usd(info.todayUsd)} today.</p>}
    </section>
  );
}

const plain = (text: string) => text.replace(/[*_`#]+/g, "").replace(/\s+/g, " ");

function when(at: string, timeZone: string): string {
  return day(at, timeZone) === day(Date.now(), timeZone) ? clock(at, timeZone) : day(at, timeZone).replace(/^\w+, /, "");
}

// ---- One chat ----

const STARTS = ["What did you do last?", "What worries you most right now?", "What should I look at first?"];

function Chat({ name, onBack }: { name: string; onBack(): void }) {
  const { stage, state, floor, session, go } = useOffice();
  const line = useLine();
  const ring = useRing();
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const info = line.info.get(floor!.id);
  const key = `${floor!.id}/${name}`;
  const w = line.writing.get(key);
  const person = everybody(stage, floor).find((p) => p.name === name);
  const messages = info?.messages.filter((m) => m.with === name) ?? [];
  const last = messages.at(-1);
  const broke = info !== undefined && info.leftUsd < info.leastUsd;
  const busy = w !== undefined && !w.problem;

  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  // The newest is always in sight.
  useLayoutEffect(() => toEnd(end.current), [messages.length, w?.said.length, w?.problem, broke]);

  const say = async (what: string) => {
    if (!what.trim() || busy) return;
    setText("");
    if (!(await line.text({ floor: floor!.id, session: session?.id ?? null, who: name, text: what.trim() }))) setText((now) => now || what);
  };

  return (
    <section className="app chat">
      <header>
        <button type="button" className="plain" aria-label="Back" onClick={onBack}>
          <ChevronLeft size={24} strokeWidth={1.9} aria-hidden />
        </button>
        <button type="button" className="who" onClick={() => go({ at: "person", name })}>
          {person && <Portrait name={name} kind={person} state={person.state} size={38} />}
          <span>
            <h2>{calledOn(floor)(name)}</h2>
            <small>{person ? doingOf(person) : "Does not work here any more"}</small>
          </span>
        </button>
        {person && (
          <button type="button" className="ring" aria-label={`Call ${name}`} title={`Call ${name}`} onClick={() => ring(name)}>
            <Handset size={18} strokeWidth={1.9} aria-hidden />
          </button>
        )}
      </header>
      <div className="talk">
        <p className="about">
          {session ? `${name} answers from their notes: what they did, said and read in ${session.running ? "this session" : "the last session"}. Nobody is interrupted, and nothing changes until you pass it on.` : `Nothing was done on this floor yet, so ${name} only knows their job.`}
        </p>
        {grouped(messages).map((g, i, all) => (
          <Stretch key={g.id} at={g.messages[0]!.at} before={all[i - 1]?.messages.at(-1)!.at} timeZone={state.timeZone}>
            {g.call ? <PastCall messages={g.messages} fresh={i === all.length - 1} /> : g.messages.map((m) => <Said key={m.id} m={m} />)}
          </Stretch>
        ))}
        {w && !(last?.from === "owner" && last.text === w.text) && !(w.problem && text === w.text) && (
          <div className="said-by" data-owner>
            <p>{w.text}</p>
          </div>
        )}
        {busy && (
          <div className="said-by">
            {w.said ? (
              <Prose>{w.said}</Prose>
            ) : (
              <span className="dots" role="status" aria-label={`${name} is writing`}>
                <i />
                <i />
                <i />
              </span>
            )}
          </div>
        )}
        {w?.problem && !broke && (
          <p className="trouble" role="alert">
            {w.problem}
          </p>
        )}
        {info && !messages.length && !w && !broke && person && (
          <div className="openers">
            {STARTS.map((s) => (
              <button type="button" key={s} onClick={() => void say(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        <div ref={end} />
      </div>
      {broke ? (
        <MoreMoney info={info} />
      ) : (
        person && (
          <form
            className="write"
            onSubmit={(e) => {
              e.preventDefault();
              void say(text);
            }}
          >
            <textarea
              ref={field}
              rows={1}
              aria-label={`Message to ${name}`}
              placeholder="Message"
              value={text}
              maxLength={4000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                void say(text);
              }}
            />
            <button type="submit" className="send" aria-label="Send" aria-disabled={!text.trim() || busy}>
              <ArrowUp size={18} strokeWidth={2.2} aria-hidden />
            </button>
          </form>
        )
      )}
    </section>
  );
}

interface Group {
  id: string;
  call?: string;
  messages: PhoneMessage[];
}

/** Everything that was said in one call stands together. */
function grouped(messages: readonly PhoneMessage[]): Group[] {
  const groups: Group[] = [];
  for (const m of messages) {
    const last = groups.at(-1);
    if (last && last.call === m.call) last.messages.push(m);
    else groups.push({ id: m.id, call: m.call, messages: [m] });
  }
  return groups;
}

const PAUSE_MS = 30 * 60_000;

/** With the time above it, when some has passed. */
function Stretch({ at, before, timeZone, children }: { at: string; before: string | undefined; timeZone: string; children: ReactNode }) {
  const pause = !before || Date.parse(at) - Date.parse(before) > PAUSE_MS;
  const today = day(at, timeZone) === day(Date.now(), timeZone);
  return (
    <>
      {pause && (
        <time className="when">
          {today ? "Today" : day(at, timeZone)}, {clock(at, timeZone)}
        </time>
      )}
      {children}
    </>
  );
}

function Said({ m }: { m: PhoneMessage }) {
  return (
    <>
      <div className="said-by" data-owner={m.from === "owner" || undefined}>
        {m.from === "owner" ? <p>{m.text}</p> : <Prose>{m.text}</Prose>}
        {m.picture && <Shown picture={m.picture} name={m.with} />}
      </div>
      {m.passOn && <PassOn m={m} />}
    </>
  );
}

function Shown({ picture, name }: { picture: NonNullable<PhoneMessage["picture"]>; name: string }) {
  const { stage, go } = useOffice();
  const src = pictureAt(picture.session, picture.id);
  const image = <Picture src={src} alt={picture.title.split("/").at(-1)!} as="thumb" />;
  // Their computer shows only what belongs to the session that is on screen.
  return stage.session?.id === picture.session ? (
    <button type="button" className="shown" title={`Open ${name}'s computer`} onClick={() => go({ at: "screen", name })}>
      {image}
    </button>
  ) : (
    <a className="shown" href={src} target="_blank" rel="noreferrer">
      {image}
    </a>
  );
}

/** What was decided goes to the manager only from here, in the owner's words. */
function PassOn({ m }: { m: PhoneMessage }) {
  const { floor, session, state, act, busy } = useOffice();
  const line = useLine();
  const [text, setText] = useState(m.passOn!);
  if (m.passedOn) {
    return (
      <p className="passed">
        <Check size={15} strokeWidth={2.4} aria-hidden />
        {m.passedOn.to === "manager" ? "Passed on to the manager" : "Saved for the next session"}, {clock(m.passedOn.at, state.timeZone)}
      </p>
    );
  }
  if (!session || !floor) return null;
  return (
    <form
      className="pass-on"
      onSubmit={async (e) => {
        e.preventDefault();
        if (text.trim() && (await act({ action: "phone-pass", floor: floor.id, message: m.id, session: session.id, text }, "stay"))) await line.read(floor.id);
      }}
    >
      <label>
        For the manager
        <textarea rows={2} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
      </label>
      <button type="submit" disabled={busy || !text.trim()}>
        {session.running ? "Pass on to the manager" : "Save for the next session"}
      </button>
    </form>
  );
}

function PastCall({ messages, fresh }: { messages: PhoneMessage[]; fresh: boolean }) {
  const [open, setOpen] = useState(fresh);
  const minutes = Math.max(1, Math.round((Date.parse(messages.at(-1)!.at) - Date.parse(messages[0]!.at)) / 60_000));
  return (
    <div className="past-call">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Handset size={15} strokeWidth={2} aria-hidden />
        <b>Call</b> {minutes} min
        <ChevronDown size={16} strokeWidth={2} aria-hidden />
      </button>
      {open ? messages.map((m) => <Said key={m.id} m={m} />) : messages.filter((m) => m.passOn).map((m) => <PassOn key={m.id} m={m} />)}
    </div>
  );
}

const MORE_USD = 1;

function MoreMoney({ info }: { info: PhoneInfo }) {
  const { state, floor, act } = useOffice();
  const line = useLine();
  const [asking, setAsking] = useState(false);
  const more = Math.min(MORE_USD, Math.floor(info.mayAddUsd * 100) / 100);
  const daily = state.building?.dailyUsd;
  if (more < 0.5) return <p className="broke">Your limit for the month is reached, so nobody can answer. You can raise it under Settings, Spending.</p>;
  if (!asking) {
    return (
      <div className="broke">
        <p>What may be spent today is used up or set aside for sessions at work, so nobody can answer.</p>
        <button type="button" onClick={() => setAsking(true)}>
          Allow {usd(more)} more
        </button>
      </div>
    );
  }
  return (
    <div className="broke">
      <Confirm
        question={`Let the phone spend up to ${usd(more)} more today${daily === undefined ? "" : `, over your daily limit of ${usd(daily)}`}?`}
        yes={`Yes, ${usd(more)}`}
        no="No"
        onNo={() => setAsking(false)}
        onYes={async () => {
          if (await act({ action: "phone-money", usd: more }, "stay")) await line.read(floor!.id);
        }}
      />
    </div>
  );
}

// ---- A call ----

const STATES: Record<CallState, string> = { ringing: "Ringing", listening: "Listening", hearing: "Listening", thinking: "Thinking", speaking: "Speaking", over: "Call ended" };
export const stateOf = (call: Call) => (call.muted && (call.state === "listening" || call.state === "hearing") ? "You are muted" : STATES[call.state]);

/** How long it has been going on, second by second. */
export function Lasted({ call }: { call: Call }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const s = call.since === null ? 0 : Math.floor((Date.now() - call.since) / 1000);
  return (
    <time>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </time>
  );
}

function OnCall({ call }: { call: Call }) {
  const { floor, open, go } = useOffice();
  const line = useLine();
  const ring = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const over = call.state === "over";
  const voices = line.voices.get(call.floor);
  const chat = () => {
    void line.hangUp();
    open(floor?.id === call.floor ? { at: "chat", name: call.who } : { at: "phone" });
  };

  // How loud somebody is changes with every picture, so it goes around React.
  useEffect(() => {
    let next = requestAnimationFrame(function show() {
      ring.current?.style.setProperty("--loud", call.loudness.toFixed(3));
      next = requestAnimationFrame(show);
    });
    return () => cancelAnimationFrame(next);
  }, [call]);
  useLayoutEffect(() => toEnd(end.current), [call.lines.length, call.lines.at(-1)?.text.length, call.lines.at(-1)?.message]);

  return (
    <section className="app on-call" data-state={call.state}>
      <div className="face" ref={ring}>
        <Portrait name={call.who} kind={call.kind} state="working" size={128} />
      </div>
      <h2>
        <Callee call={call} />
      </h2>
      <p role="status">
        {stateOf(call)}
        {call.since !== null && !over && (
          <>
            , <Lasted call={call} />
          </>
        )}
      </p>
      {over ? (
        <div className="ended">
          <p>{call.problem}</p>
          {voices?.engine === null ? (
            <button type="button" onClick={() => (void line.hangUp(), go({ at: "voices" }))}>
              Choose voices
            </button>
          ) : (
            <button type="button" onClick={chat}>
              Go to the chat
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="lines">
            {call.lines.map((l, i) => (
              <div key={i} data-owner={l.from === "owner" || undefined}>
                <p>{l.text}</p>
                {l.message?.picture && <Shown picture={l.message.picture} name={call.who} />}
                {l.message?.passOn && floor?.id === call.floor && <PassOn m={line.info.get(call.floor)?.messages.find((m) => m.id === l.message!.id) ?? l.message} />}
              </div>
            ))}
            {call.changedVoices && <p className="trouble">ElevenLabs could not go on, so the free voices took over.</p>}
            {call.problem && <p className="trouble">{call.problem}</p>}
            <div ref={end} />
          </div>
          <div className="keys">
            <button type="button" aria-pressed={call.muted} onClick={() => call.mute(!call.muted)}>
              <i>{call.muted ? <MicOff size={23} strokeWidth={1.7} aria-hidden /> : <Mic size={23} strokeWidth={1.7} aria-hidden />}</i>
              {call.muted ? "Muted" : "Mute"}
            </button>
            <button type="button" className="end" onClick={chat}>
              <i>
                <PhoneOff size={25} strokeWidth={1.8} aria-hidden />
              </i>
              Hang up
            </button>
            <button type="button" disabled={call.state !== "speaking"} onClick={() => call.interrupt()}>
              <i>
                <Hand size={22} strokeWidth={1.7} aria-hidden />
              </i>
              Interrupt
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** Who is on the line. It can be somebody on another floor than the one on screen. */
function Callee({ call }: { call: Call }) {
  const { state } = useOffice();
  return calledOn(state.building?.floors.find((f) => f.id === call.floor))(call.who);
}

/** While the owner looks at something else, the call stays in sight. */
export function CallBar() {
  const { open } = useOffice();
  const line = useLine();
  const { call } = line;
  if (!call) return null;
  if (call.state === "over") {
    return (
      <div className="call-bar">
        <span>
          <b>
            <Callee call={call} />
          </b>{" "}
          {call.problem}
        </span>
        <button type="button" className="plain" aria-label="Close" onClick={() => void line.hangUp()}>
          <X size={17} aria-hidden />
        </button>
      </div>
    );
  }
  return (
    <div className="call-bar">
      <button type="button" onClick={() => open({ at: "call", name: call.who })}>
        <AudioLines size={18} strokeWidth={2} aria-hidden />
        <b>
          <Callee call={call} />
        </b>
        <span>
          {stateOf(call)}, <Lasted call={call} />
        </span>
      </button>
      <button type="button" className="end" aria-label="Hang up" title="Hang up" onClick={() => void line.hangUp()}>
        <PhoneOff size={17} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}
