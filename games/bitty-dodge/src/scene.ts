// よけろ！ビッティ 本体（Phaser 3）。
// 流れ：あそびかた（₿コインにタッチ／スペースでスタート）→ プレイ（75秒。はじめの15秒は1つずつ教える、
//       最後の15秒は「インフレの あらし」）→ タイムアップ → 結果 → ランキング → ctx.exit()
//       ハートが0になったら「つづける？」（10秒）→ 払えばハート+2で続き（残り時間はそのまま）
// 動き（敵・コイン・タイマー）はすべて update() の中で自前で進めるので、止めるのは簡単：
//   - pause() 中は update() が何もしない（Phaser のループも止まる）
//   - 再開・人がもどってきたときは 3秒カウントダウンの間 何も進めない
//   - 当たった瞬間の「ヒットストップ」の間も 敵とタイマーは進めない
import Phaser from 'phaser';
import type { CameraFrame, GameContext, GameModule } from '@bg/types';
import { fonts } from '@bg/ui';
import { FIRE_FRAMES, LEG, makeTextures } from './art';
import { preloadArt } from './assets';
import { buildAvatar, clearance, grabTest, hitTest, idleHands, jumpArc, type Avatar, type Part } from './avatar';
import * as C from './config';
import { bodyToDrive, initBody, stepBody, type BodyState, type Drive } from './gesture';
import { Synth } from './sfx';

type State = 'howto' | 'play' | 'continue' | 'end';
type Kind = 'fire' | 'plane' | 'rock';
export type CameraState = 'loading' | 'on' | 'off';
type Img = Phaser.GameObjects.Image;
type Txt = Phaser.GameObjects.Text;
type P2 = { x: number; y: number };
const BODY_VIS = 1.08; // 体の絵の大きさ（毛の先まで）。当たり判定（BALL_R × HIT_BALL）より ひとまわり大きく

interface Hazard {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  warnMs: number; // 予告の残り時間（0 になったら動き出す）
  spr: Img;
  glow: Img | null;
  warn: (Img | Txt)[]; // 予告の絵
  dead: boolean;
  minClear: number;
  age: number;
  dir: number;
  baseY: number;
}

interface Coin {
  x: number;
  y: number;
  r: number;
  gold: boolean;
  storm: boolean;
  life: number;
  age: number;
  spr: Img;
  glow: Img;
  dead: boolean;
  start: boolean; // あそびかたの スタートコイン
  guide: Img | null; // 練習コイン：手のお手本
}

interface Hooks {
  isPaused(): boolean;
}

const W = 1920;
const H = 1080;
const INK = '#0A0618';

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
  const blur = Math.round(size * 0.3);
  return textStyle(size, color, {
    shadow: { offsetX: 0, offsetY: 0, color: glow, blur, fill: true, stroke: true },
    padding: { x: blur * 2, y: blur * 2 },
    ...extra,
  });
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = Phaser.Math.Clamp;
const DRIVE_OPTS = {
  xMin: C.X_MIN,
  xMax: C.X_MAX,
  swPx: C.SW_PX,
  vGain: C.VGAIN,
  armGain: C.ARM_GAIN,
  dropMin: C.DROP_MIN,
  dropMax: C.DROP_MAX,
  armMax: C.ARM_L1 + C.ARM_L2 + 60,
};

const HAZARD_NAME: Record<Kind, { title: string; sub: string; color: string; glow: string }> = {
  fire: { title: 'インフレ！', sub: 'おかねの ねうちが へっちゃう', color: '#FFFFFF', glow: '#FF3D1E' },
  rock: { title: 'てすうりょう！', sub: 'たかい てすうりょうは いたい', color: '#FFFFFF', glow: '#8A7AA8' },
  plane: { title: 'さぎメール！', sub: 'あやしい メールに ちゅうい', color: '#FFFFFF', glow: '#FF2F8E' },
};

/** 文字と色を いっしょに変える（setText と setColor を別々に呼ぶと 2回描きなおす。影つきの大きな文字は 1回 3〜8ms） */
const setTextColor = (t: Phaser.GameObjects.Text, text: string, c: string) => {
  if (t.text === text) {
    if (t.style.color !== c) t.setColor(c);
    return;
  }
  t.style.color = c; // ここでは描かない。下の setText で 1回だけ描く
  t.setText(text);
};

export class DodgeScene extends Phaser.Scene {
  state: State = 'howto';
  remainMs = C.PLAY_MS;
  simMs = 0; // プレイが進んだ時間（止まっている間は増えない）
  score = 0;
  lives = C.LIVES;
  coins = 0;
  dodged = 0;
  nears = 0;
  hits = 0;
  hitKinds: Record<string, number> = {}; // どの敵に当たったか（調整用）
  private shownScore = -1;
  private countdownMs = 0;
  private lastCountSec = 0;
  private hitstopMs = 0;
  private invulnMs = 0;
  private spawnAcc = 0;
  private coinAcc = 0;
  private coinGap = 2_000;
  private lastLowHigh = -1e9;
  private introStep = 0;
  private storm = false;
  private lastTickSec = 0;
  private lightningMs = 2_000;
  private coinStreak = 0;
  private coinRainUntil = 0;
  private busy = false;
  private continueLeftMs = 0;
  private continueSel: 'yes' | 'no' = 'yes';
  private holdMs: Record<'yes' | 'no', number> = { yes: 0, no: 0 };
  private howtoMs = 0;
  private disposed = false;
  private ready = false;
  absent = false;
  private returnMs = 0;
  private hadPerson = false;
  cameraState: CameraState = 'loading';

  // 体
  body: BodyState = initBody();
  private frameQueue: { f: CameraFrame; t: number }[] = [];
  private lastFrameT = 0;
  private lastKeyT = -1e9;
  keyX = W / 2;
  private keyVX = 0;
  private crouchK = 0;
  private jumpT = -1; // ジャンプが始まってからのミリ秒（-1 = 地面）
  private ax = W / 2; // 表示する体の x（キーボード⇔カメラの切りかえでとばないように）
  av!: Avatar;
  private faceKind: 'n' | 'h' | 'o' = 'n';
  private faceMs = 0;
  private squash = 0;
  private t = 0;

  hazards: Hazard[] = [];
  coinsOnScreen: Coin[] = [];
  private spectatorQueue: { id: string; name?: string }[] = [];
  private offs: (() => void)[] = [];
  private synth: Synth | null = null;

  // 表示
  private stormSky!: Img;
  private clouds: Img[] = [];
  private rain!: Phaser.GameObjects.Particles.ParticleEmitter;
  private shadow!: Img;
  private armG!: Phaser.GameObjects.Graphics;
  private legG!: Phaser.GameObjects.Graphics;
  private bodyImg!: Img;
  private gloves: Img[] = [];
  private shoes: Img[] = [];
  private legs: Img[] = []; // [左もも, 左すね, 右もも, 右すね]
  private cursorG!: Phaser.GameObjects.Graphics;
  private frameG!: Phaser.GameObjects.Graphics;
  private vignette!: Img;
  private scoreText!: Txt;
  private timeText!: Txt;
  private timeBar!: Phaser.GameObjects.Graphics;
  private hearts: Img[] = [];
  private hudObjs: (Phaser.GameObjects.Components.Visible & Phaser.GameObjects.GameObject)[] = [];
  private hintBox!: Phaser.GameObjects.Container;
  private hintCur: Txt[] = [];
  private textCache = new Map<string, Txt[]>(); // 影つき文字の使い回し（作るたびに描くと 5〜30ms 止まる）
  private curBig: Txt | null = null;
  private curCount: Txt | null = null;
  private curState: Txt | null = null;
  private bannerC: Phaser.GameObjects.Container | null = null;
  private topScores: { name: string; score: number }[] | null = null;
  private toastText!: Txt;
  private stormText!: Txt;
  private absentPanel: Phaser.GameObjects.Container | null = null;
  private howto: Phaser.GameObjects.Container | null = null;
  private howtoAnims: (() => void)[] = [];
  private startCoin: Coin | null = null;
  private continuePanel: Phaser.GameObjects.Container | null = null;
  private continueTimeText: Txt | null = null;
  private continueG: Phaser.GameObjects.Graphics | null = null;
  private continueRects: Record<'yes' | 'no', { x: number; y: number; w: number; h: number }> | null = null;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private embers!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private stars!: Phaser.GameObjects.Particles.ParticleEmitter;
  private chips!: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti!: Phaser.GameObjects.Particles.ParticleEmitter;

  constructor(
    private ctx: GameContext,
    private game_: GameModule,
    private hooks: Hooks,
  ) {
    super('bitty-dodge');
  }

  // ---------------- index.ts から呼ばれる ----------------

  setCameraState(s: CameraState) {
    this.cameraState = s;
  }

  onCameraFrame(f: CameraFrame) {
    if (this.hooks.isPaused() || this.disposed) return;
    this.frameQueue.push({ f, t: performance.now() });
    if (this.frameQueue.length > 8) this.frameQueue.shift();
  }

  onPause() {
    this.frameQueue = [];
    this.synth?.suspend();
  }

  onResume() {
    this.frameQueue = [];
    this.lastFrameT = 0;
    this.synth?.resume();
    if (this.state === 'play' && this.ready && !this.absent) this.startCountdown();
  }

