// ポーズの きまり（純粋な関数・データ。Phaser も DOM も使わない）
//
// 角度のきまり（画面の上で。鏡像なので、プレイヤーは「かがみ」のように まねる）
//   0 = まっすぐ下、90 = 外がわ（からだから はなれる方向）、180 = まっすぐ上、マイナス = 内がわ
//   左右どちらの うでも「外がわ＝プラス」なので、左右対称のポーズは同じ数で書ける
// からだの寸法は「肩幅 = 1」の単位（u）。首（肩の まんなか）が原点、y は下がプラス
import type { InputAction } from '@bg/types';

export type Side = 'l' | 'r'; // 画面の左・右
export type Leg = 'down' | 'up' | 'any';

export interface Arms {
  lu: number; // 左の上うで（肩→ひじ）
  lf: number; // 左の前うで（ひじ→手首）
  ru: number;
  rf: number;
}

export interface PoseDef {
  id: string;
  name: string; // 画面に出す名前（ひらがな多め）
  arms: Arms | null; // null = うでは どうでもよい（しゃがみ）
  legs: { l: Leg; r: Leg };
  crouch: boolean;
  level: 0 | 1 | 2; // むずかしさ
  key?: InputAction; // キーボードで えらぶ キー（無いポーズはカメラのときだけ出る）
  mirror?: string; // 左右はんたいの ポーズの id
}

const STAND = { l: 'down', r: 'down' } as const;

export const POSES: PoseDef[] = [
  { id: 'banzai', name: 'ばんざい', arms: { lu: 155, lf: 168, ru: 155, rf: 168 }, legs: STAND, crouch: false, level: 0, key: 'up' },
  { id: 'tee', name: 'Tの じ', arms: { lu: 90, lf: 90, ru: 90, rf: 90 }, legs: STAND, crouch: false, level: 0, key: 'ok' },
  { id: 'handL', name: 'かたて あげ', arms: { lu: 165, lf: 175, ru: 12, rf: 5 }, legs: STAND, crouch: false, level: 0, key: 'left', mirror: 'handR' },
  { id: 'handR', name: 'かたて あげ', arms: { lu: 12, lf: 5, ru: 165, rf: 175 }, legs: STAND, crouch: false, level: 0, key: 'right', mirror: 'handL' },
  { id: 'crouch', name: 'しゃがむ', arms: null, legs: { l: 'any', r: 'any' }, crouch: true, level: 1, key: 'down' },
  { id: 'guts', name: 'ムキムキ', arms: { lu: 90, lf: 178, ru: 90, rf: 178 }, legs: STAND, crouch: false, level: 1 },
  { id: 'diagL', name: 'ななめ', arms: { lu: 135, lf: 135, ru: 40, rf: 40 }, legs: STAND, crouch: false, level: 1, mirror: 'diagR' },
  { id: 'diagR', name: 'ななめ', arms: { lu: 40, lf: 40, ru: 135, rf: 135 }, legs: STAND, crouch: false, level: 1, mirror: 'diagL' },
  { id: 'legL', name: 'かたあし', arms: { lu: 90, lf: 90, ru: 90, rf: 90 }, legs: { l: 'up', r: 'down' }, crouch: false, level: 2, mirror: 'legR' },
  { id: 'legR', name: 'かたあし', arms: { lu: 90, lf: 90, ru: 90, rf: 90 }, legs: { l: 'down', r: 'up' }, crouch: false, level: 2, mirror: 'legL' },
  { id: 'head', name: 'あたまに て', arms: { lu: 130, lf: -130, ru: 130, rf: -130 }, legs: STAND, crouch: false, level: 2 },
  { id: 'gutsL', name: 'ガッツポーズ', arms: { lu: 90, lf: 178, ru: 12, rf: 5 }, legs: STAND, crouch: false, level: 2, mirror: 'gutsR' },
  { id: 'gutsR', name: 'ガッツポーズ', arms: { lu: 12, lf: 5, ru: 90, rf: 178 }, legs: STAND, crouch: false, level: 2, mirror: 'gutsL' },
];

