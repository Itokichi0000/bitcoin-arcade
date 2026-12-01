// かべの ならびと 点数（純粋な関数）
//
// 1プレイ 約75秒：
//   ① 0〜20秒  ゆっくり・かんたん（ばんざい・T・かたて）
//   ② 20〜48秒 スピードアップ（しゃがむ・ムキムキ・ななめ・かたあし…）
//   ③ 48秒〜   クライマックス：2れんぞくの かべ、左右はんたい、さいごに 金の ボスかべ
import * as C from './config';
import { POSE, POSES, type PoseDef } from './poses';

export interface WallPlan {
  pose: string;
  spawnMs: number; // プレイ開始から
  approachMs: number; // 出てから とどくまで
  boss?: boolean;
  banner?: { title: string; sub: string };
  tag?: 'double' | 'mirror';
}

// 2れんぞく・はんたいの 2まいめが とどくまでの 間（1まいめの あと）。
// 1350ms だと はじめての人は ポーズを変えきれず ほぼ全員 失敗していた（pose-level-sim：こどもボット 42%）→ 少し のばす
const DOUBLE_GAP = 1550;
const MIRROR_GAP = 1650;

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function planWalls(r: () => number, keyboardOnly: boolean): WallPlan[] {
  const allowed = (p: PoseDef) => !keyboardOnly || !!p.key;
  const pool = (maxLevel: number, minLevel = 0) => POSES.filter((p) => allowed(p) && p.level <= maxLevel && p.level >= minLevel);
  const plans: WallPlan[] = [];
  let last = '';
  const pick = (list: PoseDef[]) => {
    const c = list.filter((p) => p.id !== last && POSE[p.id].mirror !== last);
    const src = c.length ? c : list;
    const p = src[Math.floor(r() * src.length)];
    last = p.id;
    return p;
  };
  let t = 1200;
  // ① かんたん：決まった順（さいしょは ばんざい。いちばん わかりやすい）
  const intro = ['banzai', 'tee', r() < 0.5 ? 'handL' : 'handR', 'crouch'].filter((id) => allowed(POSE[id]));
  for (const id of intro) {
    plans.push({ pose: id, spawnMs: t, approachMs: 4300 });
    last = id;
    t += 4900;
  }
  // ② スピードアップ
  const midPool = pool(2, keyboardOnly ? 0 : 1);
  let first = true;
  while (t < 46_000) {
    const k = (t - 20_000) / 26_000;
    const approach = Math.round(3500 - 700 * Math.max(0, k));
    plans.push({
      pose: pick(midPool).id,
      spawnMs: t,
      approachMs: approach,
      banner: first ? { title: 'スピード アップ！', sub: 'いろんな ポーズが くるよ' } : undefined,
    });
    first = false;
    t += approach + 500;
  }
  // ③ クライマックス：2れんぞく・はんたい
  const hard = pool(2);
  let n = 0;
  first = true;
  while (t < 64_000) {
    const kind = n % 3;
    if (kind === 0 || kind === 2) {
      // 2れんぞく（1まいめ のすぐ後ろに 2まいめ）
      const a = pick(hard);
      const b = pick(hard);
      plans.push({ pose: a.id, spawnMs: t, approachMs: 2700, tag: 'double', banner: first ? { title: 'クライマックス！', sub: '2れんぞくの かべが くるよ！' } : undefined });
      plans.push({ pose: b.id, spawnMs: t + DOUBLE_GAP, approachMs: 2700, tag: 'double' });
      t += DOUBLE_GAP + 2700 + 600;
    } else {
      // はんたい：かたほうの ポーズ → すぐに 左右はんたい
      const m = hard.filter((p) => p.mirror && allowed(POSE[p.mirror]));
      const a = m.length ? m[Math.floor(r() * m.length)] : pick(hard);
      const b = a.mirror ? POSE[a.mirror] : a;
      last = b.id;
      plans.push({ pose: a.id, spawnMs: t, approachMs: 2600, tag: 'mirror' });
      plans.push({ pose: b.id, spawnMs: t + MIRROR_GAP, approachMs: 2600, tag: 'mirror' });
      t += MIRROR_GAP + 2600 + 600;
    }
    first = false;
    n++;
  }
  // さいごの 金のかべ
  const bossPose = keyboardOnly ? 'banzai' : pick(pool(2, 1)).id;
  plans.push({ pose: bossPose, spawnMs: t + 400, approachMs: 3600, boss: true, banner: { title: 'さいごの かべ！', sub: 'きんの かべは 3ばい！' } });
  return plans;
}

/** 1まいの かべの点数 */
export function wallScore(perfect: boolean, combo: number, boss: boolean, acc = 0): number {
  const base = perfect ? C.SCORE_PERFECT : C.SCORE_OK;
  const bonus = C.SCORE_COMBO * Math.min(combo, C.COMBO_CAP);
  return (base + bonus + accBonus(acc)) * (boss ? C.BOSS_MULT : 1);
}

/**
 * ぴったり度ボーナス（0〜SCORE_ACC）。acc は matchPose の score（OK のとき 0.375〜1）。
 * 全部パーフェクトの上手い人どうしでも 点が少しずつ ちがうように（ランキングが同点だらけにならない）
 */
export function accBonus(acc: number): number {
  const k = Math.min(1, Math.max(0, (acc - 0.375) / 0.625));
  return Math.round(C.SCORE_ACC * k);
}

/** プレイの長さ（さいごの かべが とどくまで） */
export function planLength(plans: WallPlan[]): number {
  return Math.max(...plans.map((p) => p.spawnMs + p.approachMs));
}
