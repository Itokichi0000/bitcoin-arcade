// メニュー・管理画面の身振り判定（合成したランドマークで）
import { describe, expect, it } from 'vitest';
import type { CameraFrame } from '@bg/types';
import { createGestureDetector } from '../apps/shell/src/gesture';

// 立っている人（肩幅 0.2）。手首の位置だけ変える
function frame(l: [number, number], r: [number, number]): CameraFrame {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  lm[0] = { x: 0.5, y: 0.3, z: 0, visibility: 1 }; // 鼻
  lm[11] = { x: 0.6, y: 0.45, z: 0, visibility: 1 };
  lm[12] = { x: 0.4, y: 0.45, z: 0, visibility: 1 };
  lm[23] = { x: 0.57, y: 0.75, z: 0, visibility: 1 };
  lm[24] = { x: 0.43, y: 0.75, z: 0, visibility: 1 };
  lm[15] = { x: l[0], y: l[1], z: 0, visibility: 1 };
  lm[16] = { x: r[0], y: r[1], z: 0, visibility: 1 };
  lm[19] = { ...lm[15] }; // 人差し指は手首と同じ所
  lm[20] = { ...lm[16] };
  return { person: { landmarks: lm, hipY: 0.75, jump: false }, fps: 30 };
}
const DOWN: [number, number] = [0.62, 0.8];

describe('身振り', () => {
  it('手を横に振るとスワイプ（向きつき）、そのあとはしばらく出ない', () => {
    const g = createGestureDetector();
    const ev: string[] = [];
    let t = 0;
    for (let i = 0; i <= 10; i++) {
      t += 30;
      g.update(frame(DOWN, [0.3 + i * 0.03, 0.6]), t).events.forEach((e) => ev.push(e.type === 'swipe' ? `swipe${e.dir}` : e.type));
    }
    expect(ev).toEqual(['swipe1']);
    // すぐ逆に振っても出ない（誤動作よけの待ち時間）
    for (let i = 0; i <= 5; i++) {
      t += 30;
      g.update(frame(DOWN, [0.6 - i * 0.05, 0.6]), t).events.forEach((e) => ev.push(e.type));
    }
    expect(ev).toEqual(['swipe1']);
    t += 700;
    for (let i = 0; i <= 10; i++) {
      t += 30;
      g.update(frame(DOWN, [0.6 - i * 0.03, 0.6]), t).events.forEach((e) => ev.push(e.type === 'swipe' ? `swipe${e.dir}` : e.type));
    }
    expect(ev).toEqual(['swipe1', 'swipe-1']);
  });

  it('ゆっくり動かしてもスワイプにならない', () => {
    const g = createGestureDetector();
    let n = 0;
    for (let i = 0; i <= 60; i++) n += g.update(frame(DOWN, [0.3 + i * 0.005, 0.6]), i * 30).events.length;
    expect(n).toBe(0);
  });

  it('片手を上げて保つと raise が1回。下ろすまで2回目は出ない', () => {
    const g = createGestureDetector({ holdMs: 900 });
    const ev: string[] = [];
    let last = 0;
    for (let t = 0; t <= 3000; t += 50) {
      const r = g.update(frame(DOWN, [0.4, 0.15]), t);
      r.events.forEach((e) => ev.push(e.type));
      if (t === 450) last = r.view.raise;
    }
    expect(ev).toEqual(['raise']);
    expect(last).toBeGreaterThan(0.4);
    g.update(frame(DOWN, DOWN), 3100);
    for (let t = 3200; t <= 4300; t += 50) g.update(frame(DOWN, [0.4, 0.15]), t).events.forEach((e) => ev.push(e.type));
    expect(ev).toEqual(['raise', 'raise']);
  });

  it('両手を上げると raise-both（片手の raise は出ない）', () => {
    const g = createGestureDetector({ holdBothMs: 1500 });
    const ev: string[] = [];
    for (let t = 0; t <= 2000; t += 50) g.update(frame([0.6, 0.15], [0.4, 0.15]), t).events.forEach((e) => ev.push(e.type));
    expect(ev).toEqual(['raise-both']);
  });

  it('人がいなくなるとリセット', () => {
    const g = createGestureDetector();
    g.update(frame(DOWN, [0.4, 0.15]), 0);
    expect(g.update({ fps: 30 }, 100).view).toMatchObject({ person: false, raise: 0 });
  });

  it('手をのばすとカーソルが出る。届く範囲の端で画面の端、体の大きさによらない', () => {
    // 手を下ろしている間は出ない
    const g = createGestureDetector();
    expect(g.update(frame(DOWN, [0.4, 0.8]), 0).view.pointer).toBeUndefined();
    // 肩の中心 0.5、肩幅 0.2：右手（画面の左側＝x 小さい）を肩の高さで左いっぱい（0.5 - 0.2*1.7 = 0.16）
    let p;
    for (let t = 0; t < 600; t += 30) p = g.update(frame(DOWN, [0.16, 0.45]), t).view.pointer;
    expect(p!.x).toBeCloseTo(0, 1);
    expect(p!.y).toBeGreaterThan(0.4);
    expect(p!.y).toBeLessThan(0.75);
    // 頭の上へ → 画面の上の方
    for (let t = 600; t < 1200; t += 30) p = g.update(frame(DOWN, [0.5, 0.2]), t).view.pointer;
    expect(p!.x).toBeCloseTo(0.5, 1);
    expect(p!.y).toBeLessThan(0.3);
  });

  it('小さく映る子どもでも、同じ動きで同じ所を指せる', () => {
    // 肩幅 0.1、肩の中心 (0.7, 0.6) の小さな人：肩の高さで右へ肩幅×1.7
    const lm = Array.from({ length: 33 }, () => ({ x: 0.7, y: 0.6, z: 0, visibility: 1 }));
    lm[0] = { x: 0.7, y: 0.52, z: 0, visibility: 1 };
    lm[11] = { x: 0.75, y: 0.6, z: 0, visibility: 1 };
    lm[12] = { x: 0.65, y: 0.6, z: 0, visibility: 1 };
    lm[23] = { x: 0.735, y: 0.75, z: 0, visibility: 1 };
    lm[24] = { x: 0.665, y: 0.75, z: 0, visibility: 1 };
    lm[15] = { x: 0.73, y: 0.8, z: 0, visibility: 1 };
    lm[16] = { x: 0.87, y: 0.6, z: 0, visibility: 1 };
    lm[20] = { x: 0.87, y: 0.6, z: 0, visibility: 1 };
    const g = createGestureDetector();
    let p;
    for (let t = 0; t < 600; t += 30) p = g.update({ person: { landmarks: lm, hipY: 0.75, jump: false }, fps: 30 }, t).view.pointer;
    expect(p!.x).toBeCloseTo(1, 1);
  });
});

