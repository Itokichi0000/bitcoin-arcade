// 画面の上にかぶせる表示（DOM）。three は使わない。
// デザイン：夕暮れの戦場の「野戦無線」。琥珀色（#ffae55）の細い線と、斜めに切った黒いパネル。
// 宇宙人側の警告は酸の黄緑、被弾・危険は さんご色。2m 先から読める大きさ（1920×1080 基準で数字 64px 以上）。
// 右上・右下の端（各 360×90px）はシェルの表示が重なるのであける。
import { el, fonts } from '@bg/ui';
import bittyIdle from '../../../packages/ui/assets/bitty3d/front-idle.webp';
import bittyHappy from '../../../packages/ui/assets/bitty3d/front-happy.webp';
import bittySurprised from '../../../packages/ui/assets/bitty3d/front-surprised.webp';
import bittyHurt from '../../../packages/ui/assets/bitty3d/front-hurt.webp';
import { weaponIconSvg } from './models';
import { STAGE_NAMES, WEAPON, type WeaponId } from './rules';

for (const u of [bittyIdle, bittyHappy, bittySurprised, bittyHurt]) new Image().src = u;

export const fmt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const svgUrl = (s: string) => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}")`;
const u = (n: number) => `calc(${n} * var(--u))`;

const AMBER = '#ffae55';
const AMBER_HI = '#ffd9a0';
const ACID = '#c8ff2e';
const CORAL = '#ff4a1f'; // NEON_RED（危険・被弾）
const INK = 'rgba(14,26,28,0.74)'; // HUD_INK

