// 身振り（カメラ）の判定。Phaser にも DOM にも依存しない純粋なロジック（フレーム列 → 操作）
//
// 「行きたい方向を うでで さす」
//   うえ：手を あたまの うえへ ／ ひだり・みぎ：うでを よこに のばす ／ した：手を おなかの まえで したへ（体のまんなか）
//   手が 体の近く（ふつうに立って うでを下ろしている）のあいだは「入力なし」＝ いまの進む向きのまま
//
// 座標はカメラ画像の 0〜1（鏡像済み）。x と y で縦横比がちがうので x に aspect を掛けてから、肩幅で割って正規化する。
// ぶれ対策：時間ベースのスムージング（EMA）、入るときと出るときで しきい値を変える（ヒステリシス）、
// 今の向きを少し ひいきする、向きが変わるのは 少しのあいだ 同じ判定が続いてから（デバウンス）。
import type { CameraLandmark } from '@bg/types';

export type GDir = 'up' | 'down' | 'left' | 'right';

// MediaPipe Pose の番号
const NOSE = 0;
const L_SH = 11;
const R_SH = 12;
const L_WR = 15;
const R_WR = 16;
const L_IDX = 19;
const R_IDX = 20;
const L_HIP = 23;
const R_HIP = 24;

export interface Vec {
  x: number;
  y: number;
}

export interface PointerOut {
  dir: GDir | null; // いま さしている向き（確定済み）。null は入力なし
  seen: boolean; // 人が映っている
  // 表示用（カメラ画像の 0〜1 座標、鏡像済み）
  hands: (Vec & { active: boolean })[];
  chest: Vec | null;
  sw: number; // 肩幅（画像の x 単位）
}

export interface PointerOptions {
  smoothMs?: number; // EMA の時定数
  enterMs?: number; // 新しい向きに切り替わるまで（同じ判定が続く時間）
  releaseMs?: number; // 「入力なし」になるまで
  lostMs?: number; // 人が見えなくなってから リセットするまで
}

interface Zone {
  dir: GDir;
  score: number; // 大きいほど はっきり
}

// 1つの手の判定。v は胸（両肩のまんなか）から手への ベクトル（肩幅単位、y は下向き）
// cur は今の向き（ひいき＆ゆるい しきい値＝ヒステリシス）
export function classifyHand(v: Vec, cur: GDir | null, noseDy: number): Zone | null {
  const out = Math.max(0, Math.abs(v.x) - 0.5); // 肩より外へ どれだけ出ているか
  const up = -v.y; // 胸より どれだけ上か
  const best: Zone[] = [];
  // うえ：顔より上まで手を上げる（入る -0.85 ／ 出る -0.6）。ななめ上は 縦と横の大きいほう
  const upTh = cur === 'up' ? 0.6 : Math.max(0.85, -noseDy + 0.3);
  if (up > upTh && up > out * (cur === 'up' ? 0.7 : 1.05)) best.push({ dir: 'up', score: up - upTh + (cur === 'up' ? 0.3 : 0) });
  // ひだり／みぎ：うでを よこに のばす（肩から外へ 入る 0.6 ／ 出る 0.4）。腰より下に たれた手は数えない
  const sideDir: GDir = v.x < 0 ? 'left' : 'right';
  const sideTh = cur === sideDir ? 0.4 : 0.6;
  const lowTh = cur === sideDir ? 1.25 : 1.05;
  if (out > sideTh && v.y < lowTh && out > up * (cur === sideDir ? 0.7 : 1.05))
    best.push({ dir: sideDir, score: out - sideTh + (cur === sideDir ? 0.3 : 0) });
  // した：体の まんなかで 手を下へ（ふつうに下ろした手は 体の よこなので 数えない）
  const midTh = cur === 'down' ? 0.42 : 0.3;
  const downTh = cur === 'down' ? 0.75 : 0.95;
  if (Math.abs(v.x) < midTh && v.y > downTh) best.push({ dir: 'down', score: (midTh - Math.abs(v.x)) * 2 + (cur === 'down' ? 0.3 : 0) });
  if (!best.length) return null;
  best.sort((a, b) => b.score - a.score);
  return best[0];
}

