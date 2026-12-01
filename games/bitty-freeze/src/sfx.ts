// ピタッと bitty 専用の効果音（Web Audio で合成。素材ファイルなし・オリジナル）。
// - インフレおにの「かけごえ」：のこぎり波を母音のフォルマント（2本のバンドパス）に通して、声っぽく鳴らす
// - 足音、ふりむき、みつかった、ピタッ、タッチ、結果のファンファーレ など
// unmount で close()、pause/resume で suspend()/resume() する。

type Vowel = 'a' | 'i' | 'u' | 'e' | 'o' | 'n';

// 母音のフォルマント（Hz）。おにらしく少し低め
const FORMANTS: Record<Vowel, [number, number]> = {
  a: [800, 1250],
  i: [300, 2200],
  u: [330, 1250],
  e: [480, 1850],
  o: [480, 850],
  n: [280, 1100],
};

// かなの母音
const VOWEL_ROWS: [Vowel, string][] = [
  ['a', 'あかさたなはまやらわがざだばぱアカサタナハマヤラワガザダバパ'],
  ['i', 'いきしちにひみりぎじぢびぴイキシチニヒミリギジヂビピ'],
  ['u', 'うくすつぬふむゆるぐずづぶぷウクスツヌフムユルグズヅブプっッ'],
  ['e', 'えけせてねへめれげぜでべぺエケセテネヘメレゲゼデベペ'],
  ['o', 'おこそとのほもよろをごぞどぼぽオコソトノホモヨロヲゴゾドボポ'],
  ['n', 'んン'],
];

