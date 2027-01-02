import { AudioLines, CircleDollarSign, Clapperboard, FlaskConical, Image, KeyRound, Music, Unplug, Users } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { PLACES } from "../../src/cli/live/menu.ts";
import { CLIPS_A_DAY, forOneJob, KEY_NAME, KIND_TEXT, KINDS, madeText, MONTHLY, noClips, offerOf, offersFor, onlyPictures, priceText, reach, SERVICE_TEXT, SERVICES, TRY_USD, type MediaChoice, type MediaKind, type OfferId } from "../../src/media/offers.ts";
import { SPEECH, type Voice } from "../../src/media/voices.ts";
import { firstMediaPeople } from "../../src/people.ts";
import type { Action } from "../server/actions.ts";
import type { AgentInfo, FloorInfo, MediaInfo } from "../server/types.ts";
import { readList, send } from "./api.ts";
import { clock, day, Loaded, Menu, Portrait, usd, usdShort, useWatched } from "./bits.tsx";
import { useOffice, useRecheck } from "./context.ts";
import { Amounts, Confirm, SendButton, useAmount } from "./forms.tsx";
import { Name, Outside, Stages, Waiting } from "./google.tsx";
import { LETTERS, NarratorVoices } from "./Narrator.tsx";

/** The service that makes clips, pictures and music: connecting it, what it costs, and who uses which model. */

const GOOGLE = SERVICE_TEXT.google;
const ICONS = { clips: Clapperboard, pictures: Image, music: Music } as const satisfies Record<MediaKind, unknown>;
const useMedia = () => useWatched(() => readList("media"), "media", (info) => (info?.trying ? 3000 : 10_000));
const DONE: Record<MediaInfo["step"], number> = { key: 0, limit: 1, people: 2, ready: 3 };

/** With every step, one more picture of the film is there. */
function FilmStrip({ done }: { done: number }) {
  const cell = (at: number, kind: MediaKind, mark: string) => (
    <g data-on={done > at} data-kind={kind}>
      <rect className="cell" x={9 + at * 124} y="30" width="116" height="86" rx="5" />
      <path className="mark" d={mark} />
    </g>
  );
  return (
    <svg className="film-strip" viewBox="0 0 382 146" role="img" aria-label="A strip of film">
      <rect className="film" y="7" width="382" height="132" rx="9" />
      {Array.from({ length: 19 }, (_, i) => (
        <path key={i} className="hole" d={`M${13 + i * 19.6} 18.250h1M${13 + i * 19.6} 127.750h1`} />
      ))}
      {cell(0, "clips", "M59 60v26l21-13Z")}
      {cell(1, "pictures", "M165 91l17-20 12 13 9-9 14 16ZM208 60a4.500 4.500 0 1 0 .1 0")}
      {cell(2, "music", "M291 68v10M301 60v26M311 54v38M321 63v20M331 58v30M341 69v8")}
    </svg>
  );
}

export type MediaPart = "limit" | "people" | "voices" | "try" | "key" | "leave";
export const MEDIA_PARTS: Record<MediaPart, string> = { limit: "At most in a month", people: "Who uses it", voices: "Voices for a narrator", try: "Try whether it works", key: "Use another key", leave: "Disconnect" };

/** `part`: one thing to change. Without it, everything as a menu. `onReady`: the last step of connecting is done. */
export function MediaService({ part, onReady }: { part?: MediaPart; onReady?(): void }) {
  const { value: info, loaded, refresh } = useMedia();
  useRecheck(info?.step);
  useEffect(() => {
    if (info?.step === "ready") onReady?.();
  }, [info?.step]);
  if (!info) return <Loaded from={loaded}>{() => null}</Loaded>;
  if (info.step !== "ready") return <Connect info={info} refresh={refresh} />;
  return part ? <Change key={part} info={info} part={part} refresh={refresh} /> : <Connected info={info} refresh={refresh} />;
}

