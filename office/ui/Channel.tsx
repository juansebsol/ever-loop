import { Baby, Building2, ChartNoAxesColumn, Clock, Cpu, Hand, ListOrdered, Unplug } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import type { Action } from "../server/actions.ts";
import type { ChannelInfo } from "../server/types.ts";
import { readList, send } from "./api.ts";
import { Loaded, Menu, useWatched } from "./bits.tsx";
import { useOffice, useRecheck } from "./context.ts";
import { Choices, Confirm, SendButton } from "./forms.tsx";
import { GetKey, Name, OneClick, OtherWay, Outside, ReturnTo, Stages, Waiting } from "./google.tsx";
import { SITE } from "./site.ts";
import { ChannelName, Chips, timeText } from "./Posts.tsx";

/**
 * The owner's YouTube channel: connecting it, and then what may go out on it.
 * On a website with a key for everybody that takes one click. Everywhere, it
 * also works manually, in four steps and with a key of the owner's own.
 */

const YOUTUBE_API = "YouTube Data API v3";
const SIGN_IN = "/api/google?for=youtube";
const FEWER = "YouTube does not pay for mass-produced videos, so fewer and better is safer.";

type Do = (action: Action) => Promise<boolean>;
/** Whether the channel belongs to the owner's Google account itself, or to a brand account that they manage. */
type Whose = "own" | "brand";

function useChannel() {
  const channel = useWatched(() => readList("channel"), "channel");
  useRecheck(channel.value?.step);
  return channel;
}

/** `onReady`: the last step is done. */
export function ConnectChannel({ onReady }: { onReady(): void }) {
  const { value: info, loaded, refresh } = useChannel();
  const office = useOffice();
  const [problem, setProblem] = useState<string | null>(null);
  const [whose, setWhose] = useState<Whose>("own");
  /** The owner would rather make a key than use the one of this website. */
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (info?.connected) onReady();
  }, [info?.connected]);
  // Not through `act`: the rest of the office can be used meanwhile.
  const ask: Do = async (action) => {
    setProblem(null);
    try {
      await send(action);
      await office.refresh(); // so that no page shows what was true before
      await refresh();
      return true;
    } catch (e) {
      setProblem((e as Error).message);
      return false;
    }
  };
  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  if (info.connected) return <p className="loading">Loading</p>;
  // Whoever has signed in with one click meanwhile goes on with that.
  const manual = info.way === "manual" || (wanted && info.step === "sign-in");
  const wrong = problem ?? (wanted && info.way === "one-click" ? null : info.problem) ?? loaded.error;
  const step = manual && !info.project ? "key" : info.step === "ready" ? "limit" : info.step;
  const change = (to: boolean) => {
    setProblem(null);
    setWanted(to);
  };
  const another = (
    <button type="button" className="link" onClick={() => void ask({ action: "channel-disconnect" })}>
      Use another one
    </button>
  );
  const limit = { step: "limit", title: "Say how much may go out", body: <FirstLimit info={info} ask={ask} /> } as const;
  return (
    <div className="google">
      <OnAir done={!manual && step === "sign-in" ? 0 : DONE[step]} />
      {wrong && (
        <p className="note" role="alert">
          {wrong}
        </p>
      )}
      <p>Connect your YouTube channel, and the team hands in its videos here. You watch each one, and nothing goes out before your yes.</p>
      {manual ? (
        <>
          {info.oneClick && <OtherWay to="one-click" onChoose={() => (change(false), info.project && void ask({ action: "channel-disconnect" }))} />}
          <Stages
            key="manual"
            now={step}
            steps={[
              { step: "key", title: "Get a key from Google", done: <>The key of {info.project}. {another}</>, body: <Key whose={whose} onWhose={setWhose} ask={ask} /> },
              { step: "sign-in", title: "Sign in at Google", done: "Signed in", body: <SignIn info={info} onBlocked={() => (setWhose("brand"), setWanted(true), void ask({ action: "channel-disconnect" }))} /> },
              { step: "youtube", title: "Turn on YouTube", done: "It is on", body: <TurnOn info={info} /> },
              limit,
            ]}
          />
        </>
      ) : (
        <Stages
          key="one-click"
          now={step}
          steps={[
            { step: "sign-in", title: "Choose your channel", done: "Signed in at Google", body: <ChooseChannel info={info} onManual={() => change(true)} /> },
            ...(step === "youtube" ? [{ step, title: "Create a channel", body: <TurnOn info={info} /> }] : []),
            limit,
          ]}
        />
      )}
      <Policies />
    </div>
  );
}

