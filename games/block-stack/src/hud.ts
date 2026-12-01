// 画面の上にかぶせる DOM の表示（高さ・時間・のこりブロック・コンボ・あそびかた・結果・カメラ）。three は使わない。
import { colors, el, fonts } from '@bg/ui';
import bittyHappy from '../../../packages/ui/assets/bitty3d/front-happy.webp';
import bittyArmsup from '../../../packages/ui/assets/bitty3d/front-armsup.webp';
import bittySurprised from '../../../packages/ui/assets/bitty3d/front-surprised.webp';
import { LIVES } from './config';

const U = (n: number) => `calc(${n} * var(--u))`; // 1920×1080 基準の px を画面サイズに合わせる
const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

for (const u of [bittyHappy, bittyArmsup, bittySurprised]) new Image().src = u;

// 512px の bitty の絵からキャラのまわりを切り出す
function bittyPic(src: string, size: number) {
  return el('div', {
    style: {
      width: U(size),
      height: U(size),
      flex: 'none',
      backgroundImage: `url(${src})`,
      backgroundSize: `${(512 / 380) * 100}%`,
      backgroundPosition: `50% ${((290 - 190) / (512 - 380)) * 100}%`,
      backgroundRepeat: 'no-repeat',
      filter: 'drop-shadow(0 0.4vh 0.5vh rgba(0,0,0,0.5))',
    },
  });
}

// 身振りの説明の絵（棒人間。オレンジの あたま）
const FIG = (arms: string, extra = '') =>
  svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">${extra}` +
      `<g stroke="#0B1530" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M100 84 v58 M76 86 h48 M100 142 l-20 46 M100 142 l20 46"/>${arms.replace(/S/g, '#0B1530')}</g>` +
      `<g stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M100 84 v58 M76 86 h48 M100 142 l-20 46 M100 142 l20 46"/>${arms.replace(/S/g, '#fff')}</g>` +
      `<circle cx="100" cy="56" r="22" fill="#F7931A" stroke="#0B1530" stroke-width="6"/></svg>`,
  );

export const ICON = {
  banzai: FIG(
    `<path d="M76 86 l-22 -40 l-6 -30" stroke="S"/><path d="M124 86 l22 -40 l6 -30" stroke="S"/>`,
    `<g fill="#FFE14F" stroke="#0B1530" stroke-width="4"><path d="M30 10 l5 12 13 0 -10 8 4 13 -12 -8 -12 8 4 -13 -10 -8 13 0z"/><path d="M170 10 l5 12 13 0 -10 8 4 13 -12 -8 -12 8 4 -13 -10 -8 13 0z"/></g>`,
  ),
  clap: FIG(
    `<path d="M76 86 l-6 26 l26 -8" stroke="S"/><path d="M124 86 l6 26 l-26 -8" stroke="S"/>`,
    `<g stroke="#FFE14F" stroke-width="7" stroke-linecap="round"><path d="M100 70 v-0"/><path d="M72 104 l-22 -8"/><path d="M128 104 l22 -8"/><path d="M76 124 l-20 10"/><path d="M124 124 l20 10"/></g>`,
  ),
  space: svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="14" y="62" width="172" height="76" rx="16" fill="#fff" stroke="#0B1530" stroke-width="7"/>` +
      `<rect x="14" y="62" width="172" height="62" rx="16" fill="#F4F6FF"/><text x="100" y="108" font-size="34" font-weight="800" text-anchor="middle" fill="#0B1530" font-family="sans-serif">SPACE</text></svg>`,
  ),
  cut: svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">` +
      `<rect x="40" y="140" width="120" height="30" rx="6" fill="#F7931A" stroke="#0B1530" stroke-width="5"/>` +
      `<rect x="40" y="108" width="120" height="30" rx="6" fill="#FFB648" stroke="#0B1530" stroke-width="5"/>` +
      `<rect x="70" y="76" width="90" height="30" rx="6" fill="#F7931A" stroke="#0B1530" stroke-width="5"/>` +
      `<g transform="rotate(24 175 80)"><rect x="160" y="62" width="32" height="30" rx="6" fill="#F7931A" stroke="#0B1530" stroke-width="5" opacity="0.9"/></g>` +
      `<path d="M163 62 v52" stroke="#FF4D5E" stroke-width="6" stroke-dasharray="8 6"/>` +
      `<path d="M186 104 q6 22 -2 40" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M178 140 l6 8 6 -10" stroke="#fff" stroke-width="5" fill="none"/></svg>`,
  ),
  perfect: svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">` +
      `<rect x="40" y="140" width="120" height="30" rx="6" fill="#F7931A" stroke="#0B1530" stroke-width="5"/>` +
      `<rect x="40" y="108" width="120" height="30" rx="6" fill="#FFB648" stroke="#0B1530" stroke-width="5"/>` +
      `<rect x="40" y="62" width="120" height="30" rx="6" fill="#F7931A" stroke="#0B1530" stroke-width="5"/>` +
      `<path d="M100 96 v8" stroke="#fff" stroke-width="5"/><path d="M84 100 l-6 4 M116 100 l6 4" stroke="#fff" stroke-width="4"/>` +
      `<g fill="#FFE14F" stroke="#0B1530" stroke-width="4"><path d="M28 30 l6 14 15 0 -12 9 5 15 -14 -9 -14 9 5 -15 -12 -9 15 0z"/><path d="M160 22 l5 11 12 0 -10 7 4 12 -11 -7 -11 7 4 -12 -10 -7 12 0z"/></g></svg>`,
  ),
};

