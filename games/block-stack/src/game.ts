// つみあげろ！ブロックチェーン 本体（Three.js）。index.ts の mount() から動的 import される。
//
// 流れ：あそびかた → 3・2・1 → プレイ（75秒。のこりブロックが 0 か時間切れで おわり）→ 塔ぜんたいを見せる → 結果 → ランキング → exit
// - ブロックは左右に行ったり来たり。bitty くんが その上に のっている。合図（ばんざい／てを たたく／スペース）で落とす
// - 下のブロックと重なった所だけ のこり、はみ出た所は切れて回りながら落ちる。ぴったりなら パーフェクト（連続で はばが戻る）
// - 落ちたブロックに のって着地した bitty は、つぎのブロックが出てくると ぴょんと乗りうつる（＝塔のてっぺんが1段上がる）
// 止まっている間（pause・カメラから外れた）は requestAnimationFrame ごと／進行ごと止める。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { CameraFrame, GameContext, GameMeta } from '@bg/types';
import type { Art } from './art';
import { BlockKit, type Block } from './blocks';
import * as C from './config';
import { Fx } from './fx';
import { G, initGesture, stepGesture, type GestureState } from './gesture';
import { Hud } from './hud';
import { drop, pingPong, rankOf, slideSpeed, stageOf, type Placed } from './rules';
import { Sfx } from './sfx';
import { World } from './world';

type Phase = 'howto' | 'count' | 'play' | 'end' | 'result' | 'done';
type Anchor = 'slider' | 'falling' | 'top' | 'free';

const SLIDE_Y = C.SLIDE_Y;
const BITTY_SCALE = 0.62; // bitty.glb（高さ約 2.45）→ 約 1.5
const topOf = (level: number) => C.BASE_TOP + level * C.BLOCK_H;

interface Chip {
  b: Block;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  t: number;
  attached: boolean; // まだ落ちてくるブロックと いっしょ
  baseX: number; // attached のあいだの x（落ちるブロックと同じく ずれを戻しながら落ちる）
}

export class StackGame {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private envRT: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private hud: Hud;
  private sfx = new Sfx();
  private world: World;
  private kit: BlockKit;
  private fx: Fx;
  private ro: ResizeObserver;
  private offs: (() => void)[] = [];

  private raf = 0;
  private paused = false;
  private destroyed = false;
  private lastT = 0;
  private clock = 0;

  // 進行
  phase: Phase = 'howto';
  private phaseT = 0;
  private timeLeft = C.PLAY_SEC;
  private spurt = false;
  private lives = C.LIVES;
  height = 0; // 積んだ段数（＝スコア）
  private combo = 0;
  private maxCombo = 0;
  private perfects = 0;
  private countLeft = 0; // 再開のカウントダウン（秒）
  private countShown = -1;
  private endReason: 'time' | 'blocks' = 'time';
  private submitted = false;
  private best = 0;

  // つみあげ
  private tower: Block[] = [];
  private top: Placed = { x: 0, w: C.BLOCK_W };
  slider: Block | null = null;
  sliderX = 0;
  private sliderS = 0;
  private sliderDir = 1;
  private spawnCount = 0;
  private sliderAge = 0;
  private spawnT = 0; // つぎのブロックが出るまで
  // offX：見た目の ずれ（いま見えていた位置 − 判定の位置）。落ちながら 0 に戻す（パッと飛ばない）
  private falling: { b: Block; y: number; y0: number; vy: number; placed: Placed | null; landY: number; offX: number; chipOff: number } | null = null;
  private chips: Chip[] = [];

  // bitty
  private bitty: THREE.Group;
  private bittyBody: THREE.Object3D | null = null;
  private hands: { o: THREE.Object3D; rest: THREE.Quaternion; pos: THREE.Vector3; up: THREE.Quaternion; upPos: THREE.Vector3 }[] = [];
  private anchor: Anchor = 'top';
  private bittyOff = 0; // アンカーからの x のずれ
  private hop: { t: number; dur: number; from: THREE.Vector3; peak: number } | null = null;
  private banzaiT = 0;
  private squash = 0;
  private bittyLook = 0;
  private dizzyT = 0;

  // カメラ・ゆれ
  private camY = topOf(0);
  private shake = 0;
  private hitStop = 0;
  private endZoom = 0;

  // 入力
  private gest: GestureState = initGesture();
  private camState: 'off' | 'loading' | 'on' = 'off';
  private lastFrameAt = 0;
  private lastLm: CameraFrame['person'] | null = null;
  private personSeenAt = -1e9;
  private personBackAt = -1;
  private kbAt = -1e9;
  private away = false;
  private seenPerson = false;
  private camShown = false;