const ChooseChannel = ({ info, onManual }: { info: ChannelInfo; onManual?(): void }) => (
  <OneClick href={SIGN_IN} label="Connect YouTube" signingIn={info.signingIn} kept="The sign-in stays in this browser." onManual={onManual}>
    Choose <b>the channel</b> there, your own or a brand channel, and allow EverLoop to manage it.
  </OneClick>
);

/** Set by the last step of connecting, and forgotten with the page. */
let justConnected = false;

/** Whoever signed in at Google a moment ago can do the same for Colab. It is offered once, and only where it takes one click too. */
export function ColabToo() {
  const [on, show] = useState(justConnected);
  return on && <OfferColab onDone={() => ((justConnected = false), show(false))} />;
}

function OfferColab({ onDone }: { onDone(): void }) {
  const { go } = useOffice();
  const { value: info } = useWatched(() => readList("gpu"), "gpu");
  if (!info?.oneClick) return null;
  return (
    <section className="too">
      <Cpu size={20} strokeWidth={1.7} aria-hidden />
      <div>
        <h3>Connect Google Colab too?</h3>
        <p>Google's AI plans include hours on graphics cards. Your team can use yours for experiments.</p>
        <div className="buttons">
          <button type="button" onClick={onDone}>
            Not now
          </button>
          <button type="button" className="primary" onClick={() => (onDone(), go({ at: "gpu" }))}>
            Connect Colab
          </button>
        </div>
      </div>
    </section>
  );
}

/** YouTube wants these links wherever its services are used. */
const Policies = () => (
  <p className="facts policies">
    By connecting a channel, you agree to <At href="https://www.youtube.com/t/terms">YouTube's terms</At>. What happens with your data is in the privacy policies of <At href={SITE ? "/privacy" : PRIVACY}>EverLoop</At> and <At href="https://policies.google.com/privacy">Google</At>.
  </p>
);

const DONE: Record<ChannelInfo["step"], number> = { key: 0, "sign-in": 1, youtube: 2, limit: 3, ready: 4 };

/** The screen on the wall. With every step it plays a bit further, and before the last one it is lit. */
function OnAir({ done }: { done: number }) {
  return (
    <svg className="on-air" viewBox="0 0 382 150" role="img" aria-label="A screen on the wall" data-lit={done > 2}>
      <rect className="case" x="66" y="8" width="250" height="118" rx="7" />
      <rect className="glass" x="72" y="14" width="238" height="106" rx="3" />
      <path className="play" d="M178 48.5v37a3.6 3.6 0 0 0 5.4 3.1l32-18.5a3.6 3.6 0 0 0 0-6.2l-32-18.5a3.6 3.6 0 0 0-5.4 3.1Z" />
      <path className="line" d="M92 106h198" />
      {done > 0 && <path className="done" d="M92 106h198" pathLength="4" strokeDasharray={`${done} 9`} />}
      <path className="ground" d="M0 146h382" />
    </svg>
  );
}

/** A page of Google in a line of text. */
const At = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link" href={href} target="_blank" rel="noreferrer noopener">
    {children}
  </a>
);

