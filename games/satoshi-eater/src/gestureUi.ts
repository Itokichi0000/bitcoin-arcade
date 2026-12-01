// 身振りの表示（カメラの小さなプレビュー・骨組み・矢印・ためゲージ・あそびかたの絵）
// カメラ映像は この canvas に描くだけ（保存も送信もしない）
import Phaser from 'phaser';
import type { CameraLandmark } from '@bg/types';
import type { GDir, PointerOut } from './gesture';

const ORANGE = 0xf7931a;
const BONES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [15, 19], [16, 20], [23, 25], [24, 26],
];
const ANG: Record<GDir, number> = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };

// 太い矢印（中心 x,y・長さ size）
export function drawArrow(g: Phaser.GameObjects.Graphics, x: number, y: number, size: number, d: GDir, color: number, alpha = 1) {
  const a = ANG[d];
  const c = Math.cos(a);
  const s = Math.sin(a);
  const P = (u: number, v: number) => new Phaser.Math.Vector2(x + (u * c - v * s) * size, y + (u * s + v * c) * size);
  const pts = [P(0.5, 0), P(0.02, -0.46), P(0.02, -0.2), P(-0.5, -0.2), P(-0.5, 0.2), P(0.02, 0.2), P(0.02, 0.46)];
  g.fillStyle(color, alpha);
  g.fillPoints(pts, true);
}

// 円のためゲージ＋矢印のバッジ
export function drawBadge(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number, d: GDir, progress: number, color: number, active: boolean, t: number) {
  const pulse = active ? 1 + 0.06 * Math.sin(t / 90) : 1;
  const R = r * pulse;
  g.fillStyle(color, 0.16);
  g.fillCircle(x, y, R + 16);
  g.fillStyle(0x0d1338, 0.97);
  g.fillCircle(x, y, R);
  g.lineStyle(6, color, active ? 1 : 0.55);
  g.strokeCircle(x, y, R);
  if (progress > 0) {
    g.lineStyle(16, 0xffffff, 1);
    g.beginPath();
    g.arc(x, y, R + 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress, false);
    g.strokePath();
  }
  drawArrow(g, x, y, R * 1.15, d, active ? 0xffffff : color, active ? 1 : 0.9);
}

// あそびかた用：棒人間が うでで 向きを さしている絵
export function stickFigure(scene: Phaser.Scene, x: number, y: number, s: number, d: GDir | null, color = 0xc9d4ff) {
  const g = scene.add.graphics({ x, y });
  g.setScale(s);
  // からだ
  g.fillStyle(color, 1);
  g.fillCircle(0, -46, 15);
  g.lineStyle(14, color, 1);
  g.lineBetween(0, -26, 0, 14);
  g.lineBetween(-17, -24, 17, -24);
  g.lineStyle(11, color, 1);
  g.lineBetween(-4, 14, -14, 58);
  g.lineBetween(4, 14, 14, 58);
  // さしていない うで
  const restL = d !== 'left';
  const restR = d === 'left';
  g.lineStyle(9, color, 1);
  if (restL) g.lineBetween(-17, -24, -24, 14);
  if (restR) g.lineBetween(17, -24, 24, 14);
  // さしている うで（オレンジ）＋ 先に矢印
  g.lineStyle(11, ORANGE, 1);
  const hand = (hx: number, hy: number) => {
    g.fillStyle(ORANGE, 1);
    g.fillCircle(hx, hy, 8);
  };
  switch (d) {
    case 'up':
      g.lineBetween(17, -24, 24, -92);
      hand(24, -92);
      drawArrow(g, 26, -118, 30, 'up', ORANGE);
      break;
    case 'left':
      g.lineBetween(-17, -24, -76, -30);
      hand(-76, -30);
      drawArrow(g, -104, -30, 30, 'left', ORANGE);
      break;
    case 'right':
      g.lineBetween(17, -24, 76, -30);
      hand(76, -30);
      drawArrow(g, 104, -30, 30, 'right', ORANGE);
      break;
    case 'down':
      // おなかの まえで 手を 下へ（足の下に 矢印）
      g.lineBetween(17, -24, 22, -2);
      g.lineBetween(22, -2, 2, 20);
      hand(2, 20);
      drawArrow(g, 0, 84, 30, 'down', ORANGE);
      break;
    default:
      g.lineStyle(9, color, 1);
      g.lineBetween(17, -24, 24, 14);
  }
  return g;
}

