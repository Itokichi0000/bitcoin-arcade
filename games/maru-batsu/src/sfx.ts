// ビットコイン ○×クイズ 専用の効果音（Web Audio で合成。素材ファイルなし・オリジナル）。
// 出題のジングル、チクタク、しめきりのドラムロール、正解のチャイム、不正解のブザー、立体マークのドーン、コンボ、結果のファンファーレ など。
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

  /** 出題（テレレン！） */
  question(final = false) {
    const notes = final ? [392, 523, 659, 784, 1046] : [659, 784, 1046];
    notes.forEach((f, i) => this.tone(f, 0.16, { type: 'square', v: 0.1, at: i * 0.07 }));
    this.tone(notes[notes.length - 1] * 2, 0.5, { type: 'triangle', v: 0.12, at: notes.length * 0.07 });
  }

  /** かんがえ中のチクタク。u = 0〜1（しめきりに近いほど大きく高く） */
  tick(u: number, tock: boolean) {
    this.tone((tock ? 700 : 950) + u * 500, 0.06, { type: 'square', v: 0.05 + u * 0.1 });
    this.noise(0.03, { type: 'highpass', f0: 5000, v: 0.04 + u * 0.05 });
  }

  /** のこり3・2・1 */
  count3(n: number) {
    this.tone(n === 1 ? 1320 : 990, 0.18, { type: 'square', v: 0.16 });
    this.tone(n === 1 ? 660 : 495, 0.18, { type: 'triangle', v: 0.2 });
  }

  /** ゾーンに入った（ポン）。o = ○ は高め、× は低め、null はまんなか */
  zone(z: 'o' | 'x' | null) {
    if (z === null) {
      this.tone(330, 0.08, { type: 'sine', v: 0.12, to: 260 });
      return;
    }
    const f = z === 'o' ? 880 : 587;
    this.tone(f, 0.12, { type: 'triangle', v: 0.22 });
    this.tone(f * 1.5, 0.1, { type: 'sine', v: 0.1, at: 0.04 });
  }

  /** しめきり！（ドラムロール） */
  drumroll(ms: number) {
    const n = Math.floor(ms / 38);
    for (let i = 0; i < n; i++) this.noise(0.05, { type: 'bandpass', f0: 1800, q: 0.8, v: 0.06 + (i / n) * 0.14, at: i * 0.038 });
    this.tone(70, ms / 1000, { type: 'sine', v: 0.22, to: 90, attack: 0.1 });
  }

  /** 立体の ○× が ドーン */
  slam() {
    this.tone(95, 0.45, { type: 'sine', v: 0.8, to: 38 });
    this.noise(0.4, { type: 'lowpass', f0: 1800, f1: 120, v: 0.5 });
    this.noise(0.12, { type: 'highpass', f0: 3000, v: 0.2 });
  }

  /** せいかい！（ピンポーン＋キラキラ） */
  correct(combo: number) {
    const up = Math.min(combo - 1, 6) * 0.06;
    const k = Math.pow(2, up);
    this.tone(1046 * k, 0.35, { type: 'triangle', v: 0.3 });
    this.tone(1318 * k, 0.6, { type: 'triangle', v: 0.3, at: 0.17 });
    this.tone(523 * k, 0.6, { type: 'sine', v: 0.18, at: 0.17 });
    [1568, 2093, 2637, 3136].forEach((f, i) => this.tone(f * k, 0.2, { type: 'sine', v: 0.08, at: 0.3 + i * 0.05 }));
    this.noise(0.5, { type: 'highpass', f0: 7000, v: 0.08, at: 0.3, attack: 0.05 });
  }

  /** ざんねん（ブブー） */
  wrong() {
    this.tone(155, 0.32, { type: 'square', v: 0.16 });
    this.tone(150, 0.32, { type: 'sawtooth', v: 0.12 });
    this.tone(117, 0.5, { type: 'square', v: 0.16, at: 0.36 });
    this.tone(113, 0.5, { type: 'sawtooth', v: 0.12, at: 0.36 });
  }

  /** れんぞく正解（コンボ）。n が大きいほど高く */
  combo(n: number) {
    const base = 660 * Math.pow(2, Math.min(n, 8) / 12);
    [0, 4, 7, 12].forEach((st, i) => this.tone(base * Math.pow(2, st / 12), 0.12, { type: 'square', v: 0.08, at: i * 0.05 }));
  }

  /** なるほど！（ポワン） */
  aha() {
    this.tone(784, 0.25, { type: 'sine', v: 0.18, to: 1046 });
    this.tone(1568, 0.35, { type: 'triangle', v: 0.08, at: 0.08 });
  }

  /** さいごの もんだい！（ジャジャーン） */
  finalCall() {
    [196, 247, 294].forEach((f) => this.tone(f, 0.25, { type: 'sawtooth', v: 0.1 }));
    [262, 330, 392, 523].forEach((f) => this.tone(f, 1.0, { type: 'sawtooth', v: 0.08, at: 0.28 }));
    this.tone(70, 0.5, { type: 'sine', v: 0.6, to: 40, at: 0.28 });
    this.noise(0.6, { type: 'highpass', f0: 4000, v: 0.12, at: 0.28, attack: 0.03 });
  }

  /** 結果の点数が増えていく音 */
  count(i: number) {
    this.tone(600 + (i % 24) * 40, 0.05, { type: 'square', v: 0.06 });
  }

  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.3, { type: 'square', v: 0.1, at: i * 0.09 }));
    [1046, 1318, 1568].forEach((f) => this.tone(f, 0.9, { type: 'triangle', v: 0.12, at: 0.36 }));
  }

  whoosh() {
    this.noise(0.25, { type: 'bandpass', f0: 500, f1: 2600, q: 1.4, v: 0.16, attack: 0.03 });
  }
}
