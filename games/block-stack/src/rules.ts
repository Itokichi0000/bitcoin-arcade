// つみあげかたの計算（純粋な関数。three も DOM も使わない）
import * as C from './config';

export interface Placed {
  x: number; // 中心
  w: number; // はば
}

export type DropResult =
  | { kind: 'perfect'; placed: Placed; grow: number }
  | { kind: 'cut'; placed: Placed; chip: Placed; side: -1 | 1 }
  | { kind: 'miss'; chip: Placed };

/**
 * 動いているブロック（中心 x・はば w）を、下のブロック（top）の上に落としたときの結果。
 * combo = このドロップより前の連続パーフェクト数
 */
export function drop(top: Placed, x: number, w: number, combo: number, level = 99): DropResult {
  const dx = x - top.x;
  const tol = perfectTol(w, level);
  if (Math.abs(dx) <= tol) {
    // ピッタリ：下にそろえる。連続2回目から はばが少し戻る
    const grow = combo >= 1 ? Math.min(C.PERFECT_GROW_MAX, C.PERFECT_GROW * Math.min(combo, 3)) : 0;
    const nw = Math.min(C.BLOCK_W, Math.min(w, top.w) + grow);
    return { kind: 'perfect', placed: { x: top.x, w: nw }, grow: nw - Math.min(w, top.w) };
  }
  const left = Math.max(x - w / 2, top.x - top.w / 2);
  const right = Math.min(x + w / 2, top.x + top.w / 2);
  const ow = right - left;
  if (ow < C.MIN_W) return { kind: 'miss', chip: { x, w } };
  const side: -1 | 1 = dx > 0 ? 1 : -1;
  const placed = { x: (left + right) / 2, w: ow };
  const cw = w - ow;
  const chip = side > 0 ? { x: right + cw / 2, w: cw } : { x: left - cw / 2, w: cw };
  return { kind: 'cut', placed, chip, side };
}

/**
 * ピッタリの ゆるさ。はじめの数段（EASY_LEVELS）は おおきく、だんだん ふつう（PERFECT_TOL）に もどる。
 * level = いまの高さ（このブロックを置く前の段数）
 */
export function perfectTol(w: number, level: number): number {
  const easy = Math.max(0, 1 - level / C.EASY_LEVELS) * C.EASY_TOL;
  return Math.max(C.PERFECT_TOL, w * C.PERFECT_TOL_REL, easy);
}

/** level 段目（0〜）のスライドの速さ */
export function slideSpeed(level: number, spurt: boolean): number {
  const v = Math.min(C.SPEED_MAX, C.SPEED_START + C.SPEED_PER_LEVEL * level);
  return spurt ? Math.min(C.SPEED_MAX * C.SPURT_MUL, v * C.SPURT_MUL) : v;
}

/** 行ったり来たり：経過距離 s から位置（-R〜R） */
export function pingPong(s: number, range = C.SLIDE_RANGE): number {
  const p = ((s % (4 * range)) + 4 * range) % (4 * range);
  return p < 2 * range ? -range + p : 3 * range - p;
}

export function stageOf(level: number): number {
  let i = 0;
  C.STAGES.forEach((s, k) => {
    if (level >= s.from) i = k;
  });
  return i;
}

export function rankOf(height: number) {
  let r = C.RANKS[0];
  for (const x of C.RANKS) if (height >= x.min) r = x;
  return r;
}
