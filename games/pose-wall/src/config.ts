// ポーズで くぐれ！ の調整値。会場で触るのはこのファイルだけでよい。時間はミリ秒。

// ---- 時間 ----
export const PLAY_MS = 78_000; // 1プレイの長さの目安（さいごの かべが すぎたら おわり）
export const HOWTO_MIN_MS = 2_500; // あそびかたを最低これだけ見せる
export const HOWTO_MAX_MS = 12_000; // これを過ぎたら自動でスタート
export const HOWTO_READY_MS = 900; // ばんざい（またはスペース）をこれだけ続けたらスタート
export const RESUME_COUNTDOWN_MS = 3_000;
export const END_SHOW_MS = 5_200;
export const AWAY_MS = 1_300; // 人がこれだけ映らなければ「カメラの まえに もどってね」で止める
export const AWAY_BACK_MS = 600;
export const KB_RECENT_MS = 6_000; // キーボードをこの時間内に使っていたら、人がいなくても止めない

// ---- かべ ----
export const Z_FAR = 5; // かべが出てくる きょり（1 で プレイヤーの いち）
export const Z_GONE = 0.55; // くぐったあと ここまで来たら消す
export const JUDGE_WINDOW_MS = 280; // とどく直前 これだけの間に1回でも合っていれば OK（ゆるめ）
export const FAIL_STUN_MS = 700; // ぼよーんで とばされている時間（この間は判定しない。長いと つぎの かべに まにあわない）

// ---- 判定（角度のずれ、度）----
export const TOL_OK = 42; // これ以内なら くぐれる（子どもでも通れる ゆるさ）
export const TOL_PERFECT = 20; // これ以内なら パーフェクト
export const TOL_FOREARM = 12; // 前うでは これだけ ゆるく

// ---- キーボード ----
export const KB_POSE_MS = 99_000; // キーで えらんだポーズは 次のかべを くぐるまで そのまま

// ---- 点数 ----
export const SCORE_OK = 100;
export const SCORE_PERFECT = 150;
export const SCORE_COMBO = 10; // コンボ1つにつき（さいだい COMBO_CAP）
export const COMBO_CAP = 10;
export const SCORE_ACC = 20; // ぴったり度ボーナス（角度のずれが 小さいほど 0〜これ）
export const BOSS_MULT = 3; // さいごの金のかべ

// ---- 結果の称号 ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'かべ みならい', color: '#9FE8FF' },
  { min: 1200, title: 'すりぬけ じょうず', color: '#7CFF6B' },
  { min: 2400, title: 'ポーズの たつじん', color: '#FFB648' },
  { min: 3800, title: 'でんせつの すりぬけびと', color: '#FF6FD0' },
];
