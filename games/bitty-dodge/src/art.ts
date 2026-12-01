// ゲームのテクスチャ（Phaser）。
// - Blender のプリレンダー（art/build.py・art/bitty_parts.py → src/assets/*.webp）を、前と同じ大きさのテクスチャにする：
//   bittyくんのパーツ（体の顔つき3種・手袋・くつ・毛のあし）、インフレの火の玉（3コマ）・高い手数料の岩・
//   さぎメールの紙ひこうき・₿コイン・金コイン、背景の月・ローソク足のビル街
// - コードで描くもの：空のグラデーションと星・ネオンの床・あらしの雲・ハート・粒（火花・けむり・星）・予告の印
import type Phaser from 'phaser';
import { artImage } from './assets';
import * as C from './config';

type Ctx2D = CanvasRenderingContext2D;
const ROUND = '"M PLUS Rounded 1c", sans-serif';
const TAU = Math.PI * 2;
const W = 1920;
const H = 1080;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: Ctx2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const tex = scene.textures.createCanvas(key, w, h)!;
  const g = tex.getContext();
  draw(g);
  tex.refresh();
}

export const FIRE_FRAMES = 3;
const BODY_PX = 480;
/** 毛のあしの絵：上の関節 top、下の関節 top+bone（art/bitty_parts.py の LEG_*） */
export const LEG = { w: 100, h: 200, top: 36, bone: 128 };

/** プリレンダーの絵を、ゲームで使う大きさのテクスチャにする（after で上に書き足せる） */
function imgTex(scene: Phaser.Scene, key: string, name: string, w: number, h: number, after?: (g: Ctx2D) => void) {
  canvasTex(scene, key, w, h, (g) => {
    const img = artImage(scene, name);
    if (img) {
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, w, h);
    }
    after?.(g);
  });
}

