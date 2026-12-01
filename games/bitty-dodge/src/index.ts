// よけろ！ビッティ — カメラの前で 体ごと うごいて、インフレの火の玉・手数料の岩・詐欺メールを よけるゲーム。
// ₿コインは 手でタッチして とる。キーボード（← → で うごく・↓ で しゃがむ・スペースで ジャンプ）でも最後まで遊べる。
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser とゲーム本体は mount() の中で動的 import する
// - 支払いは ctx.pay / ctx.spectator だけ。金額は meta.pricing から読む
// - pause()/resume() で進行を完全に止める（冪等）。再開時は3秒カウントダウン
// - カメラが使えない・許可されないときはキーボードで遊べる。映像は保存も送信もしない（隅に小さく映すだけ）
// - unmount() で Phaser・イベント・フレーム購読・カメラを全部解放する
import type { CameraFrame, GameContext, GameModule } from '@bg/types';
import { PREVIEW_H, PREVIEW_W } from './config';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;
type DodgeScene = import('./scene').DodgeScene;
type DevGesture = { feed(pose: import('./synth-pose').SynthPose | null): void };

let phaserGame: PhaserGame | null = null;
let scene: DodgeScene | null = null;
let paused = false;
let disposed = true;
let ctxRef: GameContext | null = null;
let wrap: HTMLElement | null = null;
let preview: Preview | null = null;
let offs: (() => void)[] = [];

// 骨組みの線（MediaPipe Pose の番号）
const BONES: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];

/** 左下のカメラの小さなプレビュー（鏡像の映像＋読みとった骨組み） */
class Preview {
  box = document.createElement('div');
  private cv = document.createElement('canvas');
  private label = document.createElement('div');
  private videoCss = '';
  constructor(private video: HTMLVideoElement | null) {
    this.box.style.cssText =
      'position:absolute;z-index:2;overflow:hidden;border-radius:14px;border:3px solid rgba(0,229,255,0.85);box-shadow:0 0 18px rgba(0,229,255,0.45);background:#05030F;pointer-events:none;visibility:hidden;';
    if (video) {
      this.videoCss = video.style.cssText;
      video.style.position = 'absolute';
      video.style.inset = '0';
      video.style.width = '100%';
      video.style.height = '100%';
      video.style.objectFit = 'cover';
      video.style.filter = 'brightness(0.85) saturate(0.8)';
      this.box.append(video);
    }
    this.cv.width = PREVIEW_W * 2;
    this.cv.height = PREVIEW_H * 2;
    this.cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;';
    this.box.append(this.cv);
    this.label.style.cssText =
      'position:absolute;left:0;right:0;bottom:6%;text-align:center;font:800 18px "M PLUS Rounded 1c",sans-serif;color:#fff;text-shadow:0 2px 4px #000;';
    this.box.append(this.label);
  }
  show(on: boolean) {
    this.box.style.visibility = on ? 'visible' : 'hidden';
  }
  layout(left: number, top: number, scale: number) {
    this.box.style.left = `${left + 24 * scale}px`;
    this.box.style.top = `${top + (1080 - PREVIEW_H - 24) * scale}px`;
    this.box.style.width = `${PREVIEW_W * scale}px`;
    this.box.style.height = `${PREVIEW_H * scale}px`;
    this.label.style.fontSize = `${Math.max(10, 22 * scale)}px`;
  }
  draw(f: CameraFrame) {
    const g = this.cv.getContext('2d');
    if (!g) return;
    const w = this.cv.width;
    const h = this.cv.height;
    g.clearRect(0, 0, w, h);
    const lm = f.person?.landmarks;
    this.label.textContent = lm ? '' : 'うつってないよ';
    if (!lm) return;
    // 映像は object-fit: cover。カメラは 16:9 なので そのまま重なる
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(247,147,26,0.95)';
    g.lineWidth = 7;
    for (const [a, b] of BONES) {
      const p = lm[a];
      const q = lm[b];
      if (!p || !q || p.visibility < 0.5 || q.visibility < 0.5) continue;
      g.beginPath();
      g.moveTo(p.x * w, p.y * h);
      g.lineTo(q.x * w, q.y * h);
      g.stroke();
    }
    g.fillStyle = '#00E5FF';
    for (const i of [0, 15, 16, 19, 20]) {
      const p = lm[i];
      if (!p || p.visibility < 0.5) continue;
      g.beginPath();
      g.arc(p.x * w, p.y * h, i === 0 ? 14 : 10, 0, Math.PI * 2);
      g.fill();
    }
  }
  dispose() {
    if (this.video) {
      this.video.remove();
      this.video.style.cssText = this.videoCss; // 共有の video 要素なので見た目を元に戻す
    }
    this.box.remove();
  }
}

