// カメラの身振り → 操作（ねらい・ボム）。three も DOM も使わない純粋なロジック。
// （ビッティ防衛隊の gesture.ts をコピーして直したもの。import はしない）
//
// - かたほうの手（ゆび先）で ねらう：その手の肩を中心に、手がらくに届く範囲を画面全体に対応させる
// - もうかたほうの手を あたまより上に あげた瞬間に「ボム」（charging が false→true になった瞬間。おろすまで次は出ない）
// - 長さは肩幅で正規化（近くても遠くても、大人でも子どもでも同じ動きで同じ結果）
// - ねらいは One Euro フィルターでなめらかに（ゆっくりのときはブレを消し、速く動かすと遅れない）
// - ため：あげる／おろすの判定位置をずらす（ヒステリシス）＋ 短いあいだの出入りは無視（デバウンス）
// - ねらう手は「くっつく」：一度きまったら、しばらく下ろしたままにしない限り入れかわらない
//
// 入力はシェルの CameraFrame（鏡像済み・0〜1）。左右は「本人の」左右（11/13/15/19 = 左、12/14/16/20 = 右）。
// 鏡像なので、本人の右手は画面の右側に映る。

export interface Lm {
  x: number;
  y: number;
  visibility: number;
}
export interface GestureFrame {
  person?: { landmarks: Lm[] };
}
export type Side = 'L' | 'R';

export interface GestureOut {
  present: boolean; // 人が映っている（肩が見えている）
  aiming: boolean; // ねらう手が見えていて、ねらいが有効
  aimHand: Side | null;
  x: number; // ねらい（NDC：-1〜1、右が+）
  y: number; // ねらい（NDC：-1〜1、上が+）
  charging: boolean; // ボムの手が上がっている（ねらう手でないほうの手が頭より上）。false→true でボム
  bombs: number; // ボムの合図が出た回数（ふえたら1発）
  chargeHand: Side | null;
  raise: number; // ため手の上がりぐあい 0〜1（1 で「ため」に入る）。表示用
}

// 番号（MediaPipe Pose）
const NOSE = 0;
const SH = { L: 11, R: 12 } as const;
const WR = { L: 15, R: 16 } as const;
const IX = { L: 19, R: 20 } as const;

export const GESTURE = {
  // ねらいの範囲（肩幅の何倍か）。手の肩からの位置 → 画面
  aimCenterOut: 0.45, // 中心：肩から外がわへ
  aimCenterUp: 0.25, // 中心：肩から上へ
  aimSpanX: 1.55, // 中心から画面のはしまで（よこ）
  aimSpanY: 1.25, // 中心から画面のはしまで（たて）
  // ため：手首が鼻より（肩幅×これ）上で入る／下で出る
  raiseOn: 0.3,
  raiseOff: -0.05,
  chargeOnMs: 120, // これだけ続いたら「ため」開始
  chargeOffMs: 160, // これだけ下ろしていたら「ため」終わり
  // 手を「上げている」＝ねらいに使える：手首が肩から（肩幅×これ）より上
  handUp: 1.3,
  switchMs: 700, // ねらう手を下ろしてから、もうかたほうに入れかえるまで
  lostMs: 600, // 手が見えなくなってから、ねらいを無効にするまで
  minVis: 0.5,
  // One Euro フィルター（カメラ側でも One Euro がかかるようになった（b5e5118）ので、ゲーム側は軽めに。
  // 合成テスト：照準の遅れ 83ms → 50ms、止まったときのぶれは 1920px で 3.5px → 3.8px（scratchpad の filter_lag.py）
  minCutoff: 1.6,
  beta: 3.0,
  dCutoff: 1.0,
};

class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  constructor(minCutoff: number, beta: number, dCutoff: number) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }
  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(v: number, dt: number) {
    if (this.x === null || !(dt > 0)) {
      this.x = v;
      this.dx = 0;
      return v;
    }
    const d = (v - this.x) / dt;
    const ad = OneEuro.alpha(this.dCutoff, dt);
    this.dx += ad * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = OneEuro.alpha(cutoff, dt);
    this.x += a * (v - this.x);
    return this.x;
  }
  reset() {
    this.x = null;
    this.dx = 0;
  }
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const other = (s: Side): Side => (s === 'L' ? 'R' : 'L');

