/**
 * Reads an answer while it is written. Besides text for the owner it can hold
 * something to pass on to the manager and the number of a picture, both in
 * tags that must not be seen or heard.
 */

const TAGS = { "<pass_on>": "passOn", "<show>": "show" } as const;
type Tag = keyof typeof TAGS;
const OPENING = Object.keys(TAGS) as Tag[];
const LONGEST = Math.max(...OPENING.map((t) => t.length));

export class Said {
  /** What the owner reads or hears. */
  text = "";
  passOn: string | null = null;
  show: string | null = null;
  #rest = "";
  /** Empty lines that are not shown until something follows them. */
  #held = "";
  #inside: Tag | null = null;

  /** Take the next piece, and return what of it is for the owner. */
  add(piece: string): string {
    this.#rest += piece;
    let out = "";
    for (;;) {
      if (this.#inside) {
        const close = this.#inside.replace("<", "</");
        const end = this.#rest.indexOf(close);
        if (end < 0) break;
        this[TAGS[this.#inside]] ??= this.#rest.slice(0, end).trim() || null;
        this.#rest = this.#rest.slice(end + close.length);
        this.#inside = null;
        continue;
      }
      const at = this.#rest.indexOf("<");
      if (at < 0) {
        out += this.#rest;
        this.#rest = "";
        break;
      }
      out += this.#rest.slice(0, at);
      this.#rest = this.#rest.slice(at);
      const tag = OPENING.find((t) => this.#rest.startsWith(t));
      if (tag) {
        this.#inside = tag;
        this.#rest = this.#rest.slice(tag.length);
      } else if (this.#rest.length < LONGEST && OPENING.some((t) => t.startsWith(this.#rest))) {
        break; // may still become a tag
      } else {
        out += "<";
        this.#rest = this.#rest.slice(1);
      }
    }
    const all = (this.text + this.#held + out).trimStart();
    const shown = all.trimEnd();
    const fresh = shown.slice(this.text.length);
    this.text = shown;
    this.#held = all.slice(shown.length);
    return fresh;
  }

  /** Nothing comes after this. A tag that was never closed is dropped: half a decision must not reach the manager. */
  end(): string {
    if (this.#inside || !this.#rest) return "";
    const last = this.#rest;
    this.#rest = "";
    const fresh = this.#held + last;
    this.text += fresh;
    return fresh;
  }
}
