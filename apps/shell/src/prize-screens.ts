// 景品の見た目（来場者向け：ひらがな多め・大きく）。当たり画面、「あと ○てんで」、ステッカーの案内、メニューの「いまの けいひん」
import { el } from '@bg/ui';
import type { PrizeClaimResult, PrizeStatus, PrizeWin } from '@bg/types';
import { hourLabel } from '@bg/types/prizes';

const fmt = (n: number) => n.toLocaleString('ja-JP');

// 当たり画面（全画面）。下のバーで閉じるまでの時間を見せる
export function prizeScreen(win: PrizeWin, ms: number, still: boolean): HTMLElement {
  const bar = el('div', { className: 'pz-bar' }, el('div'));
  const node = el(
    'div',
    { className: `screen prize-screen${still ? ' still' : ''}` },
    el('div', { className: 'pz-rays' }),
    el('div', { className: 'pz-title' }, '🎉 けいひん ゲット！'),
    el('div', { className: 'pz-card' }, el('div', { className: 'pz-icon' }, win.icon), el('div', { className: 'pz-name' }, win.name)),
    el('div', { className: 'pz-code' }, el('span', {}, 'ひきかえ ばんごう'), el('b', {}, win.code)),
    el('div', { className: 'pz-staff' }, '👀 スタッフに この がめんを みせてね'),
    el('div', { className: 'pz-foot' }, bar, el('span', { className: 'pz-key' }, 'スタッフ：F9 わたした ／ Esc とじる')),
  );
  if (!still) (bar.firstChild as HTMLElement).animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: ms, easing: 'linear', fill: 'forwards' });
  return node;
}

// 届かなかった人：「あと 120てんで 🎁 けいひん！」
export function nearNode(near: NonNullable<PrizeClaimResult['near']>): HTMLElement {
  return el(
    'div',
    { className: 'pz-near passthrough' },
    el('span', {}, 'あと '),
    el('b', {}, fmt(near.need)),
    el('span', {}, ` てんで ${near.icon} ${near.name}！`),
  );
}

export function stickerNode(text: string): HTMLElement {
  return el('div', { className: 'pz-sticker passthrough' }, el('span', { className: 'pz-sticker-icon' }, '🏷️'), text);
}

// メニューの「いまの けいひん」：選んでいるゲームの最低スコアと、この1時間の残り
export function prizeStrip(status: PrizeStatus | null, gameId: string): HTMLElement | null {
  if (!status || status.mode === 'off' || status.reason === 'after') return null;
  // どのゲームにも景品がなければ出さない。あるなら、えらぶゲームが変わっても一覧の大きさが変わらないよう、いつも同じ場所に出す
  if (!status.tiers.some((t) => Object.keys(t.minScores).length)) return null;
  const tiers = status.tiers.filter((t) => t.minScores[gameId] !== undefined);
  const head = el('div', { className: 'ps-head' }, '🎁 いまの けいひん');
  if (!tiers.length) return el('div', { className: 'prize-strip' }, head, el('div', { className: 'ps-wait muted' }, 'この ゲームは けいひん なし'));
  if (!status.active) {
    // 時間帯の前
    return el('div', { className: 'prize-strip' }, head, el('div', { className: 'ps-wait' }, `けいひんは ${hourLabel(new Date(2000, 0, 1, ...status.start.split(':').map(Number)).getTime())}から！`));
  }
  const cells = tiers.map((t) => {
    const out = t.left <= 0;
    const left = out ? 'おわり' : t.hourLeft > 0 ? `のこり ${t.hourLeft}` : t.nextAt ? `つぎは ${hourLabel(t.nextAt)}` : 'おわり';
    return el(
      'div',
      { className: `ps-cell${t.hourLeft > 0 ? '' : ' out'}` },
      el('div', { className: 'ps-top' }, el('span', { className: 'ps-icon' }, t.icon), el('span', { className: 'ps-name' }, t.name)),
      el('div', { className: 'ps-bottom' }, el('span', { className: 'ps-min' }, el('b', {}, fmt(t.minScores[gameId])), 'てん〜'), el('span', { className: 'ps-left' }, left)),
    );
  });
  return el('div', { className: 'prize-strip' }, head, el('div', { className: 'ps-cells' }, ...cells));
}
