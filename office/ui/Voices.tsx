import { ExternalLink, Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Action } from "../server/actions.ts";
import type { FloorInfo, VoicesInfo } from "../server/types.ts";
import { calledOn } from "../world/look.ts";
import { send, speech } from "./api.ts";
import { day, Portrait } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Confirm } from "./forms.tsx";
import { useLine } from "./line.ts";
import { everybody } from "./Office.tsx";

const KEY_PAGE = "https://elevenlabs.io/app/developers/api-keys";

type Do = (action: Action) => Promise<boolean>;

/** How the team sounds in calls: with the owner's ElevenLabs account, or with free voices on this computer. */
export function Voices({ floor, only }: { floor: FloorInfo; only?: "elevenlabs" }) {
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

  if (!info) return problem ? <p className="note">{problem}</p> : <p className="loading">Loading</p>;
  return (
    <div className="gpu voices">
      {!only && <p>Claude writes what your team says, but it has no voice of its own. The voices come from your ElevenLabs account, or free from this computer.</p>}
      {problem && (
        <p className="note" role="alert">
          {problem}
        </p>
      )}
      {!only && info.engine && <Everybody floor={floor} info={info} ask={ask} onProblem={setProblem} />}
      <ElevenLabs info={info} ask={ask} alone={only !== undefined} />
      {!only && <Free info={info} ask={ask} />}
    </div>
  );
}

/** Only the key, for the list of accounts. The voices of the building are the same on every floor. */
export function ElevenLabsAccount() {
  const { state, floor } = useOffice();
  const any = floor ?? state.building?.floors.find((f) => !f.closed);
  return any ? <Voices floor={any} only="elevenlabs" /> : <p>Add a floor first.</p>;
}

function ElevenLabs({ info: { elevenlabs: e, engine }, ask, alone }: { info: VoicesInfo; ask: Do; /** The page is about nothing else, and says so already. */ alone: boolean }) {
  const { state } = useOffice();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { account } = e;

  if (e.connected) {
    return (
      <section>
        {!alone && <h3>ElevenLabs</h3>}
        {e.problem && <p className="note">{e.problem.charAt(0).toUpperCase() + e.problem.slice(1)}{engine === "free" && ". The free voices speak meanwhile."}</p>}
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
        {leaving ? (
          <Confirm question="Delete the key from this computer?" yes="Delete it" onNo={() => setLeaving(false)} onYes={() => void ask({ action: "voice-forget" })} />
        ) : (
          <button type="button" className="link" onClick={() => setLeaving(true)}>
            Disconnect ElevenLabs
          </button>
        )}
      </section>
    );
  }
  return (
    <section>
      {!alone && <h3>ElevenLabs</h3>}
      <p>The most natural voices, one for everybody. It uses the credits of your subscription.</p>
      <ol className="how">
        <li>
          Make a key named <b>ever-loop</b> at ElevenLabs. Allow <b>Text to Speech</b>, <b>Speech to Text</b>, <b>Voices</b> and <b>User</b>, the last two only for reading.
        </li>
        <li>Give the key a credit limit there. That is the only limit that surely holds.</li>
        <li>Paste it here. It stays on this computer.</li>
      </ol>
      <a className="wide" href={KEY_PAGE} target="_blank" rel="noreferrer noopener">
        Open ElevenLabs
        <ExternalLink size={16} strokeWidth={1.9} aria-hidden />
      </a>
      <form
        className="form"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (!key.trim() || busy) return;
          setBusy(true);
          void ask({ action: "voice-key", key: key.trim() }).then((ok) => {
            setBusy(false);
            if (ok) setKey("");
          });
        }}
      >
        <div className="field">
          <label htmlFor="voice-key">Your key</label>
          <input id="voice-key" type="password" value={key} autoComplete="off" spellCheck={false} onChange={(ev) => setKey(ev.target.value)} />
        </div>
        <button type="submit" className="primary wide" aria-disabled={!key.trim() || busy}>
          {busy ? "Trying it" : "Connect"}
        </button>
      </form>
    </section>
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
  const playing = useRef<AudioContext | null>(null);
  const [hears, setHears] = useState<string | null>(null);
  const stop = () => {
    void playing.current?.close();
    playing.current = null;
  };
  useEffect(() => stop, []);

  const play = async (who: string, voice: string) => {
    stop();
    // Made in the click, or the browser keeps it silent.
    const audio = (playing.current = new AudioContext());
    setHears(who);
    onProblem(null);
    try {
      const { sound, engine } = await speech({ floor: floor.id, who, text: `Hi, ${who} here. The first part works, and I have a good feeling about the rest.`, voice });
      // The free voices stepped in: the page says why.
      if (engine !== info.engine) void line.readVoices(floor.id).catch(() => {});
      if (playing.current !== audio) return;
      const source = new AudioBufferSourceNode(audio, { buffer: await audio.decodeAudioData(sound) });
      source.connect(audio.destination);
      source.onended = () => {
        if (playing.current !== audio) return;
        stop();
        setHears(null);
      };
      source.start();
    } catch (e) {
      if (playing.current !== audio) return;
      stop();
      setHears(null);
      onProblem((e as Error).message);
    }
  };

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