// 手の肩からの位置（肩幅単位）→ 画面の NDC。逆変換（テスト用に合成フレームを作る）もここに置く
export function handToNdc(side: Side, dxSw: number, dySw: number): { x: number; y: number } {
  const out = side === 'R' ? 1 : -1;
  return {
    x: (dxSw - out * GESTURE.aimCenterOut) / GESTURE.aimSpanX,
    y: (-dySw - GESTURE.aimCenterUp) / GESTURE.aimSpanY,
  };
}
export function ndcToHand(side: Side, x: number, y: number): { dx: number; dy: number } {
  const out = side === 'R' ? 1 : -1;
  return { dx: x * GESTURE.aimSpanX + out * GESTURE.aimCenterOut, dy: -(y * GESTURE.aimSpanY + GESTURE.aimCenterUp) };
}

export class GestureTracker {
  private sw = 0.18;
  private aimHand: Side | null = null;
  private downSince = 0; // ねらう手を下ろした（見えなくなった）時刻
  private seenAt = -1e9; // ねらう手が最後に有効だった時刻
  private charging = false;
  private chargeEdgeAt = 0; // 「上げた／下げた」状態が変わった時刻
  private rawRaised = false;
  private lastT = -1;
  private fx = new OneEuro(GESTURE.minCutoff, GESTURE.beta, GESTURE.dCutoff);
  private fy = new OneEuro(GESTURE.minCutoff, GESTURE.beta, GESTURE.dCutoff);
  private out: GestureOut = { present: false, aiming: false, aimHand: null, x: 0, y: 0, charging: false, chargeHand: null, raise: 0, bombs: 0 };

  reset() {
    this.aimHand = null;
    this.charging = false;
    this.rawRaised = false;
    this.seenAt = -1e9;
    this.lastT = -1;
    this.fx.reset();
    this.fy.reset();
    this.out = { present: false, aiming: false, aimHand: null, x: 0, y: 0, charging: false, chargeHand: null, raise: 0, bombs: 0 };
  }

  get state(): Readonly<GestureOut> {
    return this.out;
  }

  // t はミリ秒（performance.now()）
  update(f: GestureFrame, t: number): GestureOut {
    const dt = this.lastT < 0 ? 0 : Math.min(0.2, (t - this.lastT) / 1000);
    this.lastT = t;
    const o = this.out;
    const lm = f.person?.landmarks;
    if (!lm || lm.length < 25 || lm[SH.L].visibility < GESTURE.minVis || lm[SH.R].visibility < GESTURE.minVis) {
      // 人がいない：ねらいは少し待ってから無効に、ためはすぐ止める
      o.present = false;
      o.charging = this.charging = false;
      o.chargeHand = null;
      o.raise = 0;
      if (t - this.seenAt > GESTURE.lostMs) {
        o.aiming = false;
        this.aimHand = null;
        o.aimHand = null;
        this.fx.reset();
        this.fy.reset();
      }
      return o;
    }
    o.present = true;
    const swNow = Math.abs(lm[SH.L].x - lm[SH.R].x);
    if (swNow > 0.03) this.sw = this.sw * 0.85 + swNow * 0.15;
    const sw = Math.max(0.05, this.sw);

    const visible = (s: Side) => lm[WR[s]].visibility >= GESTURE.minVis;
    const up = (s: Side) => visible(s) && lm[SH[s]].y - lm[WR[s]].y > -GESTURE.handUp * sw; // 手首が肩より handUp 下より上
    const raiseOf = (s: Side) => (visible(s) ? (lm[NOSE].y - lm[WR[s]].y) / sw : -9); // 鼻からの高さ（肩幅単位）
    const overHead = (s: Side) => raiseOf(s) > GESTURE.raiseOn;

    // ねらう手をきめる
    if (this.aimHand === null) {
      const cand = (['R', 'L'] as Side[]).filter((s) => up(s) && !overHead(s));
      if (cand.length === 2) {
        // 肩から遠い（のばしている）ほう
        const d = (s: Side) => Math.hypot(lm[IX[s]].x - lm[SH[s]].x, lm[IX[s]].y - lm[SH[s]].y);
        this.aimHand = d('L') > d('R') + 0.2 * sw ? 'L' : 'R';
      } else if (cand.length === 1) this.aimHand = cand[0];
      if (this.aimHand) {
        this.downSince = 0;
        this.fx.reset();
        this.fy.reset();
      }
    } else {
      const a = this.aimHand;
      if (up(a)) this.downSince = 0;
      else if (!this.downSince) this.downSince = t;
      if (this.downSince && t - this.downSince > GESTURE.switchMs) {
        const b = other(a);
        if (up(b) && !overHead(b)) {
          this.aimHand = b;
          this.downSince = 0;
          this.fx.reset();
          this.fy.reset();
        }
      }
    }

    const a = this.aimHand;
    if (a && up(a)) {
      // ゆび先（見えないときは手首）
      const p = lm[IX[a]].visibility >= GESTURE.minVis * 0.8 ? lm[IX[a]] : lm[WR[a]];
      const n = handToNdc(a, (p.x - lm[SH[a]].x) / sw, (p.y - lm[SH[a]].y) / sw);
      o.x = clamp(this.fx.filter(clamp(n.x, -1.15, 1.15), dt), -1, 1);
      o.y = clamp(this.fy.filter(clamp(n.y, -1.15, 1.15), dt), -1, 1);
      o.aiming = true;
      this.seenAt = t;
    } else if (t - this.seenAt > GESTURE.lostMs) o.aiming = false;
    o.aimHand = a;

    // ため：ねらう手でないほう（まだねらう手がきまっていなければ、どちらでも）
    const cands: Side[] = a ? [other(a)] : ['R', 'L'];
    let best: Side | null = null;
    let raise = -9;
    for (const s of cands) {
      const r = raiseOf(s);
      if (r > raise) {
        raise = r;
        best = s;
      }
    }
    const raised = this.charging ? raise > GESTURE.raiseOff : raise > GESTURE.raiseOn;
    if (raised !== this.rawRaised) {
      this.rawRaised = raised;
      this.chargeEdgeAt = t;
    }
    const held = t - this.chargeEdgeAt;
    if (!this.charging && raised && held >= GESTURE.chargeOnMs) {
      this.charging = true;
      o.bombs++;
    }
    else if (this.charging && !raised && held >= GESTURE.chargeOffMs) this.charging = false;
    o.charging = this.charging;
    o.chargeHand = best;
    // 表示用：鼻の高さ（-0.6）〜 入る位置（raiseOn）を 0〜1 に
    o.raise = this.charging ? 1 : clamp((raise + 0.6) / (GESTURE.raiseOn + 0.6), 0, 1);
    return o;
  }
}