/** What went wrong stays on the page. Not through `act`: the rest of the office can be used meanwhile. */
export function useAsk(refresh: () => Promise<void>) {
  const [problem, setProblem] = useState<string | null>(null);
  const [doing, setDoing] = useState(false);
  const ask = async (action: Action) => {
    setProblem(null);
    setDoing(true);
    try {
      await send(action);
      await refresh();
      return true;
    } catch (e) {
      setProblem((e as Error).message);
      return false;
    } finally {
      setDoing(false);
    }
  };
  const wrong = problem && (
    <p className="note" role="alert">
      {problem}
    </p>
  );
  return { ask, doing, wrong };
}

type Asked = ReturnType<typeof useAsk>;

function Connect({ info, refresh }: { info: MediaInfo; refresh(): Promise<void> }) {
  const asked = useAsk(refresh);
  const another = (
    <button type="button" className="link" onClick={() => void asked.ask({ action: "media-disconnect" })}>
      Use another one
    </button>
  );
  return (
    <div className="google">
      <FilmStrip done={DONE[info.step]} />
      {info.step === "key" && <p>{GOOGLE.title} makes clips, pictures and music, and your credits there pay for them.</p>}
      {info.step !== "key" && asked.wrong}
      <Stages
        now={info.step}
        steps={[
          { step: "key", title: `Get a key from ${GOOGLE.title}`, done: <>The key works. {another}</>, body: <KeyForm asked={asked} /> },
          { step: "limit", title: "Set the most for a month", done: info.limit && `${usdShort(info.limit)} a month`, body: <FirstLimit asked={asked} /> },
          { step: "people", title: "Choose who uses it", body: <PeopleForm info={info} button="Connect" busy={asked.doing} onSave={(people) => void asked.ask({ action: "media-connect", people })} /> },
        ]}
      />
    </div>
  );
}

function KeyForm({ asked: { ask, doing, wrong }, onDone }: { asked: Asked; onDone?(): void }) {
  const [key, setKey] = useState("");
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (key.trim() && !doing) void ask({ action: "media-key", key: key.trim() }).then((ok) => ok && onDone?.());
      }}
    >
      <Outside href={GOOGLE.keyPage} main={!key}>
        Open {GOOGLE.keyPageTitle}
      </Outside>
      <ol className="to-do">
        <li>Sign in with the account that has your credits.</li>
        <li>Choose "Create API key".</li>
        <li>
          If it asks for a name: <Name>{KEY_NAME}</Name>
        </li>
        <li>Copy the key, and paste it here.</li>
      </ol>
      <div className="field">
        <label htmlFor="media-key">Your key</label>
        <input id="media-key" type="password" value={key} autoComplete="off" spellCheck={false} placeholder="Paste it here" onChange={(e) => setKey(e.target.value)} />
      </div>
      {wrong}
      <button type="submit" className={key ? "primary wide" : "wide"} aria-disabled={!key.trim() || doing}>
        {doing ? "Trying it" : "Go on"}
      </button>
      <p className="facts">It is kept on this computer and in a vault of your own Anthropic account. The agents never see it.</p>
    </form>
  );
}

const AtGoogle = ({ amount }: { amount: number | null }) => (
  <p>
    EverLoop counts and stops there. The real lock is at {GOOGLE.title}, so set {amount ? usdShort(amount) : "the same amount"} there too: under "Monthly spend cap", choose "Edit spend cap".
  </p>
);

