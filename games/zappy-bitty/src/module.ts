// Zappy Bitty をシェルの約束事（GameModule）に包む部分。ゲーム本体（src/game/）は元のコードをほぼそのまま使う。
// - 開始時の支払いはシェル。ここではコンティニューだけ ctx.pay で頼む
// - 元のウェブ版の決済・ランキング・ショップは外し、ctx.pay / ctx.ranking に置き換えた
// - createZappyModule(設定) で、ボタン版（zappy-bitty）とジャンプ版（zappy-jump）の両方を作る
import type { CameraFrame, CameraLandmark, GameContext, GameMeta, GameModule } from '@bg/types';
import { colors, el, fonts } from '@bg/ui';
import type { BoothState } from './game/store';
import { buildPanels, iconSvg, type HowToStep, type Panels } from './panels';
import type { FlapDetector } from './gesture';
import type { JumpDetector } from './jumpDetect';
import type { GestureHud } from './gestureHud';
import { EVENTS, LAST_YEAR, yearOf } from './timeline';

export type { HowToStep } from './panels';

const CONTINUE_SECONDS = 10;
// 1プレイは長くても2分で終える（プレイ時間の上限）。残り20秒から表示する
const MAX_PLAY_MS = 120_000;
const SHOW_REMAIN_MS = 20_000;
// カメラ版：人がいなくなってから一時停止するまで
const PERSON_LOST_MS = 600;
// 身振りの版：りょうてを あげて コンティニュー（この時間 上げ続ける）
const HANDS_UP_MS = 1000;
// コンティニューの受付を出してから、これだけは ボタン・ジャンプを受け付けない
// （連打・ジャンプを続けている勢いで、いきなり支払い画面にならないように。地面に落ちると すぐ受付が出る）
const CONTINUE_GRACE_MS = 1000;

type Constants = typeof import('./game/constants');
type ZoneDef = import('./game/zones').ZoneDef;

/**
 * ゲームコレクション用のステージの並び。くぐった数（＝年）で 昼 → 桜 → 夕焼け → 夜の湾岸 → ネオン街→ 月 → 銀河。
 * 元のゲームのステージ（zones.ts）から id で選び、出てくる障害物などを上書きする。
 */
export type BoothZone = { id: string; startScore: number } & Partial<
  Pick<ZoneDef, 'obstacles' | 'fud' | 'movingAmplitude' | 'enemies' | 'flip' | 'gust' | 'gravityScale' | 'flapScale' | 'speedScale'>
>;

export interface ZappyTuning {
  bird?: Partial<Constants['BIRD']>;
  obstacles?: Partial<Constants['OBSTACLES']>;
  intro?: Partial<Constants['INTRO']>;
  zones?: BoothZone[];
}

/** ボタン版のステージ。16本でネオン街、その先は上手な人へのごほうび。 */
export const BUTTON_ZONES: BoothZone[] = [
  { id: 'shibuya', startScore: 0, obstacles: { candle: 1 } },
  { id: 'sakura', startScore: 4, obstacles: { candle: 0.8, volume: 0.2 } },
  { id: 'tower', startScore: 8, obstacles: { candle: 0.65, volume: 0.15, movingCandle: 0.2 }, movingAmplitude: 24 },
  { id: 'bay', startScore: 12, obstacles: { candle: 0.6, movingCandle: 0.25, volume: 0.15 }, movingAmplitude: 28, fud: null },
  { id: 'neon', startScore: 16, obstacles: { candle: 0.5, movingCandle: 0.25, volume: 0.1, channel: 0.15 }, movingAmplitude: 32, fud: { minMs: 7000, maxMs: 11000 } },
  { id: 'moon', startScore: 22, obstacles: { candle: 0.45, movingCandle: 0.25, channel: 0.15, volume: 0.15 }, fud: { minMs: 6000, maxMs: 10000 } },
  { id: 'galaxy', startScore: 30, flip: undefined, enemies: { kinds: { whale: 1, rock: 1 }, minMs: 6500, maxMs: 10000 } },
];

export interface ZappyConfig {
  meta: GameMeta;
  // buttons：決定ボタンで羽ばたく ／ camera：本当にジャンプして羽ばたく（カメラが無ければ Space で遊べる）
  mode: 'buttons' | 'camera';
  // 物理と障害物とステージの上書き（やさしい設定など）。unmount で元に戻す
  tuning?: ZappyTuning;
  howTo: HowToStep[];
  // buttons のとき：カメラの身振り（両腕を ばさっ と振り下ろす）でも羽ばたける。meta.gestures も true にする
  gestures?: boolean;
  // くぐった1本で何年すすむか（既定 1。カメラ版は 2）
  yearStep?: number;
}

