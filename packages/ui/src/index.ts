// 共通の見た目と音。ゲームからも import して使ってよい（変更は統括に依頼）。
import '@fontsource/dotgothic16/400.css';
import '@fontsource/m-plus-rounded-1c/400.css';
import '@fontsource/m-plus-rounded-1c/800.css';

export const colors = {
  orange: '#F7931A', // ビットコインのオレンジ
  orangeLight: '#FFB648',
  orangeDark: '#C46F00',
  navy: '#0B1530', // 背景
  navyLight: '#16244A',
  white: '#FFFFFF',
  green: '#3DDC84',
  red: '#FF4D5E',
  gray: '#8A94B0',
} as const;

// Phaser などで使う数値の色
export const colorsHex = Object.fromEntries(
  Object.entries(colors).map(([k, v]) => [k, parseInt(v.slice(1), 16)]),
) as Record<keyof typeof colors, number>;

export const fonts = {
  retro: '"DotGothic16", sans-serif', // タイトル・数字
  body: '"M PLUS Rounded 1c", sans-serif', // 説明文
} as const;

export const STAGE_W = 1920;
export const STAGE_H = 1080;

// ---------------- 効果音 ----------------
// 共通の効果音はファイルを使わずWeb Audioで合成する（ライセンス不要・オフラインで鳴る）。
// ゲーム独自の音は registerSound(name, url) で登録してから ctx.audio.sfx(name) で鳴らす。

type Tone = { f: number; to?: number; d: number; type?: OscillatorType; at?: number; v?: number };

const SYNTH: Record<string, Tone[]> = {
  ok: [{ f: 880, d: 0.08, type: 'square' }, { f: 1320, d: 0.1, type: 'square', at: 0.07 }],
  cancel: [{ f: 440, to: 220, d: 0.15, type: 'square' }],
  move: [{ f: 660, d: 0.05, type: 'square', v: 0.5 }],
  paid: [
    { f: 988, d: 0.1, type: 'square' },
    { f: 1319, d: 0.35, type: 'square', at: 0.09 },
  ],
  coin: [{ f: 1200, d: 0.06, type: 'square' }, { f: 1800, d: 0.12, type: 'square', at: 0.05 }],
  score: [{ f: 1046, d: 0.07, type: 'triangle' }],
  jump: [{ f: 300, to: 700, d: 0.15, type: 'square' }],
  hit: [{ f: 200, to: 60, d: 0.25, type: 'sawtooth' }],
  explode: [{ f: 120, to: 30, d: 0.4, type: 'sawtooth' }],
  countdown: [{ f: 660, d: 0.12, type: 'square' }],
  go: [{ f: 1320, d: 0.3, type: 'square' }],
  gameover: [
    { f: 523, d: 0.2, type: 'triangle' },
    { f: 392, d: 0.2, type: 'triangle', at: 0.2 },
    { f: 262, d: 0.5, type: 'triangle', at: 0.4 },
  ],
  highscore: [
    { f: 523, d: 0.12, type: 'square' },
    { f: 659, d: 0.12, type: 'square', at: 0.12 },
    { f: 784, d: 0.12, type: 'square', at: 0.24 },
    { f: 1046, d: 0.4, type: 'square', at: 0.36 },
  ],
};

let ac: AudioContext | null = null;
let master: GainNode | null = null;
const buffers = new Map<string, AudioBuffer>();
const urls = new Map<string, string>();
let sfxVolume = 0.9; // 会場がうるさいので効果音は大きめ
let bgmVolume = 0.25; // BGMは控えめ
let bgmEl: HTMLAudioElement | null = null;
let bgmName: string | null = null;

function ctx(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  if (!ac) {
    ac = new AudioContext();
    master = ac.createGain();
    master.gain.value = sfxVolume;
    master.connect(ac.destination);
  }
  if (ac.state === 'suspended') void ac.resume();
  return ac;
}

// 音の準備だけ先にしておく（AudioContext の作成は 100ms ほどかかるので、最初のキー操作の瞬間に止まらないように起動時に）
export function warmAudio(): void {
  ctx();
}

export function registerSound(name: string, url: string): void {
  urls.set(name, url);
  buffers.delete(name);
}

async function loadBuffer(name: string): Promise<AudioBuffer | null> {
  const a = ctx();
  const url = urls.get(name);
  if (!a || !url) return null;
  if (buffers.has(name)) return buffers.get(name)!;
  const res = await fetch(url);
  const buf = await a.decodeAudioData(await res.arrayBuffer());
  buffers.set(name, buf);
  return buf;
}

