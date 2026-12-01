// @vitest-environment node
// barkd アダプター：本物と同じ形で答える偽の barkd を立てて確かめる
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeBolt11 } from '../src/adapters/bolt11.ts';
import { BarkdAdapter } from '../src/adapters/barkd.ts';
import { buildServer } from '../src/app.ts';

// BOLT11 仕様書の例（payment hash 0001020304...、timestamp 1496314658、expiry 既定 3600）
const SPEC_INVOICE =
  'lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq8rkx3yf5tcsyz3d73gafnh3cax9rn449d9p5uxz9ezhhypd0elx87sjle52x86fux2ypatgddc6k63n7erqz25le42c4u4ecky03ylcqca784w';
// 仕様書の例：expiry 60 秒（x タグあり）
const SPEC_INVOICE_EXPIRY =
  'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdq5xysxxatsyp3k7enxv4jsxqzpuaztrnwngzn3kdzw5hydlzf03qdgm2hdq27cqv3agm2awhz5se903vruatfhq77w3ls4evs3ch9zw97j25emudupq63nyw24cg27h2rspfj9srp';

describe('BOLT11 の解読', () => {
  it('payment hash・時刻・期限を取り出す', () => {
    const a = decodeBolt11(SPEC_INVOICE);
    expect(a.paymentHash).toBe('0001020304050607080900010203040506070809000102030405060708090102');
    expect(a.timestamp).toBe(1496314658);
    expect(a.expirySecs).toBe(3600);
    expect(decodeBolt11(`lightning:${SPEC_INVOICE.toUpperCase()}`).paymentHash).toBe(a.paymentHash);
    expect(decodeBolt11(SPEC_INVOICE_EXPIRY).expirySecs).toBe(60);
  });
  it('壊れた文字列は例外', () => {
    expect(() => decodeBolt11('hello')).toThrow();
  });
});

// ---- 偽の barkd ----
const HASH = '0001020304050607080900010203040506070809000102030405060708090102';
let fake: FastifyInstance;
let fakeUrl: string;
let state: string | null; // null なら 404
let lastBody: any;
let syncCount = 0;
let deleteCalls = 0;
let arkConnected: boolean | null | undefined;

beforeEach(async () => {
  state = 'awaiting-payment';
  syncCount = 0;
  deleteCalls = 0;
  arkConnected = true;
  fake = Fastify();
  fake.addHook('onRequest', async (req, reply) => {
    if (req.headers.authorization !== 'Bearer tok') return reply.code(401).send({ message: 'unauthorized' });
  });
  fake.post('/api/v1/lightning/receives/invoice', async (req) => {
    lastBody = req.body;
    return { invoice: SPEC_INVOICE };
  });
  fake.get('/api/v1/lightning/receives/:id', async (req, reply) => {
    if ((req.params as { id: string }).id !== HASH || state === null) return reply.code(404).send({ message: 'not found', resources: [] });
    return { payment_hash: HASH, state, invoice: SPEC_INVOICE, amount_sat: 100, htlc_vtxo_ids: [], htlc_vtxos: [], payment_preimage: state === 'settled' ? 'ab' : null, settled_at: null };
  });
  fake.delete('/api/v1/lightning/receives/:id', async (_req, reply) => {
    deleteCalls++;
    return reply.code(500).send({ message: 'cancel disabled' }); // 0.7 以降は常にエラー
  });
  fake.post('/api/v1/wallet/sync/mailbox', async () => {
    syncCount++;
    return {};
  });
  fake.get('/api/v1/wallet/connected', async (_req, reply) => {
    if (arkConnected === null) return reply.code(422).send({ message: 'No wallet set' });
    return { connected: arkConnected };
  });
  fakeUrl = await fake.listen({ host: '127.0.0.1', port: 0 });
});

afterEach(async () => {
  await fake.close();
});

