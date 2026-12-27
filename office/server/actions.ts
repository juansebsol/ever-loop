import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { ACCOUNTS } from "../../src/accounts.ts";
import { answerBuild, continueSession, downloadOutputs, isActive, messageSession, raiseCap, startSession, stopSession, wrapUpRunning, WRAP_UP_USD } from "../../src/anthropic/sessions.ts";
import { choosePlan, chooseFloors, saveKey } from "../../src/colab/connection.ts";
import { stopAll } from "../../src/colab/machines.ts";
import { PLAN_IDS, type PlanId } from "../../src/colab/plans.ts";
import { createBuild, filesDir, nameProblem } from "../../src/builds.ts";
import { requireTopic, resultsToken } from "../../src/cli/commands.ts";
import type { LoadedProject } from "../../src/config/load.ts";
import { checkResultsRepository } from "../../src/github.ts";
import { DIRECTION_PATH } from "../../src/memory/layout.ts";
import { projectStateDir } from "../../src/paths.ts";
import { allowPhone } from "../../src/budget/phone.ts";
import { changeLimits, closeFloorSafely, phoneMoney } from "../../src/building.ts";
import { ABILITIES, EFFORT_LEVELS, MODEL_IDS, READY_MADE, skillId } from "../../src/config/schema.ts";
import { addAgent, addFloor, changeAgent, changeFloor, openFloor, readFloor, removeAgent, TEAMS, type TeamKind } from "../../src/floors.ts";
import { addRule, ensureRules, listRules, removeRule } from "../../src/rules.ts";
import { ROLES } from "../../src/anthropic/resources.ts";
import { changeChannel, connect, saveKey as saveChannelKey, useOtherKey } from "../../src/posts/channel.ts";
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
  z.object({ action: z.literal("start"), topic: name, note, ...spend }),
  z.object({ action: z.literal("continue"), session: z.string(), wrapUp: z.boolean(), note, usd: spend.usd, overDaily: spend.overDaily }),
  z.object({ action: z.literal("answer"), build: name, kind: z.enum(["approve", "change", "more"]), note, /** The video that should change. */ post: z.string().optional(), ...spend }),
  z.object({ action: z.literal("add-floor"), name: text(40).min(2, "give it a name first"), kind: z.enum(Object.keys(TEAMS) as [TeamKind, ...TeamKind[]]) }),
  z.object({ action: z.literal("change-floor"), floor: name, name: text(40).optional(), houseRules: text(8000).optional(), sessionUsd: limit }),
  z.object({ action: z.literal("close-floor"), floor: name }),
  z.object({ action: z.literal("open-floor"), floor: name }),
  z.object({ action: z.literal("hire"), floor: name, like: z.enum(READY_MADE).optional(), ...describes, ...thinks }),
  z.object({ action: z.literal("change-agent"), floor: name, agent, ...describes, name: describes.name.optional(), model: thinks.model.optional(), effort: thinks.effort.optional() }),
  z.object({ action: z.literal("dismiss"), floor: name, agent }),
  z.object({ action: z.literal("limits"), sessionUsd: z.number(), dailyUsd: z.number(), monthlyUsd: z.number() }),
  z.object({ action: z.literal("new-build"), floor: name.optional(), name, goal: text(20_000).min(20, "please say a little more, in a sentence or two"), repository: z.string().optional(), askFirst: z.boolean() }),
  z.object({ action: z.literal("update-team"), topic: name }),
  z.object({ action: z.literal("mark-idea"), id: z.string(), verdict: z.enum(["more", "no"]).nullable(), note }),
  z.object({ action: z.literal("idea-to-topic"), id: z.string() }),
  z.object({ action: z.literal("new-topic"), name, goal: text(4000).min(20, "please say a little more, in a sentence or two") }),
  z.object({ action: z.literal("switch-topic"), topic: name }),
  z.object({ action: z.literal("steer"), topic: name, text: text(20_000).min(1) }),
  z.object({ action: z.literal("add-rule"), role: z.enum(ROLES), text: text(2000).min(1) }),
  z.object({ action: z.literal("remove-rule"), role: z.enum(ROLES), index: z.number().int().min(0), rule: z.string() }),
  z.object({ action: z.literal("open-rules"), role: z.enum(ROLES) }),
  z.object({ action: z.literal("open-build-files"), build: name }),
  z.object({ action: z.literal("preview"), build: name }),
  z.object({ action: z.literal("open-preview"), build: name }),
  z.object({ action: z.literal("gpu-key"), file: z.string().max(20_000, "that is not the file from Google") }),
  z.object({ action: z.literal("gpu-plan"), plan: z.enum(PLAN_IDS as [PlanId, ...PlanId[]]), units: z.number(), limit: z.number() }),
  z.object({ action: z.literal("gpu-floors"), floors: z.array(name).max(50) }),
  z.object({ action: z.literal("gpu-try") }),
  z.object({ action: z.literal("gpu-stop") }),
  z.object({ action: z.literal("gpu-disconnect") }),
  z.object({ action: z.literal("channel-key"), file: z.string().max(20_000, "that is not the file from Google") }),
  z.object({ action: z.literal("channel-other-key") }),
  z.object({ action: z.literal("channel-connect"), aDay, floors: z.array(name).max(50) }),
  z.object({ action: z.literal("channel-change"), aDay: aDay.optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "that is not a time").optional(), kids: z.boolean().optional(), unasked: z.boolean().optional(), floors: z.array(name).max(50).optional() }),
  z.object({ action: z.literal("channel-disconnect") }),
  z.object({ action: z.literal("post-change"), id: z.string(), title: text(300).optional(), description: text(10_000).optional(), privacy: z.enum(["public", "unlisted", "private"]).optional(), ai: z.boolean().optional(), when: time.optional() }),
  z.object({ action: z.literal("post-yes"), id: z.string(), when: time }),
  z.object({ action: z.literal("post-drop"), id: z.string() }),
  z.object({ action: z.literal("post-back"), id: z.string() }),
  z.object({ action: z.literal("phone-pass"), floor: name, message: z.string(), session: z.string(), text: text(4000).min(1, "say what the manager should know") }),
  z.object({ action: z.literal("phone-money"), usd: z.number().min(0.5).max(20) }),
  z.object({ action: z.literal("voice-key"), key: text(200).min(8, "paste the key from ElevenLabs first").regex(/^[\w-]+$/, "that is not a key from ElevenLabs") }),
  z.object({ action: z.literal("voice-forget") }),
  z.object({ action: z.literal("voice-free") }),
  z.object({ action: z.literal("voice-choose"), floor: name, who: text(80), voice: text(100) }),
  z.object({ action: z.literal("open-results"), topic: name }),
  z.object({ action: z.literal("schedule-on"), topic: name }),
  z.object({ action: z.literal("pause"), topic: name, paused: z.boolean() }),
  z.object({ action: z.literal("sync"), topic: name }),
  z.object({ action: z.literal("account-key"), of: z.enum(ACCOUNTS), key: text(500).min(8, "that is too short for a key").regex(/^[\w.-]+$/, "that is not a key") }),
  z.object({ action: z.literal("account-forget"), of: z.enum(ACCOUNTS) }),
  z.object({ action: z.literal("account-sign-in") }),
]);

