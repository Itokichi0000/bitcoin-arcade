// 画面の寸法と、コードで描く小さな絵（パーティクル・影など）。
// 背景・インフレおに・ちょうちん・旗は Blender でプリレンダー（art/build.py → src/assets/*.webp、読み込みは assets.ts）
// - インフレおに：ふうせんのように ふくらんだ むらさきの おに。つのに ねふだ（%）、おなかに 上むき矢印、せなかに むすび目
//   back（数えている）／turn（ふりむき途中）／front（見ている）／peek（ちらっと）／angry（みーつけた）／dizzy（タッチされた）
import type Phaser from 'phaser';

type Ctx2D = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
export const W = 1920;
export const H = 1080;
export const GROUND_Y = 872; // 足の位置
export const START_X = 250;
export const GOAL_X = 1250; // bittyくんの ゴール（おにの すぐまえ）
export const ONI_X = 1590;
export const ONI_W = 520;
export const ONI_H = 600;
const INK = '#1A0B2E';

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

// ======================= 小物（パーティクル・影など） =======================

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
  canvasTex(scene, 'bf_glow', 128, 128, (g) => drawSoft(g, 128, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'bf_dot', 24, 24, (g) => drawSoft(g, 24, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'bf_star', 48, 48, (g) => drawStar(g, 24, '#FFE14D'));
  canvasTex(scene, 'bf_puff', 64, 64, (g) => drawSoft(g, 64, 'rgba(255,240,220,0.95)', 'rgba(255,240,220,0)'));
  canvasTex(scene, 'bf_shadow', 200, 50, (g) => {
    const s = g.createRadialGradient(100, 25, 4, 100, 25, 100);
    s.addColorStop(0, 'rgba(20,10,30,0.55)');
    s.addColorStop(1, 'rgba(20,10,30,0)');
    g.fillStyle = s;
    g.save();
    g.scale(1, 0.25);
    g.beginPath();
    g.arc(100, 100, 100, 0, TAU);
    g.restore();
    g.fillRect(0, 0, 200, 50);
  });
  canvasTex(scene, 'bf_chip', 20, 12, (g) => {
    g.fillStyle = '#FFFFFF';
    rr(g, 0, 0, 20, 12, 4);
    g.fill();
  });
  canvasTex(scene, 'bf_vignette', 480, 270, (g) => {
    const v = g.createRadialGradient(240, 135, 60, 240, 135, 290);
    v.addColorStop(0, 'rgba(255,255,255,0)');
    v.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = v;
    g.fillRect(0, 0, 480, 270);
  });
}
