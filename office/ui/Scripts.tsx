import { Check, ClipboardList, MessageCircle, Plus, Undo2, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { clockOf } from "../../src/desk/clock.ts";
import type { FloorInfo, ScriptInfo } from "../server/types.ts";
import { whenText } from "../world/when.ts";
import { readList } from "./api.ts";
import { Loaded, Menu, nameOf, useWatched } from "./bits.tsx";
import { jobOn } from "./builds.tsx";
import { useOffice } from "./context.ts";
import { Confirm, SendButton, TextField } from "./forms.tsx";
import { From } from "./Posts.tsx";

/** Scripts for videos: the team hands them in, and the owner reads them before anything is made. */

export const useScripts = (floor: FloorInfo) => useWatched(() => readList("scripts", { floor: floor.id }), `scripts ${floor.id}`);

export type ScriptTab = "read" | "approved";
const TABS: Array<{ id: ScriptTab; label: string; states: Array<ScriptInfo["state"]> }> = [
  { id: "read", label: "To read", states: ["read", "changing"] },
  { id: "approved", label: "Approved", states: ["approved", "making"] },
];

const long = (seconds: number) => (seconds < 100 ? `${Math.round(seconds)} seconds` : `${clockOf(seconds)} minutes`);
const factsOf = (s: ScriptInfo) => [s.seconds && long(s.seconds), `${s.shots.length} shot${s.shots.length === 1 ? "" : "s"}`].filter(Boolean).join(", ");

export function Scripts({ floor, tab }: { floor: FloorInfo; tab: ScriptTab }) {
  const { state, go, swap } = useOffice();
  const { value: info, loaded } = useScripts(floor);
  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  const { states } = TABS.find((t) => t.id === tab)!;
  const shown = info.scripts.filter((s) => states.includes(s.state)).sort((a, b) => states.indexOf(a.state) - states.indexOf(b.state));
  // One job can have handed in several, and they are made together.
  const jobs = tab === "approved" ? [...new Set(shown.flatMap((s) => (s.state === "approved" && s.job ? s.job : [])))] : [];
  return (
    <>
      <div className="tabs">
        {TABS.map((t) => {
          const count = info.scripts.filter((s) => s.state === t.states[0]).length;
          return (
            <button type="button" key={t.id} aria-pressed={t.id === tab} onClick={() => swap({ at: "scripts", tab: t.id })}>
              {t.label}
              {count > 0 && ` ${count}`}
            </button>
          );
        })}
      </div>
      {tab === "read" &&
        info.problems.map((text) => (
          <p className="note" role="alert" key={text}>
            {text}
          </p>
        ))}
      {jobs.map((job) => (
        <Make key={job} scripts={shown.filter((s) => s.job === job && s.state === "approved")} of={jobs.length > 1 ? job : undefined} />
      ))}
      {shown.length ? (
        <ul className="papers">
          {shown.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => go({ at: "script", id: s.id })}>
                <b>{s.title}</b>
                <q>{s.shots.find((x) => x.say)?.say ?? s.shots[0]!.see}</q>
                <small>{s.state === "changing" ? "The team is changing it" : `${factsOf(s)}${s.when ? `, for ${whenText(s.when, state.timeZone).replace(/^on /, "")}` : ""}${s.state === "making" ? (s.running ? ", being made" : ", given to the team") : ""}`}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>{tab === "approved" ? "Nothing is approved yet." : info.scripts.length ? "You have read everything." : "New scripts appear here, for you to read before anything is made."}</p>
      )}
      {tab === "read" && !shown.length && <Menu entries={[{ label: jobOn(floor).start, icon: Plus, onChoose: () => go({ at: "new-build" }) }]} />}
    </>
  );
}

/** Making costs money, so the amount and the last yes come on the next page. A team that is at work has both already. */
function Make({ scripts, of }: { scripts: ScriptInfo[]; of?: string }) {
  const { go, act, busy } = useOffice();
  const { job, planning, running } = scripts[0]!;
  const ids = scripts.map((s) => s.id);
  if (running && planning) return <p>As soon as the team has stopped, you can let it make {ids.length === 1 ? "the video" : "the videos"}.</p>;
  return (
    <button
      type="button"
      className="primary wide"
      disabled={busy}
      onClick={() => (running ? void act({ action: "script-make", ids }, "stay") : go({ at: "answer", name: job!, kind: planning ? "approve" : "more", approved: !planning, scripts: ids }))}
    >
      {ids.length === 1 ? "Let the team make the video" : `Let the team make these ${ids.length} videos`}
      {of && ` for ${nameOf(of)}`}
    </button>
  );
}

/** `children` gets the script, also when it changed meanwhile. */
function WithScript({ floor, id, children }: { floor: FloorInfo; id: string; children(script: ScriptInfo, refresh: () => Promise<void>, all: ScriptInfo[]): ReactNode }) {
  const { value, loaded, refresh } = useScripts(floor);
  if (!value) return <Loaded from={loaded}>{() => null}</Loaded>;
  const script = value.scripts.find((s) => s.id === id);
  if (!script) return loaded.value ? <p>This script is not here any more. The team may have handed in a better one.</p> : <p className="loading">Loading</p>;
  return <>{children(script, refresh, value.scripts)}</>;
}

/** `inside`: on the page of the job it belongs to. */
export function ScriptView({ floor, id, inside }: { floor: FloorInfo; id: string; inside?: true }) {
  return (
    <WithScript floor={floor} id={id}>
      {(s, refresh, all) => (
        <>
          <div className="words">
            <h3>{s.title}</h3>
            <p>{factsOf(s)}</p>
          </div>
          <Deciding script={s} inside={inside} refresh={refresh} together={all.filter((x) => x.job === s.job && x.state === "approved")} />
          {s.note && <From by={s.by} note={s.note} floor={floor.id} />}
          <ol className="shots">
            {s.shots.map((x, i) => (
              <li key={i}>
                <time>{x.at === null ? i + 1 : clockOf(x.at)}</time>
                <div>
                  {x.say && <p>{x.say}</p>}
                  {x.see && <small>{x.see}</small>}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </WithScript>
  );
}

function Deciding({ script: s, inside, refresh, together }: { script: ScriptInfo; inside?: true; refresh(): Promise<void>; /** The approved ones of the same job. */ together: ScriptInfo[] }) {
  const { go, act, busy } = useOffice();
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState("");
  const { id } = s;
  const mark = (action: "script-yes" | "script-back") => void act({ action, id }, "stay").then(refresh);
  const change = s.job !== null && {
    label: "Ask for changes",
    icon: MessageCircle,
    onChoose: () => (s.running ? setAsking(true) : go({ at: "answer", name: s.job!, kind: "change", approved: !s.planning, script: id })),
  };
  const drop = { label: "Do not make it", icon: X, onChoose: () => go({ at: "script-drop", id }) };
  const job = s.job !== null && !inside && { label: "The job it belongs to", hint: nameOf(s.job), icon: ClipboardList, onChoose: () => go({ at: "build", name: s.job! }) };
  if (asking) {
    return (
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void act({ action: "script-tell", id, text }, "stay").then((ok) => (ok ? (setAsking(false), refresh()) : undefined));
        }}
      >
        <TextField label="What should change?" hint="The team is at work and reads it at its next step." long={4} value={text} onChange={setText} />
        <SendButton label="Send" missing={text.trim() ? null : "Say what should change"} />
        <button type="button" className="link" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </form>
    );
  }
  switch (s.state) {
    case "read":
      return (
        <>
          <button type="button" className="primary wide" disabled={busy} onClick={() => mark("script-yes")}>
            {busy ? "One moment" : "Approve it"}
          </button>
          <Menu entries={[change, drop, job]} />
        </>
      );
    case "changing":
      return (
        <>
          <p>You asked for changes. When the team hands it in again, the new script takes the place of this one.</p>
          <Menu entries={[{ label: "Take it as it is", icon: Undo2, onChoose: () => mark("script-back") }, drop, job]} />
        </>
      );
    case "approved":
      return (
        <>
          <Approved>You approved it.{!s.job && " The job it belongs to is gone."}</Approved>
          {s.job && <Make scripts={together} />}
          <Menu entries={[change, drop, job]} />
        </>
      );
    case "making":
      return (
        <>
          <Approved>{s.running ? "The team is making the video from it." : "The team has it, to make the video."}</Approved>
          <Menu entries={[change, job]} />
        </>
      );
  }
}

const Approved = ({ children }: { children: ReactNode }) => (
  <p className="up">
    <Check size={14} strokeWidth={3} aria-hidden />
    <span>{children}</span>
  </p>
);

export function DropScript({ floor, id }: { floor: FloorInfo; id: string }) {
  const { act, back, open } = useOffice();
  return (
    <WithScript floor={floor} id={id}>
      {(s) => <Confirm question={`Take "${s.title}" off the list? Nothing is made from it.`} yes="Yes, take it off" onNo={back} onYes={() => void act({ action: "script-drop", id }, "stay").then((ok) => ok && open({ at: "scripts", tab: "read" }))} />}
    </WithScript>
  );
}
