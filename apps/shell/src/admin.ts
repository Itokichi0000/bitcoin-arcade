// 管理画面（スタッフ用）。ゲーム画面の様子と遠隔操作、運用の切り替え、ゲームごとの設定、支払い記録、ランキング、テスト請求書。
// ゲーム画面とは決済サーバー経由でつながる（server モード）。mock のときは同じブラウザの別タブとつながる。
//
// 画面の作り（参考：Twitch のストリームマネージャー＝「いまの画面」とワンクリック操作を中央に、
// Vercel の Geist＝落ち着いた濃い灰色と状態の色の点、Linear のコマンドメニュー＝⌘K で何でも実行）
// ・左のナビで 6 ページ（ライブ／ゲーム／支払い／ランキング／設定／ヘルプ）。数字キー 1〜6 でも移動
// ・ライブ：ゲーム画面のモニター＋よく使う操作、今日の数字、運用モード、人気ゲーム、最近の支払い
import QRCode from 'qrcode';
import { createBackend, startPayment, PaymentCanceled, type PaymentSession } from '@bg/pay-client';
import type { KioskCommand, KioskStatus, PaymentLogEntry, PriceOverride, PrizeAdminView, PrizeConfig, PrizeTier, PrizeWin, ScoreEntry, Settings, StickerConfig, Stats } from '@bg/types';
import { PRIZE_LIMITS, prizeConfigOf, stickerOf } from '@bg/types/prizes';
import { createPrizes } from './prizes';
import { el, formatSats } from '@bg/ui';
import { loadGames, type LoadedGame } from './games';
import { createCamera, type CameraController } from '@bg/camera';
import { createGestureDetector } from './gesture';
import { createVoice, GAME_ALIASES, parseAdmin, type AdminVoice, type VoiceState } from './voice';

const backend = createBackend(import.meta.env.VITE_PAY_MODE);
const prizes = createPrizes(backend);
let prizeView: PrizeAdminView | null = null;
const root = document.getElementById('admin')!;

let games: LoadedGame[] = [];
let settings: Settings = { freePlay: false, prices: {} };
let kiosk: KioskStatus | null = null;
let stats: Stats | null = null;
let adapter: { ok: boolean; text: string; detail: string } = { ok: true, text: '確認中', detail: '' };
let payments: PaymentLogEntry[] = [];

const KIOSK_STALE_MS = 6000; // これより古い報告は「つながっていない」

// ---------------------------------------------------------------- 小さな部品
type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

function button(label: Child, cls: string, onClick: () => unknown, title = '') {
  const b = h('button', `btn ${cls}`, label);
  b.type = 'button';
  if (title) b.title = title;
  b.onclick = async () => {
    b.disabled = true;
    try {
      await onClick();
    } catch (e) {
      toast(`失敗しました：${(e as Error).message}`, 'bad');
    } finally {
      b.disabled = false;
    }
  };
  return b;
}

// 大きな操作ボタン（アイコン・名前・短縮キー）
function action(icon: string, label: string, key: string, cls: string, onClick: () => unknown, title = '') {
  const b = button(h('span', 'qa-icon', icon), `qa ${cls}`, onClick, title);
  b.append(h('span', 'qa-label', label));
  if (key) b.append(h('kbd', '', key));
  return b;
}

function toggle(on: boolean, onChange: (v: boolean) => unknown, label?: string) {
  const input = el('input', { type: 'checkbox', checked: on });
  input.onchange = () => void onChange(input.checked);
  return h('label', 'switch', input, h('span', 'slider'), label ? h('span', 'switch-label', label) : null);
}

function card(title: string, body: Child[], opts: { extra?: Child; cls?: string; sub?: string } = {}) {
  return h(
    'section',
    `card ${opts.cls ?? ''}`,
    h('header', 'card-head', h('div', '', h('h2', '', title), opts.sub ? h('p', 'card-sub', opts.sub) : null), opts.extra),
    ...body,
  );
}

const dot = (tone: string) => h('span', `dot ${tone}`);

const toastBox = h('div', 'toasts');
function toast(text: string, kind: 'ok' | 'bad' | 'info' = 'ok') {
  const t = h('div', `toast ${kind}`, h('span', 'toast-icon', kind === 'ok' ? '✓' : kind === 'bad' ? '!' : 'i'), text);
  toastBox.append(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3000);
}

