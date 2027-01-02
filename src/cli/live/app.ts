import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { createClient, describeApiError, sessionUrl } from "../../anthropic/client.ts";
import { automaticState, planSchedule } from "../../anthropic/deployments.ts";
import { accountTeams, countAgents, removable, removeTeams } from "../../anthropic/leftovers.ts";
import { agentIds, displayName, mediaOffers, narratorOf, ROLES, type Role } from "../../anthropic/resources.ts";
import { Seats } from "../../anthropic/seats.ts";
import { changesSince, changeText } from "../../anthropic/changes.ts";
import { answerBuild, canContinue, continueSession, downloadOutputs, isActive, messageSession, raiseCap, startSession, stopSession, wrapUpRunning, WRAP_UP_USD } from "../../anthropic/sessions.ts";
import { CONTINUE_WITHIN_DAYS, listLabSessions, otherSpend, summarizeSpend, type SessionSpend } from "../../budget/ledger.ts";
import { moneyLeft, readLimits, type MoneyLeft } from "../../building.ts";
import { approvalOf, changeSpeaks, codePlace, createBuild, filesDir, filesProblem, nameFor, pathFromInput } from "../../builds.ts";
import { listBuilds, listProjects, listTopics, loadProject, readLab, type LoadedProject } from "../../config/load.ts";
import { isNew, listFloors, type Floor } from "../../floors.ts";
import { loadLedger } from "../../experiments/ledger.ts";
import { RemoteMemoryBackend } from "../../memory/backend.ts";
import { checkResultsRepository } from "../../github.ts";
import { DIRECTION_PATH, layoutFor, PLAN_PATH } from "../../memory/layout.ts";
import { isBuild, projectStateDir, type Paths } from "../../paths.ts";
import { makePreview, openToAnyone, waitForPreview } from "../../previews.ts";
import { addRule, ensureRules, listRules, readRules, removeRule, ROLE_PLURAL } from "../../rules.ts";
import { readState } from "../../state.ts";
import { activeTopic, addDirection, EXPLORATION_TOPIC, FEEDBACK_PATH, IDEAS_PATH, markIdea, markText, orderIdeas, parseIdeas, parseMarks, readDirection, VERDICT_TEXT, type Idea, type IdeaMark } from "../../topics.ts";
import { capture, err, out } from "../ui.ts";
import { previewOptions, requireTopic, resultsToken, useClient, writeBrief } from "../commands.ts";
import { accountsMenu, accountsState, type AskingAccounts } from "./accounts.ts";
import { Activity, agentName, SESSION_EVENTS, THREAD_EVENTS } from "./activity.ts";
import { SessionReader, watchMachines, worthWatching } from "../../colab/machines.ts";
import { floorsMenu, limitsMenu, type Asking } from "./floors.ts";
import { asksWhoSpeaks } from "../../media/people.ts";
import { FIRST_LOOKS_USD, FIRST_USD, type First } from "../../people.ts";
import { designsToPick } from "../../results.ts";
import { forGames } from "../../anthropic/game.ts";
import { firstOf, type Picked } from "../../anthropic/site.ts";
import { floorTeam } from "../../teams.ts";
import { mediaUse, readMediaUse, worthReading } from "../../media/use.ts";
import { alsoAt, speaksText } from "../../media/voices.ts";
import { askMediaUsd, askSpeaks } from "./media.ts";
import { inMenu, MENUS, PLACES, PLAY, type Command } from "./menu.ts";
import type { Key, Terminal } from "./terminal.ts";
import { clean, firstLine, fold, markdown, wrap } from "./text.ts";
import { clock, logLines, pageRoom, renderDetail, renderHome, renderPage, when, type Detail, type AgentRow, type HomeView, type ListItem, type Notice, type PanelView } from "./view.ts";

/**
 * The live screen: what the team is doing, and a menu to steer it. Closing it
 * never affects a session, which runs in Anthropic's cloud. Everything that
 * costs money states the amount and asks first.
 */

const SESSION_EVERY_MS = 3_000;
const BUDGET_EVERY_MS = 30_000;

type Thread = Anthropic.Beta.Sessions.BetaManagedAgentsSessionThread;

interface Page {
  title: string;
  lines(columns: number): string[];
  offset: number;
  /** Stay at the end while new lines arrive. */
  follow: boolean;
}

/** A question on screen. Its answer is null when the owner cancels. */
type Prompt =
  | { kind: "list"; title: string; items: ListItem[]; cursor: number; answer(index: number | null): void }
  | { kind: "text"; title: string; hint?: string; value: string; cursor: number; /** Line breaks in pasted text are kept. */ long?: boolean; secret?: boolean; answer(value: string | null): void };

export interface Entry extends ListItem {
  id: string;
  run(): Promise<void> | void;
}

interface Level {
  title?: string;
  entries(): Entry[];
  /** The entry the cursor is on; null for the first. */
  at: string | null;
  /** Shown in full above the list, for the entry with this id. */
  detail?(id: string): Detail;
}

export interface LiveOptions {
  client: Anthropic;
  paths: Paths;
  terminal: Terminal;
  /** Run any other command. Resolves to its exit code. */
  command(argv: string[]): Promise<number>;
  /** Show a folder in the computer's file manager, or open a file in its usual app. */
  openPath(path: string): void;
  /** For tests: what answers for Google and the accounts. */
  fetcher?: typeof fetch;
  /** Another key or sign-in needs a new client. */
  connect?(): Anthropic;
}

