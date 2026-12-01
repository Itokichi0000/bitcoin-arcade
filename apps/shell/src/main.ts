// シェル本体：ゲーム機の役割（メニュー、支払い、ゲームの起動と終了、ランキング、放置対策、スタッフ操作）
import { bgm, bittyLargeUrl, el, formatSats, pauseBgm, setVolumes, sfx, STAGE_H, STAGE_W, warmAudio } from '@bg/ui';
import { createInput } from '@bg/input';
import { createCamera, type CameraController } from '@bg/camera';
import { createBackend, PaymentCanceled, rankOf, RANKING_SIZE } from '@bg/pay-client';
import type { CameraHandle, GameContext, KioskCommand, KioskStatus, PayRequestOptions, Settings } from '@bg/types';
import { applyPrices, effectivePrice, loadGames, reasonLabel, type LoadedGame } from './games';
import { activePayment, runPayment } from './pay-overlay';
import { closeNameEntry, nameEntry } from './name-entry';
import { demoScreen, gridStep, menuScreen, rankingScreen } from './screens';
import { createGuard, onRepeat } from './nav';
import { createSpectator, type SpectatorController } from './spectator';
import { createAssist } from './assist';
import { parseMenu } from './voice';
import { createPrizes } from './prizes';
import { WEB, webPlayable, mountWebControls } from './web';
import { nearNode, prizeScreen, stickerNode } from './prize-screens';
import type { PrizeClaimResult, PrizeStatus } from '@bg/types';
import { stickerOf } from '@bg/types/prizes';

const GAME_IDLE_MS = 30_000; // ゲーム中、放置でタイトルへ
const MENU_IDLE_MS = 60_000; // メニュー放置でデモ画面へ
const UNMOUNT_TIMEOUT_MS = 3_000;
const ESC_HOLD_MS = 1_000;
const ATTRACT_SLIDE_MS = 7_000;
const RANKING_AFTER_MS = 9_000; // ゲーム後のランキングを出しておく時間
const AFTER_GAME_GUARD_MS = 900; // ゲームが終わった直後は、連打の残りで次の操作をしない

const stage = document.getElementById('stage')!;
const gameRoot = document.getElementById('game-root')!;
const backend = createBackend(WEB ? 'web' : import.meta.env.VITE_PAY_MODE);
const prizes = createPrizes(backend);
let prizeStatus: PrizeStatus | null = null; // メニューの「いまの けいひん」
const PRIZE_SHOW_MS = 20_000; // 当たり画面を出しておく時間
const NEAR_SHOW_MS = 7_000; // 「あと ○てんで」
const STICKER_SHOW_MS = 10_000;
const input = createInput();
let camera: CameraController | null = null;

const webControls = WEB ? mountWebControls(() => void forceMenu()) : null;

// ---------------- 画面のスケール ----------------
function fit() {
  const s = Math.min(innerWidth / STAGE_W, innerHeight / STAGE_H);
  stage.style.transform = `translate(-50%, -50%) scale(${s})`;
}
addEventListener('resize', fit);
fit();

// ---------------- いつも出しておくもの ----------------
const satsEl = el('b', {}, '0');
const playsEl = el('b', {}, '0');
const satsStat = el('span', { className: 'stat' }, el('i', {}, '⚡'), el('em', {}, 'きょう みんなが つかった'), satsEl, el('small', {}, 'sats'));
const corner = el(
  'div',
  { className: 'corner passthrough' },
  satsStat,
  el('span', { className: 'stat' }, el('i', {}, '🎮'), el('em', {}, 'あそんだ'), playsEl, el('small', {}, 'かい')),
);

function setStats(sats: number, plays: number) {
  satsEl.textContent = formatSats(sats);
  playsEl.textContent = formatSats(plays);
}

function coinPop() {
  const c = el('div', { className: 'coin-pop passthrough' }, '⚡');
  stage.append(c);
  setTimeout(() => c.remove(), 1000);
  satsStat.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)', offset: 0.3 }, { transform: 'scale(1)' }], { duration: 600, easing: 'ease-out' });
}

function toast(text: string, ms = 2000) {
  const t = el('div', { className: 'toast passthrough' }, text);
  stage.append(t);
  setTimeout(() => t.remove(), ms);
}

// ---------------- 状態 ----------------
type Mode = KioskStatus['mode'];
let mode: Mode = 'boot';
let games: LoadedGame[] = [];
let selected = 0;
let screenEl: HTMLElement | null = null; // いま出しているシェルの画面
let screenCleanup: (() => void) | null = null;
let lastActivity = Date.now();

