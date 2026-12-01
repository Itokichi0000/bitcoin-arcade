// よけろ！ビッティ 専用の効果音（Web Audio で合成。素材ファイルなし・オリジナル）。
// unmount で close()、pause/resume で suspend()/resume() する。

const STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class Synth {
  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private held = false;
  private last: Record<string, number> = {};

  constructor(volume = 0.85) {
    try {
      if (typeof AudioContext === 'undefined') return;
      this.ac = new AudioContext();
      const comp = this.ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 6;
      this.out = this.ac.createGain();
      this.out.gain.value = volume;
      this.out.connect(comp).connect(this.ac.destination);
      const len = this.ac.sampleRate;
      this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ac = null;
    }
  }

  private ready(): AudioContext | null {
    const a = this.ac;
    if (!a || !this.out || a.state === 'closed') return null;
    if (a.state === 'suspended' && !this.held) void a.resume().catch(() => {});
    return a;
  }

  /** 同じ音が続けて鳴りすぎないように */
  private gap(name: string, sec: number) {
    const a = this.ready();
    if (!a) return false;
    if (a.currentTime - (this.last[name] ?? -9) < sec) return false;
    this.last[name] = a.currentTime;
    return true;
  }

  suspend() {
    this.held = true;
    void this.ac?.suspend().catch(() => {});
  }

  resume() {
    this.held = false;
    void this.ac?.resume().catch(() => {});
  }

  close() {
    const a = this.ac;
    this.ac = null;
    void a?.close().catch(() => {});
  }

  private tone(f: number, d: number, o: { type?: OscillatorType; v?: number; at?: number; to?: number; attack?: number } = {}) {
    const a = this.ready();
    if (!a) return;
    const s = a.currentTime + (o.at ?? 0);
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(f, s);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, s + d);
    const v = o.v ?? 0.3;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(v, s + (o.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, s + d);
    osc.connect(g).connect(this.out!);
    osc.start(s);
    osc.stop(s + d + 0.05);
  }

  private noise(d: number, o: { type?: BiquadFilterType; f0?: number; f1?: number; q?: number; v?: number; at?: number; attack?: number } = {}) {
    const a = this.ready();
    if (!a || !this.noiseBuf) return;
    const s = a.currentTime + (o.at ?? 0);
    const src = a.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = a.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.Q.value = o.q ?? 1;
    f.frequency.setValueAtTime(o.f0 ?? 2000, s);
    if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, s + d);
    const g = a.createGain();
    const v = o.v ?? 0.3;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(v, s + (o.attack ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, s + d);
    src.connect(f).connect(g).connect(this.out!);
    src.start(s, Math.random() * 0.5);
    src.stop(s + d + 0.05);
  }

  /** ₿コインをとった。n は続けて何枚目か（音が上がる） */
  coin(n: number) {
    const st = STEPS[Math.min(n - 1, STEPS.length - 1)];
    const f = 880 * Math.pow(2, st / 12);
    this.tone(f, 0.09, { type: 'square', v: 0.14 });
    this.tone(f * 1.5, 0.22, { type: 'square', v: 0.14, at: 0.07 });
    this.tone(f * 3, 0.18, { type: 'sine', v: 0.08, at: 0.08 });
  }

  gold() {
    [1319, 1661, 1976, 2637, 3322].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', v: 0.18, at: i * 0.05 }));
    this.noise(0.5, { type: 'highpass', f0: 6000, v: 0.12, attack: 0.05 });
  }

  /** 当たった（ボヨン＋ドスッ） */
  hit() {
    this.tone(180, 0.35, { type: 'sine', v: 0.8, to: 50 });
    this.tone(420, 0.25, { type: 'square', v: 0.12, to: 120 });
    this.noise(0.3, { type: 'lowpass', f0: 2400, f1: 200, v: 0.6 });
    this.tone(660, 0.4, { type: 'triangle', v: 0.14, to: 330, at: 0.08 });
  }

  jump() {
    if (!this.gap('jump', 0.15)) return;
    this.tone(320, 0.22, { type: 'square', v: 0.1, to: 900 });
    this.tone(640, 0.18, { type: 'sine', v: 0.12, to: 1500, at: 0.02 });
  }

  land() {
    if (!this.gap('land', 0.2)) return;
    this.tone(110, 0.14, { type: 'sine', v: 0.4, to: 60 });
    this.noise(0.08, { type: 'lowpass', f0: 900, v: 0.18 });
  }

  /** 火の玉の予告（ゴォッ） */
  warnFire() {
    if (!this.gap('wf', 0.12)) return;
    this.noise(0.5, { type: 'bandpass', f0: 300, f1: 1400, q: 0.8, v: 0.22, attack: 0.15 });
    this.tone(1200, 0.08, { type: 'square', v: 0.05 });
  }

  /** 紙ひこうきの予告（ピロピロ：あやしいメール） */
  warnPlane() {
    if (!this.gap('wp', 0.2)) return;
    [1568, 1175, 1568, 1175].forEach((f, i) => this.tone(f, 0.07, { type: 'square', v: 0.08, at: i * 0.08 }));
  }

  /** 岩の予告（ゴロゴロ） */
  warnRock() {
    if (!this.gap('wr', 0.2)) return;
    for (let i = 0; i < 5; i++) this.noise(0.12, { type: 'lowpass', f0: 260 + Math.random() * 120, q: 2, v: 0.5, at: i * 0.11 });
    this.tone(55, 0.6, { type: 'sine', v: 0.4 });
  }

  /** 横をビュンと通った */
  whoosh(strength = 1) {
    if (!this.gap('wh', 0.1)) return;
    this.noise(0.3, { type: 'bandpass', f0: 2600, f1: 500, q: 1.4, v: 0.2 * strength, attack: 0.04 });
  }

  /** 火の玉が地面に落ちた（ジュッ） */
  sizzle() {
    if (!this.gap('sz', 0.08)) return;
    this.noise(0.28, { type: 'highpass', f0: 3000, f1: 7000, v: 0.12 });
    this.tone(90, 0.15, { type: 'sine', v: 0.22, to: 50 });
  }

  /** ギリギリでよけた */
  near() {
    this.tone(1760, 0.12, { type: 'triangle', v: 0.16 });
    this.tone(2637, 0.2, { type: 'triangle', v: 0.12, at: 0.06 });
  }

  /** インフレのあらしの始まり（サイレン＋かみなり） */
  storm() {
    this.tone(300, 0.9, { type: 'sawtooth', v: 0.12, to: 900, attack: 0.08 });
    this.tone(450, 0.9, { type: 'sawtooth', v: 0.08, to: 1350, attack: 0.08 });
    this.thunder(0.7);
  }

  thunder(at = 0) {
    this.noise(1.3, { type: 'lowpass', f0: 3000, f1: 60, q: 0.6, v: 0.7, at, attack: 0.01 });
    this.tone(70, 1.0, { type: 'sine', v: 0.5, to: 30, at });
  }

  tick(u: number) {
    this.tone(900 + u * 700, 0.07, { type: 'square', v: 0.07 + u * 0.08 });
    this.tone(60, 0.12, { type: 'sine', v: 0.25 + u * 0.3, to: 40 });
  }

  count(i: number) {
    this.tone(600 + (i % 24) * 40, 0.05, { type: 'square', v: 0.06 });
  }

  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.3, { type: 'square', v: 0.1, at: i * 0.09 }));
    [1046, 1318, 1568].forEach((f) => this.tone(f, 0.9, { type: 'triangle', v: 0.12, at: 0.36 }));
  }

  buzzer() {
    this.tone(220, 0.7, { type: 'sawtooth', v: 0.18 });
    this.tone(223, 0.7, { type: 'square', v: 0.1 });
  }

  /** ゲージがたまっていく音（コンティニューのボタン） */
  charge(u: number) {
    if (!this.gap('ch', 0.09)) return;
    this.tone(400 + u * 800, 0.06, { type: 'triangle', v: 0.08 });
  }
}
