// 画面の寸法・コードで描く絵（人の形の穴・bitty の着ぐるみ・パーティクルの小物）
// かべ・スタジオ・紙吹雪は Blender でプリレンダー（art/build.py → src/assets/*.webp、読み込みは assets.ts）
import type Phaser from 'phaser';
import { type LimbKey, type LimbStatus, type Pt, type Skeleton } from './poses';

type Ctx2D = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
export const W = 1920;
export const H = 1080;
export const INK = 0x1a0b2e;

// プレイヤーの いち（かべが とどく場所）。首＝(NECK_X, NECK_Y)、肩幅 = U px
export const U = 120;
export const NECK_X = W / 2;
export const NECK_Y = 480;
// かべの絵（1600×1000）は 首が まんなか。z=1 で そのままの大きさ
export const WALL_W = 1600;
export const WALL_H = 1000;
// 奥行き：かべは スタジオの奥の ゲート（消失点）から出てくる
export const VP_X = W / 2;
export const VP_Y = 560; // 床の消失点の高さ。かべの下のはしは z=5 で stage.webp のゲートの床（y≈644）に来る

// 穴・体の太さ（u）
export const HOLE = { arm: 0.66, leg: 0.74, torsoW: 1.2, head: 0.7, pad: 0 };
export const BODYW = { arm: 0.36, leg: 0.42, torsoW: 0.84, head: 0.5 };

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (g: Ctx2D) => void, deferUpload?: (upload: () => void) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const tex = scene.textures.createCanvas(key, w, h)!;
  draw(tex.getContext());
  // GPU への 送りなおし（大きい絵だと数ms）を 次のフレームに回せるように
  if (deferUpload) deferUpload(() => tex.refresh());
  else tex.refresh();
  return tex;
}

/** 体の形（太い線）を そのまま塗る。穴あけ・ふちの光・ガイドに使う */
export function silhouette(g: Ctx2D, sk: Skeleton, u: number, ox: number, oy: number, grow = 0, w = HOLE) {
  const P = (p: Pt) => [ox + p.x * u, oy + p.y * u] as const;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const seg = (pts: Pt[], width: number) => {
    g.lineWidth = (width + grow * 2) * u;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(...P(p)) : g.moveTo(...P(p))));
    g.stroke();
  };
  seg([sk.ls, sk.le, sk.lw], w.arm);
  seg([sk.rs, sk.re, sk.rw], w.arm);
  seg([sk.lh, sk.lk, sk.la], w.leg);
  seg([sk.rh, sk.rk, sk.ra], w.leg);
  // どう（肩から腰まで）
  const tw = (w.torsoW + grow * 2) * u;
  const [nx, ny] = P(sk.neck);
  const hy = (sk.lh.y + sk.rh.y) / 2;
  const top = ny - (0.12 + grow) * u;
  const bot = oy + (hy + 0.25 + grow) * u;
  roundRect(g, nx - tw / 2, top, tw, bot - top, Math.min(tw / 2, 0.5 * u));
  g.fill();
  // くび＋あたま
  const [hx, hy2] = P(sk.head);
  g.beginPath();
  g.arc(hx, hy2, (w.head + grow) * u, 0, TAU);
  g.fill();
  g.lineWidth = (0.5 + grow * 2) * u;
  g.beginPath();
  g.moveTo(hx, hy2);
  g.lineTo(nx, ny);
  g.stroke();
}