  constructor(
    private container: HTMLElement,
    private ctx: GameContext,
    private meta: GameMeta,
    art: Art,
  ) {
    void this.meta;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    const cv = this.renderer.domElement;
    Object.assign(cv.style, { position: 'absolute', inset: '0', display: 'block', width: '100%', height: '100%' });
    container.append(cv);

    this.camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 1200);
    this.scene.fog = new THREE.Fog('#D4F1FF', 40, 160);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envRT = pm.fromScene(room, 0.04);
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    pm.dispose();
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.5;

    this.world = new World(this.scene, art);
    this.kit = new BlockKit(art.roots.block);
    this.fx = new Fx(this.scene);

    // bitty
    this.bitty = new THREE.Group();
    const b = art.bitty.clone(true);
    b.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    b.scale.setScalar(BITTY_SCALE);
    this.bitty.add(b);
    this.bittyBody = b.getObjectByName('body') ?? null;
    for (const [name, side] of [
      ['hand_l', 1],
      ['hand_r', -1],
    ] as const) {
      const h = b.getObjectByName(name);
      if (!h) continue;
      const rest = h.quaternion.clone();
      const pos = h.position.clone();
      // ばんざい：手を あたまの横の上へ（手のひらを上に）
      const up = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, side * 0.35));
      const upPos = new THREE.Vector3(side * 1.05, 2.55, 0.1);
      this.hands.push({ o: h, rest, pos, up, upPos });
    }
    this.scene.add(this.bitty);


    // ポストエフェクト：ブルーム（光るパネル・花火だけ にじませる）
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(480, 270), 0.4, 0.35, 1.6);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.hud = new Hud(container);
    this.hud.setLives(this.lives);
    this.hud.setTime(this.timeLeft, C.PLAY_SEC, false);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    // 入力（止まっていても届くので、ここで無視する）
    this.offs.push(
      ctx.input.on('ok', () => {
        this.kbAt = performance.now();
        this.onTrigger('key');
      }),
    );
    void ctx.ranking
      .top(1)
      .then((t) => (this.best = t[0]?.score ?? 0))
      .catch(() => {});

    this.placeBittyOnTop(true);
    this.updateCamera(0, true);
    this.world.setLevel(0);
    // ブロック（色ちがい・番号の札・かげ）は まだ場面に ないので、ためしに置いて 先に シェーダーを 準備する
    // （しないと プレイ開始の 1こめで 200ms 止まる）
    const warm = Array.from({ length: this.kit.variants }, (_, i) => this.kit.make(this.top.w, i * 3 + 1));
    warm.forEach((b, i) => {
      b.obj.position.set(0, topOf(i + 1), 0);
      this.scene.add(b.obj);
    });
    this.renderer.compile(this.scene, this.camera);
    // 最初の1枚（ブルームのシェーダーの準備など、重い）を 見えない うちに すませる → あとで ふわっと出す
    cv.style.opacity = '0';
    this.hud.root.style.opacity = '0';
    this.composer.render();
    warm.forEach((b) => {
      this.scene.remove(b.obj);
      b.dispose();
    });
  }

  // ---------------- ライフサイクル ----------------
  start() {
    this.phase = 'howto';
    this.phaseT = 0;
    this.hud.showHowto(this.camState !== 'off');
    this.hud.setKbHint(this.camState === 'off');
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    // 2フレーム描けてから ふわっと出す（読み込み直後の カクッを見せない）
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (this.destroyed) return;
        for (const e of [this.renderer.domElement, this.hud.root]) {
          e.style.transition = 'opacity 0.35s ease-out';
          e.style.opacity = '1';
        }
      }),
    );
  }

  setCameraState(s: 'off' | 'loading' | 'on', video?: HTMLVideoElement) {
    this.camState = s;
    if (s === 'on' && video) this.hud.attachCamera(video);
    if (s === 'off') this.hud.showCamBox(false);
    this.hud.setKbHint(s === 'off');
    if (this.phase === 'howto') this.hud.showHowto(s !== 'off');
  }

  pause() {
    if (this.paused) return;
    this.paused = true;
    cancelAnimationFrame(this.raf);
    this.sfx.suspend();
  }

  resume() {
    if (!this.paused || this.destroyed) return;
    this.paused = false;
    this.sfx.resume();
    this.gest = initGesture(); // 止まっていた間の手の状態を合図とみなさない
    this.lastFrameAt = 0;
    if (this.phase === 'play' && !this.away) this.startResumeCount();
    this.lastT = performance.now();
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.offs.forEach((f) => f());
    this.offs = [];
    this.ro.disconnect();
    this.sfx.dispose();
    for (const b of this.tower) b.dispose();
    this.slider?.dispose();
    this.falling?.b.dispose();
    for (const c of this.chips) c.b.dispose();
    this.fx.dispose();
    this.world.dispose();
    this.kit.dispose();
    this.envRT.dispose();
    this.composer.dispose();
    this.hud.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private resize() {
    const r = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 3, h / 3);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------- カメラの身振り ----------------
  onCameraFrame(f: CameraFrame) {
    if (this.destroyed || this.paused) return;
    const now = performance.now();
    const dt = this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 1 / 30;
    this.lastFrameAt = now;
    stepGesture(this.gest, f, dt);
    this.lastLm = f.person ?? null;
    if (this.gest.present) {
      this.personSeenAt = now;
      this.seenPerson = true;
    }
    if (this.gest.last) {
      this.hud.fire();
      this.onTrigger(this.gest.last);
    }
  }

  // ---------------- 合図 ----------------
  private onTrigger(kind: 'key' | 'banzai' | 'clap') {
    if (this.paused || this.destroyed) return;
    if (this.phase === 'howto') {
      if (this.phaseT * 1000 >= C.HOWTO_MIN_MS) this.beginCount();
      return;
    }
    if (this.phase === 'result') {
      if (this.phaseT > C.RESULT_SKIP_SEC) void this.finish();
      return;
    }
    if (this.phase !== 'play' || this.away || this.countLeft > 0) return;
    if (kind !== 'key') this.bittyCheer(0.35);
    this.dropBlock((kind === 'key' ? C.KEY_LATENCY_MS : C.CAM_LATENCY_MS) / 1000);
  }

  // ---------------- 進行 ----------------
  private beginCount() {
    this.phase = 'count';
    this.phaseT = 0;
    this.countShown = -1;
    this.hud.hideOverlay();
  }

  private startPlay() {
    this.phase = 'play';
    this.phaseT = 0;
    this.sfx.startBgm();
    this.spawnSlider();
  }

  private startResumeCount() {
    this.countLeft = C.RESUME_COUNTDOWN_MS / 1000;
    this.countShown = -1;
  }

  private spawnSlider() {
    const level = this.height + 1;
    const w = this.top.w;
    this.slider = this.kit.make(w, level);
    // 左右 かわりばんこに はしから出てくる
    this.spawnCount++;
    this.sliderS = this.spawnCount % 2 ? 0 : 2 * C.SLIDE_RANGE;
    this.sliderAge = 0;
    this.sliderDir = this.spawnCount % 2 ? 1 : -1;
    this.sliderX = pingPong(this.sliderS);
    this.slider.obj.position.set(this.sliderX, topOf(this.height) + SLIDE_Y, 0);
    this.slider.obj.scale.set(1, 0.01, 1);
    this.scene.add(this.slider.obj);
    this.sfx.spawn();
    // bitty は のりうつる
    this.startHop('slider', 0, 0.36, 1.6);
  }

  private dropBlock(lag = 0) {
    const s = this.slider;
    if (!s || this.falling) return;
    this.slider = null;

    // カメラの合図は少し前の位置で（出てきた直後より前には さかのぼらない）
    const curX = this.sliderX; // いま見えている位置
    let x = this.sliderX;
    if (lag > 0) {
      const back = Math.min(lag, this.sliderAge);
      x = pingPong(this.sliderS - slideSpeed(this.height, this.spurt) * back);
    }
    const w = s.w;
    const y = topOf(this.height) + SLIDE_Y;
    const level = this.height + 1;
    s.obj.removeFromParent();
    s.dispose();
    const res = drop(this.top, x, w, this.combo, this.height);
    const landY = topOf(this.height);
    if (res.kind === 'miss') {
      // まるごと はずれ：ブロックは落ちていく。bitty は とびのいて てっぺんへ
      const b = this.kit.make(w, level);
      b.obj.position.set(x, y, 0);
      this.scene.add(b.obj);
      this.chips.push({ b, vel: new THREE.Vector3(Math.sign(x - this.top.x) * 2.5, 0, 1.5), spin: new THREE.Vector3(1.5, 0, -Math.sign(x - this.top.x) * 2.5), t: 0, attached: false, baseX: x });
      this.combo = 0;
      this.lives--;
      this.hud.setLives(this.lives);
      this.sfx.miss();
      this.hud.pop('あっ！', '#FF8A8A', this.lives > 0 ? `のこり ブロック ${this.lives}` : '');
      this.shake = 0.5;
      this.dizzyT = 1.2;
      this.startHop('top', 0, 0.42, 1.2);
      if (this.lives <= 0) {
        this.endReason = 'blocks';
        this.endGame();
        return;
      }
      // つぎは少し太めに戻す（ずっと はずれ続けないように）
      if (this.top.w < C.MISS_RESTORE_W) this.top = { x: this.top.x, w: C.MISS_RESTORE_W };
      this.spawnT = C.AFTER_DROP_MS / 1000 + 0.5;
      return;
    }
    const placed = res.placed;
    const b = this.kit.make(placed.w, level);
    // ピッタリは まん中へ すいつく・切れたときは 判定の位置へ。どちらも いま見えていた位置から なめらかに
    const offX = curX - (res.kind === 'perfect' ? placed.x : x);
    b.obj.position.set(placed.x + offX, y, 0);
    this.scene.add(b.obj);
    this.falling = { b, y, y0: y, vy: -6, placed, landY, offX, chipOff: curX - x };
    // bitty は 落ちるブロックに のったまま（ずれを保つ）
    this.anchor = 'falling';
    const rel = this.bitty.position.x - (placed.x + offX);
    this.bittyOff = THREE.MathUtils.clamp(rel, -placed.w / 2 + 0.2, placed.w / 2 - 0.2);
    if (Math.abs(rel) > placed.w / 2) this.bittyOff = 0;
    if (res.kind === 'cut') {
      const cb = this.kit.make(res.chip.w, level, false);
      cb.obj.position.set(res.chip.x + (curX - x), y, 0);
      this.scene.add(cb.obj);
      this.chips.push({ b: cb, vel: new THREE.Vector3(res.side * (1.5 + Math.random()), 0, 0.6 + Math.random()), spin: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, -res.side * (2 + Math.random() * 2)), t: 0, attached: true, baseX: res.chip.x });
      this.combo = 0;
    } else {
      this.combo++;
      this.perfects++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
    }
    // 結果を先に きめておく（着地で表示）
    this.top = placed;
    this.pendingResult = res.kind === 'perfect' ? { perfect: true, grow: res.grow } : { perfect: false, grow: 0 };
  }

  private pendingResult: { perfect: boolean; grow: number } | null = null;

  private onLand() {
    const f = this.falling!;
    this.falling = null;
    f.b.obj.position.set(f.placed!.x, f.landY, 0);
    this.tower.push(f.b);
    this.height++;
    this.hud.setHeight(this.height);
    for (const c of this.chips)
      if (c.attached) {
        c.attached = false;
        c.b.obj.position.x = c.baseX;
      }
    const p = f.placed!;
    const y = f.landY + C.BLOCK_H;
    this.sfx.land(this.height);
    this.squash = 1;
    this.fx.dust(p.x, f.landY + 0.02, p.w, C.BLOCK_D);
    const r = this.pendingResult;
    this.pendingResult = null;
    if (r?.perfect) {
      this.sfx.perfect(this.combo);
      this.fx.perfect(p.x, y, p.w, C.BLOCK_D, this.combo);
      this.hitStop = 0.06;
      this.shake = Math.max(this.shake, 0.15);
      const mult = this.combo >= 2 ? `れんぞく ×${this.combo}` : '';
      this.hud.pop('ぴったり！', '#FFE14F', r.grow > 0.01 ? `${mult} はばが もどった！` : mult);
      if (r.grow > 0.01) this.sfx.grow();
      if (this.combo >= 3) this.bittyCheer(0.6);
      // パネルを ぴかっと
      if (f.b.panel) f.b.panel.color.setScalar(2.2);
    } else {
      this.sfx.cut();
      this.shake = Math.max(this.shake, 0.22);
      if (p.w < 1) this.hud.pop('ほそい！ がんばれ', '#FF9E9E');
    }
    // のこりブロックが もどる（LIFE_BONUS_EVERY 段ごと）
    let lifeBack = false;
    if (C.LIFE_BONUS_EVERY > 0 && this.height % C.LIFE_BONUS_EVERY === 0 && this.lives < C.LIVES) {
      this.lives++;
      lifeBack = true;
      this.hud.setLives(this.lives, true);
      this.sfx.grow();
    }
    // 段の節目
    const st = stageOf(this.height);
    if (st !== stageOf(this.height - 1)) {
      const s = C.STAGES[st];
      const sub: Record<string, string> = { 'くもの うえ': 'くもを ぬけた！', うちゅう: 'うちゅうに とうちゃく！', つき: 'つきが みえてきた！', ぎんが: 'ぎんがまで きた！' };
      this.hud.showBanner(`${this.height}だん！`, lifeBack ? 'ブロックが 1つ もどった！' : (sub[s.name] ?? ''), '#7CFFEA', 2.2);
      this.hud.setStage(s.name);
      this.sfx.stage();
      this.bittyCheer(1.2);
    } else if (lifeBack) {
      this.hud.showBanner(`${this.height}だん！`, 'ブロックが 1つ もどった！', '#7CFFEA', 2.0);
    }
    if (C.MILESTONES.includes(this.height)) {
      this.hud.showBanner(`${this.height}だん ₿！`, 'おめでとう！ はなび！', '#FFE14F', 2.6);
      this.sfx.fanfare();
      this.bittyCheer(2.2);
      const c = new THREE.Vector3(0, y + 2, 0);
      for (let i = 0; i < 6; i++) {
        setTimeout(() => {
          if (this.destroyed || this.paused) return;
          this.fx.firework(new THREE.Vector3(c.x + (Math.random() - 0.5) * 16, c.y + 3 + Math.random() * 4, -6 - Math.random() * 6));
          this.sfx.firework();
        }, i * 280);
      }
      this.fx.confetti(c, 140);
    }
    // bitty は ブロックの上で ぴょこっと着地
    this.anchor = 'top';
    this.spawnT = C.AFTER_DROP_MS / 1000;
  }

  private endGame() {
    if (this.phase === 'end' || this.phase === 'result' || this.phase === 'done') return;
    this.phase = 'end';
    this.phaseT = 0;
    this.sfx.stopBgm();
    this.sfx.end();
    this.ctx.audio.sfx('gameover');
    if (this.slider) {
      // 動いていたブロックは そのまま すっと消す
      const s = this.slider;
      this.slider = null;
      s.obj.removeFromParent();
      s.dispose();
      if (this.anchor === 'slider' || this.hop) this.startHop('top', 0, 0.4, 1);
    }
    this.hud.showBanner(this.endReason === 'time' ? 'タイムアップ！' : 'おしまい！', this.endReason === 'time' ? '' : 'ブロックが なくなった', '#FFFFFF', 2.2);
    this.hud.showPlayWidgets(false);
  }

  private showResult() {
    this.phase = 'result';
    this.phaseT = 0;
    const isBest = this.height > 0 && this.height > this.best;
    this.hud.showResult({ height: this.height, perfect: this.perfects, maxCombo: this.maxCombo, rank: rankOf(this.height), best: isBest, top: this.best, camera: this.camState === 'on' || this.framesLive() });
    this.ctx.audio.sfx(isBest ? 'highscore' : 'score');
    this.bittyCheer(3);
    this.fx.confetti(new THREE.Vector3(0, this.camY + 1, 0), 160);
  }

  private async finish() {
    if (this.submitted) return;
    this.submitted = true;
    this.phase = 'done';
    try {
      await this.ctx.ranking.submit(this.height, { perfect: this.perfects, maxCombo: this.maxCombo, reason: this.endReason });
    } catch {
      /* ランキングに送れなくても終わる */
    }
    if (!this.destroyed) this.ctx.exit({ score: this.height });
  }

  // ---------------- bitty ----------------
  private anchorPos(a: Anchor, out: THREE.Vector3) {
    if (a === 'slider' && this.slider) return out.set(this.sliderX, topOf(this.height) + SLIDE_Y + C.BLOCK_H, 0.3);
    if (a === 'falling' && this.falling) return out.set(this.falling.b.obj.position.x, this.falling.y + C.BLOCK_H, 0.3);
    return out.set(this.top.x, topOf(this.height), 0.3);
  }

  private startHop(to: Anchor, off: number, dur: number, peak: number) {
    this.hop = { t: 0, dur, from: this.bitty.position.clone(), peak };
    this.anchor = to;
    this.bittyOff = off;
  }

  private placeBittyOnTop(snap = false) {
    this.anchor = 'top';
    this.bittyOff = 0;
    if (snap) this.anchorPos('top', this.bitty.position);
  }

  private bittyCheer(sec: number) {
    this.banzaiT = Math.max(this.banzaiT, sec);
  }

  private v1 = new THREE.Vector3();
  private updateBitty(dt: number) {
    const target = this.anchorPos(this.anchor, this.v1);
    target.x += this.bittyOff;
    if (this.hop) {
      this.hop.t += dt;
      const k = Math.min(1, this.hop.t / this.hop.dur);
      const e = k * k * (3 - 2 * k);
      this.bitty.position.lerpVectors(this.hop.from, target, e);
      this.bitty.position.y += Math.sin(k * Math.PI) * this.hop.peak;
      this.bitty.rotation.z = Math.sin(k * Math.PI) * -0.25 * Math.sign(target.x - this.hop.from.x || 1);
      if (k >= 1) {
        this.hop = null;
        this.squash = Math.max(this.squash, 0.7);
      }
    } else {
      this.bitty.position.copy(target);
      this.bitty.rotation.z *= Math.exp(-dt * 10);
    }
    // スライド中は進む向きに少し かたむく・目で追う
    const lean = this.anchor === 'slider' && !this.hop ? this.sliderDir * 0.12 * Math.min(1, slideSpeed(this.height, this.spurt) / 8) : 0;
    this.bittyLook += (lean - this.bittyLook) * Math.min(1, dt * 8);
    this.bitty.rotation.z += (-this.bittyLook - this.bitty.rotation.z) * Math.min(1, dt * 6) * (this.hop ? 0 : 1);
    if (this.dizzyT > 0) {
      this.dizzyT -= dt;
      this.bitty.rotation.y = Math.sin(this.clock * 18) * 0.35 * Math.min(1, this.dizzyT);
    } else this.bitty.rotation.y *= Math.exp(-dt * 8);
    // つぶれ（着地）
    this.squash = Math.max(0, this.squash - dt * 4);
    const sq = Math.sin(this.squash * Math.PI) * 0.22 * this.squash;
    const breath = Math.sin(this.clock * 4) * 0.015;
    this.bitty.scale.set(1 + sq + breath * 0.5, 1 - sq + breath, 1 + sq);
    // ばんざい
    this.banzaiT = Math.max(0, this.banzaiT - dt);
    const up = this.banzaiT > 0 ? 1 : 0;
    for (const h of this.hands) {
      const cur = (h.o.userData.up as number | undefined) ?? 0;
      const nv = cur + (up - cur) * Math.min(1, dt * 14);
      h.o.userData.up = nv;
      const wave = up ? Math.sin(this.clock * 16) * 0.12 : 0;
      h.o.quaternion.copy(h.rest).slerp(h.up, nv);
      h.o.position.lerpVectors(h.pos, h.upPos, nv);
      h.o.position.y += wave * nv;
    }
    if (this.bittyBody) this.bittyBody.rotation.x = -0.12; // 少し上（カメラ）を見る
  }

  // ---------------- カメラ ----------------
  private updateCamera(dt: number, snap = false) {
    const want = topOf(this.height);
    this.camY = snap ? want : this.camY + (want - this.camY) * Math.min(1, dt * 3.5);
    this.world.setLevel((this.camY - C.BASE_TOP) / C.BLOCK_H);
    // おわり：塔ぜんたいが見えるまで ひいていく
    const total = topOf(this.height);
    const z = this.endZoom;
    const lookY = THREE.MathUtils.lerp(this.camY + 1.4, total * 0.5 + 1, z);
    const dist = THREE.MathUtils.lerp(19.5, Math.max(19.5, total * 1.35 + 10), z);
    const sx = (Math.random() - 0.5) * this.shake * 0.5;
    const sy = (Math.random() - 0.5) * this.shake * 0.5;
    const swayX = Math.sin(this.clock * 0.25) * 0.8;
    this.camera.position.set(5.2 + swayX + sx, lookY + dist * 0.36 + sy, dist);
    this.camera.lookAt(0, lookY, 0);
  }

  // ---------------- 毎フレーム ----------------
  private frame = (now: number) => {
    if (this.destroyed || this.paused) return;
    this.raf = requestAnimationFrame(this.frame);
    let dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    this.clock += dt;
    this.hud.update(dt);
    this.drawCam();
    this.checkAway(now);

    if (this.hitStop > 0) {
      this.hitStop -= dt;
      dt *= 0.15;
    }
    const frozen = this.away || this.countLeft > 0;
    if (this.countLeft > 0 && !this.away) this.tickResumeCount(dt);
    if (!frozen) this.step(dt);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.updateCamera(dt);
    this.world.update(frozen ? 0 : dt, this.clock, this.camera, topOf(this.height));
    this.composer.render();
  };

  private tickResumeCount(dt: number) {
    this.countLeft -= dt;
    const n = Math.ceil(this.countLeft);
    if (n !== this.countShown && n > 0) {
      this.countShown = n;
      this.hud.showBig(String(n), 0.9);
      this.ctx.audio.sfx('countdown');
    }
    if (this.countLeft <= 0) {
      this.countLeft = 0;
      this.hud.showWord('つづき！', 0.6);
      this.ctx.audio.sfx('go');
      this.gest = initGesture();
    }
  }

  private step(dt: number) {
    this.phaseT += dt;
    if (this.phase === 'howto') {
      this.hud.howtoReady(this.phaseT * 1000 >= C.HOWTO_MIN_MS);
      if (this.phaseT * 1000 >= C.HOWTO_MAX_MS) this.beginCount();
    } else if (this.phase === 'count') {
      const n = 3 - Math.floor(this.phaseT / 0.8);
      if (n !== this.countShown) {
        this.countShown = n;
        if (n > 0) {
          this.hud.showBig(String(n), 0.8);
          this.ctx.audio.sfx('countdown');
        } else {
          this.hud.showWord('スタート！', 0.8);
          this.ctx.audio.sfx('go');
          this.startPlay();
        }
      }
    } else if (this.phase === 'play') {
      this.stepPlay(dt);
    } else if (this.phase === 'end') {
      this.endZoom = Math.min(1, this.endZoom + dt / 2.2);
      if (this.phaseT > 3.2) this.showResult();
    } else if (this.phase === 'result') {
      if (this.phaseT > C.RESULT_SKIP_SEC) this.hud.resultReady();
      if (this.phaseT * 1000 >= C.END_SHOW_MS) void this.finish();
    }
    this.stepBlocks(dt);
    this.updateBitty(dt);
    this.fx.update(dt);
    // パネルの光を ゆっくり戻す・取引の模様を ゆらめかせる
    for (let i = Math.max(0, this.tower.length - 12); i < this.tower.length; i++) {
      const m = this.tower[i].panel;
      if (!m) continue;
      const base = 1 + Math.sin(this.clock * 3 + i * 1.7) * 0.12;
      m.color.setScalar(m.color.r + (base - m.color.r) * Math.min(1, dt * 3));
    }
  }

  private stepPlay(dt: number) {
    this.timeLeft -= dt;
    const prevSec = Math.ceil(this.timeLeft + dt);
    const sec = Math.ceil(this.timeLeft);
    if (sec !== prevSec && sec <= 5 && sec > 0) this.sfx.tick(sec <= 3);
    if (!this.spurt && this.timeLeft <= C.SPURT_SEC) {
      this.spurt = true;
      this.hud.showBanner('ラストスパート！', 'はやく なるよ！', '#FF6B6B', 2.0);
      this.sfx.alarm();
      this.sfx.setTempo(150);
    }
    this.hud.setTime(this.timeLeft, C.PLAY_SEC, this.spurt);
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.endReason = 'time';
      this.endGame();
      return;
    }
    if (!this.slider && !this.falling) {
      this.spawnT -= dt;
      if (this.spawnT <= 0) this.spawnSlider();
    }
    if (this.slider) {
      const v = slideSpeed(this.height, this.spurt);
      this.sliderS += v * dt;
      this.sliderAge += dt;
      this.sliderX = pingPong(this.sliderS);
      const o = this.slider.obj;
      o.position.set(this.sliderX, topOf(this.height) + SLIDE_Y, 0);
      // 出てくるときに にゅっと
      o.scale.y = Math.min(1, o.scale.y + dt * 7);

      const prev = this.sliderDir;
      this.sliderDir = pingPong(this.sliderS + 0.01) > this.sliderX ? 1 : -1;
      if (prev !== this.sliderDir) this.sfx.spawn();
    }
  }

  private stepBlocks(dt: number) {
    if (this.falling) {
      const f = this.falling;
      f.vy -= 70 * dt;
      f.y += f.vy * dt;
      if (f.y <= f.landY) {
        f.y = f.landY;
        f.b.obj.position.y = f.y;
        this.onLand();
      } else {
        const k = (f.y - f.landY) / Math.max(1e-3, f.y0 - f.landY); // 1 → 0
        f.b.obj.position.set(f.placed!.x + f.offX * k, f.y, 0);
      }
    }
    // 着地の つぶれ（てっぺんの ブロック）
    const topB = this.tower[this.tower.length - 1];
    if (topB) {
      const sq = this.squash > 0 && !this.falling ? Math.sin(this.squash * Math.PI) * 0.06 * this.squash : 0;
      topB.obj.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
    }
    const bottom = this.camY - 40;
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i];
      const o = c.b.obj;
      if (c.attached && this.falling) {
        const f = this.falling;
        o.position.y = f.y;
        o.position.x = c.baseX + f.chipOff * ((f.y - f.landY) / Math.max(1e-3, f.y0 - f.landY));
        continue;
      }
      c.t += dt;
      c.vel.y -= 22 * dt;
      o.position.addScaledVector(c.vel, dt);
      o.rotation.x += c.spin.x * dt;
      o.rotation.y += c.spin.y * dt;
      o.rotation.z += c.spin.z * dt;
      if (o.position.y < bottom || c.t > 4) {
        o.removeFromParent();
        c.b.dispose();
        this.chips.splice(i, 1);
      }
    }
    // 下のほうの段は見えないので かくす（描画を軽く）
    for (let i = 0; i < this.tower.length; i++) this.tower[i].obj.visible = this.endZoom > 0 || i >= this.tower.length - 26;
  }

  // ---------------- 人がいない ----------------
  /** カメラ（開発中は合成フレーム）が いま動いている */
  private framesLive(now = performance.now()) {
    return this.lastFrameAt > 0 && now - this.lastFrameAt < 2000;
  }

  private checkAway(now: number) {
    if (!this.framesLive(now) || !this.seenPerson || this.phase !== 'play') {
      if (this.away) this.setAway(false);
      return;
    }
    const kbRecent = now - this.kbAt < C.KB_RECENT_MS;
    if (!this.away) {
      if (!kbRecent && now - this.personSeenAt > C.AWAY_MS) this.setAway(true);
    } else {
      if (this.gest.present) {
        if (this.personBackAt < 0) this.personBackAt = now;
        if (now - this.personBackAt > C.AWAY_BACK_MS) this.setAway(false, true);
      } else this.personBackAt = -1;
      if (kbRecent) this.setAway(false, true);
    }
  }

  private setAway(on: boolean, count = false) {
    if (this.away === on) return;
    this.away = on;
    this.personBackAt = -1;
    if (on) {
      this.hud.showAway();
      this.sfx.stopBgm();
    } else {
      this.hud.hideOverlay();
      if (this.phase === 'play') {
        this.sfx.startBgm();
        if (count) this.startResumeCount();
      }
    }
  }

  private drawCam() {
    const live = this.framesLive();
    if (live !== this.camShown) {
      this.camShown = live;
      this.hud.showCamBox(live || this.camState === 'on');
      if (this.phase === 'howto' && live && this.camState === 'off') this.hud.showHowto(true);
    }
    if (this.camState !== 'on' && !live) return;
    const lm = this.lastLm?.landmarks ?? null;
    const clap = this.gest.handDist >= 9 ? 0 : Math.min(1, Math.max(0, (G.CLAP_OUT - this.gest.handDist) / (G.CLAP_OUT - G.CLAP_IN)));
    this.hud.drawPose(lm, this.gest.lift, clap);
  }

  /** 開発用：いまの状態（自動の身振りの判断に使う） */
  debugState() {
    const back = Math.min(C.CAM_LATENCY_MS / 1000, this.sliderAge);
    return { phase: this.phase, sliderX: this.slider ? this.sliderX : null, sliderBackX: this.slider ? pingPong(this.sliderS - slideSpeed(this.height, this.spurt) * back) : null, topX: this.top.x, topW: this.top.w, height: this.height, lives: this.lives, time: this.timeLeft, falling: !!this.falling, away: this.away, count: this.countLeft };
  }

  /** 開発用：n 段ぶん いっきに積む（高い所の見た目の確認用） */
  debugStack(n: number) {
    for (let i = 0; i < n; i++) {
      const w = Math.max(1.2, this.top.w - Math.random() * 0.15);
      const p = { x: this.top.x + (this.top.w - w) * (Math.random() < 0.5 ? -0.5 : 0.5), w };
      const b = this.kit.make(p.w, this.height + 1);
      b.obj.position.set(p.x, topOf(this.height), 0);
      this.scene.add(b.obj);
      this.tower.push(b);
      this.top = p;
      this.height++;
    }
    this.hud.setHeight(this.height);
    this.hud.setStage(C.STAGES[stageOf(this.height)].name);
    this.anchor = 'top';
    this.hop = null;
  }

  /** 開発用：時間を とばす */
  debugSetTime(sec: number) {
    this.timeLeft = sec;
  }
}
