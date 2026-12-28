/** How the office looks and what is pinned is kept in this browser. A backup takes it along. */
const KEYS = ["office building", "office people", "office board", "office light", "office pins"];

export const readLooks = (): Record<string, string> => Object.fromEntries(KEYS.flatMap((key) => (localStorage.getItem(key) === null ? [] : [[key, localStorage.getItem(key)!]])));

export function putLooks(looks: Record<string, string>): void {
  for (const key of KEYS) {
    if (Object.hasOwn(looks, key)) localStorage.setItem(key, looks[key]!);
    else localStorage.removeItem(key);
  }
}

const SAID = "office said";

/** The building is another one now, so the page begins again, and says why. */
export function openAnew(said: string): void {
  sessionStorage.setItem(SAID, said);
  location.reload();
}

/** What there is to say after that, once. */
export function saidBefore(): string | null {
  const said = sessionStorage.getItem(SAID);
  sessionStorage.removeItem(SAID);
  return said;
}
