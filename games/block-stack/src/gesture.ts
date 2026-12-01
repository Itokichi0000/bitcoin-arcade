// カメラの身振り → 「おとす！」の合図（純粋な関数。three も DOM も使わない）
//
// 合図は2種類。どちらでもよい（子どもは やりやすいほうで）
// - ばんざい：両手首が肩より上（肩幅で正規化）。片手でも、あたまより ずっと上なら OK（ゆるく）
//   一度 合図したら、手を肩の下まで おろすまで次の ばんざい は出ない（ヒステリシス）
// - てを たたく：両手首が「はなれている（肩幅×CLAP_OUT 以上）」→「くっつく（肩幅×CLAP_IN 以下）」になった瞬間
//   はなれてから CLAP_ARM 秒以内に くっつけば 1回。もう一度は、また はなしてから
// - どちらも、最後の合図から COOLDOWN 秒は出ない（連続入力の誤爆防止）
// - 映りはじめ SETTLE 秒は合図を出さない。見失っても LOST 秒は「いる」ことにする
// 速さ優先：位置は なめらかにしない（MediaPipe の出力そのまま）。かわりにヒステリシスで ブレを吸収する
import type { CameraFrame, CameraLandmark } from '@bg/types';

export const G = {
  VIS: 0.45, // これより見えていない点は使わない
  UP_IN: 0.05, // 手首が「肩 − 肩幅×これ」より上で あがった（新しいカメラは ぶれが少ないので 早めに とる）
  UP_OUT: 0.25, // 手首が「肩 ＋ 肩幅×これ」より下で おりた（両手とも）
  ELBOW_UP: 0.25, // 手首が見えないとき：ひじが「肩 − 肩幅×これ」より上なら その手は あがった
  ONE_HAND_UP: 0.55, // 片手だけでも「鼻 − 肩幅×これ」より上なら ばんざい あつかい
  CLAP_IN: 0.5, // 両手首の きょり ÷ 肩幅 がこれ以下で くっついた
  CLAP_OUT: 0.78, // これ以上で はなれた（ふつうの はくしゅの ひらき。0.95 だと小さな はくしゅを とりこぼした）
  CLAP_ARM: 0.9, // はなれてから この秒数以内に くっつけば たたいた
  COOLDOWN: 0.3, // 合図の あいだは最低これだけあける（秒）
  SCALE_TAU: 0.5, // 肩幅のなめらかさ（秒）
  LOST: 0.5,
  SETTLE: 0.3,
};

export type Trigger = 'banzai' | 'clap' | null;

export interface GestureState {
  present: boolean;
  lostT: number;
  seenT: number;
  t: number;
  scale: number;
  up: boolean; // いま ばんざい中
  upReady: boolean; // 次の ばんざい を出せる（おろした）
  apartAt: number; // 最後に手が はなれていた時刻
  clapReady: boolean; // 次の てを たたく を出せる（はなした）
  lastFire: number;
  lift: number; // 手の高さ 0（下）〜1（ばんざい）表示用
  handDist: number; // 両手の きょり ÷ 肩幅（表示用。見えないときは 9）
  wrists: ({ x: number; y: number } | null)[]; // 表示用（左・右）
  last: Trigger; // このフレームの合図
}

export function initGesture(): GestureState {
  return { present: false, lostT: 99, seenT: 0, t: 0, scale: 0.15, up: false, upReady: true, apartAt: -99, clapReady: true, lastFire: -99, lift: 0, handDist: 9, wrists: [null, null], last: null };
}

const ok = (p: CameraLandmark | undefined): p is CameraLandmark => !!p && p.visibility > G.VIS && Number.isFinite(p.x) && Number.isFinite(p.y);

