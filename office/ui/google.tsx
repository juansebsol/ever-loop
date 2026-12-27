import { Check, ExternalLink, FileDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { KEY_PAGE, KEY_STEPS } from "../../src/colab/plans.ts";

/** What the pages have in common on which the owner connects something of Google. */

export interface StageOf<S extends string> {
  step: S;
  title: string;
  /** What is said about it afterwards. */
  done?: ReactNode;
  /** What there is to do. */
  body: ReactNode;
}

/** One step after the other. Only the one that is next is open. */
export function Stages<S extends string>({ steps, now: step }: { steps: Array<StageOf<NoInfer<S>>>; now: S }) {
  const now = steps.findIndex((s) => s.step === step);
  const [first] = useState(now);
  const here = useRef<HTMLLIElement>(null);
  // What comes next may be further down than the screen reaches.
  useEffect(() => {
    if (now !== first) here.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [now]);
  return (
    <ol className="stages">
      {steps.map(({ step, title, done, body }, i) => (
        <li key={step} ref={i === now ? here : undefined} data-state={i < now ? "done" : i === now ? "now" : "later"} aria-current={i === now ? "step" : undefined}>
          <i aria-hidden>{i < now ? <Check size={14} strokeWidth={3} /> : i + 1}</i>
          <div>
            <h3>{title}</h3>
            {i < now && <p className="facts">{done}</p>}
            {i === now && body}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A page of Google, in another tab. */
export function Outside({ href, main = true, children }: { href: string; main?: boolean; children: ReactNode }) {
  return (
    <a className={main ? "primary wide" : "wide"} href={href} target="_blank" rel="noreferrer noopener">
      {children}
      <ExternalLink size={17} strokeWidth={1.9} aria-hidden />
    </a>
  );
}

/** `first`: with which account to sign in there. */
export function GetKey({ first, onFile }: { first: string; onFile(text: string): Promise<unknown> }) {
  const [over, setOver] = useState(false);
  const take = async (file: File | undefined) => {
    if (file) await onFile(file.size > 20_000 ? "" : await file.text());
  };
  // The file can be dropped anywhere. Without this, the browser would open it instead of the office.
  useEffect(() => {
    const drag = (e: DragEvent) => {
      e.preventDefault();
      setOver(e.type === "dragover");
      if (e.type === "drop") void take(e.dataTransfer?.files[0]);
    };
    const kinds = ["dragover", "dragleave", "drop"] as const;
    for (const kind of kinds) window.addEventListener(kind, drag);
    return () => {
      for (const kind of kinds) window.removeEventListener(kind, drag);
    };
  }, []);
  return (
    <>
      <p>It is free and takes about two minutes. It is yours alone, so do not share the file.</p>
      <Outside href={KEY_PAGE}>Open Google's page</Outside>
      <ul className="to-do">
        {[first, ...KEY_STEPS.slice(1)].map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      <label className="drop" data-over={over}>
        <FileDown size={22} strokeWidth={1.6} aria-hidden />
        <span>
          <b>Drop the file here, or choose it</b>
          <small>Its name begins with client_secret</small>
        </span>
        <input
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = ""; // the same file can be chosen again
          }}
        />
      </label>
    </>
  );
}

export const Waiting = ({ children }: { children: ReactNode }) => (
  <p className="waiting" role="status">
    <i aria-hidden />
    {children}
  </p>
);
