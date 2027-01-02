import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ACCOUNTS } from "../../src/accounts.ts";
import { answerBuild, continueSession, downloadOutputs, isActive, messageSession, raiseCap, startSession, stopSession, wrapUpRunning, WRAP_UP_USD } from "../../src/anthropic/sessions.ts";
import { accountTeams, removeTeams } from "../../src/anthropic/leftovers.ts";
import { looksSchema } from "../../src/backup/backup.ts";
import { choosePlan, chooseFloors } from "../../src/colab/connection.ts";
import { stopAll } from "../../src/colab/machines.ts";
import { PLAN_IDS, type PlanId } from "../../src/colab/plans.ts";
import { changeSpeaks, createBuild, filesDir, nameFor, nameProblem } from "../../src/builds.ts";
import { requireTopic, resultsToken } from "../../src/cli/commands.ts";
import { MENUS } from "../../src/cli/live/menu.ts";
import type { LoadedProject } from "../../src/config/load.ts";
import { checkResultsRepository } from "../../src/github.ts";
import { DIRECTION_PATH } from "../../src/memory/layout.ts";
import { projectStateDir } from "../../src/paths.ts";
import { allowPhone } from "../../src/budget/phone.ts";
import { changeKindSafely, changeLimits, closeFloorSafely, phoneMoney } from "../../src/building.ts";
import { ABILITIES, EFFORT_LEVELS, mediaSchema, MODEL_IDS, skillId, speaksSchema } from "../../src/config/schema.ts";
import { addIdea, dropIdea, ideaMade } from "../../src/desk/ideas.ts";
import { approvedText, listScripts, markScripts, readScript } from "../../src/desk/scripts.ts";
import { addAgent, addFloor, bringBack, changeAgent, changeFloor, handInVideos, hireType, openFloor, readFloor, removeAgent, TEAMS, undoKind } from "../../src/floors.ts";
import { AGENT_TYPES, type TeamKind } from "../../src/people.ts";
import { connectMedia, disconnectMedia, disconnectVoices, limitMedia, useMediaKey } from "../../src/media/connection.ts";
import { chooseMediaPeople } from "../../src/media/people.ts";
import { speaksText } from "../../src/media/voices.ts";
import { addRule, ensureRules, listRules, removeRule } from "../../src/rules.ts";
import { ROLES } from "../../src/anthropic/resources.ts";
import { changeChannel, connect } from "../../src/posts/channel.ts";
import { askedForChanges, changePost, dropPost, readPost, takeBack } from "../../src/posts/posts.ts";
import { readState } from "../../src/state.ts";
import { activeTopic, addDirection, EXPLORATION_TOPIC, extendDirection, IDEAS_PATH, markIdea, parseIdeas } from "../../src/topics.ts";
import type { Office } from "./office.ts";

/**
 * Everything the owner can do from the office. The browser asks for a yes
 * before it sends an action that may spend money, and names the amount. The
 * limits themselves are checked here, by the same functions the CLI uses.
 */

const text = (max: number) => z.string().trim().max(max);
const name = z.string().regex(/^[a-z][a-z0-9-]{1,47}$/, "use lowercase letters, digits and dashes, starting with a letter");
const note = text(20_000).optional();
const spend = {
  usd: z.number().min(0.5).max(1000),
  /** The owner saw that it goes over today's limit, and said yes. */
  overDaily: z.boolean().default(false),
  withoutPublishing: z.boolean().default(false),
};
/** What it may spend on clips, pictures and music besides. */
const mediaUsd = z.number().min(0).max(1000).optional();
const mediaPeople = z.array(z.object({ floor: z.string().max(60), agent: z.string().max(60) })).max(200);

/** A limit of a floor. Null: only those of the building count. */
const limit = z.number().min(0.5).max(100_000).nullable().optional();
const agent = z.string().max(60);
const thinks = { model: z.enum(MODEL_IDS), effort: z.enum(EFFORT_LEVELS) };
const aDay = z.number().int().min(1).max(3);
/** When a video goes out. Null: now. */
const time = z.iso.datetime().nullable();
const describes = { name: text(40), job: text(8000).optional(), can: z.array(z.enum(ABILITIES)).optional(), count: z.number().int().min(1).max(5).optional(), skills: z.array(skillId).max(20).optional() };