function timeAgo(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}秒`;
  return `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒`;
}
function clock(t: number, sec = true) {
  return new Date(t).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', ...(sec ? { second: '2-digit' } : {}) });
}
function titleOf(id: string) {
  if (id === '_admin') return 'テスト請求書';
  return games.find((g) => g.folder === id)?.module.meta.title ?? id;
}
function gameOf(id?: string) {
  return games.find((g) => g.folder === id);
}

async function save(next: Settings, msg?: string) {
  await backend.setSettings(next);
  settings = backend.settings();
  if (msg) toast(msg);
  renderSettingsDependent();
}

async function send(c: KioskCommand, msg: string) {
  const r = await backend.command(c);
  if (!r.delivered) toast('ゲーム画面が つながっていません（指示は届いていない可能性があります）', 'bad');
  else toast(msg);
  setTimeout(() => void refreshKiosk(), 400);
}

function kioskAlive() {
  return !!kiosk && Date.now() - kiosk.at < KIOSK_STALE_MS;
}

// ---------------------------------------------------------------- 操作（ボタン・短縮キー・声・身振り・⌘K の共通）
const act = {
  menu: () => send({ type: 'menu' }, 'メニューに戻しました'),
  pause: () => send({ type: 'pause' }, '一時停止しました'),
  resume: () => send({ type: 'resume' }, '再開しました'),
  togglePause: () => (kiosk?.staffPaused ? act.resume() : act.pause()),
  async credit(ask = true) {
    const pay = kioskAlive() ? kiosk?.payment : undefined;
    if (!pay) return toast('いま支払い画面は出ていません', 'info');
    if (ask && !confirm(`⚡${pay.sats} sats を「払った扱い」にします（現金で受け取った・支払いが届かないとき）。よろしいですか？`)) return;
    await backend.manualPay(pay.paymentId);
    toast('完了扱いにしました');
  },
  cancelPay: () => send({ type: 'cancel-payment' }, '支払いをキャンセルしました'),
  async reload(ask = true) {
    if (ask && !confirm('ゲーム画面を読み込み直します。遊んでいる途中なら終わります。よろしいですか？')) return;
    await send({ type: 'reload' }, '再読み込みしました');
  },
  free: (on: boolean) => save({ ...settings, freePlay: on }, on ? '無料モードを ON にしました' : '無料モードを OFF にしました'),
  notice: (on: boolean, text?: string) =>
    save({ ...settings, notice: on ? text || settings.notice || 'すこし まってね' : undefined }, on ? 'じゅんびちゅう を出しました' : 'じゅんびちゅう を消しました'),
  volume(delta: number) {
    const v = settings.volume ?? { sfx: 1, bgm: 1 };
    const c = (x: number) => Math.round(Math.min(1, Math.max(0, x + delta)) * 100) / 100;
    const next = { sfx: c(v.sfx), bgm: c(v.bgm) };
    return save({ ...settings, volume: next }, `音量 効果音 ${Math.round(next.sfx * 100)}%・BGM ${Math.round(next.bgm * 100)}%`);
  },
  start: (gameId: string) => send({ type: 'start', gameId }, `${titleOf(gameId)} を始めました`),
  async staffStart(gameId: string) {
    if (settings.notice) return toast('じゅんびちゅう を消してから始めてください', 'info');
    if (!confirm(`「${titleOf(gameId)}」を支払いなしで始めます（スタッフクレジットとして記録）。遊んでいるゲームがあれば終わります。よろしいですか？`)) return;
    await act.start(gameId);
  },
  hide(gameId: string, hide: boolean) {
    const set = new Set(settings.hiddenGames ?? []);
    if (hide) set.add(gameId);
    else set.delete(gameId);
    return save({ ...settings, hiddenGames: [...set] }, hide ? `${titleOf(gameId)} をメニューから隠しました` : `${titleOf(gameId)} をメニューに出しました`);
  },
  message: (text: string) => send({ type: 'message', text, ms: 6000 }, `お知らせ「${text}」を出しました`),
  prizeMode: (mode: PrizeConfig['mode']) =>
    savePrizes({ ...prizeConfigOf(settings), mode }, mode === 'off' ? '景品を止めました' : mode === 'on' ? '景品を「いま配る」にしました（時間帯の外でも出ます）' : '景品を再開しました（時間帯に従う）'),
  async prizeAct(w: PrizeWin, action: 'give' | 'cancel') {
    if (action === 'cancel' && !confirm(`${w.code} ${w.name} を取り消して在庫に戻します。よろしいですか？`)) return;
    await prizes.act(w.id, action);
    toast(action === 'give' ? `${w.code} ${w.name} を「渡した」にしました` : `${w.code} を取り消しました（在庫に戻しました）`);
    await refreshPrizes();
  },
};

async function savePrizes(next: PrizeConfig, msg?: string) {
  await save({ ...settings, prizes: next }, msg);
  await refreshPrizes();
}
async function saveSticker(next: StickerConfig, msg?: string) {
  await save({ ...settings, sticker: next }, msg);
  await refreshPrizes();
}

// 声の指示を実行する（確認ダイアログは出さない：話した＝決めた、とみなす。再読み込みだけは確認）
async function runVoice(v: AdminVoice) {
  switch (v.type) {
    case 'menu':
      return act.menu();
    case 'pause':
      return act.pause();
    case 'resume':
      return act.resume();
    case 'credit':
      return act.credit(false);
    case 'cancel-payment':
      return act.cancelPay();
    case 'reload':
      return act.reload(true);
    case 'free':
      return act.free(v.on);
    case 'notice':
      return act.notice(v.on);
    case 'volume':
      return act.volume(v.delta);
    case 'start':
      return act.start(v.gameId);
    case 'hide':
      return act.hide(v.gameId, v.hide);
    case 'message':
      return act.message(v.text);
  }
}

// 開発時だけ：話した言葉の代わりに文字列を渡して、声の操作を確かめる口
if (import.meta.env.DEV)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__adminSay = (text: string) => {
    const v = parseAdmin(
      text,
      games.map((g) => g.folder),
    );
    if (v) void runVoice(v);
    return v;
  };

// ---------------------------------------------------------------- 声（押して話す）
const voiceBtn = h('button', 'btn ghost icon-btn mic', '🎤');
voiceBtn.title = '声で操作（V キー）';
const voiceHeard = h('span', 'voice-heard', '');
let voiceTimer = 0;
const ADMIN_PHRASES = [
  'メニューに戻して',
  '一時停止',
  '再開',
  '完了',
  'キャンセル',
  '再読み込み',
  '無料モード',
  '準備中',
  'オン',
  'オフ',
  '音量',
  'お知らせ',
  'スタート',
  ...Object.values(GAME_ALIASES).flat(),
];
const adminVoice = createVoice({
  phrases: ADMIN_PHRASES,
  continuous: false,
  onState: renderVoiceBtn,
  onText(text, final) {
    voiceHeard.textContent = `「${text}」`;
    voiceHeard.className = `voice-heard show ${final ? 'final' : ''}`;
    clearTimeout(voiceTimer);
    voiceTimer = window.setTimeout(() => (voiceHeard.className = 'voice-heard'), 5000);
    if (!final) return;
    const v = parseAdmin(
      text,
      games.map((g) => g.folder),
    );
    if (!v) return toast(`「${text}」はわかりませんでした`, 'info');
    void runVoice(v);
  },
});
function renderVoiceBtn(s: VoiceState, detail?: string) {
  voiceBtn.classList.toggle('listening', s === 'listening');
  voiceBtn.textContent = s === 'listening' ? '🔴' : s === 'installing' ? '⏳' : '🎤';
  voiceBtn.title = detail ?? (s === 'listening' ? '聞いています…' : '声で操作（V キー）');
}
async function listen() {
  if (adminVoice.state === 'listening') return adminVoice.stop();
  let st = await adminVoice.check();
  if (st === 'needs-install') {
    toast('日本語の音声モデルを入れています（初回だけ）', 'info');
    await adminVoice.install();
    st = adminVoice.state;
  }
  if (st === 'unsupported' || st === 'error') return toast('このパソコンでは声の操作が使えません（Chrome の端末内音声認識が必要）', 'bad');
  await adminVoice.start();
}
voiceBtn.onclick = () => void listen();

// ---------------------------------------------------------------- 身振り（ノートPCのカメラ）
const gestureBtn = h('button', 'btn ghost icon-btn', '🖐');
gestureBtn.title = '身振りで操作 ON/OFF（G キー）';
const gesturePanel = h('div', 'gesture-panel');
const gestureCam = h('div', 'gesture-cam');
const gestureMeter = h('div', 'gesture-meter');
gesturePanel.append(
  gestureCam,
  h('div', 'gesture-text', h('div', 'gesture-rule', '✋ 片手を上げて 1.5秒：一時停止／再開'), h('div', 'gesture-rule', '🙌 両手を上げて 2秒：メニューに戻す'), gestureMeter),
);
gesturePanel.style.display = 'none';
let gCam: CameraController | null = null;
let gOff: (() => void) | null = null;
const gDetector = createGestureDetector({ holdMs: 1500, holdBothMs: 2000, cooldownMs: 2500 });
async function toggleGesture() {
  if (gCam) {
    gOff?.();
    gCam.stop();
    gCam = null;
    gesturePanel.style.display = 'none';
    gestureBtn.classList.remove('on');
    renderSettings();
    return;
  }
  gCam = createCamera();
  try {
    await gCam.start('pose');
  } catch (e) {
    gCam = null;
    return toast(`カメラが使えません：${(e as Error).message}`, 'bad');
  }
  gestureCam.replaceChildren(gCam.previewElement());
  gesturePanel.style.display = '';
  gestureBtn.classList.add('on');
  renderSettings();
  gOff = gCam.onFrame((f) => {
    const { events, view } = gDetector.update(f, performance.now());
    const p = Math.max(view.raise, view.raiseBoth);
    gestureMeter.style.setProperty('--p', String(p));
    gestureMeter.textContent = !view.person ? 'カメラに映ってください' : view.raiseBoth > 0 ? '🙌 メニューに戻す…' : view.raise > 0 ? '✋ 一時停止／再開…' : '待機中';
    for (const e of events) {
      if (e.type === 'raise') void act.togglePause();
      if (e.type === 'raise-both') void act.menu();
    }
  });
}
gestureBtn.onclick = () => void toggleGesture();

// ---------------------------------------------------------------- ページ（左のナビ）
type Page = 'live' | 'games' | 'payments' | 'ranking' | 'prizes' | 'settings' | 'help';
const PAGES: { id: Page; icon: string; label: string; sub: string }[] = [
  { id: 'live', icon: '📡', label: 'ライブ', sub: 'ゲーム画面の様子と、すぐ使う操作' },
  { id: 'games', icon: '🎮', label: 'ゲーム', sub: '料金・メニューへの表示・スタッフで開始' },
  { id: 'payments', icon: '🧾', label: '支払い', sub: '今日の支払いの記録' },
  { id: 'ranking', icon: '🏆', label: 'ランキング', sub: '今日のスコア。不適切な名前の削除・リセット' },
  { id: 'prizes', icon: '🎁', label: '景品', sub: '高スコアの人に先着で渡すグッズ（1時間ごとの数）とステッカー交換の記録' },
  { id: 'settings', icon: '⚙️', label: '設定', sub: '来場者の操作方法・音量・決済のテスト' },
  { id: 'help', icon: '📘', label: 'ヘルプ', sub: '短縮キー・声の例・こまったとき' },
];
let page: Page = (PAGES.find((p) => `#${p.id}` === location.hash)?.id ?? 'live') as Page;
const views = new Map<Page, HTMLElement>();
const navBtns = new Map<Page, HTMLElement>();
const pageTitle = h('h1', 'page-title');
const pageSub = h('p', 'page-sub');
function go(p: Page) {
  page = p;
  history.replaceState(null, '', `#${p}`);
  for (const [id, v] of views) v.hidden = id !== p;
  for (const [id, b] of navBtns) b.classList.toggle('active', id === p);
  const info = PAGES.find((x) => x.id === p)!;
  pageTitle.textContent = info.label;
  pageSub.textContent = info.sub;
  if (p === 'ranking') void refreshRanking();
  if (p === 'payments') renderPayments();
  if (p === 'prizes') {
    void refreshPrizes();
    void refreshDist();
  }
  window.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------- 短縮キー
const SHORTCUTS: [string, string, () => unknown][] = [
  ['M', 'メニューに戻す', () => act.menu()],
  ['Space', '一時停止／再開', () => act.togglePause()],
  ['C', '支払いを完了扱い', () => act.credit(true)],
  ['X', '支払いをキャンセル', () => act.cancelPay()],
  ['R', '画面を再読み込み', () => act.reload(true)],
  ['V', '声で操作', () => listen()],
  ['G', '身振りで操作 ON/OFF', () => toggleGesture()],
];
addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement;
  // ⌘K / Ctrl+K はどこからでも
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    return palette.open();
  }
  if (palette.isOpen()) return;
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
  if (e.key === '/') {
    e.preventDefault();
    return palette.open();
  }
  const n = Number(e.key);
  if (n >= 1 && n <= PAGES.length) return go(PAGES[n - 1].id);
  const key = e.code === 'Space' ? 'Space' : e.key.toUpperCase();
  const s = SHORTCUTS.find(([k]) => k === key);
  if (!s) return;
  e.preventDefault();
  void Promise.resolve(s[2]()).catch((err) => toast(`失敗しました：${(err as Error).message}`, 'bad'));
});

// ---------------------------------------------------------------- コマンドメニュー（⌘K）
interface Cmd {
  group: string;
  icon: string;
  label: string;
  keywords?: string;
  kbd?: string;
  tone?: string;
  run: () => unknown;
}
function commands(): Cmd[] {
  const list: Cmd[] = [];
  const alive = kioskAlive();
  const pay = alive ? kiosk?.payment : undefined;
  list.push({ group: 'ゲーム画面', icon: '🏠', label: 'メニューに戻す', kbd: 'M', keywords: 'menu もどす', tone: 'danger', run: act.menu });
  list.push({ group: 'ゲーム画面', icon: kiosk?.staffPaused ? '▶️' : '⏸️', label: kiosk?.staffPaused ? '再開する' : '一時停止する', kbd: 'Space', keywords: 'pause resume とめる', run: act.togglePause });
  if (pay) {
    list.push({ group: 'ゲーム画面', icon: '✅', label: `支払いを完了扱い（⚡${pay.sats}）`, kbd: 'C', keywords: 'credit かんりょう', run: () => act.credit(true) });
    list.push({ group: 'ゲーム画面', icon: '✖', label: '支払いをキャンセル', kbd: 'X', keywords: 'cancel', run: act.cancelPay });
  }
  list.push({ group: 'ゲーム画面', icon: '🔄', label: '画面を再読み込み', kbd: 'R', keywords: 'reload リロード', run: () => act.reload(true) });
  list.push({ group: '運用', icon: '🆓', label: settings.freePlay ? '無料モードを OFF にする' : '無料モードを ON にする', keywords: 'free むりょう', run: () => act.free(!settings.freePlay) });
  list.push({ group: '運用', icon: '🚧', label: settings.notice ? 'じゅんびちゅう を消す' : 'じゅんびちゅう を出す', keywords: 'notice じゅんびちゅう 準備中', run: () => act.notice(!settings.notice) });
  list.push({ group: '運用', icon: '🔊', label: '音量を上げる（+10%）', keywords: 'volume おんりょう', run: () => act.volume(0.1) });
  list.push({ group: '運用', icon: '🔉', label: '音量を下げる（−10%）', keywords: 'volume おんりょう', run: () => act.volume(-0.1) });
  list.push({ group: '運用', icon: '🎤', label: '声で操作', kbd: 'V', keywords: 'voice こえ', run: listen });
  list.push({ group: '運用', icon: '🖐', label: gCam ? '身振りの操作を止める' : '身振りで操作', kbd: 'G', keywords: 'gesture みぶり', run: toggleGesture });
  const pm = prizeConfigOf(settings).mode;
  list.push({ group: '景品', icon: pm === 'off' ? '▶️' : '⏹', label: pm === 'off' ? '景品を再開する（時間帯に従う）' : '景品を止める', keywords: 'prize けいひん 景品 とめる 再開', run: () => act.prizeMode(pm === 'off' ? 'auto' : 'off') });
  for (const w of prizeView?.wins.filter((x) => x.status === 'pending') ?? [])
    list.push({ group: '景品', icon: '🎁', label: `${w.code} ${w.name} を渡した`, keywords: `prize けいひん 渡した ${w.code}`, run: () => act.prizeAct(w, 'give') });
  const hidden = new Set(settings.hiddenGames ?? []);
  for (const g of games) {
    const t = g.module.meta.title;
    const kw = `${g.folder} ${(GAME_ALIASES[g.folder] ?? []).join(' ')}`;
    list.push({ group: 'ゲーム', icon: '▶', label: `${t} をスタッフで開始`, keywords: kw, run: () => act.staffStart(g.folder) });
    list.push({ group: 'ゲーム', icon: hidden.has(g.folder) ? '👁' : '🙈', label: hidden.has(g.folder) ? `${t} をメニューに出す` : `${t} をメニューから隠す`, keywords: kw, run: () => act.hide(g.folder, !hidden.has(g.folder)) });
  }
  PAGES.forEach((p, i) => list.push({ group: 'ページ', icon: p.icon, label: `${p.label} を開く`, kbd: String(i + 1), keywords: `${p.sub} ${p.id === 'prizes' ? 'けいひん prize ページ' : ''}`, run: () => go(p.id) }));
  return list;
}
// カタカナ・ひらがなの違いを無視して探す
const fold = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).toLowerCase();

