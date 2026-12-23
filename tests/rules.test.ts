import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderAgentPrompt } from "../src/anthropic/provision.ts";
import { ROLES } from "../src/anthropic/resources.ts";
import { createBuild } from "../src/builds.ts";
import { loadProject } from "../src/config/load.ts";
import { paths } from "../src/paths.ts";
import { addRule, ensureRules, listRules, readRules, removeRule, rulesFile } from "../src/rules.ts";
import { copyWorkspace, ROOT } from "./helpers.ts";

const FILE = `# Rules for developers

<!-- A note to the owner.
- not a rule
-->

## What to build with

- Websites: Next.js.
- Phone apps: Expo,
  so that they run in Expo Go.

## Mac apps

- Swift and SwiftUI.
`;

test("rules are added in a part of their own, listed and removed one by one", () => {
  const p = paths(copyWorkspace({ harness: false }));
  mkdirSync(p.rules);
  writeFileSync(rulesFile(p, "developer"), FILE);
  assert.deepEqual(listRules(p, "developer"), ["Websites: Next.js.", "Phone apps: Expo, so that they run in Expo Go.", "Swift and SwiftUI."]);
  addRule(p, "developer", "- Use PostgreSQL\n  with Drizzle");
  addRule(p, "developer", "Never use MongoDB");
  assert.match(readFileSync(rulesFile(p, "developer"), "utf8"), /- Swift and SwiftUI\.\n\n## Added by you\n\n- Use PostgreSQL with Drizzle\n- Never use MongoDB\n$/, "never below Mac apps");
  writeFileSync(rulesFile(p, "developer"), `${readFileSync(rulesFile(p, "developer"), "utf8")}\n## Later part\n\n- Last\n`);
  addRule(p, "developer", "Third");
  assert.deepEqual(listRules(p, "developer").slice(3), ["Use PostgreSQL with Drizzle", "Never use MongoDB", "Third", "Last"]);
  assert.equal(removeRule(p, "developer", 1), "Phone apps: Expo, so that they run in Expo Go.");
  assert.doesNotMatch(readFileSync(rulesFile(p, "developer"), "utf8"), /Expo/);
  assert.match(readFileSync(rulesFile(p, "developer"), "utf8"), /A note to the owner/);
  assert.throws(() => removeRule(p, "developer", 99), /no rule 100/);
  assert.throws(() => addRule(p, "developer", "  "), /needs some text/);
});

test("a role without rules has none, also when its file was only opened", () => {
  const p = paths(copyWorkspace({ harness: false }));
  assert.equal(readRules(p, "tester"), "");
  assert.ok(existsSync(ensureRules(p, "tester")));
  assert.equal(readRules(p, "tester"), "");
  addRule(p, "tester", "Always try it on a slow connection");
  assert.match(readRules(p, "tester"), /slow connection/);
});

test("rules reach the role they are for, and the manager who plans with them", () => {
  const p = paths(copyWorkspace({ harness: false }));
  createBuild(p, { name: "bakery-site", goal: "A website for a small bakery in Porto." });
  const text = (name: string, role: (typeof ROLES)[number]) => renderAgentPrompt(p, loadProject(p, name), role);
  assert.doesNotMatch(text("bakery-site", "developer"), /The owner's rules for developers/);
  mkdirSync(p.rules);
  writeFileSync(rulesFile(p, "developer"), FILE);
  addRule(p, "developer", "Write {{title}} like this");
  addRule(p, "manager", "Keep it cheap");
  const developer = text("bakery-site", "developer");
  assert.match(developer, /# The owner's rules for developers[\s\S]*except those about money, safety[\s\S]*## What to build with[\s\S]*Write \{\{title\}\} like this/);
  assert.doesNotMatch(developer, /A note to the owner|not a rule|Keep it cheap/);
  assert.match(text("bakery-site", "manager"), /# The owner's rules for the manager[\s\S]*Keep it cheap[\s\S]*# The owner's rules for your team[\s\S]*## For developers[\s\S]*### What to build with/);
  for (const role of ["researcher", "designer", "tester"] as const) assert.doesNotMatch(text("bakery-site", role), /Next\.js\./);
  assert.match(text("video-upscaling", "developer"), /The owner's rules for developers/, "they hold for research too");
});

test("the rules in this repository can be read", () => {
  const p = paths(ROOT);
  for (const role of ROLES) for (const rule of listRules(p, role)) assert.ok(rule.length > 3 && !rule.includes("<!--"), join(role, rule));
});