const game: GameModule = {
  meta: {
    id: 'bitty-dodge',
    title: 'よけろ！ビッティ',
    subtitle: 'からだを うごかして よけよう！',
    thumbnail,
    screenshot,
    description:
      'カメラの まえで よこに うごいて・しゃがんで・ジャンプ！ インフレの ひのたまを よけて、₿コインは てで タッチしよう。',
    playTime: '1ぷん15びょう',
    controls: 'camera-body',
    players: 1,
    pricing: {
      play: 0,
      continue: 0,
      // 観客が払う（ctx.spectator）品物の金額。管理画面で上書きできるようここに置く
      items: [{ id: 'coinrain', label: '₿コインの あめを ふらせる', sats: 0 }],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    disposed = false;
    ctxRef = ctx;

    wrap = document.createElement('div');
    wrap.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:#05030F;';
    container.append(wrap);

    try {
      await Promise.race([
        Promise.all([document.fonts.load('800 64px "M PLUS Rounded 1c"'), document.fonts.load('64px "DotGothic16"')]),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    } catch {
      /* フォントが無くても遊べる */
    }
    if (disposed) return;

    const Phaser = (await import('phaser')).default;
    const { DodgeScene } = await import('./scene');
    if (disposed) return;
    scene = new DodgeScene(ctx, game, { isPaused: () => paused });
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: wrap,
      width: 1920,
      height: 1080,
      backgroundColor: '#05030F',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio と自前の WebAudio
      banner: false,
      scene: [scene],
    });
    phaserGame.canvas.style.position = 'relative';

    preview = new Preview(ctx.camera ? ctx.camera.previewElement() : null);
    wrap.append(preview.box);
    const sync = () => {
      if (!preview || !phaserGame || !wrap) return;
      const cr = phaserGame.canvas.getBoundingClientRect();
      const wr = wrap.getBoundingClientRect();
      preview.layout(cr.left - wr.left, cr.top - wr.top, cr.width / 1920);
    };
    phaserGame.scale.on('resize', sync);
    const ro = new ResizeObserver(() => requestAnimationFrame(sync));
    ro.observe(wrap);
    offs.push(() => ro.disconnect());
    requestAnimationFrame(sync);

    const feed = (f: CameraFrame) => {
      scene?.onCameraFrame(f);
      if (!paused) preview?.draw(f);
    };

    // カメラは裏で起動（モデル読み込みに時間がかかるので mount を待たせない）。失敗したらキーボードで遊ぶ
    const cam = ctx.camera;
    if (!cam) scene.setCameraState('off');
    else {
      scene.setCameraState('loading');
      cam
        .start('pose')
        .then(() => {
          if (disposed) {
            cam.stop();
            return;
          }
          offs.push(cam.onFrame(feed));
          preview?.show(true);
          sync();
          scene?.setCameraState('on');
        })
        .catch((e) => {
          console.warn('[bitty-dodge] カメラが使えないのでキーボードで遊びます', e);
          scene?.setCameraState('off');
        });
    }

    // 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザにはカメラがないため）。本番ビルドには入らない
    if (import.meta.env.DEV) {
      const { synthFrame } = await import('./synth-pose');
      if (disposed) return;
      const w = window as unknown as { __bittyDodge?: DodgeScene; __dodgeGesture?: DevGesture };
      w.__bittyDodge = scene;
      w.__dodgeGesture = {
        feed: (pose) => {
          scene?.setCameraState('on');
          preview?.show(true);
          feed(synthFrame(pose));
        },
      };
    }
  },

  async unmount() {
    disposed = true;
    offs.forEach((f) => f());
    offs = [];
    scene?.dispose();
    scene = null;
    phaserGame?.destroy(true);
    // destroy は次のフレームで実行される。pause 中（名前入力のあと）はループが寝ているので起こす
    phaserGame?.loop.wake();
    phaserGame = null;
    try {
      ctxRef?.camera?.stop();
    } catch {
      /* もう止まっている */
    }
    preview?.dispose();
    preview = null;
    wrap?.remove();
    wrap = null;
    ctxRef = null;
    paused = false;
    if (import.meta.env.DEV) {
      const w = window as unknown as Record<string, unknown>;
      delete w.__bittyDodge;
      delete w.__dodgeGesture;
    }
  },

  pause() {
    if (paused) return;
    paused = true;
    phaserGame?.loop.sleep();
    scene?.onPause();
  },

  resume() {
    if (!paused) return;
    paused = false;
    scene?.onResume();
    phaserGame?.loop.wake(true);
  },
};

export default game;
