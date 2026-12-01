// 画面の上にかぶせる DOM の表示（体力・スコア・時間・矢印・パネル）。three は使わない。
import { colors, el, fonts, howToPanel } from '@bg/ui';
// 共通キャラ bitty くんの 3D 版（packages/ui/assets/bitty3d/、512×512、足もと 92%）
import bittyIdle from '../../../packages/ui/assets/bitty3d/front-idle.webp';
import bittyHurt from '../../../packages/ui/assets/bitty3d/front-hurt.webp';
import bittyHappy from '../../../packages/ui/assets/bitty3d/front-happy.webp';
import bittySurprised from '../../../packages/ui/assets/bitty3d/front-surprised.webp';

// 512px の絵からキャラのまわり（中心 x256, y300 の 360px 四方）を切り出して表示する
function bittyPic(src: string, size: string) {
  return el('div', {
    style: {
      width: size,
      height: size,
      flex: 'none',
      backgroundImage: `url(${src})`,
      backgroundSize: `${(512 / 360) * 100}%`,
      backgroundPosition: `50% ${((300 - 180) / (512 - 360)) * 100}%`,
      backgroundRepeat: 'no-repeat',
      filter: 'drop-shadow(0 0.3vh 0.4vh rgba(0,0,0,0.6))',
    },
  });
}
// 先に読み込んでおく（切り替えたときに一瞬消えないように）
for (const u of [bittyIdle, bittyHurt, bittyHappy, bittySurprised]) new Image().src = u;

// 3けたごとに「,」（toLocaleString は毎フレーム呼ぶと重いことがあるので自前で）
export const fmt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const U = (n: number) => `calc(${n} * var(--u))`; // 1920×1080 基準の px を画面サイズに合わせる

const box = (extra: Partial<CSSStyleDeclaration> = {}): Partial<CSSStyleDeclaration> => ({
  background: 'rgba(11,21,48,0.72)',
  border: `${U(4)} solid ${colors.orange}`,
  borderRadius: U(24),
  padding: `${U(12)} ${U(24)}`,
  color: colors.white,
  ...extra,
});

function svgUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// 操作説明の絵（マウスのどのボタンかを色で示す）
function mouseIcon(which: 'move' | 'left' | 'right') {
  const l = which === 'left' ? '#FFE14F' : '#fff';
  const r = which === 'right' ? '#F7931A' : '#fff';
  const arrows =
    which === 'move'
      ? `<g fill="#4ff0ff"><path d="M8 100 l26 -18 v36z"/><path d="M192 100 l-26 -18 v36z"/><path d="M100 4 l-18 24 h36z"/></g>`
      : which === 'left'
        ? `<g fill="#FFE14F"><path d="M150 40 l-12 30 h10 l-14 36 34 -44 h-12 l10 -22z"/></g>`
        : `<g fill="none" stroke="#F7931A" stroke-width="7"><circle cx="160" cy="70" r="14"/><circle cx="160" cy="70" r="28" stroke-dasharray="10 8"/></g>`;
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${arrows}` +
      `<g stroke="#0B1530" stroke-width="6"><path d="M58 70 a42 42 0 0 1 40 -40 v58 h-40z" fill="${l}"/>` +
      `<path d="M102 30 a42 42 0 0 1 40 40 v18 h-40z" fill="${r}"/>` +
      `<path d="M58 88 h84 v40 a42 42 0 0 1 -84 0z" fill="#fff"/></g></svg>`,
  );
}

function enemyIcon() {
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">` +
      `<ellipse cx="100" cy="120" rx="90" ry="26" fill="#9aa6b8" stroke="#0B1530" stroke-width="6"/>` +
      `<circle cx="100" cy="98" r="44" fill="#7fe0bb" stroke="#0B1530" stroke-width="6"/>` +
      `<circle cx="84" cy="92" r="10" fill="#fff" stroke="#111" stroke-width="3"/><circle cx="116" cy="92" r="10" fill="#fff" stroke="#111" stroke-width="3"/>` +
      `<circle cx="84" cy="95" r="5"/><circle cx="116" cy="95" r="5"/>` +
      `<path d="M86 116 q14 8 28 -4" stroke="#111" stroke-width="5" fill="none"/>` +
      `<text x="100" y="134" font-size="26" text-anchor="middle" font-weight="bold" fill="#2f7d4f">¥ $ €</text>` +
      `<g stroke="#FF4D5E" stroke-width="10"><line x1="30" y1="30" x2="170" y2="170"/><line x1="170" y1="30" x2="30" y2="170"/></g></svg>`,
  );
}

// 身振りの説明の絵（棒人間。鏡のように、画面の右に本人の右手）
const FIG = (arms: string, extra = '') =>
  svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${extra}` +
      `<g stroke="#0B1530" stroke-width="16" stroke-linecap="round" fill="none"><path d="M100 80 v62 M78 82 h44 M100 142 l-20 46 M100 142 l20 46"/>${arms.replace(/STROKE/g, '#0B1530')}</g>` +
      `<g stroke="#fff" stroke-width="9" stroke-linecap="round" fill="none"><path d="M100 80 v62 M78 82 h44 M100 142 l-20 46 M100 142 l20 46"/>${arms.replace(/STROKE/g, '#fff')}</g>` +
      `<circle cx="100" cy="52" r="22" fill="#F7931A" stroke="#0B1530" stroke-width="6"/></svg>`,
  );
export function gestureIcon(which: 'aim' | 'auto' | 'charge') {
  if (which === 'aim')
    return FIG(
      `<path d="M78 82 l-14 50" stroke="STROKE"/><path d="M122 82 l40 -26" stroke="STROKE"/>`,
      `<g fill="none" stroke="#4ff0ff" stroke-width="6"><circle cx="182" cy="30" r="14"/><path d="M182 8 v12 M182 40 v12 M160 30 h12 M192 30 h12"/></g>` +
        `<path d="M165 54 L176 38" stroke="#4ff0ff" stroke-width="5" stroke-dasharray="6 6"/>`,
    );
  if (which === 'auto')
    return svgUrl(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">` +
        `<ellipse cx="100" cy="112" rx="70" ry="20" fill="#9aa6b8" stroke="#0B1530" stroke-width="6"/>` +
        `<circle cx="100" cy="96" r="32" fill="#7fe0bb" stroke="#0B1530" stroke-width="6"/>` +
        `<g fill="none" stroke="#fff" stroke-width="8"><circle cx="100" cy="100" r="54" stroke="#0B1530" stroke-width="16"/><circle cx="100" cy="100" r="54"/></g>` +
        `<circle cx="100" cy="100" r="8" fill="#FF4D5E"/>` +
        `<g fill="#FFE14F" stroke="#0B1530" stroke-width="4"><path d="M30 190 l40 -60 h-14 l22 -40 -48 62 h14 l-22 38z"/><path d="M170 190 l-40 -60 h14 l-22 -40 48 62 h-14 l22 38z"/></g></svg>`,
    );
  return FIG(
    `<path d="M78 82 l-22 -56" stroke="STROKE"/><path d="M122 82 l30 -20" stroke="STROKE"/>`,
    `<g fill="#F7931A" stroke="#0B1530" stroke-width="4"><path d="M40 4 l6 14 15 0 -12 9 5 15 -14 -9 -14 9 5 -15 -12 -9 15 0z"/></g>` +
      `<g fill="none" stroke="#FFE14F" stroke-width="5"><path d="M30 34 a32 32 0 0 1 48 -6" /><path d="M22 20 a46 46 0 0 1 66 -10"/></g>` +
      `<path d="M10 64 h180" stroke="#4ff0ff" stroke-width="4" stroke-dasharray="10 8"/>`,
  );
}