const CONSOLE = "https://console.cloud.google.com";
/** Google wants both links from every app that is published, and their domain. A logo would make it check the app first. */
const HOME = "https://github.com/juansebsol/ever-loop";
const PRIVACY = `${HOME}/blob/main/PRIVACY.md`;
/** What the app is called that Google shows when somebody signs in. In the short way, Google chooses the name. */
const APP = "ever-loop-app";
const SHORT_APP = "personal-mode-app";
const appOf = (project: string | null) => (project?.startsWith("ever-loop") ? APP : project?.startsWith(SHORT_APP) ? SHORT_APP : null);
/** What to do for a key, with the words Google uses there. */
const KEYS: Record<Whose, { page?: string; steps: ReactNode[] }> = {
  own: {
    page: `${CONSOLE}/auth/overview/personal${SITE ? "" : "?clientType=desktop"}`,
    steps: [
      "Sign in with the account that has your channel.",
      `If it asks for a project, choose "Create a new project". Google names it "${SHORT_APP}".`,
      ...(SITE ? ['Choose "Web application", and leave the box for AI agents empty.', <ReturnTo key="return" />] : ['Check that "Desktop app" is chosen, and leave the box for AI agents empty.']),
      "Accept Google's terms and continue.",
      'Choose "Download JSON" before you leave.',
    ],
  },
  // The short way above lets in only the account that made the key, and a brand channel is an account of its own.
  brand: {
    steps: [
      <>
        <At href={`${CONSOLE}/projectcreate`}>Create a project</At> named <Name>ever-loop</Name>. Sign in with the account that manages the channel.
      </>,
      <>
        <At href={`${CONSOLE}/auth/overview`}>Set up the app</At>. Choose the project <b>ever-loop</b> at the top of the page, then "Get started". The name is <Name>{APP}</Name>, the audience "External". Where it asks for an email, use yours.
      </>,
      <>
        <At href={`${CONSOLE}/auth/branding`}>Fill in "Branding"</At> from top to bottom, and save.
        <dl className="fields">
          <dt>App logo</dt>
          <dd>Leave empty</dd>
          <dt>Home page</dt>
          <dd>
            <Name copy={HOME}>Copy link</Name>
          </dd>
          <dt>Privacy policy</dt>
          <dd>
            <Name copy={PRIVACY}>Copy link</Name>
          </dd>
          <dt>Terms of service</dt>
          <dd>Leave empty</dd>
          <dt>Authorized domain</dt>
          <dd>
            <Name>github.com</Name>
          </dd>
        </dl>
      </>,
      <>
        <At href={`${CONSOLE}/auth/audience`}>Publish it</At> with "Publish app". Otherwise Google ends the sign-in after 7 days.
      </>,
      <>
        <At href={`${CONSOLE}/auth/clients/create`}>Create the client</At>. The type is "{SITE ? "Web application" : "Desktop app"}", the name <Name>ever-loop-client</Name>. Leave a box for AI agents empty.
      </>,
      ...(SITE ? [<ReturnTo key="return" />] : []),
      "Download the JSON file before you close that window. Google shows it only once.",
    ],
  },
};

function Key({ whose, onWhose, ask }: { whose: Whose; onWhose(whose: Whose): void; ask: Do }) {
  return (
    <>
      <Chips
        label="Your channel"
        about="A brand channel has its own name in the list when you switch accounts on YouTube, below your own."
        value={whose}
        options={[
          ["own", "My own account"],
          ["brand", "Brand channel"],
        ]}
        onChange={onWhose}
      />
      <GetKey key={whose} {...KEYS[whose]} onFile={(file) => ask({ action: "channel-key", file })} />
    </>
  );
}

function SignIn({ info, onBlocked }: { info: ChannelInfo; onBlocked?(): void }) {
  const app = appOf(info.project);
  return (
    <>
      <p>
        If Google asks for an account, choose <b>the channel</b>. Then it asks whether {app ? <b>{app}</b> : "your app"} may manage your YouTube account. That is EverLoop on this computer, which needs it to upload, change and take back videos.
      </p>
      <p className="facts">The sign-in is kept on this computer. The agents never get it, and your password stays with Google.</p>
      <Outside href={SIGN_IN} main={!info.signingIn}>
        {info.signingIn ? "Open Google's page again" : "Sign in at Google"}
      </Outside>
      {info.signingIn && (
        <>
          <Waiting>Waiting for you on Google's page. This goes on by itself.</Waiting>
          <dl className="snags">
            {onBlocked && app !== APP && (
              <>
                <dt>Google says "Access blocked"?</dt>
                <dd>
                  Then this key does not let your channel in.{" "}
                  <button type="button" className="link" onClick={onBlocked}>
                    Get one for a brand channel
                  </button>
                </dd>
              </>
            )}
            {app !== SHORT_APP && (
              <>
                <dt>It says that the app is not verified?</dt>
                <dd>That is {app ?? "the app"}, which you just made yourself. You can go on.</dd>
              </>
            )}
          </dl>
        </>
      )}
    </>
  );
}

function TurnOn({ info }: { info: ChannelInfo }) {
  if (info.noChannel) {
    return (
      <>
        <p>
          This Google account has no YouTube channel yet. Create one, or <At href={SIGN_IN}>sign in again</At> and choose the channel you want.
        </p>
        <Outside href="https://www.youtube.com/create_channel">Create a channel</Outside>
        <Waiting>Looking whether there is one. This goes on by itself.</Waiting>
      </>
    );
  }
  return (
    <>
      <p>
        YouTube is off for a new key. Open this page, check that it says <b>{YOUTUBE_API}</b>, and choose <b>Enable</b>.
      </p>
      <Outside href={info.page!}>Open the page</Outside>
      <Waiting>Looking whether it is on. This goes on by itself.</Waiting>
    </>
  );
}

