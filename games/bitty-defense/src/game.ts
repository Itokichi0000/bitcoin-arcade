// ビッティ防衛隊 本体（Three.js）。index.ts の mount() から動的 import される。
//
// 流れ：操作説明（3秒）→ ウェーブ1（UFO）→ クリア → ウェーブ2（小型怪獣）→ クリア → 強化アイテムの案内
//      → ボス（警告 → 登場）→ 撃破演出 → 結果 → ランキング → exit
// やられたら：コンティニュー？（10秒）→ 払えば残高まんたんで、そのウェーブの最初から
// 止まっている間（pause）は requestAnimationFrame ごと止めるので、敵・弾・タイマーはすべて止まる。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { CameraFrame, CameraLandmark, GameContext, GameMeta, GameModule } from '@bg/types';
import { GestureTracker, synthPose, type GestureFrame } from './gesture';
import { colors } from '@bg/ui';
import { Hud, fmt } from './hud';
import { registerDefenseSounds } from './audio';
import { Fx } from './fx';
import { Kit, type FlashMat, type Kind } from './models';
import type { Art } from './art';
import { EYE_Y, buildWorld, makeEnvironment, setPointScale, type World } from './world';

type Phase = 'howto' | 'banner' | 'play' | 'clear' | 'offer' | 'continue' | 'bossDown' | 'result' | 'end';

const TOTAL_TIME = 120;
const MAX_HEALTH = 100;
const MAX_ENEMIES = 20; // 同時に出る敵（ボス・UFO・怪獣）の上限
const MAX_SHOTS = 12;
const BOOST_ID = 'cannon-boost';
const CONTINUE_SEC = 10;
const OFFER_SEC = 10;
// ボス戦の手だすけ：ボス戦の最初の 8秒・16秒で「ボスに与えたダメージの速さ」を見て、
// このままだと BOSS_TARGET_S 秒より長くかかる人だけ ボスの体力を下げる（割合は保つのでゲージは飛ばない）。
// 上手い人（中級以上）は 560 のまま。下げても BOSS_HP_MIN より下にはしない
const BOSS_TARGET_S = 28;
const BOSS_HP_MIN = 200;
const BOSS_ASSIST_AT = [8, 16];
const BOSS_HP = 560; // 上手い人でもボス戦が山場になる長さ（11/26 調整：420 では登場後5秒で倒されていた）
const BOSS_INTRO = 4.6; // ボスの警告〜登場（秒）
const COMBO_WINDOW = 2.4;
const TIME_BONUS = 50; // ボスを倒したときの のこり1秒あたり（はやく倒すほど高い点＝上手さが点に出る）
// 身振り
const MOUSE_PRIORITY_MS = 1500; // マウスを動かしたら、この間は身振りのねらいを使わない
const GESTURE_ASSIST = 1.4; // 身振りのときは当たり判定を少し大きく（手のブレを吸収）
const DWELL_SEC = 1.4; // ボタンに手をかざしつづける時間

const WAVES = [
  { kind: 'ufo' as const, count: 12, maxAlive: 4, interval: 2.0, maxTime: 38, title: 'ウェーブ 1', sub: 'ほうていつうか UFOを うちおとせ！' },
  { kind: 'monster' as const, count: 18, maxAlive: 7, interval: 1.5, maxTime: 38, title: 'ウェーブ 2', sub: 'インフレかいじゅうが とんでくる！' },
  { kind: 'boss' as const, count: 1, maxAlive: 1, interval: 0, maxTime: 999, title: 'ボスせん', sub: 'インフレだいまおう あらわる！' },
];

const SCORE = { ufo: 100, monster: 150, shot: 10, boss: 3000, bossHit: 2 };
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const DEBRIS: Record<Kind, THREE.Color> = {
  ufo: new THREE.Color('#aeb8cc'),
  monster: new THREE.Color('#a24ae0'),
  boss: new THREE.Color('#8c1f5a'),
  shot: new THREE.Color('#ff5030'),
};

interface Enemy {
  kind: Kind;
  obj: THREE.Group;
  parts: Record<string, THREE.Object3D>;
  mats: FlashMat[];
  color: THREE.Color;
  active: boolean;
  leaving: boolean;
  hp: number;
  maxHp: number;
  radius: number;
  r: number;
  theta: number;
  y: number;
  tr: number;
  speed: number;
  omega: number;
  phase: number;
  t: number;
  fireT: number;
  summonT: number;
  flash: number;
  punch: number;
  dmg: number;
  vel: THREE.Vector3;
  baseTheta: number;
  roared: boolean;
  angry: boolean;
}

export class DefenseGame {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private envRT: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private hud: Hud;
  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver | null = null;
  private offs: (() => void)[] = [];
  private world: World;
  private kit: Kit;
  private fx: Fx;

  private raf = 0;
  private running = false;
  private paused = false;
  private destroyed = false;
  private busy = false;
  private lastT = 0;
  private clock = 0;
  private fpsFrames = 0;
  private fpsT = 0;
  private slowSec = 0;
  private quality = 0;
  private autoQuality = true;
  private w = 1;
  private h = 1;
  private baseFov = 70;

  // 視点
  private yaw = 0;
  private pitch = 0.08;
  private locked = false;
  private mouseNdc: { x: number; y: number } | null = null;
  private leftDown = false;
  private rightDown = false;
  private trauma = 0;
  private fovKick = 0;
  private hitStop = 0;
  private slowmo = 0;

  // 身振り（カメラ）
  private gest = new GestureTracker();
  private camOff: (() => void) | null = null;
  private camLive = false; // カメラ（または開発用の合成フレーム）が動いている
  private camLm: CameraLandmark[] | null = null;
  private mouseAt = -1e9;
  private gesturePlay = false; // いま身振りで遊んでいる（人が映っていて、マウスを最近さわっていない）
  private gestureAim = false; // 身振りのねらいが有効
  private gestureUsed = false; // このプレイで一度でも身振りでねらった
  private howtoSec = 3;
  private autoFiring = false;

  // 進行
  private phase: Phase = 'howto';
  private phaseT = 0;
  private waveIdx = 0;
  private waveT = 0;
  private spawned = 0;
  private spawnTimer = 0;
  private timeLeft = TOTAL_TIME;
  private health = MAX_HEALTH;
  private score = 0;
  private waveStartScore = 0;
  private waveStartTime = TOTAL_TIME;
  private boost = false;
  private continues = 0;
  private countT = 0;
  private lastCountSec = -1;
  private bossDefeated = false;
  private bannerDur = 2.2;
  private combo = 0;
  private comboT = 0;
  private maxCombo = 0;
  private kills = 0;
  private weakT = 0;
  // ボスの体力を決めるための記録（ウェーブ1・2の命中率）と、ボス戦の記録
  private zaps = 0;
  private zapHits = 0;
  private bossDmg = 0;
  private bossT = 0;
  private bossStartLeft = 0;
  private assistStep = 0;
  private boomT = 0;

  // 武器
  private fireCd = 0;
  private shotCount = 0;
  private charge = 0;
  private chargeStage = -1;
  private cannonCd = 0;
  private recoil = 0;

  // オブジェクト
  private enemies: Enemy[] = [];
  private gun: THREE.Group;
  private muzzle: THREE.Object3D;
  private coilMat: THREE.MeshStandardMaterial;
  private backMat: THREE.MeshStandardMaterial;
  private orb: THREE.Sprite;
  private flashSprite: THREE.Sprite;
  private gunMats: THREE.Material[];
  private flashT = 0;

  // 作業用
  private ray = new THREE.Raycaster();
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private muzzleW = new THREE.Vector3();
  private ndc = new THREE.Vector2();
  private sphere = new THREE.Sphere();
  private eye = new THREE.Vector3(0, EYE_Y, 0);

  constructor(
    private container: HTMLElement,
    private ctx: GameContext,
    private meta: GameMeta,
    private module: GameModule,
    art: Art,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.canvas = this.renderer.domElement;
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', display: 'block', cursor: 'none', zIndex: '1' });
    container.append(this.canvas);

    this.camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 1400);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.copy(this.eye);
    this.scene.add(this.camera);

    this.envRT = makeEnvironment(this.renderer);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.45;

    this.kit = new Kit(art);
    this.world = buildWorld(this.scene, this.kit.tex.glow, art);
    this.fx = new Fx(this.scene, this.kit.tex.glow);
    this.fx.eye.copy(this.eye);
    const g = this.kit.buildGun();
    this.gun = g.gun;
    this.muzzle = g.muzzle;
    this.coilMat = g.coilMat;
    this.backMat = g.backMat;
    this.orb = g.orb;
    this.flashSprite = g.flash;
    this.gunMats = g.mats;
    this.gun.position.set(0.3, -0.26, -0.85);
    this.gun.scale.setScalar(0.42);
    this.camera.add(this.gun);
    // 砲だけを照らす小さな光（夜でも形が見える）
    const gunLight = new THREE.PointLight('#ffd0a0', 1.6, 3, 2);
    gunLight.position.set(0.6, 0.4, 0);
    this.camera.add(gunLight);
    // 見ている方向の敵を前から照らす光（夕日が敵のうしろ側なので、形と色が見えるように）
    const faceLight = new THREE.DirectionalLight('#ffe2cc', 0.9);
    faceLight.position.set(1.5, 2.5, 1);
    faceLight.target.position.set(0, 0, -10);
    this.camera.add(faceLight, faceLight.target);

