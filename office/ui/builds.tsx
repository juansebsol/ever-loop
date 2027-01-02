import { AudioLines, ChevronDown, FileText, FolderOpen, FolderPlus, MonitorPlay, NotebookText, Plus, ScrollText, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { MENUS, PLACES, PLAY } from "../../src/cli/live/menu.ts";
import type { Speaks } from "../../src/media/voices.ts";
import { freeName, slugOf, titleFrom } from "../../src/names.ts";
import { FIRST_LOOKS_USD, FIRST_USD } from "../../src/people.ts";
import type { Action } from "../server/actions.ts";
import type { FloorInfo, Kind, NewWork, Ready } from "../server/types.ts";
import { addBuildFile, readList } from "./api.ts";
import { Loaded, Menu, nameOf, Portrait, Prose, Sections, usd, usdShort, useLoaded } from "./bits.tsx";
import { useOffice, type Seed, type View } from "./context.ts";
import { Choices, Spend, TextField } from "./forms.tsx";
import { WhoSpeaks } from "./Narrator.tsx";
import { RESULT_ICONS, resultView, Screens } from "./Result.tsx";
import { seeText } from "../world/result.ts";

/** Builds, and starting sessions of any kind. */

/** A floor for websites and apps builds things. Every other one does jobs. */
export const jobOn = (floor: FloorInfo | null) => (floor?.work === "anything" ? { one: "job", many: "Jobs", start: "Give the team a job" } : { one: "build", many: MENUS.builds as string, start: PLACES["build new"].label as string });

/** What the link to try a build is called. */
export const previewOn = (floor: FloorInfo | null): string => (floor?.games ? PLAY : PLACES.preview.label);

/** What a team shows before it makes the rest, if the owner wants to decide in between. */
const FIRST = {
  ideas: { usd: FIRST_USD.ideas, short: "Four ideas first", option: "Show me four ideas first", about: "The team draws four, then stops until you pick one", cost: "How much may the ideas cost at most? You decide about the rest when you have picked one.", ask: "draw four ideas for", note: "The team draws four ideas of the whole page and writes a plan. It builds nothing before you pick one.", button: "Start with four ideas" },
  screens: { usd: FIRST_USD.screens, short: "Three first screens", option: "Show me three first screens", about: "The team designs three, then stops until you pick one", cost: "How much may the first screens cost at most? You decide about the rest when you have picked one.", ask: "design three first screens for", note: "The team designs three first screens and writes a plan. It builds nothing before you pick one.", button: "Start with three first screens" },
  looks: { usd: FIRST_USD.looks, short: "Four looks first", option: "Show me four looks first", about: "The team draws four, then stops until you pick one", cost: "How much may the looks cost at most? You decide about the rest when you have picked one.", ask: "draw four looks for", note: "The team draws four ways the game could look and writes a plan. It builds nothing before you pick one.", button: "Start with four looks" },
  script: { usd: FIRST_USD.plan, short: "Script first", option: "Show me the script first", about: "The team writes and plans, then stops until you say yes", cost: "How much may the script cost at most? You decide about the rest when you have it.", ask: "plan", note: "The team makes nothing before you say yes to the script.", button: "Start with the script" },
  plan: { usd: FIRST_USD.plan, short: "Plan first", option: "Show me the plan first", about: "The team plans, then stops until you say yes", cost: "How much may the plan cost at most? You decide about the rest when you have it.", ask: "plan", note: "The team makes nothing before you say yes to the plan.", button: "Start with the plan" },
} as const;
/** Four ideas are drawn, and that costs money at the service. Looks for a game can be drawn with code, too. Nothing else that comes first costs any. */
const forFirst = (first: keyof typeof FIRST, media: Ready["media"]) => (!media ? null : first === "ideas" ? { ...media, needed: true } : first === "looks" ? { ...media, suggested: FIRST_LOOKS_USD } : null);

export function Builds({ floor }: { floor: FloorInfo }) {
  const { go } = useOffice();
  const builds = useLoaded(() => readList("builds", { floor: floor.id }), `${floor.id} ${floor.atWork.length}`);
  return (
    <>
      <Menu entries={[{ label: jobOn(floor).start, icon: Plus, main: true, onChoose: () => go({ at: "new-build" }) }]} />
      <Loaded from={builds}>{(list) => <Menu entries={list.map(({ name, title, state, problem, result: r }) => ({ label: title, ...(r && !r.seen ? { hint: r.early ? "Stopped" : "New", lit: "new" as const } : { hint: state }), about: problem, onChoose: () => go(r ? resultView(r) : { at: "build", name }) }))} />}</Loaded>
    </>
  );
}

export const FROM_WORDS = "From your words. Change it if you like.";

/** The faces of a team, next to each other. */
export function Faces({ people, size = 38 }: { people: Array<Pick<Kind, "role" | "color"> & { name: string }>; size?: number }) {
  return (
    <span className="faces">
      {people.slice(0, 5).map((p, i) => (
        <Portrait key={i} name={p.name} kind={p} size={size} />
      ))}
    </span>
  );
}

/** "Manager, Researcher and Developer" */
export const together = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

/** Everything about a new job on one page: what to do and what it may cost. The rest has an answer already. */
export function NewBuild({ floor, from }: { floor: FloorInfo; from?: Seed }) {
  const work = useLoaded(() => readList("new-work", { floor: floor.id }), floor.id);
  return <Loaded from={work}>{(w) => <JobForm floor={floor} from={from} work={w} />}</Loaded>;
}

function JobForm({ floor, from, work }: { floor: FloorInfo; from?: Seed; work: NewWork }) {
  const word = jobOn(floor).one;
  const first = floor.writes ? "script" : work.first;
  const { state, run, swap } = useOffice();
  const [goal, setGoal] = useState(from?.goal ?? "");
  const [title, setTitle] = useState(from?.title ?? "");
  const [place, setPlace] = useState<"shared" | "own">(from?.place ?? "shared");
  const [repository, setRepository] = useState(from?.repository ?? "");
  const [way, setWay] = useState<"whole" | "plan">(from?.way ?? (first !== "plan" && !from?.whole ? "plan" : "whole"));
  const [speaks, setSpeaks] = useState<Speaks | null>(null);
  const [files, setFiles] = useState<File[]>(from?.files ?? []);
  const [opened, open] = useState(from?.place === "own");
  const asks = floor.speaks && !from?.whole;
  const plans = way === "plan";
  const called = title.trim() || titleFrom(goal);
  const missing = goal.trim().length < 20 ? `Describe the ${word} first` : place === "own" && !repository.trim() ? "Enter the address of the repository first" : null;
  const keep = () => swap({ at: "new-build", from: { ...from, goal, title, way, place, repository, files } });

  /** Saved first, so that nothing is lost if it cannot start. */
  const save = async (send: (action: Action) => Promise<string>): Promise<{ name: string; said: string }> => {
    const name = freeName(slugOf(called), work.taken);
    const said = await send({ action: "new-build", floor: floor.id, name, title: called, goal, askFirst: plans, speaks: (asks && speaks) || undefined, idea: from?.idea, ...(place === "own" ? { repository: repository.trim() } : {}) });
    try {
      for (const f of files) await addBuildFile(name, f);
    } catch (e) {
      swap({ at: "build", name });
      throw new Error(`"${called}" is saved, but a file is missing. ${(e as Error).message}`);
    }
    return { name, said };
  };
  const start = (usd: number, overDaily: boolean, mediaUsd?: number) =>
    run(async (send) => {
      const { name } = await save(send);
      try {
        return await send({ action: "start", topic: name, usd, mediaUsd, overDaily, withoutPublishing: place === "shared" && work.publishing !== null });
      } catch (e) {
        swap({ at: "build", name });
        throw new Error(`"${called}" is saved, but it did not start. ${(e as Error).message}`);
      }
    });

  const summary = [plans ? FIRST[first].short : "Start to finish", place === "own" ? "own repository" : state.publishes ? "results repository" : "session files", files.length > 0 && `${files.length} file${files.length === 1 ? "" : "s"}`].filter(Boolean).join(", ");
  return (
    <Spend
      money={work.money}
      label={plans ? FIRST[first].cost : "How much may it cost at most?"}
      suggested={plans ? FIRST[first].usd : undefined}
      media={plans ? forFirst(first, work.media) : work.media && { ...work.media, narrator: asks && speaks && speaks !== "clips" ? speaks : null }}
      question={(n, more) => `Start "${called}" for up to ${usdShort(n)}${more}?`}
      note={plans ? FIRST[first].note : undefined}
      yes="Yes, start"
      button={plans ? FIRST[first].button : `Start the ${word}`}
      missing={missing}
      warning={place === "shared" ? without(work) : null}
      onLeave={keep}
      onSpend={(...amounts) => void start(...amounts)}
      more={
        <>
          <button type="button" className="more" aria-expanded={opened} onClick={() => open(!opened)}>
            <b>Options</b>
            <i>{!opened && summary}</i>
            <ChevronDown size={17} strokeWidth={1.9} aria-hidden />
          </button>
          {opened && (
            <div className="options">
              <TextField label="Name" hint={FROM_WORDS} value={title || titleFrom(goal)} onChange={setTitle} />
              <Choices
                label="How should the team work?"
                value={way}
                onChange={setWay}
                options={[
                  { value: "whole", label: "From start to finish", about: "The manager decides and delivers. Nobody asks you anything" },
                  { value: "plan", label: FIRST[first].option, about: FIRST[first].about },
                ]}
              />
              <Choices
                label={word === "job" ? "Where should the results go?" : "Where should the code go?"}
                value={place}
                onChange={setPlace}
                options={[
                  state.publishes ? { value: "shared", label: "Into your results repository", about: "In a folder of its own, with the date and the name" } : { value: "shared", label: "Only into the session's files", about: "No results repository is connected" },
                  { value: "own", label: "Into a repository of its own", about: "Better for work you hand over to somebody" },
                ]}
              />
              {place === "own" && <TextField label="Its address on GitHub" hint="Create it with a README first, and allow your EverLoop token to write to it." placeholder="https://github.com/you/bakery-site" value={repository} onChange={setRepository} />}
              <AddFiles files={files} onChange={setFiles} />
            </div>
          )}
        </>
      }
      after={
        <button type="button" className="later" aria-disabled={missing !== null} onClick={() => missing || void run(async (send) => (await save(send)).said)}>
          Save it for later
        </button>
      }
    >
      <div className="goes">
        <Faces people={floor.agents} />
        <p>
          <b>{together(floor.agents.map((a) => `${a.name}${a.count > 1 ? ` × ${a.count}` : ""}`))}</b>
          <small>Your team on this floor</small>
        </p>
      </div>
      <TextField label={word === "job" ? "What should they do?" : "What should they build?"} placeholder={word === "job" ? "What you need, and what it is for" : floor.games ? "What the player does, and how one wins or loses" : "What it is, and who it is for"} long={7} value={goal} onChange={setGoal} />
      {asks && <WhoSpeaks value={speaks} onChange={setSpeaks} onConnect={keep} />}
    </Spend>
  );
}

/** Files such as a logo or photos. They wait here until the job is saved. */
function AddFiles({ files, onChange }: { files: File[]; onChange(files: File[]): void }) {
  const pick = useRef<HTMLInputElement>(null);
  const add = (more: FileList | null) => onChange([...files.filter((f) => ![...(more ?? [])].some((x) => x.name === f.name)), ...(more ?? [])]);
  return (
    <div className="own-files">
      <input ref={pick} type="file" multiple hidden onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
      <button type="button" className="wide" onClick={() => pick.current?.click()}>
        <FolderPlus size={17} strokeWidth={1.9} aria-hidden />
        Add files for the team
      </button>
      {files.length > 0 && (
        <ul>
          {files.map((f) => (
            <li key={f.name}>
              <span>{f.name}</span>
              <button type="button" className="plain" aria-label={`Leave out ${f.name}`} title="Leave it out" onClick={() => onChange(files.filter((x) => x !== f))}>
                <X size={16} strokeWidth={1.9} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && <p>Nothing confidential: this team can open any website.</p>}
    </div>
  );
}

export function BuildView({ name }: { name: string }) {
  const { go, act, floor, session } = useOffice();
  const word = jobOn(floor).one;
  // The plan and the state change when the team starts or stops.
  const build = useLoaded(() => readList("build", { of: name }), `${name} ${session?.id} ${session?.running}`);
  return (
    <Loaded from={build}>
      {(b) => {
        const approved = !b.needsApproval;
        const answer = (kind: "approve" | "change" | "more") => () => go({ at: "answer", name, kind, approved });
        return (
          <>
            <p className="facts">{b.facts}</p>
            {!b.running && (
              <Menu
                entries={[
                  !b.lastSession && { label: "Start the team", main: true, about: approved ? "You choose the amount. The manager does the rest." : "You choose the amount. Nothing is made before your yes.", onChoose: () => go({ at: "start-on", topic: name }) },
                  b.lastSession !== null && b.plan !== null && !approved && b.result?.pick && { label: seeText({ ...b.result, early: false }), main: true, about: "The team made several. You choose one, and the amount.", onChoose: () => go(resultView(b.result!)) },
                  b.lastSession !== null && b.plan !== null && !approved && !b.result?.pick && { label: word === "job" ? "Approve the plan, and do it" : "Approve the plan, and build it", main: true, about: "You choose the amount.", onChoose: answer("approve") },
                  b.lastSession !== null && (b.plan !== null || approved) && { label: approved ? "Ask for changes" : "Ask for changes to the plan", about: approved ? "The team changes what it made." : "The team changes it, and asks you again.", onChoose: answer("change") },
                  b.lastSession !== null && (approved || b.plan === null) && { label: approved ? "Go on" : "Go on planning", about: approved ? "With what is still open on the checklist." : "The session stopped before the plan was written.", onChoose: answer("more") },
                ]}
              />
            )}
            <Menu
              entries={[
                b.result !== null && !(b.result.pick && b.plan !== null) && { label: seeText(b.result), icon: RESULT_ICONS[b.result.kind ?? "report"], onChoose: () => go(resultView(b.result!)) },
                b.lastSession !== null && word === "build" && { label: previewOn(floor), icon: MonitorPlay, onChoose: () => go({ at: "preview", name }) },
                b.lastSession !== null && { label: "Open its pictures and files", icon: FolderOpen, onChoose: () => void act({ action: "open-results", topic: name }, "stay") },
                b.lastSession !== null && { label: PLACES.brief.label, icon: FileText, onChoose: () => go({ at: "page", title: "Brief", query: { name: "brief", session: b.lastSession! } }) },
                b.lastSession !== null && { label: "The team's notes", icon: NotebookText, onChoose: () => go({ at: "notes", topic: name }) },
                b.speaks !== undefined && { label: "Who speaks", hint: b.speaks === null ? "The team decides" : b.speaks === "clips" ? "The clips" : b.speaks.name, icon: AudioLines, onChoose: () => go({ at: "build-speaks", name }) },
                { label: "Add files for the team", icon: FolderPlus, about: "Nothing confidential: this team can open any website.", onChoose: () => void act({ action: "open-build-files", build: name }, "stay") },
              ]}
            />
            {b.plan && (
              <>
                <h3>
                  <ScrollText size={18} aria-hidden /> The plan
                </h3>
                <Prose>{b.plan}</Prose>
              </>
            )}
            <Sections sections={b.sections} />
          </>
        );
      }}
    </Loaded>
  );
}

/** What has to be right before a session can start. The team gets ready by itself. */
function WhenReady({ topic, children }: { topic: string; children(ready: Ready): ReactNode }) {
  const ready = useLoaded(() => readList("ready", { topic }), topic);
  return (
    <Loaded from={ready}>
      {(r) => (r.running ? <p>The team is working on {nameOf(topic)} already. Two sessions at once would write the same notes. You can raise its cap, or start something else beside it.</p> : children(r))}
    </Loaded>
  );
}

const without = (r: Pick<Ready, "publishing">) => (r.publishing ? `${r.publishing} It starts without publishing.` : null);

export function StartOn({ topic }: { topic: string }) {
  const { state, act, back } = useOffice();
  const [note, setNote] = useState("");
  const exploring = topic === "exploration";
  const research = topic === state.topic?.name;
  const build = useLoaded(async () => (exploring || research ? null : { planning: (await readList("build", { of: topic })).needsApproval }), topic);
  const start = (withoutPublishing: boolean) => (amount: number, overDaily: boolean, mediaUsd?: number) =>
    void act({ action: "start", topic, usd: amount, mediaUsd, overDaily, withoutPublishing, note: note ? (exploring ? `Look in this area: ${note}` : note) : undefined }).then((ok) => ok || back());
  return (
    <WhenReady topic={topic}>
      {(ready) =>
        exploring || research ? (
          <Spend money={ready.money} label="How much may this session spend at most?" question={(n) => `Start a session on ${nameOf(topic)} that may spend up to ${usd(n)}?`} yes="Yes, start it" button="Start the session" warning={without(ready)} onSpend={start(ready.publishing !== null)}>
            <TextField label={exploring ? "An area you are curious about?" : "Anything it should focus on?"} hint={exploring ? "Leave empty to let the team look anywhere." : "Leave empty to follow the backlog and your direction."} long={3} value={note} onChange={setNote} />
          </Spend>
        ) : (
          <Loaded from={build}>
            {(b) =>
              b?.planning ? (
                <Spend money={ready.money} label={FIRST[ready.first].cost} suggested={FIRST[ready.first].usd} media={forFirst(ready.first, ready.media)} question={(n, more) => `Let the team ${FIRST[ready.first].ask} "${nameOf(topic)}" for up to ${usd(n)}${more}?`} note={FIRST[ready.first].note} yes="Yes, start" button={FIRST[ready.first].button} warning={without(ready)} onSpend={start(ready.publishing !== null)} />
              ) : (
                <Spend money={ready.money} label="How much may the whole job cost at most?" media={ready.media} question={(n, more) => `Let the team make "${nameOf(topic)}" from start to finish, for up to ${usd(n)}${more}?`} yes="Yes, start" button="Start the team" warning={without(ready)} onSpend={start(ready.publishing !== null)} />
              )
            }
          </Loaded>
        )
      }
    </WhenReady>
  );
}

/** `post` or `script`: it is about this one. `scripts`: the videos to make. `design`: the one to build. */
export function Answer({ name, kind, approved, design, others, post, script, scripts }: Omit<Extract<View, { at: "answer" }>, "at">) {
  const { act, back } = useOffice();
  const [note, setNote] = useState("");
  const videos = scripts?.length === 1 ? "this video" : `these ${scripts?.length} videos`;
  const make = scripts && { label: "Anything to add?", hint: "The team gets what you approved, word for word. Leave it empty if that is all.", question: (n: number, more: string) => `Let the team make ${videos} for up to ${usd(n)}${more}?`, yes: "Yes, go ahead", button: scripts.length === 1 ? "Make the video" : "Make the videos", suggested: undefined };
  const pick = kind === "approve" && design ? { label: "Anything to add, or answers to its questions?", hint: "Leave it empty to go with the plan and what it suggests.", question: (n: number, more: string) => `Let the team build "${nameOf(name)}" from the design "${design.name}" for up to ${usd(n)}${more}?`, yes: "Yes, build it", button: "Build it", suggested: undefined } : null;
  const more = others ? { label: "What should be different?", hint: "Say what you miss, and what you like about one of them. The team makes new ones and asks you again.", question: (n: number, more: string) => `Let the team make other designs for up to ${usd(n)}${more}?`, yes: "Yes, go on", button: "Ask for other designs", suggested: 10 } : null;
  const ask = make ?? pick ?? more ?? {
    approve: { label: "Anything to add, or answers to its questions?", hint: "Leave it empty to go with the plan and what it suggests.", question: (n: number, more: string) => `Approve the plan and let the team make "${nameOf(name)}" for up to ${usd(n)}${more}?`, yes: "Yes, go ahead", button: "Approve the plan", suggested: undefined },
    change: { label: post || script ? "What should be different?" : approved ? "What should change?" : "What should change in the plan?", hint: "Name everything at once. The team reads this as it is.", question: (n: number, more: string) => `Let the team ${script ? "change the script" : approved ? "make these changes" : "change the plan"} for up to ${usd(n)}${more}?`, yes: "Yes, go on", button: "Ask for the changes", suggested: approved && !script ? 5 : 2 },
    more: { label: "Anything it should do first?", hint: "Leave it empty to let it go on where it stopped.", question: (n: number, more: string) => `Let the team ${approved ? "go on" : "go on planning"} for up to ${usd(n)}${more}?`, yes: "Yes, go on", button: approved ? "Go on" : "Go on planning", suggested: approved ? 10 : 2 },
    build: { label: "Anything to add?", hint: "The team builds it the way the pictures show it. Leave it empty if that is all.", question: (n: number, more: string) => `Let the team build "${design?.name}" for up to ${usd(n)}${more}?`, yes: "Yes, build it", button: "Build it", suggested: undefined },
  }[kind];
  // While the team plans, or only writes, it makes nothing yet.
  const whole = kind === "approve" || kind === "build" || make !== undefined;
  const makes = whole || (approved && !script);
  return (
    <WhenReady topic={name}>
      {(ready) => (
        <Spend
          money={ready.money}
          label={whole ? "How much may the work cost at most?" : "How much may that cost at most?"}
          suggested={ask.suggested}
          media={makes ? ready.media && { ...ready.media, suggested: whole ? undefined : 0 } : others ? forFirst(ready.first, ready.media) : null}
          question={ask.question}
          yes={ask.yes}
          button={ask.button}
          missing={kind === "change" && !note.trim() ? "Say what should change first" : null}
          warning={without(ready)}
          onSpend={(amount, overDaily, mediaUsd) => void act({ action: "answer", build: name, kind, design: design?.name, note: note || undefined, post, script, scripts, usd: amount, mediaUsd, overDaily, withoutPublishing: ready.publishing !== null }).then((ok) => ok || back())}
        >
          {design && <Screens look={design.look} session={design.session} />}
          <TextField label={ask.label} hint={ask.hint} long={5} value={note} onChange={setNote} />
        </Spend>
      )}
    </WhenReady>
  );
}
