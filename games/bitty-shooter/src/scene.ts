// ビッティシューター本体。
// 流れ：あそびかた（3秒）→ おみせ（ライトニングれんしゃ）→ ウェーブ1 → ウェーブ2 → おみせ → ボス
//       → クリア／ゲームオーバー（コンティニュー？10秒）／じかんぎれ → ランキング送信 → ctx.exit()
// 時間はすべて update() の dt で数える（pause 中は update が呼ばれないので、隊列・弾・アイテムの残り時間が全部止まる）
// 手ごたえ：ヒットストップ（dt を 0 に）、スローモーション（ボス撃破）、画面ゆれ、爆発（火花・破片・煙・リング）、コンボ
import Phaser from 'phaser';
import type { CameraFrame, GameContext, GameModule, PricingItem } from '@bg/types';
import { bittyUrl, colors, colorsHex, fonts } from '@bg/ui';
import { isPaused } from './index';
import { CITY_FAR_H, CITY_NEAR_H, ENEMY_COLORS, ENEMY_SIZE, makeTextures, preloadArt, SHIELD_PATTERN, type EnemyKind } from './art';
import { registerShooterSounds } from './sounds';
import { anyFired, anyRaised, G as GESTURE, initGesture, lockGesture, maxHold, stepGesture, type GestureState } from './gesture';
import { makeGestureTextures } from './gesture-art';

const W = 1920;
const H = 1080;
const PLAYER_Y = 925; // 画面下はシェルの集計表示があるので少し上に
const GROUND_Y = PLAYER_Y + 75;
const PLAYER_SCALE = 0.55;
const SHIP_DY = 56; // ホバーマシンの中心（bitty くんの足もと）
const PLAYER_SPEED = 720;
const BULLET_SPEED = 1100;
const FIRE_COOLDOWN = 0.28;
const RAPID_COOLDOWN = 0.17;
const RAPID_SECONDS = 30;
const MAX_SHOTS = 3; // ふつうの時に画面に出せる弾の数
const LIVES = 3;
const INVULN = 2;
const PLAY_LIMIT = 150; // プレイ時間の上限（秒）。必ず2分半で終わる
const CONTINUE_SECONDS = 10;
const CONTINUE_MAX = 2;
const CONTINUE_TIME = 45; // コンティニューしたら最低これだけ時間を残す
const SHOP_SECONDS = 7;
const HOWTO_SECONDS = 4;
const HOWTO_SECONDS_CAM = 8; // カメラがあるときは身振りの説明を読む時間を長めに（手をあげれば すぐ始まる）
const BEAM_CHARGE = 6; // いなずまビームが たまるまでの秒数
const BEAM_HALF = 70; // ビームの はば（半分）
const BEAM_BOSS_HITS = 6;
const BEAM_TIME = 0.7; // ビームが出ている秒数（その間 自機について動く）
const CAM_W = 320; // カメラの小さなプレビュー
const CAM_H = 180;
const SHIELD_CELL = 12;
const SHIELD_TOP = 730;
const SHIELD_XS = [480, 960, 1440];
const DANGER_Y = 840; // 隊列の下がここまで来たら、やられ＋隊列をおしもどす
const BOSS_HP = 60;
const BOSS_Y = 345;
const BOSS_SCALE = 0.92;
const BOSS_TEX = ['boss', 'bossM', 'bossA']; // 3だんかい：ふつう → おこった → ほんき
const ALLY_SECONDS = 20;
const ALLY_MAX = 3;
const ALLY_Y = 640;
const ALLY_OFFSETS = [-200, 200, 0];
const DROP_CHANCE = 0.12;
const DROP_SPEED = 230;
const MULT_MAX = 5;
const COMBO_WINDOW = 1.1; // この秒数いないに つぎを たおすと コンボ
const BOSS_INTRO = 3.6;
const RESULT_SECONDS = 7; // 結果画面（2秒たてば スペース／手をあげて すすめる）
const RESULT_SKIP = 2;

// Phaser の setColor は同じ色でも毎回 文字を描き直して GPU に送りなおすので、変わったときだけ呼ぶ
function setColorIf(t: Phaser.GameObjects.Text, c: string) {
  if (t.style.color !== c) t.setColor(c);
}

const POINTS: Record<EnemyKind, number> = { coin: 10, bill: 20, tag: 30 };
const ORANGE_FX = [0xffb648, 0xf7931a, 0xffe066, 0xffffff];
const BOSS_FX = [0xc978e2, 0xffe27a, 0xff4d6e, 0xffffff];

interface WaveDef {
  rows: EnemyKind[];
  cols: number;
  gapX: number;
  baseSpeed: number;
  extraSpeed: number; // 敵が減るほど速くなる分
  drop: number;
  fireEvery: number;
  bulletSpeed: number;
  aim: number; // プレイヤーの近くの敵が撃つ確率
  spread: number; // ねふだが 3ほうこうに撃つ確率
  diveFirst: number; // さいしょの急降下までの秒数
  diveEvery: number;
  diveCount: number;
  diveSpeed: number;
  diveShoot: boolean;
}

// ウェーブ1は子どもでもクリアできるように、ゆっくり・弾少なめ・急降下は たまに（撃たない）
const WAVES: WaveDef[] = [
  {
    rows: ['tag', 'bill', 'coin'], cols: 7, gapX: 150, baseSpeed: 55, extraSpeed: 130, drop: 22, fireEvery: 2.2, bulletSpeed: 240, aim: 0.3,
    spread: 0, diveFirst: 6, diveEvery: 5.5, diveCount: 1, diveSpeed: 250, diveShoot: false,
  },
  {
    // 11/26：初心者がウェーブ2の最初でまとめてやられていたので、弾の間隔・速さと最初の急降下を少しゆるめた（1.15→1.35秒、340→320、3.5→5秒）
    rows: ['tag', 'bill', 'bill', 'coin'], cols: 8, gapX: 140, baseSpeed: 75, extraSpeed: 190, drop: 26, fireEvery: 1.35, bulletSpeed: 320, aim: 0.5,
    spread: 0.3, diveFirst: 5, diveEvery: 3.8, diveCount: 2, diveSpeed: 310, diveShoot: true,
  },
];
const ROW_GAP = 96;
const FORMATION_TOP = 200;

type State = 'howto' | 'shop' | 'intro' | 'play' | 'clear' | 'bossIntro' | 'win' | 'continue' | 'timeup' | 'result' | 'end';
type Mode = 'form' | 'prep' | 'dive' | 'return' | 'free';

interface Player {
  idx: 0 | 1;
  spr: Phaser.GameObjects.Image;
  tag: Phaser.GameObjects.Text; // 2人のときだけ「1P」「2P」を出す
  pad: Phaser.GameObjects.Image; // 足もとの ひかり
  ship: Phaser.GameObjects.Image; // bitty くんが のる ホバーマシン（見た目だけ。当たり判定は今までどおり）
  bubble: Phaser.GameObjects.Image; // むてきの あいだの バリア
  x: number;
  cooldown: number;
  invuln: number;
  joined: boolean;
  tilt: number;
  squash: number;
}
interface Shot {
  spr: Phaser.GameObjects.Image;
  vx: number;
  vy: number;
  ally: boolean;
}
interface Enemy {
  spr: Phaser.GameObjects.Image;
  kind: EnemyKind;
  lx: number;
  ly: number;
  col: number;
  alive: boolean;
  mode: Mode;
  t: number;
  x0: number;
  tx: number;
  vy: number;
  shot: boolean;
}
interface Shield {
  x: number;
  y: number;
  cells: number[][]; // 0=なし 1=ブロック 2=₿もよう
  dmg: number[][]; // 1=ひびが入っている
  total: number;
  g: Phaser.GameObjects.Blitter; // ブロックの絵（Blender の4コマ：オレンジ・クリーム × ふつう・ひび）
  glow: Phaser.GameObjects.Image;
  dirty: boolean;
}
interface Drop {
  spr: Phaser.GameObjects.Image;
  glow: Phaser.GameObjects.Image;
}
interface Ally {
  spr: Phaser.GameObjects.Container;
  left: number;
  fireT: number;
  slot: number;
  bar: Phaser.GameObjects.Graphics;
}
interface Boss {
  spr: Phaser.GameObjects.Image;
  aura: Phaser.GameObjects.Image;
  hp: number;
  shownHp: number;
  t: number;
  fireT: number;
  aimT: number;
  summonT: number;
  spiralT: number;
  spiralA: number;
  charge: number;
  flash: number;
  dying: number;
  boomT: number;
  final: boolean;
  phase: number;
  landed: boolean;
}

export class MainScene extends Phaser.Scene {
  private state: State = 'howto';
  private stateT = 0;
  private clock = 0; // ゲーム内の時計（ヒットストップ中は止まる）
  private wave = 0; // 0,1 = ウェーブ  2 = ボス
  private score = 0;
  private trash: Phaser.GameObjects.GameObject[] = [];
  private shownScore = 0;
  private scoreTextT = 0;
  private lives = LIVES;
  private mult = 1; // sats を拾うと上がるスコア倍率
  private playLeft = PLAY_LIMIT;
  private rapidLeft = 0;
  private continues = 0;
  private continueLeft = 0;
  private busy = false; // 支払い中
  private destroyed = false;
  private shopNext: 'wave' | 'boss' = 'wave';
  private hitstop = 0;
  private slowLeft = 0;
  private slowK = 1;
  private combo = 0;
  private lastKill = -9;
  private lastSec = 999;
  private chipT = 0;
  private clinkT = 0;

  private players: Player[] = [];
  private shots: Shot[] = [];
  private eShots: Shot[] = [];
  private enemies: Enemy[] = [];
  private shields: Shield[] = [];
  private drops: Drop[] = [];
  private allies: Ally[] = [];
  private boss: Boss | null = null;
  private fx = 0;
  private fy = 0;
  private fdir = 1;
  private fireT = 0;
  private diveT = 0;
  private animT = 0;
  private animF = 0;
  private waveTotal = 1;

  private bg!: {
    starsFar: Phaser.GameObjects.TileSprite;
    starsNear: Phaser.GameObjects.TileSprite;
    cityFar: Phaser.GameObjects.TileSprite;
    cityNear: Phaser.GameObjects.TileSprite;
    grid: Phaser.GameObjects.Graphics;
    beacon: Phaser.GameObjects.Image;
    drift: number;
    starY: number;
    warp: number;
  };
  private fxColors: number[] = ORANGE_FX;
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private debris!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private confetti!: Phaser.GameObjects.Particles.ParticleEmitter;
  private hud!: {
    objs: Phaser.GameObjects.GameObject[];
    dyn: Phaser.GameObjects.Graphics;
    score: Phaser.GameObjects.Text;
    multBadge: Phaser.GameObjects.Container;
    multText: Phaser.GameObjects.Text;
    rapid: Phaser.GameObjects.Text;
    time: Phaser.GameObjects.Text;
    lives: Phaser.GameObjects.Image[];
    nodes: Phaser.GameObjects.Text[];
    bossName: Phaser.GameObjects.Text;
    shownMult: number;
  };
  private banner!: Phaser.GameObjects.Text;
  private sub!: Phaser.GameObjects.Text;
  private ribbon!: Phaser.GameObjects.Graphics;
  private ribbonAnim = { k: 0 };
  private comboText!: Phaser.GameObjects.Text;
  private warnObjs: Phaser.GameObjects.GameObject[] = [];
  private hazard: Phaser.GameObjects.TileSprite[] = [];
  private overlay: Phaser.GameObjects.Container | null = null;
  private overlayBar: Phaser.GameObjects.Graphics | null = null;
  private overlayCount: Phaser.GameObjects.Text | null = null;
  private overlayTweens: Phaser.Tweens.Tween[] = [];
  private offs: (() => void)[] = [];
  private spectatorOffered = false;
  private enemyOffered = false;
  private specOffs: (() => void)[] = [];
  // 結果画面用のきろく
  private kills = 0;
  private maxCombo = 0;
  private maxMult = 1;
  private beams = 0;
  private endKind: 'win' | 'timeup' | 'gameover' = 'gameover';
  private resultScore: Phaser.GameObjects.Text | null = null;
  private resultRank: Phaser.GameObjects.Text | null = null;
  private resultShown = 0;
  private pendingAllies: string[] = [];
  private pendingRows: string[] = [];
  private toastQ: string[] = [];
  private toastBusy = false;

  // ---- カメラの身振り（gesture.ts） ----
  private g: GestureState = initGesture();
  private gLastT = 0;
  private camOn = false; // カメラからフレームが届いている
  private camVideo: HTMLVideoElement | null = null;
  private camFrame: CameraFrame | null = null;
  private gFired: [boolean, boolean] = [false, false]; // 次の update で使う「えらんだ」
  private kbClaim: number | null = null; // キーで動かしたときの体の位置（体が動くまで身振りの位置を使わない）
  private beamCharge = 1;
  private beamReq: Player | null = null;
  private beam: { p: Player; t: number; hits: number; seed: number } | null = null;
  private beamGfx: Phaser.GameObjects.Graphics | null = null;
  private beamHint!: Phaser.GameObjects.Text;
  private gestG!: Phaser.GameObjects.Graphics; // ゲームの中の身振り表示（ねらい・ためゲージ）
  private gestUI!: Phaser.GameObjects.Graphics; // がめんの上の えらぶゲージ
  private camTex: Phaser.Textures.CanvasTexture | null = null;
  private camImg!: Phaser.GameObjects.Image;
  private camFrameG!: Phaser.GameObjects.Graphics;
  private camLabel!: Phaser.GameObjects.Text;
  private holdSpots: { x: number; y: number; side: 0 | 1 | 2; r: number }[] = []; // 2 = どちらの手でも
  private camOnly: Phaser.GameObjects.GameObject[] = []; // カメラがあるときだけ見せる説明

  constructor(
    private ctx: GameContext,
    private game_: GameModule,
  ) {
    super('main');
  }

  preload() {
    this.load.image('bitty', bittyUrl);
    preloadArt(this); // Blender でプリレンダーした絵（src/assets/*.webp）
  }

  create() {
    registerShooterSounds();
    makeTextures(this);
    makeGestureTextures(this);
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.cleanup());

    this.createBackground();
    this.createFx();
    this.createShields();
    this.players.push(this.makePlayer(0));
    this.buildHud();