const CSS = `
.es-hud{position:absolute;inset:0;pointer-events:none;overflow:hidden;font-family:${fonts.body};color:#F4EFE6;user-select:none;z-index:2;-webkit-font-smoothing:antialiased}
.es-hud *{box-sizing:border-box}
.es-num{font-family:${fonts.body};font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.es-panel{background:${INK};clip-path:polygon(0 0,calc(100% - ${u(18)}) 0,100% ${u(18)},100% 100%,${u(18)} 100%,0 calc(100% - ${u(18)}));border-left:${u(4)} solid ${AMBER}}
.es-label{font:800 ${u(22)} ${fonts.body};letter-spacing:.18em;color:${AMBER};opacity:.9}
.es-score{position:absolute;left:${u(36)};top:${u(26)};padding:${u(10)} ${u(30)} ${u(12)} ${u(22)};min-width:${u(430)}}
.es-score .v{font-size:${u(76)};line-height:1;text-shadow:0 0 ${u(18)} rgba(255,174,85,.45)}
.es-combo{display:flex;align-items:baseline;gap:${u(12)};height:${u(46)};margin-top:${u(4)}}
.es-combo .m{font:800 ${u(42)} ${fonts.body};color:${AMBER_HI}}
.es-combo .c{font:800 ${u(24)} ${fonts.body};color:${AMBER}}
.es-combo .bar{flex:1;height:${u(6)};background:rgba(255,255,255,.12);align-self:center}
.es-combo .bar i{display:block;height:100%;background:${AMBER};transform-origin:left}
.es-shield{position:absolute;left:${u(36)};top:${u(212)};padding:${u(10)} ${u(20)} ${u(14)} ${u(22)};width:${u(560)}}
.es-shield .segs{display:flex;gap:${u(5)};margin-top:${u(8)};height:${u(34)};transform:skewX(-18deg)}
.es-shield .segs i{flex:1;background:${AMBER};box-shadow:0 0 ${u(10)} rgba(255,174,85,.5);transition:background .2s,opacity .2s}
.es-shield .segs i.off{background:rgba(255,255,255,.08);box-shadow:none}
.es-shield.low .segs i:not(.off){background:${CORAL};box-shadow:0 0 ${u(14)} ${CORAL};animation:es-blink .5s steps(2) infinite}
.es-shield .row{display:flex;justify-content:space-between;align-items:baseline}
.es-shield .pct{font:800 ${u(34)} ${fonts.body}}
@keyframes es-blink{50%{opacity:.45}}
.es-prog{position:absolute;left:50%;top:${u(28)};transform:translateX(-50%);display:flex;align-items:center;gap:${u(10)};padding:${u(10)} ${u(26)};background:${INK};clip-path:polygon(${u(16)} 0,calc(100% - ${u(16)}) 0,100% 50%,calc(100% - ${u(16)}) 100%,${u(16)} 100%,0 50%)}
.es-prog .st{font:800 ${u(28)} ${fonts.body};color:rgba(255,255,255,.45);display:flex;align-items:center;gap:${u(8)};white-space:nowrap}
.es-prog .st b{display:inline-grid;place-items:center;width:${u(40)};height:${u(40)};border:${u(3)} solid currentColor;transform:rotate(45deg)}
.es-prog .st b span{transform:rotate(-45deg);font-size:${u(22)}}
.es-prog .st.on{color:${AMBER_HI};text-shadow:0 0 ${u(12)} ${AMBER}}
.es-prog .st.done{color:${AMBER}}
.es-prog .st.boss.on{color:${ACID};text-shadow:0 0 ${u(14)} ${ACID}}
.es-prog .ln{width:${u(70)};height:${u(4)};background:rgba(255,255,255,.18);position:relative}
.es-prog .ln i{position:absolute;inset:0;background:${AMBER};transform-origin:left}
.es-boss{position:absolute;left:50%;top:${u(104)};transform:translateX(-50%);width:${u(820)};display:none;text-align:center}
.es-boss .name{font:800 ${u(30)} ${fonts.body};letter-spacing:.2em;color:${ACID};text-shadow:0 0 ${u(12)} ${ACID},0 ${u(2)} 0 #000}
.es-boss .bar{height:${u(22)};margin-top:${u(6)};background:rgba(0,0,0,.6);border:${u(2)} solid ${ACID};position:relative;transform:skewX(-18deg)}
.es-boss .bar i{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#7bbf10,${ACID});transition:width .15s}
.es-boss .bar s{position:absolute;left:0;top:0;bottom:0;background:#fff;opacity:.6;transition:width .6s .25s}
.es-boss .pods{display:flex;justify-content:center;gap:${u(14)};margin-top:${u(8)}}
.es-boss .pods i{width:${u(26)};height:${u(26)};border-radius:50%;border:${u(3)} solid ${ACID};background:transparent}
.es-boss .pods i.open{background:${ACID};box-shadow:0 0 ${u(14)} ${ACID};animation:es-blink .4s steps(2) infinite}
.es-boss .pods i.dead{border-color:rgba(255,255,255,.25);background:rgba(255,255,255,.08)}
.es-weap{position:absolute;left:${u(36)};bottom:${u(36)};display:flex;align-items:stretch;gap:${u(14)}}
.es-weap .card{padding:${u(12)} ${u(24)} ${u(14)} ${u(18)};min-width:${u(360)};display:flex;gap:${u(16)};align-items:center}
.es-weap .ic{width:${u(84)};height:${u(84)};background-size:contain;background-repeat:no-repeat;background-position:center;flex:none}
.es-weap .nm{font:800 ${u(40)} ${fonts.body};line-height:1.15}
.es-weap .tm{height:${u(10)};margin-top:${u(8)};background:rgba(255,255,255,.12);width:${u(220)}}
.es-weap .tm i{display:block;height:100%;transform-origin:left}
.es-bomb{padding:${u(12)} ${u(22)} ${u(12)} ${u(18)};display:flex;flex-direction:column;justify-content:center}
.es-bomb .slots{display:flex;gap:${u(10)};margin-top:${u(6)}}
.es-bomb .slots i{width:${u(52)};height:${u(52)};border-radius:50%;border:${u(3)} solid rgba(255,174,85,.35);position:relative;overflow:hidden}
.es-bomb .slots i.full{border-color:${AMBER};background:radial-gradient(circle at 40% 35%,#fff3dd,${AMBER} 45%,#a34d00);box-shadow:0 0 ${u(14)} ${AMBER}}
.es-bomb .slots i u{position:absolute;left:0;right:0;bottom:0;background:rgba(255,174,85,.35)}
.es-bomb .how{font:800 ${u(22)} ${fonts.body};color:${AMBER_HI};margin-top:${u(6)};white-space:nowrap}
.es-radio{position:absolute;left:${u(700)};bottom:${u(36)};transform:translate(0,${u(30)});opacity:0;transition:opacity .25s,transform .25s;display:flex;align-items:center;gap:${u(16)};padding:${u(10)} ${u(34)} ${u(10)} ${u(12)};max-width:${u(820)}}
.es-radio.on{opacity:1;transform:translate(0,0)}
.es-radio .pic{width:${u(104)};height:${u(104)};flex:none;background-size:142%;background-position:50% 79%;background-repeat:no-repeat;border:${u(3)} solid ${AMBER};background-color:#1d130b;position:relative;overflow:hidden}
.es-radio .pic::after{content:'';position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.25) 0 ${u(2)},transparent ${u(2)} ${u(5)})}
.es-radio .who{font:800 ${u(20)} ${fonts.body};letter-spacing:.2em;color:${AMBER}}
.es-radio .txt{font:800 ${u(36)} ${fonts.body};line-height:1.4}
.es-tgt{position:absolute;left:0;top:0;width:${u(100)};height:${u(100)};display:none;will-change:transform}
.es-tgt .br{position:absolute;inset:0;animation:esTgt .7s ease-in-out infinite alternate}
.es-tgt .lb{position:absolute;left:50%;top:100%;transform:translate(-50%,${u(6)});white-space:nowrap;font:900 ${u(30)} ${fonts.body};color:${ACID};letter-spacing:.08em;text-shadow:0 0 ${u(10)} rgba(0,0,0,.9),0 ${u(2)} ${u(2)} #000}
@keyframes esTgt{from{transform:scale(1)}to{transform:scale(1.18)}}
.es-cross{position:absolute;left:0;top:0;width:${u(150)};height:${u(150)};will-change:transform;display:none}
.es-cross svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible;transition:transform .08s}
.es-cross .hit{position:absolute;inset:${u(34)};opacity:0}
.es-banner{position:absolute;left:0;right:0;top:34%;text-align:center;display:none}
.es-banner .t{font:900 ${u(118)} ${fonts.body};letter-spacing:.06em;line-height:1.1;text-shadow:0 ${u(6)} 0 rgba(0,0,0,.6),0 0 ${u(30)} rgba(255,174,85,.6)}
.es-banner .s{font:800 ${u(46)} ${fonts.body};color:${AMBER_HI};margin-top:${u(8)};text-shadow:0 ${u(3)} 0 #000}
.es-banner .bandT,.es-banner .bandB{height:${u(10)};margin:${u(14)} auto;width:70%;background:repeating-linear-gradient(-45deg,${AMBER} 0 ${u(18)},transparent ${u(18)} ${u(36)});animation:es-slide 0.6s linear infinite}
.es-banner.warn .t{color:${ACID};text-shadow:0 ${u(6)} 0 rgba(0,0,0,.6),0 0 ${u(36)} ${ACID}}
.es-banner.warn .bandT,.es-banner.warn .bandB{background:repeating-linear-gradient(-45deg,${ACID} 0 ${u(18)},transparent ${u(18)} ${u(36)})}
@keyframes es-slide{to{background-position:${u(51)} 0}}
.es-count{position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);font:900 ${u(220)} ${fonts.body};color:#fff;text-shadow:0 0 ${u(40)} ${AMBER},0 ${u(8)} 0 rgba(0,0,0,.6);display:none}
.es-float{position:absolute;left:0;top:0;font:900 ${u(38)} ${fonts.body};white-space:nowrap;text-shadow:0 ${u(3)} 0 rgba(0,0,0,.8);will-change:transform,opacity}
.es-multi{position:absolute;left:50%;top:24%;transform:translate(-50%,-50%);text-align:center;opacity:0}
.es-multi .a{font:900 ${u(84)} ${fonts.body};color:${AMBER_HI};text-shadow:0 0 ${u(24)} ${AMBER},0 ${u(5)} 0 #000;font-style:italic}
.es-multi .b{font:800 ${u(40)} ${fonts.body};color:#fff;text-shadow:0 ${u(3)} 0 #000}
.es-pickupMsg{position:absolute;left:50%;top:62%;transform:translate(-50%,-50%);font:900 ${u(64)} ${fonts.body};color:${AMBER_HI};text-shadow:0 0 ${u(20)} ${AMBER},0 ${u(4)} 0 #000;opacity:0;white-space:nowrap}
.es-modal{position:absolute;inset:0;display:none;place-items:center;background:radial-gradient(ellipse at center,rgba(10,6,4,.55),rgba(10,6,4,.85));pointer-events:auto;z-index:5}
.es-box{background:linear-gradient(180deg,rgba(28,18,12,.96),rgba(12,8,6,.96));border:${u(3)} solid ${AMBER};padding:${u(36)} ${u(64)};text-align:center;clip-path:polygon(0 0,calc(100% - ${u(36)}) 0,100% ${u(36)},100% 100%,${u(36)} 100%,0 calc(100% - ${u(36)}));box-shadow:0 0 ${u(60)} rgba(255,120,40,.25)}
.es-btn{font:800 ${u(46)} ${fonts.body};padding:${u(20)} ${u(50)};border:none;cursor:pointer;clip-path:polygon(${u(14)} 0,100% 0,calc(100% - ${u(14)}) 100%,0 100%);color:#1a0f06;background:${AMBER};transition:transform .1s}
.es-btn.sub{background:#cfc6bd}
.es-btn small{display:block;font-size:${u(24)};opacity:.75;margin-top:${u(4)}}
.es-howto{position:absolute;inset:0;display:grid;place-items:center;background:linear-gradient(180deg,rgba(8,5,4,.35),rgba(8,5,4,.75));z-index:4}
.es-howto h1{font:900 ${u(110)} ${fonts.body};margin:0;color:${AMBER_HI};letter-spacing:.04em;text-shadow:0 0 ${u(30)} ${AMBER},0 ${u(6)} 0 #000;font-style:italic}
.es-howto .sub{font:800 ${u(40)} ${fonts.body};margin:${u(4)} 0 ${u(26)};text-shadow:0 ${u(3)} 0 #000}
.es-howto .cols{display:flex;gap:${u(30)};justify-content:center}
.es-howto .col{padding:${u(18)} ${u(26)} ${u(22)}}
.es-howto .col h2{margin:0 0 ${u(12)};font:800 ${u(30)} ${fonts.body};letter-spacing:.2em;color:${AMBER}}
.es-howto .steps{display:flex;gap:${u(22)}}
.es-howto .step{width:${u(250)};text-align:center}
.es-howto .step .ic{width:${u(180)};height:${u(180)};margin:0 auto;background-size:contain;background-repeat:no-repeat;background-position:center}
.es-howto .step p{margin:${u(8)} 0 0;font:800 ${u(30)} ${fonts.body};line-height:1.45;white-space:pre-line;word-break:keep-all}
.es-howto .bar{width:${u(700)};height:${u(8)};margin:${u(26)} auto 0;background:rgba(255,255,255,.15)}
.es-howto .bar i{display:block;height:100%;background:${AMBER};transform-origin:left}
.es-lost{position:absolute;inset:0;display:none;place-items:center;background:rgba(6,4,3,.55);z-index:6;font:900 ${u(72)} ${fonts.body};text-shadow:0 ${u(4)} 0 #000;color:${AMBER_HI}}
.es-cam{position:absolute;right:${u(30)};bottom:${u(110)};z-index:3;padding:${u(8)};background:${INK};border:${u(3)} solid ${AMBER}}
.es-cam .v{position:relative;width:${u(300)};height:${u(225)};overflow:hidden;background:#000}
.es-cam .lb{font:800 ${u(24)} ${fonts.body};text-align:center;margin-top:${u(6)};color:${AMBER_HI};white-space:nowrap}
.es-hand{position:absolute;left:0;top:0;width:${u(110)};height:${u(110)};margin:${u(-55)} 0 0 ${u(-55)};border-radius:50%;display:none;z-index:8;border:${u(5)} solid #fff;box-shadow:0 0 ${u(20)} ${AMBER}}
.es-result .rows{margin:${u(16)} auto 0;max-width:${u(760)}}
.es-result .row{display:flex;justify-content:space-between;gap:${u(60)};font:800 ${u(36)} ${fonts.body};padding:${u(6)} ${u(10)};border-bottom:${u(2)} solid rgba(255,174,85,.18);opacity:0;transform:translateX(${u(-20)});transition:opacity .25s,transform .25s}
.es-result .row.on{opacity:1;transform:none}
.es-result .row b{color:${AMBER_HI}}
.es-result .score{font:900 ${u(120)} ${fonts.body};line-height:1;color:#fff;text-shadow:0 0 ${u(30)} ${AMBER}}
.es-result .rank{display:inline-block;margin-top:${u(14)};padding:${u(8)} ${u(40)};background:${AMBER};color:#1a0f06;font:800 ${u(38)} ${fonts.body};clip-path:polygon(${u(14)} 0,100% 0,calc(100% - ${u(14)}) 100%,0 100%)}
.es-result .pos{font:800 ${u(44)} ${fonts.body};color:${ACID};margin-top:${u(12)};min-height:${u(56)};opacity:0;transition:opacity .3s;text-shadow:0 ${u(3)} 0 #000}
.es-result .next{font:800 ${u(26)} ${fonts.body};color:rgba(255,255,255,.6);margin-top:${u(6)}}
@media (prefers-reduced-motion: reduce){.es-hud *{animation:none!important;transition:none!important}}
`;