function FirstLimit({ info, ask }: { info: ChannelInfo; ask: Do }) {
  const { state } = useOffice();
  const [most, setMost] = useState(1);
  const [floors, setFloors] = useState(() => state.building?.floors.flatMap((f) => (f.videos && !f.closed ? f.id : [])) ?? []);
  const [saving, setSaving] = useState(false);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        justConnected = true; // the next page may be there before the answer is
        void ask({ action: "channel-connect", aDay: most, floors }).then((ok) => ok || ((justConnected = false), setSaving(false)));
      }}
    >
      <div>
        <ChannelName title={info.title!} />
        <p className="facts">
          Not the right one?{" "}
          <a className="link" href={SIGN_IN} target="_blank" rel="noreferrer noopener">
            Sign in again
          </a>
        </p>
      </div>
      <Most value={most} onChange={setMost} />
      {state.building?.fresh ? <p>You have no team yet. When you add one for videos, it hands them in here.</p> : <Floors info={info} value={floors} onChange={setFloors} />}
      <button type="submit" className="primary wide" disabled={saving}>
        {saving ? "One moment" : "Connect"}
      </button>
    </form>
  );
}

const Most = ({ value, onChange }: { value: number; onChange(value: number): void }) => (
  <Chips
    label="At most, in a day"
    about={FEWER}
    value={String(value)}
    onChange={(v) => onChange(Number(v))}
    options={["1", "2", "3"].map((n) => [n, n] as const)}
  />
);

const Floors = ({ info, value, onChange }: { info: ChannelInfo; value: string[]; onChange(value: string[]): void }) => (
  <fieldset className="checks">
    <legend>Floors that hand in videos</legend>
    <p>Their teams are told how, from their next job on.</p>
    {info.floors.map((f) => (
      <label key={f.id}>
        <input type="checkbox" checked={value.includes(f.id)} onChange={(e) => onChange(e.target.checked ? [...value, f.id] : value.filter((id) => id !== f.id))} />
        {f.name}
      </label>
    ))}
  </fieldset>
);

// ---------------------------------------------------------------------------
// Once it is connected

export type ChannelPart = "unasked" | "numbers" | "most" | "time" | "kids" | "floors" | "leave";

export const CHANNEL_PARTS: Record<ChannelPart, string> = {
  unasked: "Before something goes out",
  most: "At most, in a day",
  time: "Usual time",
  kids: "Made for children",
  floors: "Floors that hand in videos",
  numbers: "Team sees the views",
  leave: "Disconnect YouTube",
};

/** `part`: one thing to change. Without it, everything as a menu. */
export function Channel({ part }: { part?: ChannelPart }) {
  const { go } = useOffice();
  const { value: info, loaded, refresh } = useChannel();
  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  if (!info.connected) return <ConnectChannel onReady={() => void refresh()} />;
  if (part) return <ChangeChannel key={part} info={info} part={part} />;
  const to = (p: ChannelPart) => () => go({ at: "channel", part: p });
  const on = info.floors.filter((f) => f.on);
  return (
    <>
      <ColabToo />
      <ChannelName title={info.title!} />
      {info.step !== "ready" && (
        <div className="google">
          <h3>Google has ended the sign-in</h3>
          <p>That happens after half a year without use, {info.way === "manual" && "after 7 days if your app at Google is not published, "}or when you remove EverLoop from your Google account. What is planned on YouTube still goes out.</p>
          {info.problem && <p className="note">{info.problem}</p>}
          {info.way === "manual" ? <SignIn info={info} /> : <ChooseChannel info={info} />}
        </div>
      )}
      <Menu
        entries={[
          { label: CHANNEL_PARTS.unasked, hint: info.unasked ? "Nobody asks" : "Ask me", icon: Hand, onChoose: to("unasked") },
          { label: CHANNEL_PARTS.most, hint: String(info.aDay), icon: ListOrdered, onChoose: to("most") },
          { label: CHANNEL_PARTS.time, hint: timeText(info.time), icon: Clock, onChoose: to("time") },
          { label: CHANNEL_PARTS.kids, hint: info.kids ? "Yes" : "No", icon: Baby, onChoose: to("kids") },
          { label: CHANNEL_PARTS.floors, hint: on.length === 1 ? on[0]!.name : on.length ? String(on.length) : "None", icon: Building2, onChoose: to("floors") },
          { label: CHANNEL_PARTS.numbers, hint: info.numbers ? "Yes" : "No", icon: ChartNoAxesColumn, onChoose: to("numbers") },
        ]}
      />
      <Menu entries={[{ label: "Disconnect", icon: Unplug, onChoose: to("leave") }]} />
      <Policies />
    </>
  );
}

