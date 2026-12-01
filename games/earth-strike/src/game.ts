// アースストライク！ 本体（Three.js）。index.ts の mount() から動的 import される。
//
// レール型：決まった道を自動で進み、地点で止まって戦う。操作は「ねらう・うつ・ボム」だけ。
// 流れ：あそびかた → 3・2・1・GO → 地点A→B→C（おおどおり）→ D（ひろば）→ 母船 → げきつい → 結果 → ランキング → exit
// シールド 0 → コンティニュー（10秒）→ 払えば その地点の はじめから（スコアも地点の はじめに戻す）
// pause() では requestAnimationFrame・音・時計ごと止める。当たり判定は「画面の上での距離」（照準が重なれば当たる・少し大きめ）。
import * as THREE from 'three';
import type { CameraFrame, CameraLandmark, GameContext, GameMeta, GameModule } from '@bg/types';
import { GestureTracker, synthPose, type GestureFrame } from './gesture';
import { Hud, fmt } from './hud';
import { Fx, FXC } from './fx';
import { Kit, ACID, CORAL } from './models';
import { glbUfo, glbWalker, glbMothership, glbPickupModel, setFlash } from './glbModels';
import { makePost, type Post } from './post';
import { Swarm, type Bug } from './swarm';
import { buildCityWorld, type CityWorld } from './city';
import { ALLEYS, STREET_EDGE, CAMERA_START, buildWorld, makeEnvironment, canvasTexture, type World, type Destructible } from './world';
import type { Art } from './art';
import type { CreateSound, Manifest, SoundApi, SoundName } from './contracts';
import { safeSound } from './loaders';
import {
  BOMB,
  BOSS,
  COMBO_WINDOW,
  CONTINUE_SEC,
  ENEMY,
  EYE_Y,
  HIT_INVULN,
  MAX_SHIELD,
  MULTI_WINDOW,
  PICKUP_DWELL,
  PICKUP_EVERY_KILLS,
  PICKUP_LIFE,
  ROCKET_RADIUS,
  SHOTGUN_PELLETS,
  SHOTGUN_RADIUS_PX,
  STAGE_NAMES,
  STOPS,
  WEAPON,
  clamp,
  clearBonus,
  comboMult,
  easeInOut,
  lerp,
  multiBonus,
  rankTitle,
  type EnemyKind,
  type WeaponId,
} from './rules';

type Phase = 'howto' | 'countdown' | 'move' | 'fight' | 'bossIntro' | 'boss' | 'bossDown' | 'continue' | 'result' | 'end';

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const MOUSE_PRIORITY_MS = 1500;
const GESTURE_ASSIST = 1.35;
const DWELL_SEC = 1.4;
const BOSS_POS = new THREE.Vector3(0, 82, -400); // アートの街では CITY.anchors.mothership に置きかえる

interface Ufo {
  root: THREE.Group;
  spin: THREE.Group;
  eyeMat: { color: THREE.Color };
  hullMat: THREE.Material;
  mixer: THREE.AnimationMixer | null;
  active: boolean;
  dead: boolean;
  hp: number;
  pos: THREE.Vector3;
  home: THREE.Vector3;
  vel: THREE.Vector3;
  t: number;
  fireT: number;
  beamT: number;
  beamTarget: Destructible | null;
  flash: number;
  leaving: boolean;
}

interface WalkerParts {
  root: THREE.Group;
  body: THREE.Object3D;
  core: THREE.Object3D;
  coreMat: { color: THREE.Color };
  legs: { hip: THREE.Object3D; knee: THREE.Object3D; side: number; front: number }[];
  muzzle: THREE.Object3D;
  flashMats: THREE.Material[];
  mixer?: THREE.AnimationMixer;
  anims?: { walk: THREE.AnimationAction | null; fire: THREE.AnimationAction | null; die: THREE.AnimationAction | null };
}
interface Walker {
  parts: WalkerParts;
  hullMat: THREE.Material;
  fireAnimT: number;
  active: boolean;
  dead: boolean;
  hp: number;
  pos: THREE.Vector3;
  target: THREE.Vector3;
  t: number;
  walkPh: number;
  fireT: number;
  volley: number;
  volleyT: number;
  flash: number;
  stepSide: number;
  deadT: number;
}

interface Shot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  t: number;
  dmg: number;
  big: boolean;
}

interface Rocket {
  active: boolean;
  pos: THREE.Vector3;
  dest: THREE.Vector3;
  vel: THREE.Vector3;
  t: number;
}

interface Pickup {
  active: boolean;
  kind: WeaponId;
  root: THREE.Group;
  pos: THREE.Vector3;
  t: number;
  dwell: number;
}

interface Target {
  type: 'bug' | 'ufo' | 'walker' | 'core' | 'shot' | 'pickup' | 'pod' | 'bcore';
  ref: unknown;
  x: number;
  y: number;
  r: number;
  depth: number;
  world: THREE.Vector3;
}

interface Pod {
  hp: number;
  state: 'closed' | 'opening' | 'open' | 'closing' | 'dead';
  open: number;
  hits: number;
}

export class EarthGame {
  private renderer: THREE.WebGLRenderer;
  private post: Post;
  private envRT: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private hud: Hud;
  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver | null = null;
  private offs: (() => void)[] = [];
  private world: World;
  private city: CityWorld | null = null;
  private kit: Kit;
  private fx: Fx;
  private swarm: Swarm;
  private glowTex: THREE.Texture;
  private audioCtx: AudioContext | null = null;
  private snd: SoundApi;

  private raf = 0;
  private running = false;
  private paused = false;
  private destroyed = false;
  private busy = false;
  private lastT = 0;
  private time = 0;
  private w = 1;
  private h = 1;
  private scale = 1;
  private quality = 0;
  private autoQuality = true;
  private fpsFrames = 0;
  private fpsT = 0;
  private slowSec = 0;
  private frameMax = 0;
  private frameLog: number[] = [];
  private hitches: string[] = [];
  private simSpeed = 1; // 開発用（ボットの早送り）

  // 入力・照準（NDC）
  private aim = new THREE.Vector2(0, -0.05);
  private mouse: THREE.Vector2 | null = null;
  private mouseAt = -1e9;
  private keyAt = -1e9;
  private leftDown = false;
  private keyVel = new THREE.Vector2();
  private gest = new GestureTracker();
  private camOff: (() => void) | null = null;
  private camLive = false;
  private camLm: CameraLandmark[] | null = null;
  private gesturePlay = false;
  private gestureAim = false;
  private gestureUsed = false;
  private lastBombSig = 0;
  private lostT = 0;
  private frozen = false;
  private lock = false;
  private firing = false;
  private bot: ((g: EarthGame, dt: number) => void) | null = null;

  // 進行
  private phase: Phase = 'howto';
  private phaseT = 0;
  private howtoSec = 3.5;
  private stopIdx = 0;
  private stopT = 0;
  private waveDone: boolean[] = [];
  private waveSpawned: number[] = [];
  private clearT = -1;
  private railFrom = CAMERA_START.z;
  private railFromX = 0;
  private yawNow = 0;
  private camPos = CAMERA_START.clone();
  private basePitch = -0.04;
  private lookYaw = 0;
  private lookPitch = 0;
  private trauma = 0;
  private reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private hitStop = 0;
  private slowmo = 0;
  private fovKick = 0;
  private bob = 0;
  private countN = 0;

  // プレイヤー
  private shield = MAX_SHIELD;
  private invuln = 0;
  private score = 0;
  private checkpointScore = 0;
  private combo = 0;
  private comboT = 0;
  private maxCombo = 0;
  private kills = 0;
  private bugKills = 0;
  private multiN = 0;
  private multiT = 0;
  private multiTotal = 0;
  private bombs = BOMB.start;
  private bombGauge = 0;
  private bombFlash = 0;
  private weapon: WeaponId = 'mg';
  private weaponT = 0;
  private fireCd = 0;
  private continues = 0;
  private hurt = 0;
  private lowWarnT = 0;
  private lowBeepT = 0;
  private alienGlow = CORAL;
  private podCol = CORAL;
  private podHalo = 26;
  private podOrder: number[] | null = null;
  private say(text: string, sec?: number, mood?: 'idle' | 'happy' | 'surprised') {
    if (!text) return;
    this.hud.radio(text, sec, mood);
    this.snd.play('radio', { gain: 0.7 });
  }
  private humT = 0;
  private sinceDrop = 0;
  private bossT = 0;
  private bossDefeated = false;

  // 敵
  private ufos: Ufo[] = [];
  private walker: Walker;
  private shots: Shot[] = [];
  private shotMesh: THREE.InstancedMesh;
  private rockets: Rocket[] = [];
  private rocketMesh: THREE.InstancedMesh;
  private pickups: Pickup[] = [];
  private boss: Omit<ReturnType<Kit['buildMothership']>, 'hull' | 'core'> & { hull: THREE.Object3D; core: THREE.Object3D };
  private pods: Pod[] = [];
  private activePod = -1;
  private coreHp = BOSS.coreHp;
  private coreOpen = 0;
  private bossAcidT = 2;
  private bossDropT = BOSS.dropEvery;
  private bossAssistStep = 0;
  private bossMaxHp = 0;
  private bossDownT = 0;
  private bossFrom = new THREE.Vector3(0, 190, -760);

  // 銃
  private gun: ReturnType<Kit['buildGun']>;
  private recoil = 0;
  private flashT = 0;

  // 作業用
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private targets: Target[] = [];
  private tpool: Target[] = [];
  private muzzleW = new THREE.Vector3();
  private forward = new THREE.Vector3(0, 0, -1);
  private ray = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private burnTimer = 0;

  constructor(
    private container: HTMLElement,
    private ctx: GameContext,
    private meta: GameMeta,
    private module: GameModule,
    art: Art,
    _manifest: Manifest,
    createSound: CreateSound,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.canvas = this.renderer.domElement;
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', display: 'block', cursor: 'none', zIndex: '1' });
    container.append(this.canvas);

    this.camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 2400);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.copy(this.camPos);
    this.scene.add(this.camera);
    this.scene.fog = new THREE.FogExp2('#2b1d19', 0.0048);
    this.scene.background = new THREE.Color('#1a1210');

    this.envRT = makeEnvironment(this.renderer);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.5;

    this.glowTex = canvasTexture(
      128,
      128,
      (g) => {
        const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, 'rgba(255,255,255,1)');
        grd.addColorStop(0.2, 'rgba(255,255,255,0.7)');
        grd.addColorStop(0.5, 'rgba(255,255,255,0.18)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(0, 0, 128, 128);
      },
      false,
    );
    if (art.city) {
      try {
        this.city = buildCityWorld(this.scene, this.renderer, art.city, art.extras, art.tex.sky ?? null);
      } catch (e) {
        console.warn('[earth-strike] アートの街が使えないので手続き生成の街にします', e);
        this.city = null;
      }
    }
    if (this.city) {
      this.world = this.city;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      const a = art.extras.city?.anchors.mothership;
      if (a) BOSS_POS.set(a[0], a[1], a[2]);
      if (art.extras.look) this.renderer.toneMappingExposure = art.extras.look.exposure ?? 1;
    } else this.world = buildWorld(this.scene, this.glowTex);
    this.kit = new Kit(this.glowTex);
    this.fx = new Fx(this.scene, { explosion: art.tex.explosion, smoke: art.tex.smoke, flash: art.tex.flash, shockwave: art.tex.shockwave, acid: art.tex.acid, spark: art.tex.spark });
    this.swarm = new Swarm(this.scene, null, art.bugVat ? { bug: art.bugVat, elite: art.eliteVat, emissive: art.extras.look?.emissive.alien ?? 2.2 } : null);

    // 円盤（4機を使い回す）
    const alienEmi = art.extras.look?.emissive.alien ?? 2.2;
    this.alienGlow = art.ufo || art.walker ? ACID : CORAL;
    for (let i = 0; i < 4; i++) {
      let u: { root: THREE.Group; spin: THREE.Group; eyeMat: { color: THREE.Color }; flashMats: THREE.Material[]; mixer?: THREE.AnimationMixer };
      let hullMat: THREE.Material;
      if (art.ufo) {
        u = glbUfo(art.ufo, this.glowTex, alienEmi);
        hullMat = u.flashMats[0];
      } else {
        u = this.kit.buildUfo();
        hullMat = (u.flashMats[0] as THREE.MeshPhysicalMaterial).clone();
        u.spin.children.forEach((c) => {
          const m = c as THREE.Mesh;
          if (m.material === u.flashMats[0]) m.material = hullMat;
        });
      }
      u.root.visible = false;
      this.scene.add(u.root);
      this.ufos.push({ root: u.root, spin: u.spin, eyeMat: u.eyeMat, hullMat, mixer: u.mixer ?? null, active: false, dead: false, hp: 0, pos: new THREE.Vector3(), home: new THREE.Vector3(), vel: new THREE.Vector3(), t: 0, fireT: 0, beamT: 0, beamTarget: null, flash: 0, leaving: false });
    }
    // 歩行メカ
    const wp: WalkerParts = art.walker ? glbWalker(art.walker, this.glowTex, alienEmi, _manifest.walker?.scale || 1.2) : this.kit.buildWalker();
    wp.root.visible = false;
    this.scene.add(wp.root);
    this.walker = { parts: wp, hullMat: wp.flashMats[0], fireAnimT: 0, active: false, dead: false, hp: 0, pos: new THREE.Vector3(), target: new THREE.Vector3(), t: 0, walkPh: 0, fireT: 0, volley: 0, volleyT: 0, flash: 0, stepSide: 0, deadT: 0 };
    // 母船
    const weakNames = _manifest.mothership?.weakPoints?.length ? _manifest.mothership.weakPoints : ['weak_0', 'weak_1', 'weak_2', 'weak_3', 'weak_4'];
    this.boss = art.mothership ? glbMothership(art.mothership, this.glowTex, art.extras, weakNames) : this.kit.buildMothership(weakNames);
    if (art.extras.mothership?.openOrder) this.podOrder = art.extras.mothership.openOrder.slice();
    if (art.mothership) {
      this.podCol = new THREE.Color('#e4ff8a');
      this.podHalo = 20;
    }
    this.boss.root.position.copy(this.bossFrom);
    this.boss.root.scale.setScalar(0.6);
    this.scene.add(this.boss.root);
    this.resetBoss();

