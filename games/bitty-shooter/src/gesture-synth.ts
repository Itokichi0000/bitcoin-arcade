// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる。
import type { CameraFrame, CameraLandmark } from '@bg/types';

export interface SynthPose {
  cx?: number; // 肩の中心の x（0〜1）
  sw?: number; // 肩幅（0〜1）
  shoulderY?: number;
  leftUp?: boolean; // 画面の左がわの手を あたまの上に
  rightUp?: boolean;
  jitter?: number; // ゆらぎ（0〜）
  seed?: number;
}

export function synthFrame(p: SynthPose | null): CameraFrame {
  if (!p) return { fps: 30 };
  const cx = p.cx ?? 0.5;
  const sw = p.sw ?? 0.16;
  const sy = p.shoulderY ?? 0.45;
  let seed = p.seed ?? 1;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * (p.jitter ?? 0);
  };
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: sy, visibility: 0.2 }));
  const set = (i: number, x: number, y: number) => (lm[i] = { x: x + rnd(), y: y + rnd(), visibility: 0.95 });
  set(0, cx, sy - sw * 0.9); // 鼻
  set(11, cx - sw / 2, sy); // 肩（11 = 本人の左 = 鏡で画面の左）
  set(12, cx + sw / 2, sy);
  set(13, cx - sw * 0.75, p.leftUp ? sy - sw * 0.8 : sy + sw * 0.9); // ひじ
  set(14, cx + sw * 0.75, p.rightUp ? sy - sw * 0.8 : sy + sw * 0.9);
  set(15, cx - sw * 0.7, p.leftUp ? sy - sw * 1.7 : sy + sw * 1.7); // 手首
  set(16, cx + sw * 0.7, p.rightUp ? sy - sw * 1.7 : sy + sw * 1.7);
  set(19, cx - sw * 0.72, p.leftUp ? sy - sw * 1.95 : sy + sw * 1.95); // 人差し指
  set(20, cx + sw * 0.72, p.rightUp ? sy - sw * 1.95 : sy + sw * 1.95);
  set(23, cx - sw * 0.35, sy + sw * 2.6); // 腰
  set(24, cx + sw * 0.35, sy + sw * 2.6);
  set(25, cx - sw * 0.38, sy + sw * 4); // ひざ
  set(26, cx + sw * 0.38, sy + sw * 4);
  set(27, cx - sw * 0.4, sy + sw * 5.3); // 足首
  set(28, cx + sw * 0.4, sy + sw * 5.3);
  const hipY = sy + sw * 2.6;
  return { fps: 30, person: { landmarks: lm, hipY, jump: false } };
}
