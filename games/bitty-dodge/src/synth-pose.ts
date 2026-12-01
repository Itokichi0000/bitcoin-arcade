// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる。
import type { CameraFrame, CameraLandmark } from '@bg/types';

export interface SynthPose {
  cx?: number; // 肩の中心の x（0〜1）
  sw?: number; // 肩幅（0〜1）。子ども・遠い人は小さい
  shoulderY?: number; // 立っているときの肩の高さ
  crouch?: number; // しゃがんで肩が下がる量（肩幅の何倍）
  rise?: number; // ジャンプで肩が上がる量（肩幅の何倍）
  l?: [number, number]; // 画面の左がわの手（人差し指）。肩の中心から 肩幅を 1 とした位置
  r?: [number, number];
  jitter?: number;
  seed?: number;
}

export function synthFrame(p: SynthPose | null): CameraFrame {
  if (!p) return { fps: 30 };
  const cx = p.cx ?? 0.5;
  const sw = p.sw ?? 0.16;
  const sy = (p.shoulderY ?? 0.42) + ((p.crouch ?? 0) - (p.rise ?? 0)) * sw;
  let seed = p.seed ?? 1;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * (p.jitter ?? 0);
  };
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: sy, visibility: 0.2 }));
  const set = (i: number, x: number, y: number) => (lm[i] = { x: x + rnd(), y: y + rnd(), visibility: 0.95 });
  const l = p.l ?? [-0.75, 1.7];
  const r = p.r ?? [0.75, 1.7];
  set(0, cx, sy - sw * 0.9); // 鼻
  set(11, cx - sw / 2, sy); // 肩（11 = 本人の左 = 鏡で画面の左）
  set(12, cx + sw / 2, sy);
  set(13, cx + (l[0] - 0.5) * 0.5 * sw - sw * 0.25, sy + l[1] * 0.5 * sw); // ひじ
  set(14, cx + (r[0] + 0.5) * 0.5 * sw + sw * 0.25, sy + r[1] * 0.5 * sw);
  set(15, cx + l[0] * sw * 0.92, sy + l[1] * sw * 0.92); // 手首
  set(16, cx + r[0] * sw * 0.92, sy + r[1] * sw * 0.92);
  set(19, cx + l[0] * sw, sy + l[1] * sw); // 人差し指
  set(20, cx + r[0] * sw, sy + r[1] * sw);
  const hip = sy + sw * 2.4 - (p.crouch ?? 0) * sw * 0.6;
  set(23, cx - sw * 0.35, hip); // 腰
  set(24, cx + sw * 0.35, hip);
  set(25, cx - sw * 0.38, hip + sw * 1.4); // ひざ
  set(26, cx + sw * 0.38, hip + sw * 1.4);
  set(27, cx - sw * 0.4, hip + sw * 2.7); // 足首
  set(28, cx + sw * 0.4, hip + sw * 2.7);
  return { fps: 30, person: { landmarks: lm, hipY: hip, jump: false } };
}
