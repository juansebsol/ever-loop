import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { nameFor, nameProblem } from "../src/builds.ts";
import { freeName, slugOf, titleFrom } from "../src/names.ts";
import { paths } from "../src/paths.ts";
import { writeState, readState } from "../src/state.ts";
import { copyWorkspace } from "./helpers.ts";

test("a job is named after the first words of what the owner wants", () => {
  const titles = {
    "Research movie, niche ideas for YouTube channel that monetizable.": "Research movie niche ideas",
    "A site for a small bakery in Porto.\nIt must work on phones.": "Site for a small bakery",
    "Please I want a website for my band": "Website for my band",
    "Write five posts about our spring sale for Instagram": "Write five posts about our spring sale",
    "can you make a landing page that sells dog food": "Make a landing page",
    "Let’s plan the summer campaign, with a budget": "Plan the summer campaign",
    "Compare Next.js 16 and Astro": "Compare Next.js 16",
    "logo": "Logo",
    "Rechnungen für März übersichtlich zusammenstellen": "Rechnungen für März übersichtlich",
    "   ": "",
  };
  assert.deepEqual(Object.fromEntries(Object.keys(titles).map((goal) => [goal, titleFrom(goal)])), titles);
  assert.ok(titleFrom("x".repeat(500)).length <= 48);
});

test("the name of a folder always is one that is allowed", () => {
  assert.equal(slugOf("Site for a small bakery"), "site-for-a-small-bakery");
  assert.equal(slugOf("Café 10% Rabatt für März!"), "cafe-10-rabatt-fur-marz");
  assert.equal(slugOf("2026 plan"), "plan");
  assert.deepEqual([slugOf("映画のアイデア"), slugOf("!"), slugOf("x")], ["job", "job", "job"]);
  assert.ok(slugOf("very ".repeat(40)).length <= 40);
  assert.equal(freeName("job", ["job", "job-2"]), "job-3");
});

test("a new job never gets the name of something whose notes are still there", () => {
  const p = paths(copyWorkspace({ harness: false }));
  mkdirSync(join(p.state, "topics"), { recursive: true });
  writeState(p, "plan-the-summer-campaign", { ...readState(p, "plan-the-summer-campaign"), memory_store_id: "memstore_old" });
  const { name, title } = nameFor(p, "Plan the summer campaign for us");
  assert.deepEqual([name, title, nameProblem(p, name)], ["plan-the-summer-campaign-2", "Plan the summer campaign", null]);
  assert.equal(nameFor(p, "Anything at all", "Video Upscaling").name, "video-upscaling-2");
});
