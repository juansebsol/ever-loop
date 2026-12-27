import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { renderInstructions } from "../src/anthropic/prompt.ts";
import { createBuild } from "../src/builds.ts";
import { instantOf, localTime } from "../src/budget/dates.ts";
import { colabOn } from "../src/colab/connection.ts";
import { loadProject } from "../src/config/load.ts";
import { addAgent, addFloor } from "../src/floors.ts";
import { paths, type Paths } from "../src/paths.ts";
import { changeChannel, connect, disconnect, findChannel, handsIn, readSettings, saveKey, startSignIn, stepOf, useOtherKey } from "../src/posts/channel.ts";
import { collectPosts } from "../src/posts/handin.ts";
import { addPost, approvePost, askedForChanges, changePost, dropPost, isLive, listPosts, nextFree, readPost, sendPost, takeBack, timeFor, videoFile, type PostContext } from "../src/posts/posts.ts";
import { PART, textProblem } from "../src/posts/youtube.ts";
import { fakeClient } from "./fake-client.ts";
import { comeBack, fakeGoogle, KEY_FILE, type FakeGoogle } from "./fake-google.ts";
import { copyWorkspace, ROOT, tempDir } from "./helpers.ts";

const ZONE = "Europe/Berlin";
const HOUR = 3_600_000;

/** The beginning of an MP4, and nothing after it. */
const film = (bytes = 2000) => Buffer.concat([Buffer.from("\0\0\0\x20ftypisom", "latin1"), Buffer.alloc(bytes - 12, 7)]);

async function connected(p: Paths = paths(tempDir()), g: FakeGoogle = fakeGoogle()) {
  const o: PostContext = { paths: p, fetcher: g.fetcher, timeZone: ZONE };
  saveKey(p, KEY_FILE);
  const way = await startSignIn(o);
  await Promise.all([comeBack(way.url), way.done]);
  connect(p, { a_day: 1, floors: ["films"] });
  return { p, g, o };
}

const own = (p: Paths, title = "Bread", bytes?: number) => addPost(p, { title, from: null, type: "mp4", video: Readable.from([film(bytes)]), ai: false });
const only = <T>(m: Map<string, T>): T => (assert.equal(m.size, 1), [...m.values()][0]!);

test("a channel is connected step by step, and the sign-in stays on this computer", async () => {
  const p = paths(tempDir());
  const g = fakeGoogle();
  const o = { paths: p, fetcher: g.fetcher };
  g.youtube.on = false;
  assert.equal(stepOf(readSettings(p)), "key");
  assert.throws(() => saveKey(p, "{}"), /no complete key/);
  saveKey(p, KEY_FILE);
  assert.equal(stepOf(readSettings(p)), "sign-in");

  const way = await startSignIn(o);
  assert.equal(new URL(way.url).searchParams.get("scope"), "https://www.googleapis.com/auth/youtube");
  await Promise.all([comeBack(way.url), way.done]);
  assert.equal(stepOf(readSettings(p)), "youtube");
  await assert.rejects(findChannel(o), /not turned on/);
  g.youtube.on = true;
  assert.equal(stepOf(await findChannel(o)), "limit");
  assert.equal(handsIn(p, "studio"), false);
  connect(p, { a_day: 2, floors: ["studio"], unasked: true });
  assert.equal(stepOf(readSettings(p)), "ready");
  assert.equal(handsIn(p, "studio"), true);
  assert.equal(handsIn(p, "websites"), false);
  assert.equal(readSettings(p).unasked, false, "that needs a yes of its own");
  assert.equal(statSync(join(p.state, "youtube.json")).mode & 0o777, 0o600);

  await disconnect(o);
  assert.ok(g.calls.includes("POST oauth2.googleapis.com/revoke"));
  assert.equal(stepOf(readSettings(p)), "key");
});

test("another channel cannot take the place of the one that is connected", async () => {
  const { p, g, o } = await connected();
  g.youtube.channel = { id: "UC2", title: "Somebody else" };
  const way = await startSignIn(o);
  const failed = assert.rejects(way.done, /That is the channel Somebody else, not EverLoop/);
  await comeBack(way.url);
  await failed;
  assert.equal(readSettings(p).channel?.id, "UC1");
});