export class Hud {
  root: HTMLElement;
  private bitty = bittyPic(bittyIdle, U(118));
  private bittySrc = bittyIdle;
  private hurtT = 0;
  private healthFrac = 1;
  private health: HTMLElement;
  private healthText: HTMLElement;
  private score: HTMLElement;
  private time: HTMLElement;
  private wave: HTMLElement;
  private bossWrap: HTMLElement;
  private bossBar: HTMLElement;
  private charge: HTMLElement;
  private chargeFill: HTMLElement;
  private chargeLabel: HTMLElement;
  private cross: HTMLElement;
  private crossRing: HTMLElement;
  private vignette: HTMLElement;
  private banner: HTMLElement;
  private panel: HTMLElement;
  private howto: HTMLElement | null = null;
  private arrows: HTMLElement[] = [];
  private floats: { el: HTMLElement; life: number; max: number; vy: number; dy: number }[] = [];
  private bossTrail!: HTMLElement;
  private bossName!: HTMLElement;
  private bossFrac = 1;
  private trailFrac = 1;
  private comboEl!: HTMLElement;
  private comboNum!: HTMLElement;
  private comboShown = 0;
  private comboPop = 0;
  private hitEl!: HTMLElement;
  private hitT = 0;
  private warnEl!: HTMLElement;
  private flashEl!: HTMLElement;
  private flashT = 0;
  private bannerT = 0;
  private resultAnim: { el: HTMLElement; from: number; to: number; t: number } | null = null;
  private resultRows: HTMLElement[] = [];
  private resultT = 0;
  private toastEl: HTMLElement;
  private toastT = 0;
  // 身振り
  private mouseHint!: HTMLElement;
  private gestureHint!: HTMLElement;
  private camBox: HTMLElement | null = null;
  private camCanvas: HTMLCanvasElement | null = null;
  private camLabel: HTMLElement | null = null;
  private hand!: HTMLElement;
  private handRing!: HTMLElement;
  private dwellBtns: { el: HTMLElement; cb: () => void; p: number }[] = [];
  private dwellNote: HTMLElement | null = null;
  gestureMode = false;

