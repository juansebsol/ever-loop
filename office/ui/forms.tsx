import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useOffice, type View } from "./context.ts";
import type { Money } from "../server/types.ts";
import { usd, usdShort } from "./bits.tsx";
import { alsoAt } from "../../src/media/voices.ts";
import { MediaAmounts, mediaMissing, mediaStart, type MediaMoney } from "./Media.tsx";

export function Field({ label, hint, children }: { label: string; hint?: string; children(id: string, hintId: string | undefined): ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && <p id={`${id}-hint`}>{hint}</p>}
      {children(id, hint ? `${id}-hint` : undefined)}
    </div>
  );
}

export function TextField({ label, hint, value, onChange, long, placeholder }: { label: string; hint?: string; value: string; onChange(value: string): void; long?: number; placeholder?: string }) {
  return (
    <Field label={label} hint={hint}>
      {(id, hintId) =>
        long ? (
          <textarea id={id} aria-describedby={hintId} rows={long} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input id={id} aria-describedby={hintId} value={value} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
        )
      }
    </Field>
  );
}

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: NoInfer<T>; label: string; about: string; /** A word beside it. */ tag?: string }>; onChange(value: NoInfer<T>): void }) {
  const name = useId();
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} data-checked={o.value === value}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span>
            <b>
              {o.label}
              {o.tag && <em>{o.tag}</em>}
            </b>
            <small>{o.about}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** A yes or no question. It starts on No, so that Enter alone changes nothing. */
export function Confirm({ question, about, yes, no = "No, go back", danger, onYes, onNo }: { question: string; /** What it means. */ about?: string; yes: string; no?: string; danger?: boolean; onYes(): void; onNo(): void }) {
  const { busy } = useOffice();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="confirm" role="alertdialog" aria-label={question}>
      <p>{question}</p>
      {about && <small>{about}</small>}
      <div className="buttons">
        <button type="button" ref={first} disabled={busy} onClick={onNo}>
          {no}
        </button>
        <button type="button" className={danger ? "danger" : "primary"} disabled={busy} onClick={onYes}>
          {busy ? "One moment" : yes}
        </button>
      </div>
    </div>
  );
}

/** Not disabled while something is missing: it says what. */
export function SendButton({ label, missing }: { label: string; missing: string | null }) {
  const { busy } = useOffice();
  return (
    <button type="submit" className="primary wide" disabled={busy} aria-disabled={missing !== null}>
      {busy ? "One moment" : (missing ?? label)}
    </button>
  );
}

/** The least a session can have. With less than this left, nothing new can start. */
export const LEAST = 0.5;

/** An amount in dollars as typed, or null. */
export function dollars(text: string, max: number): number | null {
  const n = Number(text.trim().replace(/^\$/, "").replace(",", "."));
  return text.trim() && n >= LEAST && n <= max ? Math.round(n * 100) / 100 : null;
}

/** One of a few amounts, or another one that is typed. It is `start` until the owner chooses. */
export function useAmount(start: number, max: number) {
  const [picked, choose] = useState<number | "other" | null>(null);
  const chosen = picked ?? start;
  const [typed, type] = useState("");
  return { chosen, choose, typed, type, amount: chosen === "other" ? dollars(typed, max) : chosen };
}

export function Amounts({ label, about, amounts, of: { chosen, choose, typed, type }, children }: { label: string; about?: ReactNode; amounts: number[]; of: ReturnType<typeof useAmount>; children?: ReactNode }) {
  const name = useId();
  return (
    <fieldset className="amounts">
      <legend>{label}</legend>
      {about && <p>{about}</p>}
      <div>
        {[...new Set(amounts)]
          .sort((a, b) => a - b)
          .map((a) => (
            <label key={a} data-checked={chosen === a}>
              <input type="radio" name={name} checked={chosen === a} onChange={() => choose(a)} />
              {a ? usdShort(a) : "None"}
            </label>
          ))}
        <label data-checked={chosen === "other"}>
          <input type="radio" name={name} checked={chosen === "other"} onChange={() => choose("other")} />
          Other
        </label>
        {chosen === "other" && <input aria-label="How many dollars" inputMode="decimal" autoFocus value={typed} placeholder="7.50" onChange={(e) => type(e.target.value)} />}
      </div>
      {children}
    </fieldset>
  );
}

const AMOUNTS = [2, 5, 10, 15, 20];