test("the key for GPU time can be used too, and leaving one keeps the other signed in", async () => {
  const p = paths(tempDir());
  const g = fakeGoogle();
  assert.throws(() => useOtherKey(p), /no key for GPU time/);
  mkdirSync(p.state, { recursive: true });
  const key = { id: "123-abc.apps.googleusercontent.com", secret: "secret-of-the-key", project: "personal-mode-app-1" };
  writeFileSync(join(p.state, "google.json"), JSON.stringify({ key, refresh: "lasting-colab" }));
  useOtherKey(p);
  assert.deepEqual(readSettings(p).key, key);
  const o = { paths: p, fetcher: g.fetcher };
  const way = await startSignIn(o);
  await Promise.all([comeBack(way.url), way.done]);
  await disconnect(o);
  assert.ok(!g.calls.includes("POST oauth2.googleapis.com/revoke"));
  assert.equal(colabOn(p, "research"), false);
});

test("a video goes up in parts, hidden until its time", async () => {
  const { p, g, o } = await connected();
  const post = await own(p, "Bread in five steps", PART + 500);
  const when = new Date(Date.now() + 30 * HOUR).toISOString();
  approvePost(o, post.id, when);
  await sendPost(o, post.id);
  const video = only(g.youtube.videos);
  assert.equal(video.bytes, PART + 500);
  assert.deepEqual(video.status, { privacyStatus: "private", publishAt: when, selfDeclaredMadeForKids: false, containsSyntheticMedia: false });
  assert.equal(video.snippet.title, "Bread in five steps");
  const now = readPost(p, post.id)!;
  assert.equal(now.state, "sent");
  assert.equal(isLive(now), false);
  assert.equal(isLive(now, Date.parse(when)), true);
  // A second call finds nothing to do.
  await sendPost(o, post.id);
  assert.equal(g.youtube.videos.size, 1);
});

test("after a lost connection it goes on, and never arrives twice", async () => {
  const { p, g, o } = await connected();
  const post = await own(p, "Bread", PART * 2 + 500);
  approvePost(o, post.id, null);
  g.youtube.trouble = [null, "broken"];
  await assert.rejects(sendPost(o, post.id), /could not be reached/);
  assert.equal(readPost(p, post.id)!.upload!.sent, PART);
  // The last part arrives, but not YouTube's answer.
  g.youtube.trouble = [null, "lost"];
  await assert.rejects(sendPost(o, post.id), /could not be reached/);
  await sendPost(o, post.id);
  assert.equal(only(g.youtube.videos).status.privacyStatus, "public");
  assert.equal(g.youtube.uploads.size, 1);
  assert.equal(readPost(p, post.id)!.state, "sent");

  // YouTube forgets an upload: from the start again, unless all of it may be there.
  changeChannel(p, { a_day: 3 });
  const second = await own(p, "Rolls", PART * 2 + 500);
  approvePost(o, second.id, null);
  g.youtube.trouble = [null, "forgotten"];
  await assert.rejects(sendPost(o, second.id));
  await sendPost(o, second.id);
  assert.equal(g.youtube.videos.size, 2);
  const third = await own(p, "Buns");
  approvePost(o, third.id, null);
  g.youtube.trouble = ["forgotten"];
  await assert.rejects(sendPost(o, third.id));
  await sendPost(o, third.id);
  assert.equal(g.youtube.videos.size, 2);
  assert.match(readPost(p, third.id)!.problem!, /Look at your videos on YouTube/);
  assert.equal(readPost(p, third.id)!.state, "check");
});

test("what YouTube refuses comes back to the owner with the reason", async () => {
  const { p, g, o } = await connected();
  const post = await own(p);
  g.youtube.refuse = "uploadLimitExceeded";
  approvePost(o, post.id, null);
  await sendPost(o, post.id);
  assert.equal(readPost(p, post.id)!.state, "check");
  assert.match(readPost(p, post.id)!.problem!, /no more videos for this channel today/);
  g.youtube.refuse = null;
  approvePost(o, post.id, null);
  assert.equal(readPost(p, post.id)!.problem, null);
  await sendPost(o, post.id);
  assert.equal(g.youtube.videos.size, 1);
});

test("a video that is much too late does not go out by itself", async () => {
  const { p, g, o } = await connected();
  const post = await own(p);
  approvePost(o, post.id, new Date(Date.now() + HOUR).toISOString());
  const file = join(p.state, "posts", post.id, "post.json");
  const set = (when: number) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), when: new Date(when).toISOString() }));
  set(Date.now() - 2 * HOUR);
  await sendPost(o, post.id);
  assert.equal(g.youtube.uploads.size, 0);
  assert.match(readPost(p, post.id)!.problem!, /Choose a new time/);
});

