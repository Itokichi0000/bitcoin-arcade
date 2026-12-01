// インフレもぐらたたき 本体（Phaser 3）。
// 流れ：あそびかた → 練習もぐら（たたくまで時間はへらない）→ プレイ（75秒。33秒でボスもぐら、最後の15秒はもぐらラッシュ）
//       → タイムアップ → 結果 → ランキング（名前入力はシェル）→ ctx.exit()
// 動き（もぐら・タイマー・出現）はすべて update() の中で自前で進めるので、止めるのは簡単：
//   - pause() 中は update() が何もしない（Phaser のループも止まる）
//   - 再開・カメラの前にもどったときは3秒カウントダウンの間 何も進めない
//   - たたいた瞬間の「ヒットストップ」の間は、もぐらとタイマーを進めない（入力とハンマーは動く）
import Phaser from 'phaser';
import type { CameraFrame, GameContext, GameModule } from '@bg/types';
import { fonts } from '@bg/ui';
import { BITTY_SHOW, BITTY_TEX, HAMMER_GRIP_Y, HAMMER_H, HAMMER_HEAD_Y, HOLE_CY, HOLE_H, HOLE_RY, TEX, makeTextures, preloadArt } from './art';
import * as C from './config';
import { GestureTracker, type GestureOut } from './gesture';
import { Synth } from './sfx';

type State = 'howto' | 'play' | 'timeup' | 'end';
type Kind = 'mole' | 'gold' | 'bitty' | 'boss';
type Src = 'h0' | 'h1' | 'key' | 'mouse';
export type CameraState = 'loading' | 'on' | 'off';
type Img = Phaser.GameObjects.Image;
type Txt = Phaser.GameObjects.Text;

interface Hole {
  i: number;
  row: number;
  x: number;
  y: number;
  s: number;
  back: Img;
  lip: Img;
  key: Txt;
  mole: Mole | null;
  cool: number; // もぐらが引っこんでから次に出られるまで
}

interface Mole {
  kind: Kind;
  hole: Hole;
  img: Img;
  aura: Img | null;
  phase: 'rise' | 'up' | 'sink' | 'hit';
  phaseT: number;
  upMs: number;
  p: number; // 0〜1：どれだけ顔を出しているか
  hp: number;
  squash: number;
  flash: number;
  tutorial: boolean;
  hitHold: number;
  bornT: number;
}

interface Hammer {
  img: Img;
  x: number;
  y: number;
  tx: number;
  ty: number;
  side: 1 | -1; // 1：右手（ハンマーは右下から）、-1：左手
  color: number;
  seenAt: number;
  slamT: number; // たたいてからの時間（大きい＝たたいていない）
  charge: number;
  scale: number;
}

interface Hooks {
  isPaused(): boolean;
}

const W = 1920;
const H = 1080;
const INK = '#160A2E';
const HAMMER_L = HAMMER_GRIP_Y - HAMMER_HEAD_Y; // 持つところ→頭の中心
const GRIP = { x: 100, y: 164 }; // カーソル（頭の当たる点）から持つところまで（右手）
const SLAM_A = Math.asin(-GRIP.x / HAMMER_L); // たたいたときの角度（右手）
const IDLE_A = SLAM_A + 0.85; // ふりかぶった角度

const textStyle = (size: number, color = '#FFFFFF', extra: Phaser.Types.GameObjects.Text.TextStyle = {}) => ({
  fontFamily: fonts.body,
  fontSize: `${size}px`,
  fontStyle: '800',
  color,
  stroke: INK,
  strokeThickness: Math.max(6, Math.round(size / 7)),
  align: 'center',
  ...extra,
});

