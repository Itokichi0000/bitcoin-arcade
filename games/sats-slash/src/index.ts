// satsスラッシュ — 飛んでくるsatsを、手を振って切るカメラゲーム（docs/games/sats-slash.md）
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser とゲーム本体は mount() の中で動的 import する
// - 支払いは ctx.pay / ctx.spectator だけ。金額は meta.pricing から読む
// - pause()/resume() で進行を完全に止める（冪等）。再開時は3秒カウントダウン
// - カメラが使えないときはマウスのドラッグで遊べる。映像は保存も送信もしない（背景に暗く映すだけ）
// - unmount() でPhaser・イベント・フレーム購読を全部解放する
import type { GameContext, GameModule } from '@bg/types';
import { CAMERA_BG_BRIGHTNESS, CAMERA_BG_OPACITY } from './config';
import thumbnail from './assets/thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;
type SlashScene = import('./scene').SlashScene;

let phaserGame: PhaserGame | null = null;
let scene: SlashScene | null = null;
let paused = false;
let disposed = true;
let ctxRef: GameContext | null = null;
let wrap: HTMLElement | null = null;
let video: HTMLVideoElement | null = null;
let videoCssBefore = '';
let offs: (() => void)[] = [];

const game: GameModule = {
  meta: {
    id: 'sats-slash',
    title: 'satsスラッシュ',
    subtitle: 'てを ふって コインを きろう！',
    thumbnail,
    screenshot,
    description:
      'カメラの まえで てを ふって、とんでくる コインを きりまくれ！ まとめぎりで ボーナス。インフレばくだんは きっちゃ ダメ！',
    playTime: '1ぷん',
    controls: 'camera-hands',
    players: 1,
    pricing: {
      play: 0,
      continue: 0,
      // 観客が払う（ctx.spectator）品物の金額。管理画面で上書きできるようここに置く
      items: [
        { id: 'fever', label: 'フィーバーを おこす', sats: 0 },
        { id: 'goldcoin', label: '₿コインを なげる', sats: 0 },
      ],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    disposed = false;
    ctxRef = ctx;

    wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#05030F;';
    container.append(wrap);

    // 背景にカメラの鏡像を暗く映す（Phaser のキャンバスは透明にして上に重ねる）
    if (ctx.camera) {
      video = ctx.camera.previewElement();
      videoCssBefore = video.style.cssText;
      video.style.position = 'absolute';
      video.style.objectFit = 'cover';
      video.style.opacity = String(CAMERA_BG_OPACITY);
      video.style.filter = `brightness(${CAMERA_BG_BRIGHTNESS}) saturate(0.7)`;
      video.style.pointerEvents = 'none';
      video.style.visibility = 'hidden'; // 映るまで隠す
      wrap.append(video);
    }

    // フォントの読み込みを少しだけ待つ（キャンバスに描く文字が別のフォントにならないように）
    try {
      await Promise.race([
        Promise.all([
          document.fonts.load('800 64px "M PLUS Rounded 1c"'),
          document.fonts.load('900 64px "M PLUS Rounded 1c"'),
          document.fonts.load('64px "DotGothic16"'),
        ]),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    } catch {
      /* フォントが無くても遊べる */
    }
    if (disposed) return;

    const Phaser = (await import('phaser')).default;
    const { SlashScene } = await import('./scene');
    if (disposed) return;
    scene = new SlashScene(ctx, game, {
      isPaused: () => paused,
    });
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: wrap,
      width: 1920,
      height: 1080,
      transparent: true,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio
      input: { activePointers: 2 },
      scene: [scene],
    });
    phaserGame.canvas.style.position = 'relative';
    phaserGame.canvas.style.zIndex = '1';
    const syncVideo = () => {
      if (!video || !phaserGame || !wrap) return;
      const cr = phaserGame.canvas.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      video.style.left = `${cr.left - wr.left}px`;
      video.style.top = `${cr.top - wr.top}px`;
      video.style.width = `${cr.width}px`;
      video.style.height = `${cr.height}px`;
    };
    phaserGame.scale.on('resize', syncVideo);
    const ro = new ResizeObserver(() => requestAnimationFrame(syncVideo));
    ro.observe(wrap);
    offs.push(() => ro.disconnect());
    requestAnimationFrame(syncVideo);

    // カメラは裏で起動（モデル読み込みに時間がかかるので mount を待たせない）。失敗したらマウスで遊ぶ
    const cam = ctx.camera;
    if (!cam) {
      scene.setCameraState('off');
    } else {
      scene.setCameraState('loading');
      cam
        .start('hands')
        .then(() => {
          if (disposed) {
            cam.stop(); // 起動中に終わった：念のため止める
            return;
          }
          if (video) video.style.visibility = 'visible';
          syncVideo();
          offs.push(cam.onFrame((f) => scene?.onCameraFrame(f, video)));
          scene?.setCameraState('on');
        })
        .catch((e) => {
          console.warn('[sats-slash] カメラが使えないのでマウスで遊びます', e);
          if (video) video.style.visibility = 'hidden';
          scene?.setCameraState('off');
        });
    }
  },

  async unmount() {
    disposed = true;
    offs.forEach((f) => f());
    offs = [];
    scene?.dispose();
    scene = null;
    phaserGame?.destroy(true);
    // destroy は次のフレームで実行される。名前入力のあと（pause＝loop.sleep 中）に unmount されると
    // ループが寝たままで destroy が走らず、ゲームが裏に残ってしまうので起こしておく
    phaserGame?.loop.wake();
    phaserGame = null;
    try {
      ctxRef?.camera?.stop();
    } catch {
      /* もう止まっている */
    }
    if (video) {
      video.remove();
      video.style.cssText = videoCssBefore; // 共有の video 要素なので見た目を元に戻す
      video = null;
    }
    wrap?.remove();
    wrap = null;
    ctxRef = null;
    paused = false;
  },

  pause() {
    if (paused) return;
    paused = true;
    phaserGame?.loop.sleep(); // 更新・描画・tween がすべて止まる（コインは空中で止まる）
    scene?.onPause();
  },

  resume() {
    if (!paused) return;
    paused = false;
    // wake() はその場で1フレーム進めるので、先にカウントダウンを始めておく（止まっていた続きが1フレーム動かないように）
    scene?.onResume(); // プレイ中なら3秒カウントダウンしてから再開
    phaserGame?.loop.wake(true); // true：止まっていた時間を飛ばさない
  },
};

export default game;
