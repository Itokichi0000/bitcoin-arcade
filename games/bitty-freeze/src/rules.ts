// ゲームのきまり（純粋な関数。Phaser も DOM も使わない）
// - おにの数えかた（テンポ・フェイント）を決める
// - ゆれメーター・歩く速さ・点数の計算
import * as C from './config';

export type Rng = () => number;

export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// おにの かけごえ（インフレおにらしく。ひらがな・カタカナ1文字ずつ数える）
export const PHRASES: string[][] = [
  ['び', 'っ', 'と', 'こ', 'い', 'ん', 'が', 'ほ', 'し', 'い'],
  ['ね', 'だ', 'ん', 'が', 'あ', 'が', 'っ', 'た'],
  ['お', 'さ', 'い', 'ふ', 'か', 'ら', 'っ', 'ぽ'],
  ['イ', 'ン', 'フ', 'レ', 'が', 'き', 'た', 'ぞ'],
];

export type Pattern = 'steady' | 'slow' | 'fast' | 'stopgo' | 'slowfast' | 'peek';

export interface CountPlan {
  phrase: string[];
  pattern: Pattern;
  times: number[]; // それぞれの文字を言う時刻（ms、数えはじめから）
  peek: { at: number; ms: number } | null; // ちらっと ふりむくフェイント（見られても大丈夫）
  hold: { at: number; ms: number } | null; // 途中で止まるフェイント
  endMs: number; // ふりかえりはじめる時刻
  watchMs: number; // ふりかえってから見ている時間
}

const between = (r: Rng, a: number, b: number) => a + (b - a) * r();

function pick<T>(r: Rng, items: [T, number][]): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[items.length - 1][0];
}

/**
 * 1回ぶんの数えかたを決める。
 * level：上手くなるほど（タッチの回数・ラストスパート）フェイントが増えてテンポが速くなる
 * index：何回目の数え（0回目は必ずふつうのテンポで、ルールを覚えてもらう）
 */
export function planCount(r: Rng, level: number, index: number, phraseIndex: number): CountPlan {
  const phrase = PHRASES[phraseIndex % PHRASES.length];
  const n = phrase.length;
  let pattern: Pattern;
  if (index === 0) pattern = 'steady';
  else if (level <= 0) pattern = pick<Pattern>(r, [['steady', 3], ['slow', 2], ['slowfast', 1]]);
  else if (level === 1)
    pattern = pick<Pattern>(r, [['steady', 2], ['slow', 1], ['fast', 1.5], ['slowfast', 1.5], ['peek', 1.5], ['stopgo', 1]]);
  else pattern = pick<Pattern>(r, [['steady', 1], ['slow', 0.6], ['fast', 2], ['slowfast', 2], ['peek', 2], ['stopgo', 2]]);

  const base = Math.max(200, between(r, 300, 390) - level * 22);
  const gaps: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    let g = base;
    if (pattern === 'slow') g = between(r, 470, 560);
    else if (pattern === 'fast') g = between(r, 150, 190);
    else if (pattern === 'slowfast') g = i < Math.floor(n / 2) ? between(r, 480, 560) : between(r, 130, 160);
    gaps.push(g);
  }
  // 最後の1文字の前は少しためる（「…た！」）。ただし速いテンポはためない
  if (pattern !== 'fast' && pattern !== 'slowfast') gaps[n - 2] += 90;

  let hold: CountPlan['hold'] = null;
  let peek: CountPlan['peek'] = null;
  if (pattern === 'stopgo' || pattern === 'peek') {
    const k = 2 + Math.floor(r() * (n - 4)); // k 文字目のあとで止まる
    const ms = pattern === 'peek' ? between(r, 900, 1200) : between(r, 700, 1150);
    hold = { at: 0, ms };
    let t = 0;
    for (let i = 0; i < k; i++) t += gaps[i];
    hold.at = t + 120;
    gaps[k] += ms;
    if (pattern === 'peek') peek = { at: hold.at, ms: ms - 120 };
    // 止まったあとは一気に
    for (let i = k + 1; i < n - 1; i++) gaps[i] = Math.min(gaps[i], between(r, 140, 180));
  }
  const times = [0];
  for (const g of gaps) times.push(times[times.length - 1] + g);
  const endMs = times[n - 1] + 140;
  const watchMs = Math.min(C.WATCH_CAP_MS, between(r, C.WATCH_MIN_MS, C.WATCH_MAX_MS) + level * C.WATCH_GROW_MS);
  return { phrase, pattern, times, peek, hold, endMs, watchMs };
}

/** ゆれメーター（0〜1、1で見つかる）を dt 秒ぶん進める。motion は肩幅/秒 */
export function stepShake(meter: number, motion: number, dt: number, gainMul = 1): number {
  if (motion > C.SHAKE_DEAD) return meter + (motion - C.SHAKE_DEAD) * C.SHAKE_GAIN * gainMul * dt;
  return Math.max(0, meter - C.SHAKE_DECAY * dt);
}

/** 体の動き（walk、肩幅/秒）→ 0〜1 の歩くパワー */
export function walkPower(walk: number): number {
  if (walk < C.WALK_LOW) return 0;
  return Math.min(1, (walk - C.WALK_LOW) / (C.WALK_FULL - C.WALK_LOW));
}

/** 歩くパワー（0〜1）→ 速さ（距離/秒） */
export function speedOf(power: number): number {
  if (power <= 0.02) return 0;
  return C.SPEED_MIN + (C.SPEED_MAX - C.SPEED_MIN) * power;
}

export function finalScore(base: number, dist: number): { distBonus: number; total: number } {
  const distBonus = Math.round((Math.max(0, Math.min(C.GOAL, dist)) / C.GOAL) * C.SCORE_DIST_MAX);
  return { distBonus, total: base + distBonus };
}
