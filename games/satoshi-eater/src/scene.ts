// サトシイーター本体。
// 流れ：操作説明（絵）→ ショップ（スピードぐつ）→ よーい → プレイ（2分）⇄ やられ → コンティニュー？ → ランキング → ctx.exit()
// 時間はすべて update() の dt で数える（pause 中は update が呼ばれないので、おばけ・制限時間・HODLモードが止まる）
import Phaser from 'phaser';
import type { CameraFrame, CameraLandmark, GameContext, GameModule } from '@bg/types';
import { bittyUrl, colors, fonts } from '@bg/ui';
import { isPaused } from './index';
import { buildMaze, isWall, MAZES, type Maze } from './maze';
import { CHOMP_STEPS, makeSounds } from './sound';
import { createHold, createPointer, synthPoint, synthPose, type GDir, type PointerOut } from './gesture';
import { CamView, drawArrow, drawBadge, stickFigure } from './gestureUi';
import { DOT_SCALE, EXTRA_KIND, GHOST_KINDS, GHOST_TEX, POWER_SCALE, PUPIL_SIZE, ghostEyes, makeBackground, makeBitty, preloadBitty, makeMazeTexture, makeTextures, preloadArt, type GhostKind } from './textures';

const W = 1920;
const H = 1080;
const TILE = 48;
const BITTY_W = 70; // bittyくんの 画面での はば（当たり判定とは関係ない）
const PLAY_MS = 120_000; // 制限時間2分
const HODL_MS = 8_000; // ₿ を食べたときの HODLモード
const CONTINUE_MS = 10_000;
const SHOP_MS = 6_000;
const HOWTO_MS = 3_500;
const HOWTO_CAM_MS = 6_500; // カメラがあるときは 身振りの絵も読めるように長め（てを あげれば すぐ始まる）
const READY_MS = 1_600;
const SHOES_MS = 30_000; // スピードぐつ：最初の30秒
const EXTRA_GHOST_MS = 10_000; // 観客が呼んだおばけは10秒で消える
const MAX_EXTRA = 2; // 観客が呼んだおばけは同時に2匹まで
const START_LIVES = 3;
const PLAYER_SPEED = 6.2; // マス/秒
const SHOES_BONUS = 1.4;
// おばけが家から出てくるまで（子どもでも遊べるように ゆっくり）
// 2026-11-26 ボットで測って調整（scratchpad の se-bots）：初心者ボットが 7〜10秒で つかまることがあったので 少し遅く
const HOUSE_WAIT = [1000, 4000, 7500, 11000];
const SCATTER_MS = 6_000; // ライフの はじめの数秒は おばけが すみっこへ向かう
const WARMUP_SCATTER_MS = 11_000; // 1面の さいしょの ライフだけは長め（遊び方を覚える時間。ほぼ つかまらない）
const RUSH_MS = 30_000; // のこり30秒で ラストスパート（sats 2ばい・おばけ少し速い）
const CORNER_SLACK = 0.42; // 曲がり角の手前・少し行きすぎでも 曲がれる（マス）
const DYING_MS = 1900;

type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: Dir[] = ['up', 'left', 'down', 'right'];
const DV: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const OPP: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };

type State = 'howto' | 'shop' | 'ready' | 'play' | 'dying' | 'clear' | 'continue' | 'end';

interface Mover {
  x: number; // マス単位（整数がマスの中心）
  y: number;
  dir: Dir | null;
}

interface Ghost extends Mover {
  kind: GhostKind;
  idx: number; // 0 追いかけ ／ 1 先回り ／ 2 気まぐれ ／ 3 うろうろ ／ -1 観客が呼んだ
  mode: 'house' | 'leaving' | 'active' | 'eyes' | 'entering';
  wait: number; // 家から出るまでの ms
  slotX: number;
  weak: boolean;
  life: number; // 観客が呼んだおばけの残り ms
  look: Dir;
  view: Phaser.GameObjects.Container;
  glow: Phaser.GameObjects.Image;
  body: Phaser.GameObjects.Image;
  pupils: Phaser.GameObjects.Image[];
}

interface Power {
  x: number;
  y: number;
  box: Phaser.GameObjects.Container;
}

const hex = (s: string) => parseInt(s.slice(1), 16);

export class MainScene extends Phaser.Scene {
  private maze!: Maze;
  private stage = 0;
  private ox = 0;
  private oy = 0;
  private tile = TILE; // 1マスの大きさ（迷路の行数で変わる）
  private mazeImg: Phaser.GameObjects.Image | null = null;
  private leds: { im: Phaser.GameObjects.Image; x: number; y: number }[] = [];
  private door!: Phaser.GameObjects.Graphics;
  private dots = new Map<string, Phaser.GameObjects.Image>();
  private dotList: { im: Phaser.GameObjects.Image; ph: number }[] = [];
  private dotTotal = 0;
  private powers: Power[] = [];
  private ghosts: Ghost[] = [];
  private player: Mover = { x: 0, y: 0, dir: null };
  private nextDir: Dir | null = null;
  private face: Dir = 'right';
  private bitty!: Phaser.GameObjects.Image;
  private bittyGlow!: Phaser.GameObjects.Image;
  private rx = 0; // 表示用の位置（曲がり角のスナップを なめらかに見せる）
  private ry = 0;

  private state: State = 'howto';
  private stateMs = HOWTO_MS;
  private score = 0;
  private shownScore = 0;
  private lives = START_LIVES;
  private timeLeft = PLAY_MS;
  private playMs = 0; // このステージで遊んだ時間（おばけが だんだん速くなる）
  private lifeMs = 0; // このライフで遊んだ時間
  private hodlMs = 0;
  private combo = 0;
  private shoesMs = 0;
  private hitStopMs = 0;
  private clock = 0; // 見た目のアニメ用（pause で止まる）
  private chompIdx = 0;
  private lastDotMs = -9999;
  private trailMs = 0;
  private rush = false;
  private catcher: Ghost | null = null;
  private busy = false; // 支払い中
  private destroyed = false;
  private pending: ('drop-btc' | 'call-ghost')[] = []; // 観客の支払い（プレイ中に反映する）
  private offered = false;
  private offs: (() => void)[] = [];

  // 身振り（カメラ）
  private camOn = false; // カメラが動いている（開発時は合成フレームでも）
  private camFrame: CameraFrame | null = null;
  private camFrameAt = 0;
  private synthetic = false;
  private pointer = createPointer();
  private hold = createHold((d) => this.holdNeed(d));
  private gest: PointerOut | null = null;
  private lastGestDir: GDir | null = null;
  private camView!: CamView;
  private gestWorld!: Phaser.GameObjects.Graphics; // bittyくんの となりの矢印
  private gestHud!: Phaser.GameObjects.Graphics; // 右の列の 大きな矢印
  private gestHudText!: Phaser.GameObjects.Text;
  private gestMenu!: Phaser.GameObjects.Container; // あそびかた・おみせ・コンティニューの 身振りの えらびかた
  private gestMenuG!: Phaser.GameObjects.Graphics;
  private gestBadges: { d: GDir; x: number; y: number; r: number; color: number }[] = [];
  private hintBox!: Phaser.GameObjects.Container; // 右の列の ₿ の説明（カメラのときは カメラの表示に入れかえる）

  // 画面
  private hudScore!: Phaser.GameObjects.Text;
  private hudStage!: Phaser.GameObjects.Text;
  private hudTime!: Phaser.GameObjects.Text;
  private hudRing!: Phaser.GameObjects.Graphics;
  private hudLeft!: Phaser.GameObjects.Text;
  private hudBar!: Phaser.GameObjects.Graphics;
  private hudLives: Phaser.GameObjects.Image[] = [];
  private hudStatus!: Phaser.GameObjects.Graphics;
  private hudStatusText!: Phaser.GameObjects.Text;
  private rosterIcons: { im: Phaser.GameObjects.Image; k: GhostKind; pupils: Phaser.GameObjects.Image[] }[] = [];
  private overlay!: Phaser.GameObjects.Container;
  private center!: Phaser.GameObjects.Text;
  private toastBox!: Phaser.GameObjects.Container;
  private toastText!: Phaser.GameObjects.Text;
  private toastBg!: Phaser.GameObjects.Graphics;
  private toastMs = 0;
  private toastQueue: [string, number][] = [];
  private sidePanels!: Phaser.GameObjects.Container;
  private edge!: Phaser.GameObjects.Image; // ラストスパート・HODL の画面のふち
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private coins!: Phaser.GameObjects.Particles.ParticleEmitter;

  constructor(
    private ctx: GameContext,
    private game_: GameModule,
  ) {
    super('main');
  }

  preload() {
    preloadBitty(this, bittyUrl);
    preloadArt(this);
  }

  create() {
    makeSounds();
    makeTextures(this);
    makeBitty(this);
    makeBackground(this, W, H);
    this.add.image(0, 0, 'bg').setOrigin(0).setDepth(0);
    this.door = this.add.graphics().setDepth(2);

    this.bittyGlow = this.add.image(0, 0, 'glow').setDepth(19).setTint(0xff9a1f).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.55);
    this.bitty = this.add.image(0, 0, 'bitty').setDepth(20);
    this.bitty.setScale(BITTY_W / this.bitty.width);

    this.sparks = this.add.particles(0, 0, 'spark', {
      lifespan: { min: 250, max: 600 },
      speed: { min: 60, max: 260 },
      scale: { start: 1.3, end: 0 },
      alpha: { start: 1, end: 0 },
      blendMode: 'ADD',
      emitting: false,
    }).setDepth(30);
    this.coins = this.add.particles(0, 0, 'coin', {
      lifespan: 1400,
      speed: { min: 200, max: 520 },
      angle: { min: 200, max: 340 },
      gravityY: 900,
      rotate: { min: -360, max: 360 },
      scale: { start: 0.62, end: 0.29 }, // 48px の絵（もとの 24px の 1.3→0.6 倍）
      alpha: { start: 1, end: 0 },
      emitting: false,
    }).setDepth(31);

