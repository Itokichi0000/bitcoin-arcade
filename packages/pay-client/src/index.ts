// シェル用の決済・ランキングクライアント。ゲームはこれを直接使わず、ctx.pay / ctx.ranking を使う。
//
// VITE_PAY_MODE
//   mock   … ブラウザの中だけで完結（サーバー不要。設定・ランキングは localStorage）。開発の既定
//   server … ローカルの決済サーバー（server/）に HTTP + WebSocket でつなぐ。統合・本番用
import type {
  AdapterStatus,
  KioskCommand,
  KioskStatus,
  PaymentLogEntry,
  WalletStatus,
  PaymentInfo,
  PayRequestBody,
  ScoreEntry,
  ServerEvent,
  Settings,
  SpectatorInvoice,
  SpectatorOfferBody,
  Stats,
} from '@bg/types';

export interface Backend {
  readonly kind: 'browser-mock' | 'server';
  readonly canTestPay: boolean; // QR画面に「テスト支払い」ボタンを出してよいか（mockのときだけ）
  init(): Promise<void>;
  settings(): Settings;
  createPayment(body: PayRequestBody): Promise<PaymentInfo>;
  getPayment(id: string): Promise<PaymentInfo>;
  cancel(id: string): Promise<void>;
  testPay(id: string, delayMs?: number): Promise<void>;
  manualPay(id: string): Promise<void>; // F9 スタッフクレジット
  on(cb: (e: ServerEvent) => void): () => void;
  scoresTop(gameId: string, n: number): Promise<ScoreEntry[]>;
  scoresSubmit(gameId: string, entry: ScoreEntry): Promise<{ rank: number }>;
  stats(): Promise<Stats>;
  setSettings(s: Settings): Promise<void>;
  resetScores(gameId?: string): Promise<void>;
  adapterStatus(): Promise<AdapterStatus>;
  testInvoice(sats: number): Promise<PaymentInfo>;
  // 観客課金：品目の請求書を出す／取り下げる。払われると 'spectator-paid'、差し替えは 'spectator-invoice' が届く
  spectatorOffer(body: SpectatorOfferBody): Promise<SpectatorInvoice>;
  spectatorWithdraw(gameId: string, itemId: string): Promise<void>;
  // ---- ゲーム画面の状態と遠隔操作（管理画面） ----
  sendKioskStatus(s: Omit<KioskStatus, 'at'>): void; // ゲーム画面が呼ぶ
  kioskStatus(): Promise<KioskStatus[]>;
  command(c: KioskCommand): Promise<{ delivered: number }>; // ゲーム画面には 'command' イベントで届く
  recentPayments(n: number): Promise<PaymentLogEntry[]>;
  walletStatus(): Promise<WalletStatus>;
  scoresToday(gameId: string): Promise<ScoreEntry[]>;
  removeScore(gameId: string, e: ScoreEntry): Promise<boolean>;
}

export const RANKING_SIZE = 10;
export const INVOICE_TTL_MS = 3 * 60 * 1000;

