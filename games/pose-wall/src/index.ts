// ポーズで くぐれ！インフレのかべ — 奥から せまる かべの「人の形の穴」と おなじポーズを 体でとって すりぬける
// （カメラが主役。キーボードの矢印・スペースで ポーズを えらんでも 最後まで遊べる）
//
// 守ること（CLAUDE.md・docs/00）
// - Phaser とゲーム本体は mount() の中で動的 import する
// - 支払いは ctx.pay / ctx.spectator だけ（このゲームは開始時の支払いだけ。シェルが行う）。金額は meta.pricing
// - pause()/resume() で進行を完全に止める（冪等）。再開時は3秒カウントダウン
// - カメラが無い・使えないときはキーボードで最後まで遊べる。映像は保存も送信もしない
// - unmount() で Phaser・イベント・フレーム購読・カメラを全部解放する
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type PhaserGame = import('phaser').Game;
type Scene = import('./scene').PoseWallScene;
type BodyState = import('./poses').BodyState;

let phaserGame: PhaserGame | null = null;
let scene: Scene | null = null;
let paused = false;
let mountId = 0;
let ctxRef: GameContext | null = null;
let offs: (() => void)[] = [];

// 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザにはカメラがないため）
type BotMode = 'off' | 'good' | 'bad' | 'mix' | 'still' | 'away';
interface DevHook {
  scene: () => Scene | null;
  feed(body: BodyState | null, opts?: { sw?: number; hideLegs?: boolean }): void;
  bot(mode: BotMode, opts?: { sw?: number; hideLegs?: boolean; lead?: number }): void;
}

const game: GameModule = {
  meta: {
    id: 'pose-wall',
    title: 'ポーズで くぐれ！',
    subtitle: 'インフレのかべを からだで すりぬけろ！',
    thumbnail,
    screenshot,
    description: 'インフレのかべが せまってくる！ あなと おなじ ポーズを からだで とって すりぬけよう。ちがうと ぼよーん！',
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
    const { PoseWallScene } = await import('./scene');
    if (id !== mountId) return;
    scene = new PoseWallScene(ctx, game, { isPaused: () => paused });
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: 1920,
      height: 1080,
      backgroundColor: '#140C2E',
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      audio: { noAudio: true }, // 音は ctx.audio と自前の WebAudio
      banner: false,
      scene: [scene],
    });

    const cam = ctx.camera;
    if (!cam) {
      scene.setCameraState('off');
    } else {
      scene.setCameraState('loading');
      offs.push(cam.onFrame((f) => scene?.onCameraFrame(f)));
      cam
        .start('pose')
        .then(() => {
          if (id !== mountId) return void cam.stop();
          scene?.setCameraVideo(cam.previewElement());
          scene?.setCameraState('on');
        })
        .catch((e) => {
          console.warn('[pose-wall] カメラなしで続けます（キーボードで遊べます）', e);
          if (id === mountId) scene?.setCameraState('off');
        });
    }

    if (import.meta.env.DEV) {
      const { synthFrame } = await import('./synth-pose');
      const P = await import('./poses');
      if (id !== mountId) return;
      let timer: ReturnType<typeof setInterval> | null = null;
      let seed = 1;
      const feed: DevHook['feed'] = (b, o = {}) => scene?.onCameraFrame(synthFrame(b, { sw: o.sw ?? 0.15, hideLegs: o.hideLegs, jitter: 0.002, wobble: 5, seed: seed++ }));
      const hook: DevHook = {
        scene: () => scene,
        feed,
        bot(mode, opts = {}) {
          if (timer) clearInterval(timer);
          timer = null;
          if (mode === 'off') return;
          const lead = opts.lead ?? 0.5; // かべが ここまで来たら ポーズを とる（0〜1）
          timer = setInterval(() => {
            if (paused) return;
            const s = scene;
            if (mode === 'away') return feed(null, opts);
            if (!s || mode === 'still' || mode === 'bad') return feed(P.NEUTRAL, opts);
            if (s.state === 'howto') return feed(P.bodyOfPose(P.POSE.banzai), opts);
            const t = s.target;
            if (!t) return feed(P.NEUTRAL, opts);
            const prog = (s.playMs - t.t0) / t.plan.approachMs;
            // mix：3まいに1まいは わざと まちがえる
            const wrong = mode === 'mix' && Math.floor(t.plan.spawnMs / 1000) % 3 === 0;
            if (prog < lead) return feed(P.NEUTRAL, opts);
            feed(P.bodyOfPose(wrong ? P.POSE[t.def.id === 'tee' ? 'banzai' : 'tee'] : t.def), opts);
          }, 1000 / 30);
        },
      };
      (window as unknown as { __poseWall?: DevHook }).__poseWall = hook;
      offs.push(() => {
        if (timer) clearInterval(timer);
        delete (window as unknown as { __poseWall?: DevHook }).__poseWall;
      });
    }
  },

  async unmount() {
    mountId++;
    offs.forEach((f) => f());
    offs = [];
    scene?.dispose();
    scene = null;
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
