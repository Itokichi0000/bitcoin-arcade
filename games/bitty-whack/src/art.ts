// 絵：もぐら（ふつう・きんいろ・ボス、表情つき）・穴・ピコハン・背景は Blender で作ってプリレンダーした WebP（生成は ../art/build.py）。
// 粒（星・コイン・土けむり など）の小物だけ ここで Canvas 2D で描く。
import type Phaser from 'phaser';
import bgUrl from './assets/bg.webp';
import holeBackUrl from './assets/hole_back.webp';
import holeLipUrl from './assets/hole_lip.webp';
import hammer0Url from './assets/hammer0.webp';
import hammer1Url from './assets/hammer1.webp';
import moleUrl from './assets/mole.webp';
import molePuffUrl from './assets/mole_puff.webp';
import moleHitUrl from './assets/mole_hit.webp';
import moleFleeUrl from './assets/mole_flee.webp';
import goldUrl from './assets/gold.webp';
import goldPuffUrl from './assets/gold_puff.webp';
import goldHitUrl from './assets/gold_hit.webp';
import goldFleeUrl from './assets/gold_flee.webp';
import bossUrl from './assets/boss.webp';
import bossHitUrl from './assets/boss_hit.webp';
import bossKoUrl from './assets/boss_ko.webp';
// 味方の bittyくん（共通の3D素材。packages/ui/assets/bitty3d、512×512・足もとは下から8%）
import bittyIdleUrl from '../../../packages/ui/assets/bitty3d/front-idle.webp';
import bittyHurtUrl from '../../../packages/ui/assets/bitty3d/front-hurt.webp';
import bittyHappyUrl from '../../../packages/ui/assets/bitty3d/front-happy.webp';

/** プリレンダーの絵は ゲームの大きさの2倍で描いてある（大きく出しても ぼやけない）。表示は この倍率をかける */
export const TEX = 0.5;
// 以下の大きさは ゲーム画面の px（＝テクスチャの px × TEX）
export const MOLE_W = 260;
export const MOLE_H = 300;
export const HOLE_W = 400;
export const HOLE_H = 240;
export const HOLE_CY = 120; // 穴のテクスチャの中の、穴の中心の y
export const HOLE_RX = 150; // 穴の内がわの半径
export const HOLE_RY = 44;
/** bittyくんの表示倍率（512px の絵 → 前の bitty-256 と同じくらいの大きさ）と、穴から出たとき見えている割合（足は穴の中） */
export const BITTY_TEX = 0.56;
export const BITTY_SHOW = 0.82;
export const HAMMER_W = 250;
export const HAMMER_H = 270;
export const HAMMER_GRIP_Y = 258; // 持つところ（テクスチャの y）
export const HAMMER_HEAD_Y = 66; // 頭の中心（テクスチャの y）

const ART: Record<string, string> = {
  bg: bgUrl,
  hole_back: holeBackUrl,
  hole_lip: holeLipUrl,
  hammer0: hammer0Url,
  hammer1: hammer1Url,
  mole: moleUrl,
  mole_puff: molePuffUrl,
  mole_hit: moleHitUrl,
  mole_flee: moleFleeUrl,
  gold: goldUrl,
  gold_puff: goldPuffUrl,
  gold_hit: goldHitUrl,
  gold_flee: goldFleeUrl,
  boss: bossUrl,
  boss_hit: bossHitUrl,
  boss_ko: bossKoUrl,
  bitty: bittyIdleUrl,
  bitty_hurt: bittyHurtUrl,
  bitty_happy: bittyHappyUrl,
};

/** Phaser の preload() で呼ぶ */
export function preloadArt(scene: Phaser.Scene) {
  for (const [key, url] of Object.entries(ART)) if (!scene.textures.exists(key)) scene.load.image(key, url);
}

type Ctx = CanvasRenderingContext2D;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const t = scene.textures.createCanvas(key, w, h);
  if (!t) return;
  draw(t.getContext());
  t.refresh();
}

function ellipse(c: Ctx, x: number, y: number, rx: number, ry: number) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

// ---------------- 小物 ----------------

function star(c: Ctx, x: number, y: number, R: number, r: number, fill: string, line?: string) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r : R;
    c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (line) {
    c.lineWidth = 5;
    c.strokeStyle = line;
    c.stroke();
  }
}


export function makeTextures(scene: Phaser.Scene) {

  canvasTex(scene, 'star', 64, 64, (c) => star(c, 32, 32, 28, 12, '#FFE27A', '#B86A00'));
  canvasTex(scene, 'coin', 60, 60, (c) => {
    ellipse(c, 30, 30, 26, 26);
    const g = c.createRadialGradient(22, 20, 2, 30, 30, 28);
    g.addColorStop(0, '#FFE0A0');
    g.addColorStop(0.5, '#F7931A');
    g.addColorStop(1, '#B85E00');
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = '#7A3E00';
    c.stroke();
    c.fillStyle = '#FFFFFF';
    c.font = '900 32px "M PLUS Rounded 1c", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('₿', 30, 32);
  });
  canvasTex(scene, 'dust', 64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(220,180,130,0.95)');
    g.addColorStop(1, 'rgba(160,110,60,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  });
  canvasTex(scene, 'spark', 32, 32, (c) => {
    const g = c.createRadialGradient(16, 16, 1, 16, 16, 15);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.6)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  });
  canvasTex(scene, 'ring', 160, 160, (c) => {
    ellipse(c, 80, 80, 70, 70);
    c.lineWidth = 10;
    c.strokeStyle = '#FFFFFF';
    c.stroke();
  });
  canvasTex(scene, 'glow', 256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 4, 128, 128, 126);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
  canvasTex(scene, 'heart', 64, 60, (c) => {
    c.beginPath();
    c.moveTo(32, 54);
    c.bezierCurveTo(2, 34, 4, 6, 20, 6);
    c.bezierCurveTo(28, 6, 32, 14, 32, 18);
    c.bezierCurveTo(32, 14, 36, 6, 44, 6);
    c.bezierCurveTo(60, 6, 62, 34, 32, 54);
    c.fillStyle = '#FF5A8A';
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = '#7A0A30';
    c.stroke();
  });
  canvasTex(scene, 'vignette', 480, 270, (c) => {
    const g = c.createRadialGradient(240, 135, 80, 240, 135, 280);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,1)');
    c.fillStyle = g;
    c.fillRect(0, 0, 480, 270);
  });
  canvasTex(scene, 'shadow', 200, 60, (c) => {
    const g = c.createRadialGradient(100, 30, 2, 100, 30, 98);
    g.addColorStop(0, 'rgba(0,0,0,0.5)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.save();
    c.scale(1, 0.3);
    c.fillStyle = g;
    c.fillRect(0, 0, 200, 200);
    c.restore();
  });
}
