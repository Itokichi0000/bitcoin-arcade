// カメラの体（MediaPipe Pose）→ 「○ に いる／× に いる／まんなか」 の判定。純粋な関数（Phaser も DOM も使わない）。
//
// 身振り：からだごと 左（○）か 右（×）へ うごく。それだけ。
// - からだの位置は 肩の中心と 腰の中心の x の平均（腰が映っていなければ 肩だけ）。鏡像済みなので 画面の左＝自分の左
// - 「まんなかから 肩幅いくつぶん ずれているか」で見る（子ども・大人・カメラからの距離に左右されない）
// - まんなかに「どっちでもない」帯。入るのは ZONE_IN、出るのは ZONE_OUT（ヒステリシス）でパタパタしない
// - 少しなめらかにする。一瞬見失っても LOST 秒は前の状態を保つ
// - 横を向いて肩幅が急に細くなったときは、肩幅を ほぼ前のままにする（位置が とびすぎないように）
import type { CameraFrame, CameraLandmark } from '@bg/types';
import { ZONE_IN, ZONE_OUT } from './config';

const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_HIP = 23;
const R_HIP = 24;

export const G = {
  VIS: 0.5, // これより見えていない点は使わない
  LOST: 0.7, // 見失っても この秒数は前の状態を保つ
  TAU_X: 0.08, // 位置のスムージング（秒）
  TAU_SW: 0.6, // 肩幅のスムージング（秒）
  SW_DROP: 0.75, // 肩幅が これより細くなったら（横向き）ほとんど追いかけない
  SW_MIN: 0.04,
};

export type Zone = 'o' | 'x' | null;

export interface BodyState {
  present: boolean; // 人がいて肩が見えている（一瞬の見失いは含む）
  lostT: number; // 見失ってからの秒数
  seenT: number; // 映りつづけている秒数
  sw: number; // 肩幅（0〜1、なめらか）
  d: number; // まんなかからのずれ（肩幅いくつぶん。左が −）
  zone: Zone; // ○（左）／×（右）／まんなか
  zoneT: number; // 今の zone に いつづけている秒数
}

export function initBody(): BodyState {
  return { present: false, lostT: 99, seenT: 0, sw: 0.16, d: 0, zone: null, zoneT: 0 };
}

const vis = (p: CameraLandmark | undefined): p is CameraLandmark => !!p && p.visibility > G.VIS;
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);

/** d（肩幅いくつぶん）→ ゾーン。前のゾーンを見て ヒステリシス */
export function zoneOf(d: number, prev: Zone): Zone {
  if (prev === 'o' && d < -ZONE_OUT) return 'o';
  if (prev === 'x' && d > ZONE_OUT) return 'x';
  if (d <= -ZONE_IN) return 'o';
  if (d >= ZONE_IN) return 'x';
  return null;
}

/** カメラの1フレームぶん進める。dt = 前のフレームからの秒数。引数の状態は書きかえない */
export function stepBody(prev: BodyState, frame: Pick<CameraFrame, 'person'> | null, dt: number): BodyState {
  const s: BodyState = { ...prev };
  const lm = frame?.person?.landmarks;
  const ls = lm?.[L_SHOULDER];
  const rs = lm?.[R_SHOULDER];
  if (!lm || !vis(ls) || !vis(rs)) {
    s.lostT = prev.lostT + dt;
    s.present = prev.present && s.lostT <= G.LOST;
    if (!s.present) s.seenT = 0;
    s.zoneT = prev.zoneT + dt; // 見失っている間も 答えは そのまま
    return s;
  }
  const first = !prev.present || prev.seenT === 0;
  s.lostT = 0;
  s.seenT = prev.seenT + dt;
  s.present = true;

  const swNow = Math.max(G.SW_MIN, Math.hypot(ls.x - rs.x, ls.y - rs.y));
  if (first) s.sw = swNow;
  else {
    const k = swNow < prev.sw * G.SW_DROP ? 0.05 : 1; // 横向きで細くなった
    s.sw = prev.sw + (swNow - prev.sw) * ease(dt, G.TAU_SW) * k;
  }
  let cx = (ls.x + rs.x) / 2;
  const lh = lm[L_HIP];
  const rh = lm[R_HIP];
  if (vis(lh) && vis(rh)) cx = (cx + (lh.x + rh.x) / 2) / 2;
  const dNow = (cx - 0.5) / s.sw;
  s.d = first ? dNow : prev.d + (dNow - prev.d) * ease(dt, G.TAU_X);
  s.zone = zoneOf(s.d, prev.zone);
  s.zoneT = s.zone === prev.zone ? prev.zoneT + dt : 0;
  return s;
}

/**
 * まんなかからのずれ d → 画面の x（ピクセル）。
 * まんなかの帯の中はゆっくり、帯を出たら ○／× のパネルの まんなかへ（パネルとゾーンの見た目を合わせる）
 */
export function dToScreen(d: number, o: { center: number; band: number; panelMid: number; panelEdge: number }): number {
  const a = Math.abs(d);
  const pts: [number, number][] = [
    [0, 0],
    [ZONE_IN, o.band],
    [1.3, o.panelMid],
    [2.6, o.panelEdge],
  ];
  let px = o.panelEdge;
  for (let i = 1; i < pts.length; i++) {
    if (a <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      px = y0 + ((a - x0) / (x1 - x0)) * (y1 - y0);
      break;
    }
  }
  return o.center + Math.sign(d) * px;
}

/** キーボードの立ち位置（ゾーンのまんなか）→ d */
export const KB_D: Record<'o' | 'mid' | 'x', number> = { o: -1.3, mid: 0, x: 1.3 };