export const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("tell"), session: z.string(), text: text(20_000).min(1), now: z.boolean() }),
  z.object({ action: z.literal("raise"), session: z.string(), usd: spend.usd, overDaily: spend.overDaily, note }),
  z.object({ action: z.literal("wrap-up"), session: z.string() }),
  z.object({ action: z.literal("stop"), session: z.string() }),
  z.object({ action: z.literal("start"), topic: name, note, mediaUsd, ...spend }),
  z.object({ action: z.literal("continue"), session: z.string(), wrapUp: z.boolean(), note, usd: spend.usd, overDaily: spend.overDaily }),
  z.object({ action: z.literal("answer"), build: name, kind: z.enum(["approve", "change", "more", "build"]), note, /** The one that should be built, or that goes with a yes to the plan. */ design: text(60).optional(), /** The video or script that should change. */ post: z.string().optional(), script: z.string().optional(), /** The scripts that should be made. */ scripts: z.array(z.string()).max(50).optional(), mediaUsd, ...spend }),
  z.object({ action: z.literal("add-floor"), name: text(40).min(2, "give it a name first"), kind: z.enum(Object.keys(TEAMS) as [TeamKind, ...TeamKind[]]) }),
  z.object({ action: z.literal("change-floor"), floor: name, name: text(40).optional(), houseRules: text(8000).optional(), sessionUsd: limit }),
  /** `keep`: who stays although the new team has no place for them. `asIs`: everybody stays, and only the work changes. */
  z.object({ action: z.literal("change-kind"), floor: name, kind: z.enum(["software", "games", "production", "custom"]), keep: z.array(agent).max(50).optional(), asIs: z.boolean().optional() }),
  z.object({ action: z.literal("undo-kind"), floor: name }),
  z.object({ action: z.literal("floor-videos"), floor: name, on: z.boolean() }),
  z.object({ action: z.literal("close-floor"), floor: name }),
  z.object({ action: z.literal("open-floor"), floor: name }),
  /** Right after closing or removing it. */
  z.object({ action: z.literal("undo-close"), floor: name }),
  z.object({ action: z.literal("hire"), floor: name, ...describes, ...thinks }),
  z.object({ action: z.literal("hire-type"), floor: name, type: z.enum(AGENT_TYPES.map((t) => t.id)), model: thinks.model.optional(), effort: thinks.effort.optional() }),
  z.object({ action: z.literal("change-agent"), floor: name, agent, ...describes, name: describes.name.optional(), model: thinks.model.optional(), effort: thinks.effort.optional(), media: mediaSchema.optional() }),
  z.object({ action: z.literal("dismiss"), floor: name, agent }),
  z.object({ action: z.literal("limits"), sessionUsd: z.number(), dailyUsd: z.number(), monthlyUsd: z.number() }),
  z.object({ action: z.literal("new-build"), floor: name.optional(), name, /** Without one it is made from the name. */ title: text(200).optional(), goal: text(20_000).min(20, "please say a little more, in a sentence or two"), repository: z.string().optional(), askFirst: z.boolean(), speaks: speaksSchema.optional(), /** The one it was made from. */ idea: z.string().optional() }),
  z.object({ action: z.literal("build-speaks"), build: name, speaks: speaksSchema }),
  /** Agents that no floor and no topic here needs. */
  z.object({ action: z.literal("remove-teams"), group: z.enum(["leftOver", "elsewhere"]) }),
  z.object({ action: z.literal("mark-idea"), id: z.string(), verdict: z.enum(["more", "no"]).nullable(), note }),
  z.object({ action: z.literal("idea-to-topic"), id: z.string() }),
  z.object({ action: z.literal("new-topic"), title: text(200).min(1, "give it a name first"), goal: text(4000).min(20, "please say a little more, in a sentence or two"), idea: z.string().optional() }),
  z.object({ action: z.literal("switch-topic"), topic: name }),
  z.object({ action: z.literal("steer"), topic: name, text: text(20_000).min(1) }),
  z.object({ action: z.literal("add-rule"), role: z.enum(ROLES), text: text(2000).min(1) }),
  z.object({ action: z.literal("remove-rule"), role: z.enum(ROLES), index: z.number().int().min(0), rule: z.string() }),
  z.object({ action: z.literal("open-rules"), role: z.enum(ROLES) }),
  z.object({ action: z.literal("open-build-files"), build: name }),
  z.object({ action: z.literal("preview"), build: name }),
  z.object({ action: z.literal("open-preview"), build: name }),
  z.object({ action: z.literal("media-key"), key: text(500).min(8, "that is too short for a key").regex(/^[\w.-]+$/, "that is not a key") }),
  z.object({ action: z.literal("media-limit"), usd: z.number() }),
  z.object({ action: z.literal("media-connect"), people: mediaPeople }),
  z.object({ action: z.literal("media-people"), people: mediaPeople }),
  z.object({ action: z.literal("media-try") }),
  z.object({ action: z.literal("media-disconnect") }),
  z.object({ action: z.literal("gpu-key"), file: z.string().max(20_000, "that is not the file from Google") }),
  z.object({ action: z.literal("gpu-plan"), plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]), units: z.number(), limit: z.number() }),
  z.object({ action: z.literal("gpu-floors"), floors: z.array(name).max(50) }),
  z.object({ action: z.literal("gpu-try") }),
  z.object({ action: z.literal("gpu-stop") }),
  z.object({ action: z.literal("gpu-disconnect") }),
  z.object({ action: z.literal("channel-key"), file: z.string().max(20_000, "that is not the file from Google") }),
  z.object({ action: z.literal("channel-connect"), aDay, floors: z.array(name).max(50) }),
  z.object({ action: z.literal("channel-change"), aDay: aDay.optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "that is not a time").optional(), kids: z.boolean().optional(), unasked: z.boolean().optional(), numbers: z.boolean().optional(), floors: z.array(name).max(50).optional() }),
  z.object({ action: z.literal("channel-disconnect") }),
  z.object({ action: z.literal("post-change"), id: z.string(), title: text(300).optional(), description: text(10_000).optional(), privacy: z.enum(["public", "unlisted", "private"]).optional(), ai: z.boolean().optional(), when: time.optional() }),
  z.object({ action: z.literal("post-yes"), id: z.string(), when: time }),
  z.object({ action: z.literal("post-drop"), id: z.string() }),
  z.object({ action: z.literal("post-back"), id: z.string() }),
  z.object({ action: z.literal("script-yes"), id: z.string() }),
  z.object({ action: z.literal("script-back"), id: z.string() }),
  z.object({ action: z.literal("script-drop"), id: z.string() }),
  z.object({ action: z.literal("script-tell"), id: z.string(), text: text(4000).min(1, "say what should change") }),
  z.object({ action: z.literal("script-make"), ids: z.array(z.string()).min(1).max(50) }),
  z.object({ action: z.literal("note-add"), floor: name, title: text(200).min(3, "write a few words first") }),
  z.object({ action: z.literal("note-drop"), id: z.string() }),
  z.object({ action: z.literal("phone-pass"), floor: name, message: z.string(), session: z.string(), text: text(4000).min(1, "say what the manager should know") }),
  z.object({ action: z.literal("phone-money"), usd: z.number().min(0.5).max(20) }),
  z.object({ action: z.literal("voice-key"), key: text(200).min(8, "paste the key from ElevenLabs first").regex(/^[\w-]+$/, "that is not a key from ElevenLabs") }),
  /** Without a key: the one for calls. */
  z.object({ action: z.literal("narrator-connect"), key: text(200).regex(/^[\w-]{8,}$/, "that is not a key from ElevenLabs").optional() }),
  z.object({ action: z.literal("narrator-disconnect") }),
  z.object({ action: z.literal("voice-forget") }),
  z.object({ action: z.literal("voice-free") }),
  z.object({ action: z.literal("voice-choose"), floor: name, who: text(80), voice: text(100) }),
  z.object({ action: z.literal("open-results"), topic: name }),
  z.object({ action: z.literal("result-seen"), session: z.string() }),
  z.object({ action: z.literal("schedule-on"), topic: name }),
  z.object({ action: z.literal("pause"), topic: name, paused: z.boolean() }),
  z.object({ action: z.literal("sync"), topic: name }),
  z.object({ action: z.literal("account-key"), of: z.enum(ACCOUNTS), key: text(500).min(8, "that is too short for a key").regex(/^[\w.-]+$/, "that is not a key") }),
  z.object({ action: z.literal("account-forget"), of: z.enum(ACCOUNTS) }),
  z.object({ action: z.literal("account-sign-in") }),
  z.object({ action: z.literal("backup-key"), key: text(500).min(8, "that is too short for a key").regex(/^[\w.-]+$/, "that is not a key") }),
  z.object({ action: z.literal("backup-forget") }),
  z.object({ action: z.literal("backup-make"), /** How the office looks in this browser. */ looks: looksSchema }),
]);

