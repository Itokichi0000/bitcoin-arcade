// ビットコイン ○×クイズ の調整値。会場で触るのはこのファイル（と もんだい集 questions.ts）だけでよい。
// 時間はミリ秒。

// ---- 1プレイの組み立て ----
// 何もんめに どのレベルを出すか（長さ＝もんだいの数）。さいごの1もんは 得点2ばい
export const LEVEL_PLAN: (1 | 2 | 3)[] = [1, 1, 1, 2, 2, 2, 2, 3, 3, 3];
export const FINAL_MULT = 2;

// ---- 1もんの流れ ----
export const INTRO_MS = 700; // 「だい 3もん」→ もんだいが出る（この間は まだ時間が へらない）
// かんがえる時間（カウントダウン）は もんだいの長さで かわる：THINK_BASE_MS ＋ 1文字ごとに THINK_PER_CHAR_MS（THINK_MIN〜MAX_MS）
// （こどもが 長い もんだいを読みきれずに まにあわない、をへらす。ふつうの長さ 23文字で 約5.4びょう）
export const THINK_MS = 5_300; // ふつうの長さのとき（めやす・表示用）
export const THINK_BASE_MS = 3_600;
export const THINK_PER_CHAR_MS = 80;
export const THINK_MIN_MS = 5_000;
export const THINK_MAX_MS = 6_600;
export const THINK_EASY_BONUS_MS = 800; // こども向け（レベル1）の もんだいは これだけ長く（あそびかたを覚える はじめの3もん）
export const THINK_FINAL_BONUS_MS = 1_500; // さいごの もんだいは これだけ長く
export const LOCK_GRACE_MS = 150; // しめきり直後、カメラの おくれ ぶんは まだ答えを かえられる（プレイヤーに やさしく）
export const LOCK_MS = 550; // 「しめきり！」→ 正解発表まで（ドラムロール）
export const REVEAL_MS = 1_100; // 立体の ○× が ドーン → この後に「なるほど！」
// なるほど！の1行を見せる時間＝EXPLAIN_BASE_MS ＋ 1文字ごとに EXPLAIN_PER_CHAR_MS（キーボードの決定で早送りできる）
// （2.0びょう だと 25文字の「なるほど」を大人でも読みきれなかった）
export const EXPLAIN_BASE_MS = 1_300;
export const EXPLAIN_PER_CHAR_MS = 55;
export const EXPLAIN_MIN_MS = 2_200;
export const EXPLAIN_MAX_MS = 3_200;
export const FINAL_BANNER_MS = 1_700; // さいごの もんだいの前の「とくてん 2ばい！」

// ---- あそびかた・おわり ----
export const HOWTO_MIN_MS = 2_500; // あそびかたを最低これだけ見せる
export const HOWTO_MAX_MS = 15_000; // これを過ぎたら自動でスタート
export const HOWTO_HOLD_MS = 900; // ○のエリアに これだけ いたらスタート（カメラ）
export const RESUME_COUNTDOWN_MS = 3_000; // 一時停止・カメラから外れたあとの再開カウントダウン
export const END_SHOW_MS = 6_000; // 結果を見せる時間（1いとの差の ひとことまで 読めるように）
export const END_SKIP_MS = 3_000; // これを過ぎたら キーボードの決定で つぎへ
export const AWAY_MS = 1_300; // 人がこれだけ映らなければ「カメラの まえに もどってね」で止める
export const AWAY_BACK_MS = 600; // もどってから、これだけ映り続けたら再開
export const KB_RECENT_MS = 6_000; // キーボードをこの時間内に使っていたら、人がいなくても止めない

// ---- からだの位置（カメラ） ----
// 位置は「肩幅いくつぶん まんなかから ずれているか」（子どもでも大人でも、カメラから遠くても同じ）
export const ZONE_IN = 0.55; // これより外に出たら ○／× に入る
export const ZONE_OUT = 0.4; // 入ったあとは ここまで もどるまで そのまま（ゆれても パタパタしない）

// ---- 点数 ----
export const SCORE_CORRECT = 100;
export const SCORE_COMBO_STEP = 20; // 2れんぞく +20、3れんぞく +40 …
export const SCORE_COMBO_MAX = 100;
// 「ズバリ」：しめきりの前から ずっと同じ答えに いた時間 ÷ かんがえる時間 × SCORE_SURE_MAX（1点きざみ）
// （むかしは 0.5びょうごと +10・2.5びょうで満点 → くわしい人が みんな 2450点で同点になった）
export const SCORE_SURE_MAX = 60;

// ---- 結果の称号（正解数で） ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'ビットコイン たまご', color: '#9FE8FF' },
  { min: 4, title: 'ビットコイン みならい', color: '#7CFF6B' },
  { min: 6, title: 'ビットコイン ものしり', color: '#FFE14D' },
  { min: 8, title: 'ビットコイン はかせ', color: '#FFB648' },
  { min: 10, title: 'ビットコイン だいはかせ', color: '#FF6FD0' },
];
