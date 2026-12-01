// 開発用：合成したランドマーク（MediaPipe Pose 33点、鏡像済みの 0〜1）を作る。
// ヘッドレスのブラウザではカメラが使えないので、これでフレームを流し込んで身振りを確かめる（単体テストでも使う）。
import type { CameraFrame, CameraLandmark } from '@bg/types';

export type Arms = 'down' | 'up' | 'oneup' | 'apart' | 'open' | 'clap' | 'chest' | 'elbows';

export interface SynthPose {
  cx?: number; // 肩の中心の x（0〜1）
  sw?: number; // 肩幅（0〜1）。子ども・遠く＝小さい
  shoulderY?: number;
  arms?: Arms; // down=おろす / up=ばんざい / oneup=片手を上 / apart=むねの前で手をひろげる / clap=むねの前で手をあわせる / open=小さな はくしゅの ひらき（肩幅の 0.84）/ chest=むねの前で少しはなす（0.56）/ elbows=ばんざいだが手首が画面の外
  jitter?: number; // 検出のブレ（0〜1の座標で）
  seed?: number;
}

export function synthFrame(p: SynthPose | null): CameraFrame {
  if (!p) return { fps: 30 };
  const sw = p.sw ?? 0.16;
  const cx = p.cx ?? 0.5;
  const y0 = p.shoulderY ?? 0.34;
  let seed = (p.seed ?? 1) >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296 - 0.5) * 2 * (p.jitter ?? 0);
  };
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: y0, visibility: 0.1 }));
  const set = (i: number, x: number, y: number, v = 0.95) => (lm[i] = { x: x + rnd(), y: y + rnd(), visibility: v });
  set(0, cx, y0 - sw * 0.85);
  set(11, cx - sw / 2, y0);
  set(12, cx + sw / 2, y0);
  // 手（左右それぞれ：ひじ、手首、人差し指）
  const arm = (side: -1 | 1, pose: 'down' | 'up' | 'apart' | 'open' | 'clap' | 'chest') => {
    const [e, w, f] = side < 0 ? [13, 15, 19] : [14, 16, 20];
    const sx = cx + side * sw * 0.5;
    if (pose === 'down') {
      set(e, sx + side * sw * 0.12, y0 + sw * 0.85);
      set(w, sx + side * sw * 0.1, y0 + sw * 1.65);
      set(f, sx + side * sw * 0.1, y0 + sw * 1.85);
    } else if (pose === 'up') {
      set(e, sx + side * sw * 0.35, y0 - sw * 0.6);
      set(w, sx + side * sw * 0.45, y0 - sw * 1.4);
      set(f, sx + side * sw * 0.47, y0 - sw * 1.6);
    } else if (pose === 'apart') {
      set(e, sx + side * sw * 0.45, y0 + sw * 0.6);
      set(w, cx + side * sw * 0.75, y0 + sw * 0.75);
      set(f, cx + side * sw * 0.8, y0 + sw * 0.7);
    } else if (pose === 'open') {
      set(e, sx + side * sw * 0.35, y0 + sw * 0.7);
      set(w, cx + side * sw * 0.42, y0 + sw * 0.75);
      set(f, cx + side * sw * 0.44, y0 + sw * 0.7);
    } else if (pose === 'chest') {
      set(e, sx + side * sw * 0.3, y0 + sw * 0.7);
      set(w, cx + side * sw * 0.28, y0 + sw * 0.75);
      set(f, cx + side * sw * 0.3, y0 + sw * 0.7);
    } else {
      set(e, sx + side * sw * 0.25, y0 + sw * 0.7);
      set(w, cx + side * sw * 0.08, y0 + sw * 0.75);
      set(f, cx + side * sw * 0.06, y0 + sw * 0.6);
    }
  };
  const a = p.arms ?? 'down';
  if (a === 'oneup') {
    arm(-1, 'down');
    arm(1, 'up');
    // 片手を まっすぐ あたまの上へ
    set(16, cx + sw * 0.55, y0 - sw * 1.75);
    set(20, cx + sw * 0.56, y0 - sw * 1.95);
  } else if (a === 'elbows') {
    // ばんざい。手首と指は画面の上に はみだして見えない（背の高い人がカメラの近くにいるとき）
    arm(-1, 'up');
    arm(1, 'up');
    for (const i of [15, 16, 19, 20]) lm[i] = { ...lm[i], visibility: 0.1 };
  } else {
    arm(-1, a);
    arm(1, a);
  }
  set(23, cx - sw * 0.33, y0 + sw * 1.45);
  set(24, cx + sw * 0.33, y0 + sw * 1.45);
  set(25, cx - sw * 0.36, y0 + sw * 2.4);
  set(26, cx + sw * 0.36, y0 + sw * 2.4);
  set(27, cx - sw * 0.38, y0 + sw * 3.3);
  set(28, cx + sw * 0.38, y0 + sw * 3.3);
  return { fps: 30, person: { landmarks: lm, hipY: y0 + sw * 1.45, jump: false } };
}