export type Action = z.input<typeof actionSchema>;

const usd = (n: number) => `$${n.toFixed(2)}`;

const LATER = "It counts from the next job on.";

/** Do it, and say in a sentence what happened. */
export async function act(o: Office, a: z.output<typeof actionSchema>): Promise<string> {
  const { client, paths } = o;
  switch (a.action) {
    case "tell":
      await messageSession(client, running(o, a.session).id, a.text, { now: a.now });
      return a.now ? "Sent. The team was interrupted to read it." : "Sent. The manager reads it at its next step.";

    case "raise": {
      const s = running(o, a.session);
      const r = await raiseCap({ client, paths, project: requireTopic(s.topic!, paths), sessionId: s.id, addUsd: a.usd, note: a.note || undefined, ignoreDaily: a.overDaily });
      return `The session may now spend up to ${usd(r.capUsd)}.`;
    }

    case "wrap-up": {
      const r = await wrapUpRunning({ client, paths, sessionId: running(o, a.session).id });
      return `The team was asked to finish. The session's cap is now ${usd(r.capUsd)}.`;
    }

    case "stop":
      await stopSession(client, running(o, a.session).id);
      return "The team was told to stop. That can take a moment.";

    case "start": {
      const project = await getReady(o, a.topic, a.withoutPublishing);
      const { noGpu } = await startSession({ client, paths, project, fetcher: o.colab.fetcher, note: a.note || undefined, resultsToken: resultsToken(project), capUsd: a.usd, mediaUsd: a.mediaUsd, ignoreDaily: a.overDaily });
      return `Started. It runs in Anthropic's cloud, so you can close this page at any time.${noGpu ? ` It has no graphics cards: ${noGpu}.` : ""}`;
    }

    case "continue": {
      const s = o.sessions.find((x) => x.id === a.session);
      if (!s?.topic) throw new Error("that session is not one of EverLoop's recent sessions");
      if (!o.isBeside(s.topic) && s.topic !== activeTopic(paths)) await o.run(["topic", "switch", s.topic, "--yes"]);
      else await wake(o, s.topic);
      const addUsd = a.wrapUp ? WRAP_UP_USD : a.usd;
      await continueSession({ client, paths, fetcher: o.colab.fetcher, project: requireTopic(s.topic, paths), sessionId: s.id, addUsd, wrapUp: a.wrapUp, note: a.note || undefined, ignoreDaily: a.overDaily });
      return `The session is running again, with up to ${usd(addUsd)} more.`;
    }

    case "answer": {
      const project = await getReady(o, a.build, a.withoutPublishing);
      if (a.kind === "change" && !a.note) throw new Error("say what should change");
      if (a.kind === "build" && !a.design) throw new Error("choose a design first");
      const picked = a.design ? await o.results.design(a.build, a.design) : undefined;
      const pictures = picked?.pictures ?? [];
      const video = a.post ? readPost(paths, a.post) : null;
      const script = a.script ? readScript(paths, a.script) : null;
      const approved = scriptsFor(o, a.build, a.scripts ?? []);
      const about = video?.from ? aboutThe("video", video.title, video.from.name) : script ? aboutThe("script", script.title, script.from.name) : approved.length ? `${approvedText(approved, o.timeZone)}\n\n` : a.kind === "build" ? `${theDesign(a.design!, pictures)}\n\n` : "";
      const note = `${about}${a.note ?? ""}`.trim();
      await answerBuild({ client, paths, project, fetcher: o.colab.fetcher, kind: a.kind, picked, note: note || undefined, usd: a.usd, mediaUsd: a.mediaUsd, resultsToken: resultsToken(project), ignoreDaily: a.overDaily });
      // The message is only in this session. A later one has to know it, too.
      if (a.kind === "build") await steer(o, a.build, `I chose the design "${a.design}" (${named(pictures)}) and want it built. That takes the place of what I said about making only the design.`, extendDirection);
      if (video) askedForChanges(paths, video.id);
      if (script) markScripts(paths, [script.id], "changing");
      // A yes to the whole plan is one to the scripts that came with it.
      const made = a.kind === "approve" && !approved.length ? listScripts(paths).filter((s) => s.from.topic === a.build && (s.state === "read" || s.state === "approved")) : approved;
      markScripts(paths, made.map((s) => s.id), "making");
      return `The team is at work, for up to ${usd(a.usd)}. You can close this page at any time.`;
    }

    case "new-build": {
      const problem = nameProblem(paths, a.name) ?? (a.repository ? await repositoryProblem(a.repository) : null);
      if (problem) throw new Error(problem);
      createBuild(paths, { name: a.name, title: a.title || undefined, floor: a.floor, goal: a.goal, repository: a.repository || undefined, askFirst: a.askFirst, speaks: a.speaks });
      if (a.idea) ideaMade(paths, a.idea);
      return `"${o.titleOf(a.name)}" is saved under ${requireTopic(a.name, paths).config.work === "software" ? MENUS.builds : "Jobs"}. Nothing has started.`;
    }

    case "build-speaks":
      changeSpeaks(paths, requireTopic(a.build, paths), a.speaks);
      return `${speaksText(a.speaks)}. That counts from the next time the team starts.`;

    case "add-floor": {
      const f = addFloor(paths, a.name, a.kind);
      return `${f.name} is there. It costs nothing until its team works.`;
    }

    case "change-floor": {
      const f = changeFloor(paths, a.floor, { name: a.name, houseRules: a.houseRules, sessionUsd: a.sessionUsd });
      return a.houseRules !== undefined ? `Saved. ${LATER}` : a.name !== undefined ? `It is called ${f.name} now.` : "Saved. It counts from the next start on.";
    }

    case "change-kind": {
      const { floor, before } = changeKindSafely(paths, a.floor, a.kind, { keep: a.keep, asIs: a.asIs }, o.sessions);
      o.lastTurned = before;
      return `${floor.name} is a ${TEAMS[a.kind].title} floor now.`;
    }

    case "undo-kind": {
      if (o.lastTurned?.floor.id !== a.floor) throw new Error("that can't be undone any more");
      const f = undoKind(paths, o.lastTurned);
      o.lastTurned = null;
      return `${f.name} is as it was.`;
    }

    case "floor-videos": {
      const f = handInVideos(paths, a.floor, a.on);
      return a.on ? `The team of ${f.name} hands in its videos. ${LATER}` : `The team of ${f.name} hands in no videos any more. ${LATER}`;
    }

    case "close-floor": {
      const f = readFloor(paths, a.floor);
      const how = closeFloorSafely(paths, a.floor, o.sessions);
      o.lastClosed = f;
      return how === "removed" ? `${f.name} is removed.` : `${f.name} is closed. Everything it made is kept.`;
    }

    case "undo-close": {
      if (o.lastClosed?.id !== a.floor) throw new Error("that floor can't be brought back any more");
      const f = bringBack(paths, o.lastClosed);
      o.lastClosed = null;
      return `${f.name} is back.`;
    }

    case "open-floor":
      return `${openFloor(paths, a.floor).name} is open again.`;

    case "hire": {
      const { floor, id } = addAgent(paths, a.floor, { name: a.name, job: a.job, can: a.can, count: a.count, model: a.model, effort: a.effort, skills: a.skills });
      return `${floor.agents[id]!.name} works on ${floor.name} now. ${LATER}`;
    }

    case "hire-type": {
      const { floor, id } = hireType(paths, a.floor, a.type, { model: a.model, effort: a.effort });
      const { name, count } = floor.agents[id]!;
      return `${count > 1 ? `Up to ${count} × ${name} work` : `${name} works`} on ${floor.name} now. ${LATER}`;
    }

    case "change-agent":
      changeAgent(paths, a.floor, a.agent, { name: a.name, job: a.job, can: a.can, count: a.count, model: a.model, effort: a.effort, skills: a.skills, media: a.media });
      return `Saved. ${LATER}`;

    case "dismiss": {
      const who = readFloor(paths, a.floor).agents[a.agent]?.name ?? a.agent;
      removeAgent(paths, a.floor, a.agent);
      return `${who} left. What it did is kept.`;
    }

    case "limits":
      changeLimits(paths, { sessionUsd: a.sessionUsd, dailyUsd: a.dailyUsd, monthlyUsd: a.monthlyUsd });
      return "Your spending limits are saved. They count from the next start on.";

    case "remove-teams": {
      await o.known();
      const n = await removeTeams(client, paths, a.group, o.sessions);
      if (!n) return "There was nothing to remove.";
      const left = (await accountTeams(client, paths, o.sessions))[a.group].length;
      return `Removed ${n} agent${n === 1 ? "" : "s"}. ${left ? "Who is still needed for a job stays until it is done." : a.group === "leftOver" ? "Only your team is left." : ""}`.trim();
    }

    case "mark-idea": {
      const mark = await markIdea(o.memory(EXPLORATION_TOPIC), await idea(o, a.id), a.verdict, a.note);
      return mark ? "Saved. The next exploring session reads it first." : "Your mark is removed.";
    }

    case "idea-to-topic": {
      const { slug } = await idea(o, a.id);
      await o.run(["topic", "new", "--from", a.id]);
      return `The topic ${slug} is created. Switch to it when you want the team to work on it.`;
    }

    case "new-topic": {
      const { name, title } = nameFor(paths, a.goal, a.title);
      await o.run(["topic", "new", name, "--title", title, "--goal", a.goal]);
      if (a.idea) ideaMade(paths, a.idea);
      return `The topic "${title}" is created. Switch to it when you want the team to work on it.`;
    }

    case "switch-topic": {
      const before = activeTopic(paths);
      await o.run(["topic", "switch", a.topic, "--yes"]);
      return `The topic is now ${a.topic}.${before && before !== a.topic ? ` ${before} is paused and keeps everything it learned.` : ""}`;
    }

    case "steer":
      await steer(o, a.topic, a.text);
      return "Saved. It applies from the next session on, until you change it.";

    case "phone-pass": {
      const m = o.phone.message(a.floor, a.message);
      if (m.passedOn) throw new Error("that was passed on already");
      const s = o.sessions.find((x) => x.id === a.session);
      if (!s?.topic || o.floorOf(s.topic) !== a.floor) throw new Error("there is no work on this floor that it could belong to");
      const said = `${a.text}\n\n(Decided on the phone with ${m.with}.)`;
      const to = isActive(s) ? "manager" : "next session";
      if (to === "manager") await messageSession(client, s.id, said, { now: false });
      else await steer(o, s.topic, said, extendDirection);
      o.phone.passedOn(a.floor, m.id, { at: new Date().toISOString(), text: a.text, to });
      return to === "manager" ? "Passed on. The manager reads it at the next step." : `Saved. The team reads it first in the next session on ${s.topic}.`;
    }

    case "phone-money": {
      await o.known();
      if (a.usd > phoneMoney(paths, o.sessions).mayAddUsd) throw new Error("that would go over your limit for the month");
      allowPhone(paths, a.usd, o.timeZone);
      return `The phone may use ${usd(a.usd)} more today.`;
    }

    case "voice-key":
      return o.voices.connect(a.key);

    case "narrator-connect":
      await o.connectNarrator(a.key);
      return "Connected. You choose a voice for each video.";

    case "narrator-disconnect":
      await disconnectVoices(o.colab);
      return "Disconnected. The key is forgotten here for videos, and at Anthropic.";

    case "voice-forget":
      o.voices.disconnect();
      return "The key is deleted from this computer.";

    case "voice-free":
      o.voices.free.download();
      return "The voices are being downloaded.";

    case "voice-choose":
      o.voices.choose(o.floorInfo(a.floor), a.who, a.voice);
      return "Saved.";

    case "add-rule":
      addRule(paths, a.role, a.text);
      return "Added. Every team gets it before its next session.";

    case "remove-rule":
      // The file may have been edited since the list was shown.
      if (listRules(paths, a.role)[a.index] !== a.rule) throw new Error("the rules changed meanwhile, so nothing was removed. Look at the list again");
      return `Removed: ${removeRule(paths, a.role, a.index)}`;

    case "open-rules": {
      const file = ensureRules(paths, a.role);
      o.open(file);
      return `Opened ${file}`;
    }

    case "open-build-files": {
      const folder = filesDir(requireTopic(a.build, paths).dir);
      mkdirSync(folder, { recursive: true });
      o.open(folder);
      return `Put them into ${folder}. The team gets them in a new session.`;
    }

    case "preview":
      await o.makePreview(a.build);
      return "Vercel is building the preview. That takes a minute or two.";

    case "open-preview":
      await o.openPreview(a.build);
      return "Anyone who has the link can open it now.";

    case "media-key":
      await useMediaKey(o.colab, a.key);
      o.makingProblem = null;
      return "Google accepts the key.";

    case "media-limit":
      limitMedia(paths, a.usd);
      return "Saved.";

    case "media-connect":
      await connectMedia(o.colab);
      chooseMediaPeople(paths, a.people);
      return `Connected. ${LATER}`;

    case "media-people":
      chooseMediaPeople(paths, a.people);
      return `Saved. ${LATER}`;

    case "media-try":
      return o.tryMedia();

    case "media-disconnect":
      await disconnectMedia(o.colab);
      o.makingProblem = null;
      return "Disconnected. The key is forgotten here and at Anthropic. You can delete it at Google too.";

    case "gpu-key":
      o.takeColabKey(a.file);
      return "The key is saved on this computer.";

    case "gpu-plan":
      await choosePlan(o.colab, { plan: a.plan, units: Math.round(a.units), limit: Math.round(a.limit) });
      return `Saved. ${LATER}`;

    case "gpu-floors":
      for (const id of a.floors) readFloor(paths, id);
      chooseFloors(paths, a.floors);
      return `Saved. ${LATER}`;

    case "gpu-try":
      return o.tryGpu();

    case "gpu-stop":
      return (await stopAll(o.colab)) ? "Stopped." : "No machine of the team is running.";

    case "gpu-disconnect":
      return `Disconnected. ${(await o.disconnectGoogle()) ? "Google and Anthropic have forgotten the sign-in." : "Anthropic has forgotten the sign-in. Google still has it, because YouTube would end with it."}`;

    case "channel-key":
      o.posts.takeKey(a.file);
      return "The key is saved on this computer.";

    case "channel-connect":
      for (const id of a.floors) readFloor(paths, id);
      connect(paths, { a_day: a.aDay, floors: a.floors });
      o.recount();
      void o.look();
      return "YouTube is connected.";

    case "channel-change":
      for (const id of a.floors ?? []) readFloor(paths, id);
      changeChannel(paths, Object.fromEntries(Object.entries({ a_day: a.aDay, time: a.time, kids: a.kids, unasked: a.unasked, numbers: a.numbers, floors: a.floors }).filter(([, v]) => v !== undefined)));
      o.recount();
      if (a.numbers !== undefined) await o.posts.tidy(true);
      return a.floors ? `Saved. ${LATER}` : "Saved.";

    case "channel-disconnect":
      return `Disconnected. ${(await o.posts.disconnect()) ? "Google has forgotten the sign-in." : "EverLoop has forgotten the sign-in. Google still has it, because Colab would end with it."}`;

    case "post-change": {
      const { action: _, id, ...patch } = a;
      const post = await changePost(o.posts.context, id, patch);
      return post.state === "sent" ? "Changed on YouTube." : "Saved.";
    }

    case "post-yes": {
      const post = o.posts.approve(a.id, a.when);
      return post.when ? "On its way to YouTube, which publishes it at the time you chose." : "On its way to YouTube.";
    }

    case "post-drop":
      dropPost(paths, a.id);
      return "Left out. Nothing was posted.";

    case "post-back":
      await takeBack(o.posts.context, a.id);
      return "It is back with the videos to check.";

    case "script-yes":
      markScripts(paths, [readScript(paths, a.id).id], "approved");
      o.recount();
      return "Approved.";

    case "script-back":
      markScripts(paths, [readScript(paths, a.id).id], "read");
      o.recount();
      return "It is back with the scripts to read.";

    case "script-drop":
      markScripts(paths, [readScript(paths, a.id).id], "dropped");
      o.recount();
      return "Left out. Nothing is made from it.";

    case "script-tell": {
      const script = readScript(paths, a.id);
      await messageSession(client, atWorkOn(o, script.from.topic).id, `${aboutThe("script", script.title, script.from.name)}${a.text}`, { now: false });
      markScripts(paths, [script.id], "changing");
      return "Sent. The manager reads it at its next step.";
    }

    case "script-make": {
      const first = readScript(paths, a.ids[0]!);
      const s = atWorkOn(o, first.from.topic);
      if (o.approval(first.from.topic) === "needed") throw new Error("the team is still planning, and has only the money for that. You can let it make the video when it has stopped");
      const scripts = scriptsFor(o, first.from.topic, a.ids);
      await messageSession(client, s.id, approvedText(scripts, o.timeZone), { now: false });
      markScripts(paths, a.ids, "making");
      return "Sent. The manager reads it at its next step.";
    }

    case "note-add":
      addIdea(paths, readFloor(paths, a.floor).id, a.title);
      return "Written down.";

    case "note-drop":
      dropIdea(paths, a.id);
      return "Taken off the list.";

    case "open-results":
      for (const s of o.sessions.filter((x) => x.topic === a.topic)) {
        if (!(await downloadOutputs(client, paths, a.topic, s.id)).length) continue;
        const folder = join(projectStateDir(paths, a.topic), "sessions", s.id, "outputs");
        o.open(folder);
        return `Opened ${folder}`;
      }
      return "The team has not made any pictures or files yet.";

    case "result-seen":
      o.results.seen(a.session);
      return "";

    case "schedule-on":
      if (!requireTopic(a.topic, paths).config.schedule.enabled) {
        throw new Error(`automatic sessions are switched off in building/topics/${a.topic}/everloop.yaml. To allow them, set enabled to true under schedule in that file`);
      }
      return o.run(["schedule", a.topic, "--apply", "--yes"]);

    case "pause":
      await o.run([a.paused ? "pause" : "resume", a.topic]);
      return a.paused ? `${a.topic} is paused: no new sessions until you resume it. A session that is running goes on.` : `${a.topic} can start sessions again.`;

    case "sync":
      return o.run(["sync", a.topic]);

    case "account-key":
      return o.useKey(a.of, a.key);

    case "account-forget":
      o.forgetKey(a.of);
      return "The key is removed from this computer.";

    case "account-sign-in":
      await o.signInToAnthropic();
      return "You are signed in to Anthropic.";

    case "backup-key":
      return o.backups.connect(a.key);

    case "backup-forget":
      o.backups.disconnect();
      return "Disconnected. Your backups stay on GitHub.";

    case "backup-make":
      return o.backups.make(a.looks);
  }
}