interface Running {
  cameraLive?: boolean; // ゲームに渡したカメラが有効か（抜けたら false）
  cameraOffs?: (() => void)[];
  game: LoadedGame;
  since: number;
  container: HTMLElement;
  scoped: ReturnType<typeof input.scoped>;
  staffPaused: boolean;
  pausedBadge: HTMLElement | null;
  hud: HTMLElement[];
  lastResult?: { name: string; score: number; isHighScore: boolean };
  nameEntryOpen: boolean;
  ending: boolean;
  spectator: SpectatorController;
  staff: boolean; // 管理画面から支払いなしで開始したゲーム
  aborted?: boolean; // スタッフが打ち切った（Esc 長押し・管理画面の「メニューに戻す」）
  prize?: PrizeClaimResult; // スコアが確定したときの景品の判定
}
let running: Running | null = null;

// 画面の切り替え：前の画面を短くフェードアウトし、新しい画面をふわっと出す（opacity と transform だけ＝GPU で滑らか）
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function swapIn(node: HTMLElement | null, old: HTMLElement | null) {
  if (old && old !== node) {
    if (reduceMotion.matches || !old.isConnected) old.remove();
    else {
      old.style.pointerEvents = 'none';
      old.classList.add('leaving');
      const a = old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
      a.onfinish = () => old.remove();
      a.oncancel = () => old.remove();
    }
  }
  if (node) {
    stage.prepend(node);
    if (!reduceMotion.matches)
      node.animate(
        [
          { opacity: 0, transform: 'scale(1.015)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
  }
}

function setScreen(node: HTMLElement | null, cleanup?: () => void) {
  screenCleanup?.();
  screenCleanup = cleanup ?? null;
  const old = screenEl;
  screenEl = node;
  swapIn(node, old);
}

// 画面が替わった直後の連打を無視する見張り（メニュー・ゲーム後のランキング）
const guard = createGuard();

input.onActivity(() => (lastActivity = Date.now()));

// ---------------- メニュー ----------------
// ---------------- 声と身振り（メニュー・デモ・支払い画面） ----------------
let menuActions: { move(d: number): void; ok(): void; pick(gameId: string, start: boolean): void; hover(i: number): void; start(i: number): void } | null = null;
let lastHeard: { text: string; at: number } | undefined;
const assist = createAssist({
  camera: () => (camera ??= createCamera()),
  stage: () => stage,
  onHover(t) {
    lastActivity = Date.now();
    if (mode !== 'menu' || !menuActions || activePayment()) return;
    if (t.startsWith('game:')) menuActions.hover(Number(t.slice(5)));
  },
  onDwell(t) {
    lastActivity = Date.now();
    const pay = activePayment();
    // 支払い画面の「やめる」に手を向けて待つ（メニューから始めた支払いだけ。ゲーム中はカメラをゲームが使う）
    if (t === 'pay-cancel') return void (pay && !running && pay.session.cancel());
    if (mode !== 'menu' || !menuActions || pay) return;
    if (t === 'play') menuActions.ok();
    else if (t.startsWith('game:')) menuActions.start(Number(t.slice(5)));
  },
  onPerson() {
    if (mode === 'attract') showMenu();
  },
  onSpeech(text) {
    const cmd = parseMenu(text, visibleGames().map((g) => g.folder));
    if (!cmd) return;
    lastHeard = { text, at: Date.now() };
    lastActivity = Date.now();
    const pay = activePayment();
    if (pay) {
      if (cmd.type === 'cancel' && !running) pay.session.cancel();
      return;
    }
    if (mode === 'attract') return showMenu();
    if (mode !== 'menu' || !menuActions) return;
    if (cmd.type === 'next') menuActions.move(1);
    else if (cmd.type === 'prev') menuActions.move(-1);
    else if (cmd.type === 'ok') menuActions.ok();
    else if (cmd.type === 'game') menuActions.pick(cmd.gameId, cmd.start);
  },
});
// 開発時だけ：合成ランドマークを流して身振りを確かめる口
// eslint-disable-next-line @typescript-eslint/no-explicit-any
if (import.meta.env.DEV) (window as any).__menuGesture = assist.feed;
function assistControls() {
  const c = backend.settings().controls;
  return { voice: c?.voice !== false, gesture: c?.gesture !== false };
}

// メニューに出すゲーム（管理画面で隠したものを除く）
function visibleGames() {
  const hidden = new Set(backend.settings().hiddenGames ?? []);
  return games.filter((g) => !hidden.has(g.folder) && (!WEB || webPlayable(g.module)));
}

// 管理画面の「じゅんびちゅう」：メニューの代わりに出す。ゲームは始められない
function showNotice(text: string) {
  mode = 'notice';
  stage.dataset.mode = mode;
  assist.stopCamera();
  assist.stopVoice();
  assist.hide();
  setScreen(
    el(
      'div',
      { className: 'screen notice-screen' },
      el('div', { className: 'brand' }, el('span', { className: 'brand-mark' }, '₿'), el('span', { className: 'brand-name' }, 'BITCOIN ARCADE'), el('span', { className: 'brand-sub' }, 'ゲームセンター')),
      el('img', { className: 'notice-bitty', src: bittyLargeUrl, alt: '' }),
      el('div', { className: 'notice-big' }, 'じゅんびちゅう'),
      el('div', { className: 'notice-text' }, text),
    ),
  );
  reportStatus();
}

let menuView: ReturnType<typeof menuScreen> | null = null;
async function refreshPrizes() {
  if (WEB) return; // 公開版は景品なし
  try {
    prizeStatus = await prizes.status();
  } catch {
    prizeStatus = null;
  }
  menuView?.refreshPrizes();
}

function showMenu() {
  const notice = backend.settings().notice;
  if (notice) return showNotice(notice);
  if (mode === 'ranking') guard.hold(600); // ランキングを ボタンで閉じた連打で、すぐ次の支払いを開かない
  mode = 'menu';
  stage.dataset.mode = mode;
  lastActivity = Date.now();
  const list = visibleGames();
  if (!list.length) selected = 0;
  selected = Math.min(selected, Math.max(0, list.length - 1));
  const m = menuScreen(
    list,
    selected,
    backend.settings().freePlay,
    (i) => {
      selected = i;
      void startGame(list[i]);
    },
    (i) => (selected = i),
    () => prizeStatus,
  );
  menuView = m;
  const move = (d: number) => {
    if (!list.length) return;
    selected = (selected + d + list.length) % list.length;
    m.select(selected);
    sfx('move');
  };
  // 矢印・十字：一覧の見た目どおりに動く（上下は行、左右はとなり）。押しっぱなしで くり返す
  const step = (dir: 'left' | 'right' | 'up' | 'down') => {
    if (!list.length) return;
    const next = gridStep(selected, list.length, m.cols(), dir);
    if (next === selected) return;
    selected = next;
    m.select(selected);
    sfx('move');
  };
  const live = () => mode === 'menu' && !activePayment();
  const offs = [
    onRepeat(input, 'left', () => step('left'), live),
    onRepeat(input, 'right', () => step('right'), live),
    onRepeat(input, 'up', () => step('up'), live),
    onRepeat(input, 'down', () => step('down'), live),
    input.on('ok', () => guard.open && list[selected] && void startGame(list[selected])),
  ];
  setScreen(m.root, () => {
    offs.forEach((f) => f());
    m.dispose();
    menuActions = null;
    menuView = null;
  });
  void refreshPrizes();
  menuActions = {
    move,
    ok: () => guard.open && list[selected] && void startGame(list[selected]),
    hover(i) {
      if (!list[i] || i === selected) return;
      selected = i;
      m.select(i);
      sfx('move');
    },
    start(i) {
      if (!list[i]) return;
      if (i !== selected) {
        selected = i;
        m.select(i);
      }
      void startGame(list[i]);
    },
    pick(gameId, start) {
      const i = list.findIndex((g) => g.folder === gameId);
      if (i < 0) return;
      if (i !== selected) {
        selected = i;
        m.select(i);
        sfx('move');
      }
      if (start) void startGame(list[i]);
    },
  };
  assist.attach(stage, assistControls());
  reportStatus();
}

// ---------------- デモ画面（放置60秒） ----------------
async function showAttract() {
  mode = 'attract';
  stage.dataset.mode = mode;
  // 1枚に「ゲームの写真・名前」と「きょうの上位」をまとめる（空のランキングだけの画面を出さない）
  const slides: (() => Promise<HTMLElement>)[] = [];
  for (const g of visibleGames()) {
    slides.push(async () => demoScreen(g, await backend.scoresTop(g.folder, 5).catch(() => [])));
  }
  if (!slides.length) return showMenu();
  assist.attach(stage, assistControls()); // 人が来たら・話しかけられたらメニューへ
  let i = 0;
  let timer = 0;
  let alive = true;
  const next = async () => {
    const node = await slides[i % slides.length]();
    if (!alive) return;
    i++;
    const old = screenEl;
    screenEl = node;
    swapIn(node, old);
    timer = window.setTimeout(next, ATTRACT_SLIDE_MS);
  };
  const off = input.onActivity(() => {
    if (mode === 'attract') queueMicrotask(showMenu);
  });
  screenCleanup?.();
  screenCleanup = () => {
    alive = false;
    clearTimeout(timer);
    off();
  };
  await next();
}

// ---------------- ゲーム後のランキング ----------------
async function showRankingAfter(g: LoadedGame, highlight: { name: string; score: number } | undefined, next: () => void) {
  assist.hide();
  mode = 'ranking';
  stage.dataset.mode = mode;
  const entries = await backend.scoresTop(g.folder, RANKING_SIZE);
  const node = rankingScreen(g.module.meta.title, entries, highlight);
  // いつメニューへ戻るかを、へっていくバーで見せる
  const bar = el('div', { className: 'rk-back-bar' }, el('div'));
  node.append(el('div', { className: 'rk-back' }, el('span', {}, 'スペース・Aボタンで メニューへ'), bar));
  (bar.firstChild as HTMLElement).animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: RANKING_AFTER_MS, easing: 'linear', fill: 'forwards' });
  guard.hold(700); // 名前入力の「おわり」の連打で すぐ消えないように
  const back = () => guard.open && next();
  const t = setTimeout(next, RANKING_AFTER_MS);
  const offs = [input.on('ok', back), input.on('cancel', back)];
  setScreen(node, () => {
    clearTimeout(t);
    offs.forEach((f) => f());
  });
}

// ---------------- 支払い ----------------
async function pay(g: LoadedGame, opts: PayRequestOptions, duringGame: boolean) {
  const sats = effectivePrice(g, opts.reason, opts.itemId, opts.sats);
  const body = { gameId: g.folder, reason: opts.reason, sats, itemId: opts.itemId };
  // ゲームが pause() を呼び忘れていても、QRを出している間は必ず止める
  if (duringGame) {
    g.module.pause();
    pauseBgm(true);
  }
  setTimeout(reportStatus, 300); // QRが出たら管理画面へ
  try {
    return await runPayment(
      stage,
      backend,
      body,
      { gameTitle: g.module.meta.title, label: reasonLabel(g, opts.reason, opts.itemId), gestureCancel: !duringGame && assistControls().gesture },
      (cb) => input.onActivity(cb),
    );
  } finally {
    lastActivity = Date.now();
    setTimeout(reportStatus, 0);
    if (duringGame && running?.game === g && !running.staffPaused) {
      g.module.resume();
      pauseBgm(false);
      running.spectator.flush();
    }
  }
}

async function startGame(g: LoadedGame) {
  if (mode !== 'menu') return;
  mode = 'starting';
  stage.dataset.mode = mode;
  // カメラは支払い画面のあいだも動かしたまま（手を向けて「やめる」を選べる。カメラを使うゲームはそのまま引きつぐので すぐ始まる）
  sfx('ok');
  applyPrices(games, backend.settings());
  try {
    await pay(g, { reason: 'play', sats: g.module.meta.pricing.play }, false);
  } catch (e) {
    if (!(e instanceof PaymentCanceled)) {
      console.error(e);
      toast('しはらいの じゅんびが できませんでした');
    }
    mode = 'menu';
  stage.dataset.mode = mode;
    return showMenu();
  }
  await mountGame(g);
}

// ---------------- ゲームの起動と終了 ----------------
// ゲームに渡すカメラ。ゲームを抜けたあとに遅れて呼ばれた stop()/start()/onFrame() は無視する
// （そうしないと、メニューに戻ってから動かしたメニュー用のカメラを、ゲームの後片付けが止めてしまう）
function gameCamera(r: { cameraLive?: boolean; cameraOffs?: (() => void)[] }): CameraHandle {
  const c = (camera ??= createCamera());
  r.cameraLive = true;
  r.cameraOffs = [];
  return {
    start: (m) => (r.cameraLive ? c.start(m) : Promise.resolve()),
    stop: () => void (r.cameraLive && c.stop()),
    onFrame(cb) {
      if (!r.cameraLive) return () => {};
      const off = c.onFrame(cb);
      r.cameraOffs!.push(off);
      return off;
    },
    previewElement: () => c.previewElement(),
    calibrate: () => (r.cameraLive ? c.calibrate() : Promise.resolve()),
  };
}

function usesCamera(g: LoadedGame) {
  if (WEB) return false; // 公開版はカメラを使わない
  return g.module.meta.controls.startsWith('camera') || !!g.module.meta.gestures;
}

function makeContext(g: LoadedGame, r: Running): GameContext {
  return {
    pay: {
      request: async (opts) => {
        if (!running || running !== r) throw new PaymentCanceled('canceled');
        const res = await pay(g, opts, true);
        return { paymentId: res.paymentId };
      },
      isFreePlay: () => backend.settings().freePlay,
    },
    // 公開版は観客課金なし（パネルを出さない）
    spectator: WEB ? { offer: () => {}, withdraw: () => {}, on: () => () => {} } : r.spectator.api,
    ranking: {
      submit: async (score, extra) => {
        if (WEB) return { rank: 0, isHighScore: false }; // 公開版はランキングなし
        const top = await backend.scoresTop(g.folder, RANKING_SIZE);
        const rank = rankOf(top, score);
        const isHighScore = score > 0 && rank <= RANKING_SIZE;
        let name = '';
        if (isHighScore && running === r) {
          g.module.pause();
          r.nameEntryOpen = true;
          try {
            name = await nameEntry(stage, input, { rank, score, gameTitle: g.module.meta.title });
          } finally {
            r.nameEntryOpen = false;
            lastActivity = Date.now();
            r.spectator.flush();
          }
        }
        const res = await backend.scoresSubmit(g.folder, { name, score, at: Date.now(), extra });
        r.lastResult = { name, score, isHighScore };
        await claimPrize(r, score);
        return { rank: res.rank, isHighScore };
      },
      top: async (n) => (await backend.scoresTop(g.folder, n)).map((e) => ({ name: e.name || 'ななし', score: e.score })),
    },
    camera: usesCamera(g) ? gameCamera(r) : undefined,
    input: r.scoped,
    audio: { sfx, bgm },
    exit: () => void endGame(),
  };
}

async function mountGame(g: LoadedGame) {
  assist.stopVoice();
  assist.hide();
  // カメラを使うゲームには、動いているカメラをそのまま渡す（開き直しの待ちをなくす）。使わないゲームでは止める
  if (usesCamera(g)) assist.detachCamera();
  else assist.stopCamera();
  setScreen(null);
  mode = 'game';
  stage.dataset.mode = mode;
  lastActivity = Date.now();
  const container = el('div', { className: 'game-container' });
  // ゲームの読み込み（Phaser・Three.js・画像）が終わって最初の絵が出るまでの間、真っ黒にせず「じゅんびちゅう」を出す。
  // ゲームの絵はこの上（container）に描かれるので、描かれた時点で自然に隠れる
  const loader = el(
    'div',
    { className: 'game-loading' },
    el('div', { className: 'gl-spin' }),
    el('div', { className: 'gl-title' }, g.module.meta.title),
    el('div', { className: 'gl-text' }, 'じゅんびちゅう…'),
  );
  gameRoot.replaceChildren(loader, container);
  const hud: HTMLElement[] = WEB ? [] : [el('div', { className: 'hud-hint passthrough' }, 'メニューにもどる：Esc ながおし')];
  if (usesCamera(g)) hud.push(el('div', { className: 'cam-note passthrough' }, '📷 えいぞうは ほぞんしません'));
  hud.forEach((h) => stage.append(h));
  // ゲームの右上の表示と重ならないよう、最初だけ出して消す
  if (hud[0]) setTimeout(() => hud[0].animate([{ opacity: 1 }, { opacity: 0 }], { duration: 800, fill: 'forwards' }), 6000);
  const r: Running = {
    game: g,
    since: Date.now(),
    container,
    scoped: input.scoped(),
    staffPaused: false,
    pausedBadge: null,
    hud,
    nameEntryOpen: false,
    ending: false,
    staff: staffStartPending,
    spectator: createSpectator({
      backend,
      gameId: g.folder,
      priceOf: (itemId, sats) => effectivePrice(g, 'item', itemId, sats),
      isHeld: () => !!activePayment() || r.staffPaused || r.nameEntryOpen,
    }),
  };
  running = r;
  staffStartPending = false;
  reportStatus();
  try {
    webControls?.setPlaying(true, g.module.meta.controls !== 'mouse');
    await g.module.mount(container, makeContext(g, r));
  } catch (e) {
    console.error(`[shell] ${g.folder} の mount で例外`, e);
    await endGame();
  } finally {
    setTimeout(() => loader.remove(), 1500);
  }
}

async function endGame() {
  const r = running;
  if (!r || r.ending) return;
  r.ending = true;
  webControls?.setPlaying(false);
  activePayment()?.session.cancel();
  r.scoped.dispose();
  void r.spectator.dispose();
  r.hud.forEach((h) => h.remove());
  r.pausedBadge?.remove();
  try {
    await Promise.race([
      r.game.module.unmount(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('unmount timeout')), UNMOUNT_TIMEOUT_MS)),
    ]);
  } catch (e) {
    console.error(`[shell] ${r.game.folder} の unmount`, e);
  }
  // 解放漏れ対策：コンテナは毎回作り直す
  r.cameraLive = false;
  r.cameraOffs?.forEach((off) => off());
  camera?.stop();
  bgm(null);
  pauseBgm(false);
  r.container.remove();
  gameRoot.replaceChildren();
  running = null;
  guard.hold(AFTER_GAME_GUARD_MS);
  // ランキングから景品の通知を経てメニューに戻る
  const finish = () => {
    if (!r.staff && !r.aborted) showSticker();
    showMenu();
  };
  const next = () => (r.prize?.win && !r.aborted ? showPrize(r.prize.win, finish) : finish());
  if (r.lastResult?.isHighScore) await showRankingAfter(r.game, r.lastResult, next);
  else next();
}