    this.ribbon = this.add.graphics().setDepth(39);
    this.banner = this.add
      .text(W / 2, H / 2 - 60, '', {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '120px',
        color: colors.white,
        stroke: '#1a0f2e',
        strokeThickness: 16,
        align: 'center',
      })
      .setShadow(0, 10, '#000000', 0, true, false)
      .setOrigin(0.5)
      .setDepth(40);
    this.sub = this.add
      .text(W / 2, H / 2 + 70, '', {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '56px',
        color: colors.orangeLight,
        stroke: '#1a0f2e',
        strokeThickness: 10,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(40);
    this.comboText = this.add
      .text(0, 0, '', {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '54px',
        color: '#FFE066',
        stroke: '#1a0f2e',
        strokeThickness: 10,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(26)
      .setAlpha(0);

    // 入力（止まっている間も届くので isPaused() で無視する）
    this.offs.push(
      this.ctx.input.on('ok', (p) => {
        if (isPaused() || this.busy || this.destroyed) return;
        if (this.state === 'shop' && p === 0) this.leaveShop();
        else if (this.state === 'continue' && p === 0) void this.doContinue();
        else if (this.state === 'howto' && p === 0 && this.stateT > 0.8) this.openShop('wave');
        else if (this.state === 'result' && this.stateT >= RESULT_SKIP) void this.finish();
        else if (p === 1) this.join2P();
      }),
      this.ctx.input.on('button2', (p) => {
        if (isPaused() || this.busy || this.destroyed) return;
        if (this.state === 'shop' && p === 0) void this.buyRapid();
        else if (this.state === 'play') this.beamReq = this.players[p] ?? this.players[0];
      }),
      this.ctx.input.on('left', () => this.uiMove()),
      this.ctx.input.on('right', () => this.uiMove()),
    );

    this.createGestureUi();
    // よく出る得点の文字を先に作っておく（はじめて倒した瞬間のカクつきをなくす）
    for (let m = 1; m <= MULT_MAX; m++) {
      for (const base of [10, 20, 30]) {
        this.popText(`+${base * m}`, { fontFamily: fonts.retro, fontSize: '44px', color: m > 1 ? colors.green : colors.white, stroke: '#1a0f2e', strokeThickness: 8 }).setVisible(false);
        this.popText(`+${base * 2 * m}`, { fontFamily: fonts.retro, fontSize: '58px', color: '#7AE7FF', stroke: '#1a0f2e', strokeThickness: 8 }).setVisible(false);
      }
    }
    // 観客課金の品は 最初に出す（シェルの観客パネルが出て画面の広さが変わるのを、プレイ中ではなく 読み込みのときに すませる。
    // ウェーブ1の始まりに出していたときは そこで 30〜70ms 止まっていた）
    this.offerSpectator();
    this.showHowto();
  }

  // ---------------- 背景（多層パララックス） ----------------
  private createBackground() {
    this.add.image(0, 0, 'sky').setOrigin(0).setDepth(-100);
    const starsFar = this.add.tileSprite(0, 0, W, H, 'starsFar').setOrigin(0).setDepth(-98);
    const starsNear = this.add.tileSprite(0, 0, W, H, 'starsNear').setOrigin(0).setDepth(-97);
    // またたく ほし
    for (let i = 0; i < 16; i++) {
      const s = this.add
        .image(Phaser.Math.Between(40, W - 40), Phaser.Math.Between(40, 640), 'flare')
        .setScale(Phaser.Math.FloatBetween(0.07, 0.14))
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTint(Phaser.Utils.Array.GetRandom([0xffffff, 0xbfe4ff, 0xffd9a8]) as number)
        .setDepth(-96)
        .setAlpha(0.2);
      this.tweens.add({
        targets: s,
        alpha: { from: 0.15, to: 0.9 },
        duration: Phaser.Math.Between(700, 1800),
        delay: Phaser.Math.Between(0, 1500),
        yoyo: true,
        repeat: -1,
        ease: 'Sine.InOut',
      });
    }
    const cityFar = this.add.tileSprite(0, GROUND_Y - CITY_FAR_H + 30, W, CITY_FAR_H, 'cityFar').setOrigin(0).setDepth(-90);
    this.add
      .image(W / 2, GROUND_Y - 90, 'flare')
      .setScale(32, 2.6)
      .setTint(0xff3d9a)
      .setAlpha(0.16)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(-88);
    const cityNear = this.add.tileSprite(0, GROUND_Y - CITY_NEAR_H, W, CITY_NEAR_H, 'cityNear').setOrigin(0).setDepth(-86);
    // じめん
    const ground = this.add.graphics().setDepth(-80);
    ground.fillGradientStyle(0x1a0b2e, 0x1a0b2e, 0x05030c, 0x05030c, 1);
    ground.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    const grid = this.add.graphics().setDepth(-79);
    const edge = this.add.graphics().setDepth(-78);
    edge.fillStyle(0xff4fa0, 0.25);
    edge.fillRect(0, GROUND_Y - 3, W, 9);
    edge.fillStyle(0xffc2e2, 0.9);
    edge.fillRect(0, GROUND_Y, W, 2);
    // でんぱとうの あかい ランプ
    const beacon = this.add.image(0, 0, 'flare').setScale(0.22).setTint(0xff2a3a).setBlendMode(Phaser.BlendModes.ADD).setDepth(-89);
    this.tweens.add({ targets: beacon, alpha: { from: 1, to: 0.1 }, duration: 600, yoyo: true, repeat: -1, hold: 300 });
    this.bg = { starsFar, starsNear, cityFar, cityNear, grid, beacon, drift: 0, starY: 0, warp: 1 };
  }

  private updateBackground(dt: number) {
    const b = this.bg;
    const off = (this.players[0]?.x ?? W / 2) - W / 2;
    const warpTarget = this.boss && this.state !== 'win' ? 2.2 : 1;
    b.warp += (warpTarget - b.warp) * Math.min(1, dt * 1.5);
    b.drift += dt;
    b.starY += dt * b.warp;
    b.starsFar.tilePositionY = -b.starY * 10;
    b.starsNear.tilePositionY = -b.starY * 28;
    b.starsFar.tilePositionX = off * 0.01;
    b.starsNear.tilePositionX = off * 0.025;
    b.cityFar.tilePositionX = b.drift * 6 + off * 0.04;
    b.cityNear.tilePositionX = b.drift * 16 + off * 0.1;
    // でんぱとう（遠いまちのテクスチャの x=1215 の てっぺん）
    const bx = Phaser.Math.Wrap(1215 - b.cityFar.tilePositionX, -40, W - 40);
    b.beacon.setPosition(bx, b.cityFar.y + 12);
    // じめんの グリッド（手前に ながれる）
    const g = b.grid;
    g.clear();
    g.lineStyle(2, 0xff4fa0, 0.35);
    const ph = (b.drift * 0.8) % 1;
    for (let i = 0; i < 6; i++) {
      const k = (i + ph) / 6;
      const y = GROUND_Y + (H - GROUND_Y) * k * k;
      g.lineBetween(0, y, W, y);
    }
    const shift = -off * 0.12;
    for (let k = -14; k <= 14; k++) {
      g.lineBetween(W / 2 + k * 80 + shift * 0.3, GROUND_Y, W / 2 + k * 240 + shift, H);
    }
  }

  // ---------------- こうか（パーティクル） ----------------
  private createFx() {
    const pick = () => Phaser.Utils.Array.GetRandom(this.fxColors) as number;
    this.sparks = this.add
      .particles(0, 0, 'spark', {
        speed: { min: 150, max: 640 },
        lifespan: { min: 250, max: 620 },
        scale: { start: 1.3, end: 0 },
        blendMode: 'ADD',
        tint: { onEmit: pick },
        emitting: false,
      })
      .setDepth(20);
    this.debris = this.add
      .particles(0, 0, 'px', {
        speed: { min: 180, max: 560 },
        gravityY: 1300,
        lifespan: { min: 500, max: 950 },
        rotate: { min: 0, max: 360 },
        scale: { min: 0.5, max: 1.5 },
        alpha: { start: 1, end: 0.3 },
        tint: { onEmit: pick },
        emitting: false,
      })
      .setDepth(19);
    this.smoke = this.add
      .particles(0, 0, 'smoke', {
        speed: { min: 20, max: 90 },
        lifespan: { min: 500, max: 1000 },
        scale: { start: 0.6, end: 2 },
        alpha: { start: 0.55, end: 0 },
        emitting: false,
      })
      .setDepth(18);
    this.confetti = this.add
      .particles(0, 0, 'px', {
        speed: { min: 60, max: 320 },
        angle: { min: 50, max: 130 },
        gravityY: 260,
        lifespan: 2800,
        rotate: { start: 0, end: 720 },
        scaleX: { min: 0.6, max: 1.6 },
        scaleY: { min: 0.4, max: 1 },
        tint: { onEmit: () => Phaser.Utils.Array.GetRandom([0xf7931a, 0xffe066, 0x3ddc84, 0x3dd6ff, 0xff4fa0, 0xffffff]) as number },
        emitting: false,
      })
      .setDepth(38);
  }

  private boom(x: number, y: number, cols: number[], size = 1) {
    this.fxColors = cols;
    this.sparks.explode(Math.round(14 * size), x, y);
    this.debris.explode(Math.round(12 * size), x, y);
    this.smoke.explode(Math.max(1, Math.round(3 * size)), x, y);
    const fl = this.add.image(x, y, 'flare').setBlendMode(Phaser.BlendModes.ADD).setScale(0.7 * size).setTint(cols[0]).setDepth(21);
    this.tweens.add({ targets: fl, scale: 1.9 * size, alpha: 0, duration: 230, onComplete: () => fl.destroy() });
    const ring = this.add.image(x, y, 'ring').setBlendMode(Phaser.BlendModes.ADD).setScale(0.15 * size).setTint(cols[0]).setDepth(21);
    this.tweens.add({ targets: ring, scale: 0.95 * size, alpha: 0, duration: 360, ease: 'Cubic.Out', onComplete: () => ring.destroy() });
  }

  private shake(ms: number, k: number) {
    this.cameras.main.shake(ms, k);
  }

  private stop(sec: number) {
    this.hitstop = Math.max(this.hitstop, sec);
  }

  // ---------------- 毎フレーム ----------------
  update(_t: number, dtMs: number) {
    if (this.destroyed) return;
    const rdt = Math.min(dtMs, 50) / 1000;
    this.updateBackground(rdt);
    let dt = rdt;
    if (this.slowLeft > 0) {
      this.slowLeft -= rdt;
      dt *= this.slowK;
    }
    if (this.hitstop > 0) {
      this.hitstop -= rdt;
      dt = 0;
    }
    this.clock += dt;
    this.stateT += dt;
    this.chipT -= rdt;
    this.clinkT -= rdt;
    for (const h of this.hazard) h.tilePositionX += rdt * 120 * (h.y < H / 2 ? 1 : -1);

    switch (this.state) {
      case 'howto': {
        const lim = this.camOn ? HOWTO_SECONDS_CAM : HOWTO_SECONDS;
        this.updateOverlayBar(this.stateT / lim);
        if (this.stateT >= lim || (this.gFired[0] || this.gFired[1])) this.openShop('wave');
        break;
      }
      case 'shop':
        this.updateOverlayBar(this.stateT / SHOP_SECONDS);
        this.overlayCount?.setText(String(Math.max(1, Math.ceil(SHOP_SECONDS - this.stateT))));
        // 身振り：画面の左の手（ひだりて）＝かう、右の手（みぎて）＝スタート
        if (this.gFired[0] && !this.busy) void this.buyRapid();
        else if (this.gFired[1]) this.leaveShop();
        else if (this.stateT >= SHOP_SECONDS) this.leaveShop();
        break;
      case 'intro':
        this.fy = this.formationTop();
        this.placeEnemies(this.stateT);
        this.updatePlayers(dt, false);
        if (this.stateT >= 1.6) this.setState('play');
        break;
      case 'bossIntro':
        this.updateBossIntro();
        this.updatePlayers(dt, false);
        if (this.stateT >= BOSS_INTRO) this.setState('play');
        break;
      case 'play':
        this.updatePlay(dt);
        break;
      case 'clear':
        this.updatePlayers(dt, false);
        this.updateShots(dt);
        this.updateDrops(dt);
        if (this.stateT >= 2.4) this.nextStage();
        break;
      case 'win':
        this.updatePlayers(dt, false);
        this.updateBoss(dt);
        if (this.stateT >= 4.6) this.showResult('win');
        break;
      case 'timeup':
        if (this.stateT >= 2.2) this.showResult(this.lives <= 0 ? 'gameover' : 'timeup');
        break;
      case 'result': {
        this.updateOverlayBar(this.stateT / RESULT_SECONDS);
        // スコアを数え上げる（0.6秒から1.2秒かけて）
        const k = Phaser.Math.Clamp((this.stateT - 0.6) / 1.2, 0, 1);
        const v = Math.round(this.score * (1 - Math.pow(1 - k, 3)));
        if (v !== this.resultShown && this.resultScore) {
          this.resultShown = v;
          this.resultScore.setText(v.toLocaleString('en-US'));
          if (k >= 1) {
            this.ctx.audio.sfx('score');
            this.tweens.add({ targets: this.resultScore, scale: { from: 1.25, to: 1 }, duration: 260, ease: 'Back.Out' });
          }
        }
        if (this.stateT >= RESULT_SECONDS || (this.stateT >= RESULT_SKIP && (this.gFired[0] || this.gFired[1]))) void this.finish();
        break;
      }
      case 'continue':
        if (this.busy) break;
        if (this.gFired[0] || this.gFired[1]) {
          void this.doContinue();
          break;
        }
        this.continueLeft -= dt;
        this.updateOverlayBar(1 - this.continueLeft / CONTINUE_SECONDS);
        this.overlayCount?.setText(String(Math.max(0, Math.ceil(this.continueLeft))));
        if (this.continueLeft <= 0) this.showResult('gameover');
        break;
      default:
        break;
    }
    this.sub.y = this.banner.y + this.banner.displayHeight / 2 + 50; // 2行のときも重ならない
    this.drawRibbon();
    this.updateHud(rdt);
    this.updateGesture();
    this.gFired = [false, false];
    this.updateTrash();
  }

  // 消した画面の部品を 1フレーム 2ms まで ずつ こわす
  private updateTrash() {
    if (!this.trash.length) return;
    const t0 = performance.now();
    while (this.trash.length && performance.now() - t0 < 2) this.trash.pop()!.destroy();
  }

  private updatePlay(dt: number) {
    this.playLeft -= dt;
    if (this.playLeft <= 0) {
      this.playLeft = 0;
      this.timeUp();
      return;
    }
    // のこり10秒から カウントの音
    const sec = Math.ceil(this.playLeft);
    if (sec !== this.lastSec) {
      this.lastSec = sec;
      if (sec <= 10) {
        this.ctx.audio.sfx('bs_tick');
        this.tweens.add({ targets: this.hud.time, scale: { from: 1.35, to: 1 }, duration: 250, ease: 'Back.Out' });
      }
    }
    if (this.rapidLeft > 0) this.rapidLeft = Math.max(0, this.rapidLeft - dt);
    this.updatePlayers(dt, true);
    // いなずまビーム：たまったら X か 手を あたまの上に
    this.beamCharge = Math.min(1, this.beamCharge + dt / BEAM_CHARGE);
    this.updateBeam(dt);
    if (this.state !== 'play') return;
    if (this.beamCharge >= 1 && dt > 0 && !this.beam) {
      const who = this.beamReq ?? (this.g.present && anyRaised(this.g) ? this.players[0] : null);
      if (who) this.fireBeam(who);
    }
    this.beamReq = null;
    if (this.state !== 'play') return;
    this.updateAllies(dt);
    if (this.boss) this.updateBoss(dt);
    else this.updateFormation(dt);
    this.updateDivers(dt);
    this.updateShots(dt);
    this.updateDrops(dt);
    if (this.state !== 'play') return;
    if (!this.boss && this.enemies.every((e) => !e.alive)) this.waveClear();
  }

  // ---------------- プレイヤー ----------------
  private makePlayer(idx: 0 | 1): Player {
    const x = idx === 0 ? W / 2 : W / 2 + 200;
    const pad = this.add
      .image(x, PLAYER_Y + 62, 'flare')
      .setScale(1.3, 0.32)
      .setTint(idx === 0 ? 0xf7931a : 0x3dd6ff)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setAlpha(0.8)
      .setDepth(9);
    const ship = this.add.image(x, PLAYER_Y + SHIP_DY, 'ship').setDepth(9.5);
    const spr = this.add.image(x, PLAYER_Y, 'bitty').setScale(PLAYER_SCALE).setDepth(10);
    const bubble = this.add.image(x, PLAYER_Y, 'ring').setTint(0x7ae7ff).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0).setDepth(11);
    const tag = this.add
      .text(x, PLAYER_Y - 95, idx === 0 ? '1P' : '2P', {
        fontFamily: fonts.retro,
        fontSize: '40px',
        color: idx === 0 ? colors.orange : '#3DD6FF',
        stroke: colors.navy,
        strokeThickness: 8,
      })
      .setOrigin(0.5)
      .setDepth(10)
      .setVisible(false);
    return { idx, spr, tag, pad, ship, bubble, x, cooldown: 0, invuln: 0, joined: true, tilt: 0, squash: 0 };
  }

  private updatePlayers(dt: number, canFire: boolean) {
    const inp = this.ctx.input;
    for (const p of this.players) {
      // 1人のときはキーボードもゲームパッド2台目も 1P を動かす
      const who = this.players.length > 1 ? p.idx : undefined;
      let v = 0;
      let dx = 0;
      // 身振り（1Pだけ）：体の位置へ向かって動く。キーで動かしたら、体が動くまでキーを優先
      const gest = p.idx === 0 && this.g.present;
      if (dt > 0) {
        if (inp.isDown('left', who)) v -= 1;
        if (inp.isDown('right', who)) v += 1;
        dx = v * PLAYER_SPEED * dt;
        if (gest && v !== 0) this.kbClaim = this.g.x;
        else if (gest) {
          if (this.kbClaim !== null && Math.abs(this.g.x - this.kbClaim) > 0.06) this.kbClaim = null;
          if (this.kbClaim === null) {
            const diff = this.gestTargetX() - p.x;
            const max = PLAYER_SPEED * 1.8 * dt;
            dx = Phaser.Math.Clamp(diff, -max, max);
            v = Math.abs(diff) < 10 ? 0 : Phaser.Math.Clamp(diff / 160, -1, 1);
          }
        }
      }
      if (this.beam?.p === p) dx *= 0.22; // ビーム中は ずっしり（なぎはらいすぎない）
      p.x = Phaser.Math.Clamp(p.x + dx, 80, W - 80);
      p.tilt += (v * 0.16 - p.tilt) * Math.min(1, dt * 12);
      p.squash = Math.max(0, p.squash - dt * 8);
      const bob = Math.sin(this.clock * 4 + p.idx) * 4;
      p.spr.setPosition(p.x, PLAYER_Y + bob).setRotation(p.tilt);
      p.spr.setScale(PLAYER_SCALE * (1 + p.squash * 0.1), PLAYER_SCALE * (1 - p.squash * 0.12));
      p.ship.setPosition(p.x - Math.sin(p.tilt) * SHIP_DY, PLAYER_Y + bob * 0.6 + SHIP_DY).setRotation(p.tilt * 0.8);
      p.pad.setPosition(p.x, PLAYER_Y + 62).setAlpha(0.6 + Math.sin(this.clock * 9) * 0.15 + Math.abs(v) * 0.25);
      p.bubble.setPosition(p.x, PLAYER_Y + bob);
      p.tag.x = p.x;
      p.tag.setVisible(this.players.length > 1 && this.lives > 0);
      p.spr.setFlipX(v < 0 ? true : v > 0 ? false : p.spr.flipX);
      p.cooldown -= dt;
      if (p.invuln > 0) {
        p.invuln -= dt;
        p.spr.setAlpha(Math.floor(p.invuln * 10) % 2 ? 0.45 : 1);
        p.bubble.setAlpha(0.35 + Math.sin(this.clock * 20) * 0.15).setScale(1 + Math.sin(this.clock * 6) * 0.04);
      } else {
        if (this.lives > 0) p.spr.setAlpha(1);
        p.bubble.setAlpha(0);
      }
      p.ship.setAlpha(p.spr.alpha);
      // カメラで遊んでいる間は じどうで うつ
      if (canFire && (inp.isDown('ok', who) || gest) && p.cooldown <= 0) this.fire(p);
    }
  }

  private fire(p: Player) {
    const rapid = this.rapidLeft > 0;
    if (!rapid && this.shots.filter((s) => !s.ally).length >= MAX_SHOTS * this.players.length) return;
    p.cooldown = rapid ? RAPID_COOLDOWN : FIRE_COOLDOWN;
    const y = PLAYER_Y - 70;
    if (rapid) {
      for (const vx of [-300, 0, 300]) this.addShot(p.x, y, vx, false);
    } else this.addShot(p.x, y, 0, false);
    p.squash = 1;
    const mf = this.add
      .image(p.x, y + 6, 'flare')
      .setBlendMode(Phaser.BlendModes.ADD)
      .setTint(0xffe066)
      .setScale(0.55)
      .setDepth(12);
    this.tweens.add({ targets: mf, scale: 0.15, alpha: 0, duration: 110, onComplete: () => mf.destroy() });
    this.ctx.audio.sfx('bs_shot');
  }

  private addShot(x: number, y: number, vx: number, ally: boolean) {
    const spr = this.add.image(x, y, 'bolt').setDepth(8).setBlendMode(Phaser.BlendModes.ADD);
    if (vx) spr.setRotation(Math.atan2(vx, BULLET_SPEED));
    if (ally) spr.setTint(0x9fe7ff);
    this.shots.push({ spr, vx, vy: -BULLET_SPEED, ally });
  }

  private hitPlayer(p: Player) {
    if (p.invuln > 0 || this.state !== 'play') return;
    this.ctx.audio.sfx('bs_hurt');
    this.shake(320, 0.014);
    this.stop(0.14);
    this.cameras.main.flash(180, 255, 60, 80);
    this.boom(p.x, PLAYER_Y, ORANGE_FX, 1.6);
    this.lives--;
    this.mult = 1;
    this.combo = 0;
    // やられたら敵の弾を消して、すこし無敵（子どもでも立て直せるように）
    for (const s of this.eShots) this.fizzle(s.spr);
    this.eShots = [];
    if (this.lives <= 0) {
      this.lives = 0;
      for (const q of this.players) {
        q.spr.setAlpha(0);
        q.ship.setAlpha(0);
        q.pad.setAlpha(0);
      }
      this.gameOver();
      return;
    }
    for (const q of this.players) q.invuln = INVULN;
  }

  // 弾を ぱっと 消す（きらっと光らせる）
  private fizzle(spr: Phaser.GameObjects.Image) {
    const f = this.add.image(spr.x, spr.y, 'spark').setBlendMode(Phaser.BlendModes.ADD).setScale(1.6).setDepth(20);
    this.tweens.add({ targets: f, scale: 0, alpha: 0, duration: 300, onComplete: () => f.destroy() });
    spr.destroy();
  }

  // ---------------- 敵の隊列 ----------------
  private spawnWave(i: number) {
    const def = WAVES[i];
    this.enemies.forEach((e) => e.spr.destroy());
    this.enemies = [];
    def.rows.forEach((kind, r) => this.addRow(kind, r * ROW_GAP, def));
    this.waveTotal = this.enemies.length;
    this.fx = W / 2;
    this.fy = this.formationTop();
    this.fdir = 1;
    this.fireT = def.fireEvery + 0.8;
    this.diveT = def.diveFirst;
    this.placeEnemies(0);
  }

  private addRow(kind: EnemyKind, ly: number, def: WaveDef) {
    for (let c = 0; c < def.cols; c++) {
      const lx = (c - (def.cols - 1) / 2) * def.gapX;
      const spr = this.add.image(0, -200, `${kind}0`).setDepth(5);
      this.enemies.push({ spr, kind, lx, ly, col: c, alive: true, mode: 'form', t: 0, x0: 0, tx: 0, vy: 0, shot: false });
    }
  }

  // 一番上の列が画面の上（HUD）にかからない隊列の高さ
  private formationTop(): number {
    const alive = this.enemies.filter((e) => e.alive);
    const top = alive.length ? Math.min(...alive.map((e) => e.ly)) : 0;
    return Math.max(FORMATION_TOP, FORMATION_TOP - top);
  }

  // 隊列にいる敵を ならべる。introT>=0 のときは 上から じゅんばんに とびこんでくる
  private placeEnemies(introT = -1) {
    for (const e of this.enemies) {
      if (!e.alive || (e.mode !== 'form' && e.mode !== 'prep')) continue;
      let x = this.fx + e.lx;
      let y = this.fy + e.ly + Math.sin(this.clock * 3 + e.col * 0.7) * 4;
      if (introT >= 0) {
        const row = Math.max(0, e.ly / ROW_GAP);
        const k = Phaser.Math.Clamp((introT - e.col * 0.05 - row * 0.08) / 0.9, 0, 1);
        y = Phaser.Math.Linear(-160, y, Phaser.Math.Easing.Back.Out(k));
      }
      if (e.mode === 'prep') x += Math.sin(e.t * 70) * 5;
      e.spr.setPosition(x, y);
    }
  }

  private updateFormation(dt: number) {
    const def = WAVES[this.wave];
    const alive = this.enemies.filter((e) => e.alive);
    if (!alive.length) return;
    const form = alive.filter((e) => e.mode === 'form' || e.mode === 'prep');
    const speed = def.baseSpeed + def.extraSpeed * (1 - alive.length / this.waveTotal);
    if (form.length) {
      this.fx += this.fdir * speed * dt;
      let minX = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const e of form) {
        const hw = ENEMY_SIZE[e.kind].w / 2;
        minX = Math.min(minX, this.fx + e.lx - hw);
        maxX = Math.max(maxX, this.fx + e.lx + hw);
        maxY = Math.max(maxY, this.fy + e.ly + ENEMY_SIZE[e.kind].h / 2);
      }
      if ((this.fdir > 0 && maxX > W - 40) || (this.fdir < 0 && minX < 40)) {
        this.fdir *= -1;
        this.fy += def.drop;
      }
      // 下まで来たら：やられ＋隊列を上におしもどす（いきなり終わらない）
      if (maxY > DANGER_Y) {
        this.fy = Math.max(this.fy - 260, this.formationTop());
        for (const p of this.players) this.hitPlayer(p);
      }
    }
    this.placeEnemies();

    // ぱたぱた アニメ（速いほど速く）
    this.animT += dt * (1 + speed / 120);
    if (this.animT > 0.45) {
      this.animT = 0;
      this.animF ^= 1;
      for (const e of alive) e.spr.setTexture(`${e.kind}${this.animF}`);
    }
    // 盾に ふれたら けずる
    for (const e of form) {
      const { w, h } = ENEMY_SIZE[e.kind];
      if (e.spr.y + h / 2 > SHIELD_TOP) this.eraseShieldRect(e.spr.x - w / 2, e.spr.y - h / 2, w, h);
    }

    // 急降下：ときどき 隊列から とびだして くる（まえぶれで ぶるぶる ふるえる）
    if (dt > 0) this.diveT -= dt;
    if (this.diveT <= 0 && form.length > 2) {
      this.diveT = def.diveEvery * Phaser.Math.FloatBetween(0.8, 1.2);
      const cand = form.filter((e) => e.mode === 'form');
      for (let k = 0; k < def.diveCount && cand.length; k++) {
        const e = cand.splice(Phaser.Math.Between(0, cand.length - 1), 1)[0];
        e.mode = 'prep';
        e.t = 0;
        e.spr.setTint(0xffd0d0);
      }
    }

    // てきの弾：各列の一番下の敵から。半分はプレイヤーの近くから撃つ
    this.fireT -= dt;
    if (this.fireT <= 0 && form.length) {
      this.fireT = def.fireEvery * Phaser.Math.FloatBetween(0.7, 1.3);
      const bottoms = new Map<number, Enemy>();
      for (const e of form) {
        const b = bottoms.get(e.lx);
        if (!b || e.ly > b.ly) bottoms.set(e.lx, e);
      }
      const list = [...bottoms.values()];
      const target = this.players[Phaser.Math.Between(0, this.players.length - 1)];
      let shooter = Phaser.Utils.Array.GetRandom(list) as Enemy;
      if (Math.random() < def.aim) shooter = list.reduce((a, b) => (Math.abs(a.spr.x - target.x) < Math.abs(b.spr.x - target.x) ? a : b));
      const sx = shooter.spr.x;
      const sy = shooter.spr.y + 40;
      if (shooter.kind === 'tag' && Math.random() < def.spread) {
        for (const vx of [-110, 0, 110]) this.addEnemyShot(sx, sy, vx, def.bulletSpeed, 'ebullet');
      } else this.addEnemyShot(sx, sy, 0, def.bulletSpeed, 'ebullet');
    }
  }

  private addEnemyShot(x: number, y: number, vx: number, vy: number, tex: string) {
    const spr = this.add.image(x, y, tex).setDepth(7);
    if (tex === 'ebullet') spr.setRotation(-Math.atan2(vx, vy));
    const mf = this.add.image(x, y, 'flare').setBlendMode(Phaser.BlendModes.ADD).setTint(0xff3b6b).setScale(0.45).setDepth(7);
    this.tweens.add({ targets: mf, scale: 0.1, alpha: 0, duration: 160, onComplete: () => mf.destroy() });
    this.eShots.push({ spr, vx, vy, ally: false });
  }

  private startDive(e: Enemy) {
    e.mode = e.mode === 'free' ? 'free' : 'dive';
    e.t = 0;
    e.x0 = e.spr.x;
    const target = this.players[Phaser.Math.Between(0, this.players.length - 1)];
    e.tx = Phaser.Math.Clamp(target.x + Phaser.Math.Between(-90, 90), 90, W - 90);
    e.vy = e.kind === 'tag' ? -280 : 0;
    e.shot = false;
    e.spr.clearTint();
    this.ctx.audio.sfx('bs_dive');
  }

  // 急降下している敵・ボスの子分
  private updateDivers(dt: number) {
    if (dt <= 0) return;
    const sp = this.boss ? 300 : WAVES[this.wave].diveSpeed;
    const shoot = this.boss ? true : WAVES[this.wave].diveShoot;
    for (const e of this.enemies) {
      if (!e.alive || e.mode === 'form') continue;
      e.t += dt;
      if (e.mode === 'prep') {
        if (e.t >= 0.55) this.startDive(e);
        continue;
      }
      const { w, h } = ENEMY_SIZE[e.kind];
      if (e.mode === 'dive' || e.mode === 'free') {
        let x = e.spr.x;
        let y = e.spr.y;
        if (e.kind === 'coin') {
          y += sp * dt;
          const k = Phaser.Math.Easing.Sine.InOut(Math.min(1, e.t / 1.6));
          x = e.x0 + (e.tx - e.x0) * k + Math.sin(e.t * 4) * 40;
          e.spr.rotation += dt * 7 * (e.tx >= e.x0 ? 1 : -1);
        } else if (e.kind === 'bill') {
          y += sp * 0.8 * dt;
          x = e.x0 + (e.tx - e.x0) * Math.min(1, e.t / 2.2) + Math.sin(e.t * 5) * 120;
          e.spr.rotation = Math.cos(e.t * 5) * 0.35;
        } else {
          e.vy = Math.min(e.vy + 900 * dt, sp * 1.5);
          y += e.vy * dt;
          x += (e.tx - x) * Math.min(1, dt * 1.6);
          e.spr.rotation = Phaser.Math.Clamp((e.tx - x) * -0.003, -0.6, 0.6);
        }
        e.spr.setPosition(x, y);
        if (shoot && !e.shot && y > 380 && y < 600) {
          e.shot = true;
          const target = this.players[Phaser.Math.Between(0, this.players.length - 1)];
          const dx = target.x - x;
          const dy = PLAYER_Y - y;
          const len = Math.hypot(dx, dy) || 1;
          const v = 360;
          this.addEnemyShot(x, y + 30, (dx / len) * v, (dy / len) * v, 'ebullet');
        }
        // じぶんに ぶつかった
        for (const p of this.players) {
          if (this.lives > 0 && Math.abs(x - p.x) < w / 2 + 28 && Math.abs(y - PLAYER_Y) < h / 2 + 30) {
            if (p.invuln <= 0) {
              this.killEnemy(e, false);
              this.hitPlayer(p);
            }
            break;
          }
        }
        if (!e.alive || this.state !== 'play') continue;
        if (y + h / 2 > SHIELD_TOP && y - h / 2 < SHIELD_TOP + SHIELD_PATTERN.length * SHIELD_CELL) {
          this.eraseShieldRect(x - 22, y + h / 2 - 14, 44, 14);
        }
        if (y > H + 70) {
          if (e.mode === 'free') {
            e.alive = false;
            e.spr.destroy();
          } else {
            e.mode = 'return';
            e.t = 0;
            e.spr.setPosition(this.fx + e.lx, -90).setRotation(0);
          }
        }
      } else if (e.mode === 'return') {
        const tx = this.fx + e.lx;
        const ty = this.fy + e.ly;
        const dx = tx - e.spr.x;
        const dy = ty - e.spr.y;
        const d = Math.hypot(dx, dy);
        const step = 560 * dt;
        if (d <= step + 4) {
          e.mode = 'form';
          e.spr.setRotation(0);
        } else e.spr.setPosition(e.spr.x + (dx / d) * step, e.spr.y + (dy / d) * step);
      }
    }
    this.enemies = this.enemies.filter((e) => e.alive);
  }

  private killEnemy(e: Enemy, scoring = true) {
    if (!e.alive) return;
    e.alive = false;
    const diving = e.mode === 'dive' || e.mode === 'free';
    const x = e.spr.x;
    const y = e.spr.y;
    this.boom(x, y, ENEMY_COLORS[e.kind], diving ? 1.4 : 1);
    this.ctx.audio.sfx('bs_pop');
    this.stop(diving ? 0.06 : 0.035);
    this.shake(90, diving ? 0.005 : 0.0028);
    e.spr.destroy();
    if (!scoring) return;
    // コンボ（つづけて たおすと ボーナス）
    if (this.clock - this.lastKill < COMBO_WINDOW) this.combo++;
    else this.combo = 1;
    this.kills++;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.lastKill = this.clock;
    this.addScore(POINTS[e.kind] * (diving ? 2 : 1), x, y, diving);
    if (this.combo >= 3) {
      const bonus = Math.min(this.combo, 10) * 10 * this.mult; // ボーナスは 10コンボで頭うち
      this.score += bonus;
      this.showCombo(x, y - 70, bonus);
    }
    this.maybeDrop(x, y);
  }

  private showCombo(x: number, y: number, bonus: number) {
    const t = this.comboText;
    this.tweens.killTweensOf(t);
    t.setText(`${this.combo} コンボ！\n+${bonus}`)
      .setPosition(Phaser.Math.Clamp(x, 200, W - 200), Math.max(260, y))
      .setAlpha(1)
      .setScale(1.7)
      .setColor(this.combo >= 8 ? '#FF7AD9' : this.combo >= 5 ? '#7AE7FF' : '#FFE066');
    this.tweens.add({ targets: t, scale: 1, duration: 220, ease: 'Back.Out' });
    this.tweens.add({ targets: t, alpha: 0, y: t.y - 40, delay: 650, duration: 350 });
    this.ctx.audio.sfx(`bs_combo${Math.min(6, this.combo - 2)}`);
  }

  // ---------------- ボス ----------------
  private spawnBoss() {
    const aura = this.add.image(W / 2, -260, 'flare').setScale(5.5).setTint(0x9b3fd0).setAlpha(0.4).setBlendMode(Phaser.BlendModes.ADD).setDepth(5);
    const spr = this.add.image(W / 2, -260, 'boss0').setScale(BOSS_SCALE).setDepth(6);
    this.boss = {
      spr, aura, hp: BOSS_HP, shownHp: BOSS_HP, t: 0, fireT: 2, aimT: 3.5, summonT: 3, spiralT: 2, spiralA: 0,
      charge: 0, flash: 0, dying: 0, boomT: 0, final: false, phase: 0, landed: false,
    };
  }

  private updateBossIntro() {
    const b = this.boss;
    if (!b) return;
    const t = this.stateT;
    const k = Phaser.Math.Clamp((t - 1.0) / 1.5, 0, 1);
    b.spr.y = Phaser.Math.Linear(-260, BOSS_Y, Phaser.Math.Easing.Cubic.Out(k));
    b.spr.x = W / 2;
    b.spr.setTexture(t > 2.5 ? 'boss1' : 'boss0');
    b.aura.setPosition(b.spr.x, b.spr.y).setScale(5.5 + Math.sin(t * 8) * 0.3);
    if (!b.landed && t >= 2.5) {
      b.landed = true;
      this.shake(500, 0.02);
      this.ctx.audio.sfx('bs_roar');
      this.boom(b.spr.x, b.spr.y + 60, BOSS_FX, 3);
      this.flash('インフレだいまおう', 'が あらわれた！');
      for (const o of this.warnObjs) this.tweens.add({ targets: o, alpha: 0, duration: 400 });
      this.time.delayedCall(450, () => this.clearWarn());
    }
  }

  private clearWarn() {
    this.warnObjs.forEach((o) => o.destroy());
    this.warnObjs = [];
    this.hazard = [];
  }

  private updateBoss(dt: number) {
    const b = this.boss;
    if (!b) return;
    if (b.dying > 0) {
      this.updateBossDeath(b, dt);
      return;
    }
    if (dt <= 0) return;
    const phase = b.hp > (BOSS_HP * 2) / 3 ? 0 : b.hp > BOSS_HP / 3 ? 1 : 2;
    if (phase > b.phase) {
      b.phase = phase;
      this.bossRage(b);
    }
    b.t += dt;
    const spd = [0.55, 0.75, 0.95][phase];
    b.spr.x = W / 2 + Math.sin(b.t * spd) * 620;
    b.spr.y = BOSS_Y + Math.sin(b.t * 1.7) * 20;
    b.aura.setPosition(b.spr.x, b.spr.y).setScale(5.2 + Math.sin(b.t * 5) * 0.35);
    const open = b.charge > 0 || Math.floor(b.t * 3) % 2 === 1;
    b.spr.setTexture(`${BOSS_TEX[phase]}${open ? 1 : 0}`);
    b.shownHp += (b.hp - b.shownHp) * Math.min(1, dt * 3);
    if (b.flash > 0) {
      b.flash -= dt;
      b.spr.setTintFill(0xffffff);
      if (b.flash <= 0) b.spr.clearTint();
    } else if (b.charge > 0) {
      b.spr.setTint(Math.floor(b.charge * 16) % 2 ? 0xff7a7a : 0xffffff);
    }
    // うずまき弾の ちゃーじ（まえぶれ）→ はっしゃ
    if (b.charge > 0) {
      b.charge -= dt;
      if (b.charge <= 0) {
        b.spr.clearTint();
        const n = 14;
        for (let i = 0; i < n; i++) {
          const a = b.spiralA + (i / n) * Math.PI * 2;
          this.addEnemyShot(b.spr.x, b.spr.y + 40, Math.cos(a) * 230, Math.sin(a) * 230, 'pbullet');
        }
        b.spiralA += 0.22;
        this.boom(b.spr.x, b.spr.y + 40, [0xc86bff, 0xffffff], 1.5);
        this.shake(150, 0.006);
      }
    }
    b.fireT -= dt;
    if (b.fireT <= 0) {
      // ねふだを おうぎがたに ばらまく（すきまを くぐれる）
      b.fireT = [1.9, 1.5, 1.7][phase];
      const n = [4, 5, 6][phase];
      const spread = [60, 70, 80][phase];
      for (let i = 0; i < n; i++) {
        const a = Phaser.Math.DegToRad(-spread / 2 + (spread * i) / (n - 1));
        const sp = 290;
        this.addEnemyShot(b.spr.x, b.spr.y + 120, Math.sin(a) * sp, Math.cos(a) * sp, 'bbullet');
      }
      this.ctx.audio.sfx('jump');
    }
    b.aimT -= dt;
    if (b.aimT <= 0) {
      b.aimT = [3.4, 2.6, 2.2][phase];
      const target = this.players[Phaser.Math.Between(0, this.players.length - 1)];
      const dx = target.x - b.spr.x;
      const dy = PLAYER_Y - (b.spr.y + 120);
      const len = Math.hypot(dx, dy);
      this.addEnemyShot(b.spr.x, b.spr.y + 120, (dx / len) * 360, (dy / len) * 360, 'ebullet');
    }
    // こぶん（コイン）を よぶ
    if (phase >= 1) {
      b.summonT -= dt;
      if (b.summonT <= 0) {
        b.summonT = phase === 1 ? 6 : 7.5;
        for (const s of [-1, 1]) {
          const spr = this.add.image(b.spr.x + s * 170, b.spr.y + 60, 'coin0').setDepth(6).setScale(0.3);
          this.tweens.add({ targets: spr, scale: 1, duration: 250, ease: 'Back.Out' });
          const e: Enemy = { spr, kind: 'coin', lx: 0, ly: 0, col: 0, alive: true, mode: 'free', t: 0, x0: 0, tx: 0, vy: 0, shot: false };
          this.enemies.push(e);
          this.startDive(e);
        }
      }
    }
    if (phase >= 2) {
      b.spiralT -= dt;
      if (b.spiralT <= 0 && b.charge <= 0) {
        b.spiralT = 3.4;
        b.charge = 0.65;
        this.ctx.audio.sfx('bs_charge');
      }
    }
  }

  private bossRage(b: Boss) {
    this.stop(0.18);
    this.shake(550, 0.014);
    this.ctx.audio.sfx('bs_roar');
    this.boom(b.spr.x, b.spr.y, BOSS_FX, 2.2);
    b.aura.setTint(b.phase >= 2 ? 0xff2a4a : 0xc04dff);
    this.popup(b.spr.x, b.spr.y - 210, b.phase >= 2 ? 'ほんきモード！' : 'おこった！', '#FF4D5E', 72);
  }

  private hitBoss(x: number, y: number) {
    const b = this.boss!;
    b.hp--;
    b.flash = 0.05;
    this.fxColors = ORANGE_FX;
    this.sparks.explode(5, x, y);
    if (this.clinkT <= 0) {
      this.clinkT = 0.07;
      this.ctx.audio.sfx('bs_clink');
    }
    this.score += 5 * this.mult;
    if (b.hp % 4 === 0) this.addScore(0, x, y, false, `+${20 * this.mult}`);
    if (b.hp % 8 === 0) this.maybeDrop(b.spr.x, b.spr.y + 120, 1);
    if (b.hp <= 0) this.bossDefeated();
  }

  private bossDefeated() {
    const b = this.boss!;
    b.dying = 0.001;
    b.boomT = 0;
    b.spr.clearTint();
    this.stop(0.25);
    this.slowLeft = 1.1;
    this.slowK = 0.35;
    this.ctx.audio.sfx('bs_boom');
    this.shake(600, 0.02);
    this.cameras.main.flash(200, 255, 255, 255);
    for (const s of this.eShots) this.fizzle(s.spr);
    this.eShots = [];
    for (const e of this.enemies) if (e.alive) this.killEnemy(e, false);
    this.enemies = [];
    this.score += 3000 * this.mult;
    const bonus = this.lives * 500 + Math.ceil(this.playLeft) * 10;
    this.score += bonus;
    this.setState('win');
    this.winBonus = bonus;
  }
  private winBonus = 0;

  // ボスの さいご：れんぞく ばくはつ → 大ばくはつ → 「やっつけた！」
  private updateBossDeath(b: Boss, dt: number) {
    b.dying += dt;
    if (b.final) return;
    b.boomT -= dt;
    if (b.boomT <= 0) {
      b.boomT = 0.11;
      this.boom(b.spr.x + Phaser.Math.Between(-190, 190), b.spr.y + Phaser.Math.Between(-150, 150), BOSS_FX, 1.3);
      this.ctx.audio.sfx('bs_pop');
      this.shake(120, 0.008);
    }
    b.spr.x += Phaser.Math.Between(-6, 6);
    b.spr.setTexture('bossA1');
    if (Math.floor(b.dying * 14) % 2) b.spr.setTintFill(0xffffff);
    else b.spr.clearTint();
    b.aura.setPosition(b.spr.x, b.spr.y).setScale(5 + b.dying * 2);
    if (b.dying >= 1.9) {
      b.final = true;
      for (let i = 0; i < 3; i++) {
        this.time.delayedCall(i * 120, () => this.boom(b.spr.x, b.spr.y, BOSS_FX, 4 + i));
      }
      this.cameras.main.flash(500, 255, 255, 255);
      this.shake(800, 0.025);
      this.ctx.audio.sfx('bs_boom');
      b.spr.setVisible(false);
      b.aura.setVisible(false);
      for (let i = 0; i < 10; i++) this.confetti.explode(12, (W * (i + 0.5)) / 10, -10);
      this.showBanner('インフレだいまおうを\nやっつけた！', `ボーナス +${this.winBonus}`);
      this.time.delayedCall(500, () => this.ctx.audio.sfx('highscore'));
    }
  }

  // ---------------- 弾と当たり判定 ----------------
  private updateShots(dt: number) {
    if (dt <= 0) return;
    for (const s of this.shots) {
      s.spr.x += s.vx * dt;
      s.spr.y += s.vy * dt;
      if (s.spr.y < -40 || s.spr.x < -40 || s.spr.x > W + 40) {
        this.kill(s);
        continue;
      }
      // 自分の弾は盾を すりぬける（子どもが盾を自分でこわしてしまわないように）
      if (this.boss && this.boss.dying === 0 && this.state === 'play') {
        const b = this.boss.spr;
        if (Math.abs(s.spr.x - b.x) < 185 && Math.abs(s.spr.y - b.y) < 140) {
          const hx = s.spr.x;
          const hy = s.spr.y;
          this.kill(s);
          this.hitBoss(hx, hy);
          if (this.state !== 'play') break;
          continue;
        }
      }
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const { w, h } = ENEMY_SIZE[e.kind];
        if (Math.abs(s.spr.x - e.spr.x) < w / 2 + 6 && Math.abs(s.spr.y - e.spr.y) < h / 2 + 10) {
          this.kill(s);
          this.killEnemy(e);
          break;
        }
      }
    }
    this.shots = this.shots.filter((s) => s.spr.active);
    this.enemies = this.enemies.filter((e) => e.alive);

    for (const s of this.eShots) {
      s.spr.x += s.vx * dt;
      s.spr.y += s.vy * dt;
      if (s.spr.texture.key === 'bbullet') s.spr.rotation += dt * 5;
      if (s.spr.y > H + 40 || s.spr.y < -60 || s.spr.x < -40 || s.spr.x > W + 40) {
        this.kill(s);
        continue;
      }
      if (this.shieldHit(s.spr.x, s.spr.y + 16)) {
        this.kill(s);
        continue;
      }
      for (const p of this.players) {
        // 当たり判定は見た目より小さめ（やさしく）
        if (Math.abs(s.spr.x - p.x) < 42 && Math.abs(s.spr.y - (PLAYER_Y + 5)) < 40) {
          if (p.invuln > 0) break;
          this.kill(s);
          this.hitPlayer(p);
          break;
        }
      }
    }
    this.eShots = this.eShots.filter((s) => s.spr.active);
  }

