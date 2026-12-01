// ブース版で足した見た目（ローソク足の質感・羽・パーティクル用の小さなテクスチャ）。
// すべてコードで描くドット絵。BootScene で一度だけ作る。
import Phaser from "phaser";
import { ART } from "./art";
import { RES } from "./constants";

export const JTEX = {
  bodyBull: "j-body-bull",
  bodyBear: "j-body-bear",
  capBull: "j-cap-bull",
  capBear: "j-cap-bear",
  wickBull: "j-wick-bull",
  wickBear: "j-wick-bear",
  wing: "j-wing",
  ring: "j-ring",
  star: "j-star",
  feather: "j-feather",
  puff: "j-puff",
  confetti: "j-confetti",
  glow: "j-glow",
  dizzy: "j-dizzy",
  vol: "j-vol",
  volCap: "j-vol-cap",
} as const;

type G = Phaser.GameObjects.Graphics;

function rect(g: G, x: number, y: number, w: number, h: number, color: number, alpha = 1): void {
  g.fillStyle(color, alpha);
  g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function disc(g: G, cx: number, cy: number, r: number, color: number, alpha = 1): void {
  g.fillStyle(color, alpha);
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy));
    g.fillRect(Math.round(cx - half), Math.round(cy + dy), half * 2 + 1, 1);
  }
}

/**
 * チャートらしいローソク足（パイプに見えないように、立体の陰影ではなく平らな塗り＋ふち）。
 * 陽線＝中が明るい「白抜き」の緑、陰線＝赤のぬりつぶし。ヒゲは細い濃い線。
 */
const BULL_C = { outline: 0x0b3a22, band: 0x2fc677, bandLight: 0x7ef0b0, inner: 0xe3fbee, hatch: 0xc6f1d9 };
const BEAR_C = { outline: 0x4a0f0a, fill: 0xec4f3d, light: 0xff8f7c, shade: 0xbf3a2b, dot: 0xd64534 };

/** Columns of a 48 px body, rows y..y+h. `tileY` keeps the hatch pattern continuous. */
function bodyRows(g: G, kind: "bull" | "bear", y: number, h: number): void {
  if (kind === "bull") {
    const c = BULL_C;
    rect(g, 0, y, 2, h, c.outline);
    rect(g, 2, y, 6, h, c.band);
    rect(g, 3, y, 1, h, c.bandLight);
    rect(g, 8, y, 32, h, c.inner);
    rect(g, 40, y, 6, h, c.band);
    rect(g, 46, y, 2, h, c.outline);
    for (let r = 0; r < h; r++) {
      const yy = y + r;
      // Faint diagonal hatch inside the hollow body.
      for (let x = 8 + ((yy * 1) % 8); x < 40; x += 8) rect(g, x, yy, 1, 1, c.hatch);
    }
  } else {
    const c = BEAR_C;
    rect(g, 0, y, 2, h, c.outline);
    rect(g, 2, y, 44, h, c.fill);
    rect(g, 3, y, 3, h, c.light);
    rect(g, 41, y, 4, h, c.shade);
    for (let r = 0; r < h; r += 4) for (let x = 10 + (r % 8); x < 38; x += 8) rect(g, x, y + r, 1, 1, c.dot);
    rect(g, 46, y, 2, h, c.outline);
  }
}

function buildCandle(scene: Phaser.Scene, kind: "bull" | "bear"): void {
  const bull = kind === "bull";
  const outline = bull ? BULL_C.outline : BEAR_C.outline;
  // Body tile 48x24 (repeats vertically).
  let g = scene.add.graphics();
  bodyRows(g, kind, 0, 24);
  g.generateTexture(bull ? JTEX.bodyBull : JTEX.bodyBear, 48, 24);
  g.destroy();

  // Cap 48x12: the end of the body that faces the gap (drawn as a top end; flipped for the top candle).
  g = scene.add.graphics();
  bodyRows(g, kind, 4, 8);
  rect(g, 2, 0, 44, 2, outline);
  rect(g, 0, 2, 48, 2, outline);
  if (bull) {
    rect(g, 2, 4, 44, 5, BULL_C.band);
    rect(g, 3, 4, 42, 1, BULL_C.bandLight);
  } else {
    rect(g, 2, 4, 44, 2, BEAR_C.light);
  }
  g.generateTexture(bull ? JTEX.capBull : JTEX.capBear, 48, 12);
  g.destroy();

  // Wick tile 8x8: a thin dark line with a coloured core.
  g = scene.add.graphics();
  rect(g, 2, 0, 4, 8, outline);
  rect(g, 3, 0, 2, 8, bull ? BULL_C.band : BEAR_C.fill);
  g.generateTexture(bull ? JTEX.wickBull : JTEX.wickBear, 8, 8);
  g.destroy();
}