function roundRect(g: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/**
 * かべの絵に 人の形の穴を あけた テクスチャを作る（ポーズごとに1回。キャッシュする）
 * - ふちは ネオンのように光る（rim）。穴の中は とうめい（うしろのスタジオが見える）
 */
export function makeHoleWall(scene: Phaser.Scene, key: string, baseKey: string, sk: Skeleton, rim: string, deferUpload?: (upload: () => void) => void) {
  if (scene.textures.exists(key)) return key;
  const src = scene.textures.get(baseKey).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
  canvasTex(scene, key, WALL_W, WALL_H, (g) => {
    g.drawImage(src, 0, 0, WALL_W, WALL_H);
    const ox = WALL_W / 2;
    const oy = WALL_H / 2;
    // 穴のまわりの かげ（かべの あつみ）
    g.save();
    g.fillStyle = 'rgba(20,6,30,0.55)';
    g.strokeStyle = 'rgba(20,6,30,0.55)';
    silhouette(g, sk, U, ox + 10, oy + 12, 0.14);
    g.restore();
    // ネオンのふち
    g.save();
    g.shadowColor = rim;
    g.shadowBlur = 34;
    g.fillStyle = rim;
    g.strokeStyle = rim;
    silhouette(g, sk, U, ox, oy, 0.12);
    g.shadowBlur = 0;
    g.fillStyle = '#FFFFFF';
    g.strokeStyle = '#FFFFFF';
    silhouette(g, sk, U, ox, oy, 0.05);
    g.restore();
    // 穴をあける
    g.save();
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    g.strokeStyle = '#000';
    silhouette(g, sk, U, ox, oy, 0);
    g.restore();
  }, deferUpload);
  return key;
}

/** ポーズの小さな絵（つぎのポーズ カード用） */
export function makePoseIcon(scene: Phaser.Scene, key: string, sk: Skeleton, color: string) {
  if (scene.textures.exists(key)) return key;
  const S = 220;
  const u = 34;
  canvasTex(scene, key, S, S, (g) => {
    g.fillStyle = 'rgba(10,6,24,0.0)';
    g.fillRect(0, 0, S, S);
    const oy = S / 2 - 1.1 * u;
    g.fillStyle = '#1A0B2E';
    g.strokeStyle = '#1A0B2E';
    silhouette(g, sk, u, S / 2, oy, 0.12);
    g.fillStyle = color;
    g.strokeStyle = color;
    silhouette(g, sk, u, S / 2, oy, 0);
  });
  return key;
}

// ---------------------------------------------------------------- bitty の着ぐるみ（毎フレーム Graphics で描く）

const ORANGE = 0xf7931a;
const ORANGE_D = 0xd9740a;
const GLOVE = 0xffffff;
const SHOE = 0x7a4a2a;
export const STATUS_COL: Record<LimbStatus, number> = { perfect: 0x3dff8a, ok: 0xb8ff4d, bad: 0xff3b5c, free: 0xffffff };

/**
 * プレイヤーの体（bitty くん色の太い線）。status があれば 合っている部分は緑・ずれている部分は赤の光で ふちどる
 */
export function drawAvatar(
  gr: Phaser.GameObjects.Graphics,
  sk: Skeleton,
  u: number,
  ox: number,
  oy: number,
  status: Record<LimbKey, LimbStatus> | null,
  glowA = 1,
) {
  const P = (p: Pt) => ({ x: ox + p.x * u, y: oy + p.y * u });
  const line = (a: Pt, b: Pt, w: number, col: number, alpha = 1) => {
    const A = P(a);
    const B = P(b);
    gr.lineStyle(w, col, alpha);
    gr.lineBetween(A.x, A.y, B.x, B.y);
    gr.fillStyle(col, alpha);
    gr.fillCircle(A.x, A.y, w / 2);
    gr.fillCircle(B.x, B.y, w / 2);
  };
  const limbs: [Pt, Pt, Pt, LimbKey, LimbKey, number][] = [
    [sk.ls, sk.le, sk.lw, 'lu', 'lf', BODYW.arm],
    [sk.rs, sk.re, sk.rw, 'ru', 'rf', BODYW.arm],
    [sk.lh, sk.lk, sk.la, 'll', 'll', BODYW.leg],
    [sk.rh, sk.rk, sk.ra, 'rl', 'rl', BODYW.leg],
  ];
  const legStatus = (k: LimbKey): LimbStatus => {
    if (!status) return 'free';
    if (status.crouch !== 'free') return status.crouch;
    return status[k];
  };
  // 1) 合っているか の光
  if (status) {
    for (const [a, b, c, k1, k2, w] of limbs) {
      const s1 = k1 === 'll' || k1 === 'rl' ? legStatus(k1) : status[k1];
      const s2 = k2 === 'll' || k2 === 'rl' ? legStatus(k2) : status[k2];
      if (s1 !== 'free') line(a, b, (w + 0.24) * u, STATUS_COL[s1], 0.85 * glowA);
      if (s2 !== 'free') line(b, c, (w + 0.24) * u, STATUS_COL[s2], 0.85 * glowA);
    }
  }
  const arms = limbs.slice(0, 2);
  const legs = limbs.slice(2);
  const neckP = P(sk.neck);
  const hipY = oy + ((sk.lh.y + sk.rh.y) / 2) * u;
  const tw = BODYW.torsoW * u;
  // 2) 足（ふち → オレンジ）→ くつ
  for (const [a, b, c, , , w] of legs) {
    line(a, b, (w + 0.12) * u, INK);
    line(b, c, (w + 0.12) * u, INK);
  }
  for (const [a, b, c, , , w] of legs) {
    line(a, b, w * u, ORANGE);
    line(b, c, w * u, ORANGE);
  }
  for (const [a, side] of [
    [sk.la, -1],
    [sk.ra, 1],
  ] as const) {
    const p = P(a);
    gr.fillStyle(INK, 1).fillEllipse(p.x + side * 0.1 * u, p.y + 0.06 * u, 0.66 * u, 0.4 * u);
    gr.fillStyle(SHOE, 1).fillEllipse(p.x + side * 0.1 * u, p.y + 0.05 * u, 0.54 * u, 0.28 * u);
    gr.fillStyle(0xa8704a, 1).fillEllipse(p.x + side * 0.04 * u, p.y - 0.01 * u, 0.22 * u, 0.09 * u);
  }
  // 3) どう（もふもふ）
  const top = neckP.y - 0.16 * u;
  const th = hipY - top + 0.28 * u;
  gr.fillStyle(INK, 1).fillRoundedRect(neckP.x - tw / 2 - 0.06 * u, top - 0.06 * u, tw + 0.12 * u, th + 0.12 * u, 0.44 * u);
  gr.fillStyle(ORANGE, 1).fillRoundedRect(neckP.x - tw / 2, top, tw, th, 0.4 * u);
  gr.fillStyle(0xffb04a, 0.55).fillRoundedRect(neckP.x - tw / 2 + 0.08 * u, top + 0.06 * u, tw * 0.35, th * 0.5, Math.min(0.2 * u, tw * 0.17)); // 丸みは はばの半分以下に（こわれた角丸は重い）
  gr.fillStyle(ORANGE_D, 0.55).fillRoundedRect(neckP.x - tw / 2 + 0.05 * u, top + th - 0.26 * u, tw - 0.1 * u, 0.22 * u, 0.1 * u);
  // おなかの白い丸と ₿（文字を使わず 線で）
  const by = top + th * 0.56;
  const br = Math.min(0.3 * u, tw * 0.36);
  gr.fillStyle(0xfff4dc, 1).fillCircle(neckP.x, by, br);
  gr.lineStyle(0.06 * u, ORANGE, 1);
  const bx = neckP.x - 0.03 * u;
  const s = br * 0.44;
  gr.lineBetween(bx - s * 0.5, by - s * 1.1, bx - s * 0.5, by + s * 1.1);
  gr.strokeRoundedRect(bx - s * 0.5, by - s * 1.0, s * 1.3, s * 1.0, s * 0.45);
  gr.strokeRoundedRect(bx - s * 0.5, by, s * 1.45, s * 1.0, s * 0.5);
  gr.lineBetween(bx - s * 0.1, by - s * 1.4, bx - s * 0.1, by - s * 1.0);
  gr.lineBetween(bx + s * 0.35, by - s * 1.4, bx + s * 0.35, by - s * 1.0);
  gr.lineBetween(bx - s * 0.1, by + s * 1.0, bx - s * 0.1, by + s * 1.4);
  gr.lineBetween(bx + s * 0.35, by + s * 1.0, bx + s * 0.35, by + s * 1.4);
  // 4) うで（どうの上に）→ てぶくろ
  for (const [a, b, c, , , w] of arms) {
    line(a, b, (w + 0.12) * u, INK);
    line(b, c, (w + 0.12) * u, INK);
  }
  for (const [a, b, c, , , w] of arms) {
    line(a, b, w * u, ORANGE);
    line(b, c, w * u, ORANGE);
  }
  for (const w of [sk.lw, sk.rw]) {
    const p = P(w);
    gr.fillStyle(INK, 1).fillCircle(p.x, p.y, 0.31 * u);
    gr.fillStyle(GLOVE, 1).fillCircle(p.x, p.y, 0.25 * u);
    gr.fillStyle(0xd8dcf0, 1).fillCircle(p.x + 0.06 * u, p.y + 0.07 * u, 0.12 * u);
    gr.fillStyle(GLOVE, 1).fillCircle(p.x - 0.03 * u, p.y - 0.03 * u, 0.15 * u);
  }
  // 5) あたま（bitty くんの かお。もふもふの ふち）
  const hp = P(sk.head);
  const hr = BODYW.head * u;
  const fur = (r0: number, r1: number, col: number) => {
    const n = 26;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < n * 2; i++) {
      const a = (i / (n * 2)) * TAU;
      const r = i % 2 ? r0 : r1;
      pts.push({ x: hp.x + Math.cos(a) * r, y: hp.y + Math.sin(a) * r });
    }
    gr.fillStyle(col, 1).fillPoints(pts, true);
  };
  fur(hr * 1.0 + 0.06 * u, hr * 1.14 + 0.06 * u, INK);
  fur(hr * 1.0, hr * 1.12, ORANGE);
  gr.fillStyle(0xffb04a, 0.6).fillCircle(hp.x - hr * 0.32, hp.y - hr * 0.38, hr * 0.32);
  // ジト目（白目＋半分のまぶた）と 太いまゆ
  for (const sx of [-1, 1]) {
    const ex = hp.x + sx * hr * 0.36;
    const ey = hp.y - hr * 0.02;
    gr.fillStyle(INK, 1).fillEllipse(ex, ey, hr * 0.5, hr * 0.54);
    gr.fillStyle(0xffffff, 1).fillEllipse(ex, ey, hr * 0.42, hr * 0.46);
    gr.fillStyle(INK, 1).fillCircle(ex + sx * hr * 0.03, ey + hr * 0.08, hr * 0.12);
    gr.fillStyle(ORANGE_D, 1).fillRect(ex - hr * 0.25, ey - hr * 0.27, hr * 0.5, hr * 0.22);
    gr.lineStyle(hr * 0.05, INK, 1).lineBetween(ex - hr * 0.22, ey - hr * 0.05, ex + hr * 0.22, ey - hr * 0.05);
    gr.lineStyle(hr * 0.16, INK, 1).lineBetween(ex - hr * 0.26, ey - hr * 0.38 + sx * hr * 0.05, ex + hr * 0.26, ey - hr * 0.38 - sx * hr * 0.05);
  }
  gr.fillStyle(0xd8283c, 1).fillCircle(hp.x, hp.y + hr * 0.3, hr * 0.11);
  gr.lineStyle(hr * 0.06, INK, 1).lineBetween(hp.x - hr * 0.12, hp.y + hr * 0.55, hp.x + hr * 0.12, hp.y + hr * 0.52);
}

