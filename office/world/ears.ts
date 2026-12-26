/**
 * Finds out from the microphone when the owner begins to speak and when they
 * are finished. All of it happens on this computer: only what was said while
 * somebody spoke is sent to be written down.
 */

export const RATE = 16_000;
/** One piece from the microphone: 20 milliseconds. */
export const PIECE = 320;
const MS = (PIECE / RATE) * 1000;

/**
 * So much of a tenth of a second has to be loud to count as speaking. What was
 * heard shortly `before` that counts too, or the first word would be missing.
 */
const BEGINS = { of: 6, loud: 4, before: 300 / MS };
/** While somebody else speaks, their voice from the loudspeaker must not count. */
const BREAKS_IN = { of: 14, loud: 12, before: 580 / MS };
/** Silence that ends what is said. A thought may take a moment. */
const PAUSE = 800 / MS;
/** Shorter than this it was a cough or a key. */
const LEAST = 240 / MS;
const MOST = 60_000 / MS;

export type Heard = { began: true } | { said: Float32Array } | { nothing: true };

export class Ears {
  /** How loud it is when nobody speaks. */
  #quiet = 0.004;
  readonly #recent: boolean[] = [];
  #before: Float32Array[] = [];
  #now: Float32Array[] | null = null;
  #loud = 0;
  #silent = 0;
  /** 0 to 1, for the picture. */
  level = 0;

  /** Take one piece. `other`: somebody speaks from the loudspeaker right now. */
  add(piece: Float32Array, other = false): Heard | null {
    let sum = 0;
    for (const x of piece) sum += x * x;
    const volume = Math.sqrt(sum / piece.length);
    this.level += (Math.min(1, volume * 9) - this.level) * 0.35;
    const speaks = volume > Math.max(this.#quiet * (other ? 5 : 3), other ? 0.022 : 0.009);
    // Down at once, up only slowly: a fan that starts is quiet again after some seconds.
    this.#quiet = volume < this.#quiet ? this.#quiet * 0.9 + volume * 0.1 : Math.min(0.03, this.#quiet * (speaks ? 1.0008 : 1.01));

    if (!this.#now) {
      const rule = other ? BREAKS_IN : BEGINS;
      this.#before.push(piece);
      while (this.#before.length > rule.before) this.#before.shift();
      this.#recent.push(speaks);
      while (this.#recent.length > rule.of) this.#recent.shift();
      if (this.#recent.filter(Boolean).length < rule.loud) return null;
      this.#now = this.#before;
      this.#before = [];
      this.#recent.length = 0;
      this.#loud = rule.loud;
      this.#silent = 0;
      return { began: true };
    }

    this.#now.push(piece);
    if (speaks) this.#loud++;
    this.#silent = speaks ? 0 : this.#silent + 1;
    if (this.#silent < PAUSE && this.#now.length < MOST) return null;
    const all = this.#now;
    const enough = this.#loud >= LEAST;
    this.forget();
    if (!enough) return { nothing: true };
    const said = new Float32Array(all.length * PIECE);
    all.forEach((p, i) => said.set(p, i * PIECE));
    return { said };
  }

  /** Begin again, such as after the microphone was off. */
  forget(): void {
    this.#now = null;
    this.#before = [];
    this.#recent.length = 0;
    this.#loud = this.#silent = 0;
  }
}

/** A recording as a file: one channel, 16 bits. */
export function wavOf(samples: Float32Array): Blob {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at: number, text: string) => [...text].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF");
  b.setUint32(4, 36 + samples.length * 2, true);
  word(8, "WAVEfmt ");
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, RATE, true);
  b.setUint32(28, RATE * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  word(36, "data");
  b.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return new Blob([b.buffer], { type: "audio/wav" });
}
