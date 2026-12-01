// ルールと数値（three も DOM も使わない）。難しさの調整はここだけで済むようにしてある。
//
// 流れ：あそびかた → 3・2・1・GO → 【ステージ1 おおどおり】地点A → B → C →【ステージ2 ひろば】地点D（円盤＋群れ＋歩行メカ）
//      →【ボス】母船（下の弱点が順に開く）→ げきつい演出 → 結果 → ランキング → exit
// 地点では止まって戦い、片づける（または時間切れ）と次へ進む（レール型）。

export type WeaponId = 'mg' | 'shotgun' | 'rocket' | 'laser';
export type EnemyKind = 'bug' | 'elite' | 'ufo' | 'walker';

export const EYE_Y = 2.7; // 装甲車の上に立っている高さ
export const MAX_SHIELD = 100;
export const CONTINUE_SEC = 10;
export const HIT_INVULN = 0.6; // 被弾のあとの無敵（連続で削られない）

// 地点ごとの出現（spawns：開始からの秒・どこから・何体）
export interface Wave {
  at: number; // 地点についてからの秒
  kind: EnemyKind;
  count: number;
  from: 'far' | 'alleyL' | 'alleyR' | 'roofL' | 'roofR' | 'sky' | 'plaza';
  spread?: number; // 何秒かけて出すか
}

export interface Stop {
  id: string;
  stage: 0 | 1 | 2; // 0=おおどおり 1=ひろば 2=ボス
  z: number; // 止まる位置（-z が前）
  x?: number; // 横の位置（広場では記念塔をよけて左に寄る）
  yaw: number; // 向き（0＝まっすぐ前）
  moveSec: number; // 前の地点からの移動時間
  maxSec: number; // これを過ぎたら残りは逃げて、次へ進む
  grace: number; // 最初のこの秒数は、虫に噛まれても少ししか減らない
  waves: Wave[];
  radio?: string; // 着いたときのビッティくんの無線
}

export const STOPS: Stop[] = [
  {
    id: 'A',
    stage: 0,
    z: -34,
    yaw: 0,
    moveSec: 3.2,
    maxSec: 13,
    grace: 13,
    radio: 'むしが くるよ！ ねらって やっつけて！',
    waves: [
      { at: 0.4, kind: 'bug', count: 5, from: 'far', spread: 1.6 },
      { at: 3.5, kind: 'bug', count: 6, from: 'far', spread: 2 },
      { at: 7.0, kind: 'bug', count: 8, from: 'far', spread: 2.4 },
    ],
  },
  {
    id: 'B',
    stage: 0,
    z: -100,
    yaw: 0.0,
    moveSec: 3.4,
    maxSec: 15,
    grace: 2,
    radio: 'よこの みちからも くるよ！',
    waves: [
      { at: 0.2, kind: 'bug', count: 10, from: 'far', spread: 2 },
      { at: 2.0, kind: 'bug', count: 8, from: 'alleyL', spread: 1.5 },
      { at: 3.5, kind: 'elite', count: 1, from: 'far' },
      { at: 5.0, kind: 'bug', count: 8, from: 'alleyR', spread: 1.5 },
      { at: 7.5, kind: 'bug', count: 12, from: 'far', spread: 2.5 },
      { at: 9.0, kind: 'elite', count: 1, from: 'far' },
    ],
  },
  {
    id: 'C',
    stage: 0,
    z: -168,
    yaw: 0,
    moveSec: 3.4,
    maxSec: 13.5,
    grace: 0,
    radio: 'おおぜい くる！ ボムも つかって！',
    waves: [
      { at: 0.2, kind: 'bug', count: 16, from: 'far', spread: 2 },
      { at: 1.0, kind: 'ufo', count: 1, from: 'sky' },
      { at: 2.5, kind: 'bug', count: 8, from: 'roofL', spread: 1.2 },
      { at: 3.5, kind: 'bug', count: 8, from: 'roofR', spread: 1.2 },
      { at: 5.5, kind: 'elite', count: 2, from: 'far', spread: 1 },
      { at: 6.0, kind: 'bug', count: 24, from: 'far', spread: 3 },
      { at: 9.0, kind: 'bug', count: 10, from: 'alleyL', spread: 1.5 },
      { at: 9.5, kind: 'bug', count: 10, from: 'alleyR', spread: 1.5 },
    ],
  },
  {
    id: 'D',
    stage: 1,
    z: -236,
    x: -9,
    yaw: 0,
    moveSec: 4.2,
    maxSec: 21,
    grace: 0,
    radio: 'ひろばに でたよ！ そらの えんばんにも ちゅうい！',
    waves: [
      { at: 0.2, kind: 'ufo', count: 2, from: 'sky', spread: 1 },
      { at: 0.5, kind: 'bug', count: 12, from: 'plaza', spread: 2 },
      { at: 3.5, kind: 'ufo', count: 2, from: 'sky', spread: 1.5 },
      { at: 4.5, kind: 'walker', count: 1, from: 'plaza' },
      { at: 6.0, kind: 'bug', count: 14, from: 'plaza', spread: 3 },
      { at: 9.0, kind: 'elite', count: 2, from: 'plaza', spread: 2 },
      { at: 11.0, kind: 'bug', count: 16, from: 'plaza', spread: 3 },
      { at: 13.0, kind: 'ufo', count: 1, from: 'sky' },
    ],
  },
  {
    id: 'BOSS',
    stage: 2,
    z: -244,
    x: -15,
    yaw: -0.155, // 母船（0, 85, -340）のほうを向く
    moveSec: 2.0,
    maxSec: 60,
    grace: 0,
    radio: 'ぼせんの したの ひかる ところを ねらって！',
    waves: [],
  },
];