export function buildJuiceTextures(scene: Phaser.Scene): void {
  if (scene.textures.exists(JTEX.bodyBull)) return;
  buildCandle(scene, "bull");
  buildCandle(scene, "bear");
  let g: G;

  // Volume bar tile 36x24 and its top cap: translucent-looking blue histogram bar.
  g = scene.add.graphics();
  rect(g, 0, 0, 2, 24, 0x15306b);
  rect(g, 2, 0, 32, 24, 0x5b88dc);
  rect(g, 3, 0, 2, 24, 0x9dbcff);
  rect(g, 30, 0, 4, 24, 0x456fc0);
  for (let y = 2; y < 24; y += 6) rect(g, 8, y, 20, 2, 0x6f97e4);
  rect(g, 34, 0, 2, 24, 0x15306b);
  g.generateTexture(JTEX.vol, 36, 24);
  g.destroy();
  g = scene.add.graphics();
  rect(g, 2, 0, 32, 2, 0x15306b);
  rect(g, 0, 2, 36, 8, 0x15306b);
  rect(g, 2, 2, 32, 6, 0xc9dbff);
  rect(g, 2, 8, 32, 2, 0x5b88dc);
  g.generateTexture(JTEX.volCap, 36, 10);
  g.destroy();

  // Wing 22x16 with its shoulder at the right edge: three feathers, orange with a cream underside.
  g = scene.add.graphics();
  const OUT = 0x3a1a05;
  rect(g, 4, 2, 14, 4, OUT);
  rect(g, 1, 6, 19, 4, OUT);
  rect(g, 3, 10, 17, 4, OUT);
  rect(g, 8, 13, 12, 3, OUT);
  rect(g, 5, 3, 12, 2, 0xffb04a);
  rect(g, 2, 7, 17, 2, 0xff9a1f);
  rect(g, 4, 11, 15, 2, 0xffe6bf);
  rect(g, 9, 13, 10, 2, 0xfff5e3);
  rect(g, 15, 4, 4, 9, 0xf7931a);
  g.generateTexture(JTEX.wing, 22, 16);
  g.destroy();

  // Ring 24x24.
  g = scene.add.graphics();
  g.fillStyle(0xffffff, 1);
  for (let dy = -11; dy <= 11; dy++) {
    const outer = Math.floor(Math.sqrt(121 - dy * dy));
    const inner = Math.abs(dy) <= 8 ? Math.floor(Math.sqrt(64 - dy * dy)) : -1;
    if (inner < 0) g.fillRect(12 - outer, 12 + dy, outer * 2 + 1, 1);
    else {
      g.fillRect(12 - outer, 12 + dy, outer - inner, 1);
      g.fillRect(12 + inner + 1, 12 + dy, outer - inner, 1);
    }
  }
  g.generateTexture(JTEX.ring, 24, 24);
  g.destroy();

  // Four-point star 11x11.
  g = scene.add.graphics();
  rect(g, 5, 0, 1, 11, 0xffffff);
  rect(g, 0, 5, 11, 1, 0xffffff);
  rect(g, 4, 2, 3, 7, 0xffffff);
  rect(g, 2, 4, 7, 3, 0xffffff);
  g.generateTexture(JTEX.star, 11, 11);
  g.destroy();

  // Feather 9x5.
  g = scene.add.graphics();
  rect(g, 1, 1, 7, 3, 0xff9a1f);
  rect(g, 0, 2, 9, 1, 0xffe6bf);
  rect(g, 2, 0, 4, 1, 0xffb04a);
  rect(g, 3, 4, 4, 1, 0xd9730f);
  g.generateTexture(JTEX.feather, 9, 5);
  g.destroy();

  // Soft puff 12x12.
  g = scene.add.graphics();
  disc(g, 6, 6, 5, 0xffffff, 0.55);
  disc(g, 6, 6, 3, 0xffffff, 0.9);
  g.generateTexture(JTEX.puff, 12, 12);
  g.destroy();

  // Confetti 4x6.
  g = scene.add.graphics();
  rect(g, 0, 0, 4, 6, 0xffffff);
  g.generateTexture(JTEX.confetti, 4, 6);
  g.destroy();

  // Soft glow 48x48 (concentric discs).
  g = scene.add.graphics();
  for (let r = 23; r > 0; r -= 2) disc(g, 24, 24, r, 0xffffff, 0.06);
  g.generateTexture(JTEX.glow, 48, 48);
  g.destroy();

  // Dizzy swirl 9x9 (shown circling bitty after a crash).
  g = scene.add.graphics();
  rect(g, 2, 0, 5, 1, 0xffe066);
  rect(g, 0, 2, 1, 5, 0xffe066);
  rect(g, 8, 2, 1, 4, 0xffe066);
  rect(g, 2, 8, 5, 1, 0xffe066);
  rect(g, 3, 3, 3, 3, 0xffe066);
  g.generateTexture(JTEX.dizzy, 9, 9);
  g.destroy();
}

