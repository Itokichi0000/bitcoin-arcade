// 絵：おばけ・sats・₿・文字のマス・迷路の壁は Blender で作ってプリレンダーした WebP（art/build.py → src/assets/。すべて自作）。
// アートの方向性：「夜の電子回路」。迷路は ネオン管と回路の線が走る 立体的なブロック、
// sats は光るオレンジの六角形チップ、おばけは インフレ（値上がり・刷りすぎたお札・値札・手数料）を形にした ぷにっとした キャラ。
// 光（グロー）・火花・₿ の輪などの効果はコードで描く。
import Phaser from 'phaser';
import type { Maze } from './maze';
import { GHOST_EYES } from './artMeta';

export const GHOST_TEX = 128; // おばけのテクスチャの大きさ（画面では 64px ほどで出す）

export type Shape = 'flame' | 'bill' | 'tag' | 'gear' | 'blob';

export interface GhostKind {
  key: string;
  name: string; // 画面に出す名前
  role: string; // 性格（ひらがな）
  color: string;
  dark: string;
  shape: Shape;
  eyeY: number; // 目の高さ（テクスチャ 128 の中で）
  eyeDX: number; // 目の左右の間隔の半分
}

// インフレおばけ（4匹）＋ 観客が呼ぶ おばけ
export const GHOST_KINDS: GhostKind[] = [
  { key: 'g-agaru', name: 'アガール', role: 'まっすぐ おいかける', color: '#ff4060', dark: '#7a0a26', shape: 'flame', eyeY: 66, eyeDX: 17 },
  { key: 'g-satsuta', name: 'サツタバ', role: 'さきまわり する', color: '#36e08a', dark: '#0b5a35', shape: 'bill', eyeY: 62, eyeDX: 19 },
  { key: 'g-nefuda', name: 'ネフダン', role: 'きまぐれ', color: '#ff7ad9', dark: '#6e1458', shape: 'tag', eyeY: 70, eyeDX: 16 },
  { key: 'g-tesuu', name: 'テスウリョ', role: 'うろうろ', color: '#a77bff', dark: '#3a1680', shape: 'gear', eyeY: 64, eyeDX: 16 },
];
export const EXTRA_KIND: GhostKind = { key: 'g-yobi', name: 'ヨビダシ', role: 'みんなが よんだ', color: '#ffd23f', dark: '#7a5a00', shape: 'blob', eyeY: 64, eyeDX: 16 };

type C2D = CanvasRenderingContext2D;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: C2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const t = scene.textures.createCanvas(key, w, h)!;
  const c = t.getContext();
  draw(c);
  t.refresh();
  return t;
}

// ---------------- Blender で作った絵（art/build.py → src/assets/*.webp） ----------------
// おばけ（ふつう・こわがり・点滅・目だけ）、黒目、sats、₿ コイン、小さなコイン、文字の光るマス、迷路の壁（ステージごと）

const ASSETS = import.meta.glob('./assets/*.webp', { eager: true, import: 'default' }) as Record<string, string>;
const asset = (name: string) => ASSETS[`./assets/${name}.webp`];

export const GHOST_STATES = ['', '-weak', '-weak2', '-ghost'];

/** preload() で呼ぶ。読み込みは小さな WebP だけ（合計 1MB ほど） */
export function preloadArt(scene: Phaser.Scene) {
  const keys: string[] = ['pupil', 'dot', 'power', 'coin', 'led', 'maze0', 'maze1'];
  for (const k of [...GHOST_KINDS, EXTRA_KIND]) for (const s of GHOST_STATES) keys.push(k.key + s);
  for (const k of keys) {
    const url = asset(k);
    if (url && !scene.textures.exists(k)) scene.load.image(k, url);
  }
}

/** おばけの目の中心（テクスチャ 128 の座標）。黒目の大きさ */
export function ghostEyes(k: GhostKind): { l: [number, number]; r: [number, number] } {
  return GHOST_EYES[k.key] ?? { l: [64 - k.eyeDX, k.eyeY], r: [64 + k.eyeDX, k.eyeY] };
}
export const PUPIL_SIZE = 13; // テクスチャ 128 の中での 黒目の直径
export const DOT_SCALE = 0.36; // sats（64px の絵）を 画面で 約 18px に
export const POWER_SCALE = 0.38; // ₿ コイン（176px の絵）を もとの 56px ほどに

