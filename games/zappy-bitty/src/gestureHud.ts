// 身振りの版の画面表示（DOM）：
//  - 右下のカメラ映像（鏡像）に、肩の線と腕の骨格を重ねる。かまえ中の腕は黄色、ばさっ！で羽のエフェクト
//  - ゲーム枠の下（道路のところ）に、左右の羽のメーター。自分の腕の高さに合わせて羽が上下し、ばさっ！で光る
//  - コンティニューの「りょうてを あげて」ゲージ
import type { CameraLandmark } from '@bg/types';
import { colors, el, fonts } from '@bg/ui';
import { DEFAULT_FLAP, LM, type FlapOutput } from './gesture';

const CSS = `
.zg-wings{position:absolute;left:0;right:0;bottom:3.4vh;height:9vh;display:flex;justify-content:center;align-items:center;gap:7vh;pointer-events:none;z-index:1;transition:opacity .3s}
.zg-wing{width:12vh;height:7vh;filter:drop-shadow(0 .4vh 0 rgba(0,0,0,.45))}
.zg-wing svg{width:100%;height:100%;overflow:visible}
.zg-pop{position:absolute;left:50%;top:50%;font:3.6vh ${fonts.retro};color:#ffd23f;text-shadow:0 .35vh 0 #6b3500, 0 0 1vh rgba(0,0,0,.5);pointer-events:none;z-index:1;white-space:nowrap}
.zb-panel.zg-compact{gap:1.8vh;padding-top:8vh;padding-bottom:7vh}
.zg-compact .zb-how{padding:1.1vh 2vh}
.zg-compact .zb-how svg{width:11vh;height:11vh}
.zg-compact .zb-how div{font-size:3vh}
.zg-compact .zb-cam{max-width:48vh}
.zg-gauge{width:44vh;height:3.4vh;border-radius:1.7vh;background:rgba(255,255,255,.15);border:.35vh solid ${colors.orange};overflow:hidden}
.zg-gauge div{height:100%;width:0;background:linear-gradient(90deg,#c46f00,${colors.orange},#ffd23f)}
.zg-camtag{position:absolute;left:1vh;top:1vh;font:800 1.9vh ${fonts.body};color:#fff;background:rgba(11,21,48,.72);padding:.3vh 1vh;border-radius:1vh}
`;

// 羽（左向き）。右は左右反転して使う
const WING = `<svg viewBox="-100 -50 110 80"><path class="f" d="M4 0 C -20 -6 -60 -14 -96 -6 C -84 2 -88 8 -76 10 C -84 16 -78 22 -64 22 C -66 30 -50 32 -38 26 C -30 32 -14 26 -6 16 Z" fill="${colors.orange}" stroke="#6b3500" stroke-width="5" stroke-linejoin="round"/><path d="M-10 4 C -30 4 -50 2 -70 0 M-12 12 C -28 14 -44 16 -56 16" stroke="#ffd9a0" stroke-width="4" fill="none" stroke-linecap="round" opacity=".8"/></svg>`;

export interface GestureHud {
  update(out: FlapOutput, lm: CameraLandmark[] | null): void;
  flap(at?: { x: number; y: number }): void; // at：「ばさっ!」を出す場所（ゲーム枠に対する 0〜1）
  gauge: HTMLElement; // コンティニュー用（オーバーレイに入れて使う）
  setGauge(p: number): void;
  destroy(): void;
}

/** rel（手首の高さ。肩で 0、下が＋）→ 羽の角度（度。＋で下がる） */
function wingAngle(rel: number): number {
  return Math.max(-40, Math.min(32, rel * 40));
}