function box(extra: Partial<CSSStyleDeclaration> = {}): Partial<CSSStyleDeclaration> {
  return {
    background: 'linear-gradient(180deg, rgba(22,36,74,0.86), rgba(11,21,48,0.86))',
    border: `${U(4)} solid ${colors.orange}`,
    borderRadius: U(26),
    boxShadow: `0 ${U(8)} 0 rgba(0,0,0,0.25)`,
    color: colors.white,
    ...extra,
  };
}

const outline = (px: number, c = '#0B1530') => `0 ${U(px)} 0 ${c}, ${U(px)} 0 0 ${c}, 0 ${U(-px)} 0 ${c}, ${U(-px)} 0 0 ${c}, ${U(px)} ${U(px)} 0 ${c}, ${U(-px)} ${U(px)} 0 ${c}`;

export class Hud {
  root: HTMLElement;
  private height: HTMLElement;
  private stage: HTMLElement;
  private timeText: HTMLElement;
  private timeBar: HTMLElement;
  private timeBox: HTMLElement;
  private lives: HTMLElement[] = [];
  private livesBox: HTMLElement | null = null;
  private combo: HTMLElement;
  private banner: HTMLElement;
  private bannerSub: HTMLElement;
  private big: HTMLElement;
  private overlay: HTMLElement;
  private camBox: HTMLElement;
  private camCanvas: HTMLCanvasElement;
  private camLift: HTMLElement;
  private camClap: HTMLElement;
  private camFire: HTMLElement;
  private kbHint: HTMLElement;
  private popT = 0;
  private bannerT = 0;
  private bigT = 0;
  private fireT = 0;
  private ro: ResizeObserver;

