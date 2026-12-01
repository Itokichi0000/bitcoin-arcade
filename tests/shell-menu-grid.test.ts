// メニューの一覧（タイルの格子）を矢印で動く
import { describe, expect, it } from 'vitest';
import { gridStep } from '../apps/shell/src/screens';

describe('メニューの格子の移動', () => {
  // 12本・3列（4行）
  it('左右はとなり、端は反対側へ', () => {
    expect(gridStep(0, 12, 3, 'right')).toBe(1);
    expect(gridStep(11, 12, 3, 'right')).toBe(0);
    expect(gridStep(0, 12, 3, 'left')).toBe(11);
  });
  it('上下は同じ列の次の行、端は同じ列の反対の端へ', () => {
    expect(gridStep(1, 12, 3, 'down')).toBe(4);
    expect(gridStep(10, 12, 3, 'down')).toBe(1);
    expect(gridStep(1, 12, 3, 'up')).toBe(10);
    expect(gridStep(4, 12, 3, 'up')).toBe(1);
  });
  it('最後の行が欠けていても同じ列の最後へ（13本）', () => {
    expect(gridStep(1, 13, 3, 'up')).toBe(10);
    expect(gridStep(0, 13, 3, 'up')).toBe(12);
    expect(gridStep(12, 13, 3, 'down')).toBe(0);
  });
  it('1本・0本でもこわれない', () => {
    expect(gridStep(0, 1, 3, 'down')).toBe(0);
    expect(gridStep(0, 0, 3, 'up')).toBe(0);
  });
});
