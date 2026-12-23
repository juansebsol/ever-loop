import {
  Activity, BookMarked, Bot, CalendarClock, CalendarCheck, CirclePause, CirclePlay, ClipboardCheck, Compass, Cpu, DollarSign, Download, Eye, FileText, FlaskConical, FolderOpen, Hammer, HeartPulse, History, KeyRound, Lightbulb, ListChecks,
  MapPin, MessageCircle, NotebookText, OctagonX, PackageCheck, Plus, RefreshCw, RotateCw, ScrollText, Search, Signpost, SquarePen, Timer, TrendingUp, Wrench,
} from "lucide-react";
import { useState } from "react";
import { MENUS, PLACES } from "../../src/cli/live/menu.ts";
import type { FeedItem, Role } from "../server/types.ts";
import { readList, readPage } from "./api.ts";
import { clock, day, Loaded, Menu, minutes, Portrait, Prose, Sections, usd, useLoaded } from "./bits.tsx";
import { useOffice, type OfficeTools, type View } from "./context.ts";
import { Choices, Confirm, Spend, TextField } from "./forms.tsx";
import { Answer, BuildView, Builds, NewBuild, StartOn } from "./builds.tsx";
import { doingOf } from "./Office.tsx";

const WRAP_UP_USD = 2;

/** The same names as in the menus of the CLI, because messages refer to them. */
const TITLES: Partial<Record<View["at"], string>> = {
  message: "Message",
  tell: PLACES.tell.label,
  start: MENUS.start,
  "new-build": PLACES["build new"].label,
  continue: PLACES.continue.label,
  "continue-one": PLACES.continue.label,
  read: MENUS.read,
  updates: "The updates",
  log: PLACES.watch.label,
  sessions: "All sessions",
  session: MENUS.session,
  raise: "Raise the cap",
  "wrap-up": "Wrap up",
  stop: PLACES.stop.label,
  builds: MENUS.builds,
  research: MENUS.research,
  ideas: PLACES.ideas.label,
  topics: PLACES.topic.label,
  "new-topic": PLACES["topic new"].label,
  team: MENUS.team,
  costs: PLACES.costs.label,
  rules: PLACES.rules.label,
  automatic: MENUS.automatic,
  "schedule-on": PLACES["schedule --apply"].label,
  tools: MENUS.tools,
  instructions: PLACES.prompt.label,
  notes: PLACES.memory.label,
  experiments: PLACES.experiments.label,
  direction: PLACES.steer.label,
};

export function titleOf(view: View, { state }: OfficeTools): string {
  switch (view.at) {
    case "page":
      return view.title;
    case "person":
      return view.name;
    case "build":
    case "answer":
      return view.name;
    case "start-on":
      return view.topic === state.topic?.name ? PLACES.run.label : view.topic === "exploration" ? PLACES.explore.label : view.topic;
    case "rules-of":
      return `Rules for the ${view.role}`;
    default:
      return TITLES[view.at] ?? "";
  }
}

