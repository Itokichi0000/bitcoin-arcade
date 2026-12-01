// 身振りの判定（純粋なロジック。Phaser も DOM も使わない）。
//
// 1. 肩の中心と肩幅から「手の届く範囲（リーチの箱）」を決め、手の位置を箱の中の 0〜1（u, v）に直す。
//    体の大きさ・カメラからの距離・立ち位置が違っても、箱の左上＝画面の左上の穴、右下＝右下の穴になる（子どもでも届く）
// 2. 手が「速く動いて → 止まる（または向きが逆になる）」を「たたいた」とする。止まった場所の穴をたたく。
//    ゆっくり動かすだけ・手を止めているだけ・ゆらぎ（検出のぶれ）では たたかない
//
// 長さはすべて「肩幅」を1とした単位、速さは 肩幅/秒。座標はカメラの 0〜1（鏡像済み）。
import type { CameraFrame, CameraLandmark } from '@bg/types';

export interface ReachCfg {
  rx: number; // 肩の中心から左右にどれだけ（肩幅の何倍）を箱にするか
  up: number; // 肩の高さから上へ
  down: number; // 肩の高さから下へ
}

export interface WhackCfg {
  peak: number; // この速さを超えたら「ふりはじめ」（肩幅/秒）
  stop: number; // ふったあと、この速さより遅くなったら「止まった＝たたいた」
  stopRatio: number; // または、いちばん速かったときのこの割合まで落ちたら
  minTravel: number; // ふりはじめから止まるまでに、これだけは動いていること（肩幅）
  cooldownMs: number; // たたいたあと、同じ手で次にたたけるまで
  maxSwingMs: number; // これより長く速いまま動き続けたら（腕を振り回しているだけ）たたかない
  windowMs: number; // 速さをはかる時間のはば
  smooth: number; // 手の位置のなめらかさ（0〜1。1でそのまま）
  lostMs: number; // これだけ見えなければ その手の記録を消す
  maxV: number; // 止まった位置が 箱の これより下（腰のあたり）なら「手を下ろしただけ」で たたかない
  downMin: number; // ふりの向きの「下向きの割合」がこれより小さいと たたかない（ふりかぶり・横に手をふる「バイバイ」を はじく。0.2 ≒ 水平より12°以上 下むき）
}

export const DEFAULT_REACH: ReachCfg = { rx: 1.7, up: 1.35, down: 1.2 };
// 2026-11 のカメラ改修（One Euro Filter・約30回/秒）に合わせて調整（scratchpad の whack-gesture-sim.ts で計測）：
// - カメラ側で ぶれを取るようになったので、こちらのならしは弱く（smooth 0.65→0.85）・速さの窓を短く（90→66ms）
// - ゆるい ふり（こども）も拾うよう peak 2.6→2.1、止まりの判定を早く（stopRatio 0.32→0.5）→ ふり終わりから 約45ms 早く反応
// - 横に手をふる「バイバイ」は たたかない（downMin −0.25→0.2）。手を下ろして 腰の横で止めても たたかない（maxV）
export const DEFAULT_WHACK: WhackCfg = {
  peak: 2.1,
  stop: 1.1,
  stopRatio: 0.5,
  minTravel: 0.25,
  cooldownMs: 200,
  maxSwingMs: 650,
  windowMs: 66,
  smooth: 0.85,
  lostMs: 260,
  maxV: 1.12,
  downMin: 0.2,
};

export interface HandOut {
  side: 0 | 1; // 0＝画面の左がわの手、1＝右がわの手
  u: number; // 箱の中の位置（0〜1。少しはみ出すこともある）
  v: number;
  camX: number; // カメラ上の位置（プレビュー用、0〜1）
  camY: number;
  speed: number; // 肩幅/秒
  charge: number; // 0〜1：ふりの強さ（カーソルの演出用）
}

export interface Whack {
  side: 0 | 1;
  u: number;
  v: number;
  power: number; // ふりの速さ（肩幅/秒）
}

export interface GestureOut {
  present: boolean; // 人（肩）が見えている
  hands: HandOut[];
  whacks: Whack[];
  // リーチの箱（カメラの 0〜1。プレビューに描く用）
  box: { x0: number; y0: number; x1: number; y1: number } | null;
}

interface Sample {
  t: number;
  x: number; // 体の単位（肩幅）。肩の中心が 0
  y: number;
}

class HandState {
  hist: Sample[] = [];
  sx = 0; // なめらかにした位置（体の単位）
  sy = 0;
  has = false;
  lastSeen = -1e9;
  swinging = false;
  swingStart = 0;
  peakSpeed = 0;
  peakDx = 0;
  peakDy = 0;
  startX = 0;
  startY = 0;
  coolUntil = -1e9;