// ---------------- 景品 ----------------
// スコアが確定したとき（ctx.ranking.submit）。スタッフ開始・打ち切り・放置で終わったゲームは対象外
async function claimPrize(r: Running, score: number) {
  if (WEB) return;
  if (r.staff || r.ending || r.aborted || running !== r) return;
  try {
    r.prize = await prizes.claim(r.game.folder, score);
  } catch (e) {
    console.error('[shell] 景品の判定', e);
    return;
  }
  // 届かなかった人：「あと ○てんで ○○！」（ゲームの結果画面の上に少しだけ）
  if (!r.prize.win && r.prize.near && running === r) {
    const n = nearNode(r.prize.near);
    stage.append(n);
    setTimeout(() => n.remove(), NEAR_SHOW_MS);
  }
}

// 当たり画面：来場者の連打では閉じない。スタッフの F9（渡した）か Esc（閉じるだけ）、管理画面の「渡した」、20秒で閉じる
let prizeShowing: { id: string; close: () => void } | null = null;
let currentPrize: KioskStatus['prize'];
function showPrize(win: NonNullable<PrizeClaimResult['win']>, next: () => void) {
  assist.hide();
  mode = 'prize';
  stage.dataset.mode = mode;
  currentPrize = { code: win.code, name: win.name, icon: win.icon };
  sfx('highscore');
  const node = prizeScreen(win, PRIZE_SHOW_MS, reduceMotion.matches);
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    next();
  };
  const tick = window.setInterval(() => (lastActivity = Date.now()), 1000);
  const t = window.setTimeout(close, PRIZE_SHOW_MS);
  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'F9') {
      e.preventDefault();
      void prizes.act(win.id, 'give').then(() => toast('わたしました')).catch(() => toast('きろくできませんでした'));
      close();
    } else if (e.code === 'Escape' && !e.repeat) close();
  };
  addEventListener('keydown', onKey, true);
  prizeShowing = { id: win.id, close };
  setScreen(node, () => {
    clearInterval(tick);
    clearTimeout(t);
    removeEventListener('keydown', onKey, true);
    prizeShowing = null;
    currentPrize = undefined;
  });
  reportStatus();
}

