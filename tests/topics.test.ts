import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, loadProject } from "../src/config/load.ts";
import { paths, type Paths } from "../src/paths.ts";
import { readState, writeState } from "../src/state.ts";
import { LocalMemoryBackend } from "../src/memory/backend.ts";
import { activeTopic, addDirection, createTopic, FEEDBACK_PATH, markIdea, orderIdeas, parseIdeas, parseMarks, readDirection, resolveTopic, setActiveTopic, TopicError, topicFromIdea, type Idea } from "../src/topics.ts";
import { checkResultsRepository } from "../src/github.ts";
import { loadEnvFile } from "../src/cli/commands.ts";
import { ROOT, copyWorkspace, tempDir } from "./helpers.ts";

function workspace(): Paths {
  return paths(copyWorkspace());
}

/** Run the real CLI on a workspace, without credentials so it cannot reach an account. */
function cli(p: Paths, ...args: string[]): { status: number | null; text: string } {
  const env = { PATH: process.env.PATH, HOME: p.root, EVERLOOP_HOME: p.root, NO_COLOR: "1" };
  const r = spawnSync(process.execPath, [join(ROOT, "src/cli/main.ts"), ...args], { encoding: "utf8", env, input: "" });
  return { status: r.status, text: r.stdout + r.stderr };
}

const idea: Idea = {
  id: "IDEA-002", slug: "tiny-denoisers", title: "Denoising: small & fast", objective: "Find a denoiser that runs in real time on a CPU: useful for video calls.",
  research_question: "Which small denoisers keep quality at 720p?", why: "Few are measured on CPUs", first_experiment: "Time three models on ten clips", risks: "Well covered already",
  needs_gpu: false, estimated_sessions: 6, score: 7.5, proposed_at: "2026-12-21", sources: [{ title: "A paper", url: "https://arxiv.org/abs/1" }],
};

test("the active topic is the only research topic until another one is chosen", () => {
  const p = workspace();
  assert.equal(activeTopic(p), "video-upscaling");
  createTopic(p, { name: "second", title: "Second", objective: "x".repeat(30), research_question: "What is it about?" });
  assert.equal(activeTopic(p), null, "with two candidates the user has to choose");
  assert.throws(() => resolveTopic(p, []), TopicError);
  setActiveTopic(p, "second");
  assert.equal(activeTopic(p), "second");
});

test("a mistyped topic is an error, never the active topic", () => {
  const p = workspace();
  assert.deepEqual(resolveTopic(p, []), { name: "video-upscaling", rest: [] });
  assert.deepEqual(resolveTopic(p, ["exploration"]), { name: "exploration", rest: [] });
  assert.deepEqual(resolveTopic(p, ["EXP-0001"], 1), { name: "video-upscaling", rest: ["EXP-0001"] });
  assert.throws(() => resolveTopic(p, ["video-upscalin"]), /unexpected "video-upscalin"/);
  assert.throws(() => resolveTopic(p, ["video-upscalin", "EXP-0001"], 1), TopicError);
});

