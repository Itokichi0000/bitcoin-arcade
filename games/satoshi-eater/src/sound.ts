// サトシイーター専用の効果音。ファイルを使わず、ここで波形を計算して WAV にし、
// @bg/ui の registerSound で登録する（音量はシェル共通の設定に従う）。すべてオリジナル。
// 名前はほかのゲームとぶつからないよう 'se-' で始める。作るのは最初の1回だけ（モジュール内で使い回す）。
import { registerSound } from '@bg/ui';

const RATE = 22050;

type Voice = (t: number) => number; // t 秒 → -1..1

function wav(seconds: number, fn: Voice): string {
  const n = Math.floor(seconds * RATE);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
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
    const s = Math.max(-1, Math.min(1, fn(i / RATE)));
    v.setInt16(44 + i * 2, s * 32000, true);
  }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

const TAU = Math.PI * 2;
const sin = (ph: number) => Math.sin(TAU * ph);
const tri = (ph: number) => 1 - 4 * Math.abs((ph % 1) - 0.5);
const sq = (ph: number, duty = 0.5) => ((ph % 1) < duty ? 1 : -1);
const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));
let seed = 7;
const noise = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647) * 2 - 1;
};
const midi = (m: number) => 440 * 2 ** ((m - 69) / 12);

// 周波数が変わる音は位相を積分する
function sweep(f: (t: number) => number, wave: (ph: number) => number) {
  let ph = 0;
  let last = 0;
  return (t: number) => {
    ph += f(t) * (t - last);
    last = t;
    return wave(ph);
  };
}

// sats を食べる音：ペンタトニックで少しずつ上がる「ぽろん」（連続で食べるとメロディーになる）
export const CHOMP_STEPS = 10;
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];

let made = false;
export function makeSounds() {
  if (made) return;
  made = true;
  for (let i = 0; i < CHOMP_STEPS; i++) {
    const f = midi(76 + PENTA[i]);
    registerSound(
      `se-chomp${i}`,
      wav(0.09, (t) => {
        const e = env(t, 0.002, 0.028);
        const bend = 1 + 0.25 * Math.exp(-t / 0.01);
        return e * (0.55 * sin(f * bend * t) + 0.25 * tri(f * 2 * t) + 0.08 * sq(f * 0.5 * t, 0.25));
      }),
    );
  }

  // ₿ を食べた：キラキラ上がっていく和音 ＋ ブォン
  {
    const sw = sweep((t) => 120 + t * 900, (p) => sq(p, 0.3));
    registerSound(
      'se-power',
      wav(0.9, (t) => {
        let s = 0.18 * sw(t) * env(t, 0.01, 0.25);
        const notes = [72, 76, 79, 84, 88, 91];
        notes.forEach((m, k) => {
          const at = k * 0.06;
          if (t > at) s += 0.16 * sin(midi(m) * (t - at)) * env(t - at, 0.004, 0.18);
        });
        return s;
      }),
    );
  }

  // おばけを食べた：ガブッ（ノイズ）＋ コンボで上がる音
  for (let c = 0; c < 4; c++) {
    const base = midi(67 + c * 4);
    const sw = sweep((t) => base * (1 + t * 3), (p) => tri(p));
    registerSound(
      `se-gulp${c}`,
      wav(0.45, (t) => {
        const crunch = noise() * env(t, 0.001, 0.03) * 0.7;
        const tone = sw(t) * env(t, 0.005, 0.12) * 0.5;
        const ping = t > 0.12 ? sin(base * 2 * (t - 0.12)) * env(t - 0.12, 0.002, 0.1) * 0.35 : 0;
        return crunch + tone + ping;
      }),
    );
  }

  // つかまった：しゅるしゅる しぼむ（下がる音＋ふるえ）
  {
    const sw = sweep((t) => 700 * Math.exp(-t * 2.6) * (1 + 0.06 * Math.sin(t * 60)), (p) => sq(p, 0.4));
    registerSound(
      'se-caught',
      wav(1.1, (t) => {
        const hit = noise() * env(t, 0.001, 0.05) * 0.8;
        return hit + 0.3 * sw(t) * (t < 1 ? 1 : (1.1 - t) * 10);
      }),
    );
  }

  // クリア：オリジナルのファンファーレ
  {
    const seq: [number, number, number][] = [
      [72, 0, 0.12],
      [74, 0.12, 0.12],
      [79, 0.24, 0.12],
      [84, 0.36, 0.5],
      [76, 0.36, 0.5],
      [86, 0.9, 0.12],
      [88, 1.02, 0.6],
      [79, 1.02, 0.6],
    ];
    registerSound(
      'se-clear',
      wav(1.8, (t) => {
        let s = 0;
        for (const [m, at, d] of seq) {
          if (t < at) continue;
          const tt = t - at;
          s += (tt < d ? 1 : Math.exp(-(tt - d) / 0.08)) * env(tt, 0.004, 1) * (0.2 * sq(midi(m) * tt, 0.25) + 0.12 * sin(midi(m) * 2 * tt));
        }
        return s;
      }),
    );
  }

  // スタート前：ぴっ ぴっ ぴっ ぽーん とは違う、上がっていく3音＋コード
  {
    const seq: [number, number][] = [
      [64, 0],
      [67, 0.16],
      [71, 0.32],
      [76, 0.48],
    ];
    registerSound(
      'se-ready',
      wav(1.0, (t) => {
        let s = 0;
        for (const [m, at] of seq) {
          if (t < at) continue;
          const tt = t - at;
          s += env(tt, 0.003, at === 0.48 ? 0.3 : 0.07) * (0.22 * tri(midi(m) * tt) + 0.1 * sq(midi(m + 12) * tt, 0.2));
        }
        return s;
      }),
    );
  }

  // ラストスパートの合図：ウィンウィン（警報っぽい2音）
  registerSound(
    'se-hurry',
    wav(0.8, (t) => {
      const f = Math.floor(t / 0.1) % 2 ? midi(81) : midi(76);
      return 0.22 * sq(f * t, 0.5) * env(t, 0.01, 0.5);
    }),
  );

  // おばけが元気に戻る直前のピコピコ
  registerSound(
    'se-tick',
    wav(0.06, (t) => 0.25 * sq(midi(84) * t, 0.5) * env(t, 0.001, 0.02)),
  );

  // おばけが家から出る（印刷機の ガシャ）
  registerSound(
    'se-print',
    wav(0.22, (t) => noise() * env(t, 0.001, 0.025) * 0.35 + 0.25 * sq(midi(43) * t, 0.5) * env(t, 0.002, 0.05)),
  );
}