const palette = (() => {
  const input = el('input', { type: 'text', placeholder: '操作やゲームの名前で探す…（例：むりょう、サトシ、メニュー）', className: 'pal-input' });
  const listEl = h('div', 'pal-list');
  const box = h('div', 'pal', h('div', 'pal-search', h('span', 'pal-glass', '⌕'), input, h('kbd', '', 'Esc')), listEl, h('div', 'pal-foot', h('span', '', h('kbd', '', '↑'), h('kbd', '', '↓'), ' えらぶ'), h('span', '', h('kbd', '', 'Enter'), ' 実行')));
  const overlay = h('div', 'pal-overlay', box);
  overlay.hidden = true;
  let items: Cmd[] = [];
  let sel = 0;
  function render() {
    const q = fold(input.value.trim());
    items = commands().filter((c) => !q || q.split(/\s+/).every((w) => fold(`${c.label} ${c.group} ${c.keywords ?? ''}`).includes(w)));
    sel = Math.min(sel, Math.max(0, items.length - 1));
    listEl.replaceChildren();
    let group = '';
    items.forEach((c, i) => {
      if (c.group !== group) {
        group = c.group;
        listEl.append(h('div', 'pal-group', group));
      }
      const row = h('div', `pal-item ${i === sel ? 'sel' : ''} ${c.tone ?? ''}`, h('span', 'pal-icon', c.icon), h('span', 'pal-label', c.label), c.kbd ? h('kbd', '', c.kbd) : null);
      row.onmouseenter = () => {
        sel = i;
        listEl.querySelectorAll('.pal-item').forEach((n, j) => n.classList.toggle('sel', j === sel));
      };
      row.onclick = () => run(i);
      listEl.append(row);
    });
    if (!items.length) listEl.append(h('div', 'pal-empty', '見つかりません'));
    listEl.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }
  function run(i: number) {
    const c = items[i];
    if (!c) return;
    close();
    void Promise.resolve(c.run()).catch((e) => toast(`失敗しました：${(e as Error).message}`, 'bad'));
  }
  function open() {
    overlay.hidden = false;
    input.value = '';
    sel = 0;
    render();
    input.focus();
  }
  function close() {
    overlay.hidden = true;
  }
  input.oninput = () => {
    sel = 0;
    render();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') {
      sel = Math.min(items.length - 1, sel + 1);
      render();
    } else if (e.key === 'ArrowUp') {
      sel = Math.max(0, sel - 1);
      render();
    } else if (e.key === 'Enter' && !e.isComposing) run(sel);
    else return;
    e.preventDefault();
  };
  overlay.onclick = (e) => {
    if (e.target === overlay) close();
  };
  return { overlay, open, close, isOpen: () => !overlay.hidden };
})();

// ---------------------------------------------------------------- 上のバー・状態
const statusKiosk = h('div', 'status');
const statusPay = h('div', 'status');
const statusMode = h('div', 'status');
const clockEl = h('div', 'side-clock');
const banner = h('div', 'banner-area');
function renderTop() {
  const k = kioskAlive();
  statusKiosk.replaceChildren(dot(k ? 'good' : 'bad'), h('span', '', k ? 'ゲーム画面 接続中' : 'ゲーム画面 未接続'));
  statusKiosk.title = k ? '' : 'ゲーム画面（キオスク）が開いていないか、固まっています';
  statusPay.replaceChildren(dot(adapter.ok ? 'good' : 'bad'), h('span', '', adapter.text));
  statusPay.title = adapter.detail;
  const mode = settings.notice ? ['warn', 'じゅんびちゅう'] : settings.freePlay ? ['info', '無料モード'] : ['good', '有料（通常）'];
  statusMode.replaceChildren(dot(mode[0]), h('span', '', mode[1]));

  // 来場者が遊べない・気づくべき状態
  const items: HTMLElement[] = [];
  if (settings.notice)
    items.push(h('div', 'banner warn', h('span', 'banner-icon', '🚧'), h('div', 'banner-text', h('b', '', 'じゅんびちゅう を表示中'), h('span', '', `来場者は新しいゲームを始められません（「${settings.notice}」）`)), button('消す', 'small solid-warn', () => act.notice(false))));
  const pending = prizeView?.wins.filter((w) => w.status === 'pending') ?? [];
  if (pending.length)
    items.push(
      h(
        'div',
        'banner warn',
        h('span', 'banner-icon', '🎁'),
        h('div', 'banner-text', h('b', '', `景品の受け取り待ち ${pending.length}件`), h('span', '', pending.slice(0, 3).map((w) => `${w.code} ${w.icon}${w.name}`).join('・') + (pending.length > 3 ? ' ほか' : '') + '　渡したら「渡した」を押す（ゲーム画面の当たり表示中なら F9）')),
        pending.length === 1 ? button('渡した', 'small solid-warn', () => act.prizeAct(pending[0], 'give')) : null,
        button('景品ページ', 'small ghost', () => go('prizes')),
      ),
    );
  const configuredPrizes = prizeConfigOf(settings);
  if (configuredPrizes.tiers.length && configuredPrizes.mode === 'off')
    items.push(h('div', 'banner info', h('span', 'banner-icon', '⏹'), h('div', 'banner-text', h('b', '', '景品を止めています'), h('span', '', '高スコアでも当たりは出ません')), button('再開', 'small solid-info', () => act.prizeMode('auto'))));
  if (kiosk && !k)
    items.push(h('div', 'banner bad', h('span', 'banner-icon', '🔌'), h('div', 'banner-text', h('b', '', 'ゲーム画面との通信が切れています'), h('span', '', `最後の連絡：${timeAgo(Date.now() - kiosk.at)}前。Chrome が閉じたか固まっています`)), button('再読み込み', 'small ghost', () => act.reload(true))));
  if (!adapter.ok)
    items.push(h('div', 'banner bad', h('span', 'banner-icon', '⚠️'), h('div', 'banner-text', h('b', '', '決済にエラーがあります'), h('span', '', `${adapter.detail || adapter.text}。遊んでもらうなら無料モードに`)), !settings.freePlay ? button('無料モードにする', 'small ghost', () => act.free(true)) : null));
  banner.replaceChildren(...items);
}
setInterval(() => (clockEl.textContent = clock(Date.now())), 1000);

// ---------------------------------------------------------------- ライブ：モニター
const monitor = h('div', 'monitor');
const quick = h('div', 'quick');
const facts = h('div', 'mon-facts');
let lastMonitorKey = '';
function renderLive() {
  const k = kiosk;
  const alive = kioskAlive();
  let icon = '⏳';
  let headline = 'ゲーム画面の状態を待っています';
  let sub = 'ゲーム画面（キオスク）が開いていないか、決済サーバーにつながっていません。';
  let tone = 'idle';
  let chip = '待機';
  let bg = '';
  if (k && alive) {
    const p = k.payment;
    const g = gameOf(k.gameId);
    if (g) bg = g.module.meta.screenshot || g.module.meta.thumbnail || '';
    if (p) {
      icon = '💳';
      tone = 'pay';
      chip = '支払い待ち';
      headline = `⚡${formatSats(p.sats)} sats`;
      sub = `${p.gameTitle}・${p.label}　QRを出して ${timeAgo(Date.now() - p.since)}`;
    } else if (k.mode === 'game') {
      icon = k.staffPaused ? '⏸️' : k.nameEntry ? '✍️' : '🎮';
      tone = k.staffPaused ? 'paused' : 'play';
      chip = k.staffPaused ? '一時停止中' : k.nameEntry ? '名前入力中' : 'プレイ中';
      headline = k.gameTitle ?? k.gameId ?? '';
      sub = `始まって ${timeAgo(Date.now() - (k.gameSince ?? Date.now()))}・最後の操作から ${timeAgo(k.idleMs ?? 0)}`;
    } else {
      const label: Record<string, [string, string, string]> = {
        menu: ['📋', 'メニュー', 'ゲームを選んでいる'],
        attract: ['🌙', 'デモ画面', '放置中（人が来ると戻る）'],
        starting: ['💳', '準備中', '支払いの準備中'],
        ranking: ['🏆', 'ランキング', 'ランキング表示'],
        notice: ['🚧', 'じゅんびちゅう', 'じゅんびちゅう 画面'],
        boot: ['⏳', '起動中', '起動中'],
        prize: ['🎁', '景品の当たり', '景品の当たりを表示中'],
      };
      const l = label[k.mode] ?? ['❔', k.mode, k.mode];
      [icon, chip, headline] = l;
      sub = `最後の操作から ${timeAgo(k.idleMs ?? 0)}`;
      tone = k.mode === 'notice' ? 'paused' : 'idle';
      if (k.mode === 'prize' && k.prize) {
        headline = `${k.prize.icon} ${k.prize.name} ${k.prize.code}`;
        sub = '来場者に景品を渡したら F9（ゲーム画面）か「渡した」';
        tone = 'pay';
      }
    }
  } else if (k) {
    icon = '🔌';
    tone = 'bad';
    chip = '通信なし';
    headline = 'ゲーム画面との通信が切れています';
    sub = `最後の連絡：${timeAgo(Date.now() - k.at)}前。Chrome が閉じたか、固まっている可能性があります。`;
  }

  facts.replaceChildren();
  if (alive && k?.camera) {
    const low = k.camera.fps > 0 && k.camera.fps < 20;
    facts.append(h('span', `fact ${low ? 'bad' : ''}`, `📷 ${k.camera.fps}fps`), h('span', 'fact', k.camera.personVisible ? '🙋 人がいる' : '🚶 人がいない'));
  }
  if (alive && k?.screen) facts.append(h('span', 'fact', `🖥️ ${k.screen.w}×${k.screen.h}`));
  const pend = prizeView?.status.pending ?? 0;
  facts.append(h('span', `fact ${pend ? 'warn' : ''}`, `🎁 景品：保留 ${pend}件`));
  if (alive && k?.heard && Date.now() - k.heard.at < 8000) facts.append(h('span', 'fact heard', `🎤「${k.heard.text}」`));

  monitor.className = `monitor ${tone}`;
  monitor.style.setProperty('--shot', bg ? `url("${bg}")` : 'none');
  monitor.replaceChildren(
    h('div', 'mon-top', h('span', `live-chip ${tone}`, tone === 'play' ? h('span', 'rec') : null, chip), facts),
    h('div', 'mon-center', h('div', 'mon-icon', icon), h('div', 'mon-head', headline), h('div', 'mon-sub', sub)),
  );

  // 操作ボタンは状態が変わったときだけ作り直す（押している最中に消えないように）
  const inGame = alive && k?.mode === 'game';
  const pay = alive ? k?.payment : undefined;
  const key = `${alive}|${inGame}|${!!pay}|${k?.staffPaused}`;
  if (key === lastMonitorKey) return;
  lastMonitorKey = key;
  quick.replaceChildren(
    action('🏠', 'メニューに戻す', 'M', 'danger', () => act.menu(), '遊んでいるゲーム・支払い・名前入力を打ち切ってメニューへ'),
    inGame && k?.staffPaused ? action('▶️', '再開', 'Space', 'primary', () => act.resume()) : action('⏸️', '一時停止', 'Space', inGame && !pay ? '' : 'dim', () => act.pause(), '画面に「ちょっと まってね」を出して止める'),
    action('✅', '支払いを完了扱い', 'C', pay ? 'good' : 'dim', () => act.credit(true), '現金で受け取った・支払いが届かないとき'),
    action('✖', '支払いをキャンセル', 'X', pay ? '' : 'dim', () => act.cancelPay()),
    action('🔄', '画面を再読み込み', 'R', '', () => act.reload(true), '画面が固まったとき'),
    action('🔎', 'ほかの操作', '⌘K', '', () => palette.open(), '操作・ゲーム名で探して実行'),
  );
}