const vis = (p: CameraLandmark | undefined) => !!p && p.visibility > 0.5;

export function createPointer(opts: PointerOptions = {}) {
  // 2026-11-26 カメラ側で One Euro Filter がかかるようになり 止まった手の震えが約1/4 になったので、
  // ゲーム側の ならし（70→45ms）と 確定までの時間（90→70ms）を短くして 反応を速くした（ヒステリシスは そのまま）
  const smoothMs = opts.smoothMs ?? 45;
  const enterMs = opts.enterMs ?? 70;
  const releaseMs = opts.releaseMs ?? 160;
  const lostMs = opts.lostMs ?? 400;

  let dir: GDir | null = null;
  let cand: GDir | null = null;
  let candMs = 0;
  let lost = 1e9;
  let chest: Vec | null = null;
  let sw = 0;
  const hands: (Vec | null)[] = [null, null];

  const ema = (prev: Vec | null, next: Vec, a: number): Vec => (prev ? { x: prev.x + (next.x - prev.x) * a, y: prev.y + (next.y - prev.y) * a } : { ...next });

  function reset() {
    dir = null;
    cand = null;
    candMs = 0;
    chest = null;
    sw = 0;
    hands[0] = hands[1] = null;
  }

  // lm：そのフレームの ランドマーク（人がいなければ undefined）。dtMs：前回からの時間。aspect：画像の 横/縦
  function update(lm: CameraLandmark[] | undefined, dtMs: number, aspect = 16 / 9): PointerOut {
    const a = 1 - Math.exp(-Math.max(0, dtMs) / smoothMs);
    const ok = !!lm && vis(lm[L_SH]) && vis(lm[R_SH]);
    if (!ok) {
      lost += dtMs;
      if (lost > lostMs) reset();
      return { dir, seen: false, hands: [], chest, sw };
    }
    lost = 0;
    const l = lm!;
    const c = { x: (l[L_SH].x + l[R_SH].x) / 2, y: (l[L_SH].y + l[R_SH].y) / 2 };
    const swNow = Math.hypot((l[L_SH].x - l[R_SH].x) * aspect, l[L_SH].y - l[R_SH].y);
    chest = ema(chest, c, a);
    sw = sw ? sw + (Math.max(0.04, swNow) - sw) * a : Math.max(0.04, swNow);
    const S = sw; // 肩幅（aspect 補正後の単位）
    const noseDy = vis(l[NOSE]) ? (l[NOSE].y - chest.y) / S : -0.55;

    // 手の位置：人差し指が見えれば指、なければ手首
    const raw: (Vec | null)[] = [L_WR, R_WR].map((wr, i) => {
      const idx = i === 0 ? L_IDX : R_IDX;
      if (vis(l[idx])) return { x: l[idx].x, y: l[idx].y };
      if (vis(l[wr])) return { x: l[wr].x, y: l[wr].y };
      return null;
    });
    for (let i = 0; i < 2; i++) {
      const r = raw[i];
      hands[i] = r ? ema(hands[i], r, a) : null;
    }
    const vecs = hands.map((h) => (h ? { x: ((h.x - chest!.x) * aspect) / S, y: (h.y - chest!.y) / S } : null));
    // 両手を 体の前で 組んでいる（手が くっついている）ときは「した」にしない
    const clasped = !!(vecs[0] && vecs[1] && Math.hypot(vecs[0].x - vecs[1].x, vecs[0].y - vecs[1].y) < 0.45);
    let zone: Zone | null = null;
    let activeIdx = -1;
    vecs.forEach((v, i) => {
      if (!v) return;
      const z = classifyHand(v, dir, noseDy);
      if (!z || (z.dir === 'down' && clasped)) return;
      if (!zone || z.score > zone.score) {
        zone = z;
        activeIdx = i;
      }
    });
    const found = (zone as Zone | null)?.dir ?? null;

    // デバウンス：同じ判定が しばらく続いたら確定
    if (found === dir) {
      cand = null;
      candMs = 0;
    } else {
      if (found !== cand) {
        cand = found;
        candMs = 0;
      }
      candMs += dtMs;
      if (candMs >= (found ? enterMs : releaseMs)) {
        dir = found;
        cand = null;
        candMs = 0;
      }
    }
    return {
      dir,
      seen: true,
      hands: hands.flatMap((h, i) => (h ? [{ x: h.x, y: h.y, active: i === activeIdx && !!dir }] : [])),
      chest,
      sw,
    };
  }

  return { update, reset, get dir() { return dir; } };
}

