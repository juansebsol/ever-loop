/**
 * Names for new work, from the owner's own words, so that nobody has to think
 * of one. The office uses this in the browser, to show the name while they write.
 */

/** What people write before they say what they want. */
const OPENING = /^(?:(?:please|hey|hi|ok|okay|so|can you|could you|i want you to|i want to|i want|i need|i would like to|i would like|i'd like to|i'd like|we need|we want|let's|an?|the)\s+)+/i;
/** Words that lead into a detail. A title ends before one, once it says enough, and never with one. */
const LEADS = new Set(["for", "that", "which", "with", "so", "because", "and", "in", "on", "from", "to", "of", "about", "a", "an", "the", "my", "our", "your"]);
const STOPS = new Set(["for", "that", "which", "with", "so", "because", "and", "in", "on", "from", "to"]);

/** The first few words of a request, as a title. */
export function titleFrom(goal: string): string {
  const said = goal.trim().split(/[.!?;:]\s|\n/)[0]!.replace(/[’]/g, "'");
  const words: string[] = [];
  for (const word of said.replace(OPENING, "").split(/\s+/)) {
    if (words.length >= 3 && (STOPS.has(word.toLowerCase()) || words.at(-1)!.endsWith(","))) break;
    if (words.length === 7 || [...words, word].join(" ").length > 48) break;
    words.push(word);
  }
  while (words.length > 1 && LEADS.has(words.at(-1)!.toLowerCase())) words.pop();
  const title = words.join(" ").replace(/,/g, "").replace(/[.!?;:]+$/, "").slice(0, 48);
  return title ? title[0]!.toUpperCase() + title.slice(1) : "";
}

/** A title as the name of a folder: lowercase letters, digits and dashes, beginning with a letter. */
export function slugOf(title: string, fallback = "job"): string {
  const plain = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 40).replace(/-+$/, "");
  return plain.length > 1 ? plain : fallback;
}

/** The same with a number behind it, if it is taken. */
export function freeName(name: string, taken: Iterable<string>): string {
  const all = new Set(taken);
  if (!all.has(name)) return name;
  for (let n = 2; ; n++) if (!all.has(`${name}-${n}`)) return `${name}-${n}`;
}
