import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type Anthropic from "@anthropic-ai/sdk";
import { createClient, describeApiError, sessionUrl } from "../../src/anthropic/client.ts";
import { accountTeams, type AccountTeam } from "../../src/anthropic/leftovers.ts";
import { agentIdIn, MANAGER, mediaOffers, narratorOf, ROLES, runsPrograms, type Role } from "../../src/anthropic/resources.ts";
import { Seats } from "../../src/anthropic/seats.ts";
import { canContinue, downloadOutputs, isActive } from "../../src/anthropic/sessions.ts";
import { listLabSessions, sessionsOn, type SessionSpend } from "../../src/budget/ledger.ts";
import { buildingStatus, moneyLeft, type BuildingStatus, type FloorStatus } from "../../src/building.ts";
import { approvalOf, takenNames } from "../../src/builds.ts";
import { disconnect, hasEnded, isReady, readConnection, readPlan, saveKey, startSignIn, stepOf, type ColabOptions } from "../../src/colab/connection.ts";
import { COLAB_PERMISSION, colabPage } from "../../src/colab/google.ts";
import { GoogleError, offersOneClick, ownKey, type SigningIn } from "../../src/google.ts";
import { allowance, cardsOf, runningNow, SessionReader, tryOut, watchMachines, worthWatching } from "../../src/colab/machines.ts";
import { connectVoices, listVoices, mediaStep, readMedia, servicesOn, usualSpeaks, voicesOn } from "../../src/media/connection.ts";
import { asksWhoSpeaks, mediaPeople } from "../../src/media/people.ts";
import { kindOf as teamKind, mediaFor } from "../../src/people.ts";
import { firstOf } from "../../src/anthropic/site.ts";
import { hearVoice, mediaUse, readMediaUse, tryFile, tryMedia, worthReading } from "../../src/media/use.ts";
import { voiceKey, type Voice } from "../../src/media/voices.ts";
import { previewOptions, resultsToken, useClient, writeBrief } from "../../src/cli/commands.ts";
import { automaticState } from "../../src/anthropic/deployments.ts";
import { HERE } from "../world/places.ts";
import { Activity, agentName, SESSION_EVENTS, THREAD_EVENTS } from "../../src/cli/live/activity.ts";
import { inShort } from "../../src/cli/live/app.ts";
import { COMMANDS, parseArgv } from "../../src/cli/main.ts";
import { inMenu, MENUS, PLACES } from "../../src/cli/live/menu.ts";
import { clean, firstLine } from "../../src/cli/live/text.ts";
import { moneyLastsMs } from "../../src/cli/live/view.ts";
import { capture } from "../../src/cli/ui.ts";
import { floorIdOf, listProjects, listTopics, loadProject, type LoadedProject } from "../../src/config/load.ts";
import type { ProjectConfig } from "../../src/config/schema.ts";
import { makesVideos, writesScripts } from "../../src/desk/writer.ts";
import { allFloors, isNew, type Floor, type Former } from "../../src/floors.ts";
import { RemoteMemoryBackend } from "../../src/memory/backend.ts";
import { PLAN_PATH } from "../../src/memory/layout.ts";
import { isBuild, projectStateDir, type Paths } from "../../src/paths.ts";
import { makePreview, openToAnyone, readPreview } from "../../src/previews.ts";
import { handsIn, hasChannel, readSettings } from "../../src/posts/channel.ts";
import { ACCOUNTS, forgetKey, hasAccount, howConnected, signIn, useKey, type Account, type AccountOptions, type SignInOptions } from "../../src/accounts.ts";
import { numbersGiven, takeNumbers } from "../../src/posts/numbers.ts";
import { readState } from "../../src/state.ts";
import { floorTeam } from "../../src/teams.ts";
import { activeTopic, EXPLORATION_TOPIC } from "../../src/topics.ts";
import { Phone } from "./phone/phone.ts";
import { Voices } from "./phone/voices.ts";
import { Backups } from "./backup.ts";
import { scriptsOn, toRead } from "./desk.ts";
import { Inbox } from "./inbox.ts";
import { Posts } from "./posts.ts";
import { Results } from "./results.ts";
import { Screens } from "./screens.ts";
import type { AccountRow, AccountTeamsInfo, AgentInfo, BuildingInfo, FeedItem, FloorInfo, GpuInfo, Kind, MediaInfo, NarratorInfo, Money, NewWork, OfficeState, Person, PreviewInfo, Ready, SessionInfo, SessionRow, Story, TeamRow } from "./types.ts";

/**
 * What the teams are doing, for the browser. It reads the same things at the
 * same pace as the live screen of the CLI, and only while a browser asks for
 * them: the session on the floor that is looked at in full, all others only by
 * what they cost.
 */

const SESSION_EVERY_MS = 3_000;
const OVERVIEW_EVERY_MS = 30_000;
/** How often the GPU machines of the teams are looked after. */
const MACHINES_EVERY_MS = 60_000;
/** How long an answer waits for a session that is read for the first time. */
const PATIENCE_MS = 1_500;
/** How long the phone waits for the plan of a team. */
const ABOUT_MS = 2_500;
/** Sessions kept in memory. Each can hold a hundred megabytes of pictures. */
const MAX_RECORDINGS = 5;

type Thread = Anthropic.Beta.Sessions.BetaManagedAgentsSessionThread;

export interface OfficeOptions {
  client: Anthropic;
  paths: Paths;
  /** Run a command of the CLI. Default: the real one. Throws when it fails. */
  command?(argv: string[]): Promise<void>;
  /** Show a folder or file on this computer. */
  openPath(path: string): void;
  /** For tests: what answers for Google, ElevenLabs, the accounts and the place the free voices come from. */
  fetcher?: typeof fetch;
  /** For tests: a client for another key or sign-in, and what signs in. */
  connect?(): Anthropic;
  /** For tests: whether there is a key or a sign-in for Anthropic. */
  works?: boolean;
  signIn?: SignInOptions["command"];
}

