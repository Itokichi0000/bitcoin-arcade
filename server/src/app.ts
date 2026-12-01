// 決済サーバー本体（docs/01 の API）。localhost でのみ待ち受ける。
import Fastify, { type FastifyInstance } from 'fastify';
import websocket, { type WebSocket } from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import type {
  ClientMessage,
  KioskCommand,
  KioskStatus,
  PaidMethod,
  PaymentInfo,
  PayRequestBody,
  PrizeClaimBody,
  PrizeWin,
  ScoreEntry,
  ServerEvent,
  Settings,
  SpectatorInvoice,
  SpectatorOfferBody,
} from '@bg/types';
import type { PaymentAdapter } from './adapters/types.ts';
import { MockAdapter } from './adapters/mock.ts';
import { GAME_ID_RE, Store } from './store.ts';
import { PrizeBook } from './prizes.ts';
import { isValidScore, prizeConfigOf, stickerOf } from '@bg/types/prizes';

export const INVOICE_TTL_MS = 3 * 60 * 1000;
const COMMANDS = new Set<KioskCommand['type']>(['menu', 'pause', 'resume', 'cancel-payment', 'reload', 'start', 'message', 'voice-install']);
// 受け取り処理中（settling）の請求書を待つ上限、取り消し・期限切れのあとに届く支払いを見張る時間
const SETTLE_GRACE_MS = 10 * 60 * 1000;
const LATE_WATCH_MS = 10 * 60 * 1000;

interface Pending {
  info: PaymentInfo;
  body: PayRequestBody;
  adapterId?: string;
  spectator?: SpectatorOfferBody; // 観客課金の請求書
  settling?: boolean;
  settlingSince?: number; // 受け取り処理中だとわかった時刻（待つ上限はここから数える）
}

