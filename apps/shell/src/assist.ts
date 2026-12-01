// メニューを声と身振りでも操作できるようにする（来場者向け）。
// ・身振り：手をのばすと画面に大きな手のカーソルが出る。ゲームに向けると選ばれ、そのまま手を止めておくと決定。
//   カメラ映像そのものは画面に出さない（カーソルと案内だけ）
// ・声：Chrome の端末内認識だけ（外に送らない）。「つぎ」「まえ」「あそぶ」、ゲーム名
import { el } from '@bg/ui';
import type { CameraController } from '@bg/camera';
import type { CameraFrame } from '@bg/types';
import { createGestureDetector } from './gesture';
import { createVoice, MENU_WORDS, GAME_ALIASES, type VoiceState } from './voice';

export const HOVER_MS = 220; // 手が乗ってから選ぶまで（境目でちらつかないように）
export const DWELL_MS = 3000; // 手が乗ってから決定まで（説明を読めるよう長め）
export const DWELL_FAST_MS = 1800; // 支払い画面の「やめる」など、読む必要のないボタン（data-dwell-ms で指定）

export interface AssistOptions {
  camera(): CameraController; // シェルと共有のカメラ
  stage(): HTMLElement; // 1920×1080 の舞台（カーソルの座標の基準）
  onHover(target: string): void; // data-gesture の値（例 'game:3'、'play'）に手が乗った
  onDwell(target: string): void; // 手を止めて決定
  onPerson(): void; // 人が映った（デモ画面から戻す）
  onSpeech(text: string): void; // 聞き取れた文（確定）
}

