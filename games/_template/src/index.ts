// ゲームの雛形（Phaser 3）。コピーして games/<id>/ を作り、meta と scene.ts を書き換える。
//
// 守ること（CLAUDE.md・docs/00）
// - このファイルは GameModule を default export する。meta.id はフォルダ名と同じにする
// - Phaser やゲーム本体は mount() の中で動的 import する（メニュー表示とテストを軽くするため。トップで import しない）
// - 支払いは ctx.pay / ctx.spectator だけ。金額は meta.pricing から読む（管理画面の上書きが入る）
// - pause()/resume() で進行を完全に止める（何度呼ばれても安全に）
// - unmount() でタイマー・音・カメラ・イベントを全部解放する
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.svg';

type PhaserGame = import('phaser').Game;

let phaserGame: PhaserGame | null = null;
let paused = false;

const game: GameModule = {
  meta: {
    id: '_template', // ← フォルダ名に変える
    title: 'ひながた', // メニューに出す名前
    subtitle: 'やじるしで うごかそう', // 一行説明（ひらがな多め）
    thumbnail, // 16:9 の画像（src/thumb.svg を差し替える）
    controls: 'keyboard',
    players: 1,
    pricing: {
      play: 100,
      continue: 50,
      items: [{ id: 'speed', label: 'スピードアップ', sats: 20 }],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    const Phaser = (await import('phaser')).default;
    const { MainScene } = await import('./scene');
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: 1920,
      height: 1080,
      backgroundColor: '#0B1530',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH }, // どの解像度でも全体が収まる
      physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 0 } } },
      // 音は ctx.audio を使う（シェルが音量と後片付けをする）。Phaser の音を使う場合は unmount で止める
      audio: { noAudio: true },
      scene: [new MainScene(ctx, game)],
    });
  },

  async unmount() {
    phaserGame?.destroy(true);
    phaserGame = null;
  },

  pause() {
    if (paused || !phaserGame) return;
    paused = true;
    phaserGame.loop.sleep(); // 更新・物理・タイマー・tween がすべて止まる
  },

  resume() {
    if (!paused || !phaserGame) return;
    paused = false;
    phaserGame.loop.wake(true); // true：止まっていた時間を飛ばさない
  },
};

// シーンから「いま止まっているか」を見る用（ctx.input のイベントは止まっていても届くので、ここで無視する）
export function isPaused(): boolean {
  return paused;
}

export default game;
