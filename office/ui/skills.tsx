import { ChevronDown } from "lucide-react";
import { PLACES } from "../../src/cli/live/menu.ts";
import type { Lists } from "../server/reads.ts";
import type { AgentInfo, Role, SkillInfo } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, useLoaded } from "./bits.tsx";

/**
 * In the settings of an agent, and nowhere else: which skills are on for it. A skill is
 * know-how that an agent looks up when a task needs it. Those that suit its job are in view.
 */
export function SkillsField({ value, onChange, role, can }: { value: string[]; onChange(skills: string[]): void; role: Role | null; can: AgentInfo["can"] }) {
  const loaded = useLoaded(() => readList("skills"), "skills");
  return (
    <fieldset className="checks skills">
      <legend>{PLACES.skills.label}</legend>
      <p>Know-how from specialists that it looks up when a task needs it. Turn on only what fits its job.</p>
      <Loaded from={loaded}>{(list) => <Groups list={list} value={value} onChange={onChange} role={role} runs={role ? !list.readers.includes(role) : can.includes("programs")} />}</Loaded>
    </fieldset>
  );
}

function Groups({ list, value, onChange, role, runs }: { list: Lists["skills"]; value: string[]; onChange(skills: string[]): void; role: Role | null; runs: boolean }) {
  const best = list.suits[role ?? "own"];
  const groups = list.groups.map((g) => ({ ...g, skills: list.skills.filter((s) => s.group === g.id) })).filter((g) => g.skills.length);
  const gone = value.filter((id) => !list.skills.some((s) => s.id === id));
  const tick = (id: string) => (on: boolean) => onChange(on ? [...value, id] : value.filter((x) => x !== id));
  return (
    <>
      {gone.map((id) => (
        <Tick key={id} title={id} about="Its folder is gone, so turn it off." on onChange={tick(id)} />
      ))}
      {[...groups.filter((g) => g.id === best), ...groups.filter((g) => g.id !== best)].map((g) => {
        const on = g.skills.filter((s) => value.includes(s.id)).length;
        return (
          <details key={g.id} open={g.id === best || undefined}>
            <summary>
              {g.title}
              <small>{on ? `${on} on` : g.skills.length}</small>
              <ChevronDown size={16} aria-hidden />
            </summary>
            {g.skills.map((s) => (
              <Tick key={s.id} title={s.title} about={s.what} note={noteOn(s, runs)} source={s.source} on={value.includes(s.id)} disabled={s.problem !== null && !value.includes(s.id)} onChange={tick(s.id)} />
            ))}
          </details>
        );
      })}
    </>
  );
}

function noteOn(s: SkillInfo, runs: boolean): string | undefined {
  if (s.problem) return `Cannot be used: ${s.problem}.`;
  return s.programs && !runs ? "This agent can read it, but not run its programs." : undefined;
}

function Tick({ title, about, note, source, on, disabled, onChange }: { title: string; about: string; note?: string; source?: SkillInfo["source"]; on: boolean; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <label>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {title}
        <small>{about}</small>
        {note && <small>{note}</small>}
        {source && (
          <a href={source.url} target="_blank" rel="noreferrer noopener">
            by {source.by}
          </a>
        )}
      </span>
    </label>
  );
}
