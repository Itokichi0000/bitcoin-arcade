// インフレもぐらたたき専用の効果音（Web Audio で合成。素材ファイルなし・オリジナル）。
// たたく「ピコッ」はコンボで音が上がる。unmount で close()、pause/resume で suspend()/resume()。

const STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class Synth {
  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private held = false;
  private lastPop = 0;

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
    g.gain.exponentialRampToValueAtTime(v, s + (o.attack ?? 0.003));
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
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(o.v ?? 0.3, s + (o.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, s + d);
    src.connect(f).connect(g).connect(this.out!);
    src.start(s, Math.random() * 0.5);
    src.stop(s + d + 0.05);
  }

  /** たたいた「ピコッ」。n はコンボの数（だんだん高く） */
  pico(n: number) {
    const st = STEPS[Math.min(Math.max(0, n - 1), STEPS.length - 1)];
    const k = Math.pow(2, st / 12);
    // おもちゃのハンマーの きゅっ と鳴る笛
    this.tone(1500 * k, 0.07, { type: 'square', v: 0.16, to: 2300 * k });
    this.tone(2300 * k, 0.09, { type: 'triangle', v: 0.18, at: 0.035, to: 1900 * k });
    // あたった「ポコッ」
    this.tone(420, 0.12, { type: 'sine', v: 0.55, to: 140 });
    this.noise(0.05, { type: 'bandpass', f0: 2600, q: 2, v: 0.35 });
  }

  /** 空ぶり（土をたたいた） */
  bonk() {
    this.tone(180, 0.12, { type: 'sine', v: 0.4, to: 70 });
    this.noise(0.12, { type: 'lowpass', f0: 900, f1: 200, v: 0.3 });
  }

  /** もぐらが顔を出す「ぽこっ」（小さめ、鳴りすぎないよう間引く） */
  pop() {
    const a = this.ready();
    if (!a || a.currentTime - this.lastPop < 0.08) return;
    this.lastPop = a.currentTime;
    this.tone(260, 0.08, { type: 'sine', v: 0.14, to: 620 });
  }

  /** にげられた「ぴゅー」 */
  escape() {
    this.tone(900, 0.22, { type: 'triangle', v: 0.06, to: 300 });
  }

  /** きんいろもぐら */
  gold() {
    [1319, 1661, 1976, 2637].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', v: 0.2, at: i * 0.05 }));
    this.noise(0.5, { type: 'highpass', f0: 6000, v: 0.12, attack: 0.05 });
  }

  /** bittyくんを たたいちゃった（ボヨン → ブブー） */
  bitty() {
    this.tone(520, 0.25, { type: 'sine', v: 0.4, to: 180 });
    this.tone(150, 0.4, { type: 'sawtooth', v: 0.16, at: 0.12 });
    this.tone(155, 0.4, { type: 'square', v: 0.1, at: 0.12 });
  }

  /** bittyくんを たたかずに見送った（やさしい音） */
  kind() {
    this.tone(1046, 0.12, { type: 'sine', v: 0.08 });
    this.tone(1568, 0.18, { type: 'sine', v: 0.07, at: 0.08 });
  }

  /** ボスを たたいた（重い） */
  bossHit(left: number) {
    this.tone(220 + (12 - left) * 18, 0.16, { type: 'square', v: 0.12, to: 120 });
    this.tone(110, 0.25, { type: 'sine', v: 0.7, to: 45 });
    this.noise(0.12, { type: 'lowpass', f0: 2500, f1: 300, v: 0.45 });
  }

  /** ボスを たおした */
  bossKO() {
    this.noise(0.9, { type: 'lowpass', f0: 4000, f1: 80, q: 0.7, v: 0.8 });
    this.tone(140, 0.8, { type: 'sine', v: 0.7, to: 30 });
    [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.35, { type: 'square', v: 0.09, at: 0.25 + i * 0.07 }));
  }

  /** ボス登場（ドンドンドン） */
  bossIn() {
    for (let i = 0; i < 3; i++) {
      this.tone(90, 0.3, { type: 'sine', v: 0.8, to: 40, at: i * 0.28 });
      this.noise(0.15, { type: 'lowpass', f0: 800, v: 0.4, at: i * 0.28 });
    }
    this.tone(220, 0.7, { type: 'sawtooth', v: 0.1, to: 110, at: 0.85 });
  }

  /** もぐらラッシュの合図 */
  rush() {
    this.tone(330, 0.6, { type: 'sawtooth', v: 0.12, to: 1320, attack: 0.05 });
    this.tone(495, 0.6, { type: 'sawtooth', v: 0.08, to: 1980, attack: 0.05 });
    this.tone(90, 0.4, { type: 'sine', v: 0.6, to: 40, at: 0.55 });
    this.noise(0.3, { type: 'lowpass', f0: 1500, f1: 200, v: 0.4, at: 0.55 });
  }

  /** コンボの節目（ばいりつが上がった） */
  combo(mult: number) {
    const base = 523 * Math.pow(2, Math.min(mult, 6) / 6);
    [1, 1.26, 1.5, 2].forEach((m, i) => this.tone(base * m, 0.3, { type: 'square', v: 0.08, at: i * 0.045 }));
  }

  /** 残り時間のチクタク（u：0〜1） */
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

  whoosh() {
    this.noise(0.18, { type: 'bandpass', f0: 500, f1: 2400, q: 1.4, v: 0.14, attack: 0.03 });
  }
}
