// カメラの体（MediaPipe Pose）→ 操作 の判定。純粋な関数（Phaser も DOM も使わない）。
//
// 身振り（見た瞬間にわかって、子どもでもできるもの）
// - からだごと よこに うごく → bittyくんが同じほうへ（肩の中心。肩幅で正規化）
// - しゃがむ → bittyくんも しゃがむ（肩が「立っているときの高さ」から下がった量）
// - ジャンプ → bittyくんが大きくジャンプ（肩がすばやく上がった）
// - 手 → bittyくんの手（肩からの向きと長さ。肩幅で正規化）
//
// 誤動作しにくくするために
// - すべて肩幅で正規化（カメラからの距離・子ども／大人の大きさに左右されない）
// - 立っているときの肩の高さ（基準）は、立っている間だけゆっくり追いかける（しゃがんでいる間は動かさない）
// - 位置にデッドゾーン＋スムージング、しゃがみにヒステリシス、ジャンプにクールダウン
// - 一瞬見失っても LOST 秒は前の状態を保つ
import type { CameraFrame, CameraLandmark } from '@bg/types';

const L_SHOULDER = 11; // 鏡像済みなので 画面の左がわ
const R_SHOULDER = 12;
const L_WRIST = 15;
const R_WRIST = 16;
const L_INDEX = 19;
const R_INDEX = 20;

export const G = {
  VIS: 0.5, // これより見えていない点は使わない
  LOST: 0.7, // 見失っても この秒数は前の状態を保つ
  RANGE: 1.6, // 肩の中心が まんなかから「肩幅×これ」動いたら画面のはし
  DEAD: 0.004, // 位置のデッドゾーン（0〜1）
  TAU_X: 0.06, // 位置のスムージング（秒）
  TAU_Y: 0.05, // 上下のスムージング（秒）
  TAU_HAND: 0.045, // 手のスムージング（秒）
  BASE_TAU: 1.4, // 立っているときの肩の高さ（基準）を追いかける速さ（秒）
  BASE_BAND: 0.22, // 基準から この範囲（肩幅の何倍）なら「ふつうに立っている」
  BASE_UP_S: 1.0, // 基準より上に この秒数いたら基準を上へとり直す（前に出てきた等）
  CROUCH_IN: 0.42, // 肩が 肩幅×これ 下がったら しゃがみ
  CROUCH_OUT: 0.26, // 肩幅×これ まで戻ったら 立った
  JUMP_RISE: 0.17, // 肩が 基準より 肩幅×これ 上がって（0.26 だと大人の 8cm の ぴょん が出なかった。新しいカメラはぶれが小さいので下げられる）
  JUMP_VEL: 1.3, // しかも 肩幅/秒 でこれより速く上がっていたら ジャンプ
  JUMP_COOL: 0.7, // ジャンプのあと この秒数は次を出さない
};

export interface Hand {
  dx: number; // 肩の中心からの位置（肩幅を 1 とする。右・下が＋）
  dy: number;
  ok: boolean; // 見えている
}

export interface BodyState {
  present: boolean; // 人がいて肩が見えている（一瞬の見失いは含む）
  lostT: number;
  seenT: number;
  sw: number; // 肩幅（0〜1、なめらか）
  rawX: number;
  x: number; // からだの位置 0〜1（0 = 画面の左はし）
  shY: number; // 肩の高さ（なま）
  baseY: number; // 立っているときの肩の高さ（基準）
  upT: number; // 基準より上にいる秒数
  dyRaw: number; // 基準からの下がり（肩幅の何倍。下が＋）
  dy: number; // なめらか
  vel: number; // 肩の上下の速さ（肩幅/秒、下が＋。なめらか）
  crouch: boolean;
  jumpCool: number;
  jumped: boolean; // このステップでジャンプした
  lean: number; // 肩の傾き（ラジアン）
  hands: [Hand, Hand]; // 0 = 画面の左がわの手
}

export function initBody(): BodyState {
  return {
    present: false,
    lostT: 99,
    seenT: 0,
    sw: 0.16,
    rawX: 0.5,
    x: 0.5,
    shY: 0.45,
    baseY: 0.45,
    upT: 0,
    dyRaw: 0,
    dy: 0,
    vel: 0,
    crouch: false,
    jumpCool: 0,
    jumped: false,
    lean: 0,
    hands: [
      { dx: -0.8, dy: 1.6, ok: false },
      { dx: 0.8, dy: 1.6, ok: false },
    ],
  };
}

const vis = (p: CameraLandmark | undefined): p is CameraLandmark => !!p && p.visibility > G.VIS;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);

