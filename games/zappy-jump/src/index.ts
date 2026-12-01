// ジャンプでZappy Bitty：Zappy Bitty の入力を「本当にジャンプする」に置き換えたカメラ版。
// ゲーム部分は @bg/game-zappy-bitty をそのまま使い、ここでは設定（カメラ・やさしい調整値）だけを決める。
import { createZappyModule, type BoothZone, type ZappyTuning } from '@bg/game-zappy-bitty/module';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

// ---- 調整値（会場で試して変える） ----
// 子どもでも遊べるよう、元より すき間を広く・速度を遅く・落ちるのをゆっくりにした「やさしい設定」
// （カメラのジャンプ判定は 0.1〜0.2 秒ほど遅れるので、そのぶん余裕をもたせる）
// ジャンプ判定のしきい値は packages/camera（肩幅の 0.25 倍）。変えるときは統括に依頼
// ステージ：くぐった1本で2年すすむ（yearStep: 2）ので、8本でネオン街。
// 動くローソク足は少しだけ、紙ひこうき・敵・重力反転などのしかけは出さない
const CAMERA_ZONES: BoothZone[] = [
  { id: 'shibuya', startScore: 0, obstacles: { candle: 1 } },
  { id: 'sakura', startScore: 2, obstacles: { candle: 1 } },
  { id: 'tower', startScore: 4, obstacles: { candle: 1 } },
  { id: 'bay', startScore: 6, obstacles: { candle: 0.85, movingCandle: 0.15 }, movingAmplitude: 16, fud: null },
  { id: 'neon', startScore: 8, obstacles: { candle: 0.8, movingCandle: 0.2 }, movingAmplitude: 18, fud: null },
  { id: 'moon', startScore: 13, obstacles: { candle: 0.75, movingCandle: 0.25 }, movingAmplitude: 22, fud: null },
  { id: 'galaxy', startScore: 20, obstacles: { candle: 0.7, movingCandle: 0.3 }, movingAmplitude: 24, fud: null, enemies: undefined, flip: undefined },
];

export const EASY: ZappyTuning = {
  bird: {
    gravity: 950, // 元 1700。ふわっと落ちるので、ジャンプは 0.7〜0.9秒に1回で浮いていられる
    flapVelocity: -380, // 元 -440
    maxFallSpeed: 500, // 元 760
  },
  obstacles: {
    baseSpeed: 112, // 元 155
    maxSpeed: 150, // 元 250
    lateSpeed: 180, // 元 330
    baseGap: 245, // 元 172
    minGap: 215, // 元 126
    lateGap: 195, // 元 110
    baseSpacing: 300, // 元 236
    minSpacing: 270, // 元 196
    lateSpacing: 250, // 元 170
    rampScore: 14, // 元 90
    lateScore: 40, // 元 250
    maxDrift: 110, // 元 150：となりのすき間との高さの差を小さく
  },
  intro: { count: 4, extraGap: 50, guardMs: 15000 }, // はじめの まもり 15秒（ボタン版は 12秒）。カメラの遅れがあるぶん長め
  zones: CAMERA_ZONES,
};

export default createZappyModule({
  meta: {
    id: 'zappy-jump',
    title: 'ジャンプでZappy Bitty',
    subtitle: 'ほんとうに ジャンプして とぼう！',
    thumbnail,
    screenshot,
    description:
      'カメラの まえで ほんとうに ジャンプすると bittyくんが はばたく！ こどもでも とびやすい やさしい せっていだよ。',
    playTime: '1〜2ふん',
    controls: 'camera-body',
    players: 1,
    pricing: { play: 0, continue: 0 },
  },
  mode: 'camera',
  tuning: EASY,
  yearStep: 2,
  howTo: [
    { icon: 'stand', text: 'テープの うえに\nたってね' },
    { icon: 'jump', text: 'ジャンプで\nはばたく' },
    { icon: 'gap', text: 'すきまを くぐろう' },
  ],
});
