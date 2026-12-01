// @vitest-environment node
// 決済サーバーのAPI（mockアダプター）
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/app.ts';
import { MockAdapter } from '../src/adapters/mock.ts';

let app: FastifyInstance;
let dir: string;
let adapter: MockAdapter;

const req = (body: object) => app.inject({ method: 'POST', url: '/api/pay/request', payload: body });
const log = () =>
  readFileSync(join(dir, 'payments.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bg-server-'));
  adapter = new MockAdapter(200);
  app = await buildServer({ dataDir: dir, adapter, pollMs: 20 });
});

afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('支払い', () => {
  it('請求書を作り、払われたら paid になって記録・集計される', async () => {
    const r = (await req({ gameId: 'g', reason: 'play', sats: 100 })).json();
    expect(r.status).toBe('pending');
    expect(r.bolt11).toMatch(/^ln/);
    await app.inject({ method: 'POST', url: `/api/admin/test-pay/${r.paymentId}`, payload: { delayMs: 0 } });
    await new Promise((res) => setTimeout(res, 30));
    expect((await app.inject(`/api/pay/${r.paymentId}`)).json()).toMatchObject({ status: 'paid', method: 'lightning' });
    expect(log()).toMatchObject([{ gameId: 'g', reason: 'play', sats: 100, status: 'paid', method: 'lightning' }]);
    expect((await app.inject('/api/admin/stats')).json()).toMatchObject({ satsToday: 100, playsToday: 1 });
  });

  it('無料モード中は即完了し、free として記録（satsには数えない）', async () => {
    await app.inject({ method: 'POST', url: '/api/admin/settings', payload: { freePlay: true, prices: {} } });
    const r = (await req({ gameId: 'g', reason: 'play', sats: 100 })).json();
    expect(r).toMatchObject({ status: 'paid', method: 'free' });
    expect((await app.inject('/api/admin/stats')).json()).toMatchObject({ satsToday: 0, playsToday: 1 });
  });

  it('F9（manual-pay）で完了扱いにできる', async () => {
    const r = (await req({ gameId: 'g', reason: 'continue', sats: 50 })).json();
    await app.inject({ method: 'POST', url: `/api/admin/manual-pay/${r.paymentId}` });
    expect((await app.inject(`/api/pay/${r.paymentId}`)).json()).toMatchObject({ status: 'paid', method: 'manual' });
    expect(log()[0]).toMatchObject({ method: 'manual' });
  });

  it('キャンセルと期限切れ', async () => {
    const a = (await req({ gameId: 'g', reason: 'play', sats: 1 })).json();
    await app.inject({ method: 'DELETE', url: `/api/pay/${a.paymentId}` });
    expect((await app.inject(`/api/pay/${a.paymentId}`)).json().status).toBe('canceled');
    const b = (await req({ gameId: 'g', reason: 'play', sats: 1 })).json();
    await new Promise((res) => setTimeout(res, 300));
    expect((await app.inject(`/api/pay/${b.paymentId}`)).json().status).toBe('expired');
    // 期限が切れた後に払われても paid にならない
    adapter.pay('whatever');
    expect(log().map((r) => r.status)).toEqual(['canceled', 'expired']);
  });

  it('おかしな入力は弾く', async () => {
    expect((await req({ gameId: '../x', reason: 'play', sats: 1 })).statusCode).toBe(400);
    expect((await req({ gameId: 'g', reason: 'gacha', sats: 1 })).statusCode).toBe(400);
    expect((await req({ gameId: 'g', reason: 'play', sats: -5 })).statusCode).toBe(400);
    expect((await req({ gameId: 'g', reason: 'play', sats: 1.5 })).statusCode).toBe(400);
  });
});

