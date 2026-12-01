// カメラの身振り → 操作 の判定（純粋な関数。Phaser も DOM も使わない）
//
// 身振り（見た瞬間にわかって、子どもでもできて、疲れにくいもの）
// - からだごと よこに うごく → 自機が同じほうへ（肩の中心の位置。絶対位置＋スムージング）
// - てを あたまの うえに あげる → いなずまビーム（プレイ中）／えらぶ（あそびかた・おみせ・コンティニュー）
//
// 誤動作しにくくするために
// - すべて肩幅で正規化（カメラからの距離・体の大きさに左右されない）
// - 位置：小さなデッドゾーン（ぶるぶるしない）＋指数スムージング
// - 手あげ：上げる線と下げる線を分ける（ヒステリシス）＋少しの時間あげ続けたら「あがった」
// - えらぶ：HOLD 秒あげ続けたら1回だけ。一度下げるまで次は出ない
// - 人が映らなくなっても LOST 秒は前の状態を保つ（一瞬の見失いで止まらない）
import type { CameraFrame, CameraLandmark } from '@bg/types';

// MediaPipe Pose のランドマーク番号
const NOSE = 0;
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_WRIST = 15;
const R_WRIST = 16;

export const G = {
  RANGE: 1.7, // 肩の中心が まんなかから「肩幅×これ」動いたら画面のはし
  DEAD: 0.006, // 位置のデッドゾーン（0〜1）
  TAU: 0.045, // スムージングの時定数（秒）。カメラ側の One Euro（b5e5118）と重なるので軽めに（0.07→0.045）
  UP_IN: 0.15, // 手首が「鼻 − 肩幅×これ」より上で あがった
  UP_OUT: 0.2, // 手首が「鼻 ＋ 肩幅×これ」より下で さがった
  UP_MIN: 0.12, // この秒数あげ続けたら「あがっている」
  HOLD: 0.75, // えらぶ：この秒数あげ続けたら決定
  LOST: 0.6, // 見失っても この秒数は前の状態を保つ
  VIS: 0.5, // これより見えていない点は使わない
};

// 手の番号：0 = 画面の左がわ（鏡なので本人の左手）、1 = 画面の右がわ
export type Side = 0 | 1;

export interface GestureState {
  present: boolean; // 人がいて、肩が見えている
  lostT: number; // 見失ってからの秒数
  seenT: number; // 続けて見えている秒数
  sw: number; // 肩幅（なめらかにしたもの。0〜1）
  rawX: number; // 体の位置（デッドゾーンだけかけたもの）0〜1
  x: number; // 体の位置（スムージング後）0〜1。0 = 画面の左はし
  headY: number; // 手をあげる基準（鼻の高さ）
  up: [boolean, boolean]; // 手が上にある（ヒステリシスのみ）
  upT: [number, number]; // あげ続けている秒数
  raised: [boolean, boolean]; // UP_MIN 以上あげている
  hold: [number, number]; // えらぶ ゲージ 0〜1
  locked: [boolean, boolean]; // 決定したあと、下げるまで次を出さない
  fired: [boolean, boolean]; // このステップで決定した
  wrist: [{ x: number; y: number; ok: boolean }, { x: number; y: number; ok: boolean }];
}

export function initGesture(): GestureState {
  return {
    present: false,
    lostT: 99,
    seenT: 0,
    sw: 0.16,
    rawX: 0.5,
    x: 0.5,
    headY: 0.3,
    up: [false, false],
    upT: [0, 0],
    raised: [false, false],
    hold: [0, 0],
    locked: [false, false],
    fired: [false, false],
    wrist: [
      { x: 0.3, y: 0.7, ok: false },
      { x: 0.7, y: 0.7, ok: false },
    ],
  };
}

const vis = (p: CameraLandmark | undefined): p is CameraLandmark => !!p && p.visibility > G.VIS;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