export type Action = z.input<typeof actionSchema>;

const usd = (n: number) => `$${n.toFixed(2)}`;

const LATER = "The team gets it in a free update, offered before its next session.";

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
      const { noGpu } = await startSession({ client, paths, project, fetcher: o.colab.fetcher, note: a.note || undefined, resultsToken: resultsToken(project), capUsd: a.usd, ignoreDaily: a.overDaily });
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
      const video = a.post ? readPost(paths, a.post) : null;
      const note = video?.from ? `This is about the video "${video.title}", which you handed in as \`${video.from.name}\`. Hand in the new one under the same name. ${a.note}` : a.note;
      await answerBuild({ client, paths, project, kind: a.kind, note: note || undefined, usd: a.usd, resultsToken: resultsToken(project), ignoreDaily: a.overDaily });
      if (video) askedForChanges(paths, video.id);
      return `The team is at work, for up to ${usd(a.usd)}. You can close this page at any time.`;
    }

    case "new-build": {
      const problem = nameProblem(paths, a.name) ?? (a.repository ? await repositoryProblem(a.repository) : null);
      if (problem) throw new Error(problem);
      createBuild(paths, { name: a.name, floor: a.floor, goal: a.goal, repository: a.repository || undefined, askFirst: a.askFirst });
      return `${a.name} is saved. Nothing has started yet.`;
    }

    case "add-floor": {
      const f = addFloor(paths, a.name, a.kind);
      return `${f.name} is there. It costs nothing until its team works.`;
    }

    case "change-floor": {
      const f = changeFloor(paths, a.floor, { name: a.name, houseRules: a.houseRules, sessionUsd: a.sessionUsd });
      return a.houseRules !== undefined ? `Saved. ${LATER}` : a.name !== undefined ? `It is called ${f.name} now.` : "Saved. It counts from the next start on.";
    }

    case "close-floor": {
      const f = readFloor(paths, a.floor);
      return closeFloorSafely(paths, a.floor, o.sessions) === "removed" ? `${f.name} is removed.` : `${f.name} is closed. Everything it made is kept, and you can open it again.`;
    }

    case "open-floor":
      return `${openFloor(paths, a.floor).name} is open again.`;

    case "hire": {
      const { floor, id } = addAgent(paths, a.floor, { name: a.name, like: a.like, job: a.job, can: a.can, count: a.count, model: a.model, effort: a.effort, skills: a.skills });
      return `${floor.agents[id]!.name} works on ${floor.name} now. ${LATER}`;
    }

    case "change-agent":
      changeAgent(paths, a.floor, a.agent, { name: a.name, job: a.job, can: a.can, count: a.count, model: a.model, effort: a.effort, skills: a.skills });
      return `Saved. ${LATER}`;

    case "dismiss": {
      const who = readFloor(paths, a.floor).agents[a.agent]?.name ?? a.agent;
      removeAgent(paths, a.floor, a.agent);
      return `${who} left. What it did is kept.`;
    }

    case "limits":
      changeLimits(paths, { sessionUsd: a.sessionUsd, dailyUsd: a.dailyUsd, monthlyUsd: a.monthlyUsd });
      return "Your spending limits are saved. They count from the next start on.";

    case "update-team":
      await o.run(["provision", a.topic]);
      if (o.teamNeeds(requireTopic(a.topic, paths))) throw new Error("the team is still not up to date");
      return "The team is up to date.";

    case "mark-idea": {
      const mark = await markIdea(o.memory(EXPLORATION_TOPIC), await idea(o, a.id), a.verdict, a.note);
      return mark ? "Saved. The next exploring session reads it first." : "Your mark is removed.";
    }

    case "idea-to-topic": {
      const { slug } = await idea(o, a.id);
      await o.run(["topic", "new", "--from", a.id]);
      return `The topic ${slug} is created. Switch to it when you want the team to work on it.`;
    }

    case "new-topic":
      await o.run(["topic", "new", a.name, "--goal", a.goal]);
      return `The topic ${a.name} is created. Switch to it when you want the team to work on it.`;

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

    case "gpu-key":
      saveKey(paths, a.file);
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
      await o.disconnectGoogle();
      return "Disconnected. Google and Anthropic have forgotten the sign-in.";

    case "channel-key":
      saveChannelKey(paths, a.file);
      return "The key is saved on this computer.";

    case "channel-other-key":
      useOtherKey(paths);
      return "The key is saved on this computer.";

    case "channel-connect":
      for (const id of a.floors) readFloor(paths, id);
      connect(paths, { a_day: a.aDay, floors: a.floors });
      void o.posts.look();
      return "YouTube is connected.";

    case "channel-change":
      for (const id of a.floors ?? []) readFloor(paths, id);
      changeChannel(paths, Object.fromEntries(Object.entries({ a_day: a.aDay, time: a.time, kids: a.kids, unasked: a.unasked, floors: a.floors }).filter(([, v]) => v !== undefined)));
      return a.floors ? `Saved. ${LATER}` : "Saved.";

    case "channel-disconnect":
      await o.posts.disconnect();
      return "Disconnected. Google has forgotten the sign-in.";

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

    case "open-results":
      for (const s of o.sessions.filter((x) => x.topic === a.topic)) {
        if (!(await downloadOutputs(client, paths, a.topic, s.id)).length) continue;
        const folder = join(projectStateDir(paths, a.topic), "sessions", s.id, "outputs");
        o.open(folder);
        return `Opened ${folder}`;
      }
      return "The team has not made any pictures or files yet.";

    case "schedule-on":
      if (!requireTopic(a.topic, paths).config.schedule.enabled) {
        throw new Error(`automatic sessions are switched off in topics/${a.topic}/everloop.yaml. To allow them, set enabled to true under schedule in that file`);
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
  }
}

/** What the owner wants from the next session on. */
async function steer(o: Office, topic: string, text: string, write = addDirection): Promise<void> {
  const direction = write(requireTopic(topic, o.paths).dir, text);
  if (readState(o.paths, topic).memory_store_id) await o.memory(topic).write(DIRECTION_PATH, direction);
}

/** The page may show a session that has ended meanwhile, or another one. */
function running(o: Office, id: string) {
  const s = o.sessions.find((x) => x.id === id && isActive(x));
  if (!s) throw new Error("that session is not running any more");
  return s;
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
