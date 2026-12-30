/** How the office looks and what is pinned is kept in this browser. A backup takes it along. */
const KEYS = ["office building", "office people", "office board", "office light", "office pins", "office as it is"];

export const readLooks = (): Record<string, string> => Object.fromEntries(KEYS.flatMap((key) => (localStorage.getItem(key) === null ? [] : [[key, localStorage.getItem(key)!]])));

export function putLooks(looks: Record<string, string>): void {
  for (const key of KEYS) {
    if (Object.hasOwn(looks, key)) localStorage.setItem(key, looks[key]!);
    else localStorage.removeItem(key);
  }
}

const AS_IT_IS = "office as it is";

/** Floors whose owner said no when they were asked to change what the floor is for. */
export const keptAsIs = (): string[] => (localStorage.getItem(AS_IT_IS) ?? "").split(" ").filter(Boolean);

export function keepAsIs(floor: string, on: boolean): void {
  const others = keptAsIs().filter((id) => id !== floor);
  localStorage.setItem(AS_IT_IS, (on ? [...others, floor] : others).join(" "));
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
