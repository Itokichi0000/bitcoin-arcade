// 左右のパネル（DOM）。左＝タイトル・スコア・ビットコインの年表、右＝あそびかた（絵で）。
// ゲーム枠（Phaser）の外側なので、文字はくっきり大きく出せる。
import { bittyUrl, colors, el, fonts } from '@bg/ui';
import { EVENTS, FIRST_YEAR, LAST_YEAR } from './timeline';

export type HowToIcon = 'button' | 'gap' | 'legend' | 'stand' | 'jump' | 'flap' | 'handsup';

export interface HowToStep {
  icon: HowToIcon;
  text: string;
  // 身振り（meta.gestures）の版だけ：true＝カメラが使えるときだけ出す ／ false＝カメラが使えないときだけ出す
  gesture?: boolean;
}

const CSS = `
.zb-root{position:absolute;inset:0;display:flex;overflow:hidden;color:#fff;
  background:
    radial-gradient(ellipse at 50% 120%, rgba(247,147,26,.18), transparent 60%),
    repeating-linear-gradient(0deg, rgba(255,255,255,.035) 0 1px, transparent 1px 9vh),
    repeating-linear-gradient(90deg, rgba(255,255,255,.035) 0 1px, transparent 1px 9vh),
    linear-gradient(180deg,#0e1b3d,#0b1530 55%,#081024);}
.zb-panel{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2.4vh;padding:3vh 2.2vw;position:relative}
.zb-panel.zb-right{padding:9.5vh 2.2vw;gap:2vh}
.zb-card{width:100%;max-width:56vh;box-sizing:border-box;border-radius:2.4vh;padding:2.2vh 2.4vh;
  background:linear-gradient(180deg,rgba(255,255,255,.08),rgba(255,255,255,.03));
  border:.3vh solid rgba(247,147,26,.45);box-shadow:0 1.2vh 3vh rgba(0,0,0,.35), inset 0 .2vh 0 rgba(255,255,255,.08)}
.zb-label{font:800 2.6vh ${fonts.body};color:#c9d3ee;letter-spacing:.1em}
.zb-logo{display:flex;align-items:center;gap:1.6vh}
.zb-logo img{height:9vh;filter:drop-shadow(0 .6vh 0 rgba(0,0,0,.35))}
.zb-title{font:7vh ${fonts.retro};color:${colors.orange};line-height:1;text-shadow:0 .5vh 0 #6b3500}
.zb-score{font:15vh ${fonts.retro};color:${colors.orangeLight};line-height:1;text-shadow:0 .7vh 0 #6b3500}
.zb-best{font:800 2.6vh ${fonts.body};color:#c9d3ee}
.zb-best b{font:3.4vh ${fonts.retro};color:#fff;margin-left:.6vh}
.zb-year{font:7.2vh ${fonts.retro};line-height:1;color:#fff}
.zb-year small{font:800 3vh ${fonts.body};margin-left:.6vh;color:#c9d3ee}
.zb-ev{word-break:keep-all;overflow-wrap:anywhere;font:800 2.8vh ${fonts.body};line-height:1.35;min-height:8vh;display:flex;align-items:center;justify-content:center;text-align:center;color:#fff}
.zb-track{position:relative;height:5vh;margin:1.2vh .6vh 0}
.zb-rail{position:absolute;left:0;right:0;top:2.1vh;height:.8vh;border-radius:.4vh;background:rgba(255,255,255,.14)}
.zb-fill{position:absolute;left:0;top:2.1vh;height:.8vh;border-radius:.4vh;background:linear-gradient(90deg,#c46f00,${colors.orange},#ffd23f);width:0;transition:width .35s cubic-bezier(.3,1.4,.5,1)}
.zb-dot{position:absolute;top:2.5vh;width:1.4vh;height:1.4vh;margin:-.7vh 0 0 -.7vh;border-radius:50%;background:#33406a;border:.25vh solid #0b1530;transition:background .3s,transform .3s}
.zb-dot.on{background:#ffd23f;transform:scale(1.25)}
.zb-head{position:absolute;top:-.6vh;height:4.6vh;margin-left:-2.7vh;transition:left .35s cubic-bezier(.3,1.4,.5,1);filter:drop-shadow(0 .3vh 0 rgba(0,0,0,.4))}
.zb-ends{display:flex;justify-content:space-between;font:2.2vh ${fonts.retro};color:#8a94b0;margin-top:.4vh}
.zb-zone{font:800 2.4vh ${fonts.body};color:#ffd9a0;margin-top:1vh;text-align:center}
.zb-remain{font:5vh ${fonts.retro};color:#fff;min-height:5.6vh}
.zb-remain.low{color:#ff8a76}
.zb-how{display:flex;align-items:center;gap:2.2vh;padding:1.6vh 2.2vh}
.zb-how svg{flex:0 0 auto;width:13vh;height:13vh}
.zb-how div{word-break:keep-all;font:800 3.3vh ${fonts.body};line-height:1.35;white-space:pre-line;text-align:left}
.zb-h{font:800 4.4vh ${fonts.body};letter-spacing:.12em;display:flex;align-items:center;gap:1.2vh}
.zb-h::before,.zb-h::after{content:"";width:5vh;height:.4vh;border-radius:.2vh;background:${colors.orange}}
.zb-cam{display:none;position:relative;width:100%;max-width:56vh;aspect-ratio:16/9;border-radius:2.4vh;overflow:hidden;border:.4vh solid ${colors.orange};background:#000;box-shadow:0 1.2vh 3vh rgba(0,0,0,.35)}
@keyframes zb-pulse{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-.8vh) scale(1.06)}}
.zb-hint{position:absolute;left:0;right:0;bottom:21%;display:flex;flex-direction:column;align-items:center;gap:1vh;pointer-events:none;visibility:hidden}
.zb-hint span{font:800 4.8vh ${fonts.body};color:#fff;padding:1vh 3vh;border-radius:5vh;background:rgba(19,32,61,.82);border:.35vh solid ${colors.orange};animation:zb-pulse 1.1s ease-in-out infinite;white-space:nowrap}
.zb-hint svg{width:12vh;height:12vh;animation:zb-pulse 1.1s ease-in-out infinite}
.zb-overlay{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:2vh;background:rgba(11,21,48,.8);text-align:center;z-index:2}
`;

