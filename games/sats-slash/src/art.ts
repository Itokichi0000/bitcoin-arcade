// 絵はすべてオリジナル。
// - Blender でプリレンダーした絵（art/build.py → src/assets/*.webp）：
//   - コイン：縦軸のまわりに1回転する32コマ（金属のつや・ふちのギザギザ・盛り上がった刻印）。コマ0 が表、16 が裏
//   - 割れたコイン：半分ずつ。切り口が中から光る
//   - インフレ爆弾：トゲの機雷。赤くひび割れて光る
//   - 背景の小物：自販機・ビットコインATM・室外機
// - コードで描く絵（Canvas 2D → Phaser のテクスチャ）：背景の夜の電気街、ネオン看板、光の粒、手、ハート
import type Phaser from 'phaser';
import { COIN_R, GOLD_R } from './config';
import coinUrl from './assets/coin.webp';
import goldUrl from './assets/gold.webp';
import coinLUrl from './assets/coin_l.webp';
import coinRUrl from './assets/coin_r.webp';
import goldLUrl from './assets/gold_l.webp';
import goldRUrl from './assets/gold_r.webp';
import bombUrl from './assets/bomb.webp';
import bombMeta from './assets/bomb.json';
import vendingUrl from './assets/props_vending.webp';
import atmUrl from './assets/props_atm.webp';
import acUrl from './assets/props_ac.webp';

/** コインの回転のコマ数（art/build.py の FRAMES と同じ） */
export const COIN_FRAMES = 32;

/** Blender の絵を読みこむ（scene.preload() から呼ぶ）。大きさはゲーム画面のピクセルと 1:1 */
export function preloadArt(scene: Phaser.Scene) {
  const coinSize = (COIN_R + 6) * 2;
  const goldSize = (GOLD_R + 6) * 2;
  scene.load.spritesheet('coin', coinUrl, { frameWidth: coinSize, frameHeight: coinSize });
  scene.load.spritesheet('gold', goldUrl, { frameWidth: goldSize, frameHeight: goldSize });
  scene.load.image('coin_l', coinLUrl);
  scene.load.image('coin_r', coinRUrl);
  scene.load.image('gold_l', goldLUrl);
  scene.load.image('gold_r', goldRUrl);
  scene.load.image('bomb', bombUrl);
  scene.load.image('props_vending', vendingUrl);
  scene.load.image('props_atm', atmUrl);
  scene.load.image('props_ac', acUrl);
}

/** コインの向き（flip：ラジアン）→ 回転のコマ */
export function coinFrame(flip: number) {
  const t = (((flip / (Math.PI * 2)) % 1) + 1) % 1;
  return Math.round(t * COIN_FRAMES) % COIN_FRAMES;
}

type Ctx2D = CanvasRenderingContext2D;
const ROUND = '"M PLUS Rounded 1c", sans-serif';
const TAU = Math.PI * 2;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: Ctx2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const tex = scene.textures.createCanvas(key, w, h)!;
  const g = tex.getContext();
  draw(g);
  tex.refresh();
}

// 同じ絵が毎回出るように、決まった乱数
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

// ======================= 小さな記号 =======================

// sats の記号（縦棒に横線3本）
function satsMark(g: Ctx2D, cx: number, cy: number, s: number) {
  g.lineCap = 'round';
  g.lineWidth = s * 0.13;
  g.beginPath();
  g.moveTo(cx, cy - s * 0.62);
  g.lineTo(cx, cy + s * 0.62);
  g.stroke();
  g.lineWidth = s * 0.15;
  for (const dy of [-0.3, 0, 0.3]) {
    g.beginPath();
    g.moveTo(cx - s * 0.42, cy + dy * s);
    g.lineTo(cx + s * 0.42, cy + dy * s);
    g.stroke();
  }
}


function star(g: Ctx2D, x: number, y: number, s: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, y - s);
  g.quadraticCurveTo(x, y, x + s, y);
  g.quadraticCurveTo(x, y, x, y + s);
  g.quadraticCurveTo(x, y, x - s, y);
  g.quadraticCurveTo(x, y, x, y - s);
  g.fill();
}

// ======================= インフレ爆弾（Blender の絵の中心と導火線の先） =======================

export const BOMB_TEX = { w: bombMeta.w, h: bombMeta.h, cx: bombMeta.cx, cy: bombMeta.cy, fuseX: bombMeta.fuseX, fuseY: bombMeta.fuseY };

