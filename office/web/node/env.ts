/** The `parseEnv` of `node:util`: the lines of a .env file. */
export function parseEnv(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  const line = /^[ \t]*(?:export[ \t]+)?([^\s=#]+)[ \t]*=[ \t]*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^\n\r]*))/gm;
  for (const [, name, double, single, tick, plain] of text.matchAll(line)) {
    found[name!] = double !== undefined ? double.replaceAll("\\n", "\n") : (single ?? tick ?? plain!.replace(/#.*$/, "").trim());
  }
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => (a < b ? -1 : 1))); // Node sorts them, too
}
