// 景品のクライアント（ゲーム画面・管理画面の共通）。
//   server … 決済サーバーの /api/prizes（判定と在庫の減算はサーバーで一度に）。変化は WebSocket の 'prizes' で届く
//   mock   … ブラウザの中だけ（localStorage）。同じ判定関数（@bg/types/prizes）を使う。別タブの管理画面とは storage イベントで
import type { Backend } from '@bg/pay-client';
import type { PrizeAdminView, PrizeClaimResult, PrizeLog, PrizeStatus, PrizeWin, StickerSwap } from '@bg/types';
import { actOn, claimInto, dayKey, expireStale, prizeConfigOf, prizeStatus, stickerOf } from '@bg/types/prizes';

export interface PrizeEvent {
  status: PrizeStatus;
  changed?: PrizeWin;
  isNew?: boolean;
}

export interface PrizeClient {
  status(): Promise<PrizeStatus>;
  claim(gameId: string, score: number): Promise<PrizeClaimResult>;
  admin(): Promise<PrizeAdminView>;
  act(id: string, action: 'give' | 'cancel'): Promise<PrizeWin>;
  addSwap(): Promise<StickerSwap>;
  removeSwap(id: string): Promise<void>;
  on(cb: (e: PrizeEvent) => void): () => void;
}

export function createPrizes(backend: Backend): PrizeClient {
  return backend.kind === 'server' ? serverPrizes(backend) : mockPrizes(backend);
}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`);
  return (await res.json()) as T;
}

function serverPrizes(backend: Backend): PrizeClient {
  return {
    status: () => api('GET', '/api/prizes'),
    claim: (gameId, score) => api('POST', '/api/prizes/claim', { gameId, score }),
    admin: () => api('GET', '/api/admin/prizes'),
    act: (id, action) => api('POST', `/api/admin/prizes/wins/${encodeURIComponent(id)}`, { action }),
    addSwap: () => api('POST', '/api/admin/prizes/stickers', {}),
    removeSwap: async (id) => void (await api('DELETE', `/api/admin/prizes/stickers/${encodeURIComponent(id)}`)),
    on: (cb) =>
      backend.on((e) => {
        if (e.type === 'prizes') cb({ status: e.status, changed: e.changed, isNew: e.isNew });
      }),
  };
}

const LS_LOG = 'bg:prizes';
const LS_EVENT = 'bg:prizes:event';

function mockPrizes(backend: Backend): PrizeClient {
  const listeners = new Set<(e: PrizeEvent) => void>();
  const read = (): PrizeLog => {
    try {
      const j = JSON.parse(localStorage.getItem(LS_LOG) ?? '');
      return { wins: Array.isArray(j.wins) ? j.wins : [], swaps: Array.isArray(j.swaps) ? j.swaps : [] };
    } catch {
      return { wins: [], swaps: [] };
    }
  };
  const write = (log: PrizeLog) => localStorage.setItem(LS_LOG, JSON.stringify(log));
  const conf = () => ({ cfg: prizeConfigOf(backend.settings()), sticker: stickerOf(backend.settings()) });
  const statusNow = (): PrizeStatus => {
    const { cfg, sticker } = conf();
    const log = read();
    if (expireStale(cfg, log, Date.now())) write(log);
    return prizeStatus(cfg, sticker, log.wins, Date.now());
  };
  const emit = (changed?: PrizeWin, isNew?: boolean) => {
    const e = { status: statusNow(), changed, isNew };
    listeners.forEach((cb) => cb(e));
    try {
      localStorage.setItem(LS_EVENT, JSON.stringify({ changed, isNew, nonce: Math.random() }));
    } catch {
      /* 別タブに届かないだけ */
    }
  };
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (ev) => {
      if (ev.key === LS_EVENT && ev.newValue) {
        const j = JSON.parse(ev.newValue) as { changed?: PrizeWin; isNew?: boolean };
        const e = { status: statusNow(), changed: j.changed, isNew: j.isNew };
        listeners.forEach((cb) => cb(e));
      } else if (ev.key === 'bg:settings') {
        // pay-client が設定を読み直してから数える
        setTimeout(() => {
          const e = { status: statusNow() };
          listeners.forEach((cb) => cb(e));
        }, 0);
      }
    });
  return {
    status: async () => statusNow(),
    async claim(gameId, score) {
      const log = read();
      const r = claimInto(conf().cfg, log, gameId, Math.floor(score), Date.now());
      write(log);
      if (r.win) emit(r.win, true);
      return r;
    },
    async admin() {
      const status = statusNow();
      const log = read();
      const today = dayKey(Date.now());
      return { status, wins: log.wins.filter((w) => dayKey(w.at) === today).reverse(), swaps: log.swaps.filter((s) => dayKey(s.at) === today).reverse() };
    },
    async act(id, action) {
      const log = read();
      const w = actOn(log, id, action, Date.now());
      if (!w) throw new Error('not found');
      write(log);
      emit(w);
      return w;
    },
    async addSwap() {
      const log = read();
      const { sticker } = conf();
      const now = Date.now();
      const s: StickerSwap = { id: `s_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`, at: now, sats: sticker.sats, stickers: sticker.per };
      log.swaps.push(s);
      write(log);
      emit();
      return s;
    },
    async removeSwap(id) {
      const log = read();
      log.swaps = log.swaps.filter((s) => s.id !== id);
      write(log);
      emit();
    },
    on(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}
