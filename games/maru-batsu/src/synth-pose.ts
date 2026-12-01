// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる（単体テストでも使う）。
import type { CameraFrame, CameraLandmark } from '@bg/types';

export interface SynthPose {
  cx?: number; // からだの中心の x（0〜1）
  sw?: number; // 肩幅（0〜1）。子ども・遠く＝小さい
  shoulderY?: number;
  side?: number; // 横を向いている度合い（0〜1。1 で肩幅が 0.3 倍に見える）
  jitter?: number; // 検出のブレ（0〜1 の座標で）
  seed?: number;
  hideLegs?: boolean; // 腰から下が映っていない（カメラに近い）
}

export function synthFrame(p: SynthPose | null): CameraFrame {
  if (!p) return { fps: 30 };
  const sw = p.sw ?? 0.16;
  const swSeen = sw * (1 - 0.7 * (p.side ?? 0));
  const cx = p.cx ?? 0.5;
  const y0 = p.shoulderY ?? 0.32;
  let seed = (p.seed ?? 1) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * (p.jitter ?? 0);
  };
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: y0, visibility: 0.1 }));
  const set = (i: number, x: number, y: number, v = 0.95) => (lm[i] = { x: x + rnd(), y: y + rnd(), visibility: v });
  set(0, cx, y0 - sw * 0.85);
  set(11, cx - swSeen / 2, y0);
  set(12, cx + swSeen / 2, y0);
  set(13, cx - sw * 0.62, y0 + sw * 0.85);
  set(14, cx + sw * 0.62, y0 + sw * 0.85);
  set(15, cx - sw * 0.6, y0 + sw * 1.65);
  set(16, cx + sw * 0.6, y0 + sw * 1.65);
  const legV = p.hideLegs ? 0.1 : 0.95;
  set(23, cx - swSeen * 0.33, y0 + sw * 2.4, legV);
  set(24, cx + swSeen * 0.33, y0 + sw * 2.4, legV);
  set(25, cx - sw * 0.36, y0 + sw * 3.7, legV);
  set(26, cx + sw * 0.36, y0 + sw * 3.7, legV);
  set(27, cx - sw * 0.38, y0 + sw * 5, legV);
  set(28, cx + sw * 0.38, y0 + sw * 5, legV);
  return { fps: 30, person: { landmarks: lm, hipY: y0 + sw * 2.4, jump: false } };
}

/** ゾーンのまんなかに立つときの cx（肩幅 sw のとき） */
export function cxFor(zone: 'o' | 'x' | 'mid', sw = 0.16) {
  return 0.5 + (zone === 'o' ? -1.3 : zone === 'x' ? 1.3 : 0) * sw;
}