export function createAssist(o: AssistOptions) {
  const detector = createGestureDetector();
  let cam: CameraController | null = null;
  let offFrame: (() => void) | null = null;
  let camWanted = false;
  let voiceWanted = false;
  let camState: 'off' | 'starting' | 'on' | 'error' = 'off';
  let person = false;

  // ---- 案内（右上） ----
  const handLine = el('div', { className: 'assist-line hand' });
  const voiceLine = el('div', { className: 'assist-line voice' });
  const heard = el('div', { className: 'assist-heard' });
  const root = el('div', { className: 'assist passthrough' }, el('div', { className: 'assist-text' }, handLine, voiceLine, heard));

  // ---- 手のカーソル（舞台の上に大きく） ----
  const ring = el('div', { className: 'gcur-ring' });
  const cursor = el('div', { className: 'gcur passthrough' }, ring, el('div', { className: 'gcur-hand' }, '✋'));
  cursor.style.display = 'none';

  function renderVoice(s: VoiceState) {
    voiceLine.classList.toggle('off', s !== 'listening');
    voiceLine.textContent = s === 'listening' ? '🎤 こえでも OK「つぎ」「あそぶ」' : '';
    layout();
  }
  function layout() {
    const showHand = camState === 'on';
    handLine.style.display = showHand ? '' : 'none';
    handLine.textContent = person ? '✋ てを むけて えらぶ → そのまま まつと スタート' : '🙋 カメラの まえで てを のばしてね';
    root.style.display = showHand || voice.state === 'listening' ? '' : 'none';
  }

  // ---- 声 ----
  const phrases = [...MENU_WORDS.next, ...MENU_WORDS.prev, ...MENU_WORDS.ok, ...MENU_WORDS.cancel, ...Object.values(GAME_ALIASES).flat()];
  let heardTimer = 0;
  const voice = createVoice({
    phrases,
    continuous: true,
    onState: renderVoice,
    onText(text, final) {
      heard.textContent = `「${text}」`;
      heard.classList.toggle('final', final);
      heard.classList.add('show');
      clearTimeout(heardTimer);
      heardTimer = window.setTimeout(() => heard.classList.remove('show'), 1800);
      if (final) o.onSpeech(text);
    },
  });

  // ---- 手のカーソルと「止めて決定」 ----
  let target: string | null = null;
  let targetEl: HTMLElement | null = null;
  let since = 0;
  let hovered = false;
  let fired = false;

  let dwellMs = DWELL_MS;
  function setTarget(t: string | null, elx: HTMLElement | null, now: number) {
    if (t === target && elx === targetEl) return;
    if (targetEl) {
      targetEl.classList.remove('gpoint');
      targetEl.style.removeProperty('--dwell');
    }
    target = t;
    targetEl = elx;
    targetEl?.classList.add('gpoint');
    dwellMs = Number(elx?.dataset.dwellMs) || DWELL_MS;
    since = now;
    hovered = false;
    fired = false;
  }

  // カーソルは transform で動かす（left/top だと毎回レイアウトが走る）
  let shown = false;
  function pointAt(p: { x: number; y: number } | undefined, now: number) {
    const stage = o.stage();
    if (!p || root.style.visibility === 'hidden') {
      if (shown) {
        cursor.style.display = 'none';
        shown = false;
      }
      setTarget(null, null, now);
      return;
    }
    if (cursor.parentElement !== stage) stage.append(cursor);
    if (!shown) {
      cursor.style.display = '';
      shown = true;
    }
    cursor.style.transform = `translate3d(${(p.x * 1920).toFixed(1)}px, ${(p.y * 1080).toFixed(1)}px, 0)`;
    // カーソルの下にある「選べるもの」
    const r = stage.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + p.x * r.width, r.top + p.y * r.height);
    const elx = (hit?.closest('[data-gesture]') as HTMLElement | null) ?? null;
    setTarget(elx?.dataset.gesture ?? null, elx, now);
    let prog = 0;
    if (target && !fired) {
      const t = now - since;
      if (!hovered && t >= HOVER_MS) {
        hovered = true;
        o.onHover(target);
      }
      // 少し乗せてから進み始める（通りがかりの手で進まない）
      prog = Math.min(1, Math.max(0, t - HOVER_MS) / (dwellMs - HOVER_MS));
      if (prog >= 1) {
        fired = true;
        o.onDwell(target);
      }
    }
    const shownProg = fired ? 1 : prog;
    ring.style.setProperty('--p', shownProg.toFixed(3));
    targetEl?.style.setProperty('--dwell', shownProg.toFixed(3));
    cursor.classList.toggle('on', !!target);
  }

  function onFrame(f: CameraFrame) {
    const now = performance.now();
    const { view } = detector.update(f, now);
    if (view.person !== person) {
      person = view.person;
      layout();
    }
    if (view.person) o.onPerson();
    pointAt(view.pointer, now);
  }

  async function startCamera() {
    if (camState === 'starting' || camState === 'on') return;
    cam = o.camera();
    camState = 'starting';
    try {
      if (!cam.running) await cam.start('pose');
      if (!camWanted) return; // 待っている間に止められた
      offFrame?.();
      offFrame = cam.onFrame(onFrame);
      camState = 'on';
    } catch {
      camState = 'error'; // カメラが無い・使えない：身振りなしで続ける
    }
    layout();
  }

  // フレームの受け取りだけやめて、カメラは動かしたままにする（カメラを使うゲームへそのまま渡す）
  function detachCamera() {
    camWanted = false;
    offFrame?.();
    offFrame = null;
    detector.reset();
    pointAt(undefined, 0);
    person = false;
    if (camState === 'on' || camState === 'starting') camState = 'off';
    layout();
  }

  function stopCamera() {
    camWanted = false;
    offFrame?.();
    offFrame = null;
    detector.reset();
    pointAt(undefined, 0);
    person = false;
    if (camState === 'on' || camState === 'starting') cam?.stop();
    if (camState !== 'error') camState = 'off';
    layout();
  }

  return {
    root,
    get voiceState() {
      return voice.state;
    },
    get cameraState() {
      return camState;
    },
    // メニュー・デモ画面で呼ぶ（何度呼んでもよい）
    attach(parent: HTMLElement, opts: { voice: boolean; gesture: boolean }) {
      if (root.parentElement !== parent) parent.append(root);
      root.style.visibility = '';
      setTarget(null, null, performance.now()); // 画面が作り直されたので、指していたものは忘れる
      if (opts.gesture) {
        camWanted = true;
        if (camState === 'error') camState = 'off'; // カメラが挿し直されたかもしれない
        void startCamera();
      } else stopCamera();
      if (opts.voice && !voiceWanted) {
        voiceWanted = true;
        void voice.start();
      } else if (!opts.voice && voiceWanted) {
        voiceWanted = false;
        voice.stop();
      }
      layout();
    },
    // ゲームを始めるとき：カメラはすぐ止める（ゲームがカメラを使うため）。声は支払い画面の「やめる」用に残せる
    stopCamera,
    detachCamera,
    stopVoice() {
      voiceWanted = false;
      voice.stop();
    },
    hide() {
      root.style.visibility = 'hidden';
      pointAt(undefined, 0);
    },
    installVoice: () => voice.install(),
    checkVoice: () => voice.check(),
    // テスト用：フレームを直接流す（合成ランドマーク）
    feed: onFrame,
  };
}