function FirstLimit({ asked: { ask, doing } }: { asked: Asked }) {
  const chosen = useAmount(25, 10_000);
  const missing = chosen.amount === null || chosen.amount < 1 ? "Enter an amount of at least $1" : null;
  return (
    <form className="form" data-alone onSubmit={(e) => (e.preventDefault(), void (missing || doing || ask({ action: "media-limit", usd: chosen.amount! })))}>
      <Amounts label={MEDIA_PARTS.limit} amounts={MONTHLY} of={chosen} />
      <AtGoogle amount={chosen.amount} />
      <Outside href={GOOGLE.capPage} main={false}>
        Open {GOOGLE.title}'s page
      </Outside>
      <button type="submit" className="primary wide" disabled={doing} aria-disabled={missing !== null}>
        {doing ? "One moment" : (missing ?? "I have set it")}
      </button>
      <p className="facts">{GOOGLE.title} can notice it up to 10 minutes late. Leave auto-reload off there.</p>
    </form>
  );
}

type People = Extract<Action, { action: "media-people" }>["people"];

function PeopleForm({ info, button, busy, onSave }: { info: MediaInfo; button: string; busy: boolean; onSave(people: People): void }) {
  const { go, state } = useOffice();
  const [chosen, setChosen] = useState(() => new Set((info.step === "ready" ? info.people.filter((x) => x.on) : firstMediaPeople(info.people)).map((x) => `${x.floor} ${x.agent}`)));
  const idOf = (x: People[number]) => `${x.floor} ${x.agent}`;
  const all = new Set(info.people.map((x) => x.floor)).size > 1;
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), busy || onSave(info.people.filter((x) => chosen.has(idOf(x))).map(({ floor, agent }) => ({ floor, agent }))))}>
      {info.people.length ? (
        <fieldset className="checks" aria-label={MEDIA_PARTS.people}>
          {info.people.map((x) => (
            <label key={idOf(x)}>
              <input type="checkbox" checked={chosen.has(idOf(x))} onChange={(e) => setChosen((now) => (e.target.checked ? new Set([...now, idOf(x)]) : new Set([...now].filter((id) => id !== idOf(x)))))} />
              {x.name}
              {all && `, ${x.floorName}`}
            </label>
          ))}
        </fieldset>
      ) : state.building?.fresh ? (
        <p>You have no team yet. When you add a Generative Artist, or a Designer for websites, they use it from the start.</p>
      ) : (
        <>
          <p>Nobody can use it yet. It takes an agent that runs programs, such as the Designer of a Websites team or the Generative Artist of a Production team.</p>
          <button type="button" className="wide" onClick={() => go({ at: "add-floor", team: "production" })}>
            {PLACES.floor.label}
          </button>
        </>
      )}
      <button type="submit" className="primary wide" disabled={busy}>
        {busy ? "One moment" : button}
      </button>
      {info.people.length > 0 && <p className="facts">Only agents that run programs are here. Each can have other models, on its own page.</p>}
    </form>
  );
}

const many = (kind: MediaKind, n: number) => (kind === "clips" ? `${Math.round(n)} seconds` : kind === "music" ? `${n} ${n === 1 ? "song" : "songs"}` : String(n));

