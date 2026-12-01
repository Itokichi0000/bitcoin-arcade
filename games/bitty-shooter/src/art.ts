// 絵（オリジナル）。
// - キャラ・弾・アイテム・わくせい・盾のブロック：Blender で作ってプリレンダーした WebP（src/assets/。生成は art/build.py）
//   テクスチャの大きさ＝ゲーム内の表示の大きさ（1BU=100px の正射影）。キーはファイル名（coin0, bossA1, ship …）
// - こうか（ひかり・けむり・リング）と背景（空・ほし・東京の夜景）は Canvas 2D でコードで描く
import Phaser from 'phaser';

const ART: Record<string, string> = import.meta.glob('./assets/*.webp', { eager: true, query: '?url', import: 'default' });

// 共通キャラ bitty くんの 3D 版（packages/ui/assets/bitty3d/。別の担当が作る）。まだ無ければ今までの 2D の絵のまま
const BITTY3D: Record<string, string> = import.meta.glob('../../../packages/ui/assets/bitty3d/front-idle.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** preload() で呼ぶ：プリレンダーの絵をすべて読みこむ（合計 250KB ほど） */
export function preloadArt(scene: Phaser.Scene) {
  const b3 = Object.values(BITTY3D)[0];
  if (b3) scene.load.image('bitty3d', b3);
  for (const [path, url] of Object.entries(ART)) {
    const key = path.slice(path.lastIndexOf('/') + 1, -'.webp'.length);
    if (key === 'blocks') scene.load.spritesheet(key, url, { frameWidth: 12, frameHeight: 12 });
    else scene.load.image(key, url);
  }
}

export type EnemyKind = 'coin' | 'bill' | 'tag';

// 当たり判定の大きさ（テクスチャはふちどりのぶん少し大きい）
export const ENEMY_SIZE: Record<EnemyKind, { w: number; h: number }> = {
  coin: { w: 84, h: 84 },
  bill: { w: 112, h: 72 },
  tag: { w: 112, h: 76 },
};

// 爆発の破片の色（敵ごと）
export const ENEMY_COLORS: Record<EnemyKind, number[]> = {
  coin: [0xffe27a, 0xf2b630, 0xb07a10, 0xffffff],
  bill: [0xbff0a8, 0x6cc46a, 0x2f7a3a, 0xffffff],
  tag: [0xff8a98, 0xe0334f, 0x8a1426, 0xffffff],
};

type C2D = CanvasRenderingContext2D;

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: C2D) => void) {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const t = scene.textures.createCanvas(key, w, h);
  if (!t) return;
  const c = t.getContext();
  c.lineJoin = 'round';
  c.lineCap = 'round';
  draw(c);
  t.refresh();
}

