// ジャンプの判定（ジャンプ版 zappy-jump 用。腰の上下を見る純粋な関数なので、合成した腰の動きで確かめられる）
//
// カメラ（packages/camera）も person.jump を出すが、11/26 の改修で腰の位置がならされる（One Euro Filter）ようになり、
// 小さいジャンプで反応が 1 フレーム（約 33ms）遅れる・遠くの大人の小さいジャンプを取りこぼす（3.5m で 3cm のジャンプは 68%）ことが
// シミュレーション（scratchpad の jumpsim.ts）で分かった。また、こどもが高く跳ぶと 1 回のジャンプで 2 回はばたくことがある。
// そこで、ゲーム側でならした腰の動きから判定し直す：
//  - 「直前 0.5 秒の平均より 肩幅×rise 上がった」に加えて「速く上がっている（肩幅×speed /秒）なら 肩幅×riseFast 上がれば OK」
//    → 伸び上がりの途中で反応できる（ならしの遅れを取り返す）
//  - 1 回反応したら、腰が元の高さ近くまで降りる（着地）まで次は出さない → 1 回のジャンプで 2 回はばたかない
//  - 立っているだけ・体をゆらす・足ぶみ・ゆっくりしゃがむ では反応しない
// 座標は camera と同じ：y は画面の高さを 1、肩幅は画面の幅を 1 とした値（camera の jumpRatio と同じ単位）

export interface JumpParams {
  windowMs: number; // 平均をとる長さ
  rise: number; // 平均よりこれだけ（肩幅の倍率）上がればジャンプ
  riseFast: number; // 速く上がっているときは、これだけで OK
  speed: number; // 「速く上がっている」の速さ（肩幅の倍率 / 秒）
  landRise: number; // 反応した後、反応時の平均からの高さがこれ未満に戻れば「着地」
  rearmMs: number; // 着地が見えなくても、これだけたてば次を受け付ける
  cooldownMs: number; // 最短の間隔
}

export const DEFAULT_JUMP: JumpParams = {
  windowMs: 500,
  rise: 0.25,
  riseFast: 0.14,
  speed: 2.2,
  landRise: 0.1,
  rearmMs: 650,
  cooldownMs: 280,
};

export interface JumpDetector {
  /** t: ミリ秒、hipY: 左右の腰の y の平均、shoulderW: 肩幅（x）。ジャンプした瞬間だけ true */
  push(t: number, hipY: number, shoulderW: number): boolean;
  reset(): void;
  /** 表示用：いまの上がり具合（0〜1 でしきい値に対する割合） */
  level(): number;
}

export function createJumpDetector(p: JumpParams = DEFAULT_JUMP): JumpDetector {
  let hist: { t: number; y: number }[] = [];
  let sw = 0;
  let last = -1e9;
  let armed = true;
  let fireAvg = 0;
  let prev: { t: number; y: number } | null = null;
  let vel = 0; // 上向きの速さ（肩幅 / 秒、なめらかに）
  let lvl = 0;
  return {
    push(t, y, shoulderW) {
      if (shoulderW > 0.02) sw = sw ? sw * 0.95 + shoulderW * 0.05 : shoulderW;
      if (!sw) return false;
      // 間が空いた（人が外れていた）ら最初から
      if (prev && t - prev.t > 400) {
        hist = [];
        prev = null;
        vel = 0;
      }
      if (prev) {
        const dt = Math.max(1, t - prev.t) / 1000;
        const v = (prev.y - y) / sw / dt;
        vel += (v - vel) * Math.min(1, dt / 0.05); // 50ms でならす（2フレームの震えを消す程度）
      }
      prev = { t, y };
      hist.push({ t, y });
      while (hist.length && t - hist[0].t > p.windowMs) hist.shift();
      const avg = hist.reduce((s, h) => s + h.y, 0) / hist.length;
      const rise = (avg - y) / sw;
      lvl = Math.max(0, Math.min(1, rise / p.rise));
      if (!armed) {
        if ((fireAvg - y) / sw < p.landRise || t - last > p.rearmMs) armed = true;
        else return false;
      }
      if (t - last < p.cooldownMs || hist.length < 3) return false;
      const fire = rise > p.rise || (rise > p.riseFast && vel > p.speed);
      if (!fire) return false;
      last = t;
      armed = false;
      fireAvg = avg;
      return true;
    },
    reset() {
      hist = [];
      prev = null;
      vel = 0;
      armed = true;
      last = -1e9;
    },
    level: () => lvl,
  };
}
