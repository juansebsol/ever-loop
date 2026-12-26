import assert from "node:assert/strict";
import { test } from "node:test";
import { samplesOf } from "../server/phone/free.ts";
import { Ears, PIECE, RATE, wavOf, type Heard } from "../world/ears.ts";
import { isSpeech, sayable, Sentences } from "../world/speech.ts";

test("sentences are said as soon as they are complete", () => {
  const all = "Hi. The homepage is nearly done! It saved 0.53 of the work, e.g. on Next.js pages. Shall I go on?";
  for (const size of [1, 5, 200]) {
    const s = new Sentences();
    const said: string[] = [];
    for (let i = 0; i < all.length; i += size) said.push(...s.add(all.slice(i, i + size)));
    said.push(...s.end());
    assert.deepEqual(said, ["Hi. The homepage is nearly done!", "It saved 0.53 of the work, e.g. on Next.js pages.", "Shall I go on?"], `in pieces of ${size}`);
  }
  assert.deepEqual(new Sentences().end(), []);
  // Only the first one may end at a comma, so that the voice begins early.
  const s = new Sentences();
  assert.deepEqual([...s.add("Well, the first screen is done, and I am on the calendar. After that, once it is tested, the photos. "), ...s.end()], ["Well, the first screen is done,", "and I am on the calendar.", "After that, once it is tested, the photos."]);
});

test("nothing is read out that cannot be said", () => {
  assert.equal(sayable("**Done**: see [the plan](https://x.y/z) at https://www.example.com/a?b\n- `one`\n```\ncode\n```"), "Done: see the plan at example.com one");
  assert.deepEqual(["(silence)", "[music]", " ... ", "Yes.", "42", "¿Qué tal?"].map(isSpeech), [false, false, false, true, true, true]);
});

const pieces = (ms: number, volume: number) => Array.from({ length: Math.round(ms / 20) }, (_, k) => Float32Array.from({ length: PIECE }, (_, i) => Math.sin((k * PIECE + i) / 5) * volume));
const listen = (e: Ears, all: Float32Array[], other = false) => all.flatMap((p): Heard[] => [e.add(p, other)].filter((h) => h !== null));

test("speaking is noticed at once, and ends after a pause", () => {
  const e = new Ears();
  assert.deepEqual(listen(e, pieces(2000, 0.003)), []);
  assert.deepEqual(listen(e, pieces(120, 0.2)), [{ began: true }]);
  // A short pause belongs to it.
  assert.deepEqual(listen(e, [...pieces(900, 0.2), ...pieces(500, 0.003), ...pieces(600, 0.2)]), []);
  const [end] = listen(e, pieces(1000, 0.003));
  assert.ok(end && "said" in end);
  const seconds = end.said.length / RATE;
  assert.ok(seconds > 2.9 && seconds < 3.4, `${seconds} seconds`);
});

test("a cough, a fan and the voice from the loudspeaker are not the owner", () => {
  const e = new Ears();
  listen(e, pieces(1000, 0.003));
  assert.deepEqual(listen(e, [...pieces(100, 0.2), ...pieces(1000, 0.003)]), [{ began: true }, { nothing: true }]);
  // What is left of a voice from the loudspeaker is quiet, or comes in short bursts.
  assert.deepEqual(listen(e, Array.from({ length: 10 }, () => [...pieces(160, 0.025), ...pieces(120, 0.004)]).flat(), true), []);
  assert.deepEqual(listen(e, pieces(400, 0.2), true), [{ began: true }]);
  // It takes longer to be sure of somebody who breaks in, but their first word is not lost.
  const [end] = listen(e, pieces(1000, 0.003), true);
  assert.ok(end && "said" in end && end.said.length / RATE > 1.45);
  // A fan that starts is ignored after a while.
  const fan = new Ears();
  listen(fan, pieces(1000, 0.003));
  listen(fan, pieces(8000, 0.008));
  assert.deepEqual(listen(fan, pieces(3000, 0.016)), []);
});

test("what the page records can be read by the office", async () => {
  const [said] = pieces(20, 0.5);
  const again = samplesOf(Buffer.from(await wavOf(said!).arrayBuffer()));
  assert.equal(again.length, PIECE);
  assert.ok(again.every((x, i) => Math.abs(x - said![i]!) < 1e-3));
});
