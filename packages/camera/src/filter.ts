// 体の位置のぶれを取る仕組み（純粋な関数・クラスなのでテストできる。tests/camera-filter.test.ts）
//
// One Euro Filter（Casiez ほか 2012）：止まっているときは強くなめらかに（ぶれが消える）、
// 速く動いたときはほとんど遅れない。単純な平均（EMA）と違い「止まった手が震える」と「速い手が遅れる」を両立できる。

export interface OneEuroParams {
  minCutoff: number; // 止まっているときのなめらかさ（Hz、小さいほどなめらか）
  beta: number; // 速さに応じてどれだけ追従を上げるか（大きいほど速い動きに遅れない）
  dCutoff: number; // 速さの推定のなめらかさ（Hz）
}

// 座標は 0〜1（画面幅・高さ）。30fps で、止まっている点の震えを約 1/3 に、
// 速い腕の振り（1.2Hz・画面の半分を往復）でもずれを 1280px 幅で 30px 未満に抑える値（tests/camera-filter.test.ts）
export const POSE_FILTER: OneEuroParams = { minCutoff: 1.2, beta: 20, dCutoff: 3 };

const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private t = 0;
  constructor(private p: OneEuroParams = POSE_FILTER) {}
  reset() {
    this.x = null;
    this.dx = 0;
  }
  // t はミリ秒
  filter(v: number, t: number): number {
    if (this.x === null) {
      this.x = v;
      this.t = t;
      return v;
    }
    const dt = Math.max(1e-3, (t - this.t) / 1000);
    this.t = t;
    const d = (v - this.x) / dt;
    this.dx += alpha(this.p.dCutoff, dt) * (d - this.dx);
    const cutoff = this.p.minCutoff + this.p.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (v - this.x);
    return this.x;
  }
}

export interface RawPoint {
  x: number;
  y: number;
  visibility: number;
}

// 33点ぶんのフィルタ。見えていない点（visibility が低い）は位置を急に飛ばさないよう弱めに追う
export class PoseSmoother {
  private fx: OneEuro[] = [];
  private fy: OneEuro[] = [];
  private vis: number[] = [];
  constructor(private p: OneEuroParams = POSE_FILTER) {}
  reset() {
    this.fx = [];
    this.fy = [];
    this.vis = [];
  }
  update(pts: RawPoint[], t: number): RawPoint[] {
    return pts.map((q, i) => {
      if (!this.fx[i]) {
        this.fx[i] = new OneEuro(this.p);
        this.fy[i] = new OneEuro(this.p);
        this.vis[i] = q.visibility;
      }
      // visibility は少しだけならす（しきい値の前後でちらつかないように）
      this.vis[i] += (q.visibility - this.vis[i]) * 0.5;
      return { x: this.fx[i].filter(q.x, t), y: this.fy[i].filter(q.y, t), visibility: this.vis[i] };
    });
  }
}

// ---------------------------------------------------------------- 遊んでいる人を追い続ける
// 毎フレーム「一番大きい人」を選ぶと、後ろを通った人や隣の人に判定が飛ぶ。
// 前のフレームの人（胴体の中心）に近い人を優先し、その人が消えたときだけ一番大きい人に乗りかえる。

const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_HIP = 23;
const R_HIP = 24;

export interface Track {
  cx: number;
  cy: number;
  size: number; // 胴体の大きさ（肩〜腰）
}

export function torso(lm: RawPoint[]): Track {
  const pts = [lm[L_SHOULDER], lm[R_SHOULDER], lm[L_HIP], lm[R_HIP]];
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
  const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const sw = Math.hypot(lm[L_SHOULDER].x - lm[R_SHOULDER].x, lm[L_SHOULDER].y - lm[R_SHOULDER].y);
  const th = Math.hypot((lm[L_SHOULDER].x + lm[R_SHOULDER].x - lm[L_HIP].x - lm[R_HIP].x) / 2, (lm[L_SHOULDER].y + lm[R_SHOULDER].y - lm[L_HIP].y - lm[R_HIP].y) / 2);
  return { cx, cy, size: Math.max(sw, th) };
}

export function pickPerson(poses: RawPoint[][], prev: Track | null): number {
  if (!poses.length) return -1;
  const tr = poses.map(torso);
  let biggest = 0;
  for (let i = 1; i < tr.length; i++) if (tr[i].size > tr[biggest].size) biggest = i;
  if (!prev) return biggest;
  // 前の人の近く（胴体の大きさの0.8倍以内）にいて、極端に小さくない人
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < tr.length; i++) {
    const d = Math.hypot(tr[i].cx - prev.cx, tr[i].cy - prev.cy);
    if (d < prev.size * 0.8 && tr[i].size > tr[biggest].size * 0.45 && d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best >= 0 ? best : biggest;
}