// カメラの1フレームぶん進める。dt = 前のフレームからの秒数。
// 戻り値は新しい状態（引数の状態は書きかえない）
export function stepGesture(prev: GestureState, frame: Pick<CameraFrame, 'person'>, dt: number): GestureState {
  const s: GestureState = {
    ...prev,
    up: [...prev.up],
    upT: [...prev.upT],
    raised: [...prev.raised],
    hold: [...prev.hold],
    locked: [...prev.locked],
    fired: [false, false],
    wrist: [{ ...prev.wrist[0] }, { ...prev.wrist[1] }],
  };
  const lm = frame.person?.landmarks;
  const ls = lm?.[L_SHOULDER];
  const rs = lm?.[R_SHOULDER];
  const seen = !!lm && vis(ls) && vis(rs);

  if (!seen) s.lostT += dt;
  if (seen && lm && ls && rs) {
    s.lostT = 0;
    s.seenT += dt;
    // 肩幅（横向きで細くなったときは前の値を使う）
    const sw = Math.hypot(ls.x - rs.x, ls.y - rs.y);
    if (sw > 0.04) s.sw = prev.seenT > 0 ? prev.sw + (sw - prev.sw) * clamp(dt / 0.5, 0, 1) : sw;
    // からだの位置 → 0〜1
    const cx = (ls.x + rs.x) / 2;
    const target = clamp(0.5 + (cx - 0.5) / (s.sw * G.RANGE) / 2, 0, 1);
    if (Math.abs(target - prev.rawX) > G.DEAD || prev.seenT === 0) s.rawX = target;
    s.x = prev.seenT === 0 ? s.rawX : prev.x + (s.rawX - prev.x) * (1 - Math.exp(-dt / G.TAU));
    // 手をあげる基準：鼻（見えなければ 肩の線 − 肩幅）
    const nose = lm[NOSE];
    s.headY = vis(nose) ? nose.y : (ls.y + rs.y) / 2 - s.sw * 0.9;
    ([L_WRIST, R_WRIST] as const).forEach((idx, k) => {
      const w = lm[idx];
      const ok = vis(w);
      s.wrist[k] = ok ? { x: w.x, y: w.y, ok } : { ...s.wrist[k], ok: false };
      if (!ok) s.up[k] = false;
      else if (!prev.up[k] && w.y < s.headY - s.sw * G.UP_IN) s.up[k] = true;
      else if (prev.up[k] && w.y > s.headY + s.sw * G.UP_OUT) s.up[k] = false;
    });
  }
  s.present = seen || (prev.present && s.lostT <= G.LOST);
  if (!s.present) {
    s.up = [false, false];
    s.seenT = 0;
  }

  for (const k of [0, 1] as const) {
    if (s.up[k]) s.upT[k] += dt;
    else {
      s.upT[k] = 0;
      s.locked[k] = false; // 下げたら また えらべる
    }
    s.raised[k] = s.upT[k] >= G.UP_MIN;
    if (s.locked[k]) s.hold[k] = 0;
    else {
      s.hold[k] = clamp(s.upT[k] / G.HOLD, 0, 1);
      if (s.hold[k] >= 1) {
        s.fired[k] = true;
        s.locked[k] = true;
        s.hold[k] = 0;
      }
    }
  }
  return s;
}

// どちらかの手で決定した
export const anyFired = (s: GestureState) => s.fired[0] || s.fired[1];
// どちらかの手が あがっている
export const anyRaised = (s: GestureState) => s.raised[0] || s.raised[1];
// えらぶゲージ（大きいほう）
export const maxHold = (s: GestureState) => Math.max(s.hold[0], s.hold[1]);
// えらんだあと、一度下げるまで止める（支払いから戻ったときなど）
export function lockGesture(s: GestureState): GestureState {
  return { ...s, locked: [s.up[0], s.up[1]], hold: [0, 0], fired: [false, false] };
}
