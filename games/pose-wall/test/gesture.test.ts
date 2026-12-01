// ポーズで くぐれ！：身振り判定の単体テスト（合成ランドマーク）
// npm test に入っている（vitest.config.ts が games/*/test を読む）
import { describe, expect, it } from 'vitest';
import { initTrack, stepTrack } from '../src/gesture';
import { synthFrame, type SynthOpts } from '../src/synth-pose';
import { DEFAULT_TOL, NEUTRAL, POSE, POSES, bodyOfPose, matchPose, type BodyState } from '../src/poses';
import { planLength, planWalls, rng, wallScore } from '../src/rules';

const DT = 1 / 30;

function hold(body: BodyState | null, sec: number, o: SynthOpts = {}, s = initTrack()) {
  for (let i = 0; i < sec * 30; i++) stepTrack(s, synthFrame(body, { seed: i + 1, ...o }), DT);
  return s;
}

/** 立ってから そのポーズを とる */
function doPose(id: string, o: SynthOpts = {}) {
  const s = hold(NEUTRAL, 1, o);
  hold(bodyOfPose(POSE[id]), 0.6, o, s);
  return s;
}

describe('ポーズの判定', () => {
  for (const p of POSES) {
    it(`${p.id}：同じポーズなら くぐれる（大人・子ども・ブレあり）`, () => {
      for (const o of [{ sw: 0.18 }, { sw: 0.08, cx: 0.35 }, { sw: 0.12, jitter: 0.004, wobble: 8 }] as SynthOpts[]) {
        const s = doPose(p.id, o);
        const m = matchPose(s.body, p, s.legsKnown, DEFAULT_TOL);
        expect(m.ok, `${p.id} ${JSON.stringify(o)} ${JSON.stringify(s.body)}`).toBe(true);
      }
    });
  }

  it('ブレなしなら パーフェクト', () => {
    for (const p of POSES) {
      const s = doPose(p.id, { sw: 0.15 });
      expect(matchPose(s.body, p, s.legsKnown).perfect, p.id).toBe(true);
    }
  });

  it('ちがうポーズでは くぐれない', () => {
    const pairs: [string, string][] = [
      ['banzai', 'tee'],
      ['tee', 'banzai'],
      ['handL', 'handR'],
      ['diagL', 'diagR'],
      ['legL', 'legR'],
      ['legL', 'tee'],
      ['guts', 'tee'],
      ['crouch', 'banzai'],
      ['banzai', 'crouch'],
      ['gutsL', 'handL'],
      ['head', 'banzai'],
    ];
    for (const [doing, wall] of pairs) {
      const s = doPose(doing);
      expect(matchPose(s.body, POSE[wall], s.legsKnown).ok, `${doing} → ${wall}`).toBe(false);
    }
  });

  it('立っているだけでは どのかべも くぐれない', () => {
    const s = hold(NEUTRAL, 1.5);
    for (const p of POSES) expect(matchPose(s.body, p, s.legsKnown).ok, p.id).toBe(false);
  });

  it('足が映っていない（カメラに近い）ときは うでだけで判定、しゃがみは肩の高さで', () => {
    const s = doPose('legL', { hideLegs: true });
    expect(s.legsKnown).toBe(false);
    expect(matchPose(s.body, POSE.legL, s.legsKnown).ok).toBe(true);
    const c = doPose('crouch', { hideLegs: true });
    expect(c.body.crouch).toBeGreaterThan(0.8);
  });

  it('しゃがんで 立ちあがると もとに もどる', () => {
    const s = doPose('crouch');
    expect(s.body.crouch).toBeGreaterThan(0.8);
    hold(NEUTRAL, 0.6, {}, s);
    expect(s.body.crouch).toBeLessThan(0.2);
    expect(s.body.legs).toEqual({ l: 'down', r: 'down' });
  });

  it('人がいなくなったら present=false', () => {
    const s = hold(NEUTRAL, 0.5);
    expect(s.present).toBe(true);
    hold(null, 1, {}, s);
    expect(s.present).toBe(false);
  });
});

describe('かべの ならび', () => {
  it('60〜90秒、終盤に 2れんぞく・はんたい・ボス', () => {
    for (const kb of [false, true]) {
      const plans = planWalls(rng(42), kb);
      const len = planLength(plans);
      expect(len).toBeGreaterThan(60_000);
      expect(len).toBeLessThan(90_000);
      expect(plans.some((p) => p.tag === 'double')).toBe(true);
      expect(plans.some((p) => p.tag === 'mirror')).toBe(true);
      expect(plans.at(-1)!.boss).toBe(true);
      // かべ同士の到着が近すぎない（0.9秒以上）
      const arr = plans.map((p) => p.spawnMs + p.approachMs).sort((a, b) => a - b);
      for (let i = 1; i < arr.length; i++) expect(arr[i] - arr[i - 1]).toBeGreaterThan(900);
      if (kb) for (const p of plans) expect(POSE[p.pose].key, p.pose).toBeTruthy();
    }
  });
  it('点数', () => {
    expect(wallScore(false, 0, false)).toBe(100);
    expect(wallScore(true, 3, false)).toBe(180);
    expect(wallScore(true, 50, true)).toBe(750);
  });
});