// ---------------- まとめて作る（光・火花など、コードで描く効果） ----------------

export function makeTextures(scene: Phaser.Scene) {
  // ₿ のまわりを回る点線の輪
  canvasTex(scene, 'ring', 96, 96, (c) => {
    c.shadowColor = '#ffb648';
    c.shadowBlur = 8;
    c.strokeStyle = '#ffd27a';
    c.lineWidth = 3;
    c.setLineDash([8, 10]);
    c.beginPath();
    c.arc(48, 48, 40, 0, Math.PI * 2);
    c.stroke();
  });
  // やわらかい光（加算で重ねる）
  canvasTex(scene, 'glow', 128, 128, (c) => {
    const gr = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr;
    c.fillRect(0, 0, 128, 128);
  });
  // 火花（パーティクル）
  canvasTex(scene, 'spark', 16, 16, (c) => {
    const gr = c.createRadialGradient(8, 8, 0, 8, 8, 8);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.4, 'rgba(255,255,255,0.7)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gr;
    c.fillRect(0, 0, 16, 16);
  });
}

function roundRect(c: C2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

// ---------------- 背景と迷路（ステージごとに1枚の絵にする） ----------------

export function makeBackground(scene: Phaser.Scene, w: number, h: number) {
  // 画面のふちの光（HODL・ラストスパートで 色をつけて重ねる）
  canvasTex(scene, 'edge', w, h, (c) => {
    const e = 90;
    const side = (x0: number, y0: number, x1: number, y1: number) => {
      const g = c.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      return g;
    };
    c.fillStyle = side(0, 0, 0, e);
    c.fillRect(0, 0, w, e);
    c.fillStyle = side(0, h, 0, h - e);
    c.fillRect(0, h - e, w, e);
    c.fillStyle = side(0, 0, e, 0);
    c.fillRect(0, 0, e, h);
    c.fillStyle = side(w, 0, w - e, 0);
    c.fillRect(w - e, 0, e, h);
  });
  canvasTex(scene, 'bg', w, h, (c) => {
    const gr = c.createRadialGradient(w / 2, h / 2, 100, w / 2, h / 2, w * 0.7);
    gr.addColorStop(0, '#141b4a');
    gr.addColorStop(1, '#05071a');
    c.fillStyle = gr;
    c.fillRect(0, 0, w, h);
    // うすい点のグリッド
    c.fillStyle = 'rgba(120,140,255,0.10)';
    for (let y = 12; y < h; y += 24) for (let x = 12; x < w; x += 24) c.fillRect(x, y, 2, 2);
  });
}

// 壁をなめらかな形にして、厚み・ふちの光・回路の線を描く
export function makeMazeTexture(scene: Phaser.Scene, key: string, m: Maze, T: number, artKey?: string) {
  const pad = 24;
  const W = m.cols * T + pad * 2;
  const H = m.rows * T + pad * 2;
  const isW = (x: number, y: number) => {
    const ch = m.cells[y]?.[x];
    return ch === '#' || ch === 'L';
  };
  const isHouse = (x: number, y: number) => {
    const ch = m.cells[y]?.[x];
    return ch === 'G';
  };

  // Blender で描いた壁（art/build.py。1マス＝T にぴったり）があれば それを使う。なければ コードで描く
  const art = artKey && scene.textures.exists(artKey) ? (scene.textures.get(artKey).getSourceImage() as HTMLImageElement) : null;
  const useArt = !!art && art.width === W && art.height === H;
  const drawHouse = (c: C2D) => {
    // 7) おばけの いんさつき（家）
    let hx0 = 99;
    let hx1 = -1;
    let hy0 = 99;
    let hy1 = -1;
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++)
        if (isHouse(x, y)) {
          hx0 = Math.min(hx0, x);
          hx1 = Math.max(hx1, x);
          hy0 = Math.min(hy0, y);
          hy1 = Math.max(hy1, y);
        }
    if (hx1 >= 0) {
      const x0 = pad + hx0 * T + 4;
      const y0 = pad + hy0 * T + 4;
      const w = (hx1 - hx0 + 1) * T - 8;
      const h = (hy1 + 1 - hy0) * T - 8;
      c.save();
      c.fillStyle = 'rgba(255,80,140,0.08)';
      roundRect(c, x0, y0, w, h, 12);
      c.fill();
      c.shadowColor = '#ff4f9a';
      c.shadowBlur = 12;
      c.strokeStyle = '#ff6fae';
      c.lineWidth = 3;
      c.setLineDash([10, 6]);
      roundRect(c, x0, y0, w, h, 12);
      c.stroke();
      c.restore();
    }
};
  if (useArt) {
    canvasTex(scene, key, W, H, (c) => {
      c.drawImage(art!, 0, 0);
      drawHouse(c);
    });
    return { pad };
  }
  // 1) 壁の形（マスより少し細く）を描いて ぼかし → しきい値 で角を丸くする
  const shape = document.createElement('canvas');
  shape.width = W;
  shape.height = H;
  const sc = shape.getContext('2d', { willReadFrequently: true })!;
  const inset = Math.round(T * 0.1);
  sc.fillStyle = '#fff';
  for (let y = 0; y < m.rows; y++)
    for (let x = 0; x < m.cols; x++) {
      if (!isW(x, y)) continue;
      const x0 = pad + x * T + (isW(x - 1, y) ? 0 : inset);
      const x1 = pad + (x + 1) * T - (isW(x + 1, y) ? 0 : inset);
      const y0 = pad + y * T + (isW(x, y - 1) ? 0 : inset);
      const y1 = pad + (y + 1) * T - (isW(x, y + 1) ? 0 : inset);
      sc.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  const blurred = document.createElement('canvas');
  blurred.width = W;
  blurred.height = H;
  const bc = blurred.getContext('2d', { willReadFrequently: true })!;
  bc.filter = `blur(${Math.round(T * 0.14)}px)`;
  bc.drawImage(shape, 0, 0);
  const src = bc.getImageData(0, 0, W, H).data;
  const mk = (th: number) => {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const cc = cv.getContext('2d')!;
    const img = cc.createImageData(W, H);
    const d = img.data;
    for (let i = 0; i < src.length; i += 4) {
      const a = src[i + 3];
      // しきい値の前後を少しだけなめらかに（ギザギザ防止）
      const v = Math.max(0, Math.min(1, (a - th) / 16 + 0.5));
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = v * 255;
    }
    cc.putImageData(img, 0, 0);
    return cv;
  };
  const outer = mk(110);
  const inner = mk(175);

  const tint = (mask: HTMLCanvasElement, fill: string | CanvasGradient) => {
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const cc = cv.getContext('2d')!;
    cc.drawImage(mask, 0, 0);
    cc.globalCompositeOperation = 'source-in';
    cc.fillStyle = fill;
    cc.fillRect(0, 0, W, H);
    return cv;
  };

  canvasTex(scene, key, W, H, (c) => {
    // ふちの色は 左の紫 → 右の水色
    const rim = c.createLinearGradient(0, 0, W, H);
    rim.addColorStop(0, '#9b6bff');
    rim.addColorStop(0.5, '#5aa0ff');
    rim.addColorStop(1, '#22e0d6');
    // 2) 厚み（下にずらした暗い影）
    const depth = Math.round(T * 0.16);
    c.drawImage(tint(outer, '#03040f'), 0, depth + 2);
    c.drawImage(tint(outer, '#1a1450'), 0, depth);
    // 3) 外側の光
    const rimImg = tint(outer, rim);
    c.save();
    c.shadowColor = 'rgba(110,150,255,0.6)';
    c.shadowBlur = 12;
    c.drawImage(rimImg, 0, 0);
    c.restore();
    c.drawImage(rimImg, 0, 0);
    // 4) 上の面
    const faceG = c.createLinearGradient(0, 0, 0, H);
    faceG.addColorStop(0, '#3a48b8');
    faceG.addColorStop(1, '#2a2a8c');
    c.drawImage(tint(inner, faceG), 0, 0);
    // 5) 回路の線（となりの壁マスの中心どうしを結ぶ）
    const lines = document.createElement('canvas');
    lines.width = W;
    lines.height = H;
    const lc = lines.getContext('2d')!;
    lc.strokeStyle = '#bfeaff';
    lc.fillStyle = '#bfeaff';
    lc.lineWidth = 2;
    lc.globalAlpha = 0.42;
    const cx = (x: number) => pad + x * T + T / 2;
    const cy = (y: number) => pad + y * T + T / 2;
    let n = 0;
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++) {
        if (!isW(x, y) || m.letter[y][x]) continue;
        n++;
        const r = isW(x + 1, y) && !m.letter[y][x + 1];
        const d = isW(x, y + 1) && !m.letter[y + 1]?.[x];
        lc.beginPath();
        if (r) {
          lc.moveTo(cx(x), cy(y));
          lc.lineTo(cx(x + 1), cy(y));
        }
        if (d) {
          lc.moveTo(cx(x), cy(y));
          lc.lineTo(cx(x), cy(y + 1));
        }
        lc.stroke();
        const deg = +r + +d + +(isW(x - 1, y) && !m.letter[y][x - 1]) + +(isW(x, y - 1) && !m.letter[y - 1]?.[x]);
        if (deg !== 2 || n % 5 === 0) {
          lc.beginPath();
          lc.arc(cx(x), cy(y), deg === 1 ? 4 : 3, 0, Math.PI * 2);
          lc.fill();
        }
      }
    lc.globalCompositeOperation = 'destination-in';
    lc.globalAlpha = 1;
    lc.drawImage(inner, 0, 0);
    c.drawImage(lines, 0, 0);
    // 6) 上の面のハイライト（上のふちに細い光）
    {
      const hl = tint(inner, '#ffffff');
      const hc = hl.getContext('2d')!;
      hc.globalCompositeOperation = 'destination-out';
      hc.drawImage(inner, 0, 3);
      c.save();
      c.globalAlpha = 0.35;
      c.drawImage(hl, 0, 0);
      c.restore();
    }

    drawHouse(c);
  });
  return { pad };
}

