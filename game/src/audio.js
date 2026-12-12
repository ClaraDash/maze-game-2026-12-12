// Synthesized sound for Starfall Labyrinth. No audio files: every cue is
// a small WebAudio envelope, created lazily after the first key press or
// touch so the browser never warns about a blocked AudioContext.

export class LanternAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
  }

  tone(freq, seconds, type = "sine", gain = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + seconds);
    env.gain.setValueAtTime(0, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
    osc.connect(env).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + seconds + 0.05);
  }

  noise(seconds, gain = 0.1, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * seconds));
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const env = this.ctx.createGain();
    env.gain.value = gain;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 900;
    src.connect(filter).connect(env).connect(this.master);
    src.start(t0);
  }

  step() { this.tone(190 + Math.random() * 40, 0.05, "triangle", 0.035); }
  bump() { this.tone(110, 0.09, "square", 0.05, 80); }
  star(chain = 0) { this.tone(740 * Math.pow(1.059, Math.min(chain, 12)), 0.22, "sine", 0.13); }
  key() { this.tone(880, 0.18, "triangle", 0.16); this.tone(1318, 0.3, "triangle", 0.14, null, 0.09); }
  gate() { this.noise(0.35, 0.12); this.tone(196, 0.4, "triangle", 0.12, 392); }
  hurt() { this.tone(320, 0.3, "sawtooth", 0.12, 110); this.noise(0.18, 0.08); }
  checkpoint() { this.tone(523, 0.2, "sine", 0.12); this.tone(784, 0.32, "sine", 0.12, null, 0.1); }
  dash() { this.noise(0.14, 0.06); }
  sealed() { this.tone(233, 0.25, "square", 0.07); this.tone(220, 0.3, "square", 0.07, null, 0.12); }
  clear() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.42, "triangle", 0.15, null, i * 0.11));
  }
  gameOver() {
    [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.5, "triangle", 0.14, null, i * 0.16));
  }
  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }
}
