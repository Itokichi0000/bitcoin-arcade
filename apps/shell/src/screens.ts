// メニュー・ランキング・デモ画面の見た目
import { el, formatSats } from '@bg/ui';
import type { Controls, PrizeStatus, ScoreEntry } from '@bg/types';
import type { LoadedGame } from './games';
import { prizeStrip } from './prize-screens';

const CONTROL_ICON: Record<Controls, string> = {
  keyboard: '⌨️',
  gamepad: '🎮',
  mouse: '🖱️',
  'camera-body': '🏃',
  'camera-hands': '✋',
};

export function placeholderThumb(title: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#16244A"/><text x="800" y="500" font-size="140" text-anchor="middle" fill="#F7931A" font-family="sans-serif">${title.replace(/[<&>]/g, '')}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function thumb(g: LoadedGame): string {
  return g.module.meta.thumbnail || placeholderThumb(g.module.meta.title);
}

function photoUrl(g: LoadedGame): string {
  return g.module.meta.screenshot || thumb(g);
}

const CONTROL_LABEL: Record<Controls, string> = {
  keyboard: 'ボタン',
  gamepad: 'ゲームパッド',
  mouse: 'マウス',
  'camera-body': 'からだで あそぶ',
  'camera-hands': 'てを ふる',
};

// 大きな写真は一度だけ読み込んでデコードしておく（選ぶたびに src を替えると、読み込み・デコードで画面が一瞬止まる）
const photoCache = new Map<string, HTMLImageElement>();
function decodedPhoto(url: string): HTMLImageElement {
  let img = photoCache.get(url);
  if (!img) {
    img = el('img', { className: 'feat-photo', alt: '', decoding: 'async' });
    img.src = url;
    void img.decode?.().catch(() => {});
    photoCache.set(url, img);
  }
  return img;
}

// 選ぶ人が操作しないときに、紹介するゲームを自動で切り替える（放置時のゲーム紹介）
const AUTO_AFTER_MS = 12_000;
const AUTO_EVERY_MS = 5_000;

export interface MenuView {
  root: HTMLElement;
  select(i: number): void;
  cols(): number; // 一覧の列の数（上下キーで行を移る）
  refreshPrizes(): void; // 「いまの けいひん」を描き直す
  dispose(): void;
}