// カメラのプレビュー（鏡像）と骨組みを 1枚の canvas に描いて Phaser の画像にする
export class CamView {
  readonly img: Phaser.GameObjects.Image;
  readonly frame: Phaser.GameObjects.Graphics;
  private tex: Phaser.Textures.CanvasTexture;
  private cw = 320;
  private ch = 180;

  constructor(private scene: Phaser.Scene) {
    if (scene.textures.exists('se-cam')) scene.textures.remove('se-cam');
    this.tex = scene.textures.createCanvas('se-cam', this.cw, this.ch)!;
    this.img = scene.add.image(0, 0, 'se-cam').setVisible(false);
    this.frame = scene.add.graphics().setVisible(false);
  }

  // 置き場所（中心・表示の大きさ・重なり順）
  place(x: number, y: number, w: number, depth: number) {
    const h = (w * this.ch) / this.cw;
    this.img.setPosition(x, y).setDisplaySize(w, h).setDepth(depth).setVisible(true);
    this.frame.clear();
    this.frame.setDepth(depth + 0.1).setVisible(true);
    this.frame.lineStyle(10, 0x0b1530, 1);
    this.frame.strokeRoundedRect(x - w / 2 - 3, y - h / 2 - 3, w + 6, h + 6, 18);
    this.frame.lineStyle(4, 0x5aa0ff, 1);
    this.frame.strokeRoundedRect(x - w / 2 - 6, y - h / 2 - 6, w + 12, h + 12, 20);
  }

  hide() {
    this.img.setVisible(false);
    this.frame.setVisible(false);
  }

  // video：カメラ映像（無ければ暗い背景だけ）。lm：骨組み。g：いまの判定
  render(video: HTMLVideoElement | null, lm: CameraLandmark[] | undefined, g: PointerOut | null) {
    if (!this.img.visible) return;
    const c = this.tex.context;
    const W = this.cw;
    const H = this.ch;
    c.save();
    c.fillStyle = '#0b1530';
    c.fillRect(0, 0, W, H);
    if (video && video.readyState >= 2 && video.videoWidth) {
      // 画面いっぱいに（はみ出すぶんは切る）。鏡像にする
      const vr = video.videoWidth / video.videoHeight;
      const dw = vr > W / H ? H * vr : W;
      const dh = vr > W / H ? H : W / vr;
      c.translate(W, 0);
      c.scale(-1, 1);
      c.drawImage(video, (W - dw) / 2, (H - dh) / 2, dw, dh);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = 'rgba(8,12,40,0.45)';
      c.fillRect(0, 0, W, H);
    }
    if (lm) {
      const X = (i: number) => lm[i].x * W;
      const Y = (i: number) => lm[i].y * H;
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(201,212,255,0.9)';
      c.lineWidth = 5;
      for (const [a, b] of BONES) {
        if (lm[a].visibility < 0.5 || lm[b].visibility < 0.5) continue;
        c.beginPath();
        c.moveTo(X(a), Y(a));
        c.lineTo(X(b), Y(b));
        c.stroke();
      }
      if (lm[0].visibility > 0.5) {
        c.fillStyle = 'rgba(201,212,255,0.9)';
        c.beginPath();
        c.arc(X(0), Y(0), 9, 0, Math.PI * 2);
        c.fill();
      }
    }
    if (g?.seen && g.chest) {
      for (const h of g.hands) {
        if (h.active) {
          c.strokeStyle = '#f7931a';
          c.lineWidth = 7;
          c.beginPath();
          c.moveTo(g.chest.x * W, g.chest.y * H);
          c.lineTo(h.x * W, h.y * H);
          c.stroke();
        }
        c.fillStyle = h.active ? '#ffb648' : '#ffffff';
        c.beginPath();
        c.arc(h.x * W, h.y * H, h.active ? 13 : 9, 0, Math.PI * 2);
        c.fill();
        c.strokeStyle = '#0b1530';
        c.lineWidth = 3;
        c.stroke();
      }
    }
    c.restore();
    this.tex.refresh();
  }

  destroy() {
    this.img.destroy();
    this.frame.destroy();
    if (this.scene.textures.exists('se-cam')) this.scene.textures.remove('se-cam');
  }
}
