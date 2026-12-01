// 効果音と BGM（Web Audio で合成。素材ファイルなし）。
// 共通の音（countdown / go / gameover / highscore など）は ctx.audio.sfx を使い、ここはこのゲームだけの音。
export class Sfx {
  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private bgmOn = false;
  private nextNote = 0;
  private step = 0;
  private tempo = 116;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    try {
      this.ac = new AudioContext();
      this.out = this.ac.createGain();
      this.out.gain.value = 0.9;
      const comp = this.ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      this.out.connect(comp).connect(this.ac.destination);
      this.bgmGain = this.ac.createGain();
      this.bgmGain.gain.value = 0.11;
      this.bgmGain.connect(this.out);
      const len = this.ac.sampleRate * 0.6;
      this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch {
      this.ac = null;
    }
  }

  private now() {
    const a = this.ac!;
    if (a.state === 'suspended') void a.resume();
    return a.currentTime;
  }

  private tone(f: number, d: number, opt: { type?: OscillatorType; to?: number; v?: number; at?: number; dest?: AudioNode; attack?: number } = {}) {
    if (!this.ac || !this.out) return;
    const a = this.ac;
    const t = this.now() + (opt.at ?? 0);
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = opt.type ?? 'sine';
    o.frequency.setValueAtTime(f, t);
    if (opt.to) o.frequency.exponentialRampToValueAtTime(opt.to, t + d);
    const v = opt.v ?? 0.3;
    const at = opt.attack ?? 0.005;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + at);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(opt.dest ?? this.out);
    o.start(t);
    o.stop(t + d + 0.05);
  }

  private noise(d: number, opt: { f?: number; q?: number; v?: number; at?: number; type?: BiquadFilterType; to?: number } = {}) {
    if (!this.ac || !this.out || !this.noiseBuf) return;
    const a = this.ac;
    const t = this.now() + (opt.at ?? 0);
    const s = a.createBufferSource();
    s.buffer = this.noiseBuf;
    const fl = a.createBiquadFilter();
    fl.type = opt.type ?? 'bandpass';
    fl.frequency.setValueAtTime(opt.f ?? 1200, t);
    if (opt.to) fl.frequency.exponentialRampToValueAtTime(opt.to, t + d);
    fl.Q.value = opt.q ?? 1;
    const g = a.createGain();
    g.gain.setValueAtTime(opt.v ?? 0.4, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(fl).connect(g).connect(this.out);
    s.start(t);
    s.stop(t + d + 0.05);
  }

  /** ブロックが のった（ドスン） */
  land(level: number) {
    const p = 1 + Math.min(level, 40) * 0.01;
    this.tone(150 * p, 0.22, { type: 'sine', to: 60, v: 0.6 });
    this.tone(320 * p, 0.08, { type: 'triangle', v: 0.25 });
    this.noise(0.08, { f: 900, q: 0.8, v: 0.35 });
  }

  /** はみ出た所が切れた（ザクッ） */
  cut() {
    this.noise(0.14, { f: 3200, to: 900, q: 2, v: 0.45, type: 'bandpass' });
    this.tone(520, 0.12, { type: 'square', to: 260, v: 0.08 });
  }

  /** パーフェクト（コンボで音が上がる） */
  perfect(combo: number) {
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    const n = scale[Math.min(combo, scale.length - 1)];
    const f = 660 * Math.pow(2, n / 12);
    this.tone(f, 0.5, { type: 'triangle', v: 0.32 });
    this.tone(f * 2, 0.35, { type: 'sine', v: 0.14, at: 0.02 });
    this.tone(f * 1.5, 0.4, { type: 'sine', v: 0.12, at: 0.07 });
    this.noise(0.25, { f: 8000, q: 0.5, v: 0.1, type: 'highpass' });
  }

  /** はばが戻った（キラキラ） */
  grow() {
    [1046, 1318, 1568, 2093].forEach((f, i) => this.tone(f, 0.18, { type: 'sine', v: 0.12, at: 0.08 + i * 0.05 }));
  }

  /** まるごと はずれた（ヒューー） */
  miss() {
    this.tone(900, 0.7, { type: 'triangle', to: 160, v: 0.28 });
    this.tone(120, 0.3, { type: 'sine', to: 50, v: 0.4, at: 0.6 });
  }

  /** 新しいブロックが出てくる */
  spawn() {
    this.tone(880, 0.06, { type: 'sine', v: 0.06 });
  }

  /** 背景が かわる（ヒューン↑） */
  stage() {
    this.noise(0.9, { f: 300, to: 4000, q: 1.5, v: 0.25 });
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', v: 0.18, at: 0.25 + i * 0.09 }));
  }

  /** 節目（21段など）のファンファーレ */
  fanfare() {
    const seq: [number, number, number][] = [
      [523, 0, 0.12],
      [659, 0.12, 0.12],
      [784, 0.24, 0.12],
      [1046, 0.36, 0.5],
      [784, 0.62, 0.1],
      [1046, 0.74, 0.7],
    ];
    for (const [f, at, d] of seq) {
      this.tone(f, d + 0.1, { type: 'square', v: 0.09, at });
      this.tone(f / 2, d + 0.1, { type: 'triangle', v: 0.15, at });
    }
  }

  /** 花火（ドーン・パチパチ） */
  firework(delay = 0) {
    this.tone(90, 0.5, { type: 'sine', to: 40, v: 0.45, at: delay });
    this.noise(0.5, { f: 600, q: 0.6, v: 0.35, at: delay });
    for (let i = 0; i < 6; i++) this.noise(0.04, { f: 5000, q: 2, v: 0.12, at: delay + 0.2 + Math.random() * 0.5 });
  }

  /** ラストスパートの合図 */
  alarm() {
    for (let i = 0; i < 3; i++) {
      this.tone(988, 0.14, { type: 'square', v: 0.12, at: i * 0.28 });
      this.tone(1319, 0.14, { type: 'square', v: 0.12, at: i * 0.28 + 0.14 });
    }
  }

  /** のこり5秒の カチッ */
  tick(urgent: boolean) {
    this.tone(urgent ? 1500 : 1100, 0.05, { type: 'square', v: 0.1 });
  }

  /** おわり（タイムアップ・ブロックなし） */
  end() {
    [784, 659, 523, 392].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', v: 0.22, at: i * 0.14 }));
  }

  // ---------- BGM（かるい ループ。音量ひかえめ） ----------
  setTempo(bpm: number) {
    this.tempo = bpm;
  }

  startBgm() {
    if (!this.ac || this.bgmOn) return;
    this.bgmOn = true;
    this.nextNote = this.now() + 0.1;
    this.timer = setInterval(() => this.schedule(), 50);
  }

  stopBgm() {
    this.bgmOn = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private schedule() {
    if (!this.ac || !this.bgmOn || this.ac.state !== 'running') return;
    const spb = 60 / this.tempo / 2; // 8分音符
    // コード：C - Am - F - G（明るく）
    const chords = [
      [262, 330, 392],
      [220, 262, 330],
      [175, 220, 262],
      [196, 247, 294],
    ];
    while (this.nextNote < this.ac.currentTime + 0.15) {
      const at = this.nextNote - this.ac.currentTime;
      const bar = Math.floor(this.step / 8) % 4;
      const s = this.step % 8;
      const ch = chords[bar];
      if (s % 4 === 0) this.tone(ch[0] / 2, spb * 1.6, { type: 'triangle', v: 0.5, at, dest: this.bgmGain! });
      if (s % 2 === 1) this.tone(ch[0] / 2 * 1.5, spb * 0.8, { type: 'triangle', v: 0.25, at, dest: this.bgmGain! });
      const arp = [0, 1, 2, 1, 2, 0, 1, 2][s];
      this.tone(ch[arp] * 2, spb * 0.9, { type: 'square', v: 0.07, at, dest: this.bgmGain!, attack: 0.01 });
      if (s === 0 || s === 4) this.noise(0.05, { f: 7000, q: 0.7, v: 0.12, at, type: 'highpass' });
      this.nextNote += spb;
      this.step++;
    }
  }

  suspend() {
    void this.ac?.suspend();
  }

  resume() {
    if (this.ac) {
      void this.ac.resume();
      this.nextNote = this.ac.currentTime + 0.1;
    }
  }

  dispose() {
    this.stopBgm();
    void this.ac?.close();
    this.ac = null;
  }
}
