// 身振りの判定と当たり判定を、合成したランドマーク列で確かめる（ブラウザ不要）。
//   node games/bitty-dodge/scripts/gesture-check.ts
import assert from 'node:assert/strict';
import * as C from '../src/config.ts';
import { initBody, stepBody, bodyToDrive, type BodyState } from '../src/gesture.ts';
import { buildAvatar, hitTest, grabTest, idleHands, jumpArc } from '../src/avatar.ts';
import { synthFrame, type SynthPose } from '../src/synth-pose.ts';

const DT = 1 / 30;
const OPTS = { xMin: C.X_MIN, xMax: C.X_MAX, swPx: C.SW_PX, vGain: C.VGAIN, armGain: C.ARM_GAIN, dropMin: C.DROP_MIN, dropMax: C.DROP_MAX, armMax: C.ARM_L1 + C.ARM_L2 + 60 };

function run(s: BodyState, pose: SynthPose | null, sec: number, onStep?: (s: BodyState) => void) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) {
    s = stepBody(s, synthFrame(pose && { jitter: 0.002, ...pose, seed: i + 1 }), DT);
    onStep?.(s);
  }
  return s;
}
const avatarOf = (s: BodyState, air = 0) => buildAvatar(bodyToDrive(s, OPTS), air, idleHands(0, air, 0));

let ok = 0;
const t = (name: string, fn: () => void) => {
  fn();
  ok++;
  console.log('ok -', name);
};

t('人がいないと present=false', () => {
  const s = run(initBody(), null, 1);
  assert.equal(s.present, false);
});

t('まんなかに立つと x=0.5。左右に動くとついてくる（大人・子ども同じ）', () => {
  for (const sw of [0.2, 0.09]) {
    let s = run(initBody(), { cx: 0.5, sw }, 0.6);
    assert.equal(s.present, true);
    assert.ok(Math.abs(s.x - 0.5) < 0.03, `x=${s.x}`);
    // 肩幅×1.6 動けば画面のはし
    s = run(s, { cx: 0.5 + sw * 1.6, sw }, 0.8);
    assert.ok(s.x > 0.95, `sw=${sw} x=${s.x}`);
    s = run(s, { cx: 0.5 - sw * 0.8, sw }, 0.8);
    assert.ok(Math.abs(s.x - 0.25) < 0.04, `sw=${sw} x=${s.x}`);
  }
});

t('一瞬見失っても present のまま、長く見えないと false', () => {
  let s = run(initBody(), { cx: 0.5 }, 0.5);
  s = run(s, null, 0.3);
  assert.equal(s.present, true);
  s = run(s, null, 0.6);
  assert.equal(s.present, false);
});

t('しゃがむと crouch、立つと戻る。ちょっと下がるだけ（ゆらぎ）では しゃがまない', () => {
  for (const sw of [0.2, 0.09]) {
    let s = run(initBody(), { sw }, 1.5);
    assert.equal(s.crouch, false);
    s = run(s, { sw, crouch: 0.15 }, 0.5);
    assert.equal(s.crouch, false, 'ゆらぎで しゃがまない');
    s = run(s, { sw, crouch: 1.0 }, 0.5);
    assert.equal(s.crouch, true);
    // しゃがみ続けても基準は動かない
    s = run(s, { sw, crouch: 1.0 }, 3);
    assert.equal(s.crouch, true, 'しゃがみ続けても しゃがみのまま');
    s = run(s, { sw }, 0.5);
    assert.equal(s.crouch, false);
  }
});

t('ジャンプ：すばやく肩が上がると1回だけ。ゆっくり上がる・背のびでは出ない', () => {
  let s = run(initBody(), {}, 1.5);
  let jumps = 0;
  const count = (x: BodyState) => (jumps += x.jumped ? 1 : 0);
  // ぴょん（0.1秒で 0.45 上がって、0.25秒で降りる）
  s = run(s, { rise: 0.2 }, DT, count);
  s = run(s, { rise: 0.45 }, 0.1, count);
  s = run(s, { rise: 0.45 }, 0.1, count);
  s = run(s, {}, 0.6, count);
  assert.equal(jumps, 1);
  // ゆっくり背のび（2秒かけて 0.35）
  for (let i = 1; i <= 60; i++) s = run(s, { rise: (0.35 * i) / 60 }, DT, count);
  s = run(s, { rise: 0.35 }, 2, count);
  assert.equal(jumps, 1, 'ゆっくり上がってもジャンプしない');
  // 前に出てきて肩が上がったまま → 基準をとり直す → そこからのジャンプも出る
  s = run(s, { rise: 0.35 }, 1.5, count);
  assert.ok(Math.abs(s.dy) < 0.15, `dy=${s.dy}`);
  s = run(s, { rise: 0.85 }, 0.15, count);
  s = run(s, { rise: 0.35 }, 0.8, count);
  assert.equal(jumps, 2);
});