function yearAt(score: number): number {
  return yearOf(score * (cfg?.yearStep ?? 1));
}

type PhaserGame = import('phaser').Game;
type PlaySceneT = import('./game/scenes/PlayScene').PlayScene;

let cfg: ZappyConfig | null = null;
let game: GameModule | null = null;
let ctx: GameContext | null = null;
let phaserGame: PhaserGame | null = null;
let paused = false;
let offs: (() => void)[] = [];
let ui: Panels | null = null;
let mods: {
  store: typeof import('./game/store');
  bridge: typeof import('./game/bridge');
  bgm: typeof import('./game/bgm');
  audio: typeof import('./game/audio');
  constants: Constants;
  zones: typeof import('./game/zones');
  cg: typeof import('./game/createGame');
} | null = null;
let restoreTuning: (() => void) | null = null;

// 進行
let started = false; // スタート位置についた
let shownYear = 0; // 年表：いま出している年
let playMs = 0; // プレイ中の経過（pause中は進まない）
let lastT = 0;
let raf = 0;
let continueLeft = 0; // コンティニュー受付の残り秒（0なら受付していない）
let continueTimer = 0;
let busy = false; // 支払い中・キャリブレーション中
let finished = false;
let best: number | null = null; // きょうの1位（ランキングの最高点）
// カメラ版
let cameraOn = false;
let personLostAt = 0;
let awayPaused = false; // 人がいなくなったので止めている
let jumpDet: JumpDetector | null = null; // ジャンプ判定（jumpDetect.ts。カメラの person.jump の代わり）
// 身振りの版（ボタン版＋カメラの身振り）
let gestureOn = false; // 身振りの判定が動いている
let gestureStarted = false; // ctx.camera.start() を呼んだ
let fakeCamera = false; // 開発時だけ：合成フレームを流し込む（本物のカメラのフレームは無視）
let detector: FlapDetector | null = null;
let hud: GestureHud | null = null;
let lastSource: 'key' | 'gesture' = 'key'; // 最後に羽ばたいた操作（身振りで遊んでいる人がいなくなったら一時停止）

export function createZappyModule(config: ZappyConfig): GameModule {
  const self: GameModule = {
    meta: config.meta,
    async mount(container, c) {
      cfg = config;
      game = self;
      await mountImpl(container, c);
    },
    unmount: () => unmountImpl(),
    pause: () => pauseImpl(),
    resume: () => resumeImpl(),
  };
  return self;
}

async function mountImpl(container: HTMLElement, c: GameContext) {
  ctx = c;
  paused = false;
  started = false;
  shownYear = 0;
  playMs = 0;
  continueLeft = 0;
  busy = false;
  finished = false;
  cameraOn = false;
  awayPaused = false;
  personLostAt = 0;
  best = null;
  gestureOn = false;
  gestureStarted = false;
  fakeCamera = false;
  detector = null;
  hud = null;
  jumpDet = null;
  fakeDctx = null;
  lastCamJump = 0;
  lastSource = 'key';

  buildLayout(container);
  if (cfg!.mode === 'buttons' && cfg!.gestures) ui!.setGesture(true); // カメラが使えなければ setupGestures が戻す
  c.ranking
    .top(1)
    .then((r) => {
      if (ctx !== c) return;
      best = r[0]?.score ?? 0;
      ui?.setBest(best);
    })
    .catch(() => {});

  const [cg, store, bridge, bgm, audio, constants, zones] = await Promise.all([
    import('./game/createGame'),
    import('./game/store'),
    import('./game/bridge'),
    import('./game/bgm'),
    import('./game/audio'),
    import('./game/constants'),
    import('./game/zones'),
  ]);
  if (ctx !== c) return; // 読み込み中に終了した
  // 文字の形（フォント）を先に読み込む。日本語フォントは文字の種類ごとに分かれていて、初めて出る字（アイテム名・年表など）の
  // ぶんをプレイ中に読み込むと、画面全体のレイアウトやり直しで 0.1 秒ほど止まる（11/26 計測）。長くても 1.5 秒で先へ
  await Promise.race([preloadFonts(zones.ZONES.map((z) => z.name.ja).join('')), new Promise((r) => setTimeout(r, 1500))]);
  if (ctx !== c) return;
  mods = { store, bridge, bgm, audio, constants, zones, cg };
  applyTuning(constants, zones, cfg!.tuning);
  store.useGameStore.reset();
  audio.sfx.unlock(); // シェルのメニュー操作でユーザー操作は済んでいる
  bgm.bgm.setVolume(0.6);

  phaserGame = cg.createGame(ui!.gameBox, fonts.retro);
  // 開発時だけ：自動プレイの確認スクリプトから中を見られるように
  if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) (window as unknown as Record<string, unknown>).__zappy = { scene, store: store.useGameStore, gesture: devGestureHook() };
  offs.push(store.useGameStore.subscribe(onState));
  ui!.setZone(zones.ZONES[0]?.name.ja ?? '');

  // 決定ボタン（Space / Enter / ゲームパッドA）と上キーで羽ばたく（カメラ版でも代わりに使える）
  offs.push(c.input.on('ok', keyTap), c.input.on('up', keyTap));

  if (cfg!.mode === 'camera') void setupCamera(c);
  else if (cfg!.gestures) void setupGestures(c);

  lastT = performance.now();
  const loop = (t: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(100, t - lastT);
    lastT = t;
    if (paused || finished) return;
    if (store.useGameStore.getState().phase === 'playing') {
      playMs += dt;
      const left = MAX_PLAY_MS - playMs;
      ui!.setRemain(left <= SHOW_REMAIN_MS ? `のこり ${Math.max(0, Math.ceil(left / 1000))}びょう` : '', left <= 10_000);
      if (left <= 0) void timeUp();
    }
  };
  raf = requestAnimationFrame(loop);
}