  private kill(s: Shot) {
    s.spr.destroy();
  }

  // ---------------- ₿ の盾（ひびが入って → くずれる） ----------------
  private createShields() {
    const cols = SHIELD_PATTERN[0].length;
    const rows = SHIELD_PATTERN.length;
    for (const cx of SHIELD_XS) {
      const cells = SHIELD_PATTERN.map((line) => [...line].map((ch) => (ch === '#' ? 1 : ch === 'b' ? 2 : 0)));
      const dmg = cells.map((row) => row.map(() => 0));
      const total = cells.flat().filter((c) => c).length;
      const x = cx - (cols * SHIELD_CELL) / 2;
      const glow = this.add
        .image(cx, SHIELD_TOP + (rows * SHIELD_CELL) / 2, 'flare')
        .setScale(3.2, 1.9)
        .setTint(0xf7931a)
        .setAlpha(0.28)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(3);
      const g = this.add.blitter(0, 0, 'blocks').setDepth(4);
      this.shields.push({ x, y: SHIELD_TOP, cells, dmg, total, g, glow, dirty: true });
    }
    this.drawShields();
  }

  private drawShields() {
    const C = SHIELD_CELL;
    for (const s of this.shields) {
      if (!s.dirty) continue;
      s.dirty = false;
      s.g.clear();
      let left = 0;
      s.cells.forEach((row, r) =>
        row.forEach((c, k) => {
          if (!c) return;
          left++;
          const x = s.x + k * C;
          const y = s.y + r * C;
          const cracked = s.dmg[r][k] > 0 ? 1 : 0;
          s.g.create(x, y, (c === 2 ? 2 : 0) + cracked);
        }),
      );
      s.glow.setAlpha(0.28 * (left / s.total));
    }
  }

