import { createWriteStream, mkdirSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import Anthropic from "@anthropic-ai/sdk";
import { loadProject, type LoadedProject } from "../config/load.ts";
import { projectStateDir, type Paths } from "../paths.ts";
import { giveNumbers } from "../posts/numbers.ts";
import { readAllStates, readState, readToolUploads } from "../state.ts";
import { readTeam } from "../teams.ts";
import { preflight, usdToCents, type PreflightResult } from "../budget/policy.ts";
import { remainingFires } from "../config/cron.ts";
import { CONTINUE_WITHIN_DAYS, CONTINUED_KEY, formatContinued, isActive, listLabSessions, otherSpend, runningReserve, summarizeSpend, type SessionSpend } from "../budget/ledger.ts";
import { RemoteMemoryBackend } from "../memory/backend.ts";
import { readConnection } from "../colab/connection.ts";
import { gpuForSession, gpuProblem } from "../colab/machines.ts";
import { GoogleError } from "../google.ts";
import { readMedia, voicesOn } from "../media/connection.ts";
import { checkKey } from "../media/google.ts";
import { ALLOWANCE_PATH, giveMedia, hadAnotherVoice, lettersLeft, MEDIA_SAYS, mediaForSession, mediaProblem, newAllowance, readMediaUse, renderAllowance, restOf, voiceSays, type Allowance } from "../media/use.ts";
import { SPEECH, type Voice } from "../media/voices.ts";
import { APPROVAL_PATH, DIRECTION_PATH, OBJECTIVE_PATH, renderObjective, renderSessionContext } from "../memory/layout.ts";
import { approvalOf, approvePlan, readApproval } from "../builds.ts";
import { directedSince, otherTopics, readDirection } from "../topics.ts";
import { attachmentOf, uploadTool } from "./attachment.ts";
import { makesFilms } from "./film.ts";
import { forGames, hasGames } from "./game.ts";
import { firstOf, hasDesigner, pickedText, type Picked } from "./site.ts";
import { renderBuildAnswer, renderKickoff, renderWrapUp } from "./prompt.ts";
import { readyTeam, staleResources, type Step } from "./provision.ts";
import { buildSessionParams, mediaOffers, narratorOf, redact, trustedGpu } from "./resources.ts";
import { Seats } from "./seats.ts";

/** A session could not be started; the message is meant for the user. */
export class StartError extends Error {}

export class PreflightError extends StartError {
  readonly result: PreflightResult;
  constructor(result: PreflightResult) {
    const [first, ...more] = result.reasons;
    super(`session not started: ${more.length ? `\n  - ${result.reasons.join("\n  - ")}` : first}`);
    this.result = result;
  }
}

export interface StartOptions {
  /** May be null only for a dry run of a topic that is not provisioned yet. */
  client: Anthropic | null;
  paths: Paths;
  project: LoadedProject;
  note?: string;
  dryRun?: boolean;
  resultsToken?: string;
  /** Lower the spending cap for this session only. */
  capUsd?: number;
  /** Start even if it goes over today's ceiling. */
  ignoreDaily?: boolean;
  /** What it may spend on clips, pictures and music, besides the cap. Default: nothing. */
  mediaUsd?: number;
  /** Told about everything that is done to get the team ready first. */
  onStep?(s: Step): void;
  /** For tests: what answers for Google. */
  fetcher?: typeof fetch;
}

export interface StartResult {
  sessionId: string | null;
  request: Anthropic.Beta.Sessions.SessionCreateParams;
  preflight: PreflightResult;
  /** False when spend could not be read (dry run before provisioning). */
  spendKnown: boolean;
  capUsd: number;
  /** Why this session has no GPU although its team could use one. */
  noGpu: string | null;
}

export { isActive };

/**
 * Whether the money allows `capUsd` more. Any number of sessions may work at
 * once, but each of them counts as if it had already spent its whole cap. Only
 * one may work on the same topic or build, because all sessions of one share
 * its memory and its folder.
 */
export function checkMoney(paths: Paths, project: LoadedProject, sessions: SessionSpend[], opts: { capUsd: number; ignoreDaily?: boolean; paused?: boolean; /** Left out: the session whose cap changes. */ except?: string }): PreflightResult {
  const c = project.config;
  const others = sessions.filter((s) => s.id !== opts.except);
  const tz = c.schedule.timezone;
  const pf = preflight(c, summarizeSpend(sessions, otherSpend(paths, c.name), tz), {
    paused: opts.paused,
    reserved: scheduleReservation(paths),
    runningUsd: runningReserve(others),
    capUsd: opts.capUsd,
    ignoreDaily: opts.ignoreDaily,
  });
  for (const s of others.filter(isActive)) {
    if (s.topic === c.name) pf.reasons.push(`the team is working on ${c.name} already, in session ${s.id}. Two sessions would write the same notes`);
    else if (s.budgetUsd === null) pf.reasons.push(`session ${s.id} (${s.topic ?? "unknown topic"}) is ${s.status} without a cap, so what it may still spend is not known`);
  }
  return { ...pf, allowed: pf.reasons.length === 0 };
}

function floorIsOpen({ floor }: LoadedProject): void {
  if (floor.closed) throw new StartError(`the floor ${floor.name} is closed. Open it again first (run: everloop floor open ${floor.id})`);
}

/**
 * While a schedule is active, manual runs must leave room for the scheduled
 * runs still to come, or manual plus scheduled spend could exceed the
 * ceilings: EverLoop cannot stop a scheduled run once the deployment fires.
 * Uses each deployment's schedule as applied, not the current config file.
 */
export function scheduleReservation(paths: Paths, now = new Date()): { todayUsd: number; monthUsd: number } {
  const total = { todayUsd: 0, monthUsd: 0 };
  for (const { state } of readAllStates(paths)) {
    if (!state.deployment_id || state.paused || !state.schedule) continue;
    const left = remainingFires(state.schedule.cron, state.schedule.timezone, now);
    total.todayUsd += left.today * state.schedule.session_usd;
    total.monthUsd += left.month * state.schedule.session_usd;
  }
  return total;
}

export async function startSession(opts: StartOptions): Promise<StartResult> {
  const { client, paths, project } = opts;
  const c = project.config;
  const capUsd = opts.capUsd ?? c.budget.session_usd;
  if (!(capUsd >= 0.5 && capUsd <= c.budget.session_usd)) {
    throw new StartError(`the cap for one session must be between $0.50 and the configured $${c.budget.session_usd}`);
  }
  floorIsOpen(project);
  const { paused } = readState(paths, c.name);

  // Budget preflight from authoritative platform usage, across all topics.
  let pf: PreflightResult;
  let spendKnown = false;
  let sessions: SessionSpend[] = [];
  if (client) {
    sessions = await listLabSessions(client, paths);
    pf = checkMoney(paths, project, sessions, { paused, capUsd, ignoreDaily: opts.ignoreDaily });
    spendKnown = true;
  } else {
    pf = preflight(c, { todayUsd: 0, monthUsd: 0, gpuMonthUsd: 0 }, { paused, capUsd });
  }

  const timeZone = c.schedule.timezone;
  const offers = mediaOffers(c);
  const mediaUsd = opts.mediaUsd ?? 0;
  if (mediaUsd) await checkMedia({ client, paths, sessions, timeZone, usd: mediaUsd, able: offers.length > 0, fetcher: opts.fetcher });
  // While the team plans, it has no money for them. It can get some in the same session, and only a new one could get the key.
  const planning = approvalOf(project) === "needed";
  const narrator = narratorReady(paths, project);
  // A voice from ElevenLabs needs no money from the other service.
  const wantsMedia = offers.length > 0 && (mediaUsd > 0 || planning || narrator?.service === "elevenlabs");

  if (!opts.dryRun) {
    if (!pf.allowed) throw new PreflightError(pf);
    if (!client) throw new StartError("no API client");
    await readyTeam({ client, paths, project, onStep: opts.onStep });
  }
  const state = readState(paths, c.name);
  const team = readTeam(paths, project);

  const notes = [
    opts.note,
    c.results_repository && !opts.resultsToken
      ? "The results repository is not connected for this session. Prepare what you would publish under /workspace/results/ and pack it into /mnt/session/outputs/results-<session-label>.tar.gz."
      : undefined,
  ].filter(Boolean);
  const kickoff = renderKickoff(paths.prompts, c, { trigger: "manual", extra: notes.join("\n\n") || undefined, capUsd, otherTopics: otherTopics(paths, c.name), approval: approvalOf(project) });
  const attached = attachmentOf(paths, project);
  const gpu = c.compute.colab && client && pf.allowed && !opts.dryRun ? await gpuForSession({ client, paths, sessions, timeZone, fetcher: opts.fetcher }) : null;
  const noGpu = gpu ? gpu.problem : c.compute.colab ? gpuProblem(paths, timeZone) : null;
  const known = wantsMedia ? readMedia(paths) : null;
  const media = !known ? undefined : client && pf.allowed && !opts.dryRun ? await mediaForSession({ client, paths, fetcher: opts.fetcher }) : { vaultId: known.vault_id!, toolId: known.tool?.file_id ?? "<program for AI clips, after the start>" };
  const tool = async (name: "check_video.py" | "pictures.py" | "games.py", what: string) => (client && pf.allowed && !opts.dryRun ? await uploadTool(client, paths, name) : (readToolUploads(paths)[name]?.file_id ?? `<${what}, after the start>`));
  const checkId = makesFilms(c) ? await tool("check_video.py", "program that measures videos") : undefined;
  const picturesId = hasDesigner(c) || hasGames(c) ? await tool("pictures.py", "program that finds free photos") : undefined;
  const gamesId = hasGames(c) ? await tool("games.py", "program that checks and plays games") : undefined;
  const request = buildSessionParams(c, {
    media,
    checkId,
    picturesId,
    gamesId,
    gpuVaultId: gpu ? (gpu.vaultId ?? undefined) : c.compute.colab && !noGpu ? readConnection(paths).vault_id : undefined,
    agentId: team.agent_id ?? "<agent id, after provision>",
    agentVersion: team.agent_version,
    environmentId: team.environment_id ?? "<environment id, after provision>",
    memoryStoreId: state.memory_store_id ?? "<memory store id, after provision>",
    attachmentId: attached ? (state.harness?.file_id ?? `<${attached.kind} file id, after provision>`) : undefined,
    resultsToken: opts.resultsToken,
    capUsd,
    kickoff,
    title: `${c.name} ${new Date().toISOString().slice(0, 16).replace("T", " ")} (manual)`,
    trigger: "manual",
  });

  if (opts.dryRun || !client) return { sessionId: null, request: redact(request), preflight: pf, spendKnown, capUsd, noGpu };

  const allowance = newAllowance(mediaUsd, planning && !mediaUsd ? undefined : (narrator ?? undefined));
  // Tell the team the owner's direction and this session's money and limits through memory.
  const memory = new RemoteMemoryBackend(client, state.memory_store_id!);
  await memory.write(DIRECTION_PATH, readDirection(project.dir));
  if (c.mode === "build") {
    await memory.write(OBJECTIVE_PATH, renderObjective(c, attached !== null));
    await memory.write(APPROVAL_PATH, readApproval(project));
  }
  await memory.write(
    "/state/session-context.md",
    renderSessionContext({
      sessionBudgetUsd: capUsd,
      remainingTodayUsd: pf.remainingTodayUsd,
      remainingMonthUsd: pf.remainingMonthUsd,
      maxExperiments: c.mode === "build" ? null : c.limits.max_experiments_per_session,
      maxMinutes: c.limits.max_session_minutes,
      gpu: gpu ? gpu.says : trustedGpu(c),
      media: offers.length ? saysOf(allowance, planning, c) : undefined,
      generatedAt: new Date().toISOString(),
      trigger: "manual",
    }),
  );

  if (makesFilms(c)) await giveNumbers({ client, paths, fetcher: opts.fetcher, timeZone }, c.name, c.floor);
  if (offers.length) await memory.write(ALLOWANCE_PATH, renderAllowance(allowance, offers));

  const session = await client.beta.sessions.create(request);
  if (media) giveMedia(paths, session.id, c.name, allowance);
  return { sessionId: session.id, request: redact(request), preflight: pf, spendKnown, capUsd, noGpu };
}

/** The narrator of a job, whose voice has to be there: otherwise the team would find out in the middle of its work. */
function narratorReady(paths: Paths, project: LoadedProject): Voice | null {
  const voice = narratorOf(project.config);
  if (voice && !voicesOn(paths).includes(voice.service)) {
    throw new StartError(`${voice.name} was to read the script of ${project.config.name}, but ${SPEECH[voice.service].title} is not connected any more. Connect it again, or choose who speaks (run: everloop build voice ${project.config.name})`);
  }
  return voice;
}

/** What the team is told about its money for all of this. */
function saysOf(a: Allowance, planning: boolean, c: LoadedProject["config"]): string {
  if (!a.usd && planning) return { ideas: MEDIA_SAYS.planningToDraw, looks: MEDIA_SAYS.planningLooks, screens: MEDIA_SAYS.planning, plan: MEDIA_SAYS.planning }[firstOf(c)];
  return [a.usd ? MEDIA_SAYS.some(a.usd) : MEDIA_SAYS.none, a.voice && voiceSays(a)].filter(Boolean).join("; ");
}

/** Whether a session can have this much for clips, pictures and music. Reads what the others have used first. */
async function checkMedia(o: { client: Anthropic | null; paths: Paths; sessions: SessionSpend[]; timeZone: string; usd: number; able: boolean; except?: string; fetcher?: typeof fetch }): Promise<void> {
  if (!o.able) throw new StartError("nobody on this team makes AI clips, pictures or music. Connect a service and choose who uses it first (run: everloop media)");
  if (o.client) await readMediaUse({ ...o, client: o.client });
  const problem = mediaProblem(o.paths, o.sessions, o.timeZone, o.usd, o.except);
  if (problem) throw new StartError(problem);
  if (!o.client) return;
  try {
    await checkKey(o, readMedia(o.paths).google!.key); // free, and better now than when the team needs it
  } catch (e) {
    if (e instanceof GoogleError && e.problem !== "unreachable") throw new StartError(`${e.message}. Look at its page (run: everloop media), or start without money for it`);
  }
}

/** What finishing a stopped session may cost unless the owner says otherwise. */
export const WRAP_UP_USD = 2;

export interface ContinueOptions {
  client: Anthropic;
  paths: Paths;
  project: LoadedProject;
  /** Default: the topic's latest session. */
  sessionId?: string;
  /** How much more the session may spend. */
  addUsd: number;
  /** Only review, brief, record and publish what is there. */
  wrapUp?: boolean;
  note?: string;
  /** The whole message to the manager, instead of the usual one with the note. */
  message?: string;
  ignoreDaily?: boolean;
  /** A new amount for clips, pictures and music, 0 for none. Default: what is left of the last one. */
  mediaUsd?: number;
  /** For tests: what answers for Google. */
  fetcher?: typeof fetch;
}

/**
 * Continue a stopped session where it left off, with its conversation and
 * files. Raising the cap makes the platform resume work the cap had paused;
 * the message tells the manager what the money is for, and also wakes a
 * session that had ended its turn.
 */
export async function continueSession(opts: ContinueOptions): Promise<{ sessionId: string; spentUsd: number; capUsd: number; earlierEvents: Set<string> }> {
  const { client, paths, project, addUsd } = opts;
  const c = project.config;
  floorIsOpen(project);
  if (!(addUsd >= 0.5 && addUsd <= c.budget.session_usd)) {
    throw new StartError(`the extra amount must be between $0.50 and the configured session cap of $${c.budget.session_usd}`);
  }
  const sessions = await listLabSessions(client, paths);
  const s = opts.sessionId ? sessions.find((x) => x.id === opts.sessionId) : sessions.find((x) => x.topic === c.name);
  if (!s) throw new StartError(opts.sessionId ? `${opts.sessionId} is not one of EverLoop's recent sessions` : `${c.name} has no recent session to continue`);
  if (s.topic !== c.name) throw new StartError(`${s.id} belongs to the topic ${s.topic}`);
  if (isActive(s)) throw new StartError(`${s.id} is still running (to send it a message: everloop tell ${c.name} "...")`);
  if (s.status === "terminated") throw new StartError(`${s.id} has ended for good; start a new session with: everloop run ${c.name}`);
  if (Date.now() - Date.parse(s.createdAt) > CONTINUE_WITHIN_DAYS * 86_400_000) {
    throw new StartError(`${s.id} is more than ${CONTINUE_WITHIN_DAYS} days old; start a new session with: everloop run ${c.name}`);
  }
  if (s.listCostUsd === null || s.budgetUsd === null) throw new StartError(`${s.id} reports no cost or has no cap, so its spending could not be limited`);

  const pf = checkMoney(paths, project, sessions, { paused: readState(paths, c.name).paused, capUsd: addUsd, ignoreDaily: opts.ignoreDaily });
  if (!pf.allowed) throw new PreflightError(pf);

  const media = await mediaToGoOn(opts, s, sessions);

  const earlierEvents = new Set<string>();
  for await (const e of client.beta.sessions.events.list(s.id)) earlierEvents.add(e.id);
  const capUsd = Math.round((s.listCostUsd + addUsd) * 100) / 100;
  await client.beta.sessions.update(s.id, {
    budget: { type: "limit", max_list_cost: { amount: usdToCents(capUsd), currency: "USD" } },
    metadata: { [CONTINUED_KEY]: formatContinued([...s.continued, { at: new Date().toISOString(), spentUsd: s.listCostUsd }]) },
  });
  // Its sign-in to Google cannot be taken away any more, so the team is told what is left.
  const gpu = s.gpu ? await gpuForSession({ client, paths, sessions, timeZone: c.schedule.timezone, fetcher: opts.fetcher }) : null;
  const text = opts.wrapUp
    ? renderWrapUp(paths.prompts, c, { leftUsd: addUsd, note: opts.note })
    : opts.message ?? `The session may spend up to $${addUsd.toFixed(2)} more. Continue where you stopped.${opts.note ? ` ${opts.note}` : ""}`;
  // What a job is about is in its notes, so another wish counts for this session as well.
  const rewritten = c.mode === "build" && !opts.wrapUp && (await memoryOf(client, paths, c.name).write(OBJECTIVE_PATH, renderObjective(c, attachmentOf(paths, project) !== null))) !== "unchanged";
  const redirected = !opts.wrapUp && directedSince(project.dir, s.continued.at(-1)?.at ?? s.createdAt);
  await messageSession(client, s.id, [text, redirected && "The owner gave a new direction after you began. Read `direction.md` in memory again before you go on.", rewritten && "`objective.md` in memory was brought up to date after you began. Read it again before you go on.", gpu && `GPU: ${gpu.says}.`, media && `AI clips, pictures and music: ${media}.`].filter(Boolean).join("\n\n"));
  return { sessionId: s.id, spentUsd: s.listCostUsd, capUsd, earlierEvents };
}

const memoryOf = (client: Anthropic, paths: Paths, name: string) => new RemoteMemoryBackend(client, readState(paths, name).memory_store_id!);

/** Give a session that goes on its money for clips, pictures and music. Returns what the team is told. */
async function mediaToGoOn({ client, paths, project, mediaUsd, wrapUp, fetcher }: ContinueOptions, s: SessionSpend, sessions: SessionSpend[]): Promise<string | null> {
  const c = project.config;
  const timeZone = c.schedule.timezone;
  if (!s.media) {
    if (mediaUsd) throw new StartError("this session was started without money for AI clips, pictures and music, and cannot get any later. Start a new one");
    return null;
  }
  const offers = mediaOffers(c);
  if (mediaUsd) await checkMedia({ client, paths, sessions, timeZone, usd: mediaUsd, able: offers.length > 0, except: s.id, fetcher });
  else await readMediaUse({ client, paths, sessions });
  const usd = wrapUp || !offers.length ? 0 : (mediaUsd ?? restOf(paths, sessions, timeZone, s.id));
  const planning = mediaUsd === undefined && approvalOf(project) === "needed";
  const narrator = wrapUp || planning ? null : narratorReady(paths, project);
  if (narrator && lateFor(paths, narrator, s)) throw new StartError(`${SPEECH[narrator.service].title} was connected after this session began, so its team cannot use ${narrator.name}. Start a new one`);
  const another = narrator && hadAnotherVoice(paths, s.id, narrator);
  // All of it again only with a new yes that names it. One that just goes on keeps what it had left.
  const allowance = newAllowance(usd, narrator ?? undefined, mediaUsd === undefined ? lettersLeft(paths, s.id) : undefined);
  await memoryOf(client, paths, c.name).write(ALLOWANCE_PATH, renderAllowance(allowance, offers));
  giveMedia(paths, s.id, c.name, allowance);
  if (wrapUp) return null;
  return `${saysOf(allowance, planning, c)}${another ? ". The owner chose another voice for the narrator, and the program has it: make everything the narrator says again" : ""}`;
}

/** A session has the keys of the day it began. */
const lateFor = (paths: Paths, voice: Voice, s: SessionSpend): boolean => voice.service === "elevenlabs" && (readMedia(paths).elevenlabs?.since ?? "") > s.createdAt;

/** `build`: the owner chose one of several designs, and the note says which. */
export type BuildAnswer = "approve" | "change" | "more" | "build";

/**
 * Record the owner's answer to a build and let the team go on. That happens in its last session
 * while it can be continued, because that team still knows everything it did.
 * Otherwise a new session starts from memory and the repository.
 */
export async function answerBuild(opts: { client: Anthropic; paths: Paths; project: LoadedProject; kind: BuildAnswer; note?: string; /** With a yes to the plan: the design that came with it and was chosen. */ picked?: Picked; usd: number; mediaUsd?: number; resultsToken?: string; ignoreDaily?: boolean; fetcher?: typeof fetch }): Promise<{ sessionId: string; continued: boolean; earlierEvents?: Set<string> }> {
  const { client, paths, project, kind, note, usd, mediaUsd, ignoreDaily, fetcher } = opts;
  const { name, work } = project.config;
  const game = forGames(project.config);
  const picked = kind === "approve" ? opts.picked : undefined;
  /** With the choice in it, for whoever does not know it from this message. */
  const whole = [picked && pickedText(picked, work, game), note].filter(Boolean).join("\n\n") || undefined;
  const store = readState(paths, name).memory_store_id;
  if (kind === "approve" && approvalOf(project) === "left") throw new StartError("you left this plan to the team, so there is nothing to approve");
  if (kind === "approve" && !store) throw new StartError("there is no plan to approve yet");
  const sessions = await listLabSessions(client, paths);
  const last = sessions.find((s) => s.topic === name);
  if (last && isActive(last)) throw new StartError("the team is still working on it. Wait until it stops, or send it a message");
  // Before the yes is written down, and once more when the team goes on.
  if (mediaUsd) await checkMedia({ client, paths, sessions, timeZone: project.config.schedule.timezone, usd: mediaUsd, able: mediaOffers(project.config).length > 0, except: last?.id, fetcher });
  const planned = kind !== "approve" || (await approvePlan(project.dir, new RemoteMemoryBackend(client, store!), whole, { picked: picked !== undefined }));
  // A session keeps the files and instructions it was created with, so newer ones need a new session.
  const team = readTeam(paths, project);
  // The keys for clips, pictures, music and voices are among these things.
  const narrator = approvalOf(project) === "needed" ? null : narratorReady(paths, project);
  const noKey = last && ((mediaUsd && !last.media) || (narrator?.service === "elevenlabs" && (!last.media || lateFor(paths, narrator, last))));
  const sameTeam = last && last.agentId === team.agent_id && (last.agentVersion ?? team.agent_version) === team.agent_version && !staleResources(paths, project).length;
  const uploaded = attachmentOf(paths, project) ? readState(paths, name).harness?.uploaded_at : undefined;
  const current = last && !noKey && !(uploaded && uploaded > last.createdAt) && sameTeam;
  if (last && current && canContinue(last)) {
    const message = renderBuildAnswer(kind, { usd, approval: approvalOf(project), note, work, game, picked, planned });
    const r = await continueSession({ client, paths, project, sessionId: last.id, addUsd: usd, mediaUsd, message, ignoreDaily, fetcher });
    return { sessionId: r.sessionId, continued: true, earlierEvents: r.earlierEvents };
  }
  const said = note && kind === "change" ? `I want changes: ${note}` : whole;
  const r = await startSession({ client, paths, project, note: said, capUsd: usd, mediaUsd, resultsToken: opts.resultsToken, ignoreDaily, fetcher });
  return { sessionId: r.sessionId!, continued: false };
}

/** Whether a session has stopped in a way that lets it go on. */
export function canContinue(s: SessionSpend): boolean {
  return !isActive(s) && s.status !== "terminated" && Date.now() - Date.parse(s.createdAt) < CONTINUE_WITHIN_DAYS * 86_400_000;
}

/** The running session with this id, read fresh, or an error meant for the owner. */
async function runningSession(client: Anthropic, paths: Paths, sessionId: string): Promise<{ session: SessionSpend & { listCostUsd: number; budgetUsd: number }; all: SessionSpend[] }> {
  const all = await listLabSessions(client, paths);
  const s = all.find((x) => x.id === sessionId);
  if (!s) throw new StartError(`${sessionId} is not one of EverLoop's recent sessions`);
  if (!isActive(s)) throw new StartError("the session has already stopped");
  const { listCostUsd, budgetUsd } = s;
  if (listCostUsd === null || budgetUsd === null) throw new StartError("the session reports no cost yet; try again in a moment");
  return { session: { ...s, listCostUsd, budgetUsd }, all };
}

/** Raise the cap of a running session. The manager is only told if there is a note, because reading it costs money. */
export async function raiseCap(opts: { client: Anthropic; paths: Paths; project: LoadedProject; sessionId: string; addUsd: number; note?: string; ignoreDaily?: boolean }): Promise<{ capUsd: number }> {
  const { client, paths, project, addUsd } = opts;
  const c = project.config;
  if (!(addUsd >= 0.5 && addUsd <= c.budget.session_usd)) {
    throw new StartError(`the extra amount must be between $0.50 and the configured session cap of $${c.budget.session_usd}`);
  }
  const { session: s, all } = await runningSession(client, paths, opts.sessionId);
  // What the session may still spend under its old cap counts too.
  const stillToSpend = Math.max(0, s.budgetUsd - s.listCostUsd) + addUsd;
  const pf = checkMoney(paths, project, all, { capUsd: Math.round(stillToSpend * 100) / 100, ignoreDaily: opts.ignoreDaily, except: s.id });
  if (!pf.allowed) throw new PreflightError(pf);
  const capUsd = Math.round((s.budgetUsd + addUsd) * 100) / 100;
  await client.beta.sessions.update(s.id, {
    budget: { type: "limit", max_list_cost: { amount: usdToCents(capUsd), currency: "USD" } },
    metadata: { [CONTINUED_KEY]: formatContinued([...s.continued, { at: new Date().toISOString(), spentUsd: s.listCostUsd }]) },
  });
  if (opts.note) await messageSession(client, s.id, `The session's cap is now $${capUsd.toFixed(2)}, $${addUsd.toFixed(2)} more than before. ${opts.note}`);
  return { capUsd };
}

/** Ask a running session to finish, and lower its cap so that finishing costs at most `leftUsd`. */
export async function wrapUpRunning(opts: { client: Anthropic; paths: Paths; sessionId: string; leftUsd?: number; note?: string }): Promise<{ capUsd: number }> {
  const { client, paths } = opts;
  const { session: s } = await runningSession(client, paths, opts.sessionId);
  const capUsd = Math.min(s.budgetUsd, Math.round((s.listCostUsd + (opts.leftUsd ?? WRAP_UP_USD)) * 100) / 100);
  if (capUsd < s.budgetUsd) {
    await client.beta.sessions.update(s.id, { budget: { type: "limit", max_list_cost: { amount: usdToCents(capUsd), currency: "USD" } } });
  }
  const about = s.topic ? loadProject(paths, s.topic).config : { mode: "research" as const, work: "research" as const };
  await messageSession(client, s.id, renderWrapUp(paths.prompts, about, { leftUsd: Math.max(0, capUsd - s.listCostUsd), running: true, note: opts.note }));
  return { capUsd };
}

/** Interrupt the whole team. The session stays available, so it can be continued. */
export async function stopSession(client: Anthropic, sessionId: string): Promise<void> {
  await client.beta.sessions.events.send(sessionId, { events: [{ type: "user.interrupt" }] });
}

/**
 * Send a message to a running session. Without `now` the manager reads it at
 * its next step; with `now` the whole team is interrupted first.
 */
export async function messageSession(client: Anthropic, sessionId: string, text: string, opts: { now?: boolean } = {}): Promise<void> {
  await client.beta.sessions.events.send(sessionId, {
    events: [
      ...(opts.now ? [{ type: "user.interrupt" as const }] : []),
      { type: "user.message", content: [{ type: "text", text: `Message from the owner: ${text}` }] },
    ],
  });
}

// ---------------------------------------------------------------------------
// Watching a session

export interface WatchHandlers {
  line(text: string): void;
  /** Return true to allow a paused tool call. Absent: leave the call pending. */
  approve?(call: { id: string; name: string; summary: string }): Promise<boolean>;
}

export interface WatchSummary {
  stopReason: string;
  status: string;
  listCostUsd: number | null;
  activeSeconds: number | null;
  toolCalls: number;
  toolErrors: number;
}

function summarizeInput(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const pick = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.query ?? i.url ?? "";
  const text = typeof pick === "string" ? pick : JSON.stringify(pick);
  const first = text.split("\n")[0] ?? "";
  return clip(first, 110) || name;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function firstLine(content: ReadonlyArray<{ type: string }>): string {
  const text = content.map((b) => (b.type === "text" ? (b as { type: "text"; text: string }).text : "")).join(" ").trim();
  return clip(text.split("\n").find((l) => l.trim()) ?? "", 160);
}

/**
 * Follow a session until its turn ends. Reconnects when the stream drops or
 * ends early, replays history on each connect and de-duplicates by event id
 * (the SSE stream has no replay of its own).
 */
export async function watchSession(client: Anthropic, sessionId: string, h: WatchHandlers, opts: { signal?: AbortSignal; settleMs?: number; /** Ids of events to leave out. */ skip?: ReadonlySet<string>; /** Who is who. */ seats?: Seats } = {}): Promise<WatchSummary> {
  const seen = new Set<string>();
  const answered = new Set<string>();
  let toolCalls = 0;
  let toolErrors = 0;
  let done: string | null = null;

  // "researcher 1", "researcher 2", "fact checker 1".
  const seats = opts.seats ?? new Seats();
  const member = (threadId: string, agentName: string | null | undefined): string => {
    const { title, n } = seats.of(threadId, agentName);
    return `${title.toLowerCase()} ${n}`;
  };

  const handle = async (event: Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents): Promise<void> => {
    const id = "id" in event ? (event.id as string) : undefined;
    if (id) {
      if (opts.skip?.has(id)) {
        seats.take(event);
        return;
      }
      if (seen.has(id)) return;
      if ("processed_at" in event && !event.processed_at) return; // queued; arrives again when processed
      seen.add(id);
    }
    seats.take(event);
    switch (event.type) {
      case "agent.message":
        for (const block of event.content) if (block.type === "text" && block.text.trim()) h.line(`\n${block.text.trim()}\n`);
        break;
      case "agent.tool_use":
      case "agent.mcp_tool_use":
      case "agent.custom_tool_use": {
        toolCalls++;
        const name = event.name;
        const summary = summarizeInput(name, event.input);
        const perm = event.evaluated_permission;
        const by = event.session_thread_id ? `${member(event.session_thread_id, null)}: ` : "";
        h.line(`  ${by}${perm === "deny" ? "x" : ">"} ${name.padEnd(10)} ${summary}${perm === "deny" ? "  (denied)" : ""}`);
        if (perm === "ask" && !answered.has(event.id) && h.approve) {
          answered.add(event.id);
          const ok = await h.approve({ id: event.id, name, summary });
          await client.beta.sessions.events.send(sessionId, {
            events: [{ type: "user.tool_confirmation", tool_use_id: event.id, result: ok ? "allow" : "deny" }],
          });
        } else if (perm === "ask" && !h.approve) {
          h.line(`    waiting for approval (run: everloop watch with a terminal attached)`);
        }
        break;
      }
      case "agent.tool_result":
        if (event.is_error) {
          toolErrors++;
          h.line(`    tool error`);
        }
        break;
      case "session.thread_created":
        if (seats.of(event.session_thread_id).tasks === 1) h.line(`  + ${member(event.session_thread_id, event.agent_name)} joined`);
        break;
      case "agent.thread_message_sent":
        h.line(`  manager -> ${member(event.to_session_thread_id, event.to_agent_name)}: ${firstLine(event.content)}`);
        break;
      case "agent.thread_message_received":
        h.line(`  ${member(event.from_session_thread_id, event.from_agent_name)} -> manager: ${firstLine(event.content)}`);
        break;
      case "session.thread_status_idle":
        if (event.stop_reason.type !== "end_turn" && event.stop_reason.type !== "requires_action" && seats.has(event.session_thread_id)) {
          h.line(`  ${member(event.session_thread_id, event.agent_name)} stopped: ${event.stop_reason.type}`);
        }
        break;
      case "user.message":
        if (event.content.some((b) => b.type === "text" && b.text.startsWith("Message from the owner: "))) h.line(`  owner -> manager: ${firstLine(event.content)}`);
        break;
      case "agent.thread_context_compacted":
        h.line("  ~ context compacted");
        break;
      case "session.error":
        h.line(`  ! session error: ${JSON.stringify(event).slice(0, 300)}`);
        break;
      case "session.usage": {
        const cost = event.usage.list_cost ? Number(event.usage.list_cost.amount) / 100 : null;
        if (cost !== null) h.line(`  $ spend so far: $${cost.toFixed(2)}`);
        break;
      }
      case "session.status_running":
        if (done !== "terminated") done = null;
        h.line("  - running");
        break;
      case "session.status_rescheduled":
        h.line("  - rescheduling after a retryable error");
        break;
      case "session.status_idle":
        if (event.stop_reason.type !== "requires_action") done = event.stop_reason.type;
        break;
      case "session.status_terminated":
        done = "terminated";
        break;
      default:
        break;
    }
  };

  while (!done && !opts.signal?.aborted) {
    let stream: Awaited<ReturnType<typeof client.beta.sessions.events.stream>> | undefined;
    try {
      stream = await client.beta.sessions.events.stream(sessionId);
      const current = await client.beta.sessions.retrieve(sessionId);
      if (current.status === "terminated") done = "terminated";
      // Replay history in order; a later status_running clears an earlier idle,
      // so `done` ends up reflecting only the latest status.
      const history: Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents[] = [];
      for await (const e of client.beta.sessions.events.list(sessionId)) {
        history.push(e as Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents);
      }
      // Calls already confirmed or closed must not be offered for approval again.
      for (const e of history) {
        if (e.type === "user.tool_confirmation") answered.add(e.tool_use_id);
        if (e.type === "agent.tool_result") answered.add(e.tool_use_id);
        if (e.type === "agent.mcp_tool_result") answered.add(e.mcp_tool_use_id);
        if (e.type === "user.custom_tool_result") answered.add(e.custom_tool_use_id);
      }
      for (const e of history) await handle(e);
      if (done) break;
      for await (const e of stream) {
        await handle(e);
        if (done || opts.signal?.aborted) break;
      }
    } catch (e) {
      if (e instanceof Anthropic.APIError && e.status && e.status < 500 && ![408, 409, 429].includes(e.status)) throw e;
      if (!(e instanceof Anthropic.APIError) && !(e instanceof Error && /terminated|aborted|socket|network|fetch/i.test(e.message))) throw e;
      h.line("  ~ stream interrupted, reconnecting");
    } finally {
      stream?.controller.abort();
    }
    if (!done) await sleep(1000);
    else if (done === "end_turn" && !opts.signal?.aborted) {
      // `everloop tell --now` ends the turn just before its message starts the
      // next one, so check that the session is really finished.
      await sleep(opts.settleMs ?? 2000);
      if (isActive(await client.beta.sessions.retrieve(sessionId))) done = null;
    }
  }

  const s = await client.beta.sessions.retrieve(sessionId);
  return {
    stopReason: done ?? "detached",
    status: s.status,
    listCostUsd: s.usage?.list_cost ? Number(s.usage.list_cost.amount) / 100 : null,
    activeSeconds: s.usage?.active_seconds ?? null,
    toolCalls,
    toolErrors,
  };
}

/**
 * Download everything a session wrote to /mnt/session/outputs/. The platform
 * lists files without their folders, so names repeat. The newest file keeps
 * its name; older ones get the time they were written added.
 */
export async function downloadOutputs(client: Anthropic, paths: Paths, project: string, sessionId: string): Promise<string[]> {
  const dir = join(projectStateDir(paths, project), "sessions", sessionId, "outputs");
  const saved: string[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const files: Anthropic.Beta.BetaFileMetadata[] = [];
    for await (const f of client.beta.files.list({ scope_id: sessionId, betas: ["managed-agents-2026-04-01"] })) if (f.downloadable) files.push(f);
    files.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id));
    const taken = new Set<string>();
    for (const f of files) {
      // Keep subfolders if there are any, but never leave `dir`.
      let target = join(dir, ...f.filename.split(/[\\/]+/).filter((part) => part && part !== "." && part !== ".."));
      const { dir: folder, name, ext } = parse(target);
      const written = f.created_at.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
      if (taken.has(target)) target = join(folder, `${name}.${written}${ext}`);
      if (taken.has(target)) target = join(folder, `${name}.${written}.${f.id}${ext}`);
      taken.add(target);
      mkdirSync(dirname(target), { recursive: true });
      const res = await client.beta.files.download(f.id);
      // Videos are too large to hold in memory.
      await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(target));
      saved.push(target);
    }
    if (saved.length) break;
    await sleep(2000); // outputs are indexed a few seconds after the session goes idle
  }
  return saved;
}
