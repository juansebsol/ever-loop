import assert from "node:assert/strict";
import { test } from "node:test";
import { APPS, isIdle, MOST, pinAt, readPins, startPins, unpin, waitingElsewhere, type AppId } from "../world/apps.ts";

const WEBSITES = { work: "software", writes: false, videos: false } as const;
const RESEARCH = { work: "research", writes: false, videos: false } as const;
const STUDIO = { work: "anything", writes: true, videos: true } as const;

test("every floor starts with apps that somebody there works with", () => {
  for (const floor of [WEBSITES, RESEARCH, STUDIO, { work: "anything", writes: false, videos: false } as const]) {
    const pins = startPins(floor);
    assert.equal(new Set(pins).size, MOST);
    assert.deepEqual(pins.filter((a) => isIdle(a, floor)), []);
  }
  assert.deepEqual(APPS.filter((a) => isIdle(a, RESEARCH)), ["work", "scripts", "posts"]);
  assert.deepEqual(APPS.filter((a) => isIdle(a, WEBSITES)), ["scripts", "posts", "research"]);
  assert.deepEqual(APPS.filter((a) => isIdle(a, STUDIO)), ["research"]);
});

test("an app takes the place it is dropped on, or changes places", () => {
  const pins: AppId[] = ["work", "read", "phone", "team"];
  assert.deepEqual(pinAt(pins, "gpu", 1), ["work", "gpu", "phone", "team"]);
  assert.deepEqual(pinAt(pins, "team", 0), ["team", "read", "phone", "work"]);
  assert.deepEqual(pinAt(pins, "work", 0), pins);
  const three = unpin(pins, "read");
  assert.deepEqual(three, ["work", "phone", "team"]);
  assert.deepEqual(pinAt(three, "gpu", 3), ["work", "phone", "team", "gpu"]);
  assert.deepEqual(pinAt([], "gpu", 2), ["gpu"], "no holes");
  assert.deepEqual(pinAt(three, "work", 3), three, "a pinned one cannot be dropped on nothing");
});

test("what the browser kept is not trusted", () => {
  assert.deepEqual(readPins(null), {});
  assert.deepEqual(readPins("{"), {});
  assert.deepEqual(readPins("[1]"), {});
  assert.deepEqual(readPins(JSON.stringify({ studio: ["gpu", "gpu", "pipeline", "read", "team", "rules", "work"], websites: "all" })), { studio: ["gpu", "read", "team", "rules"] });
});

test("nothing that waits is out of sight", () => {
  assert.equal(waitingElsewhere(["work"], { work: 2, posts: 3, scripts: 1 }), 4);
});
