// ビットコイン ○×クイズ 本体（Phaser 3）。
// 流れ：あそびかた（○ に うごいて スタート）→ 10もん → 結果 → ランキング → ctx.exit()
// 1もんの流れ：だい Nもん（intro）→ かんがえる（think：カウントダウン。からだで ○／× のエリアへ）
//   → しめきり（lock：その瞬間の いち で判定）→ 正解発表（reveal：立体の ○× がドーン）→ なるほど！（explain）→ つぎへ
// さいごの1もんは「とくてん 2ばい」。れんぞく正解で コンボ。
// 動き（時間・判定）はすべて update() の中で自前で進めるので、止めるのは簡単：
//   - pause() 中は update() が何もしない（Phaser のループも止まる）
//   - 再開時・カメラの前に戻ったときは3秒カウントダウンの間 何も進めない
import Phaser from 'phaser';
import type { CameraFrame, GameContext } from '@bg/types';
import { fonts } from '@bg/ui';
import { H, LAYOUT, O_COLOR, W, X_COLOR, makeTextures } from './art';
import { BITTY_ANCHOR_Y, BITTY_RUN, IMAGES, type BittyFrame } from './assets';
import * as C from './config';
import { G as GEST, KB_D, dToScreen, initBody, stepBody, type BodyState, type Zone } from './gesture';
import type { Question } from './questions';
import { explainMs, judge, pickQuestions, rankOf, rng, thinkMs, type Judge } from './rules';
import { Synth } from './sfx';

type State = 'howto' | 'play' | 'end';
type Phase = 'banner' | 'intro' | 'think' | 'lock' | 'reveal' | 'explain';
export type CameraState = 'loading' | 'on' | 'off';
type Img = Phaser.GameObjects.Image;
type Txt = Phaser.GameObjects.Text;
type KbPos = 'o' | 'mid' | 'x';

interface Hooks {
  isPaused(): boolean;
}

const INK = '#1A0B2E';
const CAM_W = 320;
const CAM_H = 180;
const BITTY_SCALE = 0.56;
const M = LAYOUT.monitor;
const MON_CX = (M.x0 + M.x1) / 2;
const MON_CY = (M.y0 + M.y1) / 2;
const MON_W = M.x1 - M.x0;
const TIMER_X = 1690;
const TIMER_Y = 372;
const TIMER_R = 92;
const DOTS_Y = M.y0 + 46;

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
const mark = (z: Zone) => (z === 'o' ? '○' : z === 'x' ? '×' : '？');
const dScreen = (d: number) =>
  dToScreen(d, { center: LAYOUT.center, band: LAYOUT.band, panelMid: LAYOUT.center - LAYOUT.oMid, panelEdge: LAYOUT.panelEdge });

export class QuizScene extends Phaser.Scene {
  constructor(
    private ctx: GameContext,
    private hooks: Hooks,
  ) {
    super('maru-batsu');
  }

  // ---- 進行 ----
  state: State = 'howto';
  phase: Phase = 'intro';
  phaseT = 0;
  private countdownMs = 0;
  private lastCountSec = 0;
  private disposed = false;
  private ready = false;
  private r = rng(Math.floor(Math.random() * 4294967296));
  questions: Question[] = [];
  qi = 0;
  private results: (Judge | null)[] = [];
  private score = 0;
  private shownScore = 0;
  private scoreHold = 0; // とんでいる とちゅうの点（まだ スコアの表示に たさない）
  private combo = 0;
  private bestCombo = 0;
  private correctCount = 0;
  private lastTickSec = 99;
  private lockedChoice: Zone = null;
  private sureMs = 0; // think の間、今の答えに いつづけている時間
  private thinkTotal: number = C.THINK_MS; // この もんだいの かんがえる時間
  private explainTotal = 2_200; // この もんだいの なるほど！の時間

  // ---- 入力 ----
  private body: BodyState = initBody();
  private cameraState: CameraState = 'loading';
  private camVideo: HTMLVideoElement | null = null;
  private camFrame: CameraFrame | null = null;
  private lastFrameAt = 0;
  private seenPerson = false;
  private camLive = false;
  private camZoneAt = -1e9; // カメラの答えが最後に変わった時刻
  private kbPos: KbPos = 'mid';
  private kbLast = -1e9;
  private kbQueue: ('left' | 'right' | 'o' | 'x' | 'ok')[] = [];
  private away = false;
  private howtoT = 0;
  private howtoHold = 0;
  private offs: (() => void)[] = [];
  private synth: Synth | null = null;
  private lastChoice: Zone = null;