export function vowelOf(kana: string): Vowel {
  for (const [v, s] of VOWEL_ROWS) if (s.includes(kana)) return v;
  return 'a';
}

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

  /**
   * おにの かけごえ 1文字。i：何文字目、n：全部で何文字、last：最後（ふりむく直前）は大きく高く
   * 母音のフォルマントに通したのこぎり波＋子音っぽいノイズで、声のように聞こえる
   */
  voice(kana: string, i: number, n: number, angry = false) {
    const a = this.ready();
    if (!a) return;
    const last = i === n - 1;
    const s = a.currentTime;
    const d = last ? 0.42 : kana === 'っ' || kana === 'ッ' ? 0.07 : 0.2;
    const base = (angry ? 150 : 128) * Math.pow(2, (i / Math.max(1, n - 1)) * (last ? 0.75 : 0.45));
    const osc = a.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(base * 0.94, s);
    osc.frequency.linearRampToValueAtTime(base * (last ? 1.35 : 1.04), s + d * 0.6);
    if (last) osc.frequency.linearRampToValueAtTime(base * 1.1, s + d);
    // ビブラート（おにの ごつい声）
    const lfo = a.createOscillator();
    const lg = a.createGain();
    lfo.frequency.value = last ? 9 : 6;
    lg.gain.value = base * (last ? 0.05 : 0.02);
    lfo.connect(lg).connect(osc.frequency);
    const [f1, f2] = FORMANTS[vowelOf(kana)];
    const mix = a.createGain();
    mix.gain.value = 1;
    for (const [f, q, v] of [
      [f1, 6, 1],
      [f2, 9, 0.55],
    ] as const) {
      const bp = a.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const g = a.createGain();
      g.gain.value = v;
      osc.connect(bp).connect(g).connect(mix);
    }
    const env = a.createGain();
    const vol = last ? 1.1 : 0.75;
    env.gain.setValueAtTime(0.0001, s);
    env.gain.exponentialRampToValueAtTime(vol, s + 0.02);
    env.gain.setValueAtTime(vol, s + d * 0.7);
    env.gain.exponentialRampToValueAtTime(0.0001, s + d);
    mix.connect(env).connect(this.out!);
    osc.start(s);
    lfo.start(s);
    osc.stop(s + d + 0.05);
    lfo.stop(s + d + 0.05);
    // 子音っぽいアタック
    this.noise(0.035, { type: 'highpass', f0: 3000, v: 0.12 });
    // 下にポン（リズムをわかりやすく）
    this.tone(last ? 330 : 220 + i * 18, last ? 0.25 : 0.09, { type: 'triangle', v: last ? 0.3 : 0.16 });
  }

  /** 足音（左右で少し音を変える） */
  step(left: boolean, power: number) {
    this.tone(left ? 150 : 175, 0.08, { type: 'sine', v: 0.18 + power * 0.18, to: 70 });
    this.noise(0.05, { type: 'bandpass', f0: left ? 900 : 1100, q: 2, v: 0.05 + power * 0.06 });
  }

  /** おにが ふりむく（ギロッ） */
  turn() {
    this.noise(0.22, { type: 'bandpass', f0: 2600, f1: 500, q: 1.3, v: 0.32, attack: 0.02 });
    [233, 247, 349].forEach((f) => this.tone(f, 0.5, { type: 'sawtooth', v: 0.08, at: 0.12 }));
    this.tone(80, 0.4, { type: 'sine', v: 0.55, to: 45, at: 0.1 });
  }

  /** ちらっと見るフェイント（ん？） */
  peek() {
    this.tone(260, 0.22, { type: 'triangle', v: 0.28, to: 420 });
  }

  /** 見られている間のドキドキ（心臓の音） */
  heart() {
    this.tone(62, 0.13, { type: 'sine', v: 0.6, to: 40 });
    this.tone(58, 0.13, { type: 'sine', v: 0.45, to: 38, at: 0.17 });
  }

  /** 前を向きなおす（ほっ） */
  back() {
    this.noise(0.25, { type: 'bandpass', f0: 600, f1: 2000, q: 1.2, v: 0.18, attack: 0.04 });
  }

  /** 見つからずに止まれた（ピタッ） */
  freezeOk(perfect: boolean) {
    const notes = perfect ? [1319, 1568, 1976, 2637] : [1047, 1319, 1568];
    notes.forEach((f, i) => this.tone(f, 0.25, { type: 'triangle', v: 0.2, at: i * 0.06 }));
    if (perfect) this.noise(0.5, { type: 'highpass', f0: 6500, v: 0.1, attack: 0.04 });
  }

  /** みつかった！（ブブー＋ふきとばされる風） */
  caught() {
    this.tone(196, 0.5, { type: 'square', v: 0.16 });
    this.tone(185, 0.5, { type: 'sawtooth', v: 0.12 });
    this.noise(0.9, { type: 'bandpass', f0: 400, f1: 2400, q: 0.8, v: 0.45, at: 0.25, attack: 0.08 });
    this.tone(500, 0.7, { type: 'triangle', v: 0.16, to: 120, at: 0.3 });
  }

  /** タッチ！ */
  touch() {
    this.tone(90, 0.3, { type: 'sine', v: 0.7, to: 50 });
    this.noise(0.25, { type: 'highpass', f0: 2000, v: 0.3 });
    [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, 0.3, { type: 'square', v: 0.11, at: 0.08 + i * 0.07 }));
    [1568, 1976, 2349].forEach((f) => this.tone(f, 0.8, { type: 'triangle', v: 0.12, at: 0.38 }));
  }

  /** スタートまで ひゅーん */
  zoom() {
    this.noise(0.7, { type: 'bandpass', f0: 3000, f1: 400, q: 2, v: 0.25, attack: 0.05 });
    this.tone(1200, 0.6, { type: 'sine', v: 0.1, to: 300 });
  }

  /** ラストスパートの合図 */
  spurt() {
    this.tone(330, 0.6, { type: 'sawtooth', v: 0.12, to: 1320, attack: 0.05 });
    this.tone(495, 0.6, { type: 'sawtooth', v: 0.08, to: 1980, attack: 0.05 });
    this.tone(90, 0.4, { type: 'sine', v: 0.6, to: 40, at: 0.55 });
    this.noise(0.3, { type: 'lowpass', f0: 1500, f1: 200, v: 0.4, at: 0.55 });
  }

  /** 残り時間のチクタク */
  tick(u: number) {
    this.tone(900 + u * 700, 0.07, { type: 'square', v: 0.07 + u * 0.08 });
  }

  /** 結果の点数が増えていく音 */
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
    this.noise(0.25, { type: 'bandpass', f0: 500, f1: 2600, q: 1.4, v: 0.16, attack: 0.03 });
  }
}
