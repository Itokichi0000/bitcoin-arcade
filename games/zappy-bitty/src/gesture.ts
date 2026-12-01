// 身振り（カメラ）で羽ばたく判定。フレームの列 → 操作 の純粋な関数だけを置く（DOM・Phaser・カメラに触らない）。
// 身振り：両腕（片腕でもよい）を鳥の羽のように「ばさっ」と振り下ろすと 1 回羽ばたく。
//  - 手首が「肩の高さ（ARM_LINE）」より上にあると、その腕は「かまえ」状態
//  - かまえから、手首が FIRE_LINE（肩より下）まで MAX_STROKE_MS 以内に下がったら羽ばたき 1 回
//    （ゆっくり下ろしたときは反応しない＝ふだんの動きでの誤動作を防ぐ）
//  - 羽ばたいたら両腕とも「かまえ」を解く。もう一度肩の高さまで上げると次の羽ばたき（ヒステリシス）
//  - 高さは肩幅で割った値（rel）で見るので、カメラからの距離や背の高さによらない
// コンティニュー用に「りょうてを あげる」（両手首が肩より上・HANDS_UP_LINE）を続けた時間も出す。
import type { CameraLandmark } from '@bg/types';

// MediaPipe Pose の番号（左右は体の左右。画面は鏡像だが、同じ側の肩と手首を組にするだけなので関係ない）
export const LM = {
  nose: 0,
  lShoulder: 11,
  rShoulder: 12,
  lElbow: 13,
  rElbow: 14,
  lWrist: 15,
  rWrist: 16,
  lHip: 23,
  rHip: 24,
} as const;

export interface FlapOptions {
  armLine: number; // rel がこれ以下（＝手首が肩の高さ付近より上）で「かまえ」
  fireLine: number; // かまえから rel がこれ以上まで下がったら羽ばたき
  maxStrokeMs: number; // かまえの線を出てから fireLine までの時間の上限（＝速さのしきい値）
  cooldownMs: number; // 両腕がずれて2回にならないよう、羽ばたきの最短間隔
  handsUpLine: number; // 両手首の rel がこれ以下で「りょうてを あげた」
  minVisibility: number;
  smoothMs: number; // rel をなめらかにする時定数（ミリ秒。fps によらず同じ効き方）
}

export const DEFAULT_FLAP: FlapOptions = {
  armLine: 0.1,
  fireLine: 0.65,
  maxStrokeMs: 240,
  cooldownMs: 140,
  handsUpLine: -0.6,
  minVisibility: 0.4,
  smoothMs: 10, // 11/26 からカメラ側でもならす（One Euro）ので小さく。25→10 で振り下ろしの反応が最大 30ms 早い（scratchpad u-zappy/flapsim.ts）
};

export interface ArmState {
  rel: number | null; // 手首の高さ（肩から下向きを＋、肩幅で割った値）。見えないときは null
  armed: boolean; // かまえ中
}

export interface FlapOutput {
  flap: boolean; // このフレームで羽ばたいた
  arms: [ArmState, ArmState]; // [左, 右]（体の左右）
  handsUpMs: number; // 両手を上げ続けている時間（0 なら上げていない）
  shoulderW: number;
}

export interface FlapDetector {
  step(t: number, landmarks: CameraLandmark[] | null | undefined): FlapOutput;
  reset(): void;
}

const ARMS = [
  [LM.lShoulder, LM.lWrist],
  [LM.rShoulder, LM.rWrist],
] as const;