  constructor(parent: HTMLElement) {
    this.root = el('div', {
      style: {
        position: 'absolute',
        inset: '0',
        pointerEvents: 'none',
        overflow: 'hidden',
        fontFamily: fonts.body,
        color: colors.white,
        userSelect: 'none',
        zIndex: '2',
      },
    });
    parent.append(this.root);

    // 左上：ウォレット残高（体力）
    this.health = el('div', {
      style: { height: '100%', width: '100%', background: colors.green, borderRadius: U(14), transition: 'width 0.15s, background 0.3s' },
    });
    this.healthText = el('div', { style: { font: `800 ${U(30)} ${fonts.body}` } }, 'ウォレット ざんだか');
    this.root.append(
      el(
        'div',
        { style: { position: 'absolute', left: U(24), top: U(20), display: 'flex', alignItems: 'center', gap: U(16), ...box() } },
        this.bitty,
        el(
          'div',
          {},
          this.healthText,
          el(
            'div',
            {
              style: {
                width: U(420),
                height: U(40),
                marginTop: U(6),
                background: '#2a1020',
                borderRadius: U(16),
                border: `${U(3)} solid #fff`,
                overflow: 'hidden',
              },
            },
            this.health,
          ),
        ),
      ),
    );

    // 上のまんなか：のこり時間とウェーブ
    this.time = el('div', { style: { font: `${U(72)} ${fonts.retro}`, lineHeight: '1' } }, '2:00');
    this.wave = el('div', { style: { font: `800 ${U(30)} ${fonts.body}`, color: colors.orangeLight } }, '');
    this.root.append(
      el(
        'div',
        { style: { position: 'absolute', left: '50%', top: U(20), transform: 'translateX(-50%)', textAlign: 'center', ...box({ minWidth: U(260) }) } },
        this.time,
        this.wave,
      ),
    );

    // ボスの体力（減ったぶんが白く残ってから縮む）
    this.bossBar = el('div', { style: { position: 'absolute', left: '0', top: '0', bottom: '0', width: '100%', background: `linear-gradient(180deg, #ff8aa0, ${colors.red} 45%, #b0103a)` } });
    this.bossTrail = el('div', { style: { position: 'absolute', left: '0', top: '0', bottom: '0', width: '100%', background: '#fff6e0' } });
    this.bossName = el('div', { style: { font: `${U(40)} ${fonts.retro}`, color: '#ffd0f0', textShadow: `0 0 ${U(12)} #ff3fd0, 0 ${U(3)} 0 #000`, letterSpacing: U(4) } }, 'インフレだいまおう');
    this.bossWrap = el(
      'div',
      { style: { position: 'absolute', left: '50%', top: U(184), transform: 'translateX(-50%)', textAlign: 'center', display: 'none' } },
      this.bossName,
      el(
        'div',
        {
          style: {
            position: 'relative',
            width: U(860),
            height: U(38),
            marginTop: U(6),
            background: '#1a0614',
            border: `${U(4)} solid #ffd0f0`,
            borderRadius: U(10),
            overflow: 'hidden',
            boxShadow: `0 0 ${U(18)} rgba(255,63,208,0.7), inset 0 ${U(4)} ${U(8)} rgba(0,0,0,0.6)`,
          },
        },
        this.bossTrail,
        this.bossBar,
        // 半分のしるし（ここから おこる）
        el('div', { style: { position: 'absolute', left: '50%', top: '0', bottom: '0', width: U(4), background: 'rgba(255,255,255,0.7)' } }),
        el('div', { style: { position: 'absolute', left: '0', right: '0', top: '0', height: '40%', background: 'linear-gradient(180deg, rgba(255,255,255,0.35), rgba(255,255,255,0))' } }),
      ),
      el(
        'div',
        { style: { font: `800 ${U(28)} ${fonts.body}`, color: '#ffd0f0', marginTop: U(6), textShadow: '0 0 6px #000, 0 2px 0 #000' } },
        'むねの ',
        el('span', { style: { color: '#ff7ae8', fontSize: U(34) } }, '◆コア'),
        ' が じゃくてん！',
      ),
    );
    this.root.append(this.bossWrap);

    // 右上：スコア
    this.score = el('div', { style: { font: `${U(64)} ${fonts.retro}`, color: colors.orange, lineHeight: '1' } }, '0');
    this.root.append(
      el(
        'div',
        { style: { position: 'absolute', right: U(24), top: U(106), textAlign: 'right', ...box() } }, // 右上の約360×90はシェルの表示のためにあける
        el('div', { style: { font: `800 ${U(28)} ${fonts.body}` } }, 'スコア'),
        this.score,
      ),
    );

    // 下：マイニングキャノンのため
    this.chargeFill = el('div', { style: { height: '100%', width: '0%', background: colors.orange } });
    this.chargeLabel = el('div', { style: { font: `800 ${U(30)} ${fonts.body}` } }, 'マイニングキャノン');
    this.charge = el(
      'div',
      { style: { position: 'absolute', left: '50%', bottom: U(96), transform: 'translateX(-50%)', textAlign: 'center', ...box() } },
      this.chargeLabel,
      el(
        'div',
        { style: { width: U(400), height: U(26), marginTop: U(6), background: '#2a1020', border: `${U(3)} solid #fff`, borderRadius: U(10), overflow: 'hidden' } },
        this.chargeFill,
      ),
    );
    this.root.append(this.charge);

    // 左下：操作のヒント（マウス／身振り）
    const hintBox = { position: 'absolute', left: U(24), bottom: U(96), display: 'flex', gap: U(20), alignItems: 'center', ...box({ padding: `${U(8)} ${U(18)}` }) } as Partial<CSSStyleDeclaration>;
    this.mouseHint = el(
      'div',
      { style: hintBox },
      el('img', { src: mouseIcon('left'), style: { width: U(70) } }),
      el('div', { style: { font: `800 ${U(26)} ${fonts.body}` } }, 'おしっぱなしで れんしゃ'),
      el('img', { src: mouseIcon('right'), style: { width: U(70) } }),
      el('div', { style: { font: `800 ${U(26)} ${fonts.body}` } }, 'ためて どかん'),
    );
    this.gestureHint = el(
      'div',
      { style: { ...hintBox, display: 'none', borderColor: '#4ff0ff' } },
      el('img', { src: gestureIcon('aim'), style: { width: U(80) } }),
      el('div', { style: { font: `800 ${U(26)} ${fonts.body}` } }, 'ゆびで ねらうと', el('br'), 'じどうで れんしゃ'),
      el('img', { src: gestureIcon('charge'), style: { width: U(80) } }),
      el('div', { style: { font: `800 ${U(26)} ${fonts.body}` } }, 'てを あげて', el('br'), 'ためて どかん'),
    );
    this.root.append(this.mouseHint, this.gestureHint);

    // ねらい
    this.crossRing = el('div', {
      style: {
        position: 'absolute',
        inset: U(-14),
        borderRadius: '50%',
        background: `conic-gradient(${colors.orange} 0deg, transparent 0deg)`,
        WebkitMask: `radial-gradient(circle, transparent ${U(40)}, #000 ${U(41)})`,
        mask: `radial-gradient(circle, transparent ${U(40)}, #000 ${U(41)})`,
      } as Partial<CSSStyleDeclaration>,
    });
    this.cross = el(
      'div',
      { style: { position: 'absolute', left: '50%', top: '50%', width: U(80), height: U(80), transform: 'translate(-50%,-50%)' } },
      this.crossRing,
      el('div', { style: { position: 'absolute', inset: '0', border: `${U(5)} solid #fff`, borderRadius: '50%', boxShadow: '0 0 6px #000' } }),
      el('div', { style: { position: 'absolute', left: '50%', top: '50%', width: U(12), height: U(12), background: colors.red, borderRadius: '50%', transform: 'translate(-50%,-50%)' } }),
    );
    // 命中のしるし（×）
    this.hitEl = el('div', { style: { position: 'absolute', left: '50%', top: '50%', width: '0', height: '0', opacity: '0' } });
    for (const r of [45, 135, 225, 315]) {
      this.hitEl.append(
        el('div', {
          style: { position: 'absolute', left: '0', top: U(-2.5), width: U(22), height: U(5), background: '#fff', borderRadius: U(3), boxShadow: '0 0 4px #000', transform: `rotate(${r}deg) translateX(${U(48)})`, transformOrigin: '0 50%' },
        }),
      );
    }
    this.cross.append(this.hitEl);
    this.root.append(this.cross);

    // 身振りのカーソル（ボタンを えらぶとき。かざしつづけると わっかが たまる）
    this.handRing = el('div', {
      style: {
        position: 'absolute',
        inset: U(-12),
        borderRadius: '50%',
        background: 'conic-gradient(#4ff0ff 0deg, transparent 0deg)',
        WebkitMask: `radial-gradient(circle, transparent ${U(46)}, #000 ${U(47)})`,
        mask: `radial-gradient(circle, transparent ${U(46)}, #000 ${U(47)})`,
      } as Partial<CSSStyleDeclaration>,
    });
    this.hand = el(
      'div',
      { style: { position: 'absolute', left: '50%', top: '50%', width: U(96), height: U(96), transform: 'translate(-50%,-50%)', display: 'none', zIndex: '7' } },
      this.handRing,
      el('div', { style: { position: 'absolute', inset: '0', borderRadius: '50%', border: `${U(5)} solid #fff`, background: 'rgba(79,240,255,0.25)', boxShadow: `0 0 ${U(16)} #4ff0ff`, display: 'grid', placeItems: 'center', font: `${U(52)} sans-serif` } }, '✋'),
    );

    // コンボ
    this.comboNum = el('div', { style: { font: `${U(88)} ${fonts.retro}`, lineHeight: '1', color: '#ffd84f' } }, '0');
    this.comboEl = el(
      'div',
      { style: { position: 'absolute', right: U(40), top: U(268), textAlign: 'right', display: 'none', textShadow: `0 0 ${U(14)} rgba(255,140,0,0.8), 0 ${U(4)} 0 #000`, transformOrigin: '100% 50%' } },
      this.comboNum,
      el('div', { style: { font: `800 ${U(34)} ${fonts.body}`, color: colors.white } }, 'コンボ！'),
    );
    this.root.append(this.comboEl);

    // 画面外の敵を指す矢印
    for (let i = 0; i < 24; i++) {
      const a = el('div', {
        style: {
          position: 'absolute',
          left: '0',
          top: '0',
          width: '0',
          height: '0',
          borderTop: `${U(26)} solid transparent`,
          borderBottom: `${U(26)} solid transparent`,
          borderLeft: `${U(48)} solid ${colors.red}`,
          filter: 'drop-shadow(0 0 4px #000)',
          display: 'none',
        },
      });
      this.arrows.push(a);
      this.root.append(a);
    }

    this.vignette = el('div', {
      style: { position: 'absolute', inset: '0', boxShadow: `inset 0 0 ${U(220)} ${U(60)} rgba(255,40,60,0.9)`, opacity: '0', transition: 'opacity 0.35s' },
    });
    this.root.append(this.vignette);

    // ボスの警告（赤い帯）
    const stripe = (top: boolean) =>
      el(
        'div',
        {
          style: {
            position: 'absolute',
            left: '0',
            right: '0',
            [top ? 'top' : 'bottom']: '0',
            height: U(70),
            background: 'repeating-linear-gradient(-45deg, rgba(255,40,60,0.95) 0 40px, rgba(30,0,10,0.95) 40px 80px)',
            display: 'grid',
            placeItems: 'center',
            font: `${U(44)} ${fonts.retro}`,
            color: '#fff',
            textShadow: '0 0 8px #000, 0 3px 0 #000',
            letterSpacing: U(10),
          },
        },
        'きけん ！ ボス せっきん ！ きけん ！',
      );
    this.warnEl = el(
      'div',
      { style: { position: 'absolute', inset: '0', display: 'none', boxShadow: `inset 0 0 ${U(260)} ${U(40)} rgba(255,0,40,0.55)` } },
      stripe(true),
      stripe(false),
    );
    this.root.append(this.warnEl);

    this.flashEl = el('div', { style: { position: 'absolute', inset: '0', background: '#fff', opacity: '0' } });
    this.root.append(this.flashEl);

    this.banner = el('div', {
      style: {
        position: 'absolute',
        left: '0',
        right: '0',
        top: '30%',
        textAlign: 'center',
        display: 'none',
        textShadow: `0 0 ${U(24)} ${colors.orange}, 0 ${U(4)} 0 #000`,
      },
    });
    this.root.append(this.banner);

    this.toastEl = el('div', {
      style: { position: 'absolute', left: '50%', top: '62%', transform: 'translateX(-50%)', font: `800 ${U(48)} ${fonts.body}`, color: colors.orangeLight, textShadow: '0 0 10px #000', display: 'none' },
    });
    this.root.append(this.toastEl);

    this.panel = el('div', {
      style: { position: 'absolute', inset: '0', display: 'none', placeItems: 'center', background: 'rgba(11,21,48,0.55)', pointerEvents: 'auto', zIndex: '5' },
    });
    this.root.append(this.panel, this.hand);
  }

