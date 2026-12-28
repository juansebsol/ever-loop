import assert from "node:assert/strict";
import { test } from "node:test";
import { dateText, dayName, monthAround, nextDays, whenShort, whenText } from "../world/when.ts";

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

test("a month knows where its first day stands", () => {
  const jan = monthAround("2026-12-27", 1);
  assert.deepEqual([jan.title, jan.lead, jan.days.length, jan.days[0], jan.days.at(-1)], ["January 2027", 5, 31, "2027-01-01", "2027-01-31"]);
  assert.deepEqual([monthAround("2027-03-31", -1).title, monthAround("2027-03-31", -1).days.length], ["February 2027", 28]);
  assert.equal(monthAround("2026-12-27", 0).days.includes("2026-12-27"), true);
  assert.equal(dateText("2027-01-15"), "Friday, January 15");
});
