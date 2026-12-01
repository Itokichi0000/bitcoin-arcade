// 観客課金（docs/01・docs/02）：プレイを止めずに、見ている人が画面右端のQRで払うとゲームに効果が出る。
// ゲームが ctx.spectator.offer() した品目を右端に縦に並べ、払われたら ctx.spectator.on() のコールバックを呼ぶ。
import QRCode from 'qrcode';
import { el, formatSats, sfx } from '@bg/ui';
import type { Backend } from '@bg/pay-client';
import type { GameContext, SpectatorInvoice, SpectatorItem, SpectatorPaidEvent } from '@bg/types';
import { cleanName } from './ng';

const PANEL_W = '30vh'; // 右端のパネルの幅（QRが会場の数m先から読める大きさ）

export interface SpectatorOptions {
  backend: Backend;
  gameId: string;
  priceOf(itemId: string, sats: number): number; // 管理画面の上書きを反映
  isHeld(): boolean; // ゲームが止まっている間（支払い中・F8・名前入力）は効果を待たせる
}

interface Entry {
  item: SpectatorItem;
  invoice?: SpectatorInvoice;
  node: HTMLElement;
  qr: HTMLElement;
  price: HTMLElement;
  thanks: HTMLElement;
}

export interface SpectatorController {
  api: GameContext['spectator'];
  flush(): void; // 止まっていた間に払われた分を届ける
  dispose(): Promise<void>;
}

export function createSpectator(o: SpectatorOptions): SpectatorController {
  const entries = new Map<string, Entry>();
  const callbacks = new Map<string, Set<(e: SpectatorPaidEvent) => void>>();
  const queue: { itemId: string; e: SpectatorPaidEvent }[] = [];
  let panel: HTMLElement | null = null;
  let disposed = false;

  const list = el('div', { className: 'spectator-list' });

  function ensurePanel() {
    if (panel) return;
    panel = el(
      'div',
      { className: 'spectator-panel' },
      el('div', { className: 'spectator-title' }, 'みている人も\nさんか できるよ！'),
      list,
      el('div', { className: 'spectator-foot' }, '📱 ウォレットで よんでね'),
    );
    document.body.append(panel);
    layout();
  }

  function layout() {
    const show = entries.size > 0 && !disposed;
    document.documentElement.style.setProperty('--panel-w', show ? PANEL_W : '0px');
    if (panel) panel.style.display = show ? 'flex' : 'none';
    if (panel) panel.dataset.n = String(Math.min(3, entries.size)); // 品目の数でQRの大きさを変える
    // Phaser などがコンテナの大きさの変化に気づくように
    window.dispatchEvent(new Event('resize'));
  }

  async function renderQr(entry: Entry) {
    if (!entry.invoice) return;
    entry.qr.innerHTML = await QRCode.toString(`lightning:${entry.invoice.bolt11.toUpperCase()}`, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'L',
    });
  }

  function deliver(itemId: string, e: SpectatorPaidEvent) {
    const entry = entries.get(itemId);
    // お知らせはゲーム側が出す（ゲーム画面にかぶせない）。パネルではお礼だけ
    sfx('coin');
    if (entry) {
      entry.thanks.textContent = `${e.name ?? 'だれか'}さん\nありがとう！`;
      entry.thanks.getAnimations().forEach((a) => a.cancel());
      entry.thanks.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 3000, fill: 'forwards' });
      entry.node.animate([{ background: '#F7931A' }, { background: 'transparent' }], { duration: 800 });
    }
    for (const cb of [...(callbacks.get(itemId) ?? [])]) {
      try {
        cb(e);
      } catch (err) {
        console.error('[shell] spectator callback', err);
      }
    }
  }

  const offBackend = o.backend.on((ev) => {
    if (disposed) return;
    if (ev.type === 'spectator-invoice' && ev.invoice.gameId === o.gameId) {
      const entry = entries.get(ev.invoice.itemId);
      if (entry) {
        entry.invoice = ev.invoice;
        void renderQr(entry);
      }
    }
    if (ev.type === 'spectator-paid' && ev.gameId === o.gameId) {
      const e: SpectatorPaidEvent = { paymentId: ev.paymentId, name: ev.name ? cleanName(ev.name) : undefined };
      // 同じ品目が短時間に何度払われても、すべて順番に処理する
      if (o.isHeld()) queue.push({ itemId: ev.itemId, e });
      else deliver(ev.itemId, e);
    }
  });

  const api: GameContext['spectator'] = {
    offer(item) {
      if (disposed) return;
      const sats = o.priceOf(item.itemId, item.sats);
      if (sats === 0) {
        api.withdraw(item.itemId);
        return;
      }
      let entry = entries.get(item.itemId);
      if (!entry) {
        const qr = el('div', { className: 'spectator-qr' });
        const price = el('div', { className: 'spectator-price' });
        const thanks = el('div', { className: 'spectator-thanks' });
        const icon = item.icon && !item.label.startsWith(item.icon) ? `${item.icon} ` : '';
        const node = el(
          'div',
          { className: 'spectator-item' },
          el('div', { className: 'spectator-label' }, `${icon}${item.label}`),
          qr,
          price,
          thanks,
        );
        if (o.backend.canTestPay) {
          node.append(
            el(
              'button',
              {
                className: 'spectator-test',
                onclick: () => {
                  const id = entries.get(item.itemId)?.invoice?.paymentId;
                  if (id) void o.backend.testPay(id, 0);
                },
              },
              'テスト支払い',
            ),
          );
        }
        entry = { item, node, qr, price, thanks };
        entries.set(item.itemId, entry);
        ensurePanel();
        list.append(node);
        layout();
      }
      entry.item = { ...item, sats };
      entry.price.textContent = `⚡${formatSats(sats)} sats`;
      const e = entry;
      o.backend
        .spectatorOffer({ gameId: o.gameId, itemId: item.itemId, label: item.label, sats })
        .then((inv) => {
          if (disposed || entries.get(item.itemId) !== e) return void o.backend.spectatorWithdraw(o.gameId, item.itemId);
          e.invoice = inv;
          void renderQr(e);
        })
        .catch((err) => console.error('[shell] spectator offer failed', err));
    },
    withdraw(itemId) {
      const entry = entries.get(itemId);
      if (!entry) return;
      entries.delete(itemId);
      entry.node.remove();
      layout();
      void o.backend.spectatorWithdraw(o.gameId, itemId).catch(() => {});
    },
    on(itemId, cb) {
      if (!callbacks.has(itemId)) callbacks.set(itemId, new Set());
      callbacks.get(itemId)!.add(cb);
      return () => callbacks.get(itemId)?.delete(cb);
    },
  };

  return {
    api,
    flush() {
      while (queue.length && !o.isHeld() && !disposed) {
        const { itemId, e } = queue.shift()!;
        deliver(itemId, e);
      }
    },
    async dispose() {
      disposed = true;
      offBackend();
      callbacks.clear();
      queue.length = 0;
      const ids = [...entries.keys()];
      entries.clear();
      panel?.remove();
      panel = null;
      layout();
      // ゲームが終わったら、未払いの請求書をキャンセルする
      await Promise.all(ids.map((id) => o.backend.spectatorWithdraw(o.gameId, id).catch(() => {})));
    },
  };
}