  // ---------------- 身振り ----------------
  setGestureMode(on: boolean) {
    if (on === this.gestureMode) return;
    this.gestureMode = on;
    this.mouseHint.style.display = on ? 'none' : 'flex';
    this.gestureHint.style.display = on ? 'flex' : 'none';
    if (this.dwellNote) this.dwellNote.style.visibility = on ? 'visible' : 'hidden';
    if (!on) this.setHand(null, null);
  }

  // カメラの小さなプレビュー（鏡像）と、手の位置・判定を重ねる
  attachCamera(video: HTMLVideoElement) {
    this.detachCamera();
    Object.assign(video.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'fill', transform: 'scaleX(-1)', opacity: '0.85' });
    this.camCanvas = el('canvas', { width: 320, height: 240, style: { position: 'absolute', inset: '0', width: '100%', height: '100%' } }) as HTMLCanvasElement;
    this.camLabel = el('div', { style: { font: `800 ${U(24)} ${fonts.body}`, textAlign: 'center', marginTop: U(6), color: '#bff8ff', whiteSpace: 'nowrap' } }, 'じゅんび ちゅう…');
    this.camBox = el(
      'div',
      { style: { position: 'absolute', right: U(24), bottom: U(100), zIndex: '7', ...box({ padding: U(8), borderColor: '#4ff0ff', borderRadius: U(18) }) } },
      el('div', { style: { position: 'relative', width: U(280), height: U(210), borderRadius: U(10), overflow: 'hidden', background: '#000' } }, video, this.camCanvas),
      this.camLabel,
    );
    this.root.append(this.camBox);
  }
  detachCamera() {
    this.camBox?.remove();
    this.camBox = this.camCanvas = this.camLabel = null;
  }

  // lm：33点（鏡像・0〜1）。aim/charge は本人の左右 'L'|'R'
  drawPose(
    lm: { x: number; y: number; visibility: number }[] | null,
    g: { aiming: boolean; aimHand: 'L' | 'R' | null; charging: boolean; chargeHand: 'L' | 'R' | null; raise: number },
    charge: number,
  ) {
    const c = this.camCanvas;
    if (!c || !this.camLabel) return;
    const x = c.getContext('2d');
    if (!x) return;
    const W = c.width;
    const H = c.height;
    x.clearRect(0, 0, W, H);
    let label = 'カメラの まえに たってね';
    if (lm) {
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
      // 「ここより上で ため」の線
      const yLine = (lm[0].y - sw * 0.3) * H;
      x.setLineDash([8, 6]);
      x.strokeStyle = g.charging ? '#F7931A' : 'rgba(255,225,79,0.75)';
      x.lineWidth = 3;
      x.beginPath();
      x.moveTo(0, yLine);
      x.lineTo(W, yLine);
      x.stroke();
      x.setLineDash([]);
      line(11, 12, 'rgba(255,255,255,0.8)');
      line(11, 23, 'rgba(255,255,255,0.5)');
      line(12, 24, 'rgba(255,255,255,0.5)');
      if (lm[0].visibility >= 0.4) {
        x.strokeStyle = 'rgba(255,255,255,0.8)';
        x.lineWidth = 4;
        x.beginPath();
        x.arc(lm[0].x * W, lm[0].y * H, sw * W * 0.32, 0, Math.PI * 2);
        x.stroke();
      }
      const arm = (s: 'L' | 'R') => {
        const [sh, elb, wr, ix] = s === 'L' ? [11, 13, 15, 19] : [12, 14, 16, 20];
        const col = g.aimHand === s && g.aiming ? '#4ff0ff' : g.chargeHand === s && g.charging ? '#F7931A' : 'rgba(255,255,255,0.8)';
        line(sh, elb, col, 6);
        line(elb, wr, col, 6);
        line(wr, ix, col, 4);
        if (lm[ix].visibility < 0.4) return;
        const [px, py] = P(ix);
        x.fillStyle = col;
        x.beginPath();
        x.arc(px, py, g.aimHand === s && g.aiming ? 11 : 7, 0, Math.PI * 2);
        x.fill();
        if (g.aimHand === s && g.aiming) {
          x.strokeStyle = '#fff';
          x.lineWidth = 3;
          x.stroke();
        }
        if (g.chargeHand === s && (g.charging || g.raise > 0.3)) {
          // ため手：上げぐあい／ためぐあいの わっか
          x.strokeStyle = '#F7931A';
          x.lineWidth = 6;
          x.beginPath();
          x.arc(px, py, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (g.charging ? Math.max(0.05, charge) : g.raise * 0.25));
          x.stroke();
        }
      };
      arm('L');
      arm('R');
      label = g.charging ? 'ためてる！ そのまま…' : g.aiming ? 'ゆびで ねらえ！' : 'かたてを まえに だして ねらおう';
    }
    if (this.camLabel.textContent !== label) this.camLabel.textContent = label;
  }

  // 身振りのカーソル（ボタンをえらぶ場面だけ）
  setHand(x: number | null, y: number | null, progress = 0) {
    if (x === null || y === null) {
      this.hand.style.display = 'none';
      return;
    }
    this.hand.style.display = 'block';
    this.hand.style.left = `${x}px`;
    this.hand.style.top = `${y}px`;
    this.handRing.style.background = `conic-gradient(#4ff0ff ${Math.min(1, progress) * 360}deg, transparent 0deg)`;
  }

  // ボタンに手をかざしつづけたら押す。進みぐあい（0〜1）を返す。x,y は container 内の px
  dwell(x: number, y: number, dt: number, sec: number): number {
    const r0 = this.root.getBoundingClientRect();
    const pad = 24 * (r0.width / 1920);
    let best = 0;
    for (const b of this.dwellBtns) {
      const r = b.el.getBoundingClientRect();
      const inside = x + r0.left >= r.left - pad && x + r0.left <= r.right + pad && y + r0.top >= r.top - pad && y + r0.top <= r.bottom + pad;
      b.p = inside ? b.p + dt / sec : Math.max(0, b.p - dt * 2);
      b.el.style.outline = b.p > 0 ? `${U(6)} solid #4ff0ff` : '';
      b.el.style.transform = b.p > 0 ? `scale(${1 + Math.min(1, b.p) * 0.06})` : '';
      if (b.p >= 1) {
        const cb = b.cb;
        this.resetDwell();
        cb();
        return 1;
      }
      best = Math.max(best, b.p);
    }
    return best;
  }
  resetDwell() {
    for (const b of this.dwellBtns) {
      b.p = 0;
      b.el.style.outline = '';
      b.el.style.transform = '';
    }
  }

  resize(w: number, h: number) {
    const s = Math.min(w / 1920, h / 1080);
    this.root.style.setProperty('--u', `${s}px`);
    this.root.style.setProperty('--s', String(s));
  }

  // 毎フレーム呼ばれる表示は「変わったときだけ」DOM に書く（スタイルの再計算・レイアウトを毎フレーム起こさない）
  private last: Record<string, string | number> = {};
  private put(key: string, v: string | number): boolean {
    if (this.last[key] === v) return false;
    this.last[key] = v;
    return true;
  }
  setHealth(frac: number) {
    const f = Math.max(0, Math.min(1, frac));
    this.healthFrac = f;
    if (!this.hurtT) this.setBitty(f <= 0.25 ? bittySurprised : bittyIdle);
    const w = Math.round(f * 1000) / 10;
    if (this.put('hw', w)) this.health.style.width = `${w}%`;
    const bg = f > 0.5 ? colors.green : f > 0.25 ? '#ffd34d' : colors.red;
    if (this.put('hbg', bg)) this.health.style.background = bg;
  }
  setScore(n: number) {
    if (this.put('score', n)) this.score.textContent = fmt(n);
  }
  setTime(sec: number) {
    const s = Math.max(0, Math.ceil(sec));
    if (!this.put('time', s)) return;
    this.time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    this.time.style.color = s <= 10 ? colors.red : colors.white;
  }
  setWave(text: string) {
    if (this.put('wave', text)) this.wave.textContent = text;
  }
  setBoss(frac: number | null, angry = false) {
    if (this.put('bossOn', frac === null ? 0 : 1)) this.bossWrap.style.display = frac === null ? 'none' : 'block';
    if (frac === null) {
      this.bossFrac = this.trailFrac = 1;
      return;
    }
    if (frac > this.bossFrac) this.trailFrac = frac;
    this.bossFrac = frac;
    const w = Math.round(Math.max(0, frac) * 1000) / 10;
    if (this.put('bossW', w)) this.bossBar.style.width = `${w}%`;
    const name = angry ? 'インフレだいまおう（いかり）' : 'インフレだいまおう';
    if (this.bossName.textContent !== name) this.bossName.textContent = name;
  }
  setCombo(n: number) {
    if (n === this.comboShown) return;
    if (n > this.comboShown) this.comboPop = 1;
    this.comboShown = n;
    this.comboEl.style.display = n >= 2 ? 'block' : 'none';
    this.comboNum.textContent = String(n);
    this.comboNum.style.color = n >= 8 ? '#ff7ae8' : n >= 4 ? '#7df0ff' : '#ffd84f';
  }
  hitMarker(weak: boolean) {
    this.hitT = 0.12;
    this.hitEl.style.opacity = '1';
    if (this.put('hitWeak', weak ? 1 : 0)) this.hitEl.querySelectorAll('div').forEach((d) => ((d as HTMLElement).style.background = weak ? '#ff7ae8' : '#fff'));
  }
  setWarning(on: boolean) {
    this.warnEl.style.display = on ? 'block' : 'none';
  }
  whiteFlash() {
    this.flashT = 0.9;
    this.flashEl.style.opacity = '1';
  }
  setCharge(frac: number, boosted: boolean) {
    const f = Math.round(Math.min(1, frac) * 100); // 1% きざみ（見た目は同じで書きこみが減る）
    if (this.put('charge', f)) {
      this.chargeFill.style.width = `${f}%`;
      this.chargeFill.style.background = f >= 100 ? '#fff' : colors.orange;
      this.crossRing.style.background = `conic-gradient(${colors.orange} ${f * 3.6}deg, transparent 0deg)`;
    }
    if (this.put('boosted', boosted ? 1 : 0)) this.chargeLabel.textContent = boosted ? 'キャノン きょうか中！' : 'マイニングキャノン';
  }
  setCrosshair(x: number | null, y: number | null) {
    // 位置は transform で動かす（left/top だとレイアウトのやり直しになる）
    const t = x === null || y === null ? 'translate(-50%,-50%)' : `translate(calc(${x.toFixed(1)}px - 50%),calc(${y.toFixed(1)}px - 50%))`;
    if (!this.put('cross', t)) return;
    const atCenter = x === null || y === null;
    if (this.put('crossMode', atCenter ? 1 : 0)) {
      this.cross.style.left = atCenter ? '50%' : '0';
      this.cross.style.top = atCenter ? '50%' : '0';
    }
    this.cross.style.transform = t;
  }
  // 身振りの自動連射中：照準を水色に光らせる（「あわせると うつ」が見てわかるように）
  private lockOn = false;
  setLockOn(on: boolean) {
    if (on === this.lockOn) return;
    this.lockOn = on;
    const ring = this.cross.children[1] as HTMLElement;
    ring.style.borderColor = on ? '#4ff0ff' : '#fff';
    ring.style.boxShadow = on ? `0 0 ${U(18)} #4ff0ff, 0 0 6px #000` : '0 0 6px #000';
    this.cross.style.scale = on ? '1.15' : '1';
  }
  setCrosshairVisible(v: boolean) {
    this.cross.style.display = v ? 'block' : 'none';
  }

  private setBitty(src: string) {
    if (this.bittySrc === src) return;
    this.bittySrc = src;
    this.bitty.style.backgroundImage = `url(${src})`;
  }

  damage() {
    // bitty くんが「いたっ」の顔に（0.7秒）
    this.setBitty(bittyHurt);
    clearTimeout(this.hurtT);
    this.hurtT = window.setTimeout(() => {
      this.hurtT = 0;
      this.setBitty(this.healthFrac <= 0.25 ? bittySurprised : bittyIdle);
    }, 700);
    this.vignette.style.transition = 'none';
    this.vignette.style.opacity = '1';
    void this.vignette.offsetWidth;
    this.vignette.style.transition = 'opacity 0.5s';
    this.vignette.style.opacity = '0';
  }

  showBanner(title: string, sub = '', clear = false) {
    const line = clear ? '#7dff9a' : colors.orange;
    const bg = clear ? '10,60,40' : '11,21,48';
    this.banner.replaceChildren(
      el(
        'div',
        {
          style: {
            padding: `${U(18)} 0 ${U(22)}`,
            background: `linear-gradient(90deg, rgba(${bg},0), rgba(${bg},0.85) 25%, rgba(${bg},0.85) 75%, rgba(${bg},0))`,
            borderTop: `${U(4)} solid ${line}`,
            borderBottom: `${U(4)} solid ${line}`,
          },
        },
        el('div', { style: { font: `${U(130)} ${fonts.retro}`, color: clear ? '#c8ffd4' : colors.white, lineHeight: '1.1' } }, title),
        el('div', { style: { font: `800 ${U(56)} ${fonts.body}`, color: clear ? '#7dff9a' : colors.orangeLight, marginTop: U(8) } }, sub),
      ),
    );
    this.banner.style.display = 'block';
    this.bannerT = 0;
    this.banner.style.textShadow = clear ? `0 0 ${U(24)} #2aff7a, 0 ${U(4)} 0 #000` : `0 0 ${U(24)} ${colors.orange}, 0 ${U(4)} 0 #000`;
  }
  hideBanner() {
    this.banner.style.display = 'none';
  }

  toast(text: string, sec = 2) {
    this.toastEl.textContent = text;
    this.toastEl.style.display = 'block';
    this.toastT = sec;
  }

  showHowto(gesture = false) {
    const p = howToPanel([
      { icon: mouseIcon('move'), text: 'マウスで\nねらう' },
      { icon: mouseIcon('left'), text: 'ひだり ずっと\nれんしゃ！' },
      { icon: mouseIcon('right'), text: 'みぎ ためて\nどかん！' },
      { icon: enemyIcon(), text: 'てきを\nうちおとせ' },
    ]);
    p.querySelectorAll('div').forEach((d) => (d.style.whiteSpace = 'pre-line'));
    const title = el('div', { style: { position: 'absolute', left: '0', right: '0', top: gesture ? '12%' : '14%', textAlign: 'center', font: `${U(96)} ${fonts.retro}`, color: colors.orange, textShadow: '0 4px 0 #000' } }, 'ビッティ ぼうえいたい');
    if (!gesture) {
      Object.assign(p.style, { position: 'absolute', left: '50%', top: '58%', transform: 'translate(-50%,-50%) scale(var(--s))', whiteSpace: 'nowrap' });
      this.howto = el('div', { style: { position: 'absolute', inset: '0', display: 'grid', placeItems: 'center', background: 'rgba(11,21,48,0.45)' } }, title, p);
    } else {
      // マウスと からだ を2だんで ならべる（1920×1080 基準で組んで、まとめて縮める）
      const g = howToPanel([
        { icon: gestureIcon('aim'), text: 'ゆびで\nねらう' },
        { icon: gestureIcon('auto'), text: 'あわせると\nじどうで うつ' },
        { icon: gestureIcon('charge'), text: 'てを あげて\nためて どかん' },
      ]);
      g.querySelectorAll('div').forEach((d) => (d.style.whiteSpace = 'pre-line'));
      g.style.borderColor = '#4ff0ff';
      const tag = (t: string, col: string) =>
        el('div', { style: { font: `52px ${fonts.retro}`, color: col, width: '240px', textAlign: 'center', textShadow: '0 4px 0 #000', lineHeight: '1.2', whiteSpace: 'pre-line' } }, t);
      const row = (a: HTMLElement, b: HTMLElement) => el('div', { style: { display: 'flex', alignItems: 'center', gap: '24px' } }, a, b);
      const stack = el(
        'div',
        {
          style: {
            position: 'absolute',
            left: '50%',
            top: '60%',
            width: '1880px',
            transform: 'translate(-50%,-50%) scale(calc(var(--s) * 0.74))',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '28px',
            whiteSpace: 'nowrap',
          },
        },
        row(tag('🖱️\nマウス', colors.orange), p),
        row(tag('📷\nからだ', '#4ff0ff'), g),
      );
      this.howto = el('div', { style: { position: 'absolute', inset: '0', background: 'rgba(11,21,48,0.72)', zIndex: '6' } }, title, stack);
    }
    this.root.append(this.howto);
  }
  hideHowto() {
    this.howto?.remove();
    this.howto = null;
  }

  private button(label: string, sub: string, color: string, onClick: () => void) {
    const b = el(
      'button',
      {
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          onClick();
        },
        onmousedown: (e: MouseEvent) => e.stopPropagation(),
        style: {
          font: `800 ${U(52)} ${fonts.body}`,
          color: colors.navy,
          background: color,
          border: 'none',
          borderRadius: U(28),
          padding: `${U(22)} ${U(54)}`,
          boxShadow: `0 ${U(8)} 0 rgba(0,0,0,0.4)`,
          cursor: 'pointer',
          lineHeight: '1.25',
        },
      },
      label,
      el('div', { style: { font: `800 ${U(28)} ${fonts.body}` } }, sub),
    );
    this.dwellBtns.push({ el: b, cb: onClick, p: 0 });
    return b;
  }

  private dwellHint() {
    this.dwellNote = el(
      'div',
      { style: { font: `800 ${U(32)} ${fonts.body}`, color: '#bff8ff', marginTop: U(18), visibility: this.gestureMode ? 'visible' : 'hidden' } },
      '✋ ボタンに てを かざしつづけると えらべるよ',
    );
    return this.dwellNote;
  }

  private countEl: HTMLElement | null = null;

  showOffer(price: number, onBuy: () => void, onSkip: () => void) {
    this.dwellBtns = [];
    this.countEl = el('div', { style: { font: `${U(44)} ${fonts.retro}`, color: colors.gray, marginTop: U(20) } });
    this.panel.replaceChildren(
      el(
        'div',
        { style: { ...box({ padding: `${U(40)} ${U(64)}`, textAlign: 'center', borderWidth: U(6) }) } },
        el('div', { style: { font: `${U(76)} ${fonts.retro}`, color: colors.red } }, 'ボスが くるぞ！'),
        el('div', { style: { font: `800 ${U(44)} ${fonts.body}`, margin: `${U(20)} 0` } }, 'マイニングキャノン きょうか'),
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: U(30), margin: `${U(10)} 0 ${U(30)}` } },
          el('img', { src: mouseIcon('right'), style: { width: U(140) } }),
          el('div', { style: { font: `800 ${U(40)} ${fonts.body}`, textAlign: 'left' } }, 'ためる じかんが', el('br'), el('span', { style: { color: colors.orange, fontSize: U(64) } }, 'はんぶん！')),
        ),
        el(
          'div',
          { style: { display: 'flex', gap: U(40), justifyContent: 'center' } },
          this.button(`${price} sats で かう`, 'Xキーでも かえるよ', colors.orange, onBuy),
          this.button('いらない', 'スペースキー', '#c8cde0', onSkip),
        ),
        this.dwellHint(),
        this.countEl,
      ),
    );
    this.panel.style.display = 'grid';
  }

  showContinue(price: number, onContinue: () => void, onQuit: () => void) {
    this.dwellBtns = [];
    this.countEl = el('div', { style: { font: `${U(120)} ${fonts.retro}`, color: colors.white, margin: `${U(10)} 0` } });
    this.panel.replaceChildren(
      el(
        'div',
        { style: { ...box({ padding: `${U(40)} ${U(64)}`, textAlign: 'center', borderWidth: U(6) }) } },
        el('div', { style: { font: `${U(80)} ${fonts.retro}`, color: colors.red } }, 'ざんだかが なくなった！'),
        el('div', { style: { font: `800 ${U(44)} ${fonts.body}`, marginTop: U(16) } }, 'コンティニューする？'),
        el('div', { style: { font: `800 ${U(30)} ${fonts.body}`, color: colors.gray } }, 'ざんだか まんたん ＆ このウェーブの はじめから'),
        this.countEl,
        el(
          'div',
          { style: { display: 'flex', gap: U(40), justifyContent: 'center' } },
          this.button(`${price} sats で つづける`, 'スペースキーでも OK', colors.orange, onContinue),
          this.button('おわる', 'Xキー', '#c8cde0', onQuit),
        ),
        this.dwellHint(),
      ),
    );
    this.panel.style.display = 'grid';
  }

  setCount(text: string) {
    if (this.countEl) this.countEl.textContent = text;
  }

  private rankEl: HTMLElement | null = null;
  showResult(title: string, sub: string, lines: [string, string][], before: number, score: number, rank: string, win: boolean) {
    this.countEl = null;
    this.panel.style.pointerEvents = 'none';
    const scoreEl = el('span', {}, fmt(before));
    this.resultRows = lines.map(([k, v]) =>
      el(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', gap: U(60), font: `800 ${U(36)} ${fonts.body}`, padding: `${U(4)} ${U(10)}`, borderBottom: `${U(2)} solid rgba(255,255,255,0.15)`, opacity: '0' } },
        el('span', {}, k),
        el('span', { style: { font: `${U(40)} ${fonts.retro}`, color: colors.orangeLight } }, v),
      ),
    );
    this.resultT = 0;
    this.resultAnim = { el: scoreEl, from: before, to: score, t: 0 };
    // ランキングの位置（あとから setResultRank で入る）と「もう1回」のひとこと
    this.rankEl = el('div', { style: { font: `800 ${U(44)} ${fonts.body}`, color: '#7dff9a', marginTop: U(12), minHeight: U(56), opacity: '0', transition: 'opacity 0.3s', textShadow: `0 ${U(3)} 0 #000` } }, '');
    this.panel.replaceChildren(
      el(
        'div',
        {
          style: {
            ...box({ padding: `${U(28)} ${U(80)} ${U(24)}`, textAlign: 'center', borderWidth: U(6), minWidth: U(820) }),
            background: 'linear-gradient(180deg, rgba(22,36,74,0.95), rgba(11,21,48,0.95))',
            boxShadow: `0 0 ${U(40)} ${win ? 'rgba(247,147,26,0.7)' : 'rgba(0,0,0,0.6)'}`,
          },
        },
        el(
          'div',
          { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: U(24) } },
          bittyPic(win ? bittyHappy : bittyHurt, U(160)),
          el(
            'div',
            { style: { textAlign: 'left' } },
            el('div', { style: { font: `${U(92)} ${fonts.retro}`, color: colors.orange, lineHeight: '1.05', textShadow: `0 ${U(4)} 0 #000` } }, title),
            el('div', { style: { font: `800 ${U(36)} ${fonts.body}`, color: colors.white, lineHeight: '1.5' } }, sub),
          ),
        ),
        el('div', { style: { margin: `${U(12)} auto 0`, maxWidth: U(700) } }, ...this.resultRows),
        el(
          'div',
          { style: { font: `${U(40)} ${fonts.retro}`, marginTop: U(16), color: colors.gray } },
          'スコア',
          el('div', { style: { font: `${U(110)} ${fonts.retro}`, color: colors.white, lineHeight: '1', textShadow: `0 0 ${U(20)} ${colors.orange}` } }, scoreEl),
        ),
        el(
          'div',
          { style: { display: 'inline-block', marginTop: U(12), padding: `${U(6)} ${U(36)}`, borderRadius: U(40), background: colors.orange, color: colors.navy, font: `800 ${U(38)} ${fonts.body}` } },
          `しょうごう：${rank}`,
        ),
        this.rankEl,
      ),
    );
    this.panel.style.display = 'grid';
  }
  // 結果画面の下に出すひとこと（ランキングの位置など）
  setResultRank(text: string, color = '#7dff9a') {
    if (!this.rankEl) return;
    this.rankEl.textContent = text;
    this.rankEl.style.color = color;
    this.rankEl.style.opacity = '1';
  }

  hidePanel() {
    this.dwellBtns = [];
    this.dwellNote = null;
    this.setHand(null, null);
    this.resultRows = [];
    this.resultAnim = null;
    this.rankEl = null;
    this.panel.style.display = 'none';
    this.panel.style.pointerEvents = 'auto';
    this.countEl = null;
  }

  // 画面外の敵の方向（角度はラジアン、画面の上が +）
  setArrows(list: { angle: number; big: boolean }[], w: number, h: number) {
    const u = Math.min(w / 1920, h / 1080);
    const mx = w / 2 - 70 * u;
    const my = h / 2 - 70 * u;
    for (let i = 0; i < this.arrows.length; i++) {
      const a = this.arrows[i];
      const it = list[i];
      if (!it) {
        if (this.put('arr' + i, 'none')) a.style.display = 'none';
        continue;
      }
      const cx = Math.cos(it.angle);
      const cy = Math.sin(it.angle);
      const k = Math.min(mx / Math.max(1e-6, Math.abs(cx)), my / Math.max(1e-6, Math.abs(cy)));
      const x = w / 2 + cx * k;
      const y = h / 2 - cy * k;
      if (this.put('arr' + i, 'block')) a.style.display = 'block';
      if (this.put('arrc' + i, it.big ? 1 : 0)) a.style.borderLeftColor = it.big ? '#ff4fd8' : colors.red;
      a.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${-it.angle}rad) scale(${it.big ? 1.6 : 1})`;
    }
  }

  floatText(text: string, x: number, y: number, color: string = colors.orangeLight, scale = 1) {
    const f = el(
      'div',
      {
        style: {
          position: 'absolute',
          left: `${x}px`,
          top: `${y}px`,
          transform: 'translate(-50%,-50%) scale(1.8)',
          font: `${U(52 * scale)} ${fonts.retro}`,
          color,
          whiteSpace: 'nowrap',
          textShadow: `0 0 ${U(10)} ${color}, 0 ${U(4)} 0 #000, 0 0 ${U(4)} #000`,
        },
      },
      text,
    );
    this.root.append(f);
    this.floats.push({ el: f, life: 1.0, max: 1.0, vy: -140, dy: 0 });
    if (this.floats.length > 14) this.floats.shift()!.el.remove();
  }

  // 毎フレーム（止まっている間は呼ばれない）
  tick(dt: number) {
    const u = parseFloat(this.root.style.getPropertyValue('--u')) || 1;
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life -= dt;
      const t = 1 - f.life / f.max;
      // ポンと大きく出て、すっと上へ消える
      const sc = t < 0.12 ? 1.8 - (t / 0.12) * 0.8 : 1;
      f.vy *= Math.exp(-dt * 3);
      f.dy += f.vy * u * dt; // 上へは transform で動かす（top を変えるとレイアウトのやり直しになる）
      f.el.style.transform = `translate(-50%,calc(-50% + ${f.dy.toFixed(1)}px)) scale(${sc})`;
      f.el.style.opacity = String(t < 0.6 ? 1 : Math.max(0, 1 - (t - 0.6) / 0.4));
      if (f.life <= 0) {
        f.el.remove();
        this.floats.splice(i, 1);
      }
    }
    if (this.toastT > 0) {
      this.toastT -= dt;
      if (this.toastT <= 0) this.toastEl.style.display = 'none';
    }
    // ボスの体力：白い残りがあとから縮む
    if (this.trailFrac > this.bossFrac) this.trailFrac = Math.max(this.bossFrac, this.trailFrac - dt * 0.35);
    const tw = Math.round(Math.max(0, this.trailFrac) * 1000) / 10;
    if (this.put('trail', tw)) this.bossTrail.style.width = `${tw}%`;
    if (this.comboPop > 0) {
      this.comboPop = Math.max(0, this.comboPop - dt * 6);
      this.comboEl.style.transform = `scale(${1 + this.comboPop * 0.45})`;
    }
    if (this.hitT > 0) {
      this.hitT -= dt;
      if (this.hitT <= 0) this.hitEl.style.opacity = '0';
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flashEl.style.opacity = String(Math.max(0, this.flashT / 0.9) ** 2);
    }
    if (this.banner.style.display === 'block') {
      this.bannerT += dt;
      const k = Math.min(1, this.bannerT / 0.25);
      const e = 1 - Math.pow(1 - k, 3);
      this.banner.style.transform = `scale(${1.6 - e * 0.6})`;
      this.banner.style.opacity = String(e);
    }
    if (this.warnEl.style.display === 'block') this.warnEl.style.opacity = String(0.6 + 0.4 * Math.abs(Math.sin(performance.now() / 160)));
    // 結果：行を順番に出して、スコアを数え上げる
    if (this.resultRows.length) {
      this.resultT += dt;
      this.resultRows.forEach((r, i) => {
        const k = Math.max(0, Math.min(1, (this.resultT - 0.3 - i * 0.35) / 0.25));
        r.style.opacity = String(k);
        r.style.transform = `translateX(${(1 - k) * 40}px)`;
      });
    }
    if (this.resultAnim) {
      const a = this.resultAnim;
      a.t += dt;
      const k = Math.max(0, Math.min(1, (a.t - 0.3 - this.resultRows.length * 0.35) / 1.0));
      a.el.textContent = fmt(a.from + (a.to - a.from) * (1 - Math.pow(1 - k, 3)));
    }
  }

  destroy() {
    clearTimeout(this.hurtT);
    this.root.remove();
  }
}