// 決まった乱数（背景を毎回同じにする）
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rr(c: C2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function ellipse(c: C2D, x: number, y: number, rx: number, ry: number) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

// ---------------- じぶん・みかた・弾・こうか ----------------
function softDot(c: C2D, size: number, inner: string, outer: string) {
  const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
}
// bitty3d（512×512、まわりに余白）を、今までの 'bitty'（256×215 にキャラがいっぱい）と同じ大きさ・足もとに切りぬく。
// こうすると 自機・のこりの アイコン・あそびかた など 'bitty' を使う所が すべて そのまま 3D 版になる
function useBitty3d(scene: Phaser.Scene) {
  if (!scene.textures.exists('bitty3d')) return;
  const img = scene.textures.get('bitty3d').getSourceImage() as HTMLImageElement;
  const w = img.width;
  const h = img.height;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c0 = cv.getContext('2d', { willReadFrequently: true });
  if (!c0) return;
  c0.drawImage(img, 0, 0);
  const a = c0.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (a[(y * w + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return;
  const TW = 256;
  const TH = 215;
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const k = Math.min(TW / bw, TH / bh);
  scene.textures.remove('bitty');
  canvasTex(scene, 'bitty', TW, TH, (c) => {
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, x0, y0, bw, bh, (TW - bw * k) / 2, TH - bh * k, bw * k, bh * k);
  });
}

export function makeTextures(scene: Phaser.Scene) {
  useBitty3d(scene);
  // こうか用
  canvasTex(scene, 'spark', 24, 24, (c) => softDot(c, 24, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)'));
  canvasTex(scene, 'flare', 128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
  canvasTex(scene, 'smoke', 64, 64, (c) => softDot(c, 64, 'rgba(200,190,230,0.55)', 'rgba(120,110,160,0)'));
  canvasTex(scene, 'px', 10, 10, (c) => {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, 10, 10);
  });
  canvasTex(scene, 'ring', 160, 160, (c) => {
    c.strokeStyle = '#ffffff';
    c.lineWidth = 8;
    ellipse(c, 80, 80, 72, 72);
    c.stroke();
  });
  canvasTex(scene, 'shadow', 160, 40, (c) => {
    c.save();
    c.scale(1, 0.25);
    const g = c.createRadialGradient(80, 80, 0, 80, 80, 80);
    g.addColorStop(0, 'rgba(0,0,0,0.6)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 160, 160);
    c.restore();
  });
  // けいこくの しまもよう（ボス登場）
  canvasTex(scene, 'hazard', 120, 60, (c) => {
    c.fillStyle = '#1a0610';
    c.fillRect(0, 0, 120, 60);
    c.fillStyle = '#ff2a4a';
    for (let i = -1; i < 3; i++) {
      c.beginPath();
      c.moveTo(i * 60, 60);
      c.lineTo(i * 60 + 30, 60);
      c.lineTo(i * 60 + 60, 0);
      c.lineTo(i * 60 + 30, 0);
      c.closePath();
      c.fill();
    }
    c.fillStyle = 'rgba(255,255,255,0.25)';
    c.fillRect(0, 0, 120, 4);
    c.fillRect(0, 56, 120, 4);
  });

  makeBackground(scene);
}

// ---------------- 背景（奥から：空 → ほし → 遠いまち → 近いまち） ----------------
export const CITY_FAR_H = 380;
export const CITY_NEAR_H = 300;

function makeBackground(scene: Phaser.Scene) {
  const W = 1920;
  const H = 1080;
  // 空（グラデーション＋星雲＋わくせい）
  canvasTex(scene, 'sky', W, H, (c) => {
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#040716');
    g.addColorStop(0.4, '#0b0f33');
    g.addColorStop(0.68, '#221248');
    g.addColorStop(0.82, '#4a1c62');
    g.addColorStop(0.92, '#2a0f3e');
    g.addColorStop(1, '#0c0618');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    const r = rng(42);
    c.globalCompositeOperation = 'lighter';
    const neb: [number, number, number, string][] = [
      [420, 300, 520, 'rgba(90,40,170,0.20)'],
      [1500, 420, 600, 'rgba(30,110,170,0.16)'],
      [1000, 160, 420, 'rgba(160,40,140,0.12)'],
      [260, 640, 380, 'rgba(200,60,120,0.10)'],
      [1700, 140, 300, 'rgba(247,147,26,0.07)'],
    ];
    for (const [x, y, rad, col] of neb) {
      for (let k = 0; k < 5; k++) {
        const ox = x + (r() - 0.5) * rad * 0.8;
        const oy = y + (r() - 0.5) * rad * 0.5;
        const rg = c.createRadialGradient(ox, oy, 0, ox, oy, rad * (0.4 + r() * 0.5));
        rg.addColorStop(0, col);
        rg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = rg;
        c.fillRect(0, 0, W, H);
      }
    }
    // 地平線の ひかり（まちの あかり）
    const hz = c.createLinearGradient(0, 700, 0, 1000);
    hz.addColorStop(0, 'rgba(255,60,140,0)');
    hz.addColorStop(0.7, 'rgba(255,70,140,0.18)');
    hz.addColorStop(1, 'rgba(255,140,60,0.10)');
    c.fillStyle = hz;
    c.fillRect(0, 700, W, 300);
    c.globalCompositeOperation = 'source-over';
    // わくせい（Blender でプリレンダーした絵。ひだりうえに うすく）
    const planet = scene.textures.exists('planet') ? (scene.textures.get('planet').getSourceImage() as CanvasImageSource) : null;
    if (planet) {
      c.globalAlpha = 0.62;
      c.drawImage(planet, 250 - 260, 360 - 170, 520, 340);
      // よるの がわ（みぎした）を くらく
      c.save();
      ellipse(c, 250, 360, 130, 130);
      c.clip();
      const sh = c.createRadialGradient(250 - 70, 360 - 70, 60, 250 - 40, 360 - 40, 250);
      sh.addColorStop(0, 'rgba(5,5,20,0)');
      sh.addColorStop(0.5, 'rgba(5,5,20,0.35)');
      sh.addColorStop(0.8, 'rgba(5,5,20,0.9)');
      sh.addColorStop(1, 'rgba(5,5,20,0.95)');
      c.fillStyle = sh;
      c.fillRect(120, 230, 260, 260);
      c.restore();
    }
    c.globalAlpha = 1;
  });

  // ほし（2そう。たてに ゆっくり ながれる）
  const stars = (key: string, n: number, seed: number, big: boolean) =>
    canvasTex(scene, key, W, H, (c) => {
      const r = rng(seed);
      for (let i = 0; i < n; i++) {
        const x = r() * W;
        const y = r() * H;
        const s = big ? 1.2 + r() * 1.8 : 0.6 + r() * 1.1;
        const tint = r();
        c.fillStyle = tint < 0.15 ? '#ffd9a8' : tint < 0.3 ? '#bfe4ff' : '#ffffff';
        c.globalAlpha = big ? 0.7 + r() * 0.3 : 0.25 + r() * 0.5;
        ellipse(c, x, y, s, s);
        c.fill();
        if (big && r() < 0.35) {
          c.globalAlpha *= 0.6;
          c.fillRect(x - s * 4, y - 0.6, s * 8, 1.2);
          c.fillRect(x - 0.6, y - s * 4, 1.2, s * 8);
        }
      }
      c.globalAlpha = 1;
    });
  stars('starsFar', 420, 7, false);
  stars('starsNear', 70, 99, true);

  // まち（よこに つながるように、はみ出た ビルは 反対がわにも描く）
  const city = (key: string, h: number, seed: number, near: boolean) =>
    canvasTex(scene, key, W, h, (c) => {
      const r = rng(seed);
      const bodyTop = near ? '#1a0f33' : '#2c1a58';
      const bodyBot = near ? '#0a0618' : '#1a1040';
      let x = -40;
      const blds: { x: number; w: number; bh: number; kind: number }[] = [];
      while (x < W) {
        const w = near ? 70 + r() * 120 : 50 + r() * 90;
        const bh = near ? 90 + r() * (h - 120) : 70 + r() * (h - 90);
        blds.push({ x, w, bh, kind: Math.floor(r() * 4) });
        x += w + (near ? 6 + r() * 30 : r() * 10);
      }
      // 遠いまちには でんぱとう を ひとつ
      if (!near) blds.push({ x: 1180, w: 70, bh: h - 10, kind: 9 });
      const drawB = (b: { x: number; w: number; bh: number; kind: number }, ox: number) => {
        const bx = b.x + ox;
        const top = h - b.bh;
        if (b.kind === 9) {
          // でんぱとう（トラスの シルエット）
          c.strokeStyle = bodyTop;
          c.lineWidth = 5;
          c.beginPath();
          c.moveTo(bx, h);
          c.lineTo(bx + b.w / 2 - 4, top + 40);
          c.moveTo(bx + b.w, h);
          c.lineTo(bx + b.w / 2 + 4, top + 40);
          for (let y = h - 30; y > top + 60; y -= 34) {
            const k = (h - y) / (h - top - 40);
            const hw = (b.w / 2) * (1 - k) + 4;
            c.moveTo(bx + b.w / 2 - hw, y);
            c.lineTo(bx + b.w / 2 + hw, y - 30);
            c.moveTo(bx + b.w / 2 + hw, y);
            c.lineTo(bx + b.w / 2 - hw, y - 30);
          }
          c.moveTo(bx + b.w / 2, top + 40);
          c.lineTo(bx + b.w / 2, top);
          c.stroke();
          c.fillStyle = bodyTop;
          rr(c, bx + b.w / 2 - 22, top + 120, 44, 20, 4);
          c.fill();
          c.fillStyle = 'rgba(255,190,90,0.7)';
          for (let k = 0; k < 5; k++) c.fillRect(bx + b.w / 2 - 18 + k * 8, top + 127, 4, 5);
          return;
        }
        const g = c.createLinearGradient(0, top, 0, h);
        g.addColorStop(0, bodyTop);
        g.addColorStop(1, bodyBot);
        c.fillStyle = g;
        c.fillRect(bx, top, b.w, b.bh);
        // ふちの ひかり（左上）
        c.fillStyle = near ? 'rgba(255,90,180,0.18)' : 'rgba(170,130,255,0.18)';
        c.fillRect(bx, top, b.w, 2);
        c.fillRect(bx, top, 2, b.bh);
        // やね
        if (b.kind === 1) {
          c.fillStyle = bodyTop;
          c.fillRect(bx + b.w * 0.3, top - 16, b.w * 0.4, 16);
          c.fillRect(bx + b.w * 0.5 - 1.5, top - 46, 3, 30);
        } else if (b.kind === 2) {
          c.fillStyle = bodyTop;
          c.beginPath();
          c.moveTo(bx, top);
          c.lineTo(bx + b.w / 2, top - 26);
          c.lineTo(bx + b.w, top);
          c.fill();
        }
        // まど
        const cw = near ? 10 : 6;
        const chh = near ? 12 : 7;
        const gx = near ? 18 : 12;
        const gy = near ? 22 : 14;
        for (let wy = top + 14; wy < h - 10; wy += gy) {
          for (let wx = bx + 8; wx < bx + b.w - cw - 6; wx += gx) {
            const v = r();
            if (v > (near ? 0.42 : 0.3)) continue;
            const col = v < 0.06 ? '#7ae7ff' : v < 0.1 ? '#ff8ad0' : '#ffd27a';
            c.globalAlpha = near ? 0.32 + r() * 0.3 : 0.2 + r() * 0.25;
            c.fillStyle = col;
            c.fillRect(wx, wy, cw, chh);
          }
        }
        c.globalAlpha = 1;
        // ネオンかんばん（近いまち）
        if (near && b.kind === 3 && b.bh > 140) {
          const col = r() < 0.5 ? '#ff4fa0' : '#3dd6ff';
          const sx = bx + b.w - 18;
          c.save();
          c.shadowColor = col;
          c.shadowBlur = 14;
          c.fillStyle = col;
          c.globalAlpha = 0.85;
          rr(c, sx, top + 24, 12, Math.min(110, b.bh - 60), 4);
          c.fill();
          c.restore();
          c.fillStyle = '#ffffff';
          c.globalAlpha = 0.6;
          for (let k = 0; k < 4; k++) c.fillRect(sx + 3, top + 34 + k * 22, 6, 10);
          c.globalAlpha = 1;
        }
      };
      for (const b of blds) {
        drawB(b, 0);
        if (b.x + b.w > W) drawB(b, -W);
        if (b.x < 0) drawB(b, W);
      }
    });
  city('cityFar', CITY_FAR_H, 1234, false);
  city('cityNear', CITY_NEAR_H, 777, true);
}

// ₿ ブロック（たて）の形。# = かたい ブロック、b = ₿ のもよう（色ちがい）
export const SHIELD_PATTERN = [
  '..##############..',
  '.######b##b######.',
  '#####bbbbbbbb#####',
  '#####bb####bb#####',
  '#####bb####bb#####',
  '#####bbbbbbb######',
  '#####bb####bb#####',
  '#####bb####bb#####',
  '#####bbbbbbbb#####',
  '.######b##b######.',
  '..##############..',
];