// ---- テスト・開発用：ポーズを合成する ----
// 立っている人（肩幅 sw、肩の中心 cx,cy）で、ねらう手を NDC (x,y) に向け、もうかたほうの手をあげる／さげる
export function synthPose(opts: { aim?: { side: Side; x: number; y: number } | null; raise?: Side | null; cx?: number; cy?: number; sw?: number; jitter?: number }): GestureFrame {
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.42;
  const sw = opts.sw ?? 0.2;
  const j = () => (opts.jitter ? (Math.random() - 0.5) * 2 * opts.jitter * sw : 0);
  const lm: Lm[] = Array.from({ length: 33 }, () => ({ x: cx, y: cy, visibility: 0.99 }));
  const set = (i: number, x: number, y: number) => (lm[i] = { x: x + j(), y: y + j(), visibility: 0.99 });
  set(NOSE, cx, cy - 0.75 * sw);
  set(SH.L, cx - sw / 2, cy);
  set(SH.R, cx + sw / 2, cy);
  set(23, cx - sw * 0.35, cy + 1.6 * sw);
  set(24, cx + sw * 0.35, cy + 1.6 * sw);
  for (const s of ['L', 'R'] as Side[]) {
    const shx = s === 'L' ? cx - sw / 2 : cx + sw / 2;
    const out = s === 'L' ? -1 : 1;
    let wx = shx + out * 0.15 * sw;
    let wy = cy + 1.7 * sw; // 下ろしている
    let ix = wx;
    let iy = wy + 0.25 * sw;
    if (opts.aim && opts.aim.side === s) {
      const h = ndcToHand(s, opts.aim.x, opts.aim.y);
      ix = shx + h.dx * sw;
      iy = cy + h.dy * sw;
      wx = shx + h.dx * sw * 0.85;
      wy = cy + h.dy * sw * 0.85 + 0.1 * sw;
    } else if (opts.raise === s) {
      wx = shx + out * 0.3 * sw;
      wy = cy - 1.6 * sw;
      ix = wx;
      iy = wy - 0.3 * sw;
    }
    set(s === 'L' ? 13 : 14, (shx + wx) / 2, (cy + wy) / 2);
    set(WR[s], wx, wy);
    set(IX[s], ix, iy);
  }
  return { person: { landmarks: lm } };
}