// お知らせ（入力欄は描き直さない）
const msgInput = el('input', { type: 'text', placeholder: '例：まもなく 交代です', maxLength: 80, className: 'grow' });
const msgPresets = ['まもなく 交代です', 'つぎの かた どうぞ！', 'すこし まってね'];
function messageBox() {
  const sendMsg = async (text: string) => {
    if (!text) return toast('お知らせの文を入れてください', 'bad');
    await act.message(text);
    msgInput.value = '';
  };
  msgInput.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) void sendMsg(msgInput.value.trim());
  };
  return h(
    'div',
    'msg',
    h('div', 'row', msgInput, button('📣 画面に出す', 'primary', () => sendMsg(msgInput.value.trim()))),
    h('div', 'presets', ...msgPresets.map((t) => button(t, 'chip-btn', () => sendMsg(t)))),
  );
}

// ---------------------------------------------------------------- 今日の数字
function kpi(label: string, icon: string) {
  const value = h('div', 'kpi-value', '—');
  const sub = h('div', 'kpi-sub');
  return { box: h('div', 'kpi', h('div', 'kpi-label', h('span', 'kpi-icon', icon), label), value, sub), value, sub };
}
const kSats = kpi('今日の売上', '⚡');
const kPlays = kpi('今日のプレイ', '🎮');
const kAvg = kpi('1プレイあたり', '📈');
const kWallet = kpi('ウォレット残高', '👛');
kSats.sub.textContent = '実際の支払いだけ（無料・完了扱いは除く）';
kPlays.sub.textContent = '無料・スタッフ開始も含む';
kAvg.sub.textContent = '売上 ÷ プレイ';
const unit = (v: number, u: string) => [document.createTextNode(formatSats(v)), h('small', '', ` ${u}`)];
async function refreshStats() {
  try {
    stats = await backend.stats();
    kSats.value.replaceChildren(...unit(stats.satsToday, 'sats'));
    kPlays.value.replaceChildren(...unit(stats.playsToday, '回'));
    kAvg.value.replaceChildren(...unit(stats.playsToday ? Math.round(stats.satsToday / stats.playsToday) : 0, 'sats'));
    renderPopular();
    renderGameStats();
  } catch {
    kSats.value.textContent = '—';
  }
}
async function refreshWallet() {
  try {
    const w = await backend.walletStatus();
    if (w.ok) {
      kWallet.value.replaceChildren(...unit(w.sats ?? 0, 'sats'));
      kWallet.sub.textContent = w.detail ?? '設定済みの決済アダプター';
    } else {
      kWallet.value.textContent = '—';
      kWallet.sub.textContent = w.detail ?? '';
    }
  } catch {
    kWallet.value.textContent = '—';
  }
}
async function refreshAdapter() {
  try {
    const a = await backend.adapterStatus();
    adapter = { ok: a.ok, text: `決済 ${a.ok ? 'OK' : 'エラー'}（${a.adapter}）`, detail: a.detail ?? '' };
  } catch (e) {
    adapter = { ok: false, text: '決済サーバーに接続できません', detail: (e as Error).message };
  }
  renderTop();
}

// 人気ゲーム（今日のプレイ回数の棒）
const popularBox = h('div', 'popular');
function renderPopular() {
  const rows = games
    .map((g) => ({ g, s: stats?.byGame[g.folder] ?? { plays: 0, sats: 0 } }))
    .sort((a, b) => b.s.plays - a.s.plays || b.s.sats - a.s.sats)
    .slice(0, 6);
  const max = Math.max(1, ...rows.map((r) => r.s.plays));
  popularBox.replaceChildren(
    ...rows.map(({ g, s }) =>
      h(
        'div',
        'pop-row',
        el('img', { src: g.module.meta.thumbnail || g.module.meta.screenshot, alt: '', className: 'pop-thumb' }),
        h('div', 'pop-main', h('div', 'pop-title', g.module.meta.title), h('div', 'pop-bar', Object.assign(h('span', ''), { style: `width:${(s.plays / max) * 100}%` }))),
        h('div', 'pop-num', h('b', '', `${s.plays}`), h('small', '', '回'), h('div', 'pop-sats', `⚡${formatSats(s.sats)}`)),
      ),
    ),
  );
}

// ---------------------------------------------------------------- 運用モード（ライブ・設定の両方に出す）
function modeBox() {
  const noticeInput = el('input', {
    type: 'text',
    className: 'grow',
    maxLength: 120,
    value: settings.notice ?? '',
    placeholder: '画面に出す文（例：すこし まってね）',
  });
  noticeInput.onchange = () => {
    if (settings.notice) void save({ ...settings, notice: noticeInput.value.trim() || 'すこし まってね' }, 'じゅんびちゅう の文を変えました');
  };
  const noticeOn = !!settings.notice;
  return h(
    'div',
    'modes',
    h(
      'div',
      `mode ${settings.freePlay ? 'on info' : ''}`,
      h('div', 'mode-text', h('div', 'mode-title', '🆓 無料モード'), h('div', 'mode-desc', 'すべての支払いが即完了。回線や決済が落ちたとき・無料の時間に')),
      toggle(settings.freePlay, (v) => act.free(v)),
    ),
    h(
      'div',
      `mode ${noticeOn ? 'on warn' : ''}`,
      h('div', 'mode-text', h('div', 'mode-title', '🚧 じゅんびちゅう'), h('div', 'mode-desc', 'メニューの代わりに表示し、新しいゲームを始めさせない（遊んでいる途中はそのまま）'), h('div', 'row', noticeInput)),
      toggle(noticeOn, (v) => act.notice(v, noticeInput.value.trim())),
    ),
  );
}

// ---------------------------------------------------------------- ゲーム
const gamesBox = h('div', 'games');
const statCells = new Map<string, HTMLElement>();
let gameQuery = '';
let gameFilter: 'all' | 'shown' | 'hidden' | 'camera' = 'all';
function numInput(value: number | undefined, base: number | undefined, onChange: (v: number | undefined) => void) {
  const i = el('input', {
    type: 'number',
    min: '0',
    step: '1',
    className: 'num',
    value: value === undefined ? '' : String(value),
    placeholder: base === undefined ? '—' : String(base),
  });
  i.onchange = () => {
    const t = i.value.trim();
    onChange(t === '' ? undefined : Math.max(0, Math.floor(Number(t))));
  };
  return i;
}
const gameSearch = el('input', { type: 'search', placeholder: 'ゲームを探す', className: 'search' });
gameSearch.oninput = () => {
  gameQuery = gameSearch.value;
  renderGames();
};
const gameSeg = segmented(
  [
    ['all', 'すべて'],
    ['shown', '表示中'],
    ['hidden', '非表示'],
    ['camera', 'カメラ'],
  ],
  () => gameFilter,
  (v) => {
    gameFilter = v as typeof gameFilter;
    renderGames();
  },
);
function segmented(opts: [string, string][], get: () => string, set: (v: string) => void) {
  const box = h('div', 'seg');
  const render = () =>
    box.replaceChildren(
      ...opts.map(([v, label]) => {
        const b = h('button', get() === v ? 'on' : '', label);
        b.type = 'button';
        b.onclick = () => {
          set(v);
          render();
        };
        return b;
      }),
    );
  render();
  return box;
}
function renderGames() {
  statCells.clear();
  const hidden = new Set(settings.hiddenGames ?? []);
  const q = fold(gameQuery.trim());
  const list = games.filter((g) => {
    const m = g.module.meta;
    if (q && !fold(`${m.title} ${g.folder} ${(GAME_ALIASES[g.folder] ?? []).join(' ')}`).includes(q)) return false;
    if (gameFilter === 'shown') return !hidden.has(g.folder);
    if (gameFilter === 'hidden') return hidden.has(g.folder);
    if (gameFilter === 'camera') return m.controls.startsWith('camera');
    return true;
  });
  const rows = list.map((g) => {
    const m = g.module.meta;
    const base = g.basePricing;
    const o: PriceOverride = structuredClone(settings.prices[g.folder] ?? {});
    const commit = () => save({ ...settings, prices: { ...settings.prices, [g.folder]: o } }, `${m.title} の料金を変えました`);
    const stat = h('div', 'g-stat');
    statCells.set(g.folder, stat);
    const items = (base.items ?? []).map((it) =>
      h(
        'label',
        'price',
        h('span', '', it.label),
        numInput(o.items?.[it.id], it.sats, (v) => {
          o.items ??= {};
          if (v === undefined) delete o.items[it.id];
          else o.items[it.id] = v;
          void commit();
        }),
      ),
    );
    const shown = !hidden.has(g.folder);
    const playing = kioskAlive() && kiosk?.mode === 'game' && kiosk.gameId === g.folder;
    const camera = m.controls.startsWith('camera');
    return h(
      'div',
      `g-row ${shown ? '' : 'hidden-game'}`,
      h('div', 'g-thumb-wrap', el('img', { src: m.screenshot || m.thumbnail, alt: '', className: 'g-thumb' }), playing ? h('span', 'g-playing', h('span', 'rec'), 'プレイ中') : null),
      h(
        'div',
        'g-main',
        h('div', 'g-title', m.title),
        h('div', 'g-tags', h('span', `tag ${camera ? 'cam' : ''}`, camera ? '📷 カメラ' : '⌨️ ボタン/マウス'), shown ? h('span', 'tag good', 'メニューに表示') : h('span', 'tag muted', '非表示'), h('span', 'tag mono', g.folder)),
        stat,
      ),
      h(
        'div',
        'g-prices',
        h(
          'label',
          'price',
          h('span', '', '1プレイ'),
          numInput(o.play, base.play, (v) => {
            o.play = v;
            void commit();
          }),
        ),
        base.continue !== undefined
          ? h(
              'label',
              'price',
              h('span', '', 'つづき'),
              numInput(o.continue, base.continue, (v) => {
                o.continue = v;
                void commit();
              }),
            )
          : null,
        items.length ? h('details', 'g-items', h('summary', '', `アイテム ${items.length}`), h('div', 'g-items-list', ...items)) : null,
      ),
      h('div', 'g-actions', toggle(shown, (v) => act.hide(g.folder, !v), 'メニューに出す'), button('▶ スタッフで開始', 'ghost small', () => act.staffStart(g.folder), '子どもに1回あそばせる・おわびの1回など')),
    );
  });
  gamesBox.replaceChildren(...(rows.length ? rows : [h('p', 'empty', '該当するゲームはありません')]));
  renderGameStats();
}
function renderGameStats() {
  for (const [id, cell] of statCells) {
    const s = stats?.byGame[id];
    cell.replaceChildren(h('span', '', '今日 '), h('b', '', `${formatSats(s?.plays ?? 0)}回`), h('span', '', '・'), h('b', '', `⚡${formatSats(s?.sats ?? 0)}`));
  }
}

