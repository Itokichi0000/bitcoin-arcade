// ポーズで くぐれ！専用の効果音（Web Audio で合成。素材ファイルなし・オリジナル）。
// かべが せまる ゴゴゴ、すりぬけ（キラーン）、ぼよーん、スタジオの かんせい・ざんねん、ドラムロール など。
// unmount で close()、pause/resume で suspend()/resume() する。

export class Synth {
  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private held = false;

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

  private tone(f: number, d: number, o: { type?: OscillatorType; v?: number; at?: number; to?: number; attack?: number; lin?: boolean } = {}) {
    const a = this.ready();
    if (!a) return;
    const s = a.currentTime + (o.at ?? 0);
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(f, s);
    if (o.to) {
      if (o.lin) osc.frequency.linearRampToValueAtTime(o.to, s + d);
      else osc.frequency.exponentialRampToValueAtTime(o.to, s + d);
    }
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

  /** かべが出てくる（ゴゴゴ…）。d = とどくまでの秒 */
  rumble(d: number, boss = false) {
    this.noise(d, { type: 'lowpass', f0: 160, f1: 520, q: 3, v: boss ? 0.5 : 0.32, attack: d * 0.6 });
    this.tone(boss ? 48 : 55, d, { type: 'sawtooth', v: boss ? 0.14 : 0.08, to: boss ? 80 : 90, attack: d * 0.7 });
  }

  /** かべの ゲートが ひらく（出てきた合図） */
  spawn() {
    this.tone(180, 0.2, { type: 'square', v: 0.08, to: 360 });
    this.noise(0.18, { type: 'bandpass', f0: 900, f1: 3000, q: 1.5, v: 0.12 });
  }

  /** とどく直前の ピッ ピッ */
  beep(k: number) {
    this.tone(880 + k * 220, 0.08, { type: 'square', v: 0.08 });
  }

  /** ポーズを えらんだ（キーボード） */
  pose() {
    this.tone(660, 0.07, { type: 'triangle', v: 0.16, to: 990 });
  }

  /** すりぬけた！ */
  pass(perfect: boolean, combo: number) {
    const up = Math.min(combo, 8) * 0.06;
    this.noise(0.35, { type: 'bandpass', f0: 3000, f1: 600, q: 1.2, v: 0.3, attack: 0.01 });
    const notes = perfect ? [1047, 1319, 1568, 2093] : [880, 1109, 1319];
    notes.forEach((f, i) => this.tone(f * (1 + up), 0.3, { type: 'triangle', v: 0.2, at: 0.03 + i * 0.055 }));
    if (perfect) {
      this.noise(0.6, { type: 'highpass', f0: 7000, v: 0.12, attack: 0.04, at: 0.1 });
      this.tone(2093 * (1 + up), 0.7, { type: 'sine', v: 0.12, at: 0.25 });
    }
  }

  /** ぼよーん（とばされる。痛くない、コミカル） */
  boing() {
    this.tone(90, 0.25, { type: 'sine', v: 0.6, to: 45 });
    // バネの音：周波数を ゆらしながら 下がる
    const a = this.ready();
    if (!a) return;
    const s = a.currentTime + 0.05;
    const osc = a.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, s);
    osc.frequency.exponentialRampToValueAtTime(160, s + 0.9);
    const lfo = a.createOscillator();
    const lg = a.createGain();
    lfo.frequency.setValueAtTime(14, s);
    lfo.frequency.linearRampToValueAtTime(6, s + 0.9);
    lg.gain.setValueAtTime(120, s);
    lg.gain.exponentialRampToValueAtTime(10, s + 0.9);
    lfo.connect(lg).connect(osc.frequency);
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(0.4, s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, s + 0.95);
    osc.connect(g).connect(this.out!);
    osc.start(s);
    lfo.start(s);
    osc.stop(s + 1);
    lfo.stop(s + 1);
    this.tone(700, 0.5, { type: 'sine', v: 0.12, to: 1800, at: 0.35 }); // ひゅーん
  }

  /** スタジオの かんせい（わーっ） */
  cheer(big = false) {
    for (let k = 0; k < (big ? 5 : 3); k++) {
      this.noise(big ? 1.4 : 0.9, { type: 'bandpass', f0: 900 + k * 500, f1: 1200 + k * 400, q: 0.9, v: big ? 0.14 : 0.08, attack: 0.15, at: k * 0.03 });
    }
  }

  /** ざんねん（あ〜あ） */
  aww() {
    this.tone(330, 0.7, { type: 'sawtooth', v: 0.05, to: 220, attack: 0.1 });
    this.noise(0.8, { type: 'bandpass', f0: 1400, f1: 700, q: 1.4, v: 0.08, attack: 0.15 });
  }

  /** バナー（スピードアップ・クライマックス） */
  banner() {
    this.tone(330, 0.5, { type: 'sawtooth', v: 0.12, to: 1320, attack: 0.05 });
    this.tone(495, 0.5, { type: 'sawtooth', v: 0.08, to: 1980, attack: 0.05 });
    this.tone(90, 0.4, { type: 'sine', v: 0.6, to: 40, at: 0.48 });
    this.noise(0.3, { type: 'lowpass', f0: 1500, f1: 200, v: 0.4, at: 0.48 });
  }

  /** ボスかべの ドラムロール */
  drumroll(d: number) {
    const n = Math.floor(d / 0.06);
    for (let i = 0; i < n; i++) this.noise(0.05, { type: 'bandpass', f0: 1800, q: 1.5, v: 0.05 + (i / n) * 0.14, at: i * 0.06 });
  }

  /** 結果の点数が増えていく音 */
  count(i: number) {
    this.tone(600 + (i % 24) * 40, 0.05, { type: 'square', v: 0.06 });
  }

  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.3, { type: 'square', v: 0.1, at: i * 0.09 }));
    [1046, 1318, 1568].forEach((f) => this.tone(f, 0.9, { type: 'triangle', v: 0.12, at: 0.36 }));
  }

  /** おしまいの ゴング */
  gong() {
    [110, 165, 220, 277].forEach((f, i) => this.tone(f, 1.6, { type: 'sine', v: 0.22 - i * 0.04 }));
    this.noise(0.6, { type: 'bandpass', f0: 600, q: 0.8, v: 0.2 });
  }

  whoosh() {
    this.noise(0.25, { type: 'bandpass', f0: 500, f1: 2600, q: 1.4, v: 0.16, attack: 0.03 });
  }
}
