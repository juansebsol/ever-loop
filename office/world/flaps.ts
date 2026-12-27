/** The board of an old train station: so many letters in a row, and so many rows. */
export const COLUMNS = 22;
export const ROWS = 6;
/** Not a letter: a flap in the color of work. */
export const LIT = "\u0001";
/** What a flap shows on the way to its letter. */
export const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Lines that are not wider than the board. A longer word goes on in the next line. */
function linesOf(text: string): string[] {
  const words = text.toUpperCase().replace(/[^\p{L}\p{N}.,:;!?'’"%$€£&/+()#–—-]/gu, " ").split(" ").filter(Boolean);
  const lines: string[] = [];
  for (const word of words.flatMap((w) => w.match(new RegExp(`.{1,${COLUMNS}}`, "gu"))!)) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (!lines.length || longer.length > COLUMNS) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines;
}

/** Every letter of the board, row after row: when and on what in the first one, below it what was said. */
export function flapsFor({ lit, when, title, text }: { lit: boolean; when: string; title: string; text: string }): string {
  const left = `${lit ? `${LIT} ` : ""}${when.toUpperCase()}`;
  let name = linesOf(title).join(" ");
  // Whole words only, as many as there is room for.
  while (name && left.length + 1 + name.length > COLUMNS) name = name.includes(" ") ? name.slice(0, name.lastIndexOf(" ")) : "";
  const lines = linesOf(text);
  const most = ROWS - 1;
  if (lines.length > most) {
    lines.length = most;
    let last = lines[most - 1]!;
    while (last.length >= COLUMNS) last = last.includes(" ") ? last.slice(0, last.lastIndexOf(" ")) : last.slice(0, -1);
    lines[most - 1] = `${last}…`;
  }
  const rows = [left + name.padStart(COLUMNS - left.length), ...(lines.length < most ? [""] : []), ...lines];
  return Array.from({ length: ROWS }, (_, i) => (rows[i] ?? "").padEnd(COLUMNS)).join("");
}