  dispose() {
    this.disposed = true;
    this.offs.forEach((f) => f());
    this.offs = [];
    this.ctx.spectator.withdraw('coinrain');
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
    this.buildStage();
    this.buildAvatarObjects();
    this.buildParticles();
    const n0 = this.children.list.length;
    this.buildHud();
    this.hudObjs = this.children.list.slice(n0, n0 + this.hudCount) as typeof this.hudObjs;
    this.setHud(false);

    // キー（止まっている間は無視）
    const key = (fn: () => void) => () => {
      if (this.hooks.isPaused() || this.disposed) return;
      this.lastKeyT = this.time.now;
      fn();
    };
    this.offs.push(
      this.ctx.input.on('ok', key(() => this.onOk())),
      this.ctx.input.on('up', key(() => this.tryJump())),
      this.ctx.input.on('cancel', key(() => this.state === 'continue' && this.declineContinue())),
      this.ctx.input.on('left', key(() => this.selectContinue('yes'))),
      this.ctx.input.on('right', key(() => this.selectContinue('no'))),
      this.ctx.input.on('down', key(() => {})),
    );
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (this.hooks.isPaused() || this.state !== 'continue' || !this.continueRects) return;
      for (const id of ['yes', 'no'] as const) {
        const r = this.continueRects[id];
        if (Math.abs(p.x - r.x) <= r.w / 2 && Math.abs(p.y - r.y) <= r.h / 2) this.chooseContinue(id);
      }
    });
    this.offs.push(this.ctx.spectator.on('coinrain', (e) => this.spectatorQueue.push({ id: 'coinrain', name: e.name })));

    this.av = buildAvatar({ x: W / 2, drop: 0, lean: 0, hands: [null, null] }, 0, idleHands(0, 0, 0));
    this.warmTexts();
    this.showHowto();
    this.ready = true;
  }

  private buildStage() {
    this.add.image(0, 0, 'sky').setOrigin(0).setDepth(0);
    for (let i = 0; i < 5; i++) {
      const c = this.add
        .image(Phaser.Math.Between(0, W), Phaser.Math.Between(120, 520), i % 2 ? 'cloud' : 'cloud2')
        .setAlpha(0.12 + Math.random() * 0.12)
        .setTint(0xc8a8ff)
        .setDepth(1)
        .setScale(1 + Math.random());
      c.setData('v', 8 + Math.random() * 18);
      this.clouds.push(c);
    }
    this.stormSky = this.add.image(0, 0, 'storm').setOrigin(0).setDepth(2).setAlpha(0);
    this.add.image(0, C.HORIZON_Y, 'floor').setOrigin(0).setDepth(3);
    this.rain = this.add
      .particles(0, 0, 'rain', {
        x: { min: -200, max: W + 200 },
        y: -100,
        speedY: { min: 1500, max: 1900 },
        speedX: { min: -260, max: -200 },
        lifespan: 900,
        alpha: { min: 0.25, max: 0.6 },
        scaleY: { min: 0.6, max: 1.2 },
        rotate: 8,
        frequency: 12,
        quantity: 2,
        emitting: false,
      })
      .setDepth(25);
    this.vignette = this.add.image(W / 2, H / 2, 'vignette').setDisplaySize(W, H).setTint(0xff1030).setAlpha(0).setDepth(28);
    this.frameG = this.add.graphics().setDepth(29).setBlendMode(Phaser.BlendModes.ADD);
  }

  private buildAvatarObjects() {
    this.shadow = this.add.image(W / 2, C.GROUND_Y + 8, 'shadow').setDepth(9);
    this.armG = this.add.graphics().setDepth(19);
    this.legG = this.add.graphics().setDepth(20);
    // bittyくん：Blender で描き出した 体（顔つき3種）・手袋・靴 を、関節の位置に置いて動かす
    for (let i = 0; i < 4; i++) this.legs.push(this.add.image(0, 0, 'leg').setOrigin(0.5, LEG.top / LEG.h).setDepth(20));
    for (let i = 0; i < 2; i++) this.shoes.push(this.add.image(0, 0, i === 0 ? 'shoe_l' : 'shoe_r').setDepth(21));
    this.bodyImg = this.add.image(W / 2, 600, 'body_n').setDepth(22);
    this.cursorG = this.add.graphics().setDepth(24);
    for (let i = 0; i < 2; i++) this.gloves.push(this.add.image(0, 0, i === 0 ? 'glove_l' : 'glove_r').setDepth(25));
  }

  private buildParticles() {
    const particle = (tex: string, cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, depth = 26) =>
      this.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
    this.sparks = particle('spark', {
      speed: { min: 240, max: 820 },
      lifespan: { min: 260, max: 600 },
      scale: { start: 1.5, end: 0 },
      gravityY: 800,
      blendMode: 'ADD',
      tint: [0xffb020, 0xffe08a, 0xffffff, 0xff7a20],
    });
    this.embers = particle(
      'spark',
      {
        speed: { min: 20, max: 120 },
        lifespan: { min: 200, max: 480 },
        scale: { start: 1.1, end: 0 },
        gravityY: -260,
        blendMode: 'ADD',
        tint: [0xffd23f, 0xff6020, 0xff3010],
      },
      15,
    );
    this.smoke = particle('smoke', {
      speed: { min: 40, max: 260 },
      scale: { start: 0.8, end: 2.6 },
      alpha: { start: 0.55, end: 0 },
      lifespan: { min: 500, max: 1000 },
      gravityY: -100,
      tint: [0x553355, 0x332233, 0x886677],
    });
    this.dust = particle(
      'smoke',
      {
        speedX: { min: -220, max: 220 },
        speedY: { min: -120, max: -20 },
        scale: { start: 0.4, end: 1.2 },
        alpha: { start: 0.5, end: 0 },
        lifespan: { min: 350, max: 700 },
        tint: [0xd8b8ff, 0xffffff],
      },
      18,
    );
    this.stars = particle('star', {
      speed: { min: 160, max: 520 },
      lifespan: { min: 400, max: 800 },
      scale: { start: 1, end: 0 },
      rotate: { min: 0, max: 360 },
      blendMode: 'ADD',
      tint: [0xffe27a, 0xffffff, 0xffb020],
    });
    this.chips = particle('chip', {
      speed: { min: 200, max: 560 },
      lifespan: { min: 600, max: 1000 },
      scale: { start: 1.2, end: 0.4 },
      alpha: { start: 1, end: 0 },
      rotate: { min: -180, max: 180 },
      gravityY: 1100,
    });
    this.confetti = particle(
      'chip',
      {
        x: { min: 0, max: W },
        y: -40,
        speedY: { min: 200, max: 420 },
        speedX: { min: -60, max: 60 },
        lifespan: 3200,
        rotate: { min: 0, max: 360 },
        scale: { min: 0.8, max: 1.5 },
        gravityY: 120,
        frequency: 40,
      },
      62,
    );
  }

  private panel(x: number, y: number, w: number, h: number, color: number, depth = 30) {
    const g = this.add.graphics().setDepth(depth);
    g.fillStyle(0x0a0618, 0.62).fillRoundedRect(x, y, w, h, 28);
    g.lineStyle(4, color, 0.9).strokeRoundedRect(x, y, w, h, 28);
    g.lineStyle(10, color, 0.18).strokeRoundedRect(x - 4, y - 4, w + 8, h + 8, 32);
    return g;
  }

  private hudCount = 0;

  /** スコア・時間・ハートの表示（あそびかた・つづける？の間は消す） */
  private setHud(on: boolean) {
    for (const o of this.hudObjs) o.setVisible(on);
  }

  private buildHud() {
    const n0 = this.children.list.length;
    this.panel(28, 24, 400, 124, 0xf7931a);
    this.add.image(96, 86, 'coin').setScale(0.82).setDepth(31);
    this.scoreText = this.add
      .text(150, 88, '0', glowStyle(92, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(0, 0.5)
      .setDepth(31);
    this.scoreText.setX(150 - Math.round(92 * 0.3) * 2);

    this.panel(W / 2 - 190, 24, 380, 124, 0x00e5ff);
    this.add.text(W / 2 - 150, 86, 'のこり', textStyle(34, '#9FE8FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    // glowStyle の余白（ぼかし×2 = 56）ぶん右にずらす。見た目の右はしは W/2+70
    this.timeText = this.add
      .text(W / 2 + 70 + 56, 80, '', glowStyle(92, '#FFFFFF', '#00E5FF', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 }))
      .setOrigin(1, 0.5)
      .setDepth(31);
    this.add.text(W / 2 + 80, 98, 'びょう', textStyle(28, '#9FE8FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.timeBar = this.add.graphics().setDepth(31);

    // 右上はシェルの「メニューにもどる：Esc ながおし」があるので、少し下げる
    // ハートの数に合わせて わくの幅を決める（ハート 76px・間隔 80px・左右の余白 26px）
    const hp = 80;
    const pw = (C.LIVES - 1) * hp + 76 + 52;
    this.panel(W - 28 - pw, 96, pw, 104, 0xff4d5e);
    for (let i = 0; i < C.LIVES; i++) this.hearts.push(this.add.image(W - 28 - 26 - 38 - (C.LIVES - 1 - i) * hp, 148, 'heart').setDepth(31));
    this.hudCount = this.children.list.length - n0;

    // 教える文字（はじめの15秒）
    this.hintBox = this.add.container(W / 2, 372).setDepth(34).setAlpha(0);
    const hb = this.add.graphics();
    hb.fillStyle(0x0a0618, 0.78).fillRoundedRect(-560, -78, 1120, 156, 40);
    hb.lineStyle(5, 0xffd23f, 0.95).strokeRoundedRect(-560, -78, 1120, 156, 40);
    this.hintBox.add(hb);

    this.stormText = this.add.text(W / 2, 192, 'インフレの あらし！', glowStyle(46, '#FFE0E0', '#FF2040')).setOrigin(0.5).setDepth(31).setVisible(false);
    this.toastText = this.add.text(W / 2, 300, '', textStyle(50, '#FFFFFF')).setOrigin(0.5, 0).setDepth(33).setAlpha(0);
  }

  // ---------------- 毎フレーム ----------------

  update(_t: number, deltaMs: number) {
    if (this.disposed || this.hooks.isPaused()) return;
    const dt = Math.min(deltaMs, 100);
    this.t += dt / 1000;

    this.readCamera();
    const frozen = this.state === 'play' && (this.countdownMs > 0 || this.absent);
    this.moveBody(dt, frozen);

    if (this.state === 'play') {
      this.checkAbsent(dt);
      if (this.countdownMs > 0 && !this.absent) this.tickCountdown(dt);
      if (!this.absent && this.countdownMs <= 0) {
        if (this.hitstopMs > 0) this.hitstopMs -= dt;
        else this.simulate(dt);
      }
    } else if (this.state === 'howto') {
      this.updateHowto(dt);
    } else if (this.state === 'continue') {
      this.updateContinue(dt);
    }

    this.animateStage(dt);
    this.drawAvatar(dt);
    this.updateHud(dt);
  }

  // ---------------- 体（カメラ・キーボード） ----------------

  private readCamera() {
    for (const { f, t } of this.frameQueue) {
      const dt = this.lastFrameT ? clamp((t - this.lastFrameT) / 1000, 1 / 120, 0.25) : 1 / 30;
      this.lastFrameT = t;
      this.body = stepBody(this.body, f, dt);
      if (this.body.present) this.hadPerson = true;
      if (this.body.jumped && this.cameraDriving()) this.tryJump(true);
    }
    this.frameQueue = [];
  }

  /** いまカメラの体で動かしているか（キーを押してしばらくはキー優先） */
  cameraDriving() {
    return this.cameraState === 'on' && this.body.present && this.time.now - this.lastKeyT > C.KEY_MODE_MS;
  }

  usingCamera() {
    return this.cameraState === 'on' && this.hadPerson && this.time.now - this.lastKeyT > C.KEY_MODE_MS;
  }

  private moveBody(dt: number, frozen: boolean) {
    const s = dt / 1000;
    const inp = this.ctx.input;
    const left = inp.isDown('left');
    const right = inp.isDown('right');
    const down = inp.isDown('down');
    if (left || right || down) this.lastKeyT = this.time.now;
    let drive: Drive;
    if (this.cameraDriving()) {
      drive = bodyToDrive(this.body, DRIVE_OPTS);
      this.keyX = drive.x;
      this.keyVX = 0;
      this.crouchK = 0;
    } else {
      const target = (right ? 1 : 0) - (left ? 1 : 0);
      this.keyVX = lerp(this.keyVX, target * C.KEY_SPEED, 1 - Math.exp(-s / 0.06));
      if (!frozen) this.keyX = clamp(this.keyX + this.keyVX * s, C.X_MIN, C.X_MAX);
      this.crouchK = lerp(this.crouchK, down && this.jumpT < 0 ? 1 : 0, 1 - Math.exp(-s / 0.05));
      drive = { x: this.keyX, drop: this.crouchK * C.KEY_CROUCH, lean: (this.keyVX / C.KEY_SPEED) * 0.12, hands: [null, null] };
    }
    // 切りかえでとばないように、表示の x は すばやく追いかける
    this.ax = lerp(this.ax, drive.x, 1 - Math.exp(-s / 0.03));
    drive.x = this.ax;
    // ジャンプ
    let air = 0;
    if (this.jumpT >= 0) {
      if (!frozen) this.jumpT += dt;
      const u = this.jumpT / C.JUMP_MS;
      if (u >= 1) {
        this.jumpT = -1;
        this.land();
      } else air = jumpArc(u);
    }
    const vx = this.cameraDriving() ? 0 : this.keyVX;
    this.av = buildAvatar(drive, air, idleHands(this.t, air, vx));
  }

  private tryJump(fromCamera = false) {
    if (this.state === 'end' || this.state === 'continue') return;
    if (this.jumpT >= 0) return;
    if (this.state === 'play' && (this.countdownMs > 0 || this.absent)) return;
    if (!fromCamera && this.crouchK > 0.5) return;
    this.jumpT = 0;
    this.synth?.jump();
    this.squash = -0.18;
    this.dust.explode(8, this.av.ball.x, C.GROUND_Y);
    this.flashState('ジャンプ！', '#9FFFB0', '#20C060');
  }

  private land() {
    this.synth?.land();
    this.squash = 0.2;
    this.dust.explode(10, this.av.ball.x, C.GROUND_Y);
  }

  // ---------------- あそびかた ----------------

  private showHowto() {
    const c = this.add.container(0, 0).setDepth(18);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.55));
    c.add(this.add.text(W / 2, 60, 'よけろ！ビッティ', glowStyle(86, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5));
    const cards: { x: number; color: number; cap: string; key: string; draw: (x: number, y: number) => () => void }[] = [
      { x: 330, color: 0xff6a2a, cap: 'よこに うごいて\nひのたまを よける', key: '← →', draw: (x, y) => this.cardMove(c, x, y) },
      { x: 750, color: 0xff2f8e, cap: 'しゃがんで\nかみひこうきを よける', key: '↓', draw: (x, y) => this.cardCrouch(c, x, y) },
      { x: 1170, color: 0x9a8ac8, cap: 'ジャンプで\nいわを とびこえる', key: 'スペース', draw: (x, y) => this.cardJump(c, x, y) },
      { x: 1590, color: 0xffd23f, cap: 'てで ₿コインに\nタッチ！', key: '← → で ちかづく', draw: (x, y) => this.cardGrab(c, x, y) },
    ];
    for (const cd of cards) {
      const g = this.add.graphics();
      g.fillStyle(0x0a0618, 0.82).fillRoundedRect(cd.x - 198, 112, 396, 330, 32);
      g.lineStyle(5, cd.color, 0.95).strokeRoundedRect(cd.x - 198, 112, 396, 330, 32);
      g.lineStyle(14, cd.color, 0.2).strokeRoundedRect(cd.x - 204, 106, 408, 342, 38);
      c.add(g);
      this.howtoAnims.push(cd.draw(cd.x, 205));
      c.add(this.add.text(cd.x, 352, cd.cap, textStyle(36, '#FFFFFF', { lineSpacing: 2 })).setOrigin(0.5));
      const kc = this.add.text(cd.x, 414, `キーボード ${cd.key}`, textStyle(26, '#C8C0E8', { strokeThickness: 0, backgroundColor: '#2A2048', padding: { x: 14, y: 4 } })).setOrigin(0.5);
      c.add(kc);
    }
    // 「これが きみ！」
    const me = this.add.text(W / 2 - 400, 600, 'これが きみ！', glowStyle(54, '#FFFFFF', '#00E5FF')).setOrigin(0.5);
    const arrow = this.add.text(W / 2 - 230, 600, '➜', glowStyle(70, '#9FE8FF', '#00E5FF')).setOrigin(0.5);
    c.add([me, arrow]);
    this.tweens.add({ targets: arrow, x: arrow.x + 20, yoyo: true, repeat: -1, duration: 400, ease: 'Sine.InOut' });
    this.howto = c;
    c.setData('me', me);
    c.setData('arrow', arrow);
    // スタートコイン
    const startTxt = this.add.text(1480, 760, '', glowStyle(46, '#FFE27A', '#FF9020', { lineSpacing: 4 })).setOrigin(0.5).setDepth(34);
    c.setData('startTxt', startTxt);
    this.startCoin = this.makeCoin(1480, 560, true, false, true);
    c.add(this.add.text(W / 2, 1046, `⏱ ${Math.round(C.PLAY_MS / 1000)}びょう　❤️ ${C.LIVES}かい まで`, textStyle(34, '#E8E0FF')).setOrigin(0.5));
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 250 });
  }

  /** カードの中の小さなお手本：bittyくんが よこに よけて、火の玉が落ちる */
  private cardMove(c: Phaser.GameObjects.Container, x: number, y: number) {
    const b = this.add.image(x, y + 40, 'bitty_me').setScale(0.5);
    const f = this.add.image(x, y - 90, 'fire').setScale(0.55);
    c.add([f, b]);
    let t = 0;
    return () => {
      t = (t + this.game.loop.delta) % 1800;
      const u = t / 1800;
      f.setY(lerp(y - 130, y + 50, Math.min(1, u * 1.4))).setAlpha(u > 0.75 ? 0 : 1);
      b.setX(x + (u > 0.15 ? Math.min(1, (u - 0.15) * 6) * 115 : 0) * (u < 0.9 ? 1 : 1 - (u - 0.9) * 10));
    };
  }

  private cardCrouch(c: Phaser.GameObjects.Container, x: number, y: number) {
    const b = this.add.image(x, y + 98, 'bitty_me').setScale(0.5).setOrigin(0.5, 0.95);
    const p = this.add.image(x - 200, y - 20, 'plane').setScale(0.6);
    c.add([b, p]);
    let t = 0;
    return () => {
      t = (t + this.game.loop.delta) % 1800;
      const u = t / 1800;
      p.setX(lerp(x - 170, x + 170, u));
      const sq = u > 0.25 && u < 0.75 ? 1 : 0;
      b.setScale(0.5 * (1 + sq * 0.15), 0.5 * (1 - sq * 0.45));
    };
  }

  private cardJump(c: Phaser.GameObjects.Container, x: number, y: number) {
    const b = this.add.image(x, y + 40, 'bitty_me').setScale(0.46);
    const r = this.add.image(x + 190, y + 70, 'rock').setScale(0.36);
    c.add([r, b]);
    let t = 0;
    return () => {
      t = (t + this.game.loop.delta) % 1800;
      const u = t / 1800;
      r.setX(lerp(x + 180, x - 180, u)).setRotation(-u * 8);
      const ju = clamp((u - 0.3) / 0.4, 0, 1);
      b.setY(y + 40 - Math.sin(ju * Math.PI) * 95);
    };
  }

  private cardGrab(c: Phaser.GameObjects.Container, x: number, y: number) {
    const coin = this.add.image(x + 70, y - 40, 'coin').setScale(1.1);
    const glove = this.add.image(x - 90, y + 70, 'glove').setScale(1.1);
    const plus = this.add.text(x + 70, y - 60, '+10', glowStyle(44, '#FFE27A', '#FF9020')).setOrigin(0.5).setAlpha(0);
    c.add([coin, glove, plus]);
    let t = 0;
    return () => {
      t = (t + this.game.loop.delta) % 1600;
      const u = t / 1600;
      const k = Phaser.Math.Easing.Cubic.InOut(clamp(u / 0.4, 0, 1));
      glove.setPosition(lerp(x - 90, x + 50, k), lerp(y + 70, y - 30, k));
      const got = u > 0.4 && u < 0.85;
      coin.setVisible(!got).setScale(1.1 * (0.3 + 0.7 * Math.abs(Math.cos(t / 260))), 1.1);
      plus.setAlpha(got ? 1 - (u - 0.4) / 0.45 : 0).setY(y - 60 - (got ? (u - 0.4) * 120 : 0));
    };
  }

  private updateHowto(dt: number) {
    this.howtoMs += dt;
    for (const a of this.howtoAnims) a();
    const c = this.howto;
    if (!c) return;
    const camera = this.usingCamera();
    const startTxt = c.getData('startTxt') as Txt;
    const want = camera ? '✋ ₿コインに てで\nタッチして スタート！' : this.cameraState === 'loading' ? 'スペースで スタート！\n（📷 カメラ じゅんびちゅう）' : '₿コインに タッチ か\nスペースで スタート！';
    if (startTxt.text !== want) startTxt.setText(want);
    // 「これが きみ」は体の横に
    const me = c.getData('me') as Txt;
    const arrow = c.getData('arrow') as Txt;
    me.setX(this.av.ball.x - 400);
    arrow.x = clamp(arrow.x, this.av.ball.x - 260, this.av.ball.x - 200);
    if (Math.abs(arrow.x - (this.av.ball.x - 230)) > 40) arrow.setX(this.av.ball.x - 230);
    const sc = this.startCoin;
    if (sc) {
      this.animateCoin(sc, dt);
      if (this.howtoMs > C.HOWTO_MIN_MS && grabTest(this.av, sc, sc.r * 1.2, camera) !== null) this.startPlay(true);
    }
    if (this.howtoMs > C.HOWTO_AUTO_MS) this.startPlay(false);
  }

  private onOk() {
    if (this.state === 'howto') {
      if (this.howtoMs > 400) this.startPlay(false);
    } else if (this.state === 'continue') {
      this.chooseContinue(this.continueSel);
    } else this.tryJump();
  }

  private startPlay(touched: boolean) {
    if (this.state !== 'howto') return;
    this.state = 'play';
    const c = this.howto;
    this.howto = null;
    this.howtoAnims = [];
    if (c) {
      (c.getData('startTxt') as Txt).destroy();
      this.tweens.killTweensOf(c.getAll());
      this.tweens.add({ targets: c, alpha: 0, duration: 250, onComplete: () => c.destroy() });
    }
    const sc = this.startCoin;
    this.startCoin = null;
    if (sc) {
      if (touched) this.collectCoin(sc, sc.x, sc.y, false);
      else this.removeCoin(sc);
    }
    this.offerSpectator();
    this.setHud(true);
    void this.ctx.ranking
      .top(10)
      .then((t) => (this.topScores = t))
      .catch(() => null);
    this.ctx.audio.sfx('go');
    this.bigMessage('スタート！', 170);
  }

  // ---------------- プレイ ----------------

  private simulate(dt: number) {
    this.simMs += dt;
    this.remainMs -= dt;
    if (this.invulnMs > 0) this.invulnMs -= dt;
    for (const e of this.spectatorQueue.splice(0)) this.applySpectator(e.id, e.name);

    // あらし
    if (!this.storm && this.remainMs <= C.STORM_LAST_MS) this.startStorm();
    if (this.storm) {
      this.lightningMs -= dt;
      if (this.lightningMs <= 0) {
        this.lightningMs = Phaser.Math.Between(1400, 2800);
        this.cameras.main.flash(90, 255, 200, 220);
        this.synth?.thunder();
      }
      const sec = Math.ceil(this.remainMs / 1000);
      if (sec !== this.lastTickSec && sec > 0 && sec <= 10) {
        this.lastTickSec = sec;
        this.synth?.tick(1 - sec / 10);
        if (sec <= 5) {
          if (this.curCount) this.curCount.setVisible(false);
          const t = this.stormDigit(sec);
          this.curCount = t;
          t.setAlpha(0.5).setScale(1.25);
          this.tweens.add({ targets: t, scale: 1, alpha: 0.18, duration: 900, ease: 'Cubic.Out' });
        }
      }
    }

    this.spawnTick(dt);
    this.moveHazards(dt);
    this.moveCoins(dt);

    if (this.remainMs <= 0) {
      this.remainMs = 0;
      void this.finish(true);
    }
  }

  /** はじめの30秒は 予告を長めに */
  private warnMul() {
    return this.simMs < C.EARLY_END_S * 1000 ? C.EARLY_WARN_MUL : 1;
  }

  private practice() {
    return this.simMs < C.INTRO_END_S * 1000;
  }

  private speedK() {
    const s = this.simMs / 1000;
    return clamp((s - C.INTRO_END_S) / ((C.PLAY_MS - C.STORM_LAST_MS) / 1000 - C.INTRO_END_S), 0, 1);
  }

  private spawnTick(dt: number) {
    const s = this.simMs / 1000;
    // はじめは 1つずつ教える
    const intro: [number, () => void][] = [
      [0.6, () => (this.hint('よこに うごいて よけよう！', 'からだごと よこへ！', 'キーボード：← → で うごく'), this.spawnFire(this.av.ball.x, 0.6, 0, 1.6))],
      [3.2, () => this.spawnFire(this.av.ball.x, 0.7, 0, 1.3)],
      [5.0, () => (this.hint('₿コインに タッチ！', 'てを のばして とろう', 'キーボード：← → で ちかづこう'), this.spawnCoin(false, true))],
      [8.2, () => (this.hint('しゃがんで よけよう！', 'ひざを まげて ひくく！', 'キーボード：↓ で しゃがむ'), this.spawnPlane(Math.random() < 0.5, 0.7))],
      [11.6, () => (this.hint('ジャンプで とびこえよう！', 'その場で ぴょん！', 'キーボード：スペース で ジャンプ'), this.spawnRock(Math.random() < 0.5, 0.7))],
    ];
    while (this.introStep < intro.length && s >= intro[this.introStep][0]) intro[this.introStep++][1]();
    if (s < C.INTRO_END_S) return;

    const k = this.speedK();
    this.spawnAcc += dt;
    // のこりハート1つのときは 少し間をあける（初心者が すぐ終わらないように。あらしの山場は そのまま）
    const gap = this.storm
      ? C.STORM_GAP
      : lerp(C.SPAWN_GAP[0], C.SPAWN_GAP[1], k) * (s < C.EARLY_END_S ? C.EARLY_GAP_MUL : 1) * (this.lives <= 1 ? C.LAST_HEART_GAP_MUL : 1);
    if (this.spawnAcc >= gap) {
      this.spawnAcc = 0;
      if (this.storm) this.stormPattern();
      else this.normalPattern(k);
    }
    // コイン
    this.coinAcc += dt;
    const rain = this.simMs < this.coinRainUntil;
    if (this.coinAcc >= (rain ? 380 : this.coinGap)) {
      this.coinAcc = 0;
      const g = this.storm ? C.STORM_COIN_GAP : C.COIN_GAP;
      this.coinGap = Phaser.Math.Between(g[0], g[1]);
      if (this.coinsOnScreen.length < (rain ? 6 : C.MAX_COINS)) this.spawnCoin(Math.random() < (this.storm ? 0.3 : C.GOLD_RATIO), false, rain);
    }
  }

  private lowHighOk() {
    return this.simMs - this.lastLowHigh >= C.LOW_HIGH_GAP_MS;
  }

  private pick<T>(opts: [number, T][]): T {
    const total = opts.reduce((a, o) => a + o[0], 0);
    let r = Math.random() * total;
    for (const [w, v] of opts) {
      r -= w;
      if (r <= 0) return v;
    }
    return opts[opts.length - 1][1];
  }

  private normalPattern(k: number) {
    const px = this.av.ball.x;
    const lh = this.lowHighOk();
    const early = this.simMs < C.EARLY_END_S * 1000;
    const p = this.pick<string>([
      [early ? 1.5 : 3, 'aim'],
      [1 + 1.2 * k, 'double'], // 2026-11-26 2k→1.2k・combo 1.6k→1k：中盤で初心者が つづけて当たっていた
      [early ? 2 : 1, 'random'],
      [lh ? 1.5 : 0, 'plane'],
      [lh ? 1.5 : 0, 'rock'],
      [lh ? k : 0, 'combo'],
    ]);
    if (p === 'aim') this.spawnFire(px + Phaser.Math.Between(-60, 60), k);
    else if (p === 'double') {
      const side = Math.random() < 0.5 ? -1 : 1;
      this.spawnFire(px, k);
      this.spawnFire(clamp(px + side * Phaser.Math.Between(380, 520), 140, W - 140), k, 250);
    } else if (p === 'random') this.spawnFire(Phaser.Math.Between(160, W - 160), k);
    else if (p === 'plane') this.spawnPlane(Math.random() < 0.5, k);
    else if (p === 'rock') this.spawnRock(Math.random() < 0.5, k);
    else {
      // 火の玉をよけたら、すぐ紙ひこうき／岩
      this.spawnFire(px, k);
      if (Math.random() < 0.5) this.spawnPlane(Math.random() < 0.5, k, 700);
      else this.spawnRock(Math.random() < 0.5, k, 700);
    }
  }

  private stormPattern() {
    const px = this.av.ball.x;
    const lh = this.lowHighOk();
    const p = this.pick<string>([
      [2.2, 'wall'],
      [2, 'rain'],
      [lh ? 1 : 0, 'plane'],
      [lh ? 1 : 0, 'rock'],
    ]);
    if (p === 'wall') {
      // 火の玉の かべ。すき間は1つ（今いる場所から届くところ）
      const gapW = 540;
      const gx = clamp(px + Phaser.Math.Between(-650, 650), 140 + gapW / 2, W - 140 - gapW / 2);
      for (let x = 110; x < W - 60; x += 175) {
        if (Math.abs(x - gx) < gapW / 2) continue;
        this.spawnFire(x, 0.9, 0, 1.4);
      }
      this.spawnAcc = -900; // かべのあとは少し待つ
    } else if (p === 'rain') {
      this.spawnFire(px, 1.1);
      this.spawnFire(Phaser.Math.Between(160, W - 160), 1.1, 150);
      this.spawnFire(Phaser.Math.Between(160, W - 160), 1.1, 300);
    } else if (p === 'plane') this.spawnPlane(Math.random() < 0.5, 1.15);
    else this.spawnRock(Math.random() < 0.5, 1.15);
  }

  private newHazard(kind: Kind, x: number, y: number, r: number, tex: string, warnMs: number): Hazard {
    const spr = this.add.image(x, y, tex).setDepth(27).setVisible(false);
    if (kind === 'plane') spr.setScale(1.2);
    const hz: Hazard = { kind, x, y, vx: 0, vy: 0, r, warnMs, spr, glow: null, warn: [], dead: false, minClear: 1e9, age: 0, dir: 1, baseY: y };
    this.hazards.push(hz);
    return hz;
  }

  /** 火の玉：上の予告（！と赤い光の柱）→ まっすぐ落ちる */
  spawnFire(x: number, k: number, delay = 0, warnScale = 1) {
    x = clamp(x, 90, W - 90);
    const hz = this.newHazard('fire', x, -C.FIRE_R * 2.4, C.FIRE_R, 'fire', C.FIRE_WARN_MS * warnScale * this.warnMul() + delay);
    hz.spr.setOrigin(0.5, 1 - (C.FIRE_R + 14) / hz.spr.height);
    hz.vy = lerp(C.FIRE_VY[0], C.FIRE_VY[1], clamp(k, 0, 1.2));
    hz.glow = this.add.image(x, hz.y, 'glow').setTint(0xff4010).setBlendMode(Phaser.BlendModes.ADD).setDepth(26.5).setScale(1.2).setVisible(false);
    const col = this.add.image(x, 230, 'beam').setOrigin(0.5, 0).setTint(0xff3818).setBlendMode(Phaser.BlendModes.ADD).setDepth(5).setDisplaySize(150, C.GROUND_Y - 230).setAlpha(0);
    const tgt = this.add.image(x, C.GROUND_Y + 4, 'target').setTint(0xff4020).setDepth(6).setScale(0.8).setAlpha(0);
    const mark = this.add.image(x, 262, 'warn').setDepth(33).setScale(0.6).setAlpha(0);
    hz.warn = [col, tgt, mark];
    this.tweens.add({ targets: [col, tgt, mark], alpha: { from: 0, to: 1 }, duration: 160, delay: Math.max(0, delay - 0) });
    this.tweens.add({ targets: mark, scale: 0.75, yoyo: true, repeat: -1, duration: 160 });
    this.time.delayedCall(delay, () => !hz.dead && this.synth?.warnFire());
    return hz;
  }

  /** 紙ひこうき（詐欺メール）：画面のはしに予告 → 頭の高さを横切る */
  spawnPlane(fromLeft: boolean, k: number, delay = 0) {
    const y = Phaser.Math.Between(C.PLANE_Y[0], C.PLANE_Y[1]);
    const x0 = fromLeft ? -150 : W + 150;
    const hz = this.newHazard('plane', x0, y, C.PLANE_R, 'plane', C.PLANE_WARN_MS * this.warnMul() + delay);
    hz.dir = fromLeft ? 1 : -1;
    hz.vx = hz.dir * lerp(C.PLANE_V[0], C.PLANE_V[1], clamp(k, 0, 1.2));
    hz.spr.setFlipX(!fromLeft);
    this.lastLowHigh = this.simMs + delay;
    this.edgeWarn(hz, fromLeft, y, 0xff2f8e, 'しゃがめ！', delay);
    this.time.delayedCall(delay, () => !hz.dead && this.synth?.warnPlane());
    return hz;
  }

  /** 岩（高い手数料）：はしに予告 → 地面をころがってくる */
  spawnRock(fromLeft: boolean, k: number, delay = 0) {
    const y = C.GROUND_Y - C.ROCK_R;
    const x0 = fromLeft ? -C.ROCK_R - 40 : W + C.ROCK_R + 40;
    const hz = this.newHazard('rock', x0, y, C.ROCK_R, 'rock', C.ROCK_WARN_MS * this.warnMul() + delay);
    hz.dir = fromLeft ? 1 : -1;
    hz.vx = hz.dir * lerp(C.ROCK_V[0], C.ROCK_V[1], clamp(k, 0, 1.2));
    this.lastLowHigh = this.simMs + delay;
    this.edgeWarn(hz, fromLeft, y - 20, 0xb8a8e8, 'ジャンプ！', delay);
    this.time.delayedCall(delay, () => !hz.dead && this.synth?.warnRock());
    return hz;
  }

  private edgeWarn(hz: Hazard, fromLeft: boolean, y: number, color: number, label: string, delay: number) {
    const ex = fromLeft ? 80 : W - 80;
    const band = this.add.image(fromLeft ? 0 : W, y, 'glow').setOrigin(fromLeft ? 0.25 : 0.75, 0.5).setTint(color).setBlendMode(Phaser.BlendModes.ADD).setDepth(5).setDisplaySize(900, 200).setAlpha(0);
    const mark = this.add.image(ex, y, 'warn').setDepth(33).setScale(0.75).setAlpha(0);
    const arrow = this.warnArrow(fromLeft, color).setPosition(ex + (fromLeft ? 90 : -90), y).setAlpha(0);
    // 紙ひこうき（高いところ）の文字は矢印の下に（上だと「おしえる」の わくと重なっていた）
    const txt = this.warnLabel(fromLeft, label, color).setPosition(ex + (fromLeft ? 120 : -120), y < 700 ? y + 80 : y - 80).setAlpha(0);
    hz.warn = [band, mark, arrow, txt];
    this.tweens.add({ targets: hz.warn, alpha: 1, duration: 150, delay });
    this.tweens.add({ targets: arrow, x: arrow.x + (fromLeft ? 26 : -26), yoyo: true, repeat: -1, duration: 180 });
    this.tweens.add({ targets: mark, scale: 0.9, yoyo: true, repeat: -1, duration: 160 });
  }

  private dropWarn(hz: Hazard) {
    for (const w of hz.warn) {
      this.tweens.killTweensOf(w);
      this.tweens.add({ targets: w, alpha: 0, duration: 200, onComplete: () => this.release(w) });
    }
    hz.warn = [];
  }

  private moveHazards(dt: number) {
    const s = dt / 1000;
    const av = this.av;
    for (const hz of this.hazards) {
      if (hz.dead) continue;
      if (hz.warnMs > 0) {
        hz.warnMs -= dt;
        if (hz.kind === 'fire' && hz.warn[0]) {
          hz.warn[0].setAlpha(0.45 + 0.3 * Math.sin(this.t * 20));
          hz.warn[1]?.setScale(0.8 + 0.12 * Math.sin(this.t * 16));
        }
        if (hz.warnMs <= 0) {
          hz.spr.setVisible(true);
          hz.glow?.setVisible(true);
          if (hz.kind !== 'fire') this.dropWarn(hz);
          else {
            // 火の玉の柱と地面の印は落ちるまで残す。！だけ消す
            const mark = hz.warn.pop();
            if (mark) {
              this.tweens.killTweensOf(mark);
              mark.destroy();
            }
          }
        }
        continue;
      }
      hz.age += dt;
      hz.x += hz.vx * s;
      hz.y += hz.vy * s;
      if (hz.kind === 'fire') {
        hz.spr.setRotation(Math.sin(hz.age / 70) * 0.06);
        const fk = Math.floor(hz.age / 70) % FIRE_FRAMES;
        hz.spr.setTexture(fk === 0 ? 'fire' : `fire_${fk}`);
        hz.spr.setScale(1 + Math.sin(hz.age / 50) * 0.04, 1 - Math.sin(hz.age / 50) * 0.04);
        hz.glow?.setPosition(hz.x, hz.y).setAlpha(0.55 + 0.2 * Math.sin(hz.age / 40));
        this.embers.emitParticleAt(hz.x + Phaser.Math.Between(-20, 20), hz.y - 30, 2);
        if (hz.warn[0]) hz.warn[0].setAlpha(0.35);
        if (hz.y >= C.GROUND_Y - hz.r * 0.5) this.fireLands(hz);
      } else if (hz.kind === 'plane') {
        hz.y = hz.baseY + Math.sin(hz.age / 180) * 14;
        hz.spr.setRotation(Math.cos(hz.age / 180) * 0.08 * hz.dir);
        if ((hz.dir > 0 && hz.x > W + 200) || (hz.dir < 0 && hz.x < -200)) this.passed(hz);
      } else {
        hz.y = hz.baseY - Math.abs(Math.sin(hz.age / 150)) * 16;
        hz.spr.rotation += (hz.vx / hz.r) * s;
        if (Math.random() < 0.5) this.dust.emitParticleAt(hz.x - hz.dir * hz.r * 0.6, C.GROUND_Y - 6, 1);
        if ((hz.dir > 0 && hz.x > W + hz.r + 60) || (hz.dir < 0 && hz.x < -hz.r - 60)) this.passed(hz);
      }
      hz.spr.setPosition(hz.x, hz.y);
      if (hz.dead) continue;
      // 当たり判定
      const part = hz.kind === 'rock' ? hitTest(av, hz, hz.r, false, C.HIT_ROCK) : hitTest(av, hz, hz.r);
      if (part && this.invulnMs <= 0 && this.state === 'play') {
        this.onHit(hz, part);
        continue;
      }
      const cl = clearance(av, hz, hz.r);
      if (cl < hz.minClear) {
        // 近くをビュンと通ったら音
        if (cl < C.NEAR_MISS && hz.minClear >= C.NEAR_MISS && hz.kind !== 'rock') this.synth?.whoosh(0.8);
        hz.minClear = cl;
      }
    }
    for (const hz of this.hazards) if (hz.dead) this.destroyHazard(hz);
    this.hazards = this.hazards.filter((h) => !h.dead);
  }

  private destroyHazard(hz: Hazard) {
    hz.spr.destroy();
    hz.glow?.destroy();
    for (const w of hz.warn) {
      this.tweens.killTweensOf(w);
      this.release(w);
    }
    hz.warn = [];
  }

  private fireLands(hz: Hazard) {
    hz.dead = true;
    this.synth?.sizzle();
    this.sparks.explode(10, hz.x, C.GROUND_Y - 10);
    this.smoke.explode(5, hz.x, C.GROUND_Y - 20);
    const scorch = this.add.image(hz.x, C.GROUND_Y + 4, 'shadow').setTint(0x000000).setScale(0.55, 0.7).setDepth(4).setAlpha(0.6);
    this.tweens.add({ targets: scorch, alpha: 0, duration: 1200, onComplete: () => scorch.destroy() });
    this.passed(hz);
  }

  /** 当たらずに通りすぎた */
  private passed(hz: Hazard) {
    hz.dead = true;
    if (this.state !== 'play') return;
    this.dodged++;
    let pts = C.SCORE_DODGE;
    if (hz.minClear < C.NEAR_MISS) {
      this.nears++;
      pts += C.SCORE_NEAR;
      this.synth?.near();
      const p = this.nearestPoint(hz);
      this.popup(p.x, p.y, `ギリギリ！ +${pts}`, '#9FFFE0', 50, '#00C8A0');
    }
    this.score += pts;
  }

  private nearestPoint(hz: Hazard) {
    const x = clamp(hz.kind === 'fire' ? hz.x : this.av.ball.x, 260, W - 260);
    const y = clamp(hz.kind === 'fire' ? C.GROUND_Y - 150 : hz.y - 110, 260, H - 160);
    return { x, y };
  }

  private onHit(hz: Hazard, part: Part) {
    hz.dead = true;
    this.hits++;
    this.hitKinds[`${hz.kind}-${part}`] = (this.hitKinds[`${hz.kind}-${part}`] ?? 0) + 1;
    // れんしゅう中は へらない／はじめの30秒は ハートを ぜんぶは なくさない
    const floor = this.practice() ? this.lives : this.simMs < C.EARLY_END_S * 1000 ? Math.min(this.lives, C.EARLY_MIN_LIVES) : 0;
    const lost = this.lives > floor;
    if (lost) this.lives = Math.max(floor, this.lives - 1);
    this.invulnMs = C.INVULN_MS;
    this.hitstopMs = C.HITSTOP_HIT_MS;
    this.spawnAcc = Math.min(this.spawnAcc, -C.HIT_BREATHER_MS); // ひと息つける
    this.coinStreak = 0;
    this.faceKind = 'o';
    this.faceMs = 900;
    this.squash = 0.25;
    this.synth?.hit();
    this.ctx.audio.sfx('hit');
    this.cameras.main.shake(320, 0.014);
    this.cameras.main.flash(140, 255, 60, 80);
    this.zoomPunch(1.035);
    this.vignette.setAlpha(0.75);
    this.tweens.killTweensOf(this.vignette);
    this.tweens.add({ targets: this.vignette, alpha: 0, duration: 900, ease: 'Quad.In' });
    const tint = hz.kind === 'fire' ? [0xff3010, 0xffb020] : hz.kind === 'plane' ? [0xff2f8e, 0xffffff] : [0x8a7aa8, 0xd8c8ff];
    this.sparks.setParticleTint(tint[0]);
    this.sparks.explode(30, hz.x, hz.y);
    this.sparks.setParticleTint(0xffffff);
    this.smoke.explode(10, hz.x, hz.y);
    this.stars.explode(10, this.av.ball.x, this.av.ball.y - 60);
    this.ring(hz.x, hz.y, tint[0], 2.2, 400);
    // 文字
    const tx = clamp(this.av.ball.x, 420, W - 420);
    const ty = clamp(this.av.ball.y - this.av.ball.r - 70, 400, H - 300);
    const t = this.hitTitle(hz.kind).setPosition(tx, ty).setScale(2);
    this.tweens.add({ targets: t, scale: 1, duration: 240, ease: 'Back.Out' });
    this.tweens.add({ targets: t, angle: { from: -4, to: 4 }, duration: 60, yoyo: true, repeat: 4 });
    this.tweens.add({ targets: t, alpha: 0, y: ty - 60, delay: 900, duration: 400, onComplete: () => t.setVisible(false) });
    const sub = this.hitSub(hz.kind, lost ? 'lost' : this.practice() ? 'practice' : 'plain').setPosition(tx, ty + 90).setAlpha(0);
    this.tweens.add({ targets: sub, alpha: 1, duration: 150, delay: 120 });
    this.tweens.add({ targets: sub, alpha: 0, delay: 1300, duration: 300, onComplete: () => sub.setVisible(false) });
    // ハートが割れる
    const heart = lost ? this.hearts[this.lives] : undefined;
    if (heart) {
      const piece = this.add.image(heart.x, heart.y, 'heart').setDepth(32);
      this.tweens.add({ targets: piece, scale: 2.2, alpha: 0, duration: 500, ease: 'Cubic.Out', onComplete: () => piece.destroy() });
      this.sparks.explode(16, heart.x, heart.y);
      this.tweens.add({ targets: heart, scale: { from: 1.5, to: 1 }, duration: 400, ease: 'Back.Out' });
    }
    if (this.lives <= 0) this.time.delayedCall(700, () => !this.disposed && this.state === 'play' && this.livesOut());
  }

  // ---------------- コイン ----------------

  private makeCoin(x: number, y: number, gold: boolean, storm: boolean, start = false): Coin {
    const r = gold ? C.GOLD_R : C.COIN_R;
    const glow = this.add.image(x, y, 'glow').setTint(gold ? 0xffe27a : 0xffa040).setBlendMode(Phaser.BlendModes.ADD).setDepth(11).setScale(start ? 1.4 : 0.9).setAlpha(0.7);
    const spr = this.add.image(x, y, gold ? 'gold' : 'coin').setDepth(12).setScale(0);
    const sc = start ? 1.5 : 1;
    this.tweens.add({ targets: spr, scale: sc, duration: 320, ease: 'Back.Out' });
    const coin: Coin = { x, y, r: r * sc, gold, storm, life: start ? 1e9 : C.COIN_LIFE_MS, age: 0, spr, glow, dead: false, start, guide: null };
    spr.setData('sc', sc);
    if (start) {
      spr.setDepth(34);
      glow.setDepth(33);
    }
    return coin;
  }

  /** 体の動きを引き出す場所にコインを出す（手をのばす・横に動く・ジャンプ） */
  spawnCoin(gold: boolean, tutorial = false, rain = false) {
    const bx = this.av.ball.x;
    let x: number;
    let y: number;
    const camera = this.usingCamera();
    const side = Math.random() < 0.5 ? -1 : 1;
    if (tutorial) {
      x = bx + side * 230;
      y = camera ? 330 : 540;
      if (x < 200 || x > W - 200) x = bx - side * 230;
    } else if (rain) {
      x = Phaser.Math.Between(180, W - 180);
      y = Phaser.Math.Between(300, 700);
    } else {
      const where = this.pick<string>([
        [camera ? 3 : 1, 'high'],
        [2, 'side'],
        [2, 'far'],
      ]);
      if (where === 'high') {
        x = bx + side * Phaser.Math.Between(120, 280);
        y = camera ? Phaser.Math.Between(230, 340) : Phaser.Math.Between(300, 380);
      } else if (where === 'side') {
        x = bx + side * Phaser.Math.Between(260, 380);
        y = Phaser.Math.Between(440, 640);
      } else {
        x = bx + side * Phaser.Math.Between(500, 900);
        y = Phaser.Math.Between(380, 650);
      }
      if (x < 160 || x > W - 160) x = bx - (x - bx);
    }
    x = clamp(x, 160, W - 160);
    y = clamp(y, 210, 760);
    const c = this.makeCoin(x, y, gold, this.storm);
    if (tutorial) {
      c.life = C.COIN_LIFE_MS * 1.8;
      c.guide = this.add.image(x, y, 'glove').setDepth(26).setAlpha(0).setScale(1.1);
    }
    this.coinsOnScreen.push(c);
    return c;
  }

  private animateCoin(c: Coin, dt: number) {
    c.age += dt;
    const sc = c.spr.getData('sc') as number;
    const bob = Math.sin(c.age / 260) * 8;
    c.spr.setPosition(c.x, c.y + bob);
    if (c.age > 320) c.spr.setScale(sc * (0.25 + 0.75 * Math.abs(Math.cos(c.age / (c.gold ? 300 : 380)))), sc);
    c.glow.setPosition(c.x, c.y + bob).setAlpha(0.5 + 0.25 * Math.sin(c.age / 140));
    if (c.gold && Math.random() < 0.15) this.stars.emitParticleAt(c.x + Phaser.Math.Between(-50, 50), c.y + Phaser.Math.Between(-50, 50), 1);
    // 練習コイン：手のお手本が コインへのびる
    if (c.guide) {
      const k = this.av.hands[0].x < c.x === this.av.hands[1].x < c.x ? (Math.abs(this.av.hands[0].x - c.x) < Math.abs(this.av.hands[1].x - c.x) ? 0 : 1) : c.x < this.av.ball.x ? 0 : 1;
      const h = this.av.hands[k];
      const u = (c.age % 1300) / 1300;
      const e = Phaser.Math.Easing.Cubic.InOut(clamp(u / 0.6, 0, 1));
      c.guide.setPosition(lerp(h.x, c.x, e), lerp(h.y, c.y, e)).setAlpha(u < 0.1 ? u * 6 : u > 0.75 ? Math.max(0, (1 - u) * 2.4) : 0.6).setFlipX(k === 1);
    }
    // 消える前は点滅
    const left = c.life - c.age;
    if (left < 900) c.spr.setAlpha(Math.floor(left / 90) % 2 ? 0.35 : 1);
  }

  private moveCoins(dt: number) {
    const camera = this.usingCamera();
    for (const c of this.coinsOnScreen) {
      if (c.dead) continue;
      this.animateCoin(c, dt);
      const g = grabTest(this.av, c, c.r, camera);
      if (g !== null) {
        const p = typeof g === 'number' ? this.av.hands[g] : this.av.ball;
        this.collectCoin(c, p.x, p.y, true);
      } else if (c.age >= c.life) {
        c.dead = true;
        this.removeCoin(c);
        this.coinStreak = 0;
      }
    }
    this.coinsOnScreen = this.coinsOnScreen.filter((c) => !c.dead);
  }

  private removeCoin(c: Coin) {
    c.dead = true;
    c.guide?.destroy();
    c.guide = null;
    this.tweens.add({ targets: [c.spr, c.glow], alpha: 0, scale: 0.2, duration: 200, onComplete: () => (c.spr.destroy(), c.glow.destroy()) });
  }

  private collectCoin(c: Coin, hx: number, hy: number, count: boolean) {
    c.dead = true;
    c.guide?.destroy();
    c.guide = null;
    const pts = c.gold ? C.SCORE_GOLD : c.storm ? C.SCORE_STORM_COIN : C.SCORE_COIN;
    if (count) {
      this.score += pts;
      this.coins++;
      this.coinStreak++;
      this.hitstopMs = Math.max(this.hitstopMs, C.HITSTOP_COIN_MS);
    }
    this.synth?.coin(Math.max(1, this.coinStreak));
    if (c.gold) this.synth?.gold();
    this.ctx.audio.sfx('coin');
    this.faceKind = 'h';
    this.faceMs = 700;
    this.sparks.explode(c.gold ? 30 : 16, c.x, c.y);
    this.stars.explode(c.gold ? 14 : 6, c.x, c.y);
    this.ring(c.x, c.y, c.gold ? 0xffe27a : 0xffa040, c.gold ? 2 : 1.3, 360);
    const fl = this.add.image(hx, hy, 'glow').setTint(0xffe0a0).setBlendMode(Phaser.BlendModes.ADD).setDepth(26).setScale(0.4);
    this.tweens.add({ targets: fl, scale: 1.4, alpha: 0, duration: 260, onComplete: () => fl.destroy() });
    if (count) this.popup(c.x, c.y - 40, `+${pts}`, c.gold ? '#FFE27A' : '#FFFFFF', c.gold ? 110 : 76, c.gold ? '#FFB020' : '#FF7A20');
    c.glow.destroy();
    // コインがスコアへ飛んでいく
    const spr = c.spr;
    this.tweens.killTweensOf(spr);
    spr.setDepth(35).setAlpha(1);
    this.tweens.add({
      targets: spr,
      x: 96,
      y: 86,
      scale: 0.5,
      duration: 520,
      ease: 'Cubic.In',
      onComplete: () => {
        spr.destroy();
        if (this.disposed) return;
        this.bumpScore();
        this.chips.explode(4, 96, 86);
      },
    });
  }

  // ---------------- あらし ----------------

  private startStorm() {
    this.storm = true;
    this.synth?.storm();
    this.rain.start();
    this.tweens.add({ targets: this.stormSky, alpha: 0.7, duration: 1400 });
    this.banner('インフレの あらし！', '#FFFFFF', '#FF2040', 'さいごまで よけきれ！ ₿コインも ふえるよ');
    this.stormText.setVisible(true);
    this.spawnAcc = -1500; // 看板が出ている間は 新しい敵を出さない
    this.coinAcc = 0;
    this.coinGap = 900;
  }

  private banner(text: string, color: string, glow: string, sub?: string, warm = false) {
    let c = this.bannerC;
    if (!c) {
      c = this.add.container(W + 200, 340).setDepth(38).setVisible(false);
      const band = this.add.graphics();
      band.fillStyle(0x0a0618, 0.72).fillRect(-W, -100, W * 2, 200);
      band.fillStyle(Phaser.Display.Color.HexStringToColor(glow).color, 0.9).fillRect(-W, -106, W * 2, 8).fillRect(-W, 98, W * 2, 8);
      const t = this.add.text(0, sub ? -22 : 0, text, glowStyle(116, color, glow)).setOrigin(0.5);
      c.add([band, t]);
      if (sub) c.add(this.add.text(0, 62, sub, textStyle(40, '#FFE27A')).setOrigin(0.5));
      this.bannerC = c;
    }
    if (warm) return;
    const b = c;
    this.tweens.killTweensOf(b);
    b.setVisible(true).setPosition(W + 200, 340).setScale(1, 0.2);
    this.tweens.add({ targets: b, x: W / 2, scaleY: 1, duration: 280, ease: 'Cubic.Out' });
    this.tweens.add({ targets: b, x: -W / 2 - 200, scaleY: 0.2, delay: 1500, duration: 300, ease: 'Cubic.In', onComplete: () => b.setVisible(false) });
    this.cameras.main.flash(160, 255, 80, 80);
    this.cameras.main.shake(400, 0.006);
  }

  // ---------------- 人がいなくなった ----------------

  private checkAbsent(dt: number) {
    const camMode = this.cameraState === 'on' && this.hadPerson && this.time.now - this.lastKeyT > C.KEY_MODE_MS;
    if (!this.absent) {
      if (camMode && !this.body.present && this.body.lostT > C.ABSENT_MS / 1000) this.setAbsent(true);
      return;
    }
    // もどってきた（またはキーを押した）
    if (!camMode) {
      this.setAbsent(false);
      return;
    }
    this.returnMs = this.body.present ? this.returnMs + dt : 0;
    if (this.returnMs >= C.RETURN_MS) this.setAbsent(false);
  }

  private setAbsent(on: boolean) {
    if (this.absent === on) return;
    this.absent = on;
    this.returnMs = 0;
    if (on) {
      const c = this.add.container(0, 0).setDepth(55);
      c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.7));
      const g = this.add.graphics();
      g.lineStyle(10, 0x9fe8ff, 0.9);
      g.strokeCircle(W / 2, 400, 70);
      g.strokeRoundedRect(W / 2 - 110, 490, 220, 240, 60);
      c.add(g);
      c.add(this.add.text(W / 2, 600, '?', glowStyle(120, '#FFFFFF', '#00E5FF')).setOrigin(0.5));
      c.add(this.add.text(W / 2, 820, 'カメラの まえに もどってね', glowStyle(84, '#FFFFFF', '#00E5FF')).setOrigin(0.5));
      c.add(this.add.text(W / 2, 920, '（キーボードでも つづけられるよ）', textStyle(40, '#C8C0E8')).setOrigin(0.5));
      this.tweens.add({ targets: g, alpha: 0.4, yoyo: true, repeat: -1, duration: 600 });
      this.absentPanel = c;
      this.ctx.audio.sfx('cancel');
    } else {
      this.absentPanel?.destroy();
      this.absentPanel = null;
      if (this.state === 'play') this.startCountdown();
    }
  }

  // ---------------- カウントダウン ----------------

  private startCountdown() {
    this.countdownMs = C.RESUME_COUNTDOWN_MS;
    this.lastCountSec = 0;
  }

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
      const t = this.showBig(String(sec), 260);
      t.setScale(1.4);
      this.tweens.add({ targets: t, scale: 1, duration: 300, ease: 'Back.Out' });
    }
  }

  private bigMessage(text: string, size: number, hold = 500) {
    const t = this.showBig(text, size);
    t.setScale(1.3);
    this.tweens.add({ targets: t, scale: 1, duration: 250, ease: 'Back.Out' });
    this.tweens.add({ targets: t, alpha: 0, delay: hold, duration: 300, ease: 'Quad.In', onComplete: () => t.setVisible(false) });
  }

  /** まんなかの大きな文字（使い回し）。前の文字は消す */
  private showBig(text: string, size: number) {
    if (this.curBig) {
      this.tweens.killTweensOf(this.curBig);
      this.curBig.setVisible(false);
    }
    const t = this.cachedText(`big:${text}:${size}`, () => this.add.text(W / 2, H / 2 - 60, text, glowStyle(size, '#FFFFFF', '#F7931A')).setOrigin(0.5).setDepth(40));
    this.curBig = t;
    return t;
  }

  private stormDigit(n: number) {
    return this.cachedText(`storm:${n}`, () =>
      this.add.text(W / 2, H / 2, String(n), glowStyle(420, '#FFFFFF', '#FF2040', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 0 })).setOrigin(0.5).setDepth(8),
    );
  }

  /**
   * 同じ文字・同じ見た目の Text を使い回す。影（ぼかし）つきの大きな文字は 作る・描きなおすたびに 5〜30ms かかり、
   * 当たった瞬間・予告・あらしの看板などでカクッと止まっていたため。見えていないものを再利用する
   */
  private cachedText(key: string, make: () => Txt): Txt {
    let list = this.textCache.get(key);
    if (!list) this.textCache.set(key, (list = []));
    let t = list.find((x) => !x.visible);
    if (!t) {
      t = make();
      t.setData('cached', true);
      list.push(t);
    }
    this.tweens.killTweensOf(t);
    return t.setVisible(true).setAlpha(1).setScale(1).setAngle(0);
  }

  /** 使い回しの文字は かくすだけ、それ以外は消す */
  private release(o: Img | Txt) {
    if (o.getData('cached')) o.setVisible(false);
    else o.destroy();
  }

  /** よく出る文字を先に作っておく（あそびかたが出る前に一度だけ） */
  private warmTexts() {
    const hide = (t: Txt) => t.setVisible(false);
    for (const [t, sz] of [['スタート！', 170], ['スタート！', 160], ['タイムアップ！', 190], ['3', 260], ['2', 260], ['1', 260]] as const) hide(this.showBig(t, sz));
    this.curBig = null;
    for (let n = 1; n <= 5; n++) hide(this.stormDigit(n));
    for (const k of ['fire', 'rock', 'plane'] as const) {
      hide(this.hitTitle(k));
      for (const v of ['lost', 'practice', 'plain'] as const) hide(this.hitSub(k, v));
    }
    for (const fromLeft of [true, false]) {
      hide(this.warnArrow(fromLeft, 0xff2f8e));
      hide(this.warnArrow(fromLeft, 0xb8a8e8));
      hide(this.warnLabel(fromLeft, 'しゃがめ！', 0xff2f8e));
      hide(this.warnLabel(fromLeft, 'ジャンプ！', 0xb8a8e8));
    }
    hide(this.stateTextFor('ジャンプ！', '#9FFFB0', '#20C060'));
    for (const [txt, c, sz, g] of [
      [`+${C.SCORE_COIN}`, '#FFFFFF', 76, '#FF7A20'],
      [`+${C.SCORE_STORM_COIN}`, '#FFFFFF', 76, '#FF7A20'],
      [`+${C.SCORE_GOLD}`, '#FFE27A', 110, '#FFB020'],
      [`ギリギリ！ +${C.SCORE_DODGE + C.SCORE_NEAR}`, '#9FFFE0', 50, '#00C8A0'],
    ] as const)
      hide(this.popupText(txt, c, sz, g));
    this.banner('インフレの あらし！', '#FFFFFF', '#FF2040', 'さいごまで よけきれ！ ₿コインも ふえるよ', true);
  }

  private hitTitle(kind: Kind) {
    const nm = HAZARD_NAME[kind];
    return this.cachedText(`hit:${kind}`, () => this.add.text(0, 0, nm.title, glowStyle(110, nm.color, nm.glow)).setOrigin(0.5).setDepth(37));
  }

  private hitSub(kind: Kind, v: 'lost' | 'practice' | 'plain') {
    const nm = HAZARD_NAME[kind];
    const txt = v === 'lost' ? `${nm.sub}　❤️ −1` : v === 'practice' ? `${nm.sub}　（れんしゅう だから セーフ！）` : nm.sub;
    return this.cachedText(`hitsub:${kind}:${v}`, () => this.add.text(0, 0, txt, textStyle(42, '#FFD0D6')).setOrigin(0.5).setDepth(37));
  }

  private warnArrow(fromLeft: boolean, color: number) {
    return this.cachedText(`arrow:${fromLeft}:${color}`, () =>
      this.add.text(0, 0, fromLeft ? '▶▶' : '◀◀', glowStyle(56, '#FFFFFF', Phaser.Display.Color.IntegerToColor(color).rgba)).setOrigin(0.5).setDepth(33),
    );
  }

  private warnLabel(fromLeft: boolean, label: string, color: number) {
    return this.cachedText(`wlabel:${fromLeft}:${label}`, () =>
      this.add.text(0, 0, label, glowStyle(46, '#FFFFFF', Phaser.Display.Color.IntegerToColor(color).rgba)).setOrigin(fromLeft ? 0 : 1, 0.5).setDepth(33),
    );
  }

  private stateTextFor(text: string, color: string, glow: string) {
    return this.cachedText(`state:${text}:${color}`, () => this.add.text(0, 0, text, glowStyle(46, color, glow)).setOrigin(0.5).setDepth(27));
  }

  private popupText(text: string, color: string, size: number, glow: string) {
    return this.cachedText(`pop:${text}:${color}:${size}`, () => this.add.text(0, 0, text, glowStyle(size, color, glow)).setOrigin(0.5).setDepth(35));
  }

  // ---------------- ハート0 → コンティニュー ----------------

  private livesOut() {
    if (this.game_.meta.pricing.continue === undefined) {
      void this.finish(false);
      return;
    }
    this.state = 'continue';
    this.setHud(false);
    this.withdrawSpectator();
    this.ctx.audio.sfx('gameover');
    this.clearField();
    this.stormText.setVisible(false);
    this.continueLeftMs = C.CONTINUE_WAIT_MS;
    this.continueSel = 'yes';
    this.holdMs = { yes: 0, no: 0 };

    const c = this.add.container(0, 0).setDepth(40);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.72));
    c.add(this.add.text(W / 2, 120, 'ハートが なくなった！', glowStyle(84, '#FFB0B8', '#FF2040')).setOrigin(0.5));
    c.add(this.add.text(W / 2, 222, 'つづける？', textStyle(70)).setOrigin(0.5));
    const sats = this.game_.meta.pricing.continue; // 金額は meta.pricing から
    const rects = {
      yes: { x: W / 2 - 420, y: 470, w: 560, h: 280 },
      no: { x: W / 2 + 420, y: 470, w: 560, h: 280 },
    };
    const btn = (id: 'yes' | 'no', label: string, sub: string, color: number) => {
      const r = rects[id];
      const g = this.add.graphics();
      g.fillStyle(color, 1).fillRoundedRect(r.x - r.w / 2, r.y - r.h / 2, r.w, r.h, 48);
      g.fillStyle(0xffffff, 0.12).fillRoundedRect(r.x - r.w / 2 + 10, r.y - r.h / 2 + 10, r.w - 20, r.h / 2 - 10, 40);
      g.lineStyle(8, 0xffffff, 0.9).strokeRoundedRect(r.x - r.w / 2, r.y - r.h / 2, r.w, r.h, 48);
      c.add(g);
      c.add(this.add.text(r.x, r.y - 40, label, textStyle(86)).setOrigin(0.5));
      c.add(this.add.text(r.x, r.y + 62, sub, textStyle(44)).setOrigin(0.5));
    };
    btn('yes', 'つづける', `❤️+${C.CONTINUE_HEARTS}（${sats} sats）`, 0xf7931a);
    btn('no', 'おわる', 'けっかを みる', 0x3a2a68);
    this.continueG = this.add.graphics().setDepth(41);
    this.continueRects = rects;
    c.add(this.add.text(W / 2, 700, '✋ ボタンに てを かざしてね（キーボード：← → と スペース）', textStyle(40)).setOrigin(0.5));
    this.continueTimeText = this.add.text(W / 2, 800, '', textStyle(54)).setOrigin(0.5);
    c.add(this.continueTimeText);
    this.continuePanel = c;
  }

  private selectContinue(id: 'yes' | 'no') {
    if (this.state !== 'continue' || this.busy) return;
    if (this.continueSel !== id) this.ctx.audio.sfx('move');
    this.continueSel = id;
  }

  private updateContinue(dt: number) {
    if (this.busy || !this.continueRects) return;
    this.continueLeftMs -= dt;
    this.continueTimeText?.setText(`あと ${Math.max(0, Math.ceil(this.continueLeftMs / 1000))}`);
    // 手をかざして ためる（カメラの手が見えているときだけ）
    for (const id of ['yes', 'no'] as const) {
      const r = this.continueRects[id];
      const over = [0, 1].some((k) => this.av.handLive[k] && Math.abs(this.av.hands[k].x - r.x) <= r.w / 2 && Math.abs(this.av.hands[k].y - r.y) <= r.h / 2);
      this.holdMs[id] = over ? this.holdMs[id] + dt : Math.max(0, this.holdMs[id] - dt * 2);
      if (over) {
        this.continueSel = id;
        this.synth?.charge(this.holdMs[id] / C.CONTINUE_HOLD_MS);
      }
      if (this.holdMs[id] >= C.CONTINUE_HOLD_MS) {
        this.chooseContinue(id);
        return;
      }
    }
    const g = this.continueG!;
    g.clear();
    for (const id of ['yes', 'no'] as const) {
      const r = this.continueRects[id];
      const sel = this.continueSel === id;
      if (sel) {
        const a = 0.6 + 0.4 * Math.sin(this.t * 8);
        g.lineStyle(10, 0xffe27a, a).strokeRoundedRect(r.x - r.w / 2 - 14, r.y - r.h / 2 - 14, r.w + 28, r.h + 28, 58);
      }
      const k = this.holdMs[id] / C.CONTINUE_HOLD_MS;
      if (k > 0) {
        g.fillStyle(0x0a0618, 0.7).fillRoundedRect(r.x - r.w / 2 + 30, r.y + r.h / 2 - 36, r.w - 60, 20, 10);
        g.fillStyle(0xffe27a, 1).fillRoundedRect(r.x - r.w / 2 + 30, r.y + r.h / 2 - 36, Math.max(20, (r.w - 60) * k), 20, 10);
      }
    }
    if (this.continueLeftMs <= 0) this.declineContinue();
  }

  private chooseContinue(id: 'yes' | 'no') {
    if (id === 'yes') void this.doContinue();
    else this.declineContinue();
  }

  private closeContinue() {
    this.continuePanel?.destroy();
    this.continuePanel = null;
    this.continueTimeText = null;
    this.continueG?.destroy();
    this.continueG = null;
    this.continueRects = null;
  }

  // ① 区切りで払う：コンティニュー（ハート+2、残り時間はそのまま）
  private async doContinue() {
    if (this.busy || this.state !== 'continue') return;
    this.busy = true;
    this.ctx.audio.sfx('ok');
    this.game_.pause(); // 支払いQRを出す前に必ず pause
    try {
      await this.ctx.pay.request({ sats: this.game_.meta.pricing.continue!, reason: 'continue' });
    } catch {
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
    this.lives = Math.min(C.LIVES, C.CONTINUE_HEARTS);
    this.invulnMs = C.INVULN_MS;
    this.ctx.audio.sfx('paid');
    this.state = 'play';
    this.setHud(true);
    if (this.storm) this.stormText.setVisible(true);
    this.offerSpectator();
    this.game_.resume();
    this.startCountdown();
  }

  private declineContinue() {
    if (this.busy || this.state !== 'continue') return;
    this.ctx.audio.sfx('cancel');
    this.closeContinue();
    void this.finish(false);
  }

  private clearField() {
    for (const hz of this.hazards) {
      if (hz.warnMs <= 0) this.sparks.explode(8, hz.x, hz.y);
      this.destroyHazard(hz);
    }
    this.hazards = [];
    for (const c of this.coinsOnScreen) this.removeCoin(c);
    this.coinsOnScreen = [];
  }

  // ---------------- 観客課金 ----------------

  private applySpectator(id: string, name?: string) {
    if (id !== 'coinrain') return;
    const who = name ? `${name}さん` : 'だれか';
    this.coinRainUntil = Math.max(this.coinRainUntil, this.simMs) + 5_000;
    this.coinAcc = 1e9;
    this.toast(`${who}が ₿コインの あめを ふらせた！`);
  }

  private offerSpectator() {
    for (const it of this.game_.meta.pricing.items ?? []) {
      this.ctx.spectator.offer({ itemId: it.id, label: it.label, sats: it.sats, icon: '₿' });
    }
  }

  private withdrawSpectator() {
    this.ctx.spectator.withdraw('coinrain');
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
    this.withdrawSpectator();
    this.stormText.setVisible(false);
    this.curCount?.setVisible(false);
    this.rain.stop();
    this.hintBox.setAlpha(0);
    if (timeUp) {
      this.synth?.buzzer();
      this.clearField();
      this.bigMessage('タイムアップ！', 190, 800);
      await this.wait(1200);
      if (this.disposed) return;
      // いきのこりボーナス
      const bonus = C.SCORE_SURVIVE + this.lives * C.SCORE_HEART_LEFT;
      this.score += bonus;
      this.faceKind = 'h';
      this.faceMs = 3000;
      this.popup(W / 2, 420, `いきのこった！ +${bonus}`, '#FFE27A', 90, '#FF9020');
      this.synth?.gold();
      this.bumpScore();
    } else {
      this.ctx.audio.sfx('gameover');
      this.clearField();
    }
    // きょうのランキング（「もう1回」のひとこと用）。取れなくても気にしない
    void this.ctx.ranking
      .top(10)
      .then((t) => (this.topScores = t))
      .catch(() => null);
    this.tweens.add({ targets: this.stormSky, alpha: 0, duration: 800 });
    const finalScore = this.score;

    // 結果の画面は 少しずつ作る（影つき文字を一度に作ると 30ms 以上止まる）。できあがるまで見せない
    const step = () => this.wait(40);
    const t0 = this.time.now;
    const c = this.add.container(0, 0).setDepth(60).setAlpha(0).setVisible(false);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05030f, 0.74));
    const pg = this.add.graphics();
    pg.fillStyle(0x0a0618, 0.9).fillRoundedRect(W / 2 - 580, 140, 1160, 820, 48);
    pg.lineStyle(6, 0xf7931a, 0.95).strokeRoundedRect(W / 2 - 580, 140, 1160, 820, 48);
    pg.lineStyle(20, 0xf7931a, 0.16).strokeRoundedRect(W / 2 - 590, 130, 1180, 840, 56);
    pg.fillStyle(0xf7931a, 0.1).fillRoundedRect(W / 2 - 420, 320, 840, 200, 32);
    pg.lineStyle(2, 0xffffff, 0.14).lineBetween(W / 2 - 480, 728, W / 2 + 480, 728);
    c.add(pg);
    const title = this.add.text(W / 2, 228, timeUp ? 'さいごまで よけきった！' : 'けっか', glowStyle(80, '#FFFFFF', '#00E5FF')).setOrigin(0.5);
    c.add(title);
    await step();
    if (this.disposed) return;
    const scoreT = this.add.text(0, 420, String(finalScore), glowStyle(170, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0, 0.5);
    const pad = Math.round(170 * 0.3) * 2;
    const tw = scoreT.width - pad * 2;
    const coinW = 150;
    const left = W / 2 - (coinW + 30 + tw) / 2;
    c.add(this.add.image(left + coinW / 2, 420, 'coin').setScale(1.2));
    scoreT.setX(left + coinW + 30 - pad).setText('0');
    c.add(scoreT);
    await step();
    if (this.disposed) return;
    const lines = [`とった ₿コイン ${this.coins}まい`, `よけた かず ${this.dodged}`];
    if (this.nears > 0) lines.push(`ギリギリ ${this.nears}かい`);
    const statsT = this.add.text(W / 2, 625, lines.join('\n'), textStyle(42, '#E8E0FF', { lineSpacing: 8 })).setOrigin(0.5).setAlpha(0);
    c.add(statsT);
    await step();
    if (this.disposed) return;
    const rank = [...C.RANKS].reverse().find((r) => finalScore >= r.min) ?? C.RANKS[0];
    const rankT = this.add.text(W / 2, 805, rank.title, glowStyle(76, rank.color, rank.color)).setOrigin(0.5).setAlpha(0);
    c.add(rankT);
    await step();
    if (this.disposed) return;
    const hookT = this.add.text(W / 2, 900, this.hookLine(finalScore), textStyle(40, '#FFE9A0', { strokeThickness: 6 })).setOrigin(0.5).setAlpha(0);
    c.add(hookT);
    const b = this.add.image(W - 230, H - 230, 'bitty_happy').setScale(0.95);
    c.add(b);
    // タイムアップのときは「いきのこった！」を読む時間（1.1秒）を待ってから出す
    if (timeUp) await this.wait(Math.max(0, 1100 - (this.time.now - t0)));
    if (this.disposed) return;
    c.setVisible(true).setAlpha(1).setY(30);
    this.tweens.add({ targets: c, y: 0, duration: 320, ease: 'Cubic.Out' });
    title.setScale(0.3);
    this.tweens.add({ targets: title, scale: 1, duration: 300, ease: 'Back.Out' });
    this.tweens.add({ targets: b, y: b.y - 40, yoyo: true, repeat: -1, duration: 380, ease: 'Sine.InOut' });

    // 点数を数えあげる（大きな影つき文字を毎フレーム描きなおすと重いので 3フレームに1回）
    const counter = { v: 0 };
    let lastShown = -1;
    let frame = 0;
    this.tweens.add({
      targets: counter,
      v: finalScore,
      duration: Math.min(1400, 300 + finalScore * 2),
      ease: 'Cubic.Out',
      onUpdate: () => {
        if (frame++ % 3) return;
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
        rankT.setScale(1.8);
        this.tweens.add({ targets: rankT, alpha: 1, scale: 1, duration: 350, ease: 'Back.Out' });
        this.tweens.add({ targets: hookT, alpha: 1, delay: 450, duration: 300 });
        this.confetti.start();
        this.time.delayedCall(1800, () => this.confetti.active && this.confetti.stop());
        this.sparks.explode(40, W / 2, 430);
      },
    });

    await this.wait(C.END_SHOW_MS);
    if (this.disposed) return;
    try {
      await this.ctx.ranking.submit(finalScore, { coins: this.coins, dodged: this.dodged, nears: this.nears, survived: timeUp });
    } catch (e) {
      console.error('[bitty-dodge] ranking', e);
    }
    if (this.disposed) return;
    this.ctx.exit({ score: finalScore });
  }

  /** 「もう1回」と思える ひとこと：きょうの ランキングの位置、または つぎの称号まで あと何点 */
  private hookLine(total: number) {
    const next = C.RANKS.find((r) => r.min > total);
    const top = this.topScores;
    if (top && total > 0) {
      const place = 1 + top.filter((t) => t.score > total).length;
      if (place <= 10) return `🏆 きょうの ランキング ${place}い！`;
      const tenth = top[9]?.score;
      if (tenth !== undefined && tenth - total < 150) return `あと ${tenth - total + 1}てんで ランキング入り！`;
    }
    if (next) return `あと ${next.min - total}てんで「${next.title}」！`;
    return 'すごい！ もういっかい きろくに ちょうせん！';
  }

  // ---------------- 表示 ----------------

  private hint(text: string, camSub: string, keySub: string) {
    for (const h of this.hintCur) h.setVisible(false);
    const sub = this.usingCamera() ? camSub : keySub;
    const a = this.cachedText(`hint:${text}`, () => this.add.text(0, -18, text, glowStyle(70, '#FFFFFF', '#FFB020')).setOrigin(0.5));
    const b = this.cachedText(`hintsub:${sub}`, () => this.add.text(0, 48, sub, textStyle(36, '#FFE27A', { strokeThickness: 0 })).setOrigin(0.5));
    for (const t of [a, b]) if (t.parentContainer !== this.hintBox) this.hintBox.add(t);
    this.hintCur = [a, b];
    this.tweens.killTweensOf(this.hintBox);
    this.hintBox.setAlpha(1).setScale(0.6);
    this.tweens.add({ targets: this.hintBox, scale: 1, duration: 260, ease: 'Back.Out' });
    this.tweens.add({ targets: this.hintBox, alpha: 0, delay: 2600, duration: 350 });
    this.synth?.charge(0.8);
  }

  private flashState(text: string, color: string, glow: string) {
    if (this.state !== 'play' && this.state !== 'howto') return;
    if (this.curState) this.curState.setVisible(false);
    const t = this.stateTextFor(text, color, glow);
    this.curState = t;
    t.setScale(0.8).setPosition(this.av.ball.x, this.av.ball.y - this.av.ball.r - 80);
    this.tweens.add({ targets: t, scale: 1, duration: 150, ease: 'Back.Out' });
    this.tweens.add({ targets: t, alpha: 0, y: t.y - 40, delay: 350, duration: 300, onComplete: () => t.setVisible(false) });
  }

  private popup(x: number, y: number, text: string, color: string, size: number, glow = '#FF7A20') {
    x = clamp(x, 200, W - 200);
    const t = this.popupText(text, color, size, glow).setPosition(x, y).setScale(0.5);
    this.tweens.add({ targets: t, scale: 1, duration: 160, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 100, alpha: { from: 1, to: 0 }, duration: 850, delay: 140, ease: 'Cubic.Out', onComplete: () => t.setVisible(false) });
  }

  private ring(x: number, y: number, tint: number, scale: number, dur: number) {
    const r = this.add.image(x, y, 'ring').setBlendMode(Phaser.BlendModes.ADD).setDepth(26).setTint(tint).setScale(0.15);
    this.tweens.add({ targets: r, scale, alpha: 0, duration: dur, ease: 'Cubic.Out', onComplete: () => r.destroy() });
  }

  private bumpScore() {
    this.tweens.killTweensOf(this.scoreText);
    this.scoreText.setScale(1.25);
    this.tweens.add({ targets: this.scoreText, scale: 1, duration: 200, ease: 'Back.Out' });
  }

  private zoomPunch(z: number) {
    const cam = this.cameras.main;
    this.tweens.killTweensOf(cam);
    cam.setZoom(z);
    this.tweens.add({ targets: cam, zoom: 1, duration: 260, ease: 'Cubic.Out' });
  }

  private toast(text: string) {
    const lines = this.toastText.alpha > 0.6 && this.toastText.text ? this.toastText.text.split('\n') : [];
    lines.push(text);
    this.tweens.killTweensOf(this.toastText);
    this.toastText.setText(lines.slice(-3).join('\n')).setAlpha(1);
    this.tweens.add({ targets: this.toastText, alpha: 0, delay: 2200, duration: 500 });
  }

  private animateStage(dt: number) {
    const s = dt / 1000;
    for (const c of this.clouds) {
      c.x += (c.getData('v') as number) * s * (this.storm ? 6 : 1);
      if (c.x > W + 400) c.x = -400;
    }
    // あらし：赤いふち
    this.frameG.clear();
    if (this.storm && this.state === 'play') {
      const a = 0.45 + 0.35 * Math.sin(this.t * 9);
      this.frameG.lineStyle(14, 0xff2040, a).strokeRect(7, 7, W - 14, H - 14);
      this.frameG.lineStyle(40, 0xff2040, a * 0.25).strokeRect(20, 20, W - 40, H - 40);
      this.stormText.setScale(1 + 0.04 * Math.sin(this.t * 10));
    }
  }

  /** bittyくん（自分）を描く */
  private drawAvatar(dt: number) {
    const av = this.av;
    const s = dt / 1000;
    this.squash = lerp(this.squash, 0, 1 - Math.exp(-s / 0.09));
    if (this.faceMs > 0) {
      this.faceMs -= dt;
      if (this.faceMs <= 0) this.faceKind = 'n';
    }
    const blink = this.invulnMs > 0 && this.state === 'play' && Math.floor(this.invulnMs / 90) % 2 === 0;
    const alpha = blink ? 0.35 : 1;
    const crouch = clamp((av.ball.y - (C.SHOULDER_Y + C.BALL_DY)) / C.KEY_CROUCH, 0, 1);
    const breathe = Math.sin(this.t * 3.2) * 0.015;
    const sqY = 1 - this.squash - crouch * 0.08 + breathe;
    const sqX = 1 + this.squash * 0.8 + crouch * 0.06 - breathe;

    // かげ
    const air = av.air;
    this.shadow.setPosition(av.ball.x, C.GROUND_Y + 8).setScale(1.15 - air / 900, 1 - air / 900).setAlpha(0.8 - air / 900);

    // 足：くつ（bittyくんは手足が見えない着ぐるみ。くつと手袋が体のまわりで動く）
    this.legG.clear();
    this.drawLegs(alpha, av);
    for (let k = 0; k < 2; k++) {
      const sd = k === 0 ? -1 : 1;
      this.shoes[k].setPosition(av.feet[k].x + sd * 10, av.feet[k].y - 30).setAlpha(alpha).setRotation(air > 4 ? -sd * 0.35 : 0);
    }
    this.armG.clear();
    // 体（顔つきは 体の絵ごと かえる）
    const rot = av.lean * 0.7;
    const bk = `body_${this.faceKind}`;
    if (this.bodyImg.texture.key !== bk) this.bodyImg.setTexture(bk);
    this.bodyImg.setPosition(av.ball.x, av.ball.y).setScale(sqX * BODY_VIS, sqY * BODY_VIS).setRotation(rot).setAlpha(alpha);
    // 手ぶくろ
    const cg = this.cursorG;
    cg.clear();
    // つづける？の間は、パネルの上に 手（カメラの手）だけ出す
    const cont = this.state === 'continue';
    cg.setDepth(cont ? 45 : 24);
    for (let k = 0; k < 2; k++) {
      const h = av.hands[k];
      const sh = av.shoulders[k];
      // 指先は 肩から手の向き（下げると下向き、上げると上向き）。近いときは まっすぐ上に もどす
      const dx = h.x - sh.x;
      const dy = h.y - sh.y;
      const near = clamp(Math.hypot(dx, dy) / 120, 0, 1);
      const ang = Math.atan2(dx, -dy) * near;
      this.gloves[k].setPosition(h.x, h.y).setRotation(ang).setAlpha(alpha).setScale(1).setDepth(cont ? 45 : 25).setVisible(!cont || av.handLive[k]);
      // カメラの手が見えているときは、光る輪（自分の手のカーソル）
      if (av.handLive[k] && (this.state === 'play' || this.state === 'howto' || this.state === 'continue')) {
        const p = 0.6 + 0.4 * Math.sin(this.t * 8 + k);
        cg.lineStyle(6, 0x00e5ff, 0.8 * p).strokeCircle(h.x, h.y, 62);
        cg.lineStyle(14, 0x00e5ff, 0.18).strokeCircle(h.x, h.y, 66);
      }
    }
  }

  /** 体とくつのあいだ：毛のあし（もも→すね）。Blender で描いた毛の筒を 関節から関節へ のばして置く */
  private drawLegs(alpha: number, av: Avatar) {
    for (let k = 0; k < 2; k++) {
      const foot = { x: av.feet[k].x, y: av.feet[k].y - 34 };
      const bones: [P2, P2, number][] = [
        [av.hips[k], av.knees[k], 0.95],
        [av.knees[k], foot, 0.82],
      ];
      bones.forEach(([a, b, w], j) => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.max(1, Math.hypot(dx, dy));
        this.legs[k * 2 + j]
          .setPosition(a.x, a.y)
          .setRotation(Math.atan2(dy, dx) - Math.PI / 2)
          .setScale(w, len / LEG.bone)
          .setAlpha(alpha);
      });
    }
  }

  private updateHud(_dt: number) {
    if (this.shownScore !== this.score) {
      this.shownScore = this.score;
      this.scoreText.setText(String(this.score));
    }
    const sec = Math.max(0, Math.ceil(this.remainMs / 1000));
    const urgent = this.storm && this.state === 'play';
    setTextColor(this.timeText, String(sec), urgent ? '#FFB0C0' : '#FFFFFF');
    this.timeText.setScale(urgent && sec <= 10 ? 1 + 0.08 * Math.max(0, Math.sin(this.t * 12)) : 1);
    const f = clamp(this.remainMs / C.PLAY_MS, 0, 1);
    this.timeBar.clear();
    this.timeBar.fillStyle(0xffffff, 0.12).fillRoundedRect(W / 2 - 150, 126, 300, 10, 5);
    // あらしが来るところに しるし
    this.timeBar.fillStyle(0xff2040, 0.6).fillRect(W / 2 - 150 + 300 * (C.STORM_LAST_MS / C.PLAY_MS) - 2, 122, 4, 18);
    this.timeBar.fillStyle(urgent ? 0xff3fa4 : 0x00e5ff, 1).fillRoundedRect(W / 2 - 150, 126, Math.max(10, 300 * f), 10, 5);
    this.hearts.forEach((h, i) => {
      const key = i < this.lives ? 'heart' : 'heart_empty';
      if (h.texture.key !== key) h.setTexture(key);
    });
  }
}
