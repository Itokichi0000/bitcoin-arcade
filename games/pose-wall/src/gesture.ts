// カメラの身振り → いまの体の形（うでの角度・足・しゃがみ）。純粋な関数（Phaser も DOM も使わない）
//
// - 点の位置を少しなめらかにしてから、肩→ひじ・ひじ→手首の向きを「角度」にする（長さは見ないので、
//   子ども・大人・カメラからの距離に関係なく同じ）
// - 左右は「画面の左にある肩」を左とする（鏡像かどうかに左右されない）
// - かたあし：ひざが腰に近い（肩幅で正規化）か、足首が もう片方より高い
// - しゃがみ：肩の高さが「立っているときの肩の高さ」より 肩幅×DROP 以上さがった、または両ひざが上がって見える
//   立っているときの高さは、高い位置にはすぐ合わせ、低い位置には ゆっくり合わせる（立つ位置が変わっても大丈夫）
// - 人が映らなくなっても LOST 秒は「いる」ことにする
import type { CameraFrame, CameraLandmark } from '@bg/types';
import { NEUTRAL, angleOf, type BodyState } from './poses';

export const G = {
  VIS: 0.5,
  POS_TAU: 0.03, // 点のなめらかさ（秒）。カメラ側（One Euro Filter）で ぶれを取るようになったので 0.06→0.03（体の動きが 遅れて見えないように）
  SCALE_TAU: 0.5,
  BASE_DOWN_TAU: 5, // 立ち位置の基準が下がる（ゆっくり）
  CROUCH_FULL: 0.9, // 肩が 肩幅×これ さがれば しゃがみ 1
  CROUCH_START: 0.3,
  KNEE_UP: 0.8, // ひざ−腰 の たての きょりが 肩幅×これ より小さいと「上がっている」
  KNEE_DOWN: 1.0, // これより大きいと「下りている」（ヒステリシス）
  ANKLE_UP: 0.55, // 足首が もう片方より 肩幅×これ 高いと「上がっている」
  LOST: 0.5,
};

type P = { x: number; y: number };
const IDX = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] as const;

export interface BodyTrack {
  present: boolean;
  lostT: number;
  seenT: number;
  scale: number; // 肩幅（なめらか）
  pos: Record<number, P | null>;
  baseY: number | null; // 立っているときの肩の高さ
  body: BodyState;
  legsKnown: boolean;
  legUp: { l: boolean; r: boolean };
}

export function initTrack(): BodyTrack {
  return {
    present: false,
    lostT: 99,
    seenT: 0,
    scale: 0.15,
    pos: {},
    baseY: null,
    body: structuredCloneBody(NEUTRAL),
    legsKnown: false,
    legUp: { l: false, r: false },
  };
}

function structuredCloneBody(b: BodyState): BodyState {
  return { arms: { ...b.arms }, legs: { ...b.legs }, crouch: b.crouch };
}

const ok = (p: CameraLandmark | undefined): p is CameraLandmark => !!p && p.visibility > G.VIS && Number.isFinite(p.x) && Number.isFinite(p.y);
const ema = (prev: number, v: number, dt: number, tau: number) => prev + (v - prev) * (1 - Math.exp(-dt / tau));

/** カメラの1フレームぶん進める（state を書きかえる） */
export function stepTrack(s: BodyTrack, f: CameraFrame | null, dt: number): BodyTrack {
  dt = Math.min(Math.max(dt, 0.001), 0.2);
  const lm = f?.person?.landmarks;
  if (!lm || !ok(lm[11]) || !ok(lm[12])) {
    s.lostT += dt;
    s.seenT = 0;
    s.pos = {};
    if (s.lostT > G.LOST) {
      s.present = false;
      s.baseY = null;
    }
    return s;
  }
  s.present = true;
  s.lostT = 0;
  s.seenT += dt;

  // なめらかに
  const a = 1 - Math.exp(-dt / G.POS_TAU);
  for (const i of IDX) {
    const p = lm[i];
    if (!ok(p)) {
      s.pos[i] = null;
      continue;
    }
    const q = s.pos[i];
    s.pos[i] = q ? { x: q.x + (p.x - q.x) * a, y: q.y + (p.y - q.y) * a } : { x: p.x, y: p.y };
  }
  const P = (i: number) => s.pos[i] ?? null;

  // 画面の左にある肩を「左」に
  const flip = P(11)!.x > P(12)!.x;
  const L = flip ? { s: 12, e: 14, w: 16, h: 24, k: 26, a: 28 } : { s: 11, e: 13, w: 15, h: 23, k: 25, a: 27 };
  const R = flip ? { s: 11, e: 13, w: 15, h: 23, k: 25, a: 27 } : { s: 12, e: 14, w: 16, h: 24, k: 26, a: 28 };

  const ls = P(L.s)!;
  const rs = P(R.s)!;
  let size = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  const lh = P(L.h);
  const rh = P(R.h);
  if (lh && rh) {
    const torso = Math.hypot((ls.x + rs.x - lh.x - rh.x) / 2, (ls.y + rs.y - lh.y - rh.y) / 2);
    size = Math.max(size, torso * 0.55);
  }
  size = Math.max(size, 0.03);
  s.scale = s.seenT <= dt * 1.01 ? size : ema(s.scale, size, dt, G.SCALE_TAU);
  const sw = s.scale;

  // うで（見えないところは 前の角度のまま）
  const arm = (sh: P, ei: number, wi: number, side: 'l' | 'r', ku: 'lu' | 'ru', kf: 'lf' | 'rf') => {
    const e = P(ei);
    const w = P(wi);
    if (e) s.body.arms[ku] = angleOf(e.x - sh.x, e.y - sh.y, side);
    if (e && w) s.body.arms[kf] = angleOf(w.x - e.x, w.y - e.y, side);
  };
  arm(ls, L.e, L.w, 'l', 'lu', 'lf');
  arm(rs, R.e, R.w, 'r', 'ru', 'rf');

  // 足
  const lk = P(L.k);
  const rk = P(R.k);
  const la = P(L.a);
  const ra = P(R.a);
  s.legsKnown = !!(lh && rh && lk && rk);
  if (s.legsKnown) {
    const up = (h: P, k: P, a: P | null, other: P | null, was: boolean) => {
      const dy = (k.y - h.y) / sw;
      const ankle = a && other ? (other.y - a.y) / sw : 0;
      if (dy < G.KNEE_UP || ankle > G.ANKLE_UP) return true;
      if (dy > G.KNEE_DOWN && ankle < G.ANKLE_UP * 0.6) return false;
      return was;
    };
    s.legUp.l = up(lh!, lk!, la, ra, s.legUp.l);
    s.legUp.r = up(rh!, rk!, ra, la, s.legUp.r);
  } else {
    s.legUp.l = s.legUp.r = false;
  }

  // しゃがみ
  const sy = (ls.y + rs.y) / 2;
  if (s.baseY === null || sy < s.baseY) s.baseY = sy;
  else s.baseY = ema(s.baseY, sy, dt, G.BASE_DOWN_TAU);
  const drop = (sy - s.baseY) / sw;
  let crouch = Math.min(1, Math.max(0, (drop - G.CROUCH_START) / (G.CROUCH_FULL - G.CROUCH_START)));
  if (s.legUp.l && s.legUp.r) crouch = Math.max(crouch, 1); // 両ひざが上がって見える＝しゃがんでいる
  s.body.crouch = crouch;
  const both = s.legUp.l && s.legUp.r;
  s.body.legs = { l: s.legUp.l && !both ? 'up' : 'down', r: s.legUp.r && !both ? 'up' : 'down' };
  return s;
}
