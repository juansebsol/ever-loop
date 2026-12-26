import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { phoneDir } from "../../../src/budget/phone.ts";
import type { Paths } from "../../../src/paths.ts";
import type { PhoneMessage } from "../types.ts";

/** What was texted and said on the phone: one file per floor, on this computer only. */

/** A later line about a message that is there already. */
type Line = PhoneMessage | { id: string; passedOn: PhoneMessage["passedOn"] };

export class Chats {
  readonly #paths: Paths;
  readonly #floors = new Map<string, PhoneMessage[]>();

  constructor(paths: Paths) {
    this.#paths = paths;
  }

  #file(floor: string): string {
    return join(phoneDir(this.#paths), "chats", `${floor}.jsonl`);
  }

  of(floor: string): readonly PhoneMessage[] {
    let all = this.#floors.get(floor);
    if (!all) {
      const byId = new Map<string, PhoneMessage>();
      const text = existsSync(this.#file(floor)) ? readFileSync(this.#file(floor), "utf8") : "";
      for (const line of text.split("\n")) {
        try {
          const l = JSON.parse(line) as Line;
          if ("text" in l) byId.set(l.id, l);
          else if (byId.has(l.id)) byId.get(l.id)!.passedOn = l.passedOn;
        } catch {
          // The end, or cut off while it was written.
        }
      }
      all = [...byId.values()];
      this.#floors.set(floor, all);
    }
    return all;
  }

  add(floor: string, message: Omit<PhoneMessage, "id" | "at">): PhoneMessage {
    const m: PhoneMessage = { id: randomUUID(), at: new Date().toISOString(), ...message };
    this.of(floor); // read first, or it would be there twice
    this.#write(floor, m);
    this.#floors.get(floor)!.push(m);
    return m;
  }

  passedOn(floor: string, id: string, passedOn: NonNullable<PhoneMessage["passedOn"]>): void {
    this.#write(floor, { id, passedOn });
    this.#floors.get(floor)!.find((m) => m.id === id)!.passedOn = passedOn;
  }

  #write(floor: string, line: Line): void {
    mkdirSync(join(this.#file(floor), ".."), { recursive: true });
    appendFileSync(this.#file(floor), JSON.stringify(line) + "\n", { mode: 0o600 });
  }
}
