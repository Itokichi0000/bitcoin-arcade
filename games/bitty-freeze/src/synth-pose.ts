// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる（単体テストでも使う）。
import type { CameraFrame, CameraLandmark } from '@bg/types';

export interface SynthPose {
  cx?: number; // 肩の中心の x（0〜1）
  sw?: number; // 肩幅（0〜1）。子ども・遠く＝小さい
  shoulderY?: number;
  march?: number; // 足ぶみの位相（ラジアン）。undefined なら立っている
  marchAmp?: number; // 足ぶみの大きさ（肩幅に対するひざの上がり。既定 0.6）
  handUp?: boolean; // 右手（画面の右）を あたまの上に
  sway?: number; // からだ全体を横にずらす（肩幅に対する割合）
  jitter?: number; // 検出のブレ（0〜1の座標で。既定 0）
  seed?: number;
  hideLegs?: boolean; // 腰から下が映っていない（カメラに近い）
}

export function synthFrame(p: SynthPose | null): CameraFrame {
  if (!p) return { fps: 30 };
  const sw = p.sw ?? 0.16;
  const cx = (p.cx ?? 0.5) + (p.sway ?? 0) * sw;
  const sy = p.shoulderY ?? 0.32;
  let seed = (p.seed ?? 1) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * (p.jitter ?? 0);
  };
  const m = p.march;
  const amp = (p.marchAmp ?? 0.6) * sw;
  const lUp = m === undefined ? 0 : Math.max(0, Math.sin(m)) * amp; // 画面左の足
  const rUp = m === undefined ? 0 : Math.max(0, -Math.sin(m)) * amp;
  const bob = m === undefined ? 0 : -Math.abs(Math.sin(m)) * amp * 0.12; // 足ぶみで体が少し上下
  const swing = m === undefined ? 0 : Math.sin(m) * sw * 0.55; // 手のふり（足と逆）
  const y0 = sy + bob;
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: y0, visibility: 0.1 }));
  const set = (i: number, x: number, y: number, v = 0.95) => (lm[i] = { x: x + rnd(), y: y + rnd(), visibility: v });
  set(0, cx, y0 - sw * 0.85); // 鼻
  set(11, cx - sw / 2, y0); // 肩
  set(12, cx + sw / 2, y0);
  set(13, cx - sw * 0.62, y0 + sw * 0.85 - swing * 0.5); // ひじ
  set(15, cx - sw * 0.6, y0 + sw * 1.65 - swing); // 手首
  set(19, cx - sw * 0.6, y0 + sw * 1.85 - swing);
  if (p.handUp) {
    set(14, cx + sw * 0.7, y0 - sw * 0.7);
    set(16, cx + sw * 0.75, y0 - sw * 1.5);
    set(20, cx + sw * 0.76, y0 - sw * 1.7);
  } else {
    set(14, cx + sw * 0.62, y0 + sw * 0.85 + swing * 0.5);
    set(16, cx + sw * 0.6, y0 + sw * 1.65 + swing);
    set(20, cx + sw * 0.6, y0 + sw * 1.85 + swing);
  }
  const legV = p.hideLegs ? 0.1 : 0.95;
  set(23, cx - sw * 0.33, y0 + sw * 2.4, legV); // 腰
  set(24, cx + sw * 0.33, y0 + sw * 2.4, legV);
  set(25, cx - sw * 0.36, y0 + sw * 3.7 - lUp, legV); // ひざ
  set(26, cx + sw * 0.36, y0 + sw * 3.7 - rUp, legV);
  set(27, cx - sw * 0.38, sy + sw * 5 - lUp * 0.9, legV); // 足首
  set(28, cx + sw * 0.38, sy + sw * 5 - rUp * 0.9, legV);
  return { fps: 30, person: { landmarks: lm, hipY: y0 + sw * 2.4, jump: false } };
}
