// satsスラッシュ専用の効果音（Web Audio で合成。素材ファイルなし・オリジナル）。
// 切るたびに音が上がっていく（コンボ）、爆発、ラッシュの合図などをここで鳴らす。
// unmount で close()、pause/resume で suspend()/resume() する。

// コンボで上がっていく音階（ペンタトニック、半音の数）
const STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31];

export class Synth {
  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private lastWhoosh = 0;

  constructor(volume = 0.8) {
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

  private held = false;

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
    const atk = o.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(v, s + atk);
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

  /** 腕を振りはじめた音（シュッ）。続けて鳴りすぎないよう間引く */
  whoosh(strength = 1) {
    const a = this.ready();
    if (!a) return;
    const now = a.currentTime;
    if (now - this.lastWhoosh < 0.16) return;
    this.lastWhoosh = now;
    this.noise(0.2, { type: 'bandpass', f0: 500, f1: 2600, q: 1.4, v: 0.16 * strength, attack: 0.03 });
  }

  /** コインを切った音。n はコンボの何枚目か（1〜）。だんだん高くなる */
  slice(n: number) {
    const st = STEPS[Math.min(n - 1, STEPS.length - 1)];
    const f = 740 * Math.pow(2, st / 12);
    this.noise(0.08, { type: 'highpass', f0: 4000, f1: 9000, v: 0.32 });
    this.tone(f, 0.22, { type: 'triangle', v: 0.32 });
    this.tone(f * 2, 0.14, { type: 'sine', v: 0.14, at: 0.01 });
    this.tone(f * 2.97, 0.08, { type: 'sine', v: 0.06, at: 0.012 });
  }

  /** ₿コイン */
  gold() {
    [1319, 1661, 1976, 2637].forEach((f, i) => this.tone(f, 0.28, { type: 'triangle', v: 0.2, at: i * 0.05 }));
    this.noise(0.5, { type: 'highpass', f0: 6000, v: 0.12, attack: 0.05 });
  }

  /** まとめ切りボーナス（枚数で和音が上がる） */
  combo(n: number) {
    const base = 523 * Math.pow(2, Math.min(n - 3, 9) / 12);
    [1, 1.26, 1.5, 2].forEach((m, i) => this.tone(base * m, 0.35, { type: 'square', v: 0.09, at: i * 0.045 }));
    this.tone(base * 4, 0.5, { type: 'sine', v: 0.1, at: 0.18 });
  }

  /** インフレ爆弾 */
  bomb() {
    this.noise(1.1, { type: 'lowpass', f0: 4000, f1: 80, q: 0.7, v: 0.9, attack: 0.003 });
    this.tone(120, 0.9, { type: 'sine', v: 0.8, to: 26 });
    this.tone(60, 0.5, { type: 'square', v: 0.16, to: 30 });
    this.noise(0.25, { type: 'highpass', f0: 2500, v: 0.4 });
    // ガラガラと崩れる
    for (let i = 0; i < 6; i++) this.noise(0.06, { type: 'bandpass', f0: 800 + Math.random() * 1500, q: 4, v: 0.25, at: 0.25 + i * 0.07 });
  }

  /** ラストラッシュの合図（サイレン＋ドン） */
  rush() {
    this.tone(330, 0.6, { type: 'sawtooth', v: 0.12, to: 1320, attack: 0.05 });
    this.tone(495, 0.6, { type: 'sawtooth', v: 0.08, to: 1980, attack: 0.05 });
    this.tone(90, 0.4, { type: 'sine', v: 0.6, to: 40, at: 0.55 });
    this.noise(0.3, { type: 'lowpass', f0: 1500, f1: 200, v: 0.4, at: 0.55 });
  }

  /** 残り時間のチクタク（u：0〜1、終わりに近いほど高く強く） */
  tick(u: number) {
    this.tone(900 + u * 700, 0.07, { type: 'square', v: 0.07 + u * 0.08 });
    this.tone(60, 0.12, { type: 'sine', v: 0.25 + u * 0.3, to: 40 });
  }

  /** 結果の点数が増えていく音 */
  count(i: number) {
    this.tone(600 + (i % 24) * 40, 0.05, { type: 'square', v: 0.06 });
  }

  /** 結果の決め */
  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.3, { type: 'square', v: 0.1, at: i * 0.09 }));
    [1046, 1318, 1568].forEach((f) => this.tone(f, 0.9, { type: 'triangle', v: 0.12, at: 0.36 }));
  }

  /** 試合終了のブザー */
  buzzer() {
    this.tone(220, 0.7, { type: 'sawtooth', v: 0.18 });
    this.tone(223, 0.7, { type: 'square', v: 0.1 });
  }
}
