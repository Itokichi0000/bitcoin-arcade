// ビッティシューター：bittyくんで「インフレぐんだん」を撃ち落とすシューティング。
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser やゲーム本体は mount() の中で動的 import する（トップで import しない）
// - 支払いは ctx.pay / ctx.spectator だけ。金額は meta.pricing から読む（管理画面の上書きが入る）
// - pause()/resume() で進行を完全に止める（何度呼ばれても安全）
// - unmount() でタイマー・音・イベント・観客課金の品を全部解放する
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;
type Scene = import('./scene').MainScene;

let phaserGame: PhaserGame | null = null;
let scene: Scene | null = null;
let paused = false;
let mountId = 0;
let camOff: (() => void) | null = null;
let camCtx: GameContext | null = null;

// 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザにはカメラがないため）
type DevGesture = { feed(pose: import('./gesture-synth').SynthPose | null): void };

const game: GameModule = {
  meta: {
    id: 'bitty-shooter',
    title: 'ビッティシューター',
    subtitle: 'インフレを うちおとせ！',
    thumbnail,
    screenshot,
    description:
      'ならんで せめてくる インフレの てきを うちおとそう！ ₿の たてに かくれて、さいごは ボスを たおせ！',
    playTime: '2ふん',
    controls: 'keyboard',
    gestures: true, // カメラの身振りでも遊べる（からだで よこに うごく・手をあげて ビーム／えらぶ）
    players: 1,
    pricing: {
      play: 0,
      continue: 0,
      items: [
        { id: 'rapid', label: 'ライトニングれんしゃ（30びょう）', sats: 30 },
        // ② 観客が払う品（ctx.spectator）。金額を管理画面で変えられるよう pricing に置く
        { id: 'ally', label: 'みかたを おくる', sats: 0 },
        { id: 'enemy', label: 'てきを おくる', sats: 0 },
      ],
    },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    const id = ++mountId;
    const Phaser = (await import('phaser')).default;
    const { MainScene } = await import('./scene');
    if (id !== mountId) return; // 読み込み中に unmount された
    scene = new MainScene(ctx, game);
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: 1920,
      height: 1080,
      backgroundColor: '#0B1530',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio を使う
      banner: false,
      scene: [scene],
    });
    if (import.meta.env.DEV) (window as unknown as { __bittyShooter?: Scene }).__bittyShooter = scene;

    // カメラ（あれば）。使えない・許可されないときは今までどおりキーボード等で遊ぶ
    const cam = ctx.camera;
    if (cam) {
      camCtx = ctx;
      camOff = cam.onFrame((f) => scene?.onCameraFrame(f));
      cam
        .start('pose')
        .then(() => {
          if (id === mountId) scene?.setCameraVideo(cam.previewElement());
        })
        .catch((e) => console.warn('[bitty-shooter] カメラなしで続けます', e));
    }
    if (import.meta.env.DEV) {
      const { synthFrame } = await import('./gesture-synth');
      if (id !== mountId) return;
      (window as unknown as { __bittyGesture?: DevGesture }).__bittyGesture = {
        feed: (pose) => scene?.onCameraFrame(synthFrame(pose)),
      };
    }
  },

  async unmount() {
    mountId++;
    camOff?.(); // カメラのフレームの受けとりをやめて、カメラを止める
    camOff = null;
    camCtx?.camera?.stop();
    camCtx = null;
    scene?.cleanup(); // 観客課金の品を外す・入力の解除
    scene = null;
    // Phaser の destroy は次のフレームで実行される。pause 中（名前入力の後など）はループが寝ていて
    // いつまでも消えないので、起こしてから消す
    phaserGame?.destroy(true);
    phaserGame?.loop.wake();
    phaserGame = null;
    paused = false;
    if (import.meta.env.DEV) {
      delete (window as unknown as { __bittyShooter?: Scene }).__bittyShooter;
      delete (window as unknown as { __bittyGesture?: DevGesture }).__bittyGesture;
    }
  },

  pause() {
    if (paused || !phaserGame) return;
    paused = true;
    phaserGame.loop.sleep(); // 更新・タイマー・tween・パーティクルがすべて止まる
  },

  resume() {
    if (!paused || !phaserGame) return;
    paused = false;
    phaserGame.loop.wake(true); // true：止まっていた時間を飛ばさない
  },
};

// ctx.input のイベントは止まっていても届くので、シーン側はこれで無視する
export function isPaused(): boolean {
  return paused;
}

export default game;
