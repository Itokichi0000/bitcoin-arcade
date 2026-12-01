// 画面の寸法・スタジオの絵の「どこに何があるか」と、コードで描く小さな絵（パーティクル・スポットライトの光など）。
// スタジオ（背景）・光った床パネル・立体の ○× は Blender でプリレンダー（art/build.py → src/assets/*.webp、読み込みは assets.ts）
import type Phaser from 'phaser';

type Ctx2D = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
export const W = 1920;
export const H = 1080;
const INK = '#1A0B2E';

// art/build.py が書き出す layout.json の数字（背景を描き直したら ここも直す）
export const LAYOUT = {
  monitor: { x0: 441, y0: 179, x1: 1452, y1: 522 }, // モニターの画面（ここに もんだいを出す）
  footY: 876, // bitty くんの足もと
  center: 960,
  band: 76, // まんなかの帯の半分の幅（足もとの高さで）
  oMid: 597, // ○ パネルの まんなか（足もとの高さで）
  xMid: 1323,
  panelEdge: 638, // まんなかから パネルの外のはしまで
  panels: {
    o: { x: 170, y: 772, w: 729, h: 228 }, // 光ったパネルの絵（panel_o.webp）を置く場所
    x: { x: 1021, y: 772, w: 729, h: 228 },
  },
  lamps: [192, 500, 806, 1112, 1418, 1724], // 天井のスポットライト（x）
};

export const O_COLOR = 0xff3b5c;
export const X_COLOR = 0x2f86ff;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: Ctx2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const tex = scene.textures.createCanvas(key, w, h)!;
  draw(tex.getContext());
  tex.refresh();
}

function rr(g: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawSoft(g: Ctx2D, size: number, inner: string, outer: string) {
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
}

function drawStar(g: Ctx2D, r: number, fill: string) {
  g.translate(r, r);
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 ? r * 0.45 : r * 0.95;
    g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = INK;
  g.stroke();
}

export function makeTextures(scene: Phaser.Scene) {
  canvasTex(scene, 'mb_glow', 128, 128, (g) => drawSoft(g, 128, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'mb_dot', 24, 24, (g) => drawSoft(g, 24, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'mb_star', 48, 48, (g) => drawStar(g, 24, '#FFE14D'));
  canvasTex(scene, 'mb_chip', 20, 12, (g) => {
    g.fillStyle = '#FFFFFF';
    rr(g, 0, 0, 20, 12, 4);
    g.fill();
  });
  canvasTex(scene, 'mb_shadow', 200, 50, (g) => {
    const s = g.createRadialGradient(100, 25, 4, 100, 25, 100);
    s.addColorStop(0, 'rgba(0,0,10,0.6)');
    s.addColorStop(1, 'rgba(0,0,10,0)');
    g.fillStyle = s;
    g.save();
    g.scale(1, 0.25);
    g.beginPath();
    g.arc(100, 100, 100, 0, TAU);
    g.restore();
    g.fillRect(0, 0, 200, 50);
  });
  // スポットライトの光の すじ（上が細く明るい、下が広く うすい）。origin (0.5, 0) で使う
  canvasTex(scene, 'mb_beam', 256, 512, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(118, 0);
    g.lineTo(138, 0);
    g.lineTo(256, 512);
    g.lineTo(0, 512);
    g.closePath();
    g.fill();
    // ふちを ぼかす
    const side = g.createLinearGradient(0, 0, 256, 0);
    side.addColorStop(0, 'rgba(0,0,0,1)');
    side.addColorStop(0.3, 'rgba(0,0,0,0)');
    side.addColorStop(0.7, 'rgba(0,0,0,0)');
    side.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = side;
    g.fillRect(0, 0, 256, 512);
  });
  // 床のスポット（だ円）
  canvasTex(scene, 'mb_pool', 256, 96, (g) => {
    const s = g.createRadialGradient(128, 48, 4, 128, 48, 128);
    s.addColorStop(0, 'rgba(255,255,255,0.9)');
    s.addColorStop(1, 'rgba(255,255,255,0)');
    g.save();
    g.scale(1, 96 / 256);
    g.fillStyle = s;
    g.fillRect(0, 0, 256, 256);
    g.restore();
  });
  canvasTex(scene, 'mb_vignette', 480, 270, (g) => {
    const v = g.createRadialGradient(240, 135, 60, 240, 135, 290);
    v.addColorStop(0, 'rgba(255,255,255,0)');
    v.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = v;
    g.fillRect(0, 0, 480, 270);
  });
  // 光の輪（正解のパネルから ひろがる）
  canvasTex(scene, 'mb_ring', 256, 256, (g) => {
    g.strokeStyle = 'rgba(255,255,255,1)';
    g.lineWidth = 14;
    g.shadowColor = 'rgba(255,255,255,1)';
    g.shadowBlur = 18;
    g.beginPath();
    g.arc(128, 128, 100, 0, TAU);
    g.stroke();
  });
}