async function unmountImpl() {
  cancelAnimationFrame(raf);
  clearInterval(continueTimer);
  offs.forEach((f) => f());
  offs = [];
  if (cameraOn || gestureStarted) ctx?.camera?.stop();
  cameraOn = false;
  gestureOn = false;
  gestureStarted = false;
  hud?.destroy();
  hud = null;
  detector = null;
  jumpDet = null;
  mods?.bgm.bgm.stop();
  mods?.store.useGameStore.reset();
  restoreTuning?.();
  restoreTuning = null;
  phaserGame?.destroy(true);
  // destroy は次のフレームで実行される。pause 中（loop.sleep）だとずっと実行されないので起こす
  phaserGame?.loop.wake();
  phaserGame = null;
  mods?.cg.releaseGraphicsCamera();
  ui?.root.remove();
  ui = null;
  mods = null;
  ctx = null;
  delete (window as unknown as Record<string, unknown>).__zappy;
}

function pauseImpl() {
  if (paused) return;
  paused = true;
  phaserGame?.loop.sleep();
  mods?.bgm.bgm.stop();
}

function resumeImpl() {
  if (!paused) return;
  paused = false;
  lastT = performance.now();
  phaserGame?.loop.wake(true);
  const ph = mods?.store.useGameStore.getState().phase;
  if (ph && ph !== 'gameover' && !finished) mods?.bgm.bgm.play();
}

function applyTuning(constants: Constants, zones: typeof import('./game/zones'), tuning?: ZappyTuning) {
  const birdOrig = { ...constants.BIRD };
  const obsOrig = { ...constants.OBSTACLES };
  const introOrig = { ...constants.INTRO };
  const zonesOrig = zones.ZONES.slice();
  Object.assign(constants.BIRD, tuning?.bird ?? {});
  Object.assign(constants.OBSTACLES, tuning?.obstacles ?? {});
  Object.assign(constants.INTRO, tuning?.intro ?? {});
  const byId = new Map(zonesOrig.map((z) => [z.id, z]));
  const booth = (tuning?.zones ?? BUTTON_ZONES).flatMap((b) => {
    const base = byId.get(b.id);
    return base ? [{ ...base, ...b }] : [];
  });
  if (booth.length > 0) zones.ZONES.splice(0, zones.ZONES.length, ...booth);
  restoreTuning = () => {
    Object.assign(constants.BIRD, birdOrig);
    Object.assign(constants.OBSTACLES, obsOrig);
    Object.assign(constants.INTRO, introOrig);
    zones.ZONES.splice(0, zones.ZONES.length, ...zonesOrig);
  };
}