  constructor(private container: HTMLElement) {
    this.root = el('div', {
      style: { position: 'absolute', inset: '0', pointerEvents: 'none', font: `800 ${U(40)} ${fonts.body}`, color: colors.white, overflow: 'hidden', userSelect: 'none' },
    });
    container.append(this.root);
    const fit = () => {
      const r = container.getBoundingClientRect();
      const s = Math.min(r.width / 1920, r.height / 1080) || 1;
      this.root.style.setProperty('--u', `${s}px`);
    };
    this.ro = new ResizeObserver(fit);
    this.ro.observe(container);
    fit();

    // 左上：高さ
    this.height = el('div', { style: { font: `${U(120)} ${fonts.retro}`, lineHeight: '1', color: colors.white, textShadow: outline(5) } }, '0');
    this.stage = el('div', { style: { font: `800 ${U(30)} ${fonts.body}`, color: '#0B1530', background: colors.orangeLight, borderRadius: U(999), padding: `${U(4)} ${U(20)}`, marginTop: U(6), alignSelf: 'flex-start' } }, 'そら');
    this.root.append(
      el(
        'div',
        { style: { position: 'absolute', left: U(36), top: U(28), display: 'flex', flexDirection: 'column', ...box({ padding: `${U(14)} ${U(30)} ${U(18)}` }) } },
        el('div', { style: { font: `800 ${U(32)} ${fonts.body}`, color: colors.orangeLight } }, 'たかさ'),
        el('div', { style: { display: 'flex', alignItems: 'baseline', gap: U(10) } }, this.height, el('span', { style: { font: `800 ${U(44)} ${fonts.body}` } }, 'だん')),
        this.stage,
      ),
    );

    // 上のまん中：時間
    this.timeText = el('div', { style: { font: `${U(64)} ${fonts.retro}`, lineHeight: '1', textAlign: 'center' } }, '75');
    this.timeBar = el('div', { style: { height: '100%', width: '100%', background: colors.green, borderRadius: U(999), transition: 'background 0.3s' } });
    this.timeBox = el(
      'div',
      { style: { position: 'absolute', left: '50%', top: U(28), transform: 'translateX(-50%)', width: U(380), ...box({ padding: `${U(10)} ${U(24)} ${U(16)}` }) } },
      el('div', { style: { display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: U(12) } }, el('span', { style: { font: `800 ${U(30)} ${fonts.body}`, color: colors.orangeLight } }, 'のこり'), this.timeText, el('span', { style: { font: `800 ${U(30)} ${fonts.body}` } }, 'びょう')),
      el('div', { style: { height: U(18), background: 'rgba(255,255,255,0.15)', borderRadius: U(999), marginTop: U(8), overflow: 'hidden' } }, this.timeBar),
    );
    this.root.append(this.timeBox);

    // 右上：のこりブロック
    const lifeRow = el('div', { style: { display: 'flex', gap: U(12), marginTop: U(6) } });
    for (let i = 0; i < LIVES; i++) {
      const b = el('div', {
        style: { width: U(66), height: U(46), borderRadius: U(10), background: `linear-gradient(180deg, #FFC24A 0 28%, ${colors.orange} 28% 82%, #2A1B3D 82%)`, border: `${U(4)} solid #0B1530`, display: 'grid', placeItems: 'center', font: `800 ${U(26)} ${fonts.body}`, color: '#fff', transition: 'transform 0.25s, opacity 0.25s, filter 0.25s' },
      }, '₿');
      this.lives.push(b);
      lifeRow.append(b);
    }
    this.livesBox = el('div', { style: { position: 'absolute', right: U(36), top: U(100), ...box({ padding: `${U(12)} ${U(26)} ${U(18)}` }) } }, el('div', { style: { font: `800 ${U(30)} ${fonts.body}`, color: colors.orangeLight } }, 'のこり ブロック'), lifeRow);
    this.root.append(this.livesBox);

    // コンボ・パーフェクトの文字（塔の上あたり）
    this.combo = el('div', { style: { position: 'absolute', left: '72%', top: U(400), transform: 'translateX(-50%)', textAlign: 'center', font: `800 ${U(84)} ${fonts.body}`, color: '#FFE14F', textShadow: outline(6), opacity: '0', whiteSpace: 'nowrap' } });
    this.root.append(this.combo);

    // バナー（ステージ・節目・ラストスパート）
    this.bannerSub = el('div', { style: { font: `800 ${U(48)} ${fonts.body}`, color: '#fff', marginTop: U(6), textShadow: outline(5) } });
    this.banner = el('div', {
      style: { position: 'absolute', left: '0', right: '0', top: U(180), textAlign: 'center', font: `800 ${U(104)} ${fonts.body}`, color: colors.orangeLight, textShadow: outline(7), opacity: '0', transform: 'scale(0.6)', transition: 'opacity 0.2s, transform 0.35s cubic-bezier(.2,1.6,.4,1)' },
    });
    this.root.append(this.banner);

    // カウントダウンなど大きな文字
    this.big = el('div', { style: { position: 'absolute', inset: '0', display: 'grid', placeItems: 'center', font: `${U(260)} ${fonts.retro}`, color: '#fff', textShadow: `${outline(8)}, 0 0 ${U(40)} ${colors.orange}`, opacity: '0' } });
    this.root.append(this.big);

    // 全面パネル（あそびかた・もどってね・結果）
    this.overlay = el('div', { style: { position: 'absolute', inset: '0', display: 'none', placeItems: 'center', background: 'rgba(8,14,36,0.55)' } });
    this.root.append(this.overlay);

    // カメラ（右下）
    this.camCanvas = el('canvas', { width: 320, height: 240, style: { position: 'absolute', inset: '0', width: '100%', height: '100%' } });
    this.camLift = el('div', { style: { position: 'absolute', left: '0', right: '0', bottom: '0', height: '0%', background: 'linear-gradient(0deg, #FFE14F, #F7931A)', borderRadius: U(8) } });
    this.camClap = el('div', { style: { position: 'absolute', left: '0', right: '0', bottom: '0', height: '0%', background: 'linear-gradient(0deg, #5CF2FF, #3DDC84)', borderRadius: U(8) } });
    this.camFire = el('div', { style: { position: 'absolute', inset: '0', display: 'grid', placeItems: 'center', font: `800 ${U(56)} ${fonts.body}`, color: '#FFE14F', textShadow: outline(5), opacity: '0' } }, 'おとす！');
    const gauge = (fill: HTMLElement, icon: string) =>
      el(
        'div',
        { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: U(4) } },
        el('div', { style: { position: 'relative', width: U(30), height: U(150), background: 'rgba(255,255,255,0.15)', borderRadius: U(8), overflow: 'hidden' } }, fill),
        el('img', { src: icon, style: { width: U(54), height: U(54) } }),
      );
    this.camBox = el(
      'div',
      { style: { position: 'absolute', left: U(36), top: U(330), display: 'none', gap: U(12), alignItems: 'flex-end', ...box({ padding: U(12), borderRadius: U(20) }) } },
      gauge(this.camLift, ICON.banzai),
      gauge(this.camClap, ICON.clap),
      el('div', { style: { position: 'relative', width: U(300), height: U(225), borderRadius: U(12), overflow: 'hidden', background: '#000' } }, this.camCanvas, this.camFire),
    );
    this.root.append(this.camBox);

