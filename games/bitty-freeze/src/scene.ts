// ピタッと bitty 本体（Phaser 3）。
// 流れ：あそびかた（あしぶみ or スペースでスタート）→ プレイ（75秒）→ タイムアップ → 結果 → ランキング → ctx.exit()
// プレイ：インフレおにが うしろを むいて「ね・だ・ん・が・あ・が・っ・た」と数える
//   - 数えている間：その場で足ぶみ（カメラ）／スペース連打（キーボード）で bittyくんが進む。動くほど速い
//   - おにが ふりむいたら：ピタッと止まる。動くと「ゆれメーター」がたまり、いっぱいで見つかる → うしろに もどされる
//   - おにの まえまで来たら：てを あげて（キーボードはスペース/↑）タッチ！ → +100てん、スタートから もう一回
//   - 最後の20秒はラストスパート：タッチ 2ばい、おにが はやくなる
// 動き（時間・おに・bitty）はすべて update() の中で自前で進めるので、止めるのは簡単：
//   - pause() 中は update() が何もしない（Phaser のループも止まる）
//   - 再開時・カメラの前に戻ったときは3秒カウントダウンの間 何も進めない
import Phaser from 'phaser';
import type { CameraFrame, GameContext, GameModule } from '@bg/types';
import { fonts } from '@bg/ui';
import { GOAL_X, GROUND_Y, H, ONI_H, ONI_X, START_X, W, makeTextures } from './art';
import * as C from './config';
import { G as GEST, initMotion, stepMotion, type MotionState } from './gesture';
import { PHRASES, finalScore, planCount, rng, speedOf, stepShake, walkPower, type CountPlan } from './rules';
import { Synth } from './sfx';
import { BITTY_ANCHOR_Y, BITTY_RUN, IMAGES, type BittyFrame } from './assets';

type State = 'howto' | 'play' | 'end';
type Phase = 'ready' | 'count' | 'turn' | 'watch' | 'back' | 'caught' | 'touched';
export type CameraState = 'loading' | 'on' | 'off';
type Img = Phaser.GameObjects.Image;
type Txt = Phaser.GameObjects.Text;

interface Hooks {
  isPaused(): boolean;
}

const INK = '#1A0B2E';
const CAM_W = 320;
const CAM_H = 180;
/**
 * 長さが変わる角丸のバー。幅が角の丸み×2 より小さい角丸四角を描くと、Phaser の三角形分割が
 * とても重くなる（残り時間 0.6秒の時間バーで 1フレーム 20ms かかっていた）ので、丸みを幅に合わせる
 */
function bar(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number, r: number) {
  if (w < 1) return;
  const rr = Math.min(r, w / 2, h / 2);
  if (rr < 1) g.fillRect(x, y, w, h);
  else g.fillRoundedRect(x, y, w, h, rr);
}