  // ---- 表示 ----
  private litO!: Img;
  private litX!: Img;
  private dimO!: Img;
  private dimX!: Img;
  private beams: Img[] = [];
  private pool!: Img;
  private bitty!: Img;
  private bittyShadow!: Img;
  private bittyFrame: BittyFrame = 'front-idle';
  private bittyX = LAYOUT.center;
  private bittyVx = 0;
  private stepPhase = 0;
  private bittyHop = 0;
  private bubble!: Phaser.GameObjects.Container;
  private bubbleG!: Phaser.GameObjects.Graphics;
  private bubbleT!: Txt;
  private zoneLabels: Phaser.GameObjects.Container[] = [];
  private qChip!: Txt;
  private qText!: Txt;
  private qMeasure!: Txt; // もんだいの文字の大きさを はかる（見えない・ぼかし無し）
  private noteBox!: Phaser.GameObjects.Container;
  private noteText!: Txt;
  private answerText!: Txt;
  private bigMark!: Img;
  private timerG!: Phaser.GameObjects.Graphics;
  private timerText!: Txt;
  private timerLabel!: Txt;
  private timerHot = false;
  private dotsG!: Phaser.GameObjects.Graphics;
  private scoreText!: Txt;
  private comboText!: Txt;
  private comboPanel!: Phaser.GameObjects.Container;
  private hintText!: Txt;
  private bigText!: Txt;
  private bigCount!: Txt;
  private vignette!: Img;
  private camTex: Phaser.Textures.CanvasTexture | null = null;
  private camImg!: Img;
  private camFrameG!: Phaser.GameObjects.Graphics;
  private camLabel!: Txt;
  private kbPanel!: Phaser.GameObjects.Container;
  private awayPanel!: Phaser.GameObjects.Container;
  private howto: Phaser.GameObjects.Container | null = null;
  private howtoFig: { g: Phaser.GameObjects.Graphics; ring: Phaser.GameObjects.Graphics; t: number; mini: Img; startT: Txt } | null = null;
  private stars!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparkle!: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti!: Phaser.GameObjects.Particles.ParticleEmitter;
  private burst!: Phaser.GameObjects.Particles.ParticleEmitter;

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
    const dt = this.lastFrameAt ? Math.min(0.2, (now - this.lastFrameAt) / 1000) : 1 / 30;
    this.lastFrameAt = now;
    this.camFrame = f;
    const prevZone = this.body.zone;
    this.body = stepBody(this.body, f, dt);
    if (this.body.present) {
      this.seenPerson = true;
      if (this.body.zone !== prevZone) this.camZoneAt = now;
    }
  }

  onPause() {
    this.kbQueue = [];
    this.synth?.suspend();
  }

  onResume() {
    this.synth?.resume();
    this.lastFrameAt = 0;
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
  get question(): Question | null {
    return this.questions[this.qi] ?? null;
  }
  get running() {
    return this.state === 'play' && this.countdownMs <= 0 && !this.away;
  }
  get choice(): Zone {
    return this.currentChoice();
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
    this.questions = pickQuestions(this.r);
    this.results = this.questions.map(() => null);

    this.buildStage();
    this.buildMonitor();
    this.buildHud();
    this.buildCamera();

    this.offs.push(
      this.ctx.input.on('left', () => this.onKey('left')),
      this.ctx.input.on('right', () => this.onKey('right')),
      this.ctx.input.on('button2', () => this.onKey('x')), // X キー
      this.ctx.input.on('ok', () => this.onKey('ok')),
    );
    const onO = (e: KeyboardEvent) => {
      if (e.code === 'KeyO' && !e.repeat) this.onKey('o');
    };
    window.addEventListener('keydown', onO);
    this.offs.push(() => window.removeEventListener('keydown', onO));

    this.showHowto();
    this.ready = true;
    void this.ctx.ranking
      .top(1)
      .then((t) => (this.topScore = t[0]?.score ?? 0))
      .catch(() => {});
    // はじめの数フレームは 文字や絵の準備で重い → 見えない うちに すませて ふわっと出す
    this.game.canvas.style.opacity = '0';
    this.fadeFrames = 0;
  }

  private fadeFrames = -1;
  private endSkip = false;
  private topScore = 0; // ランキングの 1いの点（結果の ひとこと用）

  private onKey(k: 'left' | 'right' | 'o' | 'x' | 'ok') {
    if (this.hooks.isPaused() || this.disposed) return;
    this.kbLast = performance.now();
    this.kbQueue.push(k);
  }

  // ---------------- 組み立て ----------------

  private buildStage() {
    this.add.image(0, 0, 'mb_bg').setOrigin(0).setDisplaySize(W, H).setDepth(0);
    const P = LAYOUT.panels;
    this.litO = this.add.image(P.o.x, P.o.y, 'mb_panel_o').setOrigin(0).setDisplaySize(P.o.w, P.o.h).setDepth(1).setAlpha(0);
    this.litX = this.add.image(P.x.x, P.x.y, 'mb_panel_x').setOrigin(0).setDisplaySize(P.x.w, P.x.h).setDepth(1).setAlpha(0);
    // まちがいの パネルを くらくする（同じ形を黒く）
    this.dimO = this.add.image(P.o.x, P.o.y, 'mb_panel_o').setOrigin(0).setDisplaySize(P.o.w, P.o.h).setDepth(1.1).setTintFill(0x05040f).setAlpha(0);
    this.dimX = this.add.image(P.x.x, P.x.y, 'mb_panel_x').setOrigin(0).setDisplaySize(P.x.w, P.x.h).setDepth(1.1).setTintFill(0x05040f).setAlpha(0);

    // ○ ただしい／× まちがい の札（パネルの上）
    // （bitty くんと重ならないように、パネルの外がわの上に）
    const lab = (x: number, s: string, sub: string, color: number, glow: string) => {
      const c = this.add.container(x, 676).setDepth(3);
      const g = this.add.graphics();
      g.fillStyle(0x0a0820, 0.85).fillRoundedRect(-130, -78, 260, 156, 36);
      g.lineStyle(6, color, 1).strokeRoundedRect(-130, -78, 260, 156, 36);
      g.lineStyle(16, color, 0.2).strokeRoundedRect(-136, -84, 272, 168, 40);
      c.add(g);
      c.add(this.add.text(0, -24, s, glowStyle(92, '#FFFFFF', glow, { fontStyle: '900' })).setOrigin(0.5));
      c.add(this.add.text(0, 46, sub, textStyle(42, '#FFFFFF')).setOrigin(0.5));
      this.zoneLabels.push(c);
      return c;
    };
    lab(180, '○', 'ただしい', O_COLOR, '#FF3B5C');
    lab(W - 180, '×', 'まちがい', X_COLOR, '#2F86FF');

    // スポットライトの光
    for (const x of LAYOUT.lamps) {
      const b = this.add.image(x, 34, 'mb_beam').setOrigin(0.5, 0).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.08).setDepth(2).setTint(0xc8c0ff);
      this.beams.push(b);
    }
    this.pool = this.add.image(LAYOUT.center, LAYOUT.footY, 'mb_pool').setBlendMode(Phaser.BlendModes.ADD).setScale(1.9, 1.5).setAlpha(0.35).setDepth(2);

    // bitty
    this.bittyShadow = this.add.image(LAYOUT.center, LAYOUT.footY + 4, 'mb_shadow').setScale(1.1, 1).setDepth(4);
    this.bitty = this.add.image(LAYOUT.center, LAYOUT.footY, 'bb_front-idle').setOrigin(0.5, BITTY_ANCHOR_Y).setScale(BITTY_SCALE).setDepth(5);

    // あたまの上の ふきだし（今の答え）
    const bc = this.add.container(LAYOUT.center, LAYOUT.footY - 330).setDepth(6);
    this.bubbleG = this.add.graphics();
    bc.add(this.bubbleG);
    this.bubbleT = this.add.text(0, -4, '？', glowStyle(78, '#FFFFFF', '#000000', { fontStyle: '900' })).setOrigin(0.5);
    bc.add(this.bubbleT);
    this.bubble = bc;

    this.vignette = this.add.image(W / 2, H / 2, 'mb_vignette').setDisplaySize(W, H).setTint(0x000000).setAlpha(0).setDepth(20);

    const particle = (tex: string, cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, depth = 30) =>
      this.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
    this.stars = particle('mb_star', {
      speed: { min: 300, max: 900 },
      lifespan: { min: 700, max: 1300 },
      scale: { start: 1.4, end: 0.2 },
      rotate: { min: 0, max: 360 },
      gravityY: 1000,
    });
    this.sparkle = particle('mb_dot', {
      speed: { min: 120, max: 520 },
      lifespan: { min: 300, max: 800 },
      scale: { start: 1.8, end: 0 },
      blendMode: 'ADD',
      tint: [0xffffff, 0xffe9a0, 0xffd23f],
    });
    this.burst = particle('mb_chip', {
      speed: { min: 400, max: 1100 },
      lifespan: { min: 700, max: 1300 },
      rotate: { min: 0, max: 360 },
      scale: { min: 0.8, max: 1.6 },
      gravityY: 1200,
      tint: [0xffb020, 0xffd23f, 0xff6fd0, 0x00e5ff, 0x7cff6b],
    });
    this.confetti = particle(
      'mb_chip',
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

  private buildMonitor() {
    this.qChip = this.add
      .text(M.x0 + 26, M.y0 + 22, '', textStyle(36, '#1A0B2E', { strokeThickness: 0, backgroundColor: '#FFB648', padding: { x: 18, y: 6 } }))
      .setOrigin(0, 0)
      .setDepth(9);
    this.qText = this.add
      .text(MON_CX, MON_CY + 18, '', glowStyle(68, '#FFFFFF', '#5B8CFF', { wordWrap: { width: MON_W - 120, useAdvancedWrap: true }, lineSpacing: 10 }))
      .setOrigin(0.5)
      .setDepth(9);
    const blur = Math.round(68 * 0.25);
    this.qMeasure = this.add
      .text(0, 0, '', textStyle(70, '#FFFFFF', { wordWrap: { width: MON_W - 120, useAdvancedWrap: true }, lineSpacing: 10, padding: { x: blur * 2, y: blur * 2 } }))
      .setVisible(false);
    // なるほど！
    const nb = this.add.container(MON_CX, MON_CY + 64).setDepth(10).setAlpha(0);
    const ng = this.add.graphics();
    ng.fillStyle(0xfff6dc, 0.97).fillRoundedRect(-MON_W / 2 + 34, -92, MON_W - 68, 184, 28);
    ng.lineStyle(6, 0xffb648, 1).strokeRoundedRect(-MON_W / 2 + 34, -92, MON_W - 68, 184, 28);
    nb.add(ng);
    nb.add(this.add.text(-MON_W / 2 + 64, -54, '💡 なるほど！', textStyle(36, '#FFFFFF', { stroke: '#E07A00', strokeThickness: 8 })).setOrigin(0, 0.5));
    this.noteText = this.add
      .text(0, 26, '', textStyle(46, '#2A1A08', { strokeThickness: 0, wordWrap: { width: MON_W - 140, useAdvancedWrap: true }, lineSpacing: 6 }))
      .setOrigin(0.5);
    nb.add(this.noteText);
    this.noteBox = nb;
    this.answerText = this.add.text(MON_CX + 40, M.y0 + 62, '', glowStyle(58, '#FFFFFF', '#FFB648')).setOrigin(0.5).setDepth(10).setAlpha(0);
    this.bigMark = this.add.image(MON_CX, MON_CY, 'mb_mark_o').setDepth(12).setAlpha(0);
  }

  private panel(x: number, y: number, w: number, h: number, color: number, depth = 30, alpha = 0.72) {
    const g = this.add.graphics().setDepth(depth);
    g.fillStyle(0x1a0b2e, alpha).fillRoundedRect(x, y, w, h, 28);
    g.lineStyle(4, color, 0.95).strokeRoundedRect(x, y, w, h, 28);
    g.lineStyle(10, color, 0.18).strokeRoundedRect(x - 4, y - 4, w + 8, h + 8, 32);
    return g;
  }

  private buildHud() {
    this.panel(28, 24, 360, 124, 0xf7931a, 30, 0.88);
    this.add.text(54, 50, 'スコア', textStyle(28, '#FFD08A', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(31);
    this.scoreText = this.add.text(360, 96, '0', glowStyle(78, '#FFFFFF', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(31);

    // コンボ（右上。シェルの「メニューにもどる」があるので少し下げる）
    const cp = this.add.container(0, 0).setDepth(31).setAlpha(0);
    cp.add(this.panel(W - 318, 100, 290, 100, 0xff6fd0, 30));
    cp.add(this.add.text(W - 296, 150, 'れんぞく\nせいかい', textStyle(26, '#FFC8F0', { strokeThickness: 0, align: 'left', lineSpacing: -4 })).setOrigin(0, 0.5));
    this.comboText = this.add.text(W - 52, 148, '0', glowStyle(70, '#FFFFFF', '#FF6FD0', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5);
    cp.add(this.comboText);
    this.comboPanel = cp;

    // タイマー（右）
    this.timerG = this.add.graphics().setDepth(31);
    this.timerText = this.add.text(TIMER_X, TIMER_Y - 6, '', glowStyle(110, '#FFFFFF', '#00E5FF', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 8 })).setOrigin(0.5).setDepth(32);
    this.timerLabel = this.add.text(TIMER_X, TIMER_Y + TIMER_R + 34, 'のこり', textStyle(34, '#9FE8FF')).setOrigin(0.5).setDepth(32);

    this.dotsG = this.add.graphics().setDepth(8);

    this.hintText = this.add.text(W / 2, 668, '', glowStyle(44, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setDepth(33);
    this.bigText = this.add.text(W / 2, 640, '', glowStyle(150, '#FFFFFF', '#3FA8FF')).setOrigin(0.5).setDepth(40).setAlpha(0);
    this.bigCount = this.add.text(W / 2, H / 2, '', glowStyle(380, '#FFFFFF', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 0 })).setOrigin(0.5).setDepth(45).setAlpha(0);

    // カメラの前に もどってね
    const ap = this.add.container(0, 0).setDepth(70).setVisible(false);
    ap.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.8));
    ap.add(this.add.text(W / 2, H / 2 - 60, '📷 カメラの まえに\nもどってね', glowStyle(110, '#FFFFFF', '#00E5FF', { lineSpacing: 10 })).setOrigin(0.5));
    ap.add(this.add.text(W / 2, H / 2 + 150, 'もどってきたら つづきから はじまるよ（キーボードでも つづく）', textStyle(42, '#CFE8FF')).setOrigin(0.5));
    this.awayPanel = ap;
  }

  private buildCamera() {
    if (this.textures.exists('mb_cam')) this.textures.remove('mb_cam');
    this.camTex = this.textures.createCanvas('mb_cam', CAM_W, CAM_H);
    const px = 28;
    const py = 172;
    this.camFrameG = this.add.graphics().setDepth(57).setVisible(false);
    this.camImg = this.add.image(px, py, 'mb_cam').setOrigin(0).setDepth(57.5).setVisible(false);
    this.camLabel = this.add.text(px + 10, py + 6, '', textStyle(24, '#FFFFFF', { strokeThickness: 6, align: 'left' })).setOrigin(0).setDepth(58).setVisible(false);
    const kp = this.add.container(px, py).setDepth(57).setVisible(false);
    const g = this.add.graphics();
    g.fillStyle(0x1a0b2e, 0.75).fillRoundedRect(0, 0, 380, 130, 22);
    g.lineStyle(3, 0xffffff, 0.6).strokeRoundedRect(0, 0, 380, 130, 22);
    kp.add(g);
    kp.add(this.add.text(190, 65, 'キーボード：\n← → か O / X で えらぶ', textStyle(28, '#FFFFFF', { strokeThickness: 0, lineSpacing: 6 })).setOrigin(0.5));
    this.kbPanel = kp;
  }

  // ================= 毎フレーム =================

  update(_t: number, deltaMs: number) {
    if (this.disposed || this.hooks.isPaused()) return;
    if (this.fadeFrames >= 0 && ++this.fadeFrames >= 6) {
      this.fadeFrames = -1;
      const cv = this.game.canvas;
      cv.style.transition = 'opacity 0.35s ease-out';
      cv.style.opacity = '1';
    }
    const dt = Math.min(deltaMs, 100) / 1000;
    const now = performance.now();
    this.camLive = this.cameraState === 'on' || now - this.lastFrameAt < 800;
    // フレームが来なくなったら（カメラが止まった）見失ったことにする
    if (this.lastFrameAt && now - this.lastFrameAt > 400) this.body = stepBody(this.body, null, dt);

    const keys = this.kbQueue;
    this.kbQueue = [];
    for (const k of keys) {
      if (k === 'left') this.kbPos = this.kbPos === 'x' ? 'mid' : 'o';
      else if (k === 'right') this.kbPos = this.kbPos === 'o' ? 'mid' : 'x';
      else if (k === 'o') this.kbPos = 'o';
      else if (k === 'x') this.kbPos = 'x';
    }

    if (this.state === 'end' && keys.includes('ok')) this.endSkip = true;
    if (this.state === 'howto') this.updateHowto(dt, keys);
    else if (this.state === 'play') this.updatePlay(dt, keys, now);

    this.updateChoiceFx();
    this.animateBitty(dt);
    this.updateHud(dt);
    this.drawCamera();
  }

  /** いまの操作元：キーボードを最近さわった（カメラの答えが変わるより後）ならキーボード、人が映っていればカメラ */
  private useKb() {
    const now = performance.now();
    if (now - this.kbLast < C.KB_RECENT_MS && this.kbLast > this.camZoneAt) return true;
    // 一度でも人が映ったら、見失っている間も カメラの最後の答えのまま（しめきりの瞬間に一瞬外れても こまらない）
    return !(this.camLive && this.seenPerson);
  }

  private currentD() {
    return this.useKb() ? KB_D[this.kbPos] : this.body.d;
  }

  private currentChoice(): Zone {
    if (this.useKb()) return this.kbPos === 'mid' ? null : this.kbPos;
    return this.body.zone;
  }

  /** 答えが変わったら ポン（と ふきだしを ぴょこっ） */
  private updateChoiceFx() {
    const c = this.currentChoice();
    if (c !== this.lastChoice) {
      this.lastChoice = c;
      this.sureMs = 0;
      if (this.state !== 'end' && (this.state === 'howto' || this.phase === 'think' || this.phase === 'intro')) {
        this.synth?.zone(c);
        this.tweens.add({ targets: this.bubble, scale: { from: 1.35, to: 1 }, duration: 220, ease: 'Back.Out' });
        if (c) this.sparkle.explode(10, this.bittyX, LAYOUT.footY - 20);
      }
    }
  }

  private updateHowto(dt: number, keys: string[]) {
    this.howtoT += dt * 1000;
    const inO = this.currentChoice() === 'o';
    if (inO) this.howtoHold += dt * 1000;
    else this.howtoHold = Math.max(0, this.howtoHold - dt * 1500);
    const f = this.howtoFig;
    if (f) {
      const k = clamp(this.howtoHold / C.HOWTO_HOLD_MS, 0, 1);
      const ring = f.ring;
      ring.clear();
      ring.lineStyle(14, 0xffffff, 0.25).strokeCircle(0, 0, 34);
      if (k > 0) {
        ring.lineStyle(12, 0xff3b5c, 1).beginPath();
        ring.arc(0, 0, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
        ring.strokePath();
      }
      this.animateHowto(dt);
    }
    // 光ったパネル：○ を ゆっくり点滅させて「ここへ」
    this.litO.setAlpha(0.35 + 0.3 * Math.sin(this.howtoT / 220) + (inO ? 0.3 : 0));
    this.litX.setAlpha(0);
    const go =
      (this.howtoT >= C.HOWTO_MIN_MS && (this.howtoHold >= C.HOWTO_HOLD_MS || keys.includes('ok'))) || this.howtoT >= C.HOWTO_MAX_MS;
    if (go) this.startPlay();
  }

  private updatePlay(dt: number, keys: string[], now: number) {
    // カメラの前から いなくなったら止める（キーボードで遊んでいるときは止めない）
    const kbRecent = now - this.kbLast < C.KB_RECENT_MS;
    if (!this.away) {
      if (this.camLive && this.seenPerson && !this.body.present && this.body.lostT * 1000 > C.AWAY_MS && !kbRecent && this.countdownMs <= 0) {
        this.away = true;
        this.awayPanel.setVisible(true);
        this.synth?.whoosh();
      }
    } else {
      const back = (this.body.present && this.body.seenT * 1000 > C.AWAY_BACK_MS) || keys.length > 0 || !this.camLive;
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
    const q = this.questions[this.qi];
    const final = this.qi === this.questions.length - 1;
    switch (this.phase) {
      case 'banner':
        if (this.phaseT >= C.FINAL_BANNER_MS) this.beginIntro();
        break;
      case 'intro':
        if (this.phaseT >= C.INTRO_MS) this.setPhase('think');
        break;
      case 'think': {
        this.sureMs += dt * 1000;
        const remain = this.thinkTotal - this.phaseT;
        const sec = Math.ceil(remain / 1000);
        if (sec !== this.lastTickSec && sec >= 1) {
          this.lastTickSec = sec;
          if (sec <= 3) {
            this.synth?.count3(sec);
            this.timerText.setScale(1.4);
            this.tweens.add({ targets: this.timerText, scale: 1, duration: 260, ease: 'Back.Out' });
          } else this.synth?.tick(0, sec % 2 === 0);
        }
        if (remain <= 0) this.doLock();
        break;
      }
      case 'lock': {
        // カメラは 映像→判定まで少し おくれるので、しめきり直後 LOCK_GRACE_MS の間に とどいた うごきも 間に合ったことにする
        if (this.phaseT <= C.LOCK_GRACE_MS && !this.useKb() && this.body.present && this.body.zone && this.body.zone !== this.lockedChoice) {
          this.lockedChoice = this.body.zone;
          this.synth?.zone(this.lockedChoice);
        }
        if (this.phaseT >= C.LOCK_MS) this.doReveal(q, final);
        break;
      }
      case 'reveal':
        if (this.phaseT >= C.REVEAL_MS) this.beginExplain(q);
        break;
      case 'explain':
        if (this.phaseT >= this.explainTotal || (keys.includes('ok') && this.phaseT > 500)) this.nextQuestion();
        break;
    }
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseT = 0;
  }

  // ---------------- 1もんの流れ ----------------

  private startPlay() {
    if (this.state !== 'howto') return;
    const c = this.howto;
    this.howto = null;
    this.howtoFig = null;
    if (c) this.tweens.add({ targets: c, alpha: 0, duration: 220, onComplete: () => c.destroy() });
    this.state = 'play';
    this.ctx.audio.sfx('go');
    this.bigMessage('スタート！', '#FFFFFF', '#F7931A', 600);
    this.qi = 0;
    this.time.delayedCall(10, () => this.beginQuestion());
  }

  private beginQuestion() {
    const final = this.qi === this.questions.length - 1;
    this.kbPos = 'mid';
    if (final) {
      this.setPhase('banner');
      this.banner('さいごの もんだい！', 'とくてん 2ばい！ ぎゃくてん できるかな？');
      this.synth?.finalCall();
      this.clearMonitor();
      return;
    }
    this.beginIntro();
  }

  private clearMonitor() {
    this.qText.setText('');
    this.qChip.setText('');
    this.tweens.killTweensOf([this.noteBox, this.answerText, this.bigMark, this.qText]);
    this.noteBox.setAlpha(0);
    this.answerText.setAlpha(0);
    this.bigMark.setAlpha(0);
  }

  private beginIntro() {
    const q = this.questions[this.qi];
    const final = this.qi === this.questions.length - 1;
    this.setPhase('intro');
    this.thinkTotal = thinkMs(q, final);
    this.explainTotal = explainMs(q);
    this.lastTickSec = 99;
    this.lockedChoice = null;
    this.sureMs = 0;
    this.clearMonitor();
    this.dimO.setAlpha(0);
    this.dimX.setAlpha(0);
    this.qChip.setVisible(true).setText(final ? `さいごの もんだい ×${C.FINAL_MULT}` : `だい ${this.qi + 1} もん`).setBackgroundColor(final ? '#FF5C7A' : '#FFB648');
    // 文字の大きさ：画面に入るまで小さく
    // （ぼかし付きの文字は描くのが重いので、大きさ決めは ぼかし無しの はかり用の文字で。本物は1回だけ描く）
    let size = 70;
    let fit = size;
    do {
      fit = size;
      this.qMeasure.setFontSize(size).setText(q.text);
      size -= 4;
    } while (this.qMeasure.height > 300 && size > 40);
    this.qText.setText('').setScale(1).setAlpha(1).setPosition(MON_CX, MON_CY + 22);
    this.qText.setFontSize(fit).setText(q.text);
    this.qText.setScale(0.6).setAlpha(0);
    this.tweens.add({ targets: this.qText, scale: 1, alpha: 1, duration: 320, ease: 'Back.Out' });
    this.synth?.question(final);
  }

  private doLock() {
    this.setPhase('lock');
    this.lockedChoice = this.currentChoice();
    this.synth?.drumroll(C.LOCK_MS);
    this.bigMessage('しめきり！', '#FFFFFF', '#FF5C7A', C.LOCK_MS - 120, 650);
    this.tweens.add({ targets: this.vignette, alpha: 0.55, duration: 200 });
    this.setBitty('front-surprised');
  }

  private doReveal(q: Question, final: boolean) {
    this.setPhase('reveal');
    const j = judge(q, this.lockedChoice, this.combo, this.sureMs / 1000, final, this.thinkTotal / 1000);
    this.results[this.qi] = j;
    this.combo = j.combo;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    if (j.correct) this.correctCount++;
    this.score += j.points;
    this.tweens.add({ targets: this.vignette, alpha: 0, duration: 300 });

    // 立体の ○× が ドーン
    const ans: Zone = q.answer ? 'o' : 'x';
    const col = q.answer ? O_COLOR : X_COLOR;
    this.bigMark.setTexture(q.answer ? 'mb_mark_o' : 'mb_mark_x').setPosition(MON_CX, MON_CY).setAlpha(1).setScale(2.6).setAngle(-12);
    this.tweens.add({ targets: this.qText, alpha: 0.18, duration: 150 });
    this.tweens.add({ targets: this.bigMark, scale: 0.62, angle: 0, duration: 260, ease: 'Quad.In' });
    this.synth?.whoosh();
    this.time.delayedCall(250, () => {
      if (this.disposed) return;
      this.synth?.slam();
      this.cameras.main.shake(220, 0.008);
      this.cameras.main.flash(140, 255, 255, 255);
      this.tweens.add({ targets: this.bigMark, scale: { from: 0.72, to: 0.62 }, duration: 260, ease: 'Back.Out' });
      this.sparkle.explode(30, MON_CX, MON_CY);
      const ring = this.add.image(MON_CX, MON_CY, 'mb_ring').setTint(col).setBlendMode(Phaser.BlendModes.ADD).setDepth(11).setScale(0.8);
      this.tweens.add({ targets: ring, scale: 4.5, alpha: 0, duration: 650, ease: 'Cubic.Out', onComplete: () => ring.destroy() });
      // 正解のパネルが光る・まちがいのパネルが くらくなる
      const lit = q.answer ? this.litO : this.litX;
      const other = q.answer ? this.litX : this.litO;
      const dim = q.answer ? this.dimX : this.dimO;
      other.setAlpha(0);
      this.tweens.add({ targets: lit, alpha: { from: 1, to: 0.55 }, duration: 160, yoyo: true, repeat: 4, onComplete: () => lit.setAlpha(1) });
      this.tweens.add({ targets: dim, alpha: 0.6, duration: 200 });
      const pr = this.add.image(q.answer ? LAYOUT.oMid : LAYOUT.xMid, LAYOUT.footY, 'mb_ring').setTint(col).setBlendMode(Phaser.BlendModes.ADD).setDepth(2).setScale(1, 0.3);
      this.tweens.add({ targets: pr, scaleX: 4, scaleY: 1.2, alpha: 0, duration: 700, ease: 'Cubic.Out', onComplete: () => pr.destroy() });
      // 自分の結果
      const bx = this.bittyX;
      if (j.correct) {
        this.synth?.correct(j.combo);
        this.ctx.audio.sfx('coin');
        this.bigMessage('せいかい！', '#FFF3B0', '#FF9A1A', 900, 640);
        this.burst.explode(40, bx, LAYOUT.footY - 160);
        this.stars.explode(16, bx, LAYOUT.footY - 200);
        this.setBitty('front-armsup');
        this.tweens.add({ targets: this, bittyHop: 1, duration: 230, yoyo: true, repeat: 1, ease: 'Quad.Out' });
        this.time.delayedCall(700, () => this.phase === 'reveal' && this.setBitty('front-happy'));
        // 「+点」は bitty の上に出てから 左上のスコアへ とんでいく（なるほど！の じゃまを しない）
        this.scoreHold += j.points;
        this.flyPoints(bx, LAYOUT.footY - 400, j.points);
        const bonus: string[] = [];
        if (j.comboBonus) bonus.push(`${j.combo}れんぞく +${j.comboBonus * j.mult}`);
        if (j.sureBonus) bonus.push(`ズバリ +${j.sureBonus * j.mult}`);
        if (j.mult > 1) bonus.push(`×${j.mult}！`);
        if (bonus.length) this.time.delayedCall(160, () => this.popup(clamp(bx, 420, W - 420), LAYOUT.footY - 320, bonus.join('  '), '#FFC8F0', 46, '#FF3FA8', 520));
        if (j.combo >= 2) {
          this.synth?.combo(j.combo);
          this.comboPanel.setAlpha(1);
          this.tweens.add({ targets: this.comboText, scale: { from: 1.8, to: 1 }, duration: 320, ease: 'Back.Out' });
        }
      } else {
        this.synth?.wrong();
        const msg = this.lockedChoice === null ? 'どっちでもない…' : 'ざんねん…';
        this.bigMessage(msg, '#CFE6FF', '#3F6BFF', 900, 640);
        this.setBitty('front-hurt');
        this.tweens.add({ targets: this.bitty, x: { from: bx - 14, to: bx + 14 }, duration: 60, yoyo: true, repeat: 3, onComplete: () => this.bitty.setX(this.bittyX) });
        if (this.combo === 0) this.tweens.add({ targets: this.comboPanel, alpha: 0, duration: 300 });
      }
      // スポットライトが 正解のパネルへ
      this.aimBeams(ans);
    });
  }

  private beginExplain(q: Question) {
    this.setPhase('explain');
    this.synth?.aha();
    // マークは モニターの左上へ ちいさく、問題文は上に、なるほど！を下に
    this.tweens.add({ targets: this.bigMark, x: M.x0 + 90, y: M.y0 + 70, scale: 0.17, duration: 300, ease: 'Cubic.InOut' });
    this.tweens.add({ targets: this.qText, alpha: 0, duration: 200 });
    this.qChip.setVisible(false);
    // 色・ぼかしを先に（文字が空のうちは描くのが軽い）、文字は最後に1回だけ描く
    this.answerText.setText('').setColor(q.answer ? '#FFD0D8' : '#CFE2FF').setShadow(0, 0, q.answer ? '#FF3B5C' : '#2F86FF', 16, true, true);
    this.answerText.setText(`こたえは ${q.answer ? '○ ただしい' : '× まちがい'}`);
    this.answerText.setAlpha(0).setScale(0.6);
    this.tweens.add({ targets: this.answerText, alpha: 1, scale: 1, duration: 260, ease: 'Back.Out' });
    this.noteText.setText(q.note);
    let s = 46;
    while (this.noteText.height > 116 && s > 30) {
      s -= 3;
      this.noteText.setFontSize(s);
    }
    this.noteBox.setAlpha(0).setY(MON_CY + 110);
    this.tweens.add({ targets: this.noteBox, alpha: 1, y: MON_CY + 70, duration: 280, ease: 'Back.Out' });
  }

  private nextQuestion() {
    this.litO.setAlpha(0);
    this.litX.setAlpha(0);
    this.tweens.add({ targets: [this.dimO, this.dimX], alpha: 0, duration: 200 });
    this.qi++;
    if (this.qi >= this.questions.length) {
      void this.finish();
      return;
    }
    this.setBitty('front-idle');
    this.beginQuestion();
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
    this.clearMonitor();
    this.bubble.setVisible(false);
    await this.wait(300);
    if (this.disposed) return;
    await this.showEnd();
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.time.delayedCall(ms, () => r()));
  }

  private async showEnd() {
    const total = this.score;
    const n = this.questions.length;
    const rank = rankOf(this.correctCount);
    const c = this.add.container(0, 0).setDepth(60);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.78));
    const pg = this.add.graphics();
    pg.fillStyle(0x1a0b2e, 0.9).fillRoundedRect(W / 2 - 600, 120, 1200, 850, 48);
    pg.lineStyle(6, 0xf7931a, 0.95).strokeRoundedRect(W / 2 - 600, 120, 1200, 850, 48);
    pg.lineStyle(20, 0xf7931a, 0.18).strokeRoundedRect(W / 2 - 610, 110, 1220, 870, 56);
    c.add(pg);
    const title = this.add.text(W / 2, 205, 'けっか はっぴょう', glowStyle(86, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setScale(0.3);
    c.add(title);
    this.tweens.add({ targets: title, scale: 1, duration: 300, ease: 'Back.Out' });
    c.add(this.add.text(W / 2, 330, `${n}もん ちゅう`, textStyle(48, '#E8E0FF')).setOrigin(0.5));
    const cnt = this.add.text(W / 2, 430, this.correctCount ? `${this.correctCount}もん せいかい！` : 'つぎは いけるよ！', glowStyle(104, '#FFFFFF', '#FF3B5C')).setOrigin(0.5).setScale(0.4).setAlpha(0);
    c.add(cnt);
    // ○× の ならび
    const dg = this.add.graphics();
    c.add(dg);
    const gap = 92;
    const x0 = W / 2 - ((n - 1) * gap) / 2;
    this.results.forEach((r, i) => {
      const x = x0 + i * gap;
      dg.fillStyle(r?.correct ? 0xff3b5c : 0x3a3560, 1).fillCircle(x, 548, 36);
      c.add(this.add.text(x, 546, r?.correct ? '○' : '×', textStyle(46, r?.correct ? '#FFFFFF' : '#9C97C8', { strokeThickness: 0 })).setOrigin(0.5));
    });
    c.add(this.add.text(W / 2 - 230, 680, 'スコア', textStyle(44, '#FFD08A', { strokeThickness: 0 })).setOrigin(0.5));
    const scoreT = this.add.text(W / 2 + 80, 680, '0', glowStyle(120, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5);
    c.add(scoreT);
    if (this.bestCombo >= 2) c.add(this.add.text(W / 2, 778, `さいこう ${this.bestCombo} れんぞく せいかい`, textStyle(38, '#FFC8F0')).setOrigin(0.5));
    const rankT = this.add.text(W / 2, 880, `しょうごう：${rank.title}`, glowStyle(70, rank.color, rank.color)).setOrigin(0.5).setAlpha(0);
    c.add(rankT);
    const b = this.add.image(W - 230, H - 110, this.correctCount >= n / 2 ? 'bb_front-happy' : 'bb_front-idle').setScale(0.7).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(b);
    this.tweens.add({ targets: b, y: H - 150, yoyo: true, repeat: -1, duration: 380, ease: 'Sine.InOut' });
    this.tweens.add({ targets: cnt, alpha: 1, scale: 1, duration: 350, delay: 250, ease: 'Back.Out' });
    this.synth?.drumroll(500);

    const counter = { v: 0 };
    let lastShown = -1;
    this.tweens.add({
      targets: counter,
      v: total,
      delay: 600,
      duration: Math.min(1500, 300 + total),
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
        scoreT.setText(String(total));
        this.synth?.fanfare();
        this.ctx.audio.sfx('score');
        this.tweens.add({ targets: scoreT, scale: { from: 1.3, to: 1 }, duration: 300, ease: 'Back.Out' });
        rankT.setScale(2);
        this.tweens.add({ targets: rankT, alpha: 1, scale: 1, duration: 350, ease: 'Back.Out' });
        // つぎの めあて（ランキングの 1いと くらべる）
        const top = this.topScore;
        const best = total > 0 && total > top;
        const goal = total <= 0 ? 'からだを ○か× の ほうへ うごかしてね！' : best ? (top > 0 ? `いままでの 1い（${top}てん）を こえた！` : 'いまの 1い！ ランキングに のるよ') : top - total <= 150 ? `1いまで あと ${top - total + 1}てん！ おしい！` : `1いは ${top}てん。 つぎは もっと いける！`;
        const gc = this.add.container(W / 2, 968).setDepth(61);
        const gt = this.add.text(0, 0, goal, textStyle(40, '#1A0B2E', { strokeThickness: 0 })).setOrigin(0.5);
        const gw = gt.width + 80;
        const gg = this.add.graphics();
        gg.fillStyle(best ? 0xffe14d : 0x9fe8ff, 1).fillRoundedRect(-gw / 2, -36, gw, 72, 36);
        gg.lineStyle(5, 0x1a0b2e, 1).strokeRoundedRect(-gw / 2, -36, gw, 72, 36);
        gc.add([gg, gt]);
        c.add(gc);
        gc.setScale(0.3).setAlpha(0);
        this.tweens.add({ targets: gc, scale: 1, alpha: 1, delay: 300, duration: 380, ease: 'Back.Out' });
        this.confetti.start();
        this.time.delayedCall(1800, () => this.confetti.active && this.confetti.stop());
      },
    });

    // 自動で つぎへ。キーボードの決定なら 少し早く すすめる
    // （止まっている間は すすまないように、ゲームの時計で数える）
    let el = 0;
    this.endSkip = false;
    while (!this.disposed) {
      if (el >= C.END_SHOW_MS || (this.endSkip && el >= C.END_SKIP_MS)) break;
      await this.wait(100);
      el += 100;
    }
    if (this.disposed) return;
    try {
      await this.ctx.ranking.submit(total, { correct: this.correctCount, questions: n, bestCombo: this.bestCombo });
    } catch (e) {
      console.error('[maru-batsu] ranking', e);
    }
    if (this.disposed) return;
    this.ctx.exit({ score: total });
  }

  // ---------------- あそびかた ----------------

  private card(c: Phaser.GameObjects.Container, x: number, color: number) {
    const g = this.add.graphics();
    g.fillStyle(0x1a0b2e, 0.86).fillRoundedRect(x - 285, 176, 570, 470, 40);
    g.lineStyle(5, color, 0.95).strokeRoundedRect(x - 285, 176, 570, 470, 40);
    g.lineStyle(14, color, 0.2).strokeRoundedRect(x - 291, 170, 582, 482, 46);
    c.add(g);
  }

  private showHowto() {
    const c = this.add.container(0, 0).setDepth(50);
    // 床（○×のパネルと bitty くん）は見えるように、上だけ暗くする
    c.add(this.add.rectangle(W / 2, 352, W, 704, 0x0a0618, 0.86));
    c.add(this.add.text(W / 2, 102, 'ビットコイン ○×クイズ', glowStyle(72, '#FFD08A', '#F7931A')).setOrigin(0.5));
    const xs = [W / 2 - 615, W / 2, W / 2 + 615];
    this.card(c, xs[0], 0x5b8cff);
    this.card(c, xs[1], 0xff3b5c);
    this.card(c, xs[2], 0xffe14d);
    c.add(this.add.text(xs[0], 222, '① もんだいが でるよ', textStyle(40, '#CFE0FF')).setOrigin(0.5));
    c.add(this.add.text(xs[1], 222, '② からだごと うごく！', textStyle(40, '#FFD0D8')).setOrigin(0.5));
    c.add(this.add.text(xs[2], 222, '③ はっぴょう！', textStyle(40, '#FFE9A0')).setOrigin(0.5));
    // ① ミニ モニター
    const mg = this.add.graphics();
    mg.fillStyle(0x1f3aa8, 1).fillRoundedRect(xs[0] - 220, 280, 440, 190, 18);
    mg.lineStyle(6, 0xf7931a, 1).strokeRoundedRect(xs[0] - 220, 280, 440, 190, 18);
    c.add(mg);
    c.add(this.add.text(xs[0], 375, 'ビットコインの\nマークは「₿」である', textStyle(36, '#FFFFFF', { lineSpacing: 4 })).setOrigin(0.5));
    c.add(this.add.text(xs[0], 545, 'ただしい？\nまちがい？', textStyle(46, '#FFFFFF', { lineSpacing: 4 })).setOrigin(0.5));
    // ② 棒人間が ○ と × を いったりきたり
    const g = this.add.graphics();
    c.add(g);
    c.add(this.add.text(xs[1], 548, '○ だと おもったら ひだり\n× だと おもったら みぎ', textStyle(36, '#FFFFFF', { lineSpacing: 6 })).setOrigin(0.5));
    // ③ 立体の ○
    const mini = this.add.image(xs[2], 380, 'mb_mark_o').setScale(0.3);
    c.add(mini);
    this.tweens.add({ targets: mini, scale: { from: 0.27, to: 0.33 }, duration: 420, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    c.add(this.add.text(xs[2], 548, 'じかんに なった ときの\nいちで はんてい！', textStyle(38, '#FFFFFF', { lineSpacing: 6 })).setOrigin(0.5));
    const kb = (x: number, s: string) => c.add(this.add.text(x, 618, s, textStyle(26, '#D8D0FF', { strokeThickness: 0 })).setOrigin(0.5));
    kb(xs[0], `ぜんぶで ${this.questions.length}もん・さいごは 2ばい`);
    kb(xs[1], 'キーボード：← →　か　O / X');
    kb(xs[2], 'れんぞく せいかいで ボーナス！');
    // スタートの合図（○ のパネルの上）
    const sp = this.add.graphics();
    sp.fillStyle(0x2a0614, 0.92).fillRoundedRect(W / 2 - 470, 662, 940, 84, 42);
    sp.lineStyle(5, 0xff3b5c, 1).strokeRoundedRect(W / 2 - 470, 662, 940, 84, 42);
    c.add(sp);
    const ring = this.add.graphics().setPosition(W / 2 - 410, 704);
    c.add(ring);
    const startT = this.add.text(W / 2 - 350, 704, '', glowStyle(40, '#FFD0D8', '#FF3B5C')).setOrigin(0, 0.5);
    c.add(startT);
    this.howtoFig = { g, ring, t: 0, mini, startT };
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 220 });
    this.howto = c;
    this.synth?.whoosh();
  }

  private animateHowto(dt: number) {
    const f = this.howtoFig;
    if (!f) return;
    f.t += dt;
    f.startT.setText(this.camLive ? '○（ひだり）に うごいて スタート！' : 'スペース か ← で スタート！');
    const g = f.g;
    g.clear();
    const cx = W / 2;
    // 床の ○ と ×
    g.fillStyle(0xff3b5c, 0.35).fillRoundedRect(cx - 250, 440, 200, 40, 12);
    g.fillStyle(0x2f86ff, 0.35).fillRoundedRect(cx + 50, 440, 200, 40, 12);
    g.lineStyle(4, 0xff3b5c, 1).strokeRoundedRect(cx - 250, 440, 200, 40, 12);
    g.lineStyle(4, 0x2f86ff, 1).strokeRoundedRect(cx + 50, 440, 200, 40, 12);
    // いったりきたり（○ に いる→まんなか→× に いる）
    const ph = (f.t % 4) / 4;
    const target = ph < 0.4 ? -150 : ph < 0.5 ? -150 + ((ph - 0.4) / 0.1) * 300 : ph < 0.9 ? 150 : 150 - ((ph - 0.9) / 0.1) * 300;
    const moving = (ph > 0.4 && ph < 0.5) || ph > 0.9;
    const x = cx + target;
    this.stick(g, x, 378, moving ? f.t * 14 : null, moving ? 0 : 1, target < 0 ? 0xff6b85 : 0x6aa8ff);
    // あたまの上の ○ ×
    const by = 280;
    g.fillStyle(target < 0 ? 0xff3b5c : 0x2f86ff, 1).fillCircle(x + 52, by, 24);
    g.lineStyle(6, 0xffffff, 1);
    if (target < 0) g.strokeCircle(x + 52, by, 12);
    else {
      g.lineBetween(x + 42, by - 10, x + 62, by + 10);
      g.lineBetween(x + 62, by - 10, x + 42, by + 10);
    }
  }

  /** 棒人間。phase が数なら足ぶみ（あるく）、null なら立ち止まり。arms = 1 で ばんざい */
  private stick(g: Phaser.GameObjects.Graphics, x: number, y: number, phase: number | null, arms: number, color: number) {
    const lUp = phase === null ? 0 : Math.max(0, Math.sin(phase)) * 26;
    const rUp = phase === null ? 0 : Math.max(0, -Math.sin(phase)) * 26;
    for (const [w, col] of [
      [14, 0x0a0618],
      [8, color],
    ] as const) {
      g.lineStyle(w, col, 1);
      g.lineBetween(x, y - 50, x, y + 10);
      g.lineBetween(x, y + 10, x - 18, y + 46 - lUp);
      g.lineBetween(x - 18, y + 46 - lUp, x - 20, y + 78 - lUp * 0.6);
      g.lineBetween(x, y + 10, x + 18, y + 46 - rUp);
      g.lineBetween(x + 18, y + 46 - rUp, x + 20, y + 78 - rUp * 0.6);
      const ay = arms ? -40 : 20;
      g.lineBetween(x, y - 38, x - 34, y - 38 + ay * 0.6);
      g.lineBetween(x - 34, y - 38 + ay * 0.6, x - 40, y - 38 + ay * 1.3);
      g.lineBetween(x, y - 38, x + 34, y - 38 + ay * 0.6);
      g.lineBetween(x + 34, y - 38 + ay * 0.6, x + 40, y - 38 + ay * 1.3);
    }
    g.fillStyle(0x0a0618, 1).fillCircle(x, y - 74, 26);
    g.fillStyle(color, 1).fillCircle(x, y - 74, 20);
  }

  // ---------------- 表示 ----------------

  private bigMessage(text: string, color: string, glow: string, hold = 500, y = 640) {
    this.tweens.killTweensOf(this.bigText);
    this.bigText.setText('').setY(y).setColor(color).setShadow(0, 0, glow, 40, true, true);
    this.bigText.setText(text).setAlpha(1).setScale(1.5);
    this.tweens.add({ targets: this.bigText, scale: 1, duration: 220, ease: 'Back.Out' });
    this.tweens.add({ targets: this.bigText, alpha: 0, delay: hold, duration: 260 });
  }

  private banner(text: string, sub: string) {
    const c = this.add.container(W / 2, 560).setDepth(41);
    const g = this.add.graphics();
    g.fillStyle(0xff2050, 0.88).fillRect(-W / 2, -120, W, 240);
    g.fillStyle(0xffffff, 0.9).fillRect(-W / 2, -120, W, 8).fillRect(-W / 2, 112, W, 8);
    c.add(g);
    c.add(this.add.text(0, -26, text, glowStyle(124, '#FFFFFF', '#FF9A1A')).setOrigin(0.5));
    c.add(this.add.text(0, 72, sub, textStyle(48, '#FFE9A0')).setOrigin(0.5));
    c.setScale(1, 0);
    this.tweens.add({ targets: c, scaleY: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: c, alpha: 0, delay: C.FINAL_BANNER_MS - 350, duration: 300, onComplete: () => c.destroy() });
    this.cameras.main.flash(200, 255, 80, 120);
  }

  private popup(x: number, y: number, text: string, color: string, size: number, glow = '#FF7A20', hold = 800) {
    const t = this.add.text(x, y, text, glowStyle(size, color, glow)).setOrigin(0.5).setDepth(35).setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 70, alpha: 0, delay: hold, duration: 320, ease: 'Quad.In', onComplete: () => t.destroy() });
  }

  /** +点 を出して スコアの所へ とばす。とどいたら スコアが ふえる */
  private flyPoints(x: number, y: number, points: number) {
    const t = this.add.text(clamp(x, 300, W - 300), y, `+${points}`, glowStyle(92, '#FFE14D', '#FF7A20')).setOrigin(0.5).setDepth(35).setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({
      targets: t,
      x: this.scoreText.x - 90,
      y: this.scoreText.y,
      scale: 0.45,
      delay: 520,
      duration: 380,
      ease: 'Cubic.In',
      onComplete: () => {
        t.destroy();
        this.scoreHold = Math.max(0, this.scoreHold - points);
        this.bumpScore();
        this.synth?.count(points);
        this.sparkle.explode(14, this.scoreText.x - 80, this.scoreText.y);
      },
    });
  }

  private bumpScore() {
    this.tweens.add({ targets: this.scoreText, scale: { from: 1.35, to: 1 }, duration: 260, ease: 'Back.Out' });
  }

  private setBitty(f: BittyFrame) {
    if (this.bittyFrame === f) return;
    this.bittyFrame = f;
    this.bitty.setTexture(`bb_${f}`);
  }

  /** スポットライトを ある場所へ向ける（null なら ゆらゆら） */
  private aimBeams(z: Zone | 'player' | null, dt = 1) {
    const t = performance.now() / 1000;
    this.beams.forEach((b, i) => {
      let tx: number;
      let ty = LAYOUT.footY;
      let alpha = 0.08;
      let tint = 0xc8c0ff;
      if (z === 'o' || z === 'x') {
        tx = (z === 'o' ? LAYOUT.oMid : LAYOUT.xMid) + (i - 2.5) * 50;
        alpha = 0.26 + 0.06 * Math.sin(t * 20 + i);
        tint = z === 'o' ? 0xff8aa0 : 0x8ab8ff;
      } else if (z === 'player' && (i === 2 || i === 3)) {
        tx = this.bittyX;
        alpha = 0.16;
        tint = 0xfff0d0;
      } else {
        tx = b.x + Math.sin(t * 0.7 + i * 1.3) * 380;
        ty = LAYOUT.footY + 40;
      }
      const dx = tx - b.x;
      const dy = ty - b.y;
      const len = Math.hypot(dx, dy);
      const rot = -Math.atan2(dx, dy);
      const k = 1 - Math.exp(-dt * 8);
      b.setRotation(b.rotation + (rot - b.rotation) * k);
      b.setScale(0.9, len / 512);
      b.setAlpha(b.alpha + (alpha - b.alpha) * k);
      b.setTint(tint);
    });
  }

  private animateBitty(dt: number) {
    const tx = dScreen(this.currentD());
    const prev = this.bittyX;
    const lockMove = this.state === 'play' && (this.phase === 'lock' || this.phase === 'reveal');
    if (!lockMove) this.bittyX += (tx - this.bittyX) * (1 - Math.exp(-dt / (this.useKb() ? 0.14 : 0.07)));
    const vx = (this.bittyX - prev) / Math.max(dt, 1e-3);
    this.bittyVx += (vx - this.bittyVx) * (1 - Math.exp(-dt / 0.08));
    const hop = this.bittyHop * 90;
    if (!this.tweens.isTweening(this.bitty)) this.bitty.setX(this.bittyX);
    this.bitty.setY(LAYOUT.footY - hop);
    this.bittyShadow.setX(this.bittyX).setScale(1.1 - this.bittyHop * 0.3, 1);
    const free = this.state === 'howto' || (this.state === 'play' && (this.phase === 'intro' || this.phase === 'think' || this.phase === 'explain' || this.phase === 'banner'));
    if (free) {
      if (Math.abs(this.bittyVx) > 140) {
        this.stepPhase += dt * (8 + Math.abs(this.bittyVx) * 0.01);
        const k = Math.floor(((this.stepPhase / (Math.PI * 2)) * BITTY_RUN.length) % BITTY_RUN.length);
        this.setBitty(BITTY_RUN[(k + BITTY_RUN.length) % BITTY_RUN.length]);
        this.bitty.setFlipX(this.bittyVx < 0);
        this.bitty.setY(LAYOUT.footY - Math.abs(Math.sin(this.stepPhase)) * 10);
      } else if (this.phase !== 'explain' || this.state !== 'play') {
        this.bitty.setFlipX(false);
        this.setBitty(this.currentChoice() ? 'front-look-up' : 'front-idle');
      }
    }
    // ふきだし
    const ch = this.state === 'play' && (this.phase === 'lock' || this.phase === 'reveal' || this.phase === 'explain') ? this.lockedChoice : this.currentChoice();
    this.bubble.setPosition(this.bittyX, LAYOUT.footY - 330 - hop);
    this.bubble.setVisible(this.state !== 'end');
    const col = ch === 'o' ? O_COLOR : ch === 'x' ? X_COLOR : 0x4a4670;
    const bg = this.bubbleG;
    bg.clear();
    bg.fillStyle(0x0a0618, 0.9).fillCircle(0, 0, 54);
    bg.fillStyle(col, 1).fillCircle(0, 0, 48);
    bg.fillTriangle(-16, 40, 16, 40, 0, 70);
    bg.lineStyle(5, 0xffffff, 0.95).strokeCircle(0, 0, 48);
    this.bubbleT.setText(mark(ch)).setFontSize(ch ? 72 : 56);
    // 足もとの光
    this.pool.setX(this.bittyX).setTint(col).setAlpha(ch ? 0.5 : 0.25);
  }

  private updateHud(dt: number) {
    const play = this.state === 'play';
    const target = this.score - this.scoreHold;
    if (this.shownScore !== target) {
      this.shownScore += Math.ceil((target - this.shownScore) * Math.min(1, dt * 10));
      if (Math.abs(target - this.shownScore) < 1) this.shownScore = target;
      this.scoreText.setText(String(this.shownScore));
    }
    this.comboText.setText(String(this.combo));

    // 考えている間：自分のいる側のパネルが光る
    const thinking = play && (this.phase === 'think' || this.phase === 'intro');
    const ch = this.currentChoice();
    if (thinking) {
      const pulse = 0.72 + 0.2 * Math.sin(performance.now() / 120);
      this.litO.setAlpha(ch === 'o' ? pulse : 0);
      this.litX.setAlpha(ch === 'x' ? pulse : 0);
    }
    if (play && this.phase !== 'reveal' && this.phase !== 'explain') this.aimBeams(thinking ? 'player' : null, dt);
    else if (!play) this.aimBeams(null, dt);
    else this.aimBeams(this.questions[this.qi]?.answer ? 'o' : 'x', dt);
    this.zoneLabels.forEach((l, i) => {
      const on = (i === 0 && ch === 'o') || (i === 1 && ch === 'x');
      const target = thinking || this.state === 'howto' ? (on ? 1.12 : 1) : 0.9;
      l.setScale(l.scale + (target - l.scale) * Math.min(1, dt * 12));
      l.setAlpha(this.state === 'end' || this.state === 'howto' ? 0 : thinking ? 1 : 0.5);
    });

    // タイマー
    const tg = this.timerG;
    tg.clear();
    const total = this.thinkTotal;
    const showTimer = play && (this.phase === 'intro' || this.phase === 'think' || this.phase === 'lock');
    this.timerText.setVisible(showTimer);
    this.timerLabel.setVisible(showTimer);
    if (showTimer) {
      const remain = this.phase === 'think' ? total - this.phaseT : this.phase === 'intro' ? total : 0;
      const k = clamp(remain / total, 0, 1);
      const sec = Math.max(0, Math.ceil(remain / 1000));
      const hot = sec <= 3;
      tg.fillStyle(0x0a0618, 0.85).fillCircle(TIMER_X, TIMER_Y, TIMER_R + 18);
      tg.lineStyle(18, 0xffffff, 0.15).strokeCircle(TIMER_X, TIMER_Y, TIMER_R);
      if (k > 0) {
        tg.lineStyle(18, hot ? 0xff3b5c : 0x00e5ff, 1).beginPath();
        tg.arc(TIMER_X, TIMER_Y, TIMER_R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * k);
        tg.strokePath();
      }
      this.timerText.setText(String(sec));
      // setColor は 毎回 文字を描きなおす（ぼかし付きで重い）ので、かわったときだけ
      if (this.timerHot !== hot) {
        this.timerHot = hot;
        this.timerText.setColor(hot ? '#FFB0BE' : '#FFFFFF');
      }
      this.timerLabel.setText(this.phase === 'lock' ? 'しめきり！' : 'のこり');
    }

    // しんこう の まる（モニターの下）
    const dg = this.dotsG;
    dg.clear();
    if (play && this.phase !== 'reveal' && this.phase !== 'explain') {
      const n = this.questions.length;
      const gap = 46;
      const x0 = M.x1 - 50 - (n - 1) * gap;
      dg.fillStyle(0x0a0618, 0.55).fillRoundedRect(x0 - 34, DOTS_Y - 25, (n - 1) * gap + 68, 50, 25);
      for (let i = 0; i < n; i++) {
        const x = x0 + i * gap;
        const r = this.results[i];
        const big = i === n - 1 ? 18 : 14;
        if (r) dg.fillStyle(r.correct ? 0xffd23f : 0x4a4670, 1).fillCircle(x, DOTS_Y, big);
        else if (i === this.qi && play) {
          const p = 0.6 + 0.4 * Math.sin(performance.now() / 150);
          dg.fillStyle(0xffffff, p).fillCircle(x, DOTS_Y, big);
        } else dg.lineStyle(4, i === n - 1 ? 0xff6f8a : 0x8a86c8, 1).strokeCircle(x, DOTS_Y, big - 3);
      }
    }

    // ヒント
    let hint = '';
    if (play && !this.away && this.countdownMs <= 0 && this.phase === 'think') {
      if (this.camLive && !this.body.present && performance.now() - this.kbLast > 3000) hint = '📷 カメラの まえに たってね';
      else if (!ch && this.phaseT > 1200) hint = this.useKb() ? '← → で ○ か × に うごこう！' : 'まんなかは どっちでもない！ ○ か × に うごこう';
    }
    this.hintText.setText(hint);
    this.kbPanel.setVisible(!this.camLive && this.state === 'play');
  }

  /** カメラの小さなプレビュー（鏡像）と骨組み。○（左）と ×（右）の さかいめも出す */
  private drawCamera() {
    const on = this.camLive && this.state !== 'end';
    this.camImg.setVisible(on);
    this.camFrameG.setVisible(on);
    this.camLabel.setVisible(on);
    if (!on || !this.camTex) return;
    const present = this.body.present;
    const z = this.body.zone;
    const fg = this.camFrameG;
    fg.clear();
    const px = 28;
    const py = this.state === 'howto' ? H - 28 - CAM_H : 172;
    this.camImg.setPosition(px, py);
    this.camLabel.setPosition(px + 10, py + 6);
    fg.fillStyle(0x000000, 0.45).fillRoundedRect(px - 5, py + 1, CAM_W + 10, CAM_H + 10, 12);
    const frameCol = !present ? 0x6b7398 : z === 'o' ? O_COLOR : z === 'x' ? X_COLOR : 0xffffff;
    fg.fillStyle(frameCol, 1).fillRoundedRect(px - 5, py - 5, CAM_W + 10, CAM_H + 10, 12);
    this.camLabel.setText(!present ? 'カメラの まえに たってね' : z === 'o' ? '○ に いるよ' : z === 'x' ? '× に いるよ' : 'まんなか');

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
      const s = Math.max(CAM_W / vw, CAM_H / vh);
      c.drawImage(v, (CAM_W - vw * s) / 2, (CAM_H - vh * s) / 2, vw * s, vh * s);
      c.restore();
    }
    // ○ と × の さかいめ（人の肩幅に合わせて）
    if (present) {
      const sw = this.body.sw;
      const lx = (0.5 - C.ZONE_IN * sw) * CAM_W;
      const rx = (0.5 + C.ZONE_IN * sw) * CAM_W;
      c.fillStyle = 'rgba(255,59,92,0.22)';
      c.fillRect(0, 0, lx, CAM_H);
      c.fillStyle = 'rgba(47,134,255,0.22)';
      c.fillRect(rx, 0, CAM_W - rx, CAM_H);
      c.strokeStyle = 'rgba(255,255,255,0.6)';
      c.lineWidth = 2;
      c.setLineDash([6, 6]);
      c.beginPath();
      c.moveTo(lx, 0);
      c.lineTo(lx, CAM_H);
      c.moveTo(rx, 0);
      c.lineTo(rx, CAM_H);
      c.stroke();
      c.setLineDash([]);
    }
    const lm = this.camFrame?.person?.landmarks;
    if (lm && present) {
      const P = (i: number) => [lm[i].x * CAM_W, lm[i].y * CAM_H] as const;
      const bones = [
        [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
      ];
      c.lineCap = 'round';
      const col = z === 'o' ? '#FF8AA0' : z === 'x' ? '#8AB8FF' : '#FFFFFF';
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