// ---------------------------------------------------------------- 支払い
const payBox = h('div', 'paylog');
const payMini = h('div', 'paymini');
const paySummary = h('div', 'pay-summary');
const STATUS_LABEL: Record<string, [string, string]> = {
  paid: ['支払い済み', 'good'],
  pending: ['待ち', 'info'],
  expired: ['期限切れ', 'muted'],
  canceled: ['キャンセル', 'muted'],
};
const METHOD_LABEL: Record<string, string> = { lightning: '⚡ ライトニング', manual: '🧑‍💼 スタッフ', free: '🆓 無料' };
const REASON_LABEL: Record<string, string> = { play: '1プレイ', continue: 'つづき', item: 'アイテム' };
let payFilter: 'all' | 'paid' | 'lightning' = 'paid';
async function refreshPayments() {
  try {
    payments = await backend.recentPayments(200);
  } catch (e) {
    payBox.textContent = `取得できません：${(e as Error).message}`;
    return;
  }
  renderPayments();
}
const what = (p: PaymentLogEntry) => `${REASON_LABEL[p.reason] ?? p.reason}${p.itemId && p.itemId !== 'test' ? `（${p.itemId}）` : ''}${p.spectator ? '・観客' : ''}`;
function renderPayments() {
  // ライブの「最近の支払い」：払われたものだけ 6 件
  const paid = payments.filter((p) => p.status === 'paid');
  payMini.replaceChildren(
    ...(paid.length
      ? paid.slice(0, 6).map((p) => h('div', 'pm-row', h('span', 'pm-time mono', clock(p.at, false)), h('div', 'pm-main', h('div', 'pm-title', titleOf(p.gameId)), h('div', 'pm-sub', `${what(p)}・${p.method ? METHOD_LABEL[p.method] ?? p.method : ''}`)), p.method === 'lightning' ? h('span', 'pm-sats mono', `+${formatSats(p.sats)}`) : h('span', 'pm-sats mono free', p.method === 'free' ? '無料' : '完了扱い')))
      : [h('p', 'empty', 'まだ支払いはありません')]),
  );
  if (page !== 'payments') return;
  const ln = paid.filter((p) => p.method === 'lightning');
  paySummary.replaceChildren(
    h('div', 'ps', h('span', '', '支払い済み'), h('b', '', `${paid.length}件`)),
    h('div', 'ps', h('span', '', 'ライトニング'), h('b', '', `⚡${formatSats(ln.reduce((s, p) => s + p.sats, 0))}`)),
    h('div', 'ps', h('span', '', '待ち'), h('b', '', `${payments.filter((p) => p.status === 'pending').length}件`)),
    h('div', 'ps', h('span', '', 'あとから着金'), h('b', '', `${payments.filter((p) => p.late).length}件`)),
  );
  let list = payments;
  if (payFilter === 'paid') list = paid;
  if (payFilter === 'lightning') list = ln;
  list = list.slice(0, 80);
  const table = h('table', 'tbl');
  table.append(h('thead', '', h('tr', '', h('th', '', '時刻'), h('th', '', 'ゲーム'), h('th', '', '内容'), h('th', 'r', 'sats'), h('th', '', '状態'), h('th', '', '方法'))));
  const body = h('tbody', '');
  for (const p of list) {
    const [sl, sc] = STATUS_LABEL[p.status] ?? [p.status, 'muted'];
    body.append(
      h(
        'tr',
        p.late ? 'late' : '',
        h('td', 'mono', clock(p.at)),
        h('td', '', titleOf(p.gameId)),
        h('td', 'muted', what(p)),
        h('td', 'r mono', formatSats(p.sats)),
        h('td', '', h('span', `chip ${sc}`, sl), p.late ? h('span', 'chip warn', 'あとから着金') : null),
        h('td', 'muted', p.method ? METHOD_LABEL[p.method] ?? p.method : ''),
      ),
    );
  }
  table.append(body);
  payBox.replaceChildren(list.length ? table : h('p', 'empty', 'まだ記録がありません'));
}
const paySeg = segmented(
  [
    ['paid', '支払い済み'],
    ['lightning', 'ライトニング'],
    ['all', 'すべて（期限切れも）'],
  ],
  () => payFilter,
  (v) => {
    payFilter = v as typeof payFilter;
    renderPayments();
  },
);

// ---------------------------------------------------------------- ランキング
const rankList = h('div', 'rank-games');
const rankBox = h('div', 'rank');
let rankGame = '';
async function refreshRanking() {
  if (!rankGame && games[0]) rankGame = games[0].folder;
  rankList.replaceChildren(
    ...games.map((g) => {
      const b = h('button', `rank-game ${g.folder === rankGame ? 'on' : ''}`, el('img', { src: g.module.meta.thumbnail || g.module.meta.screenshot, alt: '' }), h('span', '', g.module.meta.title));
      b.type = 'button';
      b.onclick = () => {
        rankGame = g.folder;
        void refreshRanking();
      };
      return b;
    }),
  );
  const list: ScoreEntry[] = rankGame ? await backend.scoresToday(rankGame).catch(() => []) : [];
  const table = h('table', 'tbl');
  table.append(h('thead', '', h('tr', '', h('th', 'r', '順位'), h('th', '', '名前'), h('th', 'r', 'スコア'), h('th', '', '時刻'), h('th', '', ''))));
  const body = h('tbody', '');
  list.slice(0, 30).forEach((e, i) => {
    body.append(
      h(
        'tr',
        i < 3 ? `top3 r${i + 1}` : '',
        h('td', 'r mono', i < 3 ? ['🥇', '🥈', '🥉'][i] : `${i + 1}`),
        h('td', 'name', e.name || 'ななし'),
        h('td', 'r mono strong', e.score.toLocaleString('ja-JP')),
        h('td', 'mono muted', clock(e.at)),
        h(
          'td',
          'r',
          button('削除', 'ghost small', async () => {
            if (!confirm(`「${e.name || 'ななし'}」${e.score}点 を消します。よろしいですか？`)) return;
            await backend.removeScore(rankGame, e);
            toast('消しました');
            await refreshRanking();
          }),
        ),
      ),
    );
  });
  table.append(body);
  rankBox.replaceChildren(
    h(
      'div',
      'rank-head',
      h('h3', '', titleOf(rankGame)),
      h('span', 'grow', ''),
      button('このゲームをリセット', 'ghost small', async () => {
        if (!confirm(`${titleOf(rankGame)} の今日のランキングを全部消します。よろしいですか？`)) return;
        await backend.resetScores(rankGame);
        toast('リセットしました');
        await refreshRanking();
      }),
    ),
    list.length ? table : h('p', 'empty', '今日のスコアはまだありません'),
  );
}

