// サトシイーター：bittyくんが迷路の sats を食べる。インフレおばけに つかまるとアウト。
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser やゲーム本体は mount() の中で動的 import する（トップで import しない）
// - 支払いは ctx.pay / ctx.spectator だけ。金額は meta.pricing から読む
// - pause()/resume() で進行を完全に止める（おばけ・タイマー・HODLモードの残り時間）。何度呼ばれても安全
// - unmount() でタイマー・イベントを全部解放する
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;

let phaserGame: PhaserGame | null = null;
let paused = false;
let mounted = false;
let ctxRef: GameContext | null = null;

const game: GameModule = {
  meta: {
    id: 'satoshi-eater',
    title: 'サトシイーター',
    subtitle: 'satsを たべて にげろ！',
    thumbnail,
    screenshot,
    description:
      'めいろの satsを ぜんぶ たべよう！ インフレおばけに つかまらないように にげて、₿を たべたら はんげきの チャンス！',
    playTime: '2ふん',
    controls: 'keyboard',
    gestures: true, // うでで 向きを さしても あそべる（カメラ。無ければ キーボードだけ）
    players: 1,
    pricing: {
      play: 0,
      continue: 0,
      items: [
        { id: 'shoes', label: 'スピードぐつ（30びょう）', sats: 20 },
        // 観客が払うもの（ctx.spectator）。金額は管理画面で上書きできるようにここにも並べる
        { id: 'drop-btc', label: '₿を おとす', sats: 0 },
        { id: 'call-ghost', label: 'おばけを よぶ', sats: 0 },
      ],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    mounted = true;
    ctxRef = ctx;
    // フォントを先に読む（Phaser のテキストが代わりのフォントで描かれないように）
    try {
      await Promise.all([
        document.fonts.load('64px "DotGothic16"'),
        document.fonts.load('800 48px "M PLUS Rounded 1c"'),
      ]);
    } catch {
      /* 読めなくても遊べる */
    }
    const Phaser = (await import('phaser')).default;
    const { MainScene } = await import('./scene');
    if (!mounted) return; // 読み込み中にメニューへ戻された
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: 1920,
      height: 1080,
      backgroundColor: '#0B1530',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio
      banner: false,
      scene: [new MainScene(ctx, game)],
    });
    // 起動中に pause() された場合は、立ち上がったところで止める（シーン側も isPaused() で何もしない）
    const g = phaserGame;
    g.events.once('ready', () => {
      if (paused && phaserGame === g) g.loop.sleep();
    });
  },

  async unmount() {
    mounted = false;
    // カメラを止める（シーンの片付けでも止めるが、読み込み中に戻されたときのため ここでも）
    ctxRef?.camera?.stop();
    ctxRef = null;
    const g = phaserGame;
    phaserGame = null;
    if (g) {
      // Phaser の destroy は「次のフレーム」で実行される。pause 中（名前入力の後など）はループが止まっていて
      // いつまでも消えないので、起こしてから消す（次のフレームの最初に片付けが走り、シーンの update は呼ばれない）
      g.destroy(true);
      g.loop.wake();
    }
    paused = false;
  },

  pause() {
    if (paused) return;
    paused = true;
    phaserGame?.loop.sleep(); // 更新・タイマー・tween・描画が止まる
  },

  resume() {
    if (!paused) return;
    paused = false;
    phaserGame?.loop.wake(true); // true：止まっていた時間を飛ばさない
  },
};

// ctx.input のイベントは止まっていても届くので、シーンはこれで無視する
export function isPaused(): boolean {
  return paused;
}

export default game;