// ステッカーの案内（結果の流れの最後に小さく）
function showSticker() {
  if (WEB) return;
  const st = stickerOf(backend.settings());
  if (!st.on) return;
  const n = stickerNode(st.text);
  stage.append(n);
  setTimeout(() => n.remove(), STICKER_SHOW_MS);
}

// ゲームが例外を出したら、エラー表示を出さずにメニューへ
addEventListener('error', (e) => {
  if (!running) return;
  console.error('[shell] ゲーム中の例外', e.error ?? e.message);
  void endGame();
});
// 開発時だけ：ゲームの終わり方を外から作って、ランキングからメニューへ戻る流れを確かめる口
if (import.meta.env.DEV)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__shell = {
    mode: () => mode,
    // score を渡すと ranking.submit と同じく景品も判定する（high=false でランキングなし）
    async end(score?: number, high = true) {
      const r = running;
      if (!r) return false;
      if (score !== undefined) {
        r.lastResult = { name: 'TEST', score, isHighScore: high };
        await claimPrize(r, score);
      }
      void endGame();
      return true;
    },
  };
addEventListener('unhandledrejection', (e) => {
  if (running) console.error('[shell] ゲーム中の未処理のエラー', e.reason);
});

// ---------------- スタッフ操作・Esc ----------------
// スタッフの一時停止（F8・管理画面）。支払い中・名前入力中は効かない
function setStaffPause(on: boolean) {
  const r = running;
  if (!r || activePayment() || r.nameEntryOpen || r.staffPaused === on) return;
  r.staffPaused = on;
  if (on) {
    r.game.module.pause();
    pauseBgm(true);
    r.pausedBadge = el(
      'div',
      { className: 'paused-badge passthrough' },
      el('div', { className: 'pb-card' }, el('div', { className: 'pb-icon' }, el('i'), el('i')), el('div', { className: 'pb-big' }, 'ちょっと まってね'), el('div', { className: 'pb-sub' }, 'いったん とめています')),
    );
    stage.append(r.pausedBadge);
  } else {
    r.pausedBadge?.remove();
    r.pausedBadge = null;
    lastActivity = Date.now();
    r.game.module.resume();
    pauseBgm(false);
    r.spectator.flush();
  }
  reportStatus();
}

