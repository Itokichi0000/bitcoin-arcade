// スマホ向けの公開版（npm run build:web で静的ファイルを生成）。
// 決済なし（いつも無料）・ランキングなし・景品なし・管理画面なし・カメラのゲームは出さない。
// キーボードの代わりに、画面の上に十字キーとボタンを出す（押すと同じキーのイベントを window に送る）。
import type { GameModule } from '@bg/types';

export const WEB = import.meta.env.VITE_WEB === '1';

/** スマホで遊べるゲーム（カメラを使わないもの） */
export function webPlayable(m: GameModule): boolean {
  return !m.meta.controls.startsWith('camera');
}

const KEYS = {
  up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  ok: { key: ' ', code: 'Space', keyCode: 32 },
  b2: { key: 'x', code: 'KeyX', keyCode: 88 },
} as const;
type PadKey = keyof typeof KEYS;

function send(type: 'keydown' | 'keyup', k: PadKey) {
  const d = KEYS[k];
  const e = new KeyboardEvent(type, { key: d.key, code: d.code, bubbles: true, cancelable: true });
  // Phaser などは keyCode を見るので、合成イベントにも入れておく
  Object.defineProperty(e, 'keyCode', { get: () => d.keyCode });
  Object.defineProperty(e, 'which', { get: () => d.keyCode });
  window.dispatchEvent(e);
}

function padButton(k: PadKey, label: string, cls: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `wp-btn ${cls}`;
  b.textContent = label;
  b.setAttribute('aria-label', k);
  let down = false;
  const press = (e: PointerEvent) => {
    e.preventDefault();
    if (down) return;
    down = true;
    b.classList.add('on');
    try {
      b.setPointerCapture(e.pointerId);
    } catch {
      /* 古いブラウザ */
    }
    send('keydown', k);
  };
  const release = (e: PointerEvent) => {
    e.preventDefault();
    if (!down) return;
    down = false;
    b.classList.remove('on');
    send('keyup', k);
  };
  b.addEventListener('pointerdown', press);
  b.addEventListener('pointerup', release);
  b.addEventListener('pointercancel', release);
  b.addEventListener('lostpointercapture', release);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  return b;
}

const CSS = `
.web .corner{display:none!important}
.wp{position:fixed;inset:0;pointer-events:none;z-index:9999;display:none;
  -webkit-user-select:none;user-select:none;-webkit-touch-callout:none;touch-action:none}
body.web-playing.web-pad .wp{display:block}
.wp-btn{pointer-events:auto;position:absolute;border:2px solid rgba(255,255,255,.55);
  background:rgba(10,14,30,.38);color:#fff;font:700 20px/1 system-ui,sans-serif;border-radius:50%;
  width:clamp(48px,13vmin,72px);height:clamp(48px,13vmin,72px);display:grid;place-items:center;
  touch-action:none;-webkit-tap-highlight-color:transparent;padding:0}
.wp-btn.on{background:rgba(247,147,26,.75);border-color:#f7931a}
.wp-dpad{position:absolute;left:max(12px,env(safe-area-inset-left));bottom:max(12px,env(safe-area-inset-bottom));
  width:clamp(144px,39vmin,216px);height:clamp(144px,39vmin,216px)}
.wp-dpad .wp-btn{transform:translate(-50%,-50%)}
.wp-up{left:50%;top:16.7%}.wp-down{left:50%;top:83.3%}.wp-left{left:16.7%;top:50%}.wp-right{left:83.3%;top:50%}
.wp-ab{position:absolute;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom));
  width:clamp(130px,34vmin,190px);height:clamp(110px,30vmin,160px)}
.wp-ok{right:0;top:0;width:clamp(58px,16vmin,88px);height:clamp(58px,16vmin,88px);background:rgba(247,147,26,.45)}
.wp-b2{left:0;bottom:0}
.wp-home{pointer-events:auto;position:fixed;top:max(4px,env(safe-area-inset-top));left:max(4px,env(safe-area-inset-left));
  z-index:10000;border:1.5px solid rgba(255,255,255,.5);background:rgba(10,14,30,.45);color:#fff;border-radius:999px;
  font:700 12px/1 system-ui,sans-serif;padding:6px 10px;display:none;opacity:.8}
body.web-playing .wp-home{display:block}
.wp-rotate{display:none;position:fixed;inset:0;z-index:10001;background:#0b1530;color:#fff;
  place-items:center;text-align:center;font:700 20px/1.8 system-ui,sans-serif;padding:24px}
@media (orientation:portrait) and (pointer:coarse){.wp-rotate{display:grid}}
`;

/** 画面のコントローラーと「メニューへ」ボタンを出す。setPlaying(true) の間だけ見える（マウスのゲームはボタンだけ） */
export function mountWebControls(onHome: () => void): { setPlaying: (on: boolean, pad?: boolean) => void } {
  document.body.classList.add('web');
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);

  const pad = document.createElement('div');
  pad.className = 'wp';
  const dpad = document.createElement('div');
  dpad.className = 'wp-dpad';
  dpad.append(
    padButton('up', '▲', 'wp-up'),
    padButton('down', '▼', 'wp-down'),
    padButton('left', '◀', 'wp-left'),
    padButton('right', '▶', 'wp-right'),
  );
  const ab = document.createElement('div');
  ab.className = 'wp-ab';
  ab.append(padButton('ok', 'A', 'wp-ok'), padButton('b2', 'B', 'wp-b2'));
  pad.append(dpad, ab);

  const home = document.createElement('button');
  home.type = 'button';
  home.className = 'wp-home';
  home.textContent = '✕ メニュー';
  home.addEventListener('click', () => onHome());

  const rotate = document.createElement('div');
  rotate.className = 'wp-rotate';
  rotate.textContent = '📱 スマホを よこむきに してね';

  document.body.append(pad, home, rotate);
  return {
    setPlaying: (on, withPad = true) => {
      document.body.classList.toggle('web-playing', on);
      document.body.classList.toggle('web-pad', on && withPad);
    },
  };
}
