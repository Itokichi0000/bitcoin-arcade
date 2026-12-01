// @vitest-environment node
// 景品：在庫・時間割り・同時当たり・検証・再起動
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/app.ts';
import { MockAdapter } from '../src/adapters/mock.ts';
import type { PrizeConfig } from '@bg/types';
import { cleanPrizeConfig, DEFAULT_PRIZES } from '@bg/types/prizes';

let app: FastifyInstance;
let dir: string;
let clock = 0;
const T = (hhmm: string, day = 15) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2024, 0, day, h, m).getTime();
};

async function start() {
  app = await buildServer({ dataDir: dir, adapter: new MockAdapter(200), pollMs: 1000, now: () => clock, prizeTickMs: 60_000 });
}
const cfg = (tiers: Partial<PrizeConfig['tiers'][number]>[], extra: Partial<PrizeConfig> = {}): PrizeConfig => ({
  ...DEFAULT_PRIZES,
  start: '10:00',
  end: '18:00',
  mode: 'auto',
  ...extra,
  tiers: tiers.map((t, i) => ({ id: `t${i}`, name: `景品${i}`, icon: '🎁', total: 10, minScores: { g: 100 * (tiers.length - i) }, ...t })),
});
const setPrizes = (p: unknown) => app.inject({ method: 'POST', url: '/api/admin/settings', payload: { freePlay: false, prices: {}, prizes: p } });
const claim = (score: number, gameId = 'g') => app.inject({ method: 'POST', url: '/api/prizes/claim', payload: { gameId, score } });
const status = async () => (await app.inject('/api/prizes')).json();
const adminView = async () => (await app.inject('/api/admin/prizes')).json();

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bg-prize-'));
  clock = T('10:05');
  await start();
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('景品', () => {
  it('既定では景品を配らず、設定した場合は上の段から当たり、引換番号は #001 から', async () => {
    expect(await status()).toMatchObject({ mode: 'off', active: false, tiers: [] });
    expect((await claim(1000)).json()).toEqual({});
    await setPrizes(cfg([{ total: 20 }, { total: 8 }]));
    expect((await status()).tiers[0].hourQuota).toBe(3);
    expect((await claim(1000)).json().win).toMatchObject({ code: '#001', tierId: 't0', status: 'pending' });
    expect((await claim(150)).json().win).toMatchObject({ code: '#002', tierId: 't1' });
  });

  it('届かなかった人には いちばん近い景品まで あと何点 を返す。最低スコアが空のゲームでは出ない', async () => {
    await setPrizes(cfg([{ minScores: { g: 500 } }, { minScores: { g: 300 } }]));
    expect((await claim(250)).json()).toEqual({ near: { tierId: 't1', name: '景品1', icon: '🎁', need: 50 } });
    expect((await claim(9999, 'other')).json()).toEqual({});
  });

  it('この1時間の残りが0なら下の段へ。全部0なら出ない。次の1時間に持ち越す', async () => {
    // 8時間で 8個 → 1時間に1個
    await setPrizes(cfg([{ total: 8 }, { total: 8 }]));
    expect((await claim(1000)).json().win.tierId).toBe('t0');
    expect((await claim(1000)).json().win.tierId).toBe('t1'); // 上の段はこの1時間の分が売り切れ
    const none = (await claim(1000)).json();
    expect(none.win).toBeUndefined();
    const s = await status();
    expect(s.tiers[0]).toMatchObject({ hourLeft: 0, left: 7, nextAt: T('11:00') });
    // 11時：残り7 ÷ 残り7時間 = 1
    clock = T('11:10');
    expect((await claim(1000)).json().win.tierId).toBe('t0');
    // 出さなかった分は持ち越し：12時台に何も出さず 13時 → 残り6 ÷ 5時間 = 2
    clock = T('13:00');
    expect((await status()).tiers[0].hourQuota).toBe(2);
  });

  it('1時間の数を固定できる。総数を超えては出ない', async () => {
    await setPrizes(cfg([{ total: 3, perHour: 5 }]));
    for (let i = 0; i < 3; i++) expect((await claim(1000)).json().win).toBeTruthy();
    expect((await claim(1000)).json().win).toBeUndefined();
  });

  it('時間帯の外では出ない。「いま配る」で時間外でも、「止める」で時間内でも切り替え', async () => {
    const scheduled = cfg([{ minScores: { 'sats-slash': 100 } }]);
    await setPrizes(scheduled);
    clock = T('09:30');
    expect((await status()).reason).toBe('before');
    expect((await claim(99999, 'sats-slash')).json()).toEqual({});
    clock = T('18:00');
    expect((await status()).reason).toBe('after');
    expect((await claim(99999, 'sats-slash')).json()).toEqual({});
    await setPrizes({ ...scheduled, mode: 'on' });
    expect((await claim(99999, 'sats-slash')).json().win).toBeTruthy();
    clock = T('12:00');
    await setPrizes({ ...scheduled, mode: 'off' });
    expect((await status()).active).toBe(false);
    expect((await claim(99999, 'sats-slash')).json()).toEqual({});
  });

  it('同時に終わっても数がずれない（1時間に1個なら1人だけ）', async () => {
    await setPrizes(cfg([{ total: 8 }]));
    const rs = await Promise.all(Array.from({ length: 10 }, () => claim(1000)));
    expect(rs.filter((r) => r.json().win).length).toBe(1);
    expect((await adminView()).wins).toHaveLength(1);
  });

  it('渡した／取り消し（在庫に戻す）。来なかった当たりは holdMin 分で在庫に戻る', async () => {
    await setPrizes(cfg([{ total: 8 }], { holdMin: 10 }));
    const w = (await claim(1000)).json().win;
    expect((await status()).tiers[0]).toMatchObject({ pending: 1, left: 7 });
    await app.inject({ method: 'POST', url: `/api/admin/prizes/wins/${w.id}`, payload: { action: 'give' } });
    expect((await status()).tiers[0]).toMatchObject({ pending: 0, given: 1, left: 7 });
    await app.inject({ method: 'POST', url: `/api/admin/prizes/wins/${w.id}`, payload: { action: 'cancel' } });
    expect((await status()).tiers[0]).toMatchObject({ given: 0, left: 8, hourLeft: 1 });
    const w2 = (await claim(1000)).json().win;
    clock += 10 * 60 * 1000;
    expect((await status()).tiers[0]).toMatchObject({ pending: 0, left: 8 });
    expect((await adminView()).wins.find((x: { id: string }) => x.id === w2.id).status).toBe('expired');
  });

  it('再起動しても当たり・ステッカー交換の記録が残る', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/admin/settings',
      payload: { freePlay: false, prices: {}, prizes: cfg([{ minScores: { 'sats-slash': 100 } }]), sticker: { on: true, text: '交換テスト', sats: 24, per: 2 } },
    });
    const w = (await claim(99999, 'sats-slash')).json().win;
    await app.inject({ method: 'POST', url: '/api/admin/prizes/stickers' });
    await app.close();
    await start();
    const v = await adminView();
    expect(v.wins[0].id).toBe(w.id);
    expect(v.swaps).toMatchObject([{ sats: 24, stickers: 2 }]);
    // 次の当たりは #002
    expect((await claim(99999, 'sats-slash')).json().win.code).toBe('#002');
    const sw = v.swaps[0];
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/prizes/stickers/${sw.id}` })).json()).toEqual({ ok: true });
    expect((await adminView()).swaps).toEqual([]);
  });

  it('おかしな入力は弾く・捨てる', async () => {
    expect((await claim(-1)).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/prizes/claim', payload: { gameId: '../x', score: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/prizes/claim', payload: { gameId: 'g', score: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/admin/prizes/wins/zzz', payload: { action: 'steal' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/admin/prizes/wins/nope', payload: { action: 'give' } })).statusCode).toBe(404);
    const saved = (
      await setPrizes({
        tiers: [
          { id: 'ok', name: 'あ'.repeat(50), icon: '🎁', total: 5, minScores: { g: 10, '../bad': 5, h: -3, k: 1.5 } },
          { id: 'ok', name: '重複', total: 1, minScores: {} },
          { id: 'BAD ID', name: 'x', total: 1, minScores: {} },
          { id: 'neg', name: 'x', total: -1, minScores: {} },
        ],
        start: '25:00',
        end: '09:00',
        mode: 'party',
        holdMin: 9999,
      })
    ).json();
    expect(saved.prizes).toEqual({ tiers: [{ id: 'ok', name: 'あ'.repeat(24), icon: '🎁', total: 5, minScores: { g: 10 } }], start: '00:00', end: '09:00', mode: 'auto', holdMin: 10 });
    expect(cleanPrizeConfig({ tiers: [], start: '18:00', end: '10:00' })).toMatchObject({ start: '00:00', end: '24:00' });
    // 景品をすべて消すこともできる（出ない）
    await setPrizes({ ...DEFAULT_PRIZES, tiers: [] });
    expect((await claim(99999, 'sats-slash')).json()).toEqual({});
  });
});