  private shieldHit(x: number, y: number): boolean {
    for (const s of this.shields) {
      const k = Math.floor((x - s.x) / SHIELD_CELL);
      const r = Math.floor((y - s.y) / SHIELD_CELL);
      if (r < 0 || r >= s.cells.length || k < -1 || k > s.cells[0].length) continue;
      // 弾の幅ぶん、となりのマスも見る
      for (const dk of [0, -1, 1]) {
        const kk = k + dk;
        if (s.cells[r][kk]) {
          this.chip(s, r, kk, x, y);
          return true;
        }
      }
    }
    return false;
  }

  // 当たったマスに ひび（2回目で くずれる）＋まわりも少し
  private chip(s: Shield, r: number, k: number, x: number, y: number) {
    const damage = (rr: number, kk: number) => {
      if (!s.cells[rr]?.[kk]) return;
      if (s.dmg[rr][kk]) s.cells[rr][kk] = 0;
      else s.dmg[rr][kk] = 1;
    };
    damage(r, k);
    for (let dr = -1; dr <= 1; dr++)
      for (let dk = -1; dk <= 1; dk++) {
        if ((dr || dk) && Math.random() < 0.35) damage(r + dr, k + dk);
      }
    s.dirty = true;
    this.drawShields();
    this.fxColors = [0xf7931a, 0xffc067, 0xfff1d6, 0xa65800];
    this.debris.explode(6, x, y);
    if (this.chipT <= 0) {
      this.chipT = 0.05;
      this.ctx.audio.sfx('bs_chip');
    }
  }