// ---- 説明の絵（SVG） ----
const FIG = (arms: string, extra = '', hl = AMBER) =>
  svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${extra}` +
      `<g stroke="#120b07" stroke-width="18" stroke-linecap="round" fill="none"><path d="M100 82 v60 M76 84 h48 M100 142 l-20 46 M100 142 l20 46"/>${arms.replace(/S/g, '#120b07')}</g>` +
      `<g stroke="#f4ece4" stroke-width="10" stroke-linecap="round" fill="none"><path d="M100 82 v60 M76 84 h48 M100 142 l-20 46 M100 142 l20 46"/>${arms.replace(/S/g, '#f4ece4')}</g>` +
      `<circle cx="100" cy="54" r="22" fill="${hl}" stroke="#120b07" stroke-width="6"/></svg>`,
  );
const bugIcon = (x = 100, y = 120, s = 1) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><ellipse cx="0" cy="0" rx="46" ry="26" fill="#2a2628" stroke="#120b07" stroke-width="5"/>` +
  `<path d="M-30 -8 q30 -22 60 0" stroke="${ACID}" stroke-width="5" fill="none"/><path d="M-20 6 q20 -12 40 0" stroke="${ACID}" stroke-width="4" fill="none"/>` +
  `<g fill="${CORAL}"><circle cx="34" cy="-6" r="6"/><circle cx="42" cy="4" r="5"/><circle cx="28" cy="6" r="4"/></g>` +
  `<g stroke="#120b07" stroke-width="5" fill="none" stroke-linecap="round"><path d="M-20 18 l-14 22 M0 22 l-4 26 M20 18 l12 24 M-24 -18 l-20 -24 M20 -20 l22 -26"/></g></g>`;
export const ICON = {
  aim: FIG(
    `<path d="M76 84 l-14 50" stroke="S"/><path d="M124 84 l42 -28" stroke="S"/>`,
    `<g fill="none" stroke="${AMBER}" stroke-width="7"><circle cx="178" cy="30" r="15"/><path d="M178 6 v12 M178 42 v12 M154 30 h12 M190 30 h12"/></g>`,
  ),
  auto: svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${bugIcon(100, 110, 1.2)}` +
      `<g fill="none" stroke="#fff" stroke-width="7"><circle cx="100" cy="104" r="62" stroke="#120b07" stroke-width="16"/><circle cx="100" cy="104" r="62"/></g>` +
      `<g stroke="${AMBER}" stroke-width="8" stroke-linecap="round"><path d="M20 30 l24 20 M180 30 l-24 20 M100 8 v24"/></g></svg>`,
  ),
  bomb: FIG(
    `<path d="M76 84 l-20 -58" stroke="S"/><path d="M124 84 l30 30" stroke="S"/>`,
    `<g fill="none" stroke="${AMBER}" stroke-width="6"><circle cx="50" cy="20" r="14"/><circle cx="50" cy="20" r="30" stroke-dasharray="8 7"/></g>` +
      `<path d="M8 66 h184" stroke="${ACID}" stroke-width="4" stroke-dasharray="10 8"/>`,
  ),
  mouse: (which: 'move' | 'left' | 'right') => {
    const l = which === 'left' ? AMBER : '#f4ece4';
    const r = which === 'right' ? AMBER : '#f4ece4';
    const ex =
      which === 'move'
        ? `<g fill="${AMBER}"><path d="M10 100 l26 -18 v36z"/><path d="M190 100 l-26 -18 v36z"/><path d="M100 6 l-18 24 h36z"/><path d="M100 194 l-18 -24 h36z"/></g>`
        : which === 'left'
          ? `<g stroke="${AMBER}" stroke-width="6" stroke-linecap="round"><path d="M34 40 l-18 -10 M30 62 l-20 0 M38 22 l-10 -16"/></g>`
          : `<g fill="none" stroke="${AMBER}" stroke-width="6"><circle cx="164" cy="44" r="14"/><circle cx="164" cy="44" r="28" stroke-dasharray="8 7"/></g>`;
    return svgUrl(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${ex}<g stroke="#120b07" stroke-width="6">` +
        `<path d="M58 72 a42 42 0 0 1 40 -40 v58 h-40z" fill="${l}"/><path d="M102 32 a42 42 0 0 1 40 40 v18 h-40z" fill="${r}"/>` +
        `<path d="M58 90 h84 v40 a42 42 0 0 1 -84 0z" fill="#f4ece4"/></g></svg>`,
    );
  },
  keys: (label: string, wide = false) =>
    svgUrl(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="${wide ? 10 : 50}" y="60" width="${wide ? 180 : 100}" height="90" rx="14" fill="#f4ece4" stroke="#120b07" stroke-width="6"/>` +
        `<rect x="${wide ? 10 : 50}" y="136" width="${wide ? 180 : 100}" height="14" rx="6" fill="#bfb3a6"/>` +
        `<text x="100" y="118" font-family="sans-serif" font-weight="900" font-size="${label.length > 2 ? 34 : 54}" text-anchor="middle" fill="#120b07">${label}</text></svg>`,
    ),
  arrows: svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><g fill="#f4ece4" stroke="#120b07" stroke-width="5">` +
      `<rect x="70" y="30" width="60" height="60" rx="10"/><rect x="6" y="100" width="60" height="60" rx="10"/><rect x="70" y="100" width="60" height="60" rx="10"/><rect x="134" y="100" width="60" height="60" rx="10"/></g>` +
      `<g fill="#120b07"><path d="M100 46 l-14 22 h28z"/><path d="M22 130 l22 -14 v28z"/><path d="M100 144 l-14 -22 h28z"/><path d="M178 130 l-22 -14 v28z"/></g></svg>`,
  ),
  pickup: svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="40" y="70" width="120" height="70" rx="35" fill="#f7931a" stroke="#120b07" stroke-width="6"/>` +
      `<rect x="92" y="66" width="16" height="78" fill="#fff1d0" stroke="#120b07" stroke-width="4"/>` +
      `<g fill="none" stroke="#fff" stroke-width="7"><circle cx="100" cy="104" r="76" stroke="#120b07" stroke-width="15"/><circle cx="100" cy="104" r="76"/></g>` +
      `<g fill="${AMBER}"><path d="M30 20 l8 16 16 2 -12 12 4 16 -16 -8 -14 8 2 -16 -12 -12 16 -2z"/></g></svg>`,
  ),
  enemies: svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${bugIcon(70, 130, 0.9)}${bugIcon(140, 90, 0.7)}${bugIcon(150, 160, 0.6)}</svg>`),
};

