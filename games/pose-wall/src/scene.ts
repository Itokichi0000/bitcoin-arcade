// ポーズで くぐれ！インフレのかべ 本体（Phaser 3、擬似3D）。
// 流れ：あそびかた（ばんざい or スペースでスタート）→ プレイ（約75秒）→ おしまい → 結果 → ランキング → ctx.exit()
// プレイ：スタジオの奥のゲートから「インフレのかべ」が せまってくる。かべには 人の形の穴。
//   - とどくまでに 自分の体で 同じポーズ（カメラ）／矢印・スペースで ポーズを えらぶ（キーボード）
//   - 合っていれば すりぬけて 得点（ぴったりなら パーフェクト）。合わないと かべに おされて「ぼよーん」
//   - だんだん速く・むずかしく。さいごは 2れんぞく・左右はんたい・金のボスかべ
// 動き（時間・かべ）はすべて update() の中の自前の時計（playMs）で進めるので、止めるのは簡単：
//   - pause() 中は update() が何もしない（Phaser のループも止まる）
//   - 再開時・カメラの前に戻ったときは3秒カウントダウンの間 何も進めない
import Phaser from 'phaser';
import type { CameraFrame, GameContext, GameModule, InputAction } from '@bg/types';
import { fonts } from '@bg/ui';
import {
  H,
  HOLE,
  NECK_X,
  NECK_Y,
  U,
  VP_X,
  VP_Y,
  W,
  WALL_H,
  WALL_W,
  drawAvatar,
  makeHoleWall,
  makePoseIcon,
  makeTextures,
  silhouette,
} from './art';
import * as C from './config';
import { G as GEST, initTrack, stepTrack, type BodyTrack } from './gesture';
import {
  KEY_POSE,
  NEUTRAL,
  POSE,
  POSES,
  bodyOfPose,
  matchPose,
  skeletonOf,
  type BodyState,
  type MatchResult,
  type MatchTol,
  type PoseDef,
  type Skeleton,
} from './poses';
import { planLength, planWalls, rng, wallScore, type WallPlan } from './rules';
import { Synth } from './sfx';
import { BITTY_ANCHOR_Y, IMAGES, type BittyFrame } from './assets';

type State = 'howto' | 'play' | 'end';
export type CameraState = 'loading' | 'on' | 'off';
type Img = Phaser.GameObjects.Image;
type Txt = Phaser.GameObjects.Text;

interface Hooks {
  isPaused(): boolean;
}

interface Wall {
  plan: WallPlan;
  def: PoseDef;
  sk: Skeleton;
  img: Img;
  shadow: Img;
  t0: number;
  arrive: number;
  z: number;
  state: 'come' | 'pass' | 'fail' | 'gone';
  beeps: number;
  doneAt: number;
}

const INK = '#1A0B2E';
const CAM_W = 320;
const CAM_H = 180;
const TOL: MatchTol = { ok: C.TOL_OK, perfect: C.TOL_PERFECT, forearmBonus: C.TOL_FOREARM };
const KEY_LABEL: Partial<Record<InputAction, string>> = { up: '↑', down: '↓', left: '←', right: '→', ok: 'スペース' };
const RIM = '#5CFFE1';
const RIM_BOSS = '#FF4FA3';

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
  const st = textStyle(size, color, { padding: { x: blur * 2, y: blur * 2 }, ...extra });
  // 光（影ぼかし）は ふち（stroke）だけに かける。中（fill）にも かけると ぼかしが2回になり 約3倍重い
  // （160px の文字で 13ms → 4ms。1フレームが 16.7ms なので かくつきの元だった）。見た目は ほぼ同じ
  const strokeOn = (st.strokeThickness ?? 0) > 0;
  return { ...st, shadow: { offsetX: 0, offsetY: 0, color: glow, blur, fill: !strokeOn, stroke: strokeOn } };
};

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const lerpAng = (a: number, b: number, k: number) => {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return a + d * k;
};

export class PoseWallScene extends Phaser.Scene {
  constructor(
    private ctx: GameContext,
    private game_: GameModule,
    private hooks: Hooks,
  ) {
    super('pose-wall');
  }

  // ---- 進行 ----
  state: State = 'howto';
  playMs = 0;
  private plans: WallPlan[] = [];
  private nextPlan = 0;
  walls: Wall[] = [];
  private totalMs = 60_000;
  private countdownMs = 0;
  private lastCountSec = 0;
  private hitstop = 0;
  private stunMs = 0;
  private avatarHideMs = 0; // ぼよーんで とばされて 体が見えない のこり時間
  private disposed = false;
  private ready = false;
  private finishing = false;
  private texQueue: (() => void)[] = [];
  private r = rng((Date.now() & 0xffff) ^ 0x3a7c);

  // ---- 点数 ----
  private score = 0;
  private shownScore = 0;
  private combo = 0;
  private maxCombo = 0;
  private passes = 0;
  private perfects = 0;
  private fails = 0;
  private judged = 0;

  // ---- 入力 ----
  private track: BodyTrack = initTrack();
  private cameraState: CameraState = 'loading';
  private camVideo: HTMLVideoElement | null = null;
  private camFrame: CameraFrame | null = null;
  private lastFrameAt = 0;
  private seenPerson = false;
  private camLive = false;
  private kbLast = -1e9;
  private kbQueue: InputAction[] = [];
  kbPose: string | null = null;
  private away = false;
  private howtoT = 0;
  private howtoReadyMs = 0;
  private matchHist: { t: number; ok: boolean; perfect: boolean; acc: number }[] = [];
  private disp: BodyState = { arms: { ...NEUTRAL.arms }, legs: { ...NEUTRAL.legs }, crouch: 0 };
  private curMatch: MatchResult | null = null;
  private offs: (() => void)[] = [];
  private synth: Synth | null = null;

  // ---- 表示 ----
  private avatarG!: Phaser.GameObjects.Graphics;
  private avatarShadow!: Img;
  private ghost!: Img;
  private flyer!: Img;
  private mc!: Img;
  private mcBubble!: Phaser.GameObjects.Container;
  private mcText!: Txt;
  private mcFrame: BittyFrame = 'front-idle';
  private mcHoldMs = 0;
  private beams: Img[] = [];
  private bossTint!: Phaser.GameObjects.Rectangle;
  private vignette!: Img;
  private scoreText!: Txt;
  private wallText!: Txt;
  private progG!: Phaser.GameObjects.Graphics;
  private comboText!: Txt;
  private comboLabel!: Txt;
  private nextCard!: Phaser.GameObjects.Container;
  private nextIcon!: Img;
  private nextName!: Txt;
  private nextKey!: Txt;
  private nextTag!: Txt;
  private nextId = '';
  private okChip!: Txt;
  private hintText!: Txt;
  private bigText!: Txt;
  private bigCount!: Txt;
  private camTex: Phaser.Textures.CanvasTexture | null = null;
  private camImg!: Img;
  private camFrameG!: Phaser.GameObjects.Graphics;
  private camLabel!: Txt;
  private kbPanel!: Phaser.GameObjects.Container;
  private awayPanel!: Phaser.GameObjects.Container;
  private howto: Phaser.GameObjects.Container | null = null;
  private howtoFig: { g: Phaser.GameObjects.Graphics; ring: Phaser.GameObjects.Graphics; t: number } | null = null;
  private conf: Phaser.GameObjects.Particles.ParticleEmitter[] = [];
  private rain!: Phaser.GameObjects.Particles.ParticleEmitter;
  private sparkle!: Phaser.GameObjects.Particles.ParticleEmitter;
  private puff!: Phaser.GameObjects.Particles.ParticleEmitter;