// 画面に出る字（ゲーム内の文字・左右のパネル・重ねて出す文字）。ここに無い字も、出たときに読み込まれるだけで表示はされる
const GAME_TEXT =
  '0123456789+×!?！？…・「」（）ーABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz ' +
  'ギリギリセーフNEW RECORD まもり ばさっ うでを で はばたく きょうの 1い くぐった かず ねん ビットコインの れきし あそびかた ' +
  'のこり びょう スタート ボタン ジャンプ スペース カメラを じゅんび中 ゆかの テープに まっすぐ たってね まえに もどってね ' +
  'つづけられるよ ねんまで きたよ あと で つぎは もっと さきへ コンティニュー りょうてを あげるか つづける タイムアップ いだ おつかれさま とんだよ sats ⚡ ' +
  'マグネット HODL シールド ロケット スロー bitty ミニ レーザーアイ はね コインのあめ おもり けむり FUD CHANNEL ' +
  'スペースか Aボタンでも OK ローソク足の すきまを くぐろう みどり＝あがった あか＝さがった テープの うえに メニューにもどる Esc ながおし えいぞうは ほぞんしません';

function preloadFonts(extra: string): Promise<unknown> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  const text = GAME_TEXT + extra + Object.values(EVENTS).join('');
  return Promise.all(
    [`16px ${fonts.retro}`, `800 16px ${fonts.body}`, `400 16px ${fonts.body}`].map((f) => document.fonts.load(f, text).catch(() => [])),
  );
}

function scene(): PlaySceneT | null {
  const s = phaserGame?.scene.getScene('Play') as PlaySceneT | undefined;
  return s && s.sys.isActive() ? s : null;
}

// キーボード・ゲームパッドで羽ばたく
function keyTap() {
  if (cfg?.gestures || cfg?.mode === 'camera') {
    lastSource = 'key';
    // 身振りで遊んでいて画面から外れたので止めていた → ボタンで続けられる
    if (awayPaused && !busy && !finished) {
      awayPaused = false;
      hideOverlay();
      game?.resume();
    }
  }
  tap();
}

function tap() {
  if (paused || busy || finished || !mods) return;
  if (continueLeft > 0) {
    if (performance.now() - continueAt < CONTINUE_GRACE_MS) return;
    return void doContinue();
  }
  const st = mods.store.useGameStore.getState();
  if (st.phase === 'paused') return mods.bridge.gameBridge.emit('resume');
  scene()?.onTap(true);
}

function onState(s: BoothState, prev: BoothState) {
  if (!ui || !mods) return;
  if (s.score !== prev.score) {
    ui.setScore(s.score);
    updateYear(s.score);
    if (best !== null && best > 0 && s.score > best) scene()?.celebrateRecord();
  }
  if (s.zoneIndex !== prev.zoneIndex) ui.setZone(mods.zones.ZONES[s.zoneIndex]?.name.ja ?? '');
  if (s.phase === prev.phase) return;
  switch (s.phase) {
    case 'menu':
      // 元のゲームはスタート画面から始まる。シェルで受付済みなので、すぐスタート位置へ
      if (!started) {
        started = true;
        queueMicrotask(() => mods?.bridge.gameBridge.emit('start', { zoneIndex: 0 }));
      }
      break;
    case 'ready':
      updateYear(0);
      if (!busy) showReadyHint();
      break;
    case 'playing':
      showHint(null);
      hideOverlay();
      break;
    case 'gameover':
      onGameOver(s);
      break;
  }
}

function showReadyHint() {
  if (cfg?.gestures) showHint(gestureOn ? 'ばさっ！で スタート' : 'ボタンで スタート！', gestureOn ? 'flap' : 'button');
  else if (cfg?.mode === 'camera') showHint(cameraOn ? 'ジャンプで スタート！' : 'スペースで スタート！', cameraOn ? 'jump' : 'button');
  else showHint('ボタンで スタート！', 'button');
}

// 年表：くぐった数に合わせて年を進め、出来事のある年は画面に「どん」と出す（説明は左のパネル）
function updateYear(score: number) {
  if (!ui) return;
  const y = yearAt(score);
  ui.setYear(y);
  const s = scene();
  if (y === shownYear) return;
  const up = y > shownYear && shownYear > 0;
  shownYear = y;
  s?.setYear(`${y}ねん`, up);
  if (!up || score === 0) return;
  const big = !!EVENTS[y];
  mods?.audio.sfx.year(big);
  if (big) s?.showYearBanner(y);
}

function showHint(text: string | null, icon?: import('./panels').HowToIcon) {
  ui?.showHint(text, icon);
}

