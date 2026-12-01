// bittyくん（自分の体）の形と、当たり判定。純粋な計算（Phaser も DOM も使わない）。
// カメラでもキーボードでも、まず Drive（体の位置・しゃがみ・手）を作り、ここで同じ形に組み立てる。
import * as C from './config.ts';
import type { Drive } from './gesture.ts';

export interface P {
  x: number;
  y: number;
}

export interface Avatar {
  ball: P & { r: number };
  lean: number;
  shoulders: [P, P];
  elbows: [P, P];
  hands: [P, P];
  handLive: [boolean, boolean]; // カメラの手が見えている（カーソルを出す）
  hips: [P, P];
  knees: [P, P];
  feet: [P, P];
  air: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** 2本の骨（長さ l1, l2）で a から b に届く関節の位置。side で曲がる向き（+1/-1） */
export function ik(a: P, b: P, l1: number, l2: number, side: number): P {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.max(1e-3, Math.hypot(dx, dy));
  if (d >= l1 + l2) return { x: a.x + (dx / d) * l1 * (d / (l1 + l2)), y: a.y + (dy / d) * l1 * (d / (l1 + l2)) };
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const ux = dx / d;
  const uy = dy / d;
  return { x: a.x + ux * along - uy * h * side, y: a.y + uy * along + ux * h * side };
}

/** ふだんの手（カメラの手が見えないとき・キーボード）。t は秒（ゆらゆら）、air はジャンプ中の高さ */
export function idleHands(t: number, air: number, vx: number): [P, P] {
  const up = clamp(air / C.JUMP_H, 0, 1);
  const sway = Math.sin(t * 3) * 10;
  const trail = clamp(-vx / C.KEY_SPEED, -1, 1) * 40; // 動く向きと反対に手がなびく
  return [
    { x: -C.BALL_R - 55 + trail - up * 10, y: 150 + sway - up * 330 },
    { x: C.BALL_R + 55 + trail + up * 10, y: 150 - sway - up * 330 },
  ];
}

export function buildAvatar(d: Drive, air: number, fallback: [P, P]): Avatar {
  const sx = clamp(d.x, C.X_MIN, C.X_MAX);
  const sy = C.SHOULDER_Y + d.drop - air;
  const lean = d.lean;
  const cs = Math.cos(lean);
  const sn = Math.sin(lean);
  const rot = (x: number, y: number): P => ({ x: x * cs - y * sn, y: x * sn + y * cs });
  // 毛玉：しゃがんでも地面にめりこまない
  let by = sy + C.BALL_DY;
  by = Math.min(by, C.GROUND_Y - C.BALL_R - 22);
  const shY = by - C.BALL_DY;
  const bo = rot(0, C.BALL_DY);
  const ball = { x: sx + bo.x, y: by, r: C.BALL_R };
  const half = (C.SW_PX / 2) * 1.2;
  const shoulders: [P, P] = [
    { x: sx - half * cs, y: shY - half * sn + 30 },
    { x: sx + half * cs, y: shY + half * sn + 30 },
  ];
  const handLive: [boolean, boolean] = [!!d.hands[0], !!d.hands[1]];
  const hands: [P, P] = [0, 1].map((k) => {
    const h = d.hands[k] ?? fallback[k];
    return { x: sx + h.x, y: shY + h.y };
  }) as [P, P];
  const reach = C.ARM_L1 + C.ARM_L2;
  const elbows: [P, P] = [0, 1].map((k) => {
    const s = shoulders[k];
    const h = hands[k];
    // 手が上にあるときは ひじが外へ、下にあるときは外うしろへ
    return ik(s, h, C.ARM_L1 * Math.max(1, Math.hypot(h.x - s.x, h.y - s.y) / reach), C.ARM_L2 * Math.max(1, Math.hypot(h.x - s.x, h.y - s.y) / reach), k === 0 ? 1 : -1);
  }) as [P, P];
  // 腰と足
  const hipY = Math.min(by + C.HIP_DY, C.GROUND_Y - 70);
  const hips: [P, P] = [-1, 1].map((sd) => {
    const o = rot(sd * C.HIP_DX, 0);
    return { x: ball.x + o.x, y: hipY + o.y };
  }) as [P, P];
  const legL = C.LEG_L1 + C.LEG_L2;
  const feet: [P, P] = [-1, 1].map((sd, k) => {
    const hp = hips[k];
    if (air > 4) {
      // 空中：足をちぢめる
      return { x: hp.x + sd * 26, y: Math.min(C.GROUND_Y, hp.y + legL * 0.72) };
    }
    return { x: hp.x + sd * 18, y: C.GROUND_Y };
  }) as [P, P];
  const knees: [P, P] = [0, 1].map((k) => ik(hips[k], feet[k], C.LEG_L1, C.LEG_L2, k === 0 ? 1 : -1)) as [P, P];
  return { ball, lean, shoulders, elbows, hands, handLive, hips, knees, feet, air };
}

/** ジャンプの高さ（0〜1 の進み → ピクセル） */
export function jumpArc(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  return C.JUMP_H * 4 * u * (1 - u);
}

export function distPointSegment(a: P, b: P, c: P): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y);
}

