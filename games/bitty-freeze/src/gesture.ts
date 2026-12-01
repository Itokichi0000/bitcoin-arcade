// カメラの身振り → 「どれだけ動いているか」「てを あげているか」（純粋な関数。Phaser も DOM も使わない）
//
// - 動き量（motion）：体の点（鼻・肩・ひじ・手首・腰・ひざ・足首）が、少し前（WINDOW 秒前）から
//   どれだけ動いたかを「肩幅 / 秒」で表したもの。肩幅で割るので、カメラから遠い子ども（小さく映る）でも同じ
//   - 点の位置は先に少しなめらかにしておき、さらに「WINDOW 秒の間にどれだけ動いたか」で見るので、
//     検出のこまかいブレ（行ったり来たり）はたまらず、本当の動き（ひざを上げる・手をふる）だけが大きく出る
//   - 1点だけ大きく飛んだ（検出のまちがい）ときのために、一番大きい1点を除いて平均する
// - 歩く（walk）：motion をもう少しなめらかにしたもの。足ぶみ・手ふりで大きくなる
// - てを あげる（handUp）：手首が鼻より上。上げる線と下げる線を分ける（ヒステリシス）
// - 人が映らなくなっても LOST 秒は「いる」ことにする（一瞬の見失いで止まらない）。映りはじめは SETTLE 秒 動きを数えない
import type { CameraFrame, CameraLandmark } from '@bg/types';

export const G = {
  POINTS: [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28],
  VIS: 0.5, // これより見えていない点は使わない
  POS_TAU: 0.05, // 点の位置のなめらかさ（秒）
  WINDOW: 0.2, // 何秒前の位置とくらべるか
  MOTION_TAU: 0.1, // 動き量のなめらかさ（秒）
  WALK_TAU: 0.3, // 歩く量のなめらかさ（秒）
  SCALE_TAU: 0.6, // 肩幅のなめらかさ（秒）
  MAX_MOTION: 8, // これ以上は検出のまちがいとみなして切る（肩幅/秒）
  UP_IN: 0.1, // 手首が「鼻 − 肩幅×これ」より上で あがった
  UP_OUT: 0.3, // 手首が「鼻 ＋ 肩幅×これ」より下で さがった
  LOST: 0.5, // 見失っても この秒数は前の状態を保つ
  SETTLE: 0.3, // 映りはじめてから この秒数は動きを数えない（急に映ったときの飛びを動きとみなさない）
};

type P = { x: number; y: number };

export interface MotionState {
  present: boolean; // 人がいる（肩が見えている）
  lostT: number; // 見失ってからの秒数
  seenT: number; // 続けて見えている秒数
  t: number; // 経過秒
  scale: number; // 肩幅（なめらか。0〜1）
  pos: (P | null)[]; // なめらかにした点（POINTS の順）
  hist: { t: number; pos: (P | null)[] }[];
  raw: number; // このフレームの動き量
  motion: number; // 動き量（なめらか）肩幅/秒
  walk: number; // 歩く量（もっとなめらか）
  handUp: boolean;
  handUpT: number; // 続けてあげている秒数
  noseY: number;
}

export function initMotion(): MotionState {
  return {
    present: false,
    lostT: 99,
    seenT: 0,
    t: 0,
    scale: 0.15,
    pos: G.POINTS.map(() => null),
    hist: [],
    raw: 0,
    motion: 0,
    walk: 0,
    handUp: false,
    handUpT: 0,
    noseY: 0.3,
  };
}

const ok = (p: CameraLandmark | undefined): p is CameraLandmark => !!p && p.visibility > G.VIS && Number.isFinite(p.x) && Number.isFinite(p.y);
const ema = (prev: number, v: number, dt: number, tau: number) => prev + (v - prev) * (1 - Math.exp(-dt / tau));

/** カメラの1フレームぶん進める（state を書きかえる）。dt = 前のフレームからの秒数 */
export function stepMotion(s: MotionState, f: CameraFrame | null, dt: number): MotionState {
  dt = Math.min(Math.max(dt, 0.001), 0.2);
  s.t += dt;
  const lm = f?.person?.landmarks;
  const shoulders = lm && ok(lm[11]) && ok(lm[12]);
  if (!lm || !shoulders) {
    s.lostT += dt;
    s.seenT = 0;
    s.raw = 0;
    s.motion = ema(s.motion, 0, dt, G.MOTION_TAU);
    s.walk = ema(s.walk, 0, dt, G.WALK_TAU);
    s.hist = [];
    s.pos = G.POINTS.map(() => null);
    s.handUp = false;
    s.handUpT = 0;
    if (s.lostT > G.LOST) s.present = false;
    return s;
  }
  s.present = true;
  s.lostT = 0;
  s.seenT += dt;

  // 体の大きさ：肩幅。横を向いて肩幅が小さく見えるときは胴の長さも使う
  const ls = lm[11];
  const rs = lm[12];
  let size = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  if (ok(lm[23]) && ok(lm[24])) {
    const torso = Math.hypot((ls.x + rs.x - lm[23].x - lm[24].x) / 2, (ls.y + rs.y - lm[23].y - lm[24].y) / 2);
    size = Math.max(size, torso * 0.55);
  }
  size = Math.max(size, 0.03);
  s.scale = s.seenT <= dt ? size : ema(s.scale, size, dt, G.SCALE_TAU);

  // 点の位置をなめらかに
  const a = 1 - Math.exp(-dt / G.POS_TAU);
  s.pos = G.POINTS.map((idx, i) => {
    const p = lm[idx];
    if (!ok(p)) return null;
    const q = s.pos[i];
    return q ? { x: q.x + (p.x - q.x) * a, y: q.y + (p.y - q.y) * a } : { x: p.x, y: p.y };
  });

  // WINDOW 秒前の位置とくらべる
  s.hist.push({ t: s.t, pos: s.pos });
  while (s.hist.length > 2 && s.hist[1].t <= s.t - G.WINDOW) s.hist.shift();
  const old = s.hist[0];
  let raw = 0;
  const span = s.t - old.t;
  if (s.seenT > G.SETTLE && span > G.WINDOW * 0.5) {
    const v: number[] = [];
    for (let i = 0; i < s.pos.length; i++) {
      const p = s.pos[i];
      const q = old.pos[i];
      if (p && q) v.push(Math.hypot(p.x - q.x, p.y - q.y) / s.scale / span);
    }
    if (v.length >= 3) {
      v.sort((x, y) => x - y);
      if (v.length >= 5) v.pop(); // 一番大きい1点は除く
      raw = Math.min(G.MAX_MOTION, v.reduce((x, y) => x + y, 0) / v.length);
    }
  }
  s.raw = raw;
  s.motion = ema(s.motion, raw, dt, G.MOTION_TAU);
  s.walk = ema(s.walk, raw, dt, G.WALK_TAU);

  // てを あげる（どちらかの手首が鼻より上）
  const nose = ok(lm[0]) ? lm[0].y : Math.min(ls.y, rs.y) - s.scale * 0.9;
  s.noseY = nose;
  const wy = [15, 16, 19, 20].filter((i) => ok(lm[i])).map((i) => lm[i].y);
  const top = wy.length ? Math.min(...wy) : 1;
  if (!s.handUp && top < nose - s.scale * G.UP_IN) s.handUp = true;
  else if (s.handUp && top > nose + s.scale * G.UP_OUT) s.handUp = false;
  s.handUpT = s.handUp ? s.handUpT + dt : 0;
  return s;
}
