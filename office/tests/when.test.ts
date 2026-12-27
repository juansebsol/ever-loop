import assert from "node:assert/strict";
import { test } from "node:test";
import { dayName, nextDays, whenShort, whenText } from "../world/when.ts";

test("times are said the way people say them, on the owner's clock", () => {
  // A Thursday evening in New York, which is Friday in UTC already.
  const now = Date.parse("2027-01-15T02:00:00Z");
  const zone = "America/New_York";
  const say = (when: string | null) => [whenText(when, zone, now), whenShort(when, zone, now)];
  assert.deepEqual(say(null), ["now", "Now"]);
  assert.deepEqual(say("2027-01-15T04:30:00Z"), ["today at 11:30 PM", "Today at 11:30 PM"]);
  assert.deepEqual(say("2027-01-15T23:00:00Z"), ["tomorrow at 6:00 PM", "Tomorrow at 6:00 PM"]);
  assert.deepEqual(say("2027-01-18T23:00:00Z"), ["on Monday at 6:00 PM", "Monday at 6:00 PM"]);
  assert.deepEqual(say("2027-01-21T23:00:00Z"), ["on Jan 21 at 6:00 PM", "Jan 21 at 6:00 PM"]);
  assert.equal(dayName("2027-01-13", "2027-01-14"), "yesterday");
  assert.equal(dayName("2027-01-10", "2027-01-14"), "Jan 10");
  assert.equal(dayName("2026-12-28", "2027-01-14"), "Dec 28");
  assert.equal(dayName("2026-01-03", "2027-01-14"), "Jan 3, 2026");
  assert.deepEqual(nextDays(3, zone, now), ["2027-01-14", "2027-01-15", "2027-01-16"]);
});