/** What the owner wants from the next session on. */
async function steer(o: Office, topic: string, text: string, write = addDirection): Promise<void> {
  const direction = write(requireTopic(topic, o.paths).dir, text);
  if (readState(o.paths, topic).memory_store_id) await o.memory(topic).write(DIRECTION_PATH, direction);
}

const named = (files: string[]) => files.map((f) => `\`${f}\``).join(", ");

/** What the team is told about the design that the owner chose. */
const theDesign = (name: string, pictures: string[]) =>
  `I choose the design "${name}" (${named(pictures)}). Build it now, the way the pictures show it. First put what it has to do onto the checklist in \`plan.md\`. This takes the place of what I said about making only the design.`;

/** The page may show a session that has ended meanwhile, or another one. */
function running(o: Office, id: string) {
  const s = o.sessions.find((x) => x.id === id && isActive(x));
  if (!s) throw new Error("that session is not running any more");
  return s;
}

/** The session that works on a job. */
function atWorkOn(o: Office, topic: string) {
  const s = o.sessions.find((x) => x.topic === topic && isActive(x));
  if (!s) throw new Error("the team has stopped meanwhile. Open the page again to go on");
  return s;
}

/** So that the team knows which one is meant. */
const aboutThe = (what: "video" | "script", title: string, file: string) => `This is about the ${what} "${title}", which you handed in as \`${file}\`. Hand in the new one under the same name. `;