function crossSvg(kind: WeaponId, lock: boolean): string {
  const c = lock ? CORAL : '#fff7ec';
  const glow = lock ? CORAL : AMBER;
  const sh = `<g stroke="#000" stroke-opacity=".55" stroke-width="9" fill="none" stroke-linecap="round">PATH</g><g stroke="${c}" stroke-width="4.5" fill="none" stroke-linecap="round" style="filter:drop-shadow(0 0 4px ${glow})">PATH</g>`;
  let p = '';
  if (kind === 'shotgun') p = `<circle cx="75" cy="75" r="56"/><path d="M75 8 v14 M75 128 v14 M8 75 h14 M128 75 h14"/>`;
  else if (kind === 'rocket') p = `<path d="M75 28 L122 75 L75 122 L28 75 Z"/><path d="M75 62 v26 M62 75 h26"/>`;
  else if (kind === 'laser') p = `<path d="M20 75 h36 M94 75 h36"/><circle cx="75" cy="75" r="10"/><path d="M75 30 v18 M75 102 v18"/>`;
  else p = `<path d="M75 30 v24 M75 96 v24 M30 75 h24 M96 75 h24"/><path d="M48 40 a42 42 0 0 0 -8 12 M102 40 a42 42 0 0 1 8 12 M48 110 a42 42 0 0 1 -8 -12 M102 110 a42 42 0 0 0 8 -12"/>`;
  return `<svg viewBox="0 0 150 150" xmlns="http://www.w3.org/2000/svg">${sh.replace(/PATH/g, p)}<circle cx="75" cy="75" r="3.5" fill="${c}"/></svg>`;
}

type PoseLm = { x: number; y: number; visibility: number }[];

export class Hud {
  root: HTMLElement;
  private style: HTMLStyleElement;
  private last: Record<string, string | number> = {};
  private scoreV: HTMLElement;
  private comboM: HTMLElement;
  private comboC: HTMLElement;
  private comboBar: HTMLElement;
  private comboWrap: HTMLElement;
  private shieldBox: HTMLElement;
  private shieldSegs: HTMLElement[] = [];
  private shieldPct: HTMLElement;
  private progSt: HTMLElement[] = [];
  private progLn: HTMLElement[] = [];
  private bossBox: HTMLElement;
  private bossBar: HTMLElement;
  private bossTrail: HTMLElement;
  private bossPods: HTMLElement;
  private weapIc: HTMLElement;
  private weapNm: HTMLElement;
  private weapTm: HTMLElement;
  private weapTmI: HTMLElement;
  private weapCard: HTMLElement;
  private bombSlots: HTMLElement[] = [];
  private bombHow: HTMLElement;
  private radioBox: HTMLElement;
  private radioPic: HTMLElement;
  private radioTxt: HTMLElement;
  private radioT = 0;
  private radioFull = '';
  private radioShown = 0;
  private cross: HTMLElement;
  private tgt!: HTMLElement;
  private tgtLabel!: HTMLElement;
  private crossSvgBox: HTMLElement;
  private crossHit: HTMLElement;
  private hitT = 0;
  private banner: HTMLElement;
  private bannerT = 0;
  private bannerDur = 0;
  private count: HTMLElement;
  private countT = 0;
  private multi: HTMLElement;
  private multiT = 0;
  private pickMsg: HTMLElement;
  private pickT = 0;
  private modal: HTMLElement;
  private lost: HTMLElement;
  private howto: HTMLElement | null = null;
  private howtoBar: HTMLElement | null = null;
  private floats: { el: HTMLElement; t: number; max: number; x: number; y: number; s: number }[] = [];
  private camBox: HTMLElement | null = null;
  private camCanvas: HTMLCanvasElement | null = null;
  private camLabel: HTMLElement | null = null;
  private hand: HTMLElement;
  private dwellBtns: { el: HTMLElement; cb: () => void; p: number }[] = [];
  private countEl: HTMLElement | null = null;
  private resultAnim: { el: HTMLElement; from: number; to: number; t: number } | null = null;
  private resultRows: HTMLElement[] = [];
  private resultT = 0;
  private posEl: HTMLElement | null = null;
  private scale = 1;
  private crossKind: WeaponId = 'mg';
  private crossLock = false;

