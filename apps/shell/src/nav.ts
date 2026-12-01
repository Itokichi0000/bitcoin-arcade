// メニュー・名前入力の操作の手ざわり
// ・押しっぱなしで くり返す（矢印・ゲームパッドの十字。packages/input はキーのリピートを送らないので、ここで isDown を見て足す）
// ・画面が切り替わった直後の入力を少しのあいだ無視する（ゲーム中のスペース連打が、名前入力やメニューに入ってしまうのを防ぐ）
import type { InputAction, InputHandle } from '@bg/types';

export const REPEAT_DELAY_MS = 380; // 押しっぱなしで くり返し始めるまで
export const REPEAT_EVERY_MS = 110; // くり返しの間隔

// action を押した瞬間に cb、押し続けたら くり返し cb。戻り値で解除
export function onRepeat(input: InputHandle, action: InputAction, cb: () => void, enabled: () => boolean = () => true): () => void {
  let timer = 0;
  const stopTimer = () => {
    clearTimeout(timer);
    timer = 0;
  };
  const step = () => {
    if (!input.isDown(action) || !enabled()) return stopTimer();
    cb();
    timer = window.setTimeout(step, REPEAT_EVERY_MS);
  };
  const off = input.on(action, () => {
    if (!enabled()) return;
    stopTimer();
    cb();
    timer = window.setTimeout(step, REPEAT_DELAY_MS);
  });
  return () => {
    off();
    stopTimer();
  };
}

// 「いつまで入力を無視するか」を持つ小さな見張り
export function createGuard() {
  let until = 0;
  return {
    hold(ms: number) {
      until = Math.max(until, performance.now() + ms);
    },
    get open() {
      return performance.now() >= until;
    },
    clear() {
      until = 0;
    },
  };
}
