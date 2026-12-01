// つみあげろ！ブロックチェーン：身振り判定とつみあげ計算の単体テスト（合成ランドマーク）
import { describe, expect, it } from 'vitest';
import { G, initGesture, stepGesture, type Trigger } from '../src/gesture';
import { synthFrame, type Arms, type SynthPose } from '../src/synth-pose';
import { drop, perfectTol, pingPong, slideSpeed } from '../src/rules';
import * as C from '../src/config';

const DT = 1 / 30;

/** [ポーズ, 秒] の列を流して、出た合図を返す */
function run(seq: [Arms | null, number][], base: Partial<SynthPose> = {}) {
  const s = initGesture();
  const out: { t: number; k: Trigger }[] = [];
  let i = 0;
  for (const [arms, sec] of seq) {
    for (let k = 0; k < Math.round(sec * 30); k++) {
      i++;
      stepGesture(s, synthFrame(arms === null ? null : { ...base, arms, seed: i * 13 + 1 }), DT);
      if (s.last) out.push({ t: s.t, k: s.last });
    }
  }
  return out;
}

describe('ばんざい', () => {
  for (const sw of [0.24, 0.16, 0.08]) {
    it(`両手を上げると1回だけ出る sw=${sw}`, () => {
      const r = run([['down', 0.6], ['up', 1.0], ['down', 0.5]], { sw, jitter: 0.003 });
      expect(r.map((x) => x.k)).toEqual(['banzai']);
    });
  }
  it('上げたままでは2回目が出ない／おろしてまた上げると出る', () => {
    const r = run([['down', 0.6], ['up', 2], ['down', 0.3], ['up', 0.4], ['down', 0.3]], { sw: 0.16 });
    expect(r.map((x) => x.k)).toEqual(['banzai', 'banzai']);
  });
  it('すばやく くりかえしても間が COOLDOWN 以上あく', () => {
    const seq: [Arms, number][] = [['down', 0.5]];
    for (let i = 0; i < 6; i++) seq.push(['up', 0.1], ['down', 0.1]);
    const r = run(seq, { sw: 0.16 });
    expect(r.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < r.length; i++) expect(r[i].t - r[i - 1].t).toBeGreaterThanOrEqual(G.COOLDOWN - 0.01);
  });
  it('片手を あたまの上に高く上げても出る（子ども向けに ゆるく）', () => {
    const r = run([['down', 0.6], ['oneup', 0.5], ['down', 0.4]], { sw: 0.12 });
    expect(r.map((x) => x.k)).toEqual(['banzai']);
  });
  it('立っているだけ（ブレあり）では出ない', () => {
    const r = run([['down', 4]], { sw: 0.1, jitter: 0.006 });
    expect(r).toEqual([]);
  });
  it('手首が画面の外（背の高い人）でも ひじが上がれば出る', () => {
    const r = run([['down', 0.6], ['elbows', 0.6], ['down', 0.5]], { sw: 0.2 });
    expect(r.map((x) => x.k)).toEqual(['banzai']);
  });
  it('映りはじめの一瞬（SETTLE）は出ない', () => {
    const r = run([[null, 0.5], ['up', 0.1]], { sw: 0.16 });
    expect(r).toEqual([]);
  });
});

