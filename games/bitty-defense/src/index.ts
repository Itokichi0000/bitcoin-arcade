// ビッティ防衛隊 — 砲台型の一人称視点シューティング（Three.js）。仕様：docs/games/bitty-defense.md
//
// 守ること（CLAUDE.md・docs/00）
// - three とゲーム本体（./game）は mount() の中で動的 import する（メニュー表示と npm test を軽くするため）
// - 支払いは ctx.pay だけ。払う前に必ず pause()。金額は meta.pricing から読む
// - pause()/resume() は何度呼ばれても安全。止まっている間は描画ループ・時計ごと止める
// - unmount() で RAF・イベント・Pointer Lock・WebGL を全部片付ける
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type Runner = import('./game').DefenseGame;

let runner: Runner | null = null;
let paused = false;
let token = 0; // 読み込み中に unmount されたとき用

const game: GameModule = {
  meta: {
    id: 'bitty-defense',
    title: 'ビッティ防衛隊',
    subtitle: 'マウスで ねらって UFOを うちおとせ！',
    thumbnail,
    screenshot,
    description:
      'UFOと かいじゅうが まちに せめてきた！ マウスで ねらって うちまくれ。さいごは だいまおうと たいけつ！',
    playTime: '2ふん',
    controls: 'mouse',
    gestures: true, // カメラの身振りでも遊べる（ゆびで ねらう・てを あげて ため）
    players: 1,
    pricing: {
      play: 0,
      continue: 0,
      items: [{ id: 'cannon-boost', label: 'マイニングキャノン強化', sats: 30 }],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    const my = ++token;
    const [{ DefenseGame }, { loadArt }] = await Promise.all([import('./game'), import('./art')]);
    const art = await loadArt(); // Blender で作ったモデル（GLB）
    if (my !== token) {
      art.dispose();
      return; // 読み込み中にメニューへ戻った
    }
    runner = new DefenseGame(container, ctx, game.meta, game, art);
    runner.start();
    if (paused) runner.pause();
  },

  async unmount() {
    token++;
    runner?.destroy();
    runner = null;
    paused = false;
  },

  pause() {
    paused = true;
    runner?.pause();
  },

  resume() {
    paused = false;
    runner?.resume();
  },
};

export default game;
