// ビッティ防衛隊 専用の効果音（WebAudio 用の WAV をコードで合成して data URL にする。素材ファイルなし）
// registerSound(name, url) で登録すると ctx.audio.sfx(name) で鳴る。名前はほかのゲームとぶつからないよう bd- で始める。
import { registerSound } from '@bg/ui';

const RATE = 22050;
let registered = false;

type Synth = (t: number, i: number) => number;

function wav(dur: number, fn: Synth, gain = 0.9): string {
  const n = Math.floor(dur * RATE);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  w(8, 'WAVE');
  w(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, fn(i / RATE, i) * gain));
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

// 位相を積み上げる発振器（周波数が変わってもプツッといわない）
function osc() {
  let ph = 0;
  return (f: number, shape: 'sin' | 'sq' | 'saw' | 'tri' = 'sin') => {
    ph += f / RATE;
    const x = ph % 1;
    if (shape === 'sq') return x < 0.5 ? 1 : -1;
    if (shape === 'saw') return x * 2 - 1;
    if (shape === 'tri') return 1 - 4 * Math.abs(x - 0.5);
    return Math.sin(ph * Math.PI * 2);
  };
}
// こもったノイズ（k が小さいほど低い音）
function noise() {
  let y = 0;
  return (k: number) => (y += (Math.random() * 2 - 1 - y) * k);
}
const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));

export function registerDefenseSounds() {
  if (registered) return;
  registered = true;

  // れんしゃ：ピシュッ（高い音がすばやく下がる）
  {
    const o = osc();
    const o2 = osc();
    const nz = noise();
    registerSound(
      'bd-zap',
      wav(0.11, (t) => {
        const f = 2400 * Math.exp(-t * 34) + 260;
        return (o(f, 'sq') * 0.22 + o2(f * 1.5, 'tri') * 0.25 + nz(0.6) * 0.25) * env(t, 0.002, 0.035);
      }, 0.7),
    );
  }
  // 命中：チッ
  {
    const o = osc();
    const nz = noise();
    registerSound('bd-tick', wav(0.07, (t) => (o(3200 - t * 20000, 'tri') * 0.4 + nz(0.9) * 0.4) * env(t, 0.001, 0.018), 0.6));
  }
  // 弱点に命中：キィン
  {
    const a = osc();
    const b = osc();
    registerSound('bd-weak', wav(0.3, (t) => (a(1568) * 0.5 + b(2350) * 0.35) * env(t, 0.002, 0.08), 0.7));
  }
  // 小さな爆発：ボフッ（低いドンとノイズ）
  {
    const o = osc();
    const nz = noise();
    registerSound(
      'bd-pop',
      wav(0.55, (t) => {
        const thump = o(150 * Math.exp(-t * 9) + 38) * env(t, 0.003, 0.11);
        const crack = nz(0.5 * Math.exp(-t * 5) + 0.04) * env(t, 0.001, 0.16);
        return thump * 0.9 + crack * 1.3;
      }),
    );
  }
  // ため撃ち発射：ズドーン
  {
    const o = osc();
    const o2 = osc();
    const nz = noise();
    registerSound(
      'bd-cannon',
      wav(0.9, (t) => {
        const sweep = o(900 * Math.exp(-t * 14) + 60, 'saw') * env(t, 0.002, 0.12) * 0.35;
        const sub = o2(70 * Math.exp(-t * 2) + 30) * env(t, 0.005, 0.3);
        const blast = nz(0.35 * Math.exp(-t * 4) + 0.03) * env(t, 0.001, 0.25);
        return sweep + sub + blast * 1.2;
      }),
    );
  }
  // ためている音（5だんかい。音が上がっていく）
  for (let k = 0; k < 5; k++) {
    const o = osc();
    const o2 = osc();
    const f0 = 330 * Math.pow(1.26, k);
    registerSound(`bd-charge${k}`, wav(0.14, (t) => (o(f0 * (1 + t * 2), 'sq') * 0.18 + o2(f0 * 2, 'tri') * 0.2) * env(t, 0.004, 0.05), 0.8));
  }
  // ボスの警告：ウーウー
  {
    const o = osc();
    registerSound(
      'bd-warn',
      wav(1.6, (t) => {
        const f = 520 + 260 * (Math.sin(t * Math.PI * 2 * 1.5) > 0 ? 1 : 0);
        return o(f, 'saw') * 0.35 * Math.min(1, t * 20) * Math.min(1, (1.6 - t) * 6);
      }, 0.75),
    );
  }
  // ボスのほえ声：グオオオ
  {
    const o = osc();
    const o2 = osc();
    const nz = noise();
    registerSound(
      'bd-roar',
      wav(1.7, (t) => {
        const f = 95 + Math.sin(t * 31) * 9 - t * 25;
        const e = Math.min(1, t * 5) * Math.min(1, (1.7 - t) * 1.8);
        return (o(f, 'saw') * 0.5 + o2(f * 1.51, 'saw') * 0.25 + nz(0.15) * 0.6) * e;
      }),
    );
  }
  // ボス撃破：ドドドドーン
  {
    const o = osc();
    const nz = noise();
    registerSound(
      'bd-mega',
      wav(2.4, (t) => {
        let s = 0;
        for (let k = 0; k < 5; k++) {
          const tt = t - k * 0.28;
          if (tt > 0) s += Math.sin(tt * (60 + k * 8) * Math.PI * 2 * Math.exp(-tt * 1.5)) * env(tt, 0.004, 0.25);
        }
        const rumble = nz(0.06) * env(t, 0.01, 0.9) * 2.2;
        return s * 0.5 + rumble + o(40) * env(t, 0.05, 0.8) * 0.4;
      }),
    );
  }
  // ウェーブクリア：キラリン
  {
    const a = osc();
    registerSound(
      'bd-clear',
      wav(0.7, (t) => {
        const notes = [784, 988, 1175, 1568];
        const k = Math.min(3, Math.floor(t / 0.09));
        return a(notes[k], 'tri') * 0.45 * env(t - k * 0.09, 0.003, k === 3 ? 0.25 : 0.08);
      }),
    );
  }
}
