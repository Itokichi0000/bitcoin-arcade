// シェルの部品：価格の上書き、NGワード
import { describe, expect, it } from 'vitest';
import type { GameModule } from '@bg/types';
import { applyPrices, effectivePrice, type LoadedGame } from '../apps/shell/src/games';
import { cleanName } from '../apps/shell/src/ng';

function loaded(): LoadedGame {
  const module = {
    meta: {
      id: 'x',
      title: 'X',
      thumbnail: '',
      controls: 'keyboard',
      players: 1,
      pricing: { play: 100, continue: 50, items: [{ id: 'a', label: 'A', sats: 30 }] },
    },
  } as unknown as GameModule;
  return { folder: 'x', module, basePricing: structuredClone(module.meta.pricing) };
}

describe('価格の上書き', () => {
  it('上書きを meta.pricing に書き戻し、外すと元に戻る', () => {
    const g = loaded();
    applyPrices([g], { freePlay: false, prices: { x: { play: 10, items: { a: 3 } } } });
    expect(g.module.meta.pricing.play).toBe(10);
    expect(g.module.meta.pricing.continue).toBe(50);
    expect(g.module.meta.pricing.items![0].sats).toBe(3);
    applyPrices([g], { freePlay: false, prices: {} });
    expect(g.module.meta.pricing.play).toBe(100);
    expect(g.module.meta.pricing.items![0].sats).toBe(30);
  });

  it('ゲームが金額を直書きしても上書き後の金額で請求する', () => {
    const g = loaded();
    applyPrices([g], { freePlay: false, prices: { x: { continue: 5 } } });
    expect(effectivePrice(g, 'continue', undefined, 50)).toBe(5);
    expect(effectivePrice(g, 'item', 'a', 999)).toBe(30);
    expect(effectivePrice(g, 'item', 'unknown', 12)).toBe(12);
  });
});

describe('名前のNGワード', () => {
  it('普通の名前はそのまま、6文字まで', () => {
    expect(cleanName('たろう')).toBe('たろう');
    expect(cleanName('ABCDEFGH')).toBe('ABCDEF');
    expect(cleanName('  ')).toBe('ななし');
  });
  it('NGワードは置き換える（カタカナ・記号・数字の言いかえも）', () => {
    expect(cleanName('バカ')).toBe('ななし');
    expect(cleanName('F.U.C.K')).toBe('ななし');
    expect(cleanName('K1LL')).toBe('ななし');
  });
});