test("the owner can take a video back until it is live", async () => {
  const { p, g, o } = await connected();
  const post = await own(p, "Bread", PART + 500);
  approvePost(o, post.id, new Date(Date.now() + 30 * HOUR).toISOString());
  await sendPost(o, post.id);
  await takeBack(o, post.id);
  assert.equal(g.youtube.videos.size, 0);
  assert.equal(readPost(p, post.id)!.state, "check");

  // While it goes up, and also when a second yes comes before the first upload noticed.
  approvePost(o, post.id, null);
  const first = sendPost(o, post.id);
  await takeBack(o, post.id);
  approvePost(o, post.id, null);
  await first;
  await sendPost(o, post.id);
  assert.equal(g.youtube.videos.size, 1);
  await assert.rejects(takeBack(o, post.id), /live already/);
});

test("changes keep what was set on YouTube itself", async () => {
  const { p, g, o } = await connected();
  const post = await own(p);
  approvePost(o, post.id, new Date(Date.now() + 30 * HOUR).toISOString());
  await sendPost(o, post.id);
  const video = only(g.youtube.videos);
  Object.assign(video.snippet, { tags: ["bread"], categoryId: "26" });
  Object.assign(video.status, { embeddable: false, license: "youtube", publicStatsViewable: true });
  await changePost(o, post.id, { title: "Better bread" });
  assert.deepEqual({ ...video.snippet }, { title: "Better bread", description: "", tags: ["bread"], categoryId: "26" });
  const later = new Date(Date.now() + 60 * HOUR).toISOString();
  await changePost(o, post.id, { when: later });
  assert.deepEqual({ ...video.status }, { privacyStatus: "private", publishAt: later, embeddable: false, license: "youtube", publicStatsViewable: true, selfDeclaredMadeForKids: false });
  await changePost(o, post.id, { when: null });
  assert.equal(video.status.privacyStatus, "public");
  assert.equal(isLive(readPost(p, post.id)!), true);
  await assert.rejects(changePost(o, post.id, { when: later }), /live already/);
  await assert.rejects(changePost(o, post.id, { privacy: "private" }), /only be changed on YouTube/);
});

test("the limit for a day holds, whatever is asked for", async () => {
  const { p, o } = await connected();
  const [a, b] = [await own(p, "One"), await own(p, "Two")];
  const day = instantOf("2027-01-15", "18:00", ZONE).toISOString();
  const now = Date.parse("2027-01-14T08:00:00Z");
  const calendar = (posts = listPosts(p)) => ({ posts, settings: readSettings(p), timeZone: ZONE, now });
  assert.equal(nextFree(calendar()), "2027-01-14T17:00:00.000Z", "today at the usual time, on the owner's clock");
  assert.equal(nextFree({ ...calendar(), now: Date.parse("2027-01-14T16:50:00Z") }), day, "too close: tomorrow");
  assert.throws(() => approvePost(o, a.id, new Date(Date.now() + 60_000).toISOString()), /too soon/);

  const when = nextFree({ ...calendar(), now: Date.now() });
  approvePost(o, a.id, when);
  assert.throws(() => approvePost(o, b.id, new Date(Date.parse(when) + 60_000).toISOString()), /that day is full/);
  assert.notEqual(timeFor({ ...b, when }, { ...calendar(), now: Date.now() }), when, "the day is taken meanwhile");
  // Hidden ones do not go out, so they do not count.
  await changePost(o, b.id, { privacy: "unlisted" });
  approvePost(o, b.id, null);
  assert.equal(readPost(p, b.id)!.state, "sending");
  // Two on one day never go out at the same moment.
  const two = calendar([{ ...a, state: "sending", when: day }]);
  assert.equal(nextFree({ ...two, settings: { a_day: 2, time: "18:00" }, now: Date.parse(day) - 12 * HOUR }), instantOf("2027-01-15", "12:00", ZONE).toISOString());
});

test("times are those on the owner's clock, also when the clocks change", () => {
  assert.equal(instantOf("2027-01-15", "18:00", "America/New_York").toISOString(), "2027-01-15T23:00:00.000Z");
  assert.equal(instantOf("2027-07-15", "18:00", "America/New_York").toISOString(), "2027-07-15T22:00:00.000Z");
  assert.equal(instantOf("2027-03-28", "18:00", ZONE).toISOString(), "2027-03-28T16:00:00.000Z");
  assert.equal(localTime("2027-03-28T16:00:00.500Z", ZONE), "18:00");
});

test("texts are checked before YouTube refuses them", () => {
  assert.equal(textProblem({ title: "Bread", description: "Five steps" }), null);
  assert.match(textProblem({ title: "x".repeat(101), description: "" })!, /101 characters/);
  assert.match(textProblem({ title: "a > b", description: "" })!, /no </);
  assert.match(textProblem({ title: "Bread", description: "é".repeat(2600) })!, /too long/);
  assert.ok(textProblem({ title: " ", description: "" }));
});

