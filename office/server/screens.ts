import type Anthropic from "@anthropic-ai/sdk";
import { clean } from "../../src/cli/live/text.ts";
import type { ScreenItem, ScreenText } from "./types.ts";

/**
 * What was on the computers of the team: the pictures they looked at, the
 * files they wrote, the commands they ran and the pages they opened. All of it
 * is in the steps of the session, which the office reads anyway, so showing it
 * costs nothing.
 */

type Event = Anthropic.Beta.Sessions.BetaManagedAgentsSessionEvent;

/** Nothing else is sent to the browser as a picture. An SVG, for example, could contain code. */
const PICTURES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_TEXT = 200_000;
/** Of what a command printed, the end says how it went. */
const MAX_OUTPUT = 8_000;

/** Tools that run something, and where in their input it is. The second one runs on a GPU machine. */
const COMMANDS: Record<string, string | undefined> = { bash: "command", execute_code: "code" };

interface Step {
  tool: string;
  input: Record<string, unknown>;
  at: string;
  who: string;
  thread: string;
}

export class Screens {
  /** In the order it became known, and only ever added to: the browser asks for what is new by counting. */
  readonly items: ScreenItem[] = [];
  readonly #texts = new Map<string, ScreenText>();
  readonly #pictures = new Map<string, { type: string; data: Buffer }>();
  /** Steps whose result has not come yet, and all steps seen: the last page of a list is read more than once. */
  readonly #open = new Map<string, Step>();
  readonly #seen = new Set<string>();
  /** Per thread, the files as they left them. Nobody can tell from the steps of one what another one changed. */
  readonly #files = new Map<string, string>();

  /** `who`: whose computer it was at a moment. */
  add(events: readonly Event[], thread: string, who: (at: string) => string): void {
    for (const e of events) {
      if ((e.type === "agent.tool_use" || e.type === "agent.mcp_tool_use") && !this.#seen.has(e.id)) this.#begin(e.id, { tool: e.name, input: e.input, at: e.processed_at, who: who(e.processed_at), thread });
      else if (e.type === "agent.tool_result") this.#finish(e.tool_use_id, e.content ?? [], e.is_error === true);
      else if (e.type === "agent.mcp_tool_result") this.#finish(e.mcp_tool_use_id, e.content ?? [], e.is_error === true);
    }
  }

  #begin(id: string, step: Step): void {
    this.#seen.add(id);
    this.#open.set(id, step);
    // Shown at once, because a command can take minutes. What it prints comes later.
    const command = COMMANDS[step.tool];
    if (command) this.#show(id, step, "command", str(step, command), { text: cut(str(step, command)) });
  }

  #finish(id: string, content: ReadonlyArray<{ type: string }>, failed: boolean): void {
    const step = this.#open.get(id);
    if (!step) return;
    this.#open.delete(id);
    if (COMMANDS[step.tool]) {
      const said = clean(content.map((b) => (b.type === "text" ? (b as { type: "text"; text: string }).text : "")).join("\n")).trimEnd();
      Object.assign(this.#texts.get(id)!, { output: said.length > MAX_OUTPUT ? `…\n${said.slice(-MAX_OUTPUT)}` : said, failed });
    }
    if (failed) return;
    const path = str(step, "file_path");
    const file = `${step.thread}\n${path}`;
    switch (step.tool) {
      case "write":
        this.#files.set(file, str(step, "content"));
        return this.#show(id, step, "file", path, { text: cut(str(step, "content")) });
      case "edit": {
        const [from, to] = [str(step, "old_string"), str(step, "new_string")];
        const before = this.#files.get(file);
        const after = !from || !before?.includes(from) ? undefined : step.input.replace_all === true ? before.replaceAll(from, () => to) : before.replace(from, () => to);
        if (after === undefined) this.#files.delete(file);
        else this.#files.set(file, after);
        return this.#show(id, step, "file", path, { text: after === undefined ? null : cut(after), change: { from: cut(from), to: cut(to) } });
      }
      case "read": {
        const source = content.find((b): b is { type: "image"; source: { type: string; media_type?: string; data?: string } } => b.type === "image")?.source;
        if (source?.type !== "base64" || !source.data || !PICTURES.has(source.media_type ?? "")) return;
        this.#pictures.set(id, { type: source.media_type!, data: Buffer.from(source.data, "base64") });
        return this.#show(id, step, "picture", path || "A picture");
      }
      case "web_search":
        return this.#show(id, step, "web", `Searched for ${str(step, "query")}`);
      case "web_fetch":
        return this.#show(id, step, "web", str(step, "url"));
    }
  }

  #show(id: string, { at, who }: Step, kind: ScreenItem["kind"], title: string, text?: ScreenText): void {
    this.items.push({ id, at, who, kind, title: clean(title).replace(/\s+/g, " ").trim().slice(0, 300) });
    if (text) this.#texts.set(id, text);
  }

  text(id: string): ScreenText {
    const found = this.#texts.get(id);
    if (!found) throw new Error("that is not there any more");
    return found;
  }

  picture(id: string): { type: string; data: Buffer } | null {
    return this.#pictures.get(id) ?? null;
  }
}

const str = (step: Step, key: string) => (typeof step.input[key] === "string" ? (step.input[key] as string) : "");

const cut = (text: string) => {
  const safe = clean(text);
  return safe.length > MAX_TEXT ? `${safe.slice(0, MAX_TEXT)}\n…` : safe;
};
