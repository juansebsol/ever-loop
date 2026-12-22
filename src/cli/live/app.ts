import type Anthropic from "@anthropic-ai/sdk";
import { describeApiError, sessionUrl } from "../../anthropic/client.ts";
import { staleResources } from "../../anthropic/provision.ts";
import { continueSession, downloadOutputs, isActive, messageSession, raiseCap, scheduleReservation, startSession, stopSession, wrapUpRunning, WRAP_UP_USD } from "../../anthropic/sessions.ts";
import { CONTINUE_WITHIN_DAYS, listLabSessions, readExternalSpend, summarizeSpend, type SessionSpend } from "../../budget/ledger.ts";
import { listProjects, loadProject, type LoadedProject } from "../../config/load.ts";
import { loadLedger } from "../../experiments/ledger.ts";
import { RemoteMemoryBackend } from "../../memory/backend.ts";
import { DIRECTION_PATH } from "../../memory/layout.ts";
import type { Paths } from "../../paths.ts";
import { readState } from "../../state.ts";
import { activeTopic, addDirection, EXPLORATION_TOPIC, readDirection } from "../../topics.ts";
import { err, out, typed } from "../ui.ts";
import { requireTopic, resultsToken, writeBrief } from "../commands.ts";
import { Activity, SESSION_EVENTS, THREAD_EVENTS } from "./activity.ts";
import type { Key, Terminal } from "./terminal.ts";
import { clean, firstLine, markdown, wrap } from "./text.ts";
import { logLines, pageRoom, renderHome, renderPage, type AgentRow, type HomeView, type MenuItem, type Notice, type PromptView } from "./view.ts";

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

type Prompt = PromptView & { answer(value: string | null): void };

export interface LiveOptions {
  client: Anthropic;
  paths: Paths;
  terminal: Terminal;
  /** Run any other command, with its normal output. */
  command(argv: string[]): Promise<number>;
}

