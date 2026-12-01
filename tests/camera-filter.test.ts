// カメラのぶれ取り（One Euro）と、遊んでいる人を追い続ける仕組み
import { describe, expect, it } from 'vitest';
import { OneEuro, PoseSmoother, pickPerson, type RawPoint } from '../packages/camera/src/filter';

// 決まった乱数（テストを毎回同じにする）
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) - 0.5;
}
const std = (v: number[]) => {
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
};

describe('One Euro Filter', () => {
  it('止まっている点の震えを大きく減らす', () => {
    const f = new OneEuro();
    const r = rng(1);
    const raw: number[] = [];
    const out: number[] = [];
    for (let i = 0; i < 300; i++) {
      const v = 0.5 + r() * 0.006; // 1280px で ±4px くらいの震え
      raw.push(v);
      out.push(f.filter(v, i * 33));
    }
    expect(std(out.slice(30))).toBeLessThan(std(raw.slice(30)) * 0.4);
  });

  it('速い動き（手を振る）にはほとんど遅れない', () => {
    const f = new OneEuro();
    let lag = 0;
    // 0.33秒で画面の半分を動く手
    for (let i = 0; i <= 10; i++) {
      const v = 0.2 + i * 0.05;
      lag = v - f.filter(v, i * 33);
    }
    expect(lag).toBeLessThan(0.03); // 最後のフレームで 0.03（画面幅の3%）未満の遅れ
  });

  it('時間の間隔がばらばらでも安定（fps が落ちても同じ効き方）', () => {
    const f = new OneEuro();
    let v = 0;
    for (let i = 0; i < 50; i++) v = f.filter(0.7, i * (i % 2 ? 16 : 50));
    expect(v).toBeCloseTo(0.7, 5);
  });
});

function person(cx: number, size: number): RawPoint[] {
  const p = Array.from({ length: 33 }, () => ({ x: cx, y: 0.5, visibility: 1 }));
  p[11] = { x: cx + size / 2, y: 0.4, visibility: 1 };
  p[12] = { x: cx - size / 2, y: 0.4, visibility: 1 };
  p[23] = { x: cx + size / 3, y: 0.4 + size, visibility: 1 };
  p[24] = { x: cx - size / 3, y: 0.4 + size, visibility: 1 };
  return p;
}

describe('遊んでいる人を追う', () => {
  it('最初は一番大きい人', () => {
    expect(pickPerson([person(0.2, 0.1), person(0.5, 0.25)], null)).toBe(1);
  });
  it('少し大きい人が後ろを通っても、遊んでいる人のまま', () => {
    const prev = { cx: 0.5, cy: 0.52, size: 0.2 };
    expect(pickPerson([person(0.85, 0.24), person(0.52, 0.2)], prev)).toBe(1);
  });
  it('遊んでいた人がいなくなったら一番大きい人に乗りかえる', () => {
    const prev = { cx: 0.5, cy: 0.52, size: 0.2 };
    expect(pickPerson([person(0.1, 0.12), person(0.85, 0.22)], prev)).toBe(1);
  });
  it('だれもいなければ -1', () => {
    expect(pickPerson([], null)).toBe(-1);
  });
});

describe('33点のならし', () => {
  it('visibility もならす（しきい値の前後でちらつかない）', () => {
    const s = new PoseSmoother();
    const pts = (v: number) => [{ x: 0.5, y: 0.5, visibility: v }];
    s.update(pts(1), 0);
    const out = s.update(pts(0.4), 33)[0];
    expect(out.visibility).toBeGreaterThan(0.6);
  });
});