describe('てを たたく', () => {
  for (const sw of [0.22, 0.14, 0.08]) {
    it(`はなして → あわせる で1回 sw=${sw}`, () => {
      const r = run([['apart', 0.6], ['clap', 0.4], ['apart', 0.4], ['clap', 0.4]], { sw, jitter: 0.002 });
      expect(r.map((x) => x.k)).toEqual(['clap', 'clap']);
    });
  }
  it('小さな はくしゅ（ひらき 肩幅の 0.84）でも出る', () => {
    const r = run([['open', 0.5], ['clap', 0.3], ['open', 0.3], ['clap', 0.3]], { sw: 0.16, jitter: 0.002 });
    expect(r.map((x) => x.k)).toEqual(['clap', 'clap']);
  });
  it('むねの前で手を少し動かすだけ（ブレあり）では出ない', () => {
    const r = run([['chest', 3]], { sw: 0.12, jitter: 0.004 });
    expect(r).toEqual([]);
  });
  it('あわせたままでは くりかえさない', () => {
    const r = run([['apart', 0.6], ['clap', 2]], { sw: 0.16 });
    expect(r.length).toBe(1);
  });
  it('むねの前で少し はなすだけ（とちゅう）では出ない', () => {
    const r = run([['apart', 0.6], ['clap', 0.3], ['chest', 0.3], ['clap', 0.3]], { sw: 0.16 });
    expect(r.length).toBe(1);
  });
  it('ずっと前に はなしただけで、ゆっくり あわせても出ない（CLAP_ARM）', () => {
    const r = run([['apart', 0.6], ['chest', 1.5], ['clap', 0.5]], { sw: 0.16 });
    expect(r).toEqual([]);
  });
});

describe('つみあげ', () => {
  const top = { x: 0, w: 4 };
  it('ピッタリ（ずれが小さい）はパーフェクトで、そろう', () => {
    const r = drop(top, 0.1, 4, 0);
    expect(r.kind).toBe('perfect');
    if (r.kind === 'perfect') expect(r.placed).toEqual({ x: 0, w: 4 });
  });
  it('連続パーフェクトで はばが戻る（最大 BLOCK_W）', () => {
    const r = drop({ x: 0, w: 2 }, 0.05, 2, 2);
    expect(r.kind).toBe('perfect');
    if (r.kind === 'perfect') expect(r.placed.w).toBeGreaterThan(2);
    const r2 = drop(top, 0, 4, 5);
    if (r2.kind === 'perfect') expect(r2.placed.w).toBe(C.BLOCK_W);
  });
  it('ずれると はみ出た分が切れる（はばの合計は同じ）', () => {
    const r = drop(top, 1, 4, 0);
    expect(r.kind).toBe('cut');
    if (r.kind === 'cut') {
      expect(r.placed.w).toBeCloseTo(3);
      expect(r.placed.x).toBeCloseTo(0.5);
      expect(r.chip.w).toBeCloseTo(1);
      expect(r.chip.x).toBeCloseTo(2.5);
      expect(r.side).toBe(1);
    }
    const l = drop(top, -1.5, 4, 0);
    if (l.kind === 'cut') expect(l.chip.x).toBeCloseTo(-2.75);
  });
  it('はじめの数段は ピッタリが ゆるく、だんだん ふつうに もどる', () => {
    expect(perfectTol(4, 0)).toBeCloseTo(Math.max(C.EASY_TOL, C.PERFECT_TOL));
    expect(perfectTol(4, 4)).toBeLessThan(perfectTol(4, 0));
    expect(perfectTol(4, C.EASY_LEVELS)).toBeCloseTo(Math.max(C.PERFECT_TOL, 4 * C.PERFECT_TOL_REL));
    expect(drop(top, 0.6, 4, 0, 0).kind).toBe('perfect');
    expect(drop(top, 0.6, 4, 0, 20).kind).toBe('cut');
  });
  it('まったく重ならないと はずれ', () => {
    expect(drop(top, 4.5, 4, 0).kind).toBe('miss');
  });
  it('スピードは段が上がるとはやくなり、上限がある', () => {
    expect(slideSpeed(10, false)).toBeGreaterThan(slideSpeed(0, false));
    expect(slideSpeed(999, false)).toBe(C.SPEED_MAX);
    expect(slideSpeed(5, true)).toBeGreaterThan(slideSpeed(5, false));
  });
  it('行ったり来たり', () => {
    const R = C.SLIDE_RANGE;
    expect(pingPong(0)).toBeCloseTo(-R);
    expect(pingPong(2 * R)).toBeCloseTo(R);
    expect(pingPong(4 * R)).toBeCloseTo(-R);
    expect(pingPong(R)).toBeCloseTo(0);
  });
});