function ChangeChannel({ info, part }: { info: ChannelInfo; part: ChannelPart }) {
  const { act, back } = useOffice();
  const [unasked, setUnasked] = useState(info.unasked);
  const [most, setMost] = useState(info.aDay);
  const [time, setTime] = useState(info.time);
  const [kids, setKids] = useState(info.kids);
  const [numbers, setNumbers] = useState(info.numbers);
  const [floors, setFloors] = useState(info.floors.filter((f) => f.on).map((f) => f.id));
  const [asking, setAsking] = useState(false);
  const save = (patch: Omit<Extract<Action, { action: "channel-change" }>, "action">) => void act({ action: "channel-change", ...patch }, "back");
  if (part === "leave") {
    return (
      <Confirm
        question="Disconnect YouTube? Nothing can be posted then. What is on your channel stays there, and what is planned still goes out."
        yes="Yes, disconnect"
        danger
        onNo={back}
        onYes={() => void act({ action: "channel-disconnect" }, "back")}
      />
    );
  }
  if (asking) {
    return <Confirm question={`Let the team post on ${info.title} without asking you, at most ${info.aDay} a day?`} yes="Yes, allow it" onNo={() => setAsking(false)} onYes={() => save({ unasked: true })} />;
  }
  return (
    <form
      className="form"
      data-alone
      onSubmit={(e) => {
        e.preventDefault();
        if (part === "unasked") return unasked && !info.unasked ? setAsking(true) : save({ unasked });
        save(part === "most" ? { aDay: most } : part === "time" ? { time } : part === "kids" ? { kids } : part === "numbers" ? { numbers } : { floors });
      }}
    >
      {part === "unasked" && (
        <>
          <Choices
            label={CHANNEL_PARTS.unasked}
            value={unasked ? "free" : "ask"}
            onChange={(v) => setUnasked(v === "free")}
            options={[
              { value: "ask", label: "Ask me", about: "You watch every video first" },
              { value: "free", label: "Nobody asks", about: "What the team finishes is planned at the usual time" },
            ]}
          />
          <p className="facts">Either way, at most {info.aDay} a day, and the agents never get your sign-in. Videos are uploaded while the office is open.</p>
        </>
      )}
      {part === "most" && <Most value={most} onChange={setMost} />}
      {part === "time" && (
        <div className="field">
          <label htmlFor="usual">Usual time</label>
          <p>When a video goes out, unless you or the team choose another time.</p>
          <input id="usual" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      )}
      {part === "kids" && (
        <Choices
          label={CHANNEL_PARTS.kids}
          value={kids ? "yes" : "no"}
          onChange={(v) => setKids(v === "yes")}
          options={[
            { value: "no", label: "No", about: "For everybody else" },
            { value: "yes", label: "Yes", about: "YouTube then turns off comments and personal ads" },
          ]}
        />
      )}
      {part === "numbers" && (
        <>
          <Choices
            label={CHANNEL_PARTS.numbers}
            value={numbers ? "yes" : "no"}
            onChange={(v) => setNumbers(v === "yes")}
            options={[
              { value: "no", label: "No", about: "Only you see how the videos do" },
              { value: "yes", label: "Yes", about: "Before a new video, the team reads how its earlier ones did, to make the next one better" },
            ]}
          />
          <p className="facts">
            It gets the views, likes and comments of its own videos as numbers, two days after they went out. They are in the notes of the job, in your Anthropic account, and are deleted there when you
            turn this off or disconnect, or else after four weeks.
          </p>
        </>
      )}
      {part === "floors" && <Floors info={info} value={floors} onChange={setFloors} />}
      <SendButton label="Save" missing={null} />
    </form>
  );
}