export const POSE: Record<string, PoseDef> = Object.fromEntries(POSES.map((p) => [p.id, p]));
export const KEY_POSE: Partial<Record<InputAction, string>> = Object.fromEntries(POSES.filter((p) => p.key).map((p) => [p.key!, p.id]));

// ---- からだの寸法（u）----
export const BODY = {
  headY: -0.95,
  headR: 0.44,
  shoulderX: 0.5,
  upper: 0.8,
  fore: 0.74,
  hipX: 0.3,
  hipY: 1.55,
  thigh: 0.95,
  shin: 0.95,
  crouchDrop: 1.15, // しゃがむと上半身が これだけ下がる
};

export interface Pt {
  x: number;
  y: number;
}

/** 体の形（関節の位置）。描くときも、穴を あけるときも、これを使う */
export interface Skeleton {
  head: Pt;
  neck: Pt;
  ls: Pt; // 肩
  rs: Pt;
  le: Pt; // ひじ
  re: Pt;
  lw: Pt; // 手首
  rw: Pt;
  lh: Pt; // 腰
  rh: Pt;
  lk: Pt; // ひざ
  rk: Pt;
  la: Pt; // 足首
  ra: Pt;
}

/** 角度（外がわプラス）の方向ベクトル。side が l なら外＝左（-x） */
export function dirOf(angle: number, side: Side): Pt {
  const a = (angle * Math.PI) / 180;
  const out = Math.sin(a);
  return { x: side === 'l' ? -out : out, y: Math.cos(a) };
}

/** 方向ベクトル → 角度（外がわプラス、-180〜180） */
export function angleOf(dx: number, dy: number, side: Side): number {
  const out = side === 'l' ? -dx : dx;
  return (Math.atan2(out, dy) * 180) / Math.PI;
}