export function todayKey(t = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function rankOf(entries: ScoreEntry[], score: number): number {
  return entries.filter((e) => e.score > score).length + 1;
}

export function createBackend(mode: string | undefined): Backend {
  if (mode === 'server') return new ServerBackend();
  return new BrowserMockBackend(mode === 'web'); // web … スマホ向けの公開版。いつも無料
}

// ---------------------------------------------------------------------------
// 支払い1件の流れ。シェルのQR画面がこれを使う
// ---------------------------------------------------------------------------

export class PaymentCanceled extends Error {
  constructor(public readonly status: 'canceled' | 'expired') {
    super(`payment ${status}`);
  }
}

export interface PaymentSession {
  info: PaymentInfo;
  done: Promise<PaymentInfo>; // 支払い完了で resolve、キャンセル・期限切れで PaymentCanceled を reject
  cancel(): void;
}

export async function startPayment(backend: Backend, body: PayRequestBody): Promise<PaymentSession> {
  const info = await backend.createPayment(body);
  let settle!: (v: PaymentInfo | PaymentCanceled) => void;
  const done = new Promise<PaymentInfo>((resolve, reject) => {
    let finished = false;
    settle = (v) => {
      if (finished) return;
      finished = true;
      off();
      clearInterval(poll);
      clearTimeout(expiry);
      if (v instanceof PaymentCanceled) reject(v);
      else resolve(v);
    };
    const off = backend.on((e) => {
      if (e.type === 'paid' && e.paymentId === info.paymentId) settle({ ...info, status: 'paid', method: e.method });
      if (e.type === 'status' && e.paymentId === info.paymentId && (e.status === 'expired' || e.status === 'canceled'))
        settle(new PaymentCanceled(e.status));
    });
    // 通知が届かなかったときのためのポーリング
    const poll = setInterval(() => {
      backend
        .getPayment(info.paymentId)
        .then((p) => {
          if (p.status === 'paid') settle(p);
          else if (p.status === 'expired' || p.status === 'canceled') settle(new PaymentCanceled(p.status));
        })
        .catch(() => {});
    }, 2000);
    // 期限が来たら、まずサーバーに状態を聞く。受け取り処理中（settling）なら取り消さずに待つ
    let expiry: ReturnType<typeof setTimeout>;
    const onExpiry = async () => {
      const p = await backend.getPayment(info.paymentId).catch(() => null);
      if (p?.status === 'paid') return settle(p);
      if (p?.status === 'pending' && p.settling) {
        expiry = setTimeout(onExpiry, 2000);
        return;
      }
      void backend.cancel(info.paymentId).catch(() => {});
      settle(new PaymentCanceled('expired'));
    };
    expiry = setTimeout(onExpiry, Math.max(0, info.expiresAt - Date.now()));
    if (info.status === 'paid') settle(info);
  });
  done.catch(() => {}); // 未処理エラーの警告を出さない（呼び出し側で処理する）
  return {
    info,
    done,
    cancel() {
      void backend.cancel(info.paymentId).catch(() => {});
      settle(new PaymentCanceled('canceled'));
    },
  };
}

// ---------------------------------------------------------------------------
// mock：ブラウザだけで完結
// ---------------------------------------------------------------------------

interface MockPayment extends PaymentInfo {
  body: PayRequestBody;
  at: number;
  spectator?: SpectatorOfferBody;
}

const LS = {
  settings: 'bg:settings',
  payments: 'bg:payments',
  kiosk: 'bg:kiosk',
  command: 'bg:command',
  scores: (id: string) => `bg:scores:${id}`,
};

function readJSON<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

export class BrowserMockBackend implements Backend {
  readonly kind = 'browser-mock' as const;
  readonly canTestPay = true;
  private payments = new Map<string, MockPayment>();
  private listeners = new Set<(e: ServerEvent) => void>();
  private cached: Settings = { freePlay: false, prices: {} };
  private offers = new Map<string, string>(); // gameId/itemId → paymentId

  constructor(private readonly alwaysFree = false) {}

  async init() {
    this.cached = readJSON<Settings>(LS.settings, { freePlay: false, prices: {} });
    // 管理画面（別タブ）での変更を受け取る
    window.addEventListener('storage', (e) => {
      if (e.key === LS.settings) {
        this.cached = readJSON<Settings>(LS.settings, this.cached);
        this.emit({ type: 'settings', settings: this.cached });
      }
      if (e.key === LS.payments) void this.emitStats();
      if (e.key === LS.command && e.newValue) {
        const c = readJSON<{ command?: KioskCommand }>(LS.command, {});
        if (c.command) this.emit({ type: 'command', command: c.command });
      }
    });
  }

  settings() {
    return this.alwaysFree ? { ...this.cached, freePlay: true } : this.cached;
  }

  private emit(e: ServerEvent) {
    this.listeners.forEach((cb) => cb(e));
  }

  private async emitStats() {
    const s = await this.stats();
    this.emit({ type: 'stats', satsToday: s.satsToday, playsToday: s.playsToday });
  }

  private record(p: MockPayment) {
    const log = readJSON<object[]>(LS.payments, []);
    log.push({
      at: Date.now(),
      paymentId: p.paymentId,
      gameId: p.body.gameId,
      reason: p.body.reason,
      itemId: p.body.itemId,
      sats: p.body.sats,
      status: p.status,
      method: p.method,
    });
    localStorage.setItem(LS.payments, JSON.stringify(log.slice(-5000)));
  }

  private markPaid(id: string, method: 'lightning' | 'manual' | 'free') {
    const p = this.payments.get(id);
    if (!p || p.status !== 'pending') return;
    p.status = 'paid';
    p.method = method;
    this.record(p);
    this.emit({ type: 'paid', paymentId: id, method });
    if (p.spectator) {
      const o = p.spectator;
      this.emit({ type: 'spectator-paid', gameId: o.gameId, itemId: o.itemId, paymentId: id });
      if (this.offers.get(`${o.gameId}/${o.itemId}`) === id) {
        void this.spectatorOffer(o).then((inv) => this.emit({ type: 'spectator-invoice', invoice: inv }));
      }
    }
    void this.emitStats();
  }

  async createPayment(body: PayRequestBody) {
    const id = `mock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const p: MockPayment = {
      paymentId: id,
      bolt11: `lnbcrt${body.sats}n1mock${id}`, // 偽物（QRの見た目確認用）
      expiresAt: Date.now() + INVOICE_TTL_MS,
      status: 'pending',
      body,
      at: Date.now(),
    };
    this.payments.set(id, p);
    if (this.settings().freePlay || body.sats === 0) this.markPaid(id, 'free');
    return { ...p };
  }

  async getPayment(id: string) {
    const p = this.payments.get(id);
    if (!p) throw new Error('not found');
    if (p.status === 'pending' && Date.now() > p.expiresAt) p.status = 'expired';
    return { ...p };
  }

  async cancel(id: string) {
    const p = this.payments.get(id);
    if (p && p.status === 'pending') {
      p.status = 'canceled';
      this.emit({ type: 'status', paymentId: id, status: 'canceled' });
    }
  }

  async testPay(id: string, delayMs = 3000) {
    setTimeout(() => this.markPaid(id, 'lightning'), delayMs);
  }

  async manualPay(id: string) {
    this.markPaid(id, 'manual');
  }

  on(cb: (e: ServerEvent) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  async scoresTop(gameId: string, n: number) {
    const today = todayKey();
    return readJSON<ScoreEntry[]>(LS.scores(gameId), [])
      .filter((e) => todayKey(e.at) === today)
      .sort((a, b) => b.score - a.score || a.at - b.at)
      .slice(0, n);
  }

  async scoresSubmit(gameId: string, entry: ScoreEntry) {
    const all = readJSON<ScoreEntry[]>(LS.scores(gameId), []);
    const rank = rankOf(await this.scoresTop(gameId, 1000), entry.score);
    all.push(entry);
    localStorage.setItem(LS.scores(gameId), JSON.stringify(all.slice(-2000)));
    return { rank };
  }

  async stats() {
    const today = todayKey();
    const s: Stats = { satsToday: 0, playsToday: 0, byGame: {} };
    for (const r of readJSON<any[]>(LS.payments, [])) {
      if (todayKey(r.at) !== today || r.status !== 'paid') continue;
      const g = (s.byGame[r.gameId] ??= { sats: 0, plays: 0 });
      if (r.method === 'lightning') {
        s.satsToday += r.sats;
        g.sats += r.sats;
      }
      if (r.reason === 'play') {
        s.playsToday++;
        g.plays++;
      }
    }
    return s;
  }

  async setSettings(s: Settings) {
    this.cached = s;
    localStorage.setItem(LS.settings, JSON.stringify(s));
    this.emit({ type: 'settings', settings: s });
  }

  async resetScores(gameId?: string) {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('bg:scores:'));
    for (const k of keys) if (!gameId || k === LS.scores(gameId)) localStorage.removeItem(k);
  }

  async adapterStatus() {
    return { adapter: 'browser-mock', ok: true, detail: 'ブラウザ内のmock（サーバーなし）' };
  }

  async testInvoice(sats: number) {
    return this.createPayment({ gameId: '_admin', reason: 'item', itemId: 'test', sats });
  }

  async spectatorOffer(o: SpectatorOfferBody): Promise<SpectatorInvoice> {
    const key = `${o.gameId}/${o.itemId}`;
    const old = this.offers.get(key);
    if (old) {
      const p = this.payments.get(old);
      if (p && p.status === 'pending') p.status = 'canceled';
    }
    const id = `mock_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const p: MockPayment = {
      paymentId: id,
      bolt11: `lnbcrt${o.sats}n1mockspectator${id}`,
      expiresAt: Date.now() + 24 * 60 * 60 * 1000, // mock では期限切れにしない
      status: 'pending',
      body: { gameId: o.gameId, reason: 'item', sats: o.sats, itemId: o.itemId },
      at: Date.now(),
      spectator: o,
    };
    this.payments.set(id, p);
    this.offers.set(key, id);
    return { ...o, paymentId: id, bolt11: p.bolt11, expiresAt: p.expiresAt };
  }

  async spectatorWithdraw(gameId: string, itemId: string) {
    const key = `${gameId}/${itemId}`;
    const id = this.offers.get(key);
    this.offers.delete(key);
    const p = id && this.payments.get(id);
    if (p && p.status === 'pending') p.status = 'canceled';
  }
  // mock では別タブの管理画面と localStorage でやりとりする
  sendKioskStatus(s: Omit<KioskStatus, 'at'>) {
    localStorage.setItem(LS.kiosk, JSON.stringify({ ...s, at: Date.now() }));
  }
  async kioskStatus() {
    const k = readJSON<KioskStatus | null>(LS.kiosk, null);
    return k ? [k] : [];
  }
  async command(c: KioskCommand) {
    localStorage.setItem(LS.command, JSON.stringify({ command: c, nonce: Math.random() }));
    this.emit({ type: 'command', command: c }); // 同じタブ（テスト用）
    return { delivered: (await this.kioskStatus()).length };
  }
  async recentPayments(n: number) {
    return readJSON<PaymentLogEntry[]>(LS.payments, []).slice(-n).reverse();
  }
  async walletStatus(): Promise<WalletStatus> {
    return { ok: false, detail: 'mock では残高はありません' };
  }
  async scoresToday(gameId: string) {
    return this.scoresTop(gameId, 100000);
  }
  async removeScore(gameId: string, e: ScoreEntry) {
    const all = readJSON<ScoreEntry[]>(LS.scores(gameId), []);
    const i = all.findIndex((x) => x.at === e.at && x.name === e.name && x.score === e.score);
    if (i < 0) return false;
    all.splice(i, 1);
    localStorage.setItem(LS.scores(gameId), JSON.stringify(all));
    return true;
  }
}

// ---------------------------------------------------------------------------
// server：ローカルの決済サーバーにつなぐ
// ---------------------------------------------------------------------------

export class ServerBackend implements Backend {
  readonly kind = 'server' as const;
  canTestPay = false;
  private listeners = new Set<(e: ServerEvent) => void>();
  private cached: Settings = { freePlay: false, prices: {} };
  private ws: WebSocket | null = null;
  private lastKiosk: Omit<KioskStatus, 'at'> | null = null;

  constructor(private base = '') {}

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base + path, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async init() {
    this.cached = await this.api<Settings>('GET', '/api/admin/settings');
    const st = await this.adapterStatus();
    this.canTestPay = st.adapter === 'mock';
    this.connect();
  }

  private connect() {
    const url = new URL('/ws', this.base || location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onmessage = (m) => {
      const e = JSON.parse(String(m.data)) as ServerEvent;
      if (e.type === 'settings') this.cached = e.settings;
      this.listeners.forEach((cb) => cb(e));
    };
    ws.onopen = () => {
      if (this.lastKiosk) this.sendKioskStatus(this.lastKiosk); // つなぎ直したらすぐ状態を送る
    };
    ws.onclose = () => {
      if (this.ws === ws) setTimeout(() => this.connect(), 2000);
    };
  }

  settings() {
    return this.cached;
  }
  createPayment(body: PayRequestBody) {
    return this.api<PaymentInfo>('POST', '/api/pay/request', body);
  }
  getPayment(id: string) {
    return this.api<PaymentInfo>('GET', `/api/pay/${encodeURIComponent(id)}`);
  }
  async cancel(id: string) {
    await this.api('DELETE', `/api/pay/${encodeURIComponent(id)}`);
  }
  async testPay(id: string, delayMs = 3000) {
    await this.api('POST', `/api/admin/test-pay/${encodeURIComponent(id)}`, { delayMs });
  }
  async manualPay(id: string) {
    await this.api('POST', `/api/admin/manual-pay/${encodeURIComponent(id)}`, {});
  }
  on(cb: (e: ServerEvent) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  scoresTop(gameId: string, n: number) {
    return this.api<ScoreEntry[]>('GET', `/api/scores/${encodeURIComponent(gameId)}?n=${n}`);
  }
  scoresSubmit(gameId: string, entry: ScoreEntry) {
    return this.api<{ rank: number }>('POST', `/api/scores/${encodeURIComponent(gameId)}`, entry);
  }
  stats() {
    return this.api<Stats>('GET', '/api/admin/stats');
  }
  async setSettings(s: Settings) {
    this.cached = await this.api<Settings>('POST', '/api/admin/settings', s);
  }
  async resetScores(gameId?: string) {
    await this.api('POST', '/api/admin/reset-scores', { gameId });
  }
  adapterStatus() {
    return this.api<AdapterStatus>('GET', '/api/admin/adapter');
  }
  testInvoice(sats: number) {
    return this.api<PaymentInfo>('POST', '/api/admin/test-invoice', { sats });
  }
  spectatorOffer(body: SpectatorOfferBody) {
    return this.api<SpectatorInvoice>('POST', '/api/spectator/offer', body);
  }
  async spectatorWithdraw(gameId: string, itemId: string) {
    await this.api('DELETE', `/api/spectator/${encodeURIComponent(gameId)}/${encodeURIComponent(itemId)}`);
  }  sendKioskStatus(s: Omit<KioskStatus, 'at'>) {
    this.lastKiosk = s;
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: 'kiosk-status', status: s }));
  }
  kioskStatus() {
    return this.api<KioskStatus[]>('GET', '/api/admin/kiosk');
  }
  command(c: KioskCommand) {
    return this.api<{ delivered: number }>('POST', '/api/admin/command', { command: c });
  }
  recentPayments(n: number) {
    return this.api<PaymentLogEntry[]>('GET', `/api/admin/payments?n=${n}`);
  }
  walletStatus() {
    return this.api<WalletStatus>('GET', '/api/admin/wallet');
  }
  scoresToday(gameId: string) {
    return this.api<ScoreEntry[]>('GET', `/api/admin/scores/${encodeURIComponent(gameId)}`);
  }
  async removeScore(gameId: string, e: ScoreEntry) {
    return (await this.api<{ ok: boolean }>('POST', `/api/admin/scores/${encodeURIComponent(gameId)}/remove`, e)).ok;
  }

}
