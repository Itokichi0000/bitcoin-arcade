// 景品（シェル側）：ブラウザ内 mock の判定・メニューの「いまの けいひん」
import { beforeEach, describe, expect, it } from 'vitest';
import type { Backend } from '@bg/pay-client';
import type { Settings } from '@bg/types';
import { DEFAULT_PRIZES, prizeStatus, DEFAULT_STICKER } from '@bg/types/prizes';
import { createPrizes } from '../apps/shell/src/prizes';
import { prizeStrip } from '../apps/shell/src/prize-screens';

const configuredPrizes = {
  ...DEFAULT_PRIZES,
  mode: 'on' as const,
  tiers: [
    { id: 'first', name: '景品 A', icon: '🎁', total: 20, minScores: { 'sats-slash': 300 } },
    { id: 'second', name: '景品 B', icon: '🎁', total: 10, minScores: { 'sats-slash': 160 } },
  ],
};
let settings: Settings;
const backend = { kind: 'browser-mock', settings: () => settings, on: () => () => {} } as unknown as Backend;

beforeEach(() => {
  localStorage.clear();
  settings = { freePlay: false, prices: {}, prizes: configuredPrizes };
});

describe('景品（mock）', () => {
  it('高スコアで当たり、渡した・取り消しで数が変わる', async () => {
    const p = createPrizes(backend);
    const r = await p.claim('sats-slash', 9999);
    expect(r.win).toMatchObject({ code: '#001', tierId: 'first' });
    expect((await p.status()).pending).toBe(1);
    await p.act(r.win!.id, 'give');
    expect((await p.status()).tiers[0]).toMatchObject({ given: 1, pending: 0, left: 19 });
    await p.act(r.win!.id, 'cancel');
    expect((await p.status()).tiers[0].left).toBe(20);
    expect((await p.claim('sats-slash', 100)).near).toMatchObject({ tierId: 'second', need: 60 });
  });

  it('止めていると出ない', async () => {
    settings = { ...settings, prizes: { ...configuredPrizes, mode: 'off' } };
    expect(await createPrizes(backend).claim('sats-slash', 9999)).toEqual({});
  });

  it('メニューの帯：最低スコアと残り。景品のないゲームでも同じ場所に出す。止めていると出さない', () => {
    const st = prizeStatus(configuredPrizes, DEFAULT_STICKER, [], Date.now());
    const strip = prizeStrip(st, 'sats-slash')!;
    expect(strip.textContent).toContain('景品 B');
    expect(strip.textContent).toContain('160てん〜');
    expect(prizeStrip(st, 'no-such-game')!.textContent).toContain('けいひん なし');
    expect(prizeStrip({ ...st, mode: 'off' }, 'sats-slash')).toBeNull();
  });
});
