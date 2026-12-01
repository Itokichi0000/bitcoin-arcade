// ピタッと bitty の調整値。会場で触るのはこのファイルだけでよい。
// 時間はミリ秒、距離は「スタート 0 → おにの まえ 100」。

// ---- 時間 ----
export const PLAY_MS = 75_000; // 1プレイの長さ
export const SPURT_MS = 20_000; // 最後のこの時間は「ラストスパート」（タッチ 2ばい・おにが はやい）
export const HOWTO_MIN_MS = 2_400; // あそびかたを最低これだけ見せる
export const HOWTO_MAX_MS = 9_000; // これを過ぎたら自動でスタート
export const HOWTO_READY_MS = 900; // あしぶみ（またはスペース）をこれだけ続けたらスタート
export const RESUME_COUNTDOWN_MS = 3_000; // 一時停止・カメラから外れたあとの再開カウントダウン
export const END_SHOW_MS = 4_600; // 結果を見せる時間
export const AWAY_MS = 1_300; // 人がこれだけ映らなければ「カメラの まえに もどってね」で止める
export const AWAY_BACK_MS = 600; // もどってから、これだけ映り続けたら再開
export const KB_RECENT_MS = 5_000; // キーボードをこの時間内に使っていたら、人がいなくても止めない

// ---- おに ----
export const READY_MS = 650; // 前を向きなおしてから数えはじめるまで
export const TURN_MS = 260; // ふりかえる動き
export const GRACE_MS = 330; // ふりかえってから、動きを見はじめるまでの猶予（とまるための時間）
export const EASY_MS = 15_000; // はじめのこの時間は「れんしゅう」：猶予を長く・メーターをゆっくり（遊び方を覚える時間）
export const EASY_GRACE_MS = 350; // れんしゅう中に GRACE_MS に足す
export const EASY_GAIN = 0.6; // れんしゅう中のメーターの増え方（ふだんの何倍）
export const WATCH_MIN_MS = 1_500; // 見ている時間（ラウンドが進むと少しのびる）
export const WATCH_MAX_MS = 2_500;
export const WATCH_GROW_MS = 120; // タッチ1回ごとに のびる
export const WATCH_CAP_MS = 3_300;
export const BACK_MS = 300; // 前を向きなおす動き

// ---- 進む ----
export const SPEED_MAX = 21; // 体を いっぱい動かしたときの速さ（距離/秒）
export const SPEED_MIN = 6; // 少しでも動いていればこれくらいは進む
export const STOP_DECEL = 6; // おにが ふりかえり始めてからの減速（大きいほど早く止まる）
export const GOAL = 100;
export const CAUGHT_BACK = 45; // 見つかったら これだけ もどされる（ゲームオーバーにはしない）

// ---- 見つかる判定（からだ） ----
// 動き量は「肩幅 / 秒」。ゆれメーターは 1 で見つかる
// 2026-11-26 新しいカメラ（One Euro Filter・止まった点の震え 約1/4）に合わせて見直し。
//   合成ランドマーク＋カメラと同じフィルタで測った動き量（肩幅/秒、中央値/95%）：
//   じっと 0.04〜0.15 ／ ふつうの立ちゆれ 0.07〜0.22 ／ 片足でぐらぐら 0.25〜0.46 ／ 小さく足ぶみ 0.41〜0.58 ／ 足ぶみ 0.77〜0.99
//   0.42 だと「小さく足ぶみし続ける」「ゆっくり足ぶみ」が見つからなかった（止まらなくても平気）。
//   0.30 なら じっと・立ちゆれ・ぐらぐら はメーター 0.1 以下、ゆっくり足ぶみは 1.4〜2.3秒で見つかる
export const SHAKE_DEAD = 0.3; // これ以下の動きは「止まっている」（小さなブレ・呼吸・片足のぐらぐらは許す）
export const SHAKE_GAIN = 2.8; // デッドゾーンをこえた分 × これ がメーターの増える速さ（/秒）
export const SHAKE_DECAY = 0.55; // 止まっている間にメーターが下がる速さ（/秒）
export const PERFECT_MAX = 0.3; // 見られている間のメーターの最大がこれ未満なら「パーフェクト」

// ---- 見つかる判定（キーボード） ----
export const KB_PRESS_SHAKE = 0.55; // 見られている間にスペースを押すと、1回でこれだけ増える
export const KB_HOLD_SHAKE = 1.2; // 押しっぱなしの間（/秒）

// ---- 歩くパワー ----
export const WALK_LOW = 0.25; // 動き量がこれ以上で歩きはじめる
export const WALK_FULL = 1.1; // これで全速
export const KB_PRESS_POWER = 0.32; // スペース1回で増える歩くパワー
export const KB_POWER_DECAY = 1.7; // 押さないと下がる（/秒）

// ---- タッチ ----
export const TOUCH_HOLD_MS = 120; // てを あげて これだけ続いたらタッチ

// ---- 点数 ----
export const SCORE_TOUCH = 100;
export const SCORE_FREEZE = 10; // 見つからずに止まれた
export const SCORE_PERFECT = 20; // ぴったり止まれた（FREEZE のかわりに）
export const SCORE_DIST_MAX = 50; // 終わったときの位置ぶんのボーナス（ゴールで最大）

// ---- 結果の称号 ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'ピタッと みならい', color: '#9FE8FF' },
  { min: 200, title: 'ピタッと いちにんまえ', color: '#7CFF6B' },
  { min: 400, title: 'ピタッと めいじん', color: '#FFB648' },
  { min: 700, title: 'でんせつの こおりびと', color: '#FF6FD0' },
];
