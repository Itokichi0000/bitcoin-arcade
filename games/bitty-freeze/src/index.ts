// ピタッと bitty — インフレおにが うしろを むいている間に その場で足ぶみして進み、
// ふりむいたら ピタッと止まる、からだで遊ぶゲーム（カメラが主役。キーボードでも遊べる）
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser とゲーム本体は mount() の中で動的 import する
// - 支払いは ctx.pay / ctx.spectator だけ（このゲームは開始時の支払いだけ。シェルが行う）。金額は meta.pricing
// - pause()/resume() で進行を完全に止める（冪等）。再開時は3秒カウントダウン
// - カメラが無い・使えないときはキーボード（スペース連打）で最後まで遊べる。映像は保存も送信もしない
// - unmount() で Phaser・イベント・フレーム購読・カメラを全部解放する
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;
type Scene = import('./scene').FreezeScene;
type SynthPose = import('./synth-pose').SynthPose;

let phaserGame: PhaserGame | null = null;
let scene: Scene | null = null;
let paused = false;
let mountId = 0;
let ctxRef: GameContext | null = null;
let offs: (() => void)[] = [];

// 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザにはカメラがないため）
type BotMode = 'off' | 'good' | 'clumsy' | 'still' | 'march' | 'handup' | 'away';
interface DevHook {
  scene: () => Scene | null;
  feed(pose: SynthPose | null): void;
  bot(mode: BotMode, opts?: { sw?: number }): void;
}

const game: GameModule = {
  meta: {
    id: 'bitty-freeze',
    title: 'ピタッと bitty',
    subtitle: 'あしぶみで すすんで、ピタッと とまれ！',
    thumbnail,
    screenshot,
    description:
      'インフレおにが うしろを むいたら その場で あしぶみ！ ふりむいたら ピタッと とまって、おにに タッチしよう！',
    playTime: '75びょう',
    controls: 'camera-body',
    gestures: true,
    players: 1,
    pricing: { play: 0 },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    ctxRef = ctx;
    const id = ++mountId;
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
    const { FreezeScene } = await import('./scene');
    if (id !== mountId) return; // 読み込み中に unmount された
    scene = new FreezeScene(ctx, game, { isPaused: () => paused });
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: 1920,
      height: 1080,
      backgroundColor: '#1B1046',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio と自前の WebAudio
      banner: false,
      scene: [scene],
    });

    // カメラ（あれば）。使えない・許可されないときはキーボードで遊ぶ
    const cam = ctx.camera;
    if (!cam) {
      scene.setCameraState('off');
    } else {
      scene.setCameraState('loading');
      offs.push(cam.onFrame((f) => scene?.onCameraFrame(f)));
      cam
        .start('pose')
        .then(() => {
          if (id !== mountId) return void cam.stop(); // 起動中に終わった
          scene?.setCameraVideo(cam.previewElement());
          scene?.setCameraState('on');
        })
        .catch((e) => {
          console.warn('[bitty-freeze] カメラなしで続けます（キーボードで遊べます）', e);
          if (id === mountId) scene?.setCameraState('off');
        });
    }

    if (import.meta.env.DEV) {
      const { synthFrame } = await import('./synth-pose');
      if (id !== mountId) return;
      let timer: ReturnType<typeof setInterval> | null = null;
      let t = 0;
      let seed = 1;
      const feed = (p: SynthPose | null) => scene?.onCameraFrame(synthFrame(p));
      const hook: DevHook = {
        scene: () => scene,
        feed,
        bot(mode, opts = {}) {
          if (timer) clearInterval(timer);
          timer = null;
          if (mode === 'off') return;
          const sw = opts.sw ?? 0.16;
          timer = setInterval(() => {
            if (paused) return;
            t += 1 / 30;
            seed++;
            const s = scene;
            const base = { sw, jitter: 0.003, seed };
            const march = { ...base, march: t * Math.PI * 2 * 1.9, marchAmp: 0.8 };
            if (mode === 'away') return feed(null);
            if (mode === 'still') return feed(base);
            if (mode === 'march') return feed(march);
            if (mode === 'handup') return feed({ ...base, handUp: true });
            if (!s) return;
            // good：数えている間は足ぶみ、ふりむいたら止まる、ゴールでは手をあげる
            // clumsy：ときどき止まりそこねる（見つかる場面の確認用）
            const free = s.state !== 'play' || s.phase === 'ready' || s.phase === 'count';
            if (s.state === 'play' && s.atGoal && free) return feed({ ...base, handUp: true });
            if (free) return feed(march);
            if (mode === 'clumsy' && s.phase === 'watch' && Math.floor(t / 4) % 2 === 0) return feed(march);
            feed(base);
          }, 1000 / 30);
        },
      };
      (window as unknown as { __bittyFreeze?: DevHook }).__bittyFreeze = hook;
      offs.push(() => {
        if (timer) clearInterval(timer);
        delete (window as unknown as { __bittyFreeze?: DevHook }).__bittyFreeze;
      });
    }
  },

  async unmount() {
    mountId++;
    offs.forEach((f) => f());
    offs = [];
    scene?.dispose();
    scene = null;
    // destroy は次のフレームで実行される。pause 中（名前入力のあと）はループが寝ていて消えないので起こす
    phaserGame?.destroy(true);
    phaserGame?.loop.wake();
    phaserGame = null;
    try {
      ctxRef?.camera?.stop();
    } catch {
      /* もう止まっている */
    }
    ctxRef = null;
    paused = false;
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
