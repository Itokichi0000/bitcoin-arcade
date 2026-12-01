// ピタッと bitty：新しいカメラ（packages/camera の One Euro Filter）を通したときの「止まる」判定
// カメラと同じフィルタに合成ランドマーク（＋検出のぶれ）を通して、ゲームの判定（gesture.ts → rules.ts）で確かめる
import { describe, expect, it } from 'vitest';
import { PoseSmoother } from '../../../packages/camera/src/filter';
import { initMotion, stepMotion } from '../src/gesture';
import { synthFrame, type SynthPose } from '../src/synth-pose';
import { stepShake, walkPower } from '../src/rules';

const DT = 1 / 30;

function gaussian(seed: number) {
  let s = seed >>> 0;
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  return () => {
    let t = 0;
    for (let i = 0; i < 6; i++) t += u();
    return (t - 3) / Math.sqrt(0.5);
  };
}

/** sec 秒ぶん見られ続けたときのメーターの最大と、満タンになった秒（なければ -1） */
function watch(pose: (t: number) => SynthPose, jitter: number, sec = 3.5) {
  const g = gaussian(99);
  const sm = new PoseSmoother();
  const s = initMotion();
  let meter = 0;
  let max = 0;
  let full = -1;
  let walk = 0;
  for (let i = 0; i < sec * 30; i++) {
    const t = i * DT;
    const f = synthFrame(pose(t));
    const raw = f.person!.landmarks.map((p) => ({ ...p, x: p.x + g() * jitter, y: p.y + g() * jitter }));
    const lm = sm.update(raw, t * 1000);
    stepMotion(s, { ...f, person: { ...f.person!, landmarks: lm } }, DT);
    if (t < 1) continue;
    meter = stepShake(meter, s.motion, DT);
    max = Math.max(max, meter);
    if (meter >= 1 && full < 0) full = t - 1;
    walk = Math.max(walk, walkPower(s.walk));
  }
  return { max, full, walk };
}

const sway = (amp: number, hz: number) => (t: number) => amp * Math.sin(t * Math.PI * 2 * hz) + amp * 0.5 * Math.sin(t * Math.PI * 2 * hz * 2.7 + 1);

describe('新しいカメラで「ピタッ」の判定（大人・遠くの子ども）', () => {
  for (const [who, sw, jitter] of [
    ['おとな', 0.2, 0.004],
    ['こども', 0.09, 0.006],
  ] as const) {
    it(`${who}：じっと・ふつうの立ちゆれ・片足のぐらぐら では見つからない`, () => {
      expect(watch(() => ({ sw }), jitter).max).toBeLessThan(0.05);
      expect(watch((t) => ({ sw, sway: sway(0.04, 0.4)(t) }), jitter).max).toBeLessThan(0.1);
      expect(watch((t) => ({ sw, sway: sway(0.1, 0.9)(t) }), jitter).max).toBeLessThan(0.3);
    });
    it(`${who}：止まっているときは歩かない`, () => {
      expect(watch(() => ({ sw }), jitter).walk).toBe(0);
    });
    it(`${who}：ゆっくり足ぶみを続けると3秒以内に見つかる、ふつうの足ぶみは1.5秒以内`, () => {
      const slow = watch((t) => ({ sw, march: t * Math.PI * 2, marchAmp: 0.45 }), jitter);
      expect(slow.full).toBeGreaterThan(0);
      expect(slow.full).toBeLessThan(3);
      const normal = watch((t) => ({ sw, march: t * Math.PI * 2 * 1.8, marchAmp: 0.7 }), jitter);
      expect(normal.full).toBeGreaterThan(0);
      expect(normal.full).toBeLessThan(1.5);
    });
  }
});