describe('ランキングと設定', () => {
  it('今日のトップを返し、順位を計算する', async () => {
    for (const [name, score] of [['a', 10], ['b', 30], ['c', 20]] as const) {
      await app.inject({ method: 'POST', url: '/api/scores/g', payload: { name, score } });
    }
    const r = await app.inject({ method: 'POST', url: '/api/scores/g', payload: { name: 'd', score: 25 } });
    expect(r.json()).toEqual({ rank: 2 });
    expect((await app.inject('/api/scores/g?n=2')).json().map((e: { name: string }) => e.name)).toEqual(['b', 'd']);
    await app.inject({ method: 'POST', url: '/api/admin/reset-scores', payload: {} });
    expect((await app.inject('/api/scores/g')).json()).toEqual([]);
  });

  it('価格の上書きを保存し、おかしな値は捨てる', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/admin/settings',
      payload: { freePlay: false, prices: { g: { play: 10, continue: -1, items: { a: 5, b: 'x' } }, '../bad': { play: 1 } } },
    });
    expect(r.json()).toEqual({ freePlay: false, prices: { g: { play: 10, items: { a: 5 } } } });
  });
});

describe('観客課金', () => {
  it('払われたら spectator-paid を配信し、請求書をすぐ差し替える。連続で払っても取りこぼさない', async () => {
    await app.ready();
    type TestSocket = { on(ev: 'message', cb: (m: Buffer) => void): void; terminate(): void };
    const ws = await (app as unknown as { injectWS(path: string): Promise<TestSocket> }).injectWS('/ws');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const events: any[] = [];
    ws.on('message', (m) => events.push(JSON.parse(String(m))));
    const offer = (
      await app.inject({ method: 'POST', url: '/api/spectator/offer', payload: { gameId: 'g', itemId: 'ally', label: '味方を送る', sats: 21 } })
    ).json();
    expect(offer).toMatchObject({ gameId: 'g', itemId: 'ally', sats: 21 });
    expect(offer.bolt11).toMatch(/^ln/);

    let current = offer.paymentId;
    for (let i = 0; i < 3; i++) {
      await app.inject({ method: 'POST', url: `/api/admin/test-pay/${current}`, payload: { delayMs: 0 } });
      await new Promise((r) => setTimeout(r, 30));
      const inv = events.filter((e) => e.type === 'spectator-invoice').at(-1);
      expect(inv.invoice.paymentId).not.toBe(current);
      current = inv.invoice.paymentId;
    }
    const paid = events.filter((e) => e.type === 'spectator-paid');
    expect(paid).toHaveLength(3);
    expect(paid.every((e) => e.gameId === 'g' && e.itemId === 'ally')).toBe(true);
    expect((await app.inject('/api/admin/stats')).json()).toMatchObject({ satsToday: 63, playsToday: 0 });

    // 取り下げると今の請求書はキャンセルされ、差し替えも起きない
    await app.inject({ method: 'DELETE', url: '/api/spectator/g/ally' });
    expect((await app.inject(`/api/pay/${current}`)).json().status).toBe('canceled');
    const before = events.length;
    await new Promise((r) => setTimeout(r, 30));
    expect(events.slice(before).some((e) => e.type === 'spectator-invoice')).toBe(false);
    expect(log().filter((r) => r.spectator).length).toBe(4); // 3 paid + 1 canceled
    ws.terminate();
  });

  it('おかしな入力は弾く', async () => {
    const bad = (payload: object) => app.inject({ method: 'POST', url: '/api/spectator/offer', payload });
    expect((await bad({ gameId: '../g', itemId: 'a', label: 'x', sats: 1 })).statusCode).toBe(400);
    expect((await bad({ gameId: 'g', itemId: 'a/b', label: 'x', sats: 1 })).statusCode).toBe(400);
    expect((await bad({ gameId: 'g', itemId: 'a', label: 'x', sats: 0 })).statusCode).toBe(400);
  });
});

