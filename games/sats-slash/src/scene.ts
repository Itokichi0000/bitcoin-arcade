// satsスラッシュ本体（Phaser 3）。
// 流れ：操作説明（3秒）→ 練習コイン → プレイ（60秒、最後の10秒はラストラッシュ）→ タイムアップ → 結果 → ランキング → ctx.exit()
//       ライフが0になったら「つづける？」（10秒）→ 払えばライフ+1で続き（残り時間はそのまま）
// 動き（コイン・タイマー・出現）はすべて update() の中で自前で進めるので、止めるのは簡単：
//   - pause() 中は update() が何もしない（Phaser のループも止まる）
//   - resume() 後は3秒カウントダウンの間も何も進めない
//   - 切った瞬間の「ヒットストップ」の間も、コインとタイマーは進めない（切る判定だけ続ける）
import Phaser from 'phaser';
import type { CameraFrame, GameContext, GameModule } from '@bg/types';
import { fonts } from '@bg/ui';
// 共通キャラ bitty くんの 3D 版（512×512、足もとは下から 8%）
import bittyHappyUrl from '../../../packages/ui/assets/bitty3d/front-happy.webp';
import bittyIdleUrl from '../../../packages/ui/assets/bitty3d/front-idle.webp';
import { BOMB_TEX, SIGNS, coinFrame, makeTextures, preloadArt } from './art';
import * as C from './config';
import { Synth } from './sfx';
import { HandTracker, Stroke, type Pt, type Swipe, type TrailPoint, segmentHitsCircle } from './slice';

type State = 'howto' | 'play' | 'continue' | 'end';
type Kind = 'coin' | 'gold' | 'bomb';
export type CameraState = 'loading' | 'on' | 'off';
type Img = Phaser.GameObjects.Image;

interface Item {
  kind: Kind;
  root: Phaser.GameObjects.Container;
  face: Img | null; // コインの面（爆弾は本体）
  glow: Img | null; // ₿コインの後光／爆弾の赤い気配
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number; // 傾きの回る速さ
  flip: number; // 表裏の回転の角度
  flipV: number;
  r: number;
  dead: boolean;
  hover: number; // 練習コイン：てっぺんで浮いている残り時間
  age: number;
}

interface Debris {
  obj: Img;
  vx: number;
  vy: number;
  spin: number;
  life: number;
  max: number;
}

interface Hooks {
  isPaused(): boolean;
}

const W = 1920;
const H = 1080;
const INK = '#0A0618';
const ORANGE = '#F7931A';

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

// 光る文字（ネオン）
// （ぼかしがキャンバスの端で切れて四角く見えないよう、ぼかしの分だけ余白をとる）
const glowStyle = (size: number, color: string, glow: string, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) => {
  const blur = Math.round(size * 0.3);
  return textStyle(size, color, {
    shadow: { offsetX: 0, offsetY: 0, color: glow, blur, fill: true, stroke: true },
    padding: { x: blur * 2, y: blur * 2 },
    ...extra,
  });
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function lerpColor(a: number, b: number, t: number) {
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, t));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, t));
  const bl = Math.round(lerp(a & 255, b & 255, t));
  return (r << 16) | (g << 8) | bl;
}
// 刃の軌跡の色：しっぽ（むらさき）→ まんなか（オレンジ）→ 先（きいろ）
function bladeColor(k: number) {
  return k < 0.5 ? lerpColor(0x9b2cff, 0xff4fa0, k / 0.5) : lerpColor(0xff4fa0, 0xffb020, (k - 0.5) / 0.5);
}

export class SlashScene extends Phaser.Scene {
  private state: State = 'howto';
  private remainMs = C.PLAY_MS;
  private simMs = 0; // プレイが進んだ時間（止まっている間は増えない）
  private countdownMs = 0;
  private lastCountSec = 0;
  private spawnAcc = 0;
  private feverUntil = 0; // 観客の「フィーバーを起こす」（simMs 基準）
  private wasFever = false;
  private wasRush = false;
  private lastTickSec = 0;
  private score = 0;
  private shownScore = 0;
  private lives = C.LIVES;
  private coinsCut = 0;
  private combo = { count: 0, last: -1e9, x: 0, y: 0 };
  private maxCombo = 0;
  private busy = false; // 支払い中
  private continueLeftMs = 0;
  private cameraState: CameraState = 'loading';
  private noHandMs = 0;
  private disposed = false;
  private ready = false;
  private hitstopMs = 0;
  private bombGraceUntil = 0; // この時刻（simMs）までは爆弾に当たらない
  private tutorial: Item | null = null;
  private tutorialDone = false;
  private lastFast: Record<string, number> = {};
  private comboShow: { n: number; x: number; y: number } | null = null;
  private popPool = new Map<string, Phaser.GameObjects.Text[]>();
  private fxObjs: Phaser.GameObjects.GameObject[] = [];
  private mouseHover: { x: number; y: number; t: number } | null = null;

  private items: Item[] = [];
  private debris: Debris[] = [];
  private hands = new HandTracker(C.CUT_SPEED_HAND);
  private mouse = new Stroke('mouse', C.CUT_SPEED_MOUSE);
  private keys = new Stroke('keys', C.CUT_SPEED_KEYS);
  // やじるしキーで動かす刃
  private blade = { x: W / 2, y: H * 0.62, vx: 0, vy: 0, usedAt: -1e9, moving: false };
  private handQueue: { pts: Pt[]; t: number }[] = [];
  private mouseQueue: { x: number; y: number; t: number; down: boolean }[] = [];
  private keyQueue: { x: number; y: number; t: number }[] = [];
  private spectatorQueue: { id: string; name?: string }[] = [];
  private offs: (() => void)[] = [];
  private synth: Synth | null = null;

  // 表示
  private city!: Phaser.GameObjects.Container;
  private train!: Img;
  private trainX = -2000;
  private signs: { img: Img; bloom: Img; flick: number }[] = [];
  private glowBottom!: Img;
  private vignette!: Img;
  private frameG!: Phaser.GameObjects.Graphics;
  private trailG!: Phaser.GameObjects.Graphics;
  private cursorG!: Phaser.GameObjects.Graphics;
  private handIcons: Img[] = [];
  private feverText!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private timeText!: Phaser.GameObjects.Text;
  private timeBar!: Phaser.GameObjects.Graphics;
  private hearts: Img[] = [];
  private hintText!: Phaser.GameObjects.Text;
  private centerText!: Phaser.GameObjects.Text;
  private bigCount!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private toastText!: Phaser.GameObjects.Text;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private chips!: Phaser.GameObjects.Particles.ParticleEmitter;
  private shards!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private fuse!: Phaser.GameObjects.Particles.ParticleEmitter;
  private redSparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti!: Phaser.GameObjects.Particles.ParticleEmitter;
  private howto: Phaser.GameObjects.Container | null = null;
  private howtoMoveText: Phaser.GameObjects.Text | null = null;
  private howtoAnim: { hand: Img; coin: Img; l: Img; r: Img; g: Phaser.GameObjects.Graphics; x: number; y: number; t: number; cutDone: boolean } | null = null;
  private ghost: { hand: Img; g: Phaser.GameObjects.Graphics; text: Phaser.GameObjects.Text; t: number } | null = null;
  private continuePanel: Phaser.GameObjects.Container | null = null;
  private continueTimeText: Phaser.GameObjects.Text | null = null;
  private continueTargets: { id: 'yes' | 'no'; x: number; y: number; w: number; h: number }[] = [];

  constructor(
    private ctx: GameContext,
    private game_: GameModule,
    private hooks: Hooks,
  ) {
    super('sats-slash');
  }

  // ---------------- index.ts から呼ばれる ----------------

  setCameraState(s: CameraState) {
    this.cameraState = s;
    if (this.howtoMoveText?.active) this.howtoMoveText.setText(this.howtoMoveLabel());
    // カメラが映ったら街を薄くして、自分の姿が見えるようにする
    if (this.city) this.city.setAlpha(s === 'on' ? C.CITY_ALPHA_CAMERA : 1);
  }

  /** カメラの1フレーム。座標（0〜1、鏡像済み）をゲーム画面の座標に直してためておく */
  onCameraFrame(f: CameraFrame, video: HTMLVideoElement | null) {
    if (this.hooks.isPaused() || this.disposed) return;
    const tips = f.hands ?? [];
    if (!tips.length) return;
    // 背景の映像は object-fit: cover で表示しているので、同じように切り取って合わせる
    const vw = video?.videoWidth || 1280;
    const vh = video?.videoHeight || 720;
    const s = Math.max(W / vw, H / vh);
    const dw = vw * s;
    const dh = vh * s;
    const ox = (dw - W) / 2;
    const oy = (dh - H) / 2;
    this.handQueue.push({ pts: tips.map((p) => ({ x: p.x * dw - ox, y: p.y * dh - oy })), t: performance.now() });
    if (this.handQueue.length > 10) this.handQueue.shift();
  }

  onPause() {
    // 止まっている間の入力は捨てる。再開後に「前の位置→今の位置」の長い線で切れないよう軌跡も消す
    this.handQueue = [];
    this.mouseQueue = [];
    this.keyQueue = [];
    this.hands.reset();
    this.mouse.reset();
    this.keys.reset();
    this.blade.vx = this.blade.vy = 0;
    this.synth?.suspend();
  }

  onResume() {
    this.hands.reset();
    this.mouse.reset();
    this.keys.reset();
    this.synth?.resume();
    if (this.state === 'play' && this.ready) this.startCountdown();
  }

  private howtoMoveLabel() {
    return this.cameraState === 'off' ? 'マウスや やじるしで\nコインを きろう！' : 'てを ふって\nコインを きろう！';
  }

  private startCountdown() {
    this.countdownMs = C.RESUME_COUNTDOWN_MS;
    this.lastCountSec = 0;
  }

  dispose() {
    this.disposed = true;
    if (import.meta.env.DEV) delete (window as unknown as { __satsSlash?: unknown }).__satsSlash;
    this.offs.forEach((f) => f());
    this.offs = [];
    this.ctx.spectator.withdraw('fever');
    this.ctx.spectator.withdraw('goldcoin');
    this.synth?.close();
    this.synth = null;
  }

  // ---------------- Phaser ----------------

  preload() {
    this.load.image('bitty_happy', bittyHappyUrl);
    this.load.image('bitty_idle', bittyIdleUrl);
    preloadArt(this);
  }