    // ポストエフェクト：ブルーム（光るものだけをにじませる）
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.55, 0.45, 1.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    registerDefenseSounds();
    this.prewarm();

    this.hud = new Hud(container);
    this.resize();
    this.bindInput();
  }

  // 敵・演出を先に作って、見えない小さな画面に1回描いておく
  // （シェーダーのコンパイルとテクスチャの転送をここで済ませ、プレイ中の「初めて出た瞬間」のカクつきをなくす）
  private prewarm() {
    const list: Enemy[] = [];
    for (let i = 0; i < 4; i++) list.push(this.newEnemy('ufo'));
    for (let i = 0; i < 7; i++) list.push(this.newEnemy('monster'));
    list.push(this.newEnemy('boss'));
    for (let i = 0; i < 4; i++) list.push(this.newEnemy('shot'));
    // カメラの正面（-z）に並べる
    list.forEach((e, i) => {
      e.obj.visible = true;
      e.obj.position.set((i % 6) * 6 - 15, EYE_Y + Math.floor(i / 6) * 5 - 4, -40);
    });
    const at = new THREE.Vector3(0, EYE_Y, -30);
    this.fx.explode(at, 6, 'fire', DEBRIS.ufo, 6);
    this.fx.explode(at, 6, 'pink');
    this.fx.explode(at, 6, 'green');
    this.fx.bolt(this.eye, at, this.eye, 0.035, new THREE.Color(2.6, 2.0, 0.5), 0.1);
    this.fx.beam(this.eye, at, this.eye, 0.12, new THREE.Color(3.2, 1.4, 0.3), 0.38);
    this.fx.hit(at, true);
    this.fx.trail(at, new THREE.Color(2.2, 0.4, 0.2), 0.9);
    this.fx.update(0.016);
    this.renderer.compile(this.scene, this.camera);
    const rt = new THREE.WebGLRenderTarget(64, 36);
    const prevRT = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(prevRT);
    rt.dispose();
    for (const e of list) e.obj.visible = false;
    this.fx.clear();
  }

  // ---------------- ライフサイクル ----------------
  start() {
    this.phase = 'howto';
    this.phaseT = 0;
    const cam = !!this.ctx.camera;
    this.howtoSec = cam ? 5 : 3; // 身振りの説明も読めるように少し長く
    this.hud.showHowto(cam);
    void this.startCamera();
    this.updateHud();
    this.running = true;
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    this.exposeDebug();
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.leftDown = this.rightDown = false;
    this.unlock();
    this.container.dataset.paused = '1';
  }

  resume() {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.container.dataset.paused = '0';
    this.running = true;
    this.lastT = performance.now(); // 止まっていた時間を飛ばさない
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.offs.forEach((f) => f());
    this.offs = [];
    this.ro?.disconnect();
    this.unlock();
    this.stopCamera();
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !(o as THREE.Sprite).isSprite) geos.add(m.geometry);
      if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => mats.add(x));
      (o as THREE.InstancedMesh).dispose?.();
    });
    this.gunMats.forEach((m) => mats.add(m));
    mats.forEach((m) => {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) texs.add(v);
      m.dispose();
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    this.world.dispose();
    this.fx.dispose();
    this.kit.dispose();
    this.envRT.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.scene.clear();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.hud.destroy();
    if (import.meta.env.DEV) delete (window as unknown as Record<string, unknown>).__bd;
  }

  // ---------------- 入力 ----------------
  private listen<K extends keyof DocumentEventMap>(t: Document, type: K, fn: (e: DocumentEventMap[K]) => void): void;
  private listen<K extends keyof WindowEventMap>(t: Window, type: K, fn: (e: WindowEventMap[K]) => void): void;
  private listen<K extends keyof HTMLElementEventMap>(t: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void): void;
  private listen(t: EventTarget, type: string, fn: (e: never) => void) {
    const h = fn as unknown as EventListener;
    t.addEventListener(type, h);
    this.offs.push(() => t.removeEventListener(type, h));
  }

  private bindInput() {
    const c = this.container;
    this.listen(c, 'contextmenu', (e) => e.preventDefault());
    this.listen(c, 'mousedown', (e) => {
      this.mouseAt = performance.now();
      if (this.paused || this.busy) return;
      if (!this.canShoot() && this.phase !== 'howto') return;
      if (e.button === 0) this.leftDown = true;
      if (e.button === 2) this.rightDown = true;
      if (!this.locked) this.lock();
    });
    this.listen(window, 'mouseup', (e) => {
      if (e.button === 0) this.leftDown = false;
      if (e.button === 2) this.rightDown = false;
    });
    this.listen(window, 'blur', () => (this.leftDown = this.rightDown = false));
    this.listen(document, 'mousemove', (e) => {
      // 本当にマウスが動いたときだけ（画面の変化で出る 0 の mousemove は無視）
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) this.mouseAt = performance.now();
      if (this.paused) return;
      if (this.locked) {
        if (!this.canLook()) return;
        this.yaw -= e.movementX * 0.0024;
        this.pitch -= e.movementY * 0.0024;
        this.clampPitch();
      } else {
        const r = c.getBoundingClientRect();
        if (r.width === 0) return;
        this.mouseNdc = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -(((e.clientY - r.top) / r.height) * 2 - 1) };
      }
    });
    this.listen(c, 'mouseleave', () => (this.mouseNdc = null));
    this.listen(document, 'pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.mouseNdc = null;
    });
    this.listen(document, 'pointerlockerror', () => (this.locked = false));

    this.offs.push(
      this.ctx.input.on('ok', () => {
        if (this.paused || this.busy || this.phaseT < 0.6) return;
        if (this.phase === 'offer') this.skipOffer();
        else if (this.phase === 'continue') void this.doContinue();
        else if (this.phase === 'result' && this.phaseT > 2.5) void this.finish(); // 結果は読めたら スペースで すすめる
      }),
      this.ctx.input.on('button2', () => {
        if (this.paused || this.busy || this.phaseT < 0.6) return;
        if (this.phase === 'offer') void this.buyBoost();
        else if (this.phase === 'continue') this.quit();
      }),
    );

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(c);
  }

  // ---------------- 身振り（カメラ） ----------------
  // カメラが無い・許可されない・読み込めないときは、だまってマウスとキーボードだけで続ける
  private async startCamera() {
    const cam = this.ctx.camera;
    if (!cam) return;
    try {
      await cam.start('pose');
    } catch (e) {
      console.warn('[bitty-defense] カメラが使えないので、マウス・キーボードで遊びます', e);
      // あそびかたの「からだ」の段は出さない（使えない説明はまぎらわしい）
      if (!this.destroyed && this.phase === 'howto') {
        this.hud.hideHowto();
        this.hud.showHowto(false);
        this.howtoSec = 3;
      }
      return;
    }
    if (this.destroyed) {
      cam.stop();
      return;
    }
    this.camOff = cam.onFrame((f) => this.onCamFrame(f));
    this.camLive = true;
    try {
      this.hud.attachCamera(cam.previewElement());
    } catch {
      /* プレビューが出せなくても遊べる */
    }
  }

  private stopCamera() {
    this.camOff?.();
    this.camOff = null;
    this.camLive = false;
    this.camLm = null;
    try {
      this.ctx.camera?.stop();
    } catch {
      /* もう止まっている */
    }
    this.hud.detachCamera();
  }

  // カメラのフレーム（カメラ側の requestAnimationFrame から来る）。判定だけして、使うのは update()
  private onCamFrame(f: CameraFrame | GestureFrame) {
    if (this.destroyed || this.paused) return;
    this.gest.update(f, performance.now());
    this.camLm = (f.person?.landmarks as CameraLandmark[] | undefined) ?? null;
  }

  private updateGesture(dt: number) {
    const g = this.gest.state;
    const now = performance.now();
    this.gesturePlay = this.camLive && g.present && now - this.mouseAt > MOUSE_PRIORITY_MS;
    this.gestureAim = this.gesturePlay && g.aiming;
    if (this.gestureAim) {
      this.gestureUsed = true;
      if (this.locked) this.unlock(); // 身振りの間は Pointer Lock を使わない
    }
    this.hud.setGestureMode(this.gesturePlay);
    if (this.camLive) this.hud.drawPose(this.camLm, g, this.charge);
    // ボタンの場面：手をかざしつづけると押せる
    if ((this.phase === 'offer' || this.phase === 'continue') && this.gestureAim && !this.busy && this.phaseT > 1) {
      const px = ((g.x + 1) / 2) * this.w;
      const py = ((1 - g.y) / 2) * this.h;
      const prog = this.hud.dwell(px, py, dt, DWELL_SEC);
      if (this.phase === 'offer' || this.phase === 'continue') this.hud.setHand(px, py, prog);
    } else this.hud.setHand(null, null);
  }

  private lock() {
    // Pointer Lock が使えない環境（ヘッドレス、キオスクの癖）でも、マウス位置で狙えるので失敗しても無視
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* 使えない */
    }
  }

  private unlock() {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.locked = false;
  }

  private canShoot() {
    return this.phase === 'play' || this.phase === 'banner' || this.phase === 'clear';
  }
  private canLook() {
    return this.phase === 'play' || this.phase === 'banner' || this.phase === 'howto' || this.phase === 'clear';
  }
  private clampPitch() {
    this.pitch = Math.max(-0.75, Math.min(1.0, this.pitch));
  }

  private pixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    return this.quality === 0 ? Math.min(dpr, 1.5) : 1;
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.w = w;
    this.h = h;
    const pr = this.pixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    // ブルームは半分の解像度で十分（軽くする）
    this.bloom.resolution.set(Math.round((w * pr) / 2), Math.round((h * pr) / 2));
    this.camera.aspect = w / h;
    this.baseFov = w / h < 1.5 ? 78 : 70;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    setPointScale(this.scene, (h * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(this.baseFov) / 2)));
    this.hud.resize(w, h);
    if (!this.running && !this.destroyed) this.render(); // 止まっていても絵を残す
  }

  private render() {
    this.composer.render();
  }

  // 実機で重いときだけ画質を下げる（解像度 → ブルーム の順）
  private watchFps(dt: number) {
    this.fpsFrames++;
    this.fpsT += dt;
    if (this.fpsT < 1) return;
    const fps = this.fpsFrames / this.fpsT;
    this.container.dataset.fps = String(Math.round(fps));
    this.container.dataset.quality = String(this.quality);
    this.fpsFrames = 0;
    this.fpsT = 0;
    if (!this.autoQuality) return;
    if (fps < 48 && this.phase !== 'howto') this.slowSec++;
    else this.slowSec = Math.max(0, this.slowSec - 1);
    if (this.slowSec >= 3 && this.quality < 2) {
      this.quality++;
      this.slowSec = 0;
      if (this.quality === 2) this.bloom.enabled = false;
      this.resize();
    }
  }

  // ---------------- 敵 ----------------
  private newEnemy(kind: Kind): Enemy {
    const model = this.kit.build(kind);
    model.obj.visible = false;
    this.scene.add(model.obj);
    const color = DEBRIS[kind].clone();
    const e: Enemy = {
      kind,
      obj: model.obj,
      parts: model.parts,
      mats: model.mats,
      color,
      active: false,
      leaving: false,
      hp: 1,
      maxHp: 1,
      radius: model.radius,
      r: 0,
      theta: 0,
      y: 0,
      tr: 0,
      speed: 0,
      omega: 0,
      phase: 0,
      t: 0,
      fireT: 0,
      summonT: 0,
      flash: 0,
      punch: 0,
      dmg: 0,
      vel: new THREE.Vector3(),
      baseTheta: 0,
      roared: false,
      angry: false,
    };
    if (kind === 'monster') {
      const limb = model.mats[2];
      if (limb) e.color.copy(limb.m.color);
    }
    this.enemies.push(e);
    return e;
  }

  private baseScale(kind: Kind) {
    return kind === 'ufo' ? 3 : kind === 'monster' ? 1.45 : kind === 'boss' ? 1.25 : 1;
  }

  private countActive(pred: (e: Enemy) => boolean) {
    let n = 0;
    for (const e of this.enemies) if (e.active && pred(e)) n++;
    return n;
  }

  private obtain(kind: Kind): Enemy | null {
    if (kind === 'shot') {
      if (this.countActive((e) => e.kind === 'shot') >= MAX_SHOTS) return null;
    } else if (this.countActive((e) => e.kind !== 'shot') >= MAX_ENEMIES) return null;
    const e = this.enemies.find((x) => !x.active && x.kind === kind) ?? this.newEnemy(kind);
    e.active = true;
    e.leaving = false;
    e.t = 0;
    e.flash = 0;
    e.punch = 0;
    e.roared = false;
    e.angry = false;
    e.obj.visible = true;
    e.obj.rotation.set(0, 0, 0);
    e.obj.scale.setScalar(this.baseScale(kind));
    for (const fm of e.mats) {
      fm.m.emissive.copy(fm.base);
      fm.m.emissiveIntensity = fm.baseI;
    }
    return e;
  }

  private forwardTheta() {
    // カメラの正面方向を、敵の配置に使う角度（x=cos, z=sin）にする
    return Math.atan2(-Math.cos(this.yaw), -Math.sin(this.yaw));
  }

  private spawn(kind: 'ufo' | 'monster') {
    const e = this.obtain(kind);
    if (!e) return;
    const early = this.spawned < 3;
    // はじめの数体は正面から。そのあとは正面寄りに少しずつ広がる（うしろばかりにならない）
    // 身振りで遊んでいるときは、うしろまでは回りこませない（見回すのがたいへんなので）
    const spread = early ? 0.6 : Math.min(this.gestureUsed ? 1.5 : Math.PI, 0.9 + this.spawned * 0.12);
    e.theta = this.forwardTheta() + rand(-spread, spread);
    e.phase = rand(0, 10);
    if (kind === 'ufo') {
      e.hp = e.maxHp = 3;
      e.r = rand(100, 120);
      e.tr = rand(22, 34);
      e.y = EYE_Y + rand(-1, 14);
      e.speed = rand(10, 14);
      e.omega = rand(0.08, 0.2) * (Math.random() < 0.5 ? -1 : 1);
      e.fireT = rand(1.8, 3.0);
      e.dmg = 5;
    } else {
      e.hp = e.maxHp = 4;
      e.r = rand(85, 100);
      e.y = EYE_Y + rand(4, 20); // ビルに隠れないよう高めを飛ぶ
      e.speed = rand(5.5, 8) + Math.min(2.5, this.spawned * 0.12); // 後半ほど速く
      e.omega = rand(0.6, 1.2);
      e.dmg = 10;
    }
    this.spawned++;
  }

  private spawnMonsterAt(theta: number, r: number, y: number) {
    const e = this.obtain('monster');
    if (!e) return;
    e.hp = e.maxHp = 4;
    e.theta = theta;
    e.r = r;
    e.y = y;
    e.speed = rand(6, 8);
    e.omega = rand(0.6, 1.2);
    e.phase = rand(0, 10);
    e.dmg = 10;
    this.fx.explode(this.v1.set(Math.cos(theta) * r, y, Math.sin(theta) * r), 3, 'pink');
  }

  private spawnBoss() {
    const e = this.obtain('boss');
    if (!e) return;
    e.hp = e.maxHp = BOSS_HP;
    this.bossStartLeft = this.timeLeft;
    this.bossT = 0;
    this.bossDmg = 0;
    this.assistStep = 0;
    e.baseTheta = this.forwardTheta();
    e.theta = e.baseTheta;
    e.r = 46;
    e.y = EYE_Y + 90;
    e.fireT = 3.0;
    e.summonT = 8;
    e.dmg = 7;
    e.obj.position.set(Math.cos(e.theta) * e.r, e.y, Math.sin(e.theta) * e.r);
  }

  private fireShot(from: THREE.Vector3, dmg: number, speed: number, offset?: THREE.Vector3) {
    const s = this.obtain('shot');
    if (!s) return;
    s.obj.position.copy(from);
    if (offset) s.obj.position.add(offset);
    s.dmg = dmg;
    s.speed = speed;
    s.hp = s.maxHp = 1;
    // 少しずれた場所をねらう（全部は当たらない）
    this.v1.set(rand(-2.6, 2.6), rand(-1.6, 1.6), rand(-2.6, 2.6)).add(this.eye);
    s.vel.subVectors(this.v1, s.obj.position).normalize().multiplyScalar(speed);
    this.fx.hit(s.obj.position);
  }

  // ---------------- ループ ----------------
  private frame = (t: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = (t - this.lastT) / 1000;
    this.lastT = t;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    this.watchFps(dt);
    try {
      this.update(dt);
      this.render();
      this.postRender(dt);
    } catch (e) {
      console.error('[bitty-defense]', e);
    }
  };

  private update(dt: number) {
    // ヒットストップ（ほんの一瞬止める）とスローモーション
    let gdt = dt;
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      gdt = dt * 0.05;
    } else if (this.slowmo > 0) {
      this.slowmo -= dt;
      gdt = dt * 0.3;
    }
    this.clock += dt;
    this.phaseT += dt;
    this.updateGesture(dt);
    this.updateLook(dt);
    this.world.update(dt, this.clock);
    if (this.comboT > 0) {
      this.comboT -= gdt;
      if (this.comboT <= 0) this.combo = 0;
    }
    this.weakT -= dt;
    this.autoFiring = false;
    switch (this.phase) {
      case 'howto':
        this.yaw += dt * 0.15;
        if (this.phaseT >= this.howtoSec) {
          this.hud.hideHowto();
          this.startWave(0);
        }
        break;
      case 'banner':
        this.updateWeapons(dt);
        this.updateEnemies(gdt, false);
        if (WAVES[this.waveIdx].kind === 'boss') this.bossIntro();
        if (this.phaseT >= this.bannerDur) {
          this.hud.hideBanner();
          this.hud.setWarning(false);
          this.phase = 'play';
          this.phaseT = 0;
        }
        break;
      case 'play':
        this.timeLeft -= gdt;
        this.waveT += gdt;
        if (WAVES[this.waveIdx].kind === 'boss') {
          this.bossT += gdt;
          this.bossAssist();
        }
        this.updateWeapons(dt);
        this.updateSpawns(gdt);
        this.updateEnemies(gdt, true);
        if (this.phase === 'play') this.checkWave();
        if (this.phase === 'play' && this.timeLeft <= 0) {
          this.timeLeft = 0;
          this.showResult(false);
        }
        break;
      case 'clear':
        this.updateWeapons(dt);
        this.updateEnemies(gdt, false);
        if (this.phaseT >= 1.8) {
          this.hud.hideBanner();
          if (this.waveIdx + 1 === 2 && !this.boost && this.boostItem()) this.openOffer();
          else this.startWave(this.waveIdx + 1);
        }
        break;
      case 'offer':
      case 'continue': {
        this.updateEnemies(gdt, false);
        this.countT -= dt;
        const s = Math.max(0, Math.ceil(this.countT));
        if (s !== this.lastCountSec) {
          this.lastCountSec = s;
          this.hud.setCount(`あと ${s}`);
          if (this.phase === 'continue' && s > 0) this.ctx.audio.sfx('countdown');
        }
        if (this.countT <= 0) {
          if (this.phase === 'offer') this.skipOffer();
          else this.quit();
        }
        break;
      }
      case 'bossDown':
        this.updateBossDown(dt);
        this.updateEnemies(gdt, false);
        break;
      case 'result':
        this.updateEnemies(gdt, false);
        // おいわいの花火
        if (this.bossDefeated && this.phaseT < 4 && Math.random() < dt * 3) {
          const th = this.forwardTheta() + rand(-0.8, 0.8);
          const p = this.v1.set(Math.cos(th) * rand(60, 90), EYE_Y + rand(15, 40), Math.sin(th) * rand(60, 90));
          this.fx.sparks.emit(p, 60, 30, new THREE.Color().setHSL(Math.random(), 0.9, 0.6).multiplyScalar(3), 1.6, 1.4, 6, 1.6);
          this.fx.explode(p, 2, Math.random() < 0.5 ? 'pink' : 'fire');
        }
        if (this.phaseT >= (this.bossDefeated ? 6 : 5)) void this.finish();
        break;
      case 'end':
        break;
    }
    const fxDt = this.hitStop > 0 ? dt * 0.1 : this.slowmo > 0 ? dt * 0.4 : dt;
    this.fx.update(fxDt);
    this.hud.setLockOn(this.autoFiring);
    this.updateGun(dt);
    this.updateHud();
  }

  private updateLook(dt: number) {
    if (this.canLook() && this.phase !== 'howto') {
      const inp = this.ctx.input;
      const kx = (inp.isDown('right') ? 1 : 0) - (inp.isDown('left') ? 1 : 0);
      const ky = (inp.isDown('up') ? 1 : 0) - (inp.isDown('down') ? 1 : 0);
      this.yaw -= kx * 1.7 * dt;
      this.pitch += ky * 1.1 * dt;
      // Pointer Lock が無いとき：マウスを画面の端に寄せると、そっちを向く
      if (this.gestureAim) {
        // 身振り：照準を画面のはしに寄せると、そっちを向く（はしは少しせまく、ゆっくり）
        const g = this.gest.state;
        const edge = (v: number) => {
          const a = Math.abs(v);
          return a < 0.7 ? 0 : Math.sign(v) * Math.min(1, (a - 0.7) / 0.27);
        };
        this.yaw -= edge(g.x) * 1.6 * dt;
        this.pitch += edge(g.y) * 0.9 * dt;
      } else if (!this.locked && this.mouseNdc) {
        const edge = (v: number) => {
          const a = Math.abs(v);
          return a < 0.6 ? 0 : Math.sign(v) * Math.min(1, (a - 0.6) / 0.35);
        };
        this.yaw -= edge(this.mouseNdc.x) * 1.9 * dt;
        this.pitch += edge(this.mouseNdc.y) * 1.1 * dt;
      }
      this.clampPitch();
    }
    // 画面のゆれ（強さの2乗で効かせる。なめらかなゆれ）
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const sh = this.trauma * this.trauma;
    const T = this.clock * 40;
    const ox = (Math.sin(T * 1.13) + Math.sin(T * 2.71 + 1.3) * 0.5) * sh * 0.035;
    const oy = (Math.sin(T * 1.37 + 2.1) + Math.sin(T * 3.11) * 0.5) * sh * 0.035;
    const oz = Math.sin(T * 0.97 + 4.2) * sh * 0.03;
    this.camera.rotation.set(this.pitch + ox, this.yaw + oy, oz);
    this.camera.position.set(0, EYE_Y + Math.sin(T * 1.9) * sh * 0.25, 0);
    this.fovKick = Math.max(0, this.fovKick - dt * 22);
    const fov = this.baseFov + this.fovKick;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
    // 砲をねらいに向ける
    this.ray.setFromCamera(this.aimNdc(), this.camera);
    this.ray.ray.at(60, this.v3);
    this.recoil = Math.max(0, this.recoil - dt * 6);
    const jitter = this.charge > 0.6 ? (this.charge - 0.6) * 0.01 : 0;
    this.gun.position.set(0.3 + rand(-jitter, jitter), -0.26 + rand(-jitter, jitter), -0.85 + this.recoil * 0.07);
    this.gun.lookAt(this.v3);
  }

  private aimNdc(): THREE.Vector2 {
    if (this.gestureAim) return this.ndc.set(this.gest.state.x, this.gest.state.y);
    if (!this.locked && this.mouseNdc) return this.ndc.set(this.mouseNdc.x, this.mouseNdc.y);
    return this.ndc.set(0, 0);
  }

  private shake(n: number) {
    this.trauma = Math.min(1, Math.max(this.trauma, n));
  }

  // ---------------- 武器 ----------------
  private updateWeapons(dt: number) {
    const inp = this.ctx.input;
    // 身振り：照準が敵に重なっている間は自動で連射。もうかたほうの手を頭より上にあげている間は「ため」
    const autoFire = this.gestureAim && this.canShoot() && this.pick().e !== null;
    this.autoFiring = autoFire;
    const rapid = this.leftDown || inp.isDown('ok') || autoFire;
    const charging = this.rightDown || inp.isDown('button2') || (this.gesturePlay && this.gest.state.charging);
    this.fireCd -= dt;
    this.cannonCd -= dt;
    if (rapid && this.fireCd <= 0) {
      this.fireCd = 0.09;
      this.fireLightning();
    }
    const chargeTime = this.boost ? 0.6 : 1.2;
    if (charging && this.cannonCd <= 0) {
      const before = this.charge;
      this.charge = Math.min(1, this.charge + dt / chargeTime);
      const stage = Math.min(4, Math.floor(this.charge * 5));
      if (stage !== this.chargeStage) {
        this.chargeStage = stage;
        this.ctx.audio.sfx(`bd-charge${stage}`);
      }
      this.muzzle.getWorldPosition(this.muzzleW);
      this.fx.chargeSuck(this.muzzleW, this.charge);
      if (before < 1 && this.charge >= 1) this.fireCannon();
    } else {
      this.charge = Math.max(0, this.charge - dt * 1.5);
      this.chargeStage = -1;
    }
  }

  private updateGun(dt: number) {
    const k = this.charge;
    this.coilMat.emissiveIntensity = 0.6 + k * 4 + (this.flashT > 0 ? 0.8 : 0);
    this.coilMat.emissive.setRGB(1, 0.75 - k * 0.3, 0.25 - k * 0.2);
    this.backMat.emissiveIntensity = 0.55 + k * 2 + Math.sin(this.clock * 3) * 0.1;
    const om = this.orb.material as THREE.SpriteMaterial;
    om.opacity = Math.min(1, k * 1.4);
    this.orb.scale.setScalar(0.05 + k * 0.5 + Math.sin(this.clock * 40) * 0.03 * k);
    if (this.flashT > 0) this.flashT -= dt;
    const fm = this.flashSprite.material as THREE.SpriteMaterial;
    fm.opacity = this.flashT > 0 ? 1 : 0;
  }

  private pick(): { e: Enemy | null; point: THREE.Vector3; weak: boolean } {
    const ray = this.aimRay();
    let best: Enemy | null = null;
    let bestD = Infinity;
    let weak = false;
    for (const e of this.enemies) {
      if (!e.active || e.leaving) continue;
      this.sphere.center.copy(e.obj.position);
      this.sphere.radius = e.radius * (this.gestureAim ? GESTURE_ASSIST : 1);
      const hit = ray.intersectSphere(this.sphere, this.v1);
      if (hit) {
        const d = hit.distanceTo(ray.origin);
        if (d < bestD) {
          bestD = d;
          best = e;
          weak = false;
        }
      }
      // ボスの弱点（むねのコア）
      if (e.kind === 'boss' && e.parts.coreGroup) {
        e.parts.coreGroup.getWorldPosition(this.sphere.center);
        this.sphere.radius = 3.2 * (this.gestureAim ? 1.2 : 1);
        const wh = ray.intersectSphere(this.sphere, this.v1);
        if (wh) {
          const d = wh.distanceTo(ray.origin);
          if (d < bestD + 4) {
            bestD = Math.min(bestD, d);
            best = e;
            weak = true;
          }
        }
      }
    }
    const point = new THREE.Vector3();
    if (best) ray.at(bestD, point);
    else ray.at(140, point);
    return { e: best, point, weak };
  }

  private aimRay() {
    this.ray.setFromCamera(this.aimNdc(), this.camera);
    return this.ray.ray;
  }

  private fireLightning() {
    const { e, point, weak } = this.pick();
    this.muzzle.getWorldPosition(this.muzzleW);
    this.fx.bolt(this.muzzleW, point, this.eye, 0.035, weak ? new THREE.Color(2.4, 0.8, 2.6) : new THREE.Color(2.6, 2.0, 0.5), 0.1);
    this.flashT = 0.045;
    (this.flashSprite.material as THREE.SpriteMaterial).rotation = rand(0, 6);
    this.flashSprite.scale.setScalar(rand(0.3, 0.45));
    this.recoil = Math.min(1, this.recoil + 0.35);
    this.ctx.audio.sfx('bd-zap');
    const inWaves = WAVES[this.waveIdx].kind !== 'boss';
    if (inWaves) this.zaps++;
    if (e) {
      if (inWaves) this.zapHits++;
      this.fx.hit(point, weak);
      this.hud.hitMarker(weak);
      if (this.shotCount++ % 3 === 0) this.ctx.audio.sfx(weak ? 'bd-weak' : 'bd-tick');
      this.damage(e, weak ? 3 : 1, point, weak);
    }
  }

  private fireCannon() {
    const { e, point, weak } = this.pick();
    this.muzzle.getWorldPosition(this.muzzleW);
    this.fx.beam(this.muzzleW, point, this.eye, 0.12, new THREE.Color(3.2, 1.4, 0.3), 0.38);
    this.charge = 0;
    this.chargeStage = -1;
    this.cannonCd = 0.35;
    this.recoil = 1.6;
    this.flashT = 0.12;
    this.flashSprite.scale.setScalar(1.4);
    this.fovKick = 6;
    this.shake(0.55);
    this.hitStop = 0.05;
    this.ctx.audio.sfx('bd-cannon');
    this.fx.explode(point, e ? 7 : 5, 'fire', e ? e.color : undefined);
    // まわりもまきこむ
    const R = 9;
    for (const x of this.enemies) {
      if (!x.active || x.leaving) continue;
      const d = x.obj.position.distanceTo(point);
      if (x === e || d < R + x.radius) this.damage(x, weak && x === e ? 30 : 14, x === e ? point : x.obj.position, weak && x === e);
    }
  }

  private bossAssist() {
    if (this.assistStep >= BOSS_ASSIST_AT.length || this.bossT < BOSS_ASSIST_AT[this.assistStep]) return;
    this.assistStep++;
    const b = this.enemies.find((e) => e.kind === 'boss' && e.active && !e.leaving);
    if (!b || b.hp <= 0) return;
    const rate = this.bossDmg / this.bossT;
    const want = Math.max(BOSS_HP_MIN, Math.round(rate * BOSS_TARGET_S));
    if (want >= b.maxHp) return;
    b.hp = Math.max(1, Math.round((b.hp * want) / b.maxHp)); // 点数は与えたダメージで数えるので整数にそろえる
    b.maxHp = want;
  }

  private damage(e: Enemy, dmg: number, at: THREE.Vector3, weak = false) {
    if (!e.active || e.leaving || this.phase === 'result' || this.phase === 'bossDown') return;
    const real = Math.min(dmg, Math.max(0, e.hp));
    e.hp -= dmg;
    e.flash = 0.08;
    e.punch = Math.min(0.25, e.punch + (e.kind === 'boss' ? 0.02 : 0.12));
    if (e.kind === 'boss') {
      this.bossDmg += real;
      this.addScore(SCORE.bossHit * real);
      if (dmg > 5) this.ctx.audio.sfx('explode');
      if (weak && this.weakT <= 0) {
        this.weakT = 0.7;
        const p = this.toScreen(at);
        if (p) this.hud.floatText('じゃくてん！', p.x, p.y - 40, '#ff7ae8', 1.1);
      }
      if (!e.angry && e.hp < e.maxHp / 2 && e.hp > 0) {
        e.angry = true;
        this.ctx.audio.sfx('bd-roar');
        this.shake(0.7);
        this.hud.toast('だいまおうが おこった！ たまが ふえるぞ', 2.4);
        this.fx.explode(e.obj.position, 10, 'pink');
      }
    }
    if (e.hp <= 0) this.kill(e, at);
  }

  private kill(e: Enemy, at: THREE.Vector3) {
    if (e.kind === 'shot') {
      this.addScore(SCORE.shot);
      const p = this.toScreen(at);
      if (p) this.hud.floatText(`+${SCORE.shot}`, p.x, p.y, '#ffd0a0', 0.7);
      this.ctx.audio.sfx('score');
      this.fx.explode(e.obj.position, 1.6, 'fire');
      this.deactivate(e);
      return;
    }
    // コンボ：つづけて倒すほど点が増える
    this.combo = this.comboT > 0 ? this.combo + 1 : 1;
    this.comboT = COMBO_WINDOW;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.kills++;
    const mult = 1 + Math.min(this.combo - 1, 10) * 0.1;
    const pts = e.kind === 'boss' ? SCORE.boss : Math.round((SCORE[e.kind] * mult) / 10) * 10;
    this.addScore(pts);
    const p = this.toScreen(e.obj.position);
    if (p) this.hud.floatText(`+${pts}`, p.x, p.y - 70, this.combo >= 5 ? '#ff7ae8' : this.combo >= 3 ? '#7df0ff' : '#ffd84f', e.kind === 'boss' ? 2 : 1 + Math.min(this.combo, 10) * 0.04);
    this.hud.setCombo(this.combo);
    this.ctx.audio.sfx('bd-pop');
    this.ctx.audio.sfx('coin');
    if (e.kind === 'boss') {
      this.startBossDown(e);
      return;
    }
    this.hitStop = 0.045;
    this.shake(0.28);
    this.fx.explode(e.obj.position, e.kind === 'ufo' ? 6.5 : 5.5, e.kind === 'ufo' ? 'green' : 'fire', e.color, 6);
    this.deactivate(e);
  }

  private deactivate(e: Enemy) {
    e.active = false;
    e.obj.visible = false;
  }

  private addScore(n: number) {
    this.score += n;
  }

  private hitPlayer(dmg: number) {
    if (this.phase !== 'play' && this.phase !== 'banner') return;
    this.health = Math.max(0, this.health - dmg);
    this.hud.damage();
    this.shake(0.75);
    this.combo = 0;
    this.comboT = 0;
    this.hud.setCombo(0);
    this.ctx.audio.sfx('hit');
    if (this.health <= 0) this.gameOver();
  }

  // ---------------- 敵の動き ----------------
  private updateSpawns(dt: number) {
    const w = WAVES[this.waveIdx];
    if (w.kind === 'boss') return;
    this.spawnTimer -= dt;
    const alive = this.countActive((e) => e.kind === w.kind && !e.leaving);
    if (this.spawned < w.count && alive < w.maxAlive && this.spawnTimer <= 0) {
      this.spawn(w.kind);
      // 後半ほど間隔をつめて盛り上げる
      const ramp = 1 - (this.spawned / w.count) * 0.35;
      this.spawnTimer = w.interval * ramp * rand(0.7, 1.3);
    }
  }

  private checkWave() {
    const w = WAVES[this.waveIdx];
    if (w.kind === 'boss') return;
    const alive = this.countActive((e) => e.kind === w.kind && !e.leaving);
    if ((this.spawned >= w.count && alive === 0) || this.waveT >= w.maxTime) {
      const perfect = this.spawned >= w.count && alive === 0;
      // のこった敵は帰っていく（点数なし）
      for (const e of this.enemies) {
        if (!e.active) continue;
        if (e.kind === 'shot') {
          this.fx.explode(e.obj.position, 1.2);
          this.deactivate(e);
        } else e.leaving = true;
      }
      this.ctx.audio.sfx('bd-clear');
      this.phase = 'clear';
      this.phaseT = 0;
      this.hud.showBanner('ウェーブ クリア！', perfect ? 'ぜんぶ たおした！' : 'つぎが くるぞ！', true);
    }
  }

  private bossIntro() {
    const boss = this.enemies.find((e) => e.kind === 'boss' && e.active);
    if (!boss) return;
    // 登場：カメラをボスのほうへ向ける
    const yawT = Math.atan2(-Math.cos(boss.theta), -Math.sin(boss.theta));
    let d = yawT - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const pitchT = Math.atan2(8, boss.r) * 0.8; // 止まる位置（落ちてくる途中ではなく）
    const k = Math.min(1, this.phaseT / 1.5) * 0.06;
    this.yaw += d * k;
    this.pitch += (pitchT - this.pitch) * k;
    this.clampPitch();
    if (!boss.roared && boss.t > 1.6) {
      boss.roared = true;
      this.ctx.audio.sfx('bd-roar');
      this.shake(0.9);
      this.hud.setWarning(false);
      for (let i = 0; i < 4; i++) {
        this.v1.copy(boss.obj.position).add(this.v2.set(rand(-25, 25), 120, rand(-25, 25)));
        this.fx.bolt(this.v1, boss.obj.position, this.eye, 0.25, new THREE.Color(2.6, 0.8, 3), 0.5, 0.06, 9);
      }
      this.fx.explode(boss.obj.position, 12, 'pink');
    }
  }

  private startBossDown(e: Enemy) {
    this.bossDefeated = true;
    e.leaving = true;
    this.phase = 'bossDown';
    this.phaseT = 0;
    this.boomT = 0;
    this.slowmo = 1.1;
    this.shake(1);
    this.leftDown = this.rightDown = false;
    this.charge = 0;
    this.hud.setCrosshairVisible(false);
    this.hud.setCombo(0);
    for (const x of this.enemies) if (x.active && x !== e) x.kind === 'shot' ? this.deactivate(x) : (x.leaving = true);
    this.fx.explode(e.obj.position, 14, 'pink', e.color, 20);
  }

  private updateBossDown(dt: number) {
    const boss = this.enemies.find((e) => e.kind === 'boss' && e.active);
    this.boomT -= dt;
    if (boss && this.phaseT < 2.2 && this.boomT <= 0) {
      this.boomT = rand(0.1, 0.2);
      const p = this.v1.copy(boss.obj.position).add(this.v2.set(rand(-7, 7), rand(-7, 7), rand(-4, 7)));
      this.fx.explode(p, rand(4, 8), Math.random() < 0.4 ? 'pink' : 'fire', boss.color, 4);
      this.ctx.audio.sfx('bd-pop');
      this.shake(0.5);
    }
    if (boss && this.phaseT >= 2.3) {
      // とどめの大爆発
      this.fx.explode(boss.obj.position, 18, 'fire', boss.color, 40);
      this.fx.explode(boss.obj.position, 12, 'pink');
      this.ctx.audio.sfx('bd-mega');
      this.hud.whiteFlash();
      this.shake(1);
      this.deactivate(boss);
    }
    if (this.phaseT >= 3.2) this.showResult(true);
  }

  private updateEnemies(dt: number, canAttack: boolean) {
    const camPos = this.eye;
    for (const e of this.enemies) {
      if (!e.active) continue;
      e.t += dt;
      if (e.flash > 0) e.flash -= dt;
      e.punch = Math.max(0, e.punch - dt * 2.2);
      const f = e.flash > 0;
      for (const fm of e.mats) {
        if (f) {
          fm.m.emissive.setRGB(1, 1, 1);
          fm.m.emissiveIntensity = 1.4;
        } else if (fm.m.emissiveIntensity !== fm.baseI || !fm.m.emissive.equals(fm.base)) {
          fm.m.emissive.copy(fm.base);
          fm.m.emissiveIntensity = fm.baseI;
        }
      }
      const P = e.parts;
      switch (e.kind) {
        case 'ufo': {
          let warn = 0;
          if (e.leaving) {
            e.y += 18 * dt;
            e.r += 12 * dt;
            if (e.y > EYE_Y + 120) this.deactivate(e);
          } else {
            if (e.r > e.tr) e.r = Math.max(e.tr, e.r - e.speed * dt);
            e.theta += e.omega * dt;
            if (canAttack && e.r <= e.tr + 1) {
              e.fireT -= dt;
              warn = Math.max(0, 1 - e.fireT / 0.8); // 撃つ前に下が光る（よける・先に倒す合図）
              if (e.fireT <= 0) {
                this.fireShot(this.v1.copy(e.obj.position).add(this.v2.set(0, -1.2, 0)), e.dmg, 11);
                e.fireT = rand(3.8, 5.5);
              }
            }
          }
          const yy = e.y + Math.sin(e.t * 1.7 + e.phase) * 1.2;
          e.obj.position.set(Math.cos(e.theta) * e.r, yy, Math.sin(e.theta) * e.r);
          e.obj.lookAt(camPos);
          e.obj.rotateX(0.3); // 少し上面を見せる
          e.obj.rotateZ(Math.sin(e.t * 1.3 + e.phase) * 0.12);
          if (P.spin) P.spin.rotation.y += dt * 2.5;
          const rim = (P.rim as THREE.Mesh).material as THREE.MeshStandardMaterial;
          if (rim.emissiveMap) rim.emissiveMap.offset.x = (e.t * 0.6) % 1;
          const beam = (P.beam as THREE.Mesh).material as THREE.MeshBasicMaterial;
          beam.opacity = warn * 0.5;
          (P.charge as THREE.Sprite).scale.setScalar(0.4 + warn * 2.2);
          ((P.charge as THREE.Sprite).material as THREE.SpriteMaterial).opacity = warn;
          ((P.tip as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setRGB(Math.sin(e.t * 6) > 0 ? 3 : 0.4, 0.3, 0.3);
          e.obj.scale.setScalar(this.baseScale('ufo') * (1 + e.punch));
          break;
        }
        case 'monster': {
          if (e.leaving) {
            e.y += 20 * dt;
            if (e.y > EYE_Y + 100) this.deactivate(e);
          } else {
            e.r -= e.speed * dt;
            e.theta += Math.sin(e.t * e.omega + e.phase) * 0.25 * dt;
          }
          // はばたきながら近づく。近くなるほど目の高さへ
          const k = Math.max(0, Math.min(1, (e.r - 4) / 50));
          const base = e.y * k + (EYE_Y - 1) * (1 - k);
          const flap = Math.sin(e.t * 16 + e.phase);
          const bob = Math.sin(e.t * 3 + e.phase);
          e.obj.position.set(Math.cos(e.theta) * e.r, base + bob * 1.6 * k + bob * 0.3, Math.sin(e.theta) * e.r);
          if (P.body) {
            const sq = 1 + flap * 0.05;
            P.body.scale.set(sq, 1 / sq, sq);
            P.body.rotation.z = Math.sin(e.t * 2.1 + e.phase) * 0.15;
          }
          if (P.wingL) P.wingL.rotation.y = 0.5 + flap * 0.7;
          if (P.wingR) P.wingR.rotation.y = -0.5 - flap * 0.7;
          if (P.armL) P.armL.rotation.x = -0.6 + Math.sin(e.t * 9 + e.phase) * 0.6;
          if (P.armR) P.armR.rotation.x = -0.6 - Math.sin(e.t * 9 + e.phase) * 0.6;
          e.obj.lookAt(camPos);
          e.obj.scale.setScalar(this.baseScale('monster') * (1 + e.punch));
          if (!e.leaving && e.r < 3.5) {
            this.fx.explode(e.obj.position, 3, 'fire', e.color);
            this.deactivate(e);
            if (canAttack) this.hitPlayer(e.dmg);
          }
          break;
        }
        case 'boss':
          this.updateBoss(e, dt, canAttack);
          break;
        case 'shot': {
          // まっすぐ飛ぶ（ねらいが少しずれているので、全部は当たらない）
          e.obj.position.addScaledVector(e.vel, dt);
          const s = 1 + Math.sin(e.t * 20) * 0.12;
          e.obj.scale.setScalar(s);
          if (P.ring) {
            P.ring.lookAt(camPos);
            P.ring.rotation.z += dt * 6;
          }
          if (Math.random() < 0.7) this.fx.trail(e.obj.position, new THREE.Color(2.2, 0.4, 0.2), 0.9);
          if (e.obj.position.distanceTo(camPos) < 1.8) {
            this.deactivate(e);
            this.hitPlayer(e.dmg);
          } else if (e.t > 12) this.deactivate(e);
          break;
        }
      }
    }
  }

  private updateBoss(e: Enemy, dt: number, canAttack: boolean) {
    const P = e.parts;
    const camPos = this.eye;
    if (P.coins) P.coins.rotation.y += dt * (e.angry ? 1.4 : 0.7);
    for (const c of P.coins?.children ?? []) c.rotation.y += dt * 3;
    if (e.leaving) {
      // 撃破演出：ふるえながら沈む
      e.y -= 3 * dt;
      e.obj.position.set(Math.cos(e.theta) * e.r + rand(-0.4, 0.4), e.y, Math.sin(e.theta) * e.r + rand(-0.4, 0.4));
      e.obj.rotation.z += dt * 0.6;
      for (const fm of e.mats) {
        fm.m.emissive.setRGB(1, 0.4, 0.8);
        fm.m.emissiveIntensity = 0.6 + Math.random() * 0.8;
      }
      if (e.y < -20) this.deactivate(e);
      return;
    }
    // 登場：空から落ちてきて、ズシンと止まる
    const enter = Math.max(0, Math.min(1, (e.t - 1.4) / 1.6));
    const ease = enter < 1 ? 1 - Math.pow(1 - enter, 3) : 1;
    const yTarget = EYE_Y + 10 + Math.sin(e.t * 0.9) * 2;
    e.y = EYE_Y + 90 + (yTarget - EYE_Y - 90) * ease;
    e.theta = e.baseTheta + Math.sin(Math.max(0, e.t - 3) * 0.35) * 0.55;
    e.r = 46 + Math.sin(e.t * 0.5) * 5;
    e.obj.position.set(Math.cos(e.theta) * e.r, e.y, Math.sin(e.theta) * e.r);
    e.obj.lookAt(camPos);
    const angry = e.angry;
    let windup = 0;
    if (canAttack && enter >= 1) {
      e.fireT -= dt;
      windup = Math.max(0, 1 - e.fireT / 0.7);
      if (e.fireT <= 0) {
        e.fireT = angry ? 1.6 : 2.4;
        const side = this.v2.set(Math.sin(e.theta), 0, -Math.cos(e.theta)).multiplyScalar(6);
        const from = this.v3.copy(e.obj.position).add(this.v1.set(0, -2, 0));
        this.fireShot(from, e.dmg, 13, side.clone());
        this.fireShot(from, e.dmg, 13, new THREE.Vector3(0, -3, 0));
        this.fireShot(from, e.dmg, 13, side.clone().multiplyScalar(-1));
        if (angry) {
          this.fireShot(from, e.dmg, 15, side.clone().multiplyScalar(0.5).setY(3));
          this.fireShot(from, e.dmg, 15, side.clone().multiplyScalar(-0.5).setY(3));
        }
      }
      e.summonT -= dt;
      if (e.summonT <= 0) {
        e.summonT = angry ? 7 : 10;
        this.spawnMonsterAt(e.theta + 0.25, e.r - 4, e.y - 4);
        this.spawnMonsterAt(e.theta - 0.25, e.r - 4, e.y - 4);
      }
    }
    // うでを振り上げてから撃つ
    const raise = windup * 1.1;
    if (P.armL) P.armL.rotation.set(-raise, 0, -0.5 - Math.sin(e.t * 1.6) * 0.15 - raise * 0.6);
    if (P.armR) P.armR.rotation.set(-raise, 0, 0.5 + Math.sin(e.t * 1.6 + 1) * 0.15 + raise * 0.6);
    if (P.body) {
      const pulse = 1 + (angry ? Math.sin(e.t * 10) * 0.025 : Math.sin(e.t * 2) * 0.012) + e.punch * 0.3;
      P.body.scale.setScalar(pulse);
    }
    if (P.crown) P.crown.rotation.y += dt * 0.4;
    // 弱点のコア：ドクンドクンと光る
    const beat = Math.pow(Math.max(0, Math.sin(e.t * (angry ? 7 : 4.5))), 6);
    if (P.core) {
      P.core.rotation.y += dt * 1.5;
      P.core.rotation.x += dt * 0.7;
      const cm = (P.core as THREE.Mesh).material as THREE.MeshStandardMaterial;
      cm.emissiveIntensity = 2.2 + beat * 3 + windup * 2;
    }
    if (P.coreGlow) (P.coreGlow as THREE.Sprite).scale.setScalar(6 + beat * 3);
    if (P.aura) {
      const am = (P.aura as THREE.Sprite).material as THREE.SpriteMaterial;
      am.color.setRGB(angry ? 2.2 : 1.2, angry ? 0.15 : 0.2, angry ? 0.4 : 1.4);
      am.opacity = 0.45 + windup * 0.3 + Math.sin(e.t * 3) * 0.08;
    }
    if (angry && e.flash <= 0) {
      const skin = e.mats[0];
      if (skin) skin.m.emissive.setRGB(1, 0.55 + Math.sin(e.t * 8) * 0.25, 0.55);
    }
  }

  // ---------------- 進行 ----------------
  private startWave(i: number, retry = false) {
    this.waveIdx = i;
    this.waveT = 0;
    this.spawned = 0;
    this.spawnTimer = 0.4;
    this.waveStartScore = this.score;
    this.waveStartTime = this.timeLeft;
    const w = WAVES[i];
    this.hud.showBanner(retry ? `もういちど ${w.title}` : w.title, w.sub);
    this.phase = 'banner';
    this.phaseT = 0;
    this.bannerDur = 2.2;
    if (w.kind === 'boss') {
      this.bannerDur = BOSS_INTRO;
      this.hud.setWarning(true);
      this.ctx.audio.sfx('bd-warn');
      this.spawnBoss();
    } else this.ctx.audio.sfx('go');
  }

  private boostItem() {
    return this.meta.pricing.items?.find((x) => x.id === BOOST_ID);
  }

  private openOffer() {
    const item = this.boostItem();
    if (!item) return this.startWave(2);
    this.phase = 'offer';
    this.phaseT = 0;
    this.countT = OFFER_SEC;
    this.lastCountSec = -1;
    this.leftDown = this.rightDown = false;
    this.charge = 0;
    this.unlock();
    this.hud.setCrosshairVisible(false);
    this.hud.showOffer(item.sats, () => void this.buyBoost(), () => this.skipOffer());
    this.ctx.audio.sfx('countdown');
  }

  private skipOffer() {
    if (this.phase !== 'offer' || this.busy || this.paused) return;
    this.hud.hidePanel();
    this.hud.setCrosshairVisible(true);
    this.startWave(2);
  }

  // ① 区切りで払う：ボス戦の前の「マイニングキャノン強化」
  private async buyBoost() {
    const item = this.boostItem();
    if (this.phase !== 'offer' || this.busy || this.paused || !item) return;
    this.busy = true;
    this.module.pause();
    let ok = false;
    try {
      await this.ctx.pay.request({ sats: item.sats, reason: 'item', itemId: item.id });
      ok = true;
    } catch {
      /* キャンセル・期限切れ：強化なしでボスへ */
    }
    if (this.destroyed) return;
    this.busy = false;
    if (ok) this.boost = true;
    this.hud.hidePanel();
    this.hud.setCrosshairVisible(true);
    this.startWave(2);
    if (ok) this.hud.toast('マイニングキャノン きょうか！ ためが はやいぞ', 3);
    this.module.resume();
  }

  private gameOver() {
    this.clearAll();
    this.ctx.audio.sfx('gameover');
    this.hud.hideBanner();
    this.hud.setWarning(false);
    this.hud.setCombo(0);
    if (this.meta.pricing.continue === undefined) {
      this.showResult(false, true);
      return;
    }
    this.phase = 'continue';
    this.phaseT = 0;
    this.countT = CONTINUE_SEC;
    this.lastCountSec = -1;
    this.leftDown = this.rightDown = false;
    this.charge = 0;
    this.unlock();
    this.hud.setCrosshairVisible(false);
    this.hud.showContinue(this.meta.pricing.continue, () => void this.doContinue(), () => this.quit());
  }

  // ① 区切りで払う：コンティニュー
  private async doContinue() {
    if (this.phase !== 'continue' || this.busy || this.paused || this.meta.pricing.continue === undefined) return;
    this.busy = true;
    this.module.pause();
    let ok = false;
    try {
      await this.ctx.pay.request({ sats: this.meta.pricing.continue, reason: 'continue' });
      ok = true;
    } catch {
      /* キャンセル：コンティニュー画面にもどる（のこり時間で終わる） */
    }
    if (this.destroyed) return;
    this.busy = false;
    if (ok) {
      this.continues++;
      this.health = MAX_HEALTH;
      this.score = this.waveStartScore;
      this.timeLeft = Math.max(this.waveStartTime, 30);
      this.hud.hidePanel();
      this.hud.setCrosshairVisible(true);
      if (this.waveIdx === 2 && !this.boost && this.boostItem()) this.openOffer();
      else this.startWave(this.waveIdx, true);
    }
    this.module.resume();
  }

  private quit() {
    if (this.phase !== 'continue' || this.busy) return;
    this.showResult(false, true);
  }

  private clearAll() {
    for (const e of this.enemies) if (e.active) this.deactivate(e);
  }

  private showResult(win: boolean, gameover = false) {
    this.phase = 'result';
    this.phaseT = 0;
    this.leftDown = this.rightDown = false;
    this.charge = 0;
    this.unlock();
    this.hud.hideBanner();
    this.hud.setWarning(false);
    this.hud.setCrosshairVisible(false);
    this.hud.setCombo(0);
    const lines: [string, string][] = [];
    const before = this.score;
    if (win) {
      const tb = Math.ceil(this.timeLeft) * TIME_BONUS;
      const hb = Math.ceil(this.health) * 10;
      this.score += tb + hb;
      lines.push(['のこりじかん ボーナス', `+${fmt(tb)}`], ['ざんだか ボーナス', `+${fmt(hb)}`]);
      this.ctx.audio.sfx('highscore');
      for (const e of this.enemies) if (e.active && e.kind !== 'boss') e.kind === 'shot' ? this.deactivate(e) : (e.leaving = true);
    } else {
      this.clearAll();
      if (!gameover) this.ctx.audio.sfx('go');
    }
    lines.unshift(['たおした てき', `${this.kills}`], ['さいだい コンボ', `${this.maxCombo}`]);
    const title = win ? 'まちを まもった！' : gameover ? 'ゲームオーバー' : 'タイムアップ！';
    const sub = win ? 'インフレだいまおうを たおした！' : gameover ? 'また ちょうせんしてね！' : 'まちを まもりきった！';
    const rank = this.score >= 15000 ? 'でんせつの ヒーロー' : this.score >= 11000 ? 'まちの ヒーロー' : this.score >= 6000 ? 'たのもしい ぼうえいたい' : 'みならい ぼうえいたい';
    this.hud.showResult(title, sub, lines, before, this.score, rank, win);
    // きょうのランキングで何位か（ランキング外なら 10位まで あと何点か）。「もう1回」のきっかけに
    const score = this.score;
    this.ctx.ranking
      .top(10)
      .then((top) => {
        if (this.destroyed || this.phase !== 'result') return;
        const pos = top.filter((e) => e.score > score).length + 1;
        if (score > 0 && pos <= 10) this.hud.setResultRank(pos === 1 ? 'きょうの 1い！ すごい！' : `きょうの ${pos}い！`);
        else if (top.length >= 10) this.hud.setResultRank(`10いまで あと ${fmt(top[9].score - score + 1)}てん！ もういっかい！`, colors.orangeLight);
      })
      .catch(() => {});
  }

  private async finish() {
    if (this.phase === 'end') return;
    this.phase = 'end';
    this.unlock();
    const score = this.score;
    try {
      await this.ctx.ranking.submit(score, { wave: this.waveIdx + 1, boss: this.bossDefeated, continues: this.continues, boost: this.boost, maxCombo: this.maxCombo });
    } catch (e) {
      console.error('[bitty-defense] ranking', e);
    }
    if (this.destroyed) return;
    this.ctx.exit({ score });
  }

  // ---------------- 表示 ----------------
  private updateHud() {
    this.hud.setHealth(this.health / MAX_HEALTH);
    this.hud.setScore(this.score);
    this.hud.setTime(this.timeLeft);
    const w = WAVES[this.waveIdx];
    this.hud.setWave(this.phase === 'howto' ? '' : w.title);
    const boss = this.enemies.find((e) => e.kind === 'boss' && e.active && !e.leaving);
    this.hud.setBoss(boss && this.phase !== 'banner' ? Math.max(0, boss.hp) / boss.maxHp : null, !!boss?.angry);
    this.hud.setCharge(this.charge, this.boost);
    if (this.comboT <= 0 && this.combo === 0) this.hud.setCombo(0);
    if (this.gestureAim) this.hud.setCrosshair(((this.gest.state.x + 1) / 2) * this.w, ((1 - this.gest.state.y) / 2) * this.h);
    else if (!this.locked && this.mouseNdc) this.hud.setCrosshair(((this.mouseNdc.x + 1) / 2) * this.w, ((1 - this.mouseNdc.y) / 2) * this.h);
    else this.hud.setCrosshair(null, null);
    const d = this.container.dataset;
    d.phase = this.phase;
    d.wave = String(this.waveIdx + 1);
    d.health = String(Math.round(this.health));
    d.score = String(this.score);
    d.time = String(Math.ceil(this.timeLeft));
    d.boost = this.boost ? '1' : '0';
    d.enemies = String(this.countActive((e) => e.kind !== 'shot'));
    d.gesture = this.gestureAim ? 'aim' : this.gesturePlay ? 'on' : 'off';
  }

  private toScreen(p: THREE.Vector3): { x: number; y: number } | null {
    this.v2.copy(p).applyMatrix4(this.camera.matrixWorldInverse);
    if (this.v2.z > 0) return null;
    this.v2.copy(p).project(this.camera);
    return { x: ((this.v2.x + 1) / 2) * this.w, y: ((1 - this.v2.y) / 2) * this.h };
  }

  private postRender(dt: number) {
    this.hud.tick(dt);
    // 画面の外にいる敵の方向に矢印
    const list: { angle: number; big: boolean }[] = [];
    if (this.phase === 'play' || this.phase === 'banner') {
      for (const e of this.enemies) {
        if (!e.active || e.leaving || e.kind === 'shot') continue;
        const c = this.v2.copy(e.obj.position).applyMatrix4(this.camera.matrixWorldInverse);
        const behind = c.z > 0;
        if (!behind) {
          const n = this.v3.copy(e.obj.position).project(this.camera);
          if (Math.abs(n.x) < 0.95 && Math.abs(n.y) < 0.9) continue;
        }
        let ang = Math.atan2(c.y, c.x);
        if (behind && Math.abs(c.x) < 0.001) ang = -Math.PI / 2;
        list.push({ angle: ang, big: e.kind === 'boss' });
      }
    }
    this.hud.setArrows(list, this.w, this.h);
  }

  // 開発中だけ：テスト用の近道（本番ビルドには入らない）
  private exposeDebug() {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__bd = {
      skipWave: () => {
        for (const e of this.enemies) if (e.active && e.kind !== 'boss') this.deactivate(e);
        this.spawned = 99;
        this.waveT = 999;
      },
      setHealth: (n: number) => {
        this.health = n;
        if (n <= 0) this.gameOver();
      },
      killBoss: () => {
        const b = this.enemies.find((e) => e.kind === 'boss' && e.active);
        if (b) this.damage(b, 9999, b.obj.position);
      },
      hurtBoss: (n: number) => {
        const b = this.enemies.find((e) => e.kind === 'boss' && e.active);
        if (b) this.damage(b, n, b.obj.position);
      },
      setQuality: (q: number) => {
        this.autoQuality = false;
        this.quality = q;
        this.bloom.enabled = q < 2;
        this.resize();
      },
      look: (yaw: number, pitch: number) => {
        this.yaw = yaw;
        this.pitch = pitch;
      },
      info: () => this.renderer.info.render,
      game: this, // ボット・計測用（開発中だけ）
      scene: this.scene,
      gun: this.gun,
      // テスト用：いちばん近い敵（またはボスのコア）にねらいを合わせる
      autoAim: (core = false) => {
        let best: Enemy | null = null;
        for (const e of this.enemies) if (e.active && !e.leaving && e.kind !== 'shot' && (!best || e.obj.position.distanceTo(this.eye) < best.obj.position.distanceTo(this.eye))) best = e;
        if (!best) return false;
        const p = core && best.parts.coreGroup ? best.parts.coreGroup.getWorldPosition(new THREE.Vector3()) : best.obj.position;
        const d = p.clone().sub(this.eye);
        this.yaw = Math.atan2(-d.x, -d.z);
        this.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        return true;
      },
      // 見た目の確認用：正面の近くに敵を止めて出す
      showcase: (kind: 'ufo' | 'monster', dist: number, side = 0) => {
        const e = this.obtain(kind);
        if (!e) return;
        e.hp = e.maxHp = 999;
        e.theta = this.forwardTheta() + side;
        e.r = e.tr = dist;
        e.y = EYE_Y + 1;
        e.speed = 0;
        e.omega = 0;
        e.fireT = 99;
        e.phase = 0;
      },
      // 身振りのテスト：合成フレームを流しこむ（カメラの代わり）。frame か synthPose の引数
      gesture: (f: GestureFrame | Parameters<typeof synthPose>[0]) => {
        if (!this.camLive) {
          this.camLive = true;
          this.hud.attachCamera(document.createElement('video'));
        }
        this.onCamFrame('person' in f || Object.keys(f).length === 0 ? (f as GestureFrame) : synthPose(f as Parameters<typeof synthPose>[0]));
      },
      // 敵（またはボスのコア）の画面上の位置（NDC）。いちばん近い順
      targets: () => {
        const out: { x: number; y: number; kind: string; d: number }[] = [];
        for (const e of this.enemies) {
          if (!e.active || e.leaving) continue;
          const p = e.kind === 'boss' && e.parts.coreGroup ? e.parts.coreGroup.getWorldPosition(new THREE.Vector3()) : e.obj.position;
          const c = p.clone().applyMatrix4(this.camera.matrixWorldInverse);
          const n = p.clone().project(this.camera);
          out.push({ x: c.z > 0 ? (c.x > 0 ? 3 : -3) : n.x, y: c.z > 0 ? 0 : n.y, kind: e.kind, d: p.distanceTo(this.eye) });
        }
        return out.sort((a, b) => a.d - b.d);
      },
      buttons: () => {
        const r0 = this.container.getBoundingClientRect();
        return [...this.container.querySelectorAll('button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent, x: ((r.left + r.width / 2 - r0.left) / r0.width) * 2 - 1, y: 1 - ((r.top + r.height / 2 - r0.top) / r0.height) * 2 };
        });
      },
      state: () => ({ ...this.container.dataset, gestureState: this.gest.state, locked: this.locked, paused: this.paused, charge: this.charge, yaw: this.yaw, quality: this.quality }),
    };
  }
}
