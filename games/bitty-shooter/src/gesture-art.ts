// 身振りの説明用の絵（コードで描く。素材ファイルなし）
// - g_hand：ひらいた手
// - g_fig / g_figL / g_figR：人のシルエット（手をさげる／画面の左の手をあげる／右の手をあげる）
import Phaser from 'phaser';

type C2D = CanvasRenderingContext2D;
const OUT = '#1a0f2e';

function tex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: C2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const t = scene.textures.createCanvas(key, w, h);
  if (!t) return;
  const c = t.getContext();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  draw(c);
  t.refresh();
}

function drawHand(c: C2D) {
  // 指（4本）＋おやゆび＋てのひら
  const path = () => {
    c.beginPath();
    const fingers: [number, number, number][] = [
      [34, 40, 46],
      [54, 22, 50],
      [74, 26, 48],
      [92, 44, 40],
    ];
    for (const [x, top, len] of fingers) {
      c.moveTo(x, top + len);
      c.lineTo(x, top);
    }
    c.moveTo(28, 98);
    c.lineTo(10, 74);
  };
  c.strokeStyle = OUT;
  c.lineWidth = 30;
  path();
  c.stroke();
  c.beginPath();
  c.ellipse(62, 102, 38, 36, 0, 0, Math.PI * 2);
  c.fillStyle = OUT;
  c.fill();
  c.strokeStyle = '#FFE3C2';
  c.lineWidth = 18;
  path();
  c.stroke();
  c.beginPath();
  c.ellipse(62, 102, 30, 28, 0, 0, Math.PI * 2);
  c.fillStyle = '#FFE3C2';
  c.fill();
  c.fillStyle = 'rgba(255,255,255,0.5)';
  c.beginPath();
  c.ellipse(52, 92, 12, 8, -0.5, 0, Math.PI * 2);
  c.fill();
}

// 人のシルエット（オレンジの体・やさしい顔）。up: 0=なし 1=画面の左の手 2=右の手
function drawFigure(c: C2D, up: 0 | 1 | 2) {
  const cx = 110;
  const limb = (pts: [number, number][], w: number, col: string) => {
    c.strokeStyle = col;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) c.lineTo(p[0], p[1]);
    c.stroke();
  };
  const armL: [number, number][] = up === 1 ? [[cx - 40, 128], [cx - 62, 78], [cx - 58, 26]] : [[cx - 40, 128], [cx - 62, 178], [cx - 66, 220]];
  const armR: [number, number][] = up === 2 ? [[cx + 40, 128], [cx + 62, 78], [cx + 58, 26]] : [[cx + 40, 128], [cx + 62, 178], [cx + 66, 220]];
  const legL: [number, number][] = [[cx - 20, 230], [cx - 28, 290], [cx - 30, 338]];
  const legR: [number, number][] = [[cx + 20, 230], [cx + 28, 290], [cx + 30, 338]];
  // ふちどり
  for (const l of [armL, armR, legL, legR]) limb(l, 34, OUT);
  c.fillStyle = OUT;
  c.beginPath();
  c.roundRect(cx - 52, 112, 104, 134, 34);
  c.fill();
  c.beginPath();
  c.arc(cx, 72, 46, 0, Math.PI * 2);
  c.fill();
  // からだ
  for (const l of [legL, legR]) limb(l, 22, '#3D4C8A');
  for (const l of [armL, armR]) limb(l, 22, '#F7931A');
  const g = c.createLinearGradient(0, 112, 0, 246);
  g.addColorStop(0, '#FFB648');
  g.addColorStop(1, '#F7931A');
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(cx - 44, 120, 88, 118, 28);
  c.fill();
  // ₿ マーク
  c.fillStyle = '#FFFFFF';
  c.font = 'bold 54px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('₿', cx, 180);
  // あたま
  c.fillStyle = '#FFE3C2';
  c.beginPath();
  c.arc(cx, 72, 38, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = OUT;
  c.beginPath();
  c.arc(cx - 13, 70, 5, 0, Math.PI * 2);
  c.arc(cx + 13, 70, 5, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = OUT;
  c.lineWidth = 4;
  c.beginPath();
  c.arc(cx, 82, 12, 0.2, Math.PI - 0.2);
  c.stroke();
  c.fillStyle = 'rgba(255,120,120,0.55)';
  c.beginPath();
  c.ellipse(cx - 25, 86, 7, 4, 0, 0, Math.PI * 2);
  c.ellipse(cx + 25, 86, 7, 4, 0, 0, Math.PI * 2);
  c.fill();
  // あげた手の先に手のひら
  if (up) {
    const p = up === 1 ? armL[2] : armR[2];
    c.fillStyle = OUT;
    c.beginPath();
    c.arc(p[0], p[1], 18, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#FFE3C2';
    c.beginPath();
    c.arc(p[0], p[1], 12, 0, Math.PI * 2);
    c.fill();
  }
}

export function makeGestureTextures(scene: Phaser.Scene) {
  tex(scene, 'g_hand', 124, 144, drawHand);
  tex(scene, 'g_fig', 220, 350, (c) => drawFigure(c, 0));
  tex(scene, 'g_figL', 220, 350, (c) => drawFigure(c, 1));
  tex(scene, 'g_figR', 220, 350, (c) => drawFigure(c, 2));
}