    // 酸の弾（InstancedMesh）
    const shotGeo = this.kit.g(new THREE.IcosahedronGeometry(0.55, 1));
    const shotMat = this.kit.o(new THREE.MeshBasicMaterial({ color: ACID.clone().multiplyScalar(2.2) }));
    this.shotMesh = new THREE.InstancedMesh(shotGeo, shotMat, 48);
    this.shotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shotMesh.count = 0;
    this.shotMesh.frustumCulled = false;
    this.scene.add(this.shotMesh);
    for (let i = 0; i < 48; i++) this.shots.push({ active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), t: 0, dmg: 0, big: false });
    // ロケット
    const rGeo = this.kit.g(new THREE.CylinderGeometry(0.12, 0.18, 1.1, 8));
    rGeo.rotateX(Math.PI / 2);
    const rMat = this.kit.o(new THREE.MeshStandardMaterial({ color: '#f7931a', emissive: '#ff6a2a', emissiveIntensity: 1.5, metalness: 0.5, roughness: 0.4 }));
    this.rocketMesh = new THREE.InstancedMesh(rGeo, rMat, 12);
    this.rocketMesh.count = 0;
    this.rocketMesh.frustumCulled = false;
    this.scene.add(this.rocketMesh);
    for (let i = 0; i < 12; i++) this.rockets.push({ active: false, pos: new THREE.Vector3(), dest: new THREE.Vector3(), vel: new THREE.Vector3(), t: 0 });
    // アイテム
    for (const k of ['shotgun', 'rocket', 'laser', 'shotgun', 'rocket', 'laser'] as WeaponId[]) {
      const pg = art.pickups[k];
      const p = this.kit.buildPickup(k, pg ? glbPickupModel(pg, art.extras.look?.emissive.pickup ?? 2).model : undefined);
      p.root.visible = false;
      this.scene.add(p.root);
      this.pickups.push({ active: false, kind: k, root: p.root, pos: new THREE.Vector3(), t: 0, dwell: 0 });
    }

    // 銃
    this.gun = this.kit.buildGun();
    this.gun.gun.position.set(0.55, -0.45, -1.1);
    this.gun.gun.scale.setScalar(0.3);
    this.camera.add(this.gun.gun);
    const gunLight = new THREE.PointLight('#ffc89a', 2.2, 4, 2);
    gunLight.position.set(0.5, 0.5, 0.2);
    this.camera.add(gunLight);
    const faceLight = new THREE.DirectionalLight('#ffd6b0', 0.85);
    faceLight.position.set(1, 2, 2);
    faceLight.target.position.set(0, 0, -10);
    this.camera.add(faceLight, faceLight.target);

    this.post = makePost(this.renderer, this.scene, this.camera);

    // 音
    let s: SoundApi;
    try {
      this.audioCtx = new AudioContext();
      const out = this.audioCtx.createGain();
      out.gain.value = 0.9;
      out.connect(this.audioCtx.destination);
      s = createSound(this.audioCtx, out);
    } catch (e) {
      console.warn('[earth-strike] 音が使えません', e);
      s = { play() {}, music() {}, setIntensity() {}, pause() {}, resume() {}, dispose() {} };
    }
    this.snd = safeSound(s);

    this.hud = new Hud(container);
    this.resize();
    this.bindInput();
    this.prewarm();
  }

  // シェーダーのコンパイルを先にすませる（はじめて出た瞬間のカクつきをなくす）
  private prewarm() {
    // 影の範囲もここに合わせる（影用のシェーダーも先に作るため）
    this.city?.focus(this.camPos);
    const at = new THREE.Vector3(0, EYE_Y, CAMERA_START.z - 20);
    for (let i = 0; i < 3; i++) this.swarm.spawn(i === 0, at.clone().add(new THREE.Vector3(i * 3 - 3, -EYE_Y, 0)));
    this.swarm.update(0.016, 0, this.camPos, this.forward, { bite() {}, spit() {}, land() {} });
    this.ufos[0].root.visible = true;
    this.ufos[0].root.position.set(6, EYE_Y + 3, CAMERA_START.z - 30);
    this.walker.parts.root.visible = true;
    this.walker.parts.root.position.set(-10, 0, CAMERA_START.z - 34);
    this.boss.root.visible = true;
    this.pickups.forEach((p, i) => {
      p.root.visible = true;
      p.root.position.set(i * 2 - 5, EYE_Y, CAMERA_START.z - 12);
    });
    this.fx.explode(at, 3);
    this.fx.explode(at, 2, 'acid');
    this.fx.bugBurst(at, true);
    this.fx.bugBurst(at, false);
    this.fx.satsBurst(at, 6);
    this.fx.hit(at);
    this.fx.trail(at);
    this.fx.burn(at, 0.1);
    this.fx.bombWave(at);
    this.fx.collapseDust(at, 10, 10, 20, 0.5);
    this.fx.tracer(this.camPos, at);
    this.fx.muzzle(at);
    this.fx.setLaser(true, this.camPos, at);
    this.shotMesh.count = 1;
    this.rocketMesh.count = 1;
    this.fx.update(0.016);
    this.renderer.compile(this.scene, this.camera);
    const rt = new THREE.WebGLRenderTarget(64, 36);
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    rt.dispose();
    this.post.render();
    this.swarm.clear();
    this.swarm.update(0, 0, this.camPos, this.forward, { bite() {}, spit() {}, land() {} });
    this.ufos[0].root.visible = false;
    this.walker.parts.root.visible = false;
    this.pickups.forEach((p) => (p.root.visible = false));
    this.fx.clear();
    this.shotMesh.count = 0;
    this.rocketMesh.count = 0;
  }

  // ---------------- ライフサイクル ----------------
  start() {
    this.phase = 'howto';
    this.phaseT = 0;
    const cam = !!this.ctx.camera;
    this.howtoSec = cam ? 6 : 4;
    this.hud.showHowto(cam, this.howtoSec);
    this.hud.setVisibleHud(false);
    this.snd.music('title');
    void this.startCamera();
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
    this.leftDown = false;
    this.container.dataset.paused = '1';
    this.snd.pause();
    void this.audioCtx?.suspend().catch(() => {});
  }

  resume() {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.container.dataset.paused = '0';
    this.running = true;
    this.lastT = performance.now();
    void this.audioCtx?.resume().catch(() => {});
    this.snd.resume();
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
    this.stopCamera();
    this.snd.music('off');
    this.snd.dispose();
    void this.audioCtx?.close().catch(() => {});
    this.audioCtx = null;
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => mats.add(x));
      (o as THREE.InstancedMesh).dispose?.();
    });
    mats.forEach((m) => {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) texs.add(v);
      m.dispose();
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    this.world.dispose();
    this.fx.dispose();
    this.swarm.dispose();
    this.kit.dispose();
    this.glowTex.dispose();
    this.envRT.dispose();
    this.post.dispose();
    this.scene.clear();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.hud.destroy();
    if (import.meta.env.DEV) delete (window as unknown as Record<string, unknown>).__es;
  }

  // ---------------- 入力 ----------------
  private listen(t: EventTarget, type: string, fn: (e: never) => void) {
    const h = fn as unknown as EventListener;
    t.addEventListener(type, h);
    this.offs.push(() => t.removeEventListener(type, h));
  }

  private bindInput() {
    const c = this.container;
    this.listen(c, 'contextmenu', (e: MouseEvent) => e.preventDefault());
    this.listen(c, 'mousedown', (e: MouseEvent) => {
      this.mouseAt = performance.now();
      void this.audioCtx?.resume().catch(() => {});
      if (this.paused || this.busy) return;
      this.setMouse(e);
      if (e.button === 0) {
        this.leftDown = true;
        if (this.phase === 'result' && this.phaseT > 2.5) void this.finish();
      }
      if (e.button === 2) this.tryBomb();
    });
    this.listen(window, 'mouseup', (e: MouseEvent) => {
      if (e.button === 0) this.leftDown = false;
    });
    this.listen(window, 'blur', () => (this.leftDown = false));
    this.listen(c, 'mousemove', (e: MouseEvent) => {
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) this.mouseAt = performance.now();
      this.setMouse(e);
    });
    this.listen(window, 'keydown', () => {
      this.keyAt = performance.now();
      void this.audioCtx?.resume().catch(() => {});
    });
    this.offs.push(
      this.ctx.input.on('ok', () => {
        if (this.paused || this.busy) return;
        if (this.phase === 'continue' && this.phaseT > 0.6) void this.doContinue();
        else if (this.phase === 'result' && this.phaseT > 2.5) void this.finish();
      }),
      this.ctx.input.on('button2', () => {
        if (this.paused || this.busy) return;
        if (this.phase === 'continue' && this.phaseT > 0.6) this.quit();
        else this.tryBomb();
      }),
    );
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(c);
  }

  private setMouse(e: MouseEvent) {
    const r = this.container.getBoundingClientRect();
    if (r.width === 0) return;
    this.mouse = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  }

  // ---------------- カメラ（身振り） ----------------
  private async startCamera() {
    const cam = this.ctx.camera;
    if (!cam) return;
    try {
      await cam.start('pose');
    } catch (e) {
      console.warn('[earth-strike] カメラが使えないので、マウス・キーボードで遊びます', e);
      if (!this.destroyed && this.phase === 'howto') {
        this.howtoSec = Math.min(this.howtoSec, 4);
        this.hud.showHowto(false, Math.max(1, this.howtoSec - this.phaseT));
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

  private onCamFrame(f: CameraFrame | GestureFrame) {
    if (this.destroyed || this.paused) return;
    this.gest.update(f, performance.now());
    this.camLm = (f.person?.landmarks as CameraLandmark[] | undefined) ?? null;
  }

  private playing() {
    return this.phase === 'move' || this.phase === 'fight' || this.phase === 'boss' || this.phase === 'bossIntro';
  }

  private updateInput(dt: number) {
    const g = this.gest.state;
    const now = performance.now();
    this.gesturePlay = this.camLive && g.present && now - this.mouseAt > MOUSE_PRIORITY_MS && now - this.keyAt > MOUSE_PRIORITY_MS;
    this.gestureAim = this.gesturePlay && g.aiming;
    if (this.gestureAim) this.gestureUsed = true;
    if (this.camLive) this.hud.drawPose(this.camLm, g, this.bombs);
    // ボム（手をあげた瞬間）
    if (g.bombs !== this.lastBombSig) {
      this.lastBombSig = g.bombs;
      if (this.gesturePlay) this.tryBomb();
    }
    // 照準
    const kx = (this.ctx.input.isDown('right') ? 1 : 0) - (this.ctx.input.isDown('left') ? 1 : 0);
    const ky = (this.ctx.input.isDown('up') ? 1 : 0) - (this.ctx.input.isDown('down') ? 1 : 0);
    if (kx || ky) {
      this.keyAt = now;
      // 押しはじめは細かく、押しつづけると速く
      const acc = 9;
      this.keyVel.x = clamp(this.keyVel.x + kx * acc * dt, -2.1, 2.1);
      this.keyVel.y = clamp(this.keyVel.y + ky * acc * dt, -2.1, 2.1);
      if (!kx) this.keyVel.x *= Math.max(0, 1 - dt * 14);
      if (!ky) this.keyVel.y *= Math.max(0, 1 - dt * 14);
      if (kx && Math.sign(this.keyVel.x) !== kx) this.keyVel.x = kx * 0.4;
      if (ky && Math.sign(this.keyVel.y) !== ky) this.keyVel.y = ky * 0.4;
      if (kx && Math.abs(this.keyVel.x) < 0.45) this.keyVel.x = kx * 0.45;
      if (ky && Math.abs(this.keyVel.y) < 0.45) this.keyVel.y = ky * 0.45;
      this.aim.x = clamp(this.aim.x + this.keyVel.x * dt, -0.96, 0.96);
      this.aim.y = clamp(this.aim.y + this.keyVel.y * dt * 1.4, -0.92, 0.92);
    } else {
      this.keyVel.set(0, 0);
      if (this.gestureAim) {
        this.aim.set(g.x, g.y);
      } else if (this.mouse && now - this.mouseAt < 4000) {
        this.aim.copy(this.mouse);
      } else if (this.mouse && now - this.keyAt > 4000) this.aim.copy(this.mouse);
    }
    const mode = this.gesturePlay ? 'gesture' : now - this.keyAt < now - this.mouseAt ? 'keys' : 'mouse';
    this.hud.setMode(mode);
  }

  private tryBomb() {
    if (this.paused || this.busy || this.frozen) return;
    if (!(this.phase === 'fight' || this.phase === 'boss' || this.phase === 'move')) return;
    if (this.bombs <= 0) {
      this.say('ボムは まだ たまってないよ！', 1.6, 'surprised');
      return;
    }
    this.bombs--;
    this.bombFlash = 1;
    this.trauma = Math.min(1, this.trauma + 0.8);
    this.hitStop = 0.08;
    this.fovKick = 10;
    this.snd.play('bomb');
    this.snd.play('explosionL', { gain: 0.8 });
    this.fx.bombWave(this.v1.copy(this.camPos).addScaledVector(this.forward, 6).setY(1));
    // 画面に見えている敵をまとめて
    const list = this.collectTargets();
    let n = 0;
    for (const t of list) {
      if (t.type === 'bug') {
        const b = t.ref as Bug;
        if (this.swarm.hit(b, 999)) this.onBugKilled(b, true);
        n++;
      } else if (t.type === 'shot') {
        (t.ref as Shot).active = false;
      } else if (t.type === 'ufo') this.damageUfo(t.ref as Ufo, 999, t.world);
      else if (t.type === 'walker' || t.type === 'core') {
        if (this.walker.active && !this.walker.dead) this.damageWalker(50, this.walker.parts.core.getWorldPosition(this.v2), false);
      } else if (t.type === 'pod') this.damagePod(t.ref as number, BOMB.bossDmg, t.world);
      else if (t.type === 'bcore') this.damageCore(BOMB.bossDmg, t.world);
    }
    // 画面の外でも、近くの虫は吹き飛ぶ
    for (const b of this.swarm.bugs) {
      if ((b.state === 'run' || b.state === 'leap' || b.state === 'drop') && b.pos.distanceTo(this.camPos) < 40 && this.swarm.hit(b, 999)) this.onBugKilled(b, true);
    }
    for (const s of this.shots) s.active = false;
    for (let i = 0; i < 6; i++) {
      this.v1.set(rand(-14, 14), rand(0.5, 3), this.camPos.z - rand(10, 40));
      this.fx.explode(this.v1, rand(2, 4));
    }
    this.say(n > 12 ? 'ボム！ いっきに ふきとばした！' : 'ボム はつどう！', 1.8, 'happy');
  }

  // ---------------- 当たり判定（画面の上） ----------------
  private project(p: THREE.Vector3, r: number): Target | null {
    this.v3.copy(p).applyMatrix4(this.camera.matrixWorldInverse);
    const depth = -this.v3.z;
    if (depth < 0.5) return null;
    this.v3.copy(p).project(this.camera);
    if (Math.abs(this.v3.x) > 1.25 || Math.abs(this.v3.y) > 1.25) return null;
    const t = this.tpool.pop() ?? ({ world: new THREE.Vector3() } as Target);
    t.x = ((this.v3.x + 1) / 2) * this.w;
    t.y = ((1 - this.v3.y) / 2) * this.h;
    const f = this.h / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    t.r = (r / depth) * f;
    t.depth = depth;
    t.world.copy(p);
    return t;
  }

  private collectTargets(): Target[] {
    for (const t of this.targets) this.tpool.push(t);
    this.targets.length = 0;
    const add = (type: Target['type'], ref: unknown, p: THREE.Vector3, r: number) => {
      const t = this.project(p, r);
      if (!t) return;
      t.type = type;
      t.ref = ref;
      this.targets.push(t);
    };
    for (const b of this.swarm.bugs) {
      if (b.state === 'off' || b.state === 'dead' || b.state === 'retreat') continue;
      add('bug', b, this.swarm.center(b, this.v1), b.radius * (b.elite ? 1 : 1.05));
    }
    for (const u of this.ufos) if (u.active && !u.dead) add('ufo', u, u.pos, ENEMY.ufo.radius);
    if (this.walker.active && !this.walker.dead) {
      add('core', this.walker, this.walker.parts.core.getWorldPosition(this.v1), 2.6);
      add('walker', this.walker, this.walker.parts.body.getWorldPosition(this.v1), ENEMY.walker.radius);
    }
    for (const s of this.shots) if (s.active) add('shot', s, s.pos, s.big ? 1.6 : ENEMY.acid.radius);
    for (const p of this.pickups) if (p.active) add('pickup', p, p.pos, 1.8);
    if (this.phase === 'boss') {
      this.pods.forEach((pd, i) => {
        if (pd.state === 'open' || (pd.state === 'opening' && pd.open > 0.3)) add('pod', i, this.boss.pods[i].group.getWorldPosition(this.v1), 12);
      });
      if (this.coreOpen > 0.6 && this.coreHp > 0) add('bcore', null, this.boss.core.getWorldPosition(this.v1), 14);
    }
    return this.targets;
  }

  // 照準（px）にいちばん近い（手前の）的
  private pickAt(px: number, py: number, extra: number, skipPickup = false): Target | null {
    let best: Target | null = null;
    const assist = this.gestureAim ? GESTURE_ASSIST : 1;
    for (const t of this.targets) {
      if (skipPickup && t.type === 'pickup') continue;
      const r = Math.max(t.r * assist, 12 * this.scale) + extra;
      const d = Math.hypot(t.x - px, t.y - py);
      if (d > r) continue;
      // 優先：酸の弾・アイテム ＞ 弱点 ＞ ふつう（同じなら手前）
      const pri = t.type === 'shot' ? 0 : t.type === 'pickup' ? 1 : t.type === 'core' || t.type === 'pod' || t.type === 'bcore' ? 2 : 3;
      if (!best) best = t;
      else {
        const bp = best.type === 'shot' ? 0 : best.type === 'pickup' ? 1 : best.type === 'core' || best.type === 'pod' || best.type === 'bcore' ? 2 : 3;
        if (pri < bp || (pri === bp && t.depth < best.depth)) best = t;
      }
    }
    return best;
  }

  private aimPx() {
    return { x: ((this.aim.x + 1) / 2) * this.w, y: ((1 - this.aim.y) / 2) * this.h };
  }

  private aimWorld(dist = 120): THREE.Vector3 {
    this.ray.setFromCamera(this.aim, this.camera);
    const hit = this.ray.ray.intersectPlane(this.groundPlane, this.v2);
    if (hit && hit.distanceTo(this.camPos) < dist) return hit.clone();
    return this.ray.ray.at(dist, new THREE.Vector3());
  }

  // ---------------- 武器 ----------------
  private updateWeapons(dt: number) {
    this.fireCd -= dt;
    if (this.weapon !== 'mg') {
      this.weaponT -= dt;
      if (this.weaponT <= 0) {
        this.weapon = 'mg';
        this.say('マシンガンに もどったよ', 1.4);
      }
    }
    const can = this.phase === 'fight' || this.phase === 'boss' || this.phase === 'move';
    const { x, y } = this.aimPx();
    const extra = (this.gestureAim ? 22 : 8) * this.scale;
    const t = can ? this.pickAt(x, y, extra) : null;
    this.lock = !!t && t.type !== 'pickup';
    // アイテム：照準を重ねつづけても拾える
    for (const p of this.pickups) {
      if (!p.active) continue;
      if (t && t.type === 'pickup' && t.ref === p) {
        p.dwell += dt;
        if (p.dwell >= PICKUP_DWELL) this.takePickup(p);
      } else p.dwell = Math.max(0, p.dwell - dt);
    }
    const manual = this.leftDown || this.ctx.input.isDown('ok');
    const auto = this.gestureAim && this.lock;
    this.firing = can && !this.frozen && (manual || auto || (this.bot !== null && this.lock));
    if (!this.firing) {
      if (this.weapon === 'laser') this.fx.setLaser(false);
      return;
    }
    this.gun.muzzle.getWorldPosition(this.muzzleW);
    if (this.weapon === 'laser') {
      this.fireLaser(dt, x, y, extra);
      return;
    }
    if (this.fireCd > 0) return;
    const w = WEAPON[this.weapon];
    this.fireCd += 1 / w.rate;
    if (this.fireCd < -0.05) this.fireCd = 0;
    this.recoil = 1;
    this.flashT = 0.05;
    if (this.weapon === 'mg') {
      const j = 10 * this.scale;
      const tt = this.pickAt(x + rand(-j, j), y + rand(-j, j), extra) ?? t;
      this.snd.play('mg', { pitch: rand(0.94, 1.06), gain: 0.8 });
      this.fx.muzzle(this.muzzleW);
      this.trauma = Math.min(0.12, this.trauma + 0.004);
      if (tt) {
        this.fx.tracer(this.muzzleW, tt.world);
        this.applyHit(tt, w.dmg);
      } else this.fx.tracer(this.muzzleW, this.aimWorld());
    } else if (this.weapon === 'shotgun') {
      this.snd.play('shotgun');
      this.fx.muzzle(this.muzzleW, FXC.white);
      this.trauma = Math.min(1, this.trauma + 0.18);
      this.fovKick = 3;
      const R = SHOTGUN_RADIUS_PX * this.scale;
      const near = this.targets.filter((tg) => Math.hypot(tg.x - x, tg.y - y) < R + tg.r).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      for (let i = 0; i < SHOTGUN_PELLETS; i++) {
        const tg = near.length ? near[i % near.length] : null;
        if (tg) {
          this.fx.tracer(this.muzzleW, tg.world, FXC.tracer, 0.07);
          this.applyHit(tg, w.dmg);
        } else {
          const a = rand(0, Math.PI * 2);
          const rr = rand(0, R);
          const sv = this.aim.clone().add(new THREE.Vector2((Math.cos(a) * rr * 2) / this.w, (Math.sin(a) * rr * 2) / this.h));
          this.ray.setFromCamera(sv, this.camera);
          this.fx.tracer(this.muzzleW, this.ray.ray.at(60, new THREE.Vector3()), FXC.tracer, 0.07);
        }
      }
    } else if (this.weapon === 'rocket') {
      this.snd.play('rocket');
      this.fx.muzzle(this.muzzleW, FXC.fire);
      this.trauma = Math.min(1, this.trauma + 0.12);
      const dest = t && t.type !== 'pickup' ? t.world.clone() : this.aimWorld(90);
      if (t && t.type === 'pickup') this.takePickup(t.ref as Pickup);
      const r = this.rockets.find((x2) => !x2.active);
      if (r) {
        r.active = true;
        r.pos.copy(this.muzzleW);
        r.dest.copy(dest);
        r.vel.copy(dest).sub(this.muzzleW).normalize().multiplyScalar(85);
        r.t = 0;
      }
    }
  }

  private fireLaser(dt: number, x: number, y: number, extra: number) {
    this.snd.setIntensity(1);
    if (this.fireCd <= 0) {
      this.snd.play('laser', { gain: 0.6 });
      this.fireCd = 0.12;
    }
    // 照準に重なる的は全部（つらぬく）
    let far = 120;
    const hitList = this.targets.filter((tg) => Math.hypot(tg.x - x, tg.y - y) < Math.max(tg.r, 12 * this.scale) * (this.gestureAim ? GESTURE_ASSIST : 1) + extra + 18 * this.scale);
    for (const tg of hitList) {
      if (tg.type === 'pickup') {
        this.takePickup(tg.ref as Pickup);
        continue;
      }
      this.applyHit(tg, WEAPON.laser.rate * dt, true);
      far = Math.max(far, tg.depth);
    }
    this.ray.setFromCamera(this.aim, this.camera);
    const end = this.ray.ray.at(far + 10, this.v2);
    this.fx.setLaser(true, this.muzzleW, end, 0.14, this.time);
    if (Math.random() < 0.5) {
      for (const tg of hitList) this.fx.hit(tg.world, FXC.white, 2);
    }
    this.trauma = Math.min(0.35, this.trauma + dt * 0.8);
    this.recoil = 0.4;
  }

  private applyHit(t: Target, dmg: number, silent = false) {
    switch (t.type) {
      case 'bug': {
        const b = t.ref as Bug;
        if (!silent) this.fx.hit(t.world, FXC.acid, 4);
        if (this.swarm.hit(b, dmg)) this.onBugKilled(b, false);
        else if (!silent) this.hud.hitMarker(false);
        break;
      }
      case 'ufo':
        this.damageUfo(t.ref as Ufo, dmg, t.world, silent);
        break;
      case 'core':
        this.damageWalker(dmg * 2.5, t.world, true, silent);
        break;
      case 'walker':
        this.damageWalker(dmg, t.world, false, silent);
        break;
      case 'shot': {
        const s = t.ref as Shot;
        if (!s.active) break;
        s.active = false;
        this.fx.explode(s.pos, 0.8, 'acid');
        this.addScore(ENEMY.acid.score, t.world, false);
        this.snd.play('explosionS', { gain: 0.4, pitch: 1.4 });
        this.hud.hitMarker(true);
        break;
      }
      case 'pickup':
        this.takePickup(t.ref as Pickup);
        break;
      case 'pod':
        this.damagePod(t.ref as number, dmg, t.world, silent);
        break;
      case 'bcore':
        this.damageCore(dmg, t.world, silent);
        break;
    }
  }

  private onBugKilled(b: Bug, byBomb: boolean) {
    this.kills++;
    this.bugKills++;
    const p = this.swarm.center(b, new THREE.Vector3());
    this.fx.bugBurst(p, b.elite);
    this.snd.play('bugDie', { pitch: b.elite ? 0.7 : rand(0.9, 1.15), gain: b.elite ? 1 : 0.7, pan: clamp((this.aim.x + (p.x - this.camPos.x) * 0.02) * 0.6, -1, 1) });
    if (b.elite) {
      this.snd.play('explosionS');
      this.hitStop = Math.max(this.hitStop, 0.05);
      this.trauma = Math.min(1, this.trauma + 0.25);
      this.fx.explode(p, 2.2, 'acid');
    }
    this.hud.hitMarker(true);
    this.addScore(b.elite ? ENEMY.elite.score : ENEMY.bug.score, p, true);
    if (!byBomb) this.countMulti();
    this.sinceDrop++;
    if (b.elite || this.sinceDrop >= PICKUP_EVERY_KILLS) {
      this.sinceDrop = 0;
      this.dropPickup(p);
    }
  }

  private countMulti() {
    this.multiN = this.multiT > 0 ? this.multiN + 1 : 1;
    this.multiT = MULTI_WINDOW;
  }

  private addScore(base: number, at: THREE.Vector3 | null, kill: boolean) {
    if (kill) {
      this.combo = this.comboT > 0 ? this.combo + 1 : 1;
      this.comboT = COMBO_WINDOW;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      if (this.combo > 0 && this.combo % 25 === 0) {
        this.snd.play('combo', { pitch: 1 + Math.min(4, this.combo / 25 - 1) * 0.12 });
        this.say(`${this.combo} れんさ！ すごい！`, 1.6, 'happy');
      }
    }
    const pts = Math.round(base * (kill ? comboMult(this.combo) : 1));
    this.score += pts;
    if (kill || base >= 300) {
      this.bombGauge += pts;
      while (this.bombGauge >= BOMB.gaugePerBomb) {
        this.bombGauge -= BOMB.gaugePerBomb;
        if (this.bombs < BOMB.max) {
          this.bombs++;
          this.hud.bombGained();
          this.snd.play('pickup', { pitch: 0.8 });
        } else this.bombGauge = 0;
      }
    }
    if (at) {
      const s = this.project(at, 0);
      if (s) {
        this.hud.float(`+${pts}`, s.x, s.y - 30 * this.scale, pts >= 400 ? '#ffd9a0' : '#fff7ec', pts >= 1000 ? 1.6 : pts >= 300 ? 1.25 : 0.9);
        this.tpool.push(s);
      }
    }
  }

  private dropPickup(at: THREE.Vector3) {
    if (this.phase === 'bossDown' || this.phase === 'result') return;
    const order: WeaponId[] = ['shotgun', 'rocket', 'laser'];
    const kind = order[Math.floor(this.kills / 7) % 3];
    const p = this.pickups.find((x) => !x.active && x.kind === kind) ?? this.pickups.find((x) => !x.active);
    if (!p) return;
    p.active = true;
    p.t = 0;
    p.dwell = 0;
    p.pos.copy(at);
    p.pos.y = Math.max(2.2, Math.min(at.y + 1, 5));
    // 手前すぎるとねらいにくいので、少し奥に
    const d = p.pos.distanceTo(this.camPos);
    if (d < 9) p.pos.addScaledVector(this.forward, 9 - d);
    p.root.visible = true;
    p.root.position.copy(p.pos);
  }

  private takePickup(p: Pickup) {
    if (!p.active) return;
    p.active = false;
    p.root.visible = false;
    const same = this.weapon === p.kind;
    this.weapon = p.kind;
    this.weaponT = same ? Math.min(this.weaponT + WEAPON[p.kind].sec, WEAPON[p.kind].sec * 1.6) : WEAPON[p.kind].sec;
    this.fireCd = 0;
    this.snd.play('pickup');
    this.addScore(200, p.pos, false);
    this.fx.explode(p.pos, 1.2);
    const msg: Record<string, string> = { shotgun: 'ショットガン！ ひろく うてる', rocket: 'ロケット！ まとめて ドカン', laser: 'レーザー！ つらぬけ！' };
    this.hud.pickupMsg(msg[p.kind] ?? '', WEAPON[p.kind].color);
    this.fovKick = 4;
  }

  // ---------------- プレイヤーの被弾 ----------------
  private hitPlayer(dmg: number, from: THREE.Vector3 | null) {
    if (this.invuln > 0 || this.phase === 'continue' || this.phase === 'result' || this.phase === 'end' || this.phase === 'bossDown') return;
    this.shield = Math.max(0, this.shield - dmg);
    this.invuln = HIT_INVULN;
    this.hurt = 1;
    this.trauma = Math.min(1, this.trauma + 0.45);
    this.combo = 0;
    this.comboT = 0;
    this.snd.play('shieldHit', { pan: from ? clamp((from.x - this.camPos.x) / 10, -1, 1) : 0 });
    this.hud.shieldHit();
    if (this.shield <= 0) {
      this.gameOver();
      return;
    }
    if (this.shield <= 30 && this.lowWarnT <= 0) {
      this.lowWarnT = 6;
      this.snd.play('shieldLow');
      this.say('シールドが あぶない！ ちかくの むしから うって！', 2.4, 'surprised');
    }
  }

  // ---------------- 敵：円盤 ----------------
  private spawnUfo() {
    const u = this.ufos.find((x) => !x.active);
    if (!u) return;
    const stop = STOPS[this.stopIdx];
    u.active = true;
    u.dead = false;
    u.leaving = false;
    u.hp = ENEMY.ufo.hp;
    u.t = 0;
    u.flash = 0;
    u.fireT = rand(1.5, 2.8);
    u.beamT = rand(2.5, 5);
    u.beamTarget = null;
    const side = Math.random() < 0.5 ? -1 : 1;
    u.home.set(side * rand(6, 22), rand(15, 24), stop.z - rand(40, 65));
    u.pos.set(side * 80, 60, stop.z - 160);
    u.vel.set(0, 0, 0);
    u.root.visible = true;
    u.root.position.copy(u.pos);
    u.root.rotation.set(0, 0, 0);
    this.snd.play('ufoHum', { pan: side * 0.6 });
  }

  private updateUfos(dt: number, canAttack: boolean) {
    for (const u of this.ufos) {
      if (!u.active) continue;
      u.t += dt;
      u.flash = Math.max(0, u.flash - dt * 6);
      setFlash(u.hullMat, u.flash * 2);
      u.mixer?.update(dt);
      if (u.dead) {
        // 回りながら落ちて、地面で爆発
        u.vel.y -= 20 * dt;
        u.pos.addScaledVector(u.vel, dt);
        u.root.rotation.z += dt * 4;
        u.root.rotation.x += dt * 2;
        if (Math.random() < dt * 30) this.fx.trail(u.pos, FXC.fire, 2);
        if (u.pos.y < 1) {
          this.fx.explode(u.pos, 5);
          this.snd.play('explosionL', { gain: 0.7 });
          this.trauma = Math.min(1, this.trauma + 0.3);
          const d = this.world.near(u.pos, 8);
          if (d) this.collapseBuilding(d);
          u.active = false;
          u.root.visible = false;
        }
        u.root.position.copy(u.pos);
        continue;
      }
      if (u.leaving) {
        u.pos.y += dt * 25;
        u.pos.z -= dt * 40;
        if (u.pos.y > 120) {
          u.active = false;
          u.root.visible = false;
        }
      } else {
        // ホームへ寄ってから、ゆらゆら
        const hx = u.home.x + Math.sin(u.t * 0.7) * 8;
        const hy = u.home.y + Math.sin(u.t * 1.3) * 2;
        const hz = u.home.z + Math.cos(u.t * 0.5) * 6;
        const k = Math.min(1, dt * 1.6);
        u.pos.x += (hx - u.pos.x) * k;
        u.pos.y += (hy - u.pos.y) * k;
        u.pos.z += (hz - u.pos.z) * k;
        if (canAttack && u.t > 2) {
          u.fireT -= dt;
          u.eyeMat.color.copy(this.alienGlow).multiplyScalar(u.fireT < 0.6 ? 6 : 3);
          if (u.fireT <= 0) {
            u.fireT = rand(ENEMY.ufo.fireEvery[0], ENEMY.ufo.fireEvery[1]);
            this.fireShot(this.v1.copy(u.pos).add(new THREE.Vector3(0, -1, 0)), ENEMY.ufo.shot, 15, false);
            this.snd.play('acidSpit', { pitch: 0.7 });
          }
          // ビルを光線で壊す（一度だけ）
          u.beamT -= dt;
          if (u.beamT <= 0 && !u.beamTarget) {
            u.beamT = 999;
            const cands = this.world.destructibles.filter((d) => d.alive && d.z < this.camPos.z - 25 && d.z > this.camPos.z - 110);
            if (cands.length) {
              u.beamTarget = cands[Math.floor(Math.random() * cands.length)];
              u.beamT = -0.001;
            }
          }
          if (u.beamTarget) {
            u.beamT -= dt;
            const d = u.beamTarget;
            this.v2.set(d.x, d.h * 0.6, d.z);
            if (Math.random() < 0.8) this.fx.setLaser(false);
            for (let i = 0; i < 3; i++) {
              this.v3.lerpVectors(u.pos, this.v2, Math.random());
              this.fx.add.emit(this.v3, null, FXC.acid, 0.8, 1.2, 0, 0.08, { tex: 0 });
            }
            this.fx.hit(this.v2, FXC.acid, 2);
            if (u.beamT < -1.2) {
              this.collapseBuilding(d);
              u.beamTarget = null;
            }
          }
        }
      }
      u.spin.rotation.y += dt * 2.5;
      u.root.position.copy(u.pos);
      u.root.rotation.z = Math.sin(u.t * 1.1) * 0.12;
    }
  }

  private damageUfo(u: Ufo, dmg: number, at: THREE.Vector3, silent = false) {
    if (!u.active || u.dead) return;
    u.hp -= dmg;
    u.flash = 1;
    if (!silent) {
      this.fx.hit(at, FXC.fire, 5);
      this.hud.hitMarker(false);
    }
    if (u.hp <= 0) {
      u.dead = true;
      u.vel.set(rand(-6, 6), 4, rand(-4, 4));
      u.beamTarget = null;
      this.kills++;
      this.fx.explode(u.pos, 3.5);
      this.fx.satsBurst(u.pos, 10);
      this.snd.play('explosionL', { gain: 0.8 });
      this.trauma = Math.min(1, this.trauma + 0.3);
      this.hitStop = Math.max(this.hitStop, 0.06);
      this.addScore(ENEMY.ufo.score, u.pos, true);
      this.countMulti();
      this.hud.hitMarker(true);
      this.dropPickup(u.pos.clone().setY(Math.min(u.pos.y, 8)));
    }
  }

  // ---------------- 敵：歩行メカ ----------------
  private spawnWalker() {
    const w = this.walker;
    const stop = STOPS[this.stopIdx];
    w.active = true;
    w.dead = false;
    w.hp = ENEMY.walker.hp;
    w.t = 0;
    w.walkPh = 0;
    w.fireT = 4;
    w.volley = 0;
    w.flash = 0;
    w.deadT = 0;
    const side = Math.random() < 0.5 ? -1 : 1;
    if (this.city) {
      // 広場の奥のふちから、記念塔の横を通ってこちらへ
      const P = this.city.plaza;
      w.pos.set(P.cx + side * 28, 0, P.cz - 34);
      w.target.set(P.cx + side * 14, 0, stop.z - 38);
    } else {
      w.pos.set(side * 34, 0, stop.z - 115);
      w.target.set(side * 10, 0, stop.z - 52);
    }
    w.parts.root.visible = true;
    w.parts.root.position.copy(w.pos);
    w.parts.root.rotation.set(0, 0, 0);
    if (w.parts.mixer) {
      const A = w.parts.anims!;
      w.parts.mixer.stopAllAction();
      A.walk?.reset().play();
      w.fireAnimT = 0;
    } else {
      w.parts.body.position.y = 11;
      w.parts.body.rotation.set(0, 0, 0);
    }
    this.hud.banner3('きょだい メカ', 'ひかる めを ねらえ！', 'warn', 2.2);
    this.say('おおきいのが きた！ まえの ひかる めが じゃくてん！', 3, 'surprised');
    this.snd.play('bossAlarm', { gain: 0.6 });
  }

  private updateWalker(dt: number, canAttack: boolean) {
    const w = this.walker;
    if (!w.active) return;
    const P = w.parts;
    w.t += dt;
    w.flash = Math.max(0, w.flash - dt * 6);
    setFlash(w.hullMat, w.flash * 1.5);
    P.mixer?.update(dt);
    if (w.dead) {
      w.deadT += dt;
      // 足が折れて胴が落ち、連続で爆発
      if (!P.mixer) {
        P.body.position.y = Math.max(2.5, 11 - w.deadT * w.deadT * 6);
        P.body.rotation.z = Math.min(0.5, w.deadT * 0.3);
        P.body.rotation.x = Math.min(0.3, w.deadT * 0.2);
        for (const l of P.legs) l.knee.rotation.z += l.side * dt * 1.5;
      }
      if (Math.random() < dt * 8 && w.deadT < 1.8) {
        this.v1.copy(P.body.getWorldPosition(this.v2)).add(new THREE.Vector3(rand(-5, 5), rand(-2, 3), rand(-5, 5)));
        this.fx.explode(this.v1, rand(2.5, 4.5));
        this.snd.play('explosionS', { pitch: rand(0.7, 1) });
      }
      if (w.deadT > 1.8 && w.deadT - dt <= 1.8) {
        this.fx.explode(P.body.getWorldPosition(this.v1), 9);
        this.snd.play('explosionL');
        this.trauma = 1;
        const d = this.world.near(this.v1, 15);
        if (d) this.collapseBuilding(d);
      }
      if (w.deadT > 3.2) {
        w.active = false;
        P.root.visible = false;
      }
      return;
    }
    // 歩く
    const dx = w.target.x - w.pos.x;
    const dz = w.target.z - w.pos.z;
    const dist = Math.hypot(dx, dz);
    const walking = dist > 0.5;
    if (walking) {
      const sp = 4.2;
      w.pos.x += (dx / dist) * sp * dt;
      w.pos.z += (dz / dist) * sp * dt;
      w.walkPh += dt * 2.2;
    } else {
      w.walkPh += dt * 0.6;
    }
    // 向き：プレイヤーのほう
    const yaw = Math.atan2(this.camPos.x - w.pos.x, this.camPos.z - w.pos.z);
    P.root.rotation.y += (yaw - P.root.rotation.y) * Math.min(1, dt * 2);
    P.root.position.copy(w.pos);
    if (P.mixer && P.anims) {
      // アートの歩行アニメ（2m/s×スケールが基準）
      const A = P.anims;
      if (A.walk) A.walk.timeScale = walking ? 4.2 / (2 * 1.2) : 0.15;
      if (w.fireAnimT > 0) {
        w.fireAnimT -= dt;
        if (w.fireAnimT <= 0) {
          A.fire?.fadeOut(0.25);
          A.walk?.reset().fadeIn(0.25).play();
        }
      }
    }
    // 足：対角の2本ずつ
    P.legs.forEach((l, i) => {
      const ph = w.walkPh * Math.PI + (i === 0 || i === 3 ? 0 : Math.PI);
      const lift = Math.max(0, Math.sin(ph)) * (walking ? 0.25 : 0.05);
      l.hip.rotation.z = -l.side * (1.0 - lift * 0.6);
      l.hip.rotation.x = l.front * 0.25 + Math.cos(ph) * (walking ? 0.22 : 0.04);
      l.knee.rotation.z = l.side * (1.75 + lift);
    });
    if (!P.mixer) P.body.position.y = 11 + Math.abs(Math.sin(w.walkPh * Math.PI)) * 0.5;
    // 足音（足が下りたとき）
    const step = Math.floor(w.walkPh);
    if (walking && step !== w.stepSide) {
      w.stepSide = step;
      this.snd.play('walkerStep', { gain: 0.9 });
      const d = w.pos.distanceTo(this.camPos);
      this.trauma = Math.min(1, this.trauma + clamp(0.35 - d / 300, 0.08, 0.3));
      this.v1.copy(w.pos).add(new THREE.Vector3(rand(-6, 6), 0.3, rand(-6, 6)));
      for (let i = 0; i < 3; i++) this.fx.norm.emit(this.v1, new THREE.Vector3(rand(-3, 3), rand(1, 2), rand(-3, 3)), new THREE.Color(0.4, 0.34, 0.3), 0.5, 3, 3, 1.6, { tex: 1, drag: 1 });
    }
    // 攻撃：3連射（撃つ前に目が光る）
    if (canAttack && w.t > 3) {
      w.fireT -= dt;
      const charge = w.fireT < 0.8 ? 1 : 0;
      P.coreMat.color.copy(this.alienGlow).multiplyScalar((P.mixer ? 1.5 : 3) + charge * 4 * (0.5 + 0.5 * Math.sin(this.time * 30)));
      if (w.fireT <= 0 && w.volley === 0) {
        w.volley = 3;
        w.volleyT = 0.35;
        if (P.anims?.fire) {
          P.anims.walk?.fadeOut(0.15);
          P.anims.fire.reset().setEffectiveWeight(1).fadeIn(0.12).play();
          w.fireAnimT = 1.0;
        }
        w.fireT = rand(ENEMY.walker.fireEvery[0], ENEMY.walker.fireEvery[1]) + 1;
      }
      if (w.volley > 0) {
        w.volleyT -= dt;
        if (w.volleyT <= 0) {
          w.volley--;
          w.volleyT = 0.28;
          P.muzzle.getWorldPosition(this.v1);
          this.fireShot(this.v1, ENEMY.walker.shot, 14, true);
          this.snd.play('acidSpit', { pitch: 0.5, gain: 1 });
          this.fx.explode(this.v1, 1.2, 'acid');
        }
      }
    }
  }

  private damageWalker(dmg: number, at: THREE.Vector3, weak: boolean, silent = false) {
    const w = this.walker;
    if (!w.active || w.dead) return;
    w.hp -= dmg;
    w.flash = weak ? 1 : 0.6;
    if (!silent) {
      this.fx.hit(at, weak ? FXC.coral : FXC.fire, weak ? 8 : 4);
      this.hud.hitMarker(weak);
      if (weak && Math.random() < 0.3) this.addScore(10, null, false);
    }
    if (w.hp <= 0) {
      w.dead = true;
      w.deadT = 0;
      if (w.parts.anims?.die) {
        w.parts.anims.walk?.fadeOut(0.2);
        w.parts.anims.fire?.fadeOut(0.2);
        w.parts.anims.die.reset().fadeIn(0.15).play();
      }
      this.kills++;
      this.slowmo = 1.2;
      this.hitStop = 0.1;
      this.addScore(ENEMY.walker.score, w.parts.body.getWorldPosition(this.v1), true);
      this.fx.satsBurst(this.v1, 30);
      this.say('メカを たおした！ やったね！', 2.4, 'happy');
      this.dropPickup(this.v1.clone().setY(5));
    }
  }

  // ---------------- 敵の弾（酸） ----------------
  private fireShot(from: THREE.Vector3, dmg: number, speed: number, big: boolean) {
    const s = this.shots.find((x) => !x.active);
    if (!s) return;
    s.active = true;
    s.pos.copy(from);
    s.t = 0;
    s.dmg = dmg;
    s.big = big;
    // プレイヤーの顔のまわり（少しずらす）へ、山なりで
    this.v2.copy(this.camPos).add(new THREE.Vector3(rand(-1.2, 1.2), rand(-0.6, 0.4), 0));
    const d = from.distanceTo(this.v2);
    const T = Math.max(1.2, d / speed);
    s.vel.copy(this.v2).sub(from).divideScalar(T);
    s.vel.y += 0.5 * 9 * T; // 重力ぶん上へ
  }

  private updateShots(dt: number) {
    let n = 0;
    for (const s of this.shots) {
      if (!s.active) continue;
      s.t += dt;
      s.vel.y -= 9 * dt;
      s.pos.addScaledVector(s.vel, dt);
      if (Math.random() < 0.7) this.fx.trail(s.pos, FXC.acid, s.big ? 1.2 : 0.7);
      if (s.pos.distanceTo(this.camPos) < 1.8) {
        s.active = false;
        this.hitPlayer(s.dmg, s.pos);
        this.fx.explode(this.v1.copy(this.camPos).addScaledVector(this.forward, 4).add(new THREE.Vector3(rand(-1, 1), rand(-0.8, 0.4), 0)), 0.3, 'acid');
        continue;
      }
      if (s.pos.y < 0 || s.t > 6) {
        s.active = false;
        this.fx.explode(s.pos, 0.8, 'acid');
        continue;
      }
      const sc = s.big ? 1.6 : 1;
      this.m4.compose(s.pos, this.q.identity(), this.v3.setScalar(sc * (1 + Math.sin(s.t * 30) * 0.12)));
      this.shotMesh.setMatrixAt(n++, this.m4);
    }
    this.shotMesh.count = n;
    this.shotMesh.instanceMatrix.needsUpdate = true;
  }

  private updateRockets(dt: number) {
    let n = 0;
    for (const r of this.rockets) {
      if (!r.active) continue;
      r.t += dt;
      r.pos.addScaledVector(r.vel, dt);
      this.fx.trail(r.pos, FXC.fire, 0.9);
      if (Math.random() < 0.8) this.fx.norm.emit(r.pos, new THREE.Vector3(rand(-0.5, 0.5), rand(0, 1), rand(-0.5, 0.5)), FXC.smoke, 0.5, 0.6, 1.5, 0.9, { tex: 1 });
      if (r.pos.distanceTo(r.dest) < 2 || r.t > 2.5 || r.pos.y < 0) {
        r.active = false;
        this.rocketBlast(r.pos.clone());
        continue;
      }
      this.q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.v1.copy(r.vel).normalize());
      this.m4.compose(r.pos, this.q, this.v3.setScalar(1));
      this.rocketMesh.setMatrixAt(n++, this.m4);
    }
    this.rocketMesh.count = n;
    this.rocketMesh.instanceMatrix.needsUpdate = true;
  }

  private rocketBlast(p: THREE.Vector3) {
    this.fx.explode(p, 4);
    this.snd.play('explosionL', { gain: 0.8 });
    this.trauma = Math.min(1, this.trauma + 0.35);
    this.hitStop = Math.max(this.hitStop, 0.035);
    let n = 0;
    for (const b of this.swarm.bugs) {
      if (b.state === 'off' || b.state === 'dead' || b.state === 'retreat') continue;
      const d = this.swarm.center(b, this.v1).distanceTo(p);
      if (d < ROCKET_RADIUS) {
        n++;
        if (this.swarm.hit(b, WEAPON.rocket.dmg * (1 - (d / ROCKET_RADIUS) * 0.5))) this.onBugKilled(b, false);
      }
    }
    for (const u of this.ufos) if (u.active && !u.dead && u.pos.distanceTo(p) < ROCKET_RADIUS + 3) this.damageUfo(u, WEAPON.rocket.dmg, u.pos);
    if (this.walker.active && !this.walker.dead && this.walker.parts.body.getWorldPosition(this.v1).distanceTo(p) < ROCKET_RADIUS + 7) this.damageWalker(WEAPON.rocket.dmg * 1.5, p, false);
    for (const s of this.shots) if (s.active && s.pos.distanceTo(p) < ROCKET_RADIUS) s.active = false;
    if (this.phase === 'boss') {
      this.pods.forEach((pd, i) => {
        if ((pd.state === 'open' || pd.state === 'opening') && this.boss.pods[i].group.getWorldPosition(this.v1).distanceTo(p) < 12) this.damagePod(i, WEAPON.rocket.dmg, p);
      });
      if (this.coreOpen > 0.6 && this.boss.core.getWorldPosition(this.v1).distanceTo(p) < 14) this.damageCore(WEAPON.rocket.dmg, p);
    }
    const d = this.world.near(p, 3);
    if (d) this.collapseBuilding(d);
    if (n >= 1) this.hud.hitMarker(true);
  }

  private collapseBuilding(d: Destructible) {
    if (!this.world.collapse(d)) return;
    this.snd.play('buildingCollapse', { pan: clamp((d.x - this.camPos.x) / 30, -1, 1) });
    this.trauma = Math.min(1, this.trauma + 0.25);
    this.v1.set(d.x, d.h * 0.7, d.z);
    this.fx.explode(this.v1, 4);
    this.addScore(250, this.v1, false);
  }

  // ---------------- 母船 ----------------
  private resetBoss() {
    this.pods = this.boss.pods.map(() => ({ hp: BOSS.weakHp, state: 'closed' as const, open: 0, hits: 0 }));
    this.activePod = -1;
    this.coreHp = BOSS.coreHp;
    this.coreOpen = 0;
    this.bossMaxHp = BOSS.weakHp * this.pods.length + BOSS.coreHp;
    this.bossAssistStep = 0;
    this.bossT = 0;
    this.bossAcidT = 3;
    this.bossDropT = BOSS.dropEvery;
    this.boss.pods.forEach((p) => {
      p.group.visible = true;
      p.mat.color.copy(this.podCol).multiplyScalar(0.6);
      p.halo.scale.setScalar(0.01);
      p.setOpen(0);
    });
    this.boss.coreHalo.scale.setScalar(0.01);
    this.boss.coreMat.color.copy(ACID).multiplyScalar(0.5);
  }

  private bossHpFrac() {
    let hp = 0;
    for (const p of this.pods) hp += Math.max(0, p.hp);
    hp += Math.max(0, this.coreHp);
    return hp / this.bossMaxHp;
  }

  private openNextPod() {
    const alive = this.pods.map((p, i) => (p.state !== 'dead' ? i : -1)).filter((i) => i >= 0 && i !== this.activePod);
    if (!alive.length) {
      const last = this.pods[this.activePod];
      if (last && last.state !== 'dead') {
        last.state = 'opening';
        last.hits = 0;
        return;
      }
      this.activePod = -1;
      // コアが開く
      this.say('まんなかの コアが ひらいた！ とどめだ！', 2.6, 'surprised');
      this.snd.play('weakOpen', { pitch: 0.7 });
      return;
    }
    // 開く順：アートのおすすめ順（なければランダム）
    const ord = this.podOrder?.filter((i) => alive.includes(i));
    this.activePod = ord && ord.length ? ord[0] : alive[Math.floor(Math.random() * alive.length)];
    const p = this.pods[this.activePod];
    p.state = 'opening';
    p.hits = 0;
    this.snd.play('weakOpen', { pan: clamp(this.boss.pods[this.activePod].group.position.x / 60, -1, 1) });
  }

  private damagePod(i: number, dmg: number, at: THREE.Vector3, silent = false) {
    const p = this.pods[i];
    if (!p || p.state === 'dead' || p.state === 'closed' || p.state === 'closing') return;
    p.hp -= dmg;
    p.hits += dmg;
    this.boss.pods[i].mat.color.setRGB(3, 3, 3);
    if (!silent) {
      this.fx.hit(at, FXC.coral, 6);
      this.hud.hitMarker(false);
    }
    this.score += Math.round(BOSS.score.hit * dmg);
    if (p.hp <= 0) {
      p.state = 'dead';
      const g = this.boss.pods[i].group.getWorldPosition(new THREE.Vector3());
      this.fx.explode(g, 8);
      this.fx.explode(g.clone().add(new THREE.Vector3(4, 2, 0)), 5, 'acid');
      this.fx.satsBurst(g, 24);
      this.snd.play('explosionL');
      this.trauma = Math.min(1, this.trauma + 0.6);
      this.hitStop = 0.08;
      this.kills++;
      this.addScore(BOSS.score.weak, g, true);
      this.hud.hitMarker(true);
      this.boss.pods[i].group.visible = false;
      const left = this.pods.filter((x) => x.state !== 'dead').length;
      this.say(left ? `じゃくてんを こわした！ あと ${left}つ！` : 'ぜんぶ こわした！', 2, 'happy');
      this.openNextPod();
    } else if (p.hits >= BOSS.moveAfter) {
      // 閉じて、別の場所が開く
      p.state = 'closing';
      this.snd.play('weakOpen', { pitch: 1.3, gain: 0.6 });
      this.openNextPod();
    }
  }

  private damageCore(dmg: number, at: THREE.Vector3, silent = false) {
    if (this.coreHp <= 0) return;
    this.coreHp -= dmg;
    this.boss.coreMat.color.setRGB(3, 3, 3);
    if (!silent) {
      this.fx.hit(at, FXC.acid, 8);
      this.hud.hitMarker(true);
    }
    this.score += Math.round(BOSS.score.hit * dmg);
    if (this.coreHp <= 0) this.startBossDown();
  }

  private updateBoss(dt: number) {
    const B = this.boss;
    this.bossT += dt;
    B.root.position.set(BOSS_POS.x + Math.sin(this.time * 0.3) * 3, BOSS_POS.y + Math.sin(this.time * 0.5) * 1.5, BOSS_POS.z);
    B.root.rotation.z = Math.sin(this.time * 0.25) * 0.03;
    // つぼみ
    this.pods.forEach((p, i) => {
      const bp = B.pods[i];
      if (p.state === 'opening') {
        p.open = Math.min(1, p.open + dt * 2.6);
        if (p.open >= 1) p.state = 'open';
      } else if (p.state === 'closing') {
        p.open = Math.max(0, p.open - dt * 2.5);
        if (p.open <= 0) p.state = 'closed';
      }
      const e = p.open;
      bp.setOpen(e);
      bp.halo.scale.setScalar(e * this.podHalo * (1 + Math.sin(this.time * 8) * 0.1));
      bp.mat.color.lerp(this.podCol.clone().multiplyScalar(0.5 + e * 3.2), Math.min(1, dt * 8));
    });
    // コア
    const coreOn = this.activePod < 0 && this.pods.every((p) => p.state === 'dead');
    this.coreOpen = clamp(this.coreOpen + (coreOn ? dt : -dt) * 0.8, 0, 1);
    B.coreHalo.scale.setScalar(this.coreOpen * 40 * (1 + Math.sin(this.time * 6) * 0.12));
    B.coreBall.visible = this.coreOpen > 0.02;
    B.coreBall.scale.setScalar(0.3 + this.coreOpen * 0.7);
    B.coreMat.color.lerp(ACID.clone().multiplyScalar(0.5 + this.coreOpen * 3), Math.min(1, dt * 8));
    B.under.intensity = 120 + Math.sin(this.time * 2) * 30 + this.coreOpen * 250;
    if (this.phase !== 'boss') return;
    // 攻撃
    this.bossAcidT -= dt;
    if (this.bossAcidT <= 0) {
      this.bossAcidT = rand(BOSS.acidEvery[0], BOSS.acidEvery[1]);
      const src = this.activePod >= 0 ? B.pods[this.activePod].group.getWorldPosition(this.v1) : B.core.getWorldPosition(this.v1);
      this.fireShot(src, 8, 22, true);
      this.snd.play('acidSpit', { pitch: 0.6 });
    }
    this.bossDropT -= dt;
    if (this.bossDropT <= 0) {
      this.bossDropT = BOSS.dropEvery;
      this.snd.play('bugScreech');
      for (let i = 0; i < 8; i++) {
        const land = new THREE.Vector3(rand(-20, 20), 0, this.camPos.z - rand(28, 50));
        this.swarm.spawn(false, land, { drop: new THREE.Vector3(land.x * 1.5, 34, land.z - 30), laneX: rand(-4, 4) });
      }
    }
    // 手だすけ：遅い人だけ、残りの体力を下げる
    if (this.bossAssistStep < BOSS.assistAt.length && this.bossT >= BOSS.assistAt[this.bossAssistStep]) {
      const at = BOSS.assistAt[this.bossAssistStep];
      this.bossAssistStep++;
      const doneFrac = 1 - this.bossHpFrac();
      const expected = at / BOSS.targetSec;
      if (doneFrac < expected * 0.8) {
        const k = Math.max(BOSS.minFrac, 0.8);
        for (const p of this.pods) if (p.state !== 'dead') p.hp = Math.max(4, p.hp * k);
        this.coreHp = Math.max(15, this.coreHp * k);
      }
    }
  }

  private startBossDown() {
    this.phase = 'bossDown';
    this.phaseT = 0;
    this.bossDownT = 0;
    this.bossDefeated = true;
    this.slowmo = 2.5;
    this.hitStop = 0.15;
    this.kills++;
    this.addScore(BOSS.score.core, this.boss.core.getWorldPosition(this.v1), true);
    this.snd.play('bossDie');
    this.snd.music('clear');
    this.say('やったー！ ぼせんを おとした！', 3, 'happy');
    this.hud.setBoss(null);
    for (const s of this.shots) s.active = false;
    for (const b of this.swarm.bugs) if (b.state !== 'off' && b.state !== 'dead' && this.swarm.hit(b, 999)) this.fx.bugBurst(this.swarm.center(b, this.v1), false);
  }

  private updateBossDown(dt: number) {
    this.bossDownT += dt;
    const B = this.boss;
    const t = this.bossDownT;
    B.root.position.y -= dt * (2 + t * 3);
    B.root.rotation.z += dt * 0.05;
    B.root.rotation.x += dt * 0.03;
    if (Math.random() < dt * 14 && t < 3.2) {
      this.v1.copy(B.root.position).add(new THREE.Vector3(rand(-80, 80), rand(-10, 6), rand(-20, 30)));
      this.fx.explode(this.v1, rand(6, 12));
      if (Math.random() < 0.4) this.snd.play('explosionL', { gain: 0.6, pitch: rand(0.6, 1) });
      this.trauma = Math.min(0.7, this.trauma + 0.15);
    }
    if (t > 3.2 && t - dt <= 3.2) {
      this.fx.explode(B.root.position, 30);
      this.fx.explode(this.v1.copy(B.root.position).add(new THREE.Vector3(-40, 0, 0)), 20);
      this.fx.explode(this.v1.copy(B.root.position).add(new THREE.Vector3(40, 0, 0)), 20);
      this.bombFlash = 1.2;
      this.trauma = 1;
      this.snd.play('explosionL');
      this.snd.play('bossDie', { pitch: 0.6 });
    }
    if (t > 3.4) B.root.visible = false;
    if (t > 5.2) this.showResult(true);
  }

  // ---------------- 進行 ----------------
  private stop() {
    return STOPS[Math.min(this.stopIdx, STOPS.length - 1)];
  }

  private beginMove(i: number) {
    const prev = this.stopIdx;
    this.stopIdx = i;
    this.railFrom = this.camPos.z;
    this.railFromX = this.camPos.x;
    this.phase = 'move';
    this.phaseT = 0;
    const s = STOPS[i];
    const stageChanged = i === 0 || STOPS[prev].stage !== s.stage;
    if (s.stage === 2) {
      // ボスは移動のあと bossIntro
    } else if (stageChanged) {
      this.hud.banner3(`ステージ ${s.stage + 1}`, STAGE_NAMES[s.stage], 'stage', 2.2);
      this.snd.music(s.stage === 0 ? 'stage1' : 'stage2');
    }
    if (i > 0 && STOPS[prev].stage === s.stage) this.say(['いいぞ！ まえへ すすむよ！', 'このちょうし！', 'つぎの ばしょへ いくよ！'][i % 3], 1.8, 'happy');
    this.checkpointScore = this.score;
  }

  private beginFight() {
    const s = this.stop();
    this.phase = 'fight';
    this.phaseT = 0;
    this.stopT = 0;
    this.clearT = -1;
    this.waveDone = s.waves.map(() => false);
    this.waveSpawned = s.waves.map(() => 0);
    this.swarm.grace = s.grace > 0;
    this.swarm.spitOn = this.stopIdx >= 1;
    if (s.radio) this.say(s.radio, 3);
  }

  private spawnPoint(from: string, i: number, n: number): { at: THREE.Vector3; drop?: THREE.Vector3 } {
    const z = this.camPos.z;
    switch (from) {
      case 'far':
        return { at: new THREE.Vector3(rand(-7, 7), 0, z - rand(55, 75)) };
      case 'alleyL':
      case 'alleyR': {
        const side = from === 'alleyL' ? -1 : 1;
        if (this.city) {
          const c = this.city;
          const al = c.alleys.filter((q) => q.side === side && q.z < z - 14 && q.z > z - 80).sort((p, q) => q.z - p.z);
          const pick = al[i % Math.max(1, Math.min(2, al.length))];
          if (pick) return { at: new THREE.Vector3(side * (c.buildingLine + rand(6, 14)), 0, pick.z + rand(-1.5, 1.5)) };
          // 路地がなければ、遠くから道のはしを走ってくる
          return { at: new THREE.Vector3(side * rand(8, 14), 0, z - rand(50, 70)) };
        }
        const a = ALLEYS.filter((x) => x < z - 15).sort((p, q) => q - p)[0] ?? z - 30;
        return { at: new THREE.Vector3(side * rand(STREET_EDGE + 8, STREET_EDGE + 30), 0, a + rand(-4, 4)) };
      }
      case 'roofL':
      case 'roofR': {
        const side = from === 'roofL' ? -1 : 1;
        const zz = z - rand(22, 40);
        const land = new THREE.Vector3(side * rand(3, 7), 0, zz + rand(-2, 6));
        if (this.city) {
          const sz = zz - (i / Math.max(1, n)) * 6;
          const roof = this.city.roofAt(side, sz);
          const y = roof > 4 ? Math.min(roof, 40) : rand(12, 18);
          return { at: land, drop: new THREE.Vector3(side * (this.city.buildingLine - 0.5), y, sz) };
        }
        return { at: land, drop: new THREE.Vector3(side * (STREET_EDGE + 2), rand(16, 26), zz - (i / Math.max(1, n)) * 6) };
      }
      case 'plaza': {
        if (this.city) {
          // 広場のふち（奥の半分）から
          const P = this.city.plaza;
          const ang = rand(-1.25, 1.25);
          const r = P.r - rand(2, 8);
          return { at: new THREE.Vector3(P.cx + Math.sin(ang) * r, 0, P.cz - Math.cos(ang) * r) };
        }
        const ang = rand(-1.1, 1.1);
        const r = rand(55, 75);
        return { at: new THREE.Vector3(Math.sin(ang) * r, 0, z - Math.cos(ang) * r) };
      }
    }
    return { at: new THREE.Vector3(0, 0, z - 60) };
  }

  private updateSpawns(dt: number) {
    const s = this.stop();
    this.stopT += dt;
    s.waves.forEach((w, wi) => {
      if (this.waveDone[wi] || this.stopT < w.at) return;
      const spread = w.spread ?? 0;
      const due = spread > 0 ? Math.min(w.count, Math.ceil(((this.stopT - w.at) / spread) * w.count)) : w.count;
      while (this.waveSpawned[wi] < due) {
        const i = this.waveSpawned[wi]++;
        this.spawnEnemy(w.kind, w.from, i, w.count);
      }
      if (this.waveSpawned[wi] >= w.count) this.waveDone[wi] = true;
    });
    if (this.swarm.grace && this.stopT > s.grace) this.swarm.grace = false;
  }

  private spawnEnemy(kind: EnemyKind, from: string, i: number, n: number) {
    if (kind === 'ufo') return this.spawnUfo();
    if (kind === 'walker') return this.spawnWalker();
    const sp = this.spawnPoint(from, i, n);
    const b = this.swarm.spawn(kind === 'elite', sp.at, { drop: sp.drop });
    if (b && i === 0 && Math.random() < 0.6) this.snd.play('bugScreech', { pan: clamp(sp.at.x / 30, -1, 1), gain: 0.6 });
  }

  private enemiesLeft() {
    return this.swarm.aliveCount + this.ufos.filter((u) => u.active && !u.dead && !u.leaving).length + (this.walker.active && !this.walker.dead ? 1 : 0);
  }

  private updateFlow(dt: number) {
    const s = this.stop();
    switch (this.phase) {
      case 'howto':
        // 少しずつ前へ（背景が生きて見えるように）
        this.camPos.z = CAMERA_START.z - this.phaseT * 0.8;
        if (this.phaseT >= this.howtoSec) {
          this.hud.hideHowto();
          this.hud.setVisibleHud(true);
          this.phase = 'countdown';
          this.phaseT = 0;
          this.countN = 3;
          this.hud.countdown('3');
          this.snd.play('countdown');
          this.say('こちら ビッティ！ むしの むれが くるよ！', 2.6);
        }
        break;
      case 'countdown': {
        const n = 3 - Math.floor(this.phaseT / 0.75);
        if (n !== this.countN) {
          this.countN = n;
          if (n > 0) {
            this.hud.countdown(String(n));
            this.snd.play('countdown');
          } else {
            this.hud.countdown('GO!');
            this.snd.play('go');
            this.railFrom = this.camPos.z;
            this.beginMove(0);
          }
        }
        break;
      }
      case 'move': {
        const k = clamp(this.phaseT / s.moveSec, 0, 1);
        this.camPos.z = lerp(this.railFrom, s.z, easeInOut(k));
        this.camPos.x = lerp(this.railFromX, s.x ?? 0, easeInOut(k));
        this.bob += dt * 9 * Math.sin(k * Math.PI);
        if (k >= 1) {
          if (s.stage === 2) this.beginBossIntro();
          else this.beginFight();
        }
        break;
      }
      case 'fight': {
        this.updateSpawns(dt);
        const allSpawned = this.waveDone.every(Boolean);
        const left = this.enemiesLeft();
        if (allSpawned && left === 0) {
          if (this.clearT < 0) this.clearT = 0;
          this.clearT += dt;
          if (this.clearT > 0.8) this.nextStop();
        } else if (this.stopT > s.maxSec && this.walkerDoneOrAbsent()) {
          // 時間切れ：残りは逃げていく
          this.swarm.retreatAll();
          for (const u of this.ufos) if (u.active && !u.dead) u.leaving = true;
          this.nextStop();
        }
        break;
      }
      case 'bossIntro': {
        const k = clamp(this.phaseT / 4.5, 0, 1);
        const e = easeInOut(k);
        this.boss.root.position.lerpVectors(this.bossFrom, BOSS_POS, e);
        this.boss.root.scale.setScalar(lerp(0.6, 1, e));
        this.world.skyMat.uniforms.uBoss.value = e;
        if (this.phaseT > 1 && this.phaseT - dt <= 1) this.trauma = Math.min(1, this.trauma + 0.4);
        if (k >= 1) {
          this.phase = 'boss';
          this.phaseT = 0;
          this.openNextPod();
          this.say(s.radio ?? '', 3);
        }
        break;
      }
      case 'boss':
        // 時間切れ：母船の大ビーム（1プレイを2分台におさめる）。6秒前に知らせる
        if (this.bossT > BOSS.limitSec - 6 && this.bossT - dt <= BOSS.limitSec - 6) {
          this.say('ビームが くる！ いそげ！', 3, 'surprised');
          this.snd.play('shieldLow');
        }
        if (this.bossT > BOSS.limitSec) {
          this.bombFlash = 1;
          this.fx.explode(this.v1.copy(this.camPos).addScaledVector(this.forward, 12), 4, 'acid');
          this.say('ビームを うけた…！', 2.5, 'surprised');
          this.invuln = 0;
          this.hitPlayer(999, null);
        }
        break;
      case 'bossDown':
        this.updateBossDown(dt);
        break;
      case 'continue': {
        const left = Math.max(0, Math.ceil(CONTINUE_SEC - this.phaseT));
        this.hud.setCount(left);
        if (this.phaseT >= CONTINUE_SEC && !this.busy) this.quit();
        break;
      }
      case 'result':
        if (this.phaseT > 14) void this.finish();
        break;
    }
  }

  private walkerDoneOrAbsent() {
    // 歩行メカがいる間は時間切れにしない（ただし最大+12秒）
    const w = this.walker;
    return !w.active || w.dead || this.stopT > this.stop().maxSec + 12;
  }

  private nextStop() {
    const next = this.stopIdx + 1;
    if (next >= STOPS.length) return;
    this.beginMove(next);
  }

  private beginBossIntro() {
    this.phase = 'bossIntro';
    this.phaseT = 0;
    this.resetBoss();
    this.boss.root.visible = true;
    this.hud.banner3('けいほう！', 'ぼせんが おりてくる！', 'warn', 3.2);
    this.snd.play('bossAlarm');
    this.snd.music('boss');
    this.say('うえを みて！ おおきい ぼせんだ！', 3, 'surprised');
    this.checkpointScore = this.score;
  }

  private gameOver() {
    this.snd.play('gameover');
    this.leftDown = false;
    this.fx.setLaser(false);
    if (this.meta.pricing.continue === undefined) {
      this.showResult(false);
      return;
    }
    this.phase = 'continue';
    this.phaseT = 0;
    this.snd.music('gameover');
    this.hud.showContinue(this.meta.pricing.continue, () => void this.doContinue(), () => this.quit(), this.gesturePlay);
  }

  private async doContinue() {
    if (this.phase !== 'continue' || this.busy || this.paused || this.meta.pricing.continue === undefined) return;
    this.busy = true;
    this.module.pause();
    let ok = false;
    try {
      await this.ctx.pay.request({ sats: this.meta.pricing.continue, reason: 'continue' });
      ok = true;
    } catch {
      /* キャンセル：コンティニュー画面のまま（のこり時間で終わる） */
    }
    if (this.destroyed) return;
    this.busy = false;
    if (ok) {
      this.continues++;
      this.shield = MAX_SHIELD;
      this.score = this.checkpointScore;
      this.combo = 0;
      this.hud.hideModal();
      this.restartStop();
    }
    this.module.resume();
  }

  private restartStop() {
    this.swarm.clear();
    for (const u of this.ufos) {
      u.active = false;
      u.root.visible = false;
    }
    this.walker.active = false;
    this.walker.parts.root.visible = false;
    for (const s of this.shots) s.active = false;
    this.invuln = 2;
    const s = this.stop();
    if (s.stage === 2) {
      this.beginBossIntro();
      this.phaseT = 3.5; // 降りてくる演出は短く
      this.snd.music('boss');
    } else {
      this.camPos.z = s.z;
      this.camPos.x = s.x ?? 0;
      this.snd.music(s.stage === 0 ? 'stage1' : 'stage2');
      this.beginFight();
    }
    this.say('シールド まんたん！ もういちど いくよ！', 2.2, 'happy');
  }

  private quit() {
    if (this.phase !== 'continue' || this.busy) return;
    this.hud.hideModal();
    this.showResult(false);
  }

  private showResult(win: boolean) {
    this.phase = 'result';
    this.phaseT = 0;
    this.leftDown = false;
    this.fx.setLaser(false);
    this.hud.hideBanner();
    this.hud.setBoss(null);
    const before = this.score;
    const rows: [string, string][] = [
      ['たおした てき', `${this.kills}`],
      ['さいだい れんさ', `${this.maxCombo}`],
    ];
    if (this.multiTotal > 0) rows.push(['マルチキル ボーナス', `${fmt(this.multiTotal)}`]);
    if (win) {
      const b = clearBonus(this.shield, this.bossT, this.continues);
      this.score += b.shield + b.time;
      rows.push(['のこり シールド', `+${fmt(b.shield)}`]);
      if (b.time > 0) rows.push(['はやうち ボーナス', `+${fmt(b.time)}`]);
      this.snd.play('clear');
    } else {
      this.snd.music('gameover');
    }
    const title = win ? 'ちきゅうを まもった！' : 'ざんねん…';
    const sub = win ? 'ぼせんを うちおとした！' : `${STAGE_NAMES[this.stop().stage]}まで すすんだ！ また ちょうせんしてね`;
    this.hud.showResult({ title, sub, win, rows, before, score: this.score, rank: rankTitle(this.score) });
    const score = this.score;
    this.ctx.ranking
      .top(10)
      .then((top) => {
        if (this.destroyed || this.phase !== 'result') return;
        const pos = top.filter((e) => e.score > score).length + 1;
        if (score > 0 && pos <= 10) this.hud.setResultPos(pos === 1 ? 'きょうの 1い！ すごい！' : `きょうの ${pos}い！`);
        else if (top.length >= 10) this.hud.setResultPos(`10いまで あと ${fmt(top[9].score - score + 1)}てん！ もういっかい！`, '#ffd9a0');
      })
      .catch(() => {});
  }

  private async finish() {
    if (this.phase === 'end') return;
    this.phase = 'end';
    const score = this.score;
    try {
      await this.ctx.ranking.submit(score, { stop: STOPS[this.stopIdx].id, boss: this.bossDefeated, continues: this.continues, maxCombo: this.maxCombo, kills: this.kills });
    } catch (e) {
      console.error('[earth-strike] ranking', e);
    }
    if (this.destroyed) return;
    this.ctx.exit({ score });
  }

  // ---------------- 毎フレーム ----------------
  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = Math.min(0.05, (now - this.lastT) / 1000);
    const fdt = (now - this.lastT) / 1000;
    this.lastT = now;
    this.watchFps(raw, fdt);
    const steps = this.simSpeed;
    for (let i = 0; i < steps; i++) this.step(raw);
    this.render(raw);
  };

  private step(raw: number) {
    this.updateInput(raw);
    // 人がいなくなったら止める（身振りで遊んでいたときだけ）
    const g = this.gest.state;
    const now = performance.now();
    if (this.camLive && this.gestureUsed && !g.present && this.playing() && now - this.mouseAt > 3000 && now - this.keyAt > 3000 && !this.bot) this.lostT += raw;
    else this.lostT = 0;
    const wasFrozen = this.frozen;
    this.frozen = this.lostT > 1.2;
    if (wasFrozen !== this.frozen) this.hud.personLost(this.frozen);
    if (this.frozen) return;

    let dt = raw;
    if (this.hitStop > 0) {
      this.hitStop -= raw;
      dt = raw * 0.05;
    }
    if (this.slowmo > 0) {
      this.slowmo -= raw;
      dt *= 0.35;
    }
    this.time += dt;
    this.phaseT += this.phase === 'continue' || this.phase === 'result' ? raw : dt;
    if (this.bot && this.playing()) this.bot(this, raw);

    this.updateFlow(dt);
    const sim = this.phase !== 'continue' && this.phase !== 'result' && this.phase !== 'end';
    const canAttack = this.phase === 'fight' || this.phase === 'boss';
    this.updateCamera(raw, dt);
    if (sim) {
      this.collectTargets();
      this.updateWeapons(dt);
      this.swarm.update(dt, this.time, this.camPos, this.forward, {
        bite: (b, dmg) => {
          if (!canAttack && this.phase !== 'move') return;
          this.hitPlayer(dmg, b.pos);
          this.snd.play('bugScreech', { gain: 0.5, pitch: 1.3 });
        },
        spit: (_b, from) => {
          this.fireShot(from, ENEMY.acid.dmg, ENEMY.acid.speed, false);
          this.snd.play('acidSpit', { gain: 0.6 });
        },
        land: (b) => {
          this.fx.norm.emit(b.pos, new THREE.Vector3(0, 1, 0), new THREE.Color(0.4, 0.34, 0.3), 0.5, 2.5, 3, 1, { tex: 1 });
        },
      });
      this.updateUfos(dt, canAttack);
      this.updateWalker(dt, canAttack);
      this.updateShots(dt);
      this.updateRockets(dt);
      this.updatePickups(dt);
      if (this.phase === 'boss' || this.phase === 'bossIntro') this.updateBoss(dt);
      // コンボ・マルチキル
      if (this.comboT > 0) {
        this.comboT -= dt;
        if (this.comboT <= 0) this.combo = 0;
      }
      if (this.multiT > 0) {
        this.multiT -= dt;
        if (this.multiT <= 0) {
          const bonus = multiBonus(this.multiN);
          if (bonus > 0) {
            this.score += bonus;
            this.multiTotal += bonus;
            this.hud.multikill(this.multiN, bonus);
            this.snd.play('multikill', { pitch: this.multiN >= 8 ? 0.85 : 1 });
          }
          this.multiN = 0;
        }
      }
      this.invuln = Math.max(0, this.invuln - dt);
      this.lowWarnT -= dt;
      if (this.shield <= 30 && this.playing()) {
        this.lowBeepT -= dt;
        if (this.lowBeepT <= 0) {
          this.lowBeepT = 1.6;
          this.snd.play('shieldLow', { gain: 0.6 });
        }
      }
      // 円盤のうなり（単発の音をくり返す）
      this.humT -= dt;
      if (this.humT <= 0) {
        const u = this.ufos.find((x) => x.active);
        if (u) {
          this.humT = 2.3;
          this.snd.play('ufoHum', { pan: clamp((u.pos.x - this.camPos.x) / 30, -0.8, 0.8), gain: 0.55 });
        }
      }
      const intensity = clamp(this.swarm.aliveCount / 40 + (this.phase === 'boss' ? 0.5 : 0) + (this.walker.active ? 0.3 : 0), 0, 1);
      this.snd.setIntensity(intensity);
    }
    // 燃えているところ・崩れるビル
    this.city?.focus(this.camPos);
    const res = this.world.update(dt, this.time);
    for (const d of res.collapsing) this.fx.collapseDust(this.v1.set(d.x, 0, d.z), d.w, d.d, d.h, Math.min(1, d.t / 2.6));
    this.burnTimer += dt;
    for (const p of this.world.burnSpots) if (Math.abs(p.z - this.camPos.z) < 140) this.fx.burn(p, dt, 1.2);
    for (const d of this.world.destructibles) if (!d.alive && d.t > 2) this.fx.burn(this.v1.set(d.x, d.h * 0.2, d.z), dt * 0.5, 2);
    this.fx.update(dt, this.camera.position);
  }

  private updatePickups(dt: number) {
    for (const p of this.pickups) {
      if (!p.active) continue;
      p.t += dt;
      p.root.position.set(p.pos.x, p.pos.y + Math.sin(p.t * 3) * 0.3, p.pos.z);
      p.root.rotation.y += dt * 2;
      const blink = p.t > PICKUP_LIFE - 2.5 ? (Math.sin(p.t * 20) > 0 ? 1 : 0) : 1;
      p.root.visible = !!blink;
      const s = 1 + p.dwell * 1.2;
      p.root.scale.setScalar(s);
      if (p.t > PICKUP_LIFE) {
        p.active = false;
        p.root.visible = false;
      }
    }
  }

  private updateCamera(raw: number, dt: number) {
    const s = this.stop();
    // ボス：見上げる
    const lu = this.city ? 0.5 : 0.4;
    const lookUp = this.phase === 'bossIntro' ? clamp(this.phaseT / 2, 0, 1) * lu : this.phase === 'boss' || this.phase === 'bossDown' ? lu : 0;
    const targetPitch = this.basePitch + lookUp;
    // 照準が端に寄ると少しだけ向く
    const ex = Math.sign(this.aim.x) * Math.max(0, Math.abs(this.aim.x) - 0.55) / 0.45;
    const ey = Math.sign(this.aim.y) * Math.max(0, Math.abs(this.aim.y) - 0.6) / 0.4;
    this.lookYaw += (-ex * 0.16 - this.lookYaw) * Math.min(1, raw * 3);
    this.lookPitch += (ey * 0.08 + targetPitch - this.lookPitch) * Math.min(1, raw * 2.5);
    this.trauma = Math.max(0, this.trauma - raw * 1.4);
    // prefers-reduced-motion：画面のゆれ・歩くゆれ・色ずれを止める
    const sh = this.reduced ? 0 : this.trauma * this.trauma;
    const t = performance.now() / 1000;
    const nx = (Math.sin(t * 37.1) + Math.sin(t * 23.7 + 1.3)) * 0.5;
    const ny = (Math.sin(t * 41.3 + 2.1) + Math.sin(t * 29.1)) * 0.5;
    const bobY = this.reduced ? 0 : Math.sin(this.bob) * 0.06;
    this.camera.position.set(this.camPos.x + nx * sh * 0.25, EYE_Y + bobY + ny * sh * 0.2, this.camPos.z);
    this.yawNow += (s.yaw - this.yawNow) * Math.min(1, dt * 2.2);
    this.camera.rotation.set(this.lookPitch + ny * sh * 0.03, this.yawNow + this.lookYaw + nx * sh * 0.035, nx * sh * 0.02);
    this.fovKick = Math.max(0, this.fovKick - raw * 25);
    const fov = (this.w / this.h < 1.5 ? 76 : 70) + this.fovKick;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
    this.forward.set(0, 0, -1);
    this.camPos.y = EYE_Y;
    // 銃（照準のほうへ少し向く・反動）
    this.recoil = Math.max(0, this.recoil - raw * 14);
    const g = this.gun.gun;
    g.position.set(0.55 + this.aim.x * 0.08, -0.45 + this.aim.y * 0.05 - Math.abs(Math.sin(this.bob)) * 0.015, -1.1 + this.recoil * 0.06);
    g.rotation.set(this.aim.y * 0.32 + this.recoil * 0.06, -this.aim.x * 0.45, 0);
    this.flashT -= raw;
    this.gun.flash.scale.setScalar(this.flashT > 0 ? rand(0.6, 1.0) * (this.weapon === 'shotgun' ? 1.6 : 1) : 0.001);
    const accent = WEAPON[this.weapon].color;
    this.gun.accent.emissive.set(accent);
    void dt;
  }

  private render(raw: number) {
    this.hud.tick(raw);
    const P = this.post.grade.uniforms;
    this.hurt = Math.max(0, this.hurt - raw * 2.2);
    this.bombFlash = Math.max(0, this.bombFlash - raw * 2.5);
    P.uTime.value = this.time;
    P.uHurt.value = this.hurt;
    P.uAberr.value = this.reduced ? 0 : this.hurt * 0.6 + Math.max(0, this.trauma - 0.3) * 0.3 + this.bombFlash * 0.5;
    P.uLow.value = this.shield <= 30 && this.playing() ? 1 : 0;
    P.uBomb.value = this.bombFlash * (this.reduced ? 0.25 : 0.7);
    // HUD
    this.hud.setScore(this.score);
    this.hud.setShield(this.shield / MAX_SHIELD);
    this.hud.setCombo(this.combo, comboMult(this.combo), clamp(this.comboT / COMBO_WINDOW, 0, 1));
    this.hud.setBombs(this.bombs, this.bombs >= BOMB.max ? 0 : this.bombGauge / BOMB.gaugePerBomb);
    this.hud.setWeapon(this.weapon, this.weapon === 'mg' ? 0 : this.weaponT / WEAPON[this.weapon].sec);
    const s = this.stop();
    let seg = 0;
    if (s.stage === 0) seg = (this.stopIdx + (this.phase === 'fight' ? 0.5 : 0)) / 3;
    else if (s.stage === 1) seg = this.phase === 'fight' ? 0.5 : 0;
    this.hud.setProgress(this.phase === 'howto' || this.phase === 'countdown' ? 0 : s.stage, seg);
    if (this.phase === 'boss') this.hud.setBoss(this.bossHpFrac(), this.pods.map((p) => (p.state === 'dead' ? 'dead' : p.state === 'open' || p.state === 'opening' ? 'open' : 'closed')));
    const showCross = this.playing() || this.phase === 'countdown';
    const { x, y } = this.aimPx();
    this.hud.setCrosshair(showCross && !this.frozen ? x : null, y, this.weapon, this.lock, this.firing);
    // 弱点のしるし：ボスの開いた弱点・コア、メカの砲口
    {
      let mk: Target | null = null;
      if (this.playing()) for (const t of this.targets) if (t.type === 'bcore' || (t.type === 'pod' && (!mk || mk.type !== 'bcore')) || (t.type === 'core' && !mk)) mk = t;
      this.hud.target(mk ? mk.x : null, mk ? mk.y : null, mk ? mk.r * 2.2 : 0, mk ? (mk.type === 'core' ? 'ここが じゃくてん！' : 'ここを ねらえ！') : '');
    }
    // 身振りでボタンを押す
    if (this.phase === 'continue' && this.gestureAim && !this.busy && this.phaseT > 1) {
      const p = this.hud.dwell(x, y, raw, DWELL_SEC);
      this.hud.setHand(x, y, p);
    } else if (this.phase !== 'continue') this.hud.setHand(null, null);
    const d = this.container.dataset;
    d.phase = this.phase;
    d.stop = this.stop().id;
    d.shield = String(Math.round(this.shield));
    d.score = String(this.score);
    d.bugs = String(this.swarm.aliveCount);
    d.weapon = this.weapon;
    d.bombs = String(this.bombs);
    d.gesture = this.gestureAim ? 'aim' : this.gesturePlay ? 'on' : 'off';
    this.post.render();
  }

  private watchFps(dt: number, fdt: number) {
    this.fpsFrames++;
    this.fpsT += dt;
    if (this.phase !== 'howto') {
      this.frameMax = Math.max(this.frameMax, fdt * 1000);
      if (this.frameLog.length < 20000) this.frameLog.push(fdt * 1000);
      if (fdt > 0.05 && this.hitches.length < 50) this.hitches.push(`${this.phase}/${STOPS[this.stopIdx]?.id}@${this.time.toFixed(1)} pt${this.phaseT.toFixed(2)}:${Math.round(fdt * 1000)}`);
    }
    if (this.fpsT < 1) return;
    const fps = this.fpsFrames / this.fpsT;
    this.container.dataset.fps = String(Math.round(fps));
    this.container.dataset.quality = String(this.quality);
    this.fpsFrames = 0;
    this.fpsT = 0;
    if (!this.autoQuality) return;
    if (fps < 50 && this.phase !== 'howto') this.slowSec++;
    else this.slowSec = Math.max(0, this.slowSec - 1);
    if (this.slowSec >= 3 && this.quality < 2) {
      this.quality++;
      this.slowSec = 0;
      if (this.quality === 2) this.post.bloom.enabled = false;
      this.resize();
    }
  }

  private resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.w = w;
    this.h = h;
    this.scale = Math.min(w / 1920, h / 1080);
    const dpr = window.devicePixelRatio || 1;
    const pr = this.quality === 0 ? Math.min(dpr, 1.5) : this.quality === 1 ? Math.min(dpr, 1) : 0.75;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.post.setSize(w, h, pr);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.hud.resize(w, h);
    if (!this.running && !this.destroyed) this.post.render();
  }

  // ---------------- 開発用 ----------------
  private exposeDebug() {
    if (!import.meta.env.DEV) return;
    const self = this;
    (window as unknown as Record<string, unknown>).__es = {
      game: this,
      state: () => ({ phase: this.phase, stop: this.stop().id, stopT: this.stopT, shield: this.shield, score: this.score, kills: this.kills, bugs: this.swarm.aliveCount, bossT: this.bossT, boss: this.bossHpFrac(), time: this.time, frameMax: this.frameMax, continues: this.continues, weapon: this.weapon, bombs: this.bombs }),
      frames: () => {
        const a = [...this.frameLog].sort((p, q) => p - q);
        const avg = a.reduce((s, v) => s + v, 0) / (a.length || 1);
        return { n: a.length, avg, p99: a[Math.floor(a.length * 0.99)] ?? 0, max: a[a.length - 1] ?? 0, fps: 1000 / avg };
      },
      resetFrames: () => {
        this.frameLog = [];
        this.frameMax = 0;
      },
      info: () => this.renderer.info.render,
      setShield: (n: number) => {
        this.shield = n;
        if (n <= 0) this.gameOver();
      },
      skip: () => {
        if (this.phase === 'howto') this.phaseT = this.howtoSec;
        else if (this.phase === 'fight') {
          this.swarm.clear();
          for (const u of this.ufos) u.active = u.root.visible = false;
          this.walker.active = this.walker.parts.root.visible = false;
          this.waveDone = this.waveDone.map(() => true);
        } else if (this.phase === 'boss') this.startBossDown();
      },
      goto: (i: number) => {
        this.swarm.clear();
        for (const u of this.ufos) u.active = u.root.visible = false;
        this.walker.active = this.walker.parts.root.visible = false;
        this.hud.hideHowto();
        this.hud.setVisibleHud(true);
        this.stopIdx = Math.max(0, i - 1);
        this.camPos.z = i > 0 ? STOPS[i - 1].z : CAMERA_START.z;
        this.camPos.x = i > 0 ? STOPS[i - 1].x ?? 0 : 0;
        this.beginMove(i);
        this.phaseT = STOPS[i].moveSec;
      },
      weapon: (k: WeaponId) => {
        this.weapon = k;
        this.weaponT = 99;
      },
      bombs: (n: number) => (this.bombs = n),
      speed: (n: number) => (this.simSpeed = Math.max(0, Math.floor(n))),
      step: (dt = 0.016) => this.step(dt),
      hitches: () => this.hitches,
      look: (x: number, y: number) => this.aim.set(x, y),
      quality: (q: number) => {
        this.autoQuality = false;
        this.quality = q;
        this.post.bloom.enabled = q < 2;
        this.resize();
      },
      // 群れを出す（計測用）
      swarm: (n: number) => {
        for (let i = 0; i < n; i++) this.swarm.spawn(Math.random() < 0.05, new THREE.Vector3(rand(-10, 10), 0, this.camPos.z - rand(30, 80)));
      },
      gesture: (f: GestureFrame | Parameters<typeof synthPose>[0]) => {
        if (!this.camLive) {
          this.camLive = true;
          this.hud.attachCamera(document.createElement('video'));
        }
        this.onCamFrame('person' in f || Object.keys(f).length === 0 ? (f as GestureFrame) : synthPose(f as Parameters<typeof synthPose>[0]));
      },
      // 的の画面位置（NDC）。近い順
      targets: () => {
        this.collectTargets();
        return this.targets.map((t) => ({ type: t.type, x: (t.x / this.w) * 2 - 1, y: 1 - (t.y / this.h) * 2, r: t.r / this.w, d: t.depth })).sort((a, b) => a.d - b.d);
      },
      buttons: () => {
        const r0 = this.container.getBoundingClientRect();
        return [...this.container.querySelectorAll('button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent, x: ((r.left + r.width / 2 - r0.left) / r0.width) * 2 - 1, y: 1 - ((r.top + r.height / 2 - r0.top) / r0.height) * 2 };
        });
      },
      // ボット：skill 0（初心者）〜1（上手い）。反応の遅れ・ねらいのぶれ・追いかけの速さが変わる
      bot: (skill: number | null) => {
        if (skill === null) {
          this.bot = null;
          return;
        }
        let tgt: { x: number; y: number } | null = null;
        let react = 0;
        let lastPick = 0;
        const errAmp = lerp(0.09, 0.012, skill);
        const speed = lerp(1.6, 7, skill);
        const reactT = lerp(0.45, 0.12, skill);
        let err = new THREE.Vector2();
        let bombCd = 0;
        this.bot = (g, dt) => {
          react -= dt;
          bombCd -= dt;
          if (react <= 0) {
            react = reactT * rand(0.7, 1.4);
            const list = self.targets.filter((t) => t.type !== 'walker' || !self.targets.some((q) => q.type === 'core'));
            if (list.length) {
              // 上手いほど：近い虫・酸の弾・弱点を優先。初心者は画面のまんなかに近いものを適当に
              const scoreT = (t: Target) => {
                const nx = (t.x / self.w) * 2 - 1;
                const ny = 1 - (t.y / self.h) * 2;
                const dc = Math.hypot(nx - g.aim.x, ny - g.aim.y);
                const pri = t.type === 'shot' ? -30 : t.type === 'core' || t.type === 'pod' || t.type === 'bcore' ? -20 : t.type === 'pickup' ? -10 * skill : 0;
                return dc * 10 + t.depth * (skill * 0.6) + pri * skill + Math.random() * (1 - skill) * 6;
              };
              const best = list.reduce((a, b) => (scoreT(a) < scoreT(b) ? a : b));
              tgt = { x: (best.x / self.w) * 2 - 1, y: 1 - (best.y / self.h) * 2 };
              err = new THREE.Vector2(rand(-1, 1), rand(-1, 1)).multiplyScalar(errAmp);
              lastPick = performance.now();
            } else tgt = null;
          }
          if (tgt) {
            const tx = tgt.x + err.x;
            const ty = tgt.y + err.y;
            const k = Math.min(1, dt * speed);
            g.aim.x += (tx - g.aim.x) * k;
            g.aim.y += (ty - g.aim.y) * k;
          }
          // ボム：群れが多いとき（上手いほど上手に使う）
          if (bombCd <= 0 && g.bombs > 0 && g.swarm.aliveCount > lerp(30, 18, skill)) {
            bombCd = lerp(10, 4, skill);
            if (Math.random() < lerp(0.4, 1, skill)) g.tryBomb();
          }
          void lastPick;
        };
      },
    };
  }
}