// ---------------- カメラ版 ----------------

async function setupCamera(c: GameContext) {
  const cam = c.camera;
  if (!cam || !ui) return cameraFallback();
  busy = true;
  showOverlay([bigText('カメラを じゅんび中…', 56)]);
  try {
    await cam.start('pose');
  } catch (e) {
    console.warn('[zappy-jump] camera unavailable', e);
    busy = false;
    hideOverlay();
    return cameraFallback();
  }
  if (ctx !== c || !ui) return;
  cameraOn = true;

  // 右下に自分の姿（鏡像）と骨格の点
  const video = cam.previewElement();
  Object.assign(video.style, { width: '100%', height: '100%', objectFit: 'cover' });
  const dots = el('canvas', { width: 320, height: 180 });
  Object.assign(dots.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
  ui.camBox.replaceChildren(video, dots);
  ui.camBox.style.display = 'block';
  const dctx = dots.getContext('2d')!;

  jumpDet = (await import('./jumpDetect')).createJumpDetector();
  if (ctx !== c || !ui) return;
  offs.push(cam.onFrame((f) => onCameraFrame(f, dctx)));

  // 立ち位置と基準をとる（3秒）
  showOverlay([bigText('ゆかの テープに', 56), bigText('まっすぐ たってね', 72), bigText('🧍', 160)]);
  await cam.calibrate();
  if (ctx !== c) return;
  busy = false;
  hideOverlay();
  const ph = mods?.store.useGameStore.getState().phase;
  if (ph === 'ready') showReadyHint();
}

function cameraFallback() {
  if (!ui) return;
  ui.camBox.style.display = 'none';
  showReadyHint();
}

function onCameraFrame(f: CameraFrame, dctx: CanvasRenderingContext2D) {
  // 骨格の点（プレビュー用。鏡像の座標なので、そのまま描く）
  const { width: w, height: h } = dctx.canvas;
  dctx.clearRect(0, 0, w, h);
  if (f.person) {
    dctx.fillStyle = colors.orange;
    for (const p of f.person.landmarks) {
      if (p.visibility < 0.5) continue;
      dctx.beginPath();
      dctx.arc(p.x * w, p.y * h, 4, 0, Math.PI * 2);
      dctx.fill();
    }
  }
  if (finished || !mods) return;
  const phase = mods.store.useGameStore.getState().phase;

  // カメラから人が外れたら一時停止
  if (!f.person) {
    if (!personLostAt) personLostAt = performance.now();
    // ジャンプで遊んでいた人がいなくなったときだけ止める（スタッフがキーボードで遊んでいるときは止めない）
    if (lastSource === 'gesture' && !awayPaused && !paused && !busy && phase === 'playing' && performance.now() - personLostAt > PERSON_LOST_MS) {
      awayPaused = true;
      game?.pause();
      showOverlay([bigText('📷', 140), bigText('カメラの まえに\nたってね', 64), bigText('（スペースでも つづけられるよ）', 34, '#c9d3ee')]);
    }
    return;
  }
  personLostAt = 0;
  if (awayPaused) {
    awayPaused = false;
    hideOverlay();
    game?.resume();
    scene()?.onTap(true); // もどってきたら一回羽ばたいて落ちないように
    return;
  }

  // ジャンプ判定はゲーム側で（jumpDetect.ts。ならした腰でも遅れず、1回のジャンプで2回はばたかない）
  const lm = f.person.landmarks;
  const jumped = jumpDet
    ? jumpDet.push(performance.now(), (lm[23].y + lm[24].y) / 2, Math.abs(lm[11].x - lm[12].x))
    : f.person.jump;
  const now = performance.now();
  const prevJump = lastCamJump;
  if (jumped) {
    lastCamJump = now;
    devJumps++;
  }
  // コンティニュー受付中は「ジャンプを続けている勢い」では支払い画面にしない：前のジャンプから 1.2 秒あけた、ねらったジャンプだけ
  const ok = !(continueLeft > 0 && now - prevJump < CONTINUE_JUMP_GAP_MS);
  if (jumped && ok && !paused) {
    lastSource = 'gesture';
    flashEdge();
    tap();
  }
  drawJumpMeter(dctx, lm, jumped);
}

let meterFlash = 0;
let lastCamJump = 0;
let devJumps = 0; // 開発時の確認用：ジャンプと判定した回数
const CONTINUE_JUMP_GAP_MS = 1200;
let fakeDctx: CanvasRenderingContext2D | null = null; // 開発時だけ：合成フレーム用のプレビュー
/** プレビューに「腰の線」と「ジャンプのメーター」（腰がどれだけ上がったか。上まで行くと はばたく） */
function drawJumpMeter(dctx: CanvasRenderingContext2D, lm: CameraLandmark[], jumped: boolean) {
  if (!jumpDet) return;
  const { width: w, height: h } = dctx.canvas;
  const hipY = ((lm[23].y + lm[24].y) / 2) * h;
  dctx.strokeStyle = 'rgba(255,210,63,.9)';
  dctx.lineWidth = 3;
  dctx.setLineDash([8, 6]);
  dctx.beginPath();
  dctx.moveTo(Math.min(lm[23].x, lm[24].x) * w - 30, hipY);
  dctx.lineTo(Math.max(lm[23].x, lm[24].x) * w + 30, hipY);
  dctx.stroke();
  dctx.setLineDash([]);
  if (jumped) meterFlash = performance.now();
  const lit = performance.now() - meterFlash < 250;
  const x = w - 22;
  const top = 14;
  const bh = h - 28;
  dctx.fillStyle = 'rgba(0,0,0,.55)';
  dctx.fillRect(x - 3, top - 3, 18, bh + 6);
  const lv = lit ? 1 : jumpDet.level();
  dctx.fillStyle = lit ? colors.orange : '#ffd23f';
  dctx.fillRect(x, top + bh * (1 - lv), 12, bh * lv);
}

function flashEdge() {
  const box = ui?.gameBox;
  if (!box) return;
  box.animate(
    [{ boxShadow: `inset 0 0 0 1.2vh ${colors.orange}` }, { boxShadow: 'inset 0 0 0 0 transparent' }],
    { duration: 250, easing: 'ease-out' },
  );
}


// ---------------- 身振りの版（ボタン版をカメラの身振りでも） ----------------
// 両腕を鳥の羽のように「ばさっ」と振り下ろすと 1 回羽ばたく（判定は gesture.ts の純粋な関数）。
// キーボード・ゲームパッドはそのまま使える。カメラが無い・許可されないときは今までどおり。

async function setupGestures(c: GameContext) {
  const [{ createFlapDetector }, { createGestureHud }] = await Promise.all([import('./gesture'), import('./gestureHud')]);
  if (ctx !== c || !ui) return;
  detector = createFlapDetector();
  const cam = c.camera;
  if (!cam) return gestureFallback();
  gestureStarted = true;
  try {
    await cam.start('pose');
  } catch (e) {
    console.warn('[zappy-bitty] camera unavailable; buttons only', e);
    if (ctx !== c) return;
    return gestureFallback();
  }
  if (ctx !== c || !ui) return;
  if (!hud) hud = createGestureHud(ui.gameBox, ui.camBox, cam.previewElement());
  gestureOn = true;
  offs.push(
    cam.onFrame((f) => {
      if (!fakeCamera) onGestureFrame(f.person?.landmarks ?? null);
    }),
  );
  if (mods?.store.useGameStore.getState().phase === 'ready') showReadyHint();
}

function gestureFallback() {
  if (!ui || fakeCamera) return;
  ui.setGesture(false);
  ui.camBox.style.display = 'none';
  if (mods?.store.useGameStore.getState().phase === 'ready') showReadyHint();
}

let handsUpShown = 0;
let continueAt = 0; // コンティニュー受付を始めた時刻（それより前から上げていた手は数えない）

function onGestureFrame(lm: CameraLandmark[] | null) {
  if (!detector || !hud || !mods) return;
  const now = performance.now();
  const out = detector.step(now, lm);
  hud.update(out, lm);
  if (finished) return;
  const phase = mods.store.useGameStore.getState().phase;

  // 身振りで遊んでいる人が画面から外れたら一時停止（キーボードで遊んでいる人は止めない）
  if (!lm) {
    if (!personLostAt) personLostAt = now;
    if (lastSource === 'gesture' && !awayPaused && !paused && !busy && phase === 'playing' && now - personLostAt > PERSON_LOST_MS) {
      awayPaused = true;
      game?.pause();
      showOverlay([bigText('📷', 140), bigText('カメラの まえに\nもどってね', 64), bigText('（ボタンでも つづけられるよ）', 34, '#c9d3ee')]);
    }
    return;
  }
  personLostAt = 0;
  if (awayPaused) {
    awayPaused = false;
    hideOverlay();
    game?.resume();
    scene()?.onTap(true); // もどってきたら一回羽ばたいて落ちないように
    return;
  }
  if (paused || busy) return;

  // コンティニュー受付中：りょうてを あげ続けると つづける（羽ばたきの勢いで払う画面に行かないように）
  if (continueLeft > 0) {
    const held = Math.min(out.handsUpMs, now - continueAt);
    const p = Math.min(1, held / HANDS_UP_MS);
    if (p !== handsUpShown) {
      handsUpShown = p;
      hud.setGauge(p);
    }
    if (held >= HANDS_UP_MS) {
      hud.setGauge(0);
      handsUpShown = 0;
      void doContinue();
    }
    return;
  }
  if (out.flap) {
    lastSource = 'gesture';
    const sc = scene() as unknown as { bird?: { x: number; y: number }; view: { width: number; height: number } } | null;
    hud.flap(sc?.bird ? { x: (sc.bird.x - 30) / sc.view.width, y: (sc.bird.y - 85) / sc.view.height } : undefined);
    tap();
  }
}

/** 開発時だけ：合成フレームを流し込んで、身振りだけで遊べるか確かめる（window.__zappy.gesture） */
function devGestureHook() {
  return {
    /** 本物のカメラの代わりに合成フレームを使う（カメラ映像なし） */
    async fake() {
      if (!ui) return;
      fakeCamera = true;
      const [{ createFlapDetector }, { createGestureHud }] = await Promise.all([import('./gesture'), import('./gestureHud')]);
      if (!ui) return;
      detector ??= createFlapDetector();
      hud ??= createGestureHud(ui.gameBox, ui.camBox, null);
      ui.setGesture(true);
      gestureOn = true;
      if (mods?.store.useGameStore.getState().phase === 'ready') showReadyHint();
    },
    frame(lm: CameraLandmark[] | null) {
      if (fakeCamera) onGestureFrame(lm);
    },
    synth: async (...a: Parameters<typeof import('./gesture').synthPose>) => (await import('./gesture')).synthPose(...a),
    state: () => ({ gestureOn, cameraOn, lastSource, awayPaused, paused, continueLeft, finished }),
    /** ジャンプ版：本物のカメラの代わりに合成フレームを使う（カメラが無いときだけ。frame は camFrame で流す） */
    async fakeJumpCamera() {
      if (!ui || cfg?.mode !== 'camera' || cameraOn) return;
      jumpDet ??= (await import('./jumpDetect')).createJumpDetector();
      if (!ui) return;
      cameraOn = true;
      const dots = el('canvas', { width: 320, height: 180 });
      Object.assign(dots.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', background: '#223' });
      ui.camBox.replaceChildren(dots);
      ui.camBox.style.display = 'block';
      fakeDctx = dots.getContext('2d');
      if (mods?.store.useGameStore.getState().phase === 'ready') showReadyHint();
    },
    camFrame(lm: CameraLandmark[] | null) {
      if (fakeDctx) onCameraFrame({ fps: 30, person: lm ? { landmarks: lm, hipY: (lm[23].y + lm[24].y) / 2, jump: false } : undefined }, fakeDctx);
    },
    jumpLevel: () => jumpDet?.level() ?? 0,
    jumps: () => devJumps,
  };
}

// ---------------- ゲームオーバー → コンティニュー？ → 終了 ----------------

function onGameOver(s: BoothState) {
  if (finished || !game) return;
  const price = game.meta.pricing.continue;
  // 元のゲームどおりコンティニューは1回まで
  if (price === undefined || s.continueUsed) return void finish();
  continueLeft = CONTINUE_SECONDS;
  continueAt = performance.now();
  hud?.setGauge(0);
  handsUpShown = 0;
  showContinue();
  clearInterval(continueTimer);
  continueTimer = window.setInterval(() => {
    if (paused || busy) return;
    continueLeft--;
    if (continueLeft <= 0) {
      clearInterval(continueTimer);
      void finish();
    } else showContinue();
  }, 1000);
}

function bigText(text: string, px: number, color: string = colors.white, retro = false) {
  // px は 1080 の高さを基準にした大きさ
  const vh = (px / 1080) * 100;
  return el('div', { style: { font: retro ? `${vh}vh ${fonts.retro}` : `800 ${vh}vh ${fonts.body}`, color, whiteSpace: 'pre-line' } }, text);
}

function showContinue() {
  if (!game) return;
  const score = mods?.store.useGameStore.getState().score ?? 0;
  showOverlay([
    bigText(`${yearAt(score)}ねんまで きたよ！`, 44, colors.orangeLight),
    bigText('コンティニュー？', 64),
    bigText(`⚡${game.meta.pricing.continue} sats`, 64, colors.orange, true),
    ...(gestureOn && hud
      ? [iconEl('handsup', 15), bigText('りょうてを あげるか\nボタンで つづける', 40), hud.gauge]
      : [bigText(cameraOn ? 'ジャンプか ボタンで\nつづける' : 'ボタンで つづける', 40)]),
    bigText(String(continueLeft), 120, colors.white, true),
  ]);
}

function iconEl(icon: import('./panels').HowToIcon, vh: number) {
  const d = el('div', { style: { width: `${vh}vh`, height: `${vh}vh` } });
  d.innerHTML = iconSvg(icon);
  const svg = d.firstElementChild as SVGElement;
  svg.style.width = svg.style.height = '100%';
  return d;
}

function showOverlay(children: HTMLElement[]) {
  if (!ui) return;
  ui.overlay.replaceChildren(...children);
  ui.overlay.style.display = 'flex';
}

function hideOverlay() {
  if (ui) ui.overlay.style.display = 'none';
}

async function doContinue() {
  if (!ctx || !mods || !game) return;
  busy = true;
  clearInterval(continueTimer);
  game.pause(); // 支払いQRを出す前に必ず止める
  try {
    await ctx.pay.request({ sats: game.meta.pricing.continue!, reason: 'continue' });
    continueLeft = 0;
    hideOverlay();
    busy = false;
    game.resume();
    mods.bridge.gameBridge.emit('continue');
    mods.bgm.bgm.play();
  } catch {
    continueLeft = 0;
    busy = false;
    game.resume();
    void finish();
  }
}

async function timeUp() {
  if (finished) return;
  phaserGame?.loop.sleep();
  mods?.bgm.bgm.stop();
  ctx?.audio.sfx('go');
  await finish(true);
}

async function finish(timeUp = false) {
  if (finished || !ctx) return;
  finished = true;
  continueLeft = 0;
  clearInterval(continueTimer);
  mods?.bgm.bgm.stop();
  const c = ctx;
  const score = mods?.store.useGameStore.getState().score ?? 0;
  // けっか：どこまで来たかを年で見せる（今日の1位を抜いたらお祝い）
  const record = best !== null && score > best && score > 0;
  const y = yearAt(score);
  showOverlay([
    ...(timeUp ? [bigText('タイムアップ！', 80, colors.orange, true)] : []),
    bigText(record ? 'きょうの 1いだ！' : 'おつかれさま！', 64, record ? '#ffd23f' : colors.white),
    bigText(String(score), 160, colors.orangeLight, true),
    bigText(`${y}ねんまで とんだよ`, 44),
    ...(EVENTS[y] ? [bigText(`「${EVENTS[y]}」`, 34, '#c9d3ee')] : []),
    // もう1回 と思える ひとこと：年表の終わりまで あと何年か（とどいたら、もっと先へ）
    bigText(y < LAST_YEAR ? `あと ${LAST_YEAR - y}ねんで ${LAST_YEAR}ねん！` : 'つぎは もっと さきへ！', 40, '#ffd23f'),
  ]);
  if (record) c.audio.sfx('highscore');
  await new Promise((r) => setTimeout(r, 2000)); // やられた様子と結果を少し見せる
  if (ctx !== c) return;
  await c.ranking.submit(score);
  if (ctx === c) c.exit({ score });
}

// ---------------- 画面（9:16のゲーム＋左右のパネル） ----------------

function buildLayout(container: HTMLElement) {
  ui = buildPanels(cfg!.meta.title, cfg!.howTo);
  const { root, left, right, gameBox } = ui;
  container.append(root);

  // 縦長モニターでは左右のパネルを隠し、ゲームを幅いっぱいにする
  const fit = () => {
    const portrait = container.clientWidth < container.clientHeight;
    for (const s of [left, right]) s.style.display = portrait ? 'none' : 'flex';
    gameBox.style.height = portrait ? 'auto' : '100%';
    gameBox.style.width = portrait ? '100%' : 'auto';
    gameBox.style.alignSelf = 'center';
  };
  const ro = new ResizeObserver(fit);
  ro.observe(container);
  offs.push(() => ro.disconnect());
  fit();
}
