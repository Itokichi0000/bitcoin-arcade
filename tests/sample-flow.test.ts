// サンプルゲームで「プレイ→アイテム→コンティニュー→ランキング→終了」の流れと pause/resume を確かめる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import game from '../games/_sample/src/index';
import { fakeContext } from './fake-context';

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

async function advance(ms: number) {
  // 16ms ずつ進める（rAF のループを回す）
  for (let t = 0; t < ms; t += 16) vi.advanceTimersByTime(16);
  await flush();
}

describe('_sample の流れ', () => {
  let container: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(async () => {
    await game.unmount();
    vi.useRealTimers();
    container.remove();
  });

  it('支払い→プレイ→コンティニュー→ランキング→終了', async () => {
    const f = fakeContext();
    await game.mount(container, f.ctx);
    await advance(3100); // 操作説明

    for (let i = 0; i < 5; i++) f.press('ok');
    expect(container.textContent).toContain('5');

    // アイテム：pay.request(item) → 2倍
    f.press('button2');
    await flush();
    expect(f.payCalls.at(-1)).toMatchObject({ reason: 'item', itemId: 'double', sats: 3 });
    f.press('ok');
    expect(container.textContent).toContain('7');

    // 時間切れ → コンティニュー
    await advance(20_100);
    expect(container.textContent).toContain('コンティニュー');
    f.press('ok');
    await flush();
    expect(f.payCalls.at(-1)).toMatchObject({ reason: 'continue', sats: 5 });

    // もう一度時間切れ → 今度は払わずに待つ → ランキング送信 → exit
    await advance(10_100);
    expect(container.textContent).toContain('コンティニュー');
    await advance(10_100);
    expect(f.ctx.ranking.submit).toHaveBeenCalledWith(7);
    expect(f.ctx.exit).toHaveBeenCalledWith({ score: 7 });
  });

  it('pause 中は時間が進まず、入力も効かない', async () => {
    const f = fakeContext();
    await game.mount(container, f.ctx);
    await advance(3100);
    game.pause();
    game.pause(); // 2回呼んでも安全
    await advance(30_000);
    f.press('ok');
    expect(container.textContent).not.toContain('コンティニュー');
    expect(container.textContent).toContain('のこり 20');
    game.resume();
    f.press('ok');
    expect(container.textContent).toContain('1');
  });

  it('管理画面で上書きした金額（meta.pricing）で支払いを頼む', async () => {
    const f = fakeContext();
    const orig = game.meta.pricing.continue;
    game.meta.pricing.continue = 7;
    try {
      await game.mount(container, f.ctx);
      await advance(3100 + 20_100);
      f.press('ok');
      await flush();
      expect(f.payCalls.at(-1)).toMatchObject({ reason: 'continue', sats: 7 });
    } finally {
      game.meta.pricing.continue = orig;
    }
  });

  it('支払いをキャンセルしたら元の状態で再開／コンティニュー拒否で終了', async () => {
    const f = fakeContext({ payResult: 'cancel' });
    await game.mount(container, f.ctx);
    await advance(3100);
    f.press('button2');
    await flush();
    f.press('ok');
    expect(container.textContent).toContain('1'); // 2倍になっていない
    await advance(20_100);
    f.press('ok');
    await flush();
    expect(f.ctx.exit).toHaveBeenCalled();
  });

  it('unmount で入力の登録が全部外れる', async () => {
    const f = fakeContext();
    await game.mount(container, f.ctx);
    expect(f.listenerCount()).toBeGreaterThan(0);
    await game.unmount();
    expect(f.listenerCount()).toBe(0);
    expect(container.childElementCount).toBe(0);
  });
});
