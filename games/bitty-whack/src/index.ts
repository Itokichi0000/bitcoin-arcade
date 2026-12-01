// インフレもぐらたたき — 穴から出てくる インフレもぐらを、カメラの前で手を ふりおろして たたくゲーム
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser とゲーム本体は mount() の中で動的 import する
// - 支払いは ctx.pay / ctx.spectator だけ。金額は meta.pricing から読む
// - pause()/resume() で進行を完全に止める（冪等）。再開時は3秒カウントダウン
// - カメラが使えないときはキーボード（1〜9／矢印＋スペース）・マウスで遊べる。映像は保存も送信もしない
// - unmount() で Phaser・イベント・フレーム購読・カメラを全部解放する
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;
type WhackScene = import('./scene').WhackScene;
type DevCam = { feed(pose: import('./synth').SynthPose | null): void };

let phaserGame: PhaserGame | null = null;
let scene: WhackScene | null = null;
let paused = false;
let mountId = 0;
let ctxRef: GameContext | null = null;
let wrap: HTMLElement | null = null;
let offs: (() => void)[] = [];

const game: GameModule = {
  meta: {
    id: 'bitty-whack',
    title: 'インフレもぐらたたき',
    subtitle: 'てを ふりおろして もぐらを たたけ！',
    thumbnail,
    screenshot,
    description: 'あなから でてくる インフレもぐらを、てで パン！と たたこう。bittyくんは たたいちゃ ダメ！ さいごは もぐらラッシュ！',
    playTime: '1ぷん15びょう',
    controls: 'camera-hands',
    gestures: true,
    players: 1,
    pricing: {
      play: 0,
      // 観客が払う（ctx.spectator）品物。管理画面で金額を上書きできるようここに置く
      items: [{ id: 'gold', label: 'きんいろもぐらを よぶ', sats: 0 }],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    const id = ++mountId;
    ctxRef = ctx;
    wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#140B30;';
    container.append(wrap);

    // フォントを少しだけ待つ（キャンバスの文字が別のフォントにならないように）
    try {
      await Promise.race([
        Promise.all([document.fonts.load('800 64px "M PLUS Rounded 1c"'), document.fonts.load('64px "DotGothic16"')]),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    } catch {
      /* フォントが無くても遊べる */
    }
    if (id !== mountId) return;
    const Phaser = (await import('phaser')).default;
    const { WhackScene } = await import('./scene');
    if (id !== mountId) return; // 読み込み中に unmount された
    scene = new WhackScene(ctx, game, { isPaused: () => paused });
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: wrap,
      width: 1920,
      height: 1080,
      backgroundColor: '#140B30',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio と自前の Web Audio
      banner: false,
      scene: [scene],
    });
    const g = phaserGame;
    g.events.once('ready', () => {
      if (paused && phaserGame === g) g.loop.sleep();
    });

    // カメラは裏で起動（モデルの読み込みに時間がかかるので mount を待たせない）。失敗したらキーボード・マウスで遊ぶ
    const cam = ctx.camera;
    if (!cam) scene.setCameraState('off');
    else {
      scene.setCameraState('loading');
      offs.push(cam.onFrame((f) => scene?.onCameraFrame(f)));
      cam
        .start('pose')
        .then(() => {
          if (id !== mountId) {
            cam.stop(); // 起動中に終わった：念のため止める
            return;
          }
          scene?.setCameraState('on', cam.previewElement());
        })
        .catch((e) => {
          console.warn('[bitty-whack] カメラが使えないのでキーボードで遊びます', e);
          if (id === mountId) scene?.setCameraState('off');
        });
    }

    // 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザで身振りを確かめる用。本番ビルドには入らない）
    if (import.meta.env.DEV) {
      const { synthFrame } = await import('./synth');
      if (id !== mountId) return;
      (window as unknown as { __bittyWhackCam?: DevCam }).__bittyWhackCam = {
        feed: (pose) => {
          scene?.setCameraState('on');
          scene?.onCameraFrame(synthFrame(pose));
        },
      };
    }
  },

  async unmount() {
    mountId++;
    offs.forEach((f) => f());
    offs = [];
    scene?.dispose();
    scene = null;
    // destroy は次のフレームで実行される。pause 中（名前入力のあとなど）はループが寝ていて消えないので起こす
    phaserGame?.destroy(true);
    phaserGame?.loop.wake();
    phaserGame = null;
    try {
      ctxRef?.camera?.stop();
    } catch {
      /* もう止まっている */
    }
    ctxRef = null;
    wrap?.remove();
    wrap = null;
    paused = false;
    if (import.meta.env.DEV) delete (window as unknown as { __bittyWhackCam?: DevCam }).__bittyWhackCam;
  },

  pause() {
    if (paused) return;
    paused = true;
    phaserGame?.loop.sleep(); // 更新・描画・tween・タイマーが止まる
    scene?.onPause();
  },

  resume() {
    if (!paused) return;
    paused = false;
    scene?.onResume(); // プレイ中なら3秒カウントダウンしてから再開
    phaserGame?.loop.wake(true); // true：止まっていた時間を飛ばさない
  },
};

export default game;