export type Pointer = ReturnType<typeof createPointer>;

// 「その向きを しばらく さしつづけたら 決定」（メニュー用のためゲージ）。
// reset() したときに すでに さしていた向きは、いちど下ろす（か別の向きにする）まで ためない（画面が変わった直後の 誤決定を防ぐ）
export function createHold(holdMs: (d: GDir) => number | null) {
  let cur: GDir | null = null;
  let ms = 0;
  let blocked: GDir | null = null;
  return {
    reset(now: GDir | null) {
      cur = null;
      ms = 0;
      blocked = now;
    },
    // 決定したら その向きを返す
    update(d: GDir | null, dtMs: number): GDir | null {
      if (d !== blocked) blocked = null;
      const need = d && d !== blocked ? holdMs(d) : null;
      if (!d || need === null) {
        cur = null;
        ms = 0;
        return null;
      }
      if (d !== cur) {
        cur = d;
        ms = 0;
      }
      ms += dtMs;
      if (ms >= need) {
        blocked = d; // 下ろすまで 次は ためない
        cur = null;
        ms = 0;
        return d;
      }
      return null;
    },
    progress(d: GDir): number {
      if (cur !== d) return 0;
      const need = holdMs(d);
      return need ? Math.min(1, ms / need) : 0;
    },
  };
}
export type Hold = ReturnType<typeof createHold>;

// ---- 合成ランドマーク（開発時の確認・テスト用）----
// 立っている人の 33点を作る。arms でそれぞれの手の位置を 胸からの肩幅単位で指定（null＝下ろしている）
export function synthPose(arms: { left?: Vec | null; right?: Vec | null } = {}, cx = 0.5, sw = 0.16, aspect = 16 / 9): CameraLandmark[] {
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: 0.5, visibility: 0.9 }));
  const swy = sw * aspect; // y 方向の肩幅（画像単位）
  const chestY = 0.42;
  const P = (dx: number, dy: number): CameraLandmark => ({ x: cx + (dx * sw), y: chestY + dy * swy, visibility: 0.95 });
  lm[NOSE] = P(0, -0.6);
  lm[L_SH] = P(-0.5, 0);
  lm[R_SH] = P(0.5, 0);
  lm[L_HIP] = P(-0.35, 1.5);
  lm[R_HIP] = P(0.35, 1.5);
  lm[25] = P(-0.35, 2.4); // ひざ
  lm[26] = P(0.35, 2.4);
  const rest = { left: { x: -0.65, y: 1.55 }, right: { x: 0.65, y: 1.55 } };
  const lh = arms.left ?? rest.left;
  const rh = arms.right ?? rest.right;
  lm[13] = P((-0.5 + lh.x) / 2 - 0.05, lh.y / 2); // ひじ（だいたい）
  lm[14] = P((0.5 + rh.x) / 2 + 0.05, rh.y / 2);
  lm[L_WR] = P(lh.x * 0.94 + -0.5 * 0.06, lh.y * 0.94);
  lm[R_WR] = P(rh.x * 0.94 + 0.5 * 0.06, rh.y * 0.94);
  lm[L_IDX] = P(lh.x, lh.y);
  lm[R_IDX] = P(rh.x, rh.y);
  return lm;
}

// 向き → 合成のうで（この向きを さしている人）
export function synthPoint(d: GDir | null): { left?: Vec | null; right?: Vec | null } {
  switch (d) {
    case 'up':
      return { right: { x: 0.7, y: -1.7 } };
    case 'left':
      return { left: { x: -2.1, y: 0.05 } };
    case 'right':
      return { right: { x: 2.1, y: 0.05 } };
    case 'down':
      return { right: { x: 0.1, y: 1.35 } };
    default:
      return {};
  }
}