export function createGestureHud(gameBox: HTMLElement, camBox: HTMLElement, video: HTMLVideoElement | null): GestureHud {
  const style = el('style', { textContent: CSS });
  const mk = (flip: boolean) => {
    const w = el('div', { className: 'zg-wing' });
    w.innerHTML = WING;
    if (flip) w.style.transform = 'scaleX(-1)';
    return w;
  };
  const wl = mk(false);
  const wr = mk(true);
  const wings = el('div', { className: 'zg-wings' }, wl, wr);
  wings.style.opacity = '0';
  const pop = el('div', { className: 'zg-pop', style: { opacity: '0' } }, 'ばさっ!');
  gameBox.append(style, wings, pop);

  // カメラ映像＋骨格
  const canvas = el('canvas', { width: 480, height: 270 });
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
  const tag = el('div', { className: 'zg-camtag' }, 'うでを ばさっ！で はばたく');
  if (video) Object.assign(video.style, { width: '100%', height: '100%', objectFit: 'cover' });
  camBox.replaceChildren(...(video ? [video] : []), canvas, tag);
  camBox.style.display = 'block';
  camBox.parentElement?.classList.add('zg-compact'); // 右のパネルにカメラが入るので、あそびかたのカードを小さく
  const g = canvas.getContext('2d')!;

  const fill = el('div');
  const gauge = el('div', { className: 'zg-gauge' }, fill);

  let flashUntil = 0;
  let lastAngles = ['', ''];
  let lastLm: CameraLandmark[] | null = null;
  let lastOut: FlapOutput | null = null;

  // 映像は object-fit: cover で 16:9 の枠に入る。カメラも 16:9（1280×720）なので座標はそのまま
  function draw() {
    const W = canvas.width;
    const H = canvas.height;
    g.clearRect(0, 0, W, H);
    const lm = lastLm;
    const out = lastOut;
    if (!lm || !out) return;
    const P = (i: number) => ({ x: lm[i].x * W, y: lm[i].y * H, v: lm[i].visibility });
    const ls = P(LM.lShoulder);
    const rs = P(LM.rShoulder);
    const now = performance.now();
    const flashing = now < flashUntil;
    // 肩の線（ここより上から振り下ろす）
    const sw = out.shoulderW * W;
    const lineY = (ls.y + rs.y) / 2 + DEFAULT_FLAP.armLine * out.shoulderW * H;
    g.save();
    g.setLineDash([10, 8]);
    g.strokeStyle = 'rgba(255,210,63,.85)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(Math.min(ls.x, rs.x) - sw * 1.6, lineY);
    g.lineTo(Math.max(ls.x, rs.x) + sw * 1.6, lineY);
    g.stroke();
    g.restore();
    // 胴と頭
    g.strokeStyle = 'rgba(255,255,255,.55)';
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(ls.x, ls.y);
    g.lineTo(rs.x, rs.y);
    g.stroke();
    const nose = P(LM.nose);
    if (nose.v > 0.4) {
      g.fillStyle = 'rgba(255,217,160,.8)';
      g.beginPath();
      g.arc(nose.x, nose.y, 7, 0, Math.PI * 2);
      g.fill();
    }
    // 腕
    const arms = [
      [LM.lShoulder, LM.lElbow, LM.lWrist],
      [LM.rShoulder, LM.rElbow, LM.rWrist],
    ] as const;
    arms.forEach(([si, ei, wi], k) => {
      const st = out.arms[k];
      if (st.rel === null) return;
      const s = P(si);
      const e = P(ei);
      const w = P(wi);
      const col = flashing ? colors.orange : st.armed ? '#ffd23f' : '#ffffff';
      g.strokeStyle = 'rgba(11,21,48,.6)';
      g.lineWidth = 14;
      g.beginPath();
      g.moveTo(s.x, s.y);
      g.lineTo(e.x, e.y);
      g.lineTo(w.x, w.y);
      g.stroke();
      g.strokeStyle = col;
      g.lineWidth = 8;
      g.stroke();
      g.fillStyle = col;
      g.beginPath();
      g.arc(w.x, w.y, flashing ? 14 : 10, 0, Math.PI * 2);
      g.fill();
    });
    if (flashing) {
      const p = 1 - (flashUntil - now) / 260;
      g.strokeStyle = `rgba(255,210,63,${1 - p})`;
      g.lineWidth = 6;
      for (const s of [ls, rs]) {
        g.beginPath();
        g.arc(s.x, s.y + sw * 0.6, sw * (0.8 + p * 1.2), 0.15 * Math.PI, 0.85 * Math.PI);
        g.stroke();
      }
    }
  }

  let raf = 0;
  const tick = () => {
    raf = 0;
    draw();
    if (performance.now() < flashUntil) raf = requestAnimationFrame(tick);
  };
  const redraw = () => {
    if (!raf) raf = requestAnimationFrame(tick);
  };

  return {
    gauge,
    update(out, lm) {
      lastLm = lm;
      lastOut = out;
      redraw();
      const seen = !!lm && (out.arms[0].rel !== null || out.arms[1].rel !== null);
      wings.style.opacity = seen ? '1' : '0';
      if (!seen) return;
      out.arms.forEach((a, k) => {
        // 映像は鏡像なので、体の左腕（k=0）は画面の左に映る＝左の羽
        const w = k === 0 ? wl : wr;
        const ang = a.rel === null ? '0' : wingAngle(a.rel).toFixed(0);
        if (ang === lastAngles[k]) return;
        lastAngles[k] = ang;
        // 左の羽：下げる＝反時計回り（－）。右の羽は scaleX(-1) 済みなので同じ式でよい
        const svg = w.firstElementChild as SVGElement;
        svg.style.transform = `rotate(${-Number(ang)}deg)`;
        svg.style.transformOrigin = '94% 62%';
        w.style.opacity = a.rel === null ? '.35' : '1';
      });
    },
    flap(at) {
      if (at) {
        pop.style.left = `${at.x * 100}%`;
        pop.style.top = `${at.y * 100}%`;
      }
      flashUntil = performance.now() + 260;
      redraw();
      for (const w of [wl, wr]) {
        w.animate([{ filter: 'drop-shadow(0 0 1.4vh #ffd23f) brightness(1.5)' }, { filter: 'drop-shadow(0 .4vh 0 rgba(0,0,0,.45))' }], { duration: 300, easing: 'ease-out' });
      }
      pop.animate(
        [
          { opacity: 1, transform: 'translate(-50%, 0) scale(.6) rotate(-8deg)' },
          { opacity: 1, transform: 'translate(-50%, -2vh) scale(1.1) rotate(-8deg)', offset: 0.3 },
          { opacity: 0, transform: 'translate(-50%, -4.5vh) scale(1) rotate(-8deg)' },
        ],
        { duration: 420, easing: 'ease-out' },
      );
    },
    setGauge(p) {
      fill.style.width = `${Math.round(Math.max(0, Math.min(1, p)) * 100)}%`;
    },
    destroy() {
      cancelAnimationFrame(raf);
      wings.remove();
      pop.remove();
      style.remove();
      camBox.replaceChildren();
      camBox.style.display = 'none';
      camBox.parentElement?.classList.remove('zg-compact');
    },
  };
}
