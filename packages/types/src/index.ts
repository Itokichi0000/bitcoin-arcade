// ゲームと土台（シェル）の約束事。docs/00_全体設計.md の定義そのもの。
// ここを変えるときは統括が行い、全ゲームに知らせること。

export type Controls = 'keyboard' | 'gamepad' | 'mouse' | 'camera-body' | 'camera-hands';
export type PayReason = 'play' | 'continue' | 'item';

export interface PricingItem {
  id: string;
  label: string;
  sats: number;
}

export interface Pricing {
  play: number;
  continue?: number;
  items?: PricingItem[];
}

export interface GameMeta {
  id: string; // 'satoshi-eater' など。フォルダ名と同じ
  title: string; // メニューに出す名前（日本語）
  subtitle?: string; // 一行説明（ひらがな多め）
  thumbnail: string; // メニュー用画像（16:9）
  // メニューの紹介用（どれも任意）
  screenshot?: string; // 実際のプレイ画面（16:9）。メニューで大きく出す
  description?: string; // 2〜3文のちょっとした解説（ひらがな多め）
  playTime?: string; // 1プレイの長さの目安（例：'2ふん'）
  // カメラの身振りでも遊べる（controls がカメラでなくても ctx.camera が渡る）。キーボード・マウス操作はそのまま使えること
  gestures?: boolean;
  controls: Controls;
  players: 1 | 2;
  // sats。実際の金額は管理画面で上書きできる。
  // シェルは上書き後の金額をこのオブジェクトに書き戻すので、ゲームは金額を表示するとき必ずここを読むこと
  pricing: Pricing;
}

export interface GameModule {
  meta: GameMeta;
  // シェルが用意したコンテナにゲームを起動する。終了したら ctx.exit() を呼ぶ
  mount(container: HTMLElement, ctx: GameContext): Promise<void>;
  // メニューに戻るときに必ず呼ばれる。タイマー、音、カメラ、イベントを全部解放する
  unmount(): Promise<void>;
  // 必須。ゲームの進行（タイマー・敵・物理・BGM）を完全に止める／再開する。
  // 支払いQRを出す前に必ず呼ぶ。シェルからも呼ばれることがある（スタッフ操作など）。
  // 何度続けて呼ばれても安全なこと（冪等）
  pause(): void;
  resume(): void;
}

export interface PayRequestOptions {
  sats: number;
  reason: PayReason;
  itemId?: string;
}

export interface SpectatorItem {
  itemId: string;
  label: string;
  sats: number;
  icon?: string;
}

export interface SpectatorPaidEvent {
  paymentId: string;
  name?: string;
}

export interface GameContext {
  pay: {
    // QR画面をシェルが出し、支払いが終わると resolve。キャンセル／期限切れは reject
    request(opts: PayRequestOptions): Promise<{ paymentId: string }>;
    isFreePlay(): boolean; // 管理画面で無料モード中なら true（その場合 request は即 resolve）
  };
  // 観客課金（プレイを止めない支払い）。フェーズ2で土台に追加する。
  // それまでは「何もしない」ダミーが渡されるので、ゲーム側は最初から呼んでおいてよい
  spectator: {
    offer(item: SpectatorItem): void; // 横のQRパネルに並べる
    withdraw(itemId: string): void; // パネルから外す（ボス戦中だけ止める等）
    on(itemId: string, cb: (e: SpectatorPaidEvent) => void): () => void; // 払われたら呼ばれる
  };
  ranking: {
    // ハイスコアならシェルが名前入力を出し、入力が終わってから resolve する
    submit(score: number, extra?: Record<string, unknown>): Promise<{ rank: number; isHighScore: boolean }>;
    top(n: number): Promise<{ name: string; score: number }[]>;
  };
  camera?: CameraHandle; // controls が camera-* のときだけ渡される（docs/03）
  input: InputHandle; // 矢印・決定・キャンセルを共通化（packages/input）
  audio: { sfx(name: string): void; bgm(name: string | null): void };
  exit(result?: { score?: number }): void;
}

// ---- カメラ（docs/03） ----

export interface CameraLandmark {
  x: number;
  y: number;
  visibility: number;
}

export interface CameraFrame {
  person?: {
    // 一番手前（一番大きく映っている）1人だけ
    landmarks: CameraLandmark[];
    hipY: number; // ジャンプ判定用
    jump: boolean; // このフレームでジャンプが始まったら true
  };
  hands?: { x: number; y: number; speed: number }[]; // 人差し指の先。最大2本
  fps: number;
}

export interface CameraHandle {
  start(mode: 'pose' | 'hands'): Promise<void>;
  stop(): void;
  // 毎フレーム呼ばれる。座標は画面に合わせて 0〜1 に正規化、左右反転（鏡）済み
  onFrame(cb: (f: CameraFrame) => void): () => void;
  previewElement(): HTMLVideoElement; // 隅に小さく映す用（鏡像）
  // ジャンプの基準をとり直す（「まっすぐ立ってね」の3秒）。docs/03 のキャリブレーション
  calibrate(): Promise<void>;
}

// ---- 入力（packages/input） ----

export type InputAction = 'up' | 'down' | 'left' | 'right' | 'ok' | 'cancel' | 'button2';

export interface InputHandle {
  // いま押されているか。player は 0（1P）/1（2P）。省略時はどちらか
  isDown(action: InputAction, player?: 0 | 1): boolean;
  // 押された瞬間に呼ばれる。戻り値で解除
  on(action: InputAction, cb: (player: 0 | 1) => void): () => void;
}
export * from './api';
