import type { InputAction, InputHandle } from '@bg/types';

export type { InputAction, InputHandle };

// キーボード：1Pは矢印/WASD・Space/Enter・Esc・X。2P用のキーボード割り当ては持たない（2Pはゲームパッド）
const KEYMAP: Record<string, InputAction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
  Space: 'ok',
  Enter: 'ok',
  NumpadEnter: 'ok',
  Escape: 'cancel',
  Backspace: 'cancel',
  KeyX: 'button2',
};

// 標準ゲームパッド配置：0=A, 1=B, 2=X, 12-15=十字キー
const PAD_BUTTONS: [number, InputAction][] = [
  [0, 'ok'],
  [1, 'cancel'],
  [2, 'button2'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
];
const AXIS_DEAD = 0.5;

const ACTIONS: InputAction[] = ['up', 'down', 'left', 'right', 'ok', 'cancel', 'button2'];

export interface InputController extends InputHandle {
  // ゲームに渡す用。dispose() でそのゲームが登録したリスナーだけ消える
  scoped(): InputHandle & { dispose(): void };
  // 何かしらの入力があったとき（放置判定用）
  onActivity(cb: () => void): () => void;
  destroy(): void;
}

export function createInput(target: Window = window): InputController {
  const keyDown = new Set<InputAction>();
  const padDown: [Set<InputAction>, Set<InputAction>] = [new Set(), new Set()];
  const listeners = new Map<InputAction, Set<(p: 0 | 1) => void>>();
  const activity = new Set<() => void>();
  ACTIONS.forEach((a) => listeners.set(a, new Set()));

  const fire = (a: InputAction, p: 0 | 1) => {
    activity.forEach((cb) => cb());
    [...listeners.get(a)!].forEach((cb) => {
      try {
        cb(p);
      } catch (e) {
        console.error(e);
      }
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    activity.forEach((cb) => cb());
    const a = KEYMAP[e.code];
    if (!a) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    keyDown.add(a);
    fire(a, 0);
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const a = KEYMAP[e.code];
    if (a) keyDown.delete(a);
  };
  const onBlur = () => keyDown.clear();
  const onPointer = () => activity.forEach((cb) => cb());

  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', onBlur);
  target.addEventListener('pointerdown', onPointer);
  target.addEventListener('pointermove', onPointer);

  let raf = 0;
  const poll = () => {
    raf = requestAnimationFrame(poll);
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    let slot = 0;
    for (const pad of pads) {
      if (!pad || slot > 1) continue;
      const p = slot as 0 | 1;
      slot++;
      const now = new Set<InputAction>();
      for (const [i, a] of PAD_BUTTONS) if (pad.buttons[i]?.pressed) now.add(a);
      const [ax = 0, ay = 0] = pad.axes;
      if (ax < -AXIS_DEAD) now.add('left');
      if (ax > AXIS_DEAD) now.add('right');
      if (ay < -AXIS_DEAD) now.add('up');
      if (ay > AXIS_DEAD) now.add('down');
      for (const a of now) if (!padDown[p].has(a)) fire(a, p);
      padDown[p] = now;
    }
  };
  if (typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(poll);

  const handle: InputController = {
    isDown(action, player) {
      if (player === 1) return padDown[1].has(action);
      if (player === 0) return keyDown.has(action) || padDown[0].has(action);
      return keyDown.has(action) || padDown[0].has(action) || padDown[1].has(action);
    },
    on(action, cb) {
      listeners.get(action)!.add(cb);
      return () => listeners.get(action)!.delete(cb);
    },
    scoped() {
      const offs: (() => void)[] = [];
      return {
        isDown: handle.isDown,
        on(action, cb) {
          const off = handle.on(action, cb);
          offs.push(off);
          return off;
        },
        dispose() {
          offs.splice(0).forEach((f) => f());
        },
      };
    },
    onActivity(cb) {
      activity.add(cb);
      return () => activity.delete(cb);
    },
    destroy() {
      cancelAnimationFrame(raf);
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
      target.removeEventListener('pointerdown', onPointer);
      target.removeEventListener('pointermove', onPointer);
    },
  };
  return handle;
}