  reset() {
    this.hist = [];
    this.has = false;
    this.swinging = false;
  }
}

const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_WRIST = 15;
const R_WRIST = 16;
const L_INDEX = 19;
const R_INDEX = 20;
const L_HIP = 23;
const R_HIP = 24;
const VIS = 0.5;

const vis = (p: CameraLandmark | undefined) => !!p && p.visibility > VIS;

/** 手の点：手首と人差し指のまんなかより少し指より（どちらかしか見えなければ見えているほう） */
export function handPoint(lm: CameraLandmark[], side: 0 | 1): { x: number; y: number } | null {
  const w = lm[side === 0 ? L_WRIST : R_WRIST];
  const i = lm[side === 0 ? L_INDEX : R_INDEX];
  if (vis(w) && vis(i)) return { x: w.x * 0.4 + i.x * 0.6, y: w.y * 0.4 + i.y * 0.6 };
  if (vis(i)) return { x: i.x, y: i.y };
  if (vis(w)) return { x: w.x, y: w.y };
  return null;
}

export class GestureTracker {
  reach: ReachCfg;
  cfg: WhackCfg;
  private cx = 0; // 肩の中心（x はカメラの幅の単位、y は「幅の単位」に直した値）
  private cy = 0;
  private sw = 0; // 肩幅（幅の単位）
  private hasBody = false;
  private hands = [new HandState(), new HandState()];

  constructor(reach: ReachCfg = DEFAULT_REACH, cfg: WhackCfg = DEFAULT_WHACK) {
    this.reach = reach;
    this.cfg = cfg;
  }

  /** 止まっていたあとなど、続きにしないとき */
  reset() {
    this.hands.forEach((h) => h.reset());
  }

  /** 体の基準（立ち位置・大きさ）も忘れる（人が入れ替わったとき） */
  resetBody() {
    this.hasBody = false;
    this.reset();
  }

  /**
   * 1フレーム分。t はミリ秒、aspect はカメラの 横/縦（1280×720 なら 16/9）
   */
  feed(frame: CameraFrame, t: number, aspect = 16 / 9): GestureOut {
    const out: GestureOut = { present: false, hands: [], whacks: [], box: null };
    const lm = frame.person?.landmarks;
    if (!lm || !vis(lm[L_SHOULDER]) || !vis(lm[R_SHOULDER])) {
      for (const h of this.hands) if (t - h.lastSeen > this.cfg.lostMs) h.reset();
      return out;
    }
    out.present = true;
    // y を「幅の単位」に直す（カメラの座標は縦横で単位がちがうので）
    const Y = (y: number) => y / aspect;
    const ls = lm[L_SHOULDER];
    const rs = lm[R_SHOULDER];
    const cx = (ls.x + rs.x) / 2;
    const cy = Y((ls.y + rs.y) / 2);
    let sw = Math.hypot(ls.x - rs.x, Y(ls.y) - Y(rs.y));
    // 横を向くと肩幅が小さく見えるので、胴の長さで下限をつける
    if (vis(lm[L_HIP]) && vis(lm[R_HIP])) {
      const torso = Y((lm[L_HIP].y + lm[R_HIP].y) / 2) - cy;
      if (torso > 0) sw = Math.max(sw, torso * 0.6);
    }
    sw = Math.max(sw, 0.02);
    if (!this.hasBody) {
      this.cx = cx;
      this.cy = cy;
      this.sw = sw;
      this.hasBody = true;
    } else {
      // 肩幅はゆっくり、立ち位置はすこし速く追いかける（手を振っても箱がゆれないように）
      this.sw += (sw - this.sw) * 0.08;
      this.cx += (cx - this.cx) * 0.2;
      this.cy += (cy - this.cy) * 0.2;
    }
    const { rx, up, down } = this.reach;
    out.box = {
      x0: this.cx - rx * this.sw,
      x1: this.cx + rx * this.sw,
      y0: (this.cy - up * this.sw) * aspect,
      y1: (this.cy + down * this.sw) * aspect,
    };

    for (const side of [0, 1] as const) {
      const h = this.hands[side];
      const p = handPoint(lm, side);
      if (!p) {
        if (t - h.lastSeen > this.cfg.lostMs) h.reset();
        continue;
      }
      if (t - h.lastSeen > this.cfg.lostMs) h.reset();
      h.lastSeen = t;
      const bx = (p.x - this.cx) / this.sw;
      const by = (Y(p.y) - this.cy) / this.sw;
      if (!h.has) {
        h.sx = bx;
        h.sy = by;
        h.has = true;
      } else {
        h.sx += (bx - h.sx) * this.cfg.smooth;
        h.sy += (by - h.sy) * this.cfg.smooth;
      }
      h.hist.push({ t, x: h.sx, y: h.sy });
      while (h.hist.length > 2 && t - h.hist[0].t > 500) h.hist.shift();

      const { speed, dx, dy } = velocity(h.hist, t, this.cfg.windowMs);
      const whack = this.step(h, t, speed, dx, dy);
      const u = (h.sx + rx) / (2 * rx);
      const v = (h.sy + up) / (up + down);
      if (whack) out.whacks.push({ side, u, v, power: whack });
      out.hands.push({
        side,
        u,
        v,
        camX: p.x,
        camY: p.y,
        speed,
        charge: h.swinging ? Math.min(1, h.peakSpeed / (this.cfg.peak * 1.6)) : Math.min(0.6, speed / this.cfg.peak) * 0.6,
      });
    }
    return out;
  }