// ---------------------------------------------------------------- 小物

function drawSoft(g: Ctx2D, size: number, inner: string, outer: string) {
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
}

export function makeTextures(scene: Phaser.Scene) {
  canvasTex(scene, 'pw_glow', 128, 128, (g) => drawSoft(g, 128, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'pw_dot', 24, 24, (g) => drawSoft(g, 24, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'pw_puff', 64, 64, (g) => drawSoft(g, 64, 'rgba(255,240,220,0.95)', 'rgba(255,240,220,0)'));
  canvasTex(scene, 'pw_shadow', 200, 50, (g) => {
    const s = g.createRadialGradient(100, 25, 4, 100, 25, 100);
    s.addColorStop(0, 'rgba(10,4,24,0.6)');
    s.addColorStop(1, 'rgba(10,4,24,0)');
    g.fillStyle = s;
    g.save();
    g.scale(1, 0.25);
    g.beginPath();
    g.arc(100, 100, 100, 0, TAU);
    g.restore();
    g.fillRect(0, 0, 200, 50);
  });
  canvasTex(scene, 'pw_vignette', 480, 270, (g) => {
    const v = g.createRadialGradient(240, 135, 60, 240, 135, 290);
    v.addColorStop(0, 'rgba(255,255,255,0)');
    v.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = v;
    g.fillRect(0, 0, 480, 270);
  });
  // スポットライトの光の すじ
  canvasTex(scene, 'pw_beam', 256, 512, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(108, 0);
    g.lineTo(148, 0);
    g.lineTo(256, 512);
    g.lineTo(0, 512);
    g.closePath();
    g.fill();
  });
}
