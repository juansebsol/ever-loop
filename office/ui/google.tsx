import { Check, Copy, ExternalLink, FileDown, KeyRound, MousePointerClick } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RETURN_TO } from "./site.ts";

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
export function Outside({ href, main = true, onOpen, children }: { href: string; main?: boolean; onOpen?(): void; children: ReactNode }) {
  return (
    <a className={main ? "primary wide" : "wide"} href={href} target="_blank" rel="noreferrer noopener" onClick={onOpen}>
      {children}
      <ExternalLink size={17} strokeWidth={1.9} aria-hidden />
    </a>
  );
}

/** Between one click and a key of the owner's own. Small on purpose: most people never need it. */
export const OtherWay = ({ to, onChoose }: { to: "manual" | "one-click"; onChoose(): void }) => {
  const Icon = to === "manual" ? KeyRound : MousePointerClick;
  return (
    <button type="button" className="other-way" onClick={onChoose}>
      <Icon size={15} strokeWidth={1.9} aria-hidden />
      {to === "manual" ? "Connect manually, with your own key" : "Connect with one click instead"}
    </button>
  );
};

/**
 * Signing in with the key that this website has for everybody. `kept`: where the sign-in goes.
 * Without `onManual`, it was connected before, and only the sign-in is missing.
 */
export function OneClick({ href, label, signingIn, kept, onManual, children }: { href: string; label: string; signingIn: boolean; kept: string; onManual?(): void; children: ReactNode }) {
  return (
    <>
      <p>Google opens in a new tab. {children}</p>
      <Outside href={href} main={!signingIn}>
        {signingIn ? "Open Google's page again" : onManual ? label : "Sign in at Google"}
      </Outside>
      {signingIn && (
        <>
          <Waiting>Waiting for you on Google's page. This goes on by itself.</Waiting>
          <dl className="snags">
            <dt>It says that the app is not verified?</dt>
            <dd>Then Google is still checking EverLoop. Choose "Advanced" there, and go on to EverLoop.</dd>
            {onManual && (
              <>
                <dt>Google does not let you go on?</dt>
                <dd>Then connect manually instead, with a key of your own.</dd>
              </>
            )}
          </dl>
        </>
      )}
      <p className="facts">{kept} The agents never get it, and your password stays with Google.</p>
      {onManual && <OtherWay to="manual" onChoose={onManual} />}
    </>
  );
}

/** A name to enter at Google. It is always ours, so that everybody knows later which one is meant. A click copies it, or `copy` for something too long to show. */
export function Name({ children, copy = children }: { children: string; copy?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <button type="button" className="name" aria-label={copied ? `${copy} is copied` : `Copy ${copy}`} title={copy === children ? "Copy" : copy} onClick={() => void navigator.clipboard.writeText(copy).then(() => setCopied(true), () => {})}>
      {children}
      <Icon size={13} strokeWidth={2.2} aria-hidden />
    </button>
  );
}

/** `page`: where to begin, unless the steps have their own links. */
export const GetKey = ({ page, steps, onFile }: { page?: string; steps: ReactNode[]; onFile(text: string): Promise<unknown> }) => (
  <>
    <p>It is free and takes a few minutes. It is yours alone, so do not share the file.</p>
    {page && <Outside href={page}>Open Google's page</Outside>}
    <ol className="to-do">
      {steps.map((step, i) => (
        <li key={i}>{step}</li>
      ))}
    </ol>
    <DropFile about="Its name begins with client_secret" most={20_000} onFile={onFile} />
  </>
);

/** A step for a website only: Google sends people back to no address that it does not know. */
export const ReturnTo = () => (
  <>
    Add this address under "Authorized redirect URIs": <Name>{RETURN_TO}</Name>
  </>
);

/** A small JSON file. One with more than `most` characters is not read, and `onFile` gets an empty text. */
export function DropFile({ label = "Drop the file here, or choose it", about, most, onFile }: { label?: string; about: string; most: number; onFile(text: string, name: string): Promise<unknown> }) {
  const [over, setOver] = useState(false);
  const take = async (file: File | undefined) => {
    if (file) await onFile(file.size > most ? "" : await file.text(), file.name);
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
    <label className="drop" data-over={over}>
      <FileDown size={22} strokeWidth={1.6} aria-hidden />
      <span>
        <b>{label}</b>
        <small>{about}</small>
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
  );
}

export const Waiting = ({ children }: { children: ReactNode }) => (
  <p className="waiting" role="status">
    <i aria-hidden />
    {children}
  </p>
);