  private eraseShieldRect(x: number, y: number, w: number, h: number) {
    let n = 0;
    for (const s of this.shields) {
      if (x > s.x + s.cells[0].length * SHIELD_CELL || x + w < s.x) continue;
      s.cells.forEach((row, r) =>
        row.forEach((c, k) => {
          if (!c) return;
          const cx = s.x + k * SHIELD_CELL;
          const cy = s.y + r * SHIELD_CELL;
          if (cx + SHIELD_CELL > x && cx < x + w && cy + SHIELD_CELL > y && cy < y + h) {
            row[k] = 0;
            s.dirty = true;
            n++;
          }
        }),
      );
    }
    if (n) {
      this.drawShields();
      this.fxColors = [0xf7931a, 0xffc067, 0xa65800];
      this.debris.explode(Math.min(8, n * 2), x + w / 2, y + h / 2);
    }
  }

  // ---------------- sats のドロップ（拾うとスコア倍率アップ） ----------------
  private maybeDrop(x: number, y: number, chance = DROP_CHANCE) {
    if (Math.random() > chance) return;
    const glow = this.add.image(x, y, 'flare').setTint(0xf7931a).setBlendMode(Phaser.BlendModes.ADD).setScale(1).setDepth(9);
    const spr = this.add.image(x, y, 'sats').setDepth(9);
    this.drops.push({ spr, glow });
  }

  private updateDrops(dt: number) {
    if (dt <= 0) return;
    for (const d of this.drops) {
      d.spr.y += DROP_SPEED * dt;
      d.spr.scaleX = Math.cos(this.clock * 6 + d.spr.x); // くるくる まわる
      d.glow.setPosition(d.spr.x, d.spr.y).setAlpha(0.5 + Math.sin(this.clock * 10) * 0.2);
      if (d.spr.y > H) {
        d.spr.destroy();
        d.glow.destroy();
        continue;
      }
      for (const p of this.players) {
        if (Math.abs(d.spr.x - p.x) < 85 && Math.abs(d.spr.y - PLAYER_Y) < 75) {
          d.spr.destroy();
          d.glow.destroy();
          this.mult = Math.min(MULT_MAX, this.mult + 1);
          this.maxMult = Math.max(this.maxMult, this.mult);
          this.ctx.audio.sfx('bs_sats');
          this.fxColors = ORANGE_FX;
          this.sparks.explode(16, p.x, PLAYER_Y - 20);
          const ring = this.add.image(p.x, PLAYER_Y, 'ring').setTint(0xf7931a).setBlendMode(Phaser.BlendModes.ADD).setScale(0.3).setDepth(21);
          this.tweens.add({ targets: ring, scale: 1.4, alpha: 0, duration: 380, onComplete: () => ring.destroy() });
          this.popup(p.x, PLAYER_Y - 120, `sats！ ×${this.mult}`, colors.orange);
          break;
        }
      }
    }
    this.drops = this.drops.filter((d) => d.spr.active);
  }

  // ---------------- みかた機（観客課金） ----------------
  spawnAlly(name?: string) {
    if (this.destroyed) return;
    if (this.allies.length >= ALLY_MAX) {
      this.pendingAllies.push(name ?? '');
      return;
    }
    const used = new Set(this.allies.map((a) => a.slot));
    const slot = [0, 1, 2].find((i) => !used.has(i)) ?? 0;
    const glow = this.add.image(0, 0, 'flare').setTint(0x3dd6ff).setBlendMode(Phaser.BlendModes.ADD).setScale(1.1).setAlpha(0.5);
    const img = this.add.image(0, 0, 'ally').setScale(0.9);
    const label = this.add
      .text(0, 52, name ? `${name}` : 'みかた', {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '32px',
        color: colors.white,
        stroke: colors.navy,
        strokeThickness: 6,
      })
      .setOrigin(0.5, 0);
    const bar = this.add.graphics();
    const p = this.players[0];
    const spr = this.add.container(p.x, H + 80, [glow, img, label, bar]).setDepth(11);
    this.allies.push({ spr, left: ALLY_SECONDS, fireT: 0.5, slot, bar });
    this.toast(name ? `${name}さんが みかたを おくってくれた！` : 'みかたが きてくれた！');
    this.ctx.audio.sfx('paid');
  }

  private updateAllies(dt: number) {
    const p = this.players[0];
    for (const a of this.allies) {
      a.left -= dt;
      const tx = Phaser.Math.Clamp(p.x + ALLY_OFFSETS[a.slot], 60, W - 60);
      const ty = ALLY_Y + Math.sin((ALLY_SECONDS - a.left) * 3 + a.slot) * 10;
      a.spr.x += (tx - a.spr.x) * Math.min(1, dt * 4);
      a.spr.y += (ty - a.spr.y) * Math.min(1, dt * 4);
      a.fireT -= dt;
      if (a.fireT <= 0) {
        a.fireT = 0.45;
        this.addShot(a.spr.x, a.spr.y - 40, 0, true);
      }
      a.bar.clear();
      a.bar.fillStyle(0x000000, 0.5);
      a.bar.fillRoundedRect(-42, 42, 84, 10, 5);
      a.bar.fillStyle(colorsHex.orange, 1);
      a.bar.fillRoundedRect(-40, 44, (80 * Math.max(0, a.left)) / ALLY_SECONDS, 6, 3);
      if (a.left <= 0) {
        this.fxColors = [0x3dd6ff, 0xffffff, 0xf7931a];
        this.sparks.explode(14, a.spr.x, a.spr.y);
        a.spr.destroy();
      }
    }
    this.allies = this.allies.filter((a) => a.spr.active);
    while (this.allies.length < ALLY_MAX && this.pendingAllies.length) this.spawnAlly(this.pendingAllies.shift() || undefined);
  }

  // 観客が「てきを おくる」：隊列のいちばん上に1列ふやす
  addEnemyRow(name?: string) {
    if (this.destroyed) return;
    const inWave = !this.boss && (this.state === 'play' || this.state === 'intro') && this.enemies.some((e) => e.alive);
    if (!inWave) {
      // ウェーブの合間などは次のウェーブで出す（ボス戦では取り下げているので来ない）
      if (this.wave < 1 || (this.wave === 1 && this.state !== 'clear')) this.pendingRows.push(name ?? '');
      return;
    }
    const def = WAVES[this.wave];
    const top = Math.min(...this.enemies.filter((e) => e.alive).map((e) => e.ly));
    const ly = top - ROW_GAP;
    const before = this.enemies.length;
    this.addRow('tag', ly, def);
    // 画面の上にはみ出すときは、隊列ごと少し下げる
    if (this.state === 'play') this.fy = Math.max(this.fy, this.formationTop());
    this.waveTotal += def.cols;
    this.placeEnemies();
    // あたらしい列は ぽんっと あらわれる
    for (const e of this.enemies.slice(before)) {
      e.spr.setScale(0);
      this.tweens.add({ targets: e.spr, scale: 1, duration: 300, delay: e.col * 40, ease: 'Back.Out' });
    }
    this.toast(name ? `${name}さんが てきを おくってきた！` : 'てきが ふえた！');
    this.ctx.audio.sfx('countdown');
  }

  // お知らせは1つずつ順番に出す（重ならないように）
  private toast(text: string) {
    this.toastQ.push(text);
    if (!this.toastBusy) this.nextToast();
  }

  private nextToast() {
    const text = this.toastQ.shift();
    if (text === undefined || this.destroyed) {
      this.toastBusy = false;
      return;
    }
    this.toastBusy = true;
    const y = 250;
    const t = this.add
      .text(W / 2, y, text, {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '48px',
        color: colors.orangeLight,
        stroke: colors.navy,
        strokeThickness: 10,
      })
      .setOrigin(0.5)
      .setDepth(35);
    const bg = this.add.graphics().setDepth(34);
    const bw = t.width + 80;
    const bh = t.height + 24;
    bg.fillStyle(0x0b0f2c, 0.88);
    bg.fillRoundedRect(W / 2 - bw / 2, y - bh / 2, bw, bh, bh / 2);
    bg.lineStyle(4, colorsHex.orange, 1);
    bg.strokeRoundedRect(W / 2 - bw / 2, y - bh / 2, bw, bh, bh / 2);
    t.setScale(0.6);
    this.tweens.add({ targets: t, scale: 1, duration: 260, ease: 'Back.Out' });
    this.tweens.add({
      targets: [t, bg],
      alpha: 0,
      delay: 1700,
      duration: 300,
      onComplete: () => {
        t.destroy();
        bg.destroy();
        this.nextToast();
      },
    });
  }

  // とび出す文字は「同じ文字・同じ見た目」の Text を使いまわす（毎回つくると canvas の作成と GPU への転送でカクつく）
  private popCache = new Map<string, Phaser.GameObjects.Text[]>();
  private popText(text: string, style: Phaser.Types.GameObjects.Text.TextStyle): Phaser.GameObjects.Text {
    const key = `${style.fontFamily}|${style.fontSize}|${style.color}|${text}`;
    let list = this.popCache.get(key);
    if (!list) this.popCache.set(key, (list = []));
    let t = list.find((o) => !o.visible);
    if (!t) {
      t = this.add.text(0, 0, text, style).setOrigin(0.5).setDepth(25);
      list.push(t);
    }
    this.tweens.killTweensOf(t);
    return t.setVisible(true).setAlpha(1);
  }

  private popup(x: number, y: number, text: string, color: string, size = 48) {
    const t = this.popText(text, { fontFamily: fonts.body, fontStyle: '800', fontSize: `${size}px`, color, stroke: '#1a0f2e', strokeThickness: 9 })
      .setPosition(x, y)
      .setScale(0.5);
    this.tweens.add({ targets: t, scale: 1, duration: 200, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 80, alpha: 0, delay: 500, duration: 600, onComplete: () => t.setVisible(false) });
  }

  // ---------------- スコア ----------------
  private addScore(base: number, x: number, y: number, big = false, label?: string) {
    const pts = base * this.mult;
    this.score += pts;
    const t = this.popText(label ?? `+${pts}`, {
      fontFamily: fonts.retro,
      fontSize: big ? '58px' : '44px',
      color: big ? '#7AE7FF' : this.mult > 1 ? colors.green : colors.white,
      stroke: '#1a0f2e',
      strokeThickness: 8,
    })
      .setPosition(x, y)
      .setScale(0.4);
    this.tweens.add({ targets: t, scale: 1, duration: 160, ease: 'Back.Out' });
    this.tweens.add({ targets: t, y: y - 70, alpha: 0, delay: 250, duration: 550, onComplete: () => t.setVisible(false) });
  }

  // ---------------- ステージの流れ ----------------
  private setState(s: State) {
    this.state = s;
    this.stateT = 0;
  }

  private startWave(i: number) {
    this.wave = i;
    this.spawnWave(i);
    this.setState('intro');
    this.flash(`ウェーブ ${i + 1}`, i === 0 ? 'スペースで うて！' : 'きゅうこうかに ちゅうい！');
    this.ctx.audio.sfx('go');
    this.offerSpectator();
    const rows = this.pendingRows.splice(0);
    rows.forEach((n) => this.addEnemyRow(n || undefined));
  }

  private startBoss() {
    this.wave = 2;
    this.enemies.forEach((e) => e.spr.destroy());
    this.enemies = [];
    this.spawnBoss();
    this.setState('bossIntro');
    this.ctx.audio.sfx('bs_warn');
    this.shake(2400, 0.003);
    // けいこく：しまもようの おび＋くらく する
    const dim = this.add.rectangle(W / 2, H / 2, W, H, 0x200010, 0).setDepth(36);
    this.tweens.add({ targets: dim, fillAlpha: 0.45, duration: 300, yoyo: true, hold: 1800 });
    const top = this.add.tileSprite(0, 330, W, 60, 'hazard').setOrigin(0, 0.5).setDepth(37);
    const bot = this.add.tileSprite(0, 790, W, 60, 'hazard').setOrigin(0, 0.5).setDepth(37);
    const warn = this.add
      .text(W / 2, 560, 'けいこく！ ボスが くる！', {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '110px',
        color: '#FF4D5E',
        stroke: '#1a0f2e',
        strokeThickness: 16,
      })
      .setOrigin(0.5)
      .setDepth(37);
    this.tweens.add({ targets: warn, alpha: { from: 1, to: 0.25 }, duration: 220, yoyo: true, repeat: 4 });
    this.tweens.add({ targets: warn, alpha: 0, delay: 2200, duration: 200 });
    this.warnObjs = [dim, top, bot, warn];
    this.hazard = [top, bot];
    this.withdrawEnemyItem(); // ボス戦中は「てきを おくる」を取り下げる
    this.pendingRows = [];
  }

  private waveClear() {
    this.setState('clear');
    // のこった 敵の弾は キラキラに かわって ボーナス
    let n = 0;
    for (const s of this.eShots) {
      n++;
      this.fizzle(s.spr);
    }
    this.eShots = [];
    if (n) this.score += n * 10;
    this.score += 500; // ウェーブボーナスは倍率なし
    this.flash(`ウェーブ ${this.wave + 1} クリア！`, n ? `ボーナス +${500 + n * 10}` : 'ボーナス +500');
    for (let i = 0; i < 8; i++) this.confetti.explode(10, (W * (i + 0.5)) / 8, -10);
    this.ctx.audio.sfx('bs_clear');
    // 次はボス前のおみせ→ボス戦なので、ここで「てきを おくる」を取り下げる（払われても出す場所がない）
    if (this.wave >= WAVES.length - 1) this.withdrawEnemyItem();
  }

  private nextStage() {
    this.banner.setText('');
    this.sub.setText('');
    if (this.wave === 0) this.startWave(1);
    else this.openShop('boss');
  }

  private flash(text: string, sub = '') {
    this.tweens.killTweensOf([this.banner, this.sub, this.ribbonAnim]);
    this.banner.setText(text).setAlpha(1).setScale(0.6);
    this.sub.setText(sub).setAlpha(1);
    this.ribbonAnim.k = 0;
    this.tweens.add({ targets: this.ribbonAnim, k: 1, duration: 260, ease: 'Cubic.Out' });
    this.tweens.add({ targets: this.banner, scale: 1, duration: 300, ease: 'Back.Out' });
    this.tweens.add({ targets: [this.banner, this.sub], alpha: 0, delay: 1500, duration: 400 });
  }