  constructor(parent: HTMLElement) {
    this.style = el('style', {}, CSS);
    document.head.append(this.style);
    this.root = el('div', { className: 'es-hud' });
    parent.append(this.root);

    // 左上：スコアとコンボ
    this.scoreV = el('div', { className: 'v es-num' }, '0');
    this.comboM = el('span', { className: 'm es-num' }, '');
    this.comboC = el('span', { className: 'c' }, '');
    this.comboBar = el('i');
    this.comboWrap = el('div', { className: 'es-combo', style: { visibility: 'hidden' } }, this.comboM, this.comboC, el('div', { className: 'bar' }, this.comboBar));
    this.root.append(el('div', { className: 'es-score es-panel' }, el('div', { className: 'es-label' }, 'スコア'), this.scoreV, this.comboWrap));

    // シールド
    const segs = el('div', { className: 'segs' });
    for (let i = 0; i < 20; i++) {
      const s = el('i');
      this.shieldSegs.push(s);
      segs.append(s);
    }
    this.shieldPct = el('span', { className: 'pct es-num' }, '100');
    this.shieldBox = el('div', { className: 'es-shield es-panel' }, el('div', { className: 'row' }, el('span', { className: 'es-label' }, 'シールド'), this.shieldPct), segs);
    this.root.append(this.shieldBox);

    // 上のまんなか：すすみぐあい
    const prog = el('div', { className: 'es-prog' });
    STAGE_NAMES.forEach((n, i) => {
      if (i > 0) {
        const li = el('i', { style: { transform: 'scaleX(0)' } });
        this.progLn.push(li);
        prog.append(el('div', { className: 'ln' }, li));
      }
      const st = el('div', { className: `st${i === 2 ? ' boss' : ''}` }, el('b', {}, el('span', {}, i === 2 ? '★' : String(i + 1))), n);
      this.progSt.push(st);
      prog.append(st);
    });
    this.root.append(prog);

    // ボスの体力
    this.bossBar = el('i', { style: { width: '100%' } });
    this.bossTrail = el('s', { style: { width: '100%' } });
    this.bossPods = el('div', { className: 'pods' });
    this.bossBox = el('div', { className: 'es-boss' }, el('div', { className: 'name' }, 'ぼせん ぜったいこう'), el('div', { className: 'bar' }, this.bossTrail, this.bossBar), this.bossPods);
    this.root.append(this.bossBox);

    // 左下：ぶき・ボム
    this.weapIc = el('div', { className: 'ic' });
    this.weapNm = el('div', { className: 'nm' });
    this.weapTmI = el('i');
    this.weapTm = el('div', { className: 'tm' }, this.weapTmI);
    this.weapCard = el('div', { className: 'card es-panel' }, this.weapIc, el('div', {}, el('div', { className: 'es-label' }, 'ぶき'), this.weapNm, this.weapTm));
    const slots = el('div', { className: 'slots' });
    for (let i = 0; i < 3; i++) {
      const s = el('i', {}, el('u'));
      this.bombSlots.push(s);
      slots.append(s);
    }
    this.bombHow = el('div', { className: 'how' }, '');
    this.root.append(el('div', { className: 'es-weap' }, this.weapCard, el('div', { className: 'es-bomb es-panel' }, el('div', { className: 'es-label' }, 'ボム'), slots, this.bombHow)));

    // 無線（ビッティくん）
    this.radioPic = el('div', { className: 'pic', style: { backgroundImage: `url(${bittyIdle})` } });
    this.radioTxt = el('div', { className: 'txt' });
    this.radioBox = el('div', { className: 'es-radio es-panel' }, this.radioPic, el('div', {}, el('div', { className: 'who' }, 'ビッティ（むせん）'), this.radioTxt));
    this.root.append(this.radioBox);

    // 照準
    this.crossSvgBox = el('div');
    this.crossSvgBox.innerHTML = crossSvg('mg', false);
    this.crossHit = el('div', { className: 'hit' });
    this.crossHit.innerHTML = `<svg viewBox="0 0 80 80" style="width:100%;height:100%;overflow:visible"><g stroke="#fff" stroke-width="6" stroke-linecap="round"><path d="M8 8 L26 26 M72 8 L54 26 M8 72 L26 54 M72 72 L54 54"/></g></svg>`;
    this.cross = el('div', { className: 'es-cross' }, this.crossSvgBox, this.crossHit);
    this.root.append(this.cross);

    this.banner = el('div', { className: 'es-banner' });
    this.count = el('div', { className: 'es-count' });
    this.multi = el('div', { className: 'es-multi' });
    this.pickMsg = el('div', { className: 'es-pickupMsg' });
    this.modal = el('div', { className: 'es-modal' });
    this.lost = el('div', { className: 'es-lost' }, el('div', { style: { textAlign: 'center' } }, 'カメラの まえに もどってね', el('div', { style: { font: `800 ${u(36)} ${fonts.body}`, color: '#fff', marginTop: u(16) } }, 'もどると つづきから はじまるよ')));
    this.hand = el('div', { className: 'es-hand' });
    this.tgtLabel = el('div', { className: 'lb' });
    const br = el('div', { className: 'br' });
    br.innerHTML = `<svg viewBox="0 0 100 100" style="width:100%;height:100%;overflow:visible"><g fill="none" stroke="${ACID}" stroke-width="7" stroke-linecap="square"><path d="M4 30 V4 H30 M70 4 H96 V30 M96 70 V96 H70 M30 96 H4 V70"/></g></svg>`;
    this.tgt = el('div', { className: 'es-tgt' }, br, this.tgtLabel);
    this.root.append(this.tgt);
    this.root.append(this.banner, this.count, this.multi, this.pickMsg, this.modal, this.lost, this.hand);
  }

  /** 弱点のしるし（ボスの開いた弱点・メカの目）。x,y は画面の px、size は直径 px。null で消す */
  target(x: number | null, y: number | null, size = 100, label = '') {
    const vis = x !== null && y !== null;
    if (this.put('tv', vis ? 1 : 0)) this.tgt.style.display = vis ? 'block' : 'none';
    if (!vis) return;
    const s = Math.max(60 * this.scale, Math.min(260 * this.scale, size));
    const t = `translate(${(x! - s / 2).toFixed(0)}px,${(y! - s / 2).toFixed(0)}px)`;
    if (this.put('tt', t)) this.tgt.style.transform = t;
    if (this.put('ts', Math.round(s))) {
      this.tgt.style.width = `${s.toFixed(0)}px`;
      this.tgt.style.height = `${s.toFixed(0)}px`;
    }
    if (this.put('tl', label)) this.tgtLabel.textContent = label;
  }

  private put(k: string, v: string | number) {
    if (this.last[k] === v) return false;
    this.last[k] = v;
    return true;
  }

  resize(w: number, h: number) {
    this.scale = Math.min(w / 1920, h / 1080);
    this.root.style.setProperty('--u', `${this.scale}px`);
  }

  setVisibleHud(v: boolean) {
    if (!this.put('hudv', v ? 1 : 0)) return;
    for (const c of [this.shieldBox, this.root.querySelector('.es-score'), this.root.querySelector('.es-weap'), this.root.querySelector('.es-prog')] as HTMLElement[]) {
      if (c) c.style.opacity = v ? '1' : '0';
      if (c) c.style.transition = 'opacity .4s';
    }
  }