// 何をしていても（支払い・名前入力・ゲーム中・デモ）メニューへ戻す
async function forceMenu() {
  activePayment()?.session.cancel();
  if (running) {
    const r = running;
    r.lastResult = undefined; // ランキング画面を飛ばす
    r.aborted = true;
    closeNameEntry();
    await new Promise((res) => setTimeout(res, 0)); // 名前入力・支払いの後始末を先に
    if (running === r) await endGame();
    r.lastResult = undefined;
    if (mode !== 'menu') showMenu();
    return;
  }
  if (mode === 'starting') return; // 支払いを取り消したので startGame がメニューへ戻す
  showMenu();
}

// スタッフのクレジットでゲームを始める（管理画面）。支払い画面を出したらすぐ完了扱いにする
let staffStartPending = false; // 次に始まるゲームはスタッフ開始
async function staffStart(gameId: string) {
  const g = games.find((x) => x.folder === gameId);
  if (!g) return toast('そのゲームは ありません');
  if (running || activePayment()) await forceMenu();
  if (mode !== 'menu') showMenu();
  if ((mode as Mode) !== 'menu') return; // じゅんびちゅう
  staffStartPending = true;
  const started = startGame(g);
  for (let i = 0; i < 50; i++) {
    const p = activePayment();
    if (p) {
      void p.backend.manualPay(p.session.info.paymentId);
      break;
    }
    if ((mode as Mode) === 'game') break; // 無料モードなどですでに始まった
    await new Promise((res) => setTimeout(res, 100));
  }
  try {
    await started;
  } finally {
    staffStartPending = false;
  }
}