  // 消えない バナー（クリア・ゲームオーバーなど）
  private showBanner(text: string, sub = '') {
    this.tweens.killTweensOf([this.banner, this.sub, this.ribbonAnim]);
    this.banner.setText(text).setAlpha(1).setScale(0.6);
    this.sub.setText(sub).setAlpha(1);
    this.ribbonAnim.k = 0;
    this.tweens.add({ targets: this.ribbonAnim, k: 1, duration: 260, ease: 'Cubic.Out' });
    this.tweens.add({ targets: this.banner, scale: 1, duration: 300, ease: 'Back.Out' });
  }

  private drawRibbon() {
    const g = this.ribbon;
    g.clear();
    if (!this.banner.text || this.banner.alpha <= 0.01 || this.overlay) return;
    const top = this.banner.y - this.banner.displayHeight / 2 - 30;
    const bottom = this.sub.text ? this.sub.y + this.sub.displayHeight / 2 + 26 : this.banner.y + this.banner.displayHeight / 2 + 30;
    const w = W * this.ribbonAnim.k;
    const a = this.banner.alpha;
    g.fillStyle(0x0b0620, 0.72 * a);
    g.fillRect(W / 2 - w / 2, top, w, bottom - top);
    g.fillStyle(colorsHex.orange, a);
    g.fillRect(W / 2 - w / 2, top - 6, w, 6);
    g.fillRect(W / 2 - w / 2, bottom, w, 6);
    g.fillStyle(0xff4fa0, 0.6 * a);
    g.fillRect(W / 2 - w / 2, top + 4, w, 2);
    g.fillRect(W / 2 - w / 2, bottom - 6, w, 2);
  }

  private timeUp() {
    this.setState('timeup');
    for (const s of this.eShots) this.fizzle(s.spr);
    this.eShots = [];
    this.showBanner('じかんぎれ！');
    this.ctx.audio.sfx('gameover');
  }

  // ---------------- がめん（あそびかた・おみせ・コンティニュー） ----------------
  private clearOverlay() {
    for (const t of this.overlayTweens) t.remove();
    this.overlayTweens = [];
    if (this.overlay) {
      // 一度に全部こわすと 20〜30ms 止まるので、見えなくしてから 数フレームに分けて こわす（updateTrash）
      const c = this.overlay;
      c.setVisible(false);
      const kids = [...(c.list as Phaser.GameObjects.GameObject[])];
      c.exclusive = false; // はずした部品をシーンの表示にもどさない
      c.removeAll(false);
      this.trash.push(c, ...kids); // うしろから こわす＝部品が先、入れ物が最後
    }
    this.overlay = null;
    this.holdSpots = [];
    this.camOnly = [];
    this.setHudVisible(true);
    this.overlayBar = null;
    this.overlayCount = null;
  }

  private makeOverlay(): Phaser.GameObjects.Container {
    this.clearOverlay();
    // 前の場面から手をあげっぱなしでも、いきなり決定しない（一度さげてから）
    this.g = lockGesture(this.g);
    this.gFired = [false, false];
    const c = this.add.container(0, 0).setDepth(50);
    c.add(this.add.rectangle(W / 2, H / 2, W, H, 0x0b0f2a, 0.82));
    const bg = this.add.graphics();
    bg.fillGradientStyle(0x0b0f33, 0x0b0f33, 0x1e0b33, 0x1e0b33, 0.94, 0.94, 0.94, 0.94);
    bg.fillRect(0, 0, W, H);
    c.add(bg);
    this.setHudVisible(false);
    this.overlayBar = this.add.graphics();
    c.add(this.overlayBar);
    this.overlay = c;
    return c;
  }

  private loop(cfg: Phaser.Types.Tweens.TweenBuilderConfig) {
    this.overlayTweens.push(this.tweens.add({ yoyo: true, repeat: -1, ease: 'Sine.InOut', ...cfg }));
  }

  private updateOverlayBar(r: number) {
    if (!this.overlayBar) return;
    const g = this.overlayBar;
    g.clear();
    g.fillStyle(0x000000, 0.4);
    g.fillRoundedRect(W / 2 - 404, H - 94, 808, 32, 16);
    g.fillStyle(colorsHex.navyLight, 1);
    g.fillRoundedRect(W / 2 - 400, H - 90, 800, 24, 12);
    const w = Math.max(24, 800 * Phaser.Math.Clamp(r, 0, 1));
    g.fillStyle(colorsHex.orange, 1);
    g.fillRoundedRect(W / 2 - 400, H - 90, w, 24, 12);
    g.fillStyle(0xffffff, 0.35);
    g.fillRoundedRect(W / 2 - 396, H - 87, w - 8, 7, 4);
  }

  private txt(x: number, y: number, s: string, size: number, color: string = colors.white, font: string = fonts.body) {
    return this.add
      .text(x, y, s, {
        fontFamily: font,
        fontSize: `${size}px`,
        fontStyle: font === fonts.body ? '800' : 'normal',
        color,
        align: 'center',
        stroke: '#0b0620',
        strokeThickness: Math.round(size / 9),
      })
      .setOrigin(0.5);
  }

  // かざりの ついた パネル
  private panel(x: number, y: number, w: number, h: number, accent: number, r = 36) {
    const g = this.add.graphics();
    g.fillStyle(0x000000, 0.35);
    g.fillRoundedRect(x + 8, y + 12, w, h, r);
    g.fillStyle(0x17153f, 1);
    g.fillRoundedRect(x, y, w, h, r);
    g.fillStyle(0x221e58, 1);
    g.fillRoundedRect(x + 8, y + 8, w - 16, h * 0.45, { tl: r - 8, tr: r - 8, bl: 12, br: 12 });
    g.lineStyle(6, accent, 1);
    g.strokeRoundedRect(x, y, w, h, r);
    g.lineStyle(2, 0xffffff, 0.15);
    g.strokeRoundedRect(x + 8, y + 8, w - 16, h - 16, r - 8);
    return g;
  }

  private keyCap(x: number, y: number, w: number, label: string): Phaser.GameObjects.GameObject[] {
    const g = this.add.graphics();
    g.fillStyle(0x3a4466, 1);
    g.fillRoundedRect(x - w / 2, y - 50 + 12, w, 100, 18);
    g.fillStyle(0xffffff, 1);
    g.fillRoundedRect(x - w / 2, y - 50, w, 100, 18);
    g.fillStyle(0xdfe6f5, 1);
    g.fillRoundedRect(x - w / 2 + 6, y + 18, w - 12, 24, 12);
    const t = this.add
      .text(x, y, label, { fontFamily: fonts.body, fontSize: '52px', fontStyle: '800', color: colors.navy, align: 'center' })
      .setOrigin(0.5);
    return [g, t];
  }

  private showHowto() {
    this.setState('howto');
    const c = this.makeOverlay();
    const title = this.txt(W / 2, 92, 'ビッティシューター', 96, colors.orange, fonts.retro);
    c.add(title);
    this.loop({ targets: title, scale: { from: 1, to: 1.04 }, duration: 600 });
    // てき と「やっつけろ」
    const foes = ['tag0', 'bill0', 'coin0'].map((k, i) => this.add.image(W / 2 - 470 + i * 90, 182, k).setScale(0.55));
    foes.forEach((f, i) => {
      c.add(f);
      this.loop({ targets: f, y: 172, duration: 380, delay: i * 120 });
    });
    c.add(this.txt(W / 2 + 90, 184, 'インフレぐんだんを やっつけろ！', 46, colors.white));
    const xs = [380, 960, 1540];
    const heads = ['うごく', 'うつ', 'いなずまビーム'];
    xs.forEach((x, i) => {
      c.add(this.panel(x - 270, 236, 540, 634, i === 2 ? 0xffe066 : colorsHex.orange, 40));
      const badge = this.add.graphics();
      badge.fillStyle(i === 2 ? 0xffe066 : colorsHex.orange, 1);
      badge.fillCircle(x - 220, 280, 32);
      c.add(badge);
      c.add(this.txt(x - 220, 280, String(i + 1), 40, colors.navy, fonts.retro).setStroke('#000', 0));
      c.add(this.txt(x + 24, 282, heads[i], 54, i === 2 ? '#FFE066' : colors.white));
      // した半分：キーボード ｜ カメラ
      const g = this.add.graphics();
      g.lineStyle(3, 0xffffff, 0.14);
      g.lineBetween(x - 240, 548, x + 240, 548);
      g.lineBetween(x, 572, x, 820);
      c.add(g);
      c.add(this.txt(x - 135, 580, 'キーボード', 26, '#AFC3FF'));
      c.add(this.txt(x + 135, 580, 'カメラ', 26, '#AFC3FF'));
    });

    // 1. うごく：やじるし ／ からだごと よこへ
    const [x1, x2, x3] = xs;
    const b1 = this.add.image(x1, 430, 'bitty').setScale(0.62);
    c.add(b1);
    this.loop({ targets: b1, x: { from: x1 - 110, to: x1 + 110 }, duration: 900 });
    c.add(this.keyCap(x1 - 190, 680, 90, '◀'));
    c.add(this.keyCap(x1 - 80, 680, 90, '▶'));
    const f1 = this.add.image(x1 + 135, 700, 'g_fig').setScale(0.6);
    c.add(f1);
    this.loop({ targets: f1, x: { from: x1 + 105, to: x1 + 165 }, duration: 900 });
    c.add(this.txt(x1 + 30, 700, '◀', 34, colors.orangeLight));
    c.add(this.txt(x1 + 240, 700, '▶', 34, colors.orangeLight));
    c.add(this.txt(x1 - 135, 790, 'やじるし', 36));
    c.add(this.txt(x1 + 135, 805, 'からだごと\nよこに うごく', 32));

    // 2. うつ：スペース ながおし ／ じどうで うつ
    const bolts = [-80, 0, 80].map((dx) => this.add.image(x2 + dx, 420, 'bolt').setScale(1.6).setRotation(dx * 0.004));
    bolts.forEach((b, i) => {
      c.add(b);
      this.overlayTweens.push(
        this.tweens.add({ targets: b, y: { from: 440, to: 330 }, alpha: { from: 1, to: 0 }, duration: 700, delay: i * 120, repeat: -1 }),
      );
    });
    c.add(this.add.image(x2, 480, 'bitty').setScale(0.5));
    const ks = this.keyCap(x2 - 135, 680, 230, 'スペース');
    c.add(ks);
    this.loop({ targets: ks, y: '+=6', duration: 180 });
    c.add(this.txt(x2 - 135, 790, 'ながおし', 36));
    c.add(this.add.image(x2 + 135, 700, 'g_fig').setScale(0.6));
    const auto = this.txt(x2 + 215, 612, 'じどう！', 30, '#FFE066').setRotation(0.18);
    c.add(auto);
    this.loop({ targets: auto, scale: 1.12, duration: 300 });
    c.add(this.txt(x2 + 135, 805, 'たってるだけで\nうてる', 30));

    // 3. いなずまビーム：X ／ てを あたまの うえに
    const beam = this.add.graphics();
    c.add(beam);
    this.drawBolt(beam, x3, 470, 320, 1);
    this.loop({ targets: beam, alpha: { from: 1, to: 0.35 }, duration: 140 });
    c.add(this.add.image(x3, 485, 'bitty').setScale(0.5));
    c.add(this.keyCap(x3 - 135, 680, 110, 'X'));
    c.add(this.txt(x3 - 135, 790, 'たまったら', 36));
    const fa = this.add.image(x3 + 135, 700, 'g_fig').setScale(0.6);
    const fb = this.add.image(x3 + 135, 700, 'g_figR').setScale(0.6);
    c.add(fa);
    c.add(fb);
    this.overlayTweens.push(
      this.tweens.add({ targets: fb, alpha: { from: 0, to: 1 }, duration: 80, hold: 700, repeatDelay: 600, yoyo: true, repeat: -1 }),
    );
    c.add(this.txt(x3 + 135, 805, 'てを あたまの\nうえに あげる', 32, '#FFE066'));

    // カメラがあるときだけ：手をあげると すぐ スタート
    this.gestureSpot(c, W / 2 - 330, 922, 2, 0.42);
    const go = this.txt(W / 2 + 40, 922, 'てを あげると すぐ スタート！', 44, colors.orangeLight);
    c.add(go);
    this.camOnly.push(go);
    this.ctx.audio.sfx('ok');
  }

  // 身振りで えらぶ場所（手のアイコン＋まわりに ためゲージ）。カメラがあるときだけ見える
  private gestureSpot(c: Phaser.GameObjects.Container, x: number, y: number, side: 0 | 1 | 2, scale = 0.6, label?: string) {
    const hand = this.add.image(x, y, 'g_hand').setScale(scale);
    c.add(hand);
    this.camOnly.push(hand);
    this.loop({ targets: hand, y: y - 10, duration: 420 });
    this.holdSpots.push({ x, y, side, r: (62 * scale) / 0.55 });
    if (label) {
      const t = this.txt(x, y + 82, label, 28, colors.orangeLight);
      c.add(t);
      this.camOnly.push(t);
    }
  }