const SVG: Record<HowToIcon, string> = {
  button: `<svg viewBox="0 0 120 120"><rect x="6" y="62" width="72" height="34" rx="9" fill="#e9edf7" stroke="#0b1530" stroke-width="4"/><rect x="12" y="66" width="60" height="22" rx="6" fill="#fff"/><text x="42" y="84" font-size="15" font-weight="800" text-anchor="middle" fill="#0b1530" font-family="sans-serif">SPACE</text><circle cx="92" cy="44" r="22" fill="#f7931a" stroke="#0b1530" stroke-width="4"/><circle cx="92" cy="40" r="16" fill="#ffb648"/><text x="92" y="51" font-size="24" font-weight="900" text-anchor="middle" fill="#0b1530" font-family="sans-serif">A</text><path d="M30 46 l0 -22 M20 32 l10 -10 l10 10" stroke="#ffd23f" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  gap: `<svg viewBox="0 0 120 120"><rect x="70" y="0" width="30" height="34" fill="#ec4f3d" stroke="#4a0f0a" stroke-width="3"/><rect x="83" y="34" width="4" height="12" fill="#4a0f0a"/><rect x="83" y="78" width="4" height="12" fill="#0b3a22"/><rect x="70" y="90" width="30" height="30" fill="#2fc677" stroke="#0b3a22" stroke-width="3"/><path d="M8 78 Q 40 40 92 62" stroke="#ffd23f" stroke-width="4" stroke-dasharray="6 6" fill="none"/><circle cx="28" cy="62" r="14" fill="#f7931a" stroke="#3a1a05" stroke-width="3"/><circle cx="33" cy="58" r="3" fill="#0b1530"/></svg>`,
  legend: `<svg viewBox="0 0 120 120"><rect x="26" y="22" width="4" height="80" fill="#0b3a22"/><rect x="14" y="36" width="28" height="48" rx="3" fill="#2fc677" stroke="#0b3a22" stroke-width="3"/><path d="M28 18 l0 -12 M20 14 l8 -8 l8 8" stroke="#2fc677" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><rect x="88" y="18" width="4" height="84" fill="#4a0f0a"/><rect x="76" y="30" width="28" height="52" rx="3" fill="#ec4f3d" stroke="#4a0f0a" stroke-width="3"/><path d="M90 104 l0 12 M82 108 l8 8 l8 -8" stroke="#ec4f3d" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  stand: `<svg viewBox="0 0 120 120"><rect x="18" y="104" width="84" height="9" rx="3" fill="#f7931a"/><circle cx="60" cy="22" r="12" fill="#ffd9a0" stroke="#0b1530" stroke-width="3"/><path d="M60 36 L60 72 M60 44 L42 62 M60 44 L78 62 M60 72 L48 102 M60 72 L72 102" stroke="#fff" stroke-width="8" stroke-linecap="round" fill="none"/></svg>`,
  jump: `<svg viewBox="0 0 120 120"><rect x="18" y="108" width="84" height="8" rx="3" fill="#f7931a" opacity=".55"/><circle cx="60" cy="14" r="11" fill="#ffd9a0" stroke="#0b1530" stroke-width="3"/><path d="M60 27 L60 60 M60 34 L40 18 M60 34 L80 18 M60 60 L46 78 L50 92 M60 60 L74 78 L70 92" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M30 96 l-8 6 M90 96 l8 6 M60 98 l0 6" stroke="#ffd23f" stroke-width="5" stroke-linecap="round"/></svg>`,
  // 両腕を鳥の羽のように「ばさっ」。腕（オレンジの羽つき）が すばやく下りて ゆっくり上がる
  flap: `<svg viewBox="0 0 120 120"><g stroke="#ffd23f" stroke-width="4" stroke-linecap="round" fill="none" opacity=".9"><path d="M12 30 Q 4 56 18 80"/><path d="M108 30 Q 116 56 102 80"/><path d="M22 86 l-6 8 M98 86 l6 8"/></g><circle cx="60" cy="22" r="12" fill="#ffd9a0" stroke="#0b1530" stroke-width="3"/><path d="M60 36 L60 74 M60 74 L50 104 M60 74 L70 104" stroke="#fff" stroke-width="8" stroke-linecap="round" fill="none"/><g><path d="M54 44 L18 44" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="M50 46 Q 34 64 16 50 Q 30 54 50 46 Z" fill="#f7931a" stroke="#6b3500" stroke-width="2.5" stroke-linejoin="round"/><animateTransform attributeName="transform" type="rotate" values="32 54 44;-52 54 44;-52 54 44;32 54 44" keyTimes="0;.22;.42;1" dur="1.1s" repeatCount="indefinite"/></g><g><path d="M66 44 L102 44" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="M70 46 Q 86 64 104 50 Q 90 54 70 46 Z" fill="#f7931a" stroke="#6b3500" stroke-width="2.5" stroke-linejoin="round"/><animateTransform attributeName="transform" type="rotate" values="-32 66 44;52 66 44;52 66 44;-32 66 44" keyTimes="0;.22;.42;1" dur="1.1s" repeatCount="indefinite"/></g></svg>`,
  // りょうてを あげる（コンティニュー）
  handsup: `<svg viewBox="0 0 120 120"><circle cx="60" cy="40" r="12" fill="#ffd9a0" stroke="#0b1530" stroke-width="3"/><path d="M60 54 L60 88 M60 88 L50 114 M60 88 L70 114 M60 60 L36 30 L32 10 M60 60 L84 30 L88 10" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M20 22 l-8 -6 M100 22 l8 -6 M24 8 l-6 -6 M96 8 l6 -6" stroke="#ffd23f" stroke-width="5" stroke-linecap="round"/></svg>`,
};

