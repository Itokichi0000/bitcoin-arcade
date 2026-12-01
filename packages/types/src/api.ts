// 決済サーバー（server）とシェル（pay-client）の間のデータの形。ゲームは使わない。
import type { PayReason } from './index';

export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'canceled';
// paid の内訳：lightning=本物/テスト請求書、manual=F9スタッフクレジット、free=無料モード
export type PaidMethod = 'lightning' | 'manual' | 'free';

export interface PayRequestBody {
  gameId: string;
  reason: PayReason;
  sats: number;
  itemId?: string;
}

export interface PaymentInfo {
  paymentId: string;
  bolt11: string;
  expiresAt: number; // ms
  status: PaymentStatus;
  method?: PaidMethod;
  settling?: boolean; // 払われて受け取り処理中（期限が来ても取り消さずに待つ）
}

export interface PriceOverride {
  play?: number;
  continue?: number;
  items?: Record<string, number>;
}

export interface Settings {
  freePlay: boolean;
  prices: Record<string, PriceOverride>; // gameId → 上書き
  hiddenGames?: string[]; // メニューに出さないゲーム（カメラ故障など）
  notice?: string; // 空でない間、メニューの代わりに「じゅんびちゅう」画面とこの文を出す（遊んでいるゲームはそのまま）
  volume?: { sfx: number; bgm: number }; // 0〜1
  controls?: { voice?: boolean; gesture?: boolean }; // メニューを声・身振りで操作する（既定はどちらも ON）
  // 景品（なければ既定＝packages/types/src/prizes.ts の DEFAULT_PRIZES）とステッカー
  prizes?: PrizeConfig;
  sticker?: StickerConfig;
}

// ---- 景品（運営が手で渡すグッズ。高スコアの人に、1時間ごとの数の中で先着順） ----
export interface PrizeTier {
  id: string; // [a-z0-9_-]
  name: string; // 24文字まで
  icon: string; // 絵文字
  total: number; // 総数
  perHour?: number; // 1時間に出せる数を固定する（なければ 残り ÷ 残り時間 を切り上げ）
  minScores: Record<string, number>; // gameId → 最低スコア。無いゲームではこの景品は出ない
}
export interface PrizeConfig {
  tiers: PrizeTier[]; // 並び順＝段（0 がいちばん上）
  start: string; // 配る時間帯 "HH:MM"
  end: string;
  mode: 'auto' | 'on' | 'off'; // auto=時間帯に従う、on=いま配る（時間外でも）、off=止める
  holdMin: number; // 受け取りに来なかった当たりを在庫に戻すまでの分（0=戻さない）
}
export interface StickerConfig {
  on: boolean; // 結果の流れの最後に案内を出す
  text: string;
  sats: number; // 交換1件の sats（記録だけ。送金はスタッフが手で）
  per: number; // 何枚で交換か
}
export type PrizeWinStatus = 'pending' | 'given' | 'canceled' | 'expired';
export interface PrizeWin {
  id: string;
  no: number; // その日の通し番号
  code: string; // 引換番号 "#023"
  at: number;
  gameId: string;
  score: number;
  tierId: string;
  name: string;
  icon: string;
  status: PrizeWinStatus; // pending=当たったが未受け取り、expired=来なかったので在庫に戻した
  doneAt?: number;
}
export interface StickerSwap {
  id: string;
  at: number;
  sats: number;
  stickers: number;
}
export interface PrizeLog {
  wins: PrizeWin[];
  swaps: StickerSwap[];
}
export interface TierStatus {
  id: string;
  name: string;
  icon: string;
  total: number;
  minScores: Record<string, number>;
  given: number;
  pending: number;
  left: number; // 総数 −（渡した＋保留）
  hourQuota: number; // この1時間に出せる数
  hourLeft: number; // この1時間の残り
  nextHour?: number; // 次の1時間の予定（いまの残りを出しきったとして）
  nextAt?: number; // この1時間の分が売り切れのとき、次に出る時刻
}
export interface PrizeStatus {
  at: number;
  active: boolean; // いま当たりが出るか
  reason: 'open' | 'before' | 'after' | 'off' | 'forced';
  start: string;
  end: string;
  mode: PrizeConfig['mode'];
  slotStart: number;
  slotEnd: number;
  tiers: TierStatus[];
  pending: number;
  sticker: StickerConfig;
}
export interface PrizeClaimBody {
  gameId: string;
  score: number;
}
export interface PrizeClaimResult {
  win?: PrizeWin;
  near?: { tierId: string; name: string; icon: string; need: number };
}
export interface PrizeAdminView {
  status: PrizeStatus;
  wins: PrizeWin[]; // 今日の分、新しい順
  swaps: StickerSwap[]; // 今日の分、新しい順
}

