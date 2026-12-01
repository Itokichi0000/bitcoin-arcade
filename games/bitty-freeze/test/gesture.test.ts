// ピタッと bitty：身振り判定の単体テスト（合成ランドマーク）
import { describe, expect, it } from 'vitest';
import { initMotion, stepMotion } from '../src/gesture';
import { synthFrame, type SynthPose } from '../src/synth-pose';
import { planCount, rng, stepShake, walkPower, speedOf } from '../src/rules';
import * as C from '../src/config';

const DT = 1 / 30;

// 秒数ぶん流して、動き量・歩く量・メーターの最大を返す
function run(sec: number, pose: (t: number, i: number) => SynthPose | null, s = initMotion()) {
  let meter = 0;
  let maxMeter = 0;
  let maxMotion = 0;
  let sumWalk = 0;
  let n = 0;
  let up = false;
  for (let i = 0; i < sec * 30; i++) {
    const t = i * DT;
    stepMotion(s, synthFrame(pose(t, i)), DT);
    if (t > 0.6) {
      meter = stepShake(meter, s.motion, DT);
      maxMeter = Math.max(maxMeter, meter);
      maxMotion = Math.max(maxMotion, s.motion);
      sumWalk += s.walk;
      n++;
    }
    if (s.handUpT * 1000 >= C.TOUCH_HOLD_MS) up = true;
  }
  return { s, maxMeter, maxMotion, walk: sumWalk / Math.max(1, n), up };
}

const march = (sw: number, hz = 1.8, extra: Partial<SynthPose> = {}) => (t: number, i: number): SynthPose => ({ sw, march: t * Math.PI * 2 * hz, jitter: 0.003, seed: i + 1, ...extra });
const still = (sw: number, jitter: number, extra: Partial<SynthPose> = {}) => (_t: number, i: number): SynthPose => ({ sw, jitter, seed: i * 7 + 3, ...extra });

describe('動き量（肩幅で正規化）', () => {
  for (const sw of [0.22, 0.16, 0.08]) {
    it(`止まっている（ブレあり）では見つからない sw=${sw}`, () => {
      // ブレは座標で一定（小さく映るほど肩幅あたりのブレは大きい）
      const r = run(3, still(sw, 0.004));
      expect(r.maxMeter).toBeLessThan(0.5);
      expect(walkPower(r.walk)).toBe(0);
    });
    it(`足ぶみすると歩く・見られていたら見つかる sw=${sw}`, () => {
      const r = run(3, march(sw));
      expect(walkPower(r.walk)).toBeGreaterThan(0.5);
      expect(r.maxMeter).toBeGreaterThanOrEqual(1);
    });
  }
  it('上半身だけ映っていても（手のふり）歩ける', () => {
    const r = run(3, march(0.3, 1.8, { hideLegs: true, shoulderY: 0.55 }));
    expect(walkPower(r.walk)).toBeGreaterThan(0.25);
  });
  it('大きく動くほど速い', () => {
    const small = run(3, march(0.16, 1.2, { marchAmp: 0.25 }));
    const big = run(3, march(0.16, 2.2, { marchAmp: 0.8 }));
    expect(speedOf(walkPower(big.walk))).toBeGreaterThan(speedOf(walkPower(small.walk)));
  });
  it('少しゆらゆらしたくらい（ゆっくり体がゆれる）では見つからない', () => {
    const r = run(3, (t, i) => ({ sw: 0.16, sway: Math.sin(t * 2 * Math.PI * 0.5) * 0.06, jitter: 0.003, seed: i + 9 }));
    expect(r.maxMeter).toBeLessThan(0.6);
  });
  it('止まってから0.35秒あれば動き量が下がる（とまる猶予）', () => {
    const s = initMotion();
    run(2, march(0.16), s);
    run(0.35, still(0.16, 0.003), s);
    expect(s.motion).toBeLessThan(C.SHAKE_DEAD * 1.2);
  });
  it('急に映ったときの飛びは動きに数えない', () => {
    const s = initMotion();
    run(1, () => null, s);
    const r = run(0.4, still(0.16, 0.002, { cx: 0.3 }), s);
    expect(r.maxMeter).toBe(0);
  });
  it('手をあげるとタッチ。足ぶみの手ふりではタッチにならない', () => {
    expect(run(1, still(0.16, 0.002, { handUp: true })).up).toBe(true);
    expect(run(3, march(0.16, 2, { marchAmp: 0.8 })).up).toBe(false);
  });
  it('見失っても少しの間は「いる」', () => {
    const s = initMotion();
    run(1, still(0.16, 0.002), s);
    run(0.3, () => null, s);
    expect(s.present).toBe(true);
    run(0.5, () => null, s);
    expect(s.present).toBe(false);
  });
});

describe('おにの数えかた', () => {
  it('最初はふつうのテンポ、文字の時刻は増えていく', () => {
    const r = rng(1);
    const p = planCount(r, 0, 0, 1);
    expect(p.pattern).toBe('steady');
    for (let i = 1; i < p.times.length; i++) expect(p.times[i]).toBeGreaterThan(p.times[i - 1]);
    expect(p.endMs).toBeGreaterThan(p.times[p.times.length - 1]);
  });
  it('いろいろなテンポ・フェイントが出て、長さは1〜6秒', () => {
    const r = rng(42);
    const seen = new Set<string>();
    for (let i = 1; i < 200; i++) {
      const p = planCount(r, 2, i, i);
      seen.add(p.pattern);
      expect(p.endMs).toBeGreaterThan(1000);
      expect(p.endMs).toBeLessThan(6000);
      expect(p.watchMs).toBeLessThanOrEqual(C.WATCH_CAP_MS);
    }
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });
});