    this.hudScore = this.text(0, 0, '0', 64, colors.orange, fonts.retro).setOrigin(0, 0.5).setDepth(50);
    this.hudScore.setShadow(0, 0, '#ff8a00', 16, false, true);
    this.hudStage = this.text(0, 0, '', 30, '#9fb4ff').setOrigin(1, 0.5).setDepth(50);
    this.hudRing = this.add.graphics().setDepth(50);
    this.hudTime = this.text(0, 0, '', 72, colors.white, fonts.retro).setOrigin(0.5).setDepth(51);
    this.hudLeft = this.text(0, 0, '', 64, colors.orangeLight, fonts.retro).setOrigin(0.5).setDepth(51);
    this.hudBar = this.add.graphics().setDepth(50);
    this.hudStatus = this.add.graphics().setDepth(50);
    this.hudStatusText = this.text(0, 0, '', 34, colors.white).setOrigin(0.5).setDepth(51);
    for (let i = 0; i < 6; i++) {
      const im = this.add.image(0, 0, 'bitty').setDepth(50);
      im.setScale(54 / im.width);
      this.hudLives.push(im);
    }
    this.toastBg = this.add.graphics();
    this.toastText = this.text(0, 0, '', 44, colors.white).setOrigin(0.5);
    this.toastBox = this.add.container(W / 2, 0, [this.toastBg, this.toastText]).setDepth(60).setVisible(false);
    this.center = this.text(W / 2, H / 2, '', 96, colors.white)
      .setOrigin(0.5)
      .setDepth(90)
      .setStroke('#0B1530', 16)
      .setAlign('center')
      .setLineSpacing(-10);
    this.center.setShadow(0, 6, '#000000', 0, true, false);
    this.overlay = this.add.container(0, 0).setDepth(80);
    this.sidePanels = this.add.container(0, 0).setDepth(5);
    this.edge = this.add.image(W / 2, H / 2, 'edge').setDepth(45).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
    this.camView = new CamView(this);
    this.gestWorld = this.add.graphics().setDepth(21);
    this.gestHud = this.add.graphics().setDepth(50);
    this.gestHudText = this.text(0, 0, '', 26, '#c9d4ff').setOrigin(0.5).setDepth(51).setAlign('center');
    this.gestMenuG = this.add.graphics();
    this.gestMenu = this.add.container(0, 0, [this.gestMenuG]).setDepth(86).setVisible(false);

    this.loadStage(0);
    this.resetActors(true);
    this.showHowto();

    // 入力（ctx.input は止まっていても届くので isPaused() で無視する）
    for (const d of DIRS) {
      this.offs.push(
        this.ctx.input.on(d, () => {
          if (isPaused() || this.busy) return;
          if (this.state === 'play' || this.state === 'ready') this.nextDir = d;
        }),
      );
    }
    this.offs.push(
      this.ctx.input.on('ok', () => {
        if (isPaused() || this.busy) return;
        if (this.state === 'howto') this.enterShop();
        else if (this.state === 'shop') this.enterReady();
        else if (this.state === 'continue') void this.doContinue();
      }),
      this.ctx.input.on('button2', () => {
        if (isPaused() || this.busy) return;
        if (this.state === 'shop') void this.buyShoes();
      }),
      this.ctx.input.on('cancel', () => {
        if (isPaused() || this.busy) return;
        if (this.state === 'continue') this.toEnd('おしまい！');
      }),
    );

    // ② 観客課金。払われたら順番にプレイ中に反映
    this.offs.push(
      this.ctx.spectator.on('drop-btc', () => this.pending.push('drop-btc')),
      this.ctx.spectator.on('call-ghost', () => this.pending.push('call-ghost')),
    );

    // ③ 身振り。カメラが無い・許可されない・失敗しても そのままキーボードで遊べる
    const cam = this.ctx.camera;
    if (cam) {
      this.offs.push(
        cam.onFrame((f) => {
          if (this.synthetic) return;
          this.camFrame = f;
          this.camFrameAt = performance.now();
        }),
      );
      cam
        .start('pose')
        .then(() => {
          if (!this.destroyed) this.camOn = true;
        })
        .catch((e) => {
          console.warn('[satoshi-eater] カメラなしで遊びます', e);
          // あそびかたは もとの長さに もどす（キーボードだけのとき 待たせない）
          if (!this.destroyed && !this.synthetic && this.state === 'howto') {
            this.stateMs = Math.min(this.stateMs, HOWTO_MS - (HOWTO_CAM_MS - this.stateMs));
          }
        });
    }

    const cleanup = () => {
      if (this.destroyed) return;
      this.destroyed = true;
      this.offs.forEach((f) => f());
      this.offs = [];
      this.withdrawSpectator();
      this.ctx.camera?.stop();
      const w = window as unknown as { __se?: unknown; __seCam?: unknown };
      if (w.__se === this) delete w.__se;
      if (w.__se === undefined) delete w.__seCam;
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
    this.events.once(Phaser.Scenes.Events.DESTROY, cleanup);
    if (import.meta.env.DEV) {
      // 動作確認用（本番ビルドでは出さない）。__seCam.point('left') で「左をさしている人」の合成フレームを流す
      const w = window as unknown as { __se?: unknown; __seCam?: unknown };
      w.__se = this;
      w.__seCam = {
        frame: (lm: CameraLandmark[] | null) => this.feedSynthetic(lm),
        point: (d: GDir | null) => this.feedSynthetic(synthPose(synthPoint(d))),
        none: () => this.feedSynthetic(null),
        synthPose,
      };
    }
  }

  // ---------------- 毎フレーム ----------------

  update(_t: number, deltaMs: number) {
    if (isPaused() || this.destroyed) return;
    const ms = Math.min(deltaMs, 100); // 重いときも ゲームの時間が遅れすぎないように
    this.clock += ms;
    this.stateMs -= ms;
    if (this.toastMs > 0 && (this.toastMs -= ms) <= 0) {
      const next = this.toastQueue.shift();
      if (next) this.showToast(next[0], next[1]);
      else this.toastBox.setVisible(false);
    }

    this.updateGesture(ms);

    switch (this.state) {
      case 'howto':
        if (this.stateMs <= 0) this.enterShop();
        break;
      case 'shop':
        this.center.setText(`あと ${Math.max(0, Math.ceil(this.stateMs / 1000))}`);
        if (this.stateMs <= 0) this.enterReady();
        break;
      case 'ready':
        this.bobGhosts();
        if (this.stateMs <= 0) {
          this.state = 'play';
          this.ctx.audio.sfx('go');
          this.bigText('スタート！', '#ffffff', 900);
          this.offerSpectator();
        }
        break;
      case 'play':
        this.updatePlay(ms);
        break;
      case 'dying':
        this.updateDying();
        break;
      case 'clear':
        if (Math.floor((this.stateMs + ms) / 250) !== Math.floor(this.stateMs / 250) && this.stateMs > 600) {
          this.coins.explode(10, this.sx(Phaser.Math.Between(2, this.maze.cols - 3)), this.oy + 60);
        }
        if (this.stateMs <= 0) this.nextStage();
        break;
      case 'continue':
        this.center.setText(this.continueText());
        if (this.stateMs <= 0) this.toEnd('おしまい！');
        break;
      case 'end':
        if (this.stateMs <= 0 && this.stateMs > -1000) {
          this.stateMs = -10_000; // 1回だけ
          void this.finish();
        }
        break;
    }
    this.draw(ms);
  }

  // ---------------- 身振り ----------------

  private feedSynthetic(lm: CameraLandmark[] | null) {
    this.synthetic = true;
    this.camOn = true;
    this.camFrame = { fps: 30, person: lm ? { landmarks: lm, hipY: 0, jump: false } : undefined };
    this.camFrameAt = performance.now();
  }

  private updateGesture(ms: number) {
    if (!this.camOn) return;
    // 合成フレームは最後の姿勢のまま。本物は 0.5秒 とどかなければ 人がいない扱い
    const fresh = this.synthetic || performance.now() - this.camFrameAt < 500;
    const lm = fresh ? this.camFrame?.person?.landmarks : undefined;
    const v = this.synthetic ? null : this.ctx.camera?.previewElement();
    const aspect = v && v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
    this.gest = this.pointer.update(lm, ms, aspect);
    const d = this.gest.dir;
    if (this.busy) return;
    if (this.state === 'play' || this.state === 'ready') {
      // 先行入力として渡す（曲がり角まで覚えておき、曲がれるところで曲がる）。
      // さす向きが「変わったとき」だけ入れる（うでを横に出したまま立っている人がいても、キーボードの操作を毎フレーム上書きしない）
      if (d && (d !== this.lastGestDir || this.nextDir === null)) this.nextDir = d;
    } else if (this.state === 'howto' || this.state === 'shop' || this.state === 'continue') {
      const fired = this.hold.update(d, ms);
      if (fired) this.gestureSelect(fired);
    }
    this.lastGestDir = d;
  }

  // メニューで その向きを どれだけ さしつづけたら決定か（null＝その画面では使わない）
  private holdNeed(d: GDir): number | null {
    switch (this.state) {
      case 'howto':
        return d === 'up' ? 650 : null;
      case 'shop':
        return d === 'left' ? 1300 : d === 'right' ? 800 : null;
      case 'continue':
        return d === 'left' ? 1100 : d === 'right' ? 1300 : null;
      default:
        return null;
    }
  }

  private gestureSelect(d: GDir) {
    if (this.state === 'howto' && d === 'up') {
      this.ctx.audio.sfx('ok');
      this.enterShop();
    } else if (this.state === 'shop') {
      if (d === 'left') void this.buyShoes();
      else if (d === 'right') {
        this.ctx.audio.sfx('ok');
        this.enterReady();
      }
    } else if (this.state === 'continue') {
      if (d === 'left') void this.doContinue();
      else if (d === 'right') this.toEnd('おしまい！');
    }
  }

  // メニュー画面の 身振りバッジ（画面に入るときに作る）
  private setGestMenu(badges: { d: GDir; x: number; y: number; r: number; color: number; label: string; sub?: string }[]) {
    this.gestMenu.removeAll(true);
    this.gestMenuG = this.add.graphics();
    this.gestMenu.add(this.gestMenuG);
    this.gestBadges = badges;
    for (const b of badges) {
      const below = b.y + b.r + 54;
      if (b.label) {
        // 下の画面が すけて 読みにくくならないように 台を しく
        const bg = this.add.graphics();
        const bw = Math.max(2 * b.r + 60, 330);
        const bh = 2 * b.r + 32 + (b.sub ? 150 : 100);
        bg.fillStyle(0x05071a, 0.85);
        bg.fillRoundedRect(b.x - bw / 2, b.y - b.r - 30, bw, bh, 30);
        this.gestMenu.addAt(bg, 0);
      }
      this.gestMenu.add(this.text(b.x, below, b.label, 44, colors.white).setOrigin(0.5));
      if (b.sub) this.gestMenu.add(this.text(b.x, below + 50, b.sub, 28, '#9fb4ff').setOrigin(0.5));
    }
    this.hold.reset(this.pointer.dir);
  }