    // キーボードの案内（左下）
    this.kbHint = el(
      'div',
      { style: { position: 'absolute', left: U(36), bottom: U(30), display: 'flex', alignItems: 'center', gap: U(14), ...box({ padding: `${U(8)} ${U(22)}`, borderRadius: U(18) }), font: `800 ${U(32)} ${fonts.body}` } },
      el('img', { src: ICON.space, style: { width: U(90), height: U(90) } }),
      'スペースで おとす',
    );
    this.root.append(this.kbHint);
    this.root.append(el('div', { style: { position: 'absolute', left: '50%', bottom: U(18), transform: 'translateX(-50%)', font: `${U(26)} ${fonts.retro}`, color: 'rgba(255,255,255,0.75)', textShadow: outline(2), letterSpacing: U(3) } }, 'BLOCK STACK'));
  }

  attachCamera(video: HTMLVideoElement) {
    Object.assign(video.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)', opacity: '0.9' });
    this.camCanvas.parentElement!.prepend(video);
    this.camBox.style.display = 'flex';
  }

  showCamBox(on: boolean) {
    this.camBox.style.display = on ? 'flex' : 'none';
  }

  setKbHint(on: boolean) {
    this.kbHint.style.display = on ? 'flex' : 'none';
  }

  /** カメラの上に 体の線と手首を描く（座標は鏡像済み 0〜1） */
  drawPose(lm: { x: number; y: number; visibility: number }[] | null, lift: number, clap: number) {
    const g = this.camCanvas.getContext('2d')!;
    g.clearRect(0, 0, 320, 240);
    this.camLift.style.height = `${Math.round(lift * 100)}%`;
    this.camClap.style.height = `${Math.round(clap * 100)}%`;
    if (!lm) return;
    const P = (i: number) => (lm[i] && lm[i].visibility > 0.45 ? { x: lm[i].x * 320, y: lm[i].y * 240 } : null);
    const line = (a: number, b: number) => {
      const p = P(a);
      const q = P(b);
      if (!p || !q) return;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(q.x, q.y);
      g.stroke();
    };
    g.lineCap = 'round';
    g.lineWidth = 6;
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    for (const [a, b] of [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]]) line(a, b);
    for (const i of [15, 16]) {
      const p = P(i);
      if (!p) continue;
      g.beginPath();
      g.arc(p.x, p.y, 13, 0, Math.PI * 2);
      g.fillStyle = lift > 0.85 ? '#FFE14F' : '#F7931A';
      g.fill();
      g.lineWidth = 4;
      g.strokeStyle = '#0B1530';
      g.stroke();
    }
  }

  fire() {
    this.fireT = 0.5;
  }

  setHeight(n: number) {
    this.height.textContent = String(n);
    this.height.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-out' });
  }

  setStage(name: string) {
    this.stage.textContent = name;
  }

  setTime(sec: number, total: number, spurt: boolean) {
    const s = Math.max(0, Math.ceil(sec));
    if (this.timeText.textContent !== String(s)) {
      this.timeText.textContent = String(s);
      if (s <= 5 && s > 0) this.timeText.animate([{ transform: 'scale(1.5)', color: '#FF4D5E' }, { transform: 'scale(1)' }], { duration: 300 });
    }
    this.timeBar.style.width = `${Math.max(0, (sec / total) * 100)}%`;
    this.timeBar.style.background = sec <= 5 ? colors.red : spurt ? colors.orange : colors.green;
    this.timeBox.style.borderColor = spurt ? colors.red : colors.orange;
  }

  setLives(n: number, gained = false) {
    let lost = false;
    this.lives.forEach((b, i) => {
      const on = i < n;
      const was = b.dataset.on !== '0';
      b.dataset.on = on ? '1' : '0';
      b.style.opacity = on ? '1' : '0.25';
      b.style.filter = on ? 'none' : 'grayscale(1)';
      b.style.transform = on ? 'scale(1)' : 'scale(0.8) rotate(-12deg)';
      if (was && !on) {
        lost = true;
        // へった：赤く光って ガタッ
        b.animate([{ transform: 'scale(1.3)', filter: 'none', background: '#FF4D5E' }, { transform: 'scale(1.1) rotate(10deg)' }, { transform: 'scale(0.8) rotate(-12deg)' }], { duration: 450, easing: 'ease-out' });
      } else if (!was && on && gained) {
        b.animate([{ transform: 'scale(0.2)', opacity: 0 }, { transform: 'scale(1.5)', opacity: 1, offset: 0.6 }, { transform: 'scale(1)' }], { duration: 520, easing: 'cubic-bezier(.2,1.6,.4,1)' });
      }
    });
    if (lost && this.livesBox) this.livesBox.animate([{ borderColor: colors.red, transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' }, { transform: 'translateX(-4px)' }, { borderColor: colors.orange, transform: 'none' }], { duration: 380 });
    if (gained && this.livesBox) this.livesBox.animate([{ boxShadow: `0 0 ${U(40)} #7CFFEA` }, { boxShadow: `0 ${U(8)} 0 rgba(0,0,0,0.25)` }], { duration: 900 });
  }

  /** プレイ中だけの表示（カメラ・キーボードの案内）を出す／かくす。結果画面では すっきりさせる */
  showPlayWidgets(on: boolean) {
    for (const e of [this.camBox, this.kbHint]) {
      e.style.transition = 'opacity 0.3s';
      e.style.opacity = on ? '1' : '0';
    }
  }

  /** パーフェクトなどの文字を出す */
  pop(text: string, color = '#FFE14F', sub = '') {
    this.combo.innerHTML = '';
    this.combo.append(text);
    if (sub) this.combo.append(el('div', { style: { font: `800 ${U(52)} ${fonts.body}`, color: '#fff' } }, sub));
    this.combo.style.color = color;
    this.combo.animate(
      [
        { opacity: 0, transform: 'translateX(-50%) scale(0.5)' },
        { opacity: 1, transform: 'translateX(-50%) scale(1.15)', offset: 0.15 },
        { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.3 },
        { opacity: 1, transform: 'translateX(-50%) translateY(0)', offset: 0.75 },
        { opacity: 0, transform: 'translateX(-50%) translateY(-40px)' },
      ],
      { duration: 1000, easing: 'ease-out' },
    );
    this.popT = 1;
  }

  showBanner(text: string, sub = '', color: string = colors.orangeLight, sec = 2.2) {
    this.banner.innerHTML = '';
    this.banner.append(text);
    this.bannerSub.textContent = sub;
    if (sub) this.banner.append(this.bannerSub);
    this.banner.style.color = color;
    this.banner.style.opacity = '1';
    this.banner.style.transform = 'scale(1)';
    this.bannerT = sec;
  }

  showBig(text: string, sec = 0.8, size = 260) {
    this.big.textContent = text;
    this.big.style.font = `${U(size)} ${fonts.retro}`;
    this.big.style.opacity = '1';
    this.big.animate([{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 220, easing: 'ease-out' });
    this.bigT = sec;
  }

  /** ことば（スタート！など）を大きく */
  showWord(text: string, sec = 0.8) {
    this.big.textContent = text;
    this.big.style.font = `800 ${U(200)} ${fonts.body}`;
    this.big.style.opacity = '1';
    this.big.animate([{ transform: 'scale(1.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 220, easing: 'ease-out' });
    this.bigT = sec;
  }

  hideBig() {
    this.bigT = 0;
    this.big.style.opacity = '0';
  }

  update(dt: number) {
    if (this.popT > 0) this.popT -= dt;
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) {
        this.banner.style.opacity = '0';
        this.banner.style.transform = 'scale(0.6)';
      }
    }
    if (this.bigT > 0) {
      this.bigT -= dt;
      if (this.bigT <= 0) this.big.style.opacity = '0';
    }
    if (this.fireT > 0) {
      this.fireT -= dt;
      this.camFire.style.opacity = String(Math.min(1, this.fireT * 3));
    }
  }

  // ---------- 全面パネル ----------
  hideOverlay() {
    this.overlay.style.display = 'none';
    this.overlay.style.paddingLeft = '0';
    this.overlay.innerHTML = '';
  }

  private card(icon: string, text: string | Node, w = 240, box = 180) {
    return el(
      'div',
      { style: { width: U(w), display: 'flex', flexDirection: 'column', alignItems: 'center', gap: U(10), textAlign: 'center' } },
      el('div', { style: { width: U(box), height: U(box), borderRadius: U(28), background: 'rgba(255,255,255,0.1)', display: 'grid', placeItems: 'center' } }, el('img', { src: icon, style: { width: U(box * 0.9), height: U(box * 0.9) } })),
      el('div', { style: { font: `800 ${U(36)} ${fonts.body}`, lineHeight: '1.25' } }, text),
    );
  }

  /** あそびかた（カメラがあれば身振りの絵も。カメラのプレビューは左に出るので、パネルは右に寄せる） */
  showHowto(camera: boolean) {
    this.overlay.innerHTML = '';
    this.overlay.style.display = 'grid';
    this.overlay.style.paddingLeft = camera ? U(420) : '0';
    const or = (t: string) => el('div', { style: { font: `800 ${U(38)} ${fonts.body}`, color: colors.orangeLight, alignSelf: 'center', marginTop: U(-50) } }, t);
    const ctrl = el('div', { style: { display: 'flex', gap: U(14), alignItems: 'flex-start' } });
    if (camera) ctrl.append(this.card(ICON.banzai, 'ばんざい'), or('か'), this.card(ICON.clap, 'てを たたく'), or('か'));
    ctrl.append(this.card(ICON.space, 'スペース'));
    const panel = el(
      'div',
      { style: { ...box({ padding: `${U(30)} ${U(50)} ${U(36)}`, borderRadius: U(40) }), display: 'flex', flexDirection: 'column', alignItems: 'center', gap: U(22) } },
      el('div', { style: { font: `800 ${U(76)} ${fonts.body}`, color: colors.orangeLight, textShadow: outline(5), whiteSpace: 'nowrap' } }, 'つみあげろ！ブロックチェーン'),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: U(26) } }, ctrl, el('div', { style: { font: `800 ${U(64)} ${fonts.body}`, color: '#FFE14F' } }, '➜'), el('div', { style: { font: `800 ${U(52)} ${fonts.body}`, lineHeight: '1.2', textAlign: 'center', whiteSpace: 'nowrap' } }, 'ブロックを', el('br'), 'おとす！')),
      el('div', { style: { display: 'flex', gap: U(60) } }, this.card(ICON.perfect, el('span', {}, 'ぴったり かさねると', el('br'), 'ボーナス！'), 400), this.card(ICON.cut, el('span', {}, 'はみでた ところは', el('br'), 'きれちゃう'), 400)),
      el('div', { id: 'bs-start', style: { font: `800 ${U(46)} ${fonts.body}`, color: '#0B1530', background: colors.orange, borderRadius: U(999), padding: `${U(12)} ${U(48)}`, boxShadow: `0 ${U(8)} 0 ${colors.orangeDark}` } }, camera ? 'ばんざい で スタート！' : 'スペース で スタート！'),
    );
    this.overlay.append(panel);
    panel.animate([{ transform: 'scale(0.85)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 300, easing: 'ease-out' });
  }

  howtoReady(on: boolean) {
    const b = this.overlay.querySelector<HTMLElement>('#bs-start');
    if (b) b.style.opacity = on ? '1' : '0.45';
  }

  showAway() {
    this.overlay.innerHTML = '';
    this.overlay.style.display = 'grid';
    this.overlay.append(
      el(
        'div',
        { style: { ...box({ padding: `${U(40)} ${U(70)}`, borderRadius: U(40) }), display: 'flex', alignItems: 'center', gap: U(30) } },
        bittyPic(bittySurprised, 220),
        el('div', { style: { font: `800 ${U(72)} ${fonts.body}`, lineHeight: '1.3' } }, 'カメラの まえに', el('br'), 'もどってね'),
      ),
    );
  }

  showResult(r: { height: number; perfect: number; maxCombo: number; rank: { title: string; color: string }; best: boolean; top: number; camera: boolean }) {
    this.overlay.innerHTML = '';
    this.overlay.style.display = 'grid';
    this.overlay.style.paddingLeft = '0';
    this.overlay.style.background = 'radial-gradient(ellipse at 50% 50%, rgba(8,14,36,0.25), rgba(8,14,36,0.6))';
    const stat = (label: string, v: string) =>
      el('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: U(240) } }, el('div', { style: { font: `800 ${U(34)} ${fonts.body}`, color: colors.orangeLight } }, label), el('div', { style: { font: `${U(80)} ${fonts.retro}`, lineHeight: '1.1' } }, v));
    // つぎの めあて（もう1回 あそびたくなる ひとこと）
    let goal: string;
    if (r.best) goal = r.top > 0 ? `いままでの 1い（${r.top}だん）を こえた！` : 'いまの 1い！ ランキングに のるよ';
    else if (r.top - r.height <= 3) goal = `1いまで あと ${r.top - r.height + 1}だん！ おしい！`;
    else goal = `1いは ${r.top}だん。 つぎは もっと たかく！`;
    const goalEl = el('div', { style: { font: `800 ${U(40)} ${fonts.body}`, color: '#0B1530', background: r.best ? '#FFE14F' : '#9FE8FF', borderRadius: U(999), padding: `${U(8)} ${U(34)}`, marginTop: U(6), whiteSpace: 'nowrap' } }, goal);
    this.resultHint = el('div', { style: { font: `800 ${U(34)} ${fonts.body}`, color: 'rgba(255,255,255,0.85)', marginTop: U(4), opacity: '0', transition: 'opacity 0.4s' } }, r.camera ? 'ばんざい で つぎへ' : 'スペース で つぎへ');
    const panel = el(
      'div',
      { style: { ...box({ padding: `${U(30)} ${U(70)} ${U(34)}`, borderRadius: U(40) }), display: 'flex', alignItems: 'center', gap: U(40), marginTop: U(-20) } },
      bittyPic(r.height >= 10 ? bittyArmsup : bittyHappy, 340),
      el(
        'div',
        { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: U(12) } },
        el('div', { style: { font: `800 ${U(56)} ${fonts.body}` } }, r.best ? 'すごい！ きょうの ベスト！' : 'できあがり！'),
        el('div', { style: { display: 'flex', alignItems: 'baseline', gap: U(16) } }, el('span', { style: { font: `800 ${U(48)} ${fonts.body}` } }, 'たかさ'), el('span', { style: { font: `${U(180)} ${fonts.retro}`, lineHeight: '1', color: '#FFE14F', textShadow: outline(6) } }, String(r.height)), el('span', { style: { font: `800 ${U(64)} ${fonts.body}` } }, 'だん')),
        el('div', { style: { font: `800 ${U(52)} ${fonts.body}`, color: r.rank.color, textShadow: outline(4) } }, r.rank.title),
        el('div', { style: { display: 'flex', gap: U(30), marginTop: U(2) } }, stat('ぴったり', `${r.perfect}`), stat('さいだい れんぞく', `${r.maxCombo}`)),
        goalEl,
        this.resultHint,
      ),
    );
    this.overlay.append(panel);
    panel.animate([{ transform: 'translateY(60px) scale(0.9)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,1.4,.4,1)' });
    goalEl.animate([{ transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(0.4)', opacity: 0, offset: 0.5 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.8 }, { transform: 'scale(1)' }], { duration: 1100, easing: 'ease-out' });
  }

  private resultHint: HTMLElement | null = null;
  /** 結果画面で「つぎへ」が きくように なった */
  resultReady() {
    if (this.resultHint) this.resultHint.style.opacity = '1';
  }

  dispose() {
    this.ro.disconnect();
    this.root.remove();
  }
}