  /** 「ふる → 止まる」の判定。たたいたら そのふりの速さを返す */
  private step(h: HandState, t: number, speed: number, dx: number, dy: number): number {
    const c = this.cfg;
    if (!h.swinging) {
      if (speed >= c.peak && t >= h.coolUntil) {
        h.swinging = true;
        h.swingStart = t;
        h.peakSpeed = speed;
        h.peakDx = dx;
        h.peakDy = dy;
        // ふりはじめの位置：速さをはかった窓のはじめ
        const s0 = startOfWindow(h.hist, t, c.windowMs);
        h.startX = s0.x;
        h.startY = s0.y;
      }
      return 0;
    }
    if (speed > h.peakSpeed) {
      h.peakSpeed = speed;
      h.peakDx = dx;
      h.peakDy = dy;
    }
    const pl = Math.hypot(h.peakDx, h.peakDy) || 1;
    const l = Math.hypot(dx, dy) || 1;
    const dot = (dx * h.peakDx + dy * h.peakDy) / (pl * l);
    const stopped = speed <= Math.max(c.stop, h.peakSpeed * c.stopRatio);
    const reversed = speed > 0.3 && dot < -0.25;
    if (stopped || reversed) {
      h.swinging = false;
      const travel = Math.hypot(h.sx - h.startX, h.sy - h.startY);
      // ほぼ真上へのふり（ふりかぶり）は たたいたことにしない。下・横・ななめ下へのふりだけ
      const downward = h.peakDy / pl >= c.downMin;
      const v = (h.sy + this.reach.up) / (this.reach.up + this.reach.down);
      if (downward && v <= c.maxV && travel >= c.minTravel && t - h.swingStart <= c.maxSwingMs) {
        h.coolUntil = t + c.cooldownMs;
        return h.peakSpeed;
      }
      return 0;
    }
    if (t - h.swingStart > c.maxSwingMs) {
      // ずっと速いまま（振り回しているだけ）：いったん やめて、止まるのを待つ
      h.swinging = false;
      h.coolUntil = t + c.cooldownMs;
    }
    return 0;
  }
}

function startOfWindow(hist: Sample[], t: number, windowMs: number): Sample {
  let s = hist[hist.length - 1];
  for (let i = hist.length - 1; i >= 0; i--) {
    s = hist[i];
    if (t - hist[i].t >= windowMs) break;
  }
  return s;
}

/** 窓のはじめ → いま の速さ（肩幅/秒）と向き */
export function velocity(hist: Sample[], t: number, windowMs: number): { speed: number; dx: number; dy: number } {
  if (hist.length < 2) return { speed: 0, dx: 0, dy: 0 };
  const last = hist[hist.length - 1];
  const s = startOfWindow(hist.slice(0, -1), t, windowMs);
  const dt = (last.t - s.t) / 1000;
  if (dt <= 0.001) return { speed: 0, dx: 0, dy: 0 };
  const dx = (last.x - s.x) / dt;
  const dy = (last.y - s.y) / dt;
  return { speed: Math.hypot(dx, dy), dx, dy };
}

/** u, v（0〜1）→ 3×3 の穴の番号（0〜8。左上が0、右下が8）。はみ出しても いちばん近い穴 */
export function cellOf(u: number, v: number, cols = 3, rows = 3): number {
  const c = Math.min(cols - 1, Math.max(0, Math.floor(u * cols)));
  const r = Math.min(rows - 1, Math.max(0, Math.floor(v * rows)));
  return r * cols + c;
}