// 日本語の音声モデルを入れる。Chrome はユーザー操作の中でないと断ることがあるので、だめならゲーム画面で F7
async function installVoice() {
  const ok = await assist.installVoice();
  if (ok) {
    toast('こえの じゅんびが できました', 3000);
    if (mode === 'menu') showMenu();
  } else toast('スタッフへ：ゲーム画面で F7 を押すと 音声モデルを入れられます', 6000);
  reportStatus();
}

function onCommand(c: KioskCommand) {
  switch (c.type) {
    case 'menu':
      return void forceMenu();
    case 'pause':
      return setStaffPause(true);
    case 'resume':
      return setStaffPause(false);
    case 'cancel-payment':
      return activePayment()?.session.cancel();
    case 'reload':
      return location.reload();
    case 'start':
      return void staffStart(c.gameId);
    case 'message':
      return toast(c.text, c.ms ?? 5000);
    case 'voice-install':
      return void installVoice();
  }
}

// ---------------- 管理画面への状態の報告 ----------------
let payStartedAt = 0;
let lastPayId = '';
function reportStatus() {
  const p = activePayment();
  if (p && p.session.info.paymentId !== lastPayId) {
    lastPayId = p.session.info.paymentId;
    payStartedAt = Date.now();
  }
  const r = running;
  const body = p?.view;
  backend.sendKioskStatus({
    mode,
    gameId: r?.game.folder,
    gameTitle: r?.game.module.meta.title,
    gameSince: r?.since,
    staffPaused: r?.staffPaused,
    nameEntry: r?.nameEntryOpen,
    payment: p
      ? { paymentId: p.session.info.paymentId, sats: body?.sats ?? 0, label: body?.label ?? '', gameTitle: body?.gameTitle ?? '', since: payStartedAt }
      : undefined,
    camera: camera?.running ? { running: true, fps: camera.fps, personVisible: camera.personVisible } : undefined,
    idleMs: Date.now() - lastActivity,
    voice: assist.voiceState,
    gesture: assist.cameraState,
    heard: lastHeard,
    screen: { w: innerWidth, h: innerHeight },
    prize: currentPrize,
  });
}
setInterval(reportStatus, 2000);