export function Panel({ view }: { view: View }) {
  const { stage, state, session, go, act } = useOffice();
  const topic = state.topic?.name;
  const page = (title: string, query: Record<string, string>) => () => go({ at: "page", title, query });

  switch (view.at) {
    case "person":
      return <PersonView name={view.name} />;
    case "message":
      return <Message item={stage.history.find((f) => f.id === view.id) ?? stage.feed.find((f) => f.id === view.id)} />;
    case "tell":
      return <Tell />;
    case "page":
      return <PageView query={view.query} />;

    // Starting and continuing
    case "start":
      return (
        <Menu
          entries={[
            { label: "Build something", icon: Hammer, about: "A website, an app, a tool. You describe it, the team does the rest.", onChoose: () => go({ at: "new-build" }) },
            topic !== undefined && { label: PLACES.run.label, hint: topic, icon: FlaskConical, about: "The team goes on where it left off. It runs with your computer off.", onChoose: () => go({ at: "start-on", topic }) },
            { label: PLACES.explore.label, icon: Compass, about: "A session that looks for cool things to build or research.", onChoose: () => go({ at: "start-on", topic: "exploration" }) },
          ]}
        />
      );
    case "start-on":
      return <StartOn topic={view.topic} />;
    case "new-build":
      return <NewBuild />;
    case "continue":
      return <SessionList continuable />;
    case "continue-one":
      return <Continue id={view.session} />;

    // Reading
    case "read":
      return (
        <Menu
          entries={[
            session && { label: PLACES.brief.label, icon: FileText, about: session.running ? "What the team has written so far, in plain words." : "What the last session did, in plain words.", onChoose: page("Brief", { name: "brief", session: session.id }) },
            session && { label: "The updates", icon: MessageCircle, about: "What they told each other. Open any message in full.", onChoose: () => go({ at: "updates" }) },
            session && { label: PLACES.watch.label, icon: ScrollText, about: session.running ? "Every message and step, as it happens." : "Every message and step of the last session.", onChoose: () => go({ at: "log" }) },
            session && { label: PLACES.memory.label, icon: NotebookText, about: "What the team wrote down for its next sessions.", onChoose: () => go({ at: "notes", topic: session.topic }) },
            { label: "All sessions", icon: History, about: "Read the brief of any session, or watch it again here in the office.", onChoose: () => go({ at: "sessions" }) },
          ]}
        />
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
        <Menu
          entries={[
            { label: "Raise the cap", hint: session.capUsd === null ? undefined : `Now ${usd(session.capUsd)}`, icon: TrendingUp, about: "Let this session spend more. You choose how much.", onChoose: () => go({ at: "raise" }) },
            { label: "Wrap up", icon: PackageCheck, about: "No new work: the team reviews what is there, writes the brief and publishes.", onChoose: () => go({ at: "wrap-up" }) },
            { label: PLACES.stop.label, icon: OctagonX, about: "Right now. You can continue it later.", onChoose: () => go({ at: "stop" }) },
          ]}
        />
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
      return <Builds />;
    case "build":
      return <BuildView name={view.name} />;
    case "answer":
      return <Answer name={view.name} kind={view.kind} approved={view.approved} />;

    // Research
    case "research":
      return (
        <Menu
          entries={[
            { label: PLACES.ideas.label, icon: Lightbulb, about: "Read them in full, and turn one into a topic.", onChoose: () => go({ at: "ideas" }) },
            topic !== undefined && { label: PLACES.experiments.label, icon: FlaskConical, about: "What was tested, with the verdict and numbers.", onChoose: () => go({ at: "experiments", topic }) },
            topic !== undefined && { label: PLACES.report.label, icon: FileText, about: "State, decisions and experiments in one page.", onChoose: page("Report", { name: "report", topic }) },
            topic !== undefined && { label: PLACES.memory.label, icon: NotebookText, about: "What the team wrote down for its next sessions.", onChoose: () => go({ at: "notes", topic }) },
            topic !== undefined && { label: PLACES.steer.label, icon: Signpost, about: "Read what the next sessions focus on, and change it.", onChoose: () => go({ at: "direction", topic }) },
            { label: PLACES.topic.label, hint: topic && `Now ${topic}`, icon: MapPin, about: "Each topic keeps what its team learned.", onChoose: () => go({ at: "topics" }) },
            { label: PLACES["topic new"].label, icon: Plus, about: "You give it a name and a goal.", onChoose: () => go({ at: "new-topic" }) },
          ]}
        />
      );
    case "ideas":
      return <Ideas />;
    case "experiments":
      return <Experiments topic={view.topic} />;
    case "direction":
      return <Direction topic={view.topic} />;
    case "topics":
      return <Topics />;
    case "new-topic":
      return <NewTopic />;

    // Team and settings
    case "team": {
      const about = session?.running ? session.topic : topic;
      return (
        <Menu
          entries={[
            { label: PLACES.rules.label, icon: ListChecks, about: "What each role must always do, such as which frameworks to use.", onChoose: () => go({ at: "rules" }) },
            about !== undefined && { label: PLACES.provision.label, icon: RefreshCw, about: "Free. If something changed, it is also offered before a session starts.", onChoose: () => void act({ action: "update-team", topic: about }, "stay") },
            { label: PLACES.costs.label, icon: DollarSign, about: "Against your daily and monthly limits.", onChoose: () => go({ at: "costs" }) },
            topic !== undefined && { label: MENUS.automatic, icon: CalendarClock, about: "Sessions that start without you. Off unless you turn them on.", onChoose: () => go({ at: "automatic" }) },
            { label: PLACES.doctor.label, icon: HeartPulse, about: "Tools, sign-in, settings, results repository.", onChoose: page(PLACES.doctor.label, { name: "doctor" }) },
            { label: MENUS.tools, icon: Wrench, about: "Rarely needed: details about the team, your account and this computer.", onChoose: () => go({ at: "tools" }) },
          ]}
        />
      );
    }
    case "costs":
      return <Costs />;
    case "rules":
      return <Rules />;
    case "rules-of":
      return <RulesOf role={view.role as Role} />;
    case "automatic":
      return (
        topic !== undefined && (
          <Menu
            entries={[
              { label: PLACES.schedule.label, icon: CalendarClock, about: "When they would run and what they could cost. Changes nothing.", onChoose: page(PLACES.schedule.label, { name: "schedule", topic }) },
              { label: PLACES["schedule --apply"].label, icon: CalendarCheck, about: "It shows what they can cost a month, and asks first.", onChoose: () => go({ at: "schedule-on", topic }) },
              state.topic!.paused
                ? { label: PLACES.resume.label, icon: CirclePlay, about: "Allow sessions again.", onChoose: () => go({ at: "topics" }) }
                : { label: PLACES.pause.label, icon: CirclePause, about: "No new sessions until you resume it, not even ones you start.", onChoose: () => void act({ action: "pause", topic, paused: true }, "stay") },
            ]}
          />
        )
      );
    case "schedule-on":
      return <ScheduleOn topic={view.topic} />;
    case "tools":
      return (
        <Menu
          entries={[
            { label: PLACES.status.label, icon: Activity, about: "Ids, budget and recent sessions.", onChoose: page(PLACES.status.label, { name: "status" }) },
            { label: "What an update would change", icon: ClipboardCheck, about: "Compares the team with your settings. Changes nothing.", onChoose: page("What an update would change", { name: "update-plan" }) },
            { label: PLACES.prompt.label, icon: BookMarked, about: "What each agent is told.", onChoose: () => go({ at: "instructions" }) },
            { label: "Preview a session", icon: Eye, about: "The exact request, not sent.", onChoose: page("Preview, not sent", { name: "preview" }) },
            { label: PLACES.agents.label, icon: Bot, about: "All agents EverLoop created.", onChoose: page(PLACES.agents.label, { name: "agents" }) },
            { label: PLACES.login.label, icon: KeyRound, about: "How it works, and whether it does.", onChoose: page(PLACES.login.label, { name: "login" }) },
            { label: PLACES.init.label, icon: FolderOpen, about: "Folders and topics on this computer.", onChoose: page(PLACES.init.label, { name: "init" }) },
            { label: PLACES.sync.label, icon: Download, about: "The notes, and the files sessions produced. This can take a minute.", onChoose: () => void act({ action: "sync" }, "stay") },
            { label: PLACES.providers.label, icon: Cpu, about: "For later: rented GPUs are switched off.", onChoose: page(PLACES.providers.label, { name: "providers" }) },
            { label: "Try the GPU queue", icon: Search, about: "Simulated, free.", onChoose: page("GPU queue, simulated", { name: "gpu-try" }) },
            { label: PLACES.schema.label, icon: SquarePen, about: "For developers: what an experiment record contains.", onChoose: () => void act({ action: "schema" }, "stay") },
          ]}
        />
      );
    case "instructions":
      return <Instructions />;
  }
}

// ---------------------------------------------------------------------------
// People and messages

const ROLE_JOBS: Record<Role, string> = {
  manager: "Plans, gives out the work, decides and publishes",
  researcher: "Reads and finds out what a decision needs",
  designer: "Decides how a build looks, reads and feels",
  developer: "Writes and runs the code",
  tester: "Tries out what was built, and finds what is wrong",
};

function PersonView({ name }: { name: string }) {
  const { stage, state, session, go } = useOffice();
  const p = stage.people.find((x) => x.name === name);
  if (!p) return <p>{name} is not here at this moment.</p>;
  const mine = stage.history.filter((f) => f.who === name || f.to === name);
  const messages = mine.filter((f) => f.headline).toReversed();
  const steps = mine.filter((f) => f.step).slice(-15).toReversed();
  return (
    <>
      <div className="person">
        <Portrait name={p.name} role={p.role} size={72} />
        <p>{ROLE_JOBS[p.role]}</p>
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
      {session?.running && !stage.replay && (
        <button type="button" className="primary wide" onClick={() => go({ at: "tell" })}>
          Message the team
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
              <b>{f.to ? `${f.who} to ${f.to}` : f.who}</b>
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
        <b>{item.to ? `${item.who} to ${item.to}` : item.who}</b> at {clock(item.at, state.timeZone)}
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
              <b>{f.to ? `${f.who} to ${f.to}` : f.who}</b> {f.text}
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

function Tell() {
  const { session, act } = useOffice();
  const [text, setText] = useState("");
  const [when, setWhen] = useState<"next" | "now">("next");
  if (!session?.running) return <p>No session is running, so nobody would read it. To change what the next one does, use "{PLACES.steer.label}" under "{MENUS.research}".</p>;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) void act({ action: "tell", session: session.id, text, now: when === "now" });
      }}
    >
      <TextField label="Your message to the manager" hint="Correct the team, or ask for something. The manager passes it on." long={6} value={text} onChange={setText} />
      <Choices
        label="When should it be read?"
        value={when}
        onChange={setWhen}
        options={[
          { value: "next", label: "At the manager's next step", about: "The team keeps working" },
          { value: "now", label: "Now", about: "Interrupts the whole team first" },
        ]}
      />
      <SendButton label="Send the message" missing={text.trim() ? null : "Write a message first"} />
    </form>
  );
}

export function SendButton({ label, missing }: { label: string; missing: string | null }) {
  const { busy } = useOffice();
  return (
    <button type="submit" className="primary wide" disabled={busy} aria-disabled={missing !== null}>
      {busy ? "One moment" : (missing ?? label)}
    </button>
  );
}

// ---------------------------------------------------------------------------
// The session

function Raise() {
  const { session, act, back } = useOffice();
  const [note, setNote] = useState("");
  if (!session?.running) return <p>The session is over.</p>;
  const cap = session.capUsd ?? 0;
  return (
    <Spend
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
  const { state, go, watch, busy } = useOffice();
  const rows = useLoaded(() => readList("sessions"), "sessions");
  return (
    <Loaded from={rows}>
      {(all) => {
        const list = continuable ? all.filter((s) => s.canContinue) : all;
        if (!list.length) return <p>{continuable ? "There is no session that can go on. They can be continued for 7 days." : "There is no session yet."}</p>;
        return (
          <ul className="rows">
            {list.map((s) => (
              <li key={s.id}>
                <h3>{s.topic}</h3>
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
                      <button type="button" disabled={busy} onClick={() => void watch(s.id)}>
                        {s.running ? "Watch it from the start" : "Watch it again"}
                      </button>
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

function Continue({ id }: { id: string }) {
  const { state, act, back } = useOffice();
  const [what, setWhat] = useState<"finish" | "go on">("finish");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const found = useLoaded(async () => {
    const s = (await readList("sessions")).find((x) => x.id === id);
    if (!s) throw new Error("That session is not on the list any more");
    return { s, ready: await readList("ready", { topic: s.topic }), beside: s.topic === "exploration" || (await readList("builds")).some((b) => b.name === s.topic) };
  }, id);
  return (
    <Loaded from={found}>
      {({ s, ready, beside }) => {
        if (ready.running) return <p>A session is running, and only one can run at a time.</p>;
        const which = `the session of ${day(s.createdAt, state.timeZone)} on ${s.topic}`;
        const switches = !beside && s.topic !== state.topic?.name;
        const extra = [switches && `This also switches your topic to ${s.topic}.`, ready.scheduledUsd !== null && `Its automatic sessions start again too, up to ${usd(ready.scheduledUsd)} each.`].filter(Boolean).join(" ") || null;
        const over = WRAP_UP_USD > (state.money?.leftTodayUsd ?? 0);
        const go = (usdMore: number, overDaily: boolean) => void act({ action: "continue", session: id, wrapUp: what === "finish", note: what === "go on" ? note || undefined : undefined, usd: usdMore, overDaily }).then((ok) => ok || back());
        if (asking) {
          return (
            <Confirm
              question={[`Let ${which} finish up, for up to ${usd(WRAP_UP_USD)}?`, over && `Today could then reach ${usd(state.money!.todayUsd + WRAP_UP_USD)}, over your limit of ${usd(state.money!.dailyUsd)}.`, extra].filter(Boolean).join(" ")}
              yes={over ? "Yes, continue it, over today's limit" : "Yes, continue it"}
              onNo={() => setAsking(false)}
              onYes={() => go(WRAP_UP_USD, over)}
            />
          );
        }
        const choice = (
          <Choices
            label={`What should ${which} do?`}
            value={what}
            onChange={setWhat}
            options={[
              { value: "finish", label: "Finish up", about: `Review, write the brief and publish. Up to $${WRAP_UP_USD}` },
              { value: "go on", label: "Go on with the work", about: "You choose the amount" },
            ]}
          />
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
          <Spend label="How much more may it spend?" suggested={5} question={(n) => `Continue ${which} with up to ${usd(n)} more?`} yes="Yes, continue it" button="Continue the session" warning={extra} onSpend={go}>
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

function Instructions() {
  const { go } = useOffice();
  const roles = useLoaded(() => readList("roles"), "roles");
  return <Loaded from={roles}>{(list) => <Menu entries={list.map((role) => ({ label: capitalized(role), about: ROLE_JOBS[role], onChoose: () => go({ at: "page", title: `Instructions: ${role}`, query: { name: "instructions", role } }) }))} />}</Loaded>;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// ---------------------------------------------------------------------------
// Research

function Ideas() {
  const ideas = useLoaded(() => readList("ideas"), "ideas");
  return (
    <Loaded from={ideas}>
      {({ ideas: list, problem }) => (
        <>
          {problem && <p className="note">{problem}</p>}
          {!list.length && !problem && <p>There are no ideas yet. "{PLACES.explore.label}" starts a session that searches for some.</p>}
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

function NewTopic() {
  const { act } = useOffice();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const missing = !/^[a-z][a-z0-9-]+$/.test(name) ? "Give it a short name first" : goal.trim().length < 20 ? "Describe the goal first" : null;
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), missing || void act({ action: "new-topic", name, goal }))}>
      <TextField label="A short name" hint="Lowercase letters, numbers and dashes." placeholder="battery-life" value={name} onChange={(v) => setName(asName(v))} />
      <TextField label="What do you want to find out?" hint="One or two sentences. The team works towards this." long={5} value={goal} onChange={setGoal} />
      <SendButton label="Create the topic" missing={missing} />
    </form>
  );
}

/** What was typed, as a name. */
export const asName = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, 48);

// ---------------------------------------------------------------------------
// Team and settings

function Costs() {
  const { state, go } = useOffice();
  const { money } = state;
  const rows = useLoaded(() => readList("sessions"), "sessions");
  return (
    <>
      {money && (
        <table className="amounts-table">
          <tbody>
            {([
              ["Today", money.todayUsd, money.dailyUsd],
              ["This month", money.monthUsd, money.monthlyUsd],
            ] as const).map(([when, spent, limit]) => (
              <tr key={when} data-over={spent > limit}>
                <th scope="row">{when}</th>
                <td>
                  <b>{usd(spent)}</b> of {usd(limit)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>Per session</h3>
      <Loaded from={rows}>
        {(list) => (
          <table className="amounts-table">
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <th scope="row">
                    {s.topic}
                    <small>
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
        )}
      </Loaded>
      <button type="button" className="wide" onClick={() => go({ at: "page", title: "Limits and details", query: { name: "costs" } })}>
        Limits and details
      </button>
    </>
  );
}

function Rules() {
  const { go } = useOffice();
  const rules = useLoaded(() => readList("rules"), "rules");
  return (
    <Loaded from={rules}>
      {(list) => <Menu entries={list.map((r) => ({ label: capitalized(r.role), hint: r.rules.length ? `${r.rules.length} rule${r.rules.length === 1 ? "" : "s"} of yours` : "No rules of yours yet", about: ROLE_JOBS[r.role], onChoose: () => go({ at: "rules-of", role: r.role }) }))} />}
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
              {!p.enabled && <li>Automatic sessions are switched off in topics/{topic}/everloop.yaml. To allow them, set enabled to true under schedule in that file.</li>}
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