export interface SpendProps {
  /** Asks for the amount. */
  label: string;
  /** What may still be spent. */
  money: Money;
  suggested?: number;
  /** What the session may still spend already, on top of the amount. */
  already?: number;
  about?(amount: number): string;
  /** What the team may spend on clips, pictures and music besides. Null: nobody on it makes any. */
  media?: MediaMoney | null;
  /** The last question, with the amount in it. `more`: what goes behind it, about the clips. */
  question(amount: number, more: string): string;
  yes: string;
  button: string;
  /** Why it cannot go on yet, such as a missing text. */
  missing?: string | null;
  /** Anything else to agree to, such as a session without publishing. */
  warning?: string | null;
  children?: ReactNode;
  /** Between the amounts and the button. */
  more?: ReactNode;
  /** Below the button. */
  after?: ReactNode;
  /** What to know before saying yes, in small letters. */
  note?: string;
  /** Before another page is opened from here. */
  onLeave?(): void;
  onSpend(amount: number, overDaily: boolean, mediaUsd?: number): void;
}

/** Choose an amount, then answer a question that names it. Nothing is spent before that yes. */
export function Spend({ label, money, suggested, already = 0, about, question, yes, button, missing, warning, children, more, after, note, media, onLeave, onSpend }: SpendProps) {
  const { go } = useOffice();
  const leaveFor = (view: View) => (onLeave?.(), go(view));
  const max = money.sessionUsd;
  const fits = Math.floor(Math.min(max, money.leftTodayUsd, money.leftMonthUsd) * 100) / 100;
  const start = Math.min(suggested ?? max, fits >= LEAST ? fits : Math.min(5, max));
  const of = useAmount(start, max);
  const { amount } = of;
  const forMedia = useAmount(mediaStart(media), 1000);
  const mediaUsd = media ? (media.left < 1 ? 0 : forMedia.amount) : undefined;
  const [asking, setAsking] = useState(false);
  const over = amount !== null && amount + already > money.leftTodayUsd + 1e-9;
  /** Unlike today's limit, this one cannot be passed for one session. */
  const overMonth = amount !== null && amount + already > money.leftMonthUsd + 1e-9;
  const wrong = overMonth ? "Your monthly limit does not allow it" : missing ?? (amount === null ? `Enter an amount between $0.50 and ${usdShort(max)}` : media ? mediaMissing(media, mediaUsd!) : null);

  if (asking && amount !== null) {
    const extra = [over && `Today could then reach ${usd(money.todayUsd + money.runningUsd + amount + already)}, over your limit of ${usdShort(money.dailyUsd)}.`, warning].filter(Boolean).join(" ");
    return <Confirm question={`${question(amount, alsoAt(mediaUsd, media?.narrator ?? null))}${extra ? ` ${extra}` : ""}`} about={note} yes={over ? `${yes}, over today's limit` : yes} onNo={() => setAsking(false)} onYes={() => onSpend(amount, over, mediaUsd ?? undefined)} />;
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!wrong) setAsking(true);
      }}
    >
      {children}
      <Amounts
        label={label}
        about={
          <>
            Left today: {usd(money.leftTodayUsd)} of your {usdShort(money.dailyUsd)}.{money.runningUsd > 0 && ` Sessions at work may still spend ${usd(money.runningUsd)}, which is taken off already.`}
            {money.leftMonthUsd < money.leftTodayUsd && ` Left this month: ${usd(money.leftMonthUsd)}.`}
          </>
        }
        amounts={[...AMOUNTS, start].filter((a) => a <= max)}
        of={of}
      >
        {amount !== null && about && <p>{about(amount)}</p>}
        {overMonth ? (
          <p className="note">
            {money.leftMonthUsd < LEAST ? `Your limit of ${usdShort(money.monthlyUsd)} for a month is used up. To start this now, ` : `Only ${usd(money.leftMonthUsd)} is left of your limit of ${usdShort(money.monthlyUsd)} for a month. Choose less, or `}
            <button type="button" className="link" onClick={() => leaveFor({ at: "limit", of: "month" })}>
              raise the monthly limit
            </button>
            .
          </p>
        ) : (
          over && (
            <p className="note">
              That goes over your daily limit of {usdShort(money.dailyUsd)}. You can allow it once in the next step, or{" "}
              <button type="button" className="link" onClick={() => leaveFor({ at: "limit", of: "day" })}>
                change the daily limit
              </button>
              .
            </p>
          )
        )}
      </Amounts>
      {media && <MediaAmounts money={media} of={forMedia} onLeave={onLeave} />}
      {more}
      {/* Not disabled: a button that says why it does not go on is easier to understand. */}
      <button type="submit" className="primary wide" aria-disabled={wrong !== null}>
        {wrong ?? button}
      </button>
      {after}
    </form>
  );
}