test("a new direction goes on top and the earlier ones stay as history", () => {
  const dir = tempDir();
  assert.match(readDirection(dir), /No special direction/);
  addDirection(dir, "First thing", new Date("2026-12-20T10:00:00Z"));
  const text = addDirection(dir, "Second thing", new Date("2026-12-21T10:00:00Z"));
  assert.equal(text, readDirection(dir));
  assert.equal((text.match(/^# /gm) ?? []).length, 1);
  assert.ok(text.indexOf("## 2026-12-21 10:00 UTC\n\nSecond thing") < text.indexOf("## 2026-12-20 10:00 UTC\n\nFirst thing"));
});

test("ideas are validated one by one and sorted by score", () => {
  const { ideas, problems } = parseIdeas(JSON.stringify({ ideas: [{ ...idea, id: "IDEA-001", score: 3 }, idea, { ...idea, title: 3 }] }));
  assert.deepEqual(ideas.map((i) => i.id), ["IDEA-002", "IDEA-001"]);
  assert.match(problems[0]!, /entry 3: title/);
  const names = ["../evil", "3d-prints: Which one?", "x".repeat(60)].map((slug, i) => ({ ...idea, id: `IDEA-01${i}`, slug }));
  assert.deepEqual(parseIdeas(JSON.stringify({ ideas: names })).ideas.map((i) => i.slug), ["evil", "idea-3d-prints-which-one", "x".repeat(48)], "a short name with a mistake is repaired, and never a path");
  assert.equal(parseIdeas("{").problems.length, 1);
  assert.equal(parseIdeas("null").problems.length, 1);
  assert.deepEqual(parseIdeas('{ "ideas": [] }'), { ideas: [], problems: [] });
});

test("ideas the owner does not want go last, and marks that cannot be read are not overwritten", async () => {
  const { ideas } = parseIdeas(JSON.stringify({ ideas: [idea, { ...idea, id: "IDEA-001", score: 3 }] }));
  const memory = new LocalMemoryBackend(tempDir());
  await markIdea(memory, ideas[0]!, "no", "  too dry ");
  await markIdea(memory, ideas[0]!, "no", "still too dry");
  const { marks } = parseMarks(await memory.read(FEEDBACK_PATH));
  assert.deepEqual(marks.map((m) => [m.id, m.title, m.verdict, m.note]), [["IDEA-002", idea.title, "no", "still too dry"]]);
  assert.deepEqual(orderIdeas(ideas, marks).map((i) => i.id), ["IDEA-001", "IDEA-002"]);
  await memory.write(FEEDBACK_PATH, "{ broken");
  assert.equal(parseMarks("{ broken").problems.length, 1);
  await assert.rejects(markIdea(memory, ideas[0]!, "more"), /nothing was saved/);
  assert.equal(await memory.read(FEEDBACK_PATH), "{ broken");
});

test("an idea becomes a valid topic with a starting backlog", () => {
  const p = workspace();
  createTopic(p, topicFromIdea(idea));
  const { config, dir } = loadProject(p, "tiny-denoisers");
  assert.equal(config.title, idea.title);
  assert.equal(config.objective.trim(), idea.objective);
  assert.equal(config.budget.monthly_usd, 250, "shared settings come from lab.yaml");
  assert.match(readFileSync(join(dir, "memory-seed/state/backlog.md"), "utf8"), /Time three models on ten clips/);
  assert.throws(() => createTopic(p, topicFromIdea(idea)), /already exists/);
});

test("a topic with a bad name or goal leaves nothing behind", () => {
  const p = workspace();
  const ok = { title: "t", objective: "x".repeat(30), research_question: "What is it about?" };
  assert.throws(() => createTopic(p, { ...ok, name: "../outside" }), ConfigError);
  assert.throws(() => createTopic(p, { ...ok, name: "short-goal", objective: "too short" }), ConfigError);
  assert.equal(existsSync(join(p.topics, "short-goal")), false);
  assert.equal(existsSync(join(p.root, "outside")), false);
});

test("CLI: create, switch, steer and dry-run a topic without an account", () => {
  const p = workspace();
  assert.equal(cli(p, "topic", "new", "battery-life").status, 1, "a goal is required");
  const made = cli(p, "topic", "new", "battery-life", "--goal", "Find out which background tasks drain laptop batteries most");
  assert.equal(made.status, 0, made.text);
  setActiveTopic(p, "video-upscaling");

  const switched = cli(p, "topic", "switch", "battery-life");
  assert.equal(switched.status, 0, switched.text);
  assert.match(switched.text, /video-upscaling paused/);
  assert.equal(readState(p, "video-upscaling").paused, true);
  assert.equal(activeTopic(p), "battery-life");

  assert.equal(cli(p, "steer", "Only look at laptops from 2024 on").status, 0);
  assert.match(cli(p, "steer").text, /Only look at laptops/);
  assert.match(cli(p, "steer", "batery-life").text, /is not a topic/);
  assert.ok(!readDirection(join(p.topics, "battery-life")).includes("batery-life"));

  const dry = cli(p, "run", "--dry-run", "--cap", "4");
  assert.equal(dry.status, 0, dry.text);
  assert.match(dry.text, /"amount": "400"/);
  assert.equal(cli(p, "run").status, 1, "a real run needs the team to exist");

  const back = cli(p, "topic", "switch", "video-upscaling");
  assert.equal(back.status, 0, back.text);
  assert.equal(readState(p, "video-upscaling").paused, false);
  assert.equal(readState(p, "battery-life").paused, true);
});

test("CLI: switching to a topic whose schedule would start again needs a yes", () => {
  const p = workspace();
  createTopic(p, { name: "second", title: "Second", objective: "x".repeat(30), research_question: "What is it about?" });
  setActiveTopic(p, "second");
  writeState(p, "video-upscaling", { ...readState(p, "video-upscaling"), paused: true, deployment_id: "depl_1", schedule: { cron: "0 6 * * *", timezone: "UTC", session_usd: 10 } });
  const r = cli(p, "topic", "switch", "video-upscaling");
  assert.equal(r.status, 1, r.text);
  assert.equal(activeTopic(p), "second");
  assert.equal(readState(p, "video-upscaling").paused, true);
});

test("CLI: a configured results repository without a token stops a real run", () => {
  const p = workspace();
  writeFileSync(p.lab, readFileSync(p.lab, "utf8") + "\nresults_repository:\n  url: https://github.com/example/results\n");
  const r = cli(p, "run");
  assert.equal(r.status, 1);
  assert.match(r.text, /EVERLOOP_GITHUB_TOKEN is not set/);
  assert.match(cli(p, "run", "--no-repo").text, /not set up in your Anthropic account/);
});

test("CLI: ideas are listed and turned into topics", () => {
  const p = workspace();
  const dir = join(p.state, "topics/exploration/memory-mirror/ideas");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "shortlist.json"), JSON.stringify({ ideas: [idea] }));
  assert.match(cli(p, "ideas", "--local").text, /IDEA-002.*7\.5.*Denoising/);
  assert.match(cli(p, "ideas", "idea-002", "--local").text, /Well covered already/);
  writeFileSync(join(dir, "feedback.json"), JSON.stringify({ feedback: [{ id: "IDEA-002", title: "x", verdict: "more", note: "small and fast", at: "2026-12-22" }] }));
  assert.match(cli(p, "ideas", "--local").text, /IDEA-002.*more like this/);
  assert.match(cli(p, "ideas", "idea-002", "--local").text, /more like this: small and fast/);
  assert.match(cli(p, "ideas", "idea-002", "--like", "--local").text, /leave out --local/);
  assert.match(cli(p, "ideas", "--like").text, /usage: npm run everloop -- ideas/);
  const made = cli(p, "topic", "new", "--from", "IDEA-002", "--local");
  assert.equal(made.status, 0, made.text);
  assert.equal(loadProject(p, "tiny-denoisers").config.title, idea.title);
});

test("only EVERLOOP_ settings are read from .env, and the shell wins", () => {
  const root = tempDir();
  writeFileSync(join(root, ".env"), "ANTHROPIC_API_KEY=\nEVERLOOP_TEST_A=from-file\nEVERLOOP_TEST_B=from-file\nOTHER_TEST=x\n");
  process.env.EVERLOOP_TEST_B = "from-shell";
  loadEnvFile(root);
  assert.equal(process.env.EVERLOOP_TEST_A, "from-file");
  assert.equal(process.env.EVERLOOP_TEST_B, "from-shell");
  assert.equal(process.env.OTHER_TEST, undefined);
  // A key that was corrected in the file while the live screen or the office is open.
  writeFileSync(join(root, ".env"), "EVERLOOP_TEST_A=corrected\nEVERLOOP_TEST_B=corrected\n");
  loadEnvFile(root);
  assert.deepEqual([process.env.EVERLOOP_TEST_A, process.env.EVERLOOP_TEST_B], ["corrected", "from-shell"]);
});

test("the results repository check explains what is missing", async () => {
  const url = "https://github.com/example/results";
  const answer = (repo: number, branch: number, body = {}) =>
    (async (u: string | URL | Request) => {
      const isBranch = String(u).includes("/branches/");
      return new Response(JSON.stringify(isBranch ? {} : { private: true, ...body }), { status: isBranch ? branch : repo });
    }) as typeof fetch;
  const check = async (token: string | undefined, f = answer(200, 200)) => (await checkResultsRepository(url, "main", token, "TOKEN_VAR", f)).map((x) => [x.ok, x.message] as const);
  assert.match((await check(undefined))[0]![1], /TOKEN_VAR is not set/);
  assert.deepEqual((await check("github_pat_x")).map((x) => x[0]), [true]);
  assert.deepEqual((await check("ghp_x")).map((x) => x[0]), ["warn", true], "a classic token is too broad");
  assert.match((await check("github_pat_x", answer(200, 404)))[0]![1], /add a README/);
  assert.match((await check("github_pat_x", answer(404, 404)))[0]![1], /not found/);
  assert.deepEqual((await check("github_pat_x", answer(200, 200, { private: false }))).map((x) => x[0]), ["warn", true]);
});
