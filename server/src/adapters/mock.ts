import { randomUUID } from 'node:crypto';
import type { AdapterInvoiceStatus, PaymentAdapter } from './types.ts';

// 開発用。請求書は偽物。/api/admin/test-pay で支払い済みにする
export class MockAdapter implements PaymentAdapter {
  readonly name = 'mock';
  private invoices = new Map<string, { status: AdapterInvoiceStatus; expiresAt: number }>();
  private paidCbs: ((id: string) => void)[] = [];

  constructor(private ttlMs: number) {}

  async createInvoice(sats: number, _memo: string) {
    const id = randomUUID();
    const expiresAt = Date.now() + this.ttlMs;
    this.invoices.set(id, { status: 'pending', expiresAt });
    return { id, bolt11: `lntbs${sats}n1mock${id.replace(/-/g, '')}`, expiresAt };
  }

  async getStatus(id: string) {
    const inv = this.invoices.get(id);
    if (!inv) return 'canceled';
    if (inv.status === 'pending' && Date.now() > inv.expiresAt) inv.status = 'expired';
    return inv.status;
  }

  async cancel(id: string) {
    const inv = this.invoices.get(id);
    if (inv && inv.status === 'pending') inv.status = 'canceled';
  }

  onPaid(cb: (id: string) => void) {
    this.paidCbs.push(cb);
  }

  // テスト支払い
  pay(id: string) {
    const inv = this.invoices.get(id);
    if (!inv || inv.status !== 'pending') return false;
    inv.status = 'paid';
    this.paidCbs.forEach((cb) => cb(id));
    return true;
  }

  async health() {
    return { ok: true, detail: '開発用のmock（本物の支払いは受け取りません）' };
  }
}