// ======================= 背景：夜の電気街 =======================

export const SIGNS: { key: string; x: number; y: number; color: number }[] = [];

function neonText(g: Ctx2D, text: string, x: number, y: number, size: number, color: string, vertical = false) {
  g.font = `900 ${size}px ${ROUND}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const chars = vertical ? [...text] : [text];
  const draw = () =>
    chars.forEach((ch, i) => g.fillText(ch, x, vertical ? y + i * size * 1.05 : y));
  g.shadowColor = color;
  g.shadowBlur = size * 0.6;
  g.fillStyle = color;
  draw();
  g.shadowBlur = size * 0.25;
  draw();
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.globalAlpha = 0.7;
  draw();
  g.globalAlpha = 1;
}

function building(g: Ctx2D, R: () => number, x: number, w: number, top: number, base: number, color: string, winA: number, winColors: string[]) {
  const gr = g.createLinearGradient(0, top, 0, base);
  gr.addColorStop(0, color);
  gr.addColorStop(1, '#05030C');
  g.fillStyle = gr;
  g.fillRect(x, top, w, base - top);
  // 窓
  const cw = 10 + Math.floor(R() * 6);
  const ch = 12 + Math.floor(R() * 6);
  for (let wy = top + 14; wy < base - 20; wy += ch + 8) {
    for (let wx = x + 8; wx < x + w - cw - 4; wx += cw + 7) {
      if (R() > winA) continue;
      g.fillStyle = winColors[Math.floor(R() * winColors.length)];
      g.globalAlpha = 0.25 + R() * 0.55;
      g.fillRect(wx, wy, cw, ch);
    }
  }
  g.globalAlpha = 1;
  // 屋上のアンテナと赤いランプ
  if (R() < 0.4) {
    const ax = x + w * (0.3 + R() * 0.4);
    g.strokeStyle = color;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(ax, top);
    g.lineTo(ax, top - 30 - R() * 40);
    g.stroke();
  }
}

function drawSky(g: Ctx2D, W: number, H: number) {
  const R = rng(21);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#03031A');
  sky.addColorStop(0.42, '#120A38');
  sky.addColorStop(0.66, '#34104F');
  sky.addColorStop(0.76, '#5C1A62');
  sky.addColorStop(0.84, '#1A0A2A');
  sky.addColorStop(1, '#07040E');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // 地平線のかがやき
  const glow = g.createRadialGradient(W / 2, 800, 40, W / 2, 800, 900);
  glow.addColorStop(0, 'rgba(255,110,170,0.35)');
  glow.addColorStop(0.5, 'rgba(120,60,200,0.12)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  // 星
  for (let i = 0; i < 140; i++) {
    const x = R() * W;
    const y = R() * H * 0.5;
    g.fillStyle = `rgba(255,255,255,${0.15 + R() * 0.6})`;
    const s = R() < 0.1 ? 2.4 : 1.3;
    g.fillRect(x, y, s, s);
  }
  // 月（大きな ₿ のかたちのネオン飛行船…ではなく、ぼんやりした月）
  const mx = 1460;
  const my = 190;
  const moon = g.createRadialGradient(mx, my, 10, mx, my, 160);
  moon.addColorStop(0, 'rgba(255,230,200,0.9)');
  moon.addColorStop(0.28, 'rgba(255,200,170,0.5)');
  moon.addColorStop(0.3, 'rgba(255,170,190,0.18)');
  moon.addColorStop(1, 'rgba(255,120,200,0)');
  g.fillStyle = moon;
  g.beginPath();
  g.arc(mx, my, 160, 0, TAU);
  g.fill();

  // 遠くのビル（2列）
  const far = ['#FFCF7A', '#7FE0FF', '#FF9BD2'];
  let x = -20;
  while (x < W) {
    const w = 50 + R() * 110;
    building(g, R, x, w, 620 - R() * 190, 860, '#22163F', 0.22, far);
    x += w + R() * 10;
  }
  x = -40;
  while (x < W) {
    const w = 80 + R() * 150;
    const side = x < 420 || x > W - 520;
    building(g, R, x, w, (side ? 470 : 650) - R() * 170, 900, '#140C28', 0.3, far);
    // 看板
    if (R() < 0.35) {
      const bw = w * 0.7;
      const bh = 34 + R() * 26;
      const by = 680 + R() * 120;
      const cols = ['#00E5FF', '#FF3FA4', '#FFB020', '#7CFF6B'];
      const c = cols[Math.floor(R() * cols.length)];
      g.shadowColor = c;
      g.shadowBlur = 18;
      g.fillStyle = c;
      g.globalAlpha = 0.55;
      g.fillRect(x + (w - bw) / 2, by, bw, bh);
      g.globalAlpha = 1;
      g.shadowBlur = 0;
      g.fillStyle = 'rgba(10,5,20,0.55)';
      g.fillRect(x + (w - bw) / 2 + 4, by + 4, bw - 8, bh - 8);
    }
    x += w + 6 + R() * 14;
  }

  // 高架（電車の線路）
  const ry = 842;
  g.fillStyle = '#0A0614';
  for (let px = 60; px < W; px += 240) g.fillRect(px, ry + 40, 34, 200);
  const rail = g.createLinearGradient(0, ry, 0, ry + 46);
  rail.addColorStop(0, '#2C2240');
  rail.addColorStop(1, '#0C0818');
  g.fillStyle = rail;
  g.fillRect(0, ry, W, 46);
  g.fillStyle = 'rgba(255,190,120,0.5)';
  for (let px = 20; px < W; px += 60) g.fillRect(px, ry + 34, 18, 4);
  g.fillStyle = '#3E3058';
  g.fillRect(0, ry - 4, W, 5);

  // 路面（ぬれて光を映す）
  const road = g.createLinearGradient(0, 930, 0, H);
  road.addColorStop(0, '#120A20');
  road.addColorStop(1, '#030208');
  g.fillStyle = road;
  g.fillRect(0, 930, W, H - 930);
  const refl = ['rgba(0,229,255,0.16)', 'rgba(255,63,164,0.16)', 'rgba(255,176,32,0.14)'];
  for (let i = 0; i < 22; i++) {
    const rx = R() * W;
    const rw = 10 + R() * 40;
    const gr = g.createLinearGradient(0, 935, 0, H);
    const c = refl[i % 3];
    gr.addColorStop(0, c);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(rx, 935, rw, H - 935);
  }
  // 横断歩道
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < 12; i++) g.fillRect(560 + i * 70, 1000, 40, 80);
  // 霧
  const fog = g.createLinearGradient(0, 760, 0, 960);
  fog.addColorStop(0, 'rgba(120,60,160,0)');
  fog.addColorStop(0.6, 'rgba(140,70,170,0.22)');
  fog.addColorStop(1, 'rgba(60,30,90,0)');
  g.fillStyle = fog;
  g.fillRect(0, 760, W, 200);
  // 真ん中を少し暗く（コインが見やすいように）
  const vig = g.createRadialGradient(W / 2, H * 0.45, 100, W / 2, H * 0.45, 760);
  vig.addColorStop(0, 'rgba(4,2,16,0.35)');
  vig.addColorStop(1, 'rgba(4,2,16,0)');
  g.fillStyle = vig;
  g.fillRect(0, 0, W, H);
}

// 手前の左右のビル（看板は別のテクスチャにして点滅させる）
function drawNear(g: Ctx2D, W: number, H: number) {
  const R = rng(99);
  const wc = ['#FFCF7A', '#9FE8FF'];
  // 左
  building(g, R, -10, 200, 60, H, '#0E0820', 0.35, wc);
  building(g, R, 180, 110, 300, H, '#0A0618', 0.3, wc);
  // 右
  building(g, R, W - 190, 200, 40, H, '#0E0820', 0.35, wc);
  building(g, R, W - 300, 120, 340, H, '#0A0618', 0.3, wc);
  // 看板の取りつけ金具
  g.fillStyle = '#05030A';
  for (const s of SIGNS) g.fillRect(s.x - 6, s.y - 20, 12, 40);
  // 室外機・電線
  g.strokeStyle = 'rgba(0,0,0,0.85)';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 360);
  g.quadraticCurveTo(W / 2, 470, W, 330);
  g.stroke();
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, 390);
  g.quadraticCurveTo(W / 2, 520, W, 372);
  g.stroke();
}

function signTex(scene: Phaser.Scene, key: string, text: string, color: string, size: number, vertical: boolean) {
  const n = [...text].length;
  const w = vertical ? size * 1.9 : size * (n * 1.05 + 1.2);
  const h = vertical ? size * (n * 1.05 + 1.0) : size * 2;
  canvasTex(scene, key, Math.ceil(w), Math.ceil(h), (g) => {
    // 枠
    g.fillStyle = 'rgba(8,4,18,0.88)';
    const pad = size * 0.18;
    g.fillRect(pad, pad, w - pad * 2, h - pad * 2);
    g.shadowColor = color;
    g.shadowBlur = size * 0.4;
    g.strokeStyle = color;
    g.lineWidth = size * 0.07;
    g.strokeRect(pad, pad, w - pad * 2, h - pad * 2);
    g.shadowBlur = 0;
    if (vertical) neonText(g, text, w / 2, size * 1.0, size, color, true);
    else neonText(g, text, w / 2, h / 2 + size * 0.04, size, color);
  });
}

// ======================= まとめて作る =======================

export function makeTextures(scene: Phaser.Scene) {
  const W = 1920;
  const H = 1080;
  // ₿コインの後光
  canvasTex(scene, 'halo', 320, 320, (g) => {
    const gr = g.createRadialGradient(160, 160, 40, 160, 160, 160);
    gr.addColorStop(0, 'rgba(255,240,150,0.9)');
    gr.addColorStop(0.45, 'rgba(255,200,60,0.35)');
    gr.addColorStop(1, 'rgba(255,160,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 320, 320);
    g.strokeStyle = 'rgba(255,250,200,0.5)';
    g.lineWidth = 4;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      g.beginPath();
      g.moveTo(160 + Math.cos(a) * 100, 160 + Math.sin(a) * 100);
      g.lineTo(160 + Math.cos(a) * 155, 160 + Math.sin(a) * 155);
      g.stroke();
    }
  });

  // ---- 爆弾の赤い気配 ----
  canvasTex(scene, 'aura', 256, 256, (g) => {
    const gr = g.createRadialGradient(128, 128, 30, 128, 128, 128);
    gr.addColorStop(0, 'rgba(255,30,60,0.75)');
    gr.addColorStop(0.5, 'rgba(160,0,40,0.35)');
    gr.addColorStop(1, 'rgba(40,0,20,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
  });

  // ---- 粒・光 ----
  canvasTex(scene, 'spark', 32, 32, (g) => {
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.35, 'rgba(255,255,255,0.7)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 32, 32);
  });
  canvasTex(scene, 'chip', 44, 44, (g) => {
    // 小さな sats マークの粒
    g.shadowColor = '#FFB020';
    g.shadowBlur = 8;
    g.strokeStyle = '#FFFFFF';
    satsMark(g, 22, 22, 26);
  });
  canvasTex(scene, 'shard', 28, 22, (g) => {
    const gr = g.createLinearGradient(0, 0, 28, 22);
    gr.addColorStop(0, '#FFE2A0');
    gr.addColorStop(1, '#C46F00');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(2, 4);
    g.lineTo(26, 2);
    g.lineTo(14, 20);
    g.closePath();
    g.fill();
  });
  canvasTex(scene, 'smoke', 96, 96, (g) => {
    const gr = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    gr.addColorStop(0, 'rgba(70,40,80,0.9)');
    gr.addColorStop(0.6, 'rgba(40,20,50,0.5)');
    gr.addColorStop(1, 'rgba(20,10,30,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 96, 96);
  });
  canvasTex(scene, 'ring', 256, 256, (g) => {
    g.shadowColor = '#FFFFFF';
    g.shadowBlur = 20;
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = 10;
    g.beginPath();
    g.arc(128, 128, 110, 0, TAU);
    g.stroke();
  });
  canvasTex(scene, 'flare', 256, 256, (g) => {
    const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.15, 'rgba(255,240,200,0.6)');
    gr.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    star(g, 128, 128, 126, 'rgba(255,255,255,0.8)');
  });
  canvasTex(scene, 'slashline', 512, 32, (g) => {
    const gr = g.createLinearGradient(0, 0, 512, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, 'rgba(255,255,255,1)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, 16);
    g.lineTo(256, 4);
    g.lineTo(512, 16);
    g.lineTo(256, 28);
    g.closePath();
    g.fill();
  });
  canvasTex(scene, 'bokeh', 64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.8)');
    gr.addColorStop(0.7, 'rgba(255,255,255,0.25)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  });
  // 手（操作説明・カーソル）
  canvasTex(scene, 'hand', 200, 220, (g) => drawHand(g));

  // ---- 背景 ----
  SIGNS.length = 0;
  const signs: [string, string, string, number, boolean, number, number][] = [
    // key, 文字, 色, 大きさ, 縦, x, y
    ['sign_a', 'でんのう', '#00E5FF', 56, true, 96, 230],
    ['sign_b', 'サトシ', '#FF3FA4', 50, true, 244, 470],
    ['sign_c', 'ノード', '#FFB020', 54, true, W - 92, 210],
    ['sign_d', '₿', '#FFB020', 90, false, W - 240, 520],
    ['sign_e', 'SATS', '#7CFF6B', 44, false, 150, 780],
    ['sign_f', 'ゲーム', '#FF3FA4', 42, false, W - 360, 300],
  ];
  for (const [key, text, color, size, vert, x, y] of signs) {
    signTex(scene, key, text, color, size, vert);
    SIGNS.push({ key, x, y, color: parseInt(color.slice(1), 16) });
  }
  canvasTex(scene, 'bg_sky', W, H, (g) => drawSky(g, W, H));
  canvasTex(scene, 'bg_near', W, H, (g) => drawNear(g, W, H));
  // 電車（高架を走る）
  canvasTex(scene, 'train', 1400, 60, (g) => {
    for (let car = 0; car < 5; car++) {
      const x = car * 280;
      const gr = g.createLinearGradient(0, 0, 0, 60);
      gr.addColorStop(0, '#3A3050');
      gr.addColorStop(1, '#14101E');
      g.fillStyle = gr;
      g.fillRect(x + 4, 6, 272, 50);
      g.fillStyle = '#FFE8B0';
      for (let wx = x + 20; wx < x + 260; wx += 34) {
        g.globalAlpha = 0.6 + ((wx * 7) % 4) / 10;
        g.fillRect(wx, 16, 22, 16);
      }
      g.globalAlpha = 1;
      g.fillStyle = '#F7931A';
      g.fillRect(x + 4, 38, 272, 5);
    }
  });
  // 下からの光（ラッシュ中）
  canvasTex(scene, 'glow_bottom', 64, 512, (g) => {
    const gr = g.createLinearGradient(0, 512, 0, 0);
    gr.addColorStop(0, 'rgba(255,120,20,0.85)');
    gr.addColorStop(0.4, 'rgba(255,60,140,0.35)');
    gr.addColorStop(1, 'rgba(255,60,140,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 512);
  });
  // 画面のふち（赤くなる演出用）
  canvasTex(scene, 'vignette', 480, 270, (g) => {
    const gr = g.createRadialGradient(240, 135, 90, 240, 135, 280);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 480, 270);
  });

  // ---- ハート ----
  canvasTex(scene, 'heart', 80, 72, (g) => heart(g, '#FF4D5E'));
  canvasTex(scene, 'heart_empty', 80, 72, (g) => heart(g, 'rgba(255,255,255,0.16)'));
}

function drawHand(g: Ctx2D) {
  // 丸っこい手のひら（白い手袋ふう）
  g.save();
  g.translate(100, 120);
  g.shadowColor = 'rgba(0,229,255,0.9)';
  g.shadowBlur = 18;
  g.fillStyle = '#FFFFFF';
  const finger = (x: number, y: number, w: number, h: number, a: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.beginPath();
    g.roundRect(-w / 2, -h, w, h, w / 2);
    g.fill();
    g.restore();
  };
  finger(-42, -10, 30, 78, -0.18);
  finger(-14, -22, 32, 96, -0.05);
  finger(18, -20, 32, 92, 0.06);
  finger(46, -6, 28, 74, 0.2);
  finger(-60, 40, 30, 66, -1.0);
  g.beginPath();
  g.roundRect(-62, -26, 128, 120, 46);
  g.fill();
  g.shadowBlur = 0;
  g.strokeStyle = 'rgba(11,21,48,0.35)';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(-30, 50);
  g.quadraticCurveTo(0, 66, 34, 46);
  g.stroke();
  g.restore();
}

function heart(g: Ctx2D, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(40, 68);
  g.bezierCurveTo(4, 44, 0, 18, 18, 8);
  g.bezierCurveTo(30, 2, 38, 10, 40, 18);
  g.bezierCurveTo(42, 10, 50, 2, 62, 8);
  g.bezierCurveTo(80, 18, 76, 44, 40, 68);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.beginPath();
  g.ellipse(24, 22, 8, 5, -0.7, 0, Math.PI * 2);
  g.fill();
}