const isRole = (id: string): id is Role => (ROLES as readonly string[]).includes(id);

/** What somebody is on their floor today, or by their id alone when they are no longer there. */
function kindOf(team: { agents: Floor["agents"] } | null, id: string): Kind {
  const a = team && Object.hasOwn(team.agents, id) ? team.agents[id] : undefined;
  if (a) return { agent: id, role: a.like ?? null, color: a.like ? null : (a.color ?? "slate") };
  return { agent: id, role: isRole(id) ? id : null, color: isRole(id) ? null : "slate" };
}

/** One session, with everything read of it so far. */
class Recording {
  spend: SessionSpend;
  readonly #config: ProjectConfig | null;
  readonly activity: Activity;
  threads: Thread[] = [];
  readonly feed: FeedItem[] = [];
  readonly screens = new Screens();
  readonly #known = new Set<string>();
  /** Per team member: where its list of steps continues, and when it was read up to there. */
  readonly #steps = new Map<string, { page: string | null; readAt: string }>();
  #loading: Promise<void> | null = null;
  #loadingSteps: Promise<boolean> | null = null;
  loadedAt = 0;
  /** Everything was read, with all steps. */
  complete = false;

  constructor(spend: SessionSpend, config: ProjectConfig | null) {
    this.spend = spend;
    this.#config = config;
    this.activity = new Activity(new Seats(spend.topic, config));
  }

  /** Several can ask at once. */
  load(client: Anthropic): Promise<void> {
    this.#loading ??= this.#load(client).finally(() => (this.#loading = null));
    return this.#loading;
  }

