// ビッティシューター専用の効果音。素材ファイルは使わず、ここで波形を合成して WAV（blob URL）にし、
// @bg/ui の registerSound で登録する（鳴らすときは ctx.audio.sfx('bs_xxx')）。
// どれもこのゲームのためのオリジナルの音（既存ゲームの音は真似しない）。
import { registerSound } from '@bg/ui';

const RATE = 22050;
let registered = false;

type Gen = (t: number, i: number, dur: number) => number;

function wav(dur: number, gen: Gen): string {
  const n = Math.floor(dur * RATE);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, k) => v.setUint8(o + k, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, gen(i / RATE, i, dur)));
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

// 決まった乱数（毎回同じ音になるように）
function noiseGen(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  };
}

// 周波数が時間で変わる発振器（位相を積み上げる）
function sweeper() {
  let ph = 0;
  return (f: number) => {
    ph += (2 * Math.PI * f) / RATE;
    return ph;
  };
}

// ローパス（1次）
function lowpass() {
  let y = 0;
  return (x: number, a: number) => (y += a * (x - y));
}

const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));

function bell(freqs: number[], step: number, len: number, vol = 0.5): string {
  const dur = step * (freqs.length - 1) + len;
  return wav(dur, (t) => {
    let s = 0;
    freqs.forEach((f, k) => {
      const tt = t - k * step;
      if (tt < 0) return;
      const e = env(tt, 0.004, len / 4);
      s += (Math.sin(2 * Math.PI * f * tt) * 0.7 + Math.sin(2 * Math.PI * f * 2.01 * tt) * 0.25 + Math.sin(2 * Math.PI * f * 3.98 * tt) * 0.08) * e;
    });
    return s * vol;
  });
}

