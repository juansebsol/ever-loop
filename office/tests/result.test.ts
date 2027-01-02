import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULT_KINDS } from "../../src/results.ts";
import { endedText, seeText } from "../world/result.ts";

test("the button names what was made", () => {
  assert.deepEqual(RESULT_KINDS.map((kind) => seeText({ kind, many: true, early: false, pick: false })), ["See the website", "See what was built", "See the designs", "Read the scripts", "Watch the videos", "Read the report", "Read the text", "See the pictures", "See the files", "Play the game"]);
  assert.equal(seeText({ kind: "scripts", many: false, early: false, pick: false }), "Read the script");
  assert.equal(seeText({ kind: "website", many: false, early: true, pick: false }), "See what is done");
  assert.equal(seeText({ kind: "design", many: true, early: false, pick: true }), "Pick a design");
  assert.equal(seeText({ kind: null, many: false, early: false, pick: false }), "Read the brief");
});

test("how it ended, in one line", () => {
  const now = Date.parse("2027-01-15T20:00:00Z");
  const end = (more: Partial<Parameters<typeof endedText>[0]>) => endedText({ early: null, endedAt: "2027-01-15T16:12:00Z", costUsd: 31.4, capUsd: 45, mediaUsd: 0, kind: "website", ...more }, "UTC", now).replace(/\u202f/g, " ");
  assert.equal(end({}), "Finished at 4:12 PM for $31.40");
  assert.equal(end({ mediaUsd: 11.2, kind: "video" }), "Finished at 4:12 PM for $31.40, and $11.20 for clips");
  assert.equal(end({ endedAt: "2027-01-14T09:20:00Z" }), "Finished yesterday at 9:20 AM for $31.40");
  assert.equal(end({ endedAt: "2027-01-10T09:20:00Z", costUsd: null }), "Finished on Jan 10 at 9:20 AM");
  assert.equal(end({ early: "cap", capUsd: 20 }), "Stopped at 4:12 PM, at the $20 you allowed");
  assert.equal(end({ early: "owner" }), "Stopped at 4:12 PM by you, after $31.40");
  assert.equal(end({ early: "platform", endedAt: null, costUsd: null }), "Stopped by a problem at Anthropic");
});
