import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { PLAY } from "../../src/cli/live/menu.ts";
import type { Action } from "../server/actions.ts";
import type { PreviewInfo } from "../server/types.ts";
import { readList, send } from "./api.ts";
import { clock, day, Loaded, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";

/** What is known of a build's website at Vercel, and what can be done with it. */
export function usePreview(name: string) {
  const preview = useLoaded(() => readList("preview", { of: name }), name);
  const [sending, setSending] = useState(false);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { value: p, again } = preview;
  const works = sending || p?.state === "uploading" || p?.state === "building";

  useEffect(() => {
    if (sending || (p?.state !== "uploading" && p?.state !== "building")) return;
    const timer = setInterval(again, 4000);
    return () => clearInterval(timer);
  }, [sending, p?.state]);

  // Not through `act`: the rest of the office can be used meanwhile, such as to stop the team.
  const ask = async (action: Action, busy: (on: boolean) => void) => {
    busy(true);
    setProblem(null);
    try {
      await send(action);
    } catch (e) {
      setProblem((e as Error).message);
    }
    again();
    busy(false);
  };
  const make = () => void ask({ action: "preview", build: name }, setSending);
  const letIn = () => void ask({ action: "open-preview", build: name }, setOpening);
  return { preview, works, sending, opening, problem, make, letIn };
}

/** A build's website on Vercel, as far as the team has published it. */
export function Preview({ name }: { name: string }) {
  const { state, floor } = useOffice();
  const { preview, works, sending, opening, problem, make, letIn } = usePreview(name);
  const button = (label: string, main = true) => (
    <button type="button" className={main ? "primary wide" : "wide"} disabled={works} onClick={make}>
      {label}
    </button>
  );
  const time = (at: string) => `${day(at, state.timeZone)}, ${clock(at, state.timeZone)}`;

  return (
    <Loaded from={preview}>
      {(info) =>
        !info.key ? (
          <NoKey />
        ) : (
          <div className="form preview">
            {works ? (
              <p role="status">{sending || info.state === "uploading" ? "Sending what the team published last to Vercel." : "Vercel is building it. That takes a minute or two, and the link appears here."}</p>
            ) : info.url ? (
              <>
                <a className="primary wide" href={info.url} target="_blank" rel="noreferrer noopener">
                  {floor?.games ? PLAY : "Open the preview"}
                  <ExternalLink size={17} strokeWidth={1.9} aria-hidden />
                </a>
                <p>
                  {info.madeAt && `From ${time(info.madeAt)}. `}
                  {info.open === null ? "" : info.open ? "Anyone who has the link can open it." : "Only you can open it, signed in to the Vercel account of your key."}
                </p>
                {info.open === false && (
                  <button type="button" className="wide" disabled={opening} onClick={letIn}>
                    {opening ? "One moment" : "Let anyone with the link open it"}
                  </button>
                )}
                {info.outdated && (
                  <>
                    <p>The team has published something newer since.</p>
                    {button("Update the preview", false)}
                  </>
                )}
              </>
            ) : info.state === "failed" ? (
              <>
                <p>Vercel could not build it: {info.problem}</p>
                {info.details && (
                  <p>
                    <a href={info.details} target="_blank" rel="noreferrer noopener">
                      Read the whole log at Vercel
                    </a>
                  </p>
                )}
                {button("Try again")}
              </>
            ) : (
              <>
                <p>{floor?.games ? "Vercel puts online what the team has published so far, and you get a link to play it in your browser." : "Vercel builds the website from what the team has published so far, and you get a link."} Anyone who has the link can open it. It costs no credits, and works while the team is still building.</p>
                {button(floor?.games ? "Make the link" : "Make the preview")}
              </>
            )}
            {problem && (
              <p className="note" role="alert">
                {problem}
              </p>
            )}
          </div>
        )
      }
    </Loaded>
  );
}

/** Once, before the first preview. */
function NoKey() {
  const { go } = useOffice();
  return (
    <div className="form preview">
      <p>Previews run on Vercel, which needs a key of yours. You do this once.</p>
      <button type="button" className="primary wide" onClick={() => go({ at: "account", of: "vercel" })}>
        Connect Vercel
      </button>
    </div>
  );
}
