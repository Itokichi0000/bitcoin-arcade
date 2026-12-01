// よけろ！ビッティ の調整値。会場で触るのはこのファイルだけでよい。
// 座標はゲーム画面（1920×1080）のピクセル、時間はミリ秒、速さは ピクセル/秒。

// ---- 時間・ライフ ----
export const PLAY_MS = 75_000; // 1プレイの長さ（あそびかたは含まない）
export const STORM_LAST_MS = 15_000; // 最後の「インフレの あらし」
export const LIVES = 4; // 2026-11-26 3→4（3 だと どの腕前も 50秒前後で おわっていた）
export const CONTINUE_HEARTS = 2; // コンティニューで戻るハート（ハート4でも 2 のまま：払ったあと すぐ終わらず、でも最初より少ない）
export const HOWTO_AUTO_MS = 12_000; // あそびかた：この時間たったら自動でスタート
export const HOWTO_MIN_MS = 1_200; // あそびかた：出てすぐはスタートしない（誤動作よけ）
export const RESUME_COUNTDOWN_MS = 3_000;
export const CONTINUE_WAIT_MS = 10_000;
export const CONTINUE_HOLD_MS = 900; // コンティニューのボタンに手をかざし続ける時間
export const END_SHOW_MS = 4_600;
export const INVULN_MS = 1_500; // 当たったあと むてきの時間
export const HITSTOP_HIT_MS = 150;
export const HITSTOP_COIN_MS = 35;
export const ABSENT_MS = 900; // カメラで遊んでいて、人がこの時間見えなければ一時停止
export const RETURN_MS = 500; // もどってきて この時間見えたらカウントダウン
export const KEY_MODE_MS = 4_000; // キーを押してから この時間はキーボード操作を優先

// ---- 舞台 ----
export const GROUND_Y = 1000; // 足の高さ
export const HORIZON_Y = 790;
export const X_MIN = 230; // 体の真ん中が動ける範囲
export const X_MAX = 1690;

// ---- bittyくん（自分の体） ----
export const BALL_R = 165; // 体（毛玉）の半径
export const SW_PX = 112; // 肩幅 1 つぶんの画面のピクセル（体の大きさの基準）
export const SHOULDER_Y = 600; // まっすぐ立ったときの肩の高さ
export const BALL_DY = 55; // 肩の中心から毛玉の中心まで（下向き）
export const HIP_DY = 135; // 毛玉の中心から腰（足のつけね）まで
export const HIP_DX = 62;
export const LEG_L1 = 110; // もも
export const LEG_L2 = 110; // すね
export const ARM_L1 = 125; // 二の腕
export const ARM_L2 = 125; // うで
export const ARM_GAIN = 1.35; // 本物の腕の長さ → 画面の腕（届きやすく）
export const VGAIN = 1.35; // 本物の上下の動き → 画面（しゃがみを大きく見せる）
export const DROP_MAX = 250; // しゃがんで下がる最大
export const DROP_MIN = -30;
export const JUMP_H = 440; // ジャンプの高さ
export const JUMP_MS = 1_150; // ジャンプの長さ（上がって降りるまで）。岩をこえられるタイミングの幅が 0.45秒以上になる長さ
export const KEY_SPEED = 1_050; // キーボードで動く速さ
export const KEY_CROUCH = 215; // キーボードでしゃがんだときに下がる量

// ---- 当たり判定（見た目より小さめ＝ゆるめ） ----
export const HIT_BALL = 0.8; // 毛玉の半径 × これ
export const HIT_HAND = 24; // カメラの手（手首〜指先のぶれぶんだけ小さめ）
export const HIT_LEG = 24;
export const HIT_OBSTACLE = 0.8; // 敵の半径 × これ
export const HIT_ROCK = 0.6; // 岩はさらに小さめ（ジャンプのタイミングに よゆう）
export const GRAB_HAND = 78; // コインを取る：手のまわり
export const GRAB_BALL = 1.0; // コインを取る：毛玉の半径 × これ（キーボードのときは体でも取れる）
export const NEAR_MISS = 120; // これより近くを通って当たらなかったら「ギリギリ！」

// ---- 敵 ----
export const FIRE_R = 52;
export const FIRE_WARN_MS = 1_200; // 1000→1200（初心者は反応が間に合わず 中盤で当たっていた）
export const FIRE_VY = [440, 560]; // はじめ → おわり（650→600→560：あらしの前に 初心者が よけきれなかった）
export const PLANE_R = 60;
export const PLANE_Y = [490, 520]; // 立っていると必ず頭に当たり、しゃがむと よけられる高さ（470 だと立ったままでも当たらないことがあった）
export const PLANE_WARN_MS = 1_250;
export const PLANE_V = [500, 780];
export const ROCK_R = 96;
export const ROCK_WARN_MS = 1_400;
export const ROCK_V = [620, 820]; // 遅い岩は体の下にいる時間が長く、ジャンプでこえられなかった（440px/s ではどのタイミングでも当たった）
export const LOW_HIGH_GAP_MS = 1_500; // しゃがむ敵とジャンプする敵の間をこれだけあける

// 難しさ（プレイ開始からの秒数で）
export const INTRO_END_S = 15; // それまでは 1つずつ ていねいに教える（れんしゅう：当たっても ハートは へらない）
// 2026-11-26 調整：ボットで測ると、どの腕前でも 32〜48秒でハートが0になっていた（目安は 60〜120秒）
export const EARLY_END_S = 35; // ここまでは とくに やさしく（間隔ながめ・予告ながめ・ねらいうち少なめ）
export const EARLY_GAP_MUL = 1.35;
export const EARLY_WARN_MUL = 1.3;
export const EARLY_MIN_LIVES = 3; // はじめの35秒では ハートは これより へらない（1 だと 35秒までに 3つ へって すぐ終わっていた。初心者は 20〜30秒に 2回ほど当たる）
export const SPAWN_GAP = [2_300, 1_600]; // ふつうの時間：出る間隔（はじめ → あらしの前）
export const HIT_BREATHER_MS = 2_000; // 当たったあと、次の敵が出るまで これだけ よけいに待つ（つづけて当たらない）
export const LAST_HEART_GAP_MUL = 1.4; // のこりハート1つのとき（あらし以外）出る間隔を これだけ のばす
export const STORM_GAP = 1_050; // 950→1050：山場は残しつつ、じょうずな人が半分くらい 最後まで いきのこれる
export const COIN_GAP = [2_300, 3_200];
export const STORM_COIN_GAP = [1_200, 1_700];
export const COIN_LIFE_MS = 3_600;
export const COIN_R = 58;
export const GOLD_R = 72;
export const GOLD_RATIO = 0.14;
export const MAX_COINS = 2;

// ---- 点数 ----
export const SCORE_COIN = 10;
export const SCORE_GOLD = 50;
export const SCORE_STORM_COIN = 20; // あらしの中の コイン
export const SCORE_DODGE = 2;
export const SCORE_NEAR = 5;
export const SCORE_HEART_LEFT = 50; // さいごまで いきのこったとき、のこりハート × これ
export const SCORE_SURVIVE = 100;

// ---- 見た目 ----
export const PREVIEW_W = 336; // カメラの小さなプレビュー
export const PREVIEW_H = 189;

// ---- 結果の称号 ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'よけよけ みならい', color: '#9FE8FF' },
  { min: 200, title: 'よけよけ じょうず', color: '#7CFF6B' },
  { min: 450, title: 'インフレ ハンター', color: '#FFB648' },
  { min: 750, title: 'でんせつの ビッティ', color: '#FF6FD0' },
];
