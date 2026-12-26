/** What is said aloud in a call: whole sentences, as soon as each one is written. */

/** So short that it is said together with what follows, or it sounds chopped. */
const SHORT = 14;
/** The first thing in an answer may end at a comma, so that nobody waits for the end of a long sentence. */
const FIRST = 24;
/** A point after these ends no sentence. */
const SHORTENED = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|approx|no|mr|ms|mrs|dr|st)\.$/i;

export class Sentences {
  #rest = "";
  #began = false;

  /** Take the next piece of text, and return the sentences that are complete now. */
  add(piece: string): string[] {
    this.#rest += piece;
    const done: string[] = [];
    let from = 0;
    // The space after it has to be there, or "0.53" and "Next.js" would be cut.
    for (const m of this.#rest.matchAll(/[.!?…]["”')\]]*\s+|[,;:]\s+|\n+/g)) {
      const end = m.index + m[0].length;
      const sentence = this.#rest.slice(from, end).trim();
      const comma = /^[,;:]/.test(m[0]);
      if (comma ? this.#began || sentence.length < FIRST : sentence.length < SHORT || SHORTENED.test(sentence)) continue;
      this.#began = true;
      done.push(sentence);
      from = end;
    }
    this.#rest = this.#rest.slice(from);
    return done;
  }

  end(): string[] {
    const last = this.#rest.trim();
    this.#rest = "";
    return last ? [last] : [];
  }
}

/** Without what cannot be read out, in case the text has some all the same. */
export function sayable(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/(?:www\.)?([^\s/)]+)\S*/g, "$1")
    .replace(/[*_`#>|~]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Whether what was heard are words, and not only a noise that was written down, such as "(silence)" or "[music]". */
export function isSpeech(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text.replace(/[([*][^)\]*]*[)\]*]/g, ""));
}