  create() {
    makeTextures(this);
    this.synth = new Synth();
    this.buildCity();

    this.glowBottom = this.add.image(W / 2, H, 'glow_bottom').setOrigin(0.5, 1).setDisplaySize(W, 560).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0).setDepth(6);
    this.vignette = this.add.image(W / 2, H / 2, 'vignette').setDisplaySize(W, H).setTint(0xff2040).setAlpha(0).setDepth(28);
    this.frameG = this.add.graphics().setDepth(29).setBlendMode(Phaser.BlendModes.ADD);
    this.bigCount = this.add.text(W / 2, H / 2 + 20, '', glowStyle(520, '#FFFFFF', '#FF3FA4', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 0 })).setOrigin(0.5).setDepth(7).setAlpha(0);
    this.trailG = this.add.graphics().setDepth(20).setBlendMode(Phaser.BlendModes.ADD);
    this.cursorG = this.add.graphics().setDepth(25);
    for (let i = 0; i < 2; i++) this.handIcons.push(this.add.image(0, 0, 'hand').setScale(0.36).setAlpha(0.9).setDepth(26).setVisible(false));

    const particle = (tex: string, cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, depth = 15) =>
      this.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
    this.sparks = particle('spark', {
      speed: { min: 260, max: 900 },
      lifespan: { min: 260, max: 560 },
      scale: { start: 1.6, end: 0 },
      gravityY: 700,
      blendMode: 'ADD',
      tint: [0xffb020, 0xffe08a, 0xffffff, 0xff7a20],
    });
    this.chips = particle('chip', {
      speed: { min: 200, max: 620 },
      lifespan: { min: 600, max: 1000 },
      scale: { start: 1, end: 0.3 },
      alpha: { start: 1, end: 0 },
      rotate: { min: -180, max: 180 },
      gravityY: 1100,
      blendMode: 'ADD',
      tint: [0xffb020, 0xffd23f, 0xffffff],
    });
    this.shards = particle('shard', {
      speed: { min: 200, max: 700 },
      lifespan: { min: 500, max: 900 },
      scale: { start: 1.2, end: 0.6 },
      alpha: { start: 1, end: 0 },
      rotate: { start: 0, end: 720 },
      gravityY: 1400,
    });
    this.smoke = particle('smoke', {
      speed: { min: 80, max: 460 },
      scale: { start: 1.4, end: 4 },
      alpha: { start: 0.95, end: 0 },
      lifespan: { min: 600, max: 1200 },
      gravityY: -120,
    });
    this.redSparks = particle('spark', {
      speed: { min: 300, max: 1300 },
      lifespan: { min: 300, max: 800 },
      scale: { start: 2.4, end: 0 },
      gravityY: 500,
      blendMode: 'ADD',
      tint: [0xff2040, 0xff8030, 0xffd0a0],
    });
    this.fuse = particle(
      'spark',
      {
        speed: { min: 40, max: 180 },
        lifespan: { min: 120, max: 320 },
        scale: { start: 0.9, end: 0 },
        gravityY: 300,
        blendMode: 'ADD',
        tint: [0xffd23f, 0xff6020, 0xffffff],
      },
      11,
    );
    this.confetti = particle(
      'chip',
      {
        x: { min: 0, max: W },
        y: -40,
        speedY: { min: 200, max: 420 },
        speedX: { min: -60, max: 60 },
        lifespan: 3200,
        rotate: { min: 0, max: 360 },
        scale: { min: 0.7, max: 1.4 },
        gravityY: 120,
        blendMode: 'ADD',
        tint: [0xffb020, 0xffd23f, 0xff6fd0, 0x00e5ff],
        frequency: 40,
      },
      62,
    );

    this.buildHud();

    // マウス・タッチのドラッグ（カメラがあっても使える）
    this.input.setDefaultCursor('none');
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.hooks.isPaused()) return;
      this.mouseQueue.push({ x: p.x, y: p.y, t: performance.now(), down: true });
      if (this.state === 'continue') this.clickContinue(p.x, p.y);
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      this.mouseHover = { x: p.x, y: p.y, t: performance.now() };
      if (this.hooks.isPaused() || !p.isDown) return;
      this.mouseQueue.push({ x: p.x, y: p.y, t: performance.now(), down: false });
    });
    const up = () => this.mouse.lift();
    this.input.on('pointerup', up);
    this.input.on('pointerupoutside', up);

    // キー（スタッフ・キーボード派向け）。止まっている間は無視
    this.offs.push(
      this.ctx.input.on('ok', () => {
        if (this.hooks.isPaused() || this.busy || this.state !== 'continue') return;
        void this.doContinue();
      }),
      this.ctx.input.on('cancel', () => {
        if (this.hooks.isPaused() || this.busy || this.state !== 'continue') return;
        this.declineContinue();
      }),
    );

    // 観客課金。払われたらためておき、プレイが動いているときに反映
    for (const id of ['fever', 'goldcoin']) {
      this.offs.push(this.ctx.spectator.on(id, (e) => this.spectatorQueue.push({ id, name: e.name })));
    }

    this.setCameraState(this.cameraState);
    this.showHowto();
    this.ready = true;
    // 開発中の確認用（本番ビルドでは消える）
    if (import.meta.env.DEV) (window as unknown as { __satsSlash?: unknown }).__satsSlash = this;
  }

  private buildCity() {
    const c = this.add.container(0, 0).setDepth(0);
    c.add(this.add.image(0, 0, 'bg_sky').setOrigin(0));
    this.train = this.add.image(this.trainX, 786, 'train').setOrigin(0, 0);
    c.add(this.train);
    c.add(this.add.image(0, 0, 'bg_near').setOrigin(0));
    // 背景の小物（Blender）：ビルの壁の室外機、通りの自販機とビットコインATM。光る所の下にぼんやり照り返し
    for (const [x, y, flip] of [[96, 650, false], [250, 950, false], [W - 92, 770, true], [W - 236, 940, true]] as const) {
      c.add(this.add.image(x, y, 'props_ac').setFlipX(flip).setScale(0.85).setTint(0x8a84a8));
    }
    const glow = (x: number, y: number, color: number, sx: number, sy: number) =>
      c.add(this.add.image(x, y, 'bokeh').setTint(color).setScale(sx, sy).setAlpha(0.5).setBlendMode(Phaser.BlendModes.ADD));
    glow(420, 1012, 0xbfe6ff, 5, 1.1);
    c.add(this.add.image(420, 1018, 'props_vending').setOrigin(0.5, 1).setTint(0xc4bede));
    glow(1500, 1010, 0x20a8ff, 4, 1);
    c.add(this.add.image(1500, 1016, 'props_atm').setOrigin(0.5, 1).setTint(0xd0cce4));
    for (const s of SIGNS) {
      const img = this.add.image(s.x, s.y, s.key).setOrigin(0.5, 0);
      const bloom = this.add.image(s.x, s.y, s.key).setOrigin(0.5, 0).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.35);
      c.add([img, bloom]);
      this.signs.push({ img, bloom, flick: 0 });
    }
    // ただよう光の粒（奥行き）
    const bokeh = this.add.particles(0, 0, 'bokeh', {
      x: { min: 0, max: W },
      y: { min: 300, max: H },
      lifespan: { min: 4000, max: 7000 },
      speedY: { min: -40, max: -12 },
      speedX: { min: -10, max: 10 },
      scale: { min: 0.3, max: 1.3 },
      alpha: { onEmit: () => 0, onUpdate: (_p: unknown, _k: string, t: number) => Math.sin(t * Math.PI) * 0.5 },
      tint: [0xff3fa4, 0x00e5ff, 0xffb020],
      blendMode: 'ADD',
      frequency: 180,
      maxAliveParticles: 40,
    });
    c.add(bokeh);
    this.city = c;
  }

  private buildHud() {
    const panel = (x: number, y: number, w: number, h: number, color: number) => {
      const g = this.add.graphics().setDepth(30);
      g.fillStyle(0x0a0618, 0.62).fillRoundedRect(x, y, w, h, 28);
      g.lineStyle(4, color, 0.9).strokeRoundedRect(x, y, w, h, 28);
      g.lineStyle(10, color, 0.18).strokeRoundedRect(x - 4, y - 4, w + 8, h + 8, 32);
      return g;
    };
    panel(28, 24, 380, 124, 0xf7931a);
    this.add.image(96, 86, 'coin').setScale(0.6).setDepth(31);
    this.scoreText = this.add
      .text(160 - 58, 88, '0', glowStyle(96, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(0, 0.5)
      .setDepth(31);

    panel(W / 2 - 190, 24, 380, 124, 0x00e5ff);
    this.add.text(W / 2 - 150, 86, 'のこり', textStyle(34, '#9FE8FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.timeText = this.add
      .text(W / 2 + 120 + 56, 80, '', glowStyle(92, '#FFFFFF', '#00E5FF', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(1, 0.5)
      .setDepth(31);
    this.add.text(W / 2 + 128, 98, 'びょう', textStyle(28, '#9FE8FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.timeBar = this.add.graphics().setDepth(31);

    // 右上はシェルの「メニューにもどる：Esc ながおし」があるので、少し下げる
    panel(W - 318, 96, 290, 104, 0xff4d5e);
    for (let i = 0; i < C.LIVES; i++) {
      this.hearts.push(this.add.image(W - 86 - (C.LIVES - 1 - i) * 88, 148, 'heart').setDepth(31));
    }

    this.feverText = this.add.text(W / 2, 200, '', glowStyle(76, '#FFE27A', '#FF3FA4')).setOrigin(0.5).setDepth(31).setVisible(false);
    this.hintText = this.add.text(W / 2, H - 120, '', glowStyle(50, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setDepth(27).setAlpha(0.95);
    this.centerText = this.add.text(W / 2, H / 2, '', glowStyle(220, '#FFFFFF', '#F7931A')).setOrigin(0.5).setDepth(40);
    this.comboText = this.add.text(0, 0, '', glowStyle(68, '#FFE27A', '#FF7A20')).setOrigin(0.5).setDepth(32).setVisible(false);
    this.toastText = this.add.text(W / 2, 270, '', textStyle(52, '#FFFFFF')).setOrigin(0.5, 0).setDepth(33).setAlpha(0);
  }

  update(_t: number, deltaMs: number) {
    if (this.disposed || this.hooks.isPaused()) return;
    const dt = Math.min(deltaMs, 100); // 遅いPCでも時間がずれすぎないように（切る判定は線分なので飛び越えない）
    const now = performance.now();

    // 入力 → 線分
    this.moveBlade(dt, now);
    const swipes = this.collectSwipes(now);
    const running = this.state === 'play' && this.countdownMs <= 0;

    if (this.state === 'play' && this.countdownMs > 0) this.tickCountdown(dt);

    if (running) {
      if (this.hitstopMs > 0) {
        // ヒットストップ：動きは止めて、切る判定だけ続ける（まとめ切りが気持ちよく決まる）
        this.hitstopMs -= dt;
        this.cutAll(swipes);
        this.cleanupItems();
      } else {
        this.simulate(dt, swipes);
      }
    } else if (this.state === 'continue') {
      for (const s of swipes) if (this.isCut(s)) this.swipeContinue(s);
      if (!this.busy) {
        this.continueLeftMs -= dt;
        this.continueTimeText?.setText(`あと ${Math.max(0, Math.ceil(this.continueLeftMs / 1000))}`);
        if (this.continueLeftMs <= 0) this.declineContinue();
      }
    }
    if (this.countdownMs <= 0 && this.hitstopMs <= 0) this.moveDebris(dt);

    this.hands.prune(now);
    this.mouse.prune(now);
    this.keys.prune(now);
    this.animateCity(dt, now);
    this.animateHowto(dt);
    this.animateGhost(dt);
    this.flushCombo();
    this.drawTrails(now);
    this.drawCursors(now);
    this.updateHud(dt, now);
  }

  // ---------------- 入力 ----------------

  private collectSwipes(now: number): Swipe[] {
    const out: Swipe[] = [];
    for (const f of this.handQueue) out.push(...this.hands.feed(f.pts, f.t));
    this.handQueue = [];
    for (const m of this.mouseQueue) {
      if (m.down) this.mouse.lift();
      const s = this.mouse.add(m.x, m.y, m.t);
      if (s) out.push(s);
    }
    this.mouseQueue = [];
    for (const k of this.keyQueue) {
      const s = this.keys.add(k.x, k.y, k.t);
      if (s) out.push(s);
    }
    this.keyQueue = [];
    // 速く振りはじめたら「シュッ」
    for (const s of out) {
      if (!this.isCut(s)) continue;
      if (now - (this.lastFast[s.source] ?? -1e9) > 220 && (this.state === 'play' || this.state === 'continue')) this.synth?.whoosh();
      this.lastFast[s.source] = now;
    }
    return out;
  }

  private isCut(s: Swipe) {
    return s.speed >= (s.source === 'mouse' ? C.CUT_SPEED_MOUSE : s.source === 'keys' ? C.CUT_SPEED_KEYS : C.CUT_SPEED_HAND);
  }

  /** やじるしキー（ゲームパッドの十字も）で刃を動かす。動いているあいだだけ軌跡を足す */
  private moveBlade(dt: number, now: number) {
    const b = this.blade;
    const inp = this.ctx.input;
    const usable = this.state === 'play' || this.state === 'continue';
    let ix = 0;
    let iy = 0;
    if (usable && !this.busy) {
      ix = (inp.isDown('right') ? 1 : 0) - (inp.isDown('left') ? 1 : 0);
      iy = (inp.isDown('down') ? 1 : 0) - (inp.isDown('up') ? 1 : 0);
    }
    const len = Math.hypot(ix, iy) || 1;
    const tx = (ix / len) * C.KEY_BLADE_SPEED;
    const ty = (iy / len) * C.KEY_BLADE_SPEED;
    const k = 1 - Math.exp(-dt / C.KEY_BLADE_ACCEL_MS);
    b.vx += (tx - b.vx) * k;
    b.vy += (ty - b.vy) * k;
    if (!ix && !iy && Math.hypot(b.vx, b.vy) < 60) {
      b.vx = 0;
      b.vy = 0;
    }
    if (ix || iy) b.usedAt = now;
    const moving = b.vx !== 0 || b.vy !== 0;
    if (moving) {
      b.x = Phaser.Math.Clamp(b.x + (b.vx * dt) / 1000, 50, W - 50);
      b.y = Phaser.Math.Clamp(b.y + (b.vy * dt) / 1000, 170, H - 50);
      // 端にぶつかったら止める（端で押しっぱなしでも切れ続けない）
      if (b.x <= 50 || b.x >= W - 50) b.vx = 0;
      if (b.y <= 170 || b.y >= H - 50) b.vy = 0;
      this.keyQueue.push({ x: b.x, y: b.y, t: now });
    } else if (b.moving) this.keys.lift();
    b.moving = moving;
  }

  // ---------------- プレイ ----------------

  private isRush() {
    return this.remainMs <= C.FEVER_LAST_MS;
  }

  private isFever() {
    return this.isRush() || this.simMs < this.feverUntil;
  }

  private simulate(dt: number, swipes: Swipe[]) {
    this.simMs += dt;
    this.remainMs -= dt;

    // 観客から届いたもの
    for (const e of this.spectatorQueue.splice(0)) this.applySpectator(e.id, e.name);

    // ラストラッシュ・フィーバーの始まり
    const rush = this.isRush();
    const fever = this.isFever();
    if (rush && !this.wasRush) this.startRush();
    else if (fever && !this.wasFever) this.banner('フィーバー！', '#FFE27A', '#FF7A20');
    this.feverText.setVisible(fever).setText(rush ? 'ラストラッシュ！' : 'フィーバー！');
    this.wasFever = fever;
    this.wasRush = rush;
    // 残り10秒のチクタク
    const sec = Math.ceil(this.remainMs / 1000);
    if (rush && sec !== this.lastTickSec && sec > 0) {
      this.lastTickSec = sec;
      this.synth?.tick(1 - sec / 10);
      if (sec <= 5) {
        this.tweens.killTweensOf(this.bigCount);
        this.bigCount.setText(String(sec)).setAlpha(0.5).setScale(1.25);
        this.tweens.add({ targets: this.bigCount, scale: 1, alpha: 0.2, duration: 900, ease: 'Cubic.Out' });
      }
    }

    // 出現（始まってすぐは練習コインだけ）
    if (!this.tutorialDone && !this.tutorial) this.spawnTutorial();
    const waitingTutorial = this.tutorial !== null && !this.tutorial.dead && this.tutorial.hover > 0;
    if (!waitingTutorial) {
      this.spawnAcc += dt;
      this.spawnWave(fever);
    }

    // 移動
    const s = dt / 1000;
    for (const it of this.items) {
      it.age += dt;
      if (it.hover > 0 && it.vy >= 0) {
        // 練習コイン：てっぺんでふわふわ浮く
        it.hover -= dt;
        it.vy = 0;
        it.y += Math.sin(it.age / 260) * 0.6;
      } else {
        it.vy += C.GRAVITY * s;
      }
      it.x += it.vx * s;
      it.y += it.vy * s;
      this.renderItem(it, s);
      if ((it.vy > 0 && it.y > H + it.r + 80) || it.x < -320 || it.x > W + 320) it.dead = true;
    }

    this.cutAll(swipes);
    this.cleanupItems();

    // コンボの終わり
    if (this.combo.count > 0 && this.simMs - this.combo.last > C.COMBO_WINDOW_MS) this.endCombo();

    if (this.state === 'play' && this.remainMs <= 0) {
      this.remainMs = 0;
      void this.finish(true);
    }
  }

  private cutAll(swipes: Swipe[]) {
    for (const sw of swipes) {
      if (!this.isCut(sw)) continue;
      for (const it of this.items) {
        if (it.dead) continue;
        const bomb = it.kind === 'bomb';
        // 爆弾は見た目より小さく、当たった直後はすりぬける（理不尽な連続ドカンをなくす）
        if (bomb && this.simMs < this.bombGraceUntil) continue;
        const r = bomb ? it.r * C.BOMB_HIT_SCALE : it.r + C.HIT_MARGIN;
        if (segmentHitsCircle(sw.a, sw.b, it, r)) this.cut(it, sw);
        if (this.state !== 'play') break;
      }
      if (this.state !== 'play') break;
    }
  }

  private cleanupItems() {
    for (const it of this.items) if (it.dead) it.root.destroy();
    this.items = this.items.filter((it) => !it.dead);
    if (this.tutorial?.dead) this.endTutorial();
  }

  /** コインを立体に見せる（表裏の回転＋厚み＋光のあたり方） */
  private renderItem(it: Item, s: number) {
    it.root.setPosition(it.x, it.y);
    it.root.rotation += it.spin * s;
    if (it.kind === 'bomb') {
      const pulse = 1 + 0.12 * Math.sin(it.age / 90);
      it.glow?.setScale(pulse * 1.25).setAlpha(0.55 + 0.35 * Math.sin(it.age / 90));
      // 導火線の火花
      const a = it.root.rotation;
      const fx = BOMB_TEX.fuseX - BOMB_TEX.cx;
      const fy = BOMB_TEX.fuseY - BOMB_TEX.cy;
      this.fuse.emitParticleAt(it.x + fx * Math.cos(a) - fy * Math.sin(a), it.y + fx * Math.sin(a) + fy * Math.cos(a), 2);
      return;
    }
    // くるくる回る：Blender で描いた回転のコマ（表・ふち・裏）を向きに合わせて選ぶ
    it.flip += it.flipV * s;
    it.face?.setFrame(coinFrame(it.flip));
    if (it.glow) {
      it.glow.setScale(1.05 + 0.08 * Math.sin(it.age / 120));
      it.glow.rotation = -it.root.rotation + it.age / 900;
    }
  }

  private spawnWave(fever: boolean) {
    const p = Math.min(1, this.simMs / C.PLAY_MS);
    const ph = C.PHASES.find((x) => p < x.until) ?? C.PHASES[C.PHASES.length - 1];
    const interval = fever ? C.SPAWN_INTERVAL_FEVER_MS : ph.interval;
    if (this.spawnAcc < interval) return;
    this.spawnAcc = 0;
    const bombRatio = fever ? C.BOMB_RATIO_FEVER : ph.bomb;
    const r0 = Math.random();
    // 扇形に一斉に（気持ちよくまとめ切りできる）
    if (r0 < (fever ? C.FEVER_VOLLEY : ph.volley)) {
      const n = Phaser.Math.Between(4, 6);
      const x0 = Phaser.Math.Between(560, W - 560);
      const apex = Phaser.Math.Between(C.APEX_MIN_Y + 40, C.APEX_MAX_Y - 40);
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        this.spawn(Math.random() < C.GOLD_RATIO ? 'gold' : 'coin', { x: x0, apexY: apex + Math.abs(t - 0.5) * 120, xa: x0 + (t - 0.5) * 900 });
      }
      return;
    }
    // 横から
    if (r0 > 1 - (fever ? 0 : ph.side)) {
      const fromLeft = Math.random() < 0.5;
      const n = Phaser.Math.Between(2, 3);
      for (let i = 0; i < n; i++) {
        const kind: Kind = i === 1 && Math.random() < bombRatio * 1.5 ? 'bomb' : 'coin';
        this.spawnSide(kind, fromLeft, i);
      }
      return;
    }
    const n = Phaser.Math.Between(ph.min, fever ? C.SPAWN_MAX_FEVER : ph.max);
    let bombs = 0;
    for (let i = 0; i < n; i++) {
      const r = Math.random();
      let kind: Kind = 'coin';
      if (r < bombRatio && bombs < 2) {
        kind = 'bomb';
        bombs++;
      } else if (r > 1 - C.GOLD_RATIO) kind = 'gold';
      this.spawn(kind);
    }
  }

  private makeItem(kind: Kind, x: number, y: number): Item {
    const r = kind === 'gold' ? C.GOLD_R : kind === 'bomb' ? C.BOMB_R : C.COIN_R;
    const root = this.add.container(x, y).setDepth(kind === 'bomb' ? 11 : 10);
    const it: Item = { kind, root, face: null, glow: null, x, y, vx: 0, vy: 0, spin: 0, flip: 0, flipV: 0, r, dead: false, hover: 0, age: 0 };
    if (kind === 'bomb') {
      it.glow = this.add.image(0, 0, 'aura').setBlendMode(Phaser.BlendModes.ADD).setScale(1.25);
      it.face = this.add.image(0, 0, 'bomb').setOrigin(BOMB_TEX.cx / BOMB_TEX.w, BOMB_TEX.cy / BOMB_TEX.h);
      root.add([it.glow, it.face]);
      it.spin = Phaser.Math.FloatBetween(-0.9, 0.9);
      root.rotation = Phaser.Math.FloatBetween(-0.4, 0.4);
    } else {
      if (kind === 'gold') {
        it.glow = this.add.image(0, 0, 'halo').setBlendMode(Phaser.BlendModes.ADD);
        root.add(it.glow);
      }
      it.face = this.add.image(0, 0, kind, 0);
      root.add(it.face);
      it.spin = Phaser.Math.FloatBetween(-C.SPIN_MAX, C.SPIN_MAX);
      it.flip = Math.random() * Math.PI * 2;
      it.flipV = Phaser.Math.FloatBetween(C.FLIP_MIN, C.FLIP_MAX) * (Math.random() < 0.5 ? -1 : 1) * (kind === 'gold' ? 0.6 : 1);
      root.rotation = Phaser.Math.FloatBetween(-0.5, 0.5);
    }
    this.items.push(it);
    return it;
  }

  private spawn(kind: Kind, from?: { x?: number; apexY?: number; xa?: number }) {
    if (this.items.length >= C.MAX_ITEMS && kind !== 'gold') return null;
    const r = kind === 'gold' ? C.GOLD_R : kind === 'bomb' ? C.BOMB_R : C.COIN_R;
    const x0 = from?.x ?? Phaser.Math.Between(260, W - 260);
    const y0 = H + r + 20;
    const apexY = from?.apexY ?? Phaser.Math.Between(C.APEX_MIN_Y, C.APEX_MAX_Y);
    const vy = -Math.sqrt(2 * C.GRAVITY * (y0 - apexY));
    const tApex = -vy / C.GRAVITY;
    const xa = Phaser.Math.Clamp(from?.xa ?? x0 + Phaser.Math.Between(-380, 380), 200, W - 200);
    const it = this.makeItem(kind, x0, y0);
    it.vx = (xa - x0) / tApex;
    it.vy = vy;
    this.renderItem(it, 0);
    return it;
  }

  private spawnSide(kind: Kind, fromLeft: boolean, i: number) {
    if (this.items.length >= C.MAX_ITEMS) return;
    const x0 = fromLeft ? -100 - i * 150 : W + 100 + i * 150;
    const y0 = Phaser.Math.Between(620, 820);
    const it = this.makeItem(kind, x0, y0);
    it.vx = (fromLeft ? 1 : -1) * Phaser.Math.Between(780, 980);
    it.vy = -Phaser.Math.Between(820, 1000);
    this.renderItem(it, 0);
  }

  // ---------------- 練習コイン（最初の数秒） ----------------

  private spawnTutorial() {
    const it = this.spawn('coin', { x: W / 2, apexY: 500, xa: W / 2 });
    if (!it) {
      this.tutorialDone = true;
      return;
    }
    it.hover = C.TUTORIAL_MS;
    it.flipV = 2.2;
    it.spin = 0;
    it.root.setScale(1.25);
    it.r = C.COIN_R * 1.25;
    this.tutorial = it;
    // 手のお手本（コインを横切る）
    const hand = this.add.image(0, 0, 'hand').setDepth(26).setAlpha(0);
    const g = this.add.graphics().setDepth(21).setBlendMode(Phaser.BlendModes.ADD);
    const msg = this.cameraState === 'off' ? 'マウスか やじるしキーで きろう！' : 'てを ふって コインを きろう！';
    const text = this.add.text(W / 2, 250, msg, glowStyle(84, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setDepth(27).setAlpha(0);
    // 「スタート！」の文字と重ならないよう、少し待ってから出す
    this.tweens.add({ targets: text, alpha: 1, delay: 650, duration: 250 });
    this.ghost = { hand, g, text, t: 0 };
  }

  private endTutorial() {
    this.tutorial = null;
    this.tutorialDone = true;
    if (this.ghost) {
      const gh = this.ghost;
      this.ghost = null;
      gh.g.destroy();
      this.tweens.add({ targets: [gh.hand, gh.text], alpha: 0, duration: 200, onComplete: () => (gh.hand.destroy(), gh.text.destroy()) });
    }
  }

  private animateGhost(dt: number) {
    const gh = this.ghost;
    if (!gh) return;
    const tut = this.tutorial;
    if (!tut || tut.dead || tut.hover <= 0 || this.state !== 'play') {
      this.endTutorial();
      return;
    }
    gh.t += dt;
    const cyc = 1300;
    const u = (gh.t % cyc) / cyc;
    const k = Phaser.Math.Clamp((u - 0.15) / 0.45, 0, 1);
    const e = Phaser.Math.Easing.Cubic.InOut(k);
    const ax = tut.x - 360;
    const ay = tut.y + 170;
    const bx = tut.x + 360;
    const by = tut.y - 150;
    const hx = lerp(ax, bx, e);
    const hy = lerp(ay, by, e);
    gh.hand.setPosition(hx + 30, hy + 60).setAlpha(u < 0.1 ? u * 10 * 0.85 : u > 0.8 ? (1 - u) * 5 * 0.85 : 0.85).setRotation(-0.3);
    gh.g.clear();
    if (k > 0 && u < 0.85) {
      const k0 = Math.max(0, k - 0.35);
      const e0 = Phaser.Math.Easing.Cubic.InOut(k0);
      const sx = lerp(ax, bx, e0);
      const sy = lerp(ay, by, e0);
      const fade = u > 0.6 ? Math.max(0, 1 - (u - 0.6) / 0.25) : 1;
      gh.g.lineStyle(30, 0xff4fa0, 0.35 * fade).lineBetween(sx, sy, hx, hy);
      gh.g.lineStyle(12, 0xffd27a, 0.8 * fade).lineBetween(sx, sy, hx, hy);
    }
  }

  // ---------------- 切る ----------------

  private cut(it: Item, sw: Swipe) {
    it.dead = true;
    if (it.kind === 'bomb') return this.hitBomb(it);

    const gold = it.kind === 'gold';
    const pts = gold ? C.SCORE_GOLD : C.SCORE_COIN;
    this.score += pts;
    this.coinsCut++;

    // コンボ（続けて切ると音が上がる）
    if (this.simMs - this.combo.last <= C.COMBO_WINDOW_MS && this.combo.count > 0) this.combo.count++;
    else {
      this.endCombo();
      this.combo.count = 1;
    }
    this.combo.last = this.simMs;
    this.combo.x = it.x;
    this.combo.y = it.y;
    const n = this.combo.count;

    this.synth?.slice(n);
    if (gold) {
      this.synth?.gold();
      this.ctx.audio.sfx('score');
    }
    this.hitstopMs = Math.max(this.hitstopMs, gold ? C.HITSTOP_GOLD_MS : C.HITSTOP_COIN_MS);
    this.cameras.main.shake(gold ? 160 : 70, gold ? 0.006 : 0.0025);

    const ang = Math.atan2(sw.b.y - sw.a.y, sw.b.x - sw.a.x);
    // 刃のひらめき
    const flash = this.add.image(it.x, it.y, 'slashline').setRotation(ang).setBlendMode(Phaser.BlendModes.ADD).setDepth(16).setTint(gold ? 0xfff0a0 : 0xffe0b0);
    flash.setScale(0.2, 1.4);
    this.tweens.add({ targets: flash, scaleX: gold ? 1.3 : 0.9, scaleY: 0.2, alpha: 0, duration: 200, ease: 'Cubic.Out', onComplete: () => flash.destroy() });
    const fl = this.add.image(it.x, it.y, 'flare').setBlendMode(Phaser.BlendModes.ADD).setDepth(16).setTint(gold ? 0xffe27a : 0xffa040).setScale(0.3);
    this.tweens.add({ targets: fl, scale: gold ? 1.8 : 1, alpha: 0, angle: 45, duration: gold ? 420 : 240, ease: 'Cubic.Out', onComplete: () => fl.destroy() });
    this.ring(it.x, it.y, gold ? 0xffe27a : 0xffa040, gold ? 2.2 : 1.1, gold ? 450 : 280);

    // 粒（火花・sats マーク・かけら）
    this.sparks.explode(gold ? 34 : 16, it.x, it.y);
    this.chips.explode(gold ? 16 : 5, it.x, it.y);
    this.shards.setParticleTint(gold ? 0xfff0a0 : 0xffffff);
    this.shards.explode(gold ? 10 : 6, it.x, it.y);

    this.popup(it.x, it.y - 40, `+${pts}`, gold ? '#FFE27A' : '#FFFFFF', gold ? 120 : 76, gold ? '#FFB020' : '#FF7A20');
    this.bumpScore();

    // 2つに割れる（刃の向きにそって切れ、左右に離れる）
    const rot = ang - Math.PI / 2;
    const dirX = Math.cos(ang);
    const dirY = Math.sin(ang);
    const sc = it.root.scaleX;
    for (const side of [-1, 1]) {
      const obj = this.add.image(it.x, it.y, `${it.kind}_${side < 0 ? 'l' : 'r'}`).setRotation(rot).setDepth(9).setScale(sc);
      // 左半分の外向き（テクスチャの -x）を回した向き
      const nx = -Math.cos(rot) * -side;
      const ny = -Math.sin(rot) * -side;
      this.debris.push({
        obj,
        vx: it.vx * 0.3 + nx * 300 + dirX * 240,
        vy: Math.min(it.vy, 0) * 0.25 + ny * 300 + dirY * 240 - 260,
        spin: side * Phaser.Math.FloatBetween(2, 6),
        life: 1100,
        max: 1100,
      });
    }

    // コンボ表示（2れんぞくから）。1回の振りで何枚も切れたときに毎回描き直すと重いので、フレームの最後に1回だけ描く
    if (n >= 2) this.comboShow = { n, x: it.x, y: it.y };
  }

  /** コンボの文字（フレームに1回だけ描き直す。大きさは文字を描き直さず拡大で） */
  private flushCombo() {
    const c = this.comboShow;
    if (!c) return;
    this.comboShow = null;
    const n = c.n;
    const col = n >= 6 ? '#FF6FD0' : n >= 4 ? '#FFB648' : '#FFE27A';
    const k = (60 + Math.min(n, 10) * 4) / 68;
    this.comboText
      .setText(`${n} れんぞく！`)
      .setColor(col)
      .setPosition(Phaser.Math.Clamp(c.x, 260, W - 260), Phaser.Math.Clamp(c.y - 130, 230, H - 200))
      .setVisible(true)
      .setScale(1.4 * k);
    this.tweens.killTweensOf(this.comboText);
    this.tweens.add({ targets: this.comboText, scale: k, duration: 180, ease: 'Back.Out' });
  }

  /** 一時的な大きい文字・帯を覚えておく（コンティニュー・結果の画面に入るときに消す） */
  private fx<T extends Phaser.GameObjects.GameObject>(o: T): T {
    this.fxObjs.push(o);
    o.once(Phaser.GameObjects.Events.DESTROY, () => (this.fxObjs = this.fxObjs.filter((x) => x !== o)));
    return o;
  }

  /** 画面が変わるとき：残っている帯・大きい文字を すっと消す（コンティニューの文字と重ならないように） */
  private clearFx() {
    for (const o of [...this.fxObjs]) {
      this.tweens.killTweensOf(o);
      this.tweens.add({ targets: o, alpha: 0, duration: 150, onComplete: () => o.destroy() });
    }
    this.fxObjs = [];
    this.tweens.killTweensOf(this.bigCount);
    this.bigCount.setAlpha(0);
  }

  private ring(x: number, y: number, tint: number, scale: number, dur: number) {
    const r = this.add.image(x, y, 'ring').setBlendMode(Phaser.BlendModes.ADD).setDepth(16).setTint(tint).setScale(0.15);
    this.tweens.add({ targets: r, scale, alpha: 0, duration: dur, ease: 'Cubic.Out', onComplete: () => r.destroy() });
  }

  private bumpScore() {
    this.tweens.killTweensOf(this.scoreText);
    this.scoreText.setScale(1.25);
    this.tweens.add({ targets: this.scoreText, scale: 1, duration: 200, ease: 'Back.Out' });
  }

  private endCombo() {
    const n = this.combo.count;
    this.combo.count = 0;
    this.comboShow = null;
    this.comboText.setVisible(false);
    if (n < C.COMBO_MIN) return;
    const bonus = n * C.COMBO_BONUS_PER_COIN;
    this.score += bonus;
    this.maxCombo = Math.max(this.maxCombo, n);
    this.synth?.combo(n);
    this.bumpScore();
    const x = Phaser.Math.Clamp(this.combo.x, n >= 6 ? 640 : 520, W - (n >= 6 ? 640 : 520));
    const y = Phaser.Math.Clamp(this.combo.y - 140, 300, H - 240);
    // まとめ切りボーナス：枚数が多いほど派手に
    const big = n >= 6;
    const ttl = this.add.text(x, y - 50, big ? `すごい！ ${n}まい いっきぎり！` : `${n}まい いっきぎり！`, glowStyle(big ? 84 : 66, big ? '#FF9BE0' : '#FFE27A', big ? '#FF3FA4' : '#FF7A20')).setOrigin(0.5).setDepth(36);
    const bn = this.add.text(x, y + 40, `ボーナス +${bonus}`, glowStyle(big ? 76 : 60, '#FFFFFF', '#FFB020')).setOrigin(0.5).setDepth(36);
    for (const t of [ttl, bn]) {
      this.fx(t);
      t.setScale(0.3);
      this.tweens.add({ targets: t, scale: 1, duration: 260, ease: 'Back.Out' });
      this.tweens.add({ targets: t, y: t.y - 80, alpha: 0, delay: 650, duration: 450, onComplete: () => t.destroy() });
    }
    this.ring(x, y, big ? 0xff6fd0 : 0xffd23f, big ? 5 : 3, 600);
    this.sparks.explode(big ? 50 : 26, x, y);
    this.chips.explode(big ? 24 : 10, x, y);
    if (big) {
      this.cameras.main.flash(160, 255, 200, 255);
      this.zoomPunch(1.03);
    } else this.zoomPunch(1.015);
  }

  private zoomPunch(z: number) {
    const cam = this.cameras.main;
    this.tweens.killTweensOf(cam);
    cam.setZoom(z);
    this.tweens.add({ targets: cam, zoom: 1, duration: 260, ease: 'Cubic.Out' });
  }

  private hitBomb(it: Item) {
    this.bombGraceUntil = this.simMs + C.BOMB_GRACE_MS;
    this.combo.count = 0;
    this.comboText.setVisible(false);
    this.hitstopMs = Math.max(this.hitstopMs, C.HITSTOP_BOMB_MS);
    // ヒットストップの間、爆弾がふくらんで赤く光る → ドカン
    const ghost = this.add.image(it.x, it.y, 'bomb').setOrigin(BOMB_TEX.cx / BOMB_TEX.w, BOMB_TEX.cy / BOMB_TEX.h).setRotation(it.root.rotation).setDepth(17);
    const aura = this.add.image(it.x, it.y, 'aura').setBlendMode(Phaser.BlendModes.ADD).setDepth(16).setScale(1.4);
    this.tweens.add({ targets: ghost, scale: 1.4, duration: C.HITSTOP_BOMB_MS, ease: 'Quad.In' });
    this.tweens.add({ targets: aura, scale: 3, duration: C.HITSTOP_BOMB_MS, ease: 'Quad.In' });
    ghost.setTintFill(0xffffff);
    this.time.delayedCall(70, () => ghost.active && ghost.clearTint().setTint(0xff6070));
    this.time.delayedCall(140, () => ghost.active && ghost.setTintFill(0xffd0d0));
    this.vignette.setAlpha(0.5);
    this.synth?.whoosh(0.6);
    const x = it.x;
    const y = it.y;
    this.time.delayedCall(C.HITSTOP_BOMB_MS, () => {
      ghost.destroy();
      aura.destroy();
      if (this.disposed) return;
      this.explodeBomb(x, y);
    });
    this.lives = Math.max(0, this.lives - 1);
    if (this.lives <= 0) this.time.delayedCall(C.HITSTOP_BOMB_MS + 500, () => !this.disposed && this.state === 'play' && this.livesOut());
  }

  private explodeBomb(x: number, y: number) {
    this.synth?.bomb();
    this.ctx.audio.sfx('explode');
    this.cameras.main.shake(480, 0.02);
    this.cameras.main.flash(220, 255, 40, 70);
    this.zoomPunch(1.05);
    this.ring(x, y, 0xff2040, 7, 700);
    this.ring(x, y, 0xffa060, 4, 450);
    const fl = this.add.image(x, y, 'flare').setBlendMode(Phaser.BlendModes.ADD).setDepth(16).setTint(0xff5050).setScale(0.5);
    this.tweens.add({ targets: fl, scale: 4, alpha: 0, duration: 500, ease: 'Cubic.Out', onComplete: () => fl.destroy() });
    this.smoke.explode(30, x, y);
    this.redSparks.explode(60, x, y);
    this.shards.setParticleTint(0x553355);
    this.shards.explode(18, x, y);
    this.vignette.setAlpha(0.85);
    this.tweens.killTweensOf(this.vignette);
    this.tweens.add({ targets: this.vignette, alpha: 0, duration: 1100, ease: 'Quad.In' });
    // 爆風でまわりのコインが吹きとぶ
    for (const it of this.items) {
      const dx = it.x - x;
      const dy = it.y - y;
      const d = Math.max(60, Math.hypot(dx, dy));
      const f = Math.max(0, 1 - d / 900) * 900;
      it.vx += (dx / d) * f;
      it.vy += (dy / d) * f - f * 0.3;
      it.flipV *= 1.8;
    }
    // 文字
    const t = this.add.text(Phaser.Math.Clamp(x, 400, W - 400), Phaser.Math.Clamp(y - 60, 300, H - 300), 'インフレ！', glowStyle(150, '#FFFFFF', '#FF2040', { stroke: '#4A0010' })).setOrigin(0.5).setDepth(37).setScale(2.2);
    this.tweens.add({ targets: t, scale: 1, duration: 260, ease: 'Back.Out' });
    this.tweens.add({ targets: t, angle: { from: -4, to: 4 }, duration: 60, yoyo: true, repeat: 5 });
    this.tweens.add({ targets: t, alpha: 0, y: t.y - 60, delay: 800, duration: 400, onComplete: () => t.destroy() });
    const sub = this.add.text(t.x, t.y + 110, 'ハート −1', textStyle(54, '#FF8A95')).setOrigin(0.5).setDepth(37).setAlpha(0);
    this.fx(t);
    this.fx(sub);
    this.tweens.add({ targets: sub, alpha: 1, duration: 150, delay: 150 });
    this.tweens.add({ targets: sub, alpha: 0, delay: 1000, duration: 300, onComplete: () => sub.destroy() });
    // ハートが割れる
    const heart = this.hearts[this.lives];
    if (heart) {
      const hx = heart.x;
      const hy = heart.y;
      const piece = this.add.image(hx, hy, 'heart').setDepth(32);
      this.tweens.add({ targets: piece, scale: 2, alpha: 0, duration: 500, ease: 'Cubic.Out', onComplete: () => piece.destroy() });
      this.redSparks.explode(20, hx, hy);
      this.tweens.add({ targets: heart, scale: { from: 1.5, to: 1 }, duration: 400, ease: 'Back.Out' });
    }
  }

  private moveDebris(dt: number) {
    const s = dt / 1000;
    for (const d of this.debris) {
      d.vy += C.GRAVITY * s;
      d.obj.x += d.vx * s;
      d.obj.y += d.vy * s;
      d.obj.rotation += d.spin * s;
      d.life -= dt;
      d.obj.setAlpha(Math.min(1, d.life / 400));
      if (d.life <= 0) d.obj.destroy();
    }
    this.debris = this.debris.filter((d) => d.life > 0);
  }

  private clearItems() {
    for (const it of this.items) {
      this.sparks.explode(6, it.x, it.y);
      it.root.destroy();
    }
    this.items = [];
    if (this.tutorial) this.endTutorial();
  }

  private applySpectator(id: string, name?: string) {
    const who = name ? `${name}さん` : 'だれか';
    if (id === 'fever') {
      this.feverUntil = Math.max(this.feverUntil, this.simMs) + C.SPECTATOR_FEVER_MS;
      this.toast(`${who}が フィーバーを おこした！`);
    } else if (id === 'goldcoin') {
      this.spawn('gold', { x: Phaser.Math.Between(500, W - 500) });
      this.toast(`${who}が ₿コインを なげた！`);
    }
  }

  private offerSpectator() {
    for (const it of this.game_.meta.pricing.items ?? []) {
      // 金額は meta.pricing から（管理画面の上書きが入る）
      this.ctx.spectator.offer({ itemId: it.id, label: it.label, sats: it.sats, icon: it.id === 'fever' ? '🔥' : '₿' });
    }
  }

  private withdrawSpectator() {
    this.ctx.spectator.withdraw('fever');
    this.ctx.spectator.withdraw('goldcoin');
  }

  // ---------------- ラストラッシュ ----------------

  private startRush() {
    this.synth?.rush();
    this.banner('ラストラッシュ！', '#FFFFFF', '#FF3FA4', 'コインが どんどん くるよ！');
  }

  /** 画面を横切る大きな帯の文字 */
  private banner(text: string, color: string, glow: string, sub?: string) {
    const c = this.add.container(W + 200, H / 2 - 40).setDepth(38);
    this.fx(c);
    const band = this.add.graphics();
    band.fillStyle(0x0a0618, 0.75).fillRect(-W, -110, W * 2, 220);
    band.fillStyle(Phaser.Display.Color.HexStringToColor(glow).color, 0.9).fillRect(-W, -116, W * 2, 8).fillRect(-W, 108, W * 2, 8);
    const t = this.add.text(0, sub ? -18 : 0, text, glowStyle(130, color, glow)).setOrigin(0.5);
    c.add([band, t]);
    if (sub) c.add(this.add.text(0, 72, sub, textStyle(44, '#FFE27A')).setOrigin(0.5));
    c.setScale(1, 0.2);
    this.tweens.add({ targets: c, x: W / 2, scaleY: 1, duration: 280, ease: 'Cubic.Out' });
    this.tweens.add({ targets: c, x: -W / 2 - 200, scaleY: 0.2, delay: 1100, duration: 300, ease: 'Cubic.In', onComplete: () => c.destroy() });
    this.cameras.main.flash(120, 255, 120, 200);
  }

  // ---------------- カウントダウン（再開時） ----------------

  private tickCountdown(dt: number) {
    this.countdownMs -= dt;
    const sec = Math.ceil(this.countdownMs / 1000);
    if (this.countdownMs <= 0) {
      this.countdownMs = 0;
      this.ctx.audio.sfx('go');
      this.bigMessage('スタート！', 160);
      return;
    }
    if (sec !== this.lastCountSec) {
      this.lastCountSec = sec;
      this.ctx.audio.sfx('countdown');
      this.tweens.killTweensOf(this.centerText);
      this.centerText.setText(String(sec)).setFontSize(260).setAlpha(1).setScale(1.4);
      this.tweens.add({ targets: this.centerText, scale: 1, duration: 300, ease: 'Back.Out' });
    }
  }

  private bigMessage(text: string, size: number, hold = 500) {
    this.tweens.killTweensOf(this.centerText);
    this.centerText.setText(text).setFontSize(size).setAlpha(1).setScale(1.3);
    this.tweens.add({ targets: this.centerText, scale: 1, duration: 250, ease: 'Back.Out' });
    this.tweens.add({ targets: this.centerText, alpha: 0, delay: hold, duration: 300 });
  }

  // ---------------- 操作説明（3秒、絵で） ----------------

  private card(c: Phaser.GameObjects.Container, x: number, color: number) {
    const g = this.add.graphics();
    g.fillStyle(0x0a0618, 0.7).fillRoundedRect(x - 270, 280, 540, 620, 40);
    g.lineStyle(5, color, 0.95).strokeRoundedRect(x - 270, 280, 540, 620, 40);
    g.lineStyle(14, color, 0.2).strokeRoundedRect(x - 276, 274, 552, 632, 46);
    c.add(g);
  }

  private showHowto() {
    const c = this.add.container(0, 0).setDepth(50);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.86));
    c.add(this.add.text(W / 2, 150, 'satsスラッシュ', glowStyle(120, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5));

    // 左：手を振ってコインを切る（動く絵。コインが割れる）
    const lx = W / 2 - 600;
    this.card(c, lx, 0x00e5ff);
    const coin = this.add.image(lx, 560, 'coin');
    const l = this.add.image(lx, 560, 'coin_l').setVisible(false);
    const r = this.add.image(lx, 560, 'coin_r').setVisible(false);
    const g = this.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    const hand = this.add.image(lx - 200, 680, 'hand').setScale(0.7);
    c.add([coin, l, r, g, hand]);
    this.howtoMoveText = this.add.text(lx, 815, this.howtoMoveLabel(), textStyle(54)).setOrigin(0.5);
    c.add(this.howtoMoveText);
    this.howtoAnim = { hand, coin, l, r, g, x: lx, y: 560, t: 0, cutDone: false };

    // 中：₿コインは +10
    const mx = W / 2;
    this.card(c, mx, 0xffd23f);
    const halo = this.add.image(mx, 560, 'halo').setBlendMode(Phaser.BlendModes.ADD).setScale(1.2);
    const gold = this.add.image(mx, 560, 'gold').setScale(1.2);
    c.add([halo, gold]);
    this.tweens.add({ targets: halo, angle: 360, duration: 6000, repeat: -1 });
    // Blender で描いた回転のコマで、ゆっくり回す
    const goldSpin = this.tweens.addCounter({ from: 0, to: Math.PI * 2, duration: 1800, repeat: -1, onUpdate: (tw) => gold.active && gold.setFrame(coinFrame(tw.getValue() ?? 0)) });
    c.add(this.add.text(mx, 815, '₿コインは\n+10てん！', textStyle(54, '#FFE27A')).setOrigin(0.5));

    // 右：爆弾はさわらない
    const rx = W / 2 + 600;
    this.card(c, rx, 0xff2040);
    const aura = this.add.image(rx, 560, 'aura').setBlendMode(Phaser.BlendModes.ADD).setScale(1.6);
    const bomb = this.add.image(rx, 560, 'bomb').setOrigin(BOMB_TEX.cx / BOMB_TEX.w, BOMB_TEX.cy / BOMB_TEX.h).setScale(1.15);
    c.add([aura, bomb]);
    this.tweens.add({ targets: aura, scale: 2, alpha: 0.5, duration: 400, yoyo: true, repeat: -1 });
    this.tweens.add({ targets: bomb, angle: { from: -8, to: 8 }, duration: 160, yoyo: true, repeat: -1 });
    const x = this.add.text(rx + 120, 430, '✖', glowStyle(150, '#FF4D5E', '#FF2040')).setOrigin(0.5);
    c.add(x);
    c.add(this.add.text(rx, 815, 'ばくだんは\nきらないで！', textStyle(54, '#FF8A95')).setOrigin(0.5));

    c.add(this.add.text(W / 2, 980, '⏱ 60びょう　❤️ 3かい まで', textStyle(50)).setOrigin(0.5));
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 200 });
    this.howto = c;
    this.synth?.whoosh(0.8);

    this.time.delayedCall(C.HOWTO_MS, () => {
      if (this.disposed) return;
      this.tweens.killTweensOf([halo, gold, aura, bomb]);
      goldSpin.remove();
      c.destroy();
      this.howto = null;
      this.howtoAnim = null;
      this.state = 'play';
      this.offerSpectator();
      this.ctx.audio.sfx('go');
      this.bigMessage('スタート！', 170);
    });
  }

  private animateHowto(dt: number) {
    const a = this.howtoAnim;
    if (!a) return;
    a.t += dt;
    const cyc = 1500;
    const u = (a.t % cyc) / cyc;
    const k = Phaser.Math.Clamp(u / 0.35, 0, 1);
    const e = Phaser.Math.Easing.Cubic.InOut(k);
    const ax = a.x - 190;
    const ay = a.y + 120;
    const bx = a.x + 190;
    const by = a.y - 100;
    const hx = lerp(ax, bx, e);
    const hy = lerp(ay, by, e);
    a.hand.setPosition(hx + 20, hy + 50).setAlpha(u > 0.85 ? (1 - u) / 0.15 : 1);
    a.g.clear();
    if (k > 0 && u < 0.6) {
      const e0 = Phaser.Math.Easing.Cubic.InOut(Math.max(0, k - 0.4));
      const f = u > 0.35 ? Math.max(0, 1 - (u - 0.35) / 0.25) : 1;
      a.g.lineStyle(30, 0xff4fa0, 0.4 * f).lineBetween(lerp(ax, bx, e0), lerp(ay, by, e0), hx, hy);
      a.g.lineStyle(10, 0xffe0a0, 0.9 * f).lineBetween(lerp(ax, bx, e0), lerp(ay, by, e0), hx, hy);
    }
    // 0.18で切れて、半分ずつ落ちる → 0.66からコインがぽんと戻る
    const cutT = 0.18;
    const endT = 0.66;
    if (u >= cutT && u < endT) {
      if (!a.cutDone) {
        a.cutDone = true;
        a.coin.setVisible(false);
        const ang = Math.atan2(by - ay, bx - ax);
        a.l.setVisible(true).setRotation(ang - Math.PI / 2);
        a.r.setVisible(true).setRotation(ang - Math.PI / 2);
      }
      const p = (u - cutT) / (endT - cutT);
      const nx = Math.cos(Math.atan2(by - ay, bx - ax) + Math.PI / 2);
      const ny = Math.sin(Math.atan2(by - ay, bx - ax) + Math.PI / 2);
      a.l.setPosition(a.x - nx * p * 90 - p * 10, a.y - ny * p * 90 + p * p * 160).setAlpha(1 - p);
      a.r.setPosition(a.x + nx * p * 90 + p * 10, a.y + ny * p * 90 + p * p * 160).setAlpha(1 - p);
    } else {
      a.cutDone = false;
      const k2 = u < cutT ? 1 : Phaser.Math.Clamp((u - endT) / 0.1, 0, 1);
      a.coin.setVisible(true).setScale(Phaser.Math.Easing.Back.Out(k2));
      a.l.setVisible(false);
      a.r.setVisible(false);
    }
  }

  // ---------------- ライフ0 → コンティニュー ----------------

  private livesOut() {
    if (this.game_.meta.pricing.continue === undefined) {
      void this.finish(false);
      return;
    }
    this.endCombo();
    this.clearFx();
    this.state = 'continue';
    this.withdrawSpectator();
    this.ctx.audio.sfx('gameover');
    this.clearItems();
    this.feverText.setVisible(false);
    this.continueLeftMs = C.CONTINUE_WAIT_MS;

    const c = this.add.container(0, 0).setDepth(45);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.72));
    c.add(this.add.text(W / 2, 250, 'ハートが なくなった！', glowStyle(96, '#FFB0B8', '#FF2040')).setOrigin(0.5));
    c.add(this.add.text(W / 2, 370, 'つづける？', textStyle(84)).setOrigin(0.5));
    const sats = this.game_.meta.pricing.continue; // 金額は meta.pricing から
    const button = (id: 'yes' | 'no', x: number, label: string, sub: string, color: number) => {
      const w = 560;
      const h = 300;
      const y = 640;
      const g = this.add.graphics();
      g.fillStyle(color, 1).fillRoundedRect(x - w / 2, y - h / 2, w, h, 48);
      g.fillStyle(0xffffff, 0.12).fillRoundedRect(x - w / 2 + 10, y - h / 2 + 10, w - 20, h / 2 - 10, 40);
      g.lineStyle(8, 0xffffff, 0.9).strokeRoundedRect(x - w / 2, y - h / 2, w, h, 48);
      g.lineStyle(18, color, 0.3).strokeRoundedRect(x - w / 2 - 8, y - h / 2 - 8, w + 16, h + 16, 56);
      c.add(g);
      c.add(this.add.text(x, y - 40, label, textStyle(92)).setOrigin(0.5));
      c.add(this.add.text(x, y + 70, sub, textStyle(50)).setOrigin(0.5));
      this.continueTargets.push({ id, x, y, w, h });
      this.tweens.add({ targets: g, alpha: { from: 1, to: 0.8 }, yoyo: true, repeat: -1, duration: 500 });
    };
    this.continueTargets = [];
    button('yes', W / 2 - 360, 'つづける', `❤️+1（${sats} sats）`, 0xf7931a);
    button('no', W / 2 + 360, 'おわる', 'スコアを みる', 0x3a2a68);
    c.add(this.add.text(W / 2, 880, '✋ きるか、さわって えらんでね（スペース：つづける ／ Esc：おわる）', textStyle(44)).setOrigin(0.5));
    this.continueTimeText = this.add.text(W / 2, 980, '', textStyle(56)).setOrigin(0.5);
    c.add(this.continueTimeText);
    this.continuePanel = c;
  }

  private targetAt(p: Pt) {
    return this.continueTargets.find((t) => Math.abs(p.x - t.x) <= t.w / 2 && Math.abs(p.y - t.y) <= t.h / 2);
  }

  private swipeContinue(s: Swipe) {
    if (this.busy) return;
    const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const t = this.targetAt(s.b) ?? this.targetAt(mid);
    if (t?.id === 'yes') void this.doContinue();
    else if (t?.id === 'no') this.declineContinue();
  }

  private clickContinue(x: number, y: number) {
    if (this.busy) return;
    const t = this.targetAt({ x, y });
    if (t?.id === 'yes') void this.doContinue();
    else if (t?.id === 'no') this.declineContinue();
  }

  private closeContinue() {
    this.continuePanel?.destroy();
    this.continuePanel = null;
    this.continueTimeText = null;
    this.continueTargets = [];
  }

  // ① 区切りで払う：コンティニュー（ライフ+1、残り時間はそのまま）
  private async doContinue() {
    if (this.busy || this.state !== 'continue') return;
    this.busy = true;
    this.ctx.audio.sfx('ok');
    this.game_.pause(); // 支払いQRを出す前に必ず pause
    try {
      await this.ctx.pay.request({ sats: this.game_.meta.pricing.continue!, reason: 'continue' });
    } catch {
      // キャンセル・期限切れ：おしまいにする
      if (this.disposed) return;
      this.busy = false;
      this.closeContinue();
      this.state = 'end'; // 先に end にしておくと resume() でカウントダウンが始まらない
      this.game_.resume();
      void this.showEnd(false);
      return;
    }
    if (this.disposed) return;
    this.busy = false;
    this.closeContinue();
    this.lives = Math.min(C.LIVES, this.lives + 1);
    this.ctx.audio.sfx('paid');
    this.state = 'play';
    this.offerSpectator();
    this.game_.resume();
    // シェルは支払い画面を閉じた時点で resume() を呼ぶので（このときはまだ 'continue'）、ここで必ずカウントダウンを始める
    this.startCountdown();
  }

  private declineContinue() {
    if (this.busy || this.state !== 'continue') return;
    this.ctx.audio.sfx('cancel');
    this.closeContinue();
    void this.finish(false);
  }

  // ---------------- おしまい ----------------

  private async finish(timeUp: boolean) {
    if (this.state === 'end') return;
    this.state = 'end';
    await this.showEnd(timeUp);
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.time.delayedCall(ms, () => r()));
  }

  private async showEnd(timeUp: boolean) {
    this.endCombo();
    this.clearFx();
    this.withdrawSpectator();
    this.feverText.setVisible(false);
    this.comboText.setVisible(false);
    this.hintText.setText('');
    this.bigCount.setAlpha(0);
    const finalScore = this.score;

    if (timeUp) {
      // タイムアップ：画面のコインをまとめてはじけさせる
      this.synth?.buzzer();
      for (const it of this.items) {
        if (it.kind !== 'bomb') this.chips.explode(4, it.x, it.y);
        this.sparks.explode(10, it.x, it.y);
        it.root.destroy();
      }
      this.items = [];
      this.bigMessage('タイムアップ！', 190, 700);
      await this.wait(1100);
      if (this.disposed) return;
    } else {
      this.ctx.audio.sfx('gameover');
      this.clearItems();
    }

    const c = this.add.container(0, 0).setDepth(60);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.74));
    const pg = this.add.graphics();
    pg.fillStyle(0x0a0618, 0.85).fillRoundedRect(W / 2 - 560, 170, 1120, 760, 48);
    pg.lineStyle(6, 0xf7931a, 0.95).strokeRoundedRect(W / 2 - 560, 170, 1120, 760, 48);
    pg.lineStyle(20, 0xf7931a, 0.18).strokeRoundedRect(W / 2 - 570, 160, 1140, 780, 56);
    c.add(pg);
    const title = this.add.text(W / 2, 260, 'けっか', glowStyle(96, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setScale(0.3);
    c.add(title);
    this.tweens.add({ targets: title, scale: 1, duration: 300, ease: 'Back.Out' });
    const scoreT = this.add.text(0, 455, String(finalScore), glowStyle(190, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0, 0.5);
    // コインと点数を、最後の点数の幅で真ん中にそろえる
    const pad = Math.round(190 * 0.3) * 2;
    const tw = scoreT.width - pad * 2;
    const coinW = 200;
    const left = W / 2 - (coinW + 30 + tw) / 2;
    c.add(this.add.image(left + coinW / 2, 455, 'coin').setScale(1.3));
    scoreT.setX(left + coinW + 30 - pad).setText('0');
    c.add(scoreT);
    const lines = [`きった コイン ${this.coinsCut}まい`];
    if (this.maxCombo >= C.COMBO_MIN) lines.push(`さいだい ${this.maxCombo}まい いっきぎり`);
    const statsT = this.add.text(W / 2, 640, lines.join('\n'), textStyle(46, '#E8E0FF', { lineSpacing: 6 })).setOrigin(0.5).setAlpha(0);
    c.add(statsT);
    const rank = [...C.RANKS].reverse().find((r) => finalScore >= r.min) ?? C.RANKS[0];
    const rankT = this.add.text(W / 2, 805, rank.title, glowStyle(76, rank.color, rank.color)).setOrigin(0.5).setAlpha(0);
    c.add(rankT);
    // 「もう1回」と思える一言：つぎの称号まであと何点か（いちばん上なら ほめる）
    const nextRank = C.RANKS.find((r) => r.min > finalScore);
    const nextT = this.add
      .text(W / 2, 885, nextRank ? `あと ${nextRank.min - finalScore}てんで「${nextRank.title}」！` : 'さいこうの しょうごう！ すごい！', textStyle(38, '#C9D4FF', { strokeThickness: 0 }))
      .setOrigin(0.5)
      .setAlpha(0);
    c.add(nextT);
    // よい結果（いちばん下の称号より上）ならにっこり、そうでなければいつもの顔
    const bittyKey = rank !== C.RANKS[0] ? 'bitty_happy' : 'bitty_idle';
    if (this.textures.exists(bittyKey)) {
      // 右下の端（約 360×90）はシェルの「えいぞうは ほぞんしません」があるので、その上に立たせる
      const b = this.add.image(W - 250, H - 125, bittyKey).setOrigin(0.5, 0.92).setScale(0.62);
      c.add(b);
      this.tweens.add({ targets: b, y: H - 160, yoyo: true, repeat: -1, duration: 380, ease: 'Sine.InOut' });
    }

    // 点数が数え上がる
    const counter = { v: 0 };
    let lastShown = -1;
    this.tweens.add({
      targets: counter,
      v: finalScore,
      duration: Math.min(1400, 300 + finalScore * 18),
      ease: 'Cubic.Out',
      onUpdate: () => {
        const v = Math.round(counter.v);
        if (v !== lastShown) {
          lastShown = v;
          scoreT.setText(String(v));
          this.synth?.count(v);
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
        this.tweens.add({ targets: nextT, alpha: 1, delay: 450, duration: 300 });
        this.confetti.start();
        this.time.delayedCall(1800, () => this.confetti.active && this.confetti.stop());
        this.sparks.explode(40, W / 2, 470);
      },
    });

    await this.wait(C.END_SHOW_MS);
    if (this.disposed) return;
    try {
      await this.ctx.ranking.submit(finalScore, { coins: this.coinsCut, maxCombo: this.maxCombo }); // ハイスコアなら名前入力
    } catch (e) {
      console.error('[sats-slash] ranking', e);
    }
    if (this.disposed) return;
    this.ctx.exit({ score: finalScore });
  }

  // ---------------- 表示 ----------------

  private popup(x: number, y: number, text: string, color: string, size: number, glow = '#FF7A20') {
    // 「+1」「+10」は何度も出るので、描いた文字を使い回す（毎回 新しく描くと、まとめ切りのフレームが重くなる）
    const key = `${text}|${color}|${size}|${glow}`;
    let pool = this.popPool.get(key);
    if (!pool) this.popPool.set(key, (pool = []));
    const t = pool.pop() ?? this.add.text(0, 0, text, glowStyle(size, color, glow)).setOrigin(0.5).setDepth(35);
    t.setPosition(x, y).setScale(0.5).setAlpha(1).setVisible(true);
    this.tweens.add({ targets: t, scale: 1, duration: 160, ease: 'Back.Out' });
    this.tweens.add({
      targets: t,
      y: y - 100,
      alpha: { from: 1, to: 0 },
      duration: 800,
      delay: 120,
      ease: 'Cubic.Out',
      onComplete: () => {
        t.setVisible(false);
        pool!.push(t);
      },
    });
  }

  private toast(text: string) {
    // 続けて届いたときは下に足す（最大3行）
    const lines = this.toastText.alpha > 0.6 && this.toastText.text ? this.toastText.text.split('\n') : [];
    lines.push(text);
    this.tweens.killTweensOf(this.toastText);
    this.toastText.setText(lines.slice(-3).join('\n')).setAlpha(1);
    this.tweens.add({ targets: this.toastText, alpha: 0, delay: 2200, duration: 500 });
  }

  private animateCity(dt: number, now: number) {
    // 電車がときどき高架を通る
    this.trainX += dt * 0.42;
    if (this.trainX > W + 3500) this.trainX = -1500;
    this.train.x = this.trainX;
    // ネオンのちらつき（ラッシュ中は速く明るく）
    const rush = this.state === 'play' && this.isFever();
    for (const s of this.signs) {
      if (s.flick > 0) s.flick -= dt;
      else if (Math.random() < (rush ? 0.02 : 0.003)) s.flick = 60 + Math.random() * 140;
      const on = s.flick > 0 ? 0.25 : 1;
      const breathe = 0.85 + 0.15 * Math.sin(now / (rush ? 90 : 700) + s.img.x);
      s.img.setAlpha(on);
      s.bloom.setAlpha(on * breathe * (rush ? 0.8 : 0.4));
    }
  }

  /** 刃の軌跡：先が太く明るく、しっぽは細くむらさきに消えるリボン。速く振るといなずまが走る */
  private drawTrails(now: number) {
    const g = this.trailG;
    g.clear();
    const strokes = [...this.hands.strokes, this.mouse, this.keys];
    for (const s of strokes) {
      const pts = smoothTrail(s.points);
      if (pts.length < 2) continue;
      const n = pts.length;
      const ks = pts.map((p) => Math.max(0, 1 - (now - p.t) / C.TRAIL_MS));
      // 太さ
      const ws = pts.map((p, i) => {
        const head = i / (n - 1); // 先ほど 1
        return (p.fast ? 54 : 14) * Math.pow(ks[i], 0.7) * (0.35 + 0.65 * head);
      });
      const nrm = pts.map((_, i) => {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(n - 1, i + 1)];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l = Math.hypot(dx, dy) || 1;
        return { x: -dy / l, y: dx / l };
      });
      for (const pass of [0, 1]) {
        for (let i = 0; i < n - 1; i++) {
          const k = (ks[i] + ks[i + 1]) / 2;
          if (k <= 0) continue;
          const fast = pts[i + 1].fast;
          const m = pass === 0 ? 1 : 0.32;
          const w0 = ws[i] * m;
          const w1 = ws[i + 1] * m;
          const color = fast ? (pass === 0 ? bladeColor(k) : lerpColor(0xffd0a0, 0xffffff, k)) : pass === 0 ? 0x00b8ff : 0xbff4ff;
          const alpha = (pass === 0 ? 0.55 : 0.95) * Math.min(1, k * 1.4) * (fast ? 1 : 0.6);
          const a = pts[i];
          const b = pts[i + 1];
          g.fillStyle(color, alpha);
          g.fillTriangle(a.x + nrm[i].x * w0, a.y + nrm[i].y * w0, a.x - nrm[i].x * w0, a.y - nrm[i].y * w0, b.x + nrm[i + 1].x * w1, b.y + nrm[i + 1].y * w1);
          g.fillTriangle(a.x - nrm[i].x * w0, a.y - nrm[i].y * w0, b.x - nrm[i + 1].x * w1, b.y - nrm[i + 1].y * w1, b.x + nrm[i + 1].x * w1, b.y + nrm[i + 1].y * w1);
        }
      }
      // いなずま（先の近く）
      const head = pts[n - 1];
      if (head.fast && ks[n - 1] > 0.6) {
        for (let arc = 0; arc < 2; arc++) {
          g.lineStyle(3, arc ? 0xffffff : 0x7fe8ff, 0.85);
          g.beginPath();
          g.moveTo(head.x, head.y);
          const back = Math.max(0, n - 1 - Phaser.Math.Between(4, 10));
          const steps = 5;
          for (let j = 1; j <= steps; j++) {
            const p = pts[Math.round(lerp(n - 1, back, j / steps))];
            const jit = 26 * (1 - j / steps + 0.3);
            g.lineTo(p.x + (Math.random() - 0.5) * jit * 2, p.y + (Math.random() - 0.5) * jit * 2);
          }
          g.strokePath();
        }
        g.fillStyle(0xffffff, 0.95).fillCircle(head.x, head.y, 12);
        g.fillStyle(0xffb020, 0.35).fillCircle(head.x, head.y, 30);
      }
    }
  }

  /** 自分の手（指先）とマウスの位置を見せる */
  private drawCursors(now: number) {
    const g = this.cursorG;
    g.clear();
    let i = 0;
    for (const s of this.hands.strokes) {
      if (!s.last || now - s.lastSeen > C.HAND_LOST_MS) continue;
      const fast = now - (this.lastFast[s.id] ?? -1e9) < 120;
      const r = fast ? 46 : 38;
      const col = fast ? 0xffb020 : 0x00e5ff;
      g.fillStyle(col, 0.18).fillCircle(s.last.x, s.last.y, r + 14);
      g.lineStyle(8, col, 0.95).strokeCircle(s.last.x, s.last.y, r);
      g.lineStyle(3, 0xffffff, 0.9).strokeCircle(s.last.x, s.last.y, r - 8);
      const icon = this.handIcons[i++];
      if (icon) icon.setVisible(true).setPosition(s.last.x, s.last.y + 4);
    }
    for (; i < this.handIcons.length; i++) this.handIcons[i].setVisible(false);
    // やじるしキーの刃（さわってから 4秒 見せる）
    const b = this.blade;
    if (now - b.usedAt < 4000 && (this.state === 'play' || this.state === 'continue')) {
      const fast = Math.hypot(b.vx, b.vy) >= C.CUT_SPEED_KEYS;
      const col = fast ? 0xffb020 : 0x7cff6b;
      g.fillStyle(col, 0.16).fillCircle(b.x, b.y, 44);
      g.lineStyle(7, col, 0.95).strokeCircle(b.x, b.y, 30);
      g.fillStyle(0xffffff, 0.95).fillCircle(b.x, b.y, 8);
    }
    // マウスの位置（OS のカーソルは消しているので）
    const m = this.mouseHover;
    if (m && now - m.t < 4000) {
      const down = this.input.activePointer.isDown;
      const col = down ? 0xffb020 : 0xffffff;
      g.lineStyle(5, col, 0.95).strokeCircle(m.x, m.y, down ? 22 : 16);
      g.fillStyle(col, 0.9).fillCircle(m.x, m.y, 5);
    }
  }

  private updateHud(dt: number, now: number) {
    if (this.shownScore !== this.score) {
      this.shownScore = this.score;
      this.scoreText.setText(String(this.score));
    }
    const sec = Math.max(0, Math.ceil(this.remainMs / 1000));
    const urgent = sec <= 10 && this.state === 'play';
    this.timeText.setText(String(sec)).setColor(urgent ? '#FFB0C0' : '#FFFFFF');
    if (urgent) this.timeText.setScale(1 + 0.08 * Math.max(0, Math.sin(now / 80)));
    else this.timeText.setScale(1);
    // 残り時間のバー
    const f = Phaser.Math.Clamp(this.remainMs / C.PLAY_MS, 0, 1);
    this.timeBar.clear();
    this.timeBar.fillStyle(0xffffff, 0.12).fillRoundedRect(W / 2 - 150, 126, 300, 10, 5);
    this.timeBar.fillStyle(urgent ? 0xff3fa4 : 0x00e5ff, 1).fillRoundedRect(W / 2 - 150, 126, Math.max(10, 300 * f), 10, 5);
    // 爆弾のあとの「すりぬけ」の間はハートが点滅（いまは当たらない、が分かる）
    const grace = this.state === 'play' && this.simMs < this.bombGraceUntil;
    this.hearts.forEach((h, i) => {
      const key = i < this.lives ? 'heart' : 'heart_empty';
      if (h.texture.key !== key) h.setTexture(key);
      h.setAlpha(grace && i < this.lives ? 0.45 + 0.55 * (Math.floor(now / 110) % 2) : 1);
    });

    // ラッシュ・フィーバー中：下からの光と、ネオンのふち
    const fever = this.state === 'play' && this.isFever();
    this.glowBottom.setAlpha(fever ? 0.55 + 0.25 * Math.sin(now / 120) : Math.max(0, this.glowBottom.alpha - dt / 400));
    this.frameG.clear();
    if (fever) {
      this.feverText.setScale(1 + 0.05 * Math.sin(now / 90));
      const a = 0.5 + 0.4 * Math.sin(now / 110);
      const col = Math.floor(now / 250) % 2 ? 0xff3fa4 : 0xffb020;
      this.frameG.lineStyle(14, col, a).strokeRect(7, 7, W - 14, H - 14);
      this.frameG.lineStyle(40, col, a * 0.25).strokeRect(20, 20, W - 40, H - 40);
    }

    // 操作のヒント
    let hint = '';
    if (this.state === 'play' && !this.ghost) {
      if (this.cameraState === 'off') hint = '';
      else if (this.cameraState === 'loading') hint = '📷 カメラ じゅんびちゅう…（マウスでも きれるよ）';
      else {
        this.noHandMs = this.hands.visible(now) || this.mouse.points.length || now - this.blade.usedAt < 3000 ? 0 : this.noHandMs + dt;
        if (this.noHandMs > C.NO_HAND_HINT_MS) hint = '✋ カメラの まえで てを おおきく ふってね';
      }
    }
    if (this.hintText.text !== hint) this.hintText.setText(hint);
  }
}

/** カクカクしないよう、軌跡の点のあいだを曲線（Catmull-Rom）でおぎなう */
function smoothTrail(pts: TrailPoint[]): TrailPoint[] {
  if (pts.length < 3) return pts;
  const out: TrailPoint[] = [];
  const S = 4;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let j = 0; j < S; j++) {
      const t = j / S;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y), t: lerp(p1.t, p2.t, t), fast: p2.fast });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