/** The scripts with these ids, which have to belong to one job. */
function scriptsFor(o: Office, topic: string, ids: string[]) {
  const scripts = ids.map((id) => readScript(o.paths, id));
  if (scripts.some((s) => s.from.topic !== topic)) throw new Error("these scripts belong to different jobs");
  return scripts;
}

async function getReady(o: Office, topic: string, withoutPublishing: boolean): Promise<LoadedProject> {
  if (o.runningOn(topic)) throw new Error("the team is working on that already. Two sessions at once would write the same notes");
  const project = requireTopic(topic, o.paths);
  const { publishing } = o.ready(topic);
  if (publishing && !withoutPublishing) throw new Error(publishing);
  await wake(o, topic);
  return project;
}

/** Switching to a topic ends its pause. What runs beside the topic needs no switch, so it has to be allowed again. */
async function wake(o: Office, topic: string): Promise<void> {
  const st = readState(o.paths, topic);
  if (o.isBeside(topic) && st.paused && !st.deployment_id) await o.run(["resume", topic]);
}

async function idea(o: Office, id: string) {
  const text = await o.memory(EXPLORATION_TOPIC).read(IDEAS_PATH);
  const found = text === null ? undefined : parseIdeas(text).ideas.find((i) => i.id === id);
  if (!found) throw new Error(`${id} is not on the list any more`);
  return found;
}

async function repositoryProblem(url: string): Promise<string | null> {
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url)) return "the address should look like https://github.com/you/bakery-site";
  const problem = (await checkResultsRepository(url, "main", process.env.EVERLOOP_GITHUB_TOKEN, "EVERLOOP_GITHUB_TOKEN")).find((f) => f.ok === false);
  return problem ? problem.message.replace(/^results repository: /, "") : null;
}
