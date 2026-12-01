// アースストライク！ — 一人称のレール型シューティング（Three.js）。仕様：docs/games/earth-strike.md
//
// 守ること（CLAUDE.md・docs/00）
// - three とゲーム本体（./game）は mount() の中で動的 import する（メニュー表示と npm test を軽くするため）
// - 支払いは ctx.pay だけ（コンティニュー）。払う前に必ず pause()。金額は meta.pricing から読む
// - pause()/resume() は何度呼ばれても安全。止まっている間は描画ループ・音・時計ごと止める
// - unmount() で RAF・イベント・カメラ・音・WebGL を全部片付ける
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type Runner = import('./game').EarthGame;

let runner: Runner | null = null;
let paused = false;
let token = 0; // 読み込み中に unmount されたとき用

const game: GameModule = {
  meta: {
    id: 'earth-strike',
    title: 'アースストライク！',
    subtitle: 'うちゅうじんの むしから まちを まもれ！',
    thumbnail,
    screenshot,
    description: 'うちゅうじんの むしが まちに きた！ かたてで ねらって うちまくれ。てを あげると ボム！ さいごは そらの ぼせんを おとせ！',
    playTime: '2ふん',
    controls: 'camera-body',
    gestures: true, // からだ（かたてで ねらう・はんたいの てを あげて ボム）／マウス／キーボード
    players: 1,
    pricing: {
      play: 0,
      continue: 0,
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    const my = ++token;
    const [{ EarthGame }, { loadManifest, loadSound }, { loadArt }] = await Promise.all([import('./game'), import('./loaders'), import('./art')]);
    const { manifest, extras } = await loadManifest();
    const [art, createSound] = await Promise.all([loadArt(manifest, extras), loadSound()]);
    if (my !== token) {
      art.dispose();
      return; // 読み込み中にメニューへ戻った
    }
    runner = new EarthGame(container, ctx, game.meta, game, art, manifest, createSound);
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
