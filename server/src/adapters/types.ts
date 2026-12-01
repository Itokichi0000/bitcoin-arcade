// 決済アダプター（docs/01）。ゲームもシェルも、この違いを知らない。
// settling：払われて受け取り処理中（期限が来ても打ち切らない）
export type AdapterInvoiceStatus = 'pending' | 'settling' | 'paid' | 'expired' | 'canceled';

export interface PaymentAdapter {
  readonly name: string;
  createInvoice(sats: number, memo: string): Promise<{ id: string; bolt11: string; expiresAt: number }>;
  getStatus(id: string): Promise<AdapterInvoiceStatus>;
  cancel(id: string): Promise<void>;
  onPaid?(cb: (id: string) => void): void; // 通知が使えるならポーリングより優先
  health?(): Promise<{ ok: boolean; detail?: string }>;
  balance?(): Promise<{ sats: number; detail?: string }>; // 受け取ったお金の残高（わかるアダプターだけ）
}