  // 毎フレーム：カメラのプレビュー・矢印・ゲージ
  private drawGesture() {
    const on = this.camOn;
    const g = this.gest;
    const d = g?.dir ?? null;
    const menu = this.state === 'howto' || this.state === 'shop' || this.state === 'continue';
    const inGame = this.state === 'play' || this.state === 'ready' || this.state === 'dying' || this.state === 'clear';
    this.hintBox?.setVisible(!on);

    // bittyくんの となり：さしている向き
    const w = this.gestWorld;
    w.clear();
    if (on && d && (this.state === 'play' || this.state === 'ready')) {
      const [dx, dy] = DV[d];
      const T = this.tile;
      const bob = 0.1 * Math.sin(this.clock / 110);
      const x = this.bitty.x + dx * T * (1.05 + bob);
      const y = this.bitty.y + dy * T * (1.05 + bob);
      drawArrow(w, x, y, T * 0.95, d, 0x0b1530, 0.7);
      drawArrow(w, x, y, T * 0.8, d, 0xffb648, 0.95);
    }

    // 右の列：カメラ ＋ 大きな矢印
    const h = this.gestHud;
    h.clear();
    if (on && inGame) {
      const rx = W - this.ox / 2;
      const top = this.oy + 470;
      const cw = Math.min(240, this.ox - 64);
      this.camView.place(rx, top + 50, cw, 46);
      const cy = top + 230;
      const R = 86;
      h.fillStyle(0x0d1338, 1);
      h.fillCircle(rx, cy, R);
      h.lineStyle(5, d ? 0xf7931a : 0x2a3478, 1);
      h.strokeCircle(rx, cy, R);
      if (d) {
        const [ax, ay] = DV[d];
        const s = 1 + 0.06 * Math.sin(this.clock / 90);
        h.fillStyle(0xf7931a, 0.18);
        h.fillCircle(rx, cy, R - 6);
        drawArrow(h, rx + ax * 8, cy + ay * 8, 124 * s, d, 0xf7931a, 1);
      } else {
        // 入力なし：うすい 十字（いまの進む向きのまま）
        for (const dd of DIRS) {
          const [ax, ay] = DV[dd];
          drawArrow(h, rx + ax * R * 0.55, cy + ay * R * 0.55, 40, dd, 0x2a3478, 1);
        }
      }
      const label = !g?.seen ? 'カメラの まえに\nたってね' : d ? '' : 'うでで さそう';
      this.gestHudText.setVisible(!!label).setText(label).setPosition(rx, cy + R + 40);
    } else {
      this.gestHudText.setVisible(false);
    }

    // メニュー：バッジのゲージ ＋ 大きめのカメラ
    this.gestMenu.setVisible(on && menu);
    if (on && menu) {
      const m = this.gestMenuG;
      m.clear();
      for (const b of this.gestBadges) drawBadge(m, b.x, b.y, b.r, b.d, this.hold.progress(b.d), b.color, d === b.d, this.clock);
      this.camView.place(W - 190, 880, 300, 87); // 右下の端（シェルの「えいぞうは ほぞんしません」）を あける
    }
    if (!on || (!inGame && !menu)) this.camView.hide();
    if (on) this.camView.render(this.synthetic ? null : this.ctx.camera?.previewElement() ?? null, g?.seen ? this.camFrame?.person?.landmarks : undefined, g);
  }

  private updatePlay(ms: number) {
    this.timeLeft -= ms;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      return this.toEnd('タイムアップ！');
    }
    if (!this.rush && this.timeLeft <= RUSH_MS) this.startRush();
    // 観客の支払いを反映
    for (let i = 0; i < this.pending.length; i++) {
      const p = this.pending[i];
      if (p === 'drop-btc') {
        this.dropPower('₿が おちてきた！');
        this.pending.splice(i--, 1);
      } else if (this.ghosts.filter((g) => g.idx < 0).length < MAX_EXTRA) {
        this.spawnExtraGhost();
        this.pending.splice(i--, 1);
      }
    }
    if (this.hitStopMs > 0) {
      this.hitStopMs -= ms;
      return;
    }
    this.playMs += ms;
    this.lifeMs += ms;
    if (this.shoesMs > 0) this.shoesMs = Math.max(0, this.shoesMs - ms);
    if (this.hodlMs > 0) {
      const before = this.hodlMs;
      this.hodlMs -= ms;
      // もうすぐ戻る：1秒ごとに ピッ
      if (this.hodlMs < 2500 && Math.floor(before / 500) !== Math.floor(this.hodlMs / 500)) this.ctx.audio.sfx('se-tick');
      if (this.hodlMs <= 0) {
        this.hodlMs = 0;
        for (const g of this.ghosts) g.weak = false;
      }
    }

    // bittyくん（止まっているときは押しっぱなしの矢印も見る）
    if (!this.player.dir) {
      for (const d of DIRS) if (this.ctx.input.isDown(d) && !this.blocked(this.player.x, this.player.y, d)) this.nextDir = d;
    }
    const pv = PLAYER_SPEED * (this.stage > 0 ? 1.08 : 1) * (this.shoesMs > 0 ? SHOES_BONUS : 1);
    this.advance(this.player, (pv * ms) / 1000, (m) => {
      if (this.nextDir && !this.blocked(m.x, m.y, this.nextDir)) m.dir = this.nextDir;
      if (m.dir && this.blocked(m.x, m.y, m.dir)) m.dir = null;
      if (m.dir) this.face = m.dir;
      this.eatAt(m.x, m.y);
    });
    if (this.player.dir) this.face = this.player.dir;
    if (this.state !== 'play') return; // ステージクリアした

