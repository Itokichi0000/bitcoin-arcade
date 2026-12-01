// インフレもぐらたたき の調整値。会場で触るのはこのファイルだけでよい。
// 座標はゲーム画面（1920×1080）のピクセル、時間はミリ秒。

// ---- 時間 ----
export const PLAY_MS = 75_000; // 1プレイの長さ
export const RUSH_MS = 15_000; // 最後のこの時間は「もぐらラッシュ」
export const HOWTO_MS = 6_500; // あそびかた（たたくか キーで とばせる）
export const HOWTO_SKIP_AFTER_MS = 1_800; // あそびかたを とばせるようになるまで
export const TUTORIAL_MAX_MS = 6_000; // 最初の練習もぐらを待つ最長時間（その間は時間がへらない）
export const RESUME_COUNTDOWN_MS = 3_000; // 一時停止から戻るときのカウントダウン
export const END_SHOW_MS = 5_200; // 結果を見せる時間
export const AWAY_MS = 1_600; // 身振りで遊んでいる人が これだけ見えなくなったら一時停止
export const BACK_MS = 600; // もどってきて これだけ見えたら再開

// ---- 穴の並び（3×3。おく→てまえ）。dx：となりの穴との間隔、s：大きさ ----
export const ROWS = [
  { y: 452, dx: 390, s: 0.8 },
  { y: 684, dx: 455, s: 0.9 },
  { y: 930, dx: 525, s: 1.0 },
];
export const CENTER_X = 960;

// ---- もぐらの動き ----
export const RISE_MS = 150; // 顔を出すまで
export const SINK_MS = 170; // もぐるまで
export const HIT_HOLD_MS = 230; // たたかれて目を回している時間
export const INFLATE = 0.14; // 出ている間に ぷくーっと ふくらむ割合（インフレ）

// 難しさの段階（経過時間 until までの間）。max：同時に出る数、interval：出る間隔、up：出ている時間、bitty/gold：割合
export const PHASES = [
  { until: 12_000, max: 2, interval: 950, up: 1_900, bitty: 0.0, gold: 0.05 },
  { until: 33_000, max: 3, interval: 680, up: 1_350, bitty: 0.17, gold: 0.06 },
  { until: 1e9, max: 3, interval: 540, up: 1_150, bitty: 0.2, gold: 0.08 },
];
export const RUSH = { max: 5, interval: 320, up: 1_050, bitty: 0.12, gold: 0.12 };

// ---- ボスもぐら ----
export const BOSS_AT_MS = 33_000; // 始まってから これだけたったら登場
export const BOSS_HP = 10; // たたく回数
export const BOSS_MS = 10_000; // この時間で にげる
export const BOSS_HOP_MS = 2_200; // この間隔で となりの穴へ ひっこし
export const BOSS_SCALE = 1.45;

// ---- 点数 ----
export const SCORE_MOLE = 10;
export const SCORE_GOLD = 50;
export const SCORE_BOSS_HIT = 10;
export const SCORE_BOSS_KO = 300;
export const SCORE_BITTY = -30; // bittyくんを たたいたら
export const COMBO_STEP = 10; // コンボ この数ごとに ばいりつ +1
export const COMBO_MAX_MULT = 3;
export const RUSH_MULT = 2; // ラッシュ中は さらに ×2

// ---- 手ごたえ ----
export const HITSTOP_MOLE_MS = 55;
export const HITSTOP_GOLD_MS = 95;
export const HITSTOP_BOSS_MS = 45;
export const HITSTOP_KO_MS = 260;
export const HITSTOP_BITTY_MS = 140;

// ---- 結果の称号（この点数以上で、その名前） ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'みならい ハンマー', color: '#9FE8FF' },
  { min: 500, title: 'もぐら ハンター', color: '#7CFF6B' },
  { min: 1_200, title: 'もぐら マスター', color: '#FFB648' },
  { min: 2_500, title: 'でんせつの ピコハン', color: '#FF6FD0' },
];