// ---------------------------------------------------------------- 設定
const settingsBox = h('div', 'settings-grid');
const kioskVoiceLine = h('div', 'kv-line');
const VOICE_LABEL: Record<string, [string, string]> = {
  listening: ['good', '声を聞いています'],
  ready: ['good', '声の準備OK'],
  'needs-install': ['warn', '音声モデルが未導入'],
  installing: ['info', '音声モデルをダウンロード中'],
  unsupported: ['muted', '声の操作は使えません'],
  error: ['bad', '声の操作でエラー'],
};
const GESTURE_LABEL: Record<string, [string, string]> = { on: ['good', 'カメラ動作中'], starting: ['info', 'カメラ起動中'], off: ['muted', 'カメラ停止中（ゲーム中など）'], error: ['bad', 'カメラが使えない'] };
function renderKioskControls() {
  const k = kioskAlive() ? kiosk : null;
  if (!k) return kioskVoiceLine.replaceChildren(h('span', 'kv', dot('muted'), 'ゲーム画面が つながっていません'));
  const v = VOICE_LABEL[k.voice ?? ''] ?? ['muted', '—'];
  const g = GESTURE_LABEL[k.gesture ?? ''] ?? ['muted', '—'];
  kioskVoiceLine.replaceChildren(h('span', 'kv', dot(v[0]), `ゲーム画面：${v[1]}`), h('span', 'kv', dot(g[0]), g[1]));
}
let testSession: PaymentSession | null = null;
const testOut = h('div', 'test-out');
const testSats = el('input', { type: 'number', value: '1', min: '1', className: 'num' });
function renderSettings() {
  const vol = (key: 'sfx' | 'bgm', label: string) => {
    const v = settings.volume?.[key] ?? 1;
    const out = h('span', 'vol-val mono', `${Math.round(v * 100)}%`);
    const r = el('input', { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(v * 100)) });
    r.style.setProperty('--v', `${Math.round(v * 100)}%`);
    r.oninput = () => {
      out.textContent = `${r.value}%`;
      r.style.setProperty('--v', `${r.value}%`);
    };
    r.onchange = () =>
      void save({ ...settings, volume: { sfx: settings.volume?.sfx ?? 1, bgm: settings.volume?.bgm ?? 1, [key]: Number(r.value) / 100 } }, `${label}を ${r.value}% にしました`);
    return h('div', 'vol', h('span', 'vol-label', label), r, out);
  };
  settingsBox.replaceChildren(
    card('運用モード', [modeBox()], { sub: '来場者が遊べるかどうかに関わる切り替え' }),
    card(
      '来場者の操作方法',
      [
        h(
          'div',
          'set-rows',
          h('div', 'set-row', h('div', '', h('div', 'set-title', '🎤 声でメニューを選ぶ'), h('div', 'set-desc', '「つぎ」「あそぶ」・ゲーム名。声はパソコンの中だけで処理し、外に送らない')), toggle(settings.controls?.voice !== false, (v) => save({ ...settings, controls: { ...settings.controls, voice: v } }, v ? '声の操作を ON にしました' : '声の操作を OFF にしました'))),
          h('div', 'set-row', h('div', '', h('div', 'set-title', '✋ 身振りでメニューを選ぶ'), h('div', 'set-desc', '手を向けて選び、そのまま止めて決定')), toggle(settings.controls?.gesture !== false, (v) => save({ ...settings, controls: { ...settings.controls, gesture: v } }, v ? '身振りの操作を ON にしました' : '身振りの操作を OFF にしました'))),
        ),
        h('div', 'row between', kioskVoiceLine, button('音声モデルを入れる', 'ghost small', () => send({ type: 'voice-install' }, 'ゲーム画面に音声モデルの準備を頼みました'), '初回だけ。だめならゲーム画面で F7')),
      ],
      { sub: 'ゲーム画面のメニューで使える操作' },
    ),
    card('音量', [vol('sfx', '効果音'), vol('bgm', 'BGM')], { sub: '会場の音に合わせて。すぐゲーム画面に反映します' }),
    card(
      'この管理画面を身振りで操作',
      [h('p', 'set-desc', 'ノートPCのカメラで、手を上げるだけで一時停止・メニューに戻すができます（手がふさがっているとき）'), h('div', 'row', button(gCam ? '🖐 身振りの操作を止める' : '🖐 身振りで操作を始める', gCam ? 'ghost' : 'primary', () => toggleGesture()), h('kbd', '', 'G'))],
      { sub: '片手 1.5秒：一時停止／再開・両手 2秒：メニューへ' },
    ),
    card(
      'テスト請求書',
      [
        h('p', 'set-desc', '決済が通るかの確認用（スマホのウォレットで少額を払ってみる）。集計には入りません。無料モード中は即完了になります。'),
        h(
          'div',
          'row',
          testSats,
          h('span', 'muted', 'sats'),
          button('テスト請求書を作る', 'primary', async () => {
            testSession?.cancel();
            testOut.textContent = '作成中…';
            const s = await startPayment(backend, { gameId: '_admin', reason: 'item', itemId: 'test', sats: Number(testSats.value) || 1 });
            testSession = s;
            const qr = h('div', 'qr');
            qr.innerHTML = await QRCode.toString(`lightning:${s.info.bolt11.toUpperCase()}`, { type: 'svg', margin: 1 });
            const status = h('p', 'test-status', '⏳ 支払い待ち…');
            testOut.replaceChildren(qr, h('div', 'test-info', status, h('code', '', s.info.bolt11), backend.canTestPay ? button('テスト支払い', 'ghost small', () => backend.testPay(s.info.paymentId, 0)) : null));
            s.done
              .then(() => {
                status.textContent = '✅ 支払い済み';
                status.className = 'test-status good';
                void refreshPayments();
              })
              .catch((e) => (status.textContent = e instanceof PaymentCanceled ? `✖ ${e.status === 'expired' ? '期限切れ' : 'キャンセル'}` : String(e)));
          }),
        ),
        testOut,
      ],
      { sub: '決済サーバーとウォレットの確認' },
    ),
  );
  renderKioskControls();
}

// ---------------------------------------------------------------- 景品
// 数・当たりの一覧は 5秒ごと＋変化の通知で描き直す。設定（名前・数・最低スコア・時間帯）は設定が変わったときだけ描き直す
// （入力中の欄は描き直さない＝打っている途中で消えない）
const prizeStateBox = h('div', 'pz-state');
const prizeTiersBox = h('div', '');
const prizeWinsBox = h('div', '');
const prizeMinBox = h('div', 'pz-min-wrap');
const stickerBox = h('div', '');
const distCells = new Map<string, HTMLElement>();
let dist = new Map<string, { n: number; median: number; p90: number }>();
let winFilter: 'pending' | 'all' = 'all';
const STATUS_WIN: Record<PrizeWin['status'], [string, string]> = {
  pending: ['保留（受け取り待ち）', 'warn'],
  given: ['渡した', 'good'],
  canceled: ['取り消し', 'muted'],
  expired: ['来なかった（在庫に戻した）', 'muted'],
};

function typing(box: HTMLElement) {
  const a = document.activeElement as HTMLElement | null;
  return !!a && box.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName);
}
// 入力中なら、欄を離れたときに描き直す
function safeRender(box: HTMLElement, fn: () => void) {
  if (!typing(box)) return fn();
  box.addEventListener('focusout', () => setTimeout(() => safeRender(box, fn), 0), { once: true });
}

async function refreshPrizes() {
  try {
    prizeView = await prizes.admin();
  } catch {
    return;
  }
  renderPrizeLive();
  renderTop();
  const pend = prizeView.status.pending;
  const nb = navBtns.get('prizes');
  if (nb) {
    nb.querySelector('.nav-badge')?.remove();
    if (pend) nb.querySelector('.nav-label')?.after(h('span', 'nav-badge', String(pend)));
  }
}

// 今日のスコア分布（中央値・上位10%）。最低スコアを決める参考に
async function refreshDist() {
  const next = new Map<string, { n: number; median: number; p90: number }>();
  await Promise.all(
    games.map(async (g) => {
      const list = (await backend.scoresToday(g.folder).catch(() => [] as ScoreEntry[])).map((e) => e.score).sort((a, b) => a - b);
      if (!list.length) return;
      const q = (p: number) => list[Math.min(list.length - 1, Math.floor(p * list.length))];
      next.set(g.folder, { n: list.length, median: q(0.5), p90: q(0.9) });
    }),
  );
  dist = next;
  for (const [id, cell] of distCells) renderDistCell(id, cell);
}
function renderDistCell(id: string, cell: HTMLElement) {
  const d = dist.get(id);
  cell.replaceChildren(d ? h('span', 'mono', `${d.n}回・中央 ${d.median.toLocaleString('ja-JP')}・上位10% ${d.p90.toLocaleString('ja-JP')}`) : h('span', 'muted', 'まだなし'));
}

const hhmm = (t: number) => clock(t, false);
function stateText() {
  const st = prizeView?.status;
  const cfg = prizeConfigOf(settings);
  if (!st) return ['muted', '確認中', ''];
  const slot = `いまの枠 ${hhmm(st.slotStart)}〜${hhmm(st.slotEnd)}`;
  switch (st.reason) {
    case 'open':
      return ['good', '配っています', `${cfg.start}〜${cfg.end}・${slot}`];
    case 'forced':
      return ['info', '「いま配る」で配っています（時間帯の外）', `時間帯 ${cfg.start}〜${cfg.end} の外でも出ます・${slot}`];
    case 'before':
      return ['warn', `${cfg.start} から配ります`, 'いまは時間帯の前なので当たりは出ません'];
    case 'after':
      return ['muted', '今日の時間帯は終わりました', `時間帯 ${cfg.start}〜${cfg.end}。続けるなら「いま配る」`];
    case 'off':
      return ['bad', '止めています', '高スコアでも当たりは出ません'];
  }
}

function renderPrizeLive() {
  const v = prizeView;
  if (!v) return;
  // 状態
  const [tone, title, sub] = stateText();
  prizeStateBox.replaceChildren(h('div', `pz-state-main ${tone}`, dot(tone), h('b', '', title)), h('div', 'muted small', sub));
  // 景品ごとの数
  safeRender(prizeTiersBox, renderPrizeTiers);
  // 当たりの一覧
  const list = winFilter === 'pending' ? v.wins.filter((w) => w.status === 'pending') : v.wins;
  const table = h('table', 'tbl');
  table.append(h('thead', '', h('tr', '', h('th', '', '時刻'), h('th', '', '引換番号'), h('th', '', 'ゲーム'), h('th', 'r', 'スコア'), h('th', '', '景品'), h('th', '', '状態'), h('th', 'r', ''))));
  const body = h('tbody', '');
  for (const w of list.slice(0, 100)) {
    const [label, c] = STATUS_WIN[w.status];
    body.append(
      h(
        'tr',
        w.status === 'pending' ? 'pz-pending' : '',
        h('td', 'mono', clock(w.at)),
        h('td', 'mono strong', w.code),
        h('td', '', titleOf(w.gameId)),
        h('td', 'r mono', w.score.toLocaleString('ja-JP')),
        h('td', '', `${w.icon} ${w.name}`),
        h('td', '', h('span', `chip ${c}`, label), w.doneAt && w.status !== 'pending' ? h('span', 'muted small', clock(w.doneAt, false)) : null),
        h(
          'td',
          'r nowrap',
          w.status === 'pending' || w.status === 'expired' ? button('渡した', w.status === 'pending' ? 'primary small' : 'ghost small', () => act.prizeAct(w, 'give')) : null,
          w.status !== 'canceled' ? button('取り消し', 'ghost small', () => act.prizeAct(w, 'cancel'), '在庫に戻す') : null,
        ),
      ),
    );
  }
  table.append(body);
  prizeWinsBox.replaceChildren(list.length ? table : h('p', 'empty', winFilter === 'pending' ? '受け取り待ちはありません' : '今日の当たりはまだありません'));
  // ステッカー
  safeRender(stickerBox, renderSticker);
}

