import { ChevronDown, Volume2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { KEY_NAME } from "../../src/media/offers.ts";
import { ELEVENLABS, LETTERS_PER_START, sameVoice, SPEECH, VOICE_SERVICES, voiceKey, type Speaks, type Voice } from "../../src/media/voices.ts";
import type { MediaInfo, NarratorInfo } from "../server/types.ts";
import { hearVoice, readList } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { Confirm, SendButton } from "./forms.tsx";
import { Name, Outside } from "./google.tsx";
import { useAsk } from "./Media.tsx";
import { usePlayer } from "./sound.ts";

/** Who speaks in a video: a narrator with a voice the owner chose, or the clips themselves. */

export const LETTERS = `${LETTERS_PER_START.toLocaleString("en-US")} letters at ${ELEVENLABS.title}, about ten minutes`;
const starts = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `value` null: not chosen yet. It becomes what was chosen last. `onConnect`: before going to the page for ElevenLabs. */
export function WhoSpeaks({ value, onChange, onConnect }: { value: Speaks | null; onChange(to: Speaks): void; onConnect?(): void }) {
  const info = useLoaded(() => readList("narrator"), "narrator");
  return <Loaded from={info}>{(n) => <Question info={n} value={value} onChange={onChange} onConnect={onConnect} />}</Loaded>;
}

function Question({ info, value, onChange, onConnect }: { info: NarratorInfo; value: Speaks | null; onChange(to: Speaks): void; onConnect?(): void }) {
  const { go } = useOffice();
  const name = useId();
  const [problem, setProblem] = useState<string | null>(null);
  const { hears, play } = usePlayer(setProblem);
  const gone = typeof value === "object" && value?.service === "elevenlabs" && !info.elevenlabs;
  const now = gone ? null : value;
  const [voice, setVoice] = useState<Voice | undefined>(() => [now, info.usual, info.voices[0]].find((v) => typeof v === "object" && v !== null) as Voice | undefined);
  useEffect(() => {
    if (now === null && info.usual) onChange(info.usual);
  }, [now, info.usual]);

  if (!voice) return null;
  const narrated = now !== "clips";
  // One that ElevenLabs does not name right now can still be the chosen one.
  const voices = info.voices.some((v) => sameVoice(v, voice)) ? info.voices : [{ ...voice, about: "" }, ...info.voices];
  const choose = (v: Voice) => {
    setVoice(v);
    onChange({ service: v.service, id: v.id, name: v.name });
  };
  return (
    <div className="speaks">
      <fieldset className="choices">
        <legend>Who speaks?</legend>
        <label data-checked={narrated}>
          <input type="radio" name={name} checked={narrated} onChange={() => choose(voice)} />
          <span>
            <b>A narrator</b>
            <small>Reads the script over the video</small>
          </span>
        </label>
        {narrated && (
          <div className="voice">
            <span>
              <select aria-label="The narrator's voice" value={voiceKey(voice)} onChange={(e) => choose(voices.find((v) => voiceKey(v) === e.target.value)!)}>
                {[...VOICE_SERVICES].reverse().map((service) => {
                  const own = voices.filter((v) => v.service === service);
                  return own.length > 0 && (
                    <optgroup key={service} label={SPEECH[service].title}>
                      {own.map((v) => (
                        <option key={v.id} value={voiceKey(v)}>
                          {v.name}
                          {v.about && `, ${v.about.toLowerCase()}`}
                        </option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
              <ChevronDown size={17} strokeWidth={1.9} aria-hidden />
            </span>
            <button type="button" className="plain" data-on={hears === voiceKey(voice)} aria-label={`Hear ${voice.name}`} title="Hear it" onClick={() => void play(voiceKey(voice), () => hearVoice(voice))}>
              <Volume2 size={18} strokeWidth={1.8} aria-hidden />
            </button>
          </div>
        )}
        <label data-checked={!narrated}>
          <input type="radio" name={name} checked={!narrated} onChange={() => onChange("clips")} />
          <span>
            <b>The clips themselves</b>
            <small>Only the speech and sounds they come with</small>
          </span>
        </label>
      </fieldset>
      {(problem ?? info.problem) && (
        <p className="note" role="alert">
          {starts(problem ?? info.problem!)}
        </p>
      )}
      {narrated && (voice.service === "google" || !info.elevenlabs) && (
        <p className="facts">
          {voice.service === "google" && "Hearing one costs less than a cent. "}
          {!info.elevenlabs && (
            <button
              type="button"
              className="link"
              onClick={() => {
                onConnect?.();
                go({ at: "media-service", part: "voices" });
              }}
            >
              Use your voices from {ELEVENLABS.title}
            </button>
          )}
        </p>
      )}
    </div>
  );
}

/** The same question about a job that is there already. */
export function ChangeSpeaks({ name }: { name: string }) {
  const { act } = useOffice();
  const build = useLoaded(() => readList("build", { of: name }), name);
  const [chosen, setChosen] = useState<Speaks | null>(null);
  return (
    <Loaded from={build}>
      {(b) => (
        <form className="form" onSubmit={(e) => (e.preventDefault(), void (chosen && act({ action: "build-speaks", build: name, speaks: chosen }, "back")))}>
          <WhoSpeaks value={chosen ?? b.speaks ?? null} onChange={setChosen} />
          <p>It counts from the next time the team starts{b.running && ", not for the session that is at work"}.</p>
          <SendButton label="Save" missing={!chosen || sameVoice(chosen, b.speaks ?? undefined) ? "Nothing changed yet" : null} />
        </form>
      )}
    </Loaded>
  );
}

/** Whose voices there are. Google's come with its key, those of ElevenLabs need one of their own. */
export function NarratorVoices({ info, refresh }: { info: MediaInfo; refresh(): Promise<void> }) {
  const on = info.voices.includes("elevenlabs");
  const known = useLoaded(() => readList("narrator"), String(on));
  const { ask, doing, wrong } = useAsk(refresh);
  const [key, setKey] = useState("");
  const [another, setAnother] = useState(false);
  const [leaving, setLeaving] = useState(false);

  if (on) {
    return (
      <div className="google">
        <p>
          A narrator can have the voices of {ELEVENLABS.title} and Google. You choose one for each video.
        </p>
        <p>Each time the team starts, the narrator may read up to {LETTERS}. What really stops it is the credit limit of your key there.</p>
        {wrong}
        {leaving ? (
          <Confirm question={`Take the voices of ${ELEVENLABS.title} away from your team? Their key is deleted here and at Anthropic.`} yes="Yes, disconnect" danger onNo={() => setLeaving(false)} onYes={() => void ask({ action: "narrator-disconnect" }).then(() => setLeaving(false))} />
        ) : (
          <button type="button" className="link" onClick={() => setLeaving(true)}>
            Disconnect {ELEVENLABS.title}
          </button>
        )}
      </div>
    );
  }
  return (
    <Loaded from={known}>
      {({ keyForCalls }) => (
        <div className="google">
          <p>Google's voices are ready. Those of your {ELEVENLABS.title} account can be there too.</p>
          {keyForCalls && !another ? (
            <>
              <div className="form">
                {wrong}
                <button type="button" className="primary wide" disabled={doing} onClick={() => void ask({ action: "narrator-connect" })}>
                  {doing ? "Trying it" : "Use the key you have for calls"}
                </button>
              </div>
              <button type="button" className="link" onClick={() => setAnother(true)}>
                Use another key
              </button>
            </>
          ) : (
            <form className="form" onSubmit={(e) => (e.preventDefault(), void (!key.trim() || doing || ask({ action: "narrator-connect", key: key.trim() })))}>
              <Outside href={ELEVENLABS.keyPage} main={!key}>
                Open {ELEVENLABS.title}
              </Outside>
              <ol className="to-do">
                <li>{ELEVENLABS.keySteps[0]}</li>
                <li>
                  If it asks for a name: <Name>{KEY_NAME}</Name>
                </li>
                {ELEVENLABS.keySteps.slice(1).map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ol>
              <div className="field">
                <label htmlFor="narrator-key">Your key</label>
                <input id="narrator-key" type="password" value={key} autoComplete="off" spellCheck={false} placeholder="Paste it here" onChange={(e) => setKey(e.target.value)} />
              </div>
              {wrong}
              <button type="submit" className={key ? "primary wide" : "wide"} aria-disabled={!key.trim() || doing}>
                {doing ? "Trying it" : "Connect"}
              </button>
            </form>
          )}
          <p className="facts">The free plan of {ELEVENLABS.title} does not allow commercial videos. The key goes into a vault of your own Anthropic account, and the agents never see it.</p>
        </div>
      )}
    </Loaded>
  );
}
