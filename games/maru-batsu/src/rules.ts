// クイズのルール（純粋な関数。Phaser も DOM も使わない）
// - 出題：レベルの順番（config.LEVEL_PLAN）どおりに、毎回ランダムに選ぶ。同じ group は1回だけ。○×が かたよらないように
// - 点数：正解 100 ＋ れんぞく正解ボーナス ＋ ズバリ（早くから同じ答えにいた）ボーナス。さいごの1もんは 2ばい
import * as C from './config';
import { QUESTIONS, type Question } from './questions';

export type Choice = 'o' | 'x' | null; // null = まんなか（どっちでもない）

/** 決まった種から同じ並びを出す乱数（テストで同じ結果になるように） */
export function rng(seed: number) {
  // 近い種でも ちがう並びになるように、種を まぜてから少し空回しする
  let s = (Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0) || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

function shuffle<T>(a: T[], r: () => number): T[] {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

/** 同じ答えが いくつ続いているか（最大） */
export function longestRun(qs: Question[]): number {
  let best = 0;
  let run = 0;
  qs.forEach((q, i) => {
    run = i > 0 && qs[i - 1].answer === q.answer ? run + 1 : 1;
    best = Math.max(best, run);
  });
  return best;
}

/** 1プレイぶんの もんだいを選ぶ */
export function pickQuestions(r: () => number, plan = C.LEVEL_PLAN, pool = QUESTIONS): Question[] {
  let best: Question[] = [];
  let bestBad = Infinity;
  for (let tries = 0; tries < 60; tries++) {
    const used = new Set<string>();
    const groups = new Set<string>();
    const byLevel = new Map<number, Question[]>();
    for (const lv of [1, 2, 3]) byLevel.set(lv, shuffle(pool.filter((q) => q.level === lv), r));
    const out: Question[] = [];
    for (const lv of plan) {
      const list = byLevel.get(lv) ?? [];
      // まず同じレベル、なければ となりのレベルから
      const cand = [...list, ...(byLevel.get(lv === 1 ? 2 : lv - 1) ?? []), ...(byLevel.get(lv === 3 ? 2 : lv + 1) ?? [])];
      const q = cand.find((c) => !used.has(c.id) && !(c.group && groups.has(c.group)));
      if (!q) break;
      used.add(q.id);
      if (q.group) groups.add(q.group);
      out.push(q);
    }
    const nO = out.filter((q) => q.answer).length;
    const nX = out.length - nO;
    // かたより：3つより長く同じ答えが続く・○か×が少なすぎる
    const bad = Math.max(0, longestRun(out) - 3) * 2 + Math.max(0, 3 - nO) + Math.max(0, 3 - nX) + (out.length < plan.length ? 100 : 0);
    if (bad < bestBad) {
      best = out;
      bestBad = bad;
    }
    if (bad === 0) break;
  }
  return best;
}

export interface Judge {
  correct: boolean;
  combo: number; // この問題のあとの れんぞく正解数
  base: number;
  comboBonus: number;
  sureBonus: number;
  mult: number;
  points: number;
}

/** その もんだいの かんがえる時間（ミリ秒）。長い もんだい・こども向け・さいごの もんだいは 長め */
export function thinkMs(q: Pick<Question, 'text' | 'level'>, final: boolean): number {
  const chars = q.text.replace(/\s/g, '').length;
  let t = Math.min(C.THINK_MAX_MS, Math.max(C.THINK_MIN_MS, C.THINK_BASE_MS + chars * C.THINK_PER_CHAR_MS));
  if (q.level === 1) t += C.THINK_EASY_BONUS_MS;
  if (final) t += C.THINK_FINAL_BONUS_MS;
  return Math.round(t / 100) * 100;
}

/** なるほど！を見せる時間（ミリ秒） */
export function explainMs(q: Pick<Question, 'note'>): number {
  const chars = q.note.replace(/\s/g, '').length;
  return Math.min(C.EXPLAIN_MAX_MS, Math.max(C.EXPLAIN_MIN_MS, C.EXPLAIN_BASE_MS + chars * C.EXPLAIN_PER_CHAR_MS));
}

/**
 * 1もんぶんの判定と点数。sureSec = しめきりの前から ずっと その答えに いた秒数、thinkSec = その もんだいの かんがえる時間
 */
export function judge(q: Question, choice: Choice, comboBefore: number, sureSec: number, final: boolean, thinkSec = C.THINK_MS / 1000): Judge {
  const correct = choice !== null && (choice === 'o') === q.answer;
  const combo = correct ? comboBefore + 1 : 0;
  const mult = final ? C.FINAL_MULT : 1;
  if (!correct) return { correct, combo, base: 0, comboBonus: 0, sureBonus: 0, mult, points: 0 };
  const base = C.SCORE_CORRECT;
  const comboBonus = Math.min(C.SCORE_COMBO_MAX, (combo - 1) * C.SCORE_COMBO_STEP);
  const sureBonus = Math.min(C.SCORE_SURE_MAX, Math.floor((C.SCORE_SURE_MAX * Math.max(0, sureSec)) / Math.max(0.5, thinkSec)));
  return { correct, combo, base, comboBonus, sureBonus, mult, points: (base + comboBonus + sureBonus) * mult };
}

export function rankOf(correct: number) {
  return [...C.RANKS].reverse().find((r) => correct >= r.min) ?? C.RANKS[0];
}