function renderPrizeTiers() {
  const v = prizeView;
  if (!v) return;
  const cfg = prizeConfigOf(settings);
  const commit = (tiers: PrizeTier[], msg: string) => savePrizes({ ...cfg, tiers }, msg);
  const table = h('table', 'tbl pz-tiers');
  table.append(
    h(
      'thead',
      '',
      h('tr', '', h('th', '', '段'), h('th', '', '景品（絵文字・名前）'), h('th', 'r', '総数'), h('th', 'r', '渡した'), h('th', 'r', '保留'), h('th', 'r', '残り'), h('th', 'r', 'この1時間'), h('th', 'r', '次の1時間'), h('th', 'r', '1時間の数'), h('th', '', '')),
    ),
  );
  const body = h('tbody', '');
  cfg.tiers.forEach((t, i) => {
    const st = v.status.tiers.find((x) => x.id === t.id);
    const tiers = () => structuredClone(cfg.tiers);
    const icon = el('input', { type: 'text', value: t.icon, maxLength: PRIZE_LIMITS.icon, className: 'pz-icon-in' });
    icon.onchange = () => {
      const next = tiers();
      next[i].icon = icon.value.trim() || '🎁';
      void commit(next, `${t.name} の絵文字を変えました`);
    };
    const name = el('input', { type: 'text', value: t.name, maxLength: PRIZE_LIMITS.name, className: 'pz-name-in' });
    name.onchange = () => {
      if (!name.value.trim()) return void (name.value = t.name);
      const next = tiers();
      next[i].name = name.value.trim();
      void commit(next, `名前を「${next[i].name}」にしました`);
    };
    const total = numInput(t.total, undefined, (n) => {
      const next = tiers();
      next[i].total = Math.min(PRIZE_LIMITS.total, n ?? t.total);
      void commit(next, `${t.name} の総数を ${next[i].total} にしました`);
    });
    const perHour = numInput(t.perHour, st?.hourQuota, (n) => {
      const next = tiers();
      if (n === undefined) delete next[i].perHour;
      else next[i].perHour = Math.min(PRIZE_LIMITS.total, n);
      void commit(next, n === undefined ? `${t.name} の1時間の数を自動にしました` : `${t.name} を1時間 ${n}個 に固定しました`);
    });
    perHour.title = '空欄＝自動（残り ÷ 残り時間 を切り上げ）';
    const move = (d: number) => {
      const next = tiers();
      const j = i + d;
      if (j < 0 || j >= next.length) return;
      [next[i], next[j]] = [next[j], next[i]];
      return commit(next, '段の順番を変えました');
    };
    const hourCell = !v.status.active ? h('span', 'muted', '—') : st && st.hourLeft > 0 ? h('span', 'mono', `${st.hourLeft} / ${st.hourQuota}`) : h('span', 'chip warn', st?.nextAt ? `売り切れ → ${hhmm(st.nextAt)}` : '売り切れ');
    body.append(
      h(
        'tr',
        '',
        h('td', 'mono muted', String(i + 1)),
        h('td', '', h('div', 'row nowrap', icon, name)),
        h('td', 'r', total),
        h('td', 'r mono', String(st?.given ?? 0)),
        h('td', 'r mono', st?.pending ? h('b', 'warn-text', String(st.pending)) : '0'),
        h('td', 'r mono strong', String(st?.left ?? t.total)),
        h('td', 'r', hourCell),
        h('td', 'r mono muted', st?.nextHour !== undefined ? String(st.nextHour) : '—'),
        h('td', 'r', h('div', 'row nowrap end', perHour, h('span', 'muted small', t.perHour === undefined ? '自動' : '固定'))),
        h(
          'td',
          'r nowrap',
          button('▲', 'ghost small', () => move(-1), '上の段へ'),
          button('▼', 'ghost small', () => move(1), '下の段へ'),
          button('削除', 'ghost small', () => {
            if (!confirm(`「${t.name}」を景品から外します（今日の当たりの記録は残ります）。よろしいですか？`)) return;
            return commit(
              tiers().filter((_, j) => j !== i),
              `${t.name} を外しました`,
            );
          }),
        ),
      ),
    );
  });
  table.append(body);
  const add = button('＋ 景品を追加', 'ghost small', () => {
    if (cfg.tiers.length >= PRIZE_LIMITS.tiers) return toast(`景品は ${PRIZE_LIMITS.tiers}種類まで`, 'info');
    const id = `p${Date.now().toString(36)}`;
    return commit([...structuredClone(cfg.tiers), { id, name: 'あたらしい景品', icon: '🎁', total: 10, minScores: {} }], '景品を追加しました（いちばん下の段。最低スコアを入れると出るようになります）');
  });
  prizeTiersBox.replaceChildren(cfg.tiers.length ? table : h('p', 'empty', '景品がありません'), h('div', 'row between', h('span', 'muted small', '上の段から順に当たる（上の段のこの1時間の分が売り切れなら下の段へ）。「1時間の数」が空欄なら 残り ÷ 残り時間 を切り上げて自動。出しきれなかった分は次の1時間へ持ち越し'), add));
}

function renderPrizeConfig() {
  if (!prizeMinBox.isConnected && !prizeTiersBox.isConnected) return;
  safeRender(prizeTiersBox, renderPrizeTiers);
  safeRender(prizeMinBox, renderPrizeMin);
  safeRender(prizeTimeBox, renderPrizeTime);
  safeRender(stickerBox, renderSticker);
}

// ゲーム×景品の最低スコア（空欄＝そのゲームでは出ない）
function renderPrizeMin() {
  const cfg = prizeConfigOf(settings);
  distCells.clear();
  const table = h('table', 'tbl pz-min');
  table.append(h('thead', '', h('tr', '', h('th', '', 'ゲーム'), ...cfg.tiers.map((t) => h('th', 'r', `${t.icon} ${t.name}`)), h('th', '', '今日のスコア（参考）'))));
  const body = h('tbody', '');
  for (const g of games.filter((x) => !x.folder.startsWith('_'))) {
    const cell = h('td', 'small');
    distCells.set(g.folder, cell);
    renderDistCell(g.folder, cell);
    body.append(
      h(
        'tr',
        '',
        h('td', '', g.module.meta.title),
        ...cfg.tiers.map((t, i) =>
          h(
            'td',
            'r',
            numInput(t.minScores[g.folder], undefined, (n) => {
              const tiers = structuredClone(cfg.tiers);
              if (n === undefined) delete tiers[i].minScores[g.folder];
              else tiers[i].minScores[g.folder] = Math.min(PRIZE_LIMITS.score, n);
              void savePrizes({ ...cfg, tiers }, n === undefined ? `${g.module.meta.title} では ${t.name} を出さないようにしました` : `${g.module.meta.title} の ${t.name} を ${n.toLocaleString('ja-JP')}点 以上にしました`);
            }),
          ),
        ),
        cell,
      ),
    );
  }
  table.append(body);
  prizeMinBox.replaceChildren(table);
}

// 配る時間帯・手動スイッチ・来なかった当たりを戻すまでの分
const prizeTimeBox = h('div', '');
function renderPrizeTime() {
  const cfg = prizeConfigOf(settings);
  const time = (v: string, set: (x: string) => PrizeConfig) => {
    const i = el('input', { type: 'time', value: v, step: '600', className: 'pz-time' });
    i.onchange = () => {
      const next = set(i.value);
      if (!i.value || next.start >= next.end) {
        i.value = v;
        return toast('始まりは終わりより前にしてください', 'bad');
      }
      void savePrizes(next, `配る時間帯を ${next.start}〜${next.end} にしました`);
    };
    return i;
  };
  const hold = numInput(cfg.holdMin, undefined, (n) => void savePrizes({ ...cfg, holdMin: Math.min(PRIZE_LIMITS.holdMax, n ?? 0) }, n ? `来なかった当たりは ${n}分で在庫に戻します` : '来なかった当たりを自動で戻さないようにしました'));
  prizeTimeBox.replaceChildren(
    h(
      'div',
      'set-rows',
      h(
        'div',
        'set-row',
        h('div', '', h('div', 'set-title', '配るかどうか'), h('div', 'set-desc', '自動＝時間帯の中だけ。いま配る＝時間帯の外でも（1日の数を均等に割った数ずつ）。止める＝出さない')),
        segmented(
          [
            ['auto', '自動（時間帯）'],
            ['on', 'いま配る'],
            ['off', '止める'],
          ],
          () => cfg.mode,
          (v) => void act.prizeMode(v as PrizeConfig['mode']),
        ),
      ),
      h(
        'div',
        'set-row',
        h('div', '', h('div', 'set-title', '配る時間帯'), h('div', 'set-desc', '1時間ごとに区切って、その1時間に出せる数を決める')),
        h(
          'div',
          'row nowrap',
          time(cfg.start, (x) => ({ ...cfg, start: x })),
          h('span', 'muted', '〜'),
          time(cfg.end, (x) => ({ ...cfg, end: x })),
        ),
      ),
      h('div', 'set-row', h('div', '', h('div', 'set-title', '来なかった当たりを在庫に戻す'), h('div', 'set-desc', '「渡した」にならないまま この分数がたつと在庫に戻す（0＝戻さない）。渡したら必ず「渡した」を押す')), h('div', 'row nowrap', hold, h('span', 'muted', '分'))),
    ),
  );
}

// ステッカー（ビットコインを使うコーナーの特典）。送金はしない＝記録だけ
function renderSticker() {
  const st = stickerOf(settings);
  const swaps = prizeView?.swaps ?? [];
  const text = el('input', { type: 'text', value: st.text, maxLength: PRIZE_LIMITS.stickerText, className: 'grow' });
  text.onchange = () => void saveSticker({ ...st, text: text.value.trim() || st.text }, 'ステッカーの文を変えました');
  const sats = numInput(st.sats, undefined, (n) => void saveSticker({ ...st, sats: Math.min(1_000_000, n ?? st.sats) }, `交換を ${formatSats(n ?? st.sats)} sats にしました`));
  const per = numInput(st.per, undefined, (n) => void saveSticker({ ...st, per: Math.min(100, Math.max(1, n ?? st.per)) }, `交換を ${n}枚 にしました`));
  const total = swaps.reduce((s, x) => s + x.sats, 0);
  stickerBox.replaceChildren(
    h(
      'div',
      'pz-kpis',
      h('div', 'ps', h('span', '', '今日のプレイ（配る目安）'), h('b', '', `${formatSats(stats?.playsToday ?? 0)}枚`)),
      h('div', 'ps', h('span', '', `交換（${st.per}枚）`), h('b', '', `${swaps.length}件`)),
      h('div', 'ps', h('span', '', '交換の合計'), h('b', '', `⚡${formatSats(total)}`)),
    ),
    h(
      'div',
      'row pz-swap-row',
      button(`🏷️ ${st.per}枚 交換を記録（${formatSats(st.sats)} sats）`, 'primary', async () => {
        await prizes.addSwap();
        toast(`交換を1件 記録しました。${formatSats(st.sats)} sats はスタッフが手で送ってください`);
        await refreshPrizes();
      }),
      h('span', 'muted small', 'ここでは sats を送りません（記録だけ）。送金はスタッフのウォレットから手で'),
    ),
    swaps.length
      ? h(
          'div',
          'pz-swaps',
          ...swaps.slice(0, 50).map((x) =>
            h(
              'div',
              'pm-row',
              h('span', 'pm-time mono', clock(x.at)),
              h('div', 'pm-main', h('div', 'pm-title', `ステッカー ${x.stickers}枚 → ⚡${formatSats(x.sats)} sats`)),
              button('取り消し', 'ghost small', async () => {
                if (!confirm(`${clock(x.at)} の交換の記録を消します。よろしいですか？`)) return;
                await prizes.removeSwap(x.id);
                toast('交換の記録を消しました');
                await refreshPrizes();
              }),
            ),
          ),
        )
      : h('p', 'empty', 'まだ交換はありません'),
    h(
      'div',
      'set-rows',
      h('div', 'set-row', h('div', '', h('div', 'set-title', 'ゲームのあとに案内を出す'), h('div', 'set-desc', '結果の流れの最後に小さく（スタッフ開始のゲームでは出さない）')), toggle(st.on, (v) => saveSticker({ ...st, on: v }, v ? 'ステッカーの案内を ON にしました' : 'ステッカーの案内を OFF にしました'))),
      h('div', 'set-row', h('div', 'grow', h('div', 'set-title', '案内の文'), h('div', 'row', text))),
      h('div', 'set-row', h('div', '', h('div', 'set-title', '交換の枚数と sats')), h('div', 'row nowrap', per, h('span', 'muted', '枚で'), sats, h('span', 'muted', 'sats'))),
    ),
  );
}