/** カメラの1フレームぶん進める。dt = 前のフレームからの秒数。引数の状態は書きかえない */
export function stepBody(prev: BodyState, frame: Pick<CameraFrame, 'person'>, dt: number): BodyState {
  const s: BodyState = { ...prev, jumped: false, hands: [{ ...prev.hands[0] }, { ...prev.hands[1] }] };
  s.jumpCool = Math.max(0, prev.jumpCool - dt);
  const lm = frame.person?.landmarks;
  const ls = lm?.[L_SHOULDER];
  const rs = lm?.[R_SHOULDER];
  const seen = !!lm && vis(ls) && vis(rs);

  if (!seen || !lm || !ls || !rs) {
    s.lostT += dt;
    s.present = prev.present && s.lostT <= G.LOST;
    if (!s.present) {
      s.seenT = 0;
      s.crouch = false;
      s.hands[0].ok = false;
      s.hands[1].ok = false;
    }
    return s;
  }

  const first = prev.seenT === 0 || !prev.present;
  s.lostT = 0;
  s.seenT = prev.seenT + dt;
  s.present = true;

  // 肩幅（横を向いて細くなったときは前の値のまま）
  const swNow = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  if (swNow > 0.03) s.sw = first ? swNow : prev.sw + (swNow - prev.sw) * ease(dt, 0.5);
  const sw = s.sw;

  // からだの位置 → 0〜1
  const cx = (ls.x + rs.x) / 2;
  const target = clamp(0.5 + (cx - 0.5) / (sw * G.RANGE) / 2, 0, 1);
  if (first || Math.abs(target - prev.rawX) > G.DEAD) s.rawX = target;
  s.x = first ? s.rawX : prev.x + (s.rawX - prev.x) * ease(dt, G.TAU_X);

  // 上下（しゃがむ・ジャンプ）
  const shY = (ls.y + rs.y) / 2;
  s.shY = shY;
  if (first) {
    s.baseY = shY;
    s.upT = 0;
    s.vel = 0;
  } else {
    const v = (shY - prev.shY) / sw / Math.max(dt, 1e-3);
    s.vel = prev.vel + (v - prev.vel) * ease(dt, 0.05);
  }
  s.dyRaw = (shY - s.baseY) / sw;
  // ジャンプ：肩がすばやく、基準より上へ
  const personJump = !!frame.person?.jump;
  if (!first && !prev.crouch && s.jumpCool <= 0 && ((s.dyRaw < -G.JUMP_RISE && s.vel < -G.JUMP_VEL) || personJump)) {
    s.jumped = true;
    s.jumpCool = G.JUMP_COOL;
  }
  // 基準の追いかけ：ふつうに立っている間だけ。上にいつづけたら（前に出てきた等）上へとり直す
  if (Math.abs(s.dyRaw) < G.BASE_BAND && s.jumpCool <= 0) {
    s.baseY = s.baseY + (shY - s.baseY) * ease(dt, G.BASE_TAU);
    s.upT = 0;
  } else if (s.dyRaw < -G.BASE_BAND) {
    s.upT = prev.upT + dt;
    if (s.upT > G.BASE_UP_S) s.baseY = s.baseY + (shY - s.baseY) * ease(dt, 0.4);
  } else s.upT = 0;
  s.dyRaw = (shY - s.baseY) / sw;
  s.dy = first ? s.dyRaw : prev.dy + (s.dyRaw - prev.dy) * ease(dt, G.TAU_Y);
  if (!prev.crouch && s.dy > G.CROUCH_IN) s.crouch = true;
  else if (prev.crouch && s.dy < G.CROUCH_OUT) s.crouch = false;

  s.lean = Math.atan2(rs.y - ls.y, rs.x - ls.x);

  // 手：人差し指（見えなければ手首）。肩の中心から、肩幅を 1 として
  const pairs: [number, number][] = [
    [L_INDEX, L_WRIST],
    [R_INDEX, R_WRIST],
  ];
  pairs.forEach(([ix, wx], k) => {
    const p = vis(lm[ix]) ? lm[ix] : vis(lm[wx]) ? lm[wx] : null;
    const h = s.hands[k];
    if (!p) {
      h.ok = false;
      return;
    }
    const dx = (p.x - cx) / sw;
    const dy = (p.y - shY) / sw;
    if (!prev.hands[k].ok || first) {
      h.dx = dx;
      h.dy = dy;
    } else {
      const e = ease(dt, G.TAU_HAND);
      h.dx = prev.hands[k].dx + (dx - prev.hands[k].dx) * e;
      h.dy = prev.hands[k].dy + (dy - prev.hands[k].dy) * e;
    }
    h.ok = true;
  });
  return s;
}

/** ゲームに渡す形（キーボードと同じ形）にする。ピクセル */
export interface Drive {
  x: number; // 体の真ん中（画面のピクセル）
  drop: number; // しゃがみで下がる量（ピクセル、下が＋）
  lean: number;
  hands: [{ x: number; y: number } | null, { x: number; y: number } | null]; // 肩の中心からの手の位置（ピクセル）
}

export interface DriveOpts {
  xMin: number;
  xMax: number;
  swPx: number;
  vGain: number;
  armGain: number;
  dropMin: number;
  dropMax: number;
  armMax: number;
}

export function bodyToDrive(b: BodyState, o: DriveOpts): Drive {
  const hand = (h: Hand) => {
    if (!h.ok) return null;
    let x = h.dx * o.swPx * o.armGain;
    let y = h.dy * o.swPx * o.armGain;
    const l = Math.hypot(x, y);
    if (l > o.armMax) {
      x *= o.armMax / l;
      y *= o.armMax / l;
    }
    return { x, y };
  };
  return {
    x: o.xMin + (o.xMax - o.xMin) * b.x,
    drop: clamp(b.dy * o.swPx * o.vGain, o.dropMin, o.dropMax),
    lean: clamp(b.lean, -0.5, 0.5),
    hands: [hand(b.hands[0]), hand(b.hands[1])],
  };
}