  // ================= index.ts から =================

  setCameraState(s: CameraState) {
    this.cameraState = s;
  }

  setCameraVideo(v: HTMLVideoElement | null) {
    this.camVideo = v;
  }

  onCameraFrame(f: CameraFrame) {
    if (this.disposed || this.hooks.isPaused()) return;
    const now = performance.now();
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 1 / 30;
    this.lastFrameAt = now;
    this.camFrame = f;
    stepTrack(this.track, f, dt);
    if (this.track.present) this.seenPerson = true;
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
  /** いちばん手前の まだ とどいていない かべ */
  get target(): Wall | null {
    let best: Wall | null = null;
    for (const w of this.walls) if (w.state === 'come' && (!best || w.arrive < best.arrive)) best = w;
    return best;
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
    const acts: InputAction[] = ['up', 'down', 'left', 'right', 'ok'];
    for (const a of acts) this.offs.push(this.ctx.input.on(a, () => this.onKey(a)));
    // 穴あきのかべ・ガイド・アイコンを あそびかたの間に 1フレーム1まいずつ作っておく（プレイ中に かくつかない）
    for (const p of POSES) {
      this.texQueue.push(() => this.holeTex(p, false, true));
      this.texQueue.push(() => this.ghostTex(p));
      this.texQueue.push(() => makePoseIcon(this, `pw_icon_${p.id}`, skeletonOf(bodyOfPose(p)), '#FFFFFF'));
    }
    this.queueWarm();
    this.showHowto();
    this.ready = true;
  }

  private onKey(k: InputAction) {
    if (this.hooks.isPaused() || this.disposed) return;
    this.kbLast = performance.now();
    this.kbQueue.push(k);
  }

  private holeTex(p: PoseDef, boss: boolean, defer = false) {
    // defer：あそびかたの間の 作りおき。絵を描くのと GPU に送るのを 別のフレームに分けて 1フレームを軽くする
    const up = defer ? (f: () => void) => this.texQueue.unshift(f) : undefined;
    return makeHoleWall(this, `pw_hole_${boss ? 'b_' : ''}${p.id}`, boss ? 'pw_boss' : 'pw_wall', skeletonOf(bodyOfPose(p)), boss ? RIM_BOSS : RIM, up);
  }

  /** プレイヤーの いちに出す ガイド（穴の形の うすい わく）。半分の解像度で作って 2倍で出す */
  private ghostTex(p: PoseDef) {
    const key = `pw_ghost_${p.id}`;
    if (this.textures.exists(key)) return key;
    const tex = this.textures.createCanvas(key, WALL_W / 2, WALL_H / 2)!;
    const g = tex.getContext();
    const sk = skeletonOf(bodyOfPose(p));
    const ox = WALL_W / 4;
    const oy = WALL_H / 4;
    g.fillStyle = '#FFFFFF';
    g.strokeStyle = '#FFFFFF';
    silhouette(g, sk, U / 2, ox, oy, 0.07, HOLE);
    g.globalCompositeOperation = 'destination-out';
    silhouette(g, sk, U / 2, ox, oy, 0, HOLE);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    silhouette(g, sk, U / 2, ox, oy, 0, HOLE);
    tex.refresh();
    return key;
  }

  private buildWorld() {
    this.add.image(0, 0, 'pw_stage').setOrigin(0).setDisplaySize(W, H).setDepth(0);
    // スポットライトの光（ゆっくり ゆれる）
    const cols = [0xffd08a, 0xff8ad8, 0x8ad8ff];
    [W * 0.22, W * 0.5, W * 0.78].forEach((x, i) => {
      const b = this.add.image(x, -20, 'pw_beam').setOrigin(0.5, 0).setScale(2.2, 2.1).setTint(cols[i]).setAlpha(0.12).setBlendMode(Phaser.BlendModes.ADD).setDepth(1);
      this.tweens.add({ targets: b, angle: { from: -14 + i * 6, to: 14 - i * 6 }, duration: 3200 + i * 700, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
      this.beams.push(b);
    });
    this.bossTint = this.add.rectangle(W / 2, H / 2, W, H, 0xffb020, 1).setAlpha(0).setDepth(2).setBlendMode(Phaser.BlendModes.ADD);

    // プレイヤー（bitty の着ぐるみ）
    this.avatarShadow = this.add.image(NECK_X, NECK_Y + 3.5 * U, 'pw_shadow').setScale(2.6, 2).setDepth(24);
    this.ghost = this.add.image(NECK_X, NECK_Y, 'pw_glow').setDisplaySize(WALL_W, WALL_H).setDepth(26).setAlpha(0);
    this.avatarG = this.add.graphics().setDepth(25);
    this.flyer = this.add.image(NECK_X, NECK_Y, 'bb_front-hurt').setDepth(47).setVisible(false);
    this.okChip = this.add.text(NECK_X - 360, NECK_Y - 1.2 * U, '', glowStyle(64, '#FFFFFF', '#3DFF8A')).setOrigin(0.5).setDepth(46).setAlpha(0);

    // 司会の bitty くん（左下）
    this.mc = this.add.image(170, H - 4, 'bb_front-idle').setOrigin(0.5, BITTY_ANCHOR_Y).setScale(0.52).setDepth(48);
    this.tweens.add({ targets: this.mc, scaleY: { from: 0.52, to: 0.545 }, duration: 520, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    const bub = this.add.container(330, H - 300).setDepth(49).setAlpha(0);
    const bg = this.add.graphics();
    bg.fillStyle(0xffffff, 1).fillRoundedRect(-150, -52, 300, 104, 34);
    bg.fillTriangle(-110, 40, -60, 40, -150, 100);
    bg.lineStyle(5, 0x1a0b2e, 1).strokeRoundedRect(-150, -52, 300, 104, 34);
    bub.add(bg);
    this.mcText = this.add.text(0, 0, '', textStyle(40, INK, { strokeThickness: 0 })).setOrigin(0.5);
    bub.add(this.mcText);
    this.mcBubble = bub;

    this.vignette = this.add.image(W / 2, H / 2, 'pw_vignette').setDisplaySize(W, H).setTint(0xff1030).setAlpha(0).setDepth(44);

    const particle = (tex: string, cfg: Phaser.Types.GameObjects.Particles.ParticleEmitterConfig, depth = 45) =>
      this.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
    const confCfg = (tint: number[] | undefined, scale: number): Phaser.Types.GameObjects.Particles.ParticleEmitterConfig => ({
      speed: { min: 380, max: 1100 },
      angle: { min: 200, max: 340 },
      lifespan: { min: 1100, max: 1900 },
      scale: { min: scale * 0.6, max: scale },
      rotate: { min: 0, max: 360 },
      gravityY: 1100,
      tint,
    });
    const paperTint = [0xffb020, 0xffd23f, 0xff6fd0, 0x00e5ff, 0x7cff6b, 0xffffff, 0xff4f6a];
    this.conf = [
      particle('pw_conf_paper', confCfg(paperTint, 0.6)),
      particle('pw_conf_curl', confCfg(paperTint, 0.7)),
      particle('pw_conf_star', confCfg(undefined, 0.55)),
      particle('pw_conf_coin', confCfg(undefined, 0.5)),
    ];
    this.rain = particle(
      'pw_conf_paper',
      {
        x: { min: 0, max: W },
        y: -40,
        speedY: { min: 220, max: 420 },
        speedX: { min: -80, max: 80 },
        lifespan: 3600,
        rotate: { min: 0, max: 360 },
        scale: { min: 0.35, max: 0.6 },
        gravityY: 100,
        tint: paperTint,
        frequency: 25,
      },
      62,
    );
    this.sparkle = particle('pw_dot', {
      speed: { min: 120, max: 520 },
      lifespan: { min: 300, max: 700 },
      scale: { start: 1.8, end: 0 },
      blendMode: 'ADD',
      tint: [0xbfffe8, 0xffffff, 0x5cffe1],
    });
    this.puff = particle('pw_puff', {
      speed: { min: 80, max: 340 },
      lifespan: { min: 400, max: 800 },
      scale: { start: 1.2, end: 2.6 },
      alpha: { start: 0.7, end: 0 },
    });
  }

  private panel(x: number, y: number, w: number, h: number, color: number, depth = 50, alpha = 0.72) {
    const g = this.add.graphics().setDepth(depth);
    g.fillStyle(0x1a0b2e, alpha).fillRoundedRect(x, y, w, h, 28);
    g.lineStyle(4, color, 0.95).strokeRoundedRect(x, y, w, h, 28);
    g.lineStyle(10, color, 0.18).strokeRoundedRect(x - 4, y - 4, w + 8, h + 8, 32);
    return g;
  }

  private buildHud() {
    this.panel(28, 24, 380, 124, 0xf7931a);
    this.add.text(54, 50, 'スコア', textStyle(28, '#FFD08A', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(51);
    this.scoreText = this.add.text(380, 96, '0', glowStyle(78, '#FFFFFF', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(51);

    this.panel(W / 2 - 200, 24, 400, 124, 0x5cffe1);
    this.add.text(W / 2 - 172, 74, 'のこり かべ', textStyle(32, '#BFFFF0', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(51);
    this.wallText = this.add.text(W / 2 + 172, 74, '', glowStyle(76, '#FFFFFF', '#00E5C0', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(51);
    this.progG = this.add.graphics().setDepth(51);

    // 右上はシェルの「メニューにもどる」があるので少し下げる
    this.panel(W - 318, 96, 290, 110, 0xff6fd0);
    this.comboLabel = this.add.text(W - 290, 151, 'コンボ', textStyle(34, '#FFC8F0', { strokeThickness: 0 })).setOrigin(0, 0.5).setDepth(51);
    this.comboText = this.add.text(W - 52, 149, '0', glowStyle(76, '#FFFFFF', '#FF4FA3', { fontFamily: fonts.retro, fontStyle: '400', strokeThickness: 6 })).setOrigin(1, 0.5).setDepth(51);

    // つぎの ポーズ（右）
    const nc = this.add.container(W - 190, 470).setDepth(52).setAlpha(0);
    const ng = this.add.graphics();
    ng.fillStyle(0x1a0b2e, 0.8).fillRoundedRect(-160, -200, 320, 420, 36);
    ng.lineStyle(5, 0x5cffe1, 0.95).strokeRoundedRect(-160, -200, 320, 420, 36);
    ng.lineStyle(14, 0x5cffe1, 0.18).strokeRoundedRect(-166, -206, 332, 432, 42);
    nc.add(ng);
    nc.add(this.add.text(0, -162, 'このポーズ！', textStyle(34, '#BFFFF0', { strokeThickness: 0 })).setOrigin(0.5));
    this.nextIcon = this.add.image(0, -20, 'pw_glow').setScale(1);
    nc.add(this.nextIcon);
    this.nextName = this.add.text(0, 118, '', textStyle(48)).setOrigin(0.5);
    nc.add(this.nextName);
    this.nextKey = this.add.text(0, 178, '', textStyle(30, '#FFE9A0', { strokeThickness: 0 })).setOrigin(0.5);
    nc.add(this.nextKey);
    this.nextTag = this.add.text(0, -236, '', glowStyle(40, '#FFFFFF', '#FF4FA3')).setOrigin(0.5);
    nc.add(this.nextTag);
    this.nextCard = nc;

    this.hintText = this.add.text(W / 2, 980, '', glowStyle(46, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setDepth(53);
    this.bigText = this.add.text(W / 2, 520, '', glowStyle(170, '#FFFFFF', '#3FA8FF')).setOrigin(0.5).setDepth(60).setAlpha(0);
    this.bigCount = this.add.text(W / 2, H / 2, '', glowStyle(320, '#FFFFFF', '#F7931A', { fontStyle: '900', strokeThickness: 22 })).setOrigin(0.5).setDepth(65).setAlpha(0);

    const ap = this.add.container(0, 0).setDepth(90).setVisible(false);
    ap.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.78));
    ap.add(this.add.text(W / 2, H / 2 - 60, '📷 カメラの まえに\nもどってね', glowStyle(110, '#FFFFFF', '#00E5FF', { lineSpacing: 10 })).setOrigin(0.5));
    ap.add(this.add.text(W / 2, H / 2 + 150, 'もどってきたら つづきから はじまるよ（キーでも つづく）', textStyle(42, '#CFE8FF')).setOrigin(0.5));
    this.awayPanel = ap;
  }

  private buildCamera() {
    if (this.textures.exists('pw_cam')) this.textures.remove('pw_cam');
    this.camTex = this.textures.createCanvas('pw_cam', CAM_W, CAM_H);
    const px = 28;
    const py = 172;
    this.camFrameG = this.add.graphics().setDepth(77).setVisible(false);
    this.camImg = this.add.image(px, py, 'pw_cam').setOrigin(0).setDepth(77.5).setVisible(false);
    this.camLabel = this.add.text(px + 10, py + 6, '', textStyle(24, '#FFFFFF', { strokeThickness: 6, align: 'left' })).setOrigin(0).setDepth(78).setVisible(false);
    // カメラが無いとき：キーボードの説明
    const kp = this.add.container(px, py).setDepth(77).setVisible(false);
    const g = this.add.graphics();
    g.fillStyle(0x1a0b2e, 0.78).fillRoundedRect(0, 0, 380, 250, 22);
    g.lineStyle(3, 0xffffff, 0.6).strokeRoundedRect(0, 0, 380, 250, 22);
    kp.add(g);
    kp.add(this.add.text(190, 34, 'キーボードで ポーズ', textStyle(28, '#FFE9A0', { strokeThickness: 0 })).setOrigin(0.5));
    kp.add(
      this.add
        .text(30, 70, '↑  ばんざい\n←→ かたて あげ\n↓  しゃがむ\nスペース  Tの じ', textStyle(28, '#FFFFFF', { strokeThickness: 0, align: 'left', lineSpacing: 8 }))
        .setOrigin(0, 0),
    );
    this.kbPanel = kp;
  }

  // ================= 毎フレーム =================

  update(_t: number, deltaMs: number) {
    if (this.disposed || this.hooks.isPaused()) return;
    const dt = Math.min(deltaMs, 100) / 1000;
    const now = performance.now();
    const camLive = this.cameraState === 'on' || now - this.lastFrameAt < 800;
    this.camLive = camLive;
    if (this.lastFrameAt && now - this.lastFrameAt > 400) stepTrack(this.track, null, dt);

    const q = this.texQueue.shift();
    if (q) q();

    const keys = this.kbQueue;
    this.kbQueue = [];

    if (this.state === 'howto') this.updateHowto(dt, keys);
    else if (this.state === 'play') this.updatePlay(dt, keys, camLive, now);

    this.updateAvatar(dt);
    this.updateHud(dt, camLive);
    this.drawCamera(camLive);
  }

  /** いまの体（キーボードで えらんだポーズ ＞ カメラ ＞ 立っている） */
  private bodyNow(): { body: BodyState; legsKnown: boolean; source: 'kb' | 'cam' | 'none' } {
    if (this.kbPose) return { body: bodyOfPose(POSE[this.kbPose]), legsKnown: true, source: 'kb' };
    if (this.track.present) return { body: this.track.body, legsKnown: this.track.legsKnown, source: 'cam' };
    return { body: NEUTRAL, legsKnown: true, source: 'none' };
  }

  private updateHowto(dt: number, keys: InputAction[]) {
    this.howtoT += dt * 1000;
    for (const k of keys) {
      if (k === 'ok' || k === 'up') this.howtoReadyMs = C.HOWTO_READY_MS;
    }
    const b = this.bodyNow();
    const m = b.source === 'cam' ? matchPose(b.body, POSE.banzai, b.legsKnown, TOL) : null;
    if (m?.ok) this.howtoReadyMs += dt * 1000;
    else if (this.howtoReadyMs < C.HOWTO_READY_MS) this.howtoReadyMs = Math.max(0, this.howtoReadyMs - dt * 600);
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
      this.animateHowto(dt);
    }
    const go = (this.howtoReadyMs >= C.HOWTO_READY_MS && this.howtoT >= C.HOWTO_MIN_MS) || this.howtoT >= C.HOWTO_MAX_MS;
    if (go) this.startPlay();
  }

  private updatePlay(dt: number, keys: InputAction[], camLive: boolean, now: number) {
    const kbRecent = now - this.kbLast < C.KB_RECENT_MS;
    if (!this.away) {
      if (camLive && this.seenPerson && !this.track.present && this.track.lostT * 1000 > C.AWAY_MS && !kbRecent && this.countdownMs <= 0 && !this.finishing) {
        this.away = true;
        this.awayPanel.setVisible(true);
        this.synth?.whoosh();
      }
    } else {
      const back = (this.track.present && this.track.seenT * 1000 > C.AWAY_BACK_MS) || keys.length > 0 || !camLive;
      if (back) {
        this.away = false;
        this.awayPanel.setVisible(false);
        this.startCountdown();
      }
      return;
    }

    // キーボード：ポーズを えらぶ（カウントダウン中も えらべる）
    for (const k of keys) {
      const id = KEY_POSE[k];
      if (id) {
        if (this.kbPose !== id) this.synth?.pose();
        this.kbPose = id;
      }
    }

    if (this.countdownMs > 0) {
      this.tickCountdown(dt);
      return;
    }
    if (this.hitstop > 0) {
      this.hitstop -= dt * 1000;
      return;
    }
    this.playMs += dt * 1000;
    if (this.stunMs > 0) this.stunMs -= dt * 1000;

    // いまの ポーズが 合っているか（手前の かべと くらべる）
    const tgt = this.target;
    const b = this.bodyNow();
    this.curMatch = tgt && this.stunMs <= 0 ? matchPose(b.body, tgt.def, b.legsKnown, TOL) : null;
    if (this.curMatch) this.matchHist.push({ t: this.playMs, ok: this.curMatch.ok, perfect: this.curMatch.perfect, acc: this.curMatch.score });
    while (this.matchHist.length && this.matchHist[0].t < this.playMs - C.JUDGE_WINDOW_MS) this.matchHist.shift();

    // かべを出す
    while (this.nextPlan < this.plans.length && this.playMs >= this.plans[this.nextPlan].spawnMs) this.spawnWall(this.plans[this.nextPlan++]);

    // かべを動かす
    for (const w of this.walls) this.stepWall(w, dt);
    this.walls = this.walls.filter((w) => {
      if (w.state !== 'gone') return true;
      w.img.destroy();
      w.shadow.destroy();
      return false;
    });

    // おしまい
    if (!this.finishing && this.nextPlan >= this.plans.length && this.walls.every((w) => w.state !== 'come')) {
      this.finishing = true;
      this.time.delayedCall(1100, () => void this.finish());
    }
  }

  // ---------------- かべ ----------------

  private spawnWall(plan: WallPlan) {
    const def = POSE[plan.pose];
    const boss = !!plan.boss;
    const key = this.holeTex(def, boss);
    const img = this.add.image(VP_X, VP_Y, key).setAlpha(0);
    const shadow = this.add.image(VP_X, VP_Y, 'pw_shadow').setAlpha(0);
    const w: Wall = {
      plan,
      def,
      sk: skeletonOf(bodyOfPose(def)),
      img,
      shadow,
      t0: plan.spawnMs,
      arrive: plan.spawnMs + plan.approachMs,
      z: C.Z_FAR,
      state: 'come',
      beeps: 0,
      doneAt: 0,
    };
    this.walls.push(w);
    this.placeWall(w);
    this.synth?.spawn();
    this.synth?.rumble(plan.approachMs / 1000, boss);
    if (plan.banner) {
      this.banner(plan.banner.title, plan.banner.sub, boss ? 0xffb020 : 0xff2050);
      this.synth?.banner();
    }
    if (boss) {
      this.synth?.drumroll(plan.approachMs / 1000 - 0.3);
      this.tweens.add({ targets: this.bossTint, alpha: 0.12, duration: 600 });
      this.say('きんの かべ！', 'front-surprised', 1800);
    }
  }

  /** z（きょり）→ 画面の いち・大きさ */
  private placeWall(w: Wall) {
    const s = 1 / w.z;
    const x = VP_X + (NECK_X - VP_X) * s;
    const bottom = VP_Y + (NECK_Y + WALL_H / 2 - VP_Y) * s;
    w.img.setScale(s).setPosition(x, bottom - (WALL_H / 2) * s);
    w.shadow.setPosition(x, bottom + 6 * s).setScale(9 * s, 2.4 * s);
    // 遠いほど うす暗く
    const lum = Math.round(clamp(150 + 105 * ((C.Z_FAR - w.z) / (C.Z_FAR - 1)), 150, 255));
    if (w.state === 'come') w.img.setTint(Phaser.Display.Color.GetColor(lum, lum, lum));
    // 奥（z>1）は プレイヤーの うしろ、くぐったあとは 手前
    w.img.setDepth(w.z > 1 ? 10 + s : 40);
    w.shadow.setDepth(w.z > 1 ? 9.5 + s : 23);
  }

  private stepWall(w: Wall, dt: number) {
    const speed = (C.Z_FAR - 1) / w.plan.approachMs; // z / ms
    if (w.state === 'come') {
      const p = clamp((this.playMs - w.t0) / w.plan.approachMs, 0, 1);
      w.z = C.Z_FAR - (C.Z_FAR - 1) * p;
      w.img.setAlpha(clamp((C.Z_FAR - w.z) / 0.5, 0, 1));
      w.shadow.setAlpha(w.img.alpha * 0.8);
      // とどく直前の ピッ ピッ
      const left = w.arrive - this.playMs;
      const beepAt = [900, 600, 300];
      if (w.beeps < beepAt.length && left <= beepAt[w.beeps]) {
        this.synth?.beep(w.beeps);
        w.beeps++;
      }
      if (p >= 1) this.judge(w);
    } else if (w.state === 'pass') {
      w.z -= speed * dt * 1000 * 1.2;
      w.img.setAlpha(clamp((w.z - C.Z_GONE) / (1 - C.Z_GONE), 0, 1) * 0.9);
      w.shadow.setAlpha(0);
      if (w.z <= C.Z_GONE) w.state = 'gone';
    } else if (w.state === 'fail') {
      if (this.playMs - w.doneAt > 900) {
        w.img.setAlpha(w.img.alpha - dt * 3);
        w.shadow.setAlpha(0);
        if (w.img.alpha <= 0.02) w.state = 'gone';
      }
      return; // ぼよーんの tween が 大きさを動かす
    }
    this.placeWall(w);
  }

  private judge(w: Wall) {
    const ok = this.stunMs <= 0 && this.matchHist.some((h) => h.ok);
    const perfect = ok && this.matchHist.some((h) => h.perfect);
    const acc = ok ? Math.max(...this.matchHist.filter((h) => h.ok).map((h) => h.acc)) : 0;
    this.judged++;
    w.doneAt = this.playMs;
    w.z = 1;
    if (ok) this.onPass(w, perfect, acc);
    else this.onFail(w);
    this.matchHist = [];
    this.kbPose = null; // キーボード：つぎの かべは また えらびなおす
  }

  private onPass(w: Wall, perfect: boolean, acc: number) {
    w.state = 'pass';
    w.img.clearTint();
    const boss = !!w.plan.boss;
    const pts = wallScore(perfect, this.combo, boss, acc);
    this.combo++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.passes++;
    if (perfect) this.perfects++;
    this.score += pts;
    this.hitstop = perfect ? 110 : 70;
    this.synth?.pass(perfect, this.combo);
    this.synth?.cheer(perfect || boss);
    this.ctx.audio.sfx(perfect ? 'coin' : 'score');
    // 紙吹雪（Blender の紙・星・₿コイン）
    const n = perfect ? 16 : 9;
    const cx = NECK_X;
    const cy = NECK_Y + 0.6 * U;
    this.conf.forEach((e, i) => e.explode(i < 2 ? n : Math.ceil(n / 3) * (boss ? 3 : 1), cx + (i % 2 ? 1 : -1) * 120, cy));
    this.sparkle.explode(perfect ? 40 : 20, cx, cy);
    if (perfect || boss) this.cameras.main.flash(150, 255, 250, 220);
    this.cameras.main.shake(120, 0.003);
    if (boss) {
      this.rain.start();
      this.time.delayedCall(2200, () => this.rain.active && this.rain.stop());
    }
    this.bigMessage(perfect ? 'パーフェクト！' : 'すりぬけ！', perfect ? '#FFFFFF' : '#E8FFF6', perfect ? '#FF4FA3' : '#00C8A0', 420);
    this.popup(NECK_X + 360, NECK_Y + 40, `+${pts}`, '#FFE14D', boss ? 120 : 92);
    if (this.combo >= 3) this.popup(NECK_X - 380, NECK_Y + 60, `${this.combo} コンボ！`, '#FFC8F0', 64, '#FF4FA3');
    this.tweens.add({ targets: this.scoreText, scale: { from: 1.35, to: 1 }, duration: 260, ease: 'Back.Out' });
    this.tweens.add({ targets: this.comboText, scale: { from: 1.6, to: 1 }, duration: 300, ease: 'Back.Out' });
    const lines = perfect ? ['ぴったり！', 'すごーい！', 'かんぺき！'] : ['いいね！', 'ナイス！', 'とおれた！'];
    this.say(lines[Math.floor(Math.random() * lines.length)], 'front-happy', 1100);
    if (boss) this.tweens.add({ targets: this.bossTint, alpha: 0, duration: 800 });
  }

  private onFail(w: Wall) {
    w.state = 'fail';
    w.img.clearTint();
    this.fails++;
    this.combo = 0;
    this.stunMs = C.FAIL_STUN_MS;
    this.synth?.boing();
    this.synth?.aww();
    this.ctx.audio.sfx('hit');
    this.cameras.main.shake(260, 0.008);
    this.vignette.setAlpha(0.55);
    this.tweens.add({ targets: this.vignette, alpha: 0, duration: 700 });
    // かべが ぷるん（ゼリーのように）
    this.tweens.add({ targets: w.img, scaleY: { from: 0.94, to: 1.04 }, scaleX: { from: 1.05, to: 0.98 }, duration: 110, yoyo: true, repeat: 2, ease: 'Sine.InOut' });
    this.bigMessage('ぼよーん！', '#FFE0E6', '#FF3B5C', 700);
    this.puff.explode(18, NECK_X, NECK_Y + 1.2 * U);
    // bitty くんが 手前に とばされる（痛くない、コミカル）→ 上から もどってくる
    const fy = NECK_Y + 3.45 * U;
    const f = this.flyer;
    this.tweens.killTweensOf(f);
    f.setTexture('bb_front-hurt').setOrigin(0.5, BITTY_ANCHOR_Y).setPosition(NECK_X, fy).setScale(1.25).setAngle(0).setAlpha(1).setVisible(true).setDepth(47);
    // つぎの かべが すぐ来るとき（2れんぞく等）は、上から もどってくる おまけの動きは はぶいて すぐ体を見せる
    const next = this.walls.find((x) => x !== w && x.state === 'come');
    const soon = !!next && next.arrive - this.playMs < 2400;
    this.avatarHideMs = soon ? 640 : 1300;
    const fly = [
      { scaleX: 1.6, scaleY: 0.85, duration: 110, ease: 'Quad.Out' },
      { scaleX: 2.6, scaleY: 2.6, y: fy - 760, angle: -540, duration: 520, ease: 'Quad.In' },
    ];
    if (soon) {
      this.tweens.chain({ targets: f, tweens: [...fly, { alpha: 0, duration: 1, onComplete: () => f.setVisible(false) }] });
    } else
    this.tweens.chain({
      targets: f,
      tweens: [
        ...fly,
        {
          scaleX: 1.25,
          scaleY: 1.25,
          angle: 0,
          y: -200,
          duration: 1,
          onComplete: () => f.setTexture('bb_front-surprised'),
        },
        { y: fy, duration: 380, ease: 'Bounce.Out' },
        { scaleY: 1.1, scaleX: 1.35, duration: 70, yoyo: true },
        { alpha: 0, duration: 120, onComplete: () => f.setVisible(false) },
      ],
    });
    const lines = ['おしい！', 'ドンマイ！', 'つぎ がんばろ！'];
    this.say(lines[Math.floor(Math.random() * lines.length)], 'front-hurt', 1200);
  }

  // ---------------- プレイヤーの体 ----------------

  private updateAvatar(dt: number) {
    const b = this.bodyNow();
    let target: BodyState = b.body;
    if (this.state === 'howto') target = b.source === 'none' ? this.howtoDemo() : b.body;
    const k = 1 - Math.exp(-dt / (b.source === 'kb' ? 0.05 : 0.04));
    const d = this.disp;
    d.arms.lu = lerpAng(d.arms.lu, target.arms.lu, k);
    d.arms.lf = lerpAng(d.arms.lf, target.arms.lf, k);
    d.arms.ru = lerpAng(d.arms.ru, target.arms.ru, k);
    d.arms.rf = lerpAng(d.arms.rf, target.arms.rf, k);
    d.crouch += (target.crouch - d.crouch) * k;
    d.legs = { ...target.legs };
    const g = this.avatarG;
    g.clear();
    if (this.avatarHideMs > 0) this.avatarHideMs -= dt * 1000;
    const hidden = this.avatarHideMs > 0 || this.state !== 'play';
    this.avatarShadow.setVisible(!hidden);
    if (hidden) return;
    const sk = skeletonOf(d);
    const bob = this.state === 'play' && b.source !== 'cam' ? Math.sin(performance.now() / 260) * 4 : 0;
    drawAvatar(g, sk, U, NECK_X, NECK_Y + bob, this.curMatch?.limbs ?? null);
  }

  /** あそびかたで 人がいないときは、ポーズを じゅんばんに 見せる */
  private howtoDemo(): BodyState {
    const ids = ['banzai', 'tee', 'handL', 'crouch', 'guts', 'legR'];
    const i = Math.floor(this.howtoT / 1400) % ids.length;
    return bodyOfPose(POSE[ids[i]]);
  }

  // ---------------- あそびかた・はじまり・おわり ----------------

  private card(c: Phaser.GameObjects.Container, x: number, color: number) {
    const g = this.add.graphics();
    g.fillStyle(0x1a0b2e, 0.82).fillRoundedRect(x - 270, 240, 540, 560, 40);
    g.lineStyle(5, color, 0.95).strokeRoundedRect(x - 270, 240, 540, 560, 40);
    g.lineStyle(14, color, 0.2).strokeRoundedRect(x - 276, 234, 552, 572, 46);
    c.add(g);
  }

  private showHowto() {
    const c = this.add.container(0, 0).setDepth(70);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.86));
    c.add(this.add.text(W / 2, 92, 'ポーズで くぐれ！', glowStyle(104, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5));
    c.add(this.add.text(W / 2, 182, 'インフレの かべ', glowStyle(52, '#FFFFFF', '#FF4FA3')).setOrigin(0.5));
    const xs = [W / 2 - 590, W / 2, W / 2 + 590];
    this.card(c, xs[0], 0xff4fa3);
    this.card(c, xs[1], 0x5cffe1);
    this.card(c, xs[2], 0xffe14d);
    c.add(this.add.text(xs[0], 290, '① かべが くる！', textStyle(40, '#FFC8F0')).setOrigin(0.5));
    c.add(this.add.text(xs[1], 290, '② おなじ ポーズ！', textStyle(40, '#BFFFF0')).setOrigin(0.5));
    c.add(this.add.text(xs[2], 290, '③ すりぬけたら OK', textStyle(40, '#FFE9A0')).setOrigin(0.5));
    c.add(this.add.text(xs[0], 720, 'ひとの かたちの\nあなが あいてるよ', textStyle(44)).setOrigin(0.5));
    c.add(this.add.text(xs[1], 720, 'からだで あなと\nおなじ かたちに！', textStyle(44)).setOrigin(0.5));
    c.add(this.add.text(xs[2], 720, 'ちがうと…\nぼよーん！', textStyle(44)).setOrigin(0.5));
    // ① 小さな かべ（ばんざいの穴）
    const wall = this.add.image(xs[0], 485, this.holeTex(POSE.banzai, false)).setScale(0.27);
    c.add(wall);
    this.tweens.add({ targets: wall, scale: { from: 0.2, to: 0.3 }, duration: 1300, repeat: -1, ease: 'Quad.In' });
    // ③ ぼよーんの bitty
    const bt = this.add.image(xs[2] + 20, 610, 'bb_front-hurt').setScale(0.55).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(bt);
    this.tweens.add({ targets: bt, y: 560, angle: { from: -10, to: 10 }, duration: 420, yoyo: true, repeat: -1, ease: 'Sine.InOut' });
    const ok = this.add.image(xs[2] - 150, 430, 'bb_front-happy').setScale(0.32).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(ok);
    c.add(this.add.text(xs[2] - 150, 470, 'OK!', glowStyle(40, '#FFFFFF', '#3DFF8A')).setOrigin(0.5));
    // ② 動く 着ぐるみ（毎フレーム 描く）
    const g = this.add.graphics();
    c.add(g);
    // キーボード
    c.add(this.add.text(W / 2, 850, 'キーボード：  ↑ ばんざい   ← → かたて   ↓ しゃがむ   スペース Tの じ', textStyle(34, '#D8D0FF', { strokeThickness: 0 })).setOrigin(0.5));
    c.add(this.add.text(W / 2, 910, 'だんだん はやく なるよ！ さいごは きんの かべ', textStyle(40)).setOrigin(0.5));
    const sp = this.add.graphics();
    sp.fillStyle(0x0d2a18, 0.92).fillRoundedRect(W / 2 - 500, 962, 860, 96, 48);
    sp.lineStyle(5, 0x3ddc84, 1).strokeRoundedRect(W / 2 - 500, 962, 860, 96, 48);
    c.add(sp);
    const ring = this.add.graphics().setPosition(W / 2 - 440, 1010);
    c.add(ring);
    c.add(this.add.text(W / 2 - 375, 1010, 'ばんざい（スペース）で スタート！', glowStyle(44, '#B8FFC8', '#3DDC84')).setOrigin(0, 0.5));
    this.howtoFig = { g, ring, t: 0 };
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 220 });
    this.howto = c;
    this.synth?.whoosh();
  }

  /** あそびかた ② の 着ぐるみ：自分（カメラ）が映っていれば自分、いなければ ポーズを順に見せる */
  private animateHowto(dt: number) {
    const f = this.howtoFig;
    if (!f) return;
    f.t += dt;
    f.g.clear();
    const b = this.bodyNow();
    const body = b.source === 'none' ? this.howtoDemo() : b.body;
    const m = matchPose(body, POSE.banzai, b.legsKnown, TOL);
    drawAvatar(f.g, skeletonOf(body), 48, W / 2, 440, b.source === 'cam' ? m.limbs : null);
  }

  private startPlay() {
    if (this.state !== 'howto') return;
    const c = this.howto;
    this.howto = null;
    this.howtoFig = null;
    if (c) this.tweens.add({ targets: c, alpha: 0, duration: 200, onComplete: () => c.destroy() });
    // 残っている テクスチャを ここで作る
    while (this.texQueue.length) this.texQueue.shift()!();
    this.state = 'play';
    this.plans = planWalls(this.r, !this.camLive);
    this.totalMs = planLength(this.plans);
    const bossPlan = this.plans.find((p) => p.boss);
    // 金のかべ（さいごに出る）は スタートの瞬間に作ると 1フレーム かくつくので、あとの フレームで作る
    if (bossPlan) this.texQueue.push(() => this.holeTex(POSE[bossPlan.pose], true, true));
    this.playMs = 0;
    this.nextPlan = 0;
    this.kbPose = null;
    this.ctx.audio.sfx('go');
    this.bigMessage('スタート！', '#FFFFFF', '#F7931A', 600);
    this.say('いくよー！', 'front-armsup', 1300);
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
    if (this.state === 'end' || this.disposed) return;
    this.state = 'end';
    this.synth?.gong();
    this.nextCard.setAlpha(0);
    this.okChip.setAlpha(0);
    this.ghost.setAlpha(0);
    this.tweens.add({ targets: [this.mc, this.mcBubble], alpha: 0, duration: 400 });
    this.bigMessage('おしまい！', '#FFFFFF', '#F7931A', 900);
    await this.wait(1300);
    if (this.disposed) return;
    await this.showEnd();
  }

  private wait(ms: number) {
    return new Promise<void>((r) => this.time.delayedCall(ms, () => r()));
  }

  private async showEnd() {
    const total = this.score;
    const c = this.add.container(0, 0).setDepth(80);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0a0618, 0.74));
    const pg = this.add.graphics();
    pg.fillStyle(0x1a0b2e, 0.9).fillRoundedRect(W / 2 - 580, 150, 1160, 800, 48);
    pg.lineStyle(6, 0xf7931a, 0.95).strokeRoundedRect(W / 2 - 580, 150, 1160, 800, 48);
    pg.lineStyle(20, 0xf7931a, 0.18).strokeRoundedRect(W / 2 - 590, 140, 1180, 820, 56);
    c.add(pg);
    const title = this.add.text(W / 2, 240, 'けっか', glowStyle(96, '#FFFFFF', '#00E5FF')).setOrigin(0.5).setScale(0.3);
    c.add(title);
    this.tweens.add({ targets: title, scale: 1, duration: 300, ease: 'Back.Out' });
    const scoreT = this.add.text(W / 2, 410, '0', glowStyle(170, '#FFD08A', '#F7931A', { fontFamily: fonts.retro, fontStyle: '400' })).setOrigin(0.5);
    c.add(scoreT);
    c.add(this.add.text(W / 2, 510, 'てん', textStyle(40, '#FFD08A', { strokeThickness: 0 })).setOrigin(0.5));
    const all = this.judged;
    const lines = [`🧱 すりぬけ ${this.passes} / ${all}まい`, `✨ パーフェクト ${this.perfects}  🔥 さいだい ${this.maxCombo}コンボ`];
    const statsT = this.add.text(W / 2, 622, lines.join('\n'), textStyle(46, '#E8E0FF', { lineSpacing: 10 })).setOrigin(0.5).setAlpha(0);
    c.add(statsT);
    const rank = [...C.RANKS].reverse().find((r) => total >= r.min) ?? C.RANKS[0];
    const rankT = this.add.text(W / 2, 772, rank.title, glowStyle(80, rank.color, rank.color)).setOrigin(0.5).setAlpha(0);
    c.add(rankT);
    // 「もう1回」と思える一言：ランキングの位置か、つぎの称号まで あと何点か
    const nextRank = C.RANKS.find((r) => r.min > total);
    const hookT = this.add.text(W / 2, 878, nextRank ? `あと ${nextRank.min - total}てんで「${nextRank.title}」！` : 'さいこうの しょうごう！ すごい！', textStyle(44, '#FFF4D6')).setOrigin(0.5).setAlpha(0);
    c.add(hookT);
    void Promise.race([this.ctx.ranking.top(10), new Promise<null>((r) => setTimeout(() => r(null), 1500))])
      .then((top) => {
        if (!top || this.disposed || !hookT.active) return;
        const pos = top.filter((e) => e.score > total).length + 1;
        if (pos <= 10 && total > 0) hookT.setText(pos === 1 ? 'きょうの 1い！ すごい！' : `きょうの ランキング ${pos}い！`).setColor('#FFE14D');
        else if (top.length >= 10) hookT.setText(`あと ${top[9].score - total + 1}てんで ランキング いり！`);
      })
      .catch(() => {});
    const b = this.add.image(W - 250, H - 110, this.passes >= all / 2 ? 'bb_front-happy' : 'bb_front-armsup').setScale(0.85).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(b);
    this.tweens.add({ targets: b, y: H - 160, yoyo: true, repeat: -1, duration: 380, ease: 'Sine.InOut' });
    const b2 = this.add.image(250, H - 110, 'bb_front-jump').setScale(0.7).setOrigin(0.5, BITTY_ANCHOR_Y);
    c.add(b2);
    this.tweens.add({ targets: b2, y: H - 150, yoyo: true, repeat: -1, duration: 430, delay: 200, ease: 'Sine.InOut' });

    const counter = { v: 0 };
    let lastShown = -1;
    this.tweens.add({
      targets: counter,
      v: total,
      duration: Math.min(1600, 300 + total * 0.4),
      ease: 'Cubic.Out',
      onUpdate: () => {
        const v = Math.round(counter.v);
        if (v !== lastShown) {
          lastShown = v;
          scoreT.setText(String(v));
          this.synth?.count(Math.floor(v / 37));
        }
      },
      onComplete: () => {
        if (this.disposed) return;
        scoreT.setText(String(total));
        this.synth?.fanfare();
        this.synth?.cheer(true);
        this.ctx.audio.sfx('score');
        this.tweens.add({ targets: scoreT, scale: { from: 1.3, to: 1 }, duration: 300, ease: 'Back.Out' });
        this.tweens.add({ targets: statsT, alpha: 1, duration: 250 });
        rankT.setScale(2);
        this.tweens.add({ targets: rankT, alpha: 1, scale: 1, duration: 350, ease: 'Back.Out' });
        this.tweens.add({ targets: hookT, alpha: 1, delay: 450, duration: 300 });
        this.rain.start();
        this.time.delayedCall(2200, () => this.rain.active && this.rain.stop());
      },
    });

    await this.wait(C.END_SHOW_MS);
    if (this.disposed) return;
    try {
      await this.ctx.ranking.submit(total, { passes: this.passes, walls: all, perfects: this.perfects, maxCombo: this.maxCombo });
    } catch (e) {
      console.error('[pose-wall] ranking', e);
    }
    if (this.disposed) return;
    this.ctx.exit({ score: total });
  }

  // ---------------- 表示 ----------------

  private say(text: string, frame: BittyFrame, ms: number) {
    this.mcText.setText(text);
    this.tweens.killTweensOf(this.mcBubble);
    this.mcBubble.setAlpha(1).setScale(0.6);
    this.tweens.add({ targets: this.mcBubble, scale: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: this.mcBubble, alpha: 0, delay: ms, duration: 250 });
    this.setMc(frame);
    this.mcHoldMs = ms;
  }

  private setMc(f: BittyFrame) {
    if (this.mcFrame === f) return;
    this.mcFrame = f;
    this.mc.setTexture(`bb_${f}`);
  }

  private bigMessage(text: string, color: string, glow: string, hold = 500) {
    this.tweens.killTweensOf(this.bigText);
    this.bigText.setAlpha(0);
    // 光る大きな文字は 作りなおすと 1回 9ms ほど かかる（かくつきの元）。文字ごとに1回だけ作って使いまわす
    this.bigText = this.bigFor(text, color, glow);
    this.bigText.setAlpha(1).setScale(1.5);
    this.tweens.add({ targets: this.bigText, scale: 1, duration: 220, ease: 'Back.Out' });
    this.tweens.add({ targets: this.bigText, alpha: 0, delay: hold, duration: 260 });
  }

  private bigCache = new Map<string, Txt>();
  private bigFor(text: string, color: string, glow: string): Txt {
    const key = `${text}|${color}|${glow}`;
    let t = this.bigCache.get(key);
    if (!t) {
      t = this.add.text(W / 2, 520, text, glowStyle(170, color, glow)).setOrigin(0.5).setDepth(60).setAlpha(0);
      this.bigCache.set(key, t);
    }
    return t;
  }

  private bannerCache = new Map<string, Phaser.GameObjects.Container>();
  private bannerFor(text: string, sub: string, color: number) {
    const key = `${text}|${sub}|${color}`;
    let c = this.bannerCache.get(key);
    if (!c) {
      c = this.add.container(W / 2, 300).setDepth(61).setVisible(false);
      const g = this.add.graphics();
      g.fillStyle(color, 0.88).fillRect(-W / 2, -100, W, 200);
      g.fillStyle(0xffffff, 0.9).fillRect(-W / 2, -100, W, 8).fillRect(-W / 2, 92, W, 8);
      c.add(g);
      c.add(this.add.text(0, -22, text, glowStyle(108, '#FFFFFF', '#FF9A1A')).setOrigin(0.5));
      c.add(this.add.text(0, 60, sub, textStyle(42, '#FFE9A0')).setOrigin(0.5));
      this.bannerCache.set(key, c);
    }
    return c;
  }

  /** あそびかたの間に 先に作っておく（1フレーム1つ。プレイ中に かくつかない） */
  private queueWarm() {
    const big: [string, string, string][] = [
      ['スタート！', '#FFFFFF', '#F7931A'],
      ['パーフェクト！', '#FFFFFF', '#FF4FA3'],
      ['すりぬけ！', '#E8FFF6', '#00C8A0'],
      ['ぼよーん！', '#FFE0E6', '#FF3B5C'],
      ['おしまい！', '#FFFFFF', '#F7931A'],
    ];
    for (const [t, c, g] of big) this.texQueue.push(() => this.bigFor(t, c, g));
    // かべの ならびの バナー（rules.ts の banner と同じ文字・色）
    for (const p of planWalls(rng(1), false).concat(planWalls(rng(1), true))) {
      const b = p.banner;
      if (b) this.texQueue.push(() => this.bannerFor(b.title, b.sub, p.boss ? 0xffb020 : 0xff2050));
    }
  }

  private banner(text: string, sub: string, color: number) {
    const c = this.bannerFor(text, sub, color);
    this.tweens.killTweensOf(c);
    c.setVisible(true).setAlpha(1).setScale(1, 0);
    this.tweens.add({ targets: c, scaleY: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: c, alpha: 0, delay: 1500, duration: 300, onComplete: () => c.setVisible(false) });
  }

  private popup(x: number, y: number, text: string, color: string, size: number, glow = '#FF7A20') {
    const t = this.add.text(x, y, text, glowStyle(size, color, glow)).setOrigin(0.5).setDepth(55).setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 110, alpha: 0, delay: 650, duration: 500, onComplete: () => t.destroy() });
  }

  private updateHud(dt: number, camLive: boolean) {
    const play = this.state === 'play';
    if (this.shownScore !== this.score) {
      this.shownScore += Math.ceil((this.score - this.shownScore) * Math.min(1, dt * 10));
      if (Math.abs(this.score - this.shownScore) < 1) this.shownScore = this.score;
      this.scoreText.setText(String(this.shownScore));
    }
    this.comboText.setText(String(this.combo));
    this.comboText.setColor(this.combo >= 5 ? '#FFE14D' : '#FFFFFF');
    void this.comboLabel;
    const left = play ? this.plans.length - this.judged : 0;
    this.wallText.setText(play ? String(left) : '');
    const pg = this.progG;
    pg.clear();
    const k = play ? clamp(this.playMs / this.totalMs, 0, 1) : 0;
    pg.fillStyle(0x000000, 0.4).fillRoundedRect(W / 2 - 170, 124, 340, 12, 6);
    // はばが 角の丸み（12px）より小さいと Phaser の角丸の計算が こわれて 1フレーム 10ms 以上かかる（スタート直後のかくつきの元だった）
    const bw = 340 * k;
    if (bw >= 1) pg.fillStyle(0x5cffe1, 1).fillRoundedRect(W / 2 - 170, 124, bw, 12, Math.min(6, bw / 2));

    // つぎの ポーズ カード・ガイド
    const tgt = play ? this.target : null;
    if (tgt && tgt.def.id !== this.nextId) {
      this.nextId = tgt.def.id;
      this.nextIcon.setTexture(`pw_icon_${tgt.def.id}`).setScale(1.05);
      this.nextName.setText(tgt.def.name);
      this.nextKey.setText(tgt.def.key ? `キー：${KEY_LABEL[tgt.def.key]}` : '');
      this.nextTag.setText(tgt.plan.boss ? 'きんの かべ ×3' : tgt.plan.tag === 'double' ? '2れんぞく！' : tgt.plan.tag === 'mirror' ? 'はんたい！' : '');
      this.tweens.add({ targets: this.nextCard, scale: { from: 1.12, to: 1 }, duration: 220, ease: 'Back.Out' });
      this.ghost.setTexture(`pw_ghost_${tgt.def.id}`).setDisplaySize(WALL_W, WALL_H);
    }
    const showCard = !!tgt && this.stunMs <= 0;
    this.nextCard.setAlpha(this.nextCard.alpha + ((showCard ? 1 : 0) - this.nextCard.alpha) * Math.min(1, dt * 10));
    // ガイド：かべが 近づくほど はっきり
    const near = tgt ? clamp(1 - (tgt.z - 1) / (C.Z_FAR - 1), 0, 1) : 0;
    const gA = tgt && this.stunMs <= 0 ? 0.35 + near * 0.55 : 0;
    this.ghost.setAlpha(this.ghost.alpha + (gA - this.ghost.alpha) * Math.min(1, dt * 8));
    // 合っている！
    const m = this.curMatch;
    const chip = play && m?.ok ? (m.perfect ? 'ぴったり！' : 'OK！') : '';
    if (chip !== this.okChip.text) this.okChip.setText(chip);
    this.okChip.setY(NECK_Y + this.disp.crouch * 1.15 * U - 1.2 * U);
    this.okChip.setAlpha(this.okChip.alpha + ((chip ? 1 : 0) - this.okChip.alpha) * Math.min(1, dt * 14));
    // 司会：かべが近いと びっくり
    this.mcHoldMs -= dt * 1000;
    if (this.mcHoldMs <= 0) this.setMc(tgt && tgt.z < 1.8 ? 'front-surprised' : 'front-idle');

    let hint = '';
    if (play && !this.away && this.countdownMs <= 0) {
      if (camLive && !this.track.present && performance.now() - this.kbLast > 3000) hint = '📷 カメラの まえに たってね';
    }
    this.hintText.setText(hint);
    this.kbPanel.setVisible(!camLive && this.state === 'play');
  }

  /** カメラの小さなプレビュー（鏡像）と骨組み */
  private drawCamera(camLive: boolean) {
    const on = camLive && this.state !== 'end';
    this.camImg.setVisible(on);
    this.camFrameG.setVisible(on);
    this.camLabel.setVisible(on);
    if (!on || !this.camTex) return;
    const present = this.track.present;
    const ok = !!this.curMatch?.ok;
    const fg = this.camFrameG;
    fg.clear();
    const px = 28;
    const py = this.state === 'howto' ? H - 28 - CAM_H : 172;
    this.camImg.setPosition(px, py);
    this.camLabel.setPosition(px + 10, py + 6);
    fg.fillStyle(0x000000, 0.45).fillRoundedRect(px - 5, py + 1, CAM_W + 10, CAM_H + 10, 12);
    fg.fillStyle(!present ? 0x6b7398 : ok ? 0x3dff8a : 0x5cffe1, 1).fillRoundedRect(px - 5, py - 5, CAM_W + 10, CAM_H + 10, 12);
    this.camLabel.setText(!present ? 'カメラの まえに たってね' : ok ? 'ポーズ OK！' : 'カメラ OK！');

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
    const lm = this.camFrame?.person?.landmarks;
    if (lm && present) {
      const P = (i: number) => [lm[i].x * CAM_W, lm[i].y * CAM_H] as const;
      const bones = [
        [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
      ];
      c.lineCap = 'round';
      const col = ok ? '#7CFFB0' : '#FFD08A';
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
