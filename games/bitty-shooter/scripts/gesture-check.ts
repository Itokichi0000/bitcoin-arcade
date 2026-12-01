// 身振りの判定を、合成したランドマーク列で確かめる（ブラウザ不要）。
//   node games/bitty-shooter/scripts/gesture-check.ts
import assert from 'node:assert/strict';
import { G, initGesture, stepGesture, anyFired, type GestureState } from '../src/gesture.ts';
import { synthFrame, type SynthPose } from '../src/gesture-synth.ts';

const DT = 1 / 30;
function run(s: GestureState, pose: SynthPose | null, sec: number, onStep?: (s: GestureState) => void) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) {
    s = stepGesture(s, synthFrame(pose && { ...pose, seed: i + 1 }), DT);
    onStep?.(s);
  }
  return s;
}
let ok = 0;
const t = (name: string, fn: () => void) => {
  fn();
  ok++;
  console.log('ok -', name);
};

t('人がいないと present=false', () => {
  const s = run(initGesture(), null, 1);
  assert.equal(s.present, false);
});

t('まんなかに立つと x=0.5、左右に動くとついてくる', () => {
  let s = run(initGesture(), { cx: 0.5 }, 0.5);
  assert.equal(s.present, true);
  assert.ok(Math.abs(s.x - 0.5) < 0.01, `x=${s.x}`);
  s = run(s, { cx: 0.5 - 0.16 * G.RANGE }, 0.6);
  assert.ok(s.x < 0.03, `左はし x=${s.x}`);
  s = run(s, { cx: 0.5 + 0.16 * G.RANGE * 0.5 }, 0.6);
  assert.ok(Math.abs(s.x - 0.75) < 0.03, `右より x=${s.x}`);
});

t('肩幅で正規化：遠く（小さく映る）ても同じ動きで同じ位置', () => {
  const near = run(initGesture(), { cx: 0.5 + 0.2 * 0.6, sw: 0.2 }, 1);
  const far = run(initGesture(), { cx: 0.5 + 0.1 * 0.6, sw: 0.1 }, 1);
  assert.ok(Math.abs(near.x - far.x) < 0.02, `${near.x} vs ${far.x}`);
});

t('ゆらぎ（ノイズ）では位置がぶるぶるしない', () => {
  let s = run(initGesture(), { cx: 0.5 }, 0.5);
  let min = 1;
  let max = 0;
  s = run(s, { cx: 0.5, jitter: 0.004 }, 2, (x) => {
    min = Math.min(min, x.x);
    max = Math.max(max, x.x);
  });
  assert.ok(max - min < 0.03, `ゆれ幅 ${max - min}`);
});

t('手をあげると raised、すぐ下げても決定しない', () => {
  let s = run(initGesture(), { cx: 0.5 }, 0.5);
  let fired = false;
  s = run(s, { cx: 0.5, rightUp: true }, 0.3, (x) => (fired ||= anyFired(x)));
  assert.equal(s.raised[1], true);
  assert.equal(s.raised[0], false);
  assert.equal(fired, false);
  s = run(s, { cx: 0.5 }, 0.3);
  assert.equal(s.raised[1], false);
});

t('HOLD 秒あげ続けると1回だけ決定、下げてあげ直すとまた決定', () => {
  let s = run(initGesture(), { cx: 0.5 }, 0.5);
  let n = 0;
  s = run(s, { cx: 0.5, leftUp: true }, 2.5, (x) => (n += x.fired[0] ? 1 : 0));
  assert.equal(n, 1);
  s = run(s, { cx: 0.5 }, 0.3);
  s = run(s, { cx: 0.5, leftUp: true }, 1, (x) => (n += x.fired[0] ? 1 : 0));
  assert.equal(n, 2);
});

t('一瞬見失っても状態を保つ／長く見失うと present=false', () => {
  let s = run(initGesture(), { cx: 0.3 }, 0.5);
  s = run(s, null, 0.3);
  assert.equal(s.present, true);
  s = run(s, null, 0.6);
  assert.equal(s.present, false);
});

console.log(`\n${ok} passed`);