/** 体・あし・くつ・手袋を 1枚の絵（300×300、体の中心は (150,138)）に組み立てる */
function bittyPose(scene: Phaser.Scene, key: string, face: 'n' | 'h' | 'o', handsUp: boolean) {
  canvasTex(scene, key, 300, 300, (g) => {
    const k = 0.5;
    const im = (n: string) => artImage(scene, n);
    const leg = im('leg');
    const body = im(`body_${face}`);
    for (const sd of [-1, 1]) {
      if (leg) g.drawImage(leg, 150 + sd * 40 - (LEG.w * k) / 2, 210 - LEG.top * k, LEG.w * k, LEG.h * k);
    }
    for (const [n, sd] of [['shoe_l', -1], ['shoe_r', 1]] as const) {
      const s = im(n);
      if (s) g.drawImage(s, 150 + sd * 46 - 75 * 0.55, 262 - 48 * 0.55, 150 * 0.55, 96 * 0.55);
    }
    if (body) g.drawImage(body, 150 - BODY_PX * k / 2, 138 - BODY_PX * k / 2, BODY_PX * k, BODY_PX * k);
    for (const [n, sd] of [['glove_l', -1], ['glove_r', 1]] as const) {
      const s = im(n);
      if (!s) continue;
      g.save();
      g.translate(150 + sd * (handsUp ? 112 : 124), handsUp ? 52 : 168);
      g.rotate(handsUp ? sd * 0.35 : sd * 0.7);
      g.drawImage(s, -36, -36, 72, 72);
      g.restore();
    }
  });
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softDot(g: Ctx2D, s: number, stops: [number, string][]) {
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
}

// ======================= 背景 =======================

function drawSky(g: Ctx2D, art: { moon: CanvasImageSource | null; city: CanvasImageSource | null }) {
  const R = rng(7);
  const sky = g.createLinearGradient(0, 0, 0, C.HORIZON_Y);
  sky.addColorStop(0, '#070B22');
  sky.addColorStop(0.45, '#1A1650');
  sky.addColorStop(0.78, '#4A1F6E');
  sky.addColorStop(1, '#C2477A');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // 星
  for (let i = 0; i < 260; i++) {
    const x = R() * W;
    const y = R() * C.HORIZON_Y * 0.75;
    const s = R() < 0.08 ? 2.6 : R() * 1.6 + 0.4;
    g.globalAlpha = 0.25 + R() * 0.7 * (1 - y / C.HORIZON_Y);
    g.fillStyle = R() < 0.15 ? '#FFD9A0' : '#FFFFFF';
    g.beginPath();
    g.arc(x, y, s, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  // 月（₿のもようがうっすら）
  const mx = 1590;
  const my = 190;
  const glow = g.createRadialGradient(mx, my, 40, mx, my, 260);
  glow.addColorStop(0, 'rgba(255,214,150,0.45)');
  glow.addColorStop(1, 'rgba(255,214,150,0)');
  g.fillStyle = glow;
  g.fillRect(mx - 260, my - 260, 520, 520);
  // 月（Blender：クレーターと うっすら ₿）
  if (art.moon) g.drawImage(art.moon, mx - 120, my - 120, 240, 240);
  // 遠くの山
  const hill = (base: number, amp: number, color: string, seed: number) => {
    const r = rng(seed);
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, C.HORIZON_Y);
    let y = base;
    for (let x = 0; x <= W; x += 40) {
      y += (r() - 0.5) * amp;
      y = Math.max(base - amp * 2, Math.min(base + amp, y));
      g.lineTo(x, y);
    }
    g.lineTo(W, C.HORIZON_Y);
    g.closePath();
    g.fill();
  };
  hill(C.HORIZON_Y - 150, 40, '#2B1650', 3);
  // ローソク足の形のビル街（Blender：陽線＝みどり／陰線＝あかの ビル、窓あかり、屋上のネオン）
  if (art.city) g.drawImage(art.city, 0, C.HORIZON_Y - 470, W, 470);
  // 遠くを すこし かすませる（地平線の近くほど）
  const haze = g.createLinearGradient(0, C.HORIZON_Y - 260, 0, C.HORIZON_Y);
  haze.addColorStop(0, 'rgba(60,24,96,0)');
  haze.addColorStop(1, 'rgba(90,30,110,0.35)');
  g.fillStyle = haze;
  g.fillRect(0, C.HORIZON_Y - 260, W, 260);
  // 地平線の光
  const hz = g.createLinearGradient(0, C.HORIZON_Y - 120, 0, C.HORIZON_Y);
  hz.addColorStop(0, 'rgba(255,120,80,0)');
  hz.addColorStop(1, 'rgba(255,140,90,0.45)');
  g.fillStyle = hz;
  g.fillRect(0, C.HORIZON_Y - 120, W, 120);
}

function drawFloor(g: Ctx2D) {
  const h = H - C.HORIZON_Y;
  const f = g.createLinearGradient(0, 0, 0, h);
  f.addColorStop(0, '#2A0F45');
  f.addColorStop(1, '#0C0518');
  g.fillStyle = f;
  g.fillRect(0, 0, W, h);
  // ネオンのグリッド（遠近）
  const vx = W / 2;
  const vy = -260;
  g.lineWidth = 3;
  for (let i = -24; i <= 24; i++) {
    const bx = vx + i * 150;
    g.strokeStyle = `rgba(255,140,40,${0.5 - Math.abs(i) * 0.012})`;
    g.beginPath();
    g.moveTo(vx + (bx - vx) * (0 - vy) / (h - vy) * 0.999, 0);
    g.lineTo(bx, h);
    g.stroke();
  }
  for (let k = 0; k < 14; k++) {
    const t = Math.pow(k / 13, 2.1);
    const y = t * h;
    g.strokeStyle = `rgba(255,120,60,${0.18 + t * 0.5})`;
    g.lineWidth = 2 + t * 3;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  const top = g.createLinearGradient(0, 0, 0, 40);
  top.addColorStop(0, 'rgba(255,170,120,0.8)');
  top.addColorStop(1, 'rgba(255,170,120,0)');
  g.fillStyle = top;
  g.fillRect(0, 0, W, 40);
}

function drawStorm(g: Ctx2D) {
  const R = rng(21);
  const s = g.createLinearGradient(0, 0, 0, H);
  s.addColorStop(0, 'rgba(60,0,10,0.95)');
  s.addColorStop(0.55, 'rgba(150,20,30,0.75)');
  s.addColorStop(0.8, 'rgba(255,80,40,0.45)');
  s.addColorStop(1, 'rgba(80,0,20,0.4)');
  g.fillStyle = s;
  g.fillRect(0, 0, W, H);
  // うずまく雲
  for (let i = 0; i < 70; i++) {
    const x = R() * W;
    const y = R() * 420;
    const r = 80 + R() * 160;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${30 + R() * 40},0,${10 + R() * 20},0.55)`);
    gr.addColorStop(1, 'rgba(20,0,10,0)');
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

function drawCloud(g: Ctx2D, w: number, h: number, seed: number) {
  const R = rng(seed);
  for (let i = 0; i < 16; i++) {
    const x = w * 0.15 + R() * w * 0.7;
    const y = h * 0.4 + R() * h * 0.3;
    const r = h * (0.18 + R() * 0.22);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

function heart(g: Ctx2D, s: number, color: string, empty: boolean) {
  const c = s / 2;
  const path = () => {
    g.beginPath();
    g.moveTo(c, s * 0.82);
    g.bezierCurveTo(s * 0.1, s * 0.5, s * 0.08, s * 0.18, s * 0.32, s * 0.16);
    g.bezierCurveTo(s * 0.44, s * 0.15, c, s * 0.25, c, s * 0.32);
    g.bezierCurveTo(c, s * 0.25, s * 0.56, s * 0.15, s * 0.68, s * 0.16);
    g.bezierCurveTo(s * 0.92, s * 0.18, s * 0.9, s * 0.5, c, s * 0.82);
    g.closePath();
  };
  g.lineJoin = 'round';
  g.lineWidth = s * 0.08;
  g.strokeStyle = empty ? 'rgba(255,255,255,0.35)' : '#3A0010';
  path();
  g.stroke();
  if (empty) {
    g.fillStyle = 'rgba(30,10,40,0.6)';
    path();
    g.fill();
    return;
  }
  const gr = g.createRadialGradient(s * 0.35, s * 0.3, s * 0.05, c, c, s * 0.5);
  gr.addColorStop(0, '#FFB0BA');
  gr.addColorStop(0.5, color);
  gr.addColorStop(1, '#B0102A');
  g.fillStyle = gr;
  path();
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.55)';
  g.beginPath();
  g.ellipse(s * 0.33, s * 0.3, s * 0.09, s * 0.05, -0.6, 0, TAU);
  g.fill();
}

function drawWarn(g: Ctx2D, s: number) {
  const c = s / 2;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(c, s * 0.08);
  g.lineTo(s * 0.94, s * 0.88);
  g.lineTo(s * 0.06, s * 0.88);
  g.closePath();
  g.fillStyle = '#FFD23F';
  g.fill();
  g.lineWidth = s * 0.07;
  g.strokeStyle = '#3A0A00';
  g.stroke();
  g.fillStyle = '#3A0A00';
  g.font = `900 ${Math.round(s * 0.58)}px ${ROUND}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('!', c, s * 0.6);
}

function drawStar(g: Ctx2D, s: number) {
  const c = s / 2;
  g.fillStyle = '#FFFFFF';
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU - Math.PI / 2;
    const r = i % 2 ? s * 0.12 : s * 0.5;
    g.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
}

export function makeTextures(scene: Phaser.Scene) {
  canvasTex(scene, 'sky', W, H, (g) => drawSky(g, { moon: artImage(scene, 'moon'), city: artImage(scene, 'city') }));
  canvasTex(scene, 'floor', W, H - C.HORIZON_Y, drawFloor);
  canvasTex(scene, 'storm', W, H, drawStorm);
  canvasTex(scene, 'cloud', 600, 220, (g) => drawCloud(g, 600, 220, 3));
  canvasTex(scene, 'cloud2', 500, 180, (g) => drawCloud(g, 500, 180, 9));
  // bittyくん：共通の bitty.py の作り方で描き出したパーツ（art/bitty_parts.py）。体の半径 1 ＝ BALL_R px
  for (const f of ['n', 'h', 'o']) imgTex(scene, `body_${f}`, `body_${f}`, BODY_PX, BODY_PX);
  imgTex(scene, 'glove_l', 'glove_l', 128, 128);
  imgTex(scene, 'glove_r', 'glove_r', 128, 128);
  imgTex(scene, 'glove', 'glove_r', 110, 110); // あそびかた・コインの案内
  imgTex(scene, 'shoe_l', 'shoe_l', 150, 96);
  imgTex(scene, 'shoe_r', 'shoe_r', 150, 96);
  imgTex(scene, 'leg', 'leg', LEG.w, LEG.h);
  // あそびかた・結果で使う 小さな bittyくん（パーツを組み立てた1枚絵）
  bittyPose(scene, 'bitty_me', 'n', false);
  bittyPose(scene, 'bitty_happy', 'h', true);
  // 敵とコイン：Blender のプリレンダー（art/build.py）。大きさは前と同じ（当たり判定・原点の計算はそのまま）
  const fh = Math.round(C.FIRE_R * 3.9);
  for (let f = 0; f < FIRE_FRAMES; f++) imgTex(scene, f === 0 ? 'fire' : `fire_${f}`, `fire${f}`, 180, fh);
  const rs = C.ROCK_R * 2 + 24;
  imgTex(scene, 'rock', 'rock', rs, rs, (g) => {
    // ねふだの文字（日本語は Blender で書けないので、ここで紙の上に書く）
    g.save();
    g.translate(rs * (119 / 216), rs * (152 / 216));
    g.rotate(-0.13);
    g.fillStyle = '#C8101C';
    g.font = `900 ${Math.round(rs * 0.068)}px ${ROUND}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('てすうりょう', 0, 3);
    g.restore();
  });
  imgTex(scene, 'plane', 'plane', 220, 130);
  imgTex(scene, 'coin', 'coin', C.COIN_R * 2 + 8, C.COIN_R * 2 + 8);
  imgTex(scene, 'gold', 'gold', C.GOLD_R * 2 + 8, C.GOLD_R * 2 + 8);
  imgTex(scene, 'chip', 'coin', 34, 34);
  canvasTex(scene, 'heart', 76, 76, (g) => heart(g, 76, '#FF4D5E', false));
  canvasTex(scene, 'heart_empty', 76, 76, (g) => heart(g, 76, '#FF4D5E', true));
  canvasTex(scene, 'warn', 120, 120, (g) => drawWarn(g, 120));
  canvasTex(scene, 'star', 48, 48, (g) => drawStar(g, 48));
  canvasTex(scene, 'spark', 32, 32, (g) => softDot(g, 32, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.8)'], [1, 'rgba(255,255,255,0)']]));
  canvasTex(scene, 'smoke', 96, 96, (g) => softDot(g, 96, [[0, 'rgba(255,255,255,0.7)'], [0.6, 'rgba(255,255,255,0.25)'], [1, 'rgba(255,255,255,0)']]));
  canvasTex(scene, 'glow', 256, 256, (g) => softDot(g, 256, [[0, 'rgba(255,255,255,0.9)'], [0.4, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]));
  canvasTex(scene, 'ring', 256, 256, (g) => {
    g.strokeStyle = '#FFFFFF';
    g.lineWidth = 14;
    g.beginPath();
    g.arc(128, 128, 112, 0, TAU);
    g.stroke();
  });
  canvasTex(scene, 'shadow', 320, 70, (g) => {
    const gr = g.createRadialGradient(160, 35, 0, 160, 35, 160);
    gr.addColorStop(0, 'rgba(0,0,0,0.6)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.save();
    g.scale(1, 70 / 320);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(160, 160, 160, 0, TAU);
    g.fill();
    g.restore();
  });
  canvasTex(scene, 'vignette', 480, 270, (g) => {
    const gr = g.createRadialGradient(240, 135, 60, 240, 135, 280);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 480, 270);
  });
  // 火の玉が落ちてくる場所の 光の柱（下ほど こい）
  canvasTex(scene, 'beam', 96, 512, (g) => {
    for (let x = 0; x < 96; x++) {
      const k = Math.exp(-Math.pow((x - 48) / 22, 2));
      const gr = g.createLinearGradient(0, 0, 0, 512);
      gr.addColorStop(0, `rgba(255,255,255,${0.15 * k})`);
      gr.addColorStop(1, `rgba(255,255,255,${0.9 * k})`);
      g.fillStyle = gr;
      g.fillRect(x, 0, 1, 512);
    }
  });
  // 地面の ねらいの輪
  canvasTex(scene, 'target', 220, 70, (g) => {
    g.save();
    g.translate(110, 35);
    g.scale(1, 0.3);
    g.strokeStyle = '#FFFFFF';
    g.lineWidth = 10;
    g.setLineDash([22, 14]);
    g.beginPath();
    g.arc(0, 0, 100, 0, TAU);
    g.stroke();
    g.restore();
  });
  canvasTex(scene, 'rain', 8, 90, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 90);
    gr.addColorStop(0, 'rgba(255,200,180,0)');
    gr.addColorStop(1, 'rgba(255,220,200,0.9)');
    g.fillStyle = gr;
    g.fillRect(2, 0, 4, 90);
  });
}
