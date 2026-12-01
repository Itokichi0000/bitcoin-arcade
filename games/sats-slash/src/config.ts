// satsスラッシュの調整値（docs/games/sats-slash.md「調整値」）。会場で触るのはこのファイルだけでよい。
// 座標はゲーム画面（1920×1080）のピクセル、時間はミリ秒、速さは ピクセル/秒。

// ---- 時間・ライフ ----
export const PLAY_MS = 60_000; // 1プレイの長さ
export const FEVER_LAST_MS = 10_000; // 終盤のフィーバータイム
export const LIVES = 3;
export const HOWTO_MS = 3_000; // 操作説明
export const RESUME_COUNTDOWN_MS = 3_000; // 一時停止から戻るときのカウントダウン
export const CONTINUE_WAIT_MS = 10_000; // 「つづける？」を待つ時間
export const END_SHOW_MS = 4_200; // 「おしまい！」と結果を見せる時間（点数が数え上がる演出つき）
export const TUTORIAL_MS = 3_200; // 始まってすぐ、真ん中に浮かぶ練習コインを待つ最長時間

// ---- コインの出かた ----
export const SPAWN_INTERVAL_FEVER_MS = 380; // フィーバー中の間隔
export const SPAWN_MAX_FEVER = 4;
export const BOMB_RATIO_FEVER = 0.06; // フィーバー中の爆弾の割合
export const GOLD_RATIO = 0.05; // 金色の₿コインの割合
export const GRAVITY = 1_350; // 重力（ピクセル/秒²）
export const APEX_MIN_Y = 230; // 一番高く上がる位置（画面の上からのピクセル。小さいほど高い）
export const APEX_MAX_Y = 560;
export const SPIN_MAX = 1.6; // 傾きが回る速さ（ラジアン/秒）
export const FLIP_MIN = 3; // コインがくるくる回る（表・裏）速さ（ラジアン/秒）
export const FLIP_MAX = 8;
export const MAX_ITEMS = 14; // 画面に同時に出る数の上限

// 難しさの段階（p＝経過の割合 0〜1 がこの値未満の間）。ラスト FEVER_LAST_MS はフィーバー（下の FEVER_*）
// interval：出る間隔、min/max：1回の数、bomb：爆弾の割合、volley：扇形に一斉に飛ぶ確率、side：横から飛ぶ確率
// 2026-11-26 ボットで測って調整（scratchpad の ss-bots）：最初の8秒は爆弾なし（練習の続き）、
// 後半の爆弾を 22%→18% に（たくさん振る上手い人ほどハートがなくなり、ラストラッシュの前に終わっていた）
export const PHASES = [
  { until: 0.13, interval: 1_150, min: 1, max: 2, bomb: 0, volley: 0, side: 0 },
  { until: 0.25, interval: 1_100, min: 1, max: 2, bomb: 0.08, volley: 0.08, side: 0 },
  { until: 0.5, interval: 1_000, min: 1, max: 3, bomb: 0.14, volley: 0.14, side: 0.05 },
  { until: 1, interval: 820, min: 2, max: 3, bomb: 0.18, volley: 0.18, side: 0.16 },
];
export const FEVER_VOLLEY = 0.3; // フィーバー中に扇形で飛ぶ確率

// ---- 大きさ ----
export const COIN_R = 72; // ふつうのコインの半径
export const GOLD_R = 88; // ₿コインの半径
export const BOMB_R = 74; // 爆弾の半径
export const HIT_MARGIN = 14; // コインの当たり判定を見た目より少し広げる（取れたはずのコインを逃さない）
// 爆弾の当たり判定は見た目より小さく（かすっただけでドカンにならない。プレイヤーに有利に）
export const BOMB_HIT_SCALE = 0.72;
// 爆弾に当たったあと、この時間は次の爆弾に当たらない（1回の振りで2つ当たって ハートが2つ減る、をなくす）
export const BOMB_GRACE_MS = 1_200;