/**
 * エフェクトの絵：Blender で描いた絵（あれば）とその表示倍率。古いドット絵と同じ見た目の大きさになるようにする。
 */
const FX_ART: Record<string, [string, number]> = {
  [JTEX.star]: [ART.star, 0.5],
  [JTEX.ring]: [ART.ring, 0.5],
  [JTEX.puff]: [ART.puff, 0.42],
  [JTEX.feather]: [ART.feather, 0.34],
};
export function fxTex(scene: Phaser.Scene, key: string): [string, number] {
  const a = FX_ART[key];
  return a && scene.textures.exists(a[0]) ? a : [key, 1];
}

const popPools = new WeakMap<Phaser.Scene, Phaser.GameObjects.Text[]>();

/** Small reusable effects used by PlayScene. Every object cleans itself up. */
export const fx = {
  /** A ring that expands and fades. */
  ring(scene: Phaser.Scene, x: number, y: number, tint: number, scale = 2.4, depth = 24): void {
    const [key, k] = fxTex(scene, JTEX.ring);
    const r = scene.add.image(x, y, key).setTint(tint).setDepth(depth).setScale(0.4 * k).setAlpha(0.95);
    r.setBlendMode(Phaser.BlendModes.ADD);
    scene.tweens.add({ targets: r, scale: scale * k, alpha: 0, duration: 380, ease: "Cubic.easeOut", onComplete: () => r.destroy() });
  },

  /** Short burst of images flying outward. */
  burst(
    scene: Phaser.Scene,
    x: number,
    y: number,
    key: string,
    count: number,
    opts: { tints?: number[]; speed?: [number, number]; life?: number; gravity?: number; scale?: [number, number]; depth?: number; spin?: boolean } = {},
  ): void {
    const tints = opts.tints ?? [0xffffff];
    const [smin, smax] = opts.speed ?? [60, 160];
    const life = opts.life ?? 500;
    const [key0, k] = fxTex(scene, key);
    const s0 = (opts.scale ?? [1, 0])[0] * k;
    const s1 = (opts.scale ?? [1, 0])[1] * k;
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.6;
      const sp = Phaser.Math.FloatBetween(smin, smax);
      const p = scene.add
        .image(x, y, key0)
        .setDepth(opts.depth ?? 25)
        .setTint(tints[i % tints.length])
        .setScale(s0)
        .setRotation(Math.random() * Math.PI * 2);
      const dx = Math.cos(a) * sp * (life / 1000);
      const dy = Math.sin(a) * sp * (life / 1000) + (opts.gravity ?? 0) * (life / 1000) ** 2 * 0.5;
      scene.tweens.add({
        targets: p,
        x: x + dx,
        y: y + dy,
        scale: s1,
        alpha: 0,
        rotation: p.rotation + (opts.spin ? Phaser.Math.FloatBetween(-6, 6) : 0),
        duration: life,
        ease: "Quad.easeOut",
        onComplete: () => p.destroy(),
      });
    }
  },

  /** Floating text that rises and fades. */
  pop(scene: Phaser.Scene, x: number, y: number, text: string, color: string, size = 22, depth = 53): void {
    // Text objects are pooled per scene: creating one makes a canvas + GPU texture, which hitches.
    let pool = popPools.get(scene);
    if (!pool) {
      pool = [];
      popPools.set(scene, pool);
      scene.events.once(Phaser.Scenes.Events.DESTROY, () => popPools.delete(scene));
    }
    let t = pool.find((p) => p.active && !p.visible);
    if (!t) {
      const fontFamily = (scene.registry.get("fontFamily") as string | undefined) || "monospace";
      t = scene.add.text(0, 0, "", { resolution: RES, fontFamily, fontSize: "22px", color: "#ffffff", stroke: "#13203d", strokeThickness: 5 }).setOrigin(0.5);
      pool.push(t);
    }
    const label = t;
    scene.tweens.killTweensOf(label);
    label.setText(text).setColor(color).setFontSize(size).setPosition(x, y).setDepth(depth).setScale(0.4).setAlpha(1).setVisible(true);
    scene.tweens.add({ targets: label, scale: 1, duration: 140, ease: "Back.easeOut" });
    scene.tweens.add({ targets: label, y: y - 34, alpha: 0, delay: 260, duration: 520, ease: "Quad.easeIn", onComplete: () => label.setVisible(false) });
  },
};
