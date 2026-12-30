import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { changesSince } from "../src/anthropic/changes.ts";
import { provision, renderAgentPrompt, staleResources } from "../src/anthropic/provision.ts";
import { agentIds, buildAgentParams, buildEnvironmentParams } from "../src/anthropic/resources.ts";
import { answerBuild, continueSession, startSession } from "../src/anthropic/sessions.ts";
import { listLabSessions } from "../src/budget/ledger.ts";
import { approvalOf, changeSpeaks, createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { addFloor, changeAgent, readFloor } from "../src/floors.ts";
import { connectMedia, connectVoices, disconnectMedia, disconnectVoices, limitMedia, listVoices, mediaStep, readMedia, servicesOn, useMediaKey, usualSpeaks, voicesOn } from "../src/media/connection.ts";
import { OFFER_IDS, offerOf, reach, TRY_USD, USUAL } from "../src/media/offers.ts";
import { asksWhoSpeaks, chooseMediaPeople, mediaPeople } from "../src/media/people.ts";
import { ALLOWANCE_PATH, hearVoice, mediaUse, newAllowance, readMediaUse, renderAllowance, tryMedia, worthReading } from "../src/media/use.ts";
import { alsoAt, LETTERS_PER_START, type Speaks, type Voice } from "../src/media/voices.ts";
import { PLAN_PATH, renderObjective } from "../src/memory/layout.ts";
import { readState } from "../src/state.ts";
import { paths } from "../src/paths.ts";
import { fakeClient, fakeSession } from "./fake-client.ts";
import { fakeElevenLabs } from "./fake-elevenlabs.ts";
import { fakeGoogle, MADE, wav } from "./fake-google.ts";
import { copyWorkspace, ROOT } from "./helpers.ts";

const TZ = "UTC";

function lab() {
  const f = fakeClient();
  const g = fakeGoogle();
  const xi = fakeElevenLabs();
  const p = paths(copyWorkspace({ harness: false }));
  const fetcher = ((url: string, init?: RequestInit) => (/googleapis\.com$/.test(new URL(url).hostname) ? g : xi).fetcher(url, init)) as typeof fetch;
  return { ...f, g, xi, p, o: { client: f.client, paths: p, fetcher } };
}

async function connected(limit = 25) {
  const l = lab();
  await useMediaKey(l.o, "good-key");
  limitMedia(l.p, limit);
  await connectMedia(l.o);
  return l;
}

/** A floor for videos with one job, whose team is set up. */
async function studio(l: Awaited<ReturnType<typeof connected>>, askFirst = false, speaks?: Speaks) {
  if (!mediaPeople(l.p).some((x) => x.agent === "generative-artist")) addFloor(l.p, "Studio", "production");
  createBuild(l.p, { name: "tour-video", goal: "A short video about the office.", floor: "studio", askFirst, speaks });
  const project = () => loadProject(l.p, "tour-video");
  await provision({ client: l.client, paths: l.p, project: project() });
  const start = (mediaUsd?: number) => startSession({ ...l.o, project: project(), capUsd: 5, mediaUsd });
  const allowance = () => JSON.parse(l.memories.get(ALLOWANCE_PATH)!.content);
  const created = () => l.calls.findLast((c) => c.op === "sessions.create")!.params;
  /** The session exists now. Its first message was already sent with it. */
  const runs = (status = "running", cents = "100") => {
    const old = l.sessions.find((s) => s.id === "sesn_new");
    if (old) return void Object.assign(old, { status, usage: { list_cost: { amount: cents } } });
    l.sessions.push(fakeSession({ id: "sesn_new", status, agent: { id: "agent_manager", version: 1 }, metadata: created().metadata, budget: { max_list_cost: { amount: "500" } } }));
  };
  const made = (calls: object[]) => {
    l.files.splice(0);
    const content = JSON.stringify({ calls });
    l.files.push({ id: `file_${Math.random()}`, filename: "media-use.json", content, size_bytes: content.length, created_at: new Date().toISOString(), downloadable: true });
  };
  return { project, start, allowance, created, runs, made };
}

const call = (id: string, allowance: string, patch: object = {}) => ({ id, allowance, at: new Date().toISOString(), with: "omni-720p", seconds: 6, usd: 0.417, file: "01.mp4", ...patch });
const secrets = (l: ReturnType<typeof lab>) => JSON.stringify([...l.memories.values()]) + JSON.stringify(l.calls.filter((c) => !c.op.startsWith("vaults.")));

test("connecting tries the key first, and keeps it where only the owner can read it", async () => {
  const l = lab();
  const step = () => mediaStep(readMedia(l.p));
  await assert.rejects(useMediaKey(l.o, "wrong-key"), /does not accept this key/);
  assert.deepEqual([step(), existsSync(join(l.p.state, "media.json"))], ["key", false]);
  assert.throws(() => limitMedia(l.p, 25), /enter a key/);
  await useMediaKey(l.o, "good-key");
  assert.equal(step(), "limit");
  await assert.rejects(connectMedia(l.o), /choose the most/);
  assert.throws(() => limitMedia(l.p, 0), /between \$1/);
  limitMedia(l.p, 25);
  assert.equal(step(), "people");
  assert.equal(l.calls.length, 0, "nothing is given to Anthropic before the owner chose");
  assert.deepEqual(servicesOn(l.p), []);
  await connectMedia(l.o);
  assert.deepEqual([step(), servicesOn(l.p)], ["ready", ["google"]]);
  assert.equal(statSync(join(l.p.state, "media.json")).mode & 0o777, 0o600);
  const { auth } = l.calls.find((c) => c.op.startsWith("vaults.credentials.create"))!.params;
  assert.deepEqual([auth.type, auth.networking.allowed_hosts, auth.injection_location], ["environment_variable", ["generativelanguage.googleapis.com"], { header: true }]);

  l.g.studio.key = "next-key";
  await assert.rejects(useMediaKey(l.o, "bad-one"), /does not accept/);
  assert.equal(readMedia(l.p).google!.key, "good-key", "one that works is not lost");
  await useMediaKey(l.o, "next-key");
  assert.match(l.ops().at(-1)!, /^vaults\.credentials\.update/);
  assert.equal(readMedia(l.p).google!.limit, 25);

  await disconnectMedia(l.o);
  assert.deepEqual([step(), l.ops().at(-1)], ["key", "vaults.delete vlt_1"]);
  assert.ok(l.g.calls.every((c) => !c.includes("key")), "the key is never in an address");
});

test("trying it makes one picture, counts it, and asks nobody but Google", async () => {
  const l = await connected();
  const o = { ...l.o, sessions: [], timeZone: TZ };
  assert.equal(readFileSync(await tryMedia(o), "utf8"), MADE.image);
  assert.deepEqual(l.g.studio.asked[0].response_format, { type: "image", mime_type: "image/jpeg", aspect_ratio: "16:9", image_size: "1K" });
  assert.ok(TRY_USD < 0.04, "the cheapest there is");
  const use = mediaUse(l.p, [], TZ);
  assert.deepEqual([use.used, use.byKind.pictures, use.by], [TRY_USD, { usd: TRY_USD, many: 1 }, [{ topic: null, usd: TRY_USD }]]);
  l.g.studio.refuse = [402];
  await assert.rejects(tryMedia(o), /credits at Google are used up/);
  assert.equal(mediaUse(l.p, [], TZ).used, TRY_USD, "what Google refuses costs nothing");
  limitMedia(l.p, 1);
  assert.equal(mediaUse(l.p, [], TZ, { now: new Date(Date.now() + 40 * 86_400_000) }).left, 1, "a new month begins at nothing");
});

test("agents get it only where the owner chose, and nobody else's instructions change", async () => {
  const l = lab();
  addFloor(l.p, "Studio", "production");
  createBuild(l.p, { name: "tour-video", goal: "A short video about the office.", floor: "studio" });
  const all = (name: string) => {
    const project = loadProject(l.p, name);
    return JSON.stringify([buildEnvironmentParams(project.config), ...agentIds(project.config).map((id) => buildAgentParams(project.config, id, renderAgentPrompt(l.p, project, id)))]);
  };
  const before = [all("tour-video"), all("video-upscaling")];
  assert.doesNotMatch(before.join(), /media\.py|AI clips, pictures and music|media\.json/);
  await useMediaKey(l.o, "good-key");
  limitMedia(l.p, 25);
  await connectMedia(l.o);
  assert.deepEqual([all("tour-video"), all("video-upscaling")], before, "connecting alone changes nobody");

  assert.deepEqual(mediaPeople(l.p).filter((x) => x.suits).map((x) => `${x.floor}/${x.agent}`), ["websites/designer", "studio/generative-artist"]);
  assert.ok(!mediaPeople(l.p).some((x) => x.floor === "research" || x.agent === "script-writer"), "it takes programs");
  chooseMediaPeople(l.p, mediaPeople(l.p).filter((x) => x.suits));
  assert.deepEqual(readFloor(l.p, "studio").agents["generative-artist"]!.media, USUAL);
  assert.equal(all("video-upscaling"), before[1]);
  const project = loadProject(l.p, "tour-video");
  const says = (id: string) => renderAgentPrompt(l.p, project, id);
  assert.match(says("generative-artist"), /python3 \/mnt\/session\/uploads\/media\.py[\s\S]*Gemini Omni 1\.2 Flash \(720p\), \$0\.07 a second/);
  assert.match(says("manager"), /\*\*Generative Artist\*\* makes clips with/);
  assert.doesNotMatch(says("video-editor"), /media\.py/);

  changeAgent(l.p, "studio", "generative-artist", { media: { pictures: "banana-4k" } });
  const some = renderAgentPrompt(l.p, loadProject(l.p, "tour-video"), "generative-artist");
  assert.match(some, /no service for clips and music/);
  assert.doesNotMatch(some, /look at several single frames|--with omni/i);
  assert.throws(() => changeAgent(l.p, "studio", "manager", { media: USUAL }), /manager/);
  chooseMediaPeople(l.p, []);
  assert.equal(all("tour-video"), before[0], "word for word as before");
  assert.equal(readFloor(l.p, "studio").agents["generative-artist"]!.media, undefined);
  assert.deepEqual(readFloor(l.p, addFloor(l.p, "Second studio", "production").id).agents["generative-artist"]!.media, USUAL, "a new team for videos has it at once");
});

test("a session gets the key's place and an amount, never the key", async () => {
  const l = await connected();
  const s = await studio(l);
  await assert.rejects(s.start(30), /only \$25\.00 of the \$25\.00/);
  await s.start(10);
  const sent = s.created();
  assert.deepEqual([sent.vault_ids, sent.metadata.everloop_media], [["vlt_1"], "on"]);
  assert.ok(sent.resources.some((r: any) => r.mount_path === "/media.py"));
  assert.deepEqual([s.allowance().usd, Object.keys(s.allowance().offers).toSorted()], [10, ["banana-1k", "lyria-4", "omni-720p"]]);
  assert.match(l.memories.get("/state/session-context.md")!.content, /up to \$10\.00 at Google for this session/);
  assert.doesNotMatch(secrets(l), /good-key/);

  s.runs();
  const sessions = () => listLabSessions(l.client, l.p);
  assert.deepEqual([mediaUse(l.p, await sessions(), TZ).reserved, mediaUse(l.p, await sessions(), TZ).left], [10, 15], "all of it counts while the team works");
  l.g.studio.key = "another";
  createBuild(l.p, { name: "second-video", goal: "Another short video.", floor: "studio" });
  await provision({ client: l.client, paths: l.p, project: loadProject(l.p, "second-video") });
  const second = (mediaUsd: number) => startSession({ ...l.o, project: loadProject(l.p, "second-video"), capUsd: 1, mediaUsd });
  await assert.rejects(second(16), /only \$15\.00 of the \$25\.00/);
  await assert.rejects(second(5), /does not accept this key/, "found out before the team needs it");
  await second(0);
  const { memory_store_id } = readState(l.p, "second-video");
  const notes = l.notes(memory_store_id!);
  assert.deepEqual([s.created().vault_ids, JSON.parse(notes.get(ALLOWANCE_PATH)!.content).usd, s.allowance().usd], [undefined, 0, 10], "each video has notes of its own");
  assert.match(notes.get("/state/session-context.md")!.content, /nothing in this session/);
});

test("what was made is counted by our own prices, and the rest is free again when the session has ended", async () => {
  const l = await connected();
  const s = await studio(l);
  await s.start(10);
  s.runs();
  const { id } = s.allowance();
  const read = async () => {
    const sessions = await listLabSessions(l.client, l.p);
    await readMediaUse({ client: l.client, paths: l.p, sessions });
    const u = mediaUse(l.p, sessions, TZ);
    return [Math.round(u.used * 1000) / 1000, Math.round(u.reserved * 1000) / 1000];
  };
  s.made([call("a", id), call("b", id, { usd: 0.0001 }), call("c", id, { with: "banana-1k", seconds: null, usd: 0.0336 })]);
  assert.deepEqual(await read(), [0.868, 9.132], "a price in the list is not believed");
  s.made([call("a", id), call("b", id, { usd: 0 }), call("c", id, { with: "banana-1k", seconds: null, usd: 0.0336 })]);
  assert.deepEqual(await read(), [0.451, 9.549], "one that was refused after all costs nothing");
  s.runs("idle");
  assert.deepEqual(await read(), [0.451, 9.549], "files can appear a little later");
  Object.assign(l.sessions.at(-1)!, { created_at: new Date(Date.now() - 600_000).toISOString() });
  assert.deepEqual(await read(), [0.451, 0]);
  assert.equal(worthReading(l.p, await listLabSessions(l.client, l.p)), false);

  await continueSession({ ...l.o, project: s.project(), addUsd: 1 });
  assert.ok(Math.abs(s.allowance().usd - 9.54) < 0.011, "it goes on with what was left");
  assert.match(JSON.stringify(l.calls.findLast((c) => c.op === "events.send sesn_new")!.params), /AI clips, pictures and music: up to \$9\.5/);
  s.made([{ nonsense: true }]);
  s.runs("idle", "150");
  const [, reserved] = await read();
  assert.ok(reserved! > 9, "a list that cannot be read keeps counting as spent");
});

test("the amount is chosen with the plan, and a yes is not given when it cannot be paid", async () => {
  const l = await connected();
  const s = await studio(l, true);
  await s.start();
  assert.deepEqual([s.created().vault_ids, s.allowance().usd], [["vlt_1"], 0], "so that the same session can get some later");
  assert.match(l.memories.get("/state/session-context.md")!.content, /nothing while you plan/);
  s.runs("idle", "50");
  l.memories.set(PLAN_PATH, { id: "mem_plan", path: PLAN_PATH, content: "# Plan\n\n## Done means\n\n- [ ] A video\n" });
  const answer = (mediaUsd: number) => answerBuild({ ...l.o, project: s.project(), kind: "approve", usd: 3, mediaUsd });
  await assert.rejects(answer(40), /only \$25\.00/);
  assert.equal(approvalOf(s.project()), "needed");
  const r = await answer(10);
  assert.deepEqual([r.continued, s.allowance().usd, approvalOf(s.project())], [true, 10, "given"]);
  assert.match(JSON.stringify(l.calls.findLast((c) => c.op === "events.send sesn_new")!.params), /up to \$10\.00 at Google/);
});

test("a session that began without the key gets a new one instead", async () => {
  const l = await connected();
  const s = await studio(l);
  await s.start(0);
  assert.equal(s.created().vault_ids, undefined);
  s.runs("idle", "50");
  await assert.rejects(continueSession({ ...l.o, project: s.project(), addUsd: 1, mediaUsd: 5 }), /Start a new one/);
  const r = await answerBuild({ ...l.o, project: s.project(), kind: "change", note: "Better clips", usd: 2, mediaUsd: 5 });
  assert.equal(r.continued, false);
  assert.deepEqual([s.created().vault_ids, s.allowance().usd], [["vlt_1"], 5]);
});

test("another choice is named to whoever continues, and the team is updated for it", async () => {
  const l = await connected();
  const s = await studio(l);
  await s.start(5);
  l.sessions.push(fakeSession({ id: "sesn_new", agent: l.snapshot("agent_manager"), metadata: s.created().metadata }));
  changeAgent(l.p, "studio", "generative-artist", { media: { ...USUAL, clips: "omni-1080p" } });
  assert.ok(staleResources(l.p, s.project()).length > 0);
  assert.match(JSON.stringify(await changesSince(l.client, l.p, s.project(), "sesn_new")), /another choice for AI clips, pictures and music/);
  changeAgent(l.p, "studio", "generative-artist", { media: {} });
  assert.match(JSON.stringify(await changesSince(l.client, l.p, s.project(), "sesn_new")), /no AI clips, pictures or music any more/);
});

// ---------------------------------------------------------------------------
// Who speaks

const KORE: Voice = { service: "google", id: "Kore", name: "Kore" };
const ADA: Voice = { service: "elevenlabs", id: "v1", name: "Ada" };

test("a narrator and the clips' own sound are two different jobs, and the notes of the job say which it is", async () => {
  const l = await connected();
  const s = await studio(l);
  const says = (id: string) => renderAgentPrompt(l.p, s.project(), id);
  const team = agentIds(s.project().config);
  const before = team.map(says);
  const notes = () => renderObjective(s.project().config);
  for (const id of team) assert.match(says(id), /If it says nothing about that, the owner did not choose[\s\S]*When a narrator speaks[\s\S]*When the clips speak/, id);
  assert.match(says("generative-artist"), /media\.py speak --out voice\/03/);
  assert.doesNotMatch(says("script-writer"), /media\.py/, "only who makes clips makes the voice");
  assert.doesNotMatch(notes(), /Who speaks/);

  changeSpeaks(l.p, s.project(), KORE);
  assert.match(notes(), /## Who speaks in the videos\n\nA narrator/);
  assert.doesNotMatch(notes(), /Kore/, "the voice itself is in the allowance of the session");
  changeSpeaks(l.p, s.project(), "clips");
  assert.match(notes(), /## Who speaks in the videos\n\nThe clips/);
  assert.deepEqual(team.map(says), before, "another choice needs no new team");
  assert.match(readFileSync(join(l.p.builds, "tour-video", "everloop.yaml"), "utf8"), /^# A job for the team[\s\S]*speaks: clips/, "the rest of the file stays");
  assert.equal(usualSpeaks(l.p), "clips", "the next job begins with it");
  chooseMediaPeople(l.p, []);
  assert.doesNotMatch(team.map(says).join(), /Who speaks/, "without anybody who makes clips there is nothing to say");
});

test("only floors for videos are asked who speaks, once a service is there", async () => {
  const l = lab();
  addFloor(l.p, "Studio", "production");
  const asked = () => ["websites", "research", "studio"].filter((id) => asksWhoSpeaks(l.p, readFloor(l.p, id)));
  assert.deepEqual([asked(), usualSpeaks(l.p)], [[], null]);
  await useMediaKey(l.o, "good-key");
  limitMedia(l.p, 25);
  await connectMedia(l.o);
  chooseMediaPeople(l.p, mediaPeople(l.p));
  assert.deepEqual([asked(), (usualSpeaks(l.p) as Voice).id], [["studio"], "Charon"]);
});

test("the voices of ElevenLabs are there once their key is in the vault, and gone with it", async () => {
  const l = lab();
  await assert.rejects(connectVoices(l.o, l.xi.key), /connect Google first/);
  const m = await connected();
  assert.deepEqual([(await listVoices(m.o)).voices.length, voicesOn(m.p)], [30, ["google"]]);
  await assert.rejects(connectVoices(m.o, "wrong-key"), /does not accept the key/);
  assert.equal(readMedia(m.p).elevenlabs, undefined);
  await connectVoices(m.o, m.xi.key);
  const { op, params } = m.calls.findLast((c) => c.op.startsWith("vaults.credentials.create"))!;
  assert.deepEqual([op, params.auth.secret_name, params.auth.networking.allowed_hosts, params.auth.injection_location], ["vaults.credentials.create vlt_1", "EVERLOOP_ELEVENLABS", ["api.elevenlabs.io"], { header: true }]);
  const { voices, problem } = await listVoices(m.o);
  assert.deepEqual([voices.length, voices[0]!.name, voices[0]!.service, problem], [36, "Ada", "elevenlabs", null]);
  assert.deepEqual(usualSpeaks(m.p), ADA, "who connects it wants to use it");
  await disconnectVoices(m.o);
  assert.match(m.ops().at(-1)!, /^vaults\.credentials\.delete/);
  assert.deepEqual([voicesOn(m.p), readMedia(m.p).elevenlabs, (usualSpeaks(m.p) as Voice).service, servicesOn(m.p)], [["google"], undefined, "google", ["google"]]);
  assert.doesNotMatch(readFileSync(join(m.p.state, "media.json"), "utf8"), /xi_good/);
});

test("a voice is heard before it is chosen, and paid at most once", async () => {
  const l = await connected();
  const o = { ...l.o, sessions: [], timeZone: TZ };
  assert.deepEqual(await hearVoice(o, KORE), wav(2));
  assert.deepEqual(await hearVoice(o, KORE), wav(2));
  assert.equal(l.g.studio.asked.length, 1);
  const [asked] = l.g.studio.asked;
  assert.deepEqual([asked.model, asked.generation_config, asked.input[0].type], ["gemini-3.8-flash-tts", { speech_config: [{ voice: "Kore" }] }, "user_input"]);
  const { used, byKind } = mediaUse(l.p, [], TZ);
  assert.ok(used > 0 && used < 0.005 && byKind.voice.many === 2, String(used));
  await assert.rejects(hearVoice(o, { service: "google", id: "../../media.json" }), /not there any more/);
  await connectVoices(l.o, l.xi.key);
  assert.equal(String(await hearVoice(o, ADA)), "recording /v1.mp3");
  assert.equal(l.xi.said.length, 0, "a recording of ElevenLabs takes no credits");
});

test("a narrator from Google is paid from the job's amount, one from ElevenLabs is counted in letters", async () => {
  const l = await connected();
  const s = await studio(l, false, KORE);
  const context = () => l.memories.get("/state/session-context.md")!.content;
  await s.start(0);
  assert.deepEqual([s.created().vault_ids, s.allowance().usd], [undefined, 0]);
  await s.start(10);
  assert.deepEqual([s.allowance().voice.voice, s.allowance().voice.letters], ["Kore", undefined]);
  assert.match(context(), /paid from the same amount, about 3 cents for a minute/);

  await connectVoices(l.o, l.xi.key);
  changeSpeaks(l.p, s.project(), ADA);
  await s.start(0);
  assert.deepEqual([s.created().vault_ids, s.created().metadata.everloop_media, s.allowance().voice.letters], [["vlt_1"], "on", LETTERS_PER_START]);
  assert.match(context(), /but the narrator may read up to 10,000 letters at ElevenLabs/);
  assert.doesNotMatch(secrets(l), /xi_good/);
  s.runs();
  s.made([call("a", s.allowance().id, { with: "voice-elevenlabs", usd: 0, seconds: 31, letters: 480 }), call("b", s.allowance().id, { with: "voice-google", usd: 1, seconds: 60 })]);
  const sessions = await listLabSessions(l.client, l.p);
  await readMediaUse({ client: l.client, paths: l.p, sessions });
  const u = mediaUse(l.p, sessions, TZ);
  assert.deepEqual([u.letters, u.used, u.byKind.voice.many], [480, 0.027, 60]);

  await disconnectVoices(l.o);
  await assert.rejects(s.start(5), /Ada was to read the script.*ElevenLabs is not connected any more/);
});

test("another voice reaches the same session, unless its key came later", async () => {
  const l = await connected();
  const s = await studio(l, false, KORE);
  await s.start(5);
  s.runs("idle", "50");
  const goOn = () => continueSession({ ...l.o, project: s.project(), addUsd: 1 });
  const told = () => JSON.stringify(l.calls.findLast((c) => c.op === "events.send sesn_new")!.params);
  await goOn();
  assert.doesNotMatch(told(), /another voice/);
  changeSpeaks(l.p, s.project(), { service: "google", id: "Puck", name: "Puck" });
  await goOn();
  assert.match(told(), /chose another voice for the narrator/);
  assert.equal(s.allowance().voice.voice, "Puck");
  await goOn();
  assert.doesNotMatch(told(), /another voice/, "said once");

  await connectVoices(l.o, l.xi.key);
  Object.assign(l.sessions.at(-1)!, { created_at: new Date(Date.now() - 60_000).toISOString() });
  changeSpeaks(l.p, s.project(), ADA);
  await assert.rejects(goOn(), /connected after this session began/);
  const r = await answerBuild({ ...l.o, project: s.project(), kind: "change", note: "Use Ada", usd: 2 });
  assert.equal(r.continued, false, "a new session has the key");
});

test("a session that just goes on keeps the letters it had left, and a new yes gives all of them", async () => {
  const l = await connected();
  await connectVoices(l.o, l.xi.key);
  const s = await studio(l, false, ADA);
  await s.start(0);
  s.runs();
  s.made([call("a", s.allowance().id, { with: "voice-elevenlabs", usd: 0, seconds: 300, letters: 4000 }), call("b", s.allowance().id, { with: "voice-elevenlabs", usd: 0, seconds: 300, letters: 4500 })]);
  s.runs("idle", "50");
  const context = () => JSON.stringify(l.calls.findLast((c) => c.op === "events.send sesn_new")!.params);
  await continueSession({ ...l.o, project: s.project(), addUsd: 1 });
  assert.equal(s.allowance().voice.letters, 1500);
  assert.match(context(), /may read up to 1,500 letters/);
  await answerBuild({ ...l.o, project: s.project(), kind: "change", note: "Slower", usd: 1, mediaUsd: 0 });
  assert.equal(s.allowance().voice.letters, LETTERS_PER_START);
});

test("while the team plans, its narrator has nothing to read with", async () => {
  const l = await connected();
  const s = await studio(l, true, KORE);
  await s.start();
  assert.equal(s.allowance().voice, undefined);
  s.runs("idle", "50");
  l.memories.set(PLAN_PATH, { id: "mem_plan", path: PLAN_PATH, content: "# Plan\n\n## Done means\n\n- [ ] A video\n" });
  assert.equal((await answerBuild({ ...l.o, project: s.project(), kind: "approve", usd: 3, mediaUsd: 5 })).continued, true);
  assert.equal(s.allowance().voice.voice, "Kore");
});

test("a question about money names both services", () => {
  assert.deepEqual([alsoAt(0, KORE), alsoAt(10, KORE), alsoAt(0, ADA), alsoAt(10, ADA)], ["", ", and up to $10.00 at Google", ", and up to 10,000 letters at ElevenLabs", ", and up to $10.00 at Google and 10,000 letters at ElevenLabs"]);
});

test("amounts are said as something one can imagine", () => {
  assert.equal(reach(10, ["omni-720p"]), "about 145 seconds of clips");
  assert.match(reach(5, ["banana-1k"]), /pictures/);
  assert.equal(new Set(OFFER_IDS.map((id) => offerOf(id).kind)).size, 3);
});

// ---------------------------------------------------------------------------
// The program in the sandbox

const PYTHON = process.env.EVERLOOP_PYTHON ?? join(ROOT, ".venv", "bin", "python");
const skip = !existsSync(PYTHON) && "Python venv missing (npm run setup:python)";

/** Runs `tools/media.py` against the pretend services. */
async function sandbox(t: TestContext, usd: number, voice?: Voice) {
  const g = fakeGoogle();
  const xi = fakeElevenLabs();
  const { key } = xi;
  const dir = copyWorkspace({ harness: false });
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    // Without what Python adds by itself.
    const mine = Object.fromEntries(Object.entries(req.headers as Record<string, string>).filter(([k]) => !["host", "connection", "user-agent", "accept-encoding", "content-length"].includes(k)));
    const said = await (req.url!.startsWith("/v1/") ? xi : g).fetcher(`https://${req.url!.startsWith("/v1/") ? "api.elevenlabs.io" : "generativelanguage.googleapis.com"}${req.url}`, { method: req.method, headers: mine, body: body || undefined });
    res.writeHead(said.status, { "content-type": "application/json" }).end(Buffer.from(await said.arrayBuffer()));
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => server.close());
  writeFileSync(join(dir, "allowance.json"), renderAllowance({ ...newAllowance(usd, voice), id: "one" }, ["omni-720p", "banana-1k", "lyria-4"]));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const program = `import sys; sys.dont_write_bytecode = True; sys.path.insert(0, ${JSON.stringify(join(ROOT, "tools"))}); import media; sys.exit(media.main(sys.argv[1:], "${at}/v1beta", "allowance.json", "out/media-use.json", (0, 0), "${at}/v1"))`;
  const run = (...args: string[]) =>
    new Promise<{ code: number; said: string }>((done) => {
      execFile(PYTHON, ["-c", program, ...args], { cwd: dir, env: { ...process.env, EVERLOOP_GOOGLE_AI: "good-key", EVERLOOP_ELEVENLABS: key, TMPDIR: dir } }, (e, stdout, stderr) => done({ code: Number(e?.code ?? 0), said: stdout + stderr }));
    });
  const calls = () => JSON.parse(readFileSync(join(dir, "out/media-use.json"), "utf8")).calls as Array<{ usd: number; with: string; seconds: number | null; letters?: number }>;
  return { g, xi, dir, run, calls, file: (name: string) => readFileSync(join(dir, name), "utf8") };
}

test("the program makes all three kinds, and writes down what they cost", { skip }, async (t) => {
  const s = await sandbox(t, 2);
  assert.equal((await s.run("left")).said.trim(), "$2.00 of $2.00 left.");
  const picture = await s.run("picture", "--with", "banana-1k", "--shape", "9:16", "--out", "frames/01.jpg", "A quiet office at night");
  assert.deepEqual([picture.code, s.file("frames/01.jpg")], [0, MADE.image], picture.said);
  s.g.studio.slow = 1;
  const clip = await s.run("clip", "--with", "omni-720p", "--seconds", "6", "--shape", "9:16", "--first", "frames/01.jpg", "--out", "shots/01.mp4", "The lamp goes on");
  assert.deepEqual([clip.code, s.file("shots/01.mp4")], [0, MADE.video], clip.said);
  assert.match(clip.said, /6 seconds, .* \$0\.42\. \$1\.55 of \$2\.00 left/);
  assert.equal((await s.run("song", "--with", "lyria-4", "--out", "music.mp3", "Calm piano")).code, 0);
  const [, asked] = s.g.studio.asked;
  assert.deepEqual([asked.model, asked.generation_config.video_config.task, asked.input[0].type, asked.input[1].text], ["gemini-omni-1.2-flash", "image_to_video", "image", "The lamp goes on\n\nIn a single continuous shot, no scene cuts."]);
  assert.deepEqual(s.calls().map((c) => [c.with, c.usd]), [["banana-1k", 0.0336], ["omni-720p", 0.417], ["lyria-4", 0.1]]);
  assert.doesNotMatch(s.file("out/media-use.json"), /good-key|quiet office/);
});

test("a clip goes on by its number at Google, and counts for as many seconds as came back", { skip }, async (t) => {
  const s = await sandbox(t, 6);
  const clip = (out: string, seconds: number, ...more: string[]) => s.run("clip", "--with", "omni-720p", "--seconds", String(seconds), "--out", out, ...more);
  await clip("shots/01.mp4", 8, "--cuts", "[0-4s] A door. [4-8s] A hand on it.");
  assert.equal(s.g.studio.asked[0].input, "[0-4s] A door. [4-8s] A hand on it.", "with --cuts nobody asks for one shot");

  const whole = await clip("shots/01b.mp4", 6, "--go-on", "shots/01.mp4", "The door opens");
  assert.match(whole.said, /^shots\/01b\.mp4: 14 seconds, .* \$0\.97\. It has all of it, from the beginning of shots\/01\.mp4\./, whole.said);
  assert.deepEqual(s.g.studio.asked[1], {
    model: "gemini-omni-1.2-flash",
    previous_interaction_id: "v1_1",
    input: "The door opens\n\nIn a single continuous shot, no scene cuts.",
    response_format: { type: "video", duration: "6s", resolution: "720p", delivery: "uri" },
    generation_config: { video_config: { task: "extend" } },
  });
  s.g.studio.whole = false;
  assert.match((await clip("shots/01c.mp4", 10, "--go-on", "shots/01b.mp4", "Light falls in")).said, /10 seconds, .* \$0\.69\. It is only the new part, and belongs right after shots\/01b\.mp4\./);
  assert.deepEqual(s.calls().map((c) => [c.seconds, c.usd]), [[8, 0.556], [14, 0.973], [10, 0.695]]);

  // What cannot go on is not asked for, and costs nothing.
  assert.match((await clip("x.mp4", 7, "--go-on", "shots/01c.mp4", "More")).said, /at 24 of 30 seconds, so it can go on by 6 at most/);
  writeFileSync(join(s.dir, "shots/01.mp4"), "cut shorter");
  assert.match((await clip("x.mp4", 3, "--go-on", "shots/01.mp4", "More")).said, /was not made in this session, or was changed since/);
  assert.match((await clip("x.mp4", 12, "--go-on", "shots/01c.mp4", "More")).said, /goes on by 3 to 10 seconds/);
  assert.match((await clip("x.mp4", 3, "--go-on", "shots/01c.mp4", "--like", "shots/01.mp4", "More")).said, /begins where it ended/);
  assert.equal(s.g.studio.asked.length, 3);

  // The seconds from before may cost again, so there has to be money for them too.
  const poor = await sandbox(t, 1);
  await poor.run("clip", "--with", "omni-720p", "--seconds", "8", "--out", "a.mp4", "A wave");
  assert.match((await poor.run("clip", "--with", "omni-720p", "--seconds", "3", "--go-on", "a.mp4", "--out", "b.mp4", "It breaks")).said, /can cost \$0\.76, and \$0\.44 of \$1\.00 is left\. Google may count/);
});

test("the program stops at the amount, and what is refused costs nothing", { skip }, async (t) => {
  const s = await sandbox(t, 1);
  const clip = (seconds: number, out = "a.mp4") => s.run("clip", "--with", "omni-720p", "--seconds", String(seconds), "--out", out, "A wave");
  s.g.studio.refuse = [429, 500];
  assert.equal((await clip(6)).code, 0, "it waits while Google is busy");
  const much = await clip(10);
  assert.deepEqual([much.code, s.g.studio.asked.length], [1, 1], "nobody is asked for one that is too expensive");
  assert.match(much.said, /costs \$0\.69, and \$0\.58 of \$1\.00 is left/);
  s.g.studio.refuse = [402];
  assert.match((await clip(3)).said, /credits at Google are used up/);
  assert.deepEqual(s.calls().map((c) => c.usd), [0.417, 0]);
  assert.match((await s.run("clip", "--with", "banana-1k", "--seconds", "3", "--out", "a.mp4", "x")).said, /There is no banana-1k for this\. There is: omni-720p/);

  // Two at the same time cannot both have the last cents.
  const both = await Promise.all([clip(6, "b.mp4"), clip(6, "c.mp4")]);
  assert.deepEqual(both.map((r) => r.code).toSorted(), [0, 1]);
});

test("the narrator reads with a voice from Google, for what it really took", { skip }, async (t) => {
  const s = await sandbox(t, 1, KORE);
  const r = await s.run("speak", "--out", "voice/01.mp3", "--how", "calm, a little amused", "You need four things for this bread.");
  assert.deepEqual([r.code, r.said.trim()], [0, "voice/01.wav: 2.0 seconds. $1.00 of $1.00 left."]);
  assert.equal(statSync(join(s.dir, "voice/01.wav")).size, wav(2).length);
  const { input, generation_config, response_format } = s.g.studio.asked[0];
  assert.deepEqual([input, generation_config, response_format], [
    [{ type: "user_input", content: [{ type: "text", text: "You need four things for this bread.", annotations: [{ type: "speech_metadata", style: "calm, a little amused" }] }] }],
    { speech_config: [{ voice: "Kore" }] },
    { type: "audio", mime_type: "audio/wav" },
  ]);
  s.g.studio.refuse = [400];
  assert.equal((await s.run("speak", "--out", "voice/02", "No.")).code, 1);
  assert.deepEqual(s.calls().map((c) => [c.with, c.seconds, c.usd]).slice(0, 1), [["voice-google", 2, 0.0009]]);
  assert.equal(s.calls()[1]!.usd, 0, "what is refused costs nothing");
  assert.doesNotMatch(s.file("out/media-use.json"), /bread/);

  const poor = await sandbox(t, 0, KORE);
  const no = await poor.run("speak", "--out", "a", "Hello there.");
  assert.deepEqual([no.code, poor.g.studio.asked.length], [1, 0]);
  assert.match((await (await sandbox(t, 1)).run("speak", "--out", "a", "Hello there.")).said, /no narrator's voice for this session/);
});

test("the narrator reads at ElevenLabs without dollars, and stops at the letters", { skip }, async (t) => {
  const s = await sandbox(t, 0, ADA);
  const r = await s.run("speak", "--out", "voice/01", "--before", "First the flour.", "Then the water.");
  assert.match(r.said, /^voice\/01\.mp3: 0\.0 seconds\. \$0\.00 of \$0\.00 left\. The narrator may read 9985 more letters\./);
  assert.deepEqual([s.file("voice/01.mp3"), s.xi.said], ["mp3", [{ voice: "v1", text: "Then the water.", model_id: "eleven_multilingual_v2", previous_text: "First the flour." }]]);
  for (const out of ["a", "b"]) assert.equal((await s.run("speak", "--out", out, "x".repeat(4000))).code, 0);
  assert.match((await s.run("speak", "--out", "c", "x".repeat(4000))).said, /4000 letters, and 1985 of 10000 are left/);
  assert.match((await s.run("speak", "--out", "c", "x".repeat(4001))).said, /Make several files/);
  s.xi.credits = false;
  assert.match((await s.run("speak", "--out", "c", "Salt.")).said, /credits at ElevenLabs are used up/);
  assert.match((await s.run("left")).said, /1985 more letters/, "what is refused is not counted");
  s.xi.key = "xi_another";
  assert.match((await s.run("speak", "--out", "c", "Salt.")).said, /does not accept the key/);
  assert.match((await s.run("clip", "--with", "omni-720p", "--seconds", "3", "--out", "a.mp4", "A wave")).said, /costs \$0\.21, and \$0\.00 of \$0\.00 is left/);
});