  async #load(client: Anthropic): Promise<void> {
    const { id } = this.spend;
    const since = this.activity.since();
    const [session, threads, events] = await Promise.all([
      client.beta.sessions.retrieve(id),
      Array.fromAsync(client.beta.sessions.threads.list(id)),
      Array.fromAsync(client.beta.sessions.events.list(id, { types: SESSION_EVENTS, ...(since ? { "created_at[gte]": since } : {}) })),
    ]);
    this.activity.add(events);
    this.threads = threads.toSorted((a, b) => a.created_at.localeCompare(b.created_at));
    this.spend = {
      ...this.spend,
      status: session.status,
      listCostUsd: session.usage?.list_cost ? Number(session.usage.list_cost.amount) / 100 : this.spend.listCostUsd,
      activeSeconds: session.usage?.active_seconds ?? this.spend.activeSeconds,
      budgetUsd: session.budget ? Number(session.budget.max_list_cost.amount) / 100 : null,
    };
    this.#collect();
    this.loadedAt = Date.now();
  }

  /**
   * The steps of everyone. Reading goes on from the last page, because these
   * lists are long. The manager's steps are in the session's own list too, but
   * without what came of them. False if something could not be loaded.
   */
  loadSteps(client: Anthropic): Promise<boolean> {
    this.#loadingSteps ??= Promise.all(
      this.threads
        .filter((t) => t.status !== "idle" || t.updated_at !== this.#steps.get(t.id)?.readAt)
        .map(async (t) => {
          const who = (at: string) => (t.parent_thread_id ? this.activity.name(t.id, agentName(t), at) : "Manager");
          who(t.created_at);
          let page = this.#steps.get(t.id)?.page ?? null;
          const limit = page ? 10 : 100;
          for (;;) {
            const r = await client.beta.sessions.threads.events.list(t.id, { session_id: this.spend.id, limit, ...(page ? { page } : {}) });
            if (t.parent_thread_id) this.activity.add(r.data.filter((e) => THREAD_EVENTS.has(e.type)), t.id);
            this.screens.add(r.data, t.id, who);
            if (!r.next_page) break;
            page = r.next_page;
          }
          this.#steps.set(t.id, { page, readAt: t.updated_at });
        }),
    ).then(() => (this.#collect(), true), () => false).finally(() => (this.#loadingSteps = null));
    return this.#loadingSteps;
  }

  /** Number what is new, in the order it became known. */
  #collect(): void {
    const headlines = new Map(this.activity.updates.map((u) => [u.id, u.headline]));
    for (const e of this.activity.log) {
      if (this.#known.has(e.id)) continue;
      this.#known.add(e.id);
      const headline = headlines.get(e.id);
      this.feed.push({
        seq: this.feed.length + 1,
        id: e.id,
        at: e.at,
        who: e.who,
        ...(e.to ? { to: e.to } : {}),
        text: e.step ? clean(e.text).replace(/\s+/g, " ") : clean(e.text),
        ...(e.step ? { step: true } : {}),
        ...(headline ? { headline } : {}),
      });
    }
  }

  get running(): boolean {
    return isActive(this.spend);
  }

  people(): Person[] {
    return this.activity.members(this.threads, this.running).map(({ agentName, ...m }) => ({
      ...m,
      ...kindOf(this.#config?.team ?? null, m.name === "Manager" ? MANAGER : agentIdIn(agentName ?? "", [this.spend.topic, this.#config?.floor], this.#config)),
    }));
  }

  get ending(): string {
    switch (this.activity.stopReason) {
      case "end_turn":
        return this.activity.cutOff === "owner" ? "stopped by you" : "finished on its own";
      case "budget_reached":
        return "cut off at its spending cap";
      case "terminated":
        return "ended by a platform error";
      default:
        return this.activity.stopReason ?? "stopped";
    }
  }
}

export class Office {
  /** Another one after the owner signed in again or entered another key. */
  client: Anthropic;
  readonly paths: Paths;
  phone: Phone;
  readonly voices: Voices;
  posts: Posts;
  inbox: Inbox;
  results: Results;
  readonly backups: Backups;
  readonly #o: OfficeOptions;
  sessions: SessionSpend[] = [];
  /** The floor that was closed or removed last, as it was before, so that the owner can take it back. */
  lastClosed: Floor | null = null;
  /** How the floor was that became something else last. */
  lastTurned: Former | null = null;
  /** The active research topic. */
  topic: LoadedProject | null = null;
  /** What was read of sessions, the one asked for last at the end. */
  readonly #recordings = new Map<string, Recording>();
  /** Builds that are on their way to Vercel. */
  readonly #uploading = new Map<string, Promise<void>>();
  /** The way to Google's sign-in page that is open, and what went wrong on it or after it. */
  #signingIn: SigningIn | null = null;
  #gpuProblem: string | null = null;
  /** Whether this website has a key for Colab for everybody. */
  readonly #oneClick: () => Promise<boolean>;
  #trying: Promise<unknown> | null = null;
  #tried: string | null = null;
  /** Anthropic's page for signing in is open in the owner's browser. */
  #atAnthropic: AbortController | null = null;
  readonly #machines = new SessionReader();
  #machinesAt = 0;
  /** When it was counted last what the teams made, and whether the owner tries it. */
  #countedAt = 0;
  #making = false;
  /** Why the last try did not work. Another key makes a new start. */
  makingProblem: string | null = null;
  #colabAt = 0;
  #building: { at: number; status: BuildingStatus; info: BuildingInfo } | null = null;
  #problem: string | null = null;
  #overviewAt = 0;
  #refreshing: Promise<void> | null = null;
  /** The whole building is being replaced. Everything else waits. */
  #replacing: Promise<unknown> | null = null;
  #commands: Promise<unknown> = Promise.resolve();

  constructor(options: OfficeOptions) {
    this.#o = options;
    this.client = options.client;
    this.paths = options.paths;
    this.phone = new Phone(this);
    this.voices = new Voices(options.paths, options.fetcher);
    this.posts = new Posts(this, options.fetcher);
    this.inbox = new Inbox(this);
    this.results = new Results(this);
    this.backups = new Backups(this, options.fetcher);
    this.#oneClick = offersOneClick({ fetcher: options.fetcher }, COLAB_PERMISSION);
  }

  // -------------------------------------------------------------------------
  // Reading

  /**
   * Everything the browser shows: the building, one floor, and one session on
   * it. `after` says which session it knows already and how far.
   */
  async state(q: { floor?: string | null; pick?: string | null; after: { session: string | null; seq: number; screens: number } }): Promise<OfficeState> {
    await this.#replacing?.catch(() => {});
    const refreshed = this.#refresh();
    if (!this.#overviewAt) await refreshed; // later, the numbers of a moment ago will do
    let problem = this.#problem;
    let building: BuildingStatus | null = null;
    try {
      building = this.#status().status;
    } catch (e) {
      problem = this.say((e as Error).message);
    }
    const open = building?.floors.filter((f) => !f.floor.closed) ?? [];
    const floor = open.find((f) => f.floor.id === q.floor) ?? this.#busiest(open);
    const spend = floor ? this.#sessionOn(floor, q.pick ?? null) : null;
    let shown: Recording | null = null;
    if (spend) {
      shown = this.#record(spend);
      const loading = this.#keepCurrent(shown);
      if (!shown.loadedAt) await Promise.race([loading, new Promise((r) => setTimeout(r, PATIENCE_MS))]);
      problem ??= this.#problem;
    }
    const ready = shown !== null && shown.loadedAt > 0 && shown.threads.length > 0;
    const same = ready && q.after.session === shown!.spend.id;
    const topic = this.topic?.config;
    const project = floor ? this.#projectOn(floor, spend) : null;
    return {
      timeZone: this.timeZone,
      gpu: isReady(this.paths),
      media: servicesOn(this.paths).length > 0,
      accounts: this.accountRows().flatMap((a) => (a.how ? [a.id] : [])),
      channel: this.#channel,
      building: building && this.#status().info,
      floor: floor?.floor.id ?? "",
      topic: topic ? { name: topic.name, title: topic.title, paused: Boolean(readState(this.paths, topic.name).paused), automatic: automaticState(this.paths, topic.name) } : null,
      session: ready ? this.#info(shown!) : null,
      loading: shown !== null && !shown.loadedAt,
      feed: ready ? shown!.feed.slice(same ? q.after.seq : 0) : [],
      screens: ready ? shown!.screens.items.slice(same ? q.after.screens : 0) : [],
      money: floor && this.#overviewAt ? this.#money(floor, project, spend && isActive(spend) ? spend.id : undefined) : null,
      attention: floor ? this.#attention(floor, project, Boolean(spend && isActive(spend))) : `There is no topic yet. Create one under "${MENUS.research}".`,
      canContinue: floor !== undefined && sessionsOn(this.paths, this.sessions, floor.floor.id).some((s) => this.mayContinue(s)),
      result: floor ? this.results.on(floor.projects) : null,
      publishes: Boolean(this.any?.config.results_repository),
      problem,
    };
  }

  get #channel(): OfficeState["channel"] {
    try {
      const { connected, unasked, numbers } = readSettings(this.paths);
      return { connected, unasked, numbers: numbers === true, waiting: this.posts.waiting };
    } catch {
      return { connected: false, unasked: false, numbers: false, waiting: 0 }; // its own page says what is wrong
    }
  }

  /** Something on this computer has changed, and nothing at Anthropic. */
  recount(): void {
    this.#building = null;
  }

  /** Load again at once, after something was changed. */
  async reload(): Promise<void> {
    await this.#refreshing;
    this.#overviewAt = 0;
    this.#building = null;
    for (const r of this.#recordings.values()) if (r.running) r.loadedAt = 0;
    await this.#refresh();
  }

  #refresh(): Promise<void> {
    if (this.#replacing) return Promise.resolve();
    this.#refreshing ??= (async () => {
      try {
        if (Date.now() - this.#overviewAt >= OVERVIEW_EVERY_MS) await this.#loadOverview();
        this.#problem = null;
      } catch (e) {
        this.#problem = `Could not reach Anthropic: ${describeApiError(e)}. Trying again.`;
      }
      // Not in a `finally` inside: with nothing to load that would run before the assignment above.
    })().finally(() => (this.#refreshing = null));
    return this.#refreshing;
  }

  async #loadOverview(): Promise<void> {
    const { paths } = this;
    const name = activeTopic(paths) ?? listTopics(paths).find((t) => t !== EXPLORATION_TOPIC);
    this.topic = name && !this.isBeside(name) ? loadProject(paths, name) : null;
    // Somebody who just started has no account yet. That is no problem to report.
    this.sessions = this.works ? await listLabSessions(this.client, paths) : [];
    this.#overviewAt = Date.now();
    this.#building = null;
    if (worthWatching(paths, this.sessions)) void this.#watchMachines();
    void this.#countMedia(MACHINES_EVERY_MS).catch(() => {}); // its own page says what is wrong
    void this.look();
    void this.results.look();
  }

  get works(): boolean {
    return this.#o.works ?? hasAccount(this.paths, "anthropic");
  }

  /** Every account there is, and how it is connected. Asks nobody. */
  accountRows(): AccountRow[] {
    const { paths } = this;
    const others = [
      ["ai-studio", servicesOn(paths).length > 0],
      ["elevenlabs", this.voices.connected || voicesOn(paths).includes("elevenlabs")],
      ["youtube", hasChannel(paths)],
      ["colab", isReady(paths) || hasEnded(paths)],
    ] as const;
    return [...ACCOUNTS.map((id) => ({ id, how: howConnected(paths, id) })), ...others.map(([id, on]) => ({ id, how: on ? "Connected" : null }))];
  }

  /** Look for what the teams handed in. */
  look(): Promise<void> {
    return this.inbox.look();
  }

  /** Read a session again when it is time to. */
  async #keepCurrent(r: Recording): Promise<void> {
    if (r.loadedAt && (!r.running || Date.now() - r.loadedAt < SESSION_EVERY_MS)) return;
    const wasRunning = r.loadedAt > 0 && r.running;
    try {
      await r.load(this.client);
    } catch (e) {
      this.#problem = `Could not reach Anthropic: ${describeApiError(e)}. Trying again.`;
      return;
    }
    this.sessions = this.sessions.map((s) => (s.id === r.spend.id ? r.spend : s));
    const steps = r.loadSteps(this.client);
    if (r.running) return;
    void steps.then((all) => {
      if (!all) r.loadedAt = 0; // else nothing would ask for them again
      r.complete = all;
    });
    if (wasRunning) {
      this.#overviewAt = 0;
      void downloadOutputs(this.client, this.paths, r.spend.topic!, r.spend.id).catch(() => {});
    }
  }

  // -------------------------------------------------------------------------
  // The owner's accounts

  get accounts(): AccountOptions {
    return { client: this.client, paths: this.paths, fetcher: this.#o.fetcher };
  }

  async useKey(of: Account, key: string): Promise<string> {
    const said = await useKey(this.accounts, of, key);
    if (of === "anthropic") this.#renew();
    return said;
  }

  forgetKey(of: Account): void {
    forgetKey(this.paths, of);
    if (of === "anthropic") this.#renew();
  }

  /** Anthropic's page opens in the browser by itself. Waits until the owner is through, at most five minutes. */
  async signInToAnthropic(): Promise<void> {
    this.#atAnthropic?.abort(); // the owner starts over
    const stop = (this.#atAnthropic = new AbortController());
    await signIn(this.paths, { command: this.#o.signIn, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(5 * 60_000)]) });
    this.#renew();
  }

  /** Put another building in the place of this one, and forget all that was known about it. */
  async startOver<T>(replace: () => Promise<T>): Promise<T> {
    if (this.#replacing) throw new Error("the building is being replaced already");
    // What runs beside would write into the new one.
    const quiet = Promise.allSettled([this.#refreshing, this.inbox.idle, this.#commands]);
    const { client } = this;
    const given = numbersGiven(this.paths);
    const replacing = quiet.then(replace);
    this.#replacing = replacing;
    try {
      const done = await replacing;
      // Numbers from YouTube in notes that nobody here knows about any more.
      const known = new Set(numbersGiven(this.paths).map((g) => g.store));
      for (const g of given) if (!known.has(g.store)) void takeNumbers(client, g.store).catch(() => {});
      return done;
    } finally {
      this.#cancelSignIn();
      this.posts.leave();
      this.phone = new Phone(this);
      this.posts = new Posts(this, this.#o.fetcher);
      this.inbox = new Inbox(this);
      this.#recordings.clear();
      this.sessions = [];
      this.topic = null;
      this.#building = null;
      this.#tried = null;
      this.#problem = null;
      this.#overviewAt = 0;
      this.#replacing = null;
      this.#renew();
    }
  }

  #renew(): void {
    this.client = (this.#o.connect ?? createClient)();
    useClient(this.client); // for the commands the office runs
    void this.reload();
  }

  // -------------------------------------------------------------------------
  // GPU time from the owner's Google plan

  get colab(): ColabOptions {
    return { client: this.client, paths: this.paths, fetcher: this.#o.fetcher };
  }

  get #watching() {
    return { ...this.colab, sessions: this.sessions, timeZone: this.timeZone, reader: this.#machines };
  }

  async #watchMachines(every = MACHINES_EVERY_MS): Promise<void> {
    if (Date.now() - this.#machinesAt < every) return;
    this.#machinesAt = Date.now();
    await watchMachines(this.#watching).then(() => (this.#gpuProblem = null), (e: unknown) => (this.#gpuProblem = describeApiError(e)));
  }

  /** While something has to change at Google, such as Colab being turned on, this notices it. */
  async gpu(): Promise<GpuInfo> {
    const { paths } = this;
    let g = readConnection(paths);
    const every = stepOf(g) === "colab" ? 3000 : stepOf(g) === "plan" && !g.cards.length ? 30_000 : Infinity;
    if (Date.now() - this.#colabAt >= every) {
      this.#colabAt = Date.now();
      try {
        g = await readPlan(this.colab);
        this.#gpuProblem = null;
      } catch (e) {
        this.#gpuProblem = e instanceof GoogleError && e.problem === "off" ? null : describeApiError(e);
        g = readConnection(paths); // the sign-in may have ended
      }
    }
    const step = stepOf(g);
    if (step === "ready") void this.#watchMachines(15_000); // somebody is looking
    const own = ownKey(g);
    const oneClick = step !== "ready" && (await this.#oneClick());
    return {
      step: step === "key" && oneClick ? "sign-in" : step,
      way: own || (!g.key && !oneClick) ? "manual" : "one-click",
      oneClick,
      ended: Boolean(g.ended),
      project: own?.project ?? null,
      colabPage: own && colabPage(own.project),
      signingIn: this.#signingIn !== null,
      problem: this.#gpuProblem,
      tier: g.tier ?? null,
      cards: cardsOf(g.cards),
      plan: g.plan ?? null,
      units: g.units ?? null,
      limit: g.limit ?? null,
      used: allowance(paths, this.timeZone).used,
      floors: allFloors(paths).filter((f) => !f.closed).map((f) => ({ id: f.id, name: f.name, on: g.floors.includes(f.id) })),
      running: runningNow(paths).map(({ session, ...m }) => ({ ...m, by: this.sessions.find((s) => s.id === session)?.topic ?? null })),
      trying: this.#trying !== null,
      tried: this.#tried,
    };
  }

  /** The address of Google's sign-in page. A page that was opened before does not count any more. */
  async signIn(): Promise<string> {
    this.#cancelSignIn();
    const way = (this.#signingIn = await startSignIn(this.colab));
    way.done
      .catch((e: unknown) => {
        if (this.#signingIn === way) this.#gpuProblem = describeApiError(e);
      })
      .finally(() => {
        if (this.#signingIn === way) this.#signingIn = null;
      });
    return way.url;
  }

  async tryGpu(): Promise<string> {
    if (this.#trying) throw new Error("Google is starting a machine already");
    this.#tried = null;
    const trying = tryOut(this.#watching);
    this.#trying = trying;
    try {
      const r = await trying;
      return (this.#tried = `It works: ${r.card} with ${r.memoryGb} GB, after ${r.seconds} seconds. The machine is stopped again.`);
    } finally {
      this.#trying = null;
    }
  }

  /** The owner connects Colab manually, with a key of their own. */
  takeColabKey(file: string): void {
    this.#cancelSignIn();
    saveKey(this.paths, file);
  }

  /** False if Google has to keep the sign-in. */
  async disconnectGoogle(): Promise<boolean> {
    this.#cancelSignIn();
    const gone = await disconnect(this.colab);
    this.#tried = null;
    return gone;
  }

  /** What becomes of the old way does not matter any more. */
  #cancelSignIn(): void {
    const way = this.#signingIn;
    this.#signingIn = null;
    this.#gpuProblem = null;
    way?.cancel();
  }

  // -------------------------------------------------------------------------
  // The service for clips, pictures and music

  async #countMedia(every: number): Promise<void> {
    if (Date.now() - this.#countedAt < every || !worthReading(this.paths, this.sessions)) return;
    this.#countedAt = Date.now();
    await readMediaUse({ client: this.client, paths: this.paths, sessions: this.sessions });
  }

  async media(): Promise<MediaInfo> {
    const { paths } = this;
    const c = readMedia(paths);
    await this.known().catch(() => {}); // the page is also for those who have no session yet
    await this.#countMedia(15_000).catch(() => {});
    const file = tryFile(paths);
    return {
      step: mediaStep(c),
      limit: c.google?.limit ?? null,
      use: mediaUse(paths, this.sessions, this.timeZone),
      people: mediaPeople(paths),
      voices: voicesOn(paths),
      trying: this.#making,
      tried: existsSync(file) ? statSync(file).mtime.toISOString() : null,
      problem: this.makingProblem,
    };
  }

  async tryMedia(): Promise<string> {
    if (this.#making) throw new Error("a picture is being made already");
    this.#making = true;
    this.makingProblem = null;
    try {
      await tryMedia({ ...this.colab, sessions: this.sessions, timeZone: this.timeZone });
      return "It works.";
    } catch (e) {
      this.makingProblem = describeApiError(e);
      throw e;
    } finally {
      this.#making = false;
    }
  }

  // Who speaks in videos

  async narrator(): Promise<NarratorInfo> {
    const { voices, problem } = await listVoices(this.colab);
    return { voices: voices.map(({ sample: _, ...v }) => v), problem, usual: usualSpeaks(this.paths), elevenlabs: voicesOn(this.paths).includes("elevenlabs"), keyForCalls: this.voices.connected };
  }

  /** Without a key: with the one for calls. */
  async connectNarrator(key?: string): Promise<void> {
    const known = key ?? this.voices.key;
    if (!known) throw new Error("paste the key from ElevenLabs first");
    await connectVoices(this.colab, known);
  }

  /** Somebody who clicks twice does not pay twice. */
  readonly #hearing = new Map<string, Promise<Buffer>>();

  async hear(voice: Pick<Voice, "service" | "id">): Promise<Buffer> {
    const id = voiceKey({ ...voice, name: "" });
    const now = this.#hearing.get(id) ?? hearVoice({ ...this.colab, sessions: this.sessions, timeZone: this.timeZone }, voice).finally(() => this.#hearing.delete(id));
    this.#hearing.set(id, now);
    return now;
  }

  // -------------------------------------------------------------------------
  // The building and its floors

  /** The numbers move as fast as the sessions are read, not with every question. */
  #status(): { status: BuildingStatus; info: BuildingInfo } {
    if (this.#building && Date.now() - this.#building.at < SESSION_EVERY_MS) return this.#building;
    const status = buildingStatus(this.paths, this.sessions);
    const floors = status.floors.map((f) => this.#floorInfo(f));
    // A connected channel without a team for it is for the owner's own videos. They must be found somewhere.
    if (this.#channel.connected && !floors.some((f) => f.videos && !f.closed)) for (const f of floors) f.videos = f.work !== "research";
    const info: BuildingInfo = {
      fresh: isNew(this.paths),
      works: this.works,
      floors,
      sessionUsd: status.limits.sessionUsd,
      todayUsd: status.todayUsd,
      dailyUsd: status.limits.dailyUsd,
      monthUsd: status.monthUsd,
      monthlyUsd: status.limits.monthlyUsd,
      runningUsd: status.runningUsd,
      scheduledTodayUsd: status.scheduled.todayUsd,
      scheduledMonthUsd: status.scheduled.monthUsd,
      leftTodayUsd: status.leftTodayUsd,
      leftMonthUsd: status.leftMonthUsd,
    };
    this.#building = { at: Date.now(), status, info };
    return this.#building;
  }

  #floorInfo({ floor, projects, used, atWork, spend }: FloorStatus): FloorInfo {
    const agents: AgentInfo[] = [
      { agent: MANAGER, role: MANAGER, color: null, ...floor.manager, name: "Manager", job: null, can: [], count: 1, skills: floor.manager.skills ?? [], media: null },
      ...Object.entries(floor.agents).map(([id, a]) => ({ ...kindOf(floor, id), name: a.name, job: a.job ?? null, can: a.can ?? [], count: a.count, model: a.model, effort: a.effort, skills: a.skills ?? [], media: floor.work !== "research" && runsPrograms(a) ? (mediaFor(a, floor.work) ?? {}) : null })),
    ];
    const research = floor.work === "research";
    // What was written before the floor became something else can still be read.
    const writes = !research && (writesScripts(floor.agents) || scriptsOn(this.paths, floor.id).length > 0);
    const hands = !research && handsIn(this.paths, floor.id);
    return {
      id: floor.id,
      name: floor.name,
      work: floor.work,
      closed: floor.closed ?? null,
      agents,
      houseRules: floor.house_rules ?? "",
      atWork: atWork.map((s) => ({ id: s.id, title: this.titleOf(s.topic!), costUsd: s.listCostUsd, capUsd: s.budgetUsd })),
      ...spend,
      sessionUsd: floor.budget.session_usd ?? null,
      waiting: projects.filter((name) => isBuild(this.paths, name) && this.planWaits(name)),
      handsIn: hands,
      writes,
      videos: hands || (!research && makesVideos(floor)),
      games: teamKind(floor) === "games",
      speaks: asksWhoSpeaks(this.paths, floor),
      toPick: projects.flatMap((name) => {
        const r = this.results.hintOf(name);
        return r?.pick && !r.early ? [r] : [];
      }),
      toRead: writes ? toRead(this.paths, floor.id) : [],
      results: projects.flatMap((name) => {
        const r = this.results.hintOf(name);
        return r && !r.seen ? [{ topic: name, home: r.home }] : [];
      }),
      used,
    };
  }

  titleOf(name: string): string {
    try {
      return loadProject(this.paths, name).config.title;
    } catch {
      return name; // its settings have a problem; what it costs can still be seen
    }
  }

  /** Where to look first: where someone is at work, else where someone worked last. */
  #busiest(open: FloorStatus[]): FloorStatus | undefined {
    const known = this.sessions.filter((s) => s.topic && open.some((f) => f.projects.includes(s.topic!)));
    const last = known.find(isActive) ?? known[0];
    return open.find((f) => last && f.projects.includes(last.topic!)) ?? open[0];
  }

  /** The one the owner picked, the one at work, or the last one. */
  #sessionOn({ floor, projects }: FloorStatus, pick: string | null): SessionSpend | null {
    const own = this.sessions.filter((s) => s.topic && projects.includes(s.topic));
    const mine = floor.work === "research" ? own.filter((s) => s.topic === this.topic?.config.name || this.isBeside(s.topic!)) : own;
    return own.find((s) => s.id === pick) ?? own.find(isActive) ?? mine[0] ?? null;
  }

  /** What a floor is about: what its session belongs to, or the research topic. */
  #projectOn({ floor }: FloorStatus, spend: SessionSpend | null): LoadedProject | null {
    if (floor.work === "research" && !(spend && isActive(spend)) && this.topic) return this.topic;
    try {
      return spend ? loadProject(this.paths, spend.topic!) : null;
    } catch {
      return null;
    }
  }

  #money({ floor }: FloorStatus, project: LoadedProject | null, except: string | undefined): Money {
    if (project) return this.moneyFor(project, except);
    const { status } = this.#status();
    return { todayUsd: status.todayUsd, dailyUsd: status.limits.dailyUsd, runningUsd: status.runningUsd, leftTodayUsd: status.leftTodayUsd, leftMonthUsd: status.leftMonthUsd, monthlyUsd: status.limits.monthlyUsd, sessionUsd: floor.budget.session_usd ?? status.limits.sessionUsd };
  }

  #attention({ floor }: FloorStatus, project: LoadedProject | null, running: boolean): string | null {
    if (running) return null;
    if (floor.work !== "research") return null;
    if (!project) return `There is no topic yet. Create one under "${MENUS.research}".`;
    const errors = project.findings.filter((f) => f.severity === "error");
    if (errors.length) return `${project.file} has problems: ${errors.map((f) => f.message).join("; ")}`;
    return readState(this.paths, project.config.name).paused ? `This topic is paused, so it starts no sessions. You can resume it under "${PLACES.resume.menu}".` : null;
  }

  // -------------------------------------------------------------------------
  // Sessions

  #record(spend: SessionSpend): Recording {
    let r = this.#recordings.get(spend.id);
    if (!r) {
      let config: ProjectConfig | null = null;
      try {
        config = loadProject(this.paths, spend.topic!).config;
      } catch {
        // Its settings have a problem; the session can still be watched.
      }
      r = new Recording(spend, config);
    } else if (spend.status !== r.spend.status) {
      r.spend = spend;
      r.loadedAt = 0;
    }
    this.#recordings.delete(spend.id);
    this.#recordings.set(spend.id, r);
    for (const oldest of [...this.#recordings.keys()].slice(0, -MAX_RECORDINGS)) this.#recordings.delete(oldest);
    return r;
  }

  #info(r: Recording): SessionInfo {
    const { spend } = r;
    const workedMs = r.activity.workedMs(Date.now());
    let project: LoadedProject | null = null;
    try {
      project = loadProject(this.paths, spend.topic!);
    } catch {
      // As above.
    }
    return {
      id: spend.id,
      topic: spend.topic!,
      title: project?.config.title ?? spend.topic!,
      mode: project?.config.mode ?? "research",
      running: r.running,
      createdAt: spend.createdAt,
      workedMs,
      costUsd: spend.listCostUsd,
      capUsd: spend.budgetUsd,
      lastsMs: r.running ? moneyLastsMs({ costUsd: spend.listCostUsd, capUsd: spend.budgetUsd, workedMs }) : null,
      ending: r.running ? "" : r.ending,
      url: sessionUrl(spend.id),
      people: r.people(),
    };
  }

  /** A session from its beginning, to watch it again. */
  async story(id: string): Promise<Story> {
    const r = await this.#whole(id);
    return { session: this.#info(r), feed: r.feed, screens: r.screens.items };
  }

  /** What was on the computers in a session. */
  async screens(id: string): Promise<Screens> {
    const known = this.#recordings.get(id);
    return (known?.loadedAt ? known : await this.#whole(id)).screens;
  }

  async #whole(id: string): Promise<Recording> {
    const spend = this.sessions.find((s) => s.id === id && s.topic);
    if (!spend) throw new Error("that session is not one of EverLoop's recent sessions");
    const r = this.#record(spend);
    if (r.complete && !r.running) return r;
    if (!r.loadedAt || r.running) await r.load(this.client);
    if (!(await r.loadSteps(this.client))) throw new Error("the session could not be loaded completely. Try again");
    r.complete = !r.running;
    return r;
  }

  // -------------------------------------------------------------------------
  // What the owner's phone asks for

  /** What was read of a session so far, without asking for more. */
  knownOf(id: string): readonly FeedItem[] {
    return this.#recordings.get(id)?.feed ?? [];
  }

  /** The sessions and their costs, also when the page has not asked for anything yet. */
  async known(): Promise<void> {
    if (!this.#overviewAt) await this.#refresh();
    if (this.#problem) throw new Error(this.#problem);
  }

  floorInfo(id: string): FloorInfo {
    const f = this.#status().info.floors.find((x) => x.id === id);
    if (!f) throw new Error("that floor is not there any more");
    return f;
  }

  floorOf(topic: string): string | null {
    return floorIdOf(this.paths, topic);
  }

  /** What a topic or build is for, and where it stands. The phone does not wait long for that. */
  async about(topic: string): Promise<{ objective: string; plan: string | null }> {
    let project: LoadedProject;
    try {
      project = loadProject(this.paths, topic);
    } catch {
      return { objective: "", plan: null };
    }
    const { objective, mode } = project.config;
    if (!readState(this.paths, topic).memory_store_id) return { objective, plan: null };
    const read = this.memory(topic).read(mode === "build" ? PLAN_PATH : "/state/current.md").then((t) => t && clean(t), () => null);
    return { objective, plan: await Promise.race([read, new Promise<null>((r) => setTimeout(r, ABOUT_MS, null).unref())]) };
  }

  // -------------------------------------------------------------------------
  // Previews of builds

  /** Send what the team published last to Vercel. Asking twice sends it once. */
  makePreview(build: string): Promise<void> {
    const now = this.#uploading.get(build) ?? makePreview(previewOptions(this.paths, loadProject(this.paths, build))).finally(() => this.#uploading.delete(build));
    this.#uploading.set(build, now);
    return now;
  }

  openPreview(build: string): Promise<void> {
    return openToAnyone(previewOptions(this.paths, loadProject(this.paths, build)));
  }

  async preview(build: string): Promise<PreviewInfo> {
    const o = previewOptions(this.paths, loadProject(this.paths, build));
    const about = { key: Boolean(o.vercelToken) };
    if (!about.key || this.#uploading.has(build)) return { ...about, state: about.key ? "uploading" : "none", url: null, details: null, madeAt: null, problem: null, outdated: false, open: null };
    return { ...about, ...(await readPreview(o)) };
  }

  // -------------------------------------------------------------------------
  // Facts that the actions need too

  get timeZone(): string {
    return this.#building?.status.limits.timeZone ?? this.any?.config.schedule.timezone ?? "UTC";
  }

  /** For questions that are not about one topic, but need one all the same. */
  get any(): LoadedProject | null {
    if (this.topic) return this.topic;
    for (const name of listProjects(this.paths)) {
      try {
        return loadProject(this.paths, name);
      } catch {
        // The next one, then.
      }
    }
    return null;
  }

  /** `except`: the session whose own cap is about to change. */
  moneyFor(project: LoadedProject, except?: string): Money {
    const m = moneyLeft(this.paths, project, this.sessions, except);
    return { todayUsd: m.spent, dailyUsd: m.daily, runningUsd: m.running, leftTodayUsd: Math.max(0, m.today), leftMonthUsd: Math.max(0, m.month), monthlyUsd: m.monthly, sessionUsd: project.config.budget.session_usd };
  }

  /** The session that works on a topic or build now. */
  runningOn(topic: string): SessionSpend | null {
    return this.sessions.find((s) => s.topic === topic && isActive(s)) ?? null;
  }

  /** Exploring and builds are used beside the active topic, without switching to them. */
  isBeside(topic: string): boolean {
    return topic === EXPLORATION_TOPIC || isBuild(this.paths, topic);
  }

  ready(topic: string): Ready {
    const project = loadProject(this.paths, topic);
    const st = readState(this.paths, topic);
    return {
      ...this.#means(project),
      running: this.runningOn(topic) !== null,
      scheduledUsd: st.paused && st.deployment_id && st.schedule ? st.schedule.session_usd : null,
    };
  }

  /** The same for a job that is not there yet. */
  newWork(floor: Floor): NewWork {
    const project = { config: floorTeam(this.paths, floor), floor, dir: "", file: "", findings: [] };
    return { ...this.#means(project), taken: takenNames(this.paths) };
  }

  #means(project: LoadedProject): Pick<Ready, "money" | "publishing" | "media" | "first"> {
    const repo = project.config.results_repository;
    const offers = mediaOffers(project.config);
    const left = offers.length ? mediaUse(this.paths, this.sessions, this.timeZone).left : 0;
    return {
      money: this.moneyFor(project),
      publishing: repo && !resultsToken(project) ? `${repo.token_env} is not set in .env, so the team cannot publish to ${repo.url}.` : null,
      media: offers.length ? { offers, left, narrator: narratorOf(project.config) } : null,
      first: firstOf(project.config, left),
    };
  }

  /** Every agent that EverLoop made in the owner's account. */
  async accountTeams(): Promise<AccountTeamsInfo> {
    const { leftOver, elsewhere, inUse } = await accountTeams(this.client, this.paths, this.sessions);
    const row = (t: AccountTeam, floor: Floor | null, state: string): TeamRow => ({ title: t.title, people: t.agents.map((a) => ({ ...kindOf(floor, a.is), name: a.name })), state, free: !t.busy });
    const floorOf = (t: AccountTeam) => {
      try {
        return loadProject(this.paths, t.of).floor;
      } catch {
        return null; // the job is gone, or its settings have a problem
      }
    };
    const floors = allFloors(this.paths).filter((f) => f.work !== "research").flatMap((f): TeamRow[] => {
      const there = inUse.some((t) => t.floor && t.of === f.id);
      if (f.closed && !there) return [];
      const people = [{ ...kindOf(f, MANAGER), name: "Manager" }, ...Object.entries(f.agents).map(([id, a]) => ({ ...kindOf(f, id), name: a.name }))];
      return [{ title: f.name, people, state: f.closed ? "Closed" : there ? "Ready" : "With the first job", free: false }];
    });
    return {
      inUse: [...floors, ...inUse.filter((t) => !t.floor).map((t) => ({ ...row(t, floorOf(t), "Ready"), free: false }))],
      leftOver: leftOver.map((t) => row(t, floorOf(t), t.busy ?? "")),
      elsewhere: elsewhere.map((t) => row(t, null, t.busy ?? "")),
    };
  }

  /** How far the team may go with a build. Settings that cannot be read count as "do not go on". */
  approval(name: string): ReturnType<typeof approvalOf> {
    try {
      return approvalOf(loadProject(this.paths, name));
    } catch {
      return "needed";
    }
  }

  /** Whether the team planned a build and stopped, so that the owner has to answer. */
  planWaits(name: string): boolean {
    const last = this.sessions.find((s) => s.topic === name);
    return last !== undefined && !isActive(last) && this.approval(name) === "needed";
  }

  memory(topic: string): RemoteMemoryBackend {
    const store = readState(this.paths, topic).memory_store_id;
    if (!store) throw new Error("the team has not worked on this yet, so there are no notes");
    return new RemoteMemoryBackend(this.client, store);
  }

  mayContinue(s: SessionSpend): boolean {
    return s.topic !== null && listProjects(this.paths).includes(s.topic) && canContinue(s) && !this.runningOn(s.topic);
  }

  /** Newest first, of one floor or of the whole building. */
  rows(floor: string | null): SessionRow[] {
    const known = new Map(listProjects(this.paths).map((name) => [name, floorIdOf(this.paths, name)]));
    return this.sessions
      .filter((s) => s.topic && known.has(s.topic) && (!floor || known.get(s.topic) === floor))
      .map((s) => {
        const file = join(projectStateDir(this.paths, s.topic!), "sessions", s.id, "brief.md");
        const summary = existsSync(file) ? inShort(readFileSync(file, "utf8")) : null;
        return { id: s.id, topic: s.topic!, floor: known.get(s.topic!) ?? null, createdAt: s.createdAt, running: isActive(s), costUsd: s.listCostUsd, summary: summary && firstLine(summary), canContinue: this.mayContinue(s) };
      });
  }

  async brief(id: string): Promise<string> {
    const s = this.sessions.find((x) => x.id === id);
    if (!s?.topic) throw new Error("there is no session yet");
    return (await writeBrief(this.client, this.paths, loadProject(this.paths, s.topic), s)).markdown;
  }

  // -------------------------------------------------------------------------
  // The CLI's own commands

  /** Run a command and return what it prints. One at a time, because they all print to the same place. */
  run(argv: string[]): Promise<string> {
    const result = this.#commands.then(async () => {
      const { result: problem, lines } = await capture(110, () => (this.#o.command ?? this.#command)(argv).then(() => null, (e: unknown) => describeApiError(e)));
      if (problem) throw new Error(problem);
      return this.say(clean(lines.map((l) => stripVTControlCharacters(l)).join("\n")));
    });
    this.#commands = result.catch(() => {});
    return result;
  }

  readonly #command = async ([name, ...rest]: string[]): Promise<void> => {
    await COMMANDS[name!]!.run({ paths: this.paths, ...parseArgv(rest) });
  };

  open(path: string): void {
    this.#o.openPath(path);
  }

  /** Messages that name a command to type name its place in the menus instead. The office uses the same names. */
  say(text: string): string {
    return inMenu(text, listProjects(this.paths), HERE);
  }
}
