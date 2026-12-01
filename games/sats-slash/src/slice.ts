// 「切る」判定の道具（Phaser に依存しない純粋な計算）。
// 指（またはマウス）の前の位置→今の位置の線分が、コインの円と交わったら切れる。
// ただし速さがしきい値未満の線分では切らない（手を止めているだけでは切れない）。
import { HAND_LOST_MS, HAND_MAX_JUMP, HAND_SMOOTH, HAND_SPEED_WINDOW, TRAIL_MS } from './config';

export interface Pt {
  x: number;
  y: number;
}

/** 点 c から線分 a-b までの距離 */
export function distPointSegment(a: Pt, b: Pt, c: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y);
}

/** 線分 a-b が 中心 c・半径 r の円と交わるか */
export function segmentHitsCircle(a: Pt, b: Pt, c: Pt, r: number): boolean {
  return distPointSegment(a, b, c) <= r;
}

/** 切る判定に使う線分（速さつき） */
export interface Swipe {
  a: Pt;
  b: Pt;
  speed: number; // ピクセル/秒
  source: string; // 'mouse' | 'hand0' | 'hand1' ...
}

export interface TrailPoint extends Pt {
  t: number;
  fast: boolean;
}

/** 速さの測りかた（手＝カメラはフレームの間隔がゆれるので、少しならして測る） */
export interface StrokeOpts {
  smooth?: number; // 位置のなめらかさ（0〜1。1でそのまま）
  maxJump?: number; // 1フレームでこれ以上とんだら検出のまちがい（フレーム間隔 JUMP_REF_MS あたり）
  window?: number; // 何フレームぶんの移動で速さを測るか（1＝そのフレームだけ）
  steadyDt?: boolean; // フレームの間隔のゆれ（届く時刻のばらつき）をならす
}

// maxJump は「この間隔のフレーム」での上限。指が1〜2フレーム見えなかったあとは、そのぶん遠くまで許す（最大2倍）
const JUMP_REF_MS = 40;

/** 1本の指（またはマウス）の軌跡 */
export class Stroke {
  points: TrailPoint[] = [];
  last: (Pt & { t: number }) | null = null;
  lastSeen = 0;
  private hist: { x: number; y: number; dt: number }[] = [];
  private dtAvg = 0;
  private smooth: number;
  private maxJump: number;
  private window: number;
  private steadyDt: boolean;
  constructor(
    public id: string,
    private cutSpeed: number,
    opts: StrokeOpts = {},
  ) {
    this.smooth = opts.smooth ?? 1;
    this.maxJump = opts.maxJump ?? Infinity;
    this.window = Math.max(1, opts.window ?? 1);
    this.steadyDt = !!opts.steadyDt;
  }

  /** 新しい位置を足す。切る判定に使える線分があれば返す */
  add(x: number, y: number, t: number): Swipe | null {
    this.lastSeen = t;
    const prev = this.last;
    if (!prev) {
      this.start(x, y, t);
      return null;
    }
    const rawDt = Math.max(1, t - prev.t);
    const jump = Math.hypot(x - prev.x, y - prev.y);
    if (jump > this.maxJump * Math.min(2, Math.max(1, rawDt / JUMP_REF_MS))) {
      // 検出がとんだ：線を引き直す（切らない）
      this.reset();
      this.start(x, y, t);
      return null;
    }
    const sx = prev.x + (x - prev.x) * this.smooth;
    const sy = prev.y + (y - prev.y) * this.smooth;
    // 届く時刻がつまる（2枚がほぼ同時に届く）と速さが大きく出すぎるので、ふだんの間隔の 3/4 より短くは数えない
    let dt = rawDt;
    if (this.steadyDt) {
      this.dtAvg = this.dtAvg ? this.dtAvg * 0.9 + Math.min(rawDt, 120) * 0.1 : Math.min(rawDt, 60);
      dt = Math.min(Math.max(rawDt, this.dtAvg * 0.75), this.dtAvg * 2.5);
    }
    this.hist.push({ x: sx, y: sy, dt });
    if (this.hist.length > this.window + 1) this.hist.shift();
    // 速さ：直近 window フレームで動いた距離 ÷ 時間（1フレームのぶれで「速い」と出ないように）
    const h0 = this.hist[0];
    let span = 0;
    for (let i = 1; i < this.hist.length; i++) span += this.hist[i].dt;
    const speed = Math.hypot(sx - h0.x, sy - h0.y) / (Math.max(1, span) / 1000);
    const fast = speed >= this.cutSpeed;
    this.last = { x: sx, y: sy, t };
    this.points.push({ x: sx, y: sy, t, fast });
    return { a: { x: prev.x, y: prev.y }, b: { x: sx, y: sy }, speed, source: this.id };
  }

  private start(x: number, y: number, t: number) {
    this.last = { x, y, t };
    this.hist = [{ x, y, dt: 0 }];
    this.points.push({ x, y, t, fast: false });
  }

  /** 古い軌跡を消す */
  prune(now: number) {
    while (this.points.length && now - this.points[0].t > TRAIL_MS) this.points.shift();
  }

  reset() {
    this.points = [];
    this.last = null;
    this.hist = [];
  }

  /** 線を切る（次の点から新しい線）。残っている光の軌跡はそのまま */
  lift() {
    this.last = null;
    this.hist = [];
  }

  isCutting(s: Swipe): boolean {
    return s.speed >= this.cutSpeed;
  }
}

/**
 * カメラの指先（最大2本、番号は毎フレーム入れ替わることがある）を、
 * 一番近い前の位置に結びつけて2本の軌跡として追う。
 */
export class HandTracker {
  strokes: Stroke[] = [];
  private n = 0;
  constructor(private cutSpeed: number) {}

  /** 1フレーム分の指先（ゲーム座標）を入れる。切る判定に使う線分を返す */
  feed(tips: Pt[], t: number): Swipe[] {
    const out: Swipe[] = [];
    const free = this.strokes.filter((s) => s.last && t - s.lastSeen <= HAND_LOST_MS);
    for (const p of tips) {
      let best: Stroke | null = null;
      let bestD = Infinity;
      for (const s of free) {
        const d = Math.hypot(p.x - s.last!.x, p.y - s.last!.y);
        // 見えなかった時間が長いほど遠くまで結びつける（最大2倍。Stroke.add と同じ考え）
        const lim = HAND_MAX_JUMP * Math.min(2, Math.max(1, (t - s.lastSeen) / 40));
        if (d < lim && d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (best) {
        free.splice(free.indexOf(best), 1);
      } else {
        best = new Stroke(`hand${this.n++ % 1000}`, this.cutSpeed, { smooth: HAND_SMOOTH, maxJump: HAND_MAX_JUMP, window: HAND_SPEED_WINDOW, steadyDt: true });
        this.strokes.push(best);
      }
      const sw = best.add(p.x, p.y, t);
      if (sw) out.push(sw);
    }
    return out;
  }

  prune(now: number) {
    for (const s of this.strokes) {
      if (s.last && now - s.lastSeen > HAND_LOST_MS) s.last = null;
      s.prune(now);
    }
    this.strokes = this.strokes.filter((s) => s.last || s.points.length);
  }

  /** 一時停止明けなどに、前の位置からの線を引かないようにする */
  reset() {
    this.strokes = [];
  }

  visible(now: number): boolean {
    return this.strokes.some((s) => s.last && now - s.lastSeen <= HAND_LOST_MS);
  }
}