export type Part = 'body' | 'hand' | 'leg';

/**
 * 敵（中心 c・半径 r）が体のどこかに当たったか。当たった場所を返す。
 * hands = false のときは手を見ない（ころがる岩：だらんと下げた手は ひざの高さにあるので）
 */
export function hitTest(av: Avatar, c: P, r: number, hands = true, scale = C.HIT_OBSTACLE): Part | null {
  const rr = r * scale;
  if (Math.hypot(c.x - av.ball.x, c.y - av.ball.y) <= av.ball.r * C.HIT_BALL + rr) return 'body';
  for (let k = 0; k < 2; k++) {
    // 手はカメラで本当に動かしている手だけ（キーボードのときの飾りの手ぶくろに当たると「よけたのに！」になる）
    if (hands && av.handLive[k] && Math.hypot(c.x - av.hands[k].x, c.y - av.hands[k].y) <= C.HIT_HAND + rr) return 'hand';
    if (distPointSegment(av.hips[k], av.knees[k], c) <= C.HIT_LEG + rr) return 'leg';
    if (distPointSegment(av.knees[k], av.feet[k], c) <= C.HIT_LEG + rr) return 'leg';
  }
  // 足のあいだ（岩が股をすりぬけないように）
  if (distPointSegment(av.knees[0], av.knees[1], c) <= C.HIT_LEG + rr) return 'leg';
  if (distPointSegment(av.feet[0], av.feet[1], c) <= C.HIT_LEG + rr) return 'leg';
  return null;
}

/** 体からどれくらい離れているか（ギリギリ判定用。当たりの外側までの距離） */
export function clearance(av: Avatar, c: P, r: number): number {
  const rr = r * C.HIT_OBSTACLE;
  let d = Math.hypot(c.x - av.ball.x, c.y - av.ball.y) - av.ball.r * C.HIT_BALL - rr;
  for (let k = 0; k < 2; k++) {
    d = Math.min(d, distPointSegment(av.hips[k], av.knees[k], c) - C.HIT_LEG - rr);
    d = Math.min(d, distPointSegment(av.knees[k], av.feet[k], c) - C.HIT_LEG - rr);
  }
  return d;
}

/** コインを取れるか。handsOnly のときは手（と、毛玉のまんなかあたり）だけ */
export function grabTest(av: Avatar, c: P, r: number, handsOnly: boolean): number | 'body' | null {
  for (let k = 0; k < 2; k++) {
    if (Math.hypot(c.x - av.hands[k].x, c.y - av.hands[k].y) <= C.GRAB_HAND + r * 0.6) return k;
  }
  const br = handsOnly ? av.ball.r * 0.55 : av.ball.r * C.GRAB_BALL;
  if (Math.hypot(c.x - av.ball.x, c.y - av.ball.y) <= br + r * 0.6) return 'body';
  return null;
}