  // ギザギザの いなずま（x のまわりを y0 → y1 へ）
  private drawBolt(g: Phaser.GameObjects.Graphics, x: number, y0: number, y1: number, k: number, seed = 1) {
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280 - 0.5) * 2;
    const pts: { x: number; y: number }[] = [];
    const n = Math.max(3, Math.round(Math.abs(y0 - y1) / 38));
    for (let i = 0; i <= n; i++) pts.push({ x: x + (i === 0 || i === n ? 0 : rnd() * 26 * k), y: y0 + ((y1 - y0) * i) / n });
    const line = (w: number, col: number, a: number) => {
      g.lineStyle(w, col, a);
      g.beginPath();
      g.moveTo(pts[0].x, pts[0].y);
      for (const p of pts.slice(1)) g.lineTo(p.x, p.y);
      g.strokePath();
    };
    line(54 * k, 0xf7931a, 0.28);
    line(26 * k, 0xffe066, 0.7);
    line(9 * k, 0xffffff, 1);
  }

  private item(id: string): PricingItem {
    // 金額は必ず meta.pricing から読む（管理画面の上書きが入る）
    return this.game_.meta.pricing.items!.find((i) => i.id === id)!;
  }

  private openShop(next: 'wave' | 'boss') {
    this.shopNext = next;
    this.setState('shop');
    const it = this.item('rapid');
    const c = this.makeOverlay();
    c.add(this.txt(W / 2, 120, next === 'wave' ? 'スタートの まえに…' : 'ボスが くるぞ！', 76, next === 'wave' ? colors.orangeLight : '#FF4D5E'));
    c.add(this.panel(W / 2 - 560, 210, 1120, 520, 0xffe066, 40));
    c.add(this.txt(W / 2, 290, '⚡ ライトニングれんしゃ ⚡', 72, '#FFE066'));
    // 3ほうこうに うてる絵
    for (const [dx, rot] of [
      [-150, -0.45],
      [0, 0],
      [150, 0.45],
    ]) {
      for (let k = 0; k < 2; k++) {
        const b = this.add.image(W / 2 - 250 + dx * (0.6 + k * 0.5), 470 - k * 70, 'bolt').setScale(1.6).setRotation(rot);
        c.add(b);
        this.loop({ targets: b, alpha: 0.4, duration: 200 + k * 80 });
      }
    }
    c.add(this.add.image(W / 2 - 250, 590, 'bitty').setScale(0.5));
    c.add(this.txt(W / 2 + 230, 470, `${RAPID_SECONDS}びょうかん\n3ほうこうに\nたくさん うてる！`, 54));
    const price = this.txt(W / 2 + 230, 660, `${it.sats} sats`, 68, colors.orange, fonts.retro);
    c.add(price);
    this.loop({ targets: price, scale: 1.08, duration: 450 });
    // ボタンの案内
    c.add(this.keyCap(W / 2 - 520, 850, 110, 'X'));
    c.add(this.txt(W / 2 - 300, 850, 'かう', 60, '#FFE066'));
    c.add(this.keyCap(W / 2 + 130, 850, 300, 'スペース'));
    c.add(this.txt(W / 2 + 420, 850, next === 'wave' ? 'スタート' : 'たたかう', 60));
    this.gestureSpot(c, W / 2 - 160, 836, 0, 0.55, 'ひだりてを あげる');
    this.gestureSpot(c, W / 2 + 610, 836, 1, 0.55, 'みぎてを あげる');
    this.overlayCount = this.txt(W - 120, 170, '', 96, colors.white, fonts.retro);
    c.add(this.overlayCount);
    this.ctx.audio.sfx('ok');
  }

  private uiMove() {
    if (isPaused() || this.busy) return;
    if (this.state === 'shop' || this.state === 'continue') this.ctx.audio.sfx('move');
  }

  private leaveShop() {
    if (this.state !== 'shop') return;
    this.clearOverlay();
    this.ctx.audio.sfx('ok');
    if (this.shopNext === 'wave') this.startWave(0);
    else this.startBoss();
  }

  // ① 区切りで払う：ライトニングれんしゃ（開始前／ボス戦の前）
  private async buyRapid() {
    if (this.busy || this.state !== 'shop') return;
    const it = this.item('rapid');
    this.busy = true;
    this.game_.pause(); // 支払いQRを出す前に必ず pause
    let paid = false;
    try {
      await this.ctx.pay.request({ sats: it.sats, reason: 'item', itemId: it.id });
      paid = true;
    } catch {
      /* キャンセル・期限切れ：元の状態で再開 */
    }
    this.busy = false;
    if (this.destroyed) return;
    this.game_.resume();
    if (paid) {
      this.rapidLeft = RAPID_SECONDS;
      this.ctx.audio.sfx('paid');
      this.leaveShop();
    } else {
      this.stateT = Math.min(this.stateT, SHOP_SECONDS - 3); // 戻ってきたら少し考える時間を残す
    }
  }

  private gameOver() {
    this.ctx.audio.sfx('gameover');
    this.allies.forEach((a) => a.spr.destroy());
    this.allies = [];
    const price = this.game_.meta.pricing.continue;
    if (price === undefined || this.continues >= CONTINUE_MAX) {
      this.setState('timeup');
      this.showBanner('ゲームオーバー');
      this.endKind = 'gameover';
      return;
    }
    this.setState('continue');
    this.continueLeft = CONTINUE_SECONDS;
    const c = this.makeOverlay();
    c.add(this.txt(W / 2, 190, 'やられちゃった…', 84, colors.red));
    const b = this.add.image(W / 2, 400, 'bitty').setScale(0.8).setRotation(0.25);
    c.add(b);
    this.loop({ targets: b, rotation: -0.15, duration: 700 });
    c.add(this.txt(W / 2, 590, 'コンティニュー する？', 88));
    c.add(this.txt(W / 2, 700, this.boss ? 'ボスせんから つづきが できるよ' : 'いまの ばしょから つづきが できるよ', 50, colors.orangeLight));
    c.add(this.keyCap(W / 2 - 340, 860, 300, 'スペース'));
    c.add(this.txt(W / 2 + 160, 860, `つづける（${price} sats）`, 56));
    this.gestureSpot(c, W / 2 + 560, 846, 2, 0.55, 'てを あげる');
    this.overlayCount = this.txt(W - 140, 180, '', 120, colors.white, fonts.retro);
    c.add(this.overlayCount);
  }

  // ① 区切りで払う：コンティニュー（ボス戦でやられたらボス戦から再開）
  private async doContinue() {
    if (this.busy || this.state !== 'continue') return;
    const price = this.game_.meta.pricing.continue!;
    this.busy = true;
    this.game_.pause();
    let paid = false;
    try {
      await this.ctx.pay.request({ sats: price, reason: 'continue' });
      paid = true;
    } catch {
      /* キャンセル・期限切れ */
    }
    this.busy = false;
    if (this.destroyed) return;
    this.game_.resume();
    if (!paid) {
      this.continueLeft = Math.max(this.continueLeft, 4);
      return;
    }
    this.continues++;
    this.beamCharge = 1;
    this.ctx.audio.sfx('paid');
    this.clearOverlay();
    this.lives = LIVES;
    this.playLeft = Math.max(this.playLeft, CONTINUE_TIME);
    this.eShots.forEach((s) => s.spr.destroy());
    this.eShots = [];
    for (const p of this.players) {
      p.invuln = INVULN + 1;
      p.spr.setAlpha(1);
    }
    if (!this.boss) this.fy = Math.min(this.fy, this.formationTop()); // 隊列をおしもどして立て直しやすく
    this.setState('play');
    this.flash('つづきから！');
  }

  // ---------------- けっか ----------------
  private showResult(kind: 'win' | 'timeup' | 'gameover') {
    if (this.state === 'result' || this.state === 'end') return;
    this.endKind = kind;
    this.withdrawAll(); // 結果画面では観客課金の品を下げる
    this.banner.setText('');
    this.sub.setText('');
    this.setState('result');
    const c = this.makeOverlay();
    const win = kind === 'win';
    const title = win ? 'まちを まもった！' : kind === 'timeup' ? 'じかんぎれ！' : 'ゲームオーバー';
    const sub = win ? 'インフレだいまおうを やっつけた！' : this.wave >= 2 ? 'ボスまで いけたね！ あと すこし！' : `ウェーブ ${this.wave + 1} まで いけたよ！`;
    const b = this.add.image(W / 2 - 520, 200, 'bitty').setScale(0.62).setRotation(win ? 0 : 0.2);
    c.add(b);
    this.loop({ targets: b, y: win ? 180 : 206, rotation: win ? 0.08 : 0.1, duration: win ? 380 : 900 });
    c.add(this.txt(W / 2 + 80, 160, title, 96, win ? colors.orange : colors.white, fonts.retro));
    c.add(this.txt(W / 2 + 80, 252, sub, 44, colors.orangeLight));
    // スコア（数え上げ）
    c.add(this.panel(W / 2 - 560, 320, 1120, 300, win ? 0xffe066 : colorsHex.orange, 40));
    c.add(this.txt(W / 2, 372, 'スコア', 40, '#AFC3FF'));
    this.resultShown = -1;
    this.resultScore = this.txt(W / 2, 490, '0', 150, colors.white, fonts.retro).setShadow(0, 6, '#000', 0, true, true);
    c.add(this.resultScore);
    // きろく 3つ
    const stats: [string, string][] = [
      ['たおした てき', `${this.kills}`],
      ['さいだい コンボ', `${this.maxCombo}`],
      ['さいだい ばいりつ', `×${this.maxMult}`],
    ];
    stats.forEach(([k, v], i) => {
      const x = W / 2 + (i - 1) * 380;
      const o1 = this.txt(x, 690, k, 34, '#AFC3FF');
      const o2 = this.txt(x, 752, v, 64, colors.orangeLight, fonts.retro);
      o1.setAlpha(0);
      o2.setAlpha(0);
      c.add([o1, o2]);
      this.overlayTweens.push(this.tweens.add({ targets: [o1, o2], alpha: 1, delay: 1900 + i * 180, duration: 220 }));
    });
    // ランキングの位置（あとから入る）
    this.resultRank = this.txt(W / 2, 852, '', 50, '#7CF0A8');
    c.add(this.resultRank);
    const score = this.score;
    this.ctx.ranking
      .top(10)
      .then((top) => {
        if (this.destroyed || !this.resultRank?.active) return;
        const pos = top.filter((e) => e.score > score).length + 1;
        if (score > 0 && pos <= 10) this.resultRank.setText(pos === 1 ? 'きょうの 1い！ すごい！' : `きょうの ${pos}い！`);
        else if (top.length >= 10) this.resultRank.setText(`10いまで あと ${(top[9].score - score + 1).toLocaleString('en-US')}てん！ もういっかい！`).setColor(colors.orangeLight);
        else this.resultRank.setText(this.tip());
      })
      .catch(() => this.resultRank?.active && this.resultRank.setText(this.tip()));
    // つぎへ
    const next = this.txt(W / 2, 950, this.camOn ? 'スペース か てを あげて つぎへ' : 'スペースで つぎへ', 36, '#AFC3FF');
    next.setAlpha(0);
    c.add(next);
    this.overlayTweens.push(this.tweens.add({ targets: next, alpha: 1, delay: RESULT_SKIP * 1000, duration: 300 }));
    this.ctx.audio.sfx(win ? 'highscore' : 'ok');
  }

  // つぎに遊ぶときのコツ（ランキングが取れないときなど）
  private tip(): string {
    if (this.maxMult <= 1) return 'satsを ひろうと スコアが ×5 まで ふえるよ！';
    if (this.beams === 0) return this.camOn ? 'てを あげると ⚡いなずまビーム！' : 'X で ⚡いなずまビーム！';
    if (this.maxCombo < 5) return 'つづけて たおすと コンボ ボーナス！';
    return 'もういっかい ちょうせんしてね！';
  }

  private async finish() {
    if (this.state === 'end') return;
    const fromResult = this.state === 'result';
    this.setState('end');
    if (!fromResult) {
      this.clearOverlay();
      this.showBanner('おしまい！', `スコア ${this.score}`);
    } else this.overlayBar?.clear();
    this.withdrawAll();
    await this.ctx.ranking.submit(this.score, { wave: this.wave + 1, cleared: this.boss?.dying ? true : false });
    if (this.destroyed) return;
    this.ctx.exit({ score: this.score });
  }

  // ---------------- 観客課金（② ctx.spectator） ----------------
  private offerSpectator() {
    if (this.spectatorOffered || this.destroyed) return;
    this.spectatorOffered = true;
    const sp = this.ctx.spectator;
    const ally = this.item('ally');
    sp.offer({ itemId: ally.id, label: ally.label, sats: ally.sats, icon: '🛩️' });
    this.specOffs.push(sp.on(ally.id, (e) => this.spawnAlly(e.name)));
    if (!this.boss) {
      const enemy = this.item('enemy');
      sp.offer({ itemId: enemy.id, label: enemy.label, sats: enemy.sats, icon: '👾' });
      this.enemyOffered = true;
      this.specOffs.push(sp.on(enemy.id, (e) => this.addEnemyRow(e.name)));
    }
  }

  // ボス戦中は「てきを おくる」を取り下げる（受け付けても出す場所がないので）
  private withdrawEnemyItem() {
    if (!this.enemyOffered) return;
    this.enemyOffered = false;
    this.ctx.spectator.withdraw('enemy');
  }

  private withdrawAll() {
    this.specOffs.forEach((f) => f());
    this.specOffs = [];
    if (!this.spectatorOffered) return;
    this.spectatorOffered = false;
    this.ctx.spectator.withdraw('ally');
    this.withdrawEnemyItem();
  }

  // 2台目のゲームパッドで決定を押すと 2P が途中参加（残機は2人で共有）
  private join2P() {
    if (this.players.length > 1) return;
    if (!['intro', 'play', 'clear', 'bossIntro'].includes(this.state)) return;
    const p = this.makePlayer(1);
    p.invuln = INVULN;
    this.players.push(p);
    this.toast('2Pが さんかした！');
    this.ctx.audio.sfx('ok');
  }

  // ---------------- カメラの身振り ----------------
  // index.ts から毎フレーム呼ばれる（開発中は合成フレームも）。止まっている間・支払い中は無視する
  onCameraFrame(f: CameraFrame) {
    if (this.destroyed || isPaused() || this.busy) return;
    const now = performance.now();
    const dt = this.gLastT ? Phaser.Math.Clamp((now - this.gLastT) / 1000, 0, 0.1) : 1 / 30;
    this.gLastT = now;
    this.camOn = true;
    this.camFrame = f;
    this.g = stepGesture(this.g, f, dt);
    if (this.g.fired[0]) this.gFired[0] = true;
    if (this.g.fired[1]) this.gFired[1] = true;
  }

  setCameraVideo(v: HTMLVideoElement | null) {
    this.camVideo = v;
  }

  private gestTargetX() {
    return 80 + this.g.x * (W - 160);
  }

  private createGestureUi() {
    this.gestG = this.add.graphics().setDepth(13);
    this.gestUI = this.add.graphics().setDepth(56);
    this.beamHint = this.add
      .text(0, 0, '', {
        fontFamily: fonts.body,
        fontStyle: '800',
        fontSize: '34px',
        color: '#FFE066',
        stroke: '#1a0f2e',
        strokeThickness: 8,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(14)
      .setVisible(false);
    if (this.textures.exists('bs_cam')) this.textures.remove('bs_cam');
    this.camTex = this.textures.createCanvas('bs_cam', CAM_W, CAM_H);
    this.camFrameG = this.add.graphics().setDepth(57).setVisible(false);
    this.camImg = this.add.image(0, 0, 'bs_cam').setOrigin(0).setDepth(57.5).setVisible(false);
    this.camLabel = this.add
      .text(0, 0, '', { fontFamily: fonts.body, fontStyle: '800', fontSize: '26px', color: colors.white, stroke: '#0b0620', strokeThickness: 6 })
      .setOrigin(0, 0)
      .setDepth(58)
      .setVisible(false);
  }

  private updateGesture() {
    if (this.beam && this.state !== 'play') this.updateBeam(0); // プレイ以外になったらビームを消す
    const on = this.camOn;
    const g = this.g;
    // カメラの小さなプレビュー（プレイ中は左上のスコアの下、説明画面では左下）
    // （プレイ中は てきを かくさないよう 小さめ・少しすける）
    const k = this.overlay ? 1 : 0.75;
    const cw = CAM_W * k;
    const ch = CAM_H * k;
    const px = 24;
    const py = this.overlay ? H - 24 - ch : 200;
    this.camImg.setVisible(on).setPosition(px, py).setScale(k).setAlpha(this.overlay ? 1 : 0.85);
    this.camFrameG.setVisible(on);
    this.camLabel.setVisible(on).setPosition(px + 8, py + 4).setScale(k);
    for (const o of this.camOnly) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(on);
    if (on) {
      const fg = this.camFrameG;
      fg.clear();
      fg.fillStyle(0x000000, 0.45);
      fg.fillRoundedRect(px - 5, py - 5 + 6, cw + 10, ch + 10, 12);
      fg.fillStyle(g.present ? 0x2ecc71 : 0x6b7398, this.overlay ? 1 : 0.85);
      fg.fillRoundedRect(px - 5, py - 5, cw + 10, ch + 10, 12);
      this.camLabel.setText(g.present ? 'カメラ OK！' : 'カメラの まえに たってね');
      setColorIf(this.camLabel, g.present ? '#7CF0A8' : colors.white);
      this.drawCamPreview();
    }

    // えらぶゲージ（手のアイコンのまわり）
    const ui = this.gestUI;
    ui.clear();
    if (on && this.overlay) {
      for (const sp of this.holdSpots) {
        const v = sp.side === 2 ? maxHold(g) : g.hold[sp.side];
        ui.lineStyle(12, 0x000000, 0.35);
        ui.strokeCircle(sp.x, sp.y, sp.r);
        if (v > 0) {
          ui.lineStyle(10, v > 0.66 ? 0xffe066 : colorsHex.orange, 1);
          ui.beginPath();
          ui.arc(sp.x, sp.y, sp.r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * v);
          ui.strokePath();
        }
      }
    }

    // ゲームの中：ねらいの印 ＋ いなずまビームの ためゲージ
    const gg = this.gestG;
    gg.clear();
    const world = ['intro', 'play', 'clear', 'bossIntro'].includes(this.state) && !this.overlay && this.lives > 0;
    this.beamHint.setVisible(false);
    if (!world) return;
    const p = this.players[0];
    if (g.present && this.kbClaim === null) {
      const tx = this.gestTargetX();
      gg.fillStyle(0x7ae7ff, 0.55);
      gg.fillTriangle(tx - 14, GROUND_Y + 4, tx + 14, GROUND_Y + 4, tx, GROUND_Y - 14);
    }
    const full = this.beamCharge >= 1;
    const cy = PLAYER_Y + 4;
    gg.lineStyle(7, 0x000000, 0.3);
    gg.strokeCircle(p.x, cy, 80);
    gg.lineStyle(5, full ? 0xffe066 : 0x7ae7ff, full ? 0.65 + Math.sin(this.clock * 10) * 0.3 : 0.75);
    gg.beginPath();
    gg.arc(p.x, cy, 80, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * this.beamCharge);
    gg.strokePath();
    if (full && this.state === 'play') {
      this.beamHint
        .setText(g.present ? '✋ てを あげて ⚡ビーム！' : 'X で ⚡ビーム！')
        .setPosition(Phaser.Math.Clamp(p.x, 220, W - 220), PLAYER_Y + 108 + Math.sin(this.clock * 6) * 4)
        .setVisible(true);
    }
  }

  // プレビュー：鏡像の映像＋読みとった体（線）＋「ここより上に手」の線
  private drawCamPreview() {
    const tex = this.camTex;
    if (!tex) return;
    const c = tex.getContext();
    c.fillStyle = '#0b0f2a';
    c.fillRect(0, 0, CAM_W, CAM_H);
    const v = this.camVideo;
    if (v && v.readyState >= 2) {
      c.save();
      c.globalAlpha = 0.8;
      c.translate(CAM_W, 0);
      c.scale(-1, 1);
      c.drawImage(v, 0, 0, CAM_W, CAM_H);
      c.restore();
    }
    const g = this.g;
    const lm = this.camFrame?.person?.landmarks;
    if (lm && g.present) {
      const P = (i: number) => [lm[i].x * CAM_W, lm[i].y * CAM_H] as const;
      // 手をあげる線
      const hy = (g.headY - g.sw * GESTURE.UP_IN) * CAM_H;
      c.setLineDash([8, 6]);
      c.strokeStyle = 'rgba(255,224,102,0.85)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(0, hy);
      c.lineTo(CAM_W, hy);
      c.stroke();
      c.setLineDash([]);
      const bones = [
        [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
      ];
      c.lineCap = 'round';
      for (const [w, col] of [
        [7, 'rgba(10,8,30,0.8)'],
        [4, '#FFFFFF'],
      ] as const) {
        c.strokeStyle = col;
        c.lineWidth = w;
        c.beginPath();
        for (const [a, b] of bones) {
          if (lm[a].visibility < 0.4 || lm[b].visibility < 0.4) continue;
          c.moveTo(...P(a));
          c.lineTo(...P(b));
        }
        c.stroke();
      }
      const [nx, ny] = P(0);
      c.fillStyle = '#FFFFFF';
      c.beginPath();
      c.arc(nx, ny, Math.max(6, g.sw * CAM_W * 0.3), 0, Math.PI * 2);
      c.fill();
      ([15, 16] as const).forEach((idx, k) => {
        if (!g.wrist[k].ok) return;
        const [x, y] = P(idx);
        const up = g.raised[k];
        c.fillStyle = up ? '#FFE066' : '#F7931A';
        c.strokeStyle = '#1a0f2e';
        c.lineWidth = 3;
        c.beginPath();
        c.arc(x, y, up ? 12 : 9, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      });
    }
    tex.refresh();
  }

  // いなずまビーム：自機の真上を一直線に。通り道の てき・てきの弾を けしとばし、ボスには大ダメージ
  private fireBeam(p: Player) {
    this.beamCharge = 0;
    this.beams++;
    this.beamGfx?.destroy();
    this.beamGfx = this.add.graphics().setDepth(14).setBlendMode(Phaser.BlendModes.ADD);
    this.beam = { p, t: BEAM_TIME, hits: 0, seed: 1 };
    const fl = this.add.image(p.x, PLAYER_Y - 60, 'flare').setBlendMode(Phaser.BlendModes.ADD).setTint(0xffe066).setScale(1.8).setDepth(15);
    this.tweens.add({ targets: fl, scale: 0.3, alpha: 0, duration: 420, onComplete: () => fl.destroy() });
    const flash = this.add.rectangle(W / 2, H / 2, W, H, 0xfff6c8, 0.32).setDepth(35);
    this.tweens.add({ targets: flash, alpha: 0, duration: 260, onComplete: () => flash.destroy() });
    this.shake(BEAM_TIME * 1000, 0.006);
    p.squash = 1.6;
    this.ctx.audio.sfx('bs_beam');
  }

  // ビームが出ている間（BEAM_TIME 秒）：自機について動き、通り道の てき・てきの弾を けしとばす。ボスには BEAM_BOSS_HITS 回
  private updateBeam(dt: number) {
    const bm = this.beam;
    const gfx = this.beamGfx;
    if (!bm || !gfx) return;
    bm.t -= dt;
    if (bm.t <= 0 || this.state !== 'play' || !this.players.includes(bm.p)) {
      gfx.destroy();
      this.beamGfx = null;
      this.beam = null;
      return;
    }
    const x = bm.p.x;
    const y0 = PLAYER_Y - 60;
    const k = Math.min(1, bm.t / 0.15); // さいごに細くなって消える
    if (dt > 0) {
      gfx.clear();
      this.drawBolt(gfx, x, y0, -20, 1.5 * k, bm.seed++);
      this.drawBolt(gfx, x, y0, -20, 0.8 * k, bm.seed++ + 7);
    }
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (Math.abs(e.spr.x - x) < ENEMY_SIZE[e.kind].w / 2 + BEAM_HALF && e.spr.y < y0) this.killEnemy(e);
    }
    this.enemies = this.enemies.filter((e) => e.alive);
    for (const s of this.eShots) if (Math.abs(s.spr.x - x) < BEAM_HALF + 20 && s.spr.y < y0 + 20) this.fizzle(s.spr);
    this.eShots = this.eShots.filter((s) => s.spr.active);
    const b = this.boss;
    if (b && b.dying === 0 && Math.abs(b.spr.x - x) < 200) {
      // 出ている時間にあわせて少しずつ当てる（合計 BEAM_BOSS_HITS 回）
      const want = Math.ceil(BEAM_BOSS_HITS * (1 - bm.t / BEAM_TIME));
      while (bm.hits < want && b.hp > 0 && this.state === 'play') {
        bm.hits++;
        this.hitBoss(x + Phaser.Math.Between(-30, 30), b.spr.y + Phaser.Math.Between(40, 120));
      }
    }
  }

  // ---------------- HUD ----------------
  private hudPanel(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, h: number) {
    g.fillStyle(0x000000, 0.35);
    g.fillRoundedRect(x + 4, y + 8, w, h, 24);
    g.fillStyle(0x0b0f2c, 0.82);
    g.fillRoundedRect(x, y, w, h, 24);
    g.fillStyle(0xffffff, 0.06);
    g.fillRoundedRect(x + 6, y + 6, w - 12, h * 0.4, { tl: 20, tr: 20, bl: 8, br: 8 });
    g.lineStyle(3, colorsHex.orange, 0.9);
    g.strokeRoundedRect(x, y, w, h, 24);
  }

  private buildHud() {
    const objs: Phaser.GameObjects.GameObject[] = [];
    const g = this.add.graphics().setDepth(29);
    objs.push(g);
    this.hudPanel(g, 24, 18, 420, 116);
    this.hudPanel(g, W / 2 - 280, 18, 560, 84);
    this.hudPanel(g, W - 24 - 440, 18, 440, 116);
    const t = (x: number, y: number, size: number, color: string = colors.white, font: string = fonts.retro) => {
      const o = this.add.text(x, y, '', { fontFamily: font, fontSize: `${size}px`, color }).setDepth(30);
      if (font === fonts.body) o.setFontStyle('800');
      objs.push(o);
      return o;
    };
    t(50, 28, 26, colors.orangeLight, fonts.body).setText('スコア');
    const score = t(46, 54, 66, colors.orange).setShadow(0, 4, '#000', 0, true, true);
    t(W / 2 - 250, 42, 30, colors.orangeLight, fonts.body).setText('ウェーブ');
    const nodes = ['1', '2', 'ボス'].map((s, i) => t(W / 2 - 45 + i * 120, 60, s === 'ボス' ? 22 : 34, colors.white, s === 'ボス' ? fonts.body : fonts.retro).setOrigin(0.5).setText(s));
    t(W - 440, 28, 26, colors.orangeLight, fonts.body).setText('のこり');
    const time = t(W - 52, 46, 60, colors.white).setOrigin(1, 0).setShadow(0, 4, '#000', 0, true, true);
    time.setOrigin(1, 0.5).setY(76);
    const lives: Phaser.GameObjects.Image[] = [];
    for (let i = 0; i < LIVES; i++) {
      const img = this.add.image(W - 404 + i * 64, 84, 'bitty').setScale(0.22).setDepth(30);
      lives.push(img);
      objs.push(img);
    }
    const dyn = this.add.graphics().setDepth(29.5);
    objs.push(dyn);
    // ばいりつ バッジ
    const badgeG = this.add.graphics();
    badgeG.fillStyle(0x1e8a4c, 1);
    badgeG.fillRoundedRect(-62, -30, 124, 60, 30);
    badgeG.fillStyle(colorsHex.green, 1);
    badgeG.fillRoundedRect(-58, -30, 116, 52, 26);
    const multText = this.add.text(0, -4, '', { fontFamily: fonts.retro, fontSize: '42px', color: '#0B1530' }).setOrigin(0.5);
    const multBadge = this.add.container(372, 76, [badgeG, multText]).setDepth(31).setVisible(false);
    objs.push(multBadge);
    const rapid = t(40, 154, 34, '#FFE066', fonts.body).setStroke('#1a0f2e', 8);
    const bossName = t(W / 2, 128, 34, '#F7C531', fonts.body).setOrigin(0.5, 0).setStroke('#1a0f2e', 8);
    this.hud = { objs, dyn, score, multBadge, multText, rapid, time, lives, nodes, bossName, shownMult: 1 };
  }

  private setHudVisible(v: boolean) {
    if (!this.hud) return;
    for (const o of this.hud.objs) (o as unknown as Phaser.GameObjects.Components.Visible).setVisible(v);
    if (v) this.hud.multBadge.setVisible(this.mult > 1);
  }

  private updateHud(dt: number) {
    const h = this.hud;
    const g = h.dyn;
    g.clear();
    if (this.overlay) return;
    // スコア（くるくる ふえる）
    // 文字の描き直しは 1秒に20回まで（66px の文字を毎フレーム描き直すと、ときどき重い）
    this.scoreTextT -= dt;
    if (this.scoreTextT <= 0 || this.shownScore === this.score) {
      if (this.shownScore < this.score) {
        this.scoreTextT = 0.05;
        this.shownScore = Math.min(this.score, this.shownScore + Math.max(1, Math.ceil((this.score - this.shownScore) * 0.45)));
      } else this.shownScore = this.score;
      h.score.setText(String(this.shownScore).padStart(6, '0'));
    }
    // ばいりつ
    if (this.mult !== h.shownMult) {
      h.shownMult = this.mult;
      h.multBadge.setVisible(this.mult > 1);
      h.multText.setText(`×${this.mult}`);
      if (this.mult > 1) this.tweens.add({ targets: h.multBadge, scale: { from: 1.6, to: 1 }, duration: 300, ease: 'Back.Out' });
    }
    // ウェーブの すすみぐあい
    const cur = this.wave;
    for (let i = 0; i < 3; i++) {
      const x = W / 2 - 45 + i * 120;
      if (i < 2) {
        g.lineStyle(6, i < cur ? colorsHex.green : 0x3a3f66, 1);
        g.lineBetween(x + 30, 60, x + 90, 60);
      }
      const r = i === 2 ? 32 : 26;
      if (i < cur) g.fillStyle(colorsHex.green, 1);
      else if (i === cur) g.fillStyle(i === 2 ? 0xd0204a : colorsHex.orange, 1);
      else g.fillStyle(0x23284a, 1);
      g.fillCircle(x, 60, r);
      if (i === cur) {
        g.lineStyle(3, 0xffffff, 0.5 + Math.sin(this.clock * 6) * 0.4);
        g.strokeCircle(x, 60, r + 6);
      }
      setColorIf(h.nodes[i], i > cur ? '#7A80A8' : '#FFFFFF');
    }
    // のこり時間（バー＋あかく点滅）
    const sec = Math.ceil(this.playLeft);
    h.time.setText(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
    const low = sec <= 15;
    setColorIf(h.time, low ? (Math.floor(this.clock * 4) % 2 ? '#FF4D5E' : '#FFFFFF') : colors.white);
    const r = Phaser.Math.Clamp(this.playLeft / PLAY_LIMIT, 0, 1);
    g.fillStyle(0x000000, 0.5);
    g.fillRoundedRect(W - 444, 116, 400, 10, 5);
    g.fillStyle(low ? colorsHex.red : colorsHex.orange, 1);
    g.fillRoundedRect(W - 444, 116, Math.max(10, 400 * r), 10, 5);
    h.lives.forEach((img, i) => img.setVisible(i < this.lives).setY(84 + (i < this.lives ? Math.sin(this.clock * 3 + i) * 2 : 0)));
    // ライトニングれんしゃ
    if (this.rapidLeft > 0) {
      h.rapid.setText(`⚡れんしゃ ${Math.ceil(this.rapidLeft)}`);
      g.fillStyle(0x0b0f2c, 0.8);
      g.fillRoundedRect(24, 146, 420, 56, 20);
      g.fillStyle(0x000000, 0.5);
      g.fillRoundedRect(250, 168, 176, 14, 7);
      g.fillStyle(0xffe066, 1);
      g.fillRoundedRect(250, 168, (176 * this.rapidLeft) / RAPID_SECONDS, 14, 7);
    } else h.rapid.setText('');
    // ボスの たいりょく
    const b = this.boss;
    if (b && b.dying === 0 && this.state !== 'bossIntro') {
      const bw = 900;
      const x0 = W / 2 - bw / 2;
      const y0 = 172;
      g.fillStyle(0x0b0f2c, 0.85);
      g.fillRoundedRect(x0 - 16, 118, bw + 32, 92, 20);
      g.lineStyle(3, b.phase >= 2 ? colorsHex.red : 0xc978e2, 1);
      g.strokeRoundedRect(x0 - 16, 118, bw + 32, 92, 20);
      g.fillStyle(0x000000, 0.6);
      g.fillRoundedRect(x0, y0, bw, 26, 13);
      g.fillStyle(0xffffff, 0.85);
      g.fillRoundedRect(x0, y0, (bw * b.shownHp) / BOSS_HP, 26, 13);
      g.fillStyle(b.phase >= 2 ? colorsHex.red : b.phase === 1 ? 0xe0569a : 0xb04fd0, 1);
      g.fillRoundedRect(x0, y0, Math.max(13, (bw * b.hp) / BOSS_HP), 26, 13);
      g.fillStyle(0xffffff, 0.3);
      g.fillRoundedRect(x0 + 6, y0 + 4, Math.max(0, (bw * b.hp) / BOSS_HP - 12), 6, 3);
      g.fillStyle(0x0b0f2c, 1);
      g.fillRect(x0 + bw / 3 - 2, y0, 4, 26);
      g.fillRect(x0 + (bw * 2) / 3 - 2, y0, 4, 26);
      h.bossName.setText('インフレだいまおう');
    } else h.bossName.setText('');
  }

  // unmount から呼ばれる。入力の解除と観客課金の品を外す
  cleanup() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.withdrawAll();
    this.offs.forEach((f) => f());
    this.offs = [];
  }
}