const MX = W / 2 - 90; // 下のメーターの まんなか
const BITTY_SCALE = 0.8; // bitty くん（512px の絵）→ 高さ 約250px
const BITTY_Y = 4; // 足もと（道の中心線より ほんの少し手前）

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
  const blur = Math.round(size * 0.25);
  return textStyle(size, color, {
    shadow: { offsetX: 0, offsetY: 0, color: glow, blur, fill: true, stroke: true },
    padding: { x: blur * 2, y: blur * 2 },
    ...extra,
  });
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** 色が変わるときだけ setColor（setColor は同じ色でも文字を描きなおす） */
const setColorIf = (t: Phaser.GameObjects.Text, c: string) => {
  if (t.style.color !== c) t.setColor(c);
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
const distX = (d: number) => START_X + (GOAL_X - START_X) * clamp(d / C.GOAL, 0, 1);

export class FreezeScene extends Phaser.Scene {
  constructor(
    private ctx: GameContext,
    private game_: GameModule,
    private hooks: Hooks,
  ) {
    super('bitty-freeze');
  }

  // ---- 進行 ----
  state: State = 'howto';
  phase: Phase = 'ready';
  private phaseT = 0;
  private remainMs = C.PLAY_MS;
  private countdownMs = 0;
  private lastCountSec = 0;
  private spurt = false;
  private lastTickSec = 99;
  private disposed = false;
  private ready = false;

  // ---- おに ----
  private r = rng((Date.now() & 0xffff) ^ 0x5bd1);
  private plan: CountPlan | null = null;
  private said = 0;
  private countIndex = 0;
  private phraseIndex = 0;
  private peeked = false;
  private heartAcc = 0;

  // ---- bitty ----
  dist = 0;
  private vel = 0;
  private roundStartDist = 0;
  private stepPhase = 0;
  private lastStepSign = 1;
  private meter = 0;
  private maxMeter = 0;
  private touches = 0;
  private freezes = 0;
  private perfects = 0;
  private caughtCount = 0;
  private score = 0;
  private shownScore = 0;
  private shake = 0; // 画面の小さなゆれ（見つかったとき）

  // ---- 入力 ----
  private ms: MotionState = initMotion();
  private cameraState: CameraState = 'loading';
  private camVideo: HTMLVideoElement | null = null;
  private camFrame: CameraFrame | null = null;
  private lastFrameAt = 0;
  private seenPerson = false;
  private kbPower = 0;
  private camLive = false;
  private touchLabel!: Txt;
  private stareText!: Txt;
  private spurtChip!: Txt;
  private kbLast = -1e9;
  private kbQueue: ('ok' | 'up')[] = [];
  private away = false;
  private howtoT = 0;
  private howtoReadyMs = 0;
  private offs: (() => void)[] = [];
  private synth: Synth | null = null;

  // ---- 表示 ----
  private world!: Phaser.GameObjects.Container;
  private oni!: Img;
  private oniShadow!: Img;
  private oniAura!: Img;
  private oniBaseScale = 1;
  private bitty!: Phaser.GameObjects.Container;
  private bittyImg!: Img;
  private bittyFrame: BittyFrame = 'front-idle';
  private bittyShadow!: Img;
  private lanterns: { img: Img; glow: Img; x: number; lit: boolean }[] = [];
  private touchZone!: Img;
  private coldTint!: Phaser.GameObjects.Rectangle;
  private spurtTint!: Phaser.GameObjects.Rectangle;
  private vignette!: Img;
  private countBox!: Phaser.GameObjects.Container;
  private countChars: Txt[] = [];
  private countSets: { box: Phaser.GameObjects.Container; chars: Txt[] }[] = []; // かけごえの文字（フレーズごとに先に作っておく）
  private textCache = new Map<string, Txt[]>(); // 影つき文字の使い回し（作るたびに描くと 10〜30ms 止まる）
  private curBig: Txt | null = null;
  private curCue: Txt | null = null;
  private playMs = 0; // プレイが進んだ時間（れんしゅうの判定）
  private bannerC: Phaser.GameObjects.Container | null = null;
  private topScores: { name: string; score: number }[] | null = null;
  private meterG!: Phaser.GameObjects.Graphics;
  private meterLabel!: Txt;
  private meterIcon!: Txt;
  private headMeterG!: Phaser.GameObjects.Graphics;
  private scoreText!: Txt;
  private timeText!: Txt;
  private timeBar!: Phaser.GameObjects.Graphics;
  private touchText!: Txt;
  private hintText!: Txt;
  private bigCount!: Txt;
  private touchPrompt!: Phaser.GameObjects.Container;
  private camTex: Phaser.Textures.CanvasTexture | null = null;
  private camImg!: Img;
  private camFrameG!: Phaser.GameObjects.Graphics;
  private camLabel!: Txt;
  private kbPanel!: Phaser.GameObjects.Container;
  private awayPanel!: Phaser.GameObjects.Container;
  private howto: Phaser.GameObjects.Container | null = null;
  private howtoFig: { g: Phaser.GameObjects.Graphics; ring: Phaser.GameObjects.Graphics; t: number; bitty: Img } | null = null;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private stars!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparkle!: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti!: Phaser.GameObjects.Particles.ParticleEmitter;

  // ================= index.ts から =================

  setCameraState(s: CameraState) {
    this.cameraState = s;
  }

  setCameraVideo(v: HTMLVideoElement | null) {
    this.camVideo = v;
  }

  /** カメラの1フレーム（開発中は合成フレームも）。止まっている間は無視 */
  onCameraFrame(f: CameraFrame) {
    if (this.disposed || this.hooks.isPaused()) return;
    const now = performance.now();
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 1 / 30;
    this.lastFrameAt = now;
    this.camFrame = f;
    stepMotion(this.ms, f, dt);
    if (this.ms.present) this.seenPerson = true;
  }

  onPause() {
    this.kbQueue = [];
    this.synth?.suspend();
  }

  onResume() {
    this.synth?.resume();
    this.lastFrameAt = 0;
    this.ms = initMotion(); // 止まっていた間の位置との差を動きとみなさない
    if (this.state === 'play' && this.ready) this.startCountdown();
  }

  dispose() {
    this.disposed = true;
    this.offs.forEach((f) => f());
    this.offs = [];
    this.synth?.close();
    this.synth = null;
  }

  // 開発用（ボットが見る）
  get atGoal() {
    return this.dist >= C.GOAL - 0.01;
  }
  get running() {
    return this.state === 'play' && this.countdownMs <= 0 && !this.away;
  }

  private startCountdown() {
    this.countdownMs = C.RESUME_COUNTDOWN_MS;
    this.lastCountSec = 0;
  }

  // ================= Phaser =================

  preload() {
    for (const [k, url] of Object.entries(IMAGES)) if (!this.textures.exists(k)) this.load.image(k, url);
  }

  create() {
    makeTextures(this);
    this.synth = new Synth();

    this.buildWorld();
    this.buildHud();
    this.buildCamera();

    this.offs.push(
      this.ctx.input.on('ok', () => this.onKey('ok')),
      this.ctx.input.on('up', () => this.onKey('up')),
    );
    this.warmTexts();
    this.banner('ラストスパート！', '');
    this.showHowto();
    this.ready = true;
  }

  private onKey(k: 'ok' | 'up') {
    if (this.hooks.isPaused() || this.disposed) return;
    this.kbLast = performance.now();
    this.kbQueue.push(k);
  }

  private buildWorld() {
    const c = this.add.container(0, 0).setDepth(0);
    // 背景（Blender：夕やけの街・丘・木・石だたみの道。道の中心線が GROUND_Y）
    c.add(this.add.image(0, 0, 'bf_bg').setOrigin(0).setDisplaySize(W, H));
    this.world = c;

    // 道ぞいの ちょうちん（距離の目じるし。bitty が通ると明るくなる）
    for (let k = 1; k <= 4; k++) {
      const x = START_X + ((GOAL_X - START_X) * k) / 5;
      this.add.image(x, GROUND_Y - 38, 'bf_post').setOrigin(0.5, 1).setScale(0.5).setDepth(2);
      const glow = this.add.image(x, GROUND_Y - 196, 'bf_glow').setScale(2.4).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.15).setTint(0xffb050).setDepth(2);
      const img = this.add.image(x, GROUND_Y - 252, 'bf_lantern_off').setOrigin(0.5, 0.04).setScale(0.6).setDepth(3);
      this.tweens.add({ targets: img, angle: { from: -4, to: 4 }, duration: 1400 + k * 170, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
      this.lanterns.push({ img, glow, x, lit: false });
    }
    // スタートの旗
    this.add.image(START_X - 91, GROUND_Y - 34, 'bf_flag').setOrigin(0.5, 1).setScale(0.5).setDepth(2);
    this.add.text(START_X - 30, GROUND_Y + 92, 'スタート', textStyle(34, '#FFFFFF')).setOrigin(0.5).setDepth(2);
    // スタートライン
    const line = this.add.graphics().setDepth(1);
    for (let i = 0; i < 6; i++) {
      line.fillStyle(i % 2 ? 0x1a0b2e : 0xffffff, 0.9).fillRect(START_X - 70, GROUND_Y - 46 + i * 15.3, 14, 15.3);
    }

    // タッチゾーン（おにの まえの光る場所）
    this.touchZone = this.add.image(GOAL_X + 70, GROUND_Y, 'bf_glow').setScale(4.2, 1.1).setTint(0xffe14d).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.35).setDepth(1);
    this.tweens.add({ targets: this.touchZone, alpha: { from: 0.2, to: 0.5 }, duration: 700, yoyo: true, repeat: -1 });

    // おに
    this.oniAura = this.add.image(ONI_X, GROUND_Y - 280, 'bf_glow').setScale(6.5).setBlendMode(Phaser.BlendModes.ADD).setTint(0xff2050).setAlpha(0).setDepth(3);
    this.oniShadow = this.add.image(ONI_X, GROUND_Y + 14, 'bf_shadow').setScale(2.6, 1.6).setDepth(3);
    this.oni = this.add.image(ONI_X, GROUND_Y + 22, 'bf_oni_back').setOrigin(0.5, 569 / ONI_H).setDepth(4);
    this.oniBaseScale = 1;

    // bitty
    this.bittyShadow = this.add.image(START_X, GROUND_Y + 6, 'bf_shadow').setScale(1.1, 1).setDepth(5);
    this.bitty = this.add.container(START_X, GROUND_Y).setDepth(6);
    // 共通の bitty くん（Blender）。足ぶみは side-run の8コマ、止まると正面
    this.bittyImg = this.add.image(0, BITTY_Y, 'bb_front-idle').setOrigin(0.5, BITTY_ANCHOR_Y).setScale(BITTY_SCALE);
    this.bitty.add(this.bittyImg);

    // 見られている間の ひんやり／ラストスパートの赤
    this.coldTint = this.add.rectangle(W / 2, H / 2, W, H, 0x6fb8ff, 1).setAlpha(0).setDepth(7).setBlendMode(Phaser.BlendModes.MULTIPLY);
    this.spurtTint = this.add.rectangle(W / 2, H / 2, W, H, 0xff3050, 1).setAlpha(0).setDepth(7).setBlendMode(Phaser.BlendModes.ADD);
    this.vignette = this.add.image(W / 2, H / 2, 'bf_vignette').setDisplaySize(W, H).setTint(0xff1030).setAlpha(0).setDepth(28);

    const particle = (tex: string, cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, depth = 15) =>
      this.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
    this.dust = particle(
      'bf_puff',
      { speedX: { min: -160, max: -40 }, speedY: { min: -90, max: -20 }, lifespan: { min: 300, max: 600 }, scale: { start: 0.7, end: 1.6 }, alpha: { start: 0.7, end: 0 } },
      5,
    );
    this.stars = particle('bf_star', {
      speed: { min: 260, max: 760 },
      lifespan: { min: 600, max: 1100 },
      scale: { start: 1.3, end: 0.2 },
      rotate: { min: 0, max: 360 },
      gravityY: 900,
    });
    this.sparkle = particle('bf_dot', {
      speed: { min: 100, max: 420 },
      lifespan: { min: 300, max: 700 },
      scale: { start: 1.6, end: 0 },
      blendMode: 'ADD',
      tint: [0xbfe8ff, 0xffffff, 0x8fd0ff],
    });
    this.confetti = particle(
      'bf_chip',
      {
        x: { min: 0, max: W },
        y: -40,
        speedY: { min: 220, max: 420 },
        speedX: { min: -60, max: 60 },
        lifespan: 3200,
        rotate: { min: 0, max: 360 },
        scale: { min: 0.8, max: 1.5 },
        gravityY: 120,
        tint: [0xffb020, 0xffd23f, 0xff6fd0, 0x00e5ff, 0x7cff6b],
        frequency: 30,
      },
      62,
    );
  }

  private panel(x: number, y: number, w: number, h: number, color: number, depth = 30, alpha = 0.7) {
    const g = this.add.graphics().setDepth(depth);
    g.fillStyle(0x1a0b2e, alpha).fillRoundedRect(x, y, w, h, 28);
    g.lineStyle(4, color, 0.95).strokeRoundedRect(x, y, w, h, 28);
    g.lineStyle(10, color, 0.18).strokeRoundedRect(x - 4, y - 4, w + 8, h + 8, 32);
    return g;
  }

  private buildHud() {
    this.panel(28, 24, 380, 124, 0xf7931a);
    this.add.text(54, 50, 'スコア', textStyle(28, '#FFD08A', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.scoreText = this.add.text(380, 96, '0', glowStyle(78, '#FFFFFF', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(31);

    this.panel(W / 2 - 190, 24, 380, 124, 0x00e5ff);
    this.add.text(W / 2 - 160, 80, 'のこり', textStyle(34, '#9FE8FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    // glowStyle の余白（ぼかし×2）ぶん右にずらす。見た目の右はしは W/2+66
    this.timeText = this.add.text(W / 2 + 66 + 44, 76, '', glowStyle(88, '#FFFFFF', '#00E5FF', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(31);
    this.add.text(W / 2 + 78, 94, 'びょう', textStyle(28, '#9FE8FF', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.timeBar = this.add.graphics().setDepth(31);

    // 右上はシェルの「メニューにもどる」があるので少し下げる
    this.panel(W - 318, 96, 290, 104, 0xffe14d);
    this.add.text(W - 290, 148, 'タッチ', textStyle(36, '#FFE9A0', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.touchText = this.add.text(W - 52, 146, '0', glowStyle(76, '#FFFFFF', '#FFB020', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(31);

    // おにの かけごえ
    this.countBox = this.add.container(W / 2, 262).setDepth(32);
    this.buildCountSets();

    // メーター（下のまんなか）
    // （右下はシェルの「えいぞうは ほぞんしません」があるので少し左に寄せる）
    this.panel(MX - 400, 950, 800, 108, 0xffffff, 30, 0.72);
    this.meterIcon = this.add.text(MX - 340, 1004, '👣', textStyle(56, '#FFFFFF', { strokeThickness: 0 })).setOrigin(0.5).setDepth(31);
    this.meterLabel = this.add.text(MX - 280, 1004, 'あるく', textStyle(42, '#B8FFC8')).setOrigin(0, 0.5).setDepth(31);
    this.meterG = this.add.graphics().setDepth(31);
    this.headMeterG = this.add.graphics().setDepth(27);

    this.spurtChip = this.add.text(W - 173, 254, 'ラストスパート\nタッチ 2ばい！', glowStyle(34, '#FFE9A0', '#FF2050', { lineSpacing: -2 })).setOrigin(0.5).setDepth(31).setVisible(false);
    this.tweens.add({ targets: this.spurtChip, scale: { from: 1, to: 1.08 }, duration: 380, yoyo: true, repeat: -1 });
    this.stareText = this.add.text(ONI_X - 330, GROUND_Y - 350, 'じーっ…', glowStyle(64, '#FFFFFF', '#FF2050')).setOrigin(0.5).setDepth(33).setAlpha(0);
    this.tweens.add({ targets: this.stareText, scale: { from: 1, to: 1.12 }, duration: 300, yoyo: true, repeat: -1 });
    this.hintText = this.add.text(W / 2, 520, '', glowStyle(52, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setDepth(33);
    this.bigCount = this.add.text(W / 2, H / 2, '', glowStyle(380, '#FFFFFF', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 0 })).setOrigin(0.5).setDepth(45).setAlpha(0);

    // タッチの合図（おにの まえ）
    const tp = this.add.container(GOAL_X + 30, GROUND_Y - 330).setDepth(34).setVisible(false);
    const bubble = this.add.graphics();
    bubble.fillStyle(0xffffff, 1).fillRoundedRect(-190, -70, 380, 120, 36);
    bubble.fillTriangle(-30, 48, 30, 48, 0, 90);
    bubble.lineStyle(6, 0x1a0b2e, 1).strokeRoundedRect(-190, -70, 380, 120, 36);
    tp.add(bubble);
    this.touchLabel = this.add.text(0, -10, 'スペースで\nタッチ！', textStyle(40, '#1A0B2E', { strokeThickness: 0, lineSpacing: -4 })).setOrigin(0.5);
    tp.add(this.touchLabel);
    this.tweens.add({ targets: tp, y: GROUND_Y - 350, duration: 380, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    this.touchPrompt = tp;

    // カメラの前に もどってね
    const ap = this.add.container(0, 0).setDepth(70).setVisible(false);
    ap.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.78));
    ap.add(this.add.text(W / 2, H / 2 - 60, '📷 カメラの まえに\nもどってね', glowStyle(110, '#FFFFFF', '#00E5FF', { lineSpacing: 10 })).setOrigin(0.5));
    ap.add(this.add.text(W / 2, H / 2 + 150, 'もどってきたら つづきから はじまるよ（スペースでも つづく）', textStyle(42, '#CFE8FF')).setOrigin(0.5));
    this.awayPanel = ap;
  }

  private buildCamera() {
    if (this.textures.exists('bf_cam')) this.textures.remove('bf_cam');
    this.camTex = this.textures.createCanvas('bf_cam', CAM_W, CAM_H);
    const px = 28;
    const py = 172;
    this.camFrameG = this.add.graphics().setDepth(57).setVisible(false);
    this.camImg = this.add.image(px, py, 'bf_cam').setOrigin(0).setDepth(57.5).setVisible(false);
    this.camLabel = this.add.text(px + 10, py + 6, '', textStyle(24, '#FFFFFF', { strokeThickness: 6, align: 'left' })).setOrigin(0).setDepth(58).setVisible(false);
    // カメラが無いとき：キーボードの説明
    const kp = this.add.container(px, py).setDepth(57).setVisible(false);
    const g = this.add.graphics();
    g.fillStyle(0x1a0b2e, 0.7).fillRoundedRect(0, 0, 440, 120, 22);
    g.lineStyle(3, 0xffffff, 0.6).strokeRoundedRect(0, 0, 440, 120, 22);
    kp.add(g);
    kp.add(this.add.text(220, 60, 'キーボード：スペース れんだで\nすすむ・はなすと とまる', textStyle(26, '#FFFFFF', { strokeThickness: 0, lineSpacing: 6 })).setOrigin(0.5));
    this.kbPanel = kp;
  }

  // ================= 毎フレーム =================

  update(_t: number, deltaMs: number) {
    if (this.disposed || this.hooks.isPaused()) return;
    const dt = Math.min(deltaMs, 100) / 1000;
    const now = performance.now();
    const camLive = this.cameraState === 'on' || now - this.lastFrameAt < 800;
    if (camLive !== this.camLive) {
      this.camLive = camLive;
      this.touchLabel.setText(camLive ? '🙋 てを あげて\nタッチ！' : 'スペースで\nタッチ！');
    }
    // フレームが来なくなったら（カメラが止まった）見失ったことにする
    if (this.lastFrameAt && now - this.lastFrameAt > 400) stepMotion(this.ms, null, dt);

    const keys = this.kbQueue;
    this.kbQueue = [];
    this.kbPower = Math.max(0, this.kbPower - C.KB_POWER_DECAY * dt);

    if (this.state === 'howto') this.updateHowto(dt, keys, camLive);
    else if (this.state === 'play') this.updatePlay(dt, keys, camLive, now);

    this.animateBitty(dt);
    this.updateHud(dt, camLive);
    this.drawCamera(camLive);
  }

  /** いまの歩くパワー（カメラとキーボードの大きいほう） */
  private power() {
    const cam = this.ms.present ? walkPower(this.ms.walk) : 0;
    return Math.max(cam, Math.min(1, this.kbPower));
  }

  private updateHowto(dt: number, keys: ('ok' | 'up')[], camLive: boolean) {
    this.howtoT += dt * 1000;
    for (const k of keys) if (k === 'ok') this.kbPower = Math.min(1.3, this.kbPower + C.KB_PRESS_POWER);
    const p = this.power();
    if (p > 0.25) this.howtoReadyMs += dt * 1000;
    else this.howtoReadyMs = Math.max(0, this.howtoReadyMs - dt * 500);
    if (this.howtoFig) {
      const k = clamp(this.howtoReadyMs / C.HOWTO_READY_MS, 0, 1);
      const ring = this.howtoFig.ring;
      ring.clear();
      ring.lineStyle(12, 0xffffff, 0.25).strokeCircle(0, 0, 32);
      if (k > 0) {
        ring.lineStyle(10, 0x7cff6b, 1).beginPath();
        ring.arc(0, 0, 32, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
        ring.strokePath();
      }
      if (p > 0.25 && Math.random() < dt * 8) this.synth?.step(Math.random() < 0.5, p);
      this.animateHowto(dt);
    }
    void camLive;
    const go = (this.howtoReadyMs >= C.HOWTO_READY_MS && this.howtoT >= C.HOWTO_MIN_MS) || this.howtoT >= C.HOWTO_MAX_MS;
    if (go) this.startPlay();
  }

  private updatePlay(dt: number, keys: ('ok' | 'up')[], camLive: boolean, now: number) {
    // カメラの前から いなくなったら止める（キーボードで遊んでいるときは止めない）
    const kbRecent = now - this.kbLast < C.KB_RECENT_MS;
    if (!this.away) {
      if (camLive && this.seenPerson && !this.ms.present && this.ms.lostT * 1000 > C.AWAY_MS && !kbRecent && this.countdownMs <= 0) {
        this.away = true;
        this.awayPanel.setVisible(true);
        this.synth?.whoosh();
      }
    } else {
      const back = (this.ms.present && this.ms.seenT * 1000 > C.AWAY_BACK_MS) || keys.length > 0 || !camLive;
      if (back) {
        this.away = false;
        this.awayPanel.setVisible(false);
        this.startCountdown();
      }
      return;
    }

    if (this.countdownMs > 0) {
      this.tickCountdown(dt);
      return;
    }

    this.phaseT += dt * 1000;
    this.remainMs -= dt * 1000;
    this.playMs += dt * 1000;
    if (!this.spurt && this.remainMs <= C.SPURT_MS) this.startSpurt();
    const sec = Math.ceil(this.remainMs / 1000);
    if (sec <= 5 && sec >= 1 && sec !== this.lastTickSec) {
      this.lastTickSec = sec;
      this.synth?.tick(1 - sec / 5);
    }
    if (this.remainMs <= 0) {
      this.remainMs = 0;
      void this.finish();
      return;
    }

    // キーボード
    let kbTouch = false;
    let kbMove = 0;
    for (const k of keys) {
      if (k === 'ok') {
        this.kbPower = Math.min(1.3, this.kbPower + C.KB_PRESS_POWER);
        kbMove++;
      }
      if (this.atGoal) kbTouch = true;
      else if (k === 'up') kbMove++;
    }

    const free = this.phase === 'ready' || this.phase === 'count';
    if (free) {
      const target = speedOf(this.power());
      this.vel += (target - this.vel) * (1 - Math.exp(-dt / 0.12));
      this.dist = Math.min(C.GOAL, this.dist + this.vel * dt);
      if (this.atGoal) {
        this.vel = 0;
        const camTouch = this.ms.present && this.ms.handUpT * 1000 >= C.TOUCH_HOLD_MS;
        if (camTouch || kbTouch) {
          this.doTouch();
          return;
        }
      }
    } else if (this.phase === 'turn') {
      // ブレーキ（すぐには止まれない）。この間はまだ動きを見ない
      this.vel *= Math.exp(-C.STOP_DECEL * dt);
      this.dist = Math.min(C.GOAL, this.dist + this.vel * dt);
    } else {
      this.vel = 0;
    }

    switch (this.phase) {
      case 'ready':
        if (this.phaseT >= C.READY_MS) this.beginCount();
        break;
      case 'count':
        this.updateCount();
        break;
      case 'turn':
        if (this.phaseT >= C.TURN_MS + C.GRACE_MS + (this.easy() ? C.EASY_GRACE_MS : 0)) {
          this.setPhase('watch');
          this.meter = 0;
          this.maxMeter = 0;
          this.heartAcc = 0;
        }
        break;
      case 'watch': {
        const motion = this.ms.present ? this.ms.motion : 0;
        this.meter = stepShake(this.meter, motion, dt, this.easy() ? C.EASY_GAIN : 1);
        this.meter += kbMove * C.KB_PRESS_SHAKE;
        if (this.ctx.input.isDown('ok')) this.meter += C.KB_HOLD_SHAKE * dt;
        this.maxMeter = Math.max(this.maxMeter, this.meter);
        this.heartAcc += dt;
        if (this.heartAcc > 0.62) {
          this.heartAcc = 0;
          this.synth?.heart();
        }
        if (this.meter >= 1) this.doCaught();
        else if (this.phaseT >= (this.plan?.watchMs ?? 2000)) this.endWatch();
        break;
      }
      case 'back':
        if (this.phaseT >= C.BACK_MS) this.setPhase('ready');
        break;
      default:
        break;
    }
  }

  /** はじめの15秒は れんしゅう（とまる猶予が長く、ゆれメーターが ゆっくり） */
  private easy() {
    return this.playMs < C.EASY_MS;
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseT = 0;
  }

  private level() {
    const base = this.touches >= 3 ? 2 : this.touches >= 1 ? 1 : 0;
    return base + (this.spurt ? 1 : 0);
  }

  // ---------------- おに ----------------

  private beginCount() {
    this.plan = planCount(this.r, this.level(), this.countIndex, this.phraseIndex);
    this.countIndex++;
    this.phraseIndex++;
    this.said = 0;
    this.peeked = false;
    this.roundStartDist = this.dist;
    this.setPhase('count');
    // 文字の箱（先に作ってあるものを出す。ここで作ると 影つき文字を10こ描くので 15ms ほど止まる）
    const set = this.countSets[(this.phraseIndex - 1) % this.countSets.length];
    for (const cs of this.countSets) cs.box.setVisible(cs === set);
    this.countChars = set.chars;
    for (const t of set.chars) {
      this.tweens.killTweensOf(t);
      t.setAlpha(0.13).setScale(1).clearTint();
    }
    this.tweens.killTweensOf(this.countBox);
    this.countBox.setAlpha(1).setScale(1);
    this.setCue(this.camLive ? 'あしぶみで すすめ！' : 'スペース れんだで すすめ！', '#B8FFC8', '#3DDC84');
  }

  /** かけごえの箱（フレーズごと）を はじめに作っておく */
  private buildCountSets() {
    for (const phrase of PHRASES) {
      const box = this.add.container(0, 0).setVisible(false);
      const n = phrase.length;
      const cw = Math.min(108, 1080 / n);
      const w = cw * n + 90;
      const g = this.add.graphics();
      g.fillStyle(0x1a0b2e, 0.78).fillRoundedRect(-w / 2, -86, w, 172, 44);
      // おにのほうへ しっぽ（おにが言っている）
      g.fillTriangle(w / 2 - 150, 84, w / 2 - 60, 84, w / 2 + 10, 150);
      g.lineStyle(5, 0xc58bff, 0.95).strokeRoundedRect(-w / 2, -86, w, 172, 44);
      g.lineBetween(w / 2 - 150, 86, w / 2 + 10, 150).lineBetween(w / 2 + 10, 150, w / 2 - 60, 86);
      box.add(g);
      const chars = phrase.map((ch, i) =>
        this.add.text(-((n - 1) * cw) / 2 + i * cw, 0, ch, glowStyle(Math.round(cw * 0.95), '#FFFFFF', '#C58BFF', { fontStyle: '900' })).setOrigin(0.5).setAlpha(0.13),
      );
      box.add(chars);
      this.countBox.add(box);
      this.countSets.push({ box, chars });
    }
  }

  private updateCount() {
    const p = this.plan!;
    const t = this.phaseT;
    while (this.said < p.times.length && t >= p.times[this.said]) {
      const i = this.said;
      const ch = this.countChars[i];
      const last = i === p.times.length - 1;
      if (ch) {
        // 色は tint で変える（setColor は文字を描きなおすので重い）
        ch.setAlpha(1).setScale(1.7);
        if (last) ch.setTint(0xff6f8a);
        else if (i >= p.times.length - 3) ch.setTint(0xffe14d);
        else ch.clearTint();
        this.tweens.add({ targets: ch, scale: 1, duration: 180, ease: 'Back.Out' });
      }
      this.synth?.voice(p.phrase[i], i, p.times.length, this.spurt);
      // おにが ちょっと ふくらむ（インフレ！）
      this.tweens.add({ targets: this.oni, scaleY: { from: this.oniBaseScale * 1.05, to: this.oniBaseScale }, duration: 160 });
      this.said++;
    }
    if (p.peek && !this.peeked && t >= p.peek.at) {
      this.peeked = true;
      this.doPeek(p.peek.ms);
    }
    if (t >= p.endMs) this.beginTurn();
  }

  private doPeek(ms: number) {
    this.synth?.peek();
    const q = this.cachedText('peek', () => this.add.text(0, 0, 'ん？', glowStyle(80, '#FFFFFF', '#C58BFF')).setOrigin(0.5).setDepth(33));
    q.setPosition(ONI_X - 60, GROUND_Y - 600).setScale(0.5);
    this.tweens.add({ targets: q, scale: 1, duration: 160, ease: 'Back.Out' });
    this.tweens.add({ targets: q, y: q.y - 30, alpha: { from: 1, to: 0 }, delay: ms - 250, duration: 250, onComplete: () => q.setVisible(false) });
    // ちらっと：横から 顔を のぞかせる（Blender の peek ポーズ）→ もとの うしろむきに
    this.oni.setTexture('bf_oni_peek');
    this.tweens.add({ targets: this.oni, angle: -4, x: ONI_X - 18, duration: 160, yoyo: true, hold: Math.max(100, ms - 340), ease: 'Sine.Out' });
    this.time.delayedCall(Math.max(160, ms - 120), () => {
      if (this.disposed || this.phase !== 'count') return;
      if (this.oni.texture.key === 'bf_oni_peek') this.oni.setTexture('bf_oni_back');
    });
  }

  private beginTurn() {
    this.setPhase('turn');
    this.synth?.turn();
    this.turnOni('bf_oni_front');
    this.setCue('ピタッ！ うごかないで！', '#CFEAFF', '#3FA8FF');
    this.bigMessage('ピタッ！', '#E8F6FF', '#3FA8FF', 700);
    this.tweens.add({ targets: this.countBox, alpha: 0.35, duration: 200 });
  }

  /** ふりむく／うしろを むく：横顔（turn）をはさんで くるっと。かかる時間は ms のまま */
  private turnOni(tex: string, ms = C.TURN_MS) {
    this.tweens.killTweensOf(this.oni);
    const b = this.oniBaseScale;
    this.oni.setAngle(0).setX(ONI_X).setScale(b);
    this.tweens.add({
      targets: this.oni,
      scaleX: b * 0.72,
      scaleY: b * 1.04,
      duration: ms * 0.3,
      ease: 'Quad.In',
      onComplete: () => {
        this.oni.setTexture('bf_oni_turn');
        this.tweens.add({
          targets: this.oni,
          scaleX: b * 0.8,
          duration: ms * 0.25,
          onComplete: () => {
            this.oni.setTexture(tex);
            this.tweens.add({ targets: this.oni, scaleX: b, scaleY: b, duration: ms * 0.45, ease: 'Back.Out' });
          },
        });
      },
    });
  }

  private endWatch() {
    const moved = this.dist - this.roundStartDist > 2;
    if (moved) {
      const perfect = this.maxMeter < C.PERFECT_MAX;
      const pts = perfect ? C.SCORE_PERFECT : C.SCORE_FREEZE;
      this.score += pts;
      this.freezes++;
      if (perfect) this.perfects++;
      this.synth?.freezeOk(perfect);
      const bx = distX(this.dist);
      this.popup(bx, GROUND_Y - 260, perfect ? `パーフェクト ピタッ！ +${pts}` : `ピタッ！ +${pts}`, perfect ? '#BFF4FF' : '#FFFFFF', perfect ? 54 : 48, '#3FA8FF');
      this.sparkle.explode(perfect ? 30 : 14, bx, GROUND_Y - 100);
      this.bumpScore();
    }
    this.goBack();
  }

  private goBack() {
    this.setPhase('back');
    this.synth?.back();
    this.turnOni('bf_oni_back', C.BACK_MS);
    this.tweens.add({ targets: this.countBox, alpha: 0, duration: 200 });
    this.setCue(null);
  }

  private doCaught() {
    this.setPhase('caught');
    this.caughtCount++;
    this.synth?.caught();
    this.oni.setTexture('bf_oni_angry');
    this.tweens.killTweensOf(this.oni);
    this.oni.setScale(this.oniBaseScale);
    this.tweens.add({ targets: this.oni, scale: this.oniBaseScale * 1.12, duration: 120, yoyo: true, repeat: 1 });
    this.bigMessage('みーつけた！', '#FFD0D8', '#FF2040', 1000);
    this.setCue('うごいちゃった！ もどされる〜', '#FFB0B8', '#FF2040');
    this.cameras.main.shake(260, 0.006);
    this.vignette.setAlpha(0.8);
    this.tweens.add({ targets: this.vignette, alpha: 0, duration: 900 });
    this.setBitty('front-hurt');
    const from = this.dist;
    const to = Math.max(0, from - C.CAUGHT_BACK);
    const st = { d: from };
    this.time.delayedCall(420, () => {
      if (this.disposed) return;
      this.tweens.add({ targets: this.bittyImg, angle: -720, duration: 750, ease: 'Cubic.Out', onComplete: () => this.bittyImg.setAngle(0) });
      this.tweens.add({
        targets: st,
        d: to,
        duration: 750,
        ease: 'Cubic.Out',
        onUpdate: () => {
          this.dist = st.d;
          if (Math.random() < 0.5) this.dust.explode(1, distX(this.dist), GROUND_Y - 10);
        },
      });
    });
    this.time.delayedCall(1650, () => {
      if (this.disposed || this.state !== 'play' || this.phase !== 'caught') return;
      this.goBack();
    });
  }

  private doTouch() {
    this.setPhase('touched');
    const pts = C.SCORE_TOUCH * (this.spurt ? 2 : 1);
    this.score += pts;
    this.touches++;
    this.synth?.touch();
    this.ctx.audio.sfx('coin');
    this.tweens.killTweensOf(this.oni);
    this.oni.setTexture('bf_oni_dizzy').setScale(this.oniBaseScale).setAngle(0).setX(ONI_X);
    this.tweens.add({ targets: this.oni, angle: { from: -10, to: 10 }, duration: 140, yoyo: true, repeat: 4 });
    this.stars.explode(26, ONI_X - 120, GROUND_Y - 360);
    this.cameras.main.flash(160, 255, 240, 200);
    this.cameras.main.shake(180, 0.004);
    this.bigMessage('タッチ！', '#FFF3B0', '#FF9A1A', 900);
    this.popup(GOAL_X - 40, GROUND_Y - 420, `+${pts}`, '#FFE14D', 110, '#FF7A20');
    this.bumpScore();
    this.tweens.add({ targets: this.touchText, scale: { from: 1.6, to: 1 }, duration: 300, ease: 'Back.Out' });
    this.setCue(this.spurt ? 'タッチ 2ばい！' : 'やったね！ スタートから もういっかい！', '#FFE9A0', '#FF9A1A');
    this.tweens.add({ targets: this.countBox, alpha: 0, duration: 200 });
    // bitty が ばんざいで ぴょん → にっこり
    this.setBitty('front-armsup');
    this.bittyImg.setAngle(0);
    this.tweens.add({ targets: this.bittyImg, y: BITTY_Y - 110, duration: 260, yoyo: true, ease: 'Quad.Out' });
    this.time.delayedCall(560, () => {
      if (!this.disposed && this.phase === 'touched') this.setBitty('front-happy');
    });
    this.time.delayedCall(1150, () => {
      if (this.disposed || this.state !== 'play' || this.phase !== 'touched') return;
      this.synth?.zoom();
      const st = { d: this.dist };
      this.tweens.add({
        targets: st,
        d: 0,
        duration: 650,
        ease: 'Cubic.InOut',
        onUpdate: () => {
          this.dist = st.d;
          this.dust.explode(1, distX(this.dist) + 60, GROUND_Y - 10);
        },
        onComplete: () => {
          if (this.disposed || this.state !== 'play' || this.phase !== 'touched') return;
          this.goBack();
        },
      });
    });
  }

  private startSpurt() {
    this.spurt = true;
    this.synth?.spurt();
    this.tweens.add({ targets: this.spurtTint, alpha: 0.1, duration: 600 });
    this.tweens.add({ targets: this.oniAura, alpha: 0.45, duration: 600 });
    this.tweens.add({ targets: this.oniAura, scale: 7.2, duration: 500, yoyo: true, repeat: -1 });
    this.banner('ラストスパート！', 'タッチ 2ばい！ おにが はやくなるよ');
    this.spurtChip.setVisible(true);
  }

  // ---------------- あそびかた・はじまり・おわり ----------------

  private card(c: Phaser.GameObjects.Container, x: number, color: number) {
    const g = this.add.graphics();
    g.fillStyle(0x1a0b2e, 0.78).fillRoundedRect(x - 280, 250, 560, 600, 40);
    g.lineStyle(5, color, 0.95).strokeRoundedRect(x - 280, 250, 560, 600, 40);
    g.lineStyle(14, color, 0.2).strokeRoundedRect(x - 286, 244, 572, 612, 46);
    c.add(g);
  }

  private showHowto() {
    const c = this.add.container(0, 0).setDepth(50);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.88));
    c.add(this.add.text(W / 2, 140, 'ピタッと bitty', glowStyle(116, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5));
    const xs = [W / 2 - 610, W / 2, W / 2 + 610];
    this.card(c, xs[0], 0x3ddc84);
    this.card(c, xs[1], 0x3fa8ff);
    this.card(c, xs[2], 0xffe14d);
    c.add(this.add.text(xs[0], 300, '① おにが うしろを むいたら', textStyle(36, '#B8FFC8')).setOrigin(0.5));
    c.add(this.add.text(xs[1], 300, '② ふりむいたら', textStyle(36, '#CFEAFF')).setOrigin(0.5));
    c.add(this.add.text(xs[2], 300, '③ おにの まえで', textStyle(36, '#FFE9A0')).setOrigin(0.5));
    c.add(this.add.text(xs[0], 720, 'その場で あしぶみ\nで すすむ！', textStyle(52)).setOrigin(0.5));
    c.add(this.add.text(xs[1], 720, 'ピタッと とまる！\nうごくと もどされる', textStyle(48)).setOrigin(0.5));
    c.add(this.add.text(xs[2], 720, 'てを あげて\nタッチ！', textStyle(52)).setOrigin(0.5));
    const kb = (x: number, s: string) => c.add(this.add.text(x, 812, s, textStyle(30, '#D8D0FF', { strokeThickness: 0 })).setOrigin(0.5));
    kb(xs[0], 'キーボード：スペースを れんだ');
    kb(xs[1], 'キーボード：スペースを はなす');
    kb(xs[2], 'キーボード：スペース（↑）');
    const g = this.add.graphics();
    c.add(g);
    // ミニ おに：うしろむき（カード1）・こっちを見る（カード2）・タッチされた（カード3）
    const oni1 = this.add.image(xs[0] + 170, 450, 'bf_oni_back').setScale(0.3);
    const oni2 = this.add.image(xs[1] + 160, 480, 'bf_oni_front').setScale(0.36);
    const oni3 = this.add.image(xs[2] + 150, 480, 'bf_oni_dizzy').setScale(0.32);
    c.add([oni1, oni2, oni3]);
    this.tweens.add({ targets: oni1, scaleY: { from: 0.3, to: 0.32 }, duration: 260, yoyo: true, repeat: -1 });
    this.tweens.add({ targets: oni3, angle: { from: -8, to: 8 }, duration: 300, yoyo: true, repeat: -1 });
    const bitty = this.add.image(xs[0] + 50, 650, 'bb_side-run-0').setScale(0.34).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(bitty);
    c.add(this.add.text(W / 2, 935, '⏱ 75びょうで なんかい タッチ できるかな？', textStyle(44)).setOrigin(0.5));
    // スタートの合図
    const sp = this.add.graphics();
    sp.fillStyle(0x0d2a18, 0.92).fillRoundedRect(W / 2 - 520, 972, 900, 96, 48);
    sp.lineStyle(5, 0x3ddc84, 1).strokeRoundedRect(W / 2 - 520, 972, 900, 96, 48);
    c.add(sp);
    const ring = this.add.graphics().setPosition(W / 2 - 458, 1020);
    c.add(ring);
    c.add(this.add.text(W / 2 - 390, 1020, 'あしぶみ（スペース）で スタート！', glowStyle(44, '#B8FFC8', '#3DDC84')).setOrigin(0, 0.5));
    this.howtoFig = { g, ring, t: 0, bitty };
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 220 });
    this.howto = c;
    this.synth?.whoosh();
  }

  /** あそびかたの 動く絵（ひとの棒人間：足ぶみ・ピタッ・手をあげる） */
  private animateHowto(dt: number) {
    const f = this.howtoFig;
    if (!f) return;
    f.t += dt;
    const g = f.g;
    g.clear();
    const xs = [W / 2 - 610 - 120, W / 2 - 120, W / 2 + 610 - 110];
    const ph = f.t * Math.PI * 2 * 1.6;
    this.stick(g, xs[0], 500, ph, false, 0x3ddc84);
    // ② ピタッ（ときどき ふるえる → メーターが赤くなる）
    const shaky = Math.sin(f.t * 1.4) > 0.5;
    const wob = shaky ? Math.sin(f.t * 30) * 5 : 0;
    this.stick(g, xs[1] + wob, 500, null, false, 0x3fa8ff);
    const m = shaky ? 0.8 : 0.1;
    g.fillStyle(0x000000, 0.5).fillRoundedRect(W / 2 - 200, 628, 400, 30, 15);
    bar(g.fillStyle(m > 0.5 ? 0xff4d5e : 0x7cd8ff, 1), W / 2 - 196, 632, 392 * m, 22, 11);
    // ③ てを あげる（上げ下げ）
    const up = Math.sin(f.t * 3) > -0.2;
    this.stick(g, xs[2], 500, null, up, 0xffe14d);
    // bitty が歩く（カード1）
    f.bitty.setY(650 - Math.abs(Math.sin(ph)) * 6).setAngle(Math.sin(ph) * 2);
    const k = Math.floor((ph / (Math.PI * 2)) * BITTY_RUN.length) % BITTY_RUN.length;
    f.bitty.setTexture(`bb_${BITTY_RUN[k]}`);
  }

  /** 棒人間。phase が数なら足ぶみ、null なら立ち止まり */
  private stick(g: Phaser.GameObjects.Graphics, x: number, y: number, phase: number | null, handUp: boolean, color: number) {
    const lUp = phase === null ? 0 : Math.max(0, Math.sin(phase)) * 40;
    const rUp = phase === null ? 0 : Math.max(0, -Math.sin(phase)) * 40;
    const sw = phase === null ? 0 : Math.sin(phase) * 30;
    const bob = phase === null ? 0 : -Math.abs(Math.sin(phase)) * 6;
    const yy = y + bob;
    for (const [w, col] of [
      [16, 0x0a0618],
      [9, color],
    ] as const) {
      g.lineStyle(w, col, 1);
      // からだ
      g.lineBetween(x, yy - 90, x, yy + 10);
      // 足
      g.lineBetween(x, yy + 10, x - 24, yy + 60 - lUp);
      g.lineBetween(x - 24, yy + 60 - lUp, x - 26, yy + 110 - lUp * 0.6);
      g.lineBetween(x, yy + 10, x + 24, yy + 60 - rUp);
      g.lineBetween(x + 24, yy + 60 - rUp, x + 26, yy + 110 - rUp * 0.6);
      // 手
      g.lineBetween(x, yy - 70, x - 40, yy - 20 - sw);
      g.lineBetween(x - 40, yy - 20 - sw, x - 50, yy + 20 - sw);
      if (handUp) {
        g.lineBetween(x, yy - 70, x + 40, yy - 120);
        g.lineBetween(x + 40, yy - 120, x + 50, yy - 170);
      } else {
        g.lineBetween(x, yy - 70, x + 40, yy - 20 + sw);
        g.lineBetween(x + 40, yy - 20 + sw, x + 50, yy + 20 + sw);
      }
    }
    g.fillStyle(0x0a0618, 1).fillCircle(x, yy - 122, 34);
    g.fillStyle(color, 1).fillCircle(x, yy - 122, 27);
  }

  private startPlay() {
    if (this.state !== 'howto') return;
    const c = this.howto;
    this.howto = null;
    this.howtoFig = null;
    if (c) this.tweens.add({ targets: c, alpha: 0, duration: 200, onComplete: () => c.destroy() });
    this.state = 'play';
    this.kbPower = 0;
    this.ctx.audio.sfx('go');
    this.bigMessage('スタート！', '#FFFFFF', '#F7931A', 600);
    this.setPhase('ready');
    this.phaseT = -400;
  }

  private tickCountdown(dt: number) {
    this.countdownMs -= dt * 1000;
    const sec = Math.ceil(this.countdownMs / 1000);
    if (sec !== this.lastCountSec && sec > 0) {
      this.lastCountSec = sec;
      this.ctx.audio.sfx('countdown');
      this.bigCount.setText(String(sec)).setAlpha(1).setScale(1.4);
      this.tweens.add({ targets: this.bigCount, scale: 1, duration: 300, ease: 'Back.Out' });
    }
    if (this.countdownMs <= 0) {
      this.bigCount.setAlpha(0);
      this.ctx.audio.sfx('go');
    }
  }

  private async finish() {
    if (this.state === 'end') return;
    this.state = 'end';
    this.synth?.buzzer();
    this.touchPrompt.setVisible(false);
    this.spurtChip.setVisible(false);
    this.tweens.add({ targets: this.countBox, alpha: 0, duration: 200 });
    this.setCue(null);
    this.bigMessage('タイムアップ！', '#FFFFFF', '#F7931A', 900);
    // きょうのランキング（「もう1回」のひとこと用）。取れなくても気にしない
    const top = this.ctx.ranking.top(10).then((t) => (this.topScores = t)).catch(() => null);
    await this.wait(200);
    if (this.disposed) return;
    await Promise.race([top, this.wait(500)]);
    if (this.disposed) return;
    const [ui] = await Promise.all([this.buildResult(), this.wait(1100)]);
    if (this.disposed) return;
    await this.showEnd(ui);
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.time.delayedCall(ms, () => r()));
  }

  /**
   * 結果の画面を 少しずつ作る（影つき文字を一度に6つ作ると 30ms 以上止まるので、タイムアップの文字が出ている間に1つずつ）
   * できあがるまでは見えない
   */
  private async buildResult() {
    const { distBonus, total } = finalScore(this.score, this.dist);
    const step = () => this.wait(40);
    const c = this.add.container(0, 0).setDepth(60).setAlpha(0);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.74));
    const pg = this.add.graphics();
    pg.fillStyle(0x1a0b2e, 0.9).fillRoundedRect(W / 2 - 600, 140, 1200, 820, 48);
    pg.lineStyle(6, 0xf7931a, 0.95).strokeRoundedRect(W / 2 - 600, 140, 1200, 820, 48);
    pg.lineStyle(20, 0xf7931a, 0.16).strokeRoundedRect(W / 2 - 610, 130, 1220, 840, 56);
    // 点数のうしろの帯・しきり線
    pg.fillStyle(0xf7931a, 0.1).fillRoundedRect(W / 2 - 420, 300, 840, 230, 32);
    pg.lineStyle(2, 0xffffff, 0.14).lineBetween(W / 2 - 480, 712, W / 2 + 480, 712);
    c.add(pg);
    const title = this.add.text(W / 2, 222, 'けっか', glowStyle(84, '#FFFFFF', '#00E5FF')).setOrigin(0.5);
    c.add(title);
    await step();
    const scoreT = this.add.text(W / 2, 395, '0', glowStyle(170, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5);
    c.add(scoreT);
    c.add(this.add.text(W / 2, 502, 'てん', textStyle(38, '#FFD08A', { strokeThickness: 0 })).setOrigin(0.5));
    await step();
    const lines = [`🙌 タッチ ${this.touches}かい`, `🧊 ピタッ ${this.freezes}かい（パーフェクト ${this.perfects}）`];
    if (distBonus > 0) lines.push(`👣 さいごの いち ボーナス +${distBonus}`);
    const statsT = this.add.text(W / 2, 622, lines.join('\n'), textStyle(42, '#E8E0FF', { lineSpacing: 10 })).setOrigin(0.5).setAlpha(0);
    c.add(statsT);
    await step();
    const rank = [...C.RANKS].reverse().find((r) => total >= r.min) ?? C.RANKS[0];
    const rankT = this.add.text(W / 2, 790, rank.title, glowStyle(76, rank.color, rank.color)).setOrigin(0.5).setAlpha(0);
    c.add(rankT);
    await step();
    // 「もう1回」と思える ひとこと：きょうの ランキングの位置、または つぎの称号まで あと何点
    const hookT = this.add.text(W / 2, 888, this.hookLine(total), textStyle(40, '#FFE9A0', { strokeThickness: 6 })).setOrigin(0.5).setAlpha(0);
    c.add(hookT);
    const b = this.add.image(W - 230, H - 120, 'bb_front-happy').setScale(0.72).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(b);
    return { c, total, scoreT, statsT, rankT, hookT, b };
  }

  private hookLine(total: number) {
    const next = C.RANKS.find((r) => r.min > total);
    const top = this.topScores;
    if (top && total > 0) {
      const place = 1 + top.filter((t) => t.score > total).length;
      if (place <= 10) return place === 1 ? '🏆 きょうの ランキング 1い！' : `🏆 きょうの ランキング ${place}い！`;
      const tenth = top[9]?.score;
      if (tenth !== undefined && tenth - total < 150) return `あと ${tenth - total + 1}てんで ランキング入り！`;
    }
    if (next) return `あと ${next.min - total}てんで「${next.title}」！`;
    return 'すごい！ もういっかい きろくに ちょうせん！';
  }

  private async showEnd(ui: Awaited<ReturnType<FreezeScene['buildResult']>>) {
    const { c, total, scoreT, statsT, rankT, hookT, b } = ui;
    c.setAlpha(1);
    c.y = 30;
    this.tweens.add({ targets: c, y: 0, duration: 320, ease: 'Cubic.Out' });
    this.tweens.add({ targets: b, y: b.y - 40, yoyo: true, repeat: -1, duration: 380, ease: 'Sine.InOut' });

    // 点数を数えあげる（文字の描きなおしは 4フレームに1回まで。大きな影つき文字を毎フレーム描くと重い）
    const counter = { v: 0 };
    let lastShown = -1;
    let frame = 0;
    this.tweens.add({
      targets: counter,
      v: total,
      duration: Math.min(1400, 300 + total * 2),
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
        scoreT.setText(String(total));
        this.synth?.fanfare();
        this.ctx.audio.sfx('score');
        this.tweens.add({ targets: scoreT, scale: { from: 1.25, to: 1 }, duration: 300, ease: 'Back.Out' });
        this.tweens.add({ targets: statsT, alpha: 1, duration: 250 });
        rankT.setScale(1.8);
        this.tweens.add({ targets: rankT, alpha: 1, scale: 1, duration: 350, ease: 'Back.Out' });
        this.tweens.add({ targets: hookT, alpha: 1, delay: 450, duration: 300 });
        this.confetti.start();
        this.time.delayedCall(1800, () => this.confetti.active && this.confetti.stop());
      },
    });

    await this.wait(C.END_SHOW_MS);
    if (this.disposed) return;
    try {
      await this.ctx.ranking.submit(total, { touches: this.touches, freezes: this.freezes, perfects: this.perfects, caught: this.caughtCount });
    } catch (e) {
      console.error('[bitty-freeze] ranking', e);
    }
    if (this.disposed) return;
    this.ctx.exit({ score: total });
  }

  // ---------------- 表示 ----------------

  /**
   * 同じ文字・同じ見た目の Text を使い回す。影（ぼかし）つきの大きな文字は 作る・描きなおすたびに 5〜30ms かかり、
   * いちばん見せたい瞬間（ふりむき・みつかった・タッチ）にカクッと止まっていたため。見えていないものを再利用する
   */
  private cachedText(key: string, make: () => Txt): Txt {
    let list = this.textCache.get(key);
    if (!list) this.textCache.set(key, (list = []));
    let t = list.find((x) => !x.visible);
    if (!t) list.push((t = make()));
    this.tweens.killTweensOf(t);
    return t.setVisible(true).setAlpha(1).setScale(1).setAngle(0);
  }

  /** よく出る文字を先に作っておく（あそびかたが出る前に一度だけ） */
  private warmTexts() {
    const big: [string, string, string][] = [
      ['スタート！', '#FFFFFF', '#F7931A'],
      ['ピタッ！', '#E8F6FF', '#3FA8FF'],
      ['みーつけた！', '#FFD0D8', '#FF2040'],
      ['タッチ！', '#FFF3B0', '#FF9A1A'],
      ['タイムアップ！', '#FFFFFF', '#F7931A'],
    ];
    for (const [t, c, g] of big) this.bigMessage(t, c, g, 0, true);
    const cues: [string, string, string][] = [
      ['あしぶみで すすめ！', '#B8FFC8', '#3DDC84'],
      ['スペース れんだで すすめ！', '#B8FFC8', '#3DDC84'],
      ['ピタッ！ うごかないで！', '#CFEAFF', '#3FA8FF'],
      ['うごいちゃった！ もどされる〜', '#FFB0B8', '#FF2040'],
      ['やったね！ スタートから もういっかい！', '#FFE9A0', '#FF9A1A'],
      ['タッチ 2ばい！', '#FFE9A0', '#FF9A1A'],
    ];
    for (const [t, c] of cues) this.cueText(t, c, cues.find((x) => x[0] === t)![2]).setVisible(false);
    this.popup(0, 0, `ピタッ！ +${C.SCORE_FREEZE}`, '#FFFFFF', 48, '#3FA8FF', true);
    this.popup(0, 0, `パーフェクト ピタッ！ +${C.SCORE_PERFECT}`, '#BFF4FF', 54, '#3FA8FF', true);
    this.popup(0, 0, `+${C.SCORE_TOUCH}`, '#FFE14D', 110, '#FF7A20', true);
    this.popup(0, 0, `+${C.SCORE_TOUCH * 2}`, '#FFE14D', 110, '#FF7A20', true);
    this.cachedText('peek', () => this.add.text(0, 0, 'ん？', glowStyle(80, '#FFFFFF', '#C58BFF')).setOrigin(0.5).setDepth(33)).setVisible(false);
  }

  private bigMessage(text: string, color: string, glow: string, hold = 500, warm = false) {
    if (this.curBig && !warm) {
      this.tweens.killTweensOf(this.curBig);
      this.curBig.setVisible(false);
    }
    const t = this.cachedText(`big:${text}:${color}`, () => this.add.text(W / 2, 560, text, glowStyle(190, color, glow)).setOrigin(0.5).setDepth(40));
    if (warm) {
      t.setVisible(false);
      return;
    }
    this.curBig = t;
    t.setScale(1.5);
    this.tweens.add({ targets: t, scale: 1, duration: 220, ease: 'Back.Out' });
    this.tweens.add({ targets: t, alpha: 0, delay: hold, duration: 260, ease: 'Quad.In', onComplete: () => t.setVisible(false) });
  }

  private cueText(text: string, color: string, glow: string) {
    return this.cachedText(`cue:${text}:${color}`, () => this.add.text(W / 2, 400, text, glowStyle(64, color, glow)).setOrigin(0.5).setDepth(32));
  }

  /** 画面の上のほうの ひとこと（おにの箱の下）。null で消す */
  private setCue(text: string | null, color = '#FFFFFF', glow = '#3DDC84') {
    const prev = this.curCue;
    if (prev) {
      this.tweens.killTweensOf(prev);
      this.tweens.add({ targets: prev, alpha: 0, duration: 120, onComplete: () => prev.setVisible(false) });
    }
    this.curCue = null;
    if (!text) return;
    const t = this.cueText(text, color, glow);
    t.setAlpha(0).setScale(0.9);
    this.tweens.add({ targets: t, alpha: 1, scale: 1, duration: 160, ease: 'Back.Out' });
    this.curCue = t;
  }

  private banner(text: string, sub: string) {
    let c = this.bannerC;
    if (!c) {
      c = this.add.container(W / 2, 560).setDepth(41).setVisible(false);
      const g = this.add.graphics();
      g.fillStyle(0xff2050, 0.88).fillRect(-W / 2, -110, W, 220);
      g.fillStyle(0xffffff, 0.9).fillRect(-W / 2, -110, W, 8).fillRect(-W / 2, 102, W, 8);
      c.add(g);
      c.add(this.add.text(0, -24, text, glowStyle(120, '#FFFFFF', '#FF9A1A')).setOrigin(0.5));
      c.add(this.add.text(0, 66, 'タッチ 2ばい！ おにが はやくなるよ', textStyle(44, '#FFE9A0')).setOrigin(0.5));
      this.bannerC = c;
    }
    if (!sub) return; // 先に作るだけ
    const b = c;
    this.tweens.killTweensOf(b);
    b.setVisible(true).setAlpha(1).setScale(1, 0);
    this.tweens.add({ targets: b, scaleY: 1, duration: 220, ease: 'Back.Out' });
    this.tweens.add({ targets: b, alpha: 0, delay: 1700, duration: 300, onComplete: () => b.setVisible(false) });
  }

  private popup(x: number, y: number, text: string, color: string, size: number, glow = '#FF7A20', warm = false) {
    const t = this.cachedText(`pop:${text}:${color}:${size}`, () => this.add.text(0, 0, text, glowStyle(size, color, glow)).setOrigin(0.5).setDepth(35));
    if (warm) {
      t.setVisible(false);
      return;
    }
    t.setPosition(x, y).setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 110, alpha: 0, delay: 700, duration: 500, ease: 'Quad.In', onComplete: () => t.setVisible(false) });
  }

  private bumpScore() {
    this.tweens.add({ targets: this.scoreText, scale: { from: 1.35, to: 1 }, duration: 260, ease: 'Back.Out' });
  }

  private setBitty(f: BittyFrame) {
    if (this.bittyFrame === f) return;
    this.bittyFrame = f;
    this.bittyImg.setTexture(`bb_${f}`);
  }

  private animateBitty(dt: number) {
    const x = distX(this.dist);
    const moving = this.vel > 1 || (this.state === 'howto' && false);
    const watch = this.phase === 'watch' && this.state === 'play';
    let jx = 0;
    if (watch) jx = Math.sin(performance.now() / 22) * this.meter * 10; // ゆれているのが見える
    this.bitty.setX(x + jx);
    this.bittyShadow.setX(x);
    if (moving) {
      this.stepPhase += dt * (6 + this.vel * 0.35);
      const s = Math.sin(this.stepPhase);
      const sign = s >= 0 ? 1 : -1;
      if (sign !== this.lastStepSign) {
        this.lastStepSign = sign;
        this.synth?.step(sign > 0, clamp(this.vel / C.SPEED_MAX, 0, 1));
        this.dust.explode(2, x + sign * 30, GROUND_Y - 6);
      }
      this.bittyImg.setY(BITTY_Y - Math.abs(s) * 10);
      if (this.phase !== 'caught') this.bittyImg.setAngle(s * 3);
      // 走りの8コマ（sin の1周期＝左右1歩ずつ＝8コマ）
      const k = Math.floor(((this.stepPhase / (Math.PI * 2)) * BITTY_RUN.length) % BITTY_RUN.length);
      if (this.phase !== 'caught' && this.phase !== 'touched') this.setBitty(BITTY_RUN[(k + BITTY_RUN.length) % BITTY_RUN.length]);
    } else if (this.phase !== 'touched') {
      this.bittyImg.setY(this.bittyImg.y + (BITTY_Y - this.bittyImg.y) * Math.min(1, dt * 14));
      if (this.phase !== 'caught') this.bittyImg.setAngle(this.bittyImg.angle * Math.max(0, 1 - dt * 14));
      // 止まっている：見られている間は ピタッ（びっくり顔）、ふだんは正面
      if (this.phase !== 'caught') this.setBitty(watch || this.phase === 'turn' ? 'front-surprised' : 'front-idle');
    }
    // 見られている間は こおりの色。見つかったら赤
    if (this.phase === 'caught') this.bittyImg.setTint(0xff9aa8);
    else if (watch) this.bittyImg.setTint(this.meter < 0.5 ? 0xd8f0ff : 0xffc8d0);
    else this.bittyImg.clearTint();

    // ちょうちん：通りすぎたら明るく
    for (const l of this.lanterns) {
      const lit = x >= l.x - 10;
      if (lit !== l.lit) {
        l.lit = lit;
        this.tweens.add({ targets: l.glow, alpha: lit ? 0.6 : 0.15, duration: 250 });
        l.img.setTexture(lit ? 'bf_lantern_on' : 'bf_lantern_off');
        if (lit && this.state === 'play') this.synth?.count(12);
      }
    }
  }

  private updateHud(dt: number, camLive: boolean) {
    const play = this.state === 'play';
    // 点数
    if (this.shownScore !== this.score) {
      this.shownScore += Math.ceil((this.score - this.shownScore) * Math.min(1, dt * 10));
      if (Math.abs(this.score - this.shownScore) < 1) this.shownScore = this.score;
      this.scoreText.setText(String(this.shownScore));
    }
    this.touchText.setText(String(this.touches));
    // 時間
    const sec = Math.ceil(this.remainMs / 1000);
    setTextColor(this.timeText, String(sec), sec <= 10 ? '#FF8A95' : '#FFFFFF');
    const tb = this.timeBar;
    tb.clear();
    const k = clamp(this.remainMs / C.PLAY_MS, 0, 1);
    tb.fillStyle(0x000000, 0.4).fillRoundedRect(W / 2 - 160, 124, 320, 12, 6);
    bar(tb.fillStyle(sec <= 10 ? 0xff4d5e : 0x00e5ff, 1), W / 2 - 160, 124, 320 * k, 12, 6);

    // ひんやり（見られている間）
    const coldOn = play && (this.phase === 'turn' || this.phase === 'watch');
    this.coldTint.setAlpha(this.coldTint.alpha + ((coldOn ? 0.22 : 0) - this.coldTint.alpha) * Math.min(1, dt * 10));
    if (this.phase === 'watch' && play) this.vignette.setAlpha(Math.max(this.vignette.alpha * 0.9, this.meter * 0.7));

    // メーター
    const watch = play && (this.phase === 'watch' || this.phase === 'turn' || this.phase === 'caught');
    const mg = this.meterG;
    mg.clear();
    const bx = MX - 120;
    const bw = 480;
    const by = 984;
    const bh = 40;
    let shakeX = 0;
    if (watch) {
      const v = this.phase === 'caught' ? 1 : this.phase === 'turn' ? 0 : clamp(this.meter, 0, 1);
      if (v > 0.55) shakeX = Math.sin(performance.now() / 25) * 6 * v;
      this.meterIcon.setText('🧊');
      this.meterLabel.setText('ゆれ');
      setColorIf(this.meterLabel, v > 0.6 ? '#FF8A95' : '#CFEAFF');
      const x0 = bx + shakeX;
      mg.fillStyle(0x000000, 0.55).fillRoundedRect(x0, by, bw, bh, 20);
      // 右のはし（ここまで来ると みつかる）は赤く
      mg.fillStyle(0xff3050, 0.28).fillRoundedRect(x0 + bw * 0.78, by, bw * 0.22, bh, { tl: 0, bl: 0, tr: 20, br: 20 });
      const col = v < 0.5 ? 0x7cd8ff : v < 0.8 ? 0xffb020 : 0xff3050;
      if (v > 0.01) bar(mg.fillStyle(col, 1), x0 + 4, by + 4, Math.max(32, (bw - 8) * v), bh - 8, 16);
      mg.lineStyle(3, 0xffffff, 0.25).strokeRoundedRect(x0, by, bw, bh, 20);
    } else {
      const v = play || this.state === 'howto' ? clamp(this.power(), 0, 1) : 0;
      this.meterIcon.setText('👣');
      this.meterLabel.setText('あるく');
      setColorIf(this.meterLabel, '#B8FFC8');
      mg.fillStyle(0x000000, 0.5).fillRoundedRect(bx, by, bw, bh, 20);
      if (v > 0.01) bar(mg.fillStyle(0x7cff6b, 1), bx + 4, by + 4, Math.max(32, (bw - 8) * v), bh - 8, 16);
      for (let i = 1; i < 4; i++) mg.fillStyle(0x000000, 0.35).fillRect(bx + (bw * i) / 4 - 2, by + 6, 4, bh - 12);
    }
    // 頭の上の小さなメーター（見られている間）
    const hg = this.headMeterG;
    hg.clear();
    if (play && this.phase === 'watch') {
      const v = clamp(this.meter, 0, 1);
      const hx = distX(this.dist) - 120;
      const hy = GROUND_Y - 312;
      hg.fillStyle(0x1a0b2e, 0.85).fillRoundedRect(hx - 8, hy - 8, 256, 44, 20);
      hg.lineStyle(3, 0xffffff, 0.7).strokeRoundedRect(hx - 8, hy - 8, 256, 44, 20);
      bar(hg.fillStyle(v < 0.5 ? 0x7cd8ff : v < 0.8 ? 0xffb020 : 0xff3050, 1), hx, hy, Math.max(28, 240 * v), 28, 14);
    }

    // おにが じーっと見ている
    const stare = play && this.phase === 'watch';
    this.stareText.setAlpha(this.stareText.alpha + ((stare ? 1 : 0) - this.stareText.alpha) * Math.min(1, dt * 12));
    // タッチの合図
    const showTouch = play && this.atGoal && (this.phase === 'ready' || this.phase === 'count');
    this.touchPrompt.setVisible(showTouch);

    // ヒント
    let hint = '';
    if (play && !this.away && this.countdownMs <= 0) {
      if (camLive && !this.ms.present && performance.now() - this.kbLast > 3000) hint = '📷 カメラの まえに たってね';
      else if ((this.phase === 'count' || this.phase === 'ready') && this.power() < 0.05 && this.phaseT > 1200 && !this.atGoal) hint = 'その場で あしぶみ！（スペース れんだ）';
    }
    this.hintText.setText(hint);

    this.kbPanel.setVisible(!camLive && this.state !== 'end');
  }

  /** カメラの小さなプレビュー（鏡像）と骨組み。見られている間は動くと赤くなる */
  private drawCamera(camLive: boolean) {
    const on = camLive && this.state !== 'end';
    this.camImg.setVisible(on);
    this.camFrameG.setVisible(on);
    this.camLabel.setVisible(on);
    if (!on || !this.camTex) return;
    const present = this.ms.present;
    const moving = this.ms.motion > C.SHAKE_DEAD;
    const watch = this.state === 'play' && this.phase === 'watch';
    const fg = this.camFrameG;
    fg.clear();
    // あそびかたの間は左下（説明のじゃまにならないように）、プレイ中は スコアの下
    const px = 28;
    const py = this.state === 'howto' ? H - 28 - CAM_H : 172;
    this.camImg.setPosition(px, py);
    this.camLabel.setPosition(px + 10, py + 6);
    fg.fillStyle(0x000000, 0.45).fillRoundedRect(px - 5, py + 1, CAM_W + 10, CAM_H + 10, 12);
    const frameCol = !present ? 0x6b7398 : watch ? (moving ? 0xff3050 : 0x7cd8ff) : 0x3ddc84;
    fg.fillStyle(frameCol, 1).fillRoundedRect(px - 5, py - 5, CAM_W + 10, CAM_H + 10, 12);
    this.camLabel.setText(!present ? 'カメラの まえに たってね' : watch ? (moving ? 'うごいてる！' : 'ピタッ OK！') : 'カメラ OK！');

    const c = this.camTex.getContext();
    c.fillStyle = '#120a26';
    c.fillRect(0, 0, CAM_W, CAM_H);
    const v = this.camVideo;
    if (v && v.readyState >= 2) {
      c.save();
      c.globalAlpha = 0.75;
      c.translate(CAM_W, 0);
      c.scale(-1, 1);
      const vw = v.videoWidth || 1280;
      const vh = v.videoHeight || 720;
      // 16:9 に切り取って描く
      const s = Math.max(CAM_W / vw, CAM_H / vh);
      c.drawImage(v, (CAM_W - vw * s) / 2, (CAM_H - vh * s) / 2, vw * s, vh * s);
      c.restore();
    }
    const lm = this.camFrame?.person?.landmarks;
    if (lm && present) {
      const P = (i: number) => [lm[i].x * CAM_W, lm[i].y * CAM_H] as const;
      const bones = [
        [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
      ];
      c.lineCap = 'round';
      const col = watch ? (moving ? '#FF5C7A' : '#9FE4FF') : '#B8FFC8';
      for (const [w, sc] of [
        [7, 'rgba(10,8,30,0.8)'],
        [4, col],
      ] as const) {
        c.strokeStyle = sc;
        c.lineWidth = w;
        c.beginPath();
        for (const [a, b] of bones) {
          if (lm[a].visibility < GEST.VIS || lm[b].visibility < GEST.VIS) continue;
          const [ax, ay] = P(a);
          const [bx, by] = P(b);
          c.moveTo(ax, ay);
          c.lineTo(bx, by);
        }
        c.stroke();
      }
      if (lm[0].visibility >= GEST.VIS) {
        const [nx, ny] = P(0);
        c.fillStyle = col;
        c.beginPath();
        c.arc(nx, ny, 9, 0, Math.PI * 2);
        c.fill();
      }
    }
    this.camTex.refresh();
  }
}
