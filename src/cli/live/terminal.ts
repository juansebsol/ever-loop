import { emitKeypressEvents, type Interface } from "node:readline";
import { createInterface } from "node:readline/promises";

export interface Key {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  sequence?: string;
}

/** What the live screen needs from a terminal, so tests can stand in for one. */
export interface Terminal {
  size(): { columns: number; rows: number };
  /** Take over the screen and send keys to `onKey`. */
  open(onKey: (text: string | undefined, key: Key) => void, onResize: () => void): void;
  /** Give the screen back exactly as it was. */
  close(): void;
  draw(lines: string[]): void;
  /** Wait for Enter while the screen is closed. */
  pause(): Promise<void>;
}

export class RealTerminal implements Terminal {
  #restore: (() => void) | null = null;
  #last = "";

  size(): { columns: number; rows: number } {
    return { columns: process.stdout.columns || 80, rows: process.stdout.rows || 24 };
  }

  open(onKey: (text: string | undefined, key: Key) => void, onResize: () => void): void {
    const { stdin, stdout } = process;
    const resized = () => {
      this.#last = "";
      onResize();
    };
    const quit = () => process.exit(0); // runs the exit handler below
    // Node waits this long to see whether Esc starts a longer key code. Its default of 500 ms feels broken.
    emitKeypressEvents(stdin, { escapeCodeTimeout: 40 } as unknown as Interface);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("keypress", onKey);
    stdout.on("resize", resized);
    process.on("SIGTERM", quit);
    process.on("SIGHUP", quit);
    // Second screen, no cursor, and pasted text marked as such.
    stdout.write("\x1b[?1049h\x1b[?25l\x1b[?2004h");
    this.#last = "";
    this.#restore = () => {
      this.#restore = null;
      stdin.off("keypress", onKey);
      stdout.off("resize", resized);
      process.off("SIGTERM", quit);
      process.off("SIGHUP", quit);
      process.off("exit", exit);
      stdout.write("\x1b[?2004l\x1b[?25h\x1b[?1049l");
      stdin.setRawMode(false);
      stdin.pause();
    };
    const exit = () => this.#restore?.();
    process.on("exit", exit);
  }

  close(): void {
    this.#restore?.();
  }

  draw(lines: string[]): void {
    if (!this.#restore) return;
    const frame = `\x1b[H${lines.map((l) => `${l}\x1b[K`).join("\r\n")}\x1b[J`;
    if (frame === this.#last) return;
    this.#last = frame;
    process.stdout.write(frame);
  }

  async pause(): Promise<void> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      await rl.question("\nPress Enter to go back ");
    } catch {
      // Ctrl-C and Ctrl-D also mean "go back".
    } finally {
      rl.close();
    }
  }
}