const glowStyle = (size: number, color: string, glow: string, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) => {
  const blur = Math.round(size * 0.28);
  const st = textStyle(size, color, { padding: { x: blur * 2, y: blur * 2 }, ...extra });
  // 光（影ぼかし）は ふち（stroke）だけに かける。中（fill）にも かけると ぼかしが2回になり 約3倍重い
  // （160px の文字で 13ms → 4ms。1フレームが 16.7ms なので かくつきの元だった）。見た目は ほぼ同じ
  const strokeOn = (st.strokeThickness ?? 0) > 0;
  return { ...st, shadow: { offsetX: 0, offsetY: 0, color: glow, blur, fill: !strokeOn, stroke: strokeOn } };
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 行の番号（小数・はみ出し可）での y と、となりの穴との間隔 */
function rowAt(r: number) {
  const R = C.ROWS;
  const i = clamp(Math.floor(r), 0, R.length - 2);
  const k = r - i;
  return { y: lerp(R[i].y, R[i + 1].y, k), dx: lerp(R[i].dx, R[i + 1].dx, k), s: lerp(R[i].s, R[i + 1].s, k) };
}

/** リーチの箱の u, v（0〜1）→ 画面の位置（穴の並びに合わせてゆがめる。箱の各マスのまんなか＝穴のまんなか） */
export function gridToScreen(u: number, v: number) {
  const c = u * 3 - 0.5;
  const r = v * 3 - 0.5;
  const row = rowAt(r);
  return { x: C.CENTER_X + (c - 1) * row.dx, y: row.y };
}

/** 画面の位置 → 穴の並びの中の 行・列（小数。穴のまんなかが整数） */
export function gridPos(x: number, y: number) {
  const R = C.ROWS;
  let r = 0;
  if (y <= R[0].y) r = (y - R[0].y) / (R[1].y - R[0].y);
  else if (y >= R[2].y) r = 2 + (y - R[2].y) / (R[2].y - R[1].y);
  else if (y <= R[1].y) r = (y - R[0].y) / (R[1].y - R[0].y);
  else r = 1 + (y - R[1].y) / (R[2].y - R[1].y);
  return { r, c: (x - C.CENTER_X) / rowAt(r).dx + 1 };
}

/** 画面の位置 → いちばん近い穴の番号 */
export function holeAt(x: number, y: number) {
  const { r, c } = gridPos(x, y);
  return clamp(Math.round(r), 0, 2) * 3 + clamp(Math.round(c), 0, 2);
}

// 身振り・マウスで たたいたとき、となりの穴の もぐらに「すいよせる」はんい（穴と穴の間隔を1として。さかいめは 0.5）
const MAGNET = 0.8;

// テンキーの並び：7 8 9 が いちばん上
const KEY_OF_HOLE = [7, 8, 9, 4, 5, 6, 1, 2, 3];
const HOLE_OF_KEY: Record<number, number> = Object.fromEntries(KEY_OF_HOLE.map((k, i) => [k, i]));

export class WhackScene extends Phaser.Scene {
  private state: State = 'howto';
  private remainMs = C.PLAY_MS;
  private simMs = 0;
  private countdownMs = 0;
  private lastCountSec = 0;
  private hitstopMs = 0;
  private spawnAcc = 0;
  private score = 0;
  private shownScore = 0;
  private combo = 0;
  private maxCombo = 0;
  private whacked = 0;
  private bittyHits = 0;
  private goldHits = 0;
  private bossKO = false;
  private boss: { phase: 'intro' | 'fight' | 'done'; t: number; hopT: number; mole: Mole | null; hp: number } | null = null;
  private wasRush = false;
  private lastTickSec = 0;
  private howtoT = 0;
  private tutorial: Mole | null = null;
  private tutorialT = 0;
  private tutorialDone = false;
  private disposed = false;
  private ready = false;
  private cameraState: CameraState = 'loading';
  private video: HTMLVideoElement | null = null;
  private lastInput: 'cam' | 'key' | 'mouse' | null = null;
  private camQueue: { f: CameraFrame; t: number }[] = [];
  private gesture = new GestureTracker();
  private g: GestureOut = { present: false, hands: [], whacks: [], box: null };
  private lastFrame: CameraFrame | null = null;
  private personSeenAt = -1e9;
  private personBackAt = 0;
  private handSeenAt = -1e9;
  private camPlayed = false; // このプレイで身振りを使った
  private away = false;
  private kbSel = 4;
  private mouseAt = -1e9;
  private spectatorQueue: { name?: string }[] = [];
  private offs: (() => void)[] = [];
  private synth: Synth | null = null;
  private clock = 0;

  private holes: Hole[] = [];
  private moles: Mole[] = [];
  private hammers: Record<Src, Hammer> = {} as Record<Src, Hammer>;
  private ringG!: Phaser.GameObjects.Graphics;
  private hudG!: Phaser.GameObjects.Graphics;
  private scoreText!: Txt;
  private timeText!: Txt;
  private comboText!: Txt;
  private multText!: Txt;
  private hintText!: Txt;
  private bigCount!: Txt;
  private bannerText!: Txt;
  private bannerSub!: Txt;
  private rushGlow!: Phaser.GameObjects.Rectangle;
  private vignette!: Img;
  private flashRect!: Phaser.GameObjects.Rectangle;
  private bossBar!: Phaser.GameObjects.Graphics;
  private bossLabel!: Txt;
  private stars!: Phaser.GameObjects.Particles.ParticleEmitter;
  private coins!: Phaser.GameObjects.Particles.ParticleEmitter;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti!: Phaser.GameObjects.Particles.ParticleEmitter;
  private howto: Phaser.GameObjects.Container | null = null;
  private howtoAnim: { hammer: Img; mole: Img; t: number; hx: number; hy: number; stars: Img[]; bar: Phaser.GameObjects.Graphics; armG: Phaser.GameObjects.Graphics; px: number; py: number } | null = null;
  private ghost: { text: Txt; arrow: Txt } | null = null;
  private awayPanel: Phaser.GameObjects.Container | null = null;
  private camTex: Phaser.Textures.CanvasTexture | null = null;
  private camImg!: Img;
  private camFrameG!: Phaser.GameObjects.Graphics;
  private camLabel!: Txt;
  private kbHint!: Txt;
  private rushText!: Txt;
  private comboPop: Txt | null = null;

  constructor(
    private ctx: GameContext,
    private game_: GameModule,
    private hooks: Hooks,
  ) {
    super('bitty-whack');
  }

  // ---------------- index.ts から呼ばれる ----------------

  setCameraState(s: CameraState, video?: HTMLVideoElement | null) {
    this.cameraState = s;
    if (video !== undefined) this.video = video;
  }

  /** カメラの1フレーム（合成フレームもここへ）。update でまとめて処理する */
  onCameraFrame(f: CameraFrame) {
    if (this.hooks.isPaused() || this.disposed) return;
    this.camQueue.push({ f, t: performance.now() });
    if (this.camQueue.length > 8) this.camQueue.shift();
  }

  onPause() {
    this.camQueue = [];
    this.gesture.reset();
    this.synth?.suspend();
  }

  onResume() {
    this.gesture.reset();
    this.synth?.resume();
    if (this.state === 'play' && this.ready && !this.away) this.startCountdown();
  }

  dispose() {
    this.disposed = true;
    if (import.meta.env.DEV) delete (window as unknown as { __bittyWhack?: unknown }).__bittyWhack;
    this.offs.forEach((f) => f());
    this.offs = [];
    this.ctx.spectator.withdraw('gold');
    this.synth?.close();
    this.synth = null;
  }

  // ---------------- Phaser ----------------

  preload() {
    preloadArt(this);
  }

  create() {
    makeTextures(this);
    this.synth = new Synth();
    this.add.image(0, 0, 'bg').setOrigin(0).setDepth(0);
    this.rushGlow = this.add.rectangle(W / 2, H / 2, W, H, 0xff2050, 0).setDepth(1).setBlendMode(Phaser.BlendModes.ADD);
    this.buildHoles();

    const particle = (tex: string, cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, depth = 60) =>
      this.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
    this.stars = particle('star', {
      speed: { min: 260, max: 620 },
      angle: { min: 200, max: 340 },
      lifespan: { min: 420, max: 700 },
      scale: { start: 1.1, end: 0.2 },
      rotate: { min: -180, max: 180 },
      gravityY: 900,
    });
    this.coins = particle('coin', {
      speed: { min: 300, max: 760 },
      angle: { min: 230, max: 310 },
      lifespan: { min: 700, max: 1100 },
      scale: { start: 1, end: 0.6 },
      rotate: { min: -360, max: 360 },
      gravityY: 1700,
      alpha: { start: 1, end: 0.2 },
    });
    this.dust = particle('dust', {
      speed: { min: 60, max: 260 },
      angle: { min: 180, max: 360 },
      lifespan: { min: 300, max: 600 },
      scale: { start: 0.8, end: 2.2 },
      alpha: { start: 0.85, end: 0 },
      gravityY: -60,
    });
    this.sparks = particle('spark', {
      speed: { min: 200, max: 900 },
      lifespan: { min: 200, max: 450 },
      scale: { start: 1.8, end: 0 },
      blendMode: 'ADD',
      tint: [0xffffff, 0xffe27a, 0xffb020],
    });
    this.confetti = particle(
      'coin',
      {
        x: { min: 0, max: W },
        y: -40,
        speedY: { min: 220, max: 460 },
        speedX: { min: -60, max: 60 },
        lifespan: 3200,
        rotate: { min: 0, max: 360 },
        scale: { min: 0.6, max: 1.2 },
        gravityY: 140,
        frequency: 45,
      },
      95,
    );

    this.ringG = this.add.graphics().setDepth(70);
    for (const [src, side, color, scale] of [
      ['h0', -1, 0x2ec5ff, 0.95],
      ['h1', 1, 0xff5a3c, 0.95],
      ['key', 1, 0xffd23f, 0.85],
      ['mouse', 1, 0xffffff, 0.8],
    ] as const) {
      const img = this.add
        .image(0, 0, src === 'h0' ? 'hammer0' : 'hammer1')
        .setOrigin(0.5, HAMMER_GRIP_Y / HAMMER_H)
        .setDepth(72)
        .setScale(scale * TEX)
        .setVisible(false);
      if (side < 0) img.setFlipX(true);
      this.hammers[src] = { img, x: W / 2, y: H / 2, tx: W / 2, ty: H / 2, side, color, seenAt: -1e9, slamT: 1e9, charge: 0, scale };
    }
    this.vignette = this.add.image(W / 2, H / 2, 'vignette').setDisplaySize(W, H).setTint(0xff2040).setAlpha(0).setDepth(80);
    this.flashRect = this.add.rectangle(W / 2, H / 2, W, H, 0xffffff, 0).setDepth(81);
    this.buildHud();
    this.buildCamPreview();

    // マウス・タッチ（スタッフ・テスト用。カメラがあっても使える）
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      this.mouseAt = performance.now();
      const hm = this.hammers.mouse;
      hm.tx = p.x;
      hm.ty = p.y;
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.hooks.isPaused()) return;
      this.mouseAt = performance.now();
      const hm = this.hammers.mouse;
      hm.tx = hm.x = p.x;
      hm.ty = hm.y = p.y;
      this.lastInput = 'mouse';
      this.press('mouse', p.x, p.y);
    });

    // キーボード：矢印で穴をえらんでスペース、またはテンキー風に 1〜9
    const move = (dc: number, dr: number) => () => {
      if (this.hooks.isPaused()) return;
      this.lastInput = 'key';
      if (this.away) return this.comeBack();
      const c = clamp((this.kbSel % 3) + dc, 0, 2);
      const r = clamp(Math.floor(this.kbSel / 3) + dr, 0, 2);
      if (r * 3 + c !== this.kbSel) this.ctx.audio.sfx('move');
      this.kbSel = r * 3 + c;
    };
    this.offs.push(
      this.ctx.input.on('left', move(-1, 0)),
      this.ctx.input.on('right', move(1, 0)),
      this.ctx.input.on('up', move(0, -1)),
      this.ctx.input.on('down', move(0, 1)),
      this.ctx.input.on('ok', () => {
        if (this.hooks.isPaused()) return;
        this.lastInput = 'key';
        if (this.away) return this.comeBack();
        const h = this.holes[this.kbSel];
        this.press('key', h.x, h.y - 40 * h.s, this.kbSel);
      }),
    );
    const onKey = (e: KeyboardEvent) => {
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      if (!m || e.repeat || this.hooks.isPaused() || this.disposed) return;
      const i = HOLE_OF_KEY[Number(m[1])];
      this.lastInput = 'key';
      if (this.away) return this.comeBack();
      this.kbSel = i;
      const h = this.holes[i];
      const hk = this.hammers.key;
      hk.x = hk.tx = h.x;
      hk.y = hk.ty = h.y - 40 * h.s;
      this.press('key', h.x, h.y - 40 * h.s, i);
    };
    window.addEventListener('keydown', onKey);
    this.offs.push(() => window.removeEventListener('keydown', onKey));

    // 観客課金：きんいろもぐらを よぶ（払われたら ためておき、プレイが動いているときに出す）
    this.offs.push(this.ctx.spectator.on('gold', (e) => this.spectatorQueue.push({ name: e.name })));

    this.showHowto();
    this.queueWarm();
    this.ready = true;
    if (import.meta.env.DEV) (window as unknown as { __bittyWhack?: unknown }).__bittyWhack = this;
  }

  private buildHoles() {
    for (let r = 0; r < 3; r++) {
      const R = C.ROWS[r];
      for (let c = 0; c < 3; c++) {
        const x = C.CENTER_X + (c - 1) * R.dx;
        const y = R.y;
        const back = this.add
          .image(x, y, 'hole_back')
          .setOrigin(0.5, HOLE_CY / HOLE_H)
          .setScale(R.s * TEX)
          .setDepth(10 + r * 10);
        const lip = this.add
          .image(x, y, 'hole_lip')
          .setOrigin(0.5, HOLE_CY / HOLE_H)
          .setScale(R.s * TEX)
          .setDepth(13 + r * 10);
        const i = r * 3 + c;
        const key = this.add
          .text(x, y + (HOLE_RY + 50) * R.s, String(KEY_OF_HOLE[i]), textStyle(Math.round(30 * R.s), '#FFF4D6', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
          .setOrigin(0.5)
          .setDepth(14 + r * 10)
          .setAlpha(0.6);
        this.holes.push({ i, row: r, x, y, s: R.s, back, lip, key, mole: null, cool: 0 });
      }
    }
  }

  private buildHud() {
    const g = this.add.graphics().setDepth(90);
    this.hudG = g;
    const panel = (x: number, y: number, w: number, h: number, color: number) => {
      g.fillStyle(0x160a2e, 0.72).fillRoundedRect(x, y, w, h, 28);
      g.lineStyle(5, color, 0.95).strokeRoundedRect(x, y, w, h, 28);
      g.lineStyle(12, color, 0.2).strokeRoundedRect(x - 5, y - 5, w + 10, h + 10, 33);
    };
    panel(28, 24, 400, 124, 0xf7931a);
    this.add.image(98, 86, 'coin').setScale(1.35).setDepth(91);
    this.scoreText = this.add
      .text(150, 88, '0', glowStyle(88, '#FFE0A8', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(0, 0.5)
      .setDepth(91);

    panel(W / 2 - 190, 24, 380, 124, 0x2ec5ff);
    // のこり ／ かず ／ びょう が パネルの中に おさまるように（びょう が わくから はみ出していた）
    this.add.text(W / 2 - 160, 86, 'のこり', textStyle(34, '#BFF0FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(91);
    this.timeText = this.add
      .text(W / 2 + 132, 80, '', glowStyle(92, '#FFFFFF', '#2EC5FF', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(1, 0.5)
      .setDepth(91);
    this.add.text(W / 2 + 92, 100, 'びょう', textStyle(28, '#BFF0FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(91);

    // 右上はシェルの「メニューにもどる：Esc ながおし」があるので少し下げる
    panel(W - 360, 96, 332, 124, 0xff5a8a);
    this.add.text(W - 330, 128, 'コンボ', textStyle(30, '#FFC2D6', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(91);
    this.comboText = this.add
      .text(W - 330, 176, '0', glowStyle(64, '#FFFFFF', '#FF5A8A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 5 }))
      .setOrigin(0, 0.5)
      .setDepth(91);
    this.multText = this.add
      .text(W - 52, 158, '×1', glowStyle(70, '#FFE27A', '#FF7A20', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(1, 0.5)
      .setDepth(91);

    this.bossBar = this.add.graphics().setDepth(91);
    this.bossLabel = this.add.text(W / 2, 196, '', textStyle(40, '#E8D8FF')).setOrigin(0.5).setDepth(91).setVisible(false);
    this.hintText = this.add.text(W / 2, 214, '', glowStyle(46, '#FFFFFF', '#2EC5FF')).setOrigin(0.5).setDepth(92);
    // 大きな数字（3・2・1）：ぼかしが大きいと 書きかえのたびに 数十ms かかるので、光は ひかえめ（ふち だけ）
    this.bigCount = this.add
      .text(W / 2, H / 2 + 20, '', textStyle(420, '#FFFFFF', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 14, shadow: { offsetX: 0, offsetY: 0, color: '#FF3F7F', blur: 40, fill: false, stroke: true }, padding: { x: 80, y: 80 } }))
      .setOrigin(0.5)
      .setDepth(93)
      .setAlpha(0);
    this.bannerText = this.add.text(W / 2, H / 2 - 40, '', glowStyle(150, '#FFFFFF', '#FF3F7F')).setOrigin(0.5).setDepth(94).setAlpha(0);
    this.bannerSub = this.add.text(W / 2, H / 2 + 90, '', textStyle(60, '#FFE27A')).setOrigin(0.5).setDepth(94).setAlpha(0);
    this.kbHint = this.add
      .text(W / 2, 214, 'キーボード：すうじ 1〜9 ／ やじるし＋スペース', textStyle(34, '#FFF4D6'))
      .setOrigin(0.5)
      .setDepth(91)
      .setVisible(false);
    this.rushText = this.add.text(W / 2, 222, 'もぐらラッシュ！ とくてん ×2', glowStyle(56, '#FFE27A', '#FF3F7F')).setOrigin(0.5).setDepth(91).setVisible(false);
  }

  // カメラの小さなプレビュー（左上のスコアの下）：鏡像の映像＋体の線＋リーチの箱（9マス）
  private static CAM_W = 336;
  private static CAM_H = 189;
  private buildCamPreview() {
    const cw = WhackScene.CAM_W;
    const ch = WhackScene.CAM_H;
    if (this.textures.exists('bw_cam')) this.textures.remove('bw_cam');
    this.camTex = this.textures.createCanvas('bw_cam', cw, ch);
    this.camFrameG = this.add.graphics().setDepth(90).setVisible(false);
    this.camImg = this.add.image(36, 172, 'bw_cam').setOrigin(0).setDepth(91).setVisible(false);
    this.camLabel = this.add
      .text(36 + cw / 2, 172 + ch + 26, '', textStyle(28, '#FFFFFF', { strokeThickness: 6 }))
      .setOrigin(0.5)
      .setDepth(91)
      .setVisible(false);
  }

  update(_t: number, deltaMs: number) {
    if (this.disposed || this.hooks.isPaused()) return;
    const dt = Math.min(deltaMs, 100);
    const now = performance.now();
    this.clock += dt;

    this.processCamera(now);
    this.warmQueue.shift()?.();

    if (this.state === 'howto') this.tickHowto(dt);
    if (this.state === 'play') {
      if (this.countdownMs > 0) this.tickCountdown(dt);
      else if (!this.away) {
        if (this.hitstopMs > 0) this.hitstopMs -= dt;
        else this.simulate(dt);
      }
      this.checkAway(now);
    }
    this.animateHowto(dt);
    this.updateHammers(dt, now);
    this.updateHud(dt, now);
    this.drawCamPreview(now);
  }

  // ---------------- 入力 ----------------

  private processCamera(now: number) {
    const aspect = this.video && this.video.videoWidth ? this.video.videoWidth / this.video.videoHeight : 16 / 9;
    for (const q of this.camQueue) {
      const o = this.gesture.feed(q.f, q.t, aspect);
      this.g = o;
      this.lastFrame = q.f;
      if (o.present) {
        if (now - this.personSeenAt > 400) this.personBackAt = now;
        this.personSeenAt = now;
      }
      for (const h of o.hands) {
        const hm = this.hammers[h.side === 0 ? 'h0' : 'h1'];
        const p = gridToScreen(clamp(h.u, -0.12, 1.12), clamp(h.v, -0.12, 1.12));
        hm.tx = p.x;
        hm.ty = p.y;
        if (now - hm.seenAt > 400) {
          hm.x = p.x;
          hm.y = p.y;
        }
        hm.seenAt = now;
        hm.charge = h.charge;
        this.handSeenAt = now;
      }
      for (const w of o.whacks) {
        const hm = this.hammers[w.side === 0 ? 'h0' : 'h1'];
        const p = gridToScreen(clamp(w.u, 0, 0.999), clamp(w.v, 0, 0.999));
        hm.x = hm.tx = p.x; // たたいた瞬間は ずれなく その場所へ
        hm.y = hm.ty = p.y;
        this.lastInput = 'cam';
        if (this.state === 'play') this.camPlayed = true;
        this.press(w.side === 0 ? 'h0' : 'h1', p.x, p.y);
      }
    }
    this.camQueue = [];
  }

  /** たたく（どの入力からも）。hole を省略すると位置からいちばん近い穴 */
  private press(src: Src, x: number, y: number, hole?: number) {
    const hm = this.hammers[src];
    hm.slamT = 0;
    if (this.state === 'howto') {
      if (this.howtoT >= C.HOWTO_SKIP_AFTER_MS) this.startPlay();
      return;
    }
    if (this.state !== 'play' || this.countdownMs > 0 || this.away) return;
    let h = this.holes[hole ?? holeAt(x, y)];
    // プレイヤーに少し有利に：ねらった穴に もぐらがいない（または bittyくん）とき、さかいめ近くの となりの もぐらに すいよせる
    // （カメラの手の位置は ずれやすいので。bittyくんの方へは すいよせない）。キーボードは ぴったりなので しない
    if (hole === undefined) {
      const good = (m: Mole | null) => !!m && m.kind !== 'bitty' && this.hittable(m);
      if (!good(h.mole)) {
        const g = gridPos(x, y);
        let best: Hole | null = null;
        let bestD = MAGNET;
        for (const o of this.holes) {
          const d = Math.hypot(g.r - o.row, g.c - (o.i % 3));
          if (d < bestD && good(o.mole)) {
            best = o;
            bestD = d;
          }
        }
        if (best) h = best;
      }
    }
    const m = h.mole;
    if (m && this.hittable(m)) this.hit(m, src);
    else this.whiff(h);
  }

  private hittable(m: Mole) {
    if (m.phase === 'hit') return m.kind === 'boss' && m.hp > 0;
    if (m.phase === 'sink') return m.p > 0.55 && m.kind !== 'boss';
    if (m.phase === 'rise') return m.p > 0.35;
    return true;
  }

  // ---------------- プレイ ----------------

  private startPlay() {
    if (this.state !== 'howto') return;
    this.howto?.destroy();
    this.howto = null;
    this.howtoAnim = null;
    this.state = 'play';
    this.ctx.spectator.offer({ itemId: 'gold', label: this.goldLabel(), sats: this.goldSats(), icon: '🌟' });
    this.ctx.audio.sfx('go');
    this.synth?.whoosh();
    // 練習もぐら：まんなかの穴で、たたかれるまで待つ（その間は時間がへらない）
    this.tutorial = this.spawn('mole', this.holes[4], 1e9, true);
    this.tutorialT = 0;
    this.ghost = {
      text: this.add.text(this.holes[4].x, this.holes[4].y - 330, '', glowStyle(56, '#FFFFFF', '#2EC5FF')).setOrigin(0.5).setDepth(92),
      arrow: this.add.text(this.holes[4].x, this.holes[4].y - 255, '▼', glowStyle(64, '#FFE27A', '#FF7A20')).setOrigin(0.5).setDepth(92),
    };
  }

  private goldItem() {
    return this.game_.meta.pricing.items?.find((i) => i.id === 'gold');
  }
  private goldSats() {
    return this.goldItem()?.sats ?? 21;
  }
  private goldLabel() {
    return this.goldItem()?.label ?? 'きんいろもぐらを よぶ';
  }

  private isRush() {
    return this.tutorialDone && this.remainMs <= C.RUSH_MS;
  }

  private mult() {
    return Math.min(C.COMBO_MAX_MULT, 1 + Math.floor(this.combo / C.COMBO_STEP)) * (this.isRush() ? C.RUSH_MULT : 1);
  }

  private simulate(dt: number) {
    this.simMs += dt;
    // 練習もぐら：たたかれるまで 時間はへらない
    if (!this.tutorialDone) {
      this.tutorialT += dt;
      if (this.tutorialT > C.TUTORIAL_MAX_MS && this.tutorial && this.tutorial.phase === 'up') {
        this.tutorial.tutorial = false;
        this.setPhase(this.tutorial, 'sink');
        this.endTutorial();
      }
    } else {
      this.remainMs -= dt;
    }
    const elapsed = C.PLAY_MS - this.remainMs;

    // 観客から届いた きんいろもぐら
    if (this.tutorialDone && (!this.boss || this.boss.phase === 'done')) {
      for (const e of this.spectatorQueue.splice(0)) {
        const h = this.pickHole();
        if (h) {
          this.spawn('gold', h, 1600);
          this.toast(e.name ? `${e.name}さんが きんいろもぐらを よんだ！` : 'きんいろもぐらが きた！');
        } else this.spectatorQueue.push(e);
        break;
      }
    }

    // ラッシュの始まり
    const rush = this.isRush();
    if (rush && !this.wasRush) this.startRush();
    this.wasRush = rush;
    const sec = Math.ceil(this.remainMs / 1000);
    if (rush && sec !== this.lastTickSec && sec > 0) {
      this.lastTickSec = sec;
      this.synth?.tick(1 - sec / 15);
      if (sec <= 5) {
        this.tweens.killTweensOf(this.bigCount);
        this.bigCount.setText(String(sec)).setAlpha(0.55).setScale(1.25);
        this.tweens.add({ targets: this.bigCount, scale: 1, alpha: 0.15, duration: 900, ease: 'Cubic.Out' });
      }
    }

    // ボスもぐら
    if (this.tutorialDone && !this.boss && elapsed >= C.BOSS_AT_MS && this.remainMs > C.RUSH_MS + 4000) this.startBoss();
    if (this.boss && this.boss.phase !== 'done') this.tickBoss(dt);

    // 出現
    for (const h of this.holes) h.cool -= dt;
    if (this.tutorialDone && (!this.boss || this.boss.phase === 'done')) {
      const ph = rush ? C.RUSH : C.PHASES.find((p) => elapsed < p.until) ?? C.PHASES[C.PHASES.length - 1];
      this.spawnAcc += dt;
      const active = this.moles.filter((m) => m.phase !== 'hit' && m.phase !== 'sink').length;
      if (this.spawnAcc >= ph.interval && active < ph.max) {
        this.spawnAcc = 0;
        const h = this.pickHole();
        if (h) {
          const hasBitty = this.moles.some((m) => m.kind === 'bitty');
          const r = Math.random();
          let kind: Kind = 'mole';
          if (!hasBitty && r < ph.bitty) kind = 'bitty';
          else if (r > 1 - ph.gold) kind = 'gold';
          const up = ph.up * (kind === 'gold' ? 0.75 : kind === 'bitty' ? 1.05 : 1) * Phaser.Math.FloatBetween(0.85, 1.15);
          this.spawn(kind, h, up);
          // ラッシュ中は ときどき2ひき同時に
          if (rush && Math.random() < 0.35) {
            const h2 = this.pickHole();
            if (h2) this.spawn('mole', h2, ph.up);
          }
        }
      }
    }

    // もぐらを動かす
    for (const m of this.moles) this.stepMole(m, dt);
    this.moles = this.moles.filter((m) => {
      // ボスは ひっこしの途中でも消さない（tickBoss が次の穴へ動かす）
      if (m.phase === 'sink' && m.p <= 0 && !(this.boss?.phase === 'fight' && this.boss.mole === m)) {
        m.img.destroy();
        m.aura?.destroy();
        if (m.hole.mole === m) m.hole.mole = null;
        m.hole.cool = 260;
        return false;
      }
      return true;
    });

    if (this.remainMs <= 0) {
      this.remainMs = 0;
      void this.finish();
    }
  }

  private pickHole(): Hole | null {
    const free = this.holes.filter((h) => !h.mole && h.cool <= 0);
    if (!free.length) return null;
    return free[Math.floor(Math.random() * free.length)];
  }

  private spawn(kind: Kind, hole: Hole, upMs: number, tutorial = false): Mole {
    const tex = kind === 'bitty' ? 'bitty' : kind;
    const img = this.add
      .image(hole.x, hole.y, tex)
      .setOrigin(0.5, 1)
      .setDepth(11 + hole.row * 10);
    let aura: Img | null = null;
    if (kind === 'gold' || kind === 'bitty' || kind === 'boss') {
      aura = this.add
        .image(hole.x, hole.y, 'glow')
        .setDepth(10.5 + hole.row * 10)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTint(kind === 'gold' ? 0xffd23f : kind === 'bitty' ? 0x7cff9a : 0xb04dff)
        .setAlpha(0);
    }
    const m: Mole = { kind, hole, img, aura, phase: 'rise', phaseT: 0, upMs, p: 0, hp: kind === 'boss' ? C.BOSS_HP : 1, squash: 0, flash: 0, tutorial, hitHold: C.HIT_HOLD_MS, bornT: this.simMs };
    hole.mole = m;
    this.moles.push(m);
    this.renderMole(m);
    this.synth?.pop();
    return m;
  }

  private setPhase(m: Mole, phase: Mole['phase']) {
    m.phase = phase;
    m.phaseT = 0;
  }

  private stepMole(m: Mole, dt: number) {
    m.phaseT += dt;
    m.squash = Math.max(0, m.squash - dt / 160);
    m.flash = Math.max(0, m.flash - dt / 120);
    switch (m.phase) {
      case 'rise': {
        const k = Math.min(1, m.phaseT / C.RISE_MS);
        m.p = Phaser.Math.Easing.Back.Out(k, 2.2);
        if (k >= 1) {
          m.p = 1;
          this.setPhase(m, 'up');
        }
        break;
      }
      case 'up':
        m.p = 1;
        if (!m.tutorial && m.phaseT >= m.upMs) {
          this.setPhase(m, 'sink');
          this.escaped(m);
        }
        break;
      case 'hit':
        if (m.phaseT >= m.hitHold) this.setPhase(m, 'sink');
        break;
      case 'sink': {
        const k = Math.min(1, m.phaseT / C.SINK_MS);
        m.p = Math.min(m.p, 1 - Phaser.Math.Easing.Quadratic.In(k));
        if (k >= 1) m.p = 0;
        break;
      }
    }
    this.renderMole(m);
  }

  /** もぐらの見た目：穴のふちで下を隠し、出ている間は ぷくーっと ふくらむ（インフレ） */
  private renderMole(m: Mole) {
    const h = m.hole;
    const frameH = m.img.frame.height;
    const frameW = m.img.frame.width;
    let k = h.s * (m.kind === 'boss' ? C.BOSS_SCALE : 1) * (m.kind === 'bitty' ? BITTY_TEX : 0.95 * TEX);
    const inflate = m.kind !== 'bitty' && m.phase === 'up' && !m.tutorial ? Math.min(1, m.phaseT / Math.max(1, m.upMs)) : 0;
    if (inflate > 0) k *= 1 + C.INFLATE * inflate;
    // 表情：ふくらんでくると ほっぺが ぷくーっ（見た目だけ）
    if ((m.kind === 'mole' || m.kind === 'gold') && m.phase === 'up') {
      const want = inflate > 0.55 ? `${m.kind}_puff` : m.kind;
      if (m.img.texture.key !== want) m.img.setTexture(want);
    }
    if (m.kind !== 'bitty' && m.tutorial) k *= 1 + 0.04 * Math.sin(this.clock / 180);
    const kx = k * (1 + 0.28 * m.squash);
    const ky = k * (1 - 0.38 * m.squash);
    const show = m.kind === 'bitty' ? BITTY_SHOW : 0.8; // 顔を出しきったとき、見えている割合
    const cropY = h.y + HOLE_RY * h.s * 0.85; // ここより下は穴の中
    const bottom = cropY + frameH * ky * (1 - m.p * show);
    m.img.setPosition(h.x, bottom).setScale(kx, ky);
    const visH = frameH - (bottom - cropY) / ky;
    if (visH <= 1) m.img.setVisible(false);
    else m.img.setVisible(true).setCrop(0, 0, frameW, visH);
    // bittyくんは よろこんで ゆれる
    if (m.kind === 'bitty') m.img.setRotation(m.phase === 'hit' ? Math.sin(m.phaseT / 30) * 0.12 : Math.sin(this.clock / 140) * 0.06);
    else if (m.kind === 'boss' && m.phase === 'up') m.img.setRotation(Math.sin(this.clock / 90) * 0.03);
    else m.img.setRotation(0);
    if (m.flash > 0) m.img.setTintFill(0xffffff).setAlpha(1);
    else m.img.clearTint();
    if (m.aura) {
      const top = bottom - frameH * ky;
      m.aura.setPosition(h.x, (top + cropY) / 2).setScale(k * (m.kind === 'boss' ? 2.4 : 1.7) * (1 + 0.06 * Math.sin(this.clock / 120))).setAlpha(0.55 * m.p);
    }
  }

  private hit(m: Mole, src: Src) {
    const h = m.hole;
    const hx = h.x;
    const hy = h.y - 120 * h.s * (m.kind === 'boss' ? 1.4 : 1);
    if (m.kind === 'bitty') {
      m.img.setTexture('bitty_hurt'); // ×目・なみだ
      this.combo = 0;
      this.bittyHits++;
      this.score = Math.max(0, this.score + C.SCORE_BITTY);
      this.setPhase(m, 'hit');
      m.hitHold = 420;
      m.squash = 1;
      this.hitstopMs = C.HITSTOP_BITTY_MS;
      this.synth?.bitty();
      this.cameras.main.shake(220, 0.008);
      this.vignette.setAlpha(0.8);
      this.tweens.add({ targets: this.vignette, alpha: 0, duration: 600 });
      this.popup(hx, hy - 60, `${C.SCORE_BITTY}`, '#FF6B7A', 84, '#FF2040');
      this.popup(hx, hy - 150, 'いたっ！ bittyくんは みかただよ', '#FFFFFF', 44, '#FF2040');
      this.onoma(hx + 120, hy, 'ボヨン', '#FFB0B8', 64);
      this.dust.explode(8, hx, h.y);
      return;
    }
    if (m.kind === 'boss') {
      m.hp--;
      if (this.boss) this.boss.hp = m.hp;
      this.combo++;
      this.whacked++;
      const pts = C.SCORE_BOSS_HIT * this.mult();
      this.score += pts;
      m.squash = 0.8;
      m.flash = 1;
      this.synth?.bossHit(m.hp);
      this.synth?.pico(this.combo);
      this.stars.explode(5, hx + Phaser.Math.Between(-60, 60), hy);
      this.sparks.explode(10, hx, hy + 40);
      this.ring(hx, hy + 60, 0xd9b8ff, 1.6);
      this.popup(hx + Phaser.Math.Between(-90, 90), hy - 80, `+${pts}`, '#E8D8FF', 64, '#B04DFF');
    this.onoma(hx + Phaser.Math.Between(-150, 150), hy + Phaser.Math.Between(0, 80), 'ポカッ！', '#FFE27A', 70);
      this.cameras.main.shake(90, 0.005);
      this.hitstopMs = C.HITSTOP_BOSS_MS;
      if (m.hp <= 0) this.bossDown(m);
      else {
        m.img.setTexture('boss_hit');
        this.time.delayedCall(140, () => m.hp > 0 && m.img.active && m.img.setTexture('boss'));
      }
      this.afterCombo(hx, hy);
      return;
    }
    // ふつう・きんいろ
    const gold = m.kind === 'gold';
    this.combo++;
    this.whacked++;
    if (gold) this.goldHits++;
    const pts = (gold ? C.SCORE_GOLD : C.SCORE_MOLE) * this.mult();
    this.score += pts;
    this.setPhase(m, 'hit');
    m.squash = 1;
    m.img.setTexture(gold ? 'gold_hit' : 'mole_hit');
    this.hitstopMs = gold ? C.HITSTOP_GOLD_MS : C.HITSTOP_MOLE_MS;
    this.synth?.pico(this.combo);
    if (gold) this.synth?.gold();
    this.stars.explode(gold ? 10 : 6, hx, hy);
    this.coins.explode(gold ? 16 : 3, hx, hy + 30);
    this.sparks.explode(gold ? 24 : 10, hx, hy + 30);
    this.ring(hx, hy + 70, gold ? 0xffe27a : 0xffffff, gold ? 2 : 1.3);
    this.popup(hx, hy - 70, `+${pts}`, gold ? '#FFE27A' : '#FFFFFF', gold ? 96 : 72, gold ? '#FF9A00' : '#FF3F7F');
    this.onoma(hx + Phaser.Math.Between(-110, 110), hy + 20, gold ? 'キラーン！' : 'ピコッ！', gold ? '#FFF2A0' : '#FFFFFF', gold ? 70 : 62);
    this.cameras.main.shake(gold ? 160 : 70, gold ? 0.007 : 0.0035);
    if (gold) {
      this.flashRect.setFillStyle(0xfff2b0, 0.35);
      this.tweens.add({ targets: this.flashRect, fillAlpha: 0, duration: 260 });
    }
    if (m.tutorial) {
      m.tutorial = false;
      this.endTutorial();
    }
    this.afterCombo(hx, hy);
    void src;
  }

  private afterCombo(x: number, y: number) {
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    if (this.combo >= 5 && this.combo % 5 === 0) {
      // コンボの文字は 5つごとだけ（毎回出すと うしろの もぐらが見えなくなる。いまの数は 右上に出ている）
      this.comboPop?.destroy();
      this.comboPop = this.popup(x, y - 150, `${this.combo} コンボ！`, '#FFE27A', 84 + Math.min(24, this.combo / 2), '#FF7A20');
    }
    if (this.combo > 0 && this.combo % C.COMBO_STEP === 0 && this.combo / C.COMBO_STEP < C.COMBO_MAX_MULT) {
      this.synth?.combo(this.combo / C.COMBO_STEP + 1);
      this.tweens.killTweensOf(this.multText);
      this.multText.setScale(1.8);
      this.tweens.add({ targets: this.multText, scale: 1, duration: 380, ease: 'Back.Out' });
    }
    this.tweens.killTweensOf(this.comboText);
    this.comboText.setScale(1.35);
    this.tweens.add({ targets: this.comboText, scale: 1, duration: 200, ease: 'Back.Out' });
  }

  private whiff(h: Hole) {
    this.synth?.bonk();
    this.dust.explode(6, h.x, h.y + 10 * h.s);
  }

  private escaped(m: Mole) {
    const h = m.hole;
    if (m.kind === 'bitty') {
      m.img.setTexture('bitty_happy'); // まもってくれて ありがとう
      this.synth?.kind();
      const heart = this.add.image(h.x, h.y - 160 * h.s, 'heart').setDepth(85).setScale(0.4);
      this.tweens.add({ targets: heart, y: heart.y - 90, scale: 1.1, alpha: { from: 1, to: 0 }, duration: 900, ease: 'Cubic.Out', onComplete: () => heart.destroy() });
      return;
    }
    if (m.kind === 'boss') return;
    m.img.setTexture(`${m.kind}_flee`); // べー（にげる）
    if (this.combo >= 5) this.popup(h.x, h.y - 200 * h.s, 'コンボ とぎれた…', '#C9C2E8', 36, '#6A35E0');
    this.combo = 0;
    this.synth?.escape();
    if (Math.random() < 0.5) this.popup(h.x, h.y - 180 * h.s, 'ねあがり↑', '#FF9DB8', 34, '#E2457E');
  }

  private endTutorial() {
    this.tutorialDone = true;
    this.tutorial = null;
    this.ghost?.text.destroy();
    this.ghost?.arrow.destroy();
    this.ghost = null;
    this.spawnAcc = 400;
    this.banner('スタート！', '#FFFFFF', '#2EC5FF');
    this.ctx.audio.sfx('go');
  }

  // ---------------- ボス ----------------

  private startBoss() {
    this.boss = { phase: 'intro', t: 0, hopT: 0, mole: null, hp: C.BOSS_HP };
    this.ctx.spectator.withdraw('gold');
    for (const m of this.moles) if (m.phase !== 'hit' && m.phase !== 'sink') this.setPhase(m, 'sink');
    this.synth?.bossIn();
    this.banner('ボスもぐら が きた！', '#E8D8FF', '#B04DFF', `${C.BOSS_HP}かい たたいて やっつけろ！`);
    this.cameras.main.shake(700, 0.004);
  }

  private tickBoss(dt: number) {
    const b = this.boss!;
    b.t += dt;
    if (b.phase === 'intro') {
      if (b.t >= 1500 && !this.holes[4].mole) {
        b.phase = 'fight';
        b.t = 0;
        b.hopT = 0;
        b.mole = this.spawn('boss', this.holes[4], 1e9);
        this.cameras.main.shake(200, 0.01);
        this.dust.explode(20, this.holes[4].x, this.holes[4].y);
      }
      return;
    }
    if (b.phase !== 'fight' || !b.mole) return;
    const m = b.mole;
    if (m.hp <= 0) return;
    b.hopT += dt;
    // ときどき別の穴へ ひっこし
    if (m.phase === 'up' && b.hopT >= C.BOSS_HOP_MS) {
      b.hopT = 0;
      this.setPhase(m, 'sink');
    }
    if (m.phase === 'sink' && m.p <= 0) {
      if (b.t >= C.BOSS_MS) {
        this.endBoss(false);
        return;
      }
      const options = this.holes.filter((h) => h !== m.hole && !h.mole);
      const next = options[Math.floor(Math.random() * options.length)] ?? m.hole;
      m.hole.mole = null;
      m.hole = next;
      next.mole = m;
      m.img.setDepth(11 + next.row * 10);
      m.aura?.setDepth(10.5 + next.row * 10);
      this.setPhase(m, 'rise');
      this.synth?.pop();
      this.dust.explode(10, next.x, next.y);
    }
    if (b.t >= C.BOSS_MS && m.phase === 'up') this.setPhase(m, 'sink');
  }

  private bossDown(m: Mole) {
    this.bossKO = true;
    this.score += C.SCORE_BOSS_KO;
    m.img.setTexture('boss_ko');
    this.setPhase(m, 'hit');
    m.hitHold = 1100;
    m.squash = 1;
    this.hitstopMs = C.HITSTOP_KO_MS;
    this.synth?.bossKO();
    const h = m.hole;
    this.coins.explode(40, h.x, h.y - 200);
    this.stars.explode(16, h.x, h.y - 200);
    this.sparks.explode(40, h.x, h.y - 200);
    this.ring(h.x, h.y - 150, 0xd9b8ff, 3.2);
    this.cameras.main.shake(400, 0.014);
    this.flashRect.setFillStyle(0xffffff, 0.6);
    this.tweens.add({ targets: this.flashRect, fillAlpha: 0, duration: 380 });
    this.banner('ボス げきたい！', '#FFE27A', '#FF7A20', `+${C.SCORE_BOSS_KO}`);
    this.time.delayedCall(1200, () => !this.disposed && this.endBoss(true));
  }

  private endBoss(ko: boolean) {
    const b = this.boss;
    if (!b || b.phase === 'done') return;
    b.phase = 'done';
    if (b.mole && b.mole.phase !== 'sink') this.setPhase(b.mole, 'sink');
    b.mole = null;
    if (!ko) {
      this.banner('にげられた…', '#C9C2E8', '#6A35E0');
      this.combo = 0;
    }
    if (this.state === 'play') this.ctx.spectator.offer({ itemId: 'gold', label: this.goldLabel(), sats: this.goldSats(), icon: '🌟' });
    this.spawnAcc = 0;
  }

  private startRush() {
    this.synth?.rush();
    this.banner('もぐらラッシュ！', '#FFE27A', '#FF3F7F', 'とくてん ×2！ たたきまくれ！');
    this.cameras.main.shake(300, 0.006);
  }

  // ---------------- 演出 ----------------

  private ring(x: number, y: number, tint: number, scale: number) {
    const r = this.add.image(x, y, 'ring').setDepth(62).setTint(tint).setScale(0.2 * scale).setBlendMode(Phaser.BlendModes.ADD);
    r.setScale(r.scaleX, r.scaleY * 0.45);
    this.tweens.add({ targets: r, scaleX: scale, scaleY: scale * 0.45, alpha: 0, duration: 320, ease: 'Cubic.Out', onComplete: () => r.destroy() });
  }

  private popup(x: number, y: number, text: string, color: string, size: number, glow = '#FF3F7F') {
    const t = this.add.text(x, y, text, glowStyle(size, color, glow)).setOrigin(0.5).setDepth(86).setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 140, ease: 'Back.Out' });
    // 小さい文字（ふつうの +10 など）は すぐ消す：うしろの列の もぐらを かくさないように
    const short = size < 80;
    this.tweens.add({ targets: t, y: y - (short ? 60 : 70), alpha: 0, delay: short ? 240 : 380, duration: short ? 360 : 520, ease: 'Cubic.In', onComplete: () => t.destroy() });
    return t;
  }

  /** 「ピコッ！」などの音の文字（たたいたところに一瞬） */
  private onoma(x: number, y: number, text: string, color: string, size = 64) {
    const t = this.add
      .text(x, y, text, textStyle(size, color, { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 10 }))
      .setOrigin(0.5)
      .setDepth(87)
      .setRotation(Phaser.Math.FloatBetween(-0.3, 0.3))
      .setScale(1.6);
    this.tweens.add({ targets: t, scale: 1, duration: 90, ease: 'Quad.Out' });
    this.tweens.add({ targets: t, alpha: 0, scale: 1.15, delay: 220, duration: 200, onComplete: () => t.destroy() });
  }

  private banner(text: string, color: string, glow: string, sub?: string) {
    this.tweens.killTweensOf([this.bannerText, this.bannerSub]);
    this.bannerText.setAlpha(0);
    // 光る大きな文字は 作るのに数ms かかるので、文字ごとに1回だけ作って使いまわす（あそびかたの間に 作っておく）
    this.bannerText = this.bannerFor(text, color, glow);
    this.bannerText.setAlpha(1).setScale(2.2);
    this.tweens.add({ targets: this.bannerText, scale: 1, duration: 260, ease: 'Back.Out' });
    this.tweens.add({ targets: this.bannerText, alpha: 0, delay: 1100, duration: 400 });
    this.bannerSub.setText(sub ?? '').setAlpha(sub ? 1 : 0);
    if (sub) this.tweens.add({ targets: this.bannerSub, alpha: 0, delay: 1300, duration: 400 });
  }

  private bannerCache = new Map<string, Txt>();
  private bannerFor(text: string, color: string, glow: string): Txt {
    const key = `${text}|${color}|${glow}`;
    let t = this.bannerCache.get(key);
    if (!t) {
      t = this.add.text(W / 2, H / 2 - 40, text, glowStyle(text.length > 8 ? 130 : 160, color, glow)).setOrigin(0.5).setDepth(94).setAlpha(0);
      this.bannerCache.set(key, t);
    }
    return t;
  }

  /** あそびかたの間に 1フレーム1つずつ 先に作っておく（プレイ中に かくつかない） */
  private warmQueue: (() => void)[] = [];
  private queueWarm() {
    const B: [string, string, string][] = [
      ['スタート！', '#FFFFFF', '#2EC5FF'],
      ['ボスもぐら が きた！', '#E8D8FF', '#B04DFF'],
      ['ボス げきたい！', '#FFE27A', '#FF7A20'],
      ['にげられた…', '#C9C2E8', '#6A35E0'],
      ['もぐらラッシュ！', '#FFE27A', '#FF3F7F'],
      ['つづき！', '#FFFFFF', '#2EC5FF'],
      ['タイムアップ！', '#FFFFFF', '#FF3F7F'],
    ];
    for (const [t, c, g] of B) this.warmQueue.push(() => this.bannerFor(t, c, g));
  }

  private toast(text: string) {
    const t = this.add.text(W / 2, 270, text, textStyle(48, '#FFE27A')).setOrigin(0.5).setDepth(95).setAlpha(0);
    this.tweens.add({ targets: t, alpha: 1, y: 250, duration: 200 });
    this.tweens.add({ targets: t, alpha: 0, delay: 2200, duration: 400, onComplete: () => t.destroy() });
  }

  private startCountdown() {
    this.countdownMs = C.RESUME_COUNTDOWN_MS;
    this.lastCountSec = 0;
  }

  private tickCountdown(dt: number) {
    this.countdownMs -= dt;
    const sec = Math.ceil(this.countdownMs / 1000);
    if (sec !== this.lastCountSec) {
      this.lastCountSec = sec;
      this.tweens.killTweensOf(this.bigCount);
      if (sec > 0) {
        this.ctx.audio.sfx('countdown');
        this.bigCount.setText(String(sec)).setAlpha(1).setScale(1.4);
        this.tweens.add({ targets: this.bigCount, scale: 1, duration: 300, ease: 'Back.Out' });
      } else {
        this.ctx.audio.sfx('go');
        this.bigCount.setAlpha(0);
        this.banner('つづき！', '#FFFFFF', '#2EC5FF');
      }
    }
    if (this.countdownMs <= 0) {
      this.countdownMs = 0;
      this.gesture.reset();
    }
  }

  // ---------------- カメラの前から いなくなったら ----------------

  private checkAway(now: number) {
    const camGame = this.cameraState === 'on' && this.camPlayed && this.lastInput === 'cam';
    if (!this.away) {
      if (camGame && this.countdownMs <= 0 && now - this.personSeenAt > C.AWAY_MS) this.goAway();
    } else if (now - this.personSeenAt < 200 && now - this.personBackAt > C.BACK_MS) {
      this.comeBack();
    }
  }

  private goAway() {
    this.away = true;
    this.gesture.reset();
    const c = this.add.container(0, 0).setDepth(96);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0b0620, 0.72));
    c.add(this.add.text(W / 2, H / 2 - 150, '📷', textStyle(150)).setOrigin(0.5));
    c.add(this.add.text(W / 2, H / 2 + 20, 'カメラの まえに もどってね', glowStyle(96, '#FFFFFF', '#2EC5FF')).setOrigin(0.5));
    c.add(this.add.text(W / 2, H / 2 + 150, '（キーを おしても つづけられるよ）', textStyle(44, '#C9D3EE')).setOrigin(0.5));
    this.awayPanel = c;
  }

  private comeBack() {
    if (!this.away) return;
    this.away = false;
    this.awayPanel?.destroy();
    this.awayPanel = null;
    if (this.state === 'play') this.startCountdown();
  }

  // ---------------- あそびかた ----------------

  private card(c: Phaser.GameObjects.Container, x: number, color: number) {
    const g = this.add.graphics();
    g.fillStyle(0x160a2e, 0.78).fillRoundedRect(x - 280, 250, 560, 650, 40);
    g.lineStyle(6, color, 0.95).strokeRoundedRect(x - 280, 250, 560, 650, 40);
    g.lineStyle(16, color, 0.2).strokeRoundedRect(x - 287, 243, 574, 664, 47);
    c.add(g);
  }

  private miniHole(c: Phaser.GameObjects.Container, x: number, y: number, s: number, tex: string, show = 0.8) {
    c.add(this.add.image(x, y, 'hole_back').setOrigin(0.5, HOLE_CY / HOLE_H).setScale(s * TEX));
    const img = this.add.image(x, y, tex).setOrigin(0.5, 1);
    const k = s * (tex === 'bitty' ? BITTY_TEX : 0.95 * TEX);
    const cropY = y + HOLE_RY * s * 0.85;
    const fh = img.frame.height;
    const bottom = cropY + fh * k * (1 - show);
    img.setScale(k).setPosition(x, bottom).setCrop(0, 0, img.frame.width, fh - (bottom - cropY) / k);
    c.add(img);
    c.add(this.add.image(x, y, 'hole_lip').setOrigin(0.5, HOLE_CY / HOLE_H).setScale(s * TEX));
    return img;
  }

  private showHowto() {
    const c = this.add.container(0, 0).setDepth(100);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0b0620, 0.8));
    c.add(this.add.text(W / 2, 140, 'インフレもぐらたたき', glowStyle(108, '#FFE0A8', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5));

    // 左：てを ふりおろして たたく（動く絵）
    const lx = W / 2 - 600;
    this.card(c, lx, 0x2ec5ff);
    const armG = this.add.graphics();
    c.add(armG);
    const mole = this.miniHole(c, lx + 80, 560, 0.8, 'mole');
    const hammer = this.add.image(lx + 80, 470, 'hammer1').setOrigin(0.5, HAMMER_GRIP_Y / HAMMER_H).setScale(0.75 * TEX);
    c.add(hammer);
    const stars = [0, 1, 2].map(() => this.add.image(lx, 400, 'star').setVisible(false));
    c.add(stars);
    c.add(this.add.text(lx, 720, 'てを ふりおろして\nもぐらを たたけ！', textStyle(50)).setOrigin(0.5));
    c.add(this.add.text(lx, 840, 'キー：1〜9 ／ やじるし＋スペース', textStyle(30, '#BFF0FF', { strokeThickness: 5 })).setOrigin(0.5));

    // 中：bittyくんは たたかない
    const mx = W / 2;
    this.card(c, mx, 0x7cff9a);
    const bitty = this.miniHole(c, mx, 560, 0.95, 'bitty', BITTY_SHOW);
    this.tweens.add({ targets: bitty, angle: { from: -6, to: 6 }, duration: 300, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    c.add(this.add.text(mx + 150, 360, '✖', glowStyle(130, '#FF4D5E', '#FF2040')).setOrigin(0.5));
    c.add(this.add.text(mx, 730, 'bittyくんは\nたたいちゃ ダメ！', textStyle(50, '#B8FFC8')).setOrigin(0.5));
    c.add(this.add.text(mx, 840, `たたくと ${C.SCORE_BITTY}てん`, textStyle(34, '#FF9DA8', { strokeThickness: 5 })).setOrigin(0.5));

    // 右：きんいろ・ボス
    const rx = W / 2 + 600;
    this.card(c, rx, 0xffd23f);
    this.miniHole(c, rx - 110, 560, 0.7, 'gold');
    this.miniHole(c, rx + 105, 590, 0.85, 'boss');
    c.add(this.add.text(rx, 730, 'きんいろ・ボスは\nだいチャンス！', textStyle(50, '#FFE27A')).setOrigin(0.5));
    c.add(this.add.text(rx, 840, `きんいろ +${C.SCORE_GOLD}／ボスは なんども`, textStyle(32, '#FFE9A8', { strokeThickness: 5 })).setOrigin(0.5));

    c.add(this.add.text(W / 2, 968, `⏱ ${C.PLAY_MS / 1000}びょう ・ さいごの ${C.RUSH_MS / 1000}びょうは もぐらラッシュ！`, textStyle(46)).setOrigin(0.5));
    const bar = this.add.graphics();
    c.add(bar);
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 220 });
    this.howto = c;
    this.howtoAnim = { hammer, mole, t: 0, hx: lx + 80, hy: 478, stars, bar, armG, px: lx - 190, py: 440 };
    this.howtoT = 0;
  }

  private tickHowto(dt: number) {
    this.howtoT += dt;
    if (this.howtoT >= C.HOWTO_MS) this.startPlay();
  }

  private animateHowto(dt: number) {
    const a = this.howtoAnim;
    if (!a) return;
    a.t += dt;
    const cyc = 1100;
    const u = (a.t % cyc) / cyc;
    // ふりかぶる → たたく → もぐらが つぶれる
    let ang: number;
    if (u < 0.45) ang = IDLE_A + 0.25 * Math.sin((u / 0.45) * Math.PI);
    else if (u < 0.55) ang = lerp(IDLE_A, SLAM_A, Phaser.Math.Easing.Cubic.In((u - 0.45) / 0.1));
    else if (u < 0.7) ang = SLAM_A;
    else ang = lerp(SLAM_A, IDLE_A, (u - 0.7) / 0.3);
    const s = 0.75;
    a.hammer.setPosition(a.hx + GRIP.x * s, a.hy + GRIP.y * s).setRotation(ang);
    // 人の絵：うでを 上から 下へ ふりおろす（ハンマーと同じ動き）
    const down = clamp((IDLE_A + 0.25 - ang) / (IDLE_A + 0.25 - SLAM_A), 0, 1);
    const g = a.armG;
    g.clear();
    const { px, py } = a;
    const col = 0xbff0ff;
    g.fillStyle(col, 1).fillCircle(px, py - 58, 28);
    g.lineStyle(16, col, 1);
    g.lineBetween(px, py - 26, px, py + 92);
    g.lineBetween(px, py + 92, px - 30, py + 178);
    g.lineBetween(px, py + 92, px + 30, py + 178);
    g.lineBetween(px, py, px - 36, py + 80);
    const th = lerp(-1.15, 0.55, down);
    const ex = px + Math.cos(th) * 92;
    const ey = py + Math.sin(th) * 92;
    g.lineBetween(px, py, ex, ey);
    g.fillStyle(0xffffff, 1).fillCircle(ex, ey, 15);
    // ふりの線
    g.lineStyle(6, 0xffe27a, 0.8);
    g.beginPath();
    g.arc(px, py, 128, -1.1, 0.4, false);
    g.strokePath();
    const ax = px + Math.cos(0.4) * 128;
    const ay = py + Math.sin(0.4) * 128;
    g.fillStyle(0xffe27a, 0.9).fillTriangle(ax + 14, ay - 8, ax - 14, ay - 4, ax + 2, ay + 18);
    const hit = u >= 0.55 && u < 0.8;
    a.mole.setTexture(hit ? 'mole_hit' : 'mole');
    const sq = hit ? 1 - (u - 0.55) / 0.25 : 0;
    const k = 0.85 * 0.95 * TEX;
    a.mole.setScale(k * (1 + 0.25 * sq), k * (1 - 0.35 * sq));
    a.stars.forEach((st, i) => {
      const ang2 = -Math.PI / 2 + (i - 1) * 0.9 + a.t / 300;
      st.setVisible(hit).setPosition(a.hx + Math.cos(ang2) * 110, a.hy - 30 + Math.sin(ang2) * 40).setScale(0.8);
    });
    if (u >= 0.55 && u - dt / cyc < 0.55) this.synth?.pico(1);
    // 自動で始まるまでのゲージ
    const p = Math.min(1, this.howtoT / C.HOWTO_MS);
    a.bar.clear();
    a.bar.fillStyle(0xffffff, 0.15).fillRoundedRect(W / 2 - 300, 1020, 600, 16, 8);
    // はばが 角の丸みより小さいと Phaser の角丸の計算が こわれて重くなる（数ms〜十数ms）ので 丸みを はばに合わせる
    if (600 * p >= 1) a.bar.fillStyle(0xf7931a, 1).fillRoundedRect(W / 2 - 300, 1020, 600 * p, 16, Math.min(8, 300 * p));
  }

  // ---------------- 表示の更新 ----------------

  private updateHammers(dt: number, now: number) {
    const ring = this.ringG;
    ring.clear();
    const playing = this.state === 'play' || this.state === 'howto';
    const show: Record<Src, boolean> = {
      h0: playing && now - this.hammers.h0.seenAt < 400,
      h1: playing && now - this.hammers.h1.seenAt < 400,
      key: playing && this.state === 'play' && (this.lastInput === 'key' || (this.cameraState !== 'on' && this.lastInput !== 'mouse')),
      mouse: playing && now - this.mouseAt < 2500 && this.lastInput === 'mouse',
    };
    if (show.key) {
      const h = this.holes[this.kbSel];
      this.hammers.key.tx = h.x;
      this.hammers.key.ty = h.y - 40 * h.s;
    }
    for (const src of ['h0', 'h1', 'key', 'mouse'] as Src[]) {
      const hm = this.hammers[src];
      hm.slamT += dt;
      if (!show[src]) {
        hm.img.setVisible(false);
        continue;
      }
      const k = 1 - Math.pow(0.0001, dt / 1000); // なめらかに追いかける
      // カメラ側で ぶれを取るようになったので、手の ハンマーは 速めに追いかける（遅れて見えないように）
      const follow = Math.min(1, k * (src === 'key' ? 2.5 : 2.4));
      hm.x = lerp(hm.x, hm.tx, follow);
      hm.y = lerp(hm.y, hm.ty, follow);
      const t = hm.slamT;
      const idle = IDLE_A + 0.35 * hm.charge;
      let a: number;
      if (t < 60) a = lerp(idle, SLAM_A, Phaser.Math.Easing.Cubic.In(t / 60));
      else if (t < 150) a = SLAM_A;
      else if (t < 330) a = lerp(SLAM_A, idle, Phaser.Math.Easing.Cubic.Out((t - 150) / 180));
      else a = idle + Math.sin(this.clock / 260) * 0.04;
      const sc = hm.scale;
      hm.img
        .setVisible(true)
        .setPosition(hm.x + GRIP.x * sc * hm.side, hm.y + GRIP.y * sc)
        .setRotation(a * hm.side)
        .setScale(sc * TEX * (t < 150 ? 1.06 : 1), sc * TEX * (t < 150 ? 0.94 : 1));
      // ねらいの輪（ここをたたく）
      if (src !== 'key' || this.lastInput === 'key' || this.cameraState !== 'on') {
        const hole = this.holes[src === 'key' ? this.kbSel : holeAt(hm.x, hm.y)];
        const rr = 70 * hole.s;
        const target = hole.mole && this.hittable(hole.mole);
        ring.lineStyle(8, hm.color, target ? 0.95 : 0.5);
        ring.strokeEllipse(hm.x, hm.y, rr * 2, rr * 0.9);
        ring.fillStyle(hm.color, target ? 0.25 : 0.1);
        ring.fillEllipse(hm.x, hm.y, rr * 2, rr * 0.9);
        if (src === 'h0' || src === 'h1') {
          ring.lineStyle(10, hm.color, 0.9);
          ring.beginPath();
          ring.arc(hm.x, hm.y, rr * 0.55, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, hm.charge), false);
          ring.strokePath();
        }
      }
    }
    // キーの番号の目立たせかた
    for (const h of this.holes) h.key.setAlpha(this.lastInput === 'key' || this.cameraState !== 'on' ? (h.i === this.kbSel && show.key ? 1 : 0.75) : 0.35);
  }

  private updateHud(dt: number, now: number) {
    // 点数は少しずつ追いつく
    if (this.shownScore !== this.score) {
      const d = this.score - this.shownScore;
      this.shownScore += Math.sign(d) * Math.max(1, Math.ceil(Math.abs(d) * Math.min(1, dt / 90)));
      if (Math.abs(this.score - this.shownScore) < 1) this.shownScore = this.score;
    }
    this.scoreText.setText(String(this.shownScore));
    this.timeText.setText(String(Math.ceil(this.remainMs / 1000)));
    const rush = this.state === 'play' && this.isRush();
    this.timeText.setColor(rush ? '#FF9DB8' : '#FFFFFF');
    this.comboText.setText(String(this.combo));
    const mult = this.state === 'play' ? this.mult() : 1;
    this.multText.setText(`×${mult}`).setColor(mult >= 4 ? '#FF9DF0' : mult >= 2 ? '#FFE27A' : '#C9C2E8');
    // ラッシュの赤い光
    this.rushGlow.setFillStyle(0xff2050, rush ? 0.14 + 0.1 * Math.sin(this.clock / 110) : 0);
    this.rushText.setVisible(rush).setScale(1 + 0.06 * Math.sin(this.clock / 90));

    // ボスの体力
    const b = this.boss;
    this.bossBar.clear();
    if (b && b.phase === 'fight' && this.state === 'play') {
      const w = 640;
      const x = W / 2 - w / 2;
      const y = 236;
      this.bossBar.fillStyle(0x160a2e, 0.85).fillRoundedRect(x - 8, y - 8, w + 16, 44, 16);
      this.bossBar.fillStyle(0x3a2070, 1).fillRoundedRect(x, y, w, 28, 12);
      const p = Math.max(0, b.hp) / C.BOSS_HP;
      // たおした直後（のこり0）に はば0.01・角丸12 で描くと 角丸の計算が こわれて 1フレーム 十数ms かかっていた
      if (w * p >= 1) this.bossBar.fillStyle(p > 0.3 ? 0xb04dff : 0xff4d7a, 1).fillRoundedRect(x, y, w * p, 28, Math.min(12, (w * p) / 2));
      const tl = Math.max(0, Math.ceil((C.BOSS_MS - b.t) / 1000));
      this.bossLabel.setVisible(true).setText(`ボスもぐら　あと ${Math.max(0, b.hp)}かい（${tl}びょう）`);
    } else this.bossLabel.setVisible(false);

    // ヒント
    let hint = '';
    if (this.state === 'play' && !this.away) {
      if (this.ghost && this.tutorial) {
        const camHint = this.cameraState === 'on' && this.lastInput !== 'key' && this.lastInput !== 'mouse';
        this.ghost.text.setText(camHint ? 'てを ふりおろして パン！' : 'まんなか（5）を たたこう！');
        this.ghost.arrow.setY(this.holes[4].y - 255 + Math.sin(this.clock / 150) * 12);
      }
      if (this.cameraState === 'on' && this.lastInput !== 'key' && this.lastInput !== 'mouse') {
        if (now - this.personSeenAt > 1000) hint = 'カメラの まえに たってね';
        else if (now - this.handSeenAt > 1500) hint = '✋ てを あげて たたこう！';
      }
    }
    this.hintText.setText(hint);
    const bossOn = !!this.boss && this.boss.phase !== 'done';
    this.kbHint.setVisible(this.cameraState !== 'on' && this.state === 'play' && !hint && !bossOn && !rush && this.tutorialDone);
    if (rush) hint = '';
    this.hintText.setText(hint);
    this.hintText.setVisible(!bossOn);
  }

  private drawCamPreview(now: number) {
    const on = this.cameraState === 'on' && this.state !== 'end';
    const cw = WhackScene.CAM_W;
    const ch = WhackScene.CAM_H;
    this.camImg.setVisible(on);
    this.camFrameG.setVisible(on);
    this.camLabel.setVisible(on);
    if (!on || !this.camTex) return;
    const present = now - this.personSeenAt < 500;
    const fg = this.camFrameG;
    const px = 36;
    const py = 172;
    fg.clear();
    fg.fillStyle(0x000000, 0.4).fillRoundedRect(px - 6, py - 6 + 6, cw + 12, ch + 12, 14);
    fg.fillStyle(present ? 0x2ecc71 : 0x6b7398, 1).fillRoundedRect(px - 6, py - 6, cw + 12, ch + 12, 14);
    this.camLabel.setText(present ? 'カメラ OK！' : 'カメラの まえに たってね').setColor(present ? '#9CFFC0' : '#FFFFFF');
    const c = this.camTex.getContext();
    c.fillStyle = '#0b0f2a';
    c.fillRect(0, 0, cw, ch);
    const v = this.video;
    if (v && v.readyState >= 2) {
      c.save();
      c.globalAlpha = 0.85;
      c.translate(cw, 0);
      c.scale(-1, 1);
      c.drawImage(v, 0, 0, cw, ch);
      c.restore();
    }
    const lm = this.lastFrame?.person?.landmarks;
    if (lm && present) {
      // リーチの箱（9マス）：この中で手を動かすと、画面の穴に届く
      const b = this.g.box;
      if (b) {
        c.strokeStyle = 'rgba(255,226,122,0.9)';
        c.lineWidth = 2;
        c.setLineDash([6, 4]);
        c.strokeRect(b.x0 * cw, b.y0 * ch, (b.x1 - b.x0) * cw, (b.y1 - b.y0) * ch);
        c.setLineDash([]);
        c.strokeStyle = 'rgba(255,226,122,0.35)';
        for (let i = 1; i < 3; i++) {
          const x = (b.x0 + ((b.x1 - b.x0) * i) / 3) * cw;
          const y = (b.y0 + ((b.y1 - b.y0) * i) / 3) * ch;
          c.beginPath();
          c.moveTo(x, b.y0 * ch);
          c.lineTo(x, b.y1 * ch);
          c.moveTo(b.x0 * cw, y);
          c.lineTo(b.x1 * cw, y);
          c.stroke();
        }
      }
      const P = (i: number) => [lm[i].x * cw, lm[i].y * ch] as const;
      c.strokeStyle = 'rgba(255,255,255,0.85)';
      c.lineWidth = 3;
      c.lineCap = 'round';
      for (const [a, bb] of [
        [11, 12],
        [11, 13],
        [13, 15],
        [12, 14],
        [14, 16],
        [11, 23],
        [12, 24],
        [23, 24],
      ]) {
        if (lm[a].visibility < 0.5 || lm[bb].visibility < 0.5) continue;
        c.beginPath();
        c.moveTo(...P(a));
        c.lineTo(...P(bb));
        c.stroke();
      }
      for (const h of this.g.hands) {
        c.fillStyle = h.side === 0 ? '#2EC5FF' : '#FF5A3C';
        c.beginPath();
        c.arc(h.camX * cw, h.camY * ch, 7, 0, Math.PI * 2);
        c.fill();
      }
    }
    this.camTex.refresh();
  }

  // ---------------- おしまい ----------------

  private async finish() {
    if (this.state !== 'play') return;
    this.state = 'timeup';
    this.ctx.spectator.withdraw('gold');
    this.synth?.buzzer();
    this.bigCount.setAlpha(0);
    for (const m of this.moles) if (m.phase !== 'sink') this.setPhase(m, 'sink');
    this.banner('タイムアップ！', '#FFFFFF', '#FF3F7F');
    // もぐらが引っこむのを見せる（update の simulate は止まるので、ここで動かす）
    const ev = this.time.addEvent({
      delay: 16,
      loop: true,
      callback: () => {
        for (const m of this.moles) this.stepMole(m, 16);
      },
    });
    await this.wait(1300);
    ev.remove();
    if (this.disposed) return;
    for (const m of this.moles) {
      m.img.destroy();
      m.aura?.destroy();
    }
    this.moles = [];
    await this.showEnd();
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.time.delayedCall(ms, () => r()));
  }

  private async showEnd() {
    this.state = 'end';
    const finalScore = this.score;
    const c = this.add.container(0, 0).setDepth(110);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0b0620, 0.76));
    const pg = this.add.graphics();
    pg.fillStyle(0x160a2e, 0.9).fillRoundedRect(W / 2 - 580, 150, 1160, 800, 48);
    pg.lineStyle(6, 0xf7931a, 0.95).strokeRoundedRect(W / 2 - 580, 150, 1160, 800, 48);
    pg.lineStyle(20, 0xf7931a, 0.18).strokeRoundedRect(W / 2 - 590, 140, 1180, 820, 56);
    c.add(pg);
    const title = this.add.text(W / 2, 240, 'けっか', glowStyle(96, '#FFFFFF', '#2EC5FF')).setOrigin(0.5).setScale(0.3);
    c.add(title);
    this.tweens.add({ targets: title, scale: 1, duration: 300, ease: 'Back.Out' });
    const scoreT = this.add.text(W / 2, 420, '0', glowStyle(180, '#FFE0A8', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5);
    c.add(scoreT);
    // 数字は1行、ほめる言葉は もう1行（4行だと 2m 先から読みにくい）
    const badges: string[] = [];
    if (this.bossKO) badges.push('ボス げきたい！');
    if (this.bittyHits === 0) badges.push('bittyくんを まもった！');
    const lines = [`もぐら ${this.whacked}ひき ・ さいだい ${this.maxCombo}コンボ`];
    if (badges.length) lines.push(badges.join('  '));
    const statsT = this.add.text(W / 2, 600, lines.join('\n'), textStyle(46, '#E8E0FF', { lineSpacing: 10, align: 'center' })).setOrigin(0.5).setAlpha(0);
    c.add(statsT);
    const rank = [...C.RANKS].reverse().find((r) => finalScore >= r.min) ?? C.RANKS[0];
    const rankT = this.add.text(W / 2, 760, rank.title, glowStyle(84, rank.color, rank.color)).setOrigin(0.5).setAlpha(0);
    c.add(rankT);
    // 「もう1回」と思える一言：ランキングの位置か、つぎの称号まで あと何点か
    const nextRank = C.RANKS.find((r) => r.min > finalScore);
    const hookT = this.add.text(W / 2, 872, nextRank ? `あと ${nextRank.min - finalScore}てんで「${nextRank.title}」！` : 'さいこうの しょうごう！ すごい！', textStyle(46, '#FFF4D6')).setOrigin(0.5).setAlpha(0);
    c.add(hookT);
    void Promise.race([this.ctx.ranking.top(10), new Promise<null>((r) => setTimeout(() => r(null), 1500))])
      .then((top) => {
        if (!top || this.disposed || !hookT.active) return;
        const pos = top.filter((e) => e.score > finalScore).length + 1;
        if (pos <= 10 && finalScore > 0) hookT.setText(pos === 1 ? 'きょうの 1い！ すごい！' : `きょうの ランキング ${pos}い！`).setColor('#FFE27A');
        else if (top.length >= 10) hookT.setText(`あと ${top[9].score - finalScore + 1}てんで ランキング いり！`);
      })
      .catch(() => {});
    const b = this.add.image(W - 250, H - 230, 'bitty_happy').setScale(1.05 * BITTY_TEX);
    c.add(b);
    this.tweens.add({ targets: b, y: H - 270, yoyo: true, repeat: -1, duration: 380, ease: 'Sine.InOut' });
    const mo = this.add.image(250, H - 120, 'mole_hit').setScale(0.9 * TEX).setOrigin(0.5, 1);
    c.add(mo);
    this.tweens.add({ targets: mo, angle: { from: -5, to: 5 }, yoyo: true, repeat: -1, duration: 200 });

    const counter = { v: 0 };
    let lastShown = -1;
    this.tweens.add({
      targets: counter,
      v: finalScore,
      duration: Math.min(1600, 400 + finalScore * 0.6),
      ease: 'Cubic.Out',
      onUpdate: () => {
        const v = Math.round(counter.v);
        if (v !== lastShown) {
          lastShown = v;
          scoreT.setText(String(v));
          this.synth?.count(Math.floor(v / 10));
        }
      },
      onComplete: () => {
        if (this.disposed) return;
        scoreT.setText(String(finalScore));
        this.synth?.fanfare();
        this.ctx.audio.sfx('score');
        this.tweens.add({ targets: scoreT, scale: { from: 1.3, to: 1 }, duration: 300, ease: 'Back.Out' });
        this.tweens.add({ targets: statsT, alpha: 1, duration: 250 });
        rankT.setScale(2);
        this.tweens.add({ targets: rankT, alpha: 1, scale: 1, duration: 350, ease: 'Back.Out' });
        this.tweens.add({ targets: hookT, alpha: 1, delay: 450, duration: 300 });
        this.confetti.start();
        this.time.delayedCall(1800, () => this.confetti.active && this.confetti.stop());
        this.sparks.explode(40, W / 2, 420);
      },
    });

    await this.wait(C.END_SHOW_MS);
    if (this.disposed) return;
    try {
      await this.ctx.ranking.submit(finalScore, { whacked: this.whacked, maxCombo: this.maxCombo, boss: this.bossKO, bitty: this.bittyHits });
    } catch (e) {
      console.error('[bitty-whack] ranking', e);
    }
    if (this.disposed) return;
    this.ctx.exit({ score: finalScore });
  }
}
