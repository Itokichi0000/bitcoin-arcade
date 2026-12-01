// つみあげろ！ブロックチェーン の調整値。会場で触るのはこのファイルだけでよい。
// 長さの単位は 3D の世界の単位（ブロックの はば 4・高さ 1）。時間はミリ秒か秒（名前に書いてある）。

// ---- 時間 ----
export const PLAY_SEC = 75; // 1プレイの長さ
export const SPURT_SEC = 18; // 最後のこの秒数は「ラストスパート」（はやい・パーフェクトが2ばい）
export const HOWTO_MIN_MS = 2_400; // あそびかたを最低これだけ見せる
export const HOWTO_MAX_MS = 10_000; // これを過ぎたら自動でスタート
export const RESUME_COUNTDOWN_MS = 3_000; // 一時停止・カメラから外れたあとの再開カウントダウン
export const END_SHOW_MS = 5_500; // 結果を見せる時間
export const RESULT_SKIP_SEC = 2; // 結果が出てから この秒数たてば ばんざい／スペースで つぎへ
export const AWAY_MS = 1_300; // 人がこれだけ映らなければ「カメラの まえに もどってね」で止める
export const AWAY_BACK_MS = 600; // もどってから、これだけ映り続けたら再開
export const KB_RECENT_MS = 5_000; // キーボードをこの時間内に使っていたら、人がいなくても止めない

// ---- ブロック ----
export const BLOCK_W = 4; // さいしょの はば
export const BLOCK_D = 4; // おくゆき（かわらない）
export const BLOCK_H = 1; // 1段の高さ
export const BASE_TOP = 1.7; // 台（ジェネシス）の上面の高さ
export const SLIDE_RANGE = 6.2; // ブロックが左右に動くはば（中心から片側）
export const SLIDE_Y = 0.6; // スライドするブロックの底は、てっぺんの この高さ上（bitty は その上に のっている）
export const LIVES = 4; // 「のこり ブロック」：まるごと はずすと1つへる。0 で おわり
export const LIFE_BONUS_EVERY = 10; // この段数ごとに のこりブロックが1つ もどる（LIVES まで）
export const MISS_RESTORE_W = 3.0; // はずしたあと、つぎのブロックは最低この はばに戻す（立てなおしやすく）
export const MIN_W = 0.12; // これより細く切れたら「はずれ」あつかい

// ---- パーフェクト ----
export const PERFECT_TOL = 0.2; // ずれがこれ以下ならピッタリ（まん中にそろえる）
export const PERFECT_TOL_REL = 0.06; // はばに対する割合でも見る（大きいほうを使う）
export const EASY_LEVELS = 8; // はじめの この段数までは ピッタリが ゆるい（だんだん ふつうに もどる）。遊び方を覚える時間
export const EASY_TOL = 0.75; // 0段目の ピッタリの ゆるさ（EASY_LEVELS 段で PERFECT_TOL まで下がる）
export const PERFECT_GROW = 0.25; // 2回目以降の連続パーフェクトで はばが これだけ戻る
export const PERFECT_GROW_MAX = 0.6; // コンボが続くと戻る量が増える（上限）

// ---- スピード（左右の動き。単位/秒） ----
export const SPEED_START = 3.6; // 子どもでも まにあう はやさ
export const SPEED_PER_LEVEL = 0.17; // 1段ごとに はやくなる
export const SPEED_MAX = 10.5;
export const SPURT_MUL = 1.25; // ラストスパート中
export const AFTER_DROP_MS = 260; // 落としてから、つぎのブロックが出るまで
export const CAM_LATENCY_MS = 150; // カメラの合図は この時間 前の位置で落とす（カメラ・判定の おくれを おぎなう。
// 新しいカメラは One Euro Filter のぶん 20〜30ms おそいので 120→150。scratchpad の sim-filter.ts で計測）
export const KEY_LATENCY_MS = 30; // キーボードも 画面の表示の おくれ（約2フレーム）ぶん 前の位置で落とす

// ---- 点数（積んだ高さ＝スコア） ----
// スコア＝積んだ段数。結果画面ではパーフェクトの数・最大コンボも見せる（ランキングの extra）
export const MILESTONES = [21, 42, 63, 84]; // 節目（花火・ばんざい）

// ---- 背景の段階（10段ごと） ----
export const STAGES = [
  { from: 0, name: 'そら' },
  { from: 10, name: 'くもの うえ' },
  { from: 20, name: 'うちゅう' },
  { from: 30, name: 'つき' },
  { from: 40, name: 'ぎんが' },
];

// ---- 結果の称号 ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'ブロック みならい', color: '#9FE8FF' },
  { min: 10, title: 'くもの うえの マイナー', color: '#7CFF6B' },
  { min: 20, title: 'うちゅう マイナー', color: '#FFB648' },
  { min: 30, title: 'つきの マイナー', color: '#FF9E2C' },
  { min: 40, title: 'でんせつの マイナー', color: '#FF6FD0' },
];