export function iconSvg(icon: HowToIcon): string {
  return SVG[icon];
}

function svgEl(icon: HowToIcon): Element {
  const t = document.createElement('template');
  t.innerHTML = SVG[icon];
  return t.content.firstElementChild!;
}

export interface Panels {
  root: HTMLElement;
  gameBox: HTMLElement;
  camBox: HTMLElement;
  overlay: HTMLElement;
  hint: HTMLElement;
  left: HTMLElement;
  right: HTMLElement;
  setScore(n: number): void;
  setBest(n: number | null): void;
  setYear(year: number): void;
  setZone(name: string): void;
  setRemain(text: string, low: boolean): void;
  showHint(text: string | null, icon?: HowToIcon): void;
  // 身振りの版：カメラが使えるかどうかで、あそびかたのカードを出し分ける
  setGesture(on: boolean): void;
}

const YEARS = LAST_YEAR - FIRST_YEAR;

export function buildPanels(title: string, howTo: HowToStep[]): Panels {
  const style = el('style', { textContent: CSS });

  // ---- left: logo, score, timeline ----
  const logo = el(
    'div',
    { className: 'zb-logo' },
    el('img', { src: bittyUrl, alt: '' }),
    el('div', { className: 'zb-title', style: { fontSize: title.length > 12 ? '4.6vh' : '7vh' } }, title),
  );
  const score = el('div', { className: 'zb-score' }, '0');
  const bestNum = el('b', {}, '-');
  const best = el('div', { className: 'zb-best', style: { visibility: 'hidden' } }, 'きょうの 1い', bestNum);
  const remain = el('div', { className: 'zb-remain' });
  const scoreCard = el(
    'div',
    { className: 'zb-card', style: { textAlign: 'center' } },
    el('div', { className: 'zb-label' }, 'くぐった かず'),
    score,
    best,
  );

  const yearNum = el('span', {}, String(FIRST_YEAR));
  const year = el('div', { className: 'zb-year' }, yearNum, el('small', {}, 'ねん'));
  const ev = el('div', { className: 'zb-ev' });
  // 出来事：いちばん新しい出来事を、その年といっしょに出す
  const setEv = (y: number) => ev.replaceChildren(el('div', {}, el('div', { style: { font: `2.2vh ${fonts.retro}`, color: '#ffd9a0' } }, `${y}ねん`), EVENTS[y] ?? ''));
  setEv(FIRST_YEAR);
  const fill = el('div', { className: 'zb-fill' });
  const head = el('img', { className: 'zb-head', src: bittyUrl, alt: '' });
  const track = el('div', { className: 'zb-track' }, el('div', { className: 'zb-rail' }), fill);
  const dots: Record<number, HTMLElement> = {};
  for (const y of Object.keys(EVENTS).map(Number)) {
    const d = el('div', { className: 'zb-dot', style: { left: `${((y - FIRST_YEAR) / YEARS) * 100}%` } });
    dots[y] = d;
    track.append(d);
  }
  track.append(head);
  const zone = el('div', { className: 'zb-zone' });
  const timeCard = el(
    'div',
    { className: 'zb-card', style: { textAlign: 'center' } },
    el('div', { className: 'zb-label' }, 'ビットコインの れきし'),
    year,
    ev,
    track,
    el('div', { className: 'zb-ends' }, el('span', {}, String(FIRST_YEAR)), el('span', {}, String(LAST_YEAR))),
    zone,
  );
  const left = el('div', { className: 'zb-panel' }, logo, scoreCard, timeCard, remain);

  // ---- right: how to play, camera preview ----
  // 右上・右下の端（約 360×90px）はシェルの「Esc ながおし」「えいぞうは ほぞんしません」が重なるので あけておく（zb-right の上下の余白）
  const right = el('div', { className: 'zb-panel zb-right' }, el('div', { className: 'zb-h' }, 'あそびかた'));
  const gestureCards: { card: HTMLElement; when: boolean }[] = [];
  for (const s of howTo) {
    const card = el('div', { className: 'zb-card zb-how' }, svgEl(s.icon), el('div', {}, s.text));
    if (s.gesture !== undefined) {
      gestureCards.push({ card, when: s.gesture });
      card.style.display = s.gesture ? 'none' : 'flex';
    }
    right.append(card);
  }
  const camBox = el('div', { className: 'zb-cam' });
  right.append(camBox);

  // ---- game box with hint and overlay ----
  const hintText = el('span');
  const hint = el('div', { className: 'zb-hint' }, hintText);
  const overlay = el('div', { className: 'zb-overlay' });
  const gameBox = el(
    'div',
    { style: { position: 'relative', height: '100%', aspectRatio: '9 / 16', maxWidth: '100%', flex: '0 0 auto', boxShadow: '0 0 6vh rgba(0,0,0,.6)' } },
    hint,
    overlay,
  );
  const root = el('div', { className: 'zb-root' }, style, left, gameBox, right);

  let shownYear = FIRST_YEAR;
  // 光らせる（レイアウトを強制せず、枠の色と大きさだけをアニメーション）
  const flash = (e: HTMLElement) => {
    e.animate(
      [
        { borderColor: '#ffd23f', transform: 'scale(1.035)' },
        { borderColor: 'rgba(247,147,26,.45)', transform: 'scale(1)' },
      ],
      { duration: 700, easing: 'cubic-bezier(.2,1.4,.5,1)' },
    );
  };
  let remainText = '';

  return {
    root,
    gameBox,
    camBox,
    overlay,
    hint,
    left,
    right,
    setScore(n) {
      score.textContent = String(n);
      score.animate([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
    },
    setBest(n) {
      best.style.visibility = n && n > 0 ? 'visible' : 'hidden';
      bestNum.textContent = n ? String(n) : '-';
    },
    setYear(y) {
      const p = Math.max(0, Math.min(1, (y - FIRST_YEAR) / YEARS)) * 100;
      fill.style.width = `${p}%`;
      head.style.left = `${p}%`;
      for (const [k, d] of Object.entries(dots)) d.classList.toggle('on', Number(k) <= y);
      yearNum.textContent = String(y);
      if (y === shownYear) return;
      const up = y > shownYear;
      shownYear = y;
      if (!up) {
        const last = Object.keys(EVENTS).map(Number).filter((k) => k <= y).pop();
        if (last) setEv(last);
        return;
      }
      year.animate([{ transform: 'scale(1.25)', color: '#ffd23f' }, { transform: 'scale(1)', color: '#fff' }], { duration: 400, easing: 'ease-out' });
      if (EVENTS[y]) {
        setEv(y);
        ev.animate([{ opacity: 0, transform: 'translateY(1vh)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'ease-out' });
        flash(timeCard);
      }
    },
    setZone(name) {
      zone.textContent = name ? `📍 ${name}` : '';
    },
    setRemain(text, low) {
      if (text === remainText) return;
      remainText = text;
      remain.textContent = text;
      remain.classList.toggle('low', low);
    },
    setGesture(on) {
      for (const g of gestureCards) g.card.style.display = g.when === on ? 'flex' : 'none';
    },
    showHint(text, icon) {
      hintText.textContent = text ?? '';
      hint.querySelector('svg')?.remove();
      if (text && icon) hint.prepend(svgEl(icon));
      hint.style.visibility = text ? 'visible' : 'hidden';
    },
  };
}