function applySettings(s: Settings) {
  applyPrices(games, s);
  setVolumes({ sfx: s.volume?.sfx ?? 1, bgm: s.volume?.bgm ?? 1 });
}
let escTimer = 0;
let escBar: HTMLElement | null = null;
addEventListener('keydown', (e) => {
  if (e.code === 'F8' || e.code === 'F9' || e.code === 'F7') e.preventDefault();
  if (e.code === 'F7') return void installVoice();
  const pay = activePayment();

  if (e.code === 'F9' && pay) {
    void pay.backend.manualPay(pay.session.info.paymentId);
    toast('スタッフクレジット');
    return;
  }
  if (e.code === 'KeyP' && pay && pay.backend.canTestPay && !running?.nameEntryOpen) {
    void pay.backend.testPay(pay.session.info.paymentId, 0);
    return;
  }
  if (e.code === 'F8' && running && !pay) {
    setStaffPause(!running.staffPaused);
    return;
  }
  if (e.code === 'Escape') {
    if (pay) {
      if (!e.repeat) pay.session.cancel();
      return;
    }
    // Pointer Lock 中の最初の Esc はブラウザがロック解除に使いページに届かない。
    // そのまま押し続けたときのリピートでも長押しの判定を始める
    if (running && !running.nameEntryOpen && !escBar) {
      const start = Date.now();
      const fill = el('div', { className: 'esc-fill' });
      escBar = el('div', { className: 'esc-hold passthrough' }, el('span', {}, 'メニューに もどる…'), el('div', { className: 'esc-track' }, fill));
      stage.append(escBar);
      const step = () => {
        if (!escBar) return;
        const p = Math.min(1, (Date.now() - start) / ESC_HOLD_MS);
        fill.style.transform = `scaleX(${p})`;
        if (p >= 1) {
          escBar.remove();
          escBar = null;
          if (running) {
            running.aborted = true;
            void endGame();
          }
        } else escTimer = requestAnimationFrame(step);
      };
      escTimer = requestAnimationFrame(step);
    }
  }
});
addEventListener('keyup', (e) => {
  if (e.code === 'Escape') {
    cancelAnimationFrame(escTimer);
    escBar?.remove();
    escBar = null;
  }
});