export const STAGE_NAMES = ['おおどおり', 'ひろば', 'ぼせん'];

// 敵
export const ENEMY = {
  bug: { hp: 2, speed: [7.5, 10.5], bite: 6, score: 100, radius: 1.1 },
  elite: { hp: 14, speed: [5.2, 6.4], bite: 14, score: 500, radius: 2.1 },
  ufo: { hp: 12, score: 400, radius: 3.0, fireEvery: [2.6, 4.0], shot: 7 },
  walker: { hp: 150, score: 3000, radius: 6.0, fireEvery: [2.4, 3.2], shot: 9 },
  acid: { score: 20, dmg: 6, radius: 0.9, speed: 16 },
} as const;

export const BUG_BITE_GRACE = 1; // 最初のなれる時間の噛みつきダメージ
export const BUG_SPIT_CHANCE = 0.16; // 中くらいの距離で酸をはく虫の割合（地点B以降）

// ボス（母船）
export const BOSS = {
  weakCount: 5,
  weakHp: 14, // 弱点1つの体力
  moveAfter: 15, // これだけ当てると、弱点が閉じて別の場所が開く
  coreHp: 40,
  // 手だすけ：ボス戦の 10秒・20秒・30秒で、遅い人だけ残りの体力を下げる（最低でも元の 45%）
  assistAt: [10, 20, 30],
  targetSec: 30,
  limitSec: 50, // ボス戦の時間切れ（母船の大ビームでゲームオーバー）
  minFrac: 0.45,
  acidEvery: [1.6, 2.6], // 酸の雨（撃ち落とせる）
  dropEvery: 7, // 虫のカプセルを落とす間隔
  score: { weak: 1500, core: 8000, hit: 10 },
};

// 武器
export const WEAPON: Record<WeaponId, { rate: number; dmg: number; label: string; color: string; sec: number }> = {
  mg: { rate: 11, dmg: 1, label: 'マシンガン', color: '#ffb24a', sec: 0 },
  shotgun: { rate: 2.6, dmg: 1.4, label: 'ショットガン', color: '#ff7a3d', sec: 10 },
  rocket: { rate: 1.7, dmg: 9, label: 'ロケット', color: '#ff4a3d', sec: 10 },
  laser: { rate: 30, dmg: 1, label: 'レーザー', color: '#7dfcff', sec: 9 }, // rate＝1秒あたりのダメージ
};
export const SHOTGUN_PELLETS = 9;
export const SHOTGUN_RADIUS_PX = 150; // 1920×1080 基準。この円の中の敵に散らばって当たる
export const ROCKET_RADIUS = 7.5; // m
export const PICKUP_DWELL = 0.35; // 照準を重ねつづけると拾える秒数（撃っても拾える）
export const PICKUP_LIFE = 9;
export const PICKUP_EVERY_KILLS = 26; // 普通の虫をこれだけ倒すと1つ落ちる（エリート・円盤・メカは必ず）

// ボム
export const BOMB = { start: 1, max: 3, gaugePerBomb: 2400, bossDmg: 18 };

// スコア
export const COMBO_WINDOW = 2.0;
export const MULTI_WINDOW = 0.35; // この間に続けて倒した数で「マルチキル」
export function comboMult(combo: number): number {
  return 1 + Math.min(30, Math.max(0, combo - 1)) * 0.1; // 1.0〜4.0
}
export function multiBonus(n: number): number {
  return n >= 3 ? 50 * n * n : 0; // 3体 450、5体 1250、10体 5000
}
export function clearBonus(shield: number, bossSec: number, continues: number): { shield: number; time: number } {
  return {
    shield: Math.round(Math.max(0, shield) * 60),
    time: continues > 0 ? 0 : Math.max(0, Math.round((45 - bossSec) * 150)),
  };
}

export function rankTitle(score: number): string {
  if (score >= 130000) return 'でんせつの ストライカー';
  if (score >= 100000) return 'ちきゅうの エース';
  if (score >= 60000) return 'たのもしい たいいん';
  return 'みならい たいいん';
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
