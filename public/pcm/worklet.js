// Turns microphone audio into 16 kHz PCM16 chunks of 100 ms.
class Pcm extends AudioWorkletProcessor {
  constructor() { super(); this.out = []; this.pos = 0; }
  process([input]) {
    const data = input[0];
    if (!data) return true;
    const step = sampleRate / 16000;
    for (; this.pos < data.length; this.pos += step) this.out.push(Math.max(-1,Math.min(1,data[Math.floor(this.pos)])) * 32767);
    this.pos -= data.length;
    if (this.out.length >= 1600) { const chunk = Int16Array.from(this.out.splice(0)); this.port.postMessage(chunk.buffer,[chunk.buffer]); }
    return true;
  }
}
registerProcessor("pcm",Pcm);