  setScore(n: number) {
    if (this.put('score', n)) this.scoreV.textContent = fmt(n);
  }
  setCombo(count: number, mult: number, frac: number) {
    const on = count >= 2;
    if (this.put('comboOn', on ? 1 : 0)) this.comboWrap.style.visibility = on ? 'visible' : 'hidden';
    if (!on) return;
    if (this.put('comboM', mult.toFixed(1))) {
      this.comboM.textContent = `×${mult.toFixed(1)}`;
      this.comboM.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 160 });
    }
    if (this.put('comboC', count)) this.comboC.textContent = `${count} れんさ`;
    const f = Math.round(frac * 50) / 50;
    if (this.put('comboF', f)) this.comboBar.style.transform = `scaleX(${f})`;
  }
  setShield(frac: number) {
    const n = Math.ceil(Math.max(0, Math.min(1, frac)) * 20);
    if (this.put('sh', n)) this.shieldSegs.forEach((s, i) => s.classList.toggle('off', i >= n));
    const p = Math.max(0, Math.ceil(frac * 100));
    if (this.put('shp', p)) this.shieldPct.textContent = String(p);
    if (this.put('shlow', frac <= 0.3 ? 1 : 0)) this.shieldBox.classList.toggle('low', frac <= 0.3);
  }
  shieldHit() {
    this.shieldBox.animate([{ transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], { duration: 220 });
    this.flashRadioPic(bittyHurt, 0.7);
  }
  setProgress(stage: number, segFrac: number) {
    if (this.put('stage', stage)) {
      this.progSt.forEach((s, i) => {
        s.classList.toggle('on', i === stage);
        s.classList.toggle('done', i < stage);
      });
    }
    const f = Math.round(segFrac * 40) / 40;
    if (this.put('segf', `${stage}:${f}`)) this.progLn.forEach((l, i) => (l.style.transform = `scaleX(${i < stage ? 1 : i === stage ? f : 0})`));
  }
  setBoss(frac: number | null, pods: ('closed' | 'open' | 'dead')[] = []) {
    if (this.put('bossOn', frac === null ? 0 : 1)) this.bossBox.style.display = frac === null ? 'none' : 'block';
    if (frac === null) return;
    const w = Math.round(frac * 400) / 4;
    if (this.put('bossW', w)) {
      this.bossBar.style.width = `${w}%`;
      this.bossTrail.style.width = `${w}%`;
    }
    const key = pods.join(',');
    if (this.put('pods', key)) {
      this.bossPods.replaceChildren(...pods.map((p) => el('i', { className: p === 'closed' ? '' : p })));
    }
  }
  setWeapon(id: WeaponId, frac: number) {
    if (this.put('weap', id)) {
      const w = WEAPON[id];
      this.weapIc.style.backgroundImage = svgUrl(weaponIconSvg(id, id === 'mg' ? '#f4ece4' : w.color));
      this.weapNm.textContent = w.label;
      this.weapNm.style.color = id === 'mg' ? '#fff' : w.color;
      this.weapTm.style.visibility = id === 'mg' ? 'hidden' : 'visible';
      this.weapTmI.style.background = w.color;
      this.weapCard.style.borderLeftColor = id === 'mg' ? AMBER : w.color;
      this.weapCard.animate([{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'cubic-bezier(.2,1.6,.4,1)' });
    }
    const f = Math.round(frac * 60) / 60;
    if (this.put('weapF', f)) this.weapTmI.style.transform = `scaleX(${f})`;
  }
  setBombs(n: number, gauge: number) {
    const g = Math.round(gauge * 30) / 30;
    if (!this.put('bomb', `${n}:${g}`)) return;
    this.bombSlots.forEach((s, i) => {
      s.classList.toggle('full', i < n);
      (s.firstChild as HTMLElement).style.height = i === n ? `${g * 100}%` : '0';
    });
  }
  bombGained() {
    this.bombSlots.forEach((s) => s.animate([{ transform: 'scale(1.4)' }, { transform: 'scale(1)' }], { duration: 300 }));
  }
  setMode(mode: 'gesture' | 'mouse' | 'keys') {
    if (!this.put('mode', mode)) return;
    this.bombHow.textContent = mode === 'gesture' ? 'てを あたまの うえに！' : mode === 'mouse' ? 'みぎクリック' : 'X キー';
  }

  // ---- 無線 ----
  radio(text: string, sec = 3.2, mood: 'idle' | 'happy' | 'surprised' = 'idle') {
    this.radioFull = text;
    this.radioShown = 0;
    this.radioT = sec;
    this.radioTxt.textContent = '';
    this.radioPic.style.backgroundImage = `url(${mood === 'happy' ? bittyHappy : mood === 'surprised' ? bittySurprised : bittyIdle})`;
    this.radioBox.classList.add('on');
  }
  private picT = 0;
  private flashRadioPic(src: string, sec: number) {
    this.radioPic.style.backgroundImage = `url(${src})`;
    this.picT = sec;
  }

  // ---- 照準 ----
  setCrosshair(x: number | null, y: number | null, kind: WeaponId, lock: boolean, firing: boolean) {
    const vis = x !== null && y !== null;
    if (this.put('cv', vis ? 1 : 0)) this.cross.style.display = vis ? 'block' : 'none';
    if (!vis) return;
    if (kind !== this.crossKind || lock !== this.crossLock) {
      this.crossKind = kind;
      this.crossLock = lock;
      this.crossSvgBox.innerHTML = crossSvg(kind, lock);
    }
    const half = 75 * this.scale;
    const t = `translate(${(x! - half).toFixed(1)}px,${(y! - half).toFixed(1)}px)`;
    if (this.put('ct', t)) this.cross.style.transform = t;
    const sc = lock ? 0.86 : 1;
    const key = `${sc}:${firing ? 1 : 0}`;
    if (this.put('cs', key)) (this.crossSvgBox.firstChild as SVGElement).style.transform = `scale(${firing ? sc * 1.1 : sc}) rotate(${firing ? 8 : 0}deg)`;
  }
  hitMarker(kill: boolean) {
    this.hitT = kill ? 0.18 : 0.08;
    this.crossHit.style.opacity = '1';
    this.crossHit.style.transform = kill ? 'scale(1.25)' : 'scale(1)';
    (this.crossHit.querySelector('g') as SVGGElement).setAttribute('stroke', kill ? CORAL : '#fff');
  }

  // ---- 大きな文字 ----
  banner3(title: string, sub: string, kind: 'stage' | 'warn' | 'clear', sec = 2.4) {
    this.banner.className = `es-banner${kind === 'warn' ? ' warn' : ''}`;
    this.banner.replaceChildren(el('div', { className: 'bandT' }), el('div', { className: 't' }, title), el('div', { className: 's' }, sub), el('div', { className: 'bandB' }));
    this.banner.style.display = 'block';
    this.bannerT = 0;
    this.bannerDur = sec;
    this.banner.animate([{ opacity: 0, transform: 'scale(1.3)', filter: 'blur(6px)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }], { duration: 280, easing: 'cubic-bezier(.2,.9,.3,1)' });
  }
  hideBanner() {
    this.banner.style.display = 'none';
  }
  countdown(text: string) {
    this.count.textContent = text;
    this.count.style.display = 'block';
    this.countT = 0.85;
    this.count.animate([{ transform: 'translate(-50%,-50%) scale(1.8)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.2,.9,.3,1)' });
  }
  multikill(n: number, bonus: number) {
    this.multi.replaceChildren(el('div', { className: 'a' }, n >= 10 ? `メガキル ×${n}！` : `マルチキル ×${n}！`), el('div', { className: 'b' }, `+${fmt(bonus)}`));
    this.multiT = 1.2;
    this.multi.style.opacity = '1';
    this.multi.animate([{ transform: 'translate(-50%,-50%) scale(1.6) rotate(-4deg)' }, { transform: 'translate(-50%,-50%) scale(1) rotate(0)' }], { duration: 240, easing: 'cubic-bezier(.2,1.5,.4,1)' });
  }
  pickupMsg(text: string, color: string) {
    this.pickMsg.textContent = text;
    this.pickMsg.style.color = color;
    this.pickT = 1.3;
    this.pickMsg.style.opacity = '1';
    this.pickMsg.animate([{ transform: 'translate(-50%,-50%) scale(1.5)' }, { transform: 'translate(-50%,-50%) scale(1)' }], { duration: 220 });
  }
  float(text: string, x: number, y: number, color = AMBER_HI, scale = 1) {
    if (this.floats.length > 24) {
      const f = this.floats.shift()!;
      f.el.remove();
    }
    const e = el('div', { className: 'es-float', style: { color, fontSize: u(38 * scale) } }, text);
    this.root.append(e);
    this.floats.push({ el: e, t: 0, max: 0.8, x, y, s: scale });
  }

  // ---- あそびかた ----
  showHowto(camera: boolean, sec: number) {
    this.hideHowto();
    const step = (ic: string, t: string) => el('div', { className: 'step' }, el('div', { className: 'ic', style: { backgroundImage: ic } }), el('p', {}, t));
    const cols: HTMLElement[] = [];
    if (camera)
      cols.push(el('div', { className: 'col es-panel' }, el('h2', {}, 'からだで'), el('div', { className: 'steps' }, step(ICON.aim, 'かたてで\nねらう'), step(ICON.auto, 'あわせると\nじどうで うつ'), step(ICON.bomb, 'はんたいの てを\nあげると ボム'))));
    cols.push(
      el(
        'div',
        { className: 'col es-panel' },
        el('h2', {}, 'マウス・キーボード'),
        el('div', { className: 'steps' }, step(ICON.mouse('move'), 'ねらう\nマウス・やじるし'), step(ICON.mouse('left'), 'うつ\nクリック・スペース'), step(ICON.mouse('right'), 'ボム\nみぎクリック・X')),
      ),
    );
    if (!camera) cols.push(el('div', { className: 'col es-panel' }, el('h2', {}, 'ルール'), el('div', { className: 'steps' }, step(ICON.enemies, 'むしを\nやっつけろ'), step(ICON.pickup, 'カプセルを うつと\nぶきが かわる'))));
    this.howtoBar = el('i', { style: { transform: 'scaleX(0)' } });
    this.howto = el(
      'div',
      { className: 'es-howto' },
      el(
        'div',
        { style: { textAlign: 'center' } },
        el('h1', {}, 'アースストライク！'),
        el('div', { className: 'sub' }, camera ? 'うちゅうじんの むしから まちを まもれ！ カプセルを うつと ぶきが かわるよ' : 'うちゅうじんの むしから まちを まもれ！'),
        el('div', { className: 'cols' }, ...cols),
        el('div', { className: 'bar' }, this.howtoBar),
      ),
    );
    this.howtoBar.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: sec * 1000, fill: 'forwards' });
    this.root.append(this.howto);
  }
  hideHowto() {
    if (!this.howto) return;
    const h = this.howto;
    this.howto = null;
    h.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300 }).onfinish = () => h.remove();
  }

  // ---- コンティニュー ----
  private button(label: string, small: string, sub: boolean, cb: () => void) {
    const b = el('button', { className: `es-btn${sub ? ' sub' : ''}`, onclick: (e: MouseEvent) => (e.stopPropagation(), cb()) }, label, el('small', {}, small));
    this.dwellBtns.push({ el: b, cb, p: 0 });
    return b;
  }
  showContinue(price: number, onYes: () => void, onNo: () => void, gesture: boolean) {
    this.dwellBtns = [];
    this.countEl = el('div', { className: 'es-num', style: { font: `900 ${u(150)} ${fonts.body}`, color: '#fff', lineHeight: '1.1', textShadow: `0 0 ${u(30)} ${CORAL}` } }, '10');
    this.modal.replaceChildren(
      el(
        'div',
        { className: 'es-box' },
        el('div', { style: { font: `900 ${u(84)} ${fonts.body}`, color: CORAL, textShadow: `0 0 ${u(24)} ${CORAL}` } }, 'シールド ゼロ！'),
        el('div', { style: { font: `800 ${u(44)} ${fonts.body}`, marginTop: u(10) } }, 'コンティニュー する？'),
        el('div', { style: { font: `800 ${u(28)} ${fonts.body}`, color: 'rgba(255,255,255,.65)', marginTop: u(6) } }, 'シールド まんたんで この ばしょの はじめから'),
        this.countEl,
        el('div', { style: { display: 'flex', gap: u(40), justifyContent: 'center' } }, this.button(`${price} sats で つづける`, 'スペースでも OK', false, onYes), this.button('おわる', 'X キー', true, onNo)),
        el('div', { style: { font: `800 ${u(26)} ${fonts.body}`, color: AMBER_HI, marginTop: u(16), visibility: gesture ? 'visible' : 'hidden' } }, 'ボタンに てを かざして まってね'),
      ),
    );
    this.modal.style.display = 'grid';
    this.modal.style.pointerEvents = 'auto';
  }
  setCount(n: number) {
    if (this.countEl && this.put('cnt', n)) {
      this.countEl.textContent = String(n);
      this.countEl.animate([{ transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 200 });
    }
  }
  hideModal() {
    this.dwellBtns = [];
    this.countEl = null;
    this.resultAnim = null;
    this.resultRows = [];
    this.posEl = null;
    this.modal.style.display = 'none';
    this.setHand(null, null);
  }

  // ---- 結果 ----
  showResult(o: { title: string; sub: string; win: boolean; rows: [string, string][]; before: number; score: number; rank: string }) {
    this.dwellBtns = [];
    this.countEl = null;
    this.modal.style.pointerEvents = 'none';
    const scoreEl = el('span', {}, fmt(o.before));
    this.resultRows = o.rows.map(([k, v]) => el('div', { className: 'row' }, el('span', {}, k), el('b', { className: 'es-num' }, v)));
    this.resultT = 0;
    this.resultAnim = { el: scoreEl, from: o.before, to: o.score, t: 0 };
    this.posEl = el('div', { className: 'pos' });
    const pic = el('div', {
      style: { width: u(190), height: u(190), flex: 'none', backgroundImage: `url(${o.win ? bittyHappy : bittyHurt})`, backgroundSize: '142%', backgroundPosition: '50% 79%', backgroundRepeat: 'no-repeat' },
    });
    this.modal.replaceChildren(
      el(
        'div',
        { className: 'es-box es-result', style: { minWidth: u(900), borderColor: o.win ? AMBER : CORAL } },
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: u(24) } },
          pic,
          el(
            'div',
            { style: { textAlign: 'left' } },
            el('div', { style: { font: `900 ${u(96)} ${fonts.body}`, color: o.win ? AMBER_HI : CORAL, lineHeight: '1.05', textShadow: `0 0 ${u(24)} ${o.win ? AMBER : CORAL}`, fontStyle: 'italic' } }, o.title),
            el('div', { style: { font: `800 ${u(38)} ${fonts.body}`, lineHeight: '1.6' } }, o.sub),
          ),
        ),
        el('div', { className: 'rows' }, ...this.resultRows),
        el('div', { style: { marginTop: u(18) } }, el('div', { className: 'es-label' }, 'スコア'), el('div', { className: 'score es-num' }, scoreEl)),
        el('div', { className: 'rank' }, `しょうごう：${o.rank}`),
        this.posEl,
        el('div', { className: 'next' }, 'スペース／クリック で つぎへ'),
      ),
    );
    this.modal.style.display = 'grid';
  }
  setResultPos(text: string, color = ACID) {
    if (!this.posEl) return;
    this.posEl.textContent = text;
    this.posEl.style.color = color;
    this.posEl.style.opacity = '1';
  }

  personLost(on: boolean) {
    if (this.put('lost', on ? 1 : 0)) this.lost.style.display = on ? 'grid' : 'none';
  }

  // ---- カメラのプレビュー ----
  attachCamera(video: HTMLVideoElement) {
    this.detachCamera();
    Object.assign(video.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)', opacity: '0.8' });
    this.camCanvas = el('canvas', { width: 320, height: 240, style: { position: 'absolute', inset: '0', width: '100%', height: '100%' } }) as HTMLCanvasElement;
    this.camLabel = el('div', { className: 'lb' }, 'じゅんび ちゅう…');
    this.camBox = el('div', { className: 'es-cam' }, el('div', { className: 'v' }, video, this.camCanvas), this.camLabel);
    this.root.append(this.camBox);
  }
  detachCamera() {
    this.camBox?.remove();
    this.camBox = this.camCanvas = this.camLabel = null;
  }
  drawPose(lm: PoseLm | null, g: { aiming: boolean; aimHand: 'L' | 'R' | null; charging: boolean; chargeHand: 'L' | 'R' | null; raise: number }, bombs: number) {
    const c = this.camCanvas;
    if (!c || !this.camLabel) return;
    const x = c.getContext('2d');
    if (!x) return;
    const W = c.width;
    const H = c.height;
    x.clearRect(0, 0, W, H);
    let label = 'カメラの まえに たってね';
    if (lm && lm.length >= 25) {
      const P = (i: number) => [lm[i].x * W, lm[i].y * H] as const;
      const line = (a: number, b: number, col: string, w = 5) => {
        if (lm[a].visibility < 0.4 || lm[b].visibility < 0.4) return;
        x.strokeStyle = col;
        x.lineWidth = w;
        x.lineCap = 'round';
        x.beginPath();
        x.moveTo(...P(a));
        x.lineTo(...P(b));
        x.stroke();
      };
      const sw = Math.abs(lm[11].x - lm[12].x);
      const yLine = (lm[0].y - sw * 0.3) * H;
      x.setLineDash([8, 6]);
      x.strokeStyle = g.charging ? AMBER : 'rgba(198,255,46,0.7)';
      x.lineWidth = 3;
      x.beginPath();
      x.moveTo(0, yLine);
      x.lineTo(W, yLine);
      x.stroke();
      x.setLineDash([]);
      line(11, 12, 'rgba(255,255,255,0.8)');
      line(11, 23, 'rgba(255,255,255,0.5)');
      line(12, 24, 'rgba(255,255,255,0.5)');
      const arm = (s: 'L' | 'R') => {
        const [sh, elb, wr, ix] = s === 'L' ? [11, 13, 15, 19] : [12, 14, 16, 20];
        const col = g.aimHand === s && g.aiming ? AMBER : g.chargeHand === s && g.charging ? ACID : 'rgba(255,255,255,0.8)';
        line(sh, elb, col, 6);
        line(elb, wr, col, 6);
        line(wr, ix, col, 4);
        if (lm[ix].visibility < 0.4) return;
        const [px, py] = P(ix);
        x.fillStyle = col;
        x.beginPath();
        x.arc(px, py, g.aimHand === s && g.aiming ? 11 : 7, 0, Math.PI * 2);
        x.fill();
      };
      arm('L');
      arm('R');
      label = g.charging ? (bombs > 0 ? 'ボム！' : 'ボムが まだ ないよ') : g.aiming ? 'てで ねらえ！' : 'かたてを まえに だして ねらおう';
    }
    if (this.camLabel.textContent !== label) this.camLabel.textContent = label;
  }

  // 身振りのカーソル（ボタンの場面）
  setHand(x: number | null, y: number | null, p = 0) {
    if (x === null || y === null) {
      if (this.put('hand', 0)) this.hand.style.display = 'none';
      return;
    }
    this.put('hand', 1);
    this.hand.style.display = 'block';
    this.hand.style.transform = `translate(${x}px,${y}px)`;
    this.hand.style.background = `conic-gradient(${AMBER} ${Math.min(1, p) * 360}deg, rgba(0,0,0,.35) 0deg)`;
  }
  dwell(x: number, y: number, dt: number, sec: number): number {
    const r0 = this.root.getBoundingClientRect();
    const pad = 30 * this.scale;
    let best = 0;
    for (const b of this.dwellBtns) {
      const r = b.el.getBoundingClientRect();
      const inside = x + r0.left >= r.left - pad && x + r0.left <= r.right + pad && y + r0.top >= r.top - pad && y + r0.top <= r.bottom + pad;
      b.p = inside ? b.p + dt / sec : Math.max(0, b.p - dt * 2);
      b.el.style.transform = b.p > 0 ? `scale(${1 + Math.min(1, b.p) * 0.08})` : '';
      if (b.p >= 1) {
        const cb = b.cb;
        this.dwellBtns.forEach((d) => (d.p = 0));
        cb();
        return 1;
      }
      best = Math.max(best, b.p);
    }
    return best;
  }

  tick(dt: number) {
    // 無線：1文字ずつ
    if (this.radioT > 0) {
      this.radioT -= dt;
      if (this.radioShown < this.radioFull.length) {
        this.radioShown = Math.min(this.radioFull.length, this.radioShown + dt * 38);
        this.radioTxt.textContent = this.radioFull.slice(0, Math.ceil(this.radioShown));
      }
      if (this.radioT <= 0) this.radioBox.classList.remove('on');
    }
    if (this.picT > 0) {
      this.picT -= dt;
      if (this.picT <= 0) this.radioPic.style.backgroundImage = `url(${bittyIdle})`;
    }
    if (this.hitT > 0) {
      this.hitT -= dt;
      if (this.hitT <= 0) this.crossHit.style.opacity = '0';
    }
    if (this.bannerDur > 0) {
      this.bannerT += dt;
      if (this.bannerT > this.bannerDur) {
        this.bannerDur = 0;
        const b = this.banner;
        b.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.92)' }], { duration: 250 }).onfinish = () => {
          if (this.bannerDur === 0) b.style.display = 'none';
        };
      }
    }
    if (this.countT > 0) {
      this.countT -= dt;
      if (this.countT <= 0) this.count.style.display = 'none';
    }
    if (this.multiT > 0) {
      this.multiT -= dt;
      this.multi.style.opacity = String(Math.min(1, this.multiT * 3));
    }
    if (this.pickT > 0) {
      this.pickT -= dt;
      this.pickMsg.style.opacity = String(Math.min(1, this.pickT * 3));
    }
    for (let i = 0; i < this.floats.length; i++) {
      const f = this.floats[i];
      f.t += dt;
      const k = f.t / f.max;
      if (k >= 1) {
        f.el.remove();
        this.floats.splice(i--, 1);
        continue;
      }
      const pop = k < 0.15 ? 1 + (1 - k / 0.15) * 0.5 : 1;
      f.el.style.transform = `translate(${f.x}px,${f.y - k * 60 * this.scale}px) translate(-50%,-50%) scale(${pop})`;
      f.el.style.opacity = String(k > 0.6 ? (1 - k) / 0.4 : 1);
    }
    // 結果の数え上げ
    if (this.resultAnim) {
      this.resultT += dt;
      this.resultRows.forEach((r, i) => {
        if (this.resultT > 0.25 + i * 0.22) r.classList.add('on');
      });
      const start = 0.3 + this.resultRows.length * 0.22;
      if (this.resultT > start) {
        const a = this.resultAnim;
        a.t = Math.min(1, a.t + dt / 1.1);
        const e = 1 - Math.pow(1 - a.t, 3);
        a.el.textContent = fmt(a.from + (a.to - a.from) * e);
        if (a.t >= 1) this.resultAnim = null;
      }
    }
  }

  destroy() {
    this.root.remove();
    this.style.remove();
  }
}