test("the team hands in a video with a small file beside it", async () => {
  const p = paths(tempDir());
  const f = fakeClient();
  const o = { client: f.client, paths: p, timeZone: ZONE };
  const s = { id: "sesn_1", topic: "bread-video" };
  const seen = new Set<string>();
  const file = (id: string, filename: string, content: string | Buffer, created_at: string) => f.files.push({ id, filename, content, size_bytes: content.length, created_at, downloadable: true });
  const said = (more: object = {}) => JSON.stringify({ video: "/mnt/session/outputs/bread.mp4", title: "Bread  <b>in five</b>\nsteps\u001b[2J", description: "How to", note: "I looked at a picture of every second.", by: "Social media manager", when: "2027-01-15 18:00", ...more });

  file("v1", "bread.mp4", film(), "2027-01-10T10:00:00Z");
  file("n1", "notes.json", "{}", "2027-01-10T10:00:00Z");
  file("j1", "post-bread.json", said(), "2027-01-10T10:01:00Z");
  let r = await collectPosts(o, s, seen);
  assert.deepEqual(r.problems, []);
  assert.equal(r.added[0]!.title, "Bread bin five/b steps");
  assert.equal(r.added[0]!.when, "2027-01-15T17:00:00.000Z");
  assert.equal(r.added[0]!.ai, true, "labelled unless the team says that it is not needed");
  assert.ok(readFileSync(videoFile(p, r.added[0]!)).equals(film()));
  assert.equal((await collectPosts(o, s, new Set())).added.length, 0, "taken once, also after the office was closed");

  // A better version under the same name takes its place.
  askedForChanges(p, r.added[0]!.id);
  file("v2", "bread.mp4", film(3000), "2027-01-10T11:00:00Z");
  file("j2", "post-bread.json", said({ ai: false }), "2027-01-10T11:01:00Z");
  r = await collectPosts(o, s, seen);
  assert.equal(r.added[0]!.bytes, 3000);
  assert.equal(listPosts(p).filter((x) => x.state !== "dropped").length, 1);
  assert.equal((await collectPosts(o, s, new Set())).added.length, 0);
  dropPost(p, r.added[0]!.id);
  assert.equal(existsSync(videoFile(p, r.added[0]!)), false);
  assert.equal((await collectPosts(o, s, new Set())).added.length, 0, "what the owner refused does not come back");

  file("j3", "post-rolls.json", said({ video: "rolls.mp4" }), "2027-01-10T12:00:00Z");
  file("t1", "page.mp4", "<html>not a video</html>", "2027-01-10T12:00:00Z");
  file("j4", "post-page.json", said({ video: "page.mp4" }), "2027-01-10T12:00:00Z");
  file("j5", "post-odd.json", "{", "2027-01-10T12:00:00Z");
  r = await collectPosts(o, s, seen);
  assert.deepEqual(r.added, []);
  assert.match(r.problems.join("\n"), /rolls\.mp4 is not there[\s\S]*not a video[\s\S]*cannot be read/);
  assert.deepEqual((await collectPosts(o, s, seen)).problems, [], "said once");
});

test("only teams that hand in videos are told how, and agents without files are not", async () => {
  const p = paths(copyWorkspace({ harness: false }));
  const studio = addFloor(p, "Studio", "solo").id;
  addAgent(p, studio, { name: "Social media manager", job: "Looks after the channel.", can: ["files", "web"], model: "claude-sonnet-5-6", effort: "medium" });
  addAgent(p, studio, { name: "Fact checker", job: "Checks facts on the web.", can: ["web"], model: "claude-sonnet-5-6", effort: "medium" });
  createBuild(p, { name: "bread-video", floor: studio, goal: "A video about baking bread", askFirst: false });
  const told = (id: string) => renderInstructions(join(ROOT, "prompts"), loadProject(p, "bread-video").config, id, { attachmentPath: null, resultsMountPath: null });
  const before = ["manager", "social-media-manager", "fact-checker"].map(told);
  const { o } = await connected(p);
  assert.deepEqual(["manager", "social-media-manager", "fact-checker"].map(told), before, "another floor was chosen");
  changeChannel(p, { floors: [studio] });
  assert.match(told("manager"), /Otherwise do it yourself/);
  assert.match(told("social-media-manager"), /post-<name>\.json[\s\S]*"by": "Social media manager"/);
  assert.equal(told("fact-checker"), before[2]);
  await disconnect(o);
  assert.deepEqual(["manager", "social-media-manager", "fact-checker"].map(told), before);
});
