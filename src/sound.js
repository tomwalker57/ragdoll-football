// Sounds, all synthesised with Web Audio (no sound files): ball strikes,
// headers, bounces, the post / bar, the net, the keeper's gloves, footsteps,
// body thuds, the crowd (a murmur, cheers, "ooh"s) and menu blips.
// Browsers only start audio after a click / key press; a gamepad press is
// tried too (some browsers count it).

export class Sound {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;          // 0..1 (settings)
    this.crowdOn = true;        // the stadium has a crowd, the training ground doesn't
    this.last = {};             // per sound: when it last played (throttle)
    const start = () => this.unlock();
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, start, { capture: true });
    window.addEventListener('gamepadconnected', start);
  }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      // a gentle compressor so a cheer on top of a strike doesn't clip
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      this.master.connect(comp).connect(this.ctx.destination);
      this.noiseBuf = this.makeNoise(2, false);
      this.brownBuf = this.makeNoise(4, true);
      this.startCrowd();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }
  get ready() { return this.ctx && this.ctx.state === 'running' && this.volume > 0; }
  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  makeNoise(sec, brown) {
    const n = Math.floor(this.ctx.sampleRate * sec), buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return buf;
  }
  // (not the same sound twice within `gap` s)
  gate(name, gap) {
    if (!this.ready) return false;
    const t = this.ctx.currentTime;
    if (t - (this.last[name] ?? -9) < gap) return false;
    this.last[name] = t;
    return true;
  }
  env(gain, t, a, peak, d) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  noise(t, { type = 'lowpass', freq = 800, q = 1, a = 0.002, peak = 0.5, d = 0.1, buf = this.noiseBuf, sweepTo = null, out = this.master }) {
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + a + d);
    const g = this.ctx.createGain(); this.env(g, t, a, peak, d);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 1.5); src.stop(t + a + d + 0.05);
  }
  tone(t, { type = 'sine', f0 = 200, f1 = null, a = 0.002, peak = 0.4, d = 0.1, out = this.master }) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    const g = this.ctx.createGain(); this.env(g, t, a, peak, d);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + a + d + 0.05);
  }

  // ---------- the ball ----------
  // strike with the boot: a leathery thump, louder and brighter the harder it's hit
  kick(speed) {
    if (!this.gate('kick', 0.08)) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 25);
    this.tone(t, { f0: 150 + 60 * k, f1: 55, peak: 0.35 + 0.5 * k, d: 0.09 + 0.05 * k });
    this.noise(t, { type: 'bandpass', freq: 900 + 1600 * k, q: 0.9, peak: 0.25 + 0.55 * k, d: 0.04 + 0.03 * k });
    this.noise(t, { type: 'highpass', freq: 3000, peak: 0.08 + 0.15 * k, d: 0.02 });
  }
  // off the head: duller, lower
  header(speed) {
    if (!this.gate('kick', 0.08)) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 18);
    this.tone(t, { f0: 120 + 30 * k, f1: 60, peak: 0.3 + 0.4 * k, d: 0.1 });
    this.noise(t, { type: 'bandpass', freq: 600 + 600 * k, q: 1.1, peak: 0.2 + 0.35 * k, d: 0.05 });
  }
  // off the chest / knee / body
  body(speed) {
    if (!this.gate('kick', 0.08)) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 15);
    this.tone(t, { f0: 100, f1: 50, peak: 0.2 + 0.3 * k, d: 0.1 });
    this.noise(t, { freq: 500, peak: 0.15 + 0.2 * k, d: 0.06 });
  }
  bounce(vy) {
    if (vy < 0.8 || !this.gate('bounce', 0.07)) return;
    const t = this.ctx.currentTime, k = Math.min(1, vy / 10);
    this.tone(t, { f0: 110 + 40 * k, f1: 50, peak: 0.12 + 0.45 * k, d: 0.07 });
    this.noise(t, { freq: 700, peak: 0.06 + 0.2 * k, d: 0.05 });
  }
  // the post or the bar: a ringing clang
  post(speed) {
    if (!this.gate('post', 0.2)) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 20);
    for (const [f, p, d] of [[523, 0.3, 1.1], [1307, 0.16, 0.7], [2380, 0.09, 0.45], [3620, 0.05, 0.3]]) this.tone(t, { f0: f, peak: p * (0.4 + 0.6 * k), d });
    this.noise(t, { type: 'bandpass', freq: 2000, q: 2, peak: 0.3 * k + 0.1, d: 0.04 });
  }
  // into the net: a soft swish
  net(speed) {
    if (!this.gate('net', 0.4)) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 20);
    this.noise(t, { type: 'bandpass', freq: 2500, sweepTo: 900, q: 0.7, a: 0.02, peak: 0.15 + 0.35 * k, d: 0.45 });
  }
  // the keeper's gloves: a slap
  glove(speed) {
    if (!this.gate('glove', 0.15)) return;
    const t = this.ctx.currentTime, k = Math.min(1, speed / 20);
    this.noise(t, { type: 'bandpass', freq: 1400, q: 1.2, peak: 0.25 + 0.5 * k, d: 0.06 });
    this.tone(t, { f0: 180, f1: 80, peak: 0.25 + 0.2 * k, d: 0.07 });
  }

  // ---------- the player ----------
  step(k = 0.5) {
    if (!this.gate('step', 0.09)) return;
    const t = this.ctx.currentTime;
    this.noise(t, { freq: 450 + 300 * Math.random(), peak: 0.05 + 0.08 * k, d: 0.05 });
  }
  thud(k) {   // landing / falling on the grass
    if (!this.gate('thud', 0.15)) return;
    const t = this.ctx.currentTime;
    k = Math.min(1, k);
    this.tone(t, { f0: 90, f1: 40, peak: 0.25 + 0.4 * k, d: 0.15 });
    this.noise(t, { freq: 400, peak: 0.15 + 0.25 * k, d: 0.12 });
  }

  // ---------- the crowd ----------
  startCrowd() {
    const c = this.ctx;
    this.crowdGain = c.createGain(); this.crowdGain.gain.value = 0;
    this.crowdGain.connect(this.master);
    // a murmur: brown noise through a voice-ish band, slowly swelling
    for (const [f, q, v] of [[420, 0.6, 0.5], [900, 1.2, 0.25]]) {
      const src = c.createBufferSource(); src.buffer = this.brownBuf; src.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const g = c.createGain(); g.gain.value = v;
      const lfo = c.createOscillator(); lfo.frequency.value = 0.07 + Math.random() * 0.08;
      const lg = c.createGain(); lg.gain.value = v * 0.35; lfo.connect(lg).connect(g.gain); lfo.start();
      src.connect(bp).connect(g).connect(this.crowdGain); src.start();
    }
    this.setCrowd(this.crowdOn);
  }
  setCrowd(on) {
    this.crowdOn = on;
    if (this.crowdGain) this.crowdGain.gain.setTargetAtTime(on ? 0.22 : 0, this.ctx.currentTime, 0.8);
  }
  // a roar that builds and dies away over a few seconds
  cheer(big = 1) {
    if (!this.crowdOn || !this.gate('cheer', 1.5)) return;
    const t = this.ctx.currentTime;
    for (const [f, q, p] of [[700, 0.5, 0.5], [1500, 0.9, 0.28], [3000, 1.2, 0.1]]) {
      this.noise(t, { type: 'bandpass', freq: f, q, a: 0.25, peak: p * big, d: 3.2, buf: this.brownBuf });
      this.noise(t + 0.15, { type: 'bandpass', freq: f * 1.1, q, a: 0.4, peak: p * 0.6 * big, d: 2.6 });
    }
  }
  // "ooh": a near miss / a save - a swell that falls in pitch
  ooh() {
    if (!this.crowdOn || !this.gate('ooh', 1.5)) return;
    const t = this.ctx.currentTime;
    this.noise(t, { type: 'bandpass', freq: 650, sweepTo: 380, q: 2.2, a: 0.18, peak: 0.55, d: 1.3, buf: this.brownBuf });
    this.noise(t, { type: 'bandpass', freq: 1300, sweepTo: 760, q: 2.5, a: 0.2, peak: 0.22, d: 1.1 });
  }

  // ---------- the referee ----------
  // a pea whistle: a high tone trilled by the pea (fast wobble) with breath noise;
  // full time = two short blasts and a long one
  whistle(full = true) {
    if (!this.ctx || !this.gate('whistle', 1)) return;
    const t0 = this.ctx.currentTime;
    const blasts = full ? [[0, 0.22], [0.36, 0.22], [0.72, 1.0]] : [[0, 0.35]];
    for (const [at, len] of blasts) {
      const t = t0 + at;
      const o = this.ctx.createOscillator(); o.type = 'square'; o.frequency.setValueAtTime(2750, t);
      const lfo = this.ctx.createOscillator(); lfo.frequency.value = 34;
      const depth = this.ctx.createGain(); depth.gain.value = 140;
      lfo.connect(depth).connect(o.frequency);
      const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2800; bp.Q.value = 4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
      g.gain.setValueAtTime(0.16, t + len - 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(bp).connect(g).connect(this.master);
      o.start(t); lfo.start(t); o.stop(t + len + 0.05); lfo.stop(t + len + 0.05);
      this.noise(t, { type: 'bandpass', freq: 3200, q: 1.5, a: 0.02, peak: 0.05, d: len });
    }
  }

  // the last seconds ticking away (scramble)
  tick(last = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.tone(t, { type: 'square', f0: last ? 1320 : 990, peak: 0.05, d: 0.05 });
  }

  // ---------- menus ----------
  blip(up = true) {
    if (!this.gate('blip', 0.04)) return;
    const t = this.ctx.currentTime;
    this.tone(t, { type: 'triangle', f0: up ? 880 : 660, peak: 0.08, d: 0.05 });
  }
  select() {
    if (!this.gate('blip', 0.04)) return;
    const t = this.ctx.currentTime;
    this.tone(t, { type: 'triangle', f0: 660, f1: 1320, peak: 0.1, d: 0.09 });
  }
  achievement() {
    if (!this.gate('ach', 0.5)) return;
    const t = this.ctx.currentTime;
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(t + i * 0.08, { type: 'triangle', f0: f, peak: 0.12, d: 0.25 }));
  }
}