export function parseUsd(text: string): number | null {
  const n = Number(text.trim().replace(/^\$/, "").replace(",", "."));
  return text.trim() && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export class LiveScreen {
  readonly #o: LiveOptions;
  /** What is on screen: what the running session belongs to, else the active topic. */
  #project: LoadedProject | null = null;
  /** The active research topic. It stays the same while a build or exploring runs beside it. */
  #topic: LoadedProject | null = null;
  #attention: string | null = null;
  #sessions: SessionSpend[] = [];
  #shown: SessionSpend | null = null;
  /** Which of several sessions at work the owner wants to see. */
  #picked: string | null = null;
  #threads: Thread[] = [];
  #activity = new Activity();
  /** Per team member: where its list of steps continues, and when it was read up to there. */
  #steps = new Map<string, { page: string | null; readAt: string }>();
  #loadingSteps = false;
  readonly #machines = new SessionReader();
  #brief: { key: string; markdown: string } | null = null;

  /** The menus on the way to the one on screen. */
  readonly #levels: Level[] = [{ entries: () => this.#homeMenu(), at: null }];
  #page: Page | null = null;
  /** Where the text above a list is scrolled to, and where its next part starts. */
  #detail = { of: "", offset: 0, next: 0 };
  #prompt: Prompt | null = null;
  #notice: Notice | null = null;
  /** An action is under way; the menu waits. */
  #busy = false;
  /** A change being sent. Resolves to what went wrong, if anything. */
  #sending: Promise<string | null> | null = null;
  #pasting = false;
  #outside = false;
  #budgetAt = 0;
  #sessionAt = 0;
  #refreshing: Promise<void> | null = null;
  #quit: () => void = () => {};

  constructor(options: LiveOptions) {
    this.#o = options;
  }

  close(): void {
    this.#quit();
  }

  async run(): Promise<void> {
    const done = new Promise<void>((resolve) => (this.#quit = resolve));
    this.#open();
    const tick = setInterval(() => this.#tick(), 1000);
    this.#tick();
    try {
      await done;
    } finally {
      clearInterval(tick);
      this.#o.terminal.close();
      this.#outside = true;
    }
    if (this.#sending) {
      // Half a change is worse than none, such as a lowered cap the team was not told about.
      out("Finishing what you just asked for.");
      const problem = await this.#sending;
      if (problem) err(`error ${problem}`);
    }
  }

  // -------------------------------------------------------------------------
  // Data

  #tick(): void {
    if (this.#outside) return;
    if (!this.#refreshing) {
      this.#refreshing = this.#refresh().finally(() => {
        this.#refreshing = null;
        this.#draw();
      });
    }
    this.#draw();
  }

  /** Load again at once, for example after an action changed something. */
  async #reload(): Promise<void> {
    await this.#refreshing;
    this.#budgetAt = this.#sessionAt = 0;
    await this.#refresh();
  }

  async #refresh(): Promise<void> {
    try {
      if (Date.now() - this.#budgetAt >= BUDGET_EVERY_MS) await this.#loadOverview();
      const running = this.#shown !== null && isActive(this.#shown);
      if (this.#shown && (this.#sessionAt === 0 || (running && Date.now() - this.#sessionAt >= SESSION_EVERY_MS))) await this.#loadSession(this.#shown);
      if (this.#notice?.text.startsWith(OFFLINE)) this.#notice = null;
    } catch (e) {
      if (!this.#busy) this.#notice = { kind: "error", text: `${OFFLINE}: ${describeApiError(e)}. Trying again.` };
    }
  }

  /** Exploring and builds are used beside the active topic, without switching to them. */
  #isBeside(topic: string): boolean {
    return topic === EXPLORATION_TOPIC || isBuild(this.#o.paths, topic);
  }

  /**
   * Topic, spending and which session to show: one that is running, of any
   * topic, else the latest of the active topic, of exploration or of a build.
   */
  async #loadOverview(): Promise<void> {
    const { client, paths } = this.#o;
    const name = activeTopic(paths) ?? listTopics(paths).find((t) => t !== EXPLORATION_TOPIC) ?? listBuilds(paths)[0];
    if (!name) {
      this.#attention = isNew(paths)
        ? `Your building has only a manager yet. Choose your first floor under "${MENUS.settings} › ${MENUS.floors}".`
        : listFloors(paths).some((f) => f.work === "research")
          ? `There is no topic yet. Create one under "${MENUS.research}".`
          : `The team has nothing to do yet. Give it work under "${MENUS.builds}".`;
      this.#budgetAt = Date.now();
      return;
    }
    this.#project ??= loadProject(paths, name);
    const before = this.#atWork();
    this.#sessions = await listLabSessions(client, paths);
    const atWork = this.#atWork();
    const running = [this.#picked, this.#shown?.id].map((id) => atWork.find((s) => s.id === id)).find(Boolean) ?? atWork[0];
    const over = before.find((s) => s.id !== this.#shown?.id && !atWork.some((x) => x.id === s.id));
    if (over && !this.#notice) this.#notice = { kind: "ok", text: `The team on ${over.topic} has clocked out. Its brief is under "${MENUS.read}".` };
    this.#project = loadProject(paths, running?.topic ?? name);
    this.#topic = this.#isBeside(name) ? null : loadProject(paths, name);
    const topic = this.#project.config.name;
    const next = running ?? this.#sessions.find((s) => s.topic === topic || (s.topic && this.#isBeside(s.topic) && listProjects(paths).includes(s.topic))) ?? null;
    if (next?.id !== this.#shown?.id) {
      this.#activity = new Activity(new Seats(next?.topic, next?.topic ? loadProject(paths, next.topic).config : null));
      this.#threads = [];
      this.#steps = new Map();
      this.#sessionAt = 0;
    } else if (next && next.status !== this.#shown?.status) this.#sessionAt = 0;
    this.#shown = next;

    const st = readState(paths, topic);
    const problems = this.#project.findings.filter((f) => f.severity === "error");
    this.#attention = problems.length
      ? `${this.#project.file} has problems: ${problems.map((f) => f.message).join("; ")}`
      : !running && next?.topic && this.#planWaits(next.topic)
        ? `The plan for ${next.topic} is waiting for your answer, under "${MENUS.builds}".`
        : st.paused
          ? `This topic is paused, so it starts no sessions. You can resume it under "${PLACES.resume.menu}".`
          : null;
    this.#budgetAt = Date.now();
    // Nothing waits for it. What goes wrong is said where the owner uses it.
    if (worthWatching(paths, this.#sessions)) void watchMachines({ ...this.#colab(), sessions: this.#sessions, timeZone: readLimits(paths).timeZone, reader: this.#machines }).catch(() => {});
  }

  #colab() {
    const { client, paths, fetcher } = this.#o;
    return { client, paths, fetcher };
  }

  /** Every session that is running now, the newest first. */
  #atWork(): SessionSpend[] {
    const known = listProjects(this.#o.paths);
    return this.#sessions.filter((s) => isActive(s) && s.topic && known.includes(s.topic));
  }

  async #loadSession(shown: SessionSpend): Promise<void> {
    const { client } = this.#o;
    const activity = this.#activity;
    const [session, threads, events] = await Promise.all([
      client.beta.sessions.retrieve(shown.id),
      all(client.beta.sessions.threads.list(shown.id)),
      all(client.beta.sessions.events.list(shown.id, { types: SESSION_EVENTS, ...from(activity.since()) })),
    ]);
    if (this.#shown?.id !== shown.id) return; // switched meanwhile
    activity.add(events);
    const wasRunning = isActive(shown);
    this.#threads = threads;
    this.#shown = {
      ...shown,
      status: session.status,
      listCostUsd: session.usage?.list_cost ? Number(session.usage.list_cost.amount) / 100 : shown.listCostUsd,
      activeSeconds: session.usage?.active_seconds ?? shown.activeSeconds,
      budgetUsd: session.budget ? Number(session.budget.max_list_cost.amount) / 100 : null,
    };
    this.#sessions = this.#sessions.map((s) => (s.id === shown.id ? this.#shown! : s));
    this.#sessionAt = Date.now();
    if (isActive(this.#shown)) void this.#loadSteps();
    else {
      if (wasRunning) {
        // Beside the refreshes: this can take a while and nothing waits for it.
        void downloadOutputs(client, this.#o.paths, shown.topic!, shown.id).catch(() => {});
        this.#budgetAt = 0;
        const more = shown.topic === EXPLORATION_TOPIC ? `, and its ideas are under "${MENUS.research}"` : isBuild(this.#o.paths, shown.topic!) ? `, and the build is under "${MENUS.builds}"` : "";
        this.#notice = { kind: "ok", text: `The session is over: ${this.#ending()}. Its brief is under "${MENUS.read}"${more}.` };
      }
      await this.#loadBrief();
    }
  }

  /**
   * The steps of researchers and developers. Their lists include everything
   * their tools returned and cannot be filtered, so reading goes on from the
   * last page instead of starting over. Runs beside the other refreshes.
   */
  async #loadSteps(): Promise<void> {
    if (this.#loadingSteps || !this.#shown) return;
    this.#loadingSteps = true;
    const { client } = this.#o;
    const activity = this.#activity;
    const steps = this.#steps;
    const session_id = this.#shown.id;
    try {
      await Promise.all(
        this.#threads
          .filter((t) => t.parent_thread_id && (t.status !== "idle" || t.updated_at !== steps.get(t.id)?.readAt))
          .map(async (t) => {
            activity.name(t.id, agentName(t));
            let page = steps.get(t.id)?.page ?? null;
            const limit = page ? 10 : 100;
            for (;;) {
              const r = await client.beta.sessions.threads.events.list(t.id, { session_id, limit, ...(page ? { page } : {}) });
              activity.add(r.data.filter((e) => THREAD_EVENTS.has(e.type)), t.id);
              if (!r.next_page) break;
              page = r.next_page;
            }
            steps.set(t.id, { page, readAt: t.updated_at });
          }),
      );
    } catch {
      // Only the "doing now" texts are missing; the next refresh tries again.
    } finally {
      this.#loadingSteps = false;
      this.#draw();
    }
  }

  /** The brief of the session shown, built once for each state it stops in. */
  async #loadBrief(): Promise<string> {
    const s = this.#shown!;
    const key = `${s.id} ${s.status} ${s.listCostUsd}`;
    if (this.#brief?.key !== key) this.#brief = { key, markdown: (await writeBrief(this.#o.client, this.#o.paths, loadProject(this.#o.paths, s.topic!), s)).markdown };
    return this.#brief.markdown;
  }

  #ending(): string {
    switch (this.#activity.stopReason) {
      case "end_turn":
        return this.#activity.log.findLast((e) => !e.step && e.who !== "Session")?.text === "stopped the team" ? "stopped by you" : "finished on its own";
      case "budget_reached":
        return "cut off at its spending cap";
      case "terminated":
        return "ended by a platform error";
      default:
        return this.#activity.stopReason ?? "stopped";
    }
  }

  #agents(running: boolean): AgentRow[] {
    const team = this.#activity.members(this.#threads, running);
    const others = team.filter((m) => m.state === "working" && m.name !== "Manager").map((m) => m.name);
    return team.map(({ name, state, seconds, costUsd }) => {
      const last = this.#activity.doing(name);
      return {
        name,
        state,
        seconds,
        costUsd,
        doing: state === "waiting" ? `for ${others.join(" and ") || "the next step"}` : last?.step ? clean(last.text).replace(/\s+/g, " ") : (this.#activity.updates.findLast((e) => e.who === name)?.headline ?? ""),
      };
    });
  }

  // -------------------------------------------------------------------------
  // Drawing

  #open(): void {
    this.#o.terminal.open((text, key) => this.#key(text, key), () => this.#draw());
  }

  #draw(): void {
    if (this.#outside) return;
    const size = this.#o.terminal.size();
    if (this.#page) {
      const lines = this.#page.lines(size.columns);
      const last = Math.max(0, lines.length - pageRoom(size));
      this.#page.offset = this.#page.follow ? last : Math.min(this.#page.offset, last);
      return this.#o.terminal.draw(renderPage({ title: this.#page.title, lines, offset: this.#page.offset }, size));
    }
    const { level, entries, cursor } = this.#menu();
    const of = entries[cursor]?.id;
    if (!level.detail || of === undefined) return this.#o.terminal.draw(renderHome(this.#home(), this.#panel(), this.#notice, size));
    if (this.#detail.of !== of) this.#detail = { of, offset: 0, next: 0 };
    const { frame, next } = renderDetail(level.detail(of), this.#detail.offset, this.#panel(), this.#notice, size);
    this.#detail.next = next;
    this.#o.terminal.draw(frame);
  }

  #home(): HomeView {
    const c = this.#project?.config;
    const s = this.#shown;
    const loaded = s !== null && this.#threads.length > 0;
    const running = s !== null && isActive(s);
    const spend = c ? summarizeSpend(this.#sessions, otherSpend(this.#o.paths, c.name), c.schedule.timezone) : null;
    return {
      topic: c?.name ?? "",
      floor: this.#project?.floor.name ?? "",
      others: this.#atWork().filter((x) => x.id !== s?.id).map((x) => `${x.topic} ($${(x.listCostUsd ?? 0).toFixed(2)}${x.budgetUsd === null ? "" : ` of ${usdText(x.budgetUsd)}`})`),
      title: c?.title ?? "",
      timeZone: c?.schedule.timezone ?? "UTC",
      targetMinutes: c?.limits.max_session_minutes ?? 0,
      session: loaded
        ? {
            running,
            otherTopic: s.topic === c?.name ? null : s.topic,
            startedAt: s.createdAt,
            workedMs: this.#activity.workedMs(Date.now()),
            costUsd: s.listCostUsd,
            capUsd: s.budgetUsd,
            ending: this.#ending(),
            agents: this.#agents(running),
            updates: this.#activity.updates,
            inShort: this.#brief ? inShort(this.#brief.markdown) : null,
          }
        : null,
      budget: c && spend && this.#budgetAt ? { todayUsd: spend.todayUsd, dailyUsd: c.budget.daily_usd, monthUsd: spend.monthUsd, monthlyUsd: c.budget.monthly_usd } : null,
      attention: this.#attention,
      loading: !this.#budgetAt || (s !== null && !loaded),
    };
  }

  // -------------------------------------------------------------------------
  // Keys

  #panel(): PanelView {
    const p = this.#prompt;
    if (p?.kind === "text") return p;
    if (p) return { kind: "list", title: p.title, items: p.items, cursor: p.cursor, keys: "↑ ↓ move   Enter choose   Esc cancel" };
    const { level, entries, cursor } = this.#menu();
    const deeper = this.#levels.length > 1;
    return { kind: "list", title: level.title, items: entries, cursor, tall: deeper, detailed: level.detail !== undefined, keys: `↑ ↓ move   Enter choose   ${deeper ? "Esc back" : "Ctrl-C close"}` };
  }

  /**
   * The menu on screen. The cursor stays on its entry when others come and go.
   * One that has nothing left closes, such as that of a session that ended.
   */
  #menu(): { level: Level; entries: Entry[]; cursor: number } {
    const level = this.#levels.at(-1)!;
    const entries = level.entries();
    if (!entries.length && this.#levels.length > 1) {
      this.#levels.pop();
      return this.#menu();
    }
    return { level, entries, cursor: Math.max(0, entries.findIndex((e) => e.id === level.at)) };
  }

  #key(text: string | undefined, key: Key): void {
    if (key.ctrl && key.name === "c") return this.#quit();
    if (this.#prompt?.kind === "text") this.#textKey(this.#prompt, text, key);
    else if (this.#prompt) this.#choiceKey(this.#prompt, key);
    else if (this.#page) this.#pageKey(this.#page, text, key);
    else if (text === " ") this.#detail.offset = this.#detail.next;
    else this.#menuKey(key);
    this.#draw();
  }

  #menuKey(key: Key): void {
    const { level, entries, cursor } = this.#menu();
    if (isEnter(key)) {
      const entry = entries[cursor]!;
      level.at = entry.id;
      if (entry.id === "close") this.#quit();
      else if (!this.#busy) void this.#act(entry.run);
    } else if (isBack(key)) {
      if (this.#levels.length > 1 && !this.#busy) {
        this.#levels.pop();
        this.#notice = null;
      }
    } else {
      const next = move(cursor, entries.length, key);
      if (next !== cursor && this.#notice?.kind === "ok") this.#notice = null; // read, or it would not have been passed
      level.at = entries[next]!.id;
    }
  }

  /** Run one menu entry; whatever goes wrong is shown, never thrown. */
  async #act(run: () => Promise<void> | void): Promise<void> {
    this.#busy = true;
    this.#notice = null;
    try {
      await run();
    } catch (e) {
      const text = this.#say(describeApiError(e));
      this.#notice = { kind: "error", text: text.charAt(0).toUpperCase() + text.slice(1) + (/[\w)"]$/.test(text) ? "." : "") };
    } finally {
      this.#busy = false;
      if ((this.#notice as Notice | null)?.kind === "busy") this.#notice = null;
      this.#draw();
    }
  }

  #choiceKey(p: Prompt & { kind: "list" }, key: Key): void {
    if (!isEnter(key) && !isBack(key)) {
      p.cursor = move(p.cursor, p.items.length, key);
      return;
    }
    this.#prompt = null;
    p.answer(isEnter(key) ? p.cursor : null);
  }

  #textKey(p: Prompt & { kind: "text" }, text: string | undefined, key: Key): void {
    const answer = (value: string | null) => {
      this.#prompt = null;
      p.answer(value);
    };
    const chars = [...p.value];
    const set = (next: string[], cursor: number) => {
      p.value = next.join("");
      p.cursor = Math.max(0, Math.min(next.length, cursor));
    };
    if (key.name === "escape") answer(null);
    else if (key.name === "paste-start") this.#pasting = true;
    else if (key.name === "paste-end") this.#pasting = false;
    else if (isEnter(key)) {
      if (this.#pasting) set(chars.toSpliced(p.cursor, 0, p.long ? "\n" : " "), p.cursor + 1);
      else answer(p.value.trim());
    } else if (key.name === "backspace") {
      if (p.cursor) set(chars.toSpliced(p.cursor - 1, 1), p.cursor - 1);
    } else if (key.name === "delete") set(chars.toSpliced(p.cursor, 1), p.cursor);
    else if (key.name === "left") set(chars, p.cursor - 1);
    else if (key.name === "right") set(chars, p.cursor + 1);
    else if (key.name === "home" || (key.ctrl && key.name === "a")) set(chars, 0);
    else if (key.name === "end" || (key.ctrl && key.name === "e")) set(chars, chars.length);
    else if (key.ctrl && key.name === "u") set([], 0);
    else if (text && !key.ctrl && !key.meta) {
      const added = [...clean(text)];
      set(chars.toSpliced(p.cursor, 0, ...added), p.cursor + added.length);
    }
  }

  #pageKey(p: Page, text: string | undefined, key: Key): void {
    const size = this.#o.terminal.size();
    const room = pageRoom(size);
    const last = Math.max(0, p.lines(size.columns).length - room);
    const to = (offset: number) => {
      p.offset = Math.max(0, Math.min(last, offset));
      p.follow = p.follow && p.offset === last;
    };
    if (text === "q" || isBack(key)) this.#page = null;
    else if (key.name === "up") to(p.offset - 1);
    else if (key.name === "down" || isEnter(key)) to(p.offset + 1);
    else if (key.name === "pageup") to(p.offset - room);
    else if (key.name === "pagedown" || text === " ") to(p.offset + room);
    else if (key.name === "home") to(0);
    else if (key.name === "end") {
      to(last);
      p.follow = true;
    }
  }

  // -------------------------------------------------------------------------
  // Questions

  #ask(title: string, opts: { value?: string; hint?: string; long?: boolean; secret?: boolean } = {}): Promise<string | null> {
    const value = opts.value ?? "";
    return new Promise((answer) => this.#show({ kind: "text", title, hint: opts.hint, long: opts.long, secret: opts.secret, value, cursor: [...value].length, answer }));
  }

  /** Ask until the answer is fine. `problem` says what is wrong with it, which is then shown as the hint. */
  async #askValid(title: string, hint: string, problem: (value: string) => Promise<string | null> | string | null, opts: { long?: boolean; secret?: boolean } = {}): Promise<string | null> {
    let value = "";
    for (let wrong: string | null = null; ; ) {
      const answer = await this.#ask(title, { ...opts, value, hint: wrong ? `${wrong.charAt(0).toUpperCase()}${wrong.slice(1)}.` : hint });
      if (answer === null) return null;
      wrong = await problem(answer);
      if (!wrong) return answer;
      value = answer;
    }
  }

  #choose(title: string, items: ListItem[], cursor = 0): Promise<number | null> {
    return new Promise((answer) => this.#show({ kind: "list", title, items, cursor: Math.max(0, cursor), answer }));
  }

  /** A yes or no question. Unless it is harmless, the cursor starts on No, so that Enter alone changes nothing. */
  async #confirm(question: string, yes: string, opts: { harmless?: boolean } = {}): Promise<boolean> {
    const no = { label: "No, go back" };
    return opts.harmless ? (await this.#choose(question, [{ label: yes }, no])) === 0 : (await this.#choose(question, [no, { label: yes }])) === 1;
  }

  #show(prompt: Prompt): void {
    this.#prompt = prompt;
    this.#draw();
  }

  /** Choose an amount from a few that fit, or type another one. Null if cancelled. */
  async #askUsd(title: string, opts: { suggested: number; max: number; amounts?: number[]; about?: (usd: number) => string }): Promise<number | null> {
    const amounts = [...new Set([...(opts.amounts ?? [2, 5, 10, 15, 20]), opts.suggested])].filter((a) => a <= opts.max).sort((a, b) => a - b);
    const items = [...amounts.map((a) => ({ label: usdText(a), hint: opts.about?.(a) })), { label: "Another amount" }];
    const choice = await this.#choose(title, items, amounts.indexOf(opts.suggested));
    if (choice === null) return null;
    if (amounts[choice] !== undefined) return amounts[choice];
    let hint = `Between $0.50 and ${usdText(opts.max)}.`;
    let value = "";
    for (;;) {
      const text = await this.#ask("How many dollars?", { value, hint });
      if (text === null) return null;
      const usd = parseUsd(text);
      if (usd !== null && usd >= 0.5 && usd <= opts.max) return usd;
      hint = `Please enter an amount between $0.50 and ${usdText(opts.max)}.`;
      value = text;
    }
  }

  /** What a new session may spend. */
  #askCap(project: LoadedProject, question: string, suggested?: number): Promise<number | null> {
    const left = this.#left(project);
    const max = project.config.budget.session_usd;
    const fits = Math.floor(Math.min(max, left.today, left.month) * 100) / 100;
    return this.#askUsd(`${question} Left today: $${Math.max(0, left.today).toFixed(2)}`, {
      suggested: Math.min(suggested ?? max, fits >= 0.5 ? fits : Math.min(5, max)),
      max,
      about: (usd) => (usd > left.today ? "goes over today's limit" : usd === fits && fits < max ? "all that is left" : ""),
    });
  }

  /** What it may spend on clips, pictures and music. Not asked where nobody makes any. Null: cancelled. */
  async #askMedia(project: LoadedProject, suggested: Parameters<typeof askMediaUsd>[2]): Promise<number | undefined | null> {
    const offers = mediaOffers(project.config);
    if (!offers.length) return undefined;
    const { client, paths } = this.#o;
    if (worthReading(paths, this.#sessions)) await this.#send("Counting what was used", () => readMediaUse({ client, paths, sessions: this.#sessions }));
    this.#notice = null;
    return askMediaUsd(this.#asking(), this.#leftForMedia(), suggested, offers, narratorOf(project.config));
  }

  #leftForMedia(): number {
    return mediaUse(this.#o.paths, this.#sessions, readLimits(this.#o.paths).timeZone).left;
  }

  /** Last question before spending. Says so when it goes over today's limit. */
  async #confirmSpend(project: LoadedProject, action: string, yes: string, mayStillSpend: number, sessionId?: string): Promise<{ ignoreDaily: boolean } | null> {
    const { today, spent, daily, running } = this.#left(project, sessionId);
    const over = mayStillSpend > today + 1e-9;
    const question = over ? `${action} This goes over today's limit of ${usdText(daily)}: $${spent.toFixed(2)} is spent already${running ? `, and other sessions at work may spend $${running.toFixed(2)} more` : ""}.` : action;
    return (await this.#confirm(question, over ? `${yes}, over today's limit` : yes)) ? { ignoreDaily: over } : null;
  }

  /** What is left for work on a topic. `except` is the session whose cap is about to change. */
  #left(project: LoadedProject, except?: string): MoneyLeft {
    return moneyLeft(this.#o.paths, project, this.#sessions, except);
  }

  // -------------------------------------------------------------------------
  // Doing things

  #working(text: string): void {
    this.#notice = { kind: "busy", text };
    this.#draw();
  }

  /** Send a change. Closing the screen waits until it is through. */
  async #send<T>(text: string, change: () => Promise<T>): Promise<T> {
    this.#working(text);
    const result = change();
    this.#sending = result.then(() => null, (e) => describeApiError(e));
    try {
      return await result;
    } finally {
      this.#sending = null;
    }
  }

  /** Back to the first menu, with fresh numbers and what was done. */
  async #finished(text: string): Promise<void> {
    await this.#reload();
    this.#levels.length = 1;
    this.#notice = { kind: "ok", text };
  }

  /** Run a command and collect what it prints. A command that fails becomes an error. */
  async #collect(argv: string[]): Promise<string[]> {
    const { result, lines } = await capture(Math.min(this.#o.terminal.size().columns - 2, 150), () => this.#o.command(argv));
    if (result !== 0) throw new Error(stripVTControlCharacters(lines.join("\n")).replace(/^error /m, "").trim() || "that did not work");
    return lines;
  }

  /** Show what a command prints as a page. */
  async #output(title: string, argv: string[], opts: { markdown?: boolean; changes?: string } = {}): Promise<void> {
    if (!opts.changes) this.#working("Loading");
    const lines = await (opts.changes ? this.#send(opts.changes, () => this.#collect(argv)) : this.#collect(argv));
    if (opts.markdown) this.#openText(title, lines.join("\n"));
    else {
      const said = lines.map((l) => this.#say(l));
      this.#openPage(title, (columns) => said.flatMap((l) => fold(l, columns - 2)).map((l) => ` ${l}`));
    }
    if (opts.changes) await this.#reload();
  }

  #openText(title: string, text: string): void {
    const said = this.#say(text);
    this.#openPage(title, (columns) => markdown(said, Math.min(columns - 2, 100)).map((l) => ` ${l}`));
  }

  #openPage(title: string, lines: (columns: number) => string[], follow = false): void {
    this.#page = { title, lines, offset: 0, follow };
  }

  /** Messages that name a command to type name the menu entry instead. */
  #say(text: string): string {
    return inMenu(text, listProjects(this.#o.paths));
  }

  #name(): string {
    if (!this.#project) throw new Error("there is no topic yet; create one first");
    return this.#project.config.name;
  }

  /** The topic's memory in the cloud. */
  #memory(topic: string): RemoteMemoryBackend {
    const store = readState(this.#o.paths, topic).memory_store_id;
    if (!store) throw new Error(`the team has not worked on ${topic} yet, so there are no notes`);
    return new RemoteMemoryBackend(this.#o.client, store);
  }

  // -------------------------------------------------------------------------
  // Menus

  #enter(title: string, entries: () => Entry[], more: { at?: string; detail?: (id: string) => Detail } = {}): void {
    this.#levels.push({ title, entries, at: more.at ?? null, detail: more.detail });
  }

  #homeMenu(): Entry[] {
    const s = this.#shown;
    const running = s !== null && isActive(s);
    const known = this.#project !== null && this.#budgetAt > 0;
    // What there is to do now comes first; the menus below it are always the same.
    const now: Entry[] = !known
      ? []
      : [
          ...(running
            ? [entry("tell", "Correct the team, or ask for something.", () => this.#message())]
            : [
                this.#submenu("start", "A build, research, or exploring for new ideas.", () => this.#startMenu()),
                ...(this.#continuable().length ? [entry("continue", "The last one, or an earlier one of any topic or build. Asks before it spends anything.", () => this.#continue())] : []),
              ]),
          ...(this.#sessions.length ? [this.#submenu("read", "The brief, the updates, the full log and the team's notes.", () => this.#readMenu(), s?.topic)] : []),
          ...(running ? [this.#submenu("session", "More money for this session, an end to it, or a second one beside it.", () => this.#sessionMenu(), s.topic)] : []),
        ];
    return [
      ...now,
      { id: "builds", label: MENUS.builds, hint: this.#buildsWaiting(), about: "Websites, apps and tools the team makes for you.", gap: now.length > 0, run: () => this.#builds() },
      this.#submenu("research", "Ideas, experiments and notes, and what your topic is.", () => this.#researchMenu(), this.#topic?.config.name),
      this.#submenu("settings", "Floors and their teams, spending, rules, accounts and tools.", () => this.#settingsMenu()),
      { id: "close", label: "Close", about: running ? (this.#atWork().length > 1 ? "The sessions keep running." : "The session keeps running.") : "Nothing is running.", run: () => this.#quit() },
    ];
  }

  /** An entry that opens a menu. Its title names what the menu is about, such as a topic. */
  #submenu(id: keyof typeof MENUS, about: string, entries: () => Entry[], of?: string | null): Entry {
    return { id, label: MENUS[id], about, run: () => this.#enter(of ? `${MENUS[id]} · ${of}` : MENUS[id], entries) };
  }

  /** Without the ones that are at work already: a topic has one session at a time. */
  #startMenu(): Entry[] {
    const busy = this.#atWork().map((s) => s.topic);
    const topic = busy.includes(this.#topic?.config.name ?? null) ? null : this.#topic?.config;
    return [
      { id: "build", label: "Build something", about: "A website, an app, a tool. You describe it, the team does the rest.", run: () => this.#newBuild() },
      ...(topic ? [{ ...entry("run", "The team goes on where it left off. It runs with your computer off.", () => this.#start(topic.name)), hint: topic.name }] : []),
      ...(busy.includes(EXPLORATION_TOPIC) ? [] : [entry("explore", "A session that looks for cool things to build or research.", () => this.#start(EXPLORATION_TOPIC))]),
    ];
  }

  #readMenu(): Entry[] {
    const s = this.#shown;
    const running = s !== null && isActive(s);
    return [
      ...(s
        ? [
            entry("brief", running ? "What the team has written so far, in plain words." : "What the last session did, in plain words.", () => this.#openBrief()),
            { id: "updates", label: "Updates", about: "What they told each other. Open any message in full.", run: () => this.#updates() },
            entry("watch", running ? "Every message and step, as it happens." : "Every message and step of the last session.", () => this.#openLog()),
            entry("memory", "What the team wrote down for its next sessions.", () => this.#notes(loadProject(this.#o.paths, s.topic!))),
          ]
        : []),
      { id: "briefs", label: "Briefs of all sessions", about: "What each one did, for all topics and builds.", gap: s !== null, run: () => this.#briefs() },
    ];
  }

  /** Empty once the session is over. */
  #sessionMenu(): Entry[] {
    const s = this.#shown;
    if (!s || !isActive(s)) return [];
    return [
      { id: "raise", label: "Raise the cap", hint: s.budgetUsd === null ? undefined : `Now $${s.budgetUsd.toFixed(2)}`, about: "Let this session spend more. You choose how much.", run: () => this.#raise() },
      { id: "wrap-up", label: "Wrap up", about: "No new work: the team reviews what is there, writes the brief and publishes.", run: () => this.#wrapUp() },
      entry("stop", "Right now. You can continue it later.", () => this.#stop()),
      ...this.#atWork().filter((x) => x.id !== s.id).map((x, i) => ({ id: `show ${x.id}`, label: `Show the team on ${x.topic}`, hint: this.#sessionItem(x).hint, about: "It is at work too. This one goes on.", gap: i === 0, run: () => this.#showSession(x.id) })),
      { ...this.#submenu("start", "Beside this one. It counts against the same limits.", () => this.#startMenu()), gap: true },
      ...(this.#continuable().length ? [entry("continue", "Beside this one. Asks before it spends anything.", () => this.#continue())] : []),
    ];
  }

  async #showSession(id: string): Promise<void> {
    this.#picked = id;
    this.#working("Loading");
    await this.#reload();
    this.#levels.length = 1;
    this.#notice = null;
  }

  /** The messages of the session shown, newest first. New ones appear while the list is open. */
  #updates(): void {
    const timeZone = this.#project?.config.schedule.timezone ?? "UTC";
    const list = (): Entry[] =>
      this.#activity.updates.toReversed().map((e) => {
        const label = `${clock(e.at, timeZone).padStart(8)}  ${e.who}${e.to ? ` to ${e.to}` : ""}`;
        return { id: e.id, label, hint: e.headline, run: () => this.#openPage(label.trim(), (columns) => markdown(e.text, Math.min(columns - 2, 100)).map((l) => ` ${l}`)) };
      });
    const newest = list()[0];
    if (!newest) throw new Error("the team has not written anything yet");
    this.#enter("Updates", list, { at: newest.id });
  }

  /** About the topic, also while a build or exploring runs beside it. */
  #researchMenu(): Entry[] {
    const topic = this.#topic;
    const { name } = topic?.config ?? { name: "" };
    return [
      entry("ideas", "Read them in full, and turn one into a topic.", () => this.#ideas()),
      ...(topic
        ? [
            entry("experiments", "What was tested, with the verdict and numbers.", () => this.#experiments(name)),
            entry("report", "State, decisions and experiments in one page.", () => this.#output("Report", ["report", name], { markdown: true })),
            entry("memory", "What the team wrote down for its next sessions.", () => this.#notes(topic)),
            { ...entry("steer", "What the next sessions focus on.", () => this.#direction(topic)), gap: true },
            { id: "direction", label: "Read the direction", about: "Everything you asked for so far.", run: () => this.#openText("Direction", readDirection(topic.dir)) },
          ]
        : []),
      { ...entry("topic", "Each topic keeps what its team learned.", () => this.#switchTopic()), hint: topic ? `Now ${name}` : undefined, gap: true },
      entry("topic new", "You say what you want to find out.", () => this.#newTopic()),
    ];
  }

  #settingsMenu(): Entry[] {
    const { paths } = this.#o;
    const topic = this.#topic?.config.name;
    return [
      entry("floors", "Every floor has a team of its own: its agents, their models and skills, and its house rules.", () => floorsMenu(this.#asking())),
      { ...this.#submenu("spending", "What all floors together may spend, and what each session cost.", () => this.#spendingMenu()), hint: `${usdText(readLimits(paths).dailyUsd)} a day`, gap: true },
      ...(topic ? [{ ...this.#submenu("automatic", "Sessions that start without you.", () => this.#automaticMenu(), topic), hint: automaticState(paths, topic) }] : []),
      { ...entry("rules", "What each role must always do, such as which frameworks to use.", () => this.#rules()), gap: true },
      { ...entry("login", "Your keys and sign-ins, all in one place.", () => accountsMenu(this.#askingAccounts())), hint: accountsState(paths) },
      { ...this.#submenu("tools", "Rarely needed.", () => this.#toolsMenu()), gap: true },
    ];
  }

  #spendingMenu(): Entry[] {
    return [
      { ...entry("limits", "For a day and a month, and the most for one session.", () => limitsMenu(this.#asking())), hint: `${usdText(readLimits(this.#o.paths).dailyUsd)} a day` },
      ...(this.#project ? [entry("costs", "What each one cost, against your limits.", () => this.#output("Spending", ["costs", this.#name()]))] : []),
    ];
  }

  /** What the menus of the building need from this screen. */
  #asking(): Asking {
    return {
      paths: this.#o.paths,
      sessions: () => this.#sessions,
      enter: (title, entries, more) => this.#enter(title, entries, more),
      back: () => void this.#levels.pop(),
      ask: (title, opts) => this.#ask(title, opts),
      askUsd: (title, opts) => this.#askUsd(title, opts),
      choose: (title, items, cursor) => this.#choose(title, items, cursor),
      confirm: (question, yes, opts) => this.#confirm(question, yes, opts),
      done: (text) => {
        this.#notice = { kind: "ok", text };
        this.#budgetAt = 0; // the team and the limits are read again
      },
      show: (id) => void this.#showSession(id),
    };
  }

  #askingGoogle() {
    return {
      ...this.#asking(),
      colab: this.#colab(),
      askValid: (title: string, hint: string, problem: (value: string) => string | null) => this.#askValid(title, hint, problem),
      open: (url: string) => this.#o.openPath(url),
      send: <T>(text: string, change: () => Promise<T>) => this.#send(text, change),
      wait: async (title: string, again: { label: string; run(): void } | null, done: Promise<unknown>) => {
        const through = done.then(() => true);
        for (;;) {
          const choice = await Promise.race([through, this.#choose(title, [...(again ? [{ label: again.label }] : []), { label: "Cancel" }])]).finally(() => (this.#prompt = null));
          if (choice !== 0 || !again) return choice === true;
          again.run();
        }
      },
    };
  }

  #askingAccounts(): AskingAccounts {
    const { paths, fetcher, connect = createClient } = this.#o;
    return {
      ...this.#askingGoogle(),
      askKey: (title, hint, problem) => this.#askValid(title, hint, problem, { secret: true }),
      accounts: () => ({ paths, client: this.#o.client, fetcher }),
      renew: () => {
        this.#o.client = connect();
        useClient(this.#o.client);
        this.#sessionAt = 0; // whatever could not be read is read again
      },
    };
  }

  #automaticMenu(): Entry[] {
    const topic = this.#topic!;
    const { name } = topic.config;
    return [
      entry("schedule --apply", "It shows what they can cost a month, and asks first.", () => this.#scheduleOn(name)),
      entry("schedule", "When they would run and what they could cost. Changes nothing.", () => this.#output("Automatic sessions", ["schedule", name])),
      readState(this.#o.paths, name).paused
        ? entry("resume", "Allow sessions again.", () => this.#pause(name, false))
        : entry("pause", "No new sessions until you resume it, not even ones you start.", () => this.#pause(name, true)),
    ];
  }

  #toolsMenu(): Entry[] {
    const name = this.#project?.config.name;
    return [
      entry("doctor", "Tools, accounts, settings and the results repository.", () => this.#output("Health check", ["doctor", ...(name ? [name] : [])])),
      ...(name ? [{ ...entry("status", "Ids, budget and recent sessions.", () => this.#output("Overview", ["status", name])), gap: true }, entry("prompt", "Its instructions, with your rules in them.", () => this.#instructions())] : []),
      { ...entry("agents", "Who works for you, and copies that nobody needs any more.", () => this.#accountTeams()), gap: !name },
      ...(name ? [entry("sync", "The notes, and the files sessions produced.", () => this.#output("Copied to this computer", ["sync", name], { changes: "Copying. This can take a minute" }))] : []),
      ...(this.#topic ? [{ ...entry("demo", "Runs on this computer, free.", () => this.#demo()), gap: true }] : []),
    ];
  }

  // -------------------------------------------------------------------------
  // The session

  async #start(topic: string): Promise<void> {
    const { client, paths } = this.#o;
    this.#mustBeFree(topic);
    const project = requireTopic(topic, paths);
    const c = project.config;
    await this.#wake(topic);
    const token = await this.#publishing(project);
    if (token === null) return;
    const cap = await this.#askCap(project, "How much may this session spend at most?");
    if (cap === null) return;
    const exploring = c.mode === "explore";
    const about = await this.#ask(exploring ? "An area you are curious about?" : "Anything it should focus on?", {
      hint: exploring ? "Leave empty to let the team look anywhere." : "Leave empty to follow the backlog and your direction.",
    });
    if (about === null) return;
    const go = await this.#confirmSpend(project, `Start a session on ${c.name} that may spend up to $${cap.toFixed(2)}?`, "Yes, start it", cap);
    if (!go) return;
    const note = about && exploring ? `Look in this area: ${about}` : about;
    await this.#send("Starting the session", () => startSession({ client, paths, project, note: note || undefined, ...token, capUsd: cap, ignoreDaily: go.ignoreDaily }));
    await this.#finished("Started. It runs in Anthropic's cloud, so you can close this window at any time.");
  }

  /** The token to publish with, or none if the owner starts without publishing. Null if they go back. */
  async #publishing(project: LoadedProject): Promise<{ resultsToken?: string } | null> {
    const repo = project.config.results_repository;
    const token = resultsToken(project);
    if (!repo || token) return { resultsToken: token };
    return (await this.#confirm(`${repo.token_env} is not set, so the team cannot publish to ${repo.url}. You can enter it under "${PLACES.login.menu} › ${PLACES.login.label}".`, "Start without publishing")) ? {} : null;
  }

  async #continue(): Promise<void> {
    const { client, paths } = this.#o;
    const sessions = this.#continuable();
    const picked = sessions.length > 1 ? await this.#choose(`Which session should go on? They can be continued for ${CONTINUE_WITHIN_DAYS} days.`, sessions.map((s) => this.#sessionItem(s))) : 0;
    if (picked === null) return;
    const { id: sessionId, topic, createdAt } = sessions[picked]!;
    const project = requireTopic(topic!, paths);
    if (!this.#isBeside(topic!) && topic !== activeTopic(paths)) {
      if (!(await this.#confirm(`That session belongs to ${topic}. Switch to that topic and go on there?`, "Yes, switch", { harmless: true }))) return;
      await this.#switchTo(topic!);
      if (activeTopic(paths) !== topic) return;
    }
    await this.#wake(topic!);
    const which = `the session of ${when(createdAt, project.config.schedule.timezone)}`;
    this.#working("Checking what changed since");
    const changes = await changesSince(client, paths, project, sessionId);
    this.#notice = null;
    if (changes.length) {
      const way = await this.#choose(`This session keeps the team it started with. Changed since then, and not used if you continue it:\n${changes.map((c) => `- ${changeText(c)}`).join("\n")}`, [
        { label: "Start a new session with the changes", hint: "It reads the team's notes and what is published first" },
        { label: "Continue without them", hint: "The team still knows the whole conversation" },
      ]);
      if (way === null) return;
      if (way === 0) return project.config.mode === "build" ? this.#answer(project, "more") : this.#start(topic!);
    }
    const max = project.config.budget.session_usd;
    const choice = await this.#choose(`What should ${which} do?`, [
      { label: "Finish up", hint: `Review, write the brief and publish. Up to ${usdText(WRAP_UP_USD)}` },
      { label: "Go on with the work", hint: "You choose the amount" },
    ]);
    if (choice === null) return;
    const wrapUp = choice === 0;
    const add = wrapUp ? WRAP_UP_USD : await this.#askUsd("How much more may it spend?", { suggested: Math.min(5, max), max });
    if (add === null) return;
    const note = wrapUp ? "" : await this.#ask("What should it do with it?", { hint: "Leave empty to let it go on where it stopped." });
    if (note === null) return;
    const go = await this.#confirmSpend(project, `Continue ${which} with up to $${add.toFixed(2)} more?`, "Yes, continue it", add);
    if (!go) return;
    await this.#send("Continuing the session", () => continueSession({ client, paths, project, sessionId, addUsd: add, wrapUp, note: note || undefined, ignoreDaily: go.ignoreDaily }));
    await this.#finished(`The session is running again, with up to $${add.toFixed(2)} more.`);
  }

  /** Stopped sessions of any topic that can still go on, newest first. */
  #continuable(): SessionSpend[] {
    const topics = listProjects(this.#o.paths);
    const busy = this.#atWork().map((s) => s.topic);
    return this.#sessions.filter((s) => s.topic && topics.includes(s.topic) && !busy.includes(s.topic) && canContinue(s));
  }

  /** A session as a line in a list: when, which topic, what it cost, and what came out of it if its brief was read here before. */
  #sessionItem(s: SessionSpend): ListItem {
    const file = join(projectStateDir(this.#o.paths, s.topic!), "sessions", s.id, "brief.md");
    const summary = existsSync(file) ? inShort(readFileSync(file, "utf8")) : null;
    const cost = s.listCostUsd === null ? "cost not known yet" : `$${s.listCostUsd.toFixed(2)}`;
    return {
      label: when(s.createdAt, this.#project?.config.schedule.timezone ?? "UTC"),
      hint: [s.topic, isActive(s) ? `${cost}, running` : cost, summary && firstLine(summary)].filter(Boolean).join(" · "),
    };
  }

  /** Switching to a topic ends its pause. What runs beside the topic needs no switch, so it has to be allowed again. */
  async #wake(topic: string): Promise<void> {
    const st = readState(this.#o.paths, topic);
    if (this.#isBeside(topic) && st.paused && !st.deployment_id) await this.#send("Getting ready", () => this.#collect(["resume", topic]));
  }

  async #message(): Promise<void> {
    const sessionId = this.#shown!.id;
    const text = await this.#ask("Your message to the manager:");
    if (!text) return;
    const how = await this.#choose("When should it be read?", [
      { label: "At the manager's next step", hint: "The team keeps working" },
      { label: "Now", hint: "Interrupts the whole team first" },
    ]);
    if (how === null) return;
    await this.#send("Sending", () => messageSession(this.#o.client, sessionId, text, { now: how === 1 }));
    await this.#finished(how === 1 ? "Sent. The team was interrupted to read it." : "Sent. The manager reads it at its next step.");
  }

  async #wrapUp(): Promise<void> {
    const { client, paths } = this.#o;
    const sessionId = this.#shown!.id;
    const question = `Ask the team to finish now? No new work: it reviews what is there, writes the brief and publishes. That may cost up to ${usdText(WRAP_UP_USD)} more, or less if the cap comes first.`;
    if (!(await this.#confirm(question, "Yes, wrap up"))) return;
    const r = await this.#send("Asking the team to finish", () => wrapUpRunning({ client, paths, sessionId }));
    await this.#finished(`The team was asked to finish. The session's cap is now $${r.capUsd.toFixed(2)}.`);
  }

  async #raise(): Promise<void> {
    const { client, paths } = this.#o;
    const project = this.#project!;
    const s = this.#shown!;
    const cap = s.budgetUsd ?? 0;
    const max = project.config.budget.session_usd;
    const add = await this.#askUsd(`Raise the cap of $${cap.toFixed(2)} by how much?`, { suggested: Math.min(5, max), max, about: (usd) => `to $${(cap + usd).toFixed(2)}` });
    if (add === null) return;
    const note = await this.#ask("Tell the manager what it is for?", { hint: "Leave empty to only raise the cap. A message costs a little, because the manager has to read it." });
    if (note === null) return;
    const go = await this.#confirmSpend(project, `Let this session spend up to $${(cap + add).toFixed(2)} in total?`, "Yes, raise it", Math.max(0, cap - (s.listCostUsd ?? 0)) + add, s.id);
    if (!go) return;
    const r = await this.#send("Raising the cap", () => raiseCap({ client, paths, project, sessionId: s.id, addUsd: add, note: note || undefined, ignoreDaily: go.ignoreDaily }));
    await this.#finished(`The session's cap is now $${r.capUsd.toFixed(2)}.`);
  }

  async #stop(): Promise<void> {
    const sessionId = this.#shown!.id;
    if (!(await this.#confirm("Stop the whole team now? What it saved so far is kept, and you can continue the session later. Work in progress may be lost.", "Yes, stop it"))) return;
    await this.#send("Stopping the team", () => stopSession(this.#o.client, sessionId));
    await this.#reload();
    this.#levels.length = 1;
    if (this.#shown && isActive(this.#shown)) this.#notice = { kind: "ok", text: "The team was told to stop. That can take a moment." };
  }

  async #openBrief(): Promise<void> {
    this.#working("Putting the brief together");
    this.#openText("Brief", await this.#loadBrief());
  }

  #openLog(): void {
    void this.#loadSteps();
    const zone = this.#project!.config.schedule.timezone;
    const url = sessionUrl(this.#shown!.id);
    this.#openPage("Full log", (columns) => [...logLines(this.#activity.log, zone, columns), "", ...wrap(`In the browser: ${url}`, columns - 2).map((l) => ` ${l}`)], true);
  }

  // -------------------------------------------------------------------------
  // Results

  async #experiments(name: string): Promise<void> {
    this.#working("Loading the experiments");
    const { records, invalid } = await loadLedger(this.#memory(name));
    if (!records.length && !invalid.length) {
      this.#notice = { kind: "ok", text: "No experiments yet." };
      return;
    }
    const list: Entry[] = records.toReversed().map((r) => ({
      id: r.id,
      label: `${r.id}  ${r.outcome.verdict === "not_evaluated" ? r.status.replaceAll("_", " ") : r.outcome.verdict}`,
      hint: r.research_question,
      run: () => this.#output(r.id, ["results", name, r.id]),
    }));
    this.#enter("Experiments", () => [
      ...list,
      { id: "all", label: "All, with checks", hint: "Whether every record is complete and unchanged", gap: true, run: () => this.#output("Experiments", ["experiments", name, "--audit"]) },
    ]);
  }

  #briefs(): void {
    const { client, paths } = this.#o;
    const topics = listProjects(paths);
    const list: Entry[] = this.#sessions
      .filter((s) => s.topic && topics.includes(s.topic))
      .map((s) => ({
        id: s.id,
        ...this.#sessionItem(s),
        run: async () => {
          this.#working("Putting the brief together");
          this.#openText("Brief", (await writeBrief(client, paths, loadProject(paths, s.topic!), s)).markdown);
        },
      }));
    if (!list.length) throw new Error("there is no session yet");
    this.#enter("Briefs", () => list);
  }

  async #notes({ config }: LoadedProject): Promise<void> {
    this.#working("Loading the notes");
    const memory = this.#memory(config.name);
    const about = new Map(layoutFor(config).map((l) => [l.path, l.purpose]));
    const files = await memory.list("/");
    const list: Entry[] = files.map((f) => ({
      id: f.path,
      label: f.path.slice(1),
      hint: about.get(f.path) ?? (f.path.startsWith("/journal/") ? "Brief of one session" : f.path.startsWith("/experiments/") ? "Record of one experiment" : f.path.startsWith("/literature/") || f.path.startsWith("/notes/") ? "What a researcher found out" : ""),
      run: async () => {
        this.#working("Loading");
        const text = await memory.read(f.path);
        if (text === null) throw new Error(`${f.path} is gone`);
        if (f.path.endsWith(".md")) this.#openText(f.path.slice(1), text);
        else this.#openPage(f.path.slice(1), (columns) => text.split("\n").flatMap((l) => fold(clean(l), columns - 2)).map((l) => ` ${l}`));
      },
    }));
    if (!list.length) throw new Error("the team has no notes yet");
    this.#enter(PLACES.memory.label, () => list);
  }

  // -------------------------------------------------------------------------
  // Topics

  async #direction(project: LoadedProject): Promise<void> {
    const { name } = project.config;
    const now = /^## .*\n+([\s\S]*?)(?=\n## |$(?![\s\S]))/m.exec(readDirection(project.dir))?.[1]?.trim();
    const text = await this.#ask("What should the next sessions focus on?", { hint: now ? `Now: ${firstLine(now)}` : "Nothing is set, so the team follows its backlog." });
    if (!text) return;
    const direction = addDirection(project.dir, text);
    if (readState(this.#o.paths, name).memory_store_id) await this.#send("Saving", () => this.#memory(name).write(DIRECTION_PATH, direction));
    this.#notice = { kind: "ok", text: "Saved. It applies from the next session on, until you change it. For a session that is running now, send a message." };
  }

  async #switchTopic(): Promise<void> {
    const { paths } = this.#o;
    const names = listTopics(paths);
    if (!names.length) throw new Error("there is no topic yet; create one first");
    const active = activeTopic(paths);
    const items = names.map((n) => ({ label: n, hint: [n === active ? "current" : "", titleOf(paths, n)].filter(Boolean).join(": ") }));
    const choice = await this.#choose("Which topic should the team work on?", items, names.indexOf(active ?? ""));
    if (choice !== null && names[choice] !== active) await this.#switchTo(names[choice]!);
  }

  async #switchTo(name: string): Promise<void> {
    const { paths } = this.#o;
    const st = readState(paths, name);
    // Its schedule starts again, and that spends money.
    if (st.paused && st.deployment_id && st.schedule) {
      const question = `${name} has automatic sessions, which start again when you switch to it: up to $${st.schedule.session_usd.toFixed(2)} each.`;
      if (!(await this.#confirm(question, "Switch, and let them start"))) return;
    }
    const before = activeTopic(paths);
    await this.#send("Switching", () => this.#collect(["topic", "switch", name, "--yes"]));
    await this.#finished(`The topic is now ${name}.${before && before !== name ? ` ${before} is paused and keeps everything it learned.` : ""}`);
  }

  async #newTopic(): Promise<void> {
    const goal = await this.#ask("What do you want to find out?", { hint: "One or two sentences. The team works towards this." });
    if (!goal) return;
    const { name, title } = nameFor(this.#o.paths, goal);
    await this.#createTopic(name, ["topic", "new", name, "--title", title, "--goal", goal]);
  }

  async #createTopic(name: string, argv: string[]): Promise<void> {
    await this.#send("Creating the topic", () => this.#collect(argv));
    if (await this.#confirm(`${name} is created. Switch to it now?`, "Yes, switch", { harmless: true })) return this.#switchTo(name);
    this.#notice = { kind: "ok", text: `${name} is created. You can switch to it at any time.` };
  }

  async #ideas(): Promise<void> {
    const { paths } = this.#o;
    const none = `There are no ideas yet. "${PLACES.explore.label}" starts a session that searches for some.`;
    const known = listProjects(paths).includes(EXPLORATION_TOPIC) && readState(paths, EXPLORATION_TOPIC).memory_store_id;
    this.#working("Loading the ideas");
    const read = async (path: string) => (known ? this.#memory(EXPLORATION_TOPIC).read(path) : null);
    const [text, said] = await Promise.all([read(IDEAS_PATH), read(FEEDBACK_PATH)]);
    const { ideas, problems } = text === null ? { ideas: [], problems: [] } : parseIdeas(text);
    const mine = parseMarks(said);
    problems.push(...mine.problems);
    const unreadable = problems.length ? `Something here cannot be read: ${problems.join("; ")}.` : null;
    if (!ideas.length) {
      if (unreadable) throw new Error(unreadable);
      this.#notice = { kind: "ok", text: none };
      return;
    }
    const marks = new Map(mine.marks.map((m) => [m.id, m]));
    // Sorted once, so that a mark does not move the list under the cursor.
    const sorted = orderIdeas(ideas, [...marks.values()]);
    const sign = (id: string) => (marks.has(id) ? (marks.get(id)!.verdict === "more" ? "+ " : "- ") : marks.size ? "· " : "");
    const list = () => sorted.map((idea) => ({ id: idea.id, label: `${sign(idea.id)}${idea.score.toFixed(1)} ${idea.title}`, run: () => this.#idea(idea, marks) }));
    this.#enter("Ideas, with their score. Enter to say what you think of one", list, { detail: (id) => ideaDetail(ideas.find((i) => i.id === id)!, marks.get(id)) });
    if (unreadable) this.#notice = { kind: "error", text: unreadable };
  }

  async #idea(idea: Idea, marks: Map<string, IdeaMark>): Promise<void> {
    const verdicts = ["more", "no", null] as const;
    const choice = await this.#choose(`${idea.id}: ${idea.title}`, [
      { label: "More like this", hint: "The next exploring session looks for similar ones" },
      { label: "Not for me", hint: "It is dropped then, and similar ones are avoided" },
      ...(marks.has(idea.id) ? [{ label: "Remove my mark" }] : []),
      { label: "Make it a topic", hint: "Free, and starts no session" },
    ]);
    if (choice === null) return;
    if (choice === (marks.has(idea.id) ? 3 : 2)) return this.#createTopic(idea.slug, ["topic", "new", "--from", idea.id]);
    const verdict = verdicts[choice]!;
    const note = verdict && (await this.#ask(verdict === "more" ? "What do you like about it?" : "What is wrong with it?", { hint: "The team reads this. Leave it empty if there is nothing to add." }));
    if (verdict && note === null) return;
    const mark = await this.#send("Saving", () => markIdea(this.#memory(EXPLORATION_TOPIC), idea, verdict, note ?? undefined));
    if (mark) marks.set(idea.id, mark);
    else marks.delete(idea.id);
    this.#notice = { kind: "ok", text: mark ? `Saved: ${VERDICT_TEXT[mark.verdict]}. The next exploring session reads it first.` : "Your mark is removed." };
  }

  // -------------------------------------------------------------------------
  // Builds

  /** How far the team may go. Settings that cannot be read count as "do not go on". */
  #approval(name: string): ReturnType<typeof approvalOf> {
    try {
      return approvalOf(loadProject(this.#o.paths, name));
    } catch {
      return "needed";
    }
  }

  /** Whether the team planned something and stopped, so that the owner has to answer. */
  #planWaits(name: string): boolean {
    const last = this.#sessions.find((s) => s.topic === name);
    return isBuild(this.#o.paths, name) && last !== undefined && !isActive(last) && this.#approval(name) === "needed";
  }

  #buildsWaiting(): string | undefined {
    const waiting = listBuilds(this.#o.paths).filter((name) => this.#planWaits(name));
    return waiting.length ? `Waiting for your answer: ${waiting.join(", ")}` : undefined;
  }

  #buildState(name: string): string {
    const sessions = this.#sessions.filter((s) => s.topic === name);
    const last = sessions[0];
    if (!last) return "not started";
    const planning = this.#approval(name) === "needed";
    if (isActive(last)) return planning ? "planning now" : "being built now";
    return planning ? "waiting for your answer to the plan" : `last worked on ${when(last.createdAt, this.#project!.config.schedule.timezone)}`;
  }

  #builds(): void {
    const { paths } = this.#o;
    const newest = (name: string) => this.#sessions.find((s) => s.topic === name)?.createdAt ?? "~"; // one without a session is new
    const names = listBuilds(paths).sort((a, b) => newest(b).localeCompare(newest(a)));
    this.#enter(
      MENUS.builds,
      () => [
        entry("build new", "You describe it. Free, until the team starts.", () => this.#newBuild()),
        ...names.map((name, i) => ({ id: `build ${name}`, label: name, hint: this.#buildState(name), gap: i === 0, run: () => this.#build(name) })),
      ],
      { at: names.length ? `build ${names[0]}` : undefined, detail: (id) => (id === "build new" ? BUILD_HELP : this.#buildDetail(id.slice("build ".length))) },
    );
  }

  #buildFacts(name: string): string {
    const spent = this.#sessions.filter((s) => s.topic === name).reduce((sum, s) => sum + (s.listCostUsd ?? 0), 0);
    return `${name} · ${this.#buildState(name)}${spent ? ` · $${spent.toFixed(2)} spent in the last month` : ""}`;
  }

  #buildDetail(name: string): Detail {
    const { paths } = this.#o;
    let project: LoadedProject;
    try {
      project = loadProject(paths, name);
    } catch (e) {
      return { title: name, facts: "its settings have a problem", sections: [["Problem", (e as Error).message]] };
    }
    const { title, objective, build } = project.config;
    const files = filesDir(project.dir);
    return {
      title,
      facts: this.#buildFacts(name),
      sections: [
        ["You asked for", objective.trim()],
        ...(build!.must_have ? [["It must", build!.must_have.trim()] as const] : []),
        ...(build!.style ? [["You like", build!.style.trim()] as const] : []),
        ...(existsSync(files) ? [["Your files", files] as const] : []),
        ["The code", codePlace(project.config)],
      ],
    };
  }

  async #newBuild(): Promise<void> {
    const { paths } = this.#o;
    const floor = await this.#askFloor();
    if (!floor) return;
    const goal = await this.#askValid(
      floor.work === "software" ? "What should the team build?" : `What should the team on ${floor.name} do?`,
      "What it is, who it is for, what it must have, and sites or styles you like. Write as much as you want, or paste your whole prompt.",
      (v) => (v.length < 20 ? "please say a little more, in a sentence or two" : v.length > 20_000 ? "that is too long. Put the long version into a file, and attach it in a moment" : null),
      { long: true },
    );
    if (!goal) return;
    const files = await this.#askValid("Files for the team, such as a logo, texts or photos?", "Drag a folder into this window, or leave it empty. Nothing confidential: this team can open any website.", (v) => (v ? filesProblem(pathFromInput(v)) : null));
    if (files === null) return;
    const repository = await this.#askRepository();
    if (repository === null) return;
    const whole = { label: "From start to finish", hint: "The manager decides and delivers. Nobody asks you anything" };
    const first = this.#first(floorTeam(paths, floor));
    const ways = first !== "plan"
      ? [first === "ideas" || first === "looks" ? { label: `Show me four ${first} first`, hint: "The team draws four, then stops until you pick one" } : { label: "Show me three first screens", hint: "The team designs three, then stops until you pick one" }, whole]
      : [whole, { label: "Show me the plan first", hint: "The team plans, then stops until you say yes" }];
    const way = await this.#choose("How should the team work?", ways);
    if (way === null) return;
    const speaks = asksWhoSpeaks(paths, floor) ? await askSpeaks(this.#askingAccounts(), undefined) : undefined;
    if (speaks === null) return;
    const { name, title } = nameFor(paths, goal);
    const r = createBuild(paths, { name, title, goal, floor: floor.id, files: files ? pathFromInput(files) : undefined, repository: repository || undefined, askFirst: ways[way] !== whole, speaks });
    this.#levels.length = 1;
    this.#builds();
    const saved = `${name} is saved${r.files ? ` with ${r.files} attached file${r.files === 1 ? "" : "s"}` : ""}`;
    if (await this.#confirm(`${saved}. Start the team now? You choose the amount next.`, "Yes, start", { harmless: true })) return this.#startBuild(name);
    this.#notice = { kind: "ok", text: `${name} is saved. You can start the team at any time.` };
  }

  /** What a team shows before it builds. */
  #first(config: LoadedProject["config"]): First {
    return firstOf(config, this.#leftForMedia());
  }

  /** Which team gets the job. Not asked while there is only one that takes jobs. */
  async #askFloor(): Promise<Floor | null> {
    const floors = listFloors(this.#o.paths).filter((f) => f.work !== "research");
    if (!floors.length) throw new Error(`no floor takes such jobs. Add one under "${MENUS.settings} › ${MENUS.floors}"`);
    if (floors.length === 1) return floors[0]!;
    const team = (f: Floor) => ["Manager", ...Object.values(f.agents).map((a) => (a.count > 1 ? `${a.count} × ${a.name}` : a.name))].join(", ");
    const at = await this.#choose("Which floor should do it?", floors.map((f) => ({ label: f.name, hint: team(f) })));
    return at === null ? null : floors[at]!;
  }

  /** Where the code goes: empty for the shared results repository, else an address. Null if cancelled. */
  async #askRepository(): Promise<string | null> {
    const shared = /^results_repository:/m.test(readLab(this.#o.paths) ?? "");
    const choice = await this.#choose("Where should the code go?", [
      shared ? { label: "Into your results repository", hint: "In a folder of its own, with the date and the name" } : { label: "Only into the session's files", hint: "No results repository is connected" },
      { label: "Into a repository of its own", hint: "Better for work you hand over, such as a client's website" },
    ]);
    if (choice !== 1) return choice === null ? null : "";
    return this.#askValid("Its address on GitHub:", "Create it with a README first, and allow your EverLoop token to write to it. Looks like https://github.com/you/bakery-site", async (url) => {
      if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url)) return "that should look like https://github.com/you/bakery-site";
      this.#working("Checking the repository");
      const problem = (await checkResultsRepository(url, "main", process.env.EVERLOOP_GITHUB_TOKEN, "EVERLOOP_GITHUB_TOKEN")).find((f) => f.ok === false);
      this.#notice = null;
      return problem ? problem.message.replace(/^results repository: /, "") : null;
    });
  }

  /** The first session of a build. */
  async #startBuild(name: string): Promise<void> {
    const { client, paths } = this.#o;
    this.#mustBeFree(name);
    const project = requireTopic(name, paths);
    await this.#wake(name);
    const token = await this.#publishing(project);
    if (token === null) return;
    const planning = approvalOf(project) === "needed";
    const first = this.#first(project.config);
    const firstCost = { ideas: "How much may the ideas cost at most? You decide about building when you have picked one.", screens: "How much may the first screens cost at most? You decide about building when you have picked one.", looks: "How much may the looks cost at most? You decide about building when you have picked one.", plan: "How much may planning cost at most? You decide about building when you have the plan." }[first];
    const cap = await this.#askCap(project, planning ? firstCost : "How much may the whole job cost at most?", planning ? FIRST_USD[first] : undefined);
    if (cap === null) return;
    const mediaUsd = !planning ? await this.#askMedia(project, "usual") : first === "ideas" ? await this.#askMedia(project, "needed") : first === "looks" ? await this.#askMedia(project, FIRST_LOOKS_USD) : undefined;
    if (mediaUsd === null) return;
    const question = planning
      ? `Let the team ${{ ideas: `draw four ideas for ${name}`, screens: `design three first screens for ${name}`, looks: `draw four looks for ${name}`, plan: `plan ${name}` }[first]} for up to $${cap.toFixed(2)}${alsoAt(mediaUsd, null)}? It builds nothing before you ${first === "plan" ? "say yes to the plan" : "pick one"}.`
      : `Let the team make ${name} from start to finish, for up to $${cap.toFixed(2)}${alsoAt(mediaUsd, narratorOf(project.config))}?`;
    const go = await this.#confirmSpend(project, question, "Yes, start", cap);
    if (!go) return;
    await this.#send("Starting the session", () => startSession({ client, paths, project, ...token, capUsd: cap, mediaUsd, ignoreDaily: go.ignoreDaily, fetcher: this.#o.fetcher }));
    await this.#finished(`The manager has your job and is ${planning ? "planning it" : "in charge"}. It runs in Anthropic's cloud, so you can close this window at any time.`);
  }

  /** One build: its plan in full, and what can be done with it. */
  async #build(name: string): Promise<void> {
    const project = requireTopic(name, this.#o.paths);
    const sessions = () => this.#sessions.filter((s) => s.topic === name);
    let plan: string | null = null;
    if (readState(this.#o.paths, name).memory_store_id) {
      this.#working("Loading the build");
      plan = await this.#memory(name).read(PLAN_PATH);
      this.#notice = null;
    }
    const about = plan ? { title: project.config.title, facts: this.#buildFacts(name), body: plan.replace(/^#\s+.*\n+/, "") } : this.#buildDetail(name);
    const work = (): Entry[] => {
      const last = sessions()[0];
      if (last && isActive(last)) return [];
      const approved = approvalOf(project) !== "needed";
      if (!last) return [{ id: "start", label: "Start the team", about: approved ? "You choose the amount. The manager does the rest." : "You choose the amount. Nothing is built before your yes.", run: () => this.#startBuild(name) }];
      return [
        ...(plan && !approved ? [{ id: "approve", label: "Approve the plan, and build it", about: firstOf(project.config) !== "plan" ? "You pick one of its designs, and choose the amount." : "You choose the amount.", run: () => this.#answer(project, "approve") }] : []),
        ...(plan || approved ? [{ id: "change", label: approved ? "Ask for changes" : "Ask for changes to the plan", about: approved ? "The team changes what is built." : "The team changes it, and asks you again.", run: () => this.#answer(project, "change") }] : []),
        ...(approved || !plan ? [{ id: "more", label: approved ? "Go on" : "Go on planning", about: approved ? "With what is still open on the checklist." : "The session stopped before the plan was written.", run: () => this.#answer(project, "more") }] : []),
      ];
    };
    const entries = (): Entry[] => [
      ...work(),
      ...(plan ? [{ id: "read", label: "Read the plan", about: "On a page of its own.", run: () => this.#openText("Plan", plan!) }] : []),
      ...(sessions().length
        ? [
            { id: "files", label: "Open its pictures and files", about: "Copies them to this computer and opens the folder.", gap: true, run: () => this.#openFiles(project) },
            { id: "brief", label: "Read the brief", about: "What the last session did.", run: async () => {
              this.#working("Putting the brief together");
              this.#openText("Brief", (await writeBrief(this.#o.client, this.#o.paths, project, sessions()[0]!)).markdown);
            } },
            { id: "notes", label: "The team's notes", about: "Everything it wrote down.", run: () => this.#notes(project) },
          ]
        : []),
      ...(sessions().length && project.config.work === "software" ? [{ ...entry("preview", "Puts what is finished so far on Vercel and opens it. Anyone with the link can see it. Free, also while the team works.", () => this.#preview(project)), ...(forGames(project.config) && { label: PLAY }) }] : []),
      ...(asksWhoSpeaks(this.#o.paths, project.floor) ? [{ id: "speaks", label: "Who speaks", hint: project.config.build?.speaks ? speaksText(project.config.build.speaks) : "The team decides", about: "A narrator, or the clips themselves. Counts from the next time the team starts.", run: () => this.#changeSpeaks(project) }] : []),
      { id: "add", label: "Add files for the team", about: "Opens a folder. Used from the next session on.", run: () => this.#addFiles(project) },
    ];
    this.#enter(name, entries, { detail: () => about });
  }

  async #changeSpeaks(project: LoadedProject): Promise<void> {
    const { paths } = this.#o;
    const speaks = await askSpeaks(this.#askingAccounts(), project.config.build?.speaks);
    if (!speaks) return;
    changeSpeaks(paths, project, speaks);
    Object.assign(project, loadProject(paths, project.config.name)); // the menu is still about this one
    this.#notice = { kind: "ok", text: `Saved: ${speaksText(speaks)}.` };
  }

  async #answer(project: LoadedProject, kind: "approve" | "change" | "more"): Promise<void> {
    const { client, paths } = this.#o;
    const { name } = project.config;
    this.#mustBeFree(name);
    const approved = approvalOf(project) !== "needed";
    await this.#wake(name);
    const token = await this.#publishing(project);
    if (token === null) return;
    const picked = kind === "approve" ? await this.#pickDesign(project) : undefined;
    if (picked === null) return;
    const note =
      kind === "change"
        ? await this.#ask(approved ? "What should change?" : "What should change in the plan?", { hint: "Name everything at once. The team reads this as it is.", long: true })
        : await this.#ask(kind === "approve" ? "Anything to add, or answers to its questions?" : "Anything it should do first?", {
            hint: kind === "approve" ? "Such as: call it Pão Quente, and show the prices. Leave it empty to go with the plan and what it suggests." : "Leave it empty to let it go on where it stopped.",
            long: true,
          });
    if (note === null || (kind === "change" && !note)) return;
    const building = approved || kind === "approve";
    const usd = await this.#askCap(project, kind === "approve" ? "How much may building it cost at most?" : "How much may that cost at most?", kind === "approve" ? undefined : building ? 5 : 2);
    if (usd === null) return;
    const mediaUsd = building ? await this.#askMedia(project, kind === "approve" ? "usual" : 0) : undefined;
    if (mediaUsd === null) return;
    const also = alsoAt(mediaUsd, building ? narratorOf(project.config) : null);
    const question =
      kind === "approve"
        ? `Approve the plan and let the team build ${name}${picked ? ` from "${picked.name}"` : ""} for up to $${usd.toFixed(2)}${also}?`
        : `Let the team ${kind === "change" ? (approved ? "make these changes" : "change the plan") : approved ? "go on" : "go on planning"} for up to $${usd.toFixed(2)}${also}?`;
    const go = await this.#confirmSpend(project, question, kind === "approve" ? "Yes, build it" : "Yes, go on", usd);
    if (!go) return;
    await this.#send("Telling the team", () => answerBuild({ client, paths, project, kind, picked, note: note || undefined, usd, mediaUsd, ...token, ignoreDaily: go.ignoreDaily, fetcher: this.#o.fetcher }));
    await this.#finished(`The team is ${building ? "building" : "planning"}, for up to $${usd.toFixed(2)}. You can close this window at any time.`);
  }

  /** One of the designs that came with a plan. Undefined: there is nothing to choose. Null: cancelled. */
  async #pickDesign(project: LoadedProject): Promise<Picked | undefined | null> {
    this.#working("Looking for its designs");
    const designs = await designsToPick(this.#o.client, this.#sessions, project);
    this.#notice = null;
    if (!designs.length) return undefined;
    const at = await this.#choose("Which one should the team build? You see them under \"Open its pictures and files\".", designs.map((d) => ({ label: d.name, hint: d.pictures.join(", ") })));
    return at === null ? null : designs[at]!;
  }

  async #openFiles(project: LoadedProject): Promise<void> {
    const { client, paths } = this.#o;
    const { name } = project.config;
    this.#working("Copying the files");
    for (const s of this.#sessions.filter((x) => x.topic === name)) {
      if (!(await downloadOutputs(client, paths, name, s.id)).length) continue;
      const folder = join(projectStateDir(paths, name), "sessions", s.id, "outputs");
      this.#o.openPath(folder);
      this.#notice = { kind: "ok", text: `Opened ${folder}` };
      return;
    }
    this.#notice = { kind: "ok", text: "The team has not made any pictures or files yet." };
  }

  /** The website as it is in the repository now, on Vercel. */
  async #preview(project: LoadedProject): Promise<void> {
    const o = previewOptions(this.#o.paths, project);
    await this.#send("Sending it to Vercel", () => makePreview(o));
    this.#working("Vercel is building it. That takes a minute or two");
    const { state, url, problem, details, open } = await waitForPreview(o);
    if (state === "building") this.#notice = { kind: "ok", text: "Vercel is still building it. Choose it again in a few minutes." };
    else if (!url) throw new Error(`Vercel could not build it: ${problem}${details ? `. The whole log: ${details}` : ""}`);
    else {
      this.#notice = null;
      if (open === false) {
        const choice = await this.#choose("So far, only the Vercel account of your key can open this preview.", [{ label: "Open it" }, { label: "Let anyone with the link open it" }]);
        if (choice === null) return;
        if (choice === 1) await this.#send("Opening it to anyone with the link", () => openToAnyone(o));
      }
      this.#o.openPath(url);
      this.#notice = { kind: "ok", text: `Opened ${url}` };
    }
  }

  #addFiles(project: LoadedProject): void {
    const folder = filesDir(project.dir);
    mkdirSync(folder, { recursive: true });
    this.#o.openPath(folder);
    this.#notice = { kind: "ok", text: `Put them into ${folder}. The team gets them in a new session. Nothing confidential: this team can open any website.` };
  }

  /** Several teams can work at once, but not two on the same thing: they would write the same notes. */
  #mustBeFree(topic: string): void {
    if (this.#atWork().some((s) => s.topic === topic)) throw new Error(`the team is working on ${topic} already. Wrap that up or stop it first; you can continue it later`);
  }

  // -------------------------------------------------------------------------
  // The owner's rules for each role

  #rules(): void {
    this.#enter(
      PLACES.rules.label,
      () =>
        ROLES.map((role) => {
          const count = listRules(this.#o.paths, role).length;
          return { id: role, label: capitalized(role), hint: count ? `${count} rule${count === 1 ? "" : "s"} of yours` : "No rules of yours yet", run: () => this.#roleRules(role) };
        }),
      { detail: (role) => this.#rulesDetail(role as Role) },
    );
  }

  #rulesDetail(role: Role): Detail {
    const body = readRules(this.#o.paths, role) || `You have not set any. What you add here, ${ROLE_PLURAL[role]} must follow in every session, on top of the instructions they already have.`;
    return { title: `Your rules for ${ROLE_PLURAL[role]}`, facts: ROLE_JOBS[role], body };
  }

  #roleRules(role: Role): void {
    const { paths } = this.#o;
    const saved = "Every team gets it before its next session";
    this.#enter(
      capitalized(role),
      () => [
        { id: "add", label: "Add a rule", about: "In your own words.", run: async () => {
          const rule = await this.#ask(`What must ${ROLE_PLURAL[role]} always, or never, do?`, { hint: "One rule at a time, such as: use this database for anything that stores data." });
          if (!rule) return;
          addRule(paths, role, rule);
          this.#notice = { kind: "ok", text: `Added. ${saved}.` };
        } },
        ...(listRules(paths, role).length
          ? [{ id: "remove", label: "Remove a rule", about: "Pick it from the list.", run: async () => {
              const rules = listRules(paths, role);
              const picked = await this.#choose("Which rule should go?", rules.map((label) => ({ label })));
              if (picked === null) return;
              this.#notice = { kind: "ok", text: `Removed: ${removeRule(paths, role, picked)}` };
            } }]
          : []),
        { id: "open", label: "Edit the file", about: "Opens it in your editor, for longer changes.", run: () => {
          const file = ensureRules(paths, role);
          this.#o.openPath(file);
          this.#notice = { kind: "ok", text: `Opened ${file}. ${saved}.` };
        } },
      ],
      { detail: () => this.#rulesDetail(role) },
    );
  }

  // -------------------------------------------------------------------------
  // Money and setup

  async #scheduleOn(name: string): Promise<void> {
    const project = requireTopic(name, this.#o.paths);
    const { schedule } = project.config;
    if (!schedule.enabled) {
      throw new Error(`automatic sessions are switched off in building/topics/${name}/everloop.yaml. Look at "${PLACES.schedule.label}" first. To allow them, set enabled to true under schedule in that file`);
    }
    const plan = planSchedule(this.#o.paths, project, resultsToken(project));
    if (plan.errors.length) throw new Error(plan.errors.join("\n"));
    const question = `Let sessions start by themselves ("${schedule.cron}", ${schedule.timezone})? They can spend up to $${plan.exposure.monthlyUsd.toFixed(2)} a month, until you pause the topic.`;
    if (!(await this.#confirm(question, "Yes, turn them on"))) return;
    await this.#output("Automatic sessions", ["schedule", name, "--apply", "--yes"], { changes: "Turning on automatic sessions" });
  }

  async #pause(name: string, paused: boolean): Promise<void> {
    const st = readState(this.#o.paths, name);
    if (!paused && st.deployment_id && st.schedule) {
      if (!(await this.#confirm(`Resuming ${name} also starts its automatic sessions again: up to $${st.schedule.session_usd.toFixed(2)} each.`, "Resume, and let them start"))) return;
    }
    await this.#send(paused ? "Pausing" : "Resuming", () => this.#collect([paused ? "pause" : "resume", name]));
    await this.#finished(paused ? `${name} is paused: no new sessions until you resume it. A session that is running goes on.` : `${name} can start sessions again.`);
  }

  async #accountTeams(): Promise<void> {
    const { client, paths } = this.#o;
    const title = PLACES.agents.label;
    this.#working("Loading");
    const teams = await accountTeams(client, paths, this.#sessions);
    const [left, others] = [teams.leftOver, teams.elsewhere].map((t) => countAgents(removable(t))) as [number, number];
    this.#notice = null;
    if (!left && !others) return this.#output(title, ["agents"]);
    const choice = await this.#choose(`${title}. Agents cost nothing while they rest.`, [
      { label: "Show all of them" },
      ...(left ? [{ label: `Remove ${agentsText(left)} left over`, hint: "Copies of your team from before" }] : []),
      ...(others ? [{ label: `Remove ${agentsText(others)} from somewhere else`, hint: "Made on another computer or website, or in a building that is gone" }] : []),
    ]);
    if (choice === null) return;
    if (choice === 0) return this.#output(title, ["agents"]);
    const group = choice === 1 && left ? "leftOver" : "elsewhere";
    const n = group === "leftOver" ? left : others;
    const question =
      group === "leftOver"
        ? `Remove the ${agentsText(n)} left over? Your team, your jobs and their results stay. Anthropic cannot bring removed agents back.`
        : `Remove ${agentsText(n)} that this EverLoop does not know? If you use it on another computer or website with this account, they are its team, and it makes new ones with its next job. Anthropic cannot bring removed agents back.`;
    if (!(await this.#confirm(question, "Yes, remove them"))) return;
    const gone = await this.#send("Removing them", () => removeTeams(client, paths, group, this.#sessions));
    await this.#finished(`Removed ${agentsText(gone)}.`);
  }

  async #instructions(): Promise<void> {
    const name = this.#name();
    const c = this.#project!.config;
    const people = agentIds(c).map((id) => ({ id, label: displayName(c, id) }));
    const choice = await this.#choose("Whose instructions?", people);
    if (choice !== null) await this.#output(`Instructions: ${people[choice]!.label}`, ["prompt", name, people[choice]!.id], { markdown: true });
  }

  async #demo(): Promise<void> {
    const { name, harness, mode } = this.#topic!.config;
    if (!harness || mode !== "research") throw new Error("this topic has no experiments that run on this computer");
    const choice = await this.#choose("Run this topic's first experiment here? No agents and no cost.", [
      { label: "A quick try", hint: "Fewer frames, under a minute" },
      { label: "The whole experiment", hint: "About two minutes" },
    ]);
    if (choice !== null) await this.#outsideCommand(["demo", name, ...(choice === 0 ? ["--quick"] : [])]);
  }

  /** For a command that runs another program: leave the screen, show its normal output, and come back. */
  async #outsideCommand(argv: string[]): Promise<void> {
    await this.#refreshing;
    this.#outside = true;
    this.#o.terminal.close();
    try {
      await this.#o.command(argv);
      await this.#o.terminal.pause();
    } finally {
      this.#outside = false;
      this.#open();
    }
    this.#working("Loading");
    await this.#reload();
  }
}

const OFFLINE = "Could not reach Anthropic";

const BUILD_HELP: Detail = {
  title: "Have the team build something",
  facts: "A website, an app, a tool, a script: whatever can be written as code",
  sections: [
    ["1 You", "Describe the job, attach what you have, and choose what it may cost."],
    ["2 The manager", "Takes over. Plans the job and gives each piece of work to the right person."],
    ["3 The team", "Everybody on that floor does their part, and somebody else checks it before it counts."],
    ["4 The result", "The code, how to start it, pictures and a brief. Nothing is put online."],
    ["Your part", "None, until it is done. If you prefer, the team can show you the plan first."],
  ],
};

/** What each role does, for the owner. */
const ROLE_JOBS: Record<Role, string> = {
  manager: "Plans, gives out the work, decides and publishes",
  researcher: "Reads and finds out what a decision needs",
  designer: "Decides how a build looks, reads and feels",
  developer: "Writes and runs the code",
  tester: "Tries out what was built, and finds what is wrong",
};

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const isEnter = (key: Key) => key.name === "return" || key.name === "enter";
const isBack = (key: Key) => key.name === "escape" || key.name === "left";

/** Where the cursor of a list goes. Going past the end starts over. */
function move(cursor: number, count: number, key: Key): number {
  switch (key.name) {
    case "up":
      return (cursor - 1 + count) % count;
    case "down":
      return (cursor + 1) % count;
    case "home":
    case "pageup":
      return 0;
    case "end":
    case "pagedown":
      return count - 1;
    default:
      return cursor;
  }
}

/** A menu entry for a command, named as in PLACES. */
function entry(command: Command, about: string, run: () => Promise<void> | void): Entry {
  return { id: command, label: PLACES[command].label, about, run };
}

function ideaDetail(i: Idea, mark?: IdeaMark): Detail {
  return {
    title: i.title,
    facts: `${i.id} · ${i.score} of 10 · about ${i.estimated_sessions} sessions · ${i.needs_gpu ? "needs a GPU" : "no GPU needed"} · found ${i.proposed_at}`,
    sections: [
      ...(mark ? [["You said", markText(mark)] as const] : []),
      ...(i.builds_on ? [["Builds on", i.builds_on] as const] : []),
      ["Goal", i.objective],
      ["Question", i.research_question],
      ["Why", i.why],
      ["First test", i.first_experiment],
      ["Risks", i.risks],
      ...(i.sources.length ? [["Sources", i.sources.map((s) => `${s.title}: ${s.url}`).join("\n")] as const] : []),
    ],
  };
}

function usdText(usd: number): string {
  return `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
}

const agentsText = (n: number): string => `${n} agent${n === 1 ? "" : "s"}`;

function titleOf(paths: Paths, topic: string): string {
  try {
    return loadProject(paths, topic).config.title;
  } catch {
    return "its settings have a problem";
  }
}

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const item of items) list.push(item);
  return list;
}

function from(since: string | undefined): { "created_at[gte]"?: string } {
  return since ? { "created_at[gte]": since } : {};
}

/** The "In short" part of a brief, or its opening lines. */
export function inShort(brief: string): string | null {
  const section = /^## In short\n+([\s\S]*?)(?=\n## )/m.exec(`${brief}\n## `)?.[1]?.trim();
  return section || null;
}
