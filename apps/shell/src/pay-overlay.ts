// 支払いQR画面（docs/01）。大きなQR＋金額＋何に使うか＋残り時間＋キャンセル。
import QRCode from 'qrcode';
import { el, formatSats, sfx } from '@bg/ui';
import { PaymentCanceled, startPayment, type Backend, type PaymentSession } from '@bg/pay-client';
import type { PayRequestBody } from '@bg/types';

export interface PayView {
  gameTitle: string;
  label: string; // 「1プレイ」「コンティニュー」など
  gestureCancel?: boolean; // 手を向けて「やめる」を選べる（メニューから始めた支払いで、身振りが有効なとき）
}

export interface ActivePayment {
  session: PaymentSession;
}

// 開いている支払い（F9・Pキー・Escで使う）
let active: { session: PaymentSession; backend: Backend; view: PayView & { sats: number } } | null = null;

export function activePayment() {
  return active;
}

const IDLE_CANCEL_MS = 90_000; // QRを出したまま誰も触らなければ閉じる
const LOADING_AFTER_MS = 120; // 請求書づくりがこれより長くかかるときだけ「じゅんびちゅう」を出す（無料モードでちらつかせない）
const THANKS_MS = 1000;

function mmss(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export async function runPayment(
  stage: HTMLElement,
  backend: Backend,
  body: PayRequestBody,
  view: PayView,
  onActivity: (cb: () => void) => () => void,
): Promise<{ paymentId: string; method?: string }> {
  if (active) throw new Error('payment already in progress');

  // 請求書を作っている間（本番はサーバー→ウォレットで数百ミリ秒かかることがある）も、押したことが すぐ分かるように
  const overlay = el('div', { className: 'pay' });
  const loadingTimer = window.setTimeout(() => {
    overlay.replaceChildren(
      el('div', { className: 'pay-loading' }, el('div', { className: 'gl-spin' }), el('div', {}, 'QRコードを つくっています…')),
    );
    stage.append(overlay);
  }, LOADING_AFTER_MS);

  let session: PaymentSession;
  try {
    session = await startPayment(backend, body);
  } catch (e) {
    clearTimeout(loadingTimer);
    overlay.remove();
    throw e;
  }
  clearTimeout(loadingTimer);

  // 無料モードなどで最初から支払い済み
  if (session.info.status === 'paid') {
    overlay.remove();
    const info = await session.done;
    return { paymentId: info.paymentId, method: info.method };
  }

  active = { session, backend, view: { ...view, sats: body.sats } };
  const totalMs = Math.max(1, session.info.expiresAt - Date.now());

  const qr = el('div', { className: 'qr' });
  qr.innerHTML = await QRCode.toString(`lightning:${session.info.bolt11.toUpperCase()}`, {
    type: 'svg',
    margin: 0,
    errorCorrectionLevel: 'M',
  });
  const barFill = el('div', { className: 'pay-bar-fill' });
  const timeText = el('span', { className: 'pay-time' }, mmss(session.info.expiresAt - Date.now()));
  const cancelBtn = el('button', { className: 'btn gray pay-cancel', onclick: () => session.cancel() }, 'やめる（Esc）');
  if (view.gestureCancel) {
    // 手を向けて待つと「やめる」（メニューの身振りと同じ。読む必要がないので短め）
    cancelBtn.classList.add('gesture');
    cancelBtn.dataset.gesture = 'pay-cancel';
    cancelBtn.dataset.dwellMs = '1800';
  }
  const buttons = el('div', { className: 'buttons' }, cancelBtn);
  if (backend.canTestPay) {
    buttons.append(
      el(
        'button',
        { className: 'btn test', onclick: () => void backend.testPay(session.info.paymentId, 3000) },
        'テスト支払い（P）',
      ),
    );
  }
  const step = (n: string, icon: string, text: string) =>
    el('li', {}, el('span', { className: 'pay-step-n' }, n), el('span', { className: 'pay-step-i' }, icon), el('span', {}, text));
  const side = el(
    'div',
    { className: 'side' },
    el('div', { className: 'pay-for' }, el('span', { className: 'game' }, view.gameTitle), el('span', { className: 'what' }, view.label)),
    el('div', { className: 'amount' }, el('span', { className: 'bolt' }, '⚡'), formatSats(body.sats), el('small', {}, 'sats')),
    el('ol', { className: 'pay-steps' }, step('1', '📱', 'ウォレットを ひらく'), step('2', '📷', 'QRコードを よむ'), step('3', '⚡', 'しはらう')),
    el(
      'div',
      { className: 'pay-wait' },
      el('span', { className: 'pay-dots' }, el('i'), el('i'), el('i')),
      el('span', {}, 'しはらいを まっています'),
      timeText,
    ),
    el('div', { className: 'bar' }, barFill),
    buttons,
  );
  const qrCard = el('div', { className: 'qr-card' }, qr, el('div', { className: 'qr-note' }, '⚡ ライトニング対応の ウォレットで よめます'));
  overlay.replaceChildren(qrCard, side);
  overlay.classList.add('ready');
  if (!overlay.isConnected) stage.append(overlay);
  // 出てくるときの動き（opacity と transform だけ）
  overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  qrCard.animate(
    [
      { opacity: 0, transform: 'scale(.9)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 360, easing: 'cubic-bezier(.2,1.3,.4,1)' },
  );
  side.animate(
    [
      { opacity: 0, transform: 'translateX(40px)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 320, delay: 60, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' },
  );
  // 残り時間のバーは、残りの時間をかけて一度だけ縮める（毎回の書きかえなし）
  const leftMs = Math.max(0, session.info.expiresAt - Date.now());
  barFill.animate([{ transform: `scaleX(${leftMs / totalMs})` }, { transform: 'scaleX(0)' }], { duration: Math.max(1, leftMs), easing: 'linear', fill: 'forwards' });

  let lastActivity = Date.now();
  const offActivity = onActivity(() => (lastActivity = Date.now()));
  const tick = setInterval(() => {
    const left = session.info.expiresAt - Date.now();
    timeText.textContent = mmss(left);
    timeText.classList.toggle('low', left < 30_000);
    if (Date.now() - lastActivity > IDLE_CANCEL_MS) session.cancel();
  }, 500);

  try {
    const info = await session.done;
    sfx('paid');
    clearInterval(tick);
    overlay.replaceChildren(thanks());
    await new Promise((r) => setTimeout(r, THANKS_MS));
    return { paymentId: info.paymentId, method: info.method };
  } catch (e) {
    if (e instanceof PaymentCanceled) sfx('cancel');
    throw e;
  } finally {
    clearInterval(tick);
    offActivity();
    active = null;
    // 閉じるときも短くフェード
    const a = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    a.onfinish = () => overlay.remove();
    a.oncancel = () => overlay.remove();
  }
}

// 「ありがとう！」：チェックの円が描かれ、まわりに ⚡ がはじける
function thanks(): HTMLElement {
  const svg = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ck-c" cx="60" cy="60" r="52"/><path class="ck-p" d="M36 62 l16 16 l32 -36"/></svg>`;
  const check = el('div', { className: 'ck' });
  check.innerHTML = svg;
  const burst = el('div', { className: 'burst' });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const p = el('span', {}, i % 2 ? '⚡' : '₿');
    burst.append(p);
    const dx = Math.cos(a) * 300;
    const dy = Math.sin(a) * 220;
    p.animate(
      [
        { transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 },
        { transform: `translate(calc(-50% + ${dx * 0.8}px), calc(-50% + ${dy * 0.8}px)) scale(1.1)`, opacity: 1, offset: 0.45 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 40}px)) scale(.9)`, opacity: 0 },
      ],
      { duration: 900, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' },
    );
  }
  return el('div', { className: 'thanks' }, burst, check, el('div', { className: 'thanks-big' }, 'ありがとう！'), el('div', { className: 'thanks-sub' }, 'まもなく スタート'));
}
