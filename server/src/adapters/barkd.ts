// barkd REST アダプター（docs/01）。barkd 0.9 系の OpenAPI に合わせた。
//   POST   /api/v1/lightning/receives/invoice   { amount_sat, description, expiry_secs } → { invoice }
//   GET    /api/v1/lightning/receives/{payment_hash} → { state, payment_preimage, settled_at, ... }
//          state: awaiting-payment | htlcs-ready | preimage-revealed | delivering | settled | other
//          払われずに終わった（取り消された）ものは 404
//   DELETE /api/v1/lightning/receives/{payment_hash}（バージョンによっては常にエラー。失敗しても無視する）
//   POST   /api/v1/wallet/sync/mailbox（入金の通知を取り込む。ポーリングの前に、間隔をあけて呼ぶ）
//   GET    /api/v1/wallet/connected → { connected }。ウォレットが未作成なら 422
// 認証は Authorization: Bearer <token>（`barkd --datadir <dir> secret show` で表示）。
// 「支払い済み」は state === 'settled'。htlcs-ready〜delivering は「受け取り処理中」で、期限が来ても打ち切らない。
import type { AdapterInvoiceStatus, PaymentAdapter } from './types.ts';
import { decodeBolt11 } from './bolt11.ts';

const SYNC_INTERVAL_MS = 1500;
const TIMEOUT_MS = 8000;

export class BarkdAdapter implements PaymentAdapter {
  readonly name = 'barkd';
  private lastSync = 0;
  private syncing: Promise<void> | null = null;

  constructor(
    private url: string,
    private token: string,
    private invoiceTtlSecs = 180,
  ) {}

  private async api(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {};
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    return fetch(new URL(path, this.url), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  private async fail(res: Response, what: string): Promise<never> {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      /* 本文なし */
    }
    throw new Error(`barkd ${what} failed: HTTP ${res.status} ${detail}`);
  }

  async createInvoice(sats: number, memo: string) {
    const res = await this.api('POST', '/api/v1/lightning/receives/invoice', {
      amount_sat: sats,
      description: memo,
      expiry_secs: this.invoiceTtlSecs,
    });
    if (!res.ok) await this.fail(res, 'create invoice');
    const { invoice } = (await res.json()) as { invoice: string };
    const info = decodeBolt11(invoice);
    return { id: info.paymentHash, bolt11: invoice, expiresAt: info.expiresAt };
  }

  // 入金の通知を取り込む（全部の請求書で共有。間隔をあけ、重ねて呼ばない）
  private async syncMailbox() {
    if (this.syncing) return this.syncing;
    if (Date.now() - this.lastSync < SYNC_INTERVAL_MS) return;
    this.lastSync = Date.now();
    this.syncing = this.api('POST', '/api/v1/wallet/sync/mailbox')
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => (this.syncing = null));
    return this.syncing;
  }

  async getStatus(id: string): Promise<AdapterInvoiceStatus> {
    await this.syncMailbox();
    const res = await this.api('GET', `/api/v1/lightning/receives/${encodeURIComponent(id)}`);
    // 404 は「払われずに終わった」か「まだ見つからない」。期限の判断はサーバーに任せ、ここでは待ちとして返す
    if (res.status === 404) return 'pending';
    if (!res.ok) await this.fail(res, 'get status');
    const r = (await res.json()) as { state?: string; payment_preimage?: string | null };
    if (r.state === 'settled') return 'paid';
    if (r.state && r.state !== 'awaiting-payment' && r.state !== 'other') return 'settling';
    return 'pending';
  }

  async cancel(id: string) {
    // 受け取り処理が始まっていれば barkd が断る。どの版でも失敗は無視（期限切れで自然に終わる）
    await this.api('DELETE', `/api/v1/lightning/receives/${encodeURIComponent(id)}`).catch(() => undefined);
  }

  async balance() {
    const res = await this.api('GET', '/api/v1/wallet/balance');
    if (!res.ok) throw new Error(`barkd 応答 HTTP ${res.status}`);
    const b = (await res.json()) as Record<string, number>;
    const pending = (b.claimable_lightning_receive_sat ?? 0) + (b.pending_in_round_sat ?? 0) + (b.pending_board_sat ?? 0);
    const refresh = b.needs_refresh_sat ?? 0;
    const notes = [pending ? `受け取り処理中 ${pending} sats` : '', refresh ? `更新が必要 ${refresh} sats` : ''].filter(Boolean).join('、');
    return { sats: b.spendable_sat ?? 0, detail: notes || undefined };
  }

  async health() {
    try {
      const res = await this.api('GET', '/api/v1/wallet/connected');
      if (res.status === 401) return { ok: false, detail: 'barkd の認証トークンが違います（BARKD_TOKEN）' };
      if (res.status === 422) return { ok: false, detail: 'barkd にウォレットが設定されていません。Bark で受け取り用ウォレットを作成または復元してください' };
      if (!res.ok) return { ok: false, detail: `barkd 応答 HTTP ${res.status}` };
      const status = (await res.json()) as { connected?: boolean } | null;
      if (status?.connected === false) return { ok: false, detail: 'Bark ウォレットが Ark サーバーに接続できていません' };
      if (status?.connected !== true) return { ok: false, detail: 'barkd の接続状態を確認できません（応答が不正です）' };
      return { ok: true, detail: `barkd 接続OK（${this.url}）` };
    } catch (e) {
      return { ok: false, detail: `barkd に接続できません: ${(e as Error).message}` };
    }
  }
}