function prizesView() {
  const winSeg = segmented(
    [
      ['all', 'すべて'],
      ['pending', '受け取り待ち'],
    ],
    () => winFilter,
    (v) => {
      winFilter = v as typeof winFilter;
      renderPrizeLive();
    },
  );
  const view = h(
    'div',
    'view pz-grid',
    card('いまの状態', [prizeStateBox, prizeTimeBox], { cls: 'pz-span' }),
    card('景品ごとの数', [prizeTiersBox], { cls: 'pz-span', sub: '名前・絵文字・総数・1時間の数はその場で編集（すぐ保存）' }),
    card('当たりの一覧（今日）', [prizeWinsBox], { cls: 'pz-span', extra: winSeg, sub: '来場者が引換番号の画面を見せたら、景品を渡して「渡した」。来なかったら「取り消し」で在庫に戻す' }),
    card('ゲームごとの最低スコア', [h('p', 'hint', '空欄のゲームでは景品を出しません。「今日のスコア」を見ながら調整できます。'), prizeMinBox], { cls: 'pz-span' }),
    card('ステッカー交換', [stickerBox], { cls: 'pz-span', sub: '交換した枚数と金額を記録します。' }),
  );
  renderPrizeTime();
  renderPrizeMin();
  return view;
}

// 新しい当たりの音（管理画面のパソコンで鳴らす。素材なし）
let audioCtx: AudioContext | null = null;
function chime() {
  try {
    audioCtx ??= new AudioContext();
    const t0 = audioCtx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = audioCtx!.createOscillator();
      const g = audioCtx!.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + i * 0.15);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.15 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.15 + 0.3);
      o.connect(g).connect(audioCtx!.destination);
      o.start(t0 + i * 0.15);
      o.stop(t0 + i * 0.15 + 0.32);
    });
  } catch {
    /* 音が出せなくてもトーストは出る */
  }
}

// ---------------------------------------------------------------- ヘルプ
function helpView() {
  const keyList = (rows: [string, string][]) => h('div', 'keylist', ...rows.map(([k, label]) => h('div', 'keyrow', h('kbd', '', k), h('span', '', label))));
  return h(
    'div',
    'help-grid',
    card('この管理画面の短縮キー', [keyList([['⌘K', 'コマンドメニュー（何でも探して実行）'], [`1〜${PAGES.length}`, 'ページを切り替え'], ...SHORTCUTS.map(([k, l]) => [k, l] as [string, string])])]),
    card('ゲーム画面のキーボード操作', [
      keyList([
        ['Esc', '1秒ながおし：メニューへ（支払いQRでは1回押すとキャンセル）'],
        ['F8', '一時停止／再開'],
        ['F9', '表示中の支払いを完了扱い・景品の当たり画面では「渡した」'],
        ['F7', '日本語の音声モデルを入れる'],
        ['P', 'テスト支払い（mockのときだけ）'],
      ]),
    ]),
    card('声の例（🎤 を押すか V キーのあとに話す）', [
      h(
        'ul',
        'help-list',
        h('li', '', '「メニューに戻して」「一時停止」「再開」「完了」「キャンセル」'),
        h('li', '', '「無料モード オン／オフ」「準備中にして／準備中おわり」「音量あげて／さげて」'),
        h('li', '', '「サトシイーターをスタート」「スラッシュを隠して／出して」「お知らせ まもなく交代です」'),
      ),
    ]),
    card('こまったとき', [
      h(
        'div',
        'trouble',
        ...(
          [
            ['払ったのにQRが消えない', '1〜2分待つ。だめならライブの「支払いを完了扱い」'],
            ['画面が固まった', '「メニューに戻す」、だめなら「画面を再読み込み」'],
            ['決済がエラー', '「無料モード」を ON にして遊んでもらう'],
            ['カメラが反応しない', 'そのゲームを「メニューに出す」OFF（ゲームのページ）'],
          ] as [string, string][]
        ).map(([q, a]) => h('div', 'tr-row', h('div', 'tr-q', q), h('div', 'tr-a', '→ ', a))),
      ),
    ]),
  );
}

// ---------------------------------------------------------------- 組み立て
function renderSettingsDependent() {
  renderTop();
  renderGames();
  renderSettings();
  renderPrizeConfig();
  liveModes.replaceChildren(modeBox());
}
const liveModes = h('div', '');

async function refreshKiosk() {
  try {
    const list = await backend.kioskStatus();
    kiosk = list.sort((a, b) => b.at - a.at)[0] ?? null;
  } catch {
    /* 次で */
  }
  renderLive();
  renderTop();
  renderKioskControls();
}

function layout() {
  const nav = h(
    'nav',
    'nav',
    ...PAGES.map((p, i) => {
      const b = h('button', 'nav-item', h('span', 'nav-icon', p.icon), h('span', 'nav-label', p.label), h('kbd', 'nav-kbd', String(i + 1)));
      b.type = 'button';
      b.onclick = () => go(p.id);
      navBtns.set(p.id, b);
      return b;
    }),
  );
  const searchBtn = h('button', 'search-btn', h('span', '', '⌕'), h('span', 'search-label', '操作を探す…'), h('kbd', '', '⌘K'));
  searchBtn.type = 'button';
  searchBtn.onclick = () => palette.open();
  const side = h(
    'aside',
    'side',
    h('div', 'brand', h('span', 'logo', '₿'), h('div', '', h('div', 'brand-title', 'BITCOIN ARCADE'), h('div', 'brand-sub', 'ゲームセンター 管理'))),
    nav,
    h('div', 'side-foot', h('div', 'side-status', statusKiosk, statusPay, statusMode), clockEl, el('a', { href: '/', target: '_blank', className: 'side-link' }, 'ゲーム画面を開く ↗')),
  );
  const top = h('header', 'top', h('div', 'top-title', pageTitle, pageSub), h('div', 'top-actions', voiceHeard, searchBtn, voiceBtn, gestureBtn));

  views.set(
    'live',
    h(
      'div',
      'view live-grid',
      card('いまのゲーム画面', [monitor, quick], { cls: 'span-2 monitor-card', extra: h('span', 'muted small', '1秒ごとに更新') }),
      card('運用モード', [liveModes], { sub: '来場者が遊べるかどうか' }),
      card('画面にお知らせ', [messageBox()], { sub: '6秒間、ゲーム画面の上に出ます' }),
      h('div', 'kpis span-3', kSats.box, kPlays.box, kAvg.box, kWallet.box),
      card('今日の人気ゲーム', [popularBox], { extra: link('ゲーム →', 'games') }),
      card('最近の支払い', [payMini], { cls: 'span-2', extra: link('すべて →', 'payments') }),
    ),
  );
  views.set('games', h('div', 'view', card('ゲーム一覧', [h('p', 'hint', '料金の空欄＝ゲームの初期値（うすい数字）。変更はすぐメニューに反映します。カメラが壊れたゲームは「メニューに出す」を OFF に。'), gamesBox], { extra: h('div', 'toolbar', gameSearch, gameSeg) })));
  views.set('payments', h('div', 'view', paySummary, card('支払いの記録', [payBox], { extra: paySeg, sub: '新しい順・最大80件' })));
  views.set('ranking', h('div', 'view rank-layout', card('ゲーム', [rankList], { cls: 'rank-side' }), card('今日のランキング', [rankBox, h('p', 'hint', '不適切な名前は「削除」で1件だけ消せます。')], {
    extra: button('全ゲームをリセット', 'danger small', async () => {
      if (!confirm('すべてのゲームのランキングを消します。よろしいですか？')) return;
      await backend.resetScores();
      toast('全部リセットしました');
      await refreshRanking();
    }),
  })));
  views.set('prizes', prizesView());
  views.set('settings', h('div', 'view', settingsBox));
  views.set('help', h('div', 'view', helpView()));

  root.replaceChildren(h('div', 'app', side, h('div', 'body', top, banner, h('main', 'main', ...views.values()))), toastBox, gesturePanel, palette.overlay);
}
function link(label: string, p: Page) {
  const a = h('button', 'link-btn', label);
  a.type = 'button';
  a.onclick = () => go(p);
  return a;
}

async function boot() {
  try {
    await backend.init();
  } catch (e) {
    root.replaceChildren(h('div', 'fatal', h('h1', '', '決済サーバーに接続できません'), h('p', '', 'npm run booth（または npm run dev:server）が動いているか確認してください。'), h('code', '', (e as Error).message)));
    return;
  }
  settings = backend.settings();
  games = await loadGames();
  layout();
  renderSettingsDependent();
  renderLive();
  renderPopular();
  go(page);
  backend.on((e) => {
    if (e.type === 'settings') {
      settings = e.settings;
      renderSettingsDependent();
      void refreshPrizes();
    }
    if (e.type === 'stats' || e.type === 'paid') {
      void refreshStats();
      void refreshPayments();
    }
  });
  // 景品：新しい当たりはトースト＋音。数が変わったら描き直す
  prizes.on((e) => {
    if (e.isNew && e.changed) {
      toast(`🎁 当たり ${e.changed.code} ${e.changed.name}（${titleOf(e.changed.gameId)} ${e.changed.score.toLocaleString('ja-JP')}点）`, 'info');
      chime();
    }
    void refreshPrizes();
  });
  void refreshPrizes();
  setInterval(() => void refreshPrizes(), 5000);
  setInterval(() => page === 'prizes' && void refreshDist(), 30000);
  void refreshKiosk();
  void refreshStats();
  void refreshWallet();
  void refreshAdapter();
  void refreshPayments();
  setInterval(() => void refreshKiosk(), 1000);
  setInterval(() => {
    void refreshStats();
    void refreshAdapter();
    void refreshPayments();
  }, 5000);
  setInterval(() => void refreshWallet(), 15000);
}

void boot();
