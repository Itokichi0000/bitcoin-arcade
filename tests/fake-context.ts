// テスト用の GameContext。支払い・ランキング・入力の呼び出しを記録する
import { vi } from 'vitest';
import type { GameContext, InputAction, PayRequestOptions } from '@bg/types';

export function fakeContext(opts: { payResult?: 'paid' | 'cancel' } = {}) {
  const listeners = new Map<InputAction, Set<(p: 0 | 1) => void>>();
  const down = new Set<InputAction>();
  const payCalls: PayRequestOptions[] = [];
  let payResult = opts.payResult ?? 'paid';

  const ctx: GameContext = {
    pay: {
      request: vi.fn(async (o: PayRequestOptions) => {
        payCalls.push(o);
        if (payResult === 'cancel') throw new Error('canceled');
        return { paymentId: `p${payCalls.length}` };
      }),
      isFreePlay: () => false,
    },
    spectator: { offer: vi.fn(), withdraw: vi.fn(), on: vi.fn(() => () => {}) },
    ranking: {
      submit: vi.fn(async () => ({ rank: 1, isHighScore: true })),
      top: vi.fn(async () => []),
    },
    input: {
      isDown: (a) => down.has(a),
      on(a, cb) {
        if (!listeners.has(a)) listeners.set(a, new Set());
        listeners.get(a)!.add(cb);
        return () => listeners.get(a)!.delete(cb);
      },
    },
    audio: { sfx: vi.fn(), bgm: vi.fn() },
    exit: vi.fn(),
  };

  return {
    ctx,
    payCalls,
    setPayResult(r: 'paid' | 'cancel') {
      payResult = r;
    },
    press(a: InputAction) {
      listeners.get(a)?.forEach((cb) => cb(0));
    },
    listenerCount() {
      let n = 0;
      listeners.forEach((s) => (n += s.size));
      return n;
    },
  };
}