// メニュー：左に選んでいるゲームの大きな紹介（写真・名前・解説・操作・時間・料金）、右にゲームの一覧（サムネのタイル）
export function menuScreen(
  games: LoadedGame[],
  selected: number,
  freePlay: boolean,
  onPick: (i: number) => void,
  onAutoSelect: (i: number) => void,
  prizes: () => PrizeStatus | null = () => null,
): MenuView {
  // ---- 左：大きな紹介 ----
  const photos = games.map((g) => decodedPhoto(photoUrl(g)));
  const photoStack = el('div', { className: 'feat-photos' }, ...photos);
  const ctrlBadge = el('div', { className: 'feat-badge' });
  const name = el('div', { className: 'feat-name' });
  const price = el('div', { className: 'feat-price' });
  const desc = el('div', { className: 'feat-desc' });
  const chips = el('div', { className: 'feat-chips' });
  const info = el('div', { className: 'feat-info' }, el('div', { className: 'feat-head' }, name, price), desc, chips);
  const go = el('div', { className: 'feat-go' }, el('span', { className: 'feat-go-key' }, 'スペース'), el('span', {}, 'で あそぶ！'));
  const feature = el(
    'div',
    { className: 'feat', onclick: () => onPick(cur) },
    el('div', { className: 'feat-photo-box' }, photoStack, ctrlBadge, go),
    info,
  );
  feature.dataset.gesture = 'play';
  go.dataset.dwell = '';

  // 右下：いまの けいひん（選んでいるゲームの最低スコア・この1時間の残り）
  const prizeBox = el('div', { className: 'menu2-prizes' });
  // ---- 右：一覧（サムネのタイル） ----
  const list = el('div', { className: `glist${games.length > 12 ? ' dense' : ''}` });
  const items = games.map((g, i) => {
    const m = g.module.meta;
    const it = el(
      'div',
      {
        className: 'gitem',
        onclick: () => (cur === i ? onPick(i) : userSelect(i)),
        onmouseenter: () => userSelect(i),
      },
      el('div', { className: 'gitem-thumb' }, el('img', { src: thumb(g), alt: '', decoding: 'async' })),
      el('div', { className: 'gitem-name' }, m.title),
    );
    it.dataset.gesture = `game:${i}`; // 手のカーソルで選べる
    list.append(it);
    return it;
  });

  const root = el(
    'div',
    { className: 'screen menu2' },
    el(
      'div',
      { className: 'menu2-head' },
      el('div', { className: 'brand' }, el('span', { className: 'brand-mark' }, '₿'), el('span', { className: 'brand-name' }, 'BITCOIN ARCADE'), el('span', { className: 'brand-sub' }, 'ゲームセンター')),
      el('div', { className: 'menu2-sub' }, 'あそびたい ゲームを えらんでね'),
    ),
    games.length ? el('div', { className: 'menu2-body' }, feature, el('div', { className: 'menu2-right' }, list, prizeBox)) : el('div', { className: 'menu-empty' }, '（ゲームがまだありません）'),
  );
  function renderPrizes() {
    const strip = games[cur] ? prizeStrip(prizes(), games[cur].folder) : null;
    prizeBox.replaceChildren(...(strip ? [strip] : []));
  }

  let cur = -1;
  function show(i: number) {
    if (!games[i]) return;
    const changed = cur !== i;
    const prev = cur;
    cur = i;
    if (prev >= 0) items[prev]?.classList.remove('selected');
    items[i].classList.add('selected');
    if (!changed) return;
    renderPrizes();
    photos.forEach((p, j) => p.classList.toggle('on', j === i));
    const m = games[i].module.meta;
    ctrlBadge.textContent = `${CONTROL_ICON[m.controls]} ${CONTROL_LABEL[m.controls]}`;
    name.textContent = m.title;
    price.replaceChildren(freePlay || m.pricing.play === 0 ? el('span', { className: 'free-badge' }, 'むりょう') : el('span', {}, el('span', { className: 'bolt' }, '⚡'), formatSats(m.pricing.play), el('small', {}, ' sats')));
    desc.textContent = m.description ?? m.subtitle ?? '';
    const c: string[] = [];
    if (m.playTime) c.push(`⏱️ ${m.playTime}`);
    c.push(m.players === 2 ? '👥 1〜2にん' : '🙋 1にん');
    if (m.gestures && !m.controls.startsWith('camera')) c.push('🖐 からだでも OK');
    if (m.pricing.continue !== undefined && !freePlay) c.push(m.pricing.continue === 0 ? '🔁 つづきから' : `🔁 つづきから ⚡${formatSats(m.pricing.continue)}`);
    chips.replaceChildren(...c.map((t) => el('span', { className: 'chip' }, t)));
    if (prev >= 0) {
      info.getAnimations().forEach((a) => a.cancel());
      info.animate(
        [
          { opacity: 0, transform: 'translateY(10px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    }
  }

  let lastUser = Date.now();
  let lastAuto = 0;
  function userSelect(i: number) {
    lastUser = Date.now();
    if (i !== cur) {
      onAutoSelect(i); // 選択位置を main に伝える（音は鳴らさない）
      show(i);
    }
  }
  const timer = window.setInterval(() => {
    const now = Date.now();
    if (games.length < 2 || now - lastUser < AUTO_AFTER_MS || now - lastAuto < AUTO_EVERY_MS) return;
    lastAuto = now;
    const next = (cur + 1) % games.length;
    onAutoSelect(next);
    show(next);
  }, 500);

  show(Math.min(selected, games.length - 1));
  return {
    root,
    select(i: number) {
      lastUser = Date.now();
      show(i);
    },
    refreshPrizes: renderPrizes,
    cols() {
      if (items.length < 2) return 1;
      const top = items[0].offsetTop;
      const n = items.findIndex((it) => it.offsetTop !== top);
      return n <= 0 ? items.length : n;
    },
    dispose() {
      clearInterval(timer);
    },
  };
}

// 一覧の中を上下左右に動く（上下は同じ列の次の行。端は反対側へ）
export function gridStep(i: number, n: number, cols: number, dir: 'left' | 'right' | 'up' | 'down'): number {
  if (n <= 0) return 0;
  if (dir === 'left') return (i - 1 + n) % n;
  if (dir === 'right') return (i + 1) % n;
  const c = Math.max(1, cols);
  if (dir === 'down') return i + c < n ? i + c : i % c;
  if (i - c >= 0) return i - c;
  let j = i % c;
  while (j + c < n) j += c;
  return j;
}

function medal(rank: number) {
  return el('span', { className: `rk-medal${rank <= 3 ? ` m${rank}` : ''}` }, String(rank));
}

// ランキング。highlight があればその行を目立たせ、上に「あなたの きろく」を出す
export function rankingScreen(gameTitle: string, entries: ScoreEntry[], highlight?: { name: string; score: number }) {
  const list = el('ol', { className: 'rk-list' });
  let myRank = 0;
  entries.forEach((e, i) => {
    const me = !!highlight && !myRank && e.name === highlight.name && e.score === highlight.score;
    if (me) myRank = i + 1;
    const li = el(
      'li',
      { className: `${me ? 'me ' : ''}${i < 3 ? 'top' : ''}` },
      medal(i + 1),
      el('span', { className: 'rk-name' }, e.name || 'ななし'),
      el('span', { className: 'rk-score' }, e.score.toLocaleString('ja-JP')),
    );
    li.style.setProperty('--i', String(i));
    list.append(li);
  });
  if (entries.length > 5) list.classList.add('two');
  const head = el('div', { className: 'rk-head' }, el('div', { className: 'rk-title' }, '🏆 きょうの ランキング'), el('div', { className: 'rk-game' }, gameTitle));
  const node = el('div', { className: 'screen ranking' }, head);
  if (highlight && myRank) {
    node.append(
      el(
        'div',
        { className: 'rk-you' },
        el('span', { className: 'rk-you-label' }, 'あなたは'),
        el('span', { className: 'rk-you-rank' }, `${myRank}`, el('small', {}, '位')),
        el('span', { className: 'rk-you-score' }, `${highlight.score.toLocaleString('ja-JP')} てん`),
      ),
    );
  }
  node.append(entries.length ? list : el('div', { className: 'rk-none' }, 'まだ だれも あそんでいないよ。1位を ねらおう！'));
  return node;
}

// デモ画面（放置したとき）：ゲームの写真・名前・ひとこと と、きょうの上位。
// 写真をデコードし終えてから返す（出した瞬間に画面が止まらないように）
export async function demoScreen(g: LoadedGame, top: ScoreEntry[] = []): Promise<HTMLElement> {
  const m = g.module.meta;
  const side = el('div', { className: 'demo-side' });
  if (top.length) {
    side.append(
      el('div', { className: 'demo-rk-title' }, '🏆 きょうの 上位'),
      el(
        'ol',
        { className: 'demo-rk' },
        ...top.slice(0, 5).map((e, i) => el('li', {}, medal(i + 1), el('span', { className: 'rk-name' }, e.name || 'ななし'), el('span', { className: 'rk-score' }, e.score.toLocaleString('ja-JP')))),
      ),
    );
  } else side.append(el('div', { className: 'demo-first' }, el('div', { className: 'demo-first-big' }, '1位'), 'を ねらおう！'));
  const img = el('img', { src: photoUrl(g), alt: '', decoding: 'async' });
  await Promise.race([img.decode?.().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
  return el(
    'div',
    { className: 'screen demo' },
    el('div', { className: 'brand demo-brand' }, el('span', { className: 'brand-mark' }, '₿'), el('span', { className: 'brand-name' }, 'BITCOIN ARCADE'), el('span', { className: 'brand-sub' }, 'ゲームセンター')),
    el(
      'div',
      { className: 'demo-body' },
      el('div', { className: 'demo-photo' }, img, el('div', { className: 'demo-ctrl' }, `${CONTROL_ICON[m.controls]} ${CONTROL_LABEL[m.controls]}`)),
      side,
    ),
    el('div', { className: 'demo-t' }, m.title),
    el('div', { className: 'demo-s' }, m.subtitle ?? ''),
    el('div', { className: 'demo-cta' }, el('span', { className: 'demo-cta-dot' }), 'ボタンを おすか、カメラに てを ふってね'),
  );
}
