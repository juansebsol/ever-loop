import { BookOpenText } from "lucide-react";
import { useState } from "react";
import type { Lists } from "../server/reads.ts";
import type { AgentInfo, FloorInfo, Role, SkillInfo } from "../server/types.ts";
import { readList } from "./api.ts";
import { Loaded, Menu, Sections, useLoaded } from "./bits.tsx";
import { useOffice } from "./context.ts";
import { SendButton, TextField } from "./forms.tsx";

/** Skills: know-how that single agents look up when a task needs it. */

const useSkills = () => useLoaded(() => readList("skills"), "skills");

/** Whether somebody could use the programs a skill brings. */
const runs = (a: Pick<AgentInfo, "role" | "can">, list: Lists["skills"]) => (a.role ? !list.readers.includes(a.role) : a.can.includes("programs"));

const has = (a: AgentInfo, skill: string) => a.skills.includes(skill);

/** Who has it, in a few words. */
function holders(floors: FloorInfo[], skill: string): string {
  const names = floors.flatMap((f) => f.agents.filter((a) => has(a, skill)).map((a) => a.name));
  return names.length > 2 ? `${names.length} agents` : names.join(", ") || "Nobody has it";
}

function useOpenFloors(): FloorInfo[] {
  return useOffice().state.building?.floors.filter((f) => !f.closed) ?? [];
}

const TRUST = "An agent works by what a skill says and can run its programs. Use only skills you wrote yourself or have read.";

export function Skills() {
  const { go } = useOffice();
  const floors = useOpenFloors();
  const row = (s: SkillInfo) => ({
    label: s.title,
    hint: s.problem ? "Cannot be used" : holders(floors, s.id),
    about: s.problem ? `${s.problem.charAt(0).toUpperCase()}${s.problem.slice(1)}.` : s.about,
    icon: BookOpenText,
    onChoose: () => go({ at: "skill", id: s.id, title: s.title }),
  });
  return (
    <Loaded from={useSkills()}>
      {({ skills }) => {
        const own = skills.filter((s) => !s.ready);
        return (
          <>
            <p>Rules are always in an agent's mind. A skill is opened only when a task needs it, so it can be long and bring examples, templates and programs.</p>
            <button type="button" className="primary wide" onClick={() => go({ at: "new-skill" })}>
              Write a skill
            </button>
            {own.length > 0 && (
              <>
                <h3>Yours</h3>
                <Menu entries={own.map(row)} />
              </>
            )}
            <h3>Ready-made by Anthropic</h3>
            <Menu entries={skills.filter((s) => s.ready).map(row)} />
          </>
        );
      }}
    </Loaded>
  );
}

/** One skill, and who has it. A tick counts at once. */
export function SkillView({ id }: { id: string }) {
  const { act, busy } = useOffice();
  const floors = useOpenFloors();
  return (
    <Loaded from={useSkills()}>
      {(list) => {
        const skill = list.skills.find((s) => s.id === id);
        if (!skill) return <p>The folder of this skill is gone.</p>;
        const give = (f: FloorInfo, a: AgentInfo, on: boolean) => void act({ action: "change-agent", floor: f.id, agent: a.agent, skills: on ? [...a.skills, id] : a.skills.filter((s) => s !== id) }, "stay");
        return (
          <>
            {skill.problem && <p className="note">It cannot be used yet: {skill.problem}.</p>}
            {skill.about && <Sections sections={[["An agent uses it", skill.about]]} />}
            {floors.map((f) => (
              <fieldset className="checks" key={f.id}>
                <legend>{f.name}</legend>
                {f.agents.map((a) => (
                  <label key={a.agent}>
                    <input type="checkbox" checked={has(a, id)} disabled={busy || (skill.problem !== null && !has(a, id))} onChange={(e) => give(f, a, e.target.checked)} />
                    <span>
                      {a.name}
                      {skill.programs && !runs(a, list) && <small>Cannot run the programs it brings</small>}
                    </span>
                  </label>
                ))}
              </fieldset>
            ))}
            {!skill.ready && (
              <>
                <button type="button" className="wide" disabled={busy} onClick={() => void act({ action: "open-skill", skill: id }, "stay")}>
                  Open its folder
                </button>
                <p>
                  SKILL.md is what an agent reads first. Other files in the folder belong to the skill too. {TRUST}
                </p>
              </>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

export function NewSkill() {
  const { act, open } = useOffice();
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [text, setText] = useState("");
  const missing = name.trim().length < 2 ? "Give it a name first" : about.trim().length < 10 ? "Say when to use it first" : null;
  const save = async () => {
    const before = new Set((await readList("skills")).skills.map((s) => s.id));
    if (!(await act({ action: "new-skill", name, about, text }, "stay"))) return;
    const made = (await readList("skills")).skills.find((s) => !before.has(s.id));
    open(made ? { at: "skill", id: made.id, title: made.title } : { at: "skills" });
  };
  return (
    <form className="form" onSubmit={(e) => (e.preventDefault(), void (missing || save()))}>
      <TextField label="What is the skill called?" placeholder="House style" value={name} onChange={setName} />
      <TextField label="When should an agent use it?" hint="Agents decide by this whether to open it." placeholder="Whenever you write or change a text that customers will read." long={2} value={about} onChange={setAbout} />
      <TextField label="What does it say?" hint="How it is done, step by step, with examples. You can also write it later, in its file." long={10} value={text} onChange={setText} />
      <p>It becomes a folder in this project, and you can put templates and programs into it. Nothing secret: if the project is public, so is the skill.</p>
      <SendButton label="Save the skill" missing={missing} />
    </form>
  );
}

/** In the settings of an agent: which ones it has. */
export function SkillsField({ value, onChange, role, can }: { value: string[]; onChange(skills: string[]): void; role: Role | null; can: AgentInfo["can"] }) {
  return (
    <fieldset className="checks">
      <legend>Which skills does it have?</legend>
      <p>Know-how it looks up when a task needs it. Give it only what fits its job.</p>
      <Loaded from={useSkills()}>
        {(list) => {
          const own = list.skills.filter((s) => !s.ready);
          const gone = value.filter((id) => !list.skills.some((s) => s.id === id));
          const note = (s: SkillInfo) => (s.problem ? `Cannot be used: ${s.problem}` : s.programs && !runs({ role, can }, list) ? "Brings programs, which this agent cannot run" : s.about);
          return (
            <>
              {[...own.map((s) => ({ ...s, note: note(s) })), ...gone.map((id) => ({ id, title: id, note: "Its folder is gone", problem: "" })), ...list.skills.filter((s) => s.ready).map((s) => ({ ...s, note: note(s) }))].map((s) => (
                <label key={s.id}>
                  <input type="checkbox" checked={value.includes(s.id)} disabled={s.problem !== null && !value.includes(s.id)} onChange={(e) => onChange(e.target.checked ? [...value, s.id] : value.filter((x) => x !== s.id))} />
                  <span>
                    {s.title}
                    <small>{s.note}</small>
                  </span>
                </label>
              ))}
              {!own.length && <p>Your own are written under "Team and settings", "Skills".</p>}
            </>
          );
        }}
      </Loaded>
    </fieldset>
  );
}