export function createFlapDetector(opts: Partial<FlapOptions> = {}): FlapDetector {
  const o = { ...DEFAULT_FLAP, ...opts };
  let sw = 0; // 肩幅（なめらかにしたもの）
  const rel: (number | null)[] = [null, null];
  const armed = [false, false];
  const aboveAt = [0, 0]; // 最後にかまえの線より上にいた時刻
  let lastFlap = -Infinity;
  let lastT = 0;
  let upSince = 0;

  const empty = (): FlapOutput => ({
    flap: false,
    arms: [
      { rel: null, armed: false },
      { rel: null, armed: false },
    ],
    handsUpMs: 0,
    shoulderW: sw,
  });

  function reset() {
    sw = 0;
    rel[0] = rel[1] = null;
    armed[0] = armed[1] = false;
    upSince = 0;
  }

  function step(t: number, lm: CameraLandmark[] | null | undefined): FlapOutput {
    if (!lm || lm.length < 25) {
      reset();
      return empty();
    }
    const ls = lm[LM.lShoulder];
    const rs = lm[LM.rShoulder];
    if (ls.visibility < o.minVisibility || rs.visibility < o.minVisibility) {
      rel[0] = rel[1] = null;
      armed[0] = armed[1] = false;
      upSince = 0;
      return empty();
    }
    // 肩幅。横を向くと肩幅が縮んで敏感になりすぎるので、胴の長さの半分を下限にする
    let w = Math.abs(ls.x - rs.x);
    const lh = lm[LM.lHip];
    const rh = lm[LM.rHip];
    if (lh.visibility >= o.minVisibility && rh.visibility >= o.minVisibility) {
      const torso = Math.abs((lh.y + rh.y) / 2 - (ls.y + rs.y) / 2);
      w = Math.max(w, torso * 0.5);
    }
    w = Math.max(w, 0.03);
    sw = sw === 0 ? w : sw * 0.8 + w * 0.2;
    const k = 1 - Math.exp(-Math.max(1, t - lastT) / o.smoothMs);
    lastT = t;

    let flap = false;
    for (let i = 0; i < 2; i++) {
      const [si, wi] = ARMS[i];
      const s = lm[si];
      const wr = lm[wi];
      if (wr.visibility < o.minVisibility) {
        rel[i] = null;
        armed[i] = false;
        continue;
      }
      const raw = (wr.y - s.y) / sw;
      const r = rel[i] === null ? raw : rel[i]! + (raw - rel[i]!) * k;
      rel[i] = r;
      // かまえは生の値でも見る（fps が低いと上げた瞬間が1フレームしかないことがある）。羽ばたきはなめらかな値で
      if (Math.min(r, raw) <= o.armLine) {
        armed[i] = true;
        aboveAt[i] = t;
      } else if (armed[i]) {
        if (t - aboveAt[i] > o.maxStrokeMs) armed[i] = false; // ゆっくり下ろした
        else if (r >= o.fireLine) {
          armed[i] = false;
          if (t - lastFlap >= o.cooldownMs) flap = true;
        }
      }
    }
    if (flap) {
      lastFlap = t;
      armed[0] = armed[1] = false; // 両腕いっしょに振っても 1 回
    }

    const up = rel[0] !== null && rel[1] !== null && rel[0] <= o.handsUpLine && rel[1] <= o.handsUpLine;
    if (up) {
      if (!upSince) upSince = t || 1e-6;
    } else upSince = 0;

    return {
      flap,
      arms: [
        { rel: rel[0], armed: armed[0] },
        { rel: rel[1], armed: armed[1] },
      ],
      handsUpMs: upSince ? t - upSince : 0,
      shoulderW: sw,
    };
  }

  return { step, reset };
}

/**
 * 確かめ用の合成ポーズ（33点）。腕の角度は度で、0＝真横・＋90＝真下・－90＝真上。
 * cx, cy は肩の中点、size は肩幅（画面の幅に対する割合）。鏡像かどうかは判定に関係しない。
 */
export function synthPose(armL: number, armR: number, cx = 0.5, cy = 0.4, size = 0.16): CameraLandmark[] {
  const lm: CameraLandmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: cy, visibility: 0.95 }));
  const half = size / 2;
  const upper = size * 0.75; // 上腕
  const fore = size * 0.7; // 前腕
  const set = (i: number, x: number, y: number) => (lm[i] = { x, y, visibility: 0.95 });
  set(LM.nose, cx, cy - size * 0.75);
  for (const [side, deg, si, ei, wi] of [
    [-1, armL, LM.lShoulder, LM.lElbow, LM.lWrist],
    [1, armR, LM.rShoulder, LM.rElbow, LM.rWrist],
  ] as const) {
    const a = (deg * Math.PI) / 180;
    const sx = cx + side * half;
    set(si, sx, cy);
    const ex = sx + side * Math.cos(a) * upper;
    const ey = cy + Math.sin(a) * upper;
    set(ei, ex, ey);
    set(wi, ex + side * Math.cos(a) * fore, ey + Math.sin(a) * fore);
    set(side < 0 ? 19 : 20, ex + side * Math.cos(a) * (fore + size * 0.1), ey + Math.sin(a) * (fore + size * 0.1));
  }
  set(LM.lHip, cx - half * 0.8, cy + size * 1.5);
  set(LM.rHip, cx + half * 0.8, cy + size * 1.5);
  set(25, cx - half * 0.8, cy + size * 2.3);
  set(26, cx + half * 0.8, cy + size * 2.3);
  set(27, cx - half * 0.8, cy + size * 3.1);
  set(28, cx + half * 0.8, cy + size * 3.1);
  return lm;
}