export function sfx(name: string): void {
  const a = ctx();
  if (!a || !master) return;
  if (urls.has(name)) {
    void loadBuffer(name)
      .then((buf) => {
        if (!buf) return;
        const src = a.createBufferSource();
        src.buffer = buf;
        src.connect(master!);
        src.start();
      })
      .catch((e) => console.warn('sfx load failed', name, e));
    return;
  }
  const tones = SYNTH[name] ?? SYNTH.ok;
  const t0 = a.currentTime;
  for (const t of tones) {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = t.type ?? 'square';
    const s = t0 + (t.at ?? 0);
    o.frequency.setValueAtTime(t.f, s);
    if (t.to) o.frequency.exponentialRampToValueAtTime(t.to, s + t.d);
    const v = 0.25 * (t.v ?? 1);
    // ごく短い立ち上がりをつけて「プツッ」という雑音を出さない（音の長さ・高さは今までどおり）
    g.gain.setValueAtTime(0.0001, s);
    g.gain.linearRampToValueAtTime(v, s + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, s + t.d);
    o.connect(g).connect(master);
    o.start(s);
    o.stop(s + t.d + 0.02);
  }
}

// BGMは registerSound で登録した名前を指定。null で停止
export function bgm(name: string | null): void {
  if (name === bgmName) return;
  bgmEl?.pause();
  bgmEl = null;
  bgmName = name;
  if (!name) return;
  const url = urls.get(name);
  if (!url) {
    console.warn('bgm not registered:', name);
    return;
  }
  bgmEl = new Audio(url);
  bgmEl.loop = true;
  bgmEl.volume = bgmVolume;
  void bgmEl.play().catch(() => {});
}

export function pauseBgm(paused: boolean): void {
  if (!bgmEl) return;
  if (paused) bgmEl.pause();
  else void bgmEl.play().catch(() => {});
}

export function setVolumes(v: { sfx?: number; bgm?: number }): void {
  if (v.sfx !== undefined) {
    sfxVolume = v.sfx;
    if (master) master.gain.value = sfxVolume;
  }
  if (v.bgm !== undefined) {
    bgmVolume = v.bgm;
    if (bgmEl) bgmEl.volume = bgmVolume;
  }
}

// ---------------- 共通コンポーネント（DOM） ----------------
// DOMで作るゲーム・シェル用。Phaserのゲームは色とフォントだけ使えばよい。

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & { style?: Partial<CSSStyleDeclaration> } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { style, ...rest } = props;
  Object.assign(e, rest);
  if (style) Object.assign(e.style, style);
  for (const c of children) e.append(c);
  return e;
}

export function bigButton(label: string, onClick: () => void): HTMLButtonElement {
  return el(
    'button',
    {
      onclick: onClick,
      style: {
        font: `800 48px ${fonts.body}`,
        color: colors.navy,
        background: colors.orange,
        border: 'none',
        borderRadius: '24px',
        padding: '24px 64px',
        boxShadow: `0 8px 0 ${colors.orangeDark}`,
        cursor: 'pointer',
      },
    },
    label,
  );
}

// 3,2,1,スタート！ を出して終わったら resolve
export function countdown(parent: HTMLElement, from = 3): Promise<void> {
  return new Promise((resolve) => {
    const box = el('div', {
      style: {
        position: 'absolute',
        inset: '0',
        display: 'grid',
        placeItems: 'center',
        font: `200px ${fonts.retro}`,
        color: colors.white,
        textShadow: `0 0 40px ${colors.orange}`,
        pointerEvents: 'none',
        zIndex: '10',
      },
    });
    parent.append(box);
    let n = from;
    // 数字が出るたびに ポンと はずむ（transform と opacity だけ）
    const bump = () =>
      box.animate?.(
        [
          { transform: 'scale(1.6)', opacity: 0 },
          { transform: 'scale(0.95)', opacity: 1, offset: 0.45 },
          { transform: 'scale(1)', opacity: 1 },
        ],
        { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    const tick = () => {
      if (n > 0) {
        box.textContent = String(n);
        bump();
        sfx('countdown');
        n--;
        setTimeout(tick, 800);
      } else {
        box.textContent = 'スタート！';
        bump();
        sfx('go');
        setTimeout(() => {
          box.remove();
          resolve();
        }, 600);
      }
    };
    tick();
  });
}

// 操作説明パネル：絵（絵文字やSVG・画像URL）＋短い文字を横に並べる
export function howToPanel(steps: { icon: string; text: string }[]): HTMLElement {
  const panel = el('div', {
    style: {
      display: 'flex',
      gap: '48px',
      justifyContent: 'center',
      alignItems: 'flex-start',
      padding: '48px',
      background: 'rgba(11,21,48,0.85)',
      borderRadius: '32px',
      border: `4px solid ${colors.orange}`,
    },
  });
  for (const s of steps) {
    const isImg = /^(https?:|\/|data:|\.)/.test(s.icon);
    panel.append(
      el(
        'div',
        { style: { textAlign: 'center', width: '320px' } },
        isImg
          ? el('img', { src: s.icon, style: { width: '200px', height: '200px', objectFit: 'contain' } })
          : el('div', { style: { fontSize: '160px', lineHeight: '200px' } }, s.icon),
        el('div', { style: { font: `800 44px ${fonts.body}`, color: colors.white, marginTop: '16px' } }, s.text),
      ),
    );
  }
  return panel;
}

export function formatSats(n: number): string {
  return n.toLocaleString('ja-JP');
}
export * from './bitty';