// ---------------- 放置対策 ----------------
setInterval(() => {
  const now = Date.now();
  if (camera?.running && camera.personVisible) lastActivity = now; // カメラの前に人がいれば遊んでいる
  if (running) {
    const note = running.hud.find((h) => h.classList.contains('cam-note'));
    if (note && camera?.running) {
      const low = camera.fps > 0 && camera.fps < 20;
      note.classList.toggle('warn', low);
      note.textContent = low ? `📷 えいぞうは ほぞんしません（fps ${camera.fps}）` : '📷 えいぞうは ほぞんしません';
    }
  }
  if (activePayment()) return;
  if (mode === 'game' && running && !running.nameEntryOpen && !running.staffPaused && now - lastActivity > GAME_IDLE_MS) {
    void endGame();
  } else if (mode === 'menu' && now - lastActivity > MENU_IDLE_MS) {
    void showAttract();
  }
}, 1000);

// ---------------- 起動 ----------------
async function boot() {
  stage.append(corner);
  warmAudio();
  try {
    await backend.init();
  } catch (e) {
    console.error(e);
    toast('決済サーバーに つながりません（npm run dev:server）', 8000);
  }
  backend.on((e) => {
    if (e.type === 'stats') setStats(e.satsToday, e.playsToday);
    if (e.type === 'paid') coinPop();
    if (e.type === 'settings') {
      applySettings(e.settings);
      if (mode === 'menu' || mode === 'notice' || (mode === 'attract' && e.settings.notice)) showMenu();
    }
    if (e.type === 'command') onCommand(e.command);
    if (e.type === 'settings') void refreshPrizes();
  });
  // 景品の数が変わった（ほかの当たり・管理画面）。管理画面で「渡した／取り消し」したら当たり画面を閉じる
  prizes.on((e) => {
    prizeStatus = e.status;
    menuView?.refreshPrizes();
    if (prizeShowing && e.changed?.id === prizeShowing.id && e.changed.status !== 'pending') prizeShowing.close();
  });
  setInterval(() => mode === 'menu' && void refreshPrizes(), 60_000); // 1時間の切り替わり
  backend
    .stats()
    .then((s) => setStats(s.satsToday, s.playsToday))
    .catch(() => {});
  games = await loadGames();
  applySettings(backend.settings());
  showMenu();
}

void boot();
