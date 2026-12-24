import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useOffice } from "./context.ts";
import type { Money } from "../server/types.ts";
import { usd, usdShort } from "./bits.tsx";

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

export function Choices<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: NoInfer<T>; label: string; about: string }>; onChange(value: NoInfer<T>): void }) {
  const name = useId();
  return (
    <fieldset className="choices">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} data-checked={o.value === value}>
          <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span>
            <b>{o.label}</b>
            <small>{o.about}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** A yes or no question. It starts on No, so that Enter alone changes nothing. */
export function Confirm({ question, yes, no = "No, go back", danger, onYes, onNo }: { question: string; yes: string; no?: string; danger?: boolean; onYes(): void; onNo(): void }) {
  const { busy } = useOffice();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="confirm" role="alertdialog" aria-label={question}>
      <p>{question}</p>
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
  /** The last question, with the amount in it. */
  question(amount: number): string;
  yes: string;
  button: string;
  /** Why it cannot go on yet, such as a missing text. */
  missing?: string | null;
  /** Anything else to agree to, such as a session without publishing. */
  warning?: string | null;
  children?: ReactNode;
  onSpend(amount: number, overDaily: boolean): void;
}

/** Choose an amount, then answer a question that names it. Nothing is spent before that yes. */
export function Spend({ label, money, suggested, already = 0, about, question, yes, button, missing, warning, children, onSpend }: SpendProps) {
  const max = money.sessionUsd;
  const fits = Math.floor(Math.min(max, money.leftTodayUsd, money.leftMonthUsd) * 100) / 100;
  const start = Math.min(suggested ?? max, fits >= 0.5 ? fits : Math.min(5, max));
  const amounts = [...new Set([...AMOUNTS, start])].filter((a) => a <= max).sort((a, b) => a - b);
  const [chosen, setChosen] = useState<number | "other">(start);
  const [typed, setTyped] = useState("");
  const [asking, setAsking] = useState(false);
  const other = useId();
  const own = Number(typed.trim().replace(/^\$/, "").replace(",", "."));
  const amount = chosen === "other" ? (typed.trim() && own >= 0.5 && own <= max ? Math.round(own * 100) / 100 : null) : chosen;
  const over = amount !== null && amount + already > money.leftTodayUsd + 1e-9;
  const wrong = missing ?? (amount === null ? `Enter an amount between $0.50 and ${usdShort(max)}` : null);

  if (asking && amount !== null) {
    const extra = [over && `Today could then reach ${usd(money.todayUsd + money.runningUsd + amount + already)}, over your limit of ${usdShort(money.dailyUsd)}.`, warning].filter(Boolean).join(" ");
    return <Confirm question={`${question(amount)}${extra ? ` ${extra}` : ""}`} yes={over ? `${yes}, over today's limit` : yes} onNo={() => setAsking(false)} onYes={() => onSpend(amount, over)} />;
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
      <fieldset className="amounts">
        <legend>{label}</legend>
        <p>
          Left today: {usd(money.leftTodayUsd)}.{money.runningUsd > 0 && ` Sessions at work may still spend ${usd(money.runningUsd)}, which is taken off already.`}
          {money.leftMonthUsd < money.leftTodayUsd && ` Left this month: ${usd(money.leftMonthUsd)}.`}
        </p>
        <div>
          {amounts.map((a) => (
            <label key={a} data-checked={chosen === a}>
              <input type="radio" name={other} checked={chosen === a} onChange={() => setChosen(a)} />
              {usdShort(a)}
            </label>
          ))}
          <label data-checked={chosen === "other"}>
            <input type="radio" name={other} checked={chosen === "other"} onChange={() => setChosen("other")} />
            Other
          </label>
          {chosen === "other" && <input aria-label="How many dollars" inputMode="decimal" autoFocus value={typed} placeholder="7.50" onChange={(e) => setTyped(e.target.value)} />}
        </div>
        {amount !== null && about && <p>{about(amount)}</p>}
        {over && <p className="note">That goes over today's limit of {usdShort(money.dailyUsd)}.</p>}
      </fieldset>
      {/* Not disabled: a button that says why it does not go on is easier to understand. */}
      <button type="submit" className="primary wide" aria-disabled={wrong !== null}>
        {wrong ?? button}
      </button>
    </form>
  );
}
