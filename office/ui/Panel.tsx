import {
  CalendarClock, CalendarCheck, CirclePause, CirclePlay, ClipboardCheck, Compass, FileText, FlaskConical, History, Lightbulb, MapPin, MessageCircle,
  Phone as Handset, NotebookText, Monitor, MonitorPlay, OctagonX, PackageCheck, Plus, ScrollText, Signpost, Sparkles, SquarePen, TrendingUp, TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import type { Change } from "../../src/anthropic/changes.ts";
import { CONNECTIONS } from "../../src/connections.ts";
import { makesMedia } from "../../src/desk/writer.ts";
import { AI_MEDIA, KIND_TEXT } from "../../src/media/offers.ts";
import type { FeedItem, Role } from "../server/types.ts";
import { isIdle } from "../world/apps.ts";
import { fromTo } from "../world/look.ts";
import { APPEARANCE, BACKUP, TEAM } from "../world/places.ts";
import { pictureAt, readList, readPage } from "./api.ts";
import { clock, day, Loaded, Menu, minutes, nameOf, Portrait, Prose, Sections, usd, usdShort, useLoaded } from "./bits.tsx";
import { useOffice, type OfficeTools, type Seed, type View } from "./context.ts";
import { titleFrom } from "../../src/names.ts";
import { Answer, BuildView, Builds, FROM_WORDS, jobOn, NewBuild, previewOn, StartOn } from "./builds.tsx";
import { Backup, Connect, KeyFile, Restore, StartFresh } from "./Backup.tsx";
import { AddFloor, AgentSettings, ChangeFloor, FIRST_FLOOR, CloseFloor, closeTitle, FloorLimit, FloorTeam, FloorVideos, HireAgent, HouseRules, Models, priceOf, ROLE_JOBS, thinks } from "./floors.tsx";
import { Calendar } from "./Calendar.tsx";
import { Channel, CHANNEL_PARTS } from "./Channel.tsx";
import { Computer } from "./Computer.tsx";
import { Choices, Confirm, SendButton, Spend, TextField } from "./forms.tsx";
import { doingOf } from "./Office.tsx";
import { Gpu } from "./Gpu.tsx";
import { Ideas } from "./Ideas.tsx";
import { Idle } from "./Launcher.tsx";
import { useLine } from "./line.ts";
import { AgentMedia, MEDIA_PARTS, mediaHint, MediaService } from "./Media.tsx";
import { ChangeSpeaks } from "./Narrator.tsx";
import { Phone, useRing } from "./Phone.tsx";
import { Picture } from "./Picture.tsx";
import { ChangePost, LeavePost, Posts, PostView } from "./Posts.tsx";
import { Preview } from "./Preview.tsx";
import { ResultView } from "./Result.tsx";
import { DropScript, Scripts, ScriptView } from "./Scripts.tsx";
import { AccountPage, Accounts, AccountTeams, Appearance, Limit, limitTitle, Settings, Spending, Tools } from "./settings.tsx";
import { ElevenLabsAccount, Voices } from "./Voices.tsx";

const WRAP_UP_USD = 2;

/** The same names as in the menus of the CLI, because messages refer to them. */
const TITLES: Partial<Record<View["at"], string>> = {
  message: "Message",
  start: MENUS.start,
  continue: PLACES.continue.label,
  "continue-one": PLACES.continue.label,
  read: MENUS.read,
  updates: "Updates",
  log: PLACES.watch.label,
  sessions: "All sessions",
  session: MENUS.session,
  raise: "Raise the cap",
  "wrap-up": "Wrap up",
  stop: PLACES.stop.label,
  research: MENUS.research,
  ideas: "Ideas",
  topics: PLACES.topic.label,
  "new-topic": PLACES["topic new"].label,
  team: TEAM,
  hire: "Add an agent",
  "change-floor": "Change this floor",
  "floor-videos": "Videos for YouTube",
  "house-rules": "House rules",
  "floor-limit": "Most for one session",
  "add-floor": PLACES.floor.label,
  models: PLACES.models.label,
  settings: MENUS.settings,
  spending: MENUS.spending,
  automatic: MENUS.automatic,
  "schedule-on": PLACES["schedule --apply"].label,
  rules: PLACES.rules.label,
  gpu: PLACES.gpu.label,
  accounts: PLACES.login.label,
  appearance: APPEARANCE,
  backup: BACKUP,
  "backup-connect": "Connect GitHub",
  "key-file": "Key file",
  restore: "Go back to a backup",
  "start-fresh": "Start fresh",
  tools: MENUS.tools,
  instructions: PLACES.prompt.label,
  "account-teams": PLACES.agents.label,
  notes: PLACES.memory.label,
  experiments: PLACES.experiments.label,
  direction: PLACES.steer.label,
  posts: "Posts",
  post: "Video",
  calendar: "Calendar",
  scripts: "Scripts",
  script: "Script",
  "script-drop": "Do not make it",
  phone: "Phone",
  voices: "Voices for calls",
};

const POST = { when: "When", see: "Who can see it", ai: "Made with AI", words: "Title and description", drop: "Do not post it", back: "Take it back" };

export function titleOf(view: View, { state, floor }: OfficeTools): string {
  switch (view.at) {
    case "builds":
      return jobOn(floor).many;
    case "new-build":
      return jobOn(floor).start;
    case "add-floor":
      return state.building?.fresh ? FIRST_FLOOR : TITLES["add-floor"]!;
    case "close-floor":
      return floor ? closeTitle(floor) : "";
    case "agent":
      return floor?.agents.find((a) => a.agent === view.agent)?.name ?? "";
    case "page":
      return view.title;
    case "limit":
      return limitTitle(view.of);
    case "account":
      return CONNECTIONS[view.of].title;
    case "person":
    case "chat":
    case "call":
      return view.name;
    case "screen":
      return `${view.name}'s computer`;
    case "build":
      return nameOf(view.name);
    case "preview":
      return previewOn(floor);
    case "build-speaks":
      return "Who speaks";
    case "result":
      return view.title;
    case "answer":
      if (view.scripts) return view.scripts.length === 1 ? "Make the video" : "Make the videos";
      return view.design ? `Build ${view.design.name}` : view.kind === "change" ? "Ask for changes" : view.kind === "more" && view.approved ? "Let the team go on" : nameOf(view.name);
    case "post-change":
      return POST[view.what];
    case "post-leave":
      return POST[view.how];
    case "channel":
      return view.part ? CHANNEL_PARTS[view.part] : CONNECTIONS.youtube.title;
    case "agent-media":
      return view.kind ? KIND_TEXT[view.kind].title : AI_MEDIA;
    case "media-service":
      return view.part ? MEDIA_PARTS[view.part] : PLACES.media.label;
    case "start-on":
      return view.topic === state.topic?.name ? PLACES.run.label : view.topic === "exploration" ? PLACES.explore.label : nameOf(view.topic);
    case "rules-of":
      return `Rules for the ${view.role}`;
    default:
      return TITLES[view.at] ?? "";
  }
}

export function Panel({ view }: { view: View }) {
  const { stage, state, floor, session, go, act, back } = useOffice();
  const topic = state.topic?.name;
  /** Whose team and notes the menus are about. */
  const about = session?.topic ?? (!floor || floor.work === "research" ? topic : undefined);
  /** The same for the tools, which are there on every floor. */
  const whose = about ?? topic;
  const nowhere = <p>Go to a floor first.</p>;
  const unread = <p>The settings of the building cannot be read.</p>;
  const preview = session?.mode === "build" && floor?.work === "software" && { label: previewOn(floor), icon: MonitorPlay, onChoose: () => go({ at: "preview", name: session.topic }) };
  const page = (title: string, query: Record<string, string>) => () => go({ at: "page", title, query });

  switch (view.at) {
    case "person":
      return <PersonView name={view.name} />;
    case "screen":
      return <Computer name={view.name} />;
    case "phone":
    case "chat":
    case "call":
      return <Phone view={view} />;
    case "voices":
      return floor ? <Voices floor={floor} /> : nowhere;
    case "message":
      return <Message item={stage.history.find((f) => f.id === view.id) ?? stage.feed.find((f) => f.id === view.id)} />;
    case "page":
      return <PageView query={view.query} />;

    // Starting and continuing
    case "start":
      return (
        <Menu
          entries={[
            topic !== undefined && { label: PLACES.run.label, hint: nameOf(topic), icon: FlaskConical, onChoose: () => go({ at: "start-on", topic }) },
            { label: PLACES.explore.label, icon: Compass, onChoose: () => go({ at: "start-on", topic: "exploration" }) },
          ]}
        />
      );
    case "start-on":
      return <StartOn topic={view.topic} />;
    case "new-build":
      return floor ? <NewBuild floor={floor} from={view.from} /> : nowhere;
    case "continue":
      return <SessionList continuable />;
    case "continue-one":
      return <Continue id={view.session} />;

    // Reading
    case "read":
      return (
        <>
          <Menu
            entries={[
              session && { label: PLACES.brief.label, icon: FileText, onChoose: page("Brief", { name: "brief", session: session.id }) },
              preview,
              session && { label: "Updates", hint: String(stage.history.filter((f) => f.headline).length || ""), icon: MessageCircle, onChoose: () => go({ at: "updates" }) },
              session && { label: PLACES.watch.label, icon: ScrollText, onChoose: () => go({ at: "log" }) },
              session && { label: PLACES.memory.label, icon: NotebookText, onChoose: () => go({ at: "notes", topic: session.topic }) },
            ]}
          />
          <Menu
            entries={[
              { label: "All sessions", icon: History, onChoose: () => go({ at: "sessions" }) },
              state.canContinue && { label: PLACES.continue.label, icon: CirclePlay, onChoose: () => go({ at: "continue" }) },
            ]}
          />
        </>
      );
    case "updates":
      return <Updates />;
    case "log":
      return <Log />;
    case "notes":
      return <Notes topic={view.topic} />;
    case "sessions":
      return <SessionList />;

    // The running session
    case "session":
      return session?.running ? (
        <>
          <Menu
            entries={[
              preview,
              { label: "Raise the cap", hint: session.capUsd === null ? null : usd(session.capUsd), icon: TrendingUp, onChoose: () => go({ at: "raise" }) },
              { label: "Wrap up", icon: PackageCheck, onChoose: () => go({ at: "wrap-up" }) },
              { label: PLACES.stop.label, icon: OctagonX, onChoose: () => go({ at: "stop" }) },
            ]}
          />
          <Menu entries={[{ label: "Start another beside it", icon: Plus, onChoose: () => go({ at: floor?.work === "research" ? "start" : "new-build" }) }]} />
        </>
      ) : (
        <p>The session is over.</p>
      );
    case "raise":
      return <Raise />;
    case "wrap-up":
      return <WrapUp />;
    case "stop":
      return <Stop />;

    // Builds
    case "builds":
      return floor ? isIdle("work", floor) ? <Idle app="work" /> : <Builds floor={floor} /> : nowhere;
    case "build":
      return <BuildView name={view.name} />;
    case "build-speaks":
      return <ChangeSpeaks name={view.name} />;
    case "preview":
      return <Preview name={view.name} />;
    case "answer":
      return <Answer {...view} />;
    case "result":
      return <ResultView session={view.session} />;

    // Scripts, ideas and dates
    case "calendar":
      return floor ? <Calendar key={floor.id} floor={floor} /> : nowhere;
    case "ideas":
      return floor ? <Ideas key={floor.id} floor={floor} /> : nowhere;
    case "scripts":
      return floor ? isIdle("scripts", floor) ? <Idle app="scripts" /> : <Scripts floor={floor} tab={view.tab} /> : nowhere;
    case "script":
      return floor ? <ScriptView floor={floor} id={view.id} /> : nowhere;
    case "script-drop":
      return floor ? <DropScript floor={floor} id={view.id} /> : nowhere;

    // Videos for the channel
    case "posts":
      return floor && isIdle("posts", floor) ? <Idle app="posts" /> : <Posts tab={view.tab} />;
    case "post":
      return <PostView id={view.id} />;
    case "post-change":
      return <ChangePost id={view.id} what={view.what} />;
    case "post-leave":
      return <LeavePost id={view.id} how={view.how} />;
    case "channel":
      return <Channel part={view.part} />;

    // Research
    case "research":
      if (floor && isIdle("research", floor)) return <Idle app="research" />;
      return (
        <>
          <Menu
            entries={[
              { label: PLACES.ideas.label, icon: Lightbulb, onChoose: () => go({ at: "ideas" }) },
              topic !== undefined && { label: PLACES.experiments.label, icon: FlaskConical, onChoose: () => go({ at: "experiments", topic }) },
              topic !== undefined && { label: PLACES.report.label, icon: FileText, onChoose: page("Report", { name: "report", topic }) },
              topic !== undefined && { label: PLACES.memory.label, icon: NotebookText, onChoose: () => go({ at: "notes", topic }) },
              topic !== undefined && { label: PLACES.steer.label, icon: Signpost, onChoose: () => go({ at: "direction", topic }) },
            ]}
          />
          <Menu
            entries={[
              { label: PLACES.topic.label, hint: topic && nameOf(topic), icon: MapPin, onChoose: () => go({ at: "topics" }) },
              { label: PLACES["topic new"].label, icon: Plus, onChoose: () => go({ at: "new-topic" }) },
            ]}
          />
        </>
      );
    case "experiments":
      return <Experiments topic={view.topic} />;
    case "direction":
      return <Direction topic={view.topic} />;
    case "topics":
      return <Topics />;
    case "new-topic":
      return <NewTopic from={view.from} />;

    // The team of this floor
    case "team":
      return floor ? <FloorTeam floor={floor} /> : nowhere;
    case "agent":
      return floor ? <AgentSettings floor={floor} agent={view.agent} /> : nowhere;
    case "agent-media":
      return floor ? <AgentMedia floor={floor} agent={view.agent} kind={view.kind} /> : nowhere;
    case "hire":
      return floor ? <HireAgent floor={floor} as={view.as} /> : nowhere;
    case "change-floor":
      return floor ? <ChangeFloor floor={floor} /> : nowhere;
    case "floor-videos":
      return floor ? <FloorVideos floor={floor} /> : nowhere;
    case "house-rules":
      return floor ? <HouseRules floor={floor} /> : nowhere;
    case "floor-limit":
      return floor && state.building ? <FloorLimit floor={floor} /> : nowhere;
    case "close-floor":
      return floor ? <CloseFloor floor={floor} /> : nowhere;

    // The whole building
    case "add-floor":
      return <AddFloor team={view.team} />;
    case "models":
      return <Models />;
    case "settings":
      return <Settings />;
    case "spending":
      return state.building ? <Spending building={state.building} /> : unread;
    case "limit":
      return state.building ? <Limit of={view.of} building={state.building} /> : unread;
    case "appearance":
      return <Appearance tab={view.tab} />;
    case "backup":
      return <Backup />;
    case "backup-connect":
      return <Connect onDone={back} />;
    case "key-file":
      return <KeyFile />;
    case "restore":
      return <Restore />;
    case "start-fresh":
      return <StartFresh />;
    case "accounts":
      return <Accounts />;
    case "account":
      return view.of === "elevenlabs" ? <ElevenLabsAccount /> : <AccountPage of={view.of} />;
    case "media-service":
      return <MediaService part={view.part} />;
    case "gpu":
      return <Gpu />;
    case "rules":
      return <Rules />;
    case "rules-of":
      return <RulesOf role={view.role as Role} />;
    case "tools":
      return <Tools about={whose} />;
    case "account-teams":
      return <AccountTeams />;
    case "automatic":
      return (
        topic !== undefined && (
          <>
            <p>Research on {nameOf(topic)} that starts without you.</p>
            <Menu
              entries={[
                { label: PLACES["schedule --apply"].label, icon: CalendarCheck, onChoose: () => go({ at: "schedule-on", topic }) },
                { label: PLACES.schedule.label, icon: CalendarClock, onChoose: page(PLACES.schedule.label, { name: "schedule", topic }) },
                state.topic!.paused
                  ? { label: PLACES.resume.label, icon: CirclePlay, onChoose: () => go({ at: "topics" }) }
                  : { label: PLACES.pause.label, icon: CirclePause, onChoose: () => void act({ action: "pause", topic, paused: true }, "stay") },
              ]}
            />
          </>
        )
      );
    case "schedule-on":
      return <ScheduleOn topic={view.topic} />;
    case "instructions":
      return whose !== undefined ? <Instructions topic={whose} /> : nowhere;
  }
}

// ---------------------------------------------------------------------------
// People and messages

function PersonView({ name }: { name: string }) {
  const { stage, state, floor, session, go, compose } = useOffice();
  const line = useLine();
  const ring = useRing();
  const p = stage.people.find((x) => x.name === name);
  useEffect(() => void (floor && line.readVoices(floor.id).catch(() => {})), [floor?.id]);
  if (!p) return <p>{name} is not here at this moment.</p>;
  const mine = stage.history.filter((f) => f.who === name || f.to === name);
  const messages = mine.filter((f) => f.headline).toReversed();
  const steps = mine.filter((f) => f.step).slice(-15).toReversed();
  const picture = stage.pictures.get(name);
  const settings = floor?.agents.find((a) => a.agent === p.agent);
  return (
    <>
      <div className="person">
        <Portrait name={p.name} kind={p} state={p.state} size={84} />
        <p>{p.role ? ROLE_JOBS[p.role] : settings?.job}</p>
      </div>
      <p className="now" data-state={p.state}>
        {doingOf(p)}
      </p>
      {(p.seconds !== null || p.costUsd !== null) && (
        <p>
          {p.seconds !== null && `${minutes(p.seconds * 1000)} of work`}
          {p.costUsd !== null && `, ${usd(p.costUsd)} so far`}
        </p>
      )}
      {!stage.replay && (
        <div className="reach">
          <button type="button" onClick={() => go({ at: "chat", name })}>
            <MessageCircle size={18} strokeWidth={1.8} aria-hidden />
            Text
          </button>
          <button type="button" onClick={() => ring(name)}>
            <Handset size={18} strokeWidth={1.8} aria-hidden />
            Call
          </button>
        </div>
      )}
      {stage.screenOf(name).length > 0 && (
        <button type="button" className="peek" onClick={() => go({ at: "screen", name })}>
          {picture && <Picture key={picture.id} as="desktop" src={pictureAt(stage.session!.id, picture.id)} alt="" />}
          <span>
            <Monitor size={18} strokeWidth={1.7} aria-hidden />
            Open this computer
          </span>
        </button>
      )}
      {settings && !stage.replay && (
        <Menu
          entries={[
            { label: thinks(settings), icon: SquarePen, about: `${priceOf(settings.model)}, for a million tokens. Change the model, the job or what it may do.`, onChoose: () => go({ at: "agent", agent: settings.agent }) },
            settings.media !== null &&
              (state.media || makesMedia({ name: settings.name, can: settings.can, like: undefined })) && {
                label: AI_MEDIA,
                icon: Sparkles,
                hint: mediaHint(settings, state.media),
                about: state.media ? "Clips, pictures and music" : "Connect a service first, such as Google",
                onChoose: () => go({ at: "agent-media", agent: settings.agent }),
              },
          ]}
        />
      )}
      {session?.running && !stage.replay && (
        <button type="button" className="wide" onClick={compose}>
          {PLACES.tell.label}
        </button>
      )}
      {messages.length > 0 && (
        <>
          <h3>Said and heard</h3>
          <MessageList items={messages} timeZone={state.timeZone} onOpen={(id) => go({ at: "message", id })} />
        </>
      )}
      {steps.length > 0 && (
        <>
          <h3>Last steps</h3>
          <ol className="steps">
            {steps.map((f) => (
              <li key={f.id}>
                <time>{clock(f.at, state.timeZone)}</time>
                <span>{f.text}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

function MessageList({ items, timeZone, onOpen }: { items: FeedItem[]; timeZone: string; onOpen(id: string): void }) {
  return (
    <ol className="messages">
      {items.map((f) => (
        <li key={f.id}>
          <button type="button" onClick={() => onOpen(f.id)}>
            <span>
              <b>{fromTo(f)}</b>
              <time>{clock(f.at, timeZone)}</time>
            </span>
            {f.headline}
          </button>
        </li>
      ))}
    </ol>
  );
}

function Message({ item }: { item: FeedItem | undefined }) {
  const { state } = useOffice();
  if (!item) return <p>This message is not here any more.</p>;
  return (
    <div className="said">
      <p className="from">
        <b>{fromTo(item)}</b> at {clock(item.at, state.timeZone)}
      </p>
      <Prose>{item.text}</Prose>
    </div>
  );
}

function Updates() {
  const { stage, state, go } = useOffice();
  const items = stage.history.filter((f) => f.headline).toReversed();
  if (!items.length) return <p>The team has not written anything yet.</p>;
  return <MessageList items={items} timeZone={state.timeZone} onOpen={(id) => go({ at: "message", id })} />;
}

function Log() {
  const { stage, state, session } = useOffice();
  const [count, setCount] = useState(200);
  const items = stage.history.slice(-count).toReversed();
  return (
    <>
      {session && (
        <p>
          <a href={session.url} target="_blank" rel="noreferrer noopener">
            Open it in the Anthropic Console
          </a>
        </p>
      )}
      <ol className="steps">
        {items.map((f) => (
          <li key={f.id} data-message={!f.step}>
            <time>{clock(f.at, state.timeZone)}</time>
            <span>
              <b>{fromTo(f)}</b> {f.text}
            </span>
          </li>
        ))}
      </ol>
      {stage.history.length > count && (
        <button type="button" className="wide" onClick={() => setCount(count + 400)}>
          Show earlier ones
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// The session

function Raise() {
  const { state, session, act, back } = useOffice();
  const [note, setNote] = useState("");
  if (!session?.running || !state.money) return <p>The session is over.</p>;
  const cap = session.capUsd ?? 0;
  return (
    <Spend
      money={state.money}
      label={`Raise the cap of ${usd(cap)} by how much?`}
      suggested={5}
      already={Math.max(0, cap - (session.costUsd ?? 0))}
      about={(n) => `The session may then spend up to ${usd(cap + n)} in total.`}
      question={(n) => `Let this session spend up to ${usd(cap + n)} in total?`}
      yes="Yes, raise it"
      button="Raise the cap"
      onSpend={(n, overDaily) => void act({ action: "raise", session: session.id, usd: n, overDaily, note: note || undefined }).then((ok) => ok || back())}
    >
      <TextField label="Tell the manager what it is for?" hint="Leave empty to only raise the cap. A message costs a little, because the manager has to read it." long={3} value={note} onChange={setNote} />
    </Spend>
  );
}

function WrapUp() {
  const { session, act, back } = useOffice();
  if (!session?.running) return <p>The session is over.</p>;
  return (
    <Confirm
      question={`Ask the team to finish now? No new work: it reviews what is there, writes the brief and publishes. That may cost up to $${WRAP_UP_USD} more, or less if the cap comes first.`}
      yes="Yes, wrap up"
      onNo={back}
      onYes={() => void act({ action: "wrap-up", session: session.id })}
    />
  );
}

function Stop() {
  const { session, act, back } = useOffice();
  if (!session?.running) return <p>The session is over.</p>;
  return (
    <Confirm
      question="Stop the whole team now? What it saved so far is kept, and you can continue the session later. Work in progress may be lost."
      yes="Yes, stop it"
      danger
      onNo={back}
      onYes={() => void act({ action: "stop", session: session.id })}
    />
  );
}

function SessionList({ continuable }: { continuable?: boolean }) {
  const { stage, state, floor, go, watch, busy } = useOffice();
  const rows = useLoaded(() => readList("sessions", floor ? { floor: floor.id } : {}), `sessions ${floor?.id}`);
  const open = (id: string | null) => stage.storeys.some((f) => f.id === id);
  return (
    <Loaded from={rows}>
      {(all) => {
        const list = continuable ? all.filter((s) => s.canContinue) : all;
        if (!list.length) return <p>{continuable ? "There is no session that can go on. They can be continued for 7 days." : "There is no session yet."}</p>;
        return (
          <ul className="rows">
            {list.map((s) => (
              <li key={s.id}>
                <h3>{nameOf(s.topic)}</h3>
                <p>
                  {day(s.createdAt, state.timeZone)}, {clock(s.createdAt, state.timeZone)}, {s.costUsd === null ? "cost not known yet" : usd(s.costUsd)}
                  {s.running && ", running now"}
                </p>
                {s.summary && <p className="summary">{s.summary}</p>}
                <div className="buttons">
                  {continuable ? (
                    <button type="button" className="primary" onClick={() => go({ at: "continue-one", session: s.id })}>
                      Continue it
                    </button>
                  ) : (
                    <>
                      <button type="button" onClick={() => go({ at: "page", title: "Brief", query: { name: "brief", session: s.id } })}>
                        Read the brief
                      </button>
                      {open(s.floor) && (
                        <button type="button" disabled={busy} onClick={() => void watch(s.id, s.floor!)}>
                          {s.running ? "Watch it from the start" : "Watch it again"}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        );
      }}
    </Loaded>
  );
}

/** A session keeps the team it started with, so this says what will not count if it goes on. */
function ChangedSince({ changes, instead, onNew }: { changes: Change[]; instead: string; /** Null if a new session cannot be started from here. */ onNew: (() => void) | null }) {
  return (
    <section className="since">
      <h3>
        <TriangleAlert size={17} aria-hidden /> This session keeps its old team
      </h3>
      <p>These changed after it started. They do not count if you continue it:</p>
      <ul>
        {changes.map((c) => (
          <li key={`${c.who} ${c.what}`}>
            {c.who && <b>{c.who}</b>}
            {c.what}
          </li>
        ))}
      </ul>
      <p>{instead}</p>
      {onNew && (
        <div className="buttons">
          <button type="button" onClick={onNew}>
            Start a new session with them
          </button>
        </div>
      )}
    </section>
  );
}

function Continue({ id }: { id: string }) {
  const { state, act, back, go: open } = useOffice();
  const [what, setWhat] = useState<"finish" | "go on">("finish");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const found = useLoaded(async () => {
    const s = (await readList("sessions")).find((x) => x.id === id);
    if (!s) throw new Error("That session is not on the list any more");
    // Only research topics take turns. Everything else runs beside them.
    const [ready, topics, changes] = await Promise.all([readList("ready", { topic: s.topic }), readList("topics"), readList("changes", { topic: s.topic, session: id })]);
    const build = s.topic === "exploration" || topics.some((t) => t.name === s.topic) ? null : await readList("build", { of: s.topic });
    return { s, ready, changes, build, beside: s.topic === "exploration" || build !== null };
  }, id);
  return (
    <Loaded from={found}>
      {({ s, ready, changes, beside, build }) => {
        const { money } = ready;
        if (ready.running) return <p>The team is working on {nameOf(s.topic)} already. Two sessions at once would write the same notes.</p>;
        const which = `the session of ${day(s.createdAt, state.timeZone)} on ${nameOf(s.topic)}`;
        const switches = !beside && s.topic !== state.topic?.name;
        const extra = [changes.length > 0 && "It goes on without what you changed since.", switches && `This also switches your topic to ${nameOf(s.topic)}.`, ready.scheduledUsd !== null && `Its automatic sessions start again too, up to ${usd(ready.scheduledUsd)} each.`].filter(Boolean).join(" ") || null;
        const over = WRAP_UP_USD > money.leftTodayUsd;
        const go = (usdMore: number, overDaily: boolean) => void act({ action: "continue", session: id, wrapUp: what === "finish", note: what === "go on" ? note || undefined : undefined, usd: usdMore, overDaily }).then((ok) => ok || back());
        if (asking) {
          return (
            <Confirm
              question={[`Let ${which} finish up, for up to ${usd(WRAP_UP_USD)}?`, over && `Today could then reach ${usd(money.todayUsd + money.runningUsd + WRAP_UP_USD)}, over your limit of ${usd(money.dailyUsd)}.`, extra].filter(Boolean).join(" ")}
              yes={over ? "Yes, continue it, over today's limit" : "Yes, continue it"}
              onNo={() => setAsking(false)}
              onYes={() => go(WRAP_UP_USD, over)}
            />
          );
        }
        const choice = (
          <>
            {changes.length > 0 && (
              <ChangedSince
                changes={changes}
                instead={switches ? `To use them, switch your topic to ${nameOf(s.topic)} and start a new session.` : "A new session uses them. It starts from the team's notes and what is published, not from this conversation."}
                onNew={switches ? null : () => open(build ? { at: "answer", name: s.topic, kind: "more", approved: !build.needsApproval } : { at: "start-on", topic: s.topic })}
              />
            )}
            <Choices
              label={`What should ${which} do?`}
              value={what}
              onChange={setWhat}
              options={[
                { value: "finish", label: "Finish up", about: `Review, write the brief and publish. Up to $${WRAP_UP_USD}` },
                { value: "go on", label: "Go on with the work", about: "You choose the amount" },
              ]}
            />
          </>
        );
        if (what === "finish") {
          return (
            <div className="form">
              {choice}
              <button type="button" className="primary wide" onClick={() => setAsking(true)}>
                Continue the session
              </button>
            </div>
          );
        }
        return (
          <Spend money={money} label="How much more may it spend?" suggested={5} question={(n) => `Continue ${which} with up to ${usd(n)} more?`} yes="Yes, continue it" button="Continue the session" warning={extra} onSpend={go}>
            {choice}
            <TextField label="What should it do with it?" hint="Leave empty to let it go on where it stopped." long={4} value={note} onChange={setNote} />
          </Spend>
        );
      }}
    </Loaded>
  );
}

// ---------------------------------------------------------------------------
// Texts

function PageView({ query }: { query: Record<string, string> }) {
  const page = useLoaded(() => readPage(query), JSON.stringify(query));
  return <Loaded from={page}>{(p) => (p.kind === "markdown" ? <Prose>{p.text}</Prose> : <pre tabIndex={0}>{p.text}</pre>)}</Loaded>;
}

function Notes({ topic }: { topic: string }) {
  const { go } = useOffice();
  const notes = useLoaded(() => readList("notes", { topic }), topic);
  return (
    <Loaded from={notes}>
      {(files) => (files.length ? <Menu entries={files.map((f) => ({ label: f.path.slice(1), about: f.about || undefined, onChoose: () => go({ at: "page", title: f.path.slice(1), query: { name: "note", topic, path: f.path } }) }))} /> : <p>The team has no notes yet.</p>)}
    </Loaded>
  );
}

function Instructions({ topic }: { topic: string }) {
  const { go } = useOffice();
  const agents = useLoaded(() => readList("agents", { topic }), topic);
  return (
    <Loaded from={agents}>
      {(list) => (
        <>
          <p>The team for {nameOf(topic)}.</p>
          <Menu entries={list.map(({ id, name }) => ({ label: name, onChoose: () => go({ at: "page", title: `Instructions: ${name}`, query: { name: "instructions", topic, agent: id } }) }))} />
        </>
      )}
    </Loaded>
  );
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------------------------------------------------------------------------
// Research

/** What exploring found. `heading`: something else is above it. */
export function FoundIdeas({ heading }: { heading: boolean }) {
  const ideas = useLoaded(() => readList("ideas"), "ideas");
  return (
    <Loaded from={ideas}>
      {({ ideas: list, problem }) => (
        <>
          {heading && list.length > 0 && <h3>Found by the team</h3>}
          {problem && <p className="note">{problem}</p>}
          {!list.length && !problem && !heading && <p>There are no ideas yet. "{PLACES.explore.label}" starts a session that searches for some.</p>}
          {list.map((idea) => (
            <Idea key={idea.id} idea={idea} again={ideas.again} />
          ))}
        </>
      )}
    </Loaded>
  );
}

type IdeaOf = Awaited<ReturnType<typeof readList<"ideas">>>["ideas"][number];

function Idea({ idea, again }: { idea: IdeaOf; again(): void }) {
  const { act, busy } = useOffice();
  const [saying, setSaying] = useState<"more" | "no" | null>(null);
  const [note, setNote] = useState("");
  const mark = async (verdict: "more" | "no" | null) => {
    if (!(await act({ action: "mark-idea", id: idea.id, verdict, note: note || undefined }, "stay"))) return;
    setSaying(null);
    setNote("");
    again();
  };
  return (
    <article className="idea" data-unwanted={idea.mark?.verdict === "no"}>
      <h3>{idea.title}</h3>
      <p>
        <b>{idea.score} of 10</b>. {idea.facts}
      </p>
      {idea.mark && (
        <p className="mark">
          You said: {idea.mark.verdict === "more" ? "more like this" : "not for me"}
          {idea.mark.note && `. ${idea.mark.note}`}
        </p>
      )}
      <Sections sections={idea.sections} />
      {idea.sources.length > 0 && (
        <ul className="sources">
          {idea.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
            </li>
          ))}
        </ul>
      )}
      {saying ? (
        <form className="form" onSubmit={(e) => (e.preventDefault(), void mark(saying))}>
          <TextField label={saying === "more" ? "What do you like about it?" : "What is wrong with it?"} hint="The team reads this. Leave it empty if there is nothing to add." long={2} value={note} onChange={setNote} />
          <div className="buttons">
            <button type="button" onClick={() => setSaying(null)}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {saying === "more" ? "Save: more like this" : "Save: not for me"}
            </button>
          </div>
        </form>
      ) : (
        <div className="buttons">
          <button type="button" onClick={() => setSaying("more")}>
            More like this
          </button>
          <button type="button" onClick={() => setSaying("no")}>
            Not for me
          </button>
          {idea.mark && (
            <button type="button" disabled={busy} onClick={() => void mark(null)}>
              Remove my mark
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void act({ action: "idea-to-topic", id: idea.id }, "stay")}>
            Make it a topic
          </button>
        </div>
      )}
    </article>
  );
}

function Experiments({ topic }: { topic: string }) {
  const { go } = useOffice();
  const ledger = useLoaded(() => readList("experiments", { topic }), topic);
  return (
    <Loaded from={ledger}>
      {({ records, unreadable }) =>
        !records.length && !unreadable ? (
          <p>No experiments yet.</p>
        ) : (
          <Menu
            entries={[
              ...records.map((r) => ({ label: r.id, hint: capitalized(r.verdict.replaceAll("_", " ")), about: r.question, onChoose: () => go({ at: "page", title: r.id, query: { name: "experiment", topic, id: r.id } }) })),
              { label: "All, with checks", icon: ClipboardCheck, hint: unreadable ? `${unreadable} cannot be read` : undefined, about: "Whether every record is complete and unchanged", onChoose: () => go({ at: "page", title: "All experiments", query: { name: "audit", topic } }) },
            ]}
          />
        )
      }
    </Loaded>
  );
}

function Direction({ topic }: { topic: string }) {
  const { act } = useOffice();
  const [text, setText] = useState("");
  const direction = useLoaded(() => readPage({ name: "direction", topic }), topic);
  return (
    <>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void act({ action: "steer", topic, text }, "stay").then((ok) => ok && (setText(""), direction.again()));
        }}
      >
        <TextField label="What should the next sessions focus on?" hint="It applies until you change it. For a session that is running now, send a message." long={4} value={text} onChange={setText} />
        <SendButton label="Save the direction" missing={text.trim() ? null : "Write it first"} />
      </form>
      <h3>So far</h3>
      <Loaded from={direction}>{(p) => <Prose>{p.text}</Prose>}</Loaded>
    </>
  );
}

function Topics() {
  const { act, busy } = useOffice();
  const topics = useLoaded(async () => Promise.all((await readList("topics")).map(async (t) => ({ ...t, scheduledUsd: t.active ? null : await readList("ready", { topic: t.name }).then((r) => r.scheduledUsd, () => null) }))), "topics");
  const { state } = useOffice();
  const [asking, setAsking] = useState<{ name: string; usd: number } | null>(null);
  const change = (name: string) => void act({ action: "switch-topic", topic: name });
  if (asking) return <Confirm question={`${asking.name} has automatic sessions, which start again when you switch to it: up to ${usd(asking.usd)} each.`} yes="Switch, and let them start" onNo={() => setAsking(null)} onYes={() => change(asking.name)} />;
  return (
    <Loaded from={topics}>
      {(list) => (
        <ul className="rows">
          {list.map((t) => (
            <li key={t.name}>
              <h3>{t.title}</h3>
              <p>{t.name}</p>
              <div className="buttons">
                {t.active && !state.topic?.paused ? (
                  <p>The team works on this one now.</p>
                ) : (
                  <button type="button" disabled={busy} onClick={() => (t.scheduledUsd ? setAsking({ name: t.name, usd: t.scheduledUsd }) : t.active ? void act({ action: "pause", topic: t.name, paused: false }) : change(t.name))}>
                    {t.active ? PLACES.resume.label : "Switch to this topic"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Loaded>
  );
}

function NewTopic({ from }: { from?: Seed }) {
  const { act } = useOffice();
  const [title, setTitle] = useState(from?.title ?? "");
  const [goal, setGoal] = useState(from?.goal ?? "");
  const called = title.trim() || titleFrom(goal);
  const missing = goal.trim().length < 20 ? "Describe the goal first" : null;
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), missing || void act({ action: "new-topic", title: called, goal, idea: from?.idea }))}>
      <TextField label="What do you want to find out?" hint="One or two sentences. The team works towards this." long={5} value={goal} onChange={setGoal} />
      {goal.trim() && <TextField label="Name" hint={FROM_WORDS} value={title || titleFrom(goal)} onChange={setTitle} />}
      <SendButton label="Create the topic" missing={missing} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Settings

function Rules() {
  const { go } = useOffice();
  const rules = useLoaded(() => readList("rules"), "rules");
  return (
    <Loaded from={rules}>
      {(list) => <Menu entries={list.map((r) => ({ label: capitalized(r.role), hint: r.rules.length ? `${r.rules.length} rule${r.rules.length === 1 ? "" : "s"}` : "None yet", onChoose: () => go({ at: "rules-of", role: r.role }) }))} />}
    </Loaded>
  );
}

function RulesOf({ role }: { role: Role }) {
  const { act, busy } = useOffice();
  const [text, setText] = useState("");
  const [removing, setRemoving] = useState<number | null>(null);
  const rules = useLoaded(async () => (await readList("rules")).find((r) => r.role === role)!, role);
  return (
    <Loaded from={rules}>
      {({ who, rules: list }) => (
        <>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) void act({ action: "add-rule", role, text }, "stay").then((ok) => ok && (setText(""), rules.again()));
            }}
          >
            <TextField label={`What must ${who} always, or never, do?`} hint="One rule at a time, in your own words." long={3} value={text} onChange={setText} />
            <SendButton label="Add the rule" missing={text.trim() ? null : "Write the rule first"} />
          </form>
          <ol className="rules">
            {list.map((rule, i) => (
              <li key={rule}>
                <p>{rule}</p>
                {removing === i ? (
                  <Confirm question="Remove this rule?" yes="Yes, remove it" no="Keep it" onNo={() => setRemoving(null)} onYes={() => void act({ action: "remove-rule", role, index: i, rule }, "stay").then(() => (setRemoving(null), rules.again()))} />
                ) : (
                  <button type="button" onClick={() => setRemoving(i)}>
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ol>
          <button type="button" disabled={busy} className="wide" onClick={() => void act({ action: "open-rules", role }, "stay")}>
            Edit the file
          </button>
        </>
      )}
    </Loaded>
  );
}

function ScheduleOn({ topic }: { topic: string }) {
  const { act, back } = useOffice();
  const plan = useLoaded(() => readList("schedule", { topic }), topic);
  return (
    <Loaded from={plan}>
      {(p) =>
        p.errors.length || !p.enabled ? (
          <>
            <p>They cannot be turned on yet:</p>
            <ul className="problems">
              {!p.enabled && <li>Automatic sessions are switched off in building/topics/{topic}/everloop.yaml. To allow them, set enabled to true under schedule in that file.</li>}
              {p.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </>
        ) : (
          <Confirm question={`Let sessions start by themselves ("${p.cron}", ${p.timezone})? They can spend up to ${usd(p.monthlyUsd)} a month, until you pause the topic.`} yes="Yes, turn them on" onNo={back} onYes={() => void act({ action: "schedule-on", topic })} />
        )
      }
    </Loaded>
  );
}
