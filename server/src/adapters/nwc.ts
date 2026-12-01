// NWC アダプター（docs/01 の第二候補）。Alby Hub などが発行した NWC 接続文字列（NWC_URL）で使う。
// 入金通知（payment_received）を購読して即時に反映し、通知が届かなかったときのために請求書ごとに数秒おきに照会する。
// 金額は NWC ではミリサトシ。接続文字列は秘密情報なので server/.env にだけ置く。
import { NWCClient } from '@getalby/sdk';
import type { AdapterInvoiceStatus, PaymentAdapter } from './types.ts';

const LOOKUP_INTERVAL_MS = 3000;

export class NwcAdapter implements PaymentAdapter {
  readonly name = 'nwc';
  private client: NWCClient;
  private paid = new Set<string>();
  private lastLookup = new Map<string, number>();
  private subscribed: Promise<void> | null = null;

  constructor(
    url: string,
    private invoiceTtlSecs = 180,
  ) {
    if (!url) throw new Error('NWC_URL が設定されていません');
    this.client = new NWCClient({ nostrWalletConnectUrl: url });
  }

  private subscribe() {
    this.subscribed ??= this.client
      .subscribeNotifications(
        (n) => {
          if (n.notification_type === 'payment_received' && n.notification.state !== 'failed') {
            this.paid.add(n.notification.payment_hash);
          }
        },
        ['payment_received'],
      )
      .then(() => undefined)
      .catch((e) => {
        console.warn('[nwc] 通知の購読に失敗（照会だけで動きます）', e);
        this.subscribed = null;
      });
    return this.subscribed;
  }

  async createInvoice(sats: number, memo: string) {
    void this.subscribe();
    const tx = await this.client.makeInvoice({ amount: sats * 1000, description: memo, expiry: this.invoiceTtlSecs });
    const expiresAt = tx.expires_at ? tx.expires_at * 1000 : Date.now() + this.invoiceTtlSecs * 1000;
    return { id: tx.payment_hash, bolt11: tx.invoice, expiresAt };
  }

  async getStatus(id: string): Promise<AdapterInvoiceStatus> {
    if (this.paid.has(id)) return 'paid';
    const last = this.lastLookup.get(id) ?? 0;
    if (Date.now() - last < LOOKUP_INTERVAL_MS) return 'pending';
    this.lastLookup.set(id, Date.now());
    const tx = await this.client.lookupInvoice({ payment_hash: id });
    if (tx.state === 'settled' || tx.settled_at) {
      this.paid.add(id);
      return 'paid';
    }
    if (tx.state === 'accepted') return 'settling';
    return 'pending'; // failed / 期限切れの判断はサーバーに任せる
  }

  async cancel(id: string) {
    // NWC に通常の請求書を取り消す手段はない。期限切れで自然に終わる
    this.lastLookup.delete(id);
  }

  async health() {
    try {
      const info = await Promise.race([
        this.client.getInfo(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000)),
      ]);
      void this.subscribe();
      return { ok: true, detail: `NWC 接続OK（${info.alias || 'wallet'}）` };
    } catch (e) {
      return { ok: false, detail: `NWC に接続できません: ${(e as Error).message}` };
    }
  }
}