    // おばけ
    for (const g of [...this.ghosts]) {
      this.updateGhost(g, ms);
      if (g.idx < 0 && g.mode !== 'eyes') {
        g.life -= ms;
        if (g.life <= 0) this.removeGhost(g, true);
      }
    }
    this.checkHits();
  }

  // ---------------- 動き ----------------

  private blocked(x: number, y: number, d: Dir): boolean {
    const [dx, dy] = DV[d];
    return isWall(this.maze, Math.round(x) + dx, Math.round(y) + dy);
  }

  // マスの中心に来るたびに choose() で向きを決める。dist はマス数
  private advance(m: Mover, dist: number, choose: (m: Mover) => void, canReverse = true) {
    for (let guard = 0; dist > 1e-6 && guard < 8; guard++) {
      const atCenter = Math.abs(m.x - Math.round(m.x)) < 1e-4 && Math.abs(m.y - Math.round(m.y)) < 1e-4;
      if (atCenter) {
        m.x = Math.round(m.x);
        m.y = Math.round(m.y);
        if (m.x < 0) m.x += this.maze.cols;
        else if (m.x >= this.maze.cols) m.x -= this.maze.cols;
        choose(m);
        if (!m.dir) return;
        const [dx, dy] = DV[m.dir];
        const s = Math.min(dist, 1);
        m.x += dx * s;
        m.y += dy * s;
        dist -= s;
      } else {
        if (!m.dir) return;
        if (m === this.player && canReverse && this.nextDir) {
          // 先行入力：反対向きなら途中でも すぐ折り返す
          if (this.nextDir === OPP[m.dir]) m.dir = this.nextDir;
          else if (this.nextDir !== m.dir) {
            // コーナリング：曲がり角の少し手前／少し行きすぎでも、その角で曲がれるなら スッと曲がる
            const cx = Math.round(m.x);
            const cy = Math.round(m.y);
            const off = Math.abs(m.x - cx) + Math.abs(m.y - cy);
            if (off <= CORNER_SLACK && cx >= 0 && cx < this.maze.cols && !this.blocked(cx, cy, this.nextDir)) {
              m.x = cx;
              m.y = cy;
              m.dir = this.nextDir;
              this.face = m.dir;
              this.eatAt(cx, cy);
              if (this.state !== 'play') return;
              const [dx, dy] = DV[m.dir];
              const s = Math.min(dist, 1);
              m.x += dx * s;
              m.y += dy * s;
              dist -= s;
              continue;
            }
          }
        }
        const [dx, dy] = DV[m.dir];
        const left = dx > 0 ? Math.ceil(m.x) - m.x : dx < 0 ? m.x - Math.floor(m.x) : dy > 0 ? Math.ceil(m.y) - m.y : m.y - Math.floor(m.y);
        if (dist >= left) {
          m.x = dx ? Math.round(m.x + dx * left) : m.x;
          m.y = dy ? Math.round(m.y + dy * left) : m.y;
          dist -= left;
        } else {
          m.x += dx * dist;
          m.y += dy * dist;
          dist = 0;
        }
      }
    }
  }

  private ghostSpeed(g: Ghost): number {
    if (g.mode === 'eyes') return 10;
    if (g.mode === 'leaving' || g.mode === 'entering') return 3;
    if (g.weak) return 2.6;
    // はじめは ゆっくり、1分かけて少しずつ速く。2面目は少し速い。ラストスパートで もう少し
    const ramp = Math.min(this.playMs / 60_000, 1);
    let v = 3.4 + ramp * 1.7 + (this.stage > 0 ? 0.6 : 0) + (this.rush ? 0.35 : 0);
    if (g.idx < 0) v += 0.4;
    // トンネルの中は おそい
    const gx = Math.round(g.x);
    if (gx <= 0 || gx >= this.maze.cols - 1) v *= 0.6;
    return v;
  }

  private updateGhost(g: Ghost, ms: number) {
    const d = (this.ghostSpeed(g) * ms) / 1000;
    const m = this.maze;
    switch (g.mode) {
      case 'house':
        g.y = m.houseY + Math.sin((this.clock + g.slotX * 300) / 180) * 0.15;
        g.wait -= ms;
        if (g.wait <= 0) {
          g.mode = 'leaving';
          this.ctx.audio.sfx('se-print');
          this.sparks.setParticleTint(0xff6fae);
          this.sparks.explode(8, this.sx(m.door.x), this.sy(m.door.y + 1));
        }
        break;
      case 'leaving': {
        const cx = m.door.x;
        if (Math.abs(g.x - cx) > 1e-3) {
          g.x += Math.sign(cx - g.x) * Math.min(d, Math.abs(cx - g.x));
        } else {
          g.x = cx;
          g.y -= d;
          if (g.y <= m.door.y) {
            g.y = m.door.y;
            g.mode = 'active';
            g.dir = Math.random() < 0.5 ? 'left' : 'right';
          }
        }
        break;
      }
      case 'entering':
        g.y += d;
        if (g.y >= m.houseY) {
          g.y = m.houseY;
          g.mode = 'leaving';
          g.weak = false;
        }
        break;
      case 'active':
      case 'eyes':
        this.advance(g, d, () => this.chooseGhostDir(g), false);
        if (g.mode === 'eyes' && Math.abs(g.x - m.door.x) < 1e-3 && Math.abs(g.y - m.door.y) < 1e-3) {
          g.mode = 'entering';
          g.dir = null;
        }
        break;
    }
    if (g.dir) g.look = g.dir;
    else if (g.mode === 'leaving' || g.mode === 'house') g.look = 'up';
  }

  // ひとやすみの時間（ライフごと：6秒すみっこ → 20秒追う → 4秒すみっこ …）。ラストスパート中は休まない
  private scattering(): boolean {
    // 1面で まだ一度も つかまっていない（このステージの時間＝このライフの時間）ときは 長めに
    const first = this.stage === 0 && this.playMs === this.lifeMs;
    const scatter = first ? WARMUP_SCATTER_MS : SCATTER_MS;
    if (this.lifeMs < scatter) return true;
    if (this.rush) return false;
    return (this.lifeMs - scatter) % 24_000 > 20_000;
  }

  private chooseGhostDir(g: Ghost) {
    const m = this.maze;
    if (g.mode === 'eyes' && g.x === m.door.x && g.y === m.door.y) {
      g.dir = null;
      return;
    }
    let opts = DIRS.filter((d) => !this.blocked(g.x, g.y, d) && d !== (g.dir ? OPP[g.dir] : null));
    if (!opts.length) opts = DIRS.filter((d) => !this.blocked(g.x, g.y, d));
    if (!opts.length) {
      g.dir = null;
      return;
    }
    const p = this.player;
    let target: { x: number; y: number } | null;
    const corners = [
      { x: m.cols - 2, y: 1 },
      { x: 1, y: 1 },
      { x: m.cols - 2, y: m.rows - 2 },
      { x: 1, y: m.rows - 2 },
    ];
    // はじめは迷いやすく（子どもでも にげられるように）。時間とともに しっかり追いかける
    const randomP = Math.max(0.08, 0.35 - this.playMs / 150_000);
    if (g.mode === 'eyes') target = m.door;
    else if (g.weak) {
      // 弱っているときは bittyくんから はなれる方へ（たまに迷う）
      if (Math.random() < 0.3) target = null;
      else {
        let best = opts[0];
        let bestD = -1;
        for (const d of opts) {
          const [dx, dy] = DV[d];
          const dd = (g.x + dx - p.x) ** 2 + (g.y + dy - p.y) ** 2;
          if (dd > bestD) {
            bestD = dd;
            best = d;
          }
        }
        g.dir = best;
        return;
      }
    } else if (Math.random() < randomP) target = null;
    else if (g.idx >= 0 && this.scattering()) target = corners[g.idx];
    else if (g.idx === 1) {
      const [dx, dy] = DV[this.face];
      target = { x: p.x + dx * 4, y: p.y + dy * 4 }; // 先回り
    } else if (g.idx === 2) target = Math.random() < 0.5 ? null : p; // 気まぐれ
    else if (g.idx === 3) target = Math.hypot(g.x - p.x, g.y - p.y) > 7 ? p : corners[3]; // うろうろ
    else target = p; // 追いかけ
    if (!target) {
      g.dir = opts[Math.floor(Math.random() * opts.length)];
      return;
    }
    let best = opts[0];
    let bestD = Infinity;
    for (const d of opts) {
      const [dx, dy] = DV[d];
      const dd = (g.x + dx - target.x) ** 2 + (g.y + dy - target.y) ** 2;
      if (dd < bestD) {
        bestD = dd;
        best = d;
      }
    }
    g.dir = best;
  }

  private bobGhosts() {
    for (const g of this.ghosts) if (g.mode === 'house') g.y = this.maze.houseY + Math.sin((this.clock + g.slotX * 300) / 180) * 0.15;
  }

  // ---------------- 食べる・当たる ----------------

  private eatAt(x: number, y: number) {
    const key = `${x},${y}`;
    const dot = this.dots.get(key);
    if (dot) {
      dot.destroy();
      this.dots.delete(key);
      this.dotList = this.dotList.filter((d) => d.im !== dot);
      this.score += this.rush ? 20 : 10;
      // 続けて食べると 音が上がっていく（メロディーになる）
      if (this.clock - this.lastDotMs < 450) this.chompIdx = (this.chompIdx + 1) % (CHOMP_STEPS * 2 - 2);
      else this.chompIdx = 0;
      this.lastDotMs = this.clock;
      const step = this.chompIdx < CHOMP_STEPS ? this.chompIdx : CHOMP_STEPS * 2 - 2 - this.chompIdx;
      this.ctx.audio.sfx(`se-chomp${step}`);
      this.sparks.setParticleTint(0xffb648);
      this.sparks.explode(3, this.sx(x), this.sy(y));
      if (this.dots.size === 0) return this.stageClear();
    }
    const pi = this.powers.findIndex((p) => p.x === x && p.y === y);
    if (pi >= 0) {
      this.powers[pi].box.destroy();
      this.powers.splice(pi, 1);
      this.score += 50;
      this.startHodl(x, y);
    }
  }

  private startHodl(x = this.player.x, y = this.player.y) {
    this.hodlMs = HODL_MS;
    this.combo = 0;
    this.ctx.audio.sfx('se-power');
    this.hitStopMs = 120;
    this.cameras.main.flash(180, 255, 170, 60, true);
    this.cameras.main.shake(160, 0.004);
    this.shockwave(this.sx(x), this.sy(y), 0xffb648);
    this.sparks.setParticleTint(0xffd27a);
    this.sparks.explode(30, this.sx(x), this.sy(y));
    this.bigText('はんげき！', '#ffd27a', 900);
    this.toast('おばけが よわった！ たべちゃえ！', 0x5ab8ff);
    for (const g of this.ghosts) {
      if (g.mode === 'eyes' || g.mode === 'entering') continue;
      g.weak = true;
      if (g.mode === 'active' && g.dir) g.dir = OPP[g.dir];
    }
  }

  private checkHits() {
    const p = this.player;
    for (const g of this.ghosts) {
      if (g.mode !== 'active' && g.mode !== 'leaving') continue;
      let dx = Math.abs(p.x - g.x);
      dx = Math.min(dx, this.maze.cols - dx);
      const d2 = dx * dx + (p.y - g.y) ** 2;
      // 食べるときは少し広く、つかまるときは少しせまく（プレイヤーに やさしく）
      const r = g.weak ? 0.7 : 0.5;
      if (d2 > r * r) continue;
      if (g.weak) return this.eatGhost(g);
      return this.die(g);
    }
  }

  private eatGhost(g: Ghost) {
    const pts = 200 * 2 ** Math.min(this.combo, 3);
    this.ctx.audio.sfx(`se-gulp${Math.min(this.combo, 3)}`);
    this.combo++;
    this.score += pts;
    const x = this.sx(g.x);
    const y = this.sy(g.y);
    this.popup(x, y, `+${pts}`, 40 + Math.min(this.combo, 4) * 10);
    this.sparks.setParticleTint(hex(g.kind.color));
    this.sparks.explode(26, x, y);
    this.shockwave(x, y, hex(g.kind.color));
    this.cameras.main.shake(140, 0.006);
    if (g.idx < 0) this.removeGhost(g, true);
    else {
      g.mode = 'eyes';
      g.weak = false;
    }
    this.hitStopMs = 320;
    if (this.combo === 4) {
      this.score += 2000;
      this.time.delayedCall(350, () => {
        if (this.destroyed) return;
        this.bigText('パーフェクト！\n+2000', '#ffd27a', 1300);
        this.ctx.audio.sfx('highscore');
      });
    } else if (this.combo >= 2) this.popup(x, y + 46, `×${this.combo}`, 34, '#9fe7ff');
  }

  private die(g: Ghost) {
    this.state = 'dying';
    this.stateMs = DYING_MS;
    this.catcher = g;
    this.nextDir = null;
    this.ctx.audio.sfx('se-caught');
    this.cameras.main.shake(320, 0.012);
    this.cameras.main.flash(160, 255, 60, 90, true);
    this.popup(this.sx(this.player.x), this.sy(this.player.y) - 50, 'つかまった！', 44, '#ff6b81');
  }

  private updateDying() {
    const t = 1 - Math.max(0, this.stateMs) / DYING_MS;
    const base = BITTY_W / this.bitty.width;
    if (this.textures.exists('bitty-hurt') && this.bitty.texture.key !== 'bitty-hurt') this.bitty.setTexture('bitty-hurt');
    if (t < 0.25) {
      // ヒットストップ：止まったまま ぶるぶる。つかまえた おばけは ドヤ顔で大きく
      this.bitty.setPosition(this.sx(this.player.x) + Math.sin(this.clock / 15) * 4, this.sy(this.player.y));
      if (this.catcher) this.catcher.view.setScale(1 + t * 1.2);
    } else {
      const u = (t - 0.25) / 0.75;
      this.bitty.setAngle(u * 900);
      this.bitty.setScale(base * Math.max(0, 1 - u * 1.1));
      this.bittyGlow.setAlpha(0.55 * (1 - u));
      if (!this.bitty.getData('burst')) {
        this.bitty.setData('burst', true);
        this.coins.explode(18, this.bitty.x, this.bitty.y);
      }
      for (const gh of this.ghosts) gh.view.setAlpha(Math.max(0, 1 - u * 3));
    }
    if (this.stateMs > 0) return;
    this.bitty.setData('burst', false);
    this.bitty.setAngle(0);
    this.bittyGlow.setAlpha(0.55);
    this.catcher = null;
    this.lives--;
    if (this.lives > 0) {
      this.resetActors(false);
      this.enterReady();
    } else this.enterContinue();
  }

  private stageClear() {
    this.state = 'clear';
    this.stateMs = 3000;
    this.score += 1000;
    this.ctx.audio.sfx('se-clear');
    this.cameras.main.flash(300, 255, 220, 140, true);
    this.bigText('ぜんぶ たべた！\n+1000', '#ffd27a', 2600);
    for (const g of this.ghosts) {
      g.view.setAlpha(1);
      this.tweens.add({ targets: g.view, alpha: 0, scale: 0.2, angle: 360, duration: 600, delay: 300 });
    }
  }

  private startRush() {
    this.rush = true;
    this.ctx.audio.sfx('se-hurry');
    this.bigText('ラストスパート！\nsats 2ばい', '#ff6b81', 1500);
    // 山場のごほうび：₿ がひとつ落ちてくる
    this.dropPower('');
  }

  private nextStage() {
    this.loadStage(this.stage + 1);
    this.resetActors(true);
    this.enterReady();
  }

  // ---------------- 観客課金 ----------------

  private offerSpectator() {
    if (this.offered) return;
    this.offered = true;
    const items = this.game_.meta.pricing.items ?? [];
    const price = (id: string) => items.find((i) => i.id === id)?.sats ?? 21;
    this.ctx.spectator.offer({ itemId: 'drop-btc', label: '₿を おとす（たすける）', sats: price('drop-btc'), icon: '₿' });
    this.ctx.spectator.offer({ itemId: 'call-ghost', label: 'おばけを よぶ（じゃまする）', sats: price('call-ghost'), icon: '👻' });
  }

  private withdrawSpectator() {
    if (!this.offered) return;
    this.offered = false;
    this.ctx.spectator.withdraw('drop-btc');
    this.ctx.spectator.withdraw('call-ghost');
  }

  // ₿を おとす：通路に ₿ が1つ出る（bittyくんから少し離れた所）
  private dropPower(msg: string) {
    const m = this.maze;
    const cand: { x: number; y: number }[] = [];
    for (let y = 0; y < m.rows; y++)
      for (let x = 1; x < m.cols - 1; x++) {
        if (isWall(m, x, y)) continue;
        const d = Math.abs(x - this.player.x) + Math.abs(y - this.player.y);
        if (d < 4 || d > 14) continue;
        if (this.powers.some((p) => p.x === x && p.y === y)) continue;
        if (y === m.door.y && Math.abs(x - m.door.x) < 2) continue;
        cand.push({ x, y });
      }
    if (!cand.length) return;
    const c = cand[Math.floor(Math.random() * cand.length)];
    const p = this.addPower(c.x, c.y);
    p.box.setScale(3).setAlpha(0);
    this.tweens.add({ targets: p.box, scale: 1, alpha: 1, duration: 500, ease: 'Bounce.easeOut' });
    this.ctx.audio.sfx('paid');
    this.shockwave(this.sx(c.x), this.sy(c.y), 0xffb648);
    if (msg) this.toast(msg, 0xffb648);
  }

  // おばけを よぶ：10秒で消えるおばけが1匹ふえる
  private spawnExtraGhost() {
    const others = this.ghosts.filter((o) => o.idx < 0).length;
    const g = this.makeGhost(EXTRA_KIND, -1, this.maze.door.x, others * 1200); // 2匹目は少しずらして出す
    g.life = EXTRA_GHOST_MS;
    if (this.hodlMs > 0) g.weak = true;
    this.ctx.audio.sfx('explode');
    this.toast('おばけが ふえた！ きをつけて！', 0xffd23f);
  }

  private removeGhost(g: Ghost, poof: boolean) {
    if (poof) {
      this.sparks.setParticleTint(hex(g.kind.color));
      this.sparks.explode(14, g.view.x, g.view.y);
      const s = this.text(g.view.x, g.view.y, 'ぽん！', 40, '#ffffff').setOrigin(0.5).setDepth(40);
      this.tweens.add({ targets: s, alpha: 0, y: s.y - 40, duration: 700, onComplete: () => s.destroy() });
    }
    g.view.destroy();
    this.ghosts = this.ghosts.filter((o) => o !== g);
  }

  // ---------------- 状態の切り替え ----------------

  private panel(x: number, y: number, w: number, h: number, color = 0xf7931a, fill = 0x0d1338, alpha = 0.96) {
    const g = this.add.graphics();
    g.fillStyle(color, 0.12);
    g.fillRoundedRect(x - w / 2 - 10, y - h / 2 - 10, w + 20, h + 20, 34);
    g.fillStyle(fill, alpha);
    g.fillRoundedRect(x - w / 2, y - h / 2, w, h, 26);
    g.lineStyle(5, color, 1);
    g.strokeRoundedRect(x - w / 2, y - h / 2, w, h, 26);
    g.lineStyle(2, 0xffffff, 0.25);
    g.strokeRoundedRect(x - w / 2 + 8, y - h / 2 + 8, w - 16, h - 16, 20);
    return g;
  }

  private showHowto() {
    this.state = 'howto';
    this.stateMs = this.ctx.camera ? HOWTO_CAM_MS : HOWTO_MS;
    const o = this.overlay;
    o.removeAll(true);
    o.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05071a, 0.9));
    const title = this.text(W / 2, 100, 'サトシイーター', 84, colors.orange, fonts.retro).setOrigin(0.5);
    title.setShadow(0, 0, '#ff8a00', 24, true, true);
    o.add(title);
    // 1枚目（うごかしかた）は 身振りと キーの両方を出すので 広く
    const panels: [number, (x: number, y: number) => Phaser.GameObjects.GameObject[], string, number][] = [
      [0, (x, y) => this.picMove(x, y), '', 0x5aa0ff],
      [1, (x, y) => this.picDots(x, y), 'satsを\nぜんぶ たべる', 0xffb648],
      [2, (x, y) => this.picGhost(x, y), 'おばけに\nさわると アウト', 0xff4060],
      [3, (x, y) => this.picHodl(x, y), '₿を たべたら\nおばけを たべられる', 0x5ab8ff],
    ];
    const y = 510;
    for (const [i, pic, label, col] of panels) {
      const pw = i === 0 ? 600 : 380;
      const x = i === 0 ? 40 + pw / 2 : 40 + 600 + 20 + (i - 1) * 400 + pw / 2;
      o.add(this.panel(x, y, pw, 600, col));
      o.add(this.text(x - pw / 2 + 40, y - 262, `${i + 1}`, 56, '#' + col.toString(16).padStart(6, '0'), fonts.retro).setOrigin(0.5));
      o.add(pic(x, y - 80));
      if (label) o.add(this.text(x, y + 200, label, 38, colors.white).setOrigin(0.5).setAlign('center'));
    }
    // はじめる：スペース ／ てを あげる（カメラのとき）
    o.add(this.keyHint(W / 2 - 760, 925, 'スペース', 'すぐ はじめる'));
    this.center.setText('');
    this.setGestMenu([{ d: 'up', x: W / 2 + 10, y: 912, r: 62, color: 0x5aa0ff, label: '' }]);
    this.gestMenu.add(this.text(W / 2 + 100, 912, 'てを あげて\nすぐ はじめる', 40, colors.white).setOrigin(0, 0.5).setLineSpacing(-4));
  }

  // うごかしかた：まんなかの bittyくんの まわりに「その向きを さす人」。左下に やじるしキー
  private picMove(x: number, y: number) {
    const out: Phaser.GameObjects.GameObject[] = [];
    const cx = x;
    const cy = y + 60;
    const b = this.add.image(cx, cy, 'bitty');
    b.setScale(96 / b.width);
    out.push(b);
    out.push(stickFigure(this, cx, cy - 150, 0.8, 'up'));
    out.push(stickFigure(this, cx - 160, cy + 16, 0.8, 'left'));
    out.push(stickFigure(this, cx + 160, cy + 16, 0.8, 'right'));
    out.push(stickFigure(this, cx, cy + 150, 0.8, 'down'));
    out.push(this.text(x, y + 322, 'うでで さして うごく', 40, colors.white).setOrigin(0.5));
    // やじるしキー（小さく）
    const kx = x + 200;
    const ky = y - 165;
    const key = (px: number, py: number, s: string) => {
      const g = this.add.graphics();
      g.fillStyle(0x9aa6c8, 1);
      g.fillRoundedRect(px - 25, py - 21, 50, 50, 9);
      g.fillStyle(0xffffff, 1);
      g.fillRoundedRect(px - 25, py - 25, 50, 47, 9);
      out.push(g);
      out.push(this.text(px, py - 2, s, 30, '#0B1530').setOrigin(0.5));
    };
    key(kx, ky, '↑');
    key(kx - 54, ky + 54, '←');
    key(kx, ky + 54, '↓');
    key(kx + 54, ky + 54, '→');
    out.push(this.text(kx, ky + 112, 'キーでも OK', 24, '#9fb4ff').setOrigin(0.5));
    return out;
  }

  private picDots(x: number, y: number) {
    const out: Phaser.GameObjects.GameObject[] = [];
    const b = this.add.image(x - 110, y, 'bitty');
    b.setScale(110 / b.width);
    out.push(b);
    for (let i = 0; i < 4; i++) out.push(this.add.image(x - 20 + i * 50, y, 'dot').setScale(DOT_SCALE * 1.9));
    out.push(this.text(x, y - 130, '+10', 56, colors.orange, fonts.retro).setOrigin(0.5));
    return out;
  }

  private picGhost(x: number, y: number) {
    const out: Phaser.GameObjects.GameObject[] = [];
    out.push(this.add.image(x - 80, y - 70, GHOST_KINDS[0].key).setDisplaySize(116, 116));
    out.push(...this.ghostPupils(x - 80, y - 70, GHOST_KINDS[0], 116, 'down'));
    out.push(this.add.image(x + 80, y - 70, GHOST_KINDS[1].key).setDisplaySize(116, 116));
    out.push(...this.ghostPupils(x + 80, y - 70, GHOST_KINDS[1], 116, 'down'));
    const b = this.add.image(x, y + 80, 'bitty');
    b.setScale(100 / b.width);
    out.push(b);
    out.push(this.text(x + 110, y + 70, '×', 110, colors.red, fonts.retro).setOrigin(0.5));
    return out;
  }

  private picHodl(x: number, y: number) {
    const out: Phaser.GameObjects.GameObject[] = [];
    out.push(this.powerPic(x - 110, y - 60, 1.4));
    out.push(this.text(x - 10, y - 60, '→', 64, colors.white).setOrigin(0.5));
    out.push(this.add.image(x + 110, y - 60, `${GHOST_KINDS[0].key}-weak`).setDisplaySize(108, 108));
    const b = this.add.image(x - 30, y + 90, 'bitty');
    b.setScale(100 / b.width);
    out.push(b);
    out.push(this.text(x + 100, y + 80, '+200', 48, colors.orange, fonts.retro).setOrigin(0.5));
    return out;
  }

  private enterShop() {
    const item = this.game_.meta.pricing.items?.find((i) => i.id === 'shoes');
    if (!item) return this.enterReady();
    this.state = 'shop';
    this.stateMs = SHOP_MS;
    const o = this.overlay;
    o.removeAll(true);
    o.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05071a, 0.9));
    const t = this.text(W / 2, 140, 'スタートまえの おみせ', 72, colors.orange, fonts.retro).setOrigin(0.5);
    t.setShadow(0, 0, '#ff8a00', 20, true, true);
    o.add(t);
    o.add(this.panel(W / 2, 470, 920, 440));
    o.add(this.shoePic(W / 2 - 250, 440));
    o.add(this.text(W / 2 + 120, 370, 'スピードぐつ', 64, colors.white).setOrigin(0.5));
    o.add(this.text(W / 2 + 120, 470, 'さいしょの 30びょう\nはやく うごける', 44, '#c9d4ff').setOrigin(0.5).setAlign('center'));
    o.add(this.text(W / 2 + 120, 590, `${item.sats} sats`, 64, colors.orange, fonts.retro).setOrigin(0.5));
    o.add(this.keyHint(W / 2 - 300, 820, 'X', 'かう'));
    o.add(this.keyHint(W / 2 + 220, 820, 'スペース', 'スタート'));
    this.center.setPosition(W / 2, 930).setFontSize(56);
    this.setGestMenu([
      { d: 'left', x: W / 2 - 660, y: 450, r: 86, color: 0xff4060, label: 'かう', sub: 'ひだりを さしつづける' },
      { d: 'right', x: W / 2 + 660, y: 450, r: 86, color: 0x5aa0ff, label: 'スタート', sub: 'みぎを さす' },
    ]);
  }

  private keyHint(x: number, y: number, key: string, label: string) {
    const c = this.add.container(x, y);
    const kt = this.text(0, 0, key, 48, '#0B1530').setOrigin(0.5);
    const bw = Math.max(110, kt.width + 50);
    const g = this.add.graphics();
    g.fillStyle(0x9aa6c8, 1);
    g.fillRoundedRect(-bw / 2, -42, bw, 96, 16);
    g.fillStyle(0xffffff, 1);
    g.fillRoundedRect(-bw / 2, -48, bw, 90, 16);
    c.add(g);
    c.add(kt.setY(-3));
    c.add(this.text(bw / 2 + 24, 0, label, 52, colors.white).setOrigin(0, 0.5));
    return c;
  }

  private shoePic(x: number, y: number) {
    const g = this.add.graphics({ x, y });
    g.fillStyle(0xff4060, 1);
    g.fillRoundedRect(-90, -20, 150, 70, 30);
    g.fillRoundedRect(-90, -80, 80, 100, 24);
    g.fillStyle(0xffffff, 1);
    g.fillRoundedRect(-100, 40, 190, 26, 12);
    g.lineStyle(8, 0xffffff, 1);
    g.lineBetween(-60, -40, -20, -40);
    g.lineBetween(-60, -15, -10, -15);
    g.lineStyle(10, 0xffb648, 1);
    for (const yy of [-50, -5, 40]) g.lineBetween(-190, yy, -130, yy);
    return g;
  }

  private enterReady() {
    if (this.state === 'shop' || this.state === 'howto') this.overlay.removeAll(true);
    this.state = 'ready';
    this.stateMs = READY_MS;
    this.center.setPosition(W / 2, this.oy + (this.maze.start.y - 2) * this.tile).setFontSize(96).setScale(1).setAlpha(1);
    this.center.setText('よーい…');
    this.ctx.audio.sfx('se-ready');
  }

  private enterContinue() {
    const cont = this.game_.meta.pricing.continue;
    this.ctx.audio.sfx('gameover');
    if (cont === undefined) return this.toEnd('おしまい！');
    this.withdrawSpectator();
    this.state = 'continue';
    this.stateMs = CONTINUE_MS;
    const o = this.overlay;
    o.removeAll(true);
    o.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05071a, 0.6));
    o.add(this.panel(W / 2, H / 2, 1100, 640));
    o.add(this.text(W / 2, H / 2 - 220, 'コンティニュー？', 88, colors.orange, fonts.retro).setOrigin(0.5));
    o.add(this.text(W / 2, H / 2 - 100, `${cont} sats で もう1かい`, 56, colors.white).setOrigin(0.5));
    o.add(this.keyHint(W / 2 - 330, H / 2 + 200, 'スペース', 'つづける'));
    o.add(this.keyHint(W / 2 + 200, H / 2 + 200, 'Esc', 'やめる'));
    this.center.setPosition(W / 2, H / 2 + 40).setFontSize(80).setScale(1).setAlpha(1);
    this.center.setText(this.continueText());
    this.setGestMenu([
      { d: 'left', x: W / 2 - 730, y: H / 2 - 20, r: 86, color: 0xffb648, label: 'つづける', sub: 'ひだりを さしつづける' },
      { d: 'right', x: W / 2 + 730, y: H / 2 - 20, r: 86, color: 0x9fb4ff, label: 'やめる', sub: 'みぎを さしつづける' },
    ]);
  }

  private continueText() {
    return `あと ${Math.max(0, Math.ceil(this.stateMs / 1000))}`;
  }

  private toEnd(msg: string) {
    if (this.state === 'end') return;
    this.withdrawSpectator();
    this.state = 'end';
    this.stateMs = 3400; // スコアと ひとことを 読める長さ（前は 2.6秒で 少し短かった）
    this.ctx.audio.sfx(msg === 'タイムアップ！' ? 'gameover' : 'cancel');
    const o = this.overlay;
    o.removeAll(true);
    o.add(this.add.rectangle(W / 2, H / 2, W, H, 0x05071a, 0.6));
    o.add(this.panel(W / 2, H / 2, 1100, 560));
    o.add(this.text(W / 2, H / 2 - 150, msg, 96, colors.white, fonts.retro).setOrigin(0.5));
    o.add(this.text(W / 2, H / 2 - 30, 'スコア', 44, '#9fb4ff').setOrigin(0.5));
    const sc = this.text(W / 2, H / 2 + 70, `${this.score}`, 120, colors.orange, fonts.retro).setOrigin(0.5);
    sc.setShadow(0, 0, '#ff8a00', 24, true, true);
    o.add(sc);
    const eaten = this.dotTotal - this.dots.size;
    o.add(this.text(W / 2, H / 2 + 172, `ステージ ${this.stage + 1}  ・  たべた sats ${eaten}`, 40, '#c9d4ff').setOrigin(0.5));
    // 「もう1回」と思える一言（あと少しだった／つぎのコツ）
    const left = this.dots.size;
    const tip =
      this.stage > 0
        ? `ステージ ${this.stage + 1} まで いけた！ すごい！`
        : left <= 60
          ? `あと ${left}こで ステージクリア だった！`
          : '₿を たべて おばけを たべると 一気に ふえるよ！';
    o.add(this.text(W / 2, H / 2 + 238, tip, 36, colors.orangeLight).setOrigin(0.5));
    sc.setScale(0.3);
    this.tweens.add({ targets: sc, scale: 1, duration: 500, ease: 'Back.easeOut' });
    this.center.setText('');
  }

  // ① 区切りで払う：コンティニュー（残機+1、その場から）
  private async doContinue() {
    const sats = this.game_.meta.pricing.continue;
    if (sats === undefined || this.busy) return;
    this.busy = true;
    this.game_.pause(); // 支払いQRを出す前に必ず pause
    try {
      await this.ctx.pay.request({ sats, reason: 'continue' });
      if (this.destroyed) return;
      this.ctx.audio.sfx('paid');
      this.lives = 1;
      this.overlay.removeAll(true);
      this.resetActors(false);
      this.offerSpectator();
      this.enterReady();
    } catch {
      if (this.destroyed) return;
      this.toEnd('おしまい！');
    } finally {
      this.busy = false;
      if (!this.destroyed) this.game_.resume();
    }
  }

  // ① 区切りで払う：開始前ショップ（スピードぐつ）
  private async buyShoes() {
    const item = this.game_.meta.pricing.items?.find((i) => i.id === 'shoes');
    if (!item || this.busy) return;
    this.busy = true;
    this.game_.pause();
    try {
      await this.ctx.pay.request({ sats: item.sats, reason: 'item', itemId: item.id });
      if (this.destroyed) return;
      this.shoesMs = SHOES_MS;
      this.ctx.audio.sfx('paid');
      this.toast('スピードぐつ ゲット！', 0xff4060);
      this.enterReady();
    } catch {
      /* キャンセル：お店のまま。のこり時間を少しもどす */
      if (!this.destroyed && this.state === 'shop') this.stateMs = Math.max(this.stateMs, 3000);
    } finally {
      this.busy = false;
      if (!this.destroyed) this.game_.resume();
    }
  }

  private async finish() {
    const score = this.score;
    await this.ctx.ranking.submit(score, { stage: this.stage + 1 }); // ハイスコアならシェルが名前入力を出す
    if (this.destroyed) return;
    this.ctx.exit({ score });
  }

  // ---------------- ステージ ----------------

  private loadStage(n: number) {
    this.stage = n;
    this.maze = buildMaze(MAZES[n % MAZES.length]);
    const m = this.maze;
    // 上に HUD（100px）、下にシェルの集計表示（約75px）を空ける
    this.tile = Math.min(TILE, Math.floor((H - 100 - 78) / m.rows));
    this.ox = Math.round((W - m.cols * this.tile) / 2);
    this.oy = 100;
    const T = this.tile;

    // 迷路は1枚の絵にする（ステージごとに描き直す）
    this.mazeImg?.destroy();
    const { pad } = makeMazeTexture(this, 'maze', m, T, `maze${n % MAZES.length}`);
    this.mazeImg = this.add.image(this.ox - pad, this.oy - pad, 'maze').setOrigin(0).setDepth(1);
    // ステージ中央の模様は 光るマス
    for (const l of this.leds) l.im.destroy();
    this.leds = [];
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++)
        if (m.letter[y][x]) {
          const im = this.add.image(this.sx(x), this.sy(y), 'led').setDepth(2);
          im.setDisplaySize(T * 1.18, T * 1.18);
          this.leds.push({ im, x, y });
        }

    for (const d of this.dots.values()) d.destroy();
    this.dots.clear();
    this.dotList = [];
    for (const p of this.powers) p.box.destroy();
    this.powers = [];
    for (let y = 0; y < m.rows; y++)
      for (let x = 0; x < m.cols; x++) {
        const c = m.cells[y][x];
        if (c === '.') {
          const im = this.add.image(this.sx(x), this.sy(y), 'dot').setDepth(3).setScale(DOT_SCALE);
          this.dots.set(`${x},${y}`, im);
          this.dotList.push({ im, ph: (x + y) * 0.55 });
        }
      }
    this.dotTotal = this.dots.size;
    for (const p of m.powers) this.addPower(p.x, p.y);
    this.rush = this.timeLeft <= RUSH_MS;

    // 上の帯
    const hy = this.oy / 2;
    this.hudScore.setPosition(this.ox + 6, hy + 4);
    // 右上の端（約 360×90）はシェルの「メニューにもどる」が重なるので あける。ステージは上の帯の まんなかへ
    this.hudStage.setOrigin(0.5).setPosition(W / 2 + 100, hy + 4).setText(`ステージ ${n + 1}`);
    this.hudLives.forEach((im, i) => im.setPosition(this.ox + 430 + i * 62, hy + 2));
    this.toastBox.setY(this.oy + T * 1.1);
    this.buildSidePanels();
  }

  private buildSidePanels() {
    const c = this.sidePanels;
    c.removeAll(true);
    this.rosterIcons = [];
    const lx = this.ox / 2;
    const rx = W - this.ox / 2;
    const pw = this.ox - 36;
    const top = this.oy;
    c.add(this.text(lx, top / 2 + 4, 'スコア', 34, '#9fb4ff').setOrigin(0.5));

    // 左：インフレおばけ図鑑（だれが どう動くか）
    c.add(this.panel(lx, top + 400, pw, 800, 0xff4060, 0x0b0f2e, 0.85));
    const head = this.text(lx, top + 46, 'にげろ！', 48, '#ff6b81').setOrigin(0.5);
    head.setShadow(0, 0, '#ff2050', 16, true, true);
    c.add(head);
    c.add(this.text(lx, top + 96, 'インフレおばけ', 26, '#c9d4ff').setOrigin(0.5));
    GHOST_KINDS.forEach((k, i) => {
      const yy = top + 190 + i * 158;
      const im = this.add.image(lx - 66, yy + 6, k.key).setDisplaySize(84, 84);
      const pupils = this.ghostPupils(lx - 66, yy + 6, k, 84, 'down');
      this.rosterIcons.push({ im, k, pupils });
      c.add([im, ...pupils]);
      c.add(this.text(lx + 40, yy - 14, k.name, k.name.length > 4 ? 24 : 28, k.color).setOrigin(0.5));
      c.add(this.text(lx + 36, yy + 26, k.role, 20, '#c9d4ff').setOrigin(0.5).setAlign('center').setWordWrapWidth(130, true));
    });

    // 右上：のこり時間（数字と輪っか）
    this.hudTime.setPosition(rx, top + 150);
    c.add(this.panel(rx, top + 400, pw, 800, 0x5aa0ff, 0x0b0f2e, 0.85));
    c.add(this.text(rx, top + 46, 'じかん', 34, '#9fb4ff').setOrigin(0.5));
    // のこり sats
    c.add(this.text(rx, top + 280, 'のこり sats', 30, '#9fb4ff').setOrigin(0.5));
    this.hudLeft.setPosition(rx, top + 336);
    // ₿ ＝ はんげき
    // （カメラで遊ぶときは ここに カメラと 大きな矢印を出す → drawGesture）
    const r0 = top + 470;
    const hb = (this.hintBox = this.add.container(0, 0));
    c.add(hb);
    hb.add(this.text(rx, r0, 'たべると', 32, colors.white).setOrigin(0.5));
    hb.add(this.powerPic(rx, r0 + 72, 1.2));
    hb.add(this.text(rx, r0 + 140, '▼', 36, '#9fb4ff').setOrigin(0.5));
    hb.add(this.add.image(rx, r0 + 212, `${GHOST_KINDS[3].key}-weak`).setDisplaySize(96, 96));
    const t = this.text(rx, r0 + 296, 'たべられる！', 34, colors.orangeLight).setOrigin(0.5);
    t.setShadow(0, 0, '#ff8a00', 12, true, true);
    hb.add(t);
  }

  private powerPic(x: number, y: number, s = 1) {
    const c = this.add.container(x, y);
    c.add(this.add.image(0, 0, 'glow').setTint(0xff9a1f).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.5).setScale(0.8));
    c.add(this.add.image(0, 0, 'ring'));
    c.add(this.add.image(0, 0, 'power').setScale(POWER_SCALE));
    c.setScale(s);
    return c;
  }

  private addPower(x: number, y: number): Power {
    const box = this.powerPic(this.sx(x), this.sy(y), 0.85).setDepth(4);
    const p = { x, y, box };
    this.powers.push(p);
    return p;
  }

  // 位置を初期状態に（ドットはそのまま）
  private resetActors(fresh: boolean) {
    const m = this.maze;
    this.player = { x: m.start.x, y: m.start.y, dir: null };
    this.rx = m.start.x;
    this.ry = m.start.y;
    this.nextDir = null;
    this.face = 'right';
    this.bitty.setAngle(0).setScale(BITTY_W / this.bitty.width);
    for (const g of [...this.ghosts]) this.removeGhost(g, false);
    this.ghosts = [];
    GHOST_KINDS.forEach((k, i) => this.makeGhost(k, i, 0, HOUSE_WAIT[i] + (fresh ? 0 : 500)));
    this.hodlMs = 0;
    this.lifeMs = 0;
    this.hitStopMs = 0;
  }

  private makeGhost(kind: GhostKind, idx: number, x: number, wait: number): Ghost {
    const m = this.maze;
    // 家の幅いっぱいに4つの待ち位置を並べる（狭い家でも重ならないように。描くときに小さくする）
    const width = m.houseX1 - m.houseX0 + 1;
    const slotX = idx < 0 ? x : m.houseX0 - 0.5 + (width * (idx + 0.5)) / 4;
    const glow = this.add.image(0, 0, 'glow').setTint(hex(kind.color)).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.35);
    const body = this.add.image(0, 0, kind.key);
    const pupils = [this.add.image(0, 0, 'pupil'), this.add.image(0, 0, 'pupil')];
    const view = this.add.container(0, 0, [glow, body, ...pupils]).setDepth(10);
    const g: Ghost = {
      kind,
      idx,
      x: slotX,
      y: m.houseY,
      dir: null,
      mode: 'house',
      wait,
      slotX,
      weak: false,
      life: 0,
      look: 'up',
      view,
      glow,
      body,
      pupils,
    };
    this.ghosts.push(g);
    return g;
  }

  // ---------------- 描画 ----------------

  private sx(x: number) {
    return this.ox + x * this.tile + this.tile / 2;
  }
  private sy(y: number) {
    return this.oy + y * this.tile + this.tile / 2;
  }

  private draw(ms: number) {
    const p = this.player;
    const m = this.maze;
    const T = this.tile;
    const playing = this.state === 'play';

    // bittyくん（曲がり角でスナップした分は なめらかに追いつく）
    let ddx = p.x - this.rx;
    if (Math.abs(ddx) > 2) this.rx = p.x;
    ddx = p.x - this.rx;
    const k = 1 - Math.exp(-ms / 28);
    this.rx += ddx * k;
    this.ry += (p.y - this.ry) * k;
    if (Math.abs(p.y - this.ry) > 2) this.ry = p.y;
    if (this.state !== 'dying') {
      const bx = this.sx(this.rx);
      const by = this.sy(this.ry);
      this.bitty.setPosition(bx, by);
      // 進む向きを 目線で見る（3D 版の素材があるとき）。なければ 今までどおり 反転・かたむけ
      const look = this.state === 'clear' ? 'bitty-happy' : `bitty-${this.face}`;
      if (this.textures.exists(look)) {
        if (this.bitty.texture.key !== look) this.bitty.setTexture(look);
      } else {
        this.bitty.setFlipX(this.face === 'left');
        this.bitty.setAngle(this.face === 'up' ? -18 : this.face === 'down' ? 18 : 0);
      }
      const base = BITTY_W / this.bitty.width;
      const moving = !!p.dir && playing && this.hitStopMs <= 0;
      const chomp = moving ? 1 + Math.sin(this.clock / 45) * 0.09 : 1 + Math.sin(this.clock / 300) * 0.03;
      this.bitty.setScale(base * chomp, base / chomp);
      this.bitty.setVisible(this.rx > -0.5 && this.rx < m.cols - 0.5);
      // 足あとの光
      if (moving && (this.trailMs -= ms) <= 0) {
        this.trailMs = this.shoesMs > 0 ? 25 : 60;
        this.sparks.setParticleTint(this.shoesMs > 0 ? 0xff6080 : 0xff9a1f);
        this.sparks.emitParticleAt(bx - DV[p.dir!][0] * 18, by - DV[p.dir!][1] * 18, 1);
      }
    }
    this.bittyGlow.setPosition(this.bitty.x, this.bitty.y).setScale(this.hodlMs > 0 ? 1.4 + Math.sin(this.clock / 80) * 0.1 : 1.0);
    this.bittyGlow.setVisible(this.bitty.visible);

    // おばけ
    const gs = T * 1.32;
    for (const g of this.ghosts) {
      const v = g.view;
      const eyes = g.mode === 'eyes' || g.mode === 'entering';
      let key = g.kind.key;
      if (eyes) key = `${g.kind.key}-ghost`;
      else if (g.weak) key = this.hodlMs < 2500 && Math.floor(this.clock / 180) % 2 ? `${g.kind.key}-weak2` : `${g.kind.key}-weak`;
      if (g.body.texture.key !== key) g.body.setTexture(key);
      // 家で待っている間は、待ち位置の間隔に収まる大きさにする
      const size = g.mode === 'house' ? Math.min(gs, ((m.houseX1 - m.houseX0 + 1) / 4) * T * 1.05) : gs;
      const sc = size / GHOST_TEX; // 目の位置は テクスチャ 128 の座標で持つ
      g.body.setScale(size / g.body.width);
      g.glow.setScale(size / 90).setAlpha(eyes ? 0 : g.weak ? 0.25 : 0.4);
      g.glow.setTint(g.weak ? 0x5ab8ff : hex(g.kind.color));
      // 性格ごとの動き
      const t = this.clock + g.slotX * 400;
      let ox = 0;
      let oy = Math.sin(t / 120) * 2;
      let rot = 0;
      let sxs = 1;
      let sys = 1;
      if (g.weak && !eyes) {
        ox = Math.sin(t / 25) * 1.5; // ぶるぶる
        sxs = sys = 0.9;
      } else if (!eyes) {
        switch (g.kind.shape) {
          case 'flame': {
            const b = Math.abs(Math.sin(t / 150));
            oy = -b * 6;
            sys = 0.92 + b * 0.12;
            sxs = 1.06 - b * 0.08;
            break;
          }
          case 'bill':
            rot = Math.sin(t / 170) * 0.14;
            oy = Math.sin(t / 85) * 2;
            break;
          case 'tag':
            rot = Math.sin(t / 260) * 0.22;
            ox = Math.sin(t / 260) * 3;
            break;
          case 'gear':
            rot = Math.sin(t / 400) * 0.25;
            sxs = sys = 1 + Math.sin(t / 200) * 0.04;
            break;
          case 'blob': {
            const j = Math.sin(t / 90);
            sxs = 1 + j * 0.08;
            sys = 1 - j * 0.08;
            break;
          }
        }
      }
      if (this.state !== 'dying' || g !== this.catcher) {
        v.setPosition(this.sx(g.x) + ox, this.sy(g.y) + oy);
        v.setRotation(rot);
        v.setScale(sxs, sys);
      }
      if (this.state !== 'dying' && this.state !== 'clear') v.setAlpha(g.idx < 0 && g.life < 2000 && Math.floor(this.clock / 120) % 2 ? 0.4 : 1);
      v.setVisible(g.x > -0.5 && g.x < m.cols - 0.5);
      // 黒目は進む方向を見る
      const showPupils = !g.weak || eyes;
      const [lx, ly] = DV[g.look];
      const eyes_ = ghostEyes(g.kind);
      g.pupils.forEach((pp, i) => {
        pp.setVisible(showPupils);
        const e = i ? eyes_.r : eyes_.l;
        pp.setScale((sc * PUPIL_SIZE) / pp.width);
        pp.setPosition((e[0] - GHOST_TEX / 2 + lx * 4.5) * sc, (e[1] - GHOST_TEX / 2 + ly * 5) * sc);
      });
    }
    // ₿：ふわふわ ＋ 輪が回る
    for (const pw of this.powers) {
      pw.box.setScale(0.85 + Math.sin(this.clock / 150) * 0.08);
      (pw.box.list[1] as Phaser.GameObjects.Image).setRotation(this.clock / 600);
      (pw.box.list[0] as Phaser.GameObjects.Image).setAlpha(0.35 + Math.sin(this.clock / 150) * 0.2);
    }
    // sats：波のように きらめく
    for (const d of this.dotList) d.im.setScale(DOT_SCALE * (0.95 + Math.sin(this.clock / 260 - d.ph) * 0.18));
    // ステージ中央の模様：光が流れる。HODL 中・クリア時は 強く光る
    const strong = this.state === 'clear' ? 1 : this.hodlMs > 0 ? 0.6 : 0;
    for (const l of this.leds) {
      const w = Math.max(0, Math.sin(this.clock / 300 - l.x * 0.35 - l.y * 0.15)) ** 6;
      const f = strong ? Math.max(0, Math.sin(this.clock / 70 + l.x * 0.8)) * strong : 0;
      l.im.setAlpha(0.9 + 0.1 * w);
      const v = Math.max(w, f);
      l.im.setTint(Phaser.Display.Color.GetColor(255, Math.round(205 + 50 * v), Math.round(170 + 85 * v)));
      l.im.setDisplaySize(T * (1.18 + 0.08 * Math.max(w, f)), T * (1.18 + 0.08 * Math.max(w, f)));
    }
    // おばけの家の とびら（点線が流れる）
    this.door.clear();
    const dy = this.sy(m.door.y + 1);
    const dx0 = this.sx(m.door.x - 1) - T / 2;
    const dx1 = this.sx(m.door.x + 1) + T / 2;
    this.door.lineStyle(10, 0xff4f9a, 0.25);
    this.door.lineBetween(dx0, dy, dx1, dy);
    this.door.fillStyle(0xff8fc4, 1);
    const off = (this.clock / 40) % 24;
    for (let x = dx0 + off - 24; x < dx1; x += 24) {
      const a = Math.max(x, dx0);
      const b = Math.min(x + 12, dx1);
      if (b > a) this.door.fillRect(a, dy - 3, b - a, 6);
    }

    // 画面のふち：HODL 中は水色、ラストスパートは赤く脈うつ
    if (this.hodlMs > 0 || (this.rush && playing)) {
      this.edge.setVisible(true).setTint(this.hodlMs > 0 ? 0x3aa8ff : 0xff2050);
      this.edge.setAlpha(this.hodlMs > 0 ? 0.55 + 0.15 * Math.sin(this.clock / 120) : 0.35 + 0.3 * Math.sin(this.clock / 160));
    } else this.edge.setVisible(false);

    this.drawHud();
    this.drawGesture();
  }

  private drawHud() {
    // スコアは数字が転がるように増える
    if (this.shownScore !== this.score) {
      const d = this.score - this.shownScore;
      this.shownScore += Math.sign(d) * Math.max(1, Math.ceil(Math.abs(d) * 0.18));
      if (Math.abs(this.score - this.shownScore) < 1) this.shownScore = this.score;
    }
    this.hudScore.setText(`${this.shownScore}`);
    const sec = Math.ceil(this.timeLeft / 1000);
    this.hudTime.setText(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
    const low = sec <= 15;
    this.hudTime.setColor(low ? '#ff6b81' : colors.white);
    this.hudTime.setScale(low && this.state === 'play' ? 1 + Math.max(0, Math.sin(this.clock / 80)) * 0.08 : 1);
    // 時間の輪
    const rx = W - this.ox / 2;
    const ry = this.oy + 150;
    const r = 88;
    const frac = this.timeLeft / PLAY_MS;
    const g = this.hudRing;
    g.clear();
    g.lineStyle(14, 0x1d2463, 1);
    g.strokeCircle(rx, ry, r);
    const col = this.rush ? 0xff4060 : 0x5aa0ff;
    g.lineStyle(22, col, 0.18);
    g.beginPath();
    g.arc(rx, ry, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, false);
    g.strokePath();
    g.lineStyle(12, col, 1);
    g.beginPath();
    g.arc(rx, ry, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, false);
    g.strokePath();
    // のこり sats ＋ バー
    this.hudLeft.setText(`${this.dots.size}`);
    const b = this.hudBar;
    b.clear();
    const bw = this.ox - 90;
    const bx = rx - bw / 2;
    const by = this.oy + 386;
    b.fillStyle(0x1d2463, 1);
    b.fillRoundedRect(bx, by, bw, 18, 9);
    const done = this.dotTotal ? 1 - this.dots.size / this.dotTotal : 0;
    if (done > 0.02) {
      b.fillStyle(0xffb648, 1);
      b.fillRoundedRect(bx, by, Math.max(18, bw * done), 18, 9);
    }
    this.hudLives.forEach((im, i) => im.setVisible(i < this.lives));
    // 状態チップ（HODL の残りゲージ・くつ）
    const s = this.hudStatus;
    s.clear();
    // 右上の端（シェルの表示）に かからないように
    const cx = Math.min(this.ox + this.maze.cols * this.tile - 170, W - 380 - 150);
    const cy = this.oy / 2 + 2;
    let label = '';
    const live = this.state === 'play' || this.state === 'ready' || this.state === 'dying';
    if (!live) {
      /* おわりの画面などでは出さない */
    } else if (this.hodlMs > 0) {
      label = 'はんげき';
      const w = 300;
      s.fillStyle(0x0b1a40, 1);
      s.fillRoundedRect(cx - w / 2, cy - 26, w, 52, 26);
      s.fillStyle(0x3aa8ff, 0.85);
      s.fillRoundedRect(cx - w / 2, cy - 26, Math.max(52, w * (this.hodlMs / HODL_MS)), 52, 26);
      s.lineStyle(3, 0x9fe7ff, 1);
      s.strokeRoundedRect(cx - w / 2, cy - 26, w, 52, 26);
    } else if (this.shoesMs > 0) {
      label = `スピードぐつ ${Math.ceil(this.shoesMs / 1000)}`;
      s.fillStyle(0x40101c, 1);
      s.fillRoundedRect(cx - 150, cy - 26, 300, 52, 26);
      s.lineStyle(3, 0xff6080, 1);
      s.strokeRoundedRect(cx - 150, cy - 26, 300, 52, 26);
    } else if (this.rush && this.state === 'play') {
      label = 'sats 2ばい！';
      s.fillStyle(0x40101c, 1);
      s.fillRoundedRect(cx - 150, cy - 26, 300, 52, 26);
      s.lineStyle(3, 0xff4060, 1);
      s.strokeRoundedRect(cx - 150, cy - 26, 300, 52, 26);
    }
    this.hudStatusText.setPosition(cx, cy).setText(label);
    // 図鑑のおばけも HODL 中は弱った顔に
    for (const ri of this.rosterIcons) {
      const key = this.hodlMs > 0 ? `${ri.k.key}-weak` : ri.k.key;
      if (ri.im.texture.key !== key) ri.im.setTexture(key).setDisplaySize(84, 84);
      for (const pp of ri.pupils) pp.setVisible(this.hodlMs <= 0);
    }
  }

  // ---------------- 小物 ----------------

  // 止まった絵の おばけにも 黒目を入れる（中心 x,y・大きさ size）
  private ghostPupils(x: number, y: number, k: GhostKind, size: number, look: Dir) {
    const sc = size / GHOST_TEX;
    const e = ghostEyes(k);
    const [lx, ly] = DV[look];
    return [e.l, e.r].map((p) => {
      const pp = this.add.image(x + (p[0] - GHOST_TEX / 2 + lx * 4.5) * sc, y + (p[1] - GHOST_TEX / 2 + ly * 5) * sc, 'pupil');
      return pp.setScale((sc * PUPIL_SIZE) / pp.width);
    });
  }

  private text(x: number, y: number, s: string, size: number, color: string, font: string = fonts.body) {
    return this.add.text(x, y, s, {
      fontFamily: font,
      fontSize: `${size}px`,
      fontStyle: font === fonts.body ? '800' : 'normal',
      color,
    });
  }

  // 大きな文字が ポン と出て消える
  private bigText(s: string, color: string, ms: number) {
    const c = this.center;
    c.setPosition(W / 2, this.oy + (this.maze.rows * this.tile) / 2).setFontSize(96).setText(s).setColor(color).setAlpha(1).setScale(0.4);
    this.tweens.killTweensOf(c);
    this.tweens.add({ targets: c, scale: 1, duration: 280, ease: 'Back.easeOut' });
    this.tweens.add({
      targets: c,
      alpha: 0,
      delay: ms,
      duration: 250,
      onComplete: () => {
        c.setText('').setAlpha(1).setColor(colors.white);
      },
    });
  }

  private shockwave(x: number, y: number, color: number) {
    const ring = this.add.circle(x, y, 20).setStrokeStyle(6, color, 1).setDepth(29).setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: ring, scale: 6, alpha: 0, duration: 500, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }

  // 知らせは重ならないように順番に出す
  private toast(s: string, color = 0xf7931a) {
    if (this.toastMs > 0) this.toastQueue.push([s, color]);
    else this.showToast(s, color);
  }

  private showToast(s: string, color: number) {
    this.toastText.setText(s);
    const w = this.toastText.width + 70;
    const h = 76;
    this.toastBg.clear();
    this.toastBg.fillStyle(0x0b0f2e, 0.95);
    this.toastBg.fillRoundedRect(-w / 2, -h / 2, w, h, h / 2);
    this.toastBg.lineStyle(4, color, 1);
    this.toastBg.strokeRoundedRect(-w / 2, -h / 2, w, h, h / 2);
    this.toastBox.setVisible(true).setScale(0.6).setAlpha(0);
    this.tweens.add({ targets: this.toastBox, scale: 1, alpha: 1, duration: 220, ease: 'Back.easeOut' });
    this.toastMs = 2000;
  }

  private popup(x: number, y: number, s: string, size = 44, color: string = colors.orangeLight) {
    const t = this.text(x, y, s, size, color, fonts.retro).setOrigin(0.5).setDepth(40).setStroke('#0B1530', 8);
    t.setShadow(0, 0, color, 14, true, true);
    t.setScale(0.3);
    this.tweens.add({ targets: t, scale: 1, duration: 200, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, y: y - 70, alpha: 0, delay: 450, duration: 650, onComplete: () => t.destroy() });
  }
}
