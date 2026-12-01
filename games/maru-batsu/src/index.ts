// ビットコイン ○×クイズ — もんだいが出たら、からだごと 左（○ ただしい）か 右（× まちがい）へ うごく、からだで遊ぶクイズ。
// カメラが主役。キーボード（← → か O / X）でも最後まで遊べる。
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
type Scene = import('./scene').QuizScene;
type SynthPose = import('./synth-pose').SynthPose;

let phaserGame: PhaserGame | null = null;
let scene: Scene | null = null;
let paused = false;
let mountId = 0;
let ctxRef: GameContext | null = null;
let offs: (() => void)[] = [];

// 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザにはカメラがないため）
// smart：正解へ（考えてから）うごく／wrong：まちがいへ／late：さいごの1びょうで正解へ とびこむ／mid：まんなかに いる
// o・x：そこに立ちつづける／random：ランダム／away：いなくなる
type BotMode = 'off' | 'smart' | 'wrong' | 'late' | 'mid' | 'o' | 'x' | 'random' | 'away';
interface DevHook {
  scene: () => Scene | null;
  feed(pose: SynthPose | null): void;
  bot(mode: BotMode, opts?: { sw?: number; speed?: number }): void;
}

const game: GameModule = {
  meta: {
    id: 'maru-batsu',
    title: 'ビットコイン ○×クイズ',
    subtitle: 'からだごと うごいて こたえよう！',
    thumbnail,
    screenshot,
    description: 'もんだいが でたら、○ だと おもったら ひだりへ、× なら みぎへ からだごと うごこう！ ぜんぶで 10もん。',
    playTime: '100びょう',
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
    const { QuizScene } = await import('./scene');
    if (id !== mountId) return;
    scene = new QuizScene(ctx, { isPaused: () => paused });
    phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: container,
      width: 1920,
      height: 1080,
      backgroundColor: '#0B0E30',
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
          console.warn('[maru-batsu] カメラなしで続けます（キーボードで遊べます）', e);
          if (id === mountId) scene?.setCameraState('off');
        });
    }

    if (import.meta.env.DEV) {
      const { synthFrame, cxFor } = await import('./synth-pose');
      if (id !== mountId) return;
      let timer: ReturnType<typeof setInterval> | null = null;
      let seed = 1;
      let cx = 0.5;
      let plan: { qi: number; phase: string; at: number; goal: 'o' | 'x' | 'mid' } | null = null;
      const feed = (p: SynthPose | null) => scene?.onCameraFrame(synthFrame(p));
      const hook: DevHook = {
        scene: () => scene,
        feed,
        bot(mode, opts = {}) {
          if (timer) clearInterval(timer);
          timer = null;
          if (mode === 'off') return;
          const sw = opts.sw ?? 0.16;
          const speed = opts.speed ?? 0.9; // 1秒に 画面の何割 うごくか（ふつうの歩き）
          cx = 0.5;
          plan = null;
          timer = setInterval(() => {
            if (paused) return;
            seed++;
            if (mode === 'away') return feed(null);
            const s = scene;
            let goal: 'o' | 'x' | 'mid' = 'mid';
            if (mode === 'o' || mode === 'x') goal = mode;
            else if (s && s.state === 'howto') goal = 'o';
            else if (s && s.state === 'play' && s.question) {
              const right: 'o' | 'x' = s.question.answer ? 'o' : 'x';
              const wrong: 'o' | 'x' = right === 'o' ? 'x' : 'o';
              const key = `${s.qi}`;
              if (!plan || `${plan.qi}` !== key) {
                const r = Math.random();
                plan = {
                  qi: s.qi,
                  phase: s.phase,
                  at: mode === 'late' ? 4.6 : 1 + Math.random() * 2.5,
                  goal: mode === 'smart' ? right : mode === 'wrong' ? wrong : mode === 'late' ? right : mode === 'mid' ? 'mid' : r < 0.5 ? 'o' : 'x',
                };
              }
              const t = s.phase === 'think' ? s.phaseT / 1000 : s.phase === 'intro' ? 0 : 99;
              if (mode === 'late') goal = t >= plan.at ? plan.goal : plan.goal === 'o' ? 'x' : 'o';
              else goal = t >= plan.at ? plan.goal : (s.choice ?? 'mid');
              if (s.phase === 'reveal' || s.phase === 'explain' || s.phase === 'lock') goal = s.choice ?? 'mid';
            }
            const target = cxFor(goal, sw);
            const step = speed / 30;
            cx += Math.max(-step, Math.min(step, target - cx));
            feed({ cx, sw, jitter: 0.003, seed });
          }, 1000 / 30);
        },
      };
      (window as unknown as { __maruBatsu?: DevHook }).__maruBatsu = hook;
      offs.push(() => {
        if (timer) clearInterval(timer);
        delete (window as unknown as { __maruBatsu?: DevHook }).__maruBatsu;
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