/** 2つの角度の ちがい（0〜180） */
export function angDist(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

const add = (p: Pt, d: Pt, k: number): Pt => ({ x: p.x + d.x * k, y: p.y + d.y * k });

export interface BodyState {
  arms: Arms;
  legs: { l: 'down' | 'up'; r: 'down' | 'up' };
  crouch: number; // 0〜1
}

/** うでの角度・足・しゃがみ → 関節の位置 */
export function skeletonOf(b: BodyState): Skeleton {
  const B = BODY;
  const drop = B.crouchDrop * b.crouch;
  const neck = { x: 0, y: drop };
  const ls = { x: -B.shoulderX, y: drop };
  const rs = { x: B.shoulderX, y: drop };
  const le = add(ls, dirOf(b.arms.lu, 'l'), B.upper);
  const re = add(rs, dirOf(b.arms.ru, 'r'), B.upper);
  const lw = add(le, dirOf(b.arms.lf, 'l'), B.fore);
  const rw = add(re, dirOf(b.arms.rf, 'r'), B.fore);
  const lh = { x: -B.hipX, y: B.hipY + drop };
  const rh = { x: B.hipX, y: B.hipY + drop };
  const footY = B.hipY + B.thigh + B.shin;
  const leg = (h: Pt, side: Side, up: boolean) => {
    if (b.crouch > 0.01 && !up) {
      // しゃがみ：ひざを外へ、足首は床のまま
      const a = { x: h.x + (side === 'l' ? -0.32 : 0.32), y: footY };
      const k = { x: h.x + (side === 'l' ? -0.75 : 0.75) * b.crouch + (side === 'l' ? -0.06 : 0.06), y: (h.y + a.y) / 2 + (1 - b.crouch) * 0.05 };
      return { k, a };
    }
    if (up) {
      // かたあし：ひざを外がわに高く、足首は ひざの下
      const k = add(h, dirOf(68, side), B.thigh);
      const a = add(k, dirOf(-8, side), B.shin * 0.9);
      return { k, a };
    }
    const k = add(h, dirOf(6, side), B.thigh);
    const a = add(k, dirOf(0, side), B.shin);
    return { k, a };
  };
  const L = leg(lh, 'l', b.legs.l === 'up');
  const R = leg(rh, 'r', b.legs.r === 'up');
  return { head: { x: 0, y: B.headY + drop }, neck, ls, rs, le, re, lw, rw, lh, rh, lk: L.k, rk: R.k, la: L.a, ra: R.a };
}

/** 穴の形（ポーズ）→ 体の状態。うでが「どうでもよい」ポーズは ひざに手 */
export function bodyOfPose(p: PoseDef): BodyState {
  return {
    arms: p.arms ?? { lu: 28, lf: -18, ru: 28, rf: -18 },
    legs: { l: p.legs.l === 'up' ? 'up' : 'down', r: p.legs.r === 'up' ? 'up' : 'down' },
    crouch: p.crouch ? 1 : 0,
  };
}

export const NEUTRAL: BodyState = { arms: { lu: 10, lf: 4, ru: 10, rf: 4 }, legs: { l: 'down', r: 'down' }, crouch: 0 };

// ---- くらべる ----
export type LimbKey = 'lu' | 'lf' | 'ru' | 'rf' | 'll' | 'rl' | 'crouch';
export type LimbStatus = 'perfect' | 'ok' | 'bad' | 'free';

export interface MatchResult {
  ok: boolean; // くぐれる
  perfect: boolean; // ぴったり
  score: number; // 0〜1（ゲージ用）
  limbs: Record<LimbKey, LimbStatus>;
}

export interface MatchTol {
  ok: number; // 角度のずれ（度）。これ以内なら OK
  perfect: number; // これ以内なら パーフェクト
  forearmBonus: number; // 前うでは ずれやすいので少しゆるく
}

export const DEFAULT_TOL: MatchTol = { ok: 42, perfect: 20, forearmBonus: 10 };

/**
 * いまの体（measured）と穴のポーズ（target）を くらべる。
 * legsKnown=false（足が映っていない）のときは足の判定を「合格」にする（カメラに近い子ども向け）
 */
export function matchPose(m: BodyState, target: PoseDef, legsKnown = true, tol: MatchTol = DEFAULT_TOL): MatchResult {
  const limbs: Record<LimbKey, LimbStatus> = { lu: 'free', lf: 'free', ru: 'free', rf: 'free', ll: 'free', rl: 'free', crouch: 'free' };
  let worst = 0; // 0〜1 のずれ
  let allOk = true;
  let allPerfect = true;
  if (target.arms) {
    for (const k of ['lu', 'lf', 'ru', 'rf'] as const) {
      const extra = k.endsWith('f') ? tol.forearmBonus : 0;
      const d = angDist(m.arms[k], target.arms[k]);
      const st: LimbStatus = d <= tol.perfect + extra ? 'perfect' : d <= tol.ok + extra ? 'ok' : 'bad';
      limbs[k] = st;
      if (st === 'bad') allOk = false;
      if (st !== 'perfect') allPerfect = false;
      worst = Math.max(worst, Math.min(1, d / (tol.ok + extra) / 1.6));
    }
  }
  // 足
  if (!target.crouch) {
    for (const side of ['l', 'r'] as const) {
      const want = target.legs[side];
      if (want === 'any') continue;
      const key = side === 'l' ? 'll' : 'rl';
      const good = !legsKnown || m.legs[side] === want;
      limbs[key] = good ? 'perfect' : 'bad';
      if (!good) {
        allOk = false;
        allPerfect = false;
        worst = Math.max(worst, 0.8);
      }
    }
    // 立つポーズで しゃがんでいたら ×
    if (m.crouch > 0.6) {
      limbs.crouch = 'bad';
      allOk = false;
      allPerfect = false;
      worst = Math.max(worst, 0.8);
    }
  } else {
    const st: LimbStatus = m.crouch >= 0.85 ? 'perfect' : m.crouch >= 0.55 ? 'ok' : 'bad';
    limbs.crouch = st;
    limbs.ll = limbs.rl = st;
    if (st === 'bad') allOk = false;
    if (st !== 'perfect') allPerfect = false;
    worst = Math.max(worst, 1 - Math.min(1, m.crouch / 0.85));
  }
  return { ok: allOk, perfect: allOk && allPerfect, score: 1 - worst, limbs };
}

/** 左右はんたいの ポーズ（無ければ そのまま） */
export function mirrorOf(p: PoseDef): PoseDef {
  return p.mirror ? POSE[p.mirror] : p;
}
