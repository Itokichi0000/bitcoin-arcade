// メニュー・管理画面の身振り（ジェスチャー）判定。カメラのフレーム（MediaPipe Pose、0〜1、鏡像済み）から
//   ・手を横に振る（スワイプ）     → 'swipe'（dir: 1=右／-1=左。画面で見たままの向き）
//   ・片手を頭より上に上げて保つ   → 'raise'（holdMs 保ったら1回）
//   ・両手を頭より上に上げて保つ   → 'raise-both'
// を出す。判定は純粋な関数なのでテストできる（tests/gesture.test.ts）。
import type { CameraFrame } from '@bg/types';

export type GestureEvent = { type: 'swipe'; dir: 1 | -1 } | { type: 'raise' } | { type: 'raise-both' };

export interface GestureView {
  person: boolean;
  hand?: { x: number; y: number }; // カーソルに出す手（上げている手、なければ動いている手）
  raise: number; // 0〜1：片手を上げて保っている進み具合
  raiseBoth: number; // 0〜1：両手
  pointer?: { x: number; y: number }; // 手で指している画面の位置（0〜1）。手をおなかより上に出しているときだけ
}

export interface GestureOptions {
  holdMs?: number; // 片手を上げて保つ時間（既定 900）
  holdBothMs?: number; // 両手（既定 1500）
  swipeMs?: number; // この時間の中で
  swipeRatio?: number; // 肩幅の何倍動いたらスワイプか（既定 1.1）
  cooldownMs?: number; // 1回出したら次まで（既定 650）
}

const NOSE = 0;
const L_SHOULDER = 11;
const R_SHOULDER = 12;
const L_WRIST = 15;
const R_WRIST = 16;
const L_HIP = 23;
const R_HIP = 24;
const L_INDEX = 19;
const R_INDEX = 20;

// 手の届く範囲（肩の中心から、肩幅の何倍か）→ 画面全体。子どもでも大人でも同じ動きで端まで届く
export const POINTER_BOX = { left: 1.7, right: 1.7, up: 1.5, down: 0.9 };

