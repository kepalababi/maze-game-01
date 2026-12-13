// Procedural sound for Wickdeep: no audio files, everything is synthesised
// with WebAudio so the game folder stays self-contained and offline.
// A soft drip-and-hum ambience sits under short, readable feedback tones:
// a chime for a gem, a clunk for the key, a hiss for the flare, a low
// warning pulse when a wisp is close.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.ambienceStarted = false;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return false;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    return true;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  tone({ freq = 440, end = null, type = 'sine', dur = 0.18, gain = 0.16, delay = 0 }) {
    if (this.muted || !this.ensure()) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (end !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, end), t0 + dur);
    amp.gain.setValueAtTime(0, t0);
    amp.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(amp).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  noise({ dur = 0.3, gain = 0.12, filterFreq = 900, delay = 0 }) {
    if (this.muted || !this.ensure()) return;
    const t0 = this.ctx.currentTime + delay;
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(gain, t0);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    source.connect(filter).connect(amp).connect(this.master);
    source.start(t0);
  }

  step(hurrying) {
    this.noise({ dur: 0.07, gain: hurrying ? 0.05 : 0.035, filterFreq: 420 });
  }

  gem(combo = 0) {
    const base = 880 * Math.pow(1.059, Math.min(combo, 8));
    this.tone({ freq: base, type: 'sine', dur: 0.22, gain: 0.14 });
    this.tone({ freq: base * 1.5, type: 'sine', dur: 0.3, gain: 0.09, delay: 0.05 });
  }

  key() {
    this.tone({ freq: 523, type: 'triangle', dur: 0.16, gain: 0.16 });
    this.tone({ freq: 784, type: 'triangle', dur: 0.22, gain: 0.16, delay: 0.1 });
    this.noise({ dur: 0.12, gain: 0.06, filterFreq: 3200, delay: 0.02 });
  }

  unlock() {
    this.noise({ dur: 0.25, gain: 0.14, filterFreq: 700 });
    this.tone({ freq: 196, end: 98, type: 'square', dur: 0.35, gain: 0.07, delay: 0.05 });
    this.tone({ freq: 659, type: 'triangle', dur: 0.4, gain: 0.12, delay: 0.22 });
  }

  oil() {
    this.tone({ freq: 392, end: 587, type: 'sine', dur: 0.28, gain: 0.13 });
  }

  flare() {
    this.noise({ dur: 0.45, gain: 0.2, filterFreq: 2400 });
    this.tone({ freq: 1180, end: 320, type: 'sawtooth', dur: 0.4, gain: 0.05 });
  }

  hurt() {
    this.tone({ freq: 220, end: 82, type: 'sawtooth', dur: 0.35, gain: 0.16 });
    this.noise({ dur: 0.2, gain: 0.1, filterFreq: 500 });
  }

  wispNear() {
    this.tone({ freq: 1244, end: 1175, type: 'sine', dur: 0.16, gain: 0.045 });
  }

  descend() {
    [392, 330, 262, 196].forEach((freq, i) =>
      this.tone({ freq, type: 'triangle', dur: 0.34, gain: 0.13, delay: i * 0.13 }),
    );
  }

  fanfare() {
    [523, 659, 784, 1047].forEach((freq, i) =>
      this.tone({ freq, type: 'triangle', dur: 0.5, gain: 0.14, delay: i * 0.14 }),
    );
    this.tone({ freq: 1319, type: 'sine', dur: 0.9, gain: 0.1, delay: 0.6 });
  }

  gameOver() {
    [330, 262, 196, 131].forEach((freq, i) =>
      this.tone({ freq, type: 'triangle', dur: 0.55, gain: 0.13, delay: i * 0.22 }),
    );
  }

  startAmbience() {
    if (this.ambienceStarted || !this.ensure()) return;
    this.ambienceStarted = true;
    // A barely-there stone-room hum: two detuned low sines through a slow
    // breathing gain. Drips are scheduled from the game loop instead, so
    // they can react to depth.
    const gain = this.ctx.createGain();
    gain.gain.value = 0.016;
    gain.connect(this.master);
    for (const freq of [55, 55.7, 110.4]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.connect(gain);
      osc.start();
    }
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.007;
    lfo.connect(lfoGain).connect(gain.gain);
    lfo.start();
  }

  drip() {
    this.tone({ freq: 1400, end: 620, type: 'sine', dur: 0.14, gain: 0.05 });
  }
}
