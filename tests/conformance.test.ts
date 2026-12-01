// 適合テスト：すべてのゲームが GameModule を満たしているか（docs/00）
// ゲームは Phaser などを mount() の中で動的 import する決まりなので、ここでは読み込みだけで重いものは動かない。
import { describe, expect, it } from 'vitest';
import type { GameModule } from '@bg/types';

const modules = import.meta.glob<{ default?: GameModule }>('../games/*/src/index.ts');
const CONTROLS = ['keyboard', 'gamepad', 'mouse', 'camera-body', 'camera-hands'];
const isSats = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;

const entries = Object.entries(modules).map(([path, load]) => ({ folder: path.split('/').at(-3)!, load }));

describe('games/*/src/index.ts', () => {
  it('ゲームが1本以上ある', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  for (const { folder, load } of entries) {
    describe(folder, () => {
      it('読み込める（トップレベルで重いものを動かさない）', async () => {
        await expect(load()).resolves.toBeDefined();
      });

      it('GameModule の形を満たす（meta が無いものは作りかけとして除外）', async () => {
        const mod = (await load()).default;
        if (!mod || !('meta' in mod) || !mod.meta) {
          // meta を外したゲームはメニューに出ない（docs/04）。default export 自体はあってもなくてもよい
          return;
        }
        const m = mod.meta;
        expect(m.id, 'meta.id はフォルダ名と同じ').toBe(folder);
        expect(typeof m.title).toBe('string');
        expect(m.title.length).toBeGreaterThan(0);
        expect(typeof m.thumbnail).toBe('string');
        expect(CONTROLS).toContain(m.controls);
        expect([1, 2]).toContain(m.players);
        expect(isSats(m.pricing.play), 'pricing.play は0以上の整数').toBe(true);
        if (m.pricing.continue !== undefined) expect(isSats(m.pricing.continue)).toBe(true);
        const ids = new Set<string>();
        for (const it of m.pricing.items ?? []) {
          expect(typeof it.id).toBe('string');
          expect(typeof it.label).toBe('string');
          expect(isSats(it.sats)).toBe(true);
          expect(ids.has(it.id), `items の id が重複: ${it.id}`).toBe(false);
          ids.add(it.id);
        }
        for (const fn of ['mount', 'unmount', 'pause', 'resume'] as const) {
          expect(typeof mod[fn], `${fn}() が必要`).toBe('function');
        }
      });
    });
  }
});