function Connected({ info, refresh }: { info: MediaInfo; refresh(): Promise<void> }) {
  const { go, state } = useOffice();
  const { used, reserved, byKind, letters } = info.use;
  const limit = info.limit!;
  const to = (part: MediaPart) => () => go({ at: "media-service", part });
  const on = info.people.filter((x) => x.on);
  const made = KINDS.filter((k) => byKind[k].many);
  const reached = info.use.left < 1;
  return (
    <>
      <div className="google">
        <section>
          <div className="meter" data-reached={reached}>
            <p>
              <span>Used by the team this month</span>
              <span>
                <b>{usd(used)}</b> of {usdShort(limit)}
              </span>
            </p>
            <span className="bar">
              <i style={{ width: `${Math.min(100, (used / limit) * 100)}%` }} />
            </span>
            {reserved >= 0.005 && <small>Jobs at work may still use {usd(reserved)}.</small>}
            {reached && <small>Nothing is left for another job until next month, or until you raise it.</small>}
          </div>
          {(made.length > 0 || byKind.voice.many > 0 || letters > 0) && (
            <dl className="made">
              {made.map((k) => (
                <div key={k}>
                  <dt>{KIND_TEXT[k].title}</dt>
                  <dd>{many(k, byKind[k].many)}</dd>
                  <dd>{usd(byKind[k].usd)}</dd>
                </div>
              ))}
              {byKind.voice.many > 0 && (
                <div>
                  <dt>Voices</dt>
                  <dd>{Math.round(byKind.voice.many)} seconds</dd>
                  <dd>{usd(byKind.voice.usd)}</dd>
                </div>
              )}
              {letters > 0 && (
                <div>
                  <dt>Voices from {SPEECH.elevenlabs.title}</dt>
                  <dd>{letters.toLocaleString("en-US")} letters</dd>
                  <dd>credits</dd>
                </div>
              )}
            </dl>
          )}
          <p className="facts">
            EverLoop's own count. {GOOGLE.title} does not tell an app how many credits are left, only{" "}
            <a className="link" href={GOOGLE.capPage} target="_blank" rel="noreferrer noopener">
              its own page
            </a>{" "}
            does. A new account may make {CLIPS_A_DAY} clips a day.
          </p>
        </section>
        {info.trying ? (
          <Waiting>{GOOGLE.title} is making the picture. That takes up to a minute.</Waiting>
        ) : info.problem ? (
          <p className="note" role="alert">
            That did not work. {info.problem.replace(/[.!?]?$/, ".")}
          </p>
        ) : (
          info.tried && (
            <figure className="tried">
              <img src={`/api/media/try?at=${encodeURIComponent(info.tried)}`} alt="A paper boat on a puddle, made to try it" />
              <figcaption>
                It works. Made {day(info.tried, state.timeZone)}, {clock(info.tried, state.timeZone)}
              </figcaption>
            </figure>
          )
        )}
      </div>
      <Menu
        entries={[
          { label: MEDIA_PARTS.limit, hint: usdShort(limit), icon: CircleDollarSign, onChoose: to("limit") },
          { label: MEDIA_PARTS.people, hint: on.length === 1 ? on[0]!.name : on.length ? `${on.length} agents` : "Nobody", icon: Users, onChoose: to("people") },
          { label: MEDIA_PARTS.voices, hint: info.voices.map((v) => SPEECH[v].title).join(" and "), icon: AudioLines, onChoose: to("voices") },
          !info.trying && { label: info.tried || info.problem ? "Try it again" : MEDIA_PARTS.try, hint: priceText(TRY_USD), icon: FlaskConical, onChoose: to("try") },
        ]}
      />
      <Menu
        entries={[
          { label: MEDIA_PARTS.key, icon: KeyRound, onChoose: to("key") },
          { label: MEDIA_PARTS.leave, icon: Unplug, onChoose: to("leave") },
        ]}
      />
    </>
  );
}