export function createGestureDetector(opts: GestureOptions = {}) {
  const holdMs = opts.holdMs ?? 900;
  const holdBothMs = opts.holdBothMs ?? 1500;
  const swipeMs = opts.swipeMs ?? 350;
  const swipeRatio = opts.swipeRatio ?? 1.1;
  const cooldownMs = opts.cooldownMs ?? 650;

  const hist: Record<number, { t: number; x: number; y: number }[]> = { [L_WRIST]: [], [R_WRIST]: [] };
  let raiseSince = 0;
  let bothSince = 0;
  let raiseFired = false; // 上げたまま何度も出さない（一度下ろすまで）
  let bothFired = false;
  let lastEvent = -Infinity;
  let pointerHand = 0; // いまカーソルを動かしている手（0 = なし）
  let pSmooth: { x: number; y: number } | null = null;

  function reset() {
    hist[L_WRIST] = [];
    hist[R_WRIST] = [];
    raiseSince = bothSince = 0;
    pointerHand = 0;
    pSmooth = null;
  }

  // フレームを1つ渡すと、出た身振りと画面表示用の状態を返す
  function update(f: CameraFrame, now: number): { events: GestureEvent[]; view: GestureView } {
    const events: GestureEvent[] = [];
    const lm = f.person?.landmarks;
    if (!lm) {
      reset();
      raiseFired = bothFired = false;
      return { events, view: { person: false, raise: 0, raiseBoth: 0 } };
    }
    const vis = (i: number) => (lm[i]?.visibility ?? 1) > 0.5;
    const sw = Math.max(0.05, Math.abs(lm[L_SHOULDER].x - lm[R_SHOULDER].x)); // 肩幅（遠くの人も近くの人も同じに扱う）
    const headY = vis(NOSE) ? lm[NOSE].y : Math.min(lm[L_SHOULDER].y, lm[R_SHOULDER].y) - sw * 0.6;
    const hipY = vis(L_HIP) && vis(R_HIP) ? (lm[L_HIP].y + lm[R_HIP].y) / 2 : Math.max(lm[L_SHOULDER].y, lm[R_SHOULDER].y) + sw * 1.5;
    const up = (i: number) => vis(i) && lm[i].y < headY - sw * 0.15;

    // ---- 手を上げる ----
    const lUp = up(L_WRIST);
    const rUp = up(R_WRIST);
    const both = lUp && rUp;
    const one = (lUp || rUp) && !both;
    if (both) {
      bothSince ||= now;
      raiseSince = 0;
    } else {
      bothSince = 0;
      bothFired = false;
    }
    if (one) raiseSince ||= now;
    else {
      raiseSince = 0;
      if (!both) raiseFired = false;
    }
    const raise = raiseSince && !raiseFired ? Math.min(1, (now - raiseSince) / holdMs) : 0;
    const raiseBoth = bothSince && !bothFired ? Math.min(1, (now - bothSince) / holdBothMs) : 0;
    if (raise >= 1 && now - lastEvent > cooldownMs) {
      raiseFired = true;
      lastEvent = now;
      events.push({ type: 'raise' });
    }
    if (raiseBoth >= 1 && now - lastEvent > cooldownMs) {
      bothFired = true;
      lastEvent = now;
      events.push({ type: 'raise-both' });
    }

    // ---- 横に振る（手が胸〜腰の高さにあるときだけ。上げている間は振りとみなさない） ----
    let moving: { x: number; y: number } | undefined;
    for (const w of [L_WRIST, R_WRIST]) {
      const h = hist[w];
      if (!vis(w) || up(w) || lm[w].y > hipY + sw * 0.3) {
        hist[w] = [];
        continue;
      }
      h.push({ t: now, x: lm[w].x, y: lm[w].y });
      while (h.length && now - h[0].t > swipeMs) h.shift();
      if (h.length < 3) continue;
      const dx = h[h.length - 1].x - h[0].x;
      const dy = h[h.length - 1].y - h[0].y;
      if (Math.abs(dx) > sw * 0.4) moving = { x: lm[w].x, y: lm[w].y };
      if (Math.abs(dx) > sw * swipeRatio && Math.abs(dx) > Math.abs(dy) * 1.5 && now - lastEvent > cooldownMs && !raiseSince && !bothSince) {
        lastEvent = now;
        events.push({ type: 'swipe', dir: dx > 0 ? 1 : -1 });
        hist[L_WRIST] = [];
        hist[R_WRIST] = [];
        break;
      }
    }

    // ---- 指さしカーソル：おなかより上に出している手（両方なら、さっきまでの手。なければ高い方） ----
    const shY = (lm[L_SHOULDER].y + lm[R_SHOULDER].y) / 2;
    const shX = (lm[L_SHOULDER].x + lm[R_SHOULDER].x) / 2;
    const active = (w: number) => vis(w) && lm[w].y < (shY + hipY) / 2 + sw * 0.1;
    const cand = [L_WRIST, R_WRIST].filter(active);
    if (!cand.includes(pointerHand)) pointerHand = cand.length ? cand.reduce((a, b) => (lm[a].y < lm[b].y ? a : b)) : 0;
    let pointer: { x: number; y: number } | undefined;
    if (pointerHand) {
      const tip = pointerHand === L_WRIST ? L_INDEX : R_INDEX;
      const pt = vis(tip) ? lm[tip] : lm[pointerHand];
      const B = POINTER_BOX;
      const raw = {
        x: Math.min(1, Math.max(0, (pt.x - (shX - sw * B.left)) / (sw * (B.left + B.right)))),
        y: Math.min(1, Math.max(0, (pt.y - (shY - sw * B.up)) / (sw * (B.up + B.down)))),
      };
      // ぶれを抑える（大きく動いたときはすぐ追いつく）
      if (!pSmooth) pSmooth = raw;
      else {
        const d = Math.hypot(raw.x - pSmooth.x, raw.y - pSmooth.y);
        const k = d > 0.12 ? 0.6 : d > 0.04 ? 0.35 : 0.18;
        pSmooth = { x: pSmooth.x + (raw.x - pSmooth.x) * k, y: pSmooth.y + (raw.y - pSmooth.y) * k };
      }
      pointer = { ...pSmooth };
    } else pSmooth = null;

    const hand = lUp ? lm[L_WRIST] : rUp ? lm[R_WRIST] : moving;
    return { events, view: { person: true, hand: hand && { x: hand.x, y: hand.y }, raise, raiseBoth, pointer } };
  }

  return { update, reset };
}
