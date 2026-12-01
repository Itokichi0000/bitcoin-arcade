// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる（単体テストでも使う）。
// 人の体の長さ（肩幅＝1）：上うで 0.85、前うで 0.8、胴 1.5、もも 1.15、すね 1.15（ゲームの絵の寸法とは わざと変えてある）
import type { CameraFrame, CameraLandmark } from '@bg/types';
import { dirOf, type BodyState } from './poses';

export interface SynthOpts {
  cx?: number; // 肩の中心 x
  sw?: number; // 肩幅（子ども・遠く＝小さい）
  shoulderY?: number; // 立っているときの肩の高さ
  jitter?: number; // 検出のブレ（0〜1 の座標）
  seed?: number;
  hideLegs?: boolean; // 腰から下が映っていない
  wobble?: number; // うでの角度に ゆらぎ（度）
}

export function synthFrame(b: BodyState | null, o: SynthOpts = {}): CameraFrame {
  if (!b) return { fps: 30 };
  const sw = o.sw ?? 0.15;
  const cx = o.cx ?? 0.5;
  const crouchDrop = 1.2 * b.crouch * sw;
  const sy = (o.shoulderY ?? 0.3) + crouchDrop;
  let seed = (o.seed ?? 1) >>> 0;
  const rnd = (amp: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * amp;
  };
  const j = o.jitter ?? 0;
  const wob = o.wobble ?? 0;
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: sy, visibility: 0.1 }));
  const set = (i: number, x: number, y: number, v = 0.95) => (lm[i] = { x: x + rnd(j), y: y + rnd(j), visibility: v });
  const ls = { x: cx - sw / 2, y: sy };
  const rs = { x: cx + sw / 2, y: sy };
  const go = (p: { x: number; y: number }, ang: number, side: 'l' | 'r', len: number) => {
    const d = dirOf(ang + rnd(wob), side);
    return { x: p.x + d.x * len * sw, y: p.y + d.y * len * sw };
  };
  const le = go(ls, b.arms.lu, 'l', 0.85);
  const lw = go(le, b.arms.lf, 'l', 0.8);
  const re = go(rs, b.arms.ru, 'r', 0.85);
  const rw = go(re, b.arms.rf, 'r', 0.8);
  set(0, cx, sy - sw * 0.85);
  set(11, ls.x, ls.y);
  set(12, rs.x, rs.y);
  set(13, le.x, le.y);
  set(15, lw.x, lw.y);
  set(19, lw.x, lw.y + 0.15 * sw);
  set(14, re.x, re.y);
  set(16, rw.x, rw.y);
  set(20, rw.x, rw.y + 0.15 * sw);
  const v = o.hideLegs ? 0.1 : 0.95;
  const footY = (o.shoulderY ?? 0.3) + sw * (1.5 + 2.3);
  const hipY = sy + sw * 1.5;
  const leg = (side: 'l' | 'r', up: boolean) => {
    const hx = cx + (side === 'l' ? -0.33 : 0.33) * sw;
    if (b.crouch > 0.3 && !up) {
      // しゃがみ：前から見ると ももが短く見える（ひざが腰に近づく）
      const ky = hipY + sw * (1.15 * (1 - b.crouch) + 0.45 * b.crouch);
      return { h: { x: hx, y: hipY }, k: { x: hx + (side === 'l' ? -0.4 : 0.4) * sw * b.crouch, y: ky }, a: { x: hx, y: footY } };
    }
    if (up) {
      const ky = hipY + sw * 0.35;
      return { h: { x: hx, y: hipY }, k: { x: hx + (side === 'l' ? -0.1 : 0.1) * sw, y: ky }, a: { x: hx, y: ky + sw * 1.1 } };
    }
    const k = { x: hx, y: hipY + 1.15 * sw };
    return { h: { x: hx, y: hipY }, k, a: { x: hx, y: footY } };
  };
  const L = leg('l', b.legs.l === 'up');
  const R = leg('r', b.legs.r === 'up');
  set(23, L.h.x, L.h.y, v);
  set(24, R.h.x, R.h.y, v);
  set(25, L.k.x, L.k.y, v);
  set(26, R.k.x, R.k.y, v);
  set(27, L.a.x, L.a.y, v);
  set(28, R.a.x, R.a.y, v);
  return { fps: 30, person: { landmarks: lm, hipY, jump: false } };
}