function Change({ info, part, refresh }: { info: MediaInfo; part: MediaPart; refresh(): Promise<void> }) {
  const { act, back, busy, recheck } = useOffice();
  const asked = useAsk(refresh);
  const chosen = useAmount(info.limit!, 10_000);
  const [asking, setAsking] = useState(false);
  const { amount } = chosen;
  const saveLimit = () => void act({ action: "media-limit", usd: amount! }, "back");
  switch (part) {
    case "key":
      return (
        <div className="google">
          <KeyForm asked={asked} onDone={() => (void recheck(), back())} />
        </div>
      );
    case "people":
      return <PeopleForm info={info} button="Save" busy={busy} onSave={(people) => void act({ action: "media-people", people }, "back")} />;
    case "voices":
      return <NarratorVoices info={info} refresh={refresh} />;
    case "leave":
      return <Confirm question={`Disconnect ${GOOGLE.title}? The team can make no clips, pictures and music with it then. What it made is kept.`} yes="Yes, disconnect" danger onNo={back} onYes={() => void act({ action: "media-disconnect" }, "back")} />;
    case "try":
      return (
        <>
          <Confirm
            question={`Let ${GOOGLE.title} make a small picture, for about ${priceText(TRY_USD)}?`}
            yes="Yes, try it"
            onNo={back}
            onYes={() => {
              // It takes a while, and the page before this one shows how it goes.
              void send({ action: "media-try" }).then(refresh, refresh);
              setTimeout(() => void refresh().then(back, back), 300);
            }}
          />
        </>
      );
    case "limit": {
      if (asking) return <Confirm question={`Allow up to ${usdShort(amount!)} a month at ${GOOGLE.title}, instead of ${usdShort(info.limit!)}?`} yes="Yes, allow it" onNo={() => setAsking(false)} onYes={saveLimit} />;
      const missing = amount === null || amount < 1 ? "Enter an amount of at least $1" : amount === info.limit ? "Nothing changed yet" : null;
      return (
        <form
          className="form google"
          data-alone
          onSubmit={(e) => {
            e.preventDefault();
            if (missing) return;
            if (amount! > info.limit!) setAsking(true);
            else saveLimit();
          }}
        >
          <Amounts label={MEDIA_PARTS.limit} amounts={[...MONTHLY, info.limit!]} of={chosen} />
          <AtGoogle amount={amount} />
          <Outside href={GOOGLE.capPage} main={false}>
            Open {GOOGLE.title}'s page
          </Outside>
          <SendButton label="Save" missing={missing} />
        </form>
      );
    }
  }
}

// ---------------------------------------------------------------------------
// One agent

/** "Google", or what stands there without it. */
export const mediaHint = (a: Pick<AgentInfo, "media">, connected: boolean) => (connected && a.media && Object.values(a.media).some(Boolean) ? GOOGLE.title : "Off");

/** `kind`: what it uses for this. Without it, all three as a menu. */
export function AgentMedia({ floor, agent, kind }: { floor: FloorInfo; agent: string; kind?: MediaKind }) {
  const { state, go } = useOffice();
  const a = floor.agents.find((x) => x.agent === agent);
  if (!a?.media) return <p>Nobody here with this job runs programs, which is what it takes.</p>;
  if (!state.media) {
    return (
      <>
        <p>No service is connected, so {a.name} animates with code, and uses footage and music that is free.</p>
        <button type="button" className="primary wide" onClick={() => go({ at: "media-service" })}>
          Connect {GOOGLE.title}
        </button>
      </>
    );
  }
  if (kind) return <ChooseOffer key={kind} floor={floor} agent={a} media={a.media} kind={kind} />;
  return (
    <>
      <div className="person">
        <Portrait name={a.name} kind={a} size={64} />
        <p>Choose what makes each of these. Every job gets its own amount for them.</p>
      </div>
      <Menu
        entries={KINDS.map((k) => {
          const id = a.media![k];
          const offer = id && offerOf(id);
          return { label: KIND_TEXT[k].title, icon: ICONS[k], hint: offer ? `${priceText(offer.usd)} ${KIND_TEXT[k].one}` : "Off", about: offer ? `${offer.title}, ${SERVICE_TEXT[offer.service].title}` : KIND_TEXT[k].without, onChoose: () => go({ at: "agent-media", agent, kind: k }) };
        })}
      />
    </>
  );
}