// 支払い記録（payments.jsonl の1行）
export interface PaymentLogEntry extends PayRequestBody {
  at: number;
  paymentId: string;
  status: PaymentStatus;
  method?: PaidMethod;
  spectator?: boolean; // 観客課金
  late?: boolean; // 取り消し・期限切れのあとに届いた支払い（来場者には反映していない）
}

// ゲーム画面（キオスク）がいま何をしているか。管理画面に出す
export interface KioskStatus {
  at: number; // サーバーが受け取った時刻
  mode: 'boot' | 'menu' | 'attract' | 'starting' | 'game' | 'ranking' | 'notice' | 'prize';
  gameId?: string;
  gameTitle?: string;
  gameSince?: number;
  staffPaused?: boolean;
  nameEntry?: boolean;
  payment?: { paymentId: string; sats: number; label: string; gameTitle: string; since: number };
  camera?: { running: boolean; fps: number; personVisible: boolean };
  idleMs?: number; // 最後に操作されてから
  voice?: string; // 声の操作の状態（VoiceState）
  gesture?: string; // 身振りのカメラの状態
  heard?: { text: string; at: number }; // 最後に聞き取れた言葉
  screen?: { w: number; h: number };
  hidden?: boolean; // ゲーム画面のタブ・ウィンドウが裏に回っている（Chrome が止めることがある）
  prize?: { code: string; name: string; icon: string }; // いま出している当たり画面
}

// 管理画面からゲーム画面への指示
export type KioskCommand =
  | { type: 'menu' } // いまのゲーム・支払い・名前入力を打ち切ってメニューへ
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'cancel-payment' }
  | { type: 'reload' } // 画面を読み込み直す（固まったとき）
  | { type: 'start'; gameId: string } // スタッフのクレジットでゲームを始める（記録は manual）
  | { type: 'message'; text: string; ms?: number } // ゲーム画面にお知らせを出す
  | { type: 'voice-install' }; // 日本語の音声モデルを入れる（だめならゲーム画面で F7）

// ゲーム画面 → サーバー（WebSocket）
export type ClientMessage = { type: 'kiosk-status'; status: Omit<KioskStatus, 'at'> };

export interface WalletStatus {
  ok: boolean;
  sats?: number; // すぐ使える残高
  detail?: string;
}

export interface Stats {
  satsToday: number; // 実際に払われたsats（manual/free は含めない）
  playsToday: number; // 遊んだ回数（無料・スタッフクレジットを含む）
  byGame: Record<string, { sats: number; plays: number }>;
}

export interface ScoreEntry {
  name: string;
  score: number;
  at: number;
  extra?: Record<string, unknown>;
}

export interface AdapterStatus {
  adapter: string; // 'mock' | 'barkd' | 'nwc' | 'browser-mock'
  ok: boolean;
  detail?: string;
}

// 観客課金（docs/01「観客課金」）。品目ごとに請求書を1枚持ち、払われたらすぐ差し替える
export interface SpectatorOfferBody {
  gameId: string;
  itemId: string;
  label: string;
  sats: number;
}

export interface SpectatorInvoice extends SpectatorOfferBody {
  paymentId: string;
  bolt11: string;
  expiresAt: number;
}

export type ServerEvent =
  | { type: 'paid'; paymentId: string; method: PaidMethod }
  | { type: 'status'; paymentId: string; status: PaymentStatus }
  | { type: 'stats'; satsToday: number; playsToday: number }
  | { type: 'settings'; settings: Settings }
  | { type: 'spectator-paid'; gameId: string; itemId: string; paymentId: string; name?: string }
  | { type: 'spectator-invoice'; invoice: SpectatorInvoice } // 請求書が差し替わった
  | { type: 'command'; command: KioskCommand }
  | { type: 'prizes'; status: PrizeStatus; changed?: PrizeWin; isNew?: boolean }; // 景品の数・当たりが変わった（changed＝その当たり、isNew＝新しい当たり）
