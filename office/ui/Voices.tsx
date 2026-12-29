import { AudioLines, Clapperboard, KeyRound, Phone, Unplug, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CONNECTIONS } from "../../src/connections.ts";
import type { Action } from "../server/actions.ts";
import type { FloorInfo, VoicesInfo } from "../server/types.ts";
import { calledOn } from "../world/look.ts";
import { send, speech } from "./api.ts";
import { day, Menu, Portrait } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Confirm } from "./forms.tsx";
import { Name, Outside } from "./google.tsx";
import { useLine } from "./line.ts";
import { everybody } from "./Office.tsx";
import { usePlayer } from "./sound.ts";

const TITLE = CONNECTIONS.elevenlabs.title;
const KEY_PAGE = "https://elevenlabs.io/app/developers/api-keys";

type Do = (action: Action) => Promise<boolean>;

/** How the team sounds in calls: with the owner's ElevenLabs account, or with free voices on this computer. */
export function Voices({ floor }: { floor: FloorInfo }) {
  const { go } = useOffice();
  const { info, problem, setProblem, ask } = useVoices(floor);
  if (!info) return problem ? <p className="note">{problem}</p> : <p className="loading">Loading</p>;
  const { connected, problem: wrong } = info.elevenlabs;
  return (
    <div className="google">
      <p>Claude writes what your team says, but it has no voice of its own. The voices come from your ElevenLabs account, or free from this computer.</p>
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
      {info.engine && <Everybody floor={floor} info={info} ask={ask} onProblem={setProblem} />}
      <section>
        <h3>The most natural voices</h3>
        <Menu entries={[{ label: TITLE, hint: wrong ? "Does not work" : connected ? "Connected" : "Connect", lit: wrong ? "bad" : connected ? "good" : undefined, icon: AudioLines, onChoose: () => go({ at: "account", of: "elevenlabs" }) }]} />
      </section>
      <Free info={info} ask={ask} />
    </div>
  );
}

/** What is known about the voices of a floor. What went wrong stays on the page. */
function useVoices(floor: FloorInfo) {
  const line = useLine();
  const info = line.voices.get(floor.id);
  const [problem, setProblem] = useState<string | null>(null);
  const loading = info?.free.state === "loading";
  const read = () => line.readVoices(floor.id).catch((e: Error) => setProblem(e.message));

  useEffect(() => void read(), [floor.id]);
  useEffect(() => {
    if (!loading) return;
    const t = setInterval(() => void read(), 700);
    return () => clearInterval(t);
  }, [loading, floor.id]);

  const ask: Do = async (action) => {
    setProblem(null);
    try {
      await send(action);
      await line.readVoices(floor.id);
      return true;
    } catch (e) {
      setProblem((e as Error).message);
      return false;
    }
  };
  return { info, problem, setProblem, ask };
}

/** The key for calls, and what else the account is used for. The voices of the building are the same on every floor. */
export function ElevenLabsAccount({ onReady }: { onReady?(): void }) {
  const { state, floor } = useOffice();
  const any = floor ?? state.building?.floors.find((f) => !f.closed);
  return any ? <OneElevenLabs floor={any} onReady={onReady} /> : <p>Add a floor first.</p>;
}