function ChooseOffer({ floor, agent: a, media, kind }: { floor: FloorInfo; agent: AgentInfo; media: MediaChoice; kind: MediaKind }) {
  const { act } = useOffice();
  const [offer, setOffer] = useState<OfferId | undefined>(media[kind]);
  const name = useId();
  const row = (id: OfferId | undefined, title: string, about: string, price?: string) => (
    <label key={id ?? "none"} className="offer" data-checked={offer === id}>
      <input type="radio" name={name} checked={offer === id} onChange={() => setOffer(id)} />
      <span>
        <b>{title}</b>
        <small>{about}</small>
      </span>
      {price && (
        <span className="price">
          {price}
          <small>{KIND_TEXT[kind].one}</small>
        </span>
      )}
    </label>
  );
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (offer !== media[kind]) void act({ action: "change-agent", floor: floor.id, agent: a.agent, media: { ...media, [kind]: offer } }, "back");
      }}
    >
      <fieldset className="models">
        <legend>What makes the {KIND_TEXT[kind].title.toLowerCase()}?</legend>
        {SERVICES.map((s) => (
          <div className="offers" key={s}>
            <span>{SERVICE_TEXT[s].title}</span>
            {offersFor(kind).filter((id) => offerOf(id).service === s).map((id) => row(id, offerOf(id).title, offerOf(id).detail, priceText(offerOf(id).usd)))}
          </div>
        ))}
        <div className="offers">
          <span>No service</span>
          {row(undefined, "Nothing", KIND_TEXT[kind].without)}
        </div>
      </fieldset>
      <SendButton label="Save" missing={offer === media[kind] ? "Nothing changed yet" : null} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// For a job

export interface MediaMoney {
  offers: OfferId[];
  /** Of this month. */
  left: number;
  /** Who reads the script. Google's voices are paid from this amount, too. */
  narrator: Voice | null;
  /** What is chosen first, as far as it is left. Default: what suits the team. */
  suggested?: number;
  /** Without it, there is nothing to do. */
  needed?: boolean;
}

/** What it is chosen to be at first. Zero: nothing. */
export const mediaStart = (m: MediaMoney | null | undefined) => (m ? (forOneJob(m.offers).amounts.findLast((a) => a <= Math.min(m.left, m.suggested ?? forOneJob(m.offers).usual)) ?? 0) : 0);

/** Why an amount cannot be taken, or null. */
export const mediaMissing = (m: MediaMoney | null | undefined, amount: number | null) =>
  !m || (m.needed && m.left < 1) ? null : amount === null || (amount < 1 && (amount > 0 || m.needed)) ? `For ${madeText(m.offers).split(",")[0]}, enter at least ${usdShort(1)}` : amount > m.left + 1e-9 ? `Only ${usd(m.left)} is left for ${madeText(m.offers).split(",")[0]} this month` : null;

/** Beside what the team may cost: what it may spend at the service. */
export function MediaAmounts({ money: { offers, left, narrator, needed }, of, onLeave }: { money: MediaMoney; of: ReturnType<typeof useAmount>; onLeave?(): void }) {
  const { go } = useOffice();
  const { amount } = of;
  const what = madeText(offers);
  if (left < 1) {
    return (
      <p className="note">
        Nothing is left for {what} this month, so the team works without them{narrator?.service === "google" && ", and without the narrator"}. You can{" "}
        <button type="button" className="link" onClick={() => (onLeave?.(), go({ at: "media-service", part: "limit" }))}>
          raise the limit
        </button>
        .
      </p>
    );
  }
  return (
    <Amounts label={`And the ${what}?`} about={`From your ${GOOGLE.title} credits. Left this month: ${usd(left)}.`} amounts={[...(needed ? [] : [0]), ...forOneJob(offers).amounts.filter((a) => a <= left)]} of={of}>
      {amount !== null && <p>{amount ? `${usdShort(amount)} is ${reach(amount, offers)}${offers.some((o) => offerOf(o).kind === "clips") ? ", and a shot often takes two or three tries" : ""}.` : onlyPictures(offers) ? "Only the photos you give, and free ones." : noClips(offers) ? "Only what is drawn with code, and sounds and music that are free." : `Only animation, and footage and music that is free.${narrator?.service === "google" ? " And no narrator, because the voice is paid from this." : ""}`}</p>}
      {narrator?.service === "elevenlabs" && <p>Besides, {narrator.name} may read up to {LETTERS}.</p>}
    </Amounts>
  );
}
