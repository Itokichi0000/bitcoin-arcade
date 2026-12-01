// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる（本番では読み込まない）。
import type { CameraFrame, CameraLandmark } from '@bg/types';
import { DEFAULT_REACH, type ReachCfg } from './gesture';

export interface SynthPose {
  cx?: number; // 肩の中心の x（0〜1）
  sy?: number; // 肩の高さ（0〜1）
  sw?: number; // 肩幅（カメラの幅の単位。大人で近いと 0.2、子どもで遠いと 0.08 など）
  aspect?: number; // カメラの 横/縦
  // 手の位置：リーチの箱の中の u, v（0〜1）。null は手を下ろしている（見えない）
  left?: { u: number; v: number } | null;
  right?: { u: number; v: number } | null;
  jitter?: number; // ゆらぎ（カメラ座標）
  seed?: number;
}

export function synthFrame(p: SynthPose | null, reach: ReachCfg = DEFAULT_REACH): CameraFrame {
  if (!p) return { fps: 30 };
  const cx = p.cx ?? 0.5;
  const sy = p.sy ?? 0.42;
  const sw = p.sw ?? 0.16;
  const aspect = p.aspect ?? 16 / 9;
  let seed = p.seed ?? 1;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * (p.jitter ?? 0);
  };
  const swy = sw * aspect; // 肩幅を縦の単位で
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: sy, visibility: 0.1 }));
  const set = (i: number, x: number, y: number, v = 0.95) => (lm[i] = { x: x + rnd(), y: y + rnd(), visibility: v });
  set(0, cx, sy - swy * 0.75); // 鼻
  set(11, cx - sw / 2, sy); // 肩（11 = 鏡で画面の左）
  set(12, cx + sw / 2, sy);
  set(23, cx - sw * 0.35, sy + swy * 1.6); // 腰
  set(24, cx + sw * 0.35, sy + swy * 1.6);
  const hand = (side: 0 | 1, h: { u: number; v: number } | null | undefined) => {
    const sx = side === 0 ? cx - sw / 2 : cx + sw / 2;
    let x: number;
    let y: number;
    if (!h) {
      // 下ろしている（腰の横）
      x = sx + (side === 0 ? -0.2 : 0.2) * sw;
      y = sy + swy * 1.7;
    } else {
      x = cx + (h.u * 2 - 1) * reach.rx * sw;
      y = sy + (-reach.up + h.v * (reach.up + reach.down)) * swy;
    }
    // ひじは肩と手のあいだ
    set(side === 0 ? 13 : 14, (sx + x) / 2 + (side === 0 ? -0.2 : 0.2) * sw, (sy + y) / 2 + swy * 0.2);
    // 手首は人差し指より少し手前。手首・指の重みづけで handPoint が (x, y) になるようにする
    const wx = x;
    const wy = y + swy * 0.08;
    const ix = x;
    const iy = y - (swy * 0.08 * 0.4) / 0.6;
    set(side === 0 ? 15 : 16, wx, wy);
    set(side === 0 ? 19 : 20, ix, iy);
  };
  hand(0, p.left);
  hand(1, p.right);
  return { fps: 30, person: { landmarks: lm, hipY: sy + swy * 1.6, jump: false } };
}