/** カメラの1フレームぶん進める（state を書きかえる）。合図が出たら s.last に入る */
export function stepGesture(s: GestureState, f: CameraFrame | null, dt: number): GestureState {
  dt = Math.min(Math.max(dt, 0.001), 0.25);
  s.t += dt;
  s.last = null;
  const lm = f?.person?.landmarks;
  if (!lm || !ok(lm[11]) || !ok(lm[12])) {
    s.lostT += dt;
    s.seenT = 0;
    s.wrists = [null, null];
    s.lift = Math.max(0, s.lift - dt * 3);
    s.handDist = 9;
    if (s.lostT > G.LOST) {
      s.present = false;
      s.up = false;
      s.upReady = true;
      s.clapReady = true;
    }
    return s;
  }
  s.present = true;
  s.lostT = 0;
  s.seenT += dt;
  const ls = lm[11];
  const rs = lm[12];
  let size = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  if (ok(lm[23]) && ok(lm[24])) {
    const torso = Math.hypot((ls.x + rs.x - lm[23].x - lm[24].x) / 2, (ls.y + rs.y - lm[23].y - lm[24].y) / 2);
    size = Math.max(size, torso * 0.55);
  }
  size = Math.max(size, 0.03);
  s.scale = s.seenT <= dt ? size : s.scale + (size - s.scale) * (1 - Math.exp(-dt / G.SCALE_TAU));
  const sc = s.scale;
  const shoulderY = (ls.y + rs.y) / 2;
  const noseY = ok(lm[0]) ? lm[0].y : shoulderY - sc * 0.9;
  // 手首（見えなければ人差し指）
  const pick = (a: number, b: number) => (ok(lm[a]) ? lm[a] : ok(lm[b]) ? lm[b] : null);
  const wl = pick(15, 19);
  const wr = pick(16, 20);
  s.wrists = [wl ? { x: wl.x, y: wl.y } : null, wr ? { x: wr.x, y: wr.y } : null];
  const settled = s.seenT > G.SETTLE;
  const cool = s.t - s.lastFire >= G.COOLDOWN;

  // ---- ばんざい ----
  // 手首が見えない（画面の上に はみだした）ときは ひじで代わりに見る：ひじが肩より上なら 手は もっと上
  const el = ok(lm[13]) ? lm[13] : null;
  const er = ok(lm[14]) ? lm[14] : null;
  const sideUp = (w: CameraLandmark | null, e: CameraLandmark | null) =>
    w ? w.y < shoulderY - sc * G.UP_IN : !!e && e.y < shoulderY - sc * G.ELBOW_UP;
  const ys = [wl, wr].filter((p): p is CameraLandmark => !!p).map((p) => p.y);
  // ひじだけ見えている手は「手首は ひじの 肩幅1つぶん上」とみなす（表示とおろした判定用）
  if (!wl && el && el.y < shoulderY) ys.push(el.y - sc);
  if (!wr && er && er.y < shoulderY) ys.push(er.y - sc);
  const bothUp = sideUp(wl, el) && sideUp(wr, er);
  const oneHigh = ys.some((y) => y < noseY - sc * G.ONE_HAND_UP);
  const allDown = ys.length > 0 && ys.every((y) => y > shoulderY + sc * G.UP_OUT);
  const hi = ys.length ? Math.min(...ys) : shoulderY + sc * 2;
  s.lift = Math.min(1, Math.max(0, (shoulderY + sc * 1.2 - hi) / (sc * 1.4)));
  const wasUp = s.up;
  if (!s.up && (bothUp || oneHigh)) s.up = true;
  else if (s.up && allDown) s.up = false;
  if (!s.up && (allDown || ys.length === 0)) s.upReady = true;

  // ---- てを たたく ----
  let fired: Trigger = null;
  if (wl && wr) {
    const d = Math.hypot(wl.x - wr.x, wl.y - wr.y) / sc;
    s.handDist = d;
    if (d >= G.CLAP_OUT) {
      s.apartAt = s.t;
      s.clapReady = true;
    } else if (d <= G.CLAP_IN && s.clapReady && s.t - s.apartAt <= G.CLAP_ARM && settled && cool) {
      fired = 'clap';
      s.clapReady = false;
    }
  } else s.handDist = 9;

  if (!fired && s.up && !wasUp && s.upReady && settled && cool) {
    fired = 'banzai';
    s.upReady = false;
  }
  // 上げたまま（クールダウン中に上がった等）は、おろすまで出さない
  if (s.up) s.upReady = false;
  if (fired) {
    s.lastFire = s.t;
    s.last = fired;
    // ばんざいの とちゅうで手が近づいても 2回にならないように
    if (fired === 'banzai') s.clapReady = false;
    if (fired === 'clap') s.upReady = s.upReady && !s.up;
  }
  return s;
}
