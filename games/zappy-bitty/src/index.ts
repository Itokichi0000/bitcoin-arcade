// Zappy Bitty（既存ゲームの移植）。中身は src/module.ts と src/game/（元のゲーム）
import { createZappyModule, type ZappyTuning } from './module';
import thumbnail from './assets/thumb.webp';
import screenshot from './assets/screenshot.jpg';

// ---- 調整値（ボタン版） ----
// 元のゲームは 90本・250本かけて難しくなるが、ブースの1〜2分（だいたい 5〜40本）で山場が来るように縮めた。
// 最初の3本はすき間が広い（constants.ts の INTRO）。ステージの並びは module.ts の BUTTON_ZONES
export const BUTTONS: ZappyTuning = {
  obstacles: {
    baseSpeed: 150,
    maxSpeed: 205,
    lateSpeed: 255,
    baseGap: 178,
    minGap: 140,
    lateGap: 122,
    baseSpacing: 240,
    minSpacing: 210,
    lateSpacing: 186,
    rampScore: 30,
    lateScore: 75,
  },
};

export default createZappyModule({
  meta: {
    id: 'zappy-bitty',
    title: 'Zappy Bitty',
    subtitle: 'ボタンで はばたいて すきまを くぐろう',
    thumbnail,
    screenshot,
    description:
      'ボタンで bittyくんを はばたかせて、ローソク足の すきまを くぐりぬけよう！ すすむほど ビットコインの れきしも すすむよ。',
    playTime: '1〜2ふん',
    controls: 'keyboard',
    gestures: true, // カメラの身振り（両腕を ばさっ）でも遊べる
    players: 1,
    pricing: { play: 0, continue: 0 },
  },
  mode: 'buttons',
  gestures: true,
  tuning: BUTTONS,
  // gesture: true はカメラが使えるときだけ、false は使えないときだけ出すカード
  howTo: [
    { icon: 'flap', text: 'りょううでを\nばさっ！と ふると\nはばたく', gesture: true },
    { icon: 'button', text: 'スペースか\nAボタンでも OK', gesture: true },
    { icon: 'button', text: 'スペースか Aボタンで\nはばたく', gesture: false },
    { icon: 'gap', text: 'ローソク足の\nすきまを くぐろう' },
    { icon: 'legend', text: 'みどり＝あがった\nあか＝さがった', gesture: false },
  ],
});