export interface ServerOptions {
  dataDir: string;
  adapter: PaymentAdapter;
  staticDir?: string; // ビルド済みのシェル（本番でChromeが開く）
  pollMs?: number;
  logger?: boolean;
  now?: () => number; // テスト用：時計を差し替える（景品の時間割り）
  prizeTickMs?: number; // 景品の数の見張り（1時間の切り替わり・来なかった当たりの戻し）
}

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const { adapter } = opts;
  const store = new Store(opts.dataDir);
  const app = Fastify({ logger: opts.logger ?? false });
  await app.register(websocket);

  const clients = new Set<WebSocket>();
  const payments = new Map<string, Pending>(); // paymentId → 状態
  const byAdapterId = new Map<string, string>();
  // 観客課金：品目ごとに今出している請求書（gameId/itemId → paymentId）
  const offers = new Map<string, string>();
  const offerKey = (gameId: string, itemId: string) => `${gameId}/${itemId}`;
  // 取り消し・期限切れのあとに払われた請求書（来場者には反映できないが、売上として記録する）
  const lateWatch = new Map<string, { p: Pending; until: number }>();

  const kiosks = new Map<WebSocket, KioskStatus>(); // ゲーム画面（状態を送ってくる接続）
  const broadcast = (e: ServerEvent) => {
    const msg = JSON.stringify(e);
    for (const c of clients) if (c.readyState === 1) c.send(msg);
  };

  // ---- 景品 ----
  const now = opts.now ?? Date.now;
  const prizes = new PrizeBook(opts.dataDir);
  const prizeCfg = () => {
    const s = store.getSettings();
    return { cfg: prizeConfigOf(s), sticker: stickerOf(s) };
  };
  let lastPrizeKey = '';
  const prizeStatusNow = () => {
    const { cfg, sticker } = prizeCfg();
    return prizes.status(cfg, sticker, now());
  };
  // 数が変わったら管理画面・ゲーム画面へ（changed＝変わった当たり）
  const broadcastPrizes = (changed?: PrizeWin, isNew?: boolean) => {
    const status = prizeStatusNow();
    lastPrizeKey = JSON.stringify({ ...status, at: 0 });
    broadcast({ type: 'prizes', status, changed, isNew });
  };
  const prizeTimer = setInterval(() => {
    const status = prizeStatusNow();
    const key = JSON.stringify({ ...status, at: 0 });
    if (key !== lastPrizeKey) {
      lastPrizeKey = key;
      broadcast({ type: 'prizes', status });
    }
  }, opts.prizeTickMs ?? 20_000);
  prizeTimer.unref();
  app.addHook('onClose', async () => clearInterval(prizeTimer));
  const broadcastStats = () => {
    const s = store.stats();
    broadcast({ type: 'stats', satsToday: s.satsToday, playsToday: s.playsToday });
  };

  const finish = (p: Pending, status: 'paid' | 'expired' | 'canceled', method?: PaidMethod) => {
    if (p.info.status !== 'pending') return false;
    p.info.status = status;
    if (method) p.info.method = method;
    store.appendPayment({ at: Date.now(), paymentId: p.info.paymentId, ...p.body, status, method, spectator: p.spectator ? true : undefined });
    if (status === 'paid') {
      broadcast({ type: 'paid', paymentId: p.info.paymentId, method: method! });
      if (p.spectator) broadcast({ type: 'spectator-paid', gameId: p.spectator.gameId, itemId: p.spectator.itemId, paymentId: p.info.paymentId });
      broadcastStats();
    } else {
      broadcast({ type: 'status', paymentId: p.info.paymentId, status });
    }
    // 観客課金：請求書は1回しか使えないので、まだ出している品目ならすぐ新しいものに差し替える
    if (p.spectator && status !== 'canceled' && offers.get(offerKey(p.spectator.gameId, p.spectator.itemId)) === p.info.paymentId) {
      void createSpectatorInvoice(p.spectator)
        .then((inv) => broadcast({ type: 'spectator-invoice', invoice: inv }))
        .catch((e) => app.log.error(e));
    }
    if (status !== 'paid' && p.adapterId) lateWatch.set(p.adapterId, { p, until: Date.now() + LATE_WATCH_MS });
    // 終わったものは少し後で片付ける
    setTimeout(() => {
      payments.delete(p.info.paymentId);
      if (p.adapterId) byAdapterId.delete(p.adapterId);
    }, 10 * 60 * 1000).unref();
    return true;
  };

  const recordLate = (adapterId: string) => {
    const w = lateWatch.get(adapterId);
    if (!w) return;
    lateWatch.delete(adapterId);
    app.log.warn({ paymentId: w.p.info.paymentId }, 'payment arrived after cancel/expiry; recorded as late');
    store.appendPayment({ at: Date.now(), paymentId: w.p.info.paymentId, ...w.p.body, status: 'paid', method: 'lightning', late: true, spectator: w.p.spectator ? true : undefined });
    broadcastStats();
  };

  adapter.onPaid?.((adapterId) => {
    const id = byAdapterId.get(adapterId);
    const p = id && payments.get(id);
    if (p && p.info.status === 'pending') finish(p, 'paid', 'lightning');
    else recordLate(adapterId);
  });

  // ポーリング（通知が無いアダプター用）と期限切れの後片付け
  let polling = false;
  const withinGrace = (p: Pending) => Date.now() < Math.max(p.info.expiresAt, p.settlingSince ?? 0) + SETTLE_GRACE_MS;
  const timer = setInterval(async () => {
    if (polling) return; // 前の回がまだ終わっていない（barkd が遅いとき）
    polling = true;
    try {
      for (const p of [...payments.values()]) {
        if (p.info.status !== 'pending') continue;
        const expired = Date.now() > p.info.expiresAt;
        if (p.adapterId && (!adapter.onPaid || expired)) {
          try {
            const st = await adapter.getStatus(p.adapterId);
            if (p.info.status !== 'pending') continue;
            if (st === 'paid') {
              finish(p, 'paid', 'lightning');
              continue;
            }
            if (st === 'settling') {
              // 払われて受け取り処理中。期限が来ても打ち切らない（上限あり）
              if (!p.settling) app.log.info({ paymentId: p.info.paymentId }, 'payment settling');
              p.settling = true;
              p.settlingSince ??= Date.now();
              p.info.settling = true;
              if (withinGrace(p)) continue;
            }
            if (st === 'expired' || st === 'canceled') {
              finish(p, st);
              continue;
            }
          } catch (e) {
            app.log.warn(e);
            if (p.settling && withinGrace(p)) continue;
          }
        }
        if (expired && !(p.settling && withinGrace(p))) {
          if (p.adapterId) await adapter.cancel(p.adapterId).catch(() => {});
          finish(p, 'expired');
        }
      }
      // 取り消し・期限切れのあとに届く支払いの見張り（通知が無いアダプター）
      if (!adapter.onPaid) {
        for (const [adapterId, w] of [...lateWatch]) {
          if (Date.now() > w.until) {
            lateWatch.delete(adapterId);
            continue;
          }
          try {
            if ((await adapter.getStatus(adapterId)) === 'paid') recordLate(adapterId);
          } catch {
            /* 次の回にまた見る */
          }
        }
      } else {
        for (const [k, w] of lateWatch) if (Date.now() > w.until) lateWatch.delete(k);
      }
    } finally {
      polling = false;
    }
  }, opts.pollMs ?? 1000);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  const newId = () => `pay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  async function createSpectatorInvoice(o: SpectatorOfferBody): Promise<SpectatorInvoice> {
    const inv = await adapter.createInvoice(o.sats, `Bitcoin Arcade ${o.gameId} ${o.label}`);
    const paymentId = newId();
    const p: Pending = {
      info: { paymentId, bolt11: inv.bolt11, expiresAt: Math.min(inv.expiresAt, Date.now() + INVOICE_TTL_MS), status: 'pending' },
      body: { gameId: o.gameId, reason: 'item', sats: o.sats, itemId: o.itemId },
      adapterId: inv.id,
      spectator: o,
    };
    payments.set(paymentId, p);
    byAdapterId.set(inv.id, paymentId);
    offers.set(offerKey(o.gameId, o.itemId), paymentId);
    return { ...o, paymentId, bolt11: inv.bolt11, expiresAt: p.info.expiresAt };
  }

  async function withdrawSpectator(gameId: string, itemId: string) {
    const key = offerKey(gameId, itemId);
    const id = offers.get(key);
    offers.delete(key);
    const p = id && payments.get(id);
    if (p && p.info.status === 'pending') {
      if (p.adapterId) await adapter.cancel(p.adapterId).catch(() => {});
      finish(p, 'canceled');
    }
  }

  // ---- WebSocket ----
  app.get('/ws', { websocket: true }, (socket) => {
    clients.add(socket);
    socket.on('close', () => {
      clients.delete(socket);
      kiosks.delete(socket);
    });
    // ゲーム画面は自分の状態を送ってくる（管理画面に出す）
    socket.on('message', (raw: Buffer) => {
      try {
        const m = JSON.parse(String(raw)) as ClientMessage;
        if (m?.type === 'kiosk-status' && m.status && typeof m.status === 'object') kiosks.set(socket, { ...m.status, at: Date.now() });
      } catch {
        /* 壊れたメッセージは無視 */
      }
    });
    const s = store.stats();
    socket.send(JSON.stringify({ type: 'stats', satsToday: s.satsToday, playsToday: s.playsToday }));
    socket.send(JSON.stringify({ type: 'settings', settings: store.getSettings() }));
    socket.send(JSON.stringify({ type: 'prizes', status: prizeStatusNow() }));
  });

  // ---- 支払い ----
  app.post<{ Body: PayRequestBody }>('/api/pay/request', async (req, reply) => {
    const b = req.body;
    if (!b || !GAME_ID_RE.test(b.gameId) || !['play', 'continue', 'item'].includes(b.reason)) {
      return reply.code(400).send({ error: 'bad request' });
    }
    if (!Number.isInteger(b.sats) || b.sats < 0 || b.sats > 1_000_000) return reply.code(400).send({ error: 'bad sats' });
    const body: PayRequestBody = { gameId: b.gameId, reason: b.reason, sats: b.sats, itemId: b.itemId };
    const paymentId = newId();

    // 無料モード（または0 sats）は即完了。manual として記録
    if (store.getSettings().freePlay || body.sats === 0) {
      const p: Pending = { info: { paymentId, bolt11: '', expiresAt: Date.now(), status: 'pending' }, body };
      payments.set(paymentId, p);
      finish(p, 'paid', 'free');
      return p.info;
    }

    const memo = `Bitcoin Arcade ${body.gameId} ${body.reason}${body.itemId ? ` ${body.itemId}` : ''}`;
    const inv = await adapter.createInvoice(body.sats, memo);
    const p: Pending = {
      info: { paymentId, bolt11: inv.bolt11, expiresAt: Math.min(inv.expiresAt, Date.now() + INVOICE_TTL_MS), status: 'pending' },
      body,
      adapterId: inv.id,
    };
    payments.set(paymentId, p);
    byAdapterId.set(inv.id, paymentId);
    return p.info;
  });

  app.get<{ Params: { id: string } }>('/api/pay/:id', async (req, reply) => {
    const p = payments.get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    return p.info;
  });

  app.delete<{ Params: { id: string } }>('/api/pay/:id', async (req) => {
    const p = payments.get(req.params.id);
    if (p && p.info.status === 'pending') {
      // 受け取り処理中なら取り消さない（払われたお金が記録されなくなるため）
      if (p.settling) return { ok: false, settling: true };
      if (p.adapterId) await adapter.cancel(p.adapterId).catch(() => {});
      finish(p, 'canceled');
    }
    return { ok: true };
  });

  // ---- 観客課金 ----
  app.post<{ Body: SpectatorOfferBody }>('/api/spectator/offer', async (req, reply) => {
    const b = req.body;
    if (!b || !GAME_ID_RE.test(b.gameId) || !GAME_ID_RE.test(String(b.itemId)) || typeof b.label !== 'string') {
      return reply.code(400).send({ error: 'bad request' });
    }
    if (!Number.isInteger(b.sats) || b.sats < 1 || b.sats > 1_000_000) return reply.code(400).send({ error: 'bad sats' });
    const o: SpectatorOfferBody = { gameId: b.gameId, itemId: b.itemId, label: b.label.slice(0, 40), sats: b.sats };
    // 同じ品目がもう出ていれば取り下げてから出し直す（金額やラベルが変わった場合）
    await withdrawSpectator(o.gameId, o.itemId);
    return createSpectatorInvoice(o);
  });

  app.delete<{ Params: { gameId: string; itemId: string } }>('/api/spectator/:gameId/:itemId', async (req) => {
    await withdrawSpectator(req.params.gameId, req.params.itemId);
    return { ok: true };
  });

  // ---- ランキング ----
  app.get<{ Params: { gameId: string }; Querystring: { n?: string } }>('/api/scores/:gameId', async (req, reply) => {
    if (!GAME_ID_RE.test(req.params.gameId)) return reply.code(400).send({ error: 'bad gameId' });
    const n = Math.min(100, Math.max(1, Number(req.query.n) || 10));
    return store.topScores(req.params.gameId, n);
  });

  app.post<{ Params: { gameId: string }; Body: ScoreEntry }>('/api/scores/:gameId', async (req, reply) => {
    const { gameId } = req.params;
    const b = req.body;
    if (!GAME_ID_RE.test(gameId) || !b || typeof b.score !== 'number' || !Number.isFinite(b.score)) {
      return reply.code(400).send({ error: 'bad request' });
    }
    const name = String(b.name ?? '').slice(0, 12);
    return store.submitScore(gameId, { name, score: Math.floor(b.score), at: Date.now(), extra: b.extra });
  });

  // ---- 景品 ----
  app.get('/api/prizes', async () => prizeStatusNow());
  // ゲームが終わってスコアが確定したとき（シェルが呼ぶ。スタッフ開始・打ち切りでは呼ばない）
  app.post<{ Body: PrizeClaimBody }>('/api/prizes/claim', async (req, reply) => {
    const b = req.body;
    if (!b || typeof b.gameId !== 'string' || !GAME_ID_RE.test(b.gameId) || !isValidScore(b.score)) return reply.code(400).send({ error: 'bad request' });
    const { cfg } = prizeCfg();
    const r = prizes.claim(cfg, b.gameId, Math.floor(b.score), now()); // 判定と減算は同期で一度に
    if (r.win) broadcastPrizes(r.win, true);
    return r;
  });
  app.get('/api/admin/prizes', async () => {
    const { cfg, sticker } = prizeCfg();
    return prizes.admin(cfg, sticker, now());
  });
  app.post<{ Params: { id: string }; Body: { action?: string } }>('/api/admin/prizes/wins/:id', async (req, reply) => {
    const a = req.body?.action;
    if (a !== 'give' && a !== 'cancel') return reply.code(400).send({ error: 'bad action' });
    if (!/^[a-z0-9_]{1,40}$/.test(req.params.id)) return reply.code(400).send({ error: 'bad id' });
    const w = prizes.act(req.params.id, a, now());
    if (!w) return reply.code(404).send({ error: 'not found' });
    broadcastPrizes(w);
    return w;
  });
  // ステッカー10枚の交換を1件記録（sats は送らない。送金はスタッフが手で）
  app.post('/api/admin/prizes/stickers', async () => {
    const s = prizes.addSwap(prizeCfg().sticker, now());
    broadcastPrizes();
    return s;
  });
  app.delete<{ Params: { id: string } }>('/api/admin/prizes/stickers/:id', async (req, reply) => {
    if (!/^[a-z0-9_]{1,40}$/.test(req.params.id)) return reply.code(400).send({ error: 'bad id' });
    const ok = prizes.removeSwap(req.params.id);
    if (ok) broadcastPrizes();
    return { ok };
  });

  // ---- 管理：ゲーム画面の状態と遠隔操作 ----
  app.get('/api/admin/kiosk', async () => [...kiosks.values()]);
  app.post<{ Body: { command?: KioskCommand } }>('/api/admin/command', async (req, reply) => {
    const c = req.body?.command;
    if (!c || !COMMANDS.has(c.type)) return reply.code(400).send({ error: 'bad command' });
    if (c.type === 'start' && !GAME_ID_RE.test(c.gameId)) return reply.code(400).send({ error: 'bad gameId' });
    if (c.type === 'message' && (typeof c.text !== 'string' || !c.text.trim())) return reply.code(400).send({ error: 'empty message' });
    const command: KioskCommand =
      c.type === 'message' ? { type: 'message', text: c.text.trim().slice(0, 80), ms: Math.min(30000, Math.max(1000, Number(c.ms) || 5000)) } : c;
    broadcast({ type: 'command', command });
    return { ok: true, delivered: kiosks.size };
  });
  app.get<{ Querystring: { n?: string } }>('/api/admin/payments', async (req) => {
    const n = Math.min(500, Math.max(1, Number(req.query.n) || 50));
    return store.recentPayments(n);
  });
  app.get('/api/admin/wallet', async () => {
    if (!adapter.balance) return { ok: false, detail: `${adapter.name} では残高を取得できません` };
    try {
      return { ok: true, ...(await adapter.balance()) };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  });
  app.get<{ Params: { gameId: string } }>('/api/admin/scores/:gameId', async (req, reply) => {
    if (!GAME_ID_RE.test(req.params.gameId)) return reply.code(400).send({ error: 'bad gameId' });
    return store.todayScores(req.params.gameId);
  });
  app.post<{ Params: { gameId: string }; Body: ScoreEntry }>('/api/admin/scores/:gameId/remove', async (req, reply) => {
    const b = req.body;
    if (!GAME_ID_RE.test(req.params.gameId) || !b || typeof b.at !== 'number' || typeof b.score !== 'number' || typeof b.name !== 'string')
      return reply.code(400).send({ error: 'bad entry' });
    return { ok: store.removeScore(req.params.gameId, b) };
  });

  // ---- 管理 ----
  app.get('/api/admin/settings', async () => store.getSettings());
  app.post<{ Body: Settings }>('/api/admin/settings', async (req) => {
    const s = store.setSettings(req.body);
    broadcast({ type: 'settings', settings: s });
    broadcastPrizes(); // 景品の設定（数・時間帯）が変わったかもしれない
    return s;
  });
  app.get('/api/admin/stats', async () => store.stats());
  app.post<{ Body: { gameId?: string } }>('/api/admin/reset-scores', async (req, reply) => {
    const g = req.body?.gameId;
    if (g !== undefined && !GAME_ID_RE.test(g)) return reply.code(400).send({ error: 'bad gameId' });
    store.resetScores(g);
    return { ok: true };
  });
  app.get('/api/admin/adapter', async () => {
    const h = (await adapter.health?.()) ?? { ok: true };
    return { adapter: adapter.name, ...h };
  });
  // F9 スタッフクレジット
  app.post<{ Params: { id: string } }>('/api/admin/manual-pay/:id', async (req, reply) => {
    const p = payments.get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'not found' });
    if (p.adapterId) await adapter.cancel(p.adapterId).catch(() => {});
    finish(p, 'paid', 'manual');
    return { ok: true };
  });
  // mockアダプターのときだけ：テスト支払い
  app.post<{ Params: { id: string }; Body: { delayMs?: number } }>('/api/admin/test-pay/:id', async (req, reply) => {
    if (!(adapter instanceof MockAdapter)) return reply.code(403).send({ error: 'mock only' });
    const p = payments.get(req.params.id);
    if (!p?.adapterId) return reply.code(404).send({ error: 'not found' });
    const delay = Math.min(10000, Math.max(0, Number(req.body?.delayMs ?? 3000)));
    setTimeout(() => adapter.pay(p.adapterId!), delay).unref();
    return { ok: true };
  });
  // 管理画面のテスト請求書（集計には入れない）
  app.post<{ Body: { sats?: number } }>('/api/admin/test-invoice', async (req) => {
    const sats = Math.min(10000, Math.max(1, Math.floor(Number(req.body?.sats) || 1)));
    const inv = await adapter.createInvoice(sats, 'Bitcoin Arcade test invoice');
    const paymentId = newId();
    const p: Pending = {
      info: { paymentId, bolt11: inv.bolt11, expiresAt: Math.min(inv.expiresAt, Date.now() + INVOICE_TTL_MS), status: 'pending' },
      body: { gameId: '_admin', reason: 'item', itemId: 'test', sats },
      adapterId: inv.id,
    };
    payments.set(paymentId, p);
    byAdapterId.set(inv.id, paymentId);
    return p.info;
  });

  // ---- 本番：ビルド済みのシェルを配信 ----
  if (opts.staticDir && existsSync(opts.staticDir)) {
    await app.register(fastifyStatic, { root: opts.staticDir });
  }

  return app;
}