// ---------------- bittyくん（共通素材 packages/ui/assets/bitty3d/ の 3D 版） ----------------
// 512×512 の絵（まわりに余白）を、キャラいっぱいに切りぬき、小さく出しても形が分かるよう こい ふちどりをつける。
// 共通素材が無いときは 今までの 2D の bitty（@bg/ui の bittyUrl）のまま。

const BITTY3D = import.meta.glob('../../../packages/ui/assets/bitty3d/front-*.webp', { eager: true, import: 'default' }) as Record<string, string>;
const B3: Record<string, string> = {
  idle: 'front-idle',
  left: 'front-look-left',
  right: 'front-look-right',
  up: 'front-look-up',
  down: 'front-look-down',
  hurt: 'front-hurt',
  happy: 'front-happy',
};
const B3_CROP = { x: 40, y: 100, w: 432, h: 380 }; // 手・足・頭の毛まで入る範囲（全ポーズ共通）
const b3url = (f: string) => BITTY3D[`../../../packages/ui/assets/bitty3d/${f}.webp`];

export function preloadBitty(scene: Phaser.Scene, fallbackUrl: string) {
  if (!b3url('front-idle')) {
    scene.load.image('bitty', fallbackUrl);
    return;
  }
  for (const [k, f] of Object.entries(B3)) {
    const url = b3url(f);
    if (url) scene.load.image(`b3-${k}`, url);
  }
}

/** create() で呼ぶ。'bitty'（正面）と 'bitty-left' 'bitty-hurt' などを作る */
export function makeBitty(scene: Phaser.Scene) {
  const { x, y, w, h } = B3_CROP;
  const pad = 12;
  for (const k of Object.keys(B3)) {
    const src = `b3-${k}`;
    if (!scene.textures.exists(src)) continue;
    const img = scene.textures.get(src).getSourceImage() as HTMLImageElement;
    // ふちどり用の こい かげ
    const sil = document.createElement('canvas');
    sil.width = w + pad * 2;
    sil.height = h + pad * 2;
    const sc = sil.getContext('2d')!;
    sc.drawImage(img, x, y, w, h, pad, pad, w, h);
    sc.globalCompositeOperation = 'source-in';
    sc.fillStyle = '#1a0a00';
    sc.fillRect(0, 0, sil.width, sil.height);
    canvasTex(scene, k === 'idle' ? 'bitty' : `bitty-${k}`, w + pad * 2, h + pad * 2, (c) => {
      const r = 9;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        c.drawImage(sil, Math.cos(a) * r, Math.sin(a) * r);
      }
      c.drawImage(img, x, y, w, h, pad, pad, w, h);
    });
    scene.textures.remove(src);
  }
}
