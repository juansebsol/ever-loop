import { AppWindow, Check, ChevronLeft, ChevronRight, Circle, CirclePlay, ClipboardList, Download, ExternalLink, FileText, FolderOpen, Gamepad2, Images, Lightbulb, Maximize2, MessageCircle, MessageSquareText, MonitorPlay, NotebookText, Palette, Pause, Play, ScrollText, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { MENUS, PLACES, PLAY } from "../../src/cli/live/menu.ts";
import type { Look } from "../../src/results.ts";
import type { FloorInfo, PostInfo, ResultFile, ResultHint, ResultInfo, ResultKind } from "../server/types.ts";
import { endedText } from "../world/result.ts";
import { whenText } from "../world/when.ts";
import { madeAt, readList, saveMade, send } from "./api.ts";
import { Loaded, Menu, Portrait, Prose, useLoaded, useWatched } from "./bits.tsx";
import { jobOn } from "./builds.tsx";
import { useOffice, type View } from "./context.ts";
import { Player, WithPost } from "./Posts.tsx";
import { usePreview } from "./Preview.tsx";
import { ScriptView, useScripts } from "./Scripts.tsx";

/** What a job made, on one page: the thing itself first, then what the owner can do with it. */

export const RESULT_ICONS: Record<ResultKind, LucideIcon> = { website: MonitorPlay, tool: AppWindow, design: Palette, scripts: ScrollText, video: Play, report: FileText, text: FileText, pictures: Images, files: FolderOpen, game: Gamepad2 };

/** The page about it. */
export const resultView = ({ session, title, home }: ResultHint): View => ({ at: "result", session, title, home });

/** Files can still arrive for a moment after a session has ended. */
const AGAIN_MS = 15_000;

export function ResultView({ session }: { session: string }) {
  const { state, floor, refresh } = useOffice();
  const { value: r, loaded } = useWatched(() => readList("result", { session }), `result ${session}`, AGAIN_MS);
  const there = r !== null && !r.running;
  useEffect(() => {
    // It is no action of the owner, so it says nothing, and a failure only leaves the dot where it is.
    if (there) void send({ action: "result-seen", session }).then(refresh, () => {});
  }, [there]);
  if (!r) return <Loaded from={loaded}>{() => null}</Loaded>;
  const note = r.note ?? r.said;
  const says = (
    <>
      {note && (
        <div className="from-one">
          <Portrait name="Manager" kind={{ role: "manager", color: null }} size={34} />
          <p>{note}</p>
        </div>
      )}
      {r.checklist && r.checklist.open.length > 0 && !r.planning && r.kind !== "design" && <StillOpen list={r.checklist} />}
    </>
  );
  return (
    <>
      <p className="done-line" data-stopped={r.early !== null}>
        <i>{r.early ? <Pause size={12} strokeWidth={1} fill="currentColor" aria-hidden /> : <Check size={13} strokeWidth={3} aria-hidden />}</i>
        {endedText(r, state.timeZone)}
      </p>
      {r.running && <p>The team is working on it again. What you see here is from before.</p>}
      <Shown of={r} floor={floor} says={says} />
      <Rest of={r} floor={floor} />
    </>
  );
}

/** What it is about, with the button that is the next step. */
function Shown({ of: r, floor, says }: { of: ResultInfo; floor: FloorInfo | null; says: ReactNode }) {
  const more = r.early !== null && !r.running ? <GoOn of={r} /> : null;
  const [first, ...others] = r.looks;
  const screens = first && <Screens look={first} all={r.looks} session={r.session} />;
  switch (r.kind) {
    case "scripts":
      return r.scripts.length && floor ? <TheScripts of={r} floor={floor} says={says} /> : <Reading of={r} says={says} more={more} />;
    case "video":
      return <Films of={r} says={says} more={more} />;
    case "design":
      return r.designs.length ? <Designs of={r} floor={floor} says={says} more={more} /> : <Reading of={r} says={says} more={more} />;
    case "website":
      return (
        <>
          {screens}
          {says}
          {more ?? <OpenWebsite of={r} />}
        </>
      );
    case "game":
      return (
        <>
          {screens}
          {says}
          {more ?? <OpenWebsite of={r} label={PLAY} />}
          <Saves of={r} files={r.files} />
        </>
      );
    case "tool":
    case "files":
      return (
        <>
          {screens}
          {says}
          {more ?? <AllFiles of={r} />}
          <Saves of={r} files={r.files} />
        </>
      );
    case "pictures":
      return (
        <>
          {screens}
          {others.length > 0 && (
            <div className="more-looks">
              {others.map((look, i) => (
                <Screens key={i} look={look} all={r.looks} session={r.session} />
              ))}
            </div>
          )}
          {says}
          {more ?? <AllFiles of={r} />}
        </>
      );
    default:
      return <Reading of={r} says={says} more={more} />;
  }
}

const Act = ({ children, about }: { children: ReactNode; about?: ReactNode }) => (
  <div className="act">
    {children}
    {about && <p>{about}</p>}
  </div>
);

function Main({ icon: Icon, label, plain, onChoose }: { icon: LucideIcon; label: string; /** Something else is the next step. */ plain?: boolean; onChoose(): void }) {
  const { busy } = useOffice();
  return (
    <button type="button" className={plain ? "wide" : "primary wide"} disabled={busy} onClick={onChoose}>
      <Icon size={18} strokeWidth={1.8} aria-hidden />
      {label}
    </button>
  );
}

function GoOn({ of: r }: { of: ResultInfo }) {
  const { go } = useOffice();
  const research = r.mode !== "build";
  if (research && !r.canContinue) return null;
  return (
    <Act about="You choose the amount. It goes on where it stopped.">
      <Main icon={Play} label="Let the team go on" onChoose={() => go(research ? { at: "continue-one", session: r.session } : { at: "answer", name: r.topic, kind: "more", approved: !r.planning })} />
    </Act>
  );
}

function AllFiles({ of: r }: { of: ResultInfo }) {
  const { act } = useOffice();
  return (
    <Act>
      <Main icon={FolderOpen} label="Open its files" onChoose={() => void act({ action: "open-results", topic: r.topic }, "stay")} />
    </Act>
  );
}

function StillOpen({ list: { done, of, open } }: { list: NonNullable<ResultInfo["checklist"]> }) {
  const shown = open.slice(0, 6);
  return (
    <section className="open">
      <b>
        {done} of {of} done
      </b>
      <span className="bar">
        <i style={{ width: `${(done / of) * 100}%` }} />
      </span>
      <h3>Still open</h3>
      <ul>
        {shown.map((text, i) => (
          <li key={i}>
            <Circle size={15} strokeWidth={1.8} aria-hidden />
            {text}
          </li>
        ))}
      </ul>
      {open.length > shown.length && <p>And {open.length - shown.length} more</p>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Pictures

/** Large, beside the page. Escape or a click next to it closes only this. */
function Large({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const show = useCallback((el: HTMLDivElement | null) => el?.showPopover(), []);
  return (
    <div className="large" popover="auto" role="dialog" aria-label={label} ref={show} onToggle={(e) => e.newState === "closed" && onClose()}>
      {children}
      <button type="button" className="plain" aria-label="Make it small" title="Make it small" onClick={onClose}>
        <X size={20} strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}

const Shot = ({ session, file, alt, className }: { session: string; file: ResultFile; alt: string; className?: string }) => <img className={className} src={madeAt(session, file.id)} alt={alt} draggable={false} decoding="async" />;

/** A screen as it is on a computer, with the one of a phone before it. `all`: the others to look at in large. */
export function Screens({ look, all = [look], session }: { look: Look<ResultFile>; all?: Array<Look<ResultFile>>; session: string }) {
  const [at, setAt] = useState<number | null>(null);
  const large = at === null ? null : all[at]!;
  const step = (by: number) => setAt((n) => (n! + by + all.length) % all.length);
  return (
    <div className="screens" data-both={look.wide !== null && look.tall !== null}>
      <button type="button" aria-label={`See it large: ${look.name}`} onClick={() => setAt(Math.max(0, all.indexOf(look)))}>
        {look.wide && <Shot className="wide-one" session={session} file={look.wide} alt="" />}
        {look.tall && <Shot className="tall-one" session={session} file={look.tall} alt="" />}
        <Maximize2 size={15} strokeWidth={2} aria-hidden />
      </button>
      {large && (
        <Large label={large.name} onClose={() => setAt(null)}>
          <div className="sheets" key={at} tabIndex={0} aria-label={large.name}>
            {large.wide && <Shot session={session} file={large.wide} alt={large.tall ? `${large.name}, on a computer` : large.name} />}
            {large.tall && <Shot className="tall" session={session} file={large.tall} alt={`${large.name}, on a phone`} />}
          </div>
          {all.length > 1 && (
            <footer>
              <button type="button" className="plain" aria-label="The one before" onClick={() => step(-1)}>
                <ChevronLeft size={20} strokeWidth={1.8} aria-hidden />
              </button>
              <p aria-live="polite">
                <b>{large.name}</b> {at! + 1} of {all.length}
              </p>
              <button type="button" className="plain" aria-label="The next one" onClick={() => step(1)}>
                <ChevronRight size={20} strokeWidth={1.8} aria-hidden />
              </button>
            </footer>
          )}
        </Large>
      )}
    </div>
  );
}

function Designs({ of: r, floor, says, more }: { of: ResultInfo; floor: FloorInfo | null; says: ReactNode; more: ReactNode }) {
  const { go } = useOffice();
  const [picked, pick] = useState(0);
  const design = r.designs[picked] ?? r.designs[0]!;
  const several = r.designs.length > 1;
  const software = floor?.work === "software";
  const next: Pick<Extract<View, { at: "answer" }>, "kind" | "approved"> = r.pick ? { kind: "approve", approved: false } : { kind: "build", approved: true };
  return (
    <>
      {r.designs.length > 2 ? (
        <>
          <Screens look={design.looks[0]!} all={r.designs.flatMap((d) => d.looks)} session={r.session} />
          <div className="tiles" data-drawn={r.drawn && !floor?.games} role="radiogroup" aria-label="Which design?">
            {r.designs.map((d, i) => (
              <label key={i} data-on={d === design}>
                <input type="radio" name="design" checked={d === design} onChange={() => pick(i)} />
                <Shot session={r.session} file={(d.looks[0]!.wide ?? d.looks[0]!.tall)!} alt="" />
                <b>{d.name}</b>
              </label>
            ))}
          </div>
        </>
      ) : several ? (
        <div className="pair" role="radiogroup" aria-label="Which design?">
          {r.designs.map((d, i) => (
            <div key={i} data-on={d === design}>
              <Screens look={d.looks[0]!} all={d.looks} session={r.session} />
              <label>
                <input type="radio" name="design" checked={d === design} onChange={() => pick(i)} />
                <b>{d.name}</b>
              </label>
            </div>
          ))}
        </div>
      ) : (
        <Screens look={design.looks[0]!} all={design.looks} session={r.session} />
      )}
      {says}
      {r.planning && software && r.published && !r.drawn && <OpenWebsite of={r} label={`Try ${several ? (r.designs.length === 2 ? "both" : "all of them") : "it"} in your browser`} plain />}
      {(r.pick ? null : more) ??
        (r.running ? null : (
          <Act about={floor?.games ? "These are pictures of how it could look, and nothing is built yet. You choose the amount on the next page." : r.drawn ? "These are pictures, so a word in them may be wrong. It will be right on the real page. You choose the amount on the next page." : "Nothing was built yet, only designed. You choose the amount on the next page."}>
            <Main icon={Palette} label={`${software ? "Build" : "Go on with"} ${several ? design.name : "this design"}`} onChoose={() => go({ at: "answer", name: r.topic, ...next, design: { name: design.name, session: r.session, look: design.looks[0]! } })} />
          </Act>
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// A website

/** `plain`: something else on the page is the next step. */
function OpenWebsite({ of: r, label = "Open the website", plain = false }: { of: ResultInfo; label?: string; plain?: boolean }) {
  const { go } = useOffice();
  const { preview, works, problem, make } = usePreview(r.topic);
  const look = plain ? "wide" : "primary wide";
  const game = r.kind === "game";
  if (!r.published) return <AllFiles of={r} />;
  return (
    <Loaded from={preview}>
      {(p) => (
        <>
          {!p.key ? (
            <Act about={`To ${game ? "play it in your browser" : "open it like any other website"}, it needs a key of yours for Vercel. You do this once.`}>
              <Main icon={ExternalLink} label={plain ? "Connect Vercel to try them" : `Connect Vercel to ${game ? "play it" : "open it"}`} plain={plain} onChoose={() => go({ at: "account", of: "vercel" })} />
            </Act>
          ) : works ? (
            <Act about="That takes a minute or two. Then you can open it here.">
              <button type="button" className={look} disabled>
                Vercel is building it
              </button>
            </Act>
          ) : p.url && !p.outdated ? (
            <Act about={p.open === false ? "Only you can open it, signed in to the Vercel account of your key." : game ? "It opens in your browser. The first time, it loads for a moment." : "A real page that you can click through, also on your phone."}>
              <a className={look} href={p.url} target="_blank" rel="noreferrer noopener">
                {game ? <Gamepad2 size={18} strokeWidth={1.8} aria-hidden /> : <ExternalLink size={18} strokeWidth={1.8} aria-hidden />}
                {label}
              </a>
            </Act>
          ) : p.state === "failed" ? (
            <Act about={`Vercel could not build it: ${p.problem}`}>
              <Main icon={ExternalLink} label="Try again" plain={plain} onChoose={make} />
            </Act>
          ) : (
            <Act about={p.url ? "The team changed something since you opened it last, so Vercel builds it again first." : `The first time, Vercel ${game ? "puts it online" : "builds it"}, which takes a minute or two. Anyone who has the link can ${game ? "play" : "open"} it.`}>
              <Main icon={ExternalLink} label={p.url && !plain ? `${game ? "Play" : "Open"} the newest version` : label} plain={plain} onChoose={make} />
            </Act>
          )}
          {problem && (
            <p className="note" role="alert">
              {problem}
            </p>
          )}
        </>
      )}
    </Loaded>
  );
}

// ---------------------------------------------------------------------------
// Scripts and videos

function TheScripts({ of: r, floor, says }: { of: ResultInfo; floor: FloorInfo; says: ReactNode }) {
  const { value } = useScripts(floor);
  const [id, choose] = useState(r.scripts[0]!);
  const at = r.scripts.includes(id) ? id : r.scripts[0]!;
  const yes = (s: string) => value?.scripts.some((x) => x.id === s && (x.state === "approved" || x.state === "making"));
  return (
    <>
      {says}
      {r.scripts.length > 1 && (
        <div className="tabs ticked" role="group" aria-label="Scripts">
          {r.scripts.map((s, i) => (
            <button type="button" key={s} aria-label={`Script ${i + 1}${yes(s) ? ", approved" : ""}`} aria-pressed={s === at} onClick={() => choose(s)}>
              {yes(s) && <Check size={14} strokeWidth={3} aria-hidden />}
              {r.scripts.length > 3 ? i + 1 : `Script ${i + 1}`}
            </button>
          ))}
        </div>
      )}
      <ScriptView key={at} floor={floor} id={at} inside />
    </>
  );
}

function Films({ of: r, says, more }: { of: ResultInfo; says: ReactNode; more: ReactNode }) {
  const [at, choose] = useState(0);
  const many = r.posts.length || r.videos.length;
  const post = r.posts[at];
  const file = r.videos[at];
  const tabs = many > 1 && (
    <div className="tabs" role="group" aria-label="Videos">
      {Array.from({ length: many }, (_, i) => (
        <button type="button" key={i} aria-label={`Video ${i + 1}`} aria-pressed={i === at} onClick={() => choose(i)}>
          {many > 3 ? i + 1 : `Video ${i + 1}`}
        </button>
      ))}
    </div>
  );
  if (post) {
    return (
      <WithPost key={post} id={post}>
        {(p) => (
          <>
            {tabs}
            <Player id={p.id} cover={p.cover} />
            {many > 1 && (
              <div className="words">
                <h3>{p.title || "Without a title"}</h3>
              </div>
            )}
            {says}
            {more ?? <Post of={p} />}
          </>
        )}
      </WithPost>
    );
  }
  return (
    <>
      {tabs}
      {file && <video key={file.id} className="film-one" src={madeAt(r.session, file.id)} controls playsInline preload="metadata" />}
      {says}
      {more ?? (file && <SaveIt of={r} file={file} label="Save the video" />)}
    </>
  );
}

function Post({ of: p }: { of: PostInfo }) {
  const { state, go } = useOffice();
  const open = () => go({ at: "post", id: p.id });
  if (p.state === "check") {
    return (
      <Act about="Nothing goes out without your yes.">
        <Main icon={RESULT_ICONS.video} label="Choose when to post it" onChoose={open} />
      </Act>
    );
  }
  const says = { changing: "The team is changing it.", sending: "It is on its way to YouTube.", planned: `It goes live ${whenText(p.when, state.timeZone)}.`, posted: "It is on YouTube." }[p.state];
  return (
    <Act about={says}>
      <button type="button" className="wide" onClick={open}>
        Look at it in Posts
      </button>
    </Act>
  );
}

// ---------------------------------------------------------------------------
// Something to read

const read = (session: string, file: ResultFile | undefined) => readList("result-text", { session, ...(file && { file: file.id }) });
const TOO_LONG = "This text is too long for this page. You find it among the files.";

function Text({ session, file }: { session: string; file: ResultFile | undefined }) {
  const loaded = useLoaded(() => read(session, file), `${session} ${file?.id}`);
  return <Loaded from={loaded}>{({ text }) => (text === null ? <p>{TOO_LONG}</p> : file?.name.endsWith(".txt") ? <p className="as-is">{text}</p> : <Prose>{text}</Prose>)}</Loaded>;
}

/** The beginning of it, like a sheet of paper, and all of it beside the page. Without a file it is the brief. */
function Reading({ of: r, says, more }: { of: ResultInfo; says: ReactNode; more: ReactNode }) {
  const [open, setOpen] = useState<number | null>(null);
  const [first, ...others] = r.texts;
  return (
    <>
      <div className="leaf">
        <div inert>
          <Text session={r.session} file={first} />
        </div>
        <button type="button" aria-label="Read all of it" onClick={() => setOpen(0)}>
          <Maximize2 size={15} strokeWidth={2} aria-hidden />
        </button>
      </div>
      {open !== null && (
        <Large label={titleOf(r.texts[open])} onClose={() => setOpen(null)}>
          <article tabIndex={0} aria-label={titleOf(r.texts[open])}>
            <Text session={r.session} file={r.texts[open]} />
          </article>
        </Large>
      )}
      {says}
      {more}
      <Act>
        {more ? (
          <button type="button" className="wide" onClick={() => setOpen(0)}>
            Read all of it
          </button>
        ) : (
          <Main icon={FileText} label="Read all of it" onChoose={() => setOpen(0)} />
        )}
      </Act>
      {others.length > 0 && <Menu entries={others.slice(0, 20).map((f, i) => ({ label: titleOf(f), icon: FileText, onChoose: () => setOpen(i + 1) }))} />}
    </>
  );
}

/** "sample-a.md" is called "Sample a". */
function titleOf(f: ResultFile | undefined): string {
  if (!f || f.name === "session-report.md") return "Brief";
  const words = f.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ").trim() || f.name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ---------------------------------------------------------------------------
// What else there is

function useSave(session: string) {
  const { run } = useOffice();
  return (file: ResultFile) => void run(async () => (await saveMade(session, file), `${file.name} is in your downloads.`), "stay");
}

function SaveIt({ of: r, file, label }: { of: ResultInfo; file: ResultFile; label: string }) {
  const save = useSave(r.session);
  return (
    <Act>
      <Main icon={Download} label={label} onChoose={() => save(file)} />
    </Act>
  );
}

function Saves({ of: r, files }: { of: ResultInfo; files: ResultFile[] }) {
  const save = useSave(r.session);
  return <Menu entries={files.slice(0, 20).map((f) => ({ label: f.name, hint: "Save", icon: Download, onChoose: () => save(f) }))} />;
}

function Rest({ of: r, floor }: { of: ResultInfo; floor: FloorInfo | null }) {
  const { state, go, act } = useOffice();
  const save = useSave(r.session);
  const [asked, setAsked] = useState(false);
  const build = r.mode === "build";
  const post = r.posts[0];
  const text = r.kind === "report" || r.kind === "text" ? r.texts[0] : undefined;
  const video = r.kind === "video" && (post || r.early) ? r.videos[0] : undefined;
  const home = { work: jobOn(floor).many, scripts: "Scripts", posts: "Posts", read: MENUS.read as string }[r.home];
  // A script has a line of its own for changes.
  const answers = build && !r.running && !(r.kind === "scripts" && r.scripts.length > 0);
  return (
    <>
      <Menu
        entries={[
          (r.kind === "website" || r.kind === "game") && r.early !== null && r.published && { label: r.kind === "game" ? "Play it so far" : "Open the website so far", icon: r.kind === "game" ? Gamepad2 : ExternalLink, onChoose: () => go({ at: "preview", name: r.topic }) },
          answers && { label: r.pick ? "None of these" : "Ask for changes", icon: MessageCircle, onChoose: () => go({ at: "answer", name: r.topic, kind: "change", approved: !r.planning, others: r.pick, post: r.posts.length === 1 ? post : undefined }) },
          r.pick && r.early !== null && { label: "Let the team go on", icon: CirclePlay, onChoose: () => go({ at: "answer", name: r.topic, kind: "more", approved: false }) },
          r.pick && r.checklist && { label: "Read the plan", icon: ScrollText, onChoose: () => go({ at: "build", name: r.topic }) },
          answers && !r.early && !!r.checklist?.open.length && r.kind !== "design" && { label: "Let the team go on", icon: CirclePlay, onChoose: () => go({ at: "answer", name: r.topic, kind: "more", approved: true }) },
          video && { label: "Save the video", icon: Download, onChoose: () => save(video) },
          text && { label: "Save it as a file", icon: Download, onChoose: () => save(text) },
          r.mode === "explore" && { label: PLACES.ideas.label, icon: Lightbulb, onChoose: () => go({ at: "ideas" }) },
          !build && !r.early && r.canContinue && { label: "Continue this session", icon: CirclePlay, onChoose: () => go({ at: "continue-one", session: r.session }) },
        ]}
      />
      <h3 className="rest">Everything else</h3>
      <Menu
        entries={[
          { label: "All files", icon: FolderOpen, onChoose: () => void act({ action: "open-results", topic: r.topic }, "stay") },
          { label: PLACES.brief.label, icon: FileText, onChoose: () => go({ at: "page", title: "Brief", query: { name: "brief", session: r.session } }) },
          { label: "The team's notes", icon: NotebookText, onChoose: () => go({ at: "notes", topic: r.topic }) },
          build && !(r.pick && r.checklist) && { label: "The plan and your files", icon: ClipboardList, onChoose: () => go({ at: "build", name: r.topic }) },
          r.asked !== null && { label: "What you asked for", icon: MessageSquareText, onChoose: () => setAsked(!asked) },
        ]}
      />
      {asked && <p className="then as-is">{r.asked}</p>}
      <p className="then">
        You find this again under {home}
        {!state.building?.floors.some((f) => f.id !== floor?.id && !f.closed) || !floor ? "" : ` on ${floor.name}`}.
      </p>
    </>
  );
}