export function registerShooterSounds() {
  if (registered) return;
  registered = true;

  // じぶんの弾：ピュン（やわらかい・短い）
  {
    const sw = sweeper();
    registerSound(
      'bs_shot',
      wav(0.11, (t) => {
        const f = 1500 * Math.pow(0.32, t / 0.11);
        const p = sw(f);
        return (Math.sin(p) * 0.6 + Math.sin(p * 2) * 0.15) * env(t, 0.003, 0.035) * 0.45;
      }),
    );
  }
  // てきを たおした：ポムッ（はじける音＋低いドン）
  {
    const nz = noiseGen(7);
    const lp = lowpass();
    const sw = sweeper();
    registerSound(
      'bs_pop',
      wav(0.32, (t) => {
        const n = lp(nz(), 0.5 * Math.exp(-t * 9) + 0.03);
        const thump = Math.sin(sw(190 * Math.pow(0.3, t / 0.25))) * env(t, 0.002, 0.07);
        return (n * 1.4 * env(t, 0.002, 0.08) + thump * 0.8) * 0.75;
      }),
    );
  }
  // 大ばくはつ（ボス）
  {
    const nz = noiseGen(11);
    const lp = lowpass();
    const lp2 = lowpass();
    const sw = sweeper();
    registerSound(
      'bs_boom',
      wav(1.6, (t) => {
        const n = lp(nz(), 0.25 * Math.exp(-t * 2.5) + 0.01);
        const rumble = lp2(nz(), 0.02);
        const thump = Math.sin(sw(110 * Math.pow(0.35, t / 0.6))) * env(t, 0.004, 0.35);
        return (n * 1.6 * env(t, 0.003, 0.35) + rumble * 4 * env(t, 0.05, 0.6) + thump) * 0.8;
      }),
    );
  }
  // 盾が けずれる：カリッ
  {
    const nz = noiseGen(3);
    registerSound(
      'bs_chip',
      wav(0.07, (t) => nz() * env(t, 0.001, 0.015) * 0.45 + Math.sin(2 * Math.PI * 2300 * t) * env(t, 0.001, 0.01) * 0.2),
    );
  }
  // ボスに当たった：キン
  registerSound(
    'bs_clink',
    wav(0.12, (t) => (Math.sin(2 * Math.PI * 1760 * t) * 0.5 + Math.sin(2 * Math.PI * 2640 * t) * 0.3) * env(t, 0.001, 0.03) * 0.5),
  );
  // やられた：ビューン↓＋ザザッ
  {
    const nz = noiseGen(5);
    const sw = sweeper();
    registerSound(
      'bs_hurt',
      wav(0.55, (t) => {
        const p = sw(720 * Math.pow(0.12, t / 0.55));
        const sq = Math.sign(Math.sin(p)) * 0.35 + Math.sin(p) * 0.3;
        return (sq * env(t, 0.003, 0.2) + nz() * 0.5 * env(t, 0.001, 0.08)) * 0.6;
      }),
    );
  }
  // てきが きゅうこうか：ヒュルル↓
  {
    const sw = sweeper();
    registerSound(
      'bs_dive',
      wav(0.5, (t) => {
        const f = 1600 * Math.pow(0.4, t / 0.5) * (1 + Math.sin(t * 60) * 0.03);
        return Math.sin(sw(f)) * env(t, 0.02, 0.2) * 0.28;
      }),
    );
  }
  // けいこく（ボス登場）：ウーウー
  {
    const sw = sweeper();
    registerSound(
      'bs_warn',
      wav(1.7, (t) => {
        const f = Math.floor(t / 0.28) % 2 ? 560 : 740;
        const p = sw(f);
        const tri = (2 / Math.PI) * Math.asin(Math.sin(p));
        return tri * 0.45 * Math.min(1, t / 0.05) * Math.min(1, (1.7 - t) / 0.2);
      }),
    );
  }
  // ボスの ほえる声：グオォ
  {
    const nz = noiseGen(9);
    const lp = lowpass();
    const sw = sweeper();
    registerSound(
      'bs_roar',
      wav(1.0, (t) => {
        const f = 95 + Math.sin(t * 9) * 12 - t * 30;
        const p = sw(f);
        const saw = ((p / (2 * Math.PI)) % 1) * 2 - 1;
        const g = lp(saw + nz() * 0.6, 0.15);
        return g * env(t, 0.08, 0.45) * (0.75 + Math.sin(t * 38) * 0.25) * 1.1;
      }),
    );
  }
  // コンボ：だんだん高くなる チャイム
  const scale = [784, 880, 988, 1175, 1319, 1568];
  scale.forEach((f, k) => registerSound(`bs_combo${k + 1}`, bell([f, f * 1.5], 0.05, 0.22, 0.42)));
  // ウェーブ クリア
  registerSound('bs_clear', bell([659, 784, 988, 1319, 1568], 0.085, 0.45, 0.4));
  // のこり時間の カウント
  registerSound('bs_tick', wav(0.06, (t) => Math.sin(2 * Math.PI * 1250 * t) * env(t, 0.001, 0.018) * 0.45));
  // sats を ひろった
  registerSound('bs_sats', bell([1319, 1976, 2637], 0.04, 0.18, 0.35));
  // いなずまビーム：バリバリッ（ノイズのはじけ＋下がるのこぎり波＋ひびく低音）
  {
    const nz = noiseGen(21);
    const lp = lowpass();
    const sw = sweeper();
    const sw2 = sweeper();
    registerSound(
      'bs_beam',
      wav(0.9, (t) => {
        const crackle = lp(nz(), 0.6) * (0.6 + 0.4 * Math.sign(Math.sin(t * 2 * Math.PI * 38)));
        const p = sw(2200 * Math.pow(0.08, t / 0.9));
        const saw = ((p / (2 * Math.PI)) % 1) * 2 - 1;
        const low = Math.sin(sw2(70 + 40 * Math.exp(-t * 6)));
        return (crackle * env(t, 0.002, 0.18) * 1.1 + saw * 0.35 * env(t, 0.005, 0.25) + low * 0.8 * env(t, 0.01, 0.35)) * 0.7;
      }),
    );
  }
  // ボスが「ちゃーじ」
  {
    const sw = sweeper();
    registerSound(
      'bs_charge',
      wav(0.6, (t) => {
        const p = sw(300 + t * 1400);
        return Math.sin(p) * Math.sin(p * 0.5) * Math.min(1, t / 0.5) * env(t, 0.5, 0.05) * 0.35;
      }),
    );
  }
}
