/** Fully synthesised sound: engine, weapons, impacts and an adaptive score. */
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
const CHORDS = [[38, 57, 62, 65], [34, 58, 62, 65], [41, 57, 60, 65], [36, 55, 60, 64]];
const ARP = [0, 2, 1, 3, 2, 1, 3, 2];

export class Sound {
  private c?: AudioContext;
  private master!: GainNode; private sfx!: GainNode; private music!: GainNode; private verb!: ConvolverNode;
  private noise!: AudioBuffer;
  private eng?: { a: OscillatorNode; b: OscillatorNode; f: BiquadFilterNode; g: GainNode; ng: GainNode; nf: BiquadFilterNode };
  private step = 0; private next = 0; private timer = 0;
  private vol = 0.7; private mvol = 0.6;
  intensity = 0;

  start() {
    if (this.c) { void this.c.resume(); return; }
    try { this.c = new AudioContext(); } catch { return; }
    const c = this.c;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.connect(c.destination);
    this.master = c.createGain(); this.master.gain.value = this.vol; this.master.connect(comp);
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.gain.value = this.mvol; this.music.connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ir = c.createBuffer(2, c.sampleRate * 2.6, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * (1 - i / x.length) ** 3.2; }
    this.verb = c.createConvolver(); this.verb.buffer = ir;
    const vg = c.createGain(); vg.gain.value = 0.35; this.verb.connect(vg); vg.connect(this.master);
    // engine
    const a = c.createOscillator(), b = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    a.type = "sawtooth"; b.type = "sawtooth"; f.type = "lowpass"; f.frequency.value = 300; g.gain.value = 0;
    a.connect(f); b.connect(f); f.connect(g); g.connect(this.sfx); a.start(); b.start();
    const n = c.createBufferSource(), nf = c.createBiquadFilter(), ng = c.createGain();
    n.buffer = this.noise; n.loop = true; nf.type = "bandpass"; nf.Q.value = 0.5; ng.gain.value = 0;
    n.connect(nf); nf.connect(ng); ng.connect(this.sfx); n.start();
    this.eng = { a, b, f, g, ng, nf };
    this.next = c.currentTime + 0.1;
    this.timer = window.setInterval(() => this.schedule(), 60);
  }
  stop() { clearInterval(this.timer); }
  suspend(s: boolean) { if (this.c) void (s ? this.c.suspend() : this.c.resume()); }
  volumes(master: number, music: number) {
    this.vol = master; this.mvol = music;
    if (this.c) { this.master.gain.value = master; this.music.gain.value = music; }
  }
  engine(speed: number, boost: boolean, on: boolean) {
    if (!this.c || !this.eng) return;
    const t = this.c.currentTime, e = this.eng, s = speed / 120;
    e.a.frequency.setTargetAtTime(46 * s + 22, t, 0.12); e.b.frequency.setTargetAtTime(69.6 * s + 32, t, 0.12);
    e.f.frequency.setTargetAtTime(boost ? 900 : 330, t, 0.15);
    e.g.gain.setTargetAtTime(on ? 0.05 : 0, t, 0.15);
    e.nf.frequency.setTargetAtTime(500 * s + (boost ? 700 : 0), t, 0.15);
    e.ng.gain.setTargetAtTime(on ? (boost ? 0.17 : 0.06) : 0, t, 0.15);
  }
  private burst(type: BiquadFilterType, f0: number, f1: number, dur: number, vol: number, wet = 0, dest?: AudioNode, at?: number) {
    if (!this.c) return;
    const c = this.c, t = at ?? c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    s.connect(f); f.connect(g); g.connect(dest ?? this.sfx);
    if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w); w.connect(this.verb); }
    s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }
  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, dest?: AudioNode, at?: number, attack = 0.002, wet = 0) {
    if (!this.c) return;
    const c = this.c, t = at ?? c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g); g.connect(dest ?? this.sfx);
    if (wet) { const w = c.createGain(); w.gain.value = wet; g.connect(w); w.connect(this.verb); }
    o.start(t); o.stop(t + dur + 0.02);
  }
  gun() { this.burst("bandpass", 2600, 500, 0.09, 0.32); this.tone("square", 420, 70, 0.08, 0.07); }
  enemyGun(d: number) { const v = Math.max(0, 1 - d / 900) * 0.16; if (v > 0.01) { this.burst("bandpass", 1300, 300, 0.12, v); this.tone("sawtooth", 260, 90, 0.1, v * 0.4); } }
  missile() { this.burst("bandpass", 500, 2600, 0.7, 0.4, 0.3); this.tone("sawtooth", 90, 260, 0.5, 0.06); }
  boom(size: number, dist: number) {
    const v = Math.min(1, size) / (1 + dist / 420);
    this.burst("lowpass", 1500, 60, 0.7 + size * 0.9, v * 0.9, 0.6); this.tone("sine", 110, 28, 0.5 + size * 0.5, v * 0.8);
  }
  hit() { this.tone("triangle", 1650, 1200, 0.045, 0.09); }
  kill() { this.tone("triangle", 880, 880, 0.12, 0.12, undefined, undefined, 0.002, 0.3); this.tone("triangle", 1318, 1318, 0.26, 0.12, undefined, (this.c?.currentTime ?? 0) + 0.07, 0.002, 0.3); }
  hurt() { this.burst("lowpass", 900, 120, 0.24, 0.6); this.tone("square", 150, 50, 0.16, 0.12); }
  lock() { this.tone("square", 1040, 1040, 0.05, 0.045); this.tone("square", 1040, 1040, 0.05, 0.045, undefined, (this.c?.currentTime ?? 0) + 0.09); }
  gate() { [74, 81, 86].forEach((m, i) => this.tone("triangle", hz(m), hz(m), 0.5, 0.11, undefined, (this.c?.currentTime ?? 0) + i * 0.07, 0.004, 0.5)); }
  whoosh() { this.burst("bandpass", 300, 1700, 0.42, 0.4, 0.2); }
  radio() { this.burst("highpass", 3000, 2500, 0.07, 0.08); this.tone("sine", 1200, 1200, 0.05, 0.03); }
  click() { this.tone("triangle", 520, 390, 0.06, 0.12); }

  private schedule() {
    const c = this.c; if (!c || c.state !== "running") return;
    if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    const s16 = 60 / 126 / 4, I = this.intensity;
    while (this.next < c.currentTime + 0.2) {
      const t = this.next, s = this.step, ch = CHORDS[Math.floor(s / 32) % 4], b = s % 16;
      if (s % 32 === 0) for (const n of ch.slice(1)) for (const det of [0, 0.08]) {
        const o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), D = s16 * 33;
        o.type = "sawtooth"; o.frequency.value = hz(n + det); f.type = "lowpass"; f.frequency.setValueAtTime(420, t); f.frequency.linearRampToValueAtTime(750 + I * 420, t + D * 0.6);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.028, t + D * 0.35); g.gain.linearRampToValueAtTime(0, t + D);
        o.connect(f); f.connect(g); g.connect(this.music); g.connect(this.verb); o.start(t); o.stop(t + D);
      }
      if (I >= 1) {
        if ([0, 3, 6, 8, 11, 14].includes(b)) this.tone("sawtooth", hz(ch[0]), hz(ch[0]), 0.17, 0.075, this.music, t, 0.004);
        if (b % 2 === 0) { const n = ch[1 + (ARP[(s / 2) % 8] % 3)] + 12; this.tone("triangle", hz(n), hz(n), 0.24, 0.06, this.music, t, 0.004, 0.4); }
        if (b === 0 || b === 10) this.tone("sine", 118, 40, 0.34, 0.42, this.music, t);
      }
      if (I >= 2) {
        if (b % 4 === 0 || b === 7) this.tone("sine", 126, 42, 0.25, 0.4, this.music, t);
        if (b === 4 || b === 12) this.burst("bandpass", 1900, 900, 0.18, 0.24, 0.3, this.music, t);
        this.burst("highpass", 8000, 7000, 0.035, b % 2 ? 0.025 : 0.05, 0, this.music, t);
      }
      if (I >= 3) {
        if (b >= 13) this.tone("sine", 175 - (b - 13) * 24, 60, 0.22, 0.3, this.music, t);
        if (s % 32 === 0 || s % 32 === 12) for (const n of [ch[0] + 12, ch[0] + 19]) this.tone("sawtooth", hz(n), hz(n) * 0.995, 0.9, 0.07, this.music, t, 0.05, 0.6);
      }
      this.step++; this.next += s16;
    }
  }
}