describe('barkd アダプター', () => {
  it('請求書を作り、状態を対応づける', async () => {
    const a = new BarkdAdapter(fakeUrl, 'tok', 180);
    const inv = await a.createInvoice(100, 'Bitcoin Arcade play');
    expect(lastBody).toEqual({ amount_sat: 100, description: 'Bitcoin Arcade play', expiry_secs: 180 });
    expect(inv).toMatchObject({ id: HASH, bolt11: SPEC_INVOICE, expiresAt: (1496314658 + 3600) * 1000 });
    expect(await a.getStatus(HASH)).toBe('pending');
    expect(syncCount).toBe(1);
    state = 'htlcs-ready';
    expect(await a.getStatus(HASH)).toBe('settling');
    state = 'settled';
    expect(await a.getStatus(HASH)).toBe('paid');
    state = null;
    expect(await a.getStatus(HASH)).toBe('pending'); // 404 は期限の判断をサーバーに任せる
    await a.cancel(HASH); // 失敗しても例外にしない
    expect(deleteCalls).toBe(1);
    expect((await a.health()).ok).toBe(true);
  });

  it('トークンが違えば health で知らせ、請求書作成は失敗する', async () => {
    const a = new BarkdAdapter(fakeUrl, 'wrong');
    expect(await a.health()).toMatchObject({ ok: false, detail: expect.stringContaining('BARKD_TOKEN') });
    await expect(a.createInvoice(1, 'x')).rejects.toThrow(/401/);
  });

  it('ウォレットが作成され、Ark に接続してから OK になる', async () => {
    const a = new BarkdAdapter(fakeUrl, 'tok');
    arkConnected = null;
    expect(await a.health()).toMatchObject({ ok: false, detail: expect.stringContaining('ウォレットが設定されていません') });
    arkConnected = false;
    expect(await a.health()).toMatchObject({ ok: false, detail: expect.stringContaining('Ark サーバーに接続できていません') });
    arkConnected = undefined;
    expect(await a.health()).toMatchObject({ ok: false, detail: expect.stringContaining('応答が不正') });
    arkConnected = true;
    expect(await a.health()).toMatchObject({ ok: true });
  });
});

describe('サーバー＋barkd', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bg-barkd-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const log = () =>
    readFileSync(join(dir, 'payments.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));

  it('期限が過ぎても受け取り処理中なら待ち、settled で paid。処理中は取り消しを受け付けない', async () => {
    // 仕様書の請求書は 2017 年に期限切れなので、作った瞬間から「期限切れ」の状況を再現できる
    const app = await buildServer({ dataDir: dir, adapter: new BarkdAdapter(fakeUrl, 'tok'), pollMs: 20 });
    state = 'htlcs-ready'; // 払われて受け取り処理中
    const r = (await app.inject({ method: 'POST', url: '/api/pay/request', payload: { gameId: 'g', reason: 'play', sats: 100 } })).json();
    await new Promise((res) => setTimeout(res, 120));
    const mid = (await app.inject(`/api/pay/${r.paymentId}`)).json();
    expect(mid).toMatchObject({ status: 'pending', settling: true });
    expect((await app.inject({ method: 'DELETE', url: `/api/pay/${r.paymentId}` })).json()).toMatchObject({ ok: false, settling: true });
    state = 'settled';
    await new Promise((res) => setTimeout(res, 120));
    expect((await app.inject(`/api/pay/${r.paymentId}`)).json()).toMatchObject({ status: 'paid', method: 'lightning' });
    expect(log()).toMatchObject([{ status: 'paid', method: 'lightning', sats: 100 }]);
    await app.close();
  });

  it('期限切れのあとに払われた分は late として記録する', async () => {
    const app = await buildServer({ dataDir: dir, adapter: new BarkdAdapter(fakeUrl, 'tok'), pollMs: 20 });
    const r = (await app.inject({ method: 'POST', url: '/api/pay/request', payload: { gameId: 'g', reason: 'continue', sats: 50 } })).json();
    await new Promise((res) => setTimeout(res, 120));
    expect((await app.inject(`/api/pay/${r.paymentId}`)).json().status).toBe('expired');
    state = 'settled';
    await new Promise((res) => setTimeout(res, 1700)); // mailbox の同期間隔ぶん待つ
    expect(log().map((x) => [x.status, x.late ?? false])).toEqual([
      ['expired', false],
      ['paid', true],
    ]);
    expect((await app.inject('/api/admin/stats')).json()).toMatchObject({ satsToday: 50 });
    await app.close();
  });
});