describe('管理画面：ゲーム画面の状態と遠隔操作', () => {
  it('ゲーム画面の状態を受け取り、指示を配信する。おかしな指示は弾く', async () => {
    await app.ready();
    type TestSocket = { on(ev: 'message', cb: (m: Buffer) => void): void; send(s: string): void; terminate(): void };
    const ws = await (app as unknown as { injectWS(path: string): Promise<TestSocket> }).injectWS('/ws');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const events: any[] = [];
    ws.on('message', (m) => events.push(JSON.parse(String(m))));
    expect((await app.inject('/api/admin/kiosk')).json()).toEqual([]);
    ws.send(JSON.stringify({ type: 'kiosk-status', status: { mode: 'game', gameId: 'g', gameTitle: 'ゲーム' } }));
    await new Promise((r) => setTimeout(r, 30));
    const k = (await app.inject('/api/admin/kiosk')).json();
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ mode: 'game', gameId: 'g' });
    expect(typeof k[0].at).toBe('number');

    const cmd = (command: object) => app.inject({ method: 'POST', url: '/api/admin/command', payload: { command } });
    expect((await cmd({ type: 'menu' })).json()).toEqual({ ok: true, delivered: 1 });
    await cmd({ type: 'message', text: '  こんにちは  ' });
    await new Promise((r) => setTimeout(r, 30));
    const got = events.filter((e) => e.type === 'command').map((e) => e.command);
    expect(got[0]).toEqual({ type: 'menu' });
    expect(got[1]).toMatchObject({ type: 'message', text: 'こんにちは', ms: 5000 });
    expect((await cmd({ type: 'rm -rf' })).statusCode).toBe(400);
    expect((await cmd({ type: 'start', gameId: '../x' })).statusCode).toBe(400);
    expect((await cmd({ type: 'message', text: ' ' })).statusCode).toBe(400);

    ws.terminate();
    await new Promise((r) => setTimeout(r, 30));
    expect((await app.inject('/api/admin/kiosk')).json()).toEqual([]); // 切れたら消える
  });

  it('最近の支払い、ランキングの1件削除、運用の設定、残高', async () => {
    const r = (await req({ gameId: 'g', reason: 'play', sats: 100 })).json();
    await app.inject({ method: 'POST', url: `/api/admin/manual-pay/${r.paymentId}` });
    const pays = (await app.inject('/api/admin/payments?n=10')).json();
    expect(pays[0]).toMatchObject({ gameId: 'g', status: 'paid', method: 'manual' });

    const at = Date.now();
    await app.inject({ method: 'POST', url: '/api/scores/g', payload: { name: 'わるいなまえ', score: 50, at } });
    await app.inject({ method: 'POST', url: '/api/scores/g', payload: { name: 'いいなまえ', score: 40, at: at + 1 } });
    const listed = (await app.inject('/api/admin/scores/g')).json() as { name: string; score: number; at: number }[];
    expect(listed).toHaveLength(2);
    // サーバーは受け取った時刻で記録するので、一覧から取った at で消す
    const bad = listed.find((e) => e.name === 'わるいなまえ')!;
    expect((await app.inject({ method: 'POST', url: '/api/admin/scores/g/remove', payload: { name: bad.name, score: bad.score, at: bad.at } })).json()).toEqual({ ok: true });
    expect((await app.inject('/api/admin/scores/g')).json().map((e: { name: string }) => e.name)).toEqual(['いいなまえ']);

    const s = (
      await app.inject({
        method: 'POST',
        url: '/api/admin/settings',
        payload: { freePlay: false, prices: {}, hiddenGames: ['g', '../x'], notice: '  じゅんびちゅう  ', volume: { sfx: 2, bgm: 0.5 } },
      })
    ).json();
    expect(s).toMatchObject({ hiddenGames: ['g'], notice: 'じゅんびちゅう', volume: { sfx: 1, bgm: 0.5 } });
    expect((await app.inject({ method: 'POST', url: '/api/admin/settings', payload: { freePlay: false, prices: {}, notice: '' } })).json().notice).toBeUndefined();
    expect((await app.inject('/api/admin/wallet')).json()).toMatchObject({ ok: false }); // mock は残高なし
  });
});
