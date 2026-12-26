import type { Kind, PhoneMessage, VoiceEngine } from "../server/types.ts";
import { Ears, wavOf } from "../world/ears.ts";
import { isSpeech, sayable, Sentences } from "../world/speech.ts";
import { askOnPhone, OutOfMoney, readList, speech, writeDown } from "./api.ts";

/**
 * A call with somebody from the team. The microphone is listened to right here
 * in the browser. Once the owner is finished, what they said is written down,
 * answered, and spoken sentence by sentence while the rest is still on its way.
 */

export type CallState = "ringing" | "listening" | "hearing" | "thinking" | "speaking" | "over";

export interface CallLine {
  from: "owner" | "them";
  text: string;
  /** Once the answer is complete: with its picture, and what can be passed on. */
  message?: PhoneMessage;
}

export interface Called {
  floor: string;
  /** What they know about. Null when nothing was done on their floor yet. */
  session: string | null;
  who: string;
  kind: Pick<Kind, "role" | "color">;
}

/** So long nobody has to say anything. After that the line is closed, with a microphone that was forgotten. */
const FORGOTTEN_MS = 4 * 60_000;
/** Sentences that are made while another one is spoken. */
const AHEAD = 2;
/** More letters than this in one sentence are not read out. */
const LONGEST = 900;

/** An answer that is being said. */
class Answer {
  readonly line: CallLine = { from: "them", text: "" };
  readonly sentences: string[] = [];
  readonly sounds: Array<Promise<AudioBuffer | null>> = [];
  /** Nothing more will be written. */
  complete = false;
  /** The owner spoke up, or hung up. */
  cut = false;
  /** What they had heard then. */
  heardUntil: string | undefined;
  /** Sentences that were said to their end. */
  said = 0;
  now: { source: AudioBufferSourceNode; from: number; seconds: number } | null = null;
  #wake: (() => void) | null = null;

  get over(): boolean {
    return this.cut || (this.complete && this.said >= this.sentences.length);
  }