// ---- 切る判定 ----
// 手（カメラ）：人差し指の先がこの速さ以上で動いたときだけ切れる。手を止めているだけ・ゆっくり動かすだけでは切れない
// 2026-11-26 カメラのならし（One Euro）が入ったので測り直した（scratchpad の slash-speed-sim）：
//   速さは「直近 HAND_SPEED_WINDOW フレームの移動」で測る → とまった手のぶれ p95 ≒ 280、ゆっくり（0.3画面/秒）p95 ≒ 1000、
//   子どものゆるい振り（0.25画面/0.45秒）のピーク p10 ≒ 2000。その間の 1200 にした（前は 1300＋1フレーム測り）
export const CUT_SPEED_HAND = 1_200;
// 速さを何フレームぶんの移動で測るか（1フレームだけだと検出のぶれで「速い」と出る）
export const HAND_SPEED_WINDOW = 2;
// マウス・タッチ：ドラッグがこの速さ以上のときだけ切れる
export const CUT_SPEED_MOUSE = 900;
// キーボード・ゲームパッド：やじるしで刃（光のカーソル）を動かす。動いている間だけ切れる（止まると切れない）
export const KEY_BLADE_SPEED = 1_700; // 刃の速さ（ピクセル/秒）
export const KEY_BLADE_ACCEL_MS = 45; // この時間で最高速の 2/3 まで（キーを押した瞬間に動き出す手ごたえ）
export const CUT_SPEED_KEYS = 900;
// 指の位置が1フレームでこれ以上とんだら、検出のまちがいとみなして切らない
export const HAND_MAX_JUMP = 650;
// この時間、指が見つからなければ軌跡を切る
export const HAND_LOST_MS = 260;
// 指の位置のなめらかさ（0〜1。1でそのまま、小さいほどなめらかだが遅れる）
// カメラ側で One Euro Filter がかかるようになったので、ゲーム側では重ねない（重ねると手より光の線が遅れる）
export const HAND_SMOOTH = 1;

// ---- 点数 ----
export const SCORE_COIN = 1;
export const SCORE_GOLD = 10;
export const COMBO_WINDOW_MS = 420; // この時間内に続けて切るとコンボ
export const COMBO_MIN = 3; // まとめて何枚からコンボボーナスか
export const COMBO_BONUS_PER_COIN = 1; // コンボボーナス：枚数 × これ

// ---- 手ごたえ ----
export const HITSTOP_COIN_MS = 45; // 切った瞬間に止まる時間
export const HITSTOP_GOLD_MS = 90;
export const HITSTOP_BOMB_MS = 260;

// ---- 見た目 ----
export const TRAIL_MS = 260; // 光の線が残る時間
export const CAMERA_BG_OPACITY = 0.75; // 背景のカメラ映像の濃さ
export const CITY_ALPHA_CAMERA = 0.4; // カメラが映っているときの街の背景の濃さ（自分の姿が見えるように薄く）
export const CAMERA_BG_BRIGHTNESS = 0.7; // 背景のカメラ映像の明るさ
export const NO_HAND_HINT_MS = 2_500; // 手が見えない時間がこれを超えたら「てを ふってね」を出す

// ---- 観客課金（docs/games/sats-slash.md 支払いの場面 ②） ----
export const SPECTATOR_FEVER_MS = 5_000; // 「フィーバーを起こす」の長さ

// ---- 結果の称号（この点数以上で、その名前） ----
export const RANKS: { min: number; title: string; color: string }[] = [
  { min: 0, title: 'みならい スラッシャー', color: '#9FE8FF' },
  { min: 25, title: 'いちにんまえ スラッシャー', color: '#7CFF6B' },
  { min: 50, title: 'sats の たつじん', color: '#FFB648' },
  { min: 80, title: 'でんせつの サトシぎり', color: '#FF6FD0' },
];
