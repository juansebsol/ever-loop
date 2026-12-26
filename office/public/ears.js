// Runs beside the page, on the browser's audio thread: turns the microphone into pieces of 20 ms at 16 kHz.
class Ears extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.sum = 0;
    this.weight = 0;
    this.piece = new Float32Array(320);
    this.at = 0;
  }

  process([input]) {
    const channel = input[0];
    if (!channel) return true;
    for (const x of channel) {
      // The average over each step also takes away what is too high for 16 kHz.
      const room = this.step - this.weight;
      const part = Math.min(1, room);
      this.sum += x * part;
      this.weight += part;
      if (this.weight < this.step - 1e-6) continue;
      this.piece[this.at++] = this.sum / this.step;
      this.sum = x * (1 - part);
      this.weight = 1 - part;
      if (this.at < 320) continue;
      this.port.postMessage(this.piece, [this.piece.buffer]);
      this.piece = new Float32Array(320);
      this.at = 0;
    }
    return true;
  }
}
registerProcessor("ears", Ears);
