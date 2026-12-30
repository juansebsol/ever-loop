import { Check, Clapperboard, Clock, ExternalLink, Eye, Infinity as Endless, Maximize, MessageCircle, MonitorPlay, Play, Plus, Sparkles, Type, Undo2, UserCheck, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { instantOf, localDate, localTime } from "../../src/budget/dates.ts";
import { runsChannel } from "../../src/desk/writer.ts";
import type { PostInfo, PostsInfo } from "../server/types.ts";
import { calledOn } from "../world/look.ts";
import { capital, dayName, nextDays, whenShort, whenText } from "../world/when.ts";
import { addVideo, coverAt, readList, videoAt } from "./api.ts";
import { Loaded, Menu, Portrait, useWatched } from "./bits.tsx";
import { ColabToo, ConnectChannel } from "./Channel.tsx";
import { useOffice } from "./context.ts";
import { filmOf } from "./film.ts";
import { Choices, Confirm, SendButton, TextField } from "./forms.tsx";

/** Videos for the owner's channel: the team hands them in, the owner looks at them and says yes. */

const usePosts = () => useWatched(() => readList("posts"), "posts", (info) => (info?.posts.some((p) => p.state === "sending") ? 1000 : 3000));

export type PostTab = "check" | "planned" | "posted";
const TABS: Array<{ id: PostTab; label: string; states: Array<PostInfo["state"]>; empty: string }> = [
  { id: "check", label: "To check", states: ["check", "changing"], empty: "Everything is checked. When the team finishes a video, it appears here." },
  { id: "planned", label: "Planned", states: ["sending", "planned"], empty: "Nothing is planned. What you say yes to appears here." },
  { id: "posted", label: "Posted", states: ["posted"], empty: "Nothing was posted yet." },
];

export function Posts({ tab }: { tab: PostTab }) {
  const { state, floor, go, swap } = useOffice();
  const { value: info, loaded } = usePosts();
  const [problem, setProblem] = useState<string | null>(null);
  const own = useAddVideo(setProblem);
  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  if (!info.connected) return <ConnectChannel onReady={() => void loaded.again()} />;
  const { states, empty } = TABS.find((t) => t.id === tab)!;
  const of = (list: Array<PostInfo["state"]>) => info.posts.filter((p) => list.includes(p.state));
  // What goes out next is on top, and of those that did, the last one.
  const at = (p: PostInfo) => (p.when ? Date.parse(p.when) : 0);
  const shown = of(states).sort((a, b) => Number(a.state === "changing") - Number(b.state === "changing") || (at(a) - at(b)) * (tab === "posted" ? -1 : 1));
  const helper = floor?.handsIn && !runsChannel({ name: floor.managerName }) && !floor.agents.some(runsChannel);
  const apart = floor && !floor.handsIn && floor;
  return (
    <>
      <ColabToo />
      <div className="tabs">
        {TABS.map((t) => {
          const count = of(t.id === "check" ? ["check"] : t.states).length;
          return (
            <button type="button" key={t.id} aria-pressed={t.id === tab} onClick={() => swap({ at: "posts", tab: t.id })}>
              {t.label}
              {count > 0 && ` ${count}`}
            </button>
          );
        })}
      </div>
      {info.step !== "ready" && (
        <p className="note" role="alert">
          Google has ended the sign-in, so nothing can go out.{" "}
          <button type="button" className="link" onClick={() => go({ at: "channel" })}>
            Sign in again
          </button>
        </p>
      )}
      {[problem, ...(tab === "check" ? info.problems : [])].filter(Boolean).map((text) => (
        <p className="note" role="alert" key={text}>
          {text}
        </p>
      ))}
      {shown.length ? (
        <ul className="posts">
          {shown.map((p) => (
            <li key={p.id}>
              <PostButton post={p} timeZone={state.timeZone} onOpen={() => go({ at: "post", id: p.id })} />
            </li>
          ))}
        </ul>
      ) : (
        <p>{apart && tab === "check" ? `Nothing to check. The team of ${apart.name} does not hand in videos yet.` : empty}</p>
      )}
      <Menu
        entries={[
          apart && { label: "Let this team hand in videos", icon: UserCheck, onChoose: () => go({ at: "channel", part: "floors" }) },
          { label: info.channel ?? "Your channel", about: "YouTube", hint: info.step === "ready" ? "Connected" : "Signed out", lit: info.step === "ready" ? "good" : "bad", icon: MonitorPlay, onChoose: () => go({ at: "channel" }) },
          helper && { label: "Add a Studio Manager", icon: UserPlus, about: `They take the place of the Manager on ${floor.name}, and hand in the videos.`, onChoose: () => go({ at: "hire", as: "studio-manager" }) },
          { label: "Add a video of your own", hint: own.busy ? "One moment" : null, icon: Plus, onChoose: own.choose },
        ]}
      />
      {own.input}
    </>
  );
}

/** A video of the owner's own. `input` has to be somewhere on the page. */
function useAddVideo(onProblem: (problem: string | null) => void) {
  const { go } = useOffice();
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const take = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    onProblem(null);
    try {
      go({ at: "post", id: await addVideo(file) });
    } catch (e) {
      onProblem((e as Error).message);
      setBusy(false);
    }
  };
  const input = (
    <input
      ref={field}
      type="file"
      hidden
      accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
      onChange={(e) => {
        void take(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );
  return { busy, input, choose: () => field.current?.click() };
}

/** What only the file says. A Short is upright or square, and at most three minutes long. */
interface Shape {
  tall: boolean;
  seconds: number;
}
const kindOf = (s: Shape | null) => (s?.tall && s.seconds <= 180 ? "Short" : "Video");
const clockOf = (seconds: number) => {
  const [m, s] = [Math.floor(seconds / 60), Math.floor(seconds % 60)];
  return `${m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}` : m}:${String(s).padStart(2, "0")}`;
};

function PostButton({ post: p, timeZone, onOpen }: { post: PostInfo; timeZone: string; onOpen(): void }) {
  const [shape, setShape] = useState<Shape | null>(null);
  const kind = kindOf(shape);
  const text =
    p.state === "changing" ? "The team is changing it"
    : p.state === "sending" ? `Uploading, ${Math.round((p.progress ?? 0) * 100)}%`
    : p.state === "posted" ? [p.problem ?? (p.facts && counted(p.facts.views, "view")), dayName(localDate(p.when!, timeZone), localDate(new Date(), timeZone))].filter(Boolean).join(", ")
    : p.problem ? `${kind}. ${p.problem}`
    : p.state === "planned" ? `${kind}, ${whenText(p.when, timeZone)}`
    : `${kind}, ready${p.when ? ` for ${whenText(p.when, timeZone).replace(/^on /, "")}` : ""}`;
  return (
    <button type="button" className={p.state === "check" ? "post-card" : "post-line"} onClick={onOpen}>
      <Still post={p} onShape={setShape} />
      <span>
        <b>{p.title || "Without a title"}</b>
        <small>{text}</small>
      </span>
    </button>
  );
}

const counted = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** One picture of a video: its cover, or a moment from it. An upright one stands before a blurred copy of itself. */
function Still({ post: p, onShape }: { post: PostInfo; onShape(shape: Shape): void }) {
  const [shape, setShape] = useState<Shape | null>(null);
  const [gone, setGone] = useState(false);
  const behind = useRef<HTMLCanvasElement>(null);
  const load = useCallback((v: HTMLVideoElement | null) => {
    if (!v) return;
    v.muted = true;
    v.onloadedmetadata = () => {
      const found = { tall: v.videoHeight >= v.videoWidth, seconds: v.duration };
      setShape(found);
      onShape(found);
      // The first picture is often black.
      v.currentTime = Math.min(3, v.duration / 3);
    };
    v.onseeked = () => behind.current?.getContext("2d")!.drawImage(v, 0, 0, 32, 18);
    v.onerror = () => setGone(true);
    v.src = videoAt(p.id);
  }, []);
  return (
    <span className="still" data-tall={shape?.tall}>
      {shape?.tall && <canvas ref={behind} width={32} height={18} aria-hidden />}
      {gone ? <Clapperboard size={26} strokeWidth={1.4} aria-hidden /> : <video ref={load} preload="metadata" playsInline tabIndex={-1} aria-hidden />}
      {p.cover && <img src={coverAt(p.id)} alt="" />}
      {shape && Number.isFinite(shape.seconds) && <em>{clockOf(shape.seconds)}</em>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// One video

/** `children` gets the video, also when it changed meanwhile. */
function WithPost({ id, children }: { id: string; children(post: PostInfo, info: PostsInfo, refresh: () => Promise<void>): ReactNode }) {
  const { value, loaded, refresh } = usePosts();
  if (!value) return <Loaded from={loaded}>{() => null}</Loaded>;
  const post = value.posts.find((p) => p.id === id);
  // A video that was just added is not in what was known before.
  if (!post) return loaded.value ? <p>This video is not here any more. The team may have handed in a better one.</p> : <p className="loading">Loading</p>;
  return <>{children(post, value, refresh)}</>;
}

export function PostView({ id }: { id: string }) {
  return (
    <WithPost id={id}>
      {(p, _, refresh) => (
        <>
          <Player id={id} cover={p.cover} />
          <div className="words">
            <h3>{p.title || "Without a title"}</h3>
            {p.description && <p>{p.description}</p>}
          </div>
          {p.problem && (
            <p className="note" role="alert">
              {p.problem}
            </p>
          )}
          <Deciding post={p} refresh={refresh} />
          {p.note && p.by && (p.state === "check" || p.state === "changing") && <From by={p.by} note={p.note} floor={p.floor} />}
        </>
      )}
    </WithPost>
  );
}

const SEEN_BY = { public: "Everybody", unlisted: "With the link", private: "Only you" } as const;

/** What can be done with it now. */
function Deciding({ post: p, refresh }: { post: PostInfo; refresh(): Promise<void> }) {
  const { state, go, act, busy } = useOffice();
  const { id } = p;
  const about = (what: "when" | "see" | "ai" | "words") => () => go({ at: "post-change", id, what });
  const words = { label: "Title and description", icon: Type, onChoose: about("words") };
  const link = p.url ? { label: "Look at it on YouTube", icon: ExternalLink, onChoose: () => void window.open(p.url!, "_blank", "noopener,noreferrer") } : null;
  switch (p.state) {
    case "check":
      return (
        <>
          <button type="button" className="primary wide" disabled={busy} onClick={() => (p.wrong ? about("words")() : void act({ action: "post-yes", id, when: p.when }, "stay").then(refresh))}>
            {busy ? "One moment" : (p.wrong ?? (p.privacy === "public" ? `Post it ${whenText(p.when, state.timeZone)}` : p.privacy === "unlisted" ? "Upload it, for whoever has the link" : "Upload it, only for you"))}
          </button>
          <Menu
            entries={[
              p.privacy === "public" && { label: "When", hint: whenShort(p.when, state.timeZone), icon: Clock, onChoose: about("when") },
              { label: "Who can see it", hint: SEEN_BY[p.privacy], icon: Eye, onChoose: about("see") },
              { label: "Made with AI", hint: p.ai ? "Labelled" : "No label", icon: Sparkles, onChoose: about("ai") },
              words,
            ]}
          />
          <Menu
            entries={[
              p.job !== null && { label: "Ask for changes", icon: MessageCircle, onChoose: () => go({ at: "answer", name: p.job!, kind: "change", approved: true, post: id }) },
              { label: "Do not post it", icon: X, onChoose: () => go({ at: "post-leave", id, how: "drop" }) },
            ]}
          />
        </>
      );
    case "changing":
      return (
        <>
          <p>You asked for changes. When the team hands it in again, the new video takes the place of this one.</p>
          <Menu
            entries={[
              { label: "Take it as it is", icon: Undo2, onChoose: () => void act({ action: "post-back", id }, "stay").then(refresh) },
              { label: "Do not post it", icon: X, onChoose: () => go({ at: "post-leave", id, how: "drop" }) },
            ]}
          />
        </>
      );
    case "sending":
      return (
        <>
          <div className="sending" role="status">
            <p>
              <b>Uploading to YouTube</b>
              <span>{Math.round((p.progress ?? 0) * 100)}%</span>
            </p>
            <span className="bar">
              <i style={{ width: `${(p.progress ?? 0) * 100}%` }} />
            </span>
            <small>Keep the office open until it is done.</small>
          </div>
          <Menu entries={[{ label: "Stop the upload", icon: Undo2, onChoose: () => void act({ action: "post-back", id }, "stay").then(refresh) }]} />
        </>
      );
    case "planned":
      return (
        <>
          <p className="up">
            <Check size={14} strokeWidth={3} aria-hidden />
            <span>It is on YouTube already, hidden. It goes live {whenText(p.when, state.timeZone)}, also when this computer is off.</span>
          </p>
          <Menu entries={[{ label: "When", hint: whenShort(p.when, state.timeZone), icon: Clock, onChoose: about("when") }, words]} />
          <Menu entries={[link, { label: "Take it back", icon: Undo2, onChoose: () => go({ at: "post-leave", id, how: "back" }) }]} />
        </>
      );
    case "posted":
      return (
        <>
          {p.facts && (
            <dl className="counts">
              {(["views", "likes", "comments"] as const).map((what) => p.facts![what] !== null && <Count key={what} what={what} n={p.facts![what]!} />)}
            </dl>
          )}
          <Menu entries={[link, words]} />
        </>
      );
  }
}

const Count = ({ what, n }: { what: string; n: number }) => (
  <div>
    <dt>{n === 1 ? what.slice(0, -1) : what}</dt>
    <dd>{n.toLocaleString("en-US")}</dd>
  </div>
);

/** What whoever handed it in wants the owner to know. */
export function From({ by, note, floor: id }: { by: string; note: string; floor: string | null }) {
  const { state } = useOffice();
  const floor = state.building?.floors.find((f) => f.id === id);
  const agent = floor?.agents.find((a) => a.name === by);
  return (
    <div className="from">
      {agent && <Portrait name={agent.name} kind={agent} />}
      <p>
        <b>{calledOn(floor)(by)}</b>
        {note}
      </p>
    </div>
  );
}

/** Plays the video here and on the wall. */
function Player({ id, cover }: { id: string; cover: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState({ now: 0, long: 0 });
  const [tall, setTall] = useState(false);
  /** Nobody pressed play yet. */
  const [fresh, setFresh] = useState(true);
  const [wrong, setWrong] = useState(false);
  const film = useRef<HTMLVideoElement | null>(null);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const v = (film.current = filmOf(id));
    host.current!.prepend(v);
    const read = () => {
      setPlaying(!v.paused);
      setAt({ now: v.currentTime, long: Number.isFinite(v.duration) ? v.duration : 0 });
      setTall(v.videoHeight > v.videoWidth);
      if (v.currentTime > 0 || !v.paused) setFresh(false);
    };
    const fail = () => setWrong(true);
    const kinds = ["loadedmetadata", "play", "pause", "ended", "timeupdate", "seeked"] as const;
    for (const kind of kinds) v.addEventListener(kind, read);
    v.addEventListener("error", fail);
    if (v.error) fail();
    read();
    return () => {
      for (const kind of kinds) v.removeEventListener(kind, read);
      v.removeEventListener("error", fail);
      v.pause();
      v.remove();
    };
  }, [id]);
  const toggle = () => {
    const v = film.current!;
    if (v.paused) void v.play().catch(() => setWrong(true));
    else v.pause();
  };
  if (wrong) return <p className="note">This browser cannot play the video. The file may be gone from this computer, or have a format that only YouTube reads.</p>;
  return (
    <div className="watch" ref={host} data-playing={playing} data-tall={tall}>
      {cover && fresh && <img src={coverAt(id)} alt="" />}
      <button type="button" className="start" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
        <Play size={22} strokeWidth={0} fill="currentColor" aria-hidden />
      </button>
      <div className="track">
        <input
          type="range"
          aria-label="Moment of the video"
          aria-valuetext={`${clockOf(at.now)} of ${clockOf(at.long)}`}
          min={0}
          max={at.long || 1}
          step={0.1}
          value={at.now}
          style={{ "--done": `${(at.now / (at.long || 1)) * 100}%` } as CSSProperties}
          onChange={(e) => (film.current!.currentTime = Number(e.target.value))}
        />
        <button type="button" aria-label="Show it on the whole screen" title="Show it on the whole screen" onClick={() => void film.current!.requestFullscreen()}>
          <Maximize size={16} strokeWidth={2} aria-hidden />
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Changing it

export function ChangePost({ id, what }: { id: string; what: "when" | "see" | "ai" | "words" }) {
  const Page = { when: When, see: WhoSees, ai: MadeWithAi, words: Words }[what];
  return <WithPost id={id}>{(post, info) => <Page post={post} info={info} />}</WithPost>;
}

const TIMES = ["12:00", "15:00", "18:00", "20:00"];

interface About {
  post: PostInfo;
  info: PostsInfo;
}

function When({ post: p, info }: About) {
  const { state, act } = useOffice();
  const { timeZone } = state;
  const today = localDate(new Date(), timeZone);
  const planned = p.state === "planned";
  const taken = (date: string) => info.posts.filter((x) => x.id !== p.id && x.privacy === "public" && ["sending", "planned", "posted"].includes(x.state) && localDate(x.when ?? new Date(), timeZone) === date).length >= info.aDay;
  const start = p.when ? localDate(p.when, timeZone) : "now";
  const near = nextDays(7, timeZone).filter((d) => !taken(d));
  const [day, setDay] = useState(start === "now" || near.includes(start) ? start : "other");
  const [date, setDate] = useState(start === "now" ? "" : start);
  const times = [...new Set([...TIMES, info.time])].sort();
  const from = p.when ? localTime(p.when, timeZone) : info.time;
  const [time, setTime] = useState(times.includes(from) ? from : "other");
  const [typed, setTyped] = useState(from);
  const chosen = day === "other" ? date : day;
  const clock = time === "other" ? typed : time;
  const ready = day === "now" || (/^\d{4}-\d\d-\d\d$/.test(chosen) && /^\d\d:\d\d$/.test(clock));
  const when = day === "now" || !ready ? null : instantOf(chosen, clock, timeZone).toISOString();
  const missing =
    !ready ? "Choose a day and a time"
    : when && Date.parse(when) < Date.now() + 15 * 60_000 ? "That is too soon"
    : taken(day === "now" ? today : chosen) ? "That day is full"
    : null;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) void act({ action: "post-change", id: p.id, when }, "back");
      }}
    >
      <Chips label="Day" about={near.length < 7 ? (info.aDay === 1 ? "Days that already have a video are left out." : "Full days are left out.") : undefined} value={day} onChange={setDay} options={[...(planned || taken(today) ? [] : [["now", "Now"] as const]), ...near.map((d) => [d, capital(dayName(d, today))] as const), ["other", "Other"]]}>
        {day === "other" && <input type="date" aria-label="The day" min={today} value={date} onChange={(e) => setDate(e.target.value)} />}
      </Chips>
      {day !== "now" && (
        <Chips label="Time" value={time} onChange={setTime} options={[...times.map((t) => [t, timeText(t)] as const), ["other", "Other"]]}>
          {time === "other" && <input type="time" aria-label="The time" value={typed} onChange={(e) => setTyped(e.target.value)} />}
        </Chips>
      )}
      <SendButton label="Save" missing={missing} />
    </form>
  );
}

/** "18:00" becomes "6:00 PM". */
export const timeText = (time: string) => new Date(`2027-01-01T${time}:00Z`).toLocaleTimeString("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" });

/** One of a few short answers. */
export function Chips<T extends string>({ label, about, value, options, onChange, children }: { label: string; about?: string; value: T; options: ReadonlyArray<readonly [NoInfer<T>, string]>; onChange(value: NoInfer<T>): void; children?: ReactNode }) {
  const name = useId();
  return (
    <fieldset className="amounts">
      <legend>{label}</legend>
      {about && <p>{about}</p>}
      <div>
        {options.map(([v, text]) => (
          <label key={v} data-checked={v === value}>
            <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />
            {text}
          </label>
        ))}
        {children}
      </div>
    </fieldset>
  );
}

function WhoSees({ post: p }: About) {
  const { act } = useOffice();
  const [privacy, setPrivacy] = useState(p.privacy);
  return (
    <form className="form" data-alone onSubmit={(e) => (e.preventDefault(), void act({ action: "post-change", id: p.id, privacy }, "back"))}>
      <Choices
        label="Who can see it"
        value={privacy}
        onChange={setPrivacy}
        options={[
          { value: "public", label: "Everybody", about: "It is found in search and on your channel" },
          { value: "unlisted", label: "Whoever has the link", about: "Good for showing it to somebody first" },
          { value: "private", label: "Only you", about: "Hidden on your channel, until you change it on YouTube" },
        ]}
      />
      <SendButton label="Save" missing={null} />
    </form>
  );
}

function MadeWithAi({ post: p }: About) {
  const { act } = useOffice();
  const [ai, setAi] = useState(p.ai);
  return (
    <form className="form" data-alone onSubmit={(e) => (e.preventDefault(), void act({ action: "post-change", id: p.id, ai }, "back"))}>
      <p>YouTube wants a label where a video looks or sounds real but was made with AI.</p>
      <Choices
        label="Made with AI"
        value={ai ? "yes" : "no"}
        onChange={(v) => setAi(v === "yes")}
        options={[
          { value: "yes", label: "Label it as made with AI", about: "People, places, events or voices that seem real" },
          { value: "no", label: "No label", about: "Animations, screen recordings, help with the script" },
        ]}
      />
      <SendButton label="Save" missing={null} />
    </form>
  );
}

function Words({ post: p }: About) {
  const { act } = useOffice();
  const [title, setTitle] = useState(p.title);
  const [description, setDescription] = useState(p.description);
  const missing =
    !title.trim() ? "Give it a title first"
    : title.trim().length > 100 ? `The title has ${title.trim().length} characters`
    : new TextEncoder().encode(description.trim()).length > 5000 ? "The description is too long"
    : /[<>]/.test(title + description) ? "YouTube allows no < or >"
    : null;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) void act({ action: "post-change", id: p.id, title: title.trim(), description: description.trim() }, "back");
      }}
    >
      <TextField label="Title" hint="YouTube allows 100 characters." value={title} onChange={setTitle} />
      <TextField label="Description" long={9} value={description} onChange={setDescription} />
      <SendButton label="Save" missing={missing} />
    </form>
  );
}

/** Leaving a video out, or taking a planned one back from YouTube. */
export function LeavePost({ id, how }: { id: string; how: "drop" | "back" }) {
  const { act, back, open } = useOffice();
  const done = (ok: boolean) => ok && open({ at: "posts", tab: "check" });
  return (
    <WithPost id={id}>
      {(p) =>
        how === "drop" ? (
          <Confirm
            question={p.by ? "Leave this video out? The file stays with the job, so nothing is lost." : "Leave this video out? Your own file stays where it is."}
            yes="Yes, leave it out"
            onNo={back}
            onYes={() => void act({ action: "post-drop", id }, "stay").then(done)}
          />
        ) : (
          <Confirm question="Delete it from YouTube before it goes live? It moves back to the videos to check." yes="Yes, take it back" danger onNo={back} onYes={() => void act({ action: "post-back", id }, "stay").then(done)} />
        )
      }
    </WithPost>
  );
}

/** The sign of a channel, and what it is called. */
export const ChannelName = ({ title }: { title: string }) => (
  <div className="channel">
    <span aria-hidden>
      <Endless size={24} strokeWidth={2.2} />
    </span>
    <p>
      <b>{title}</b>
      <small>Your channel on YouTube</small>
    </p>
  </div>
);