function OneElevenLabs({ floor, onReady }: { floor: FloorInfo; onReady?(): void }) {
  const { state, floor: here, go, recheck } = useOffice();
  const { info, problem, ask } = useVoices(floor);
  const [at, setAt] = useState<"key" | "leave" | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  if (!info) return problem ? <p className="note">{problem}</p> : <p className="loading">Loading</p>;
  const { elevenlabs: e, engine } = info;
  const { account } = e;
  const narrator = state.media && { label: "Narrator in videos", hint: e.videos ? "On" : "Off", icon: Clapperboard, onChoose: () => go({ at: "media-service", part: "voices" as const }) };

  if (at === "leave") {
    return (
      <Confirm
        question={e.videos ? "Delete the key for calls from this computer? Your team keeps the one for videos." : `Disconnect ${TITLE}? The key is removed from this computer.`}
        yes="Yes, disconnect"
        danger
        onNo={() => setAt(null)}
        onYes={() => void ask({ action: "voice-forget" }).then(() => (setAt(null), void recheck()))}
      />
    );
  }
  if (e.connected && at === null) {
    return (
      <div className="google account">
        <p className="state" data-state={e.problem ? "broken" : "works"}>
          {e.problem ? `${e.problem.charAt(0).toUpperCase()}${e.problem.slice(1)}.${engine === "free" ? " The free voices speak meanwhile." : ""}` : "It works."}
        </p>
        {account && (
          <div className="credits">
            <p>
              <b>{Math.max(0, account.limit - account.used).toLocaleString("en-US")}</b> of {account.limit.toLocaleString("en-US")} credits left
              {account.resetsAt && `, until ${day(account.resetsAt, state.timeZone)}`}
            </p>
            <span className="bar" data-high={account.used / Math.max(1, account.limit) > 0.8}>
              <i style={{ width: `${Math.min(100, (account.used / Math.max(1, account.limit)) * 100)}%` }} />
            </span>
          </div>
        )}
        <p className="facts">Five minutes on the phone take about 2,000 to 3,000 credits. When none are left, the free voices go on, if you have them.</p>
        <Menu entries={[here && { label: "Calls with your team", hint: engine === "free" ? "Free voices" : "On", icon: Phone, onChoose: () => go({ at: "voices" }) }, narrator]} />
        <Menu
          entries={[
            { label: "Use another key", icon: KeyRound, onChoose: () => setAt("key") },
            { label: "Disconnect", icon: Unplug, onChoose: () => setAt("leave") },
          ]}
        />
      </div>
    );
  }
  return (
    <div className="google account">
      <p>Natural voices for your team in calls, and for the narrator of your videos. They use the credits of your subscription.</p>
      <form
        className="form"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!key.trim() || busy) return;
          setBusy(true);
          void ask({ action: "voice-key", key: key.trim() }).then((ok) => {
            setBusy(false);
            if (!ok) return;
            setKey("");
            setAt(null);
            void recheck();
            onReady?.();
          });
        }}
      >
        <Outside href={KEY_PAGE} main={!key}>
          Open {TITLE}
        </Outside>
        <ol className="to-do">
          <li>
            Create a key named <Name>ever-loop</Name>.
          </li>
          <li>
            Allow "Text to Speech" and "Speech to Text", and reading "Voices" and "User".
          </li>
          <li>Give it a credit limit. That is the only limit that surely holds.</li>
          <li>Copy it, and paste it here. It stays on this computer.</li>
        </ol>
        <div className="field">
          <label htmlFor="voice-key">Your key</label>
          <input id="voice-key" type="password" value={key} autoComplete="off" spellCheck={false} placeholder="Paste it here" onChange={(ev) => setKey(ev.target.value)} />
        </div>
        {problem && (
          <p className="note" role="alert">
            {problem}
          </p>
        )}
        <button type="submit" className={key ? "primary wide" : "wide"} aria-disabled={!key.trim() || busy}>
          {busy ? "Trying it" : "Connect"}
        </button>
      </form>
      {!e.connected && e.videos && <Menu entries={[narrator]} />}
    </div>
  );
}

function Free({ info: { free, elevenlabs }, ask }: { info: VoicesInfo; ask: Do }) {
  return (
    <section>
      <h3>Free voices</h3>
      <p>They run on this computer, on Mac, Windows and Linux, and nothing you say is sent anywhere to be written down. They understand English only.</p>
      {free.problem && <p className="note">{free.problem.charAt(0).toUpperCase() + free.problem.slice(1)}</p>}
      {free.state === "ready" ? (
        <p className="facts">{elevenlabs.connected ? "Ready to step in when ElevenLabs cannot go on." : "Ready."}</p>
      ) : free.state === "loading" ? (
        <div className="credits" role="status">
          <p>
            <b>{free.done}</b> of {free.size} MB
          </p>
          <span className="bar">
            <i style={{ width: `${(free.done / free.size) * 100}%` }} />
          </span>
        </div>
      ) : (
        <button type="button" onClick={() => void ask({ action: "voice-free" })}>
          Download them, {free.size} MB
        </button>
      )}
    </section>
  );
}

function Everybody({ floor, info, ask, onProblem }: { floor: FloorInfo; info: VoicesInfo; ask: Do; onProblem(problem: string | null): void }) {
  const { stage } = useOffice();
  const line = useLine();
  const { hears, play: playSound } = usePlayer(onProblem);
  const play = (who: string, voice: string) =>
    playSound(who, async () => {
      const { sound, engine } = await speech({ floor: floor.id, who, text: `Hi, ${who} here. The first part works, and I have a good feeling about the rest.`, voice });
      // The free voices stepped in: the page says why.
      if (engine !== info.engine) void line.readVoices(floor.id).catch(() => {});
      return sound;
    });

  return (
    <section>
      <h3>Who sounds how</h3>
      <ul className="sounds">
        {everybody(stage, floor).map((p) => {
          const voice = info.chosen[p.name] ?? "";
          return (
            <li key={p.name}>
              <Portrait name={p.name} kind={p} state="working" size={36} />
              <label>
                <b>{calledOn(floor)(p.name)}</b>
                <select
                  value={voice}
                  onChange={(e) => {
                    const to = e.target.value;
                    void ask({ action: "voice-choose", floor: floor.id, who: p.name, voice: to }).then((ok) => void (ok && play(p.name, to)));
                  }}
                >
                  {info.voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {v.about && `, ${v.about}`}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="plain" data-on={hears === p.name} aria-label={`Hear ${calledOn(floor)(p.name)}`} title="Hear it" onClick={() => void play(p.name, voice)}>
                <Volume2 size={18} strokeWidth={1.8} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