/** Split what was typed into arguments, keeping quoted text together. */
export function splitCommand(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

export function parseUsd(text: string): number | null {
  const n = Number(text.trim().replace(/^\$/, "").replace(",", "."));
  return text.trim() && Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export class LiveScreen {
  readonly #o: LiveOptions;
  #project: LoadedProject | null = null;
  #attention: string | null = null;
  /** What provisioning would do for the team now. */
  #teamNeeds: "setup" | "update" | null = null;
  #sessions: SessionSpend[] = [];
  #shown: SessionSpend | null = null;
  #threads: Thread[] = [];
  #activity = new Activity();
  /** Per team member: where its list of steps continues, and when it was read up to there. */
  #steps = new Map<string, { page: string | null; readAt: string }>();
  #loadingSteps = false;
  #brief: { key: string; markdown: string } | null = null;

  #page: Page | null = null;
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

  /** Topic, spending and which session to show: the running one of any topic, else the topic's latest. */
  async #loadOverview(): Promise<void> {
    const { client, paths } = this.#o;
    const name = activeTopic(paths) ?? listProjects(paths).find((t) => t !== EXPLORATION_TOPIC);
    if (!name) {
      this.#attention = "There is no topic yet. Press t to create one.";
      this.#budgetAt = Date.now();
      return;
    }
    this.#project ??= loadProject(paths, name);
    this.#sessions = await listLabSessions(client, paths);
    const running = this.#sessions.find((s) => isActive(s) && s.topic && listProjects(paths).includes(s.topic));
    this.#project = loadProject(paths, running?.topic ?? name);
    const topic = this.#project.config.name;
    const next = running ?? this.#sessions.find((s) => s.topic === topic) ?? null;
    if (next?.id !== this.#shown?.id) {
      this.#activity = new Activity();
      this.#threads = [];
      this.#steps = new Map();
      this.#sessionAt = 0;
    } else if (next && next.status !== this.#shown?.status) this.#sessionAt = 0;
    this.#shown = next;

    const st = readState(paths, topic);
    const stale = st.agent_id && !running ? staleResources(paths, this.#project) : [];
    this.#teamNeeds = !st.agent_id ? "setup" : stale.length ? "update" : null;
    const problems = this.#project.findings.filter((f) => f.severity === "error");
    this.#attention = problems.length
      ? `${this.#project.file} has problems: ${problems.map((f) => f.message).join("; ")}`
      : !st.agent_id
        ? "This topic's team is not set up in your Anthropic account yet. Press p to do that; it is free."
        : stale.length
          ? "Instructions or settings changed since the team was last updated. Press p to update it; it is free."
          : st.paused
            ? "This topic is paused, so it starts no sessions. To change that: press : and type resume"
            : null;
    this.#budgetAt = Date.now();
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
      if (wasRunning && this.#project) {
        // Beside the refreshes: this can take a while and nothing waits for it.
        void downloadOutputs(client, this.#o.paths, this.#project.config.name, shown.id).catch(() => {});
        this.#budgetAt = 0;
        this.#notice = { kind: "ok", text: `The session is over: ${this.#ending()}. Press b for its brief.` };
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
    if (this.#brief?.key !== key) this.#brief = { key, markdown: (await writeBrief(this.#o.client, this.#o.paths, this.#project!, s)).markdown };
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
    const rows = this.#threads
      .toSorted((a, b) => a.created_at.localeCompare(b.created_at))
      .map((t) => ({ thread: t, name: t.parent_thread_id ? this.#activity.name(t.id, agentName(t)) : "Manager", working: t.status !== "idle" && t.status !== "terminated" }));
    const others = rows.filter((r) => r.working && r.name !== "Manager").map((r) => r.name);
    return rows.map(({ thread, name, working }) => {
      const last = this.#activity.doing(name);
      const waiting = running && !working && name === "Manager";
      return {
        name,
        state: working ? "working" : waiting ? "waiting" : !running && this.#activity.stopReason === "budget_reached" ? "stopped" : "done",
        seconds: thread.usage?.active_seconds ?? null,
        costUsd: thread.usage?.list_cost ? Number(thread.usage.list_cost.amount) / 100 : null,
        doing: waiting ? `for ${others.join(" and ") || "the next step"}` : last ? (last.step ? clean(last.text).replace(/\s+/g, " ") : firstLine(last.text)) : "",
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
    this.#o.terminal.draw(renderHome(this.#home(), this.#prompt, this.#notice, size));
  }

  #home(): HomeView {
    const c = this.#project?.config;
    const s = this.#shown;
    const loaded = s !== null && this.#threads.length > 0;
    const running = s !== null && isActive(s);
    const spend = c ? summarizeSpend(this.#sessions, readExternalSpend(this.#o.paths, c.name), c.schedule.timezone) : null;
    return {
      topic: c?.name ?? "",
      title: c?.title ?? "",
      timeZone: c?.schedule.timezone ?? "UTC",
      targetMinutes: c?.limits.max_session_minutes ?? 0,
      session: loaded
        ? {
            running,
            startedAt: s.createdAt,
            workedMs: this.#activity.workedMs(Date.now()),
            costUsd: s.listCostUsd,
            capUsd: s.budgetUsd,
            ending: this.#ending(),
            agents: this.#agents(running),
            log: this.#activity.log,
            inShort: this.#brief ? inShort(this.#brief.markdown) : null,
          }
        : null,
      budget: c && spend && this.#budgetAt ? { todayUsd: spend.todayUsd, dailyUsd: c.budget.daily_usd, monthUsd: spend.monthUsd, monthlyUsd: c.budget.monthly_usd } : null,
      attention: this.#attention,
      loading: !this.#budgetAt || (s !== null && !loaded),
      menu: this.#menu().map(({ key, label }) => ({ key, label })),
    };
  }

  // -------------------------------------------------------------------------
  // Keys

  #menu(): Array<MenuItem & { run(): Promise<void> | void }> {
    const s = this.#shown;
    const running = s !== null && isActive(s);
    const set = Boolean(this.#project && readState(this.#o.paths, this.#project.config.name).agent_id);
    const recent = s !== null && s.status !== "terminated" && Date.now() - Date.parse(s.createdAt) < CONTINUE_WITHIN_DAYS * 86_400_000;
    return [
      ...(running
        ? [
            { key: "m", label: "message the team", run: () => this.#message() },
            { key: "w", label: "wrap up", run: () => this.#wrapUp() },
            { key: "+", label: "raise the cap", run: () => this.#raise() },
            { key: "x", label: "stop", run: () => this.#stop() },
          ]
        : [
            ...(set ? [{ key: "s", label: "start a session", run: () => this.#start() }] : []),
            ...(set && recent ? [{ key: "c", label: "continue the last one", run: () => this.#continue() }] : []),
            ...(this.#project && this.#teamNeeds ? [{ key: "p", label: this.#teamNeeds === "setup" ? "set up the team" : "update the team", run: () => this.#command(["provision", this.#project!.config.name]) }] : []),
          ]),
      ...(s ? [{ key: "b", label: "brief", run: () => this.#openBrief() }, { key: "l", label: "full log", run: () => this.#openLog() }] : []),
      ...(set ? [{ key: "e", label: "experiments", run: () => this.#openExperiments() }] : []),
      ...(this.#project ? [{ key: "d", label: "direction", run: () => this.#direction() }] : []),
      { key: "t", label: "topics", run: () => this.#topics() },
      { key: ":", label: "other commands", run: () => this.#other() },
      { key: "q", label: running ? "close (the session keeps running)" : "close", run: () => this.#quit() },
    ];
  }

  #key(text: string | undefined, key: Key): void {
    if (key.ctrl && key.name === "c") return this.#quit();
    if (this.#prompt) this.#promptKey(this.#prompt, text, key);
    else if (this.#page) this.#pageKey(this.#page, text, key);
    else {
      const item = this.#menu().find((m) => m.key === text);
      if (item?.key === "q") return this.#quit();
      if (item && !this.#busy) void this.#act(item.run);
    }
    this.#draw();
  }

  /** Run one menu action; whatever goes wrong is shown, never thrown. */
  async #act(run: () => Promise<void> | void): Promise<void> {
    this.#busy = true;
    this.#notice = null;
    try {
      await run();
    } catch (e) {
      this.#notice = { kind: "error", text: typed(describeApiError(e)) };
    } finally {
      this.#busy = false;
      if ((this.#notice as Notice | null)?.kind === "busy") this.#notice = null;
      this.#draw();
    }
  }

  #promptKey(p: Prompt, text: string | undefined, key: Key): void {
    const answer = (value: string | null) => {
      this.#prompt = null;
      p.answer(value);
    };
    if (key.name === "escape") return answer(null);
    if (p.kind === "confirm") {
      if (text === "y" || text === "Y") answer("y");
      else if (text === "n" || text === "N" || key.name === "return") answer(null);
      return;
    }
    if (p.kind === "choice") {
      const n = Number(text);
      if (Number.isInteger(n) && n >= 1 && n <= p.options.length) answer(String(n - 1));
      return;
    }
    const chars = [...p.value];
    const set = (next: string[], cursor: number) => {
      p.value = next.join("");
      p.cursor = Math.max(0, Math.min(next.length, cursor));
    };
    if (key.name === "paste-start") this.#pasting = true;
    else if (key.name === "paste-end") this.#pasting = false;
    else if (key.name === "return" || key.name === "enter") {
      if (this.#pasting) set(chars.toSpliced(p.cursor, 0, " "), p.cursor + 1);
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
      const typed = [...clean(text)];
      set(chars.toSpliced(p.cursor, 0, ...typed), p.cursor + typed.length);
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
    if (text === "q" || key.name === "escape") this.#page = null;
    else if (key.name === "up" || text === "k") to(p.offset - 1);
    else if (key.name === "down" || text === "j") to(p.offset + 1);
    else if (key.name === "pageup") to(p.offset - room);
    else if (key.name === "pagedown" || text === " ") to(p.offset + room);
    else if (key.name === "home" || text === "g") to(0);
    else if (key.name === "end" || text === "G") {
      to(last);
      p.follow = true;
    }
  }

  // -------------------------------------------------------------------------
  // Questions

  #ask(label: string, opts: { value?: string; hint?: string } = {}): Promise<string | null> {
    const value = opts.value ?? "";
    return new Promise((answer) => this.#show({ kind: "text", label, hint: opts.hint, value, cursor: [...value].length, answer }));
  }

  async #confirm(label: string): Promise<boolean> {
    return (await new Promise<string | null>((answer) => this.#show({ kind: "confirm", label, answer }))) === "y";
  }

  async #choose(label: string, options: string[]): Promise<number | null> {
    const n = await new Promise<string | null>((answer) => this.#show({ kind: "choice", label, options: options.slice(0, 9), answer }));
    return n === null ? null : Number(n);
  }

  #show(prompt: Prompt): void {
    this.#prompt = prompt;
    this.#draw();
  }

  /** Ask for an amount until it is within the limits, or null if cancelled. */
  async #askUsd(label: string, suggestion: number, max: number): Promise<number | null> {
    let hint: string | undefined;
    let value = String(suggestion);
    for (;;) {
      const text = await this.#ask(label, { value, hint });
      if (text === null) return null;
      const usd = parseUsd(text);
      if (usd !== null && usd >= 0.5 && usd <= max) return usd;
      hint = `Please enter an amount between $0.50 and $${max}.`;
      value = text;
    }
  }

  /** Last question before spending. Says so when it goes over today's limit. */
  async #confirmSpend(action: string, mayStillSpend: number): Promise<{ ignoreDaily: boolean } | null> {
    const { daily_usd } = this.#project!.config.budget;
    const { today, spent } = this.#left();
    const over = mayStillSpend > today + 1e-9;
    const question = over ? `${action} This goes over today's limit of $${daily_usd}: $${spent.toFixed(2)} is spent already. Go ahead anyway?` : `${action} Go ahead?`;
    return (await this.#confirm(question)) ? { ignoreDaily: over } : null;
  }

  #left(): { today: number; month: number; spent: number } {
    const c = this.#project!.config;
    const spend = summarizeSpend(this.#sessions, readExternalSpend(this.#o.paths, c.name), c.schedule.timezone);
    const reserved = scheduleReservation(this.#o.paths);
    return { today: c.budget.daily_usd - spend.todayUsd - reserved.todayUsd, month: c.budget.monthly_usd - spend.monthUsd - reserved.monthUsd, spent: spend.todayUsd };
  }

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

  async #finished(text: string): Promise<void> {
    await this.#reload();
    this.#notice = { kind: "ok", text };
  }

  // -------------------------------------------------------------------------
  // Actions

  async #start(): Promise<void> {
    const { client, paths } = this.#o;
    const project = requireTopic(this.#project!.config.name, paths);
    const c = project.config;
    if (staleResources(paths, project).length) {
      if (!(await this.#confirm("The team has to be updated with your latest settings and instructions first. That is free. Update it now?"))) return;
      await this.#command(["provision", c.name]);
      if (staleResources(paths, project).length) throw new Error("the team was not updated, so no session was started");
    }
    const token = resultsToken(project);
    if (c.results_repository && !token) {
      if (!(await this.#confirm(`${c.results_repository.token_env} is not set in .env, so the team cannot publish to the results repository. Start without publishing?`))) return;
    }
    const left = this.#left();
    const fits = Math.floor(Math.min(c.budget.session_usd, left.today, left.month) * 100) / 100;
    const cap = await this.#askUsd(`How much may this session spend at most? Left today: $${Math.max(0, left.today).toFixed(2)}`, fits >= 0.5 ? fits : c.budget.session_usd, c.budget.session_usd);
    if (cap === null) return;
    const note = await this.#ask("Anything it should focus on?", { hint: "Leave empty to follow the backlog and your direction." });
    if (note === null) return;
    const go = await this.#confirmSpend(`Start a session on ${c.name} that may spend up to $${cap.toFixed(2)}.`, cap);
    if (!go) return;
    await this.#send("Starting the session", () => startSession({ client, paths, project, note: note || undefined, resultsToken: token, capUsd: cap, ignoreDaily: go.ignoreDaily }));
    await this.#finished("Started. It runs in Anthropic's cloud, so you can close this window at any time.");
  }

  async #continue(): Promise<void> {
    const { client, paths } = this.#o;
    const project = this.#project!;
    const sessionId = this.#shown!.id;
    const max = project.config.budget.session_usd;
    const choice = await this.#choose("What should the last session do?", [
      `Finish up: review, write the brief and publish. Up to $${WRAP_UP_USD.toFixed(2)}`,
      "Go on with the research. You choose the amount",
    ]);
    if (choice === null) return;
    const wrapUp = choice === 0;
    const add = wrapUp ? WRAP_UP_USD : await this.#askUsd("How much more may it spend?", Math.min(10, max), max);
    if (add === null) return;
    const note = wrapUp ? "" : await this.#ask("What should it do with it?", { hint: "Leave empty to let it go on where it stopped." });
    if (note === null) return;
    const go = await this.#confirmSpend(`Continue the last session with up to $${add.toFixed(2)} more.`, add);
    if (!go) return;
    await this.#send("Continuing the session", () => continueSession({ client, paths, project, sessionId, addUsd: add, wrapUp, note: note || undefined, ignoreDaily: go.ignoreDaily }));
    await this.#finished(`The session is running again, with up to $${add.toFixed(2)} more.`);
  }

  async #message(): Promise<void> {
    const sessionId = this.#shown!.id;
    const text = await this.#ask("Your message to the manager:");
    if (!text) return;
    const how = await this.#choose("When should it be read?", ["At the manager's next step", "Now: interrupt the whole team first"]);
    if (how === null) return;
    await this.#send("Sending", () => messageSession(this.#o.client, sessionId, text, { now: how === 1 }));
    await this.#finished(how === 1 ? "Sent. The team was interrupted to read it." : "Sent. The manager reads it at its next step.");
  }

  async #wrapUp(): Promise<void> {
    const { client, paths } = this.#o;
    const sessionId = this.#shown!.id;
    const ok = await this.#confirm(`Ask the team to finish now: no new work, review what is there, write the brief and publish. It may spend up to $${WRAP_UP_USD.toFixed(2)} more, or less if the cap comes first. Go ahead?`);
    if (!ok) return;
    const r = await this.#send("Asking the team to finish", () => wrapUpRunning({ client, paths, sessionId }));
    await this.#finished(`The team was asked to finish. The session's cap is now $${r.capUsd.toFixed(2)}.`);
  }

  async #raise(): Promise<void> {
    const { client, paths } = this.#o;
    const project = this.#project!;
    const s = this.#shown!;
    const max = project.config.budget.session_usd;
    const add = await this.#askUsd(`Raise the cap of $${(s.budgetUsd ?? 0).toFixed(2)} by how much?`, Math.min(5, max), max);
    if (add === null) return;
    const note = await this.#ask("Tell the manager what it is for?", { hint: "Leave empty to only raise the cap. A message costs a little, because the manager has to read it." });
    if (note === null) return;
    const go = await this.#confirmSpend(`Let this session spend up to $${((s.budgetUsd ?? 0) + add).toFixed(2)} in total.`, Math.max(0, (s.budgetUsd ?? 0) - (s.listCostUsd ?? 0)) + add);
    if (!go) return;
    const r = await this.#send("Raising the cap", () => raiseCap({ client, paths, project, sessionId: s.id, addUsd: add, note: note || undefined, ignoreDaily: go.ignoreDaily }));
    await this.#finished(`The session's cap is now $${r.capUsd.toFixed(2)}.`);
  }

  async #stop(): Promise<void> {
    const sessionId = this.#shown!.id;
    if (!(await this.#confirm("Stop the whole team now? What it saved so far is kept, and you can continue the session later. Work in progress may be lost."))) return;
    await this.#send("Stopping the team", () => stopSession(this.#o.client, sessionId));
    this.#working("The team was told to stop. That can take a moment.");
    await this.#reload();
  }

  async #openBrief(): Promise<void> {
    this.#working("Putting the brief together");
    const text = await this.#loadBrief();
    this.#openPage("Brief", (columns) => markdown(text, Math.min(columns - 2, 100)).map((l) => ` ${l}`));
  }

  #openLog(): void {
    void this.#loadSteps();
    const zone = this.#project!.config.schedule.timezone;
    const url = sessionUrl(this.#shown!.id);
    this.#openPage("Full log", (columns) => [...logLines(this.#activity.log, zone, columns), "", ...wrap(`In the browser: ${url}`, columns - 2).map((l) => ` ${l}`)], true);
  }

  async #openExperiments(): Promise<void> {
    this.#working("Loading the experiments");
    const store = readState(this.#o.paths, this.#project!.config.name).memory_store_id!;
    const { records } = await loadLedger(new RemoteMemoryBackend(this.#o.client, store));
    const text = records
      .toReversed()
      .map((r) => {
        const result = r.outcome.verdict === "not_evaluated" ? r.status.replaceAll("_", " ") : r.outcome.verdict;
        return `**${r.id}: ${result}** (${r.created_at.slice(0, 10)})\n${r.research_question}\n${r.outcome.summary}`;
      })
      .join("\n\n");
    this.#openPage("Experiments", (columns) => markdown(text || "No experiments yet.", Math.min(columns - 2, 100)).map((l) => ` ${l}`));
  }

  #openPage(title: string, lines: (columns: number) => string[], follow = false): void {
    this.#page = { title, lines, offset: 0, follow };
  }

  async #direction(): Promise<void> {
    const { client, paths } = this.#o;
    const project = this.#project!;
    const now = /^## .*\n+([\s\S]*?)(?=\n## |$(?![\s\S]))/m.exec(readDirection(project.dir))?.[1]?.trim();
    const text = await this.#ask("What should the next sessions focus on?", { hint: now ? `Now: ${firstLine(now)}` : "Nothing is set, so the team follows its backlog." });
    if (!text) return;
    const direction = addDirection(project.dir, text);
    const store = readState(paths, project.config.name).memory_store_id;
    if (store) await this.#send("Saving", () => new RemoteMemoryBackend(client, store).write(DIRECTION_PATH, direction));
    this.#notice = { kind: "ok", text: "Saved. It applies from the next session on, until you change it. For a session that is running now, send a message." };
  }

  async #topics(): Promise<void> {
    const { paths } = this.#o;
    const names = listProjects(paths);
    const active = activeTopic(paths);
    const choice = await this.#choose("Which topic?", [...names.slice(0, 8).map((n) => `${n}${n === active ? " (current)" : ""}`), "Create a new topic"]);
    if (choice === null) return;
    const picked = names.slice(0, 8)[choice];
    if (picked === active) return;
    if (picked) return this.#command(["topic", "switch", picked]);
    const name = await this.#ask("A short name for it, such as battery-life:", { hint: "Lowercase letters, numbers and dashes." });
    if (!name) return;
    const goal = await this.#ask("What do you want to find out?", { hint: "One or two sentences. The team works towards this." });
    if (!goal) return;
    await this.#command(["topic", "new", name, "--goal", goal]);
    if (listProjects(paths).includes(name) && (await this.#confirm(`Switch to ${name} now?`))) await this.#command(["topic", "switch", name]);
  }

  async #other(): Promise<void> {
    const text = await this.#ask("Command:", { hint: "For example: status, costs, doctor, ideas. Type help for all of them." });
    if (text) await this.#command(splitCommand(text.replace(/^(npm run )?everloop( --)? /, "")));
  }

  /** Leave the screen, run a command with its normal output, and come back. */
  async #command(argv: string[]): Promise<void> {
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

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const item of items) list.push(item);
  return list;
}

function from(since: string | undefined): { "created_at[gte]"?: string } {
  return since ? { "created_at[gte]": since } : {};
}

function agentName(t: Thread): string | null {
  return "name" in t.agent ? t.agent.name : null;
}

/** The "In short" part of a brief, or its opening lines. */
export function inShort(brief: string): string | null {
  const section = /^## In short\n+([\s\S]*?)(?=\n## )/m.exec(`${brief}\n## `)?.[1]?.trim();
  return section || null;
}