  /** Resolves when there is another sentence, or none will come. */
  async more(n: number): Promise<boolean> {
    while (n >= this.sentences.length && !this.complete && !this.cut) await new Promise<void>((go) => (this.#wake = go));
    return n < this.sentences.length && !this.cut;
  }
  wake(): void {
    this.#wake?.();
    this.#wake = null;
  }

  /** What the owner has heard until this moment. */
  heard(at: number): string {
    const whole = this.sentences.slice(0, this.said);
    const words = this.now ? (this.sentences[this.said] ?? "").split(" ") : [];
    const share = this.now ? Math.min(1, Math.max(0, (at - this.now.from) / this.now.seconds)) : 0;
    return [...whole, ...words.slice(0, Math.floor(words.length * share))].join(" ");
  }
}

export class Call {
  readonly id = crypto.randomUUID();
  readonly floor: string;
  readonly session: string | null;
  readonly who: string;
  readonly kind: Pick<Kind, "role" | "color">;
  readonly lines: CallLine[] = [];
  /** When they picked up. */
  since: number | null = null;
  muted = false;
  /** What went wrong. When the state is "over", the reason for it. */
  problem: string | null = null;
  outOfMoney = false;
  /** Whose voices are used. */
  engine: VoiceEngine | null = null;
  /** The voices changed in the middle, because ElevenLabs could not go on. */
  changedVoices = false;

  readonly #tell: () => void;
  readonly #mouth = new AudioContext();
  readonly #meter = new AnalyserNode(this.#mouth, { fftSize: 512, smoothingTimeConstant: 0.6 });
  readonly #volume = new Float32Array(512);
  readonly #ears = new Ears();
  #hears: AudioContext | null = null;
  #microphone: MediaStream | null = null;
  #ringing: ReturnType<typeof setInterval> | undefined;
  #forgotten: ReturnType<typeof setTimeout> | undefined;
  #answer: Answer | null = null;
  #hearing = false;
  /** How many things the owner said are still being written down. */
  #writing = 0;
  #over = false;
  /** One after the other, or two short sentences could change places. */
  #written: Promise<void> = Promise.resolve();

  /** Has to be made in a click, or browsers keep it silent. */
  constructor(at: Called, tell: () => void) {
    ({ floor: this.floor, session: this.session, who: this.who, kind: this.kind } = at);
    this.#tell = tell;
    this.#meter.connect(this.#mouth.destination);
    this.#ring();
    void this.#start();
  }

  get state(): CallState {
    if (this.#over) return "over";
    if (this.since === null) return "ringing";
    if (this.#hearing) return "hearing";
    if (this.#writing) return "thinking";
    if (!this.#answer || this.#answer.over) return "listening";
    return this.#answer.now ? "speaking" : "thinking";
  }

  /** The sentence that is being said. */
  get caption(): string | null {
    const a = this.#answer;
    return this.state === "speaking" ? (a!.sentences[a!.said] ?? null) : null;
  }

  /** How loud whoever speaks is, from 0 to 1. */
  get loudness(): number {
    if (this.state !== "speaking") return this.muted ? 0 : this.#ears.level;
    this.#meter.getFloatTimeDomainData(this.#volume);
    let sum = 0;
    for (const x of this.#volume) sum += x * x;
    return Math.min(1, Math.sqrt(sum / this.#volume.length) * 5);
  }

  mute(muted: boolean): void {
    this.muted = muted;
    for (const t of this.#microphone?.getAudioTracks() ?? []) t.enabled = !muted;
    this.#ears.forget();
    if (this.#hearing) this.#goOn();
    this.#tell();
  }

  /** The owner wants to say something now. */
  interrupt(): void {
    const a = this.#answer;
    if (!a || a.over) return;
    a.heardUntil = a.heard(this.#mouth.currentTime);
    a.cut = true;
    a.now?.source.stop();
    a.wake();
    this.#tell();
  }

  hangUp(problem: string | null = null): void {
    if (this.#over) return;
    this.#over = true;
    this.problem = problem;
    clearInterval(this.#ringing);
    clearTimeout(this.#forgotten);
    this.interrupt();
    this.#deaf();
    void this.#mouth.close();
    this.#tell();
  }

  #deaf(): void {
    for (const t of this.#microphone?.getTracks() ?? []) t.stop();
    void this.#hears?.close();
    this.#hears = null;
  }

  // ---- Picking up ----

  /** Two soft tones, until they pick up. */
  #ring(): void {
    const once = () => {
      for (const [i, hertz] of [587, 740].entries()) {
        const at = this.#mouth.currentTime + 0.04 + i * 0.17;
        const tone = new OscillatorNode(this.#mouth, { frequency: hertz });
        const volume = new GainNode(this.#mouth, { gain: 0 });
        volume.gain.setValueAtTime(0, at);
        volume.gain.linearRampToValueAtTime(0.07, at + 0.02);
        volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
        tone.connect(volume).connect(this.#mouth.destination);
        tone.start(at);
        tone.stop(at + 1);
      }
    };
    once();
    this.#ringing = setInterval(once, 2000);
  }

  async #start(): Promise<void> {
    try {
      const { floor, session, who } = this;
      // First what can fail without a question to the owner. The voices take a second or two to load.
      const ready = readList("phone-ready", { floor, who, ...(session ? { session } : {}) });
      const [microphone] = await Promise.all([this.#listen(), ready]);
      if (this.#over) return;
      clearInterval(this.#ringing);
      this.since = Date.now();
      this.#rest();
      const hello = new Answer();
      this.#answer = hello;
      hello.complete = true;
      this.#add(hello, [`Hi, ${who} here.`]);
      hello.line.text = hello.sentences[0]!;
      this.lines.push(hello.line);
      microphone.port.onmessage = ({ data }: MessageEvent<Float32Array>) => this.#take(data);
      await this.#say(hello);
    } catch (e) {
      this.hangUp((e as Error).message);
    }
  }

  async #listen(): Promise<AudioWorkletNode> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch((e: DOMException) => {
      throw new Error(
        e.name === "NotAllowedError" ? "The browser does not let the office use your microphone. Allow it beside the address of this page, then call again." : e.name === "NotFoundError" ? "This computer has no microphone that the browser can find." : `The microphone does not work: ${e.message}`,
      );
    });
    this.#microphone = stream;
    if (this.#over) for (const t of stream.getTracks()) t.stop();
    const hears = (this.#hears = new AudioContext());
    await hears.audioWorklet.addModule("/ears.js");
    const node = new AudioWorkletNode(hears, "ears", { numberOfOutputs: 0 });
    new MediaStreamAudioSourceNode(hears, { mediaStream: stream }).connect(node);
    return node;
  }

  #rest(): void {
    clearTimeout(this.#forgotten);
    this.#forgotten = setTimeout(() => this.hangUp("Nobody said anything for a while, so the call ended."), FORGOTTEN_MS);
  }

  // ---- Listening ----

  #take(piece: Float32Array): void {
    if (this.#over || this.muted) return;
    const h = this.#ears.add(piece, this.state === "speaking");
    if (!h) return;
    if ("began" in h) {
      // They stop at once. If it was only a noise, they go on where they were.
      this.#hearing = true;
      void this.#mouth.suspend();
      return this.#tell();
    }
    if ("nothing" in h) return this.#goOn();
    this.#hearing = false;
    this.#writing++;
    this.#tell();
    this.#written = this.#written
      .then(() => this.#answerTo(h.said))
      .catch((e: unknown) => {
        this.problem = (e as Error).message;
        this.#goOn();
      })
      .finally(() => {
        this.#writing--;
        this.#tell();
      });
  }

  #goOn(): void {
    this.#hearing = false;
    if (!this.#over) void this.#mouth.resume();
    this.#tell();
  }

  async #answerTo(said: Float32Array): Promise<void> {
    const { text } = await writeDown(wavOf(said));
    if (this.#over) return;
    if (!isSpeech(text)) return this.#hearing ? undefined : this.#goOn();
    this.#rest();
    this.problem = null;
    this.interrupt();
    if (!this.#hearing) void this.#mouth.resume();
    // The first hello was no answer, so nobody has to know how much of it was heard.
    const heard = this.lines.length > 1 ? this.#answer?.heardUntil?.slice(-300) : undefined;
    this.lines.push({ from: "owner", text });
    void this.#ask(text, heard);
  }

  // ---- Answering ----

  async #ask(text: string, heard: string | undefined): Promise<void> {
    const a = new Answer();
    this.#answer = a;
    this.lines.push(a.line);
    this.#tell();
    const cutter = new Sentences();
    const saying = this.#say(a);
    try {
      const { floor, session, who, id: call } = this;
      a.line.message = await askOnPhone({ floor, session, who, text, call, ...(heard === undefined ? {} : { heard }) }, (piece) => {
        a.line.text += piece;
        this.#add(a, cutter.add(piece));
        this.#tell();
      });
      a.line.text = a.line.message.text;
      this.#add(a, cutter.end());
    } catch (e) {
      if (!a.line.text) this.lines.splice(this.lines.indexOf(a.line), 1);
      if (e instanceof OutOfMoney) {
        this.outOfMoney = true;
        return this.hangUp("What the phone may spend today is used up.");
      }
      if (!this.#over) this.problem = (e as Error).message;
    } finally {
      a.complete = true;
      a.wake();
      this.#tell();
    }
    await saying;
  }

  #add(a: Answer, sentences: string[]): void {
    a.sentences.push(...sentences.map((s) => sayable(s).slice(0, LONGEST)).filter(isSpeech));
    this.#prepare(a);
    a.wake();
  }

  /** Have the next sentences spoken, so that there is no pause between them. */
  #prepare(a: Answer): void {
    while (!a.cut && a.sounds.length < Math.min(a.sentences.length, a.said + 1 + AHEAD)) {
      const n = a.sounds.length;
      a.sounds.push(
        speech({ floor: this.floor, who: this.who, text: a.sentences[n]!, before: a.sentences.slice(0, n).join(" ").slice(-300) }).then(
          ({ sound, engine }) => {
            this.changedVoices ||= this.engine !== null && this.engine !== engine;
            this.engine = engine;
            return this.#over ? null : this.#mouth.decodeAudioData(sound);
          },
        ).catch((e: unknown) => {
          // The words are on the screen all the same.
          if (!this.#over) this.problem = (e as Error).message;
          return null;
        }),
      );
    }
  }

  async #say(a: Answer): Promise<void> {
    while (await a.more(a.said)) {
      const sound = await a.sounds[a.said]!;
      if (a.cut || this.#over) return;
      if (sound) {
        const source = new AudioBufferSourceNode(this.#mouth, { buffer: sound });
        source.connect(this.#meter);
        a.now = { source, from: this.#mouth.currentTime, seconds: sound.duration };
        this.#tell();
        await new Promise<void>((done) => {
          source.onended = () => done();
          source.start();
        });
        a.now = null;
        if (a.cut) return this.#tell();
      }
      a.said++;
      this.#prepare(a);
      this.#tell();
    }
  }
}