t('しゃがみから立ち上がってもジャンプにならない', () => {
  let s = run(initBody(), {}, 1.5);
  let jumps = 0;
  s = run(s, { crouch: 1.2 }, 1.5);
  s = run(s, {}, 0.8, (x) => (jumps += x.jumped ? 1 : 0));
  assert.equal(jumps, 0);
});

t('手：肩からの向きが bittyくんの手になる（子どもでも同じ位置）', () => {
  for (const sw of [0.2, 0.09]) {
    const s = run(initBody(), { sw, r: [1.2, -1.4] }, 0.6);
    const d = bodyToDrive(s, OPTS);
    assert.ok(d.hands[1] && d.hands[1].x > 150 && d.hands[1].y < -150, JSON.stringify(d.hands[1]));
    assert.ok(d.hands[0] && d.hands[0].y > 100);
  }
});

t('当たり判定：立っていると頭の高さの紙ひこうきに当たり、しゃがむと当たらない', () => {
  const planeY = (C.PLANE_Y[0] + C.PLANE_Y[1]) / 2;
  let s = run(initBody(), {}, 1.5);
  let av = avatarOf(s);
  assert.equal(hitTest(av, { x: av.ball.x, y: planeY }, C.PLANE_R), 'body');
  s = run(s, { crouch: 0.9 }, 0.6);
  av = avatarOf(s);
  assert.equal(hitTest(av, { x: av.ball.x, y: planeY }, C.PLANE_R), null, `ball.y=${av.ball.y}`);
  assert.equal(hitTest(av, { x: av.ball.x, y: C.PLANE_Y[0] }, C.PLANE_R), null);
  assert.equal(hitTest(av, { x: av.ball.x, y: C.PLANE_Y[1] }, C.PLANE_R), null);
});

t('当たり判定：ころがる岩は 立っていると足に当たり、ジャンプの間（高いところ）は当たらない', () => {
  const s = run(initBody(), {}, 1.5);
  const rockY = C.GROUND_Y - C.ROCK_R;
  let av = avatarOf(s);
  assert.equal(hitTest(av, { x: av.ball.x, y: rockY }, C.ROCK_R, false, C.HIT_ROCK), 'leg');
  // ジャンプの真ん中あたり（0.2〜0.8）は越えられる
  for (const u of [0.17, 0.5, 0.83]) {
    av = avatarOf(s, jumpArc(u));
    assert.equal(hitTest(av, { x: av.ball.x, y: rockY }, C.ROCK_R, false, C.HIT_ROCK), null, `u=${u}`);
  }
});

t('当たり判定：火の玉は 横に よければ当たらない', () => {
  let s = run(initBody(), {}, 1.5);
  const av0 = avatarOf(s);
  const fx = av0.ball.x;
  assert.equal(hitTest(av0, { x: fx, y: 520 }, C.FIRE_R), 'body');
  s = run(s, { cx: 0.5 + 0.16 * 0.5 }, 1);
  const av = avatarOf(s);
  for (let y = 0; y < C.GROUND_Y; y += 20) assert.equal(hitTest(av, { x: fx, y }, C.FIRE_R), null, `y=${y} ballx=${av.ball.x}`);
});

t('コイン：手をのばすと取れる。手を下げていると頭の上のコインは取れない', () => {
  let s = run(initBody(), {}, 1);
  let av = avatarOf(s);
  const coin = { x: av.ball.x + 200, y: 260 };
  assert.equal(grabTest(av, coin, C.COIN_R, true), null);
  s = run(s, { r: [1.6, -2.4] }, 0.5);
  av = avatarOf(s);
  assert.equal(grabTest(av, coin, C.COIN_R, true), 1, JSON.stringify(av.hands[1]));
});

console.log(`\n${ok} tests passed`);
