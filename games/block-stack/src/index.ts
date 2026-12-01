// つみあげろ！ブロックチェーン — 左右に動くブロックを、タイミングよく落として高く積む 3D ゲーム（Three.js）
// カメラが主役：「ばんざい」か「てを たたく」で落とす。カメラが無くてもスペースで最後まで遊べる
//
// 守ること（CLAUDE.md・docs/00）
// - three とゲーム本体は mount() の中で動的 import する
// - 支払いは ctx.pay / ctx.spectator だけ（このゲームは開始時の支払いだけ。シェルが行う）。金額は meta.pricing
// - pause()/resume() は冪等。止まっている間は描画ループと進行を止める。再開時は3秒カウントダウン
// - unmount() で RAF・イベント・フレーム購読・カメラ・WebGL を全部解放する。映像は保存も送信もしない
import type { GameContext, GameModule } from '@bg/types';
import thumbnail from './thumb.webp';
import screenshot from './screenshot.jpg';

type Runner = import('./game').StackGame;
type SynthPose = import('./synth-pose').SynthPose;

let runner: Runner | null = null;
let paused = false;
let token = 0;
let ctxRef: GameContext | null = null;
let offs: (() => void)[] = [];

// 開発中だけ：合成フレームを流し込む（ヘッドレスのブラウザにはカメラがないため）
type BotMode = 'off' | 'good' | 'clap' | 'clumsy' | 'idle' | 'away';
interface DevHook {
  game: () => Runner | null;
  feed(pose: SynthPose | null): void;
  bot(mode: BotMode, opts?: { sw?: number }): void;
}

const game: GameModule = {
  meta: {
    id: 'block-stack',
    title: 'つみあげろ！ブロックチェーン',
    subtitle: 'ばんざいで ブロックを おとして つみあげよう！',
    thumbnail,
    screenshot,
    description: 'うごく ブロックを ばんざい（か てを たたく）で おとして、たかく つみあげよう！ ぴったり かさねると ボーナス！',
    playTime: '75びょう',
    controls: 'camera-body',
    gestures: true,
    players: 1,
    pricing: { play: 0 },
  },

  async mount(container: HTMLElement, ctx: GameContext) {
    paused = false;
    ctxRef = ctx;
    const my = ++token;
    try {
      await Promise.race([
        Promise.all([document.fonts.load('800 64px "M PLUS Rounded 1c"'), document.fonts.load('64px "DotGothic16"')]),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    } catch {
      /* フォントが無くても遊べる */
    }
    const [{ StackGame }, { loadArt }] = await Promise.all([import('./game'), import('./art')]);
    const art = await loadArt();
    if (my !== token) {
      art.dispose();
      return; // 読み込み中にメニューへ戻った
    }
    const g = new StackGame(container, ctx, game.meta, art);
    runner = g;
    offs.push(() => art.dispose());

    const cam = ctx.camera;
    if (cam) {
      g.setCameraState('loading');
      offs.push(cam.onFrame((f) => runner?.onCameraFrame(f)));
      cam
        .start('pose')
        .then(() => {
          if (my !== token) return void cam.stop();
          runner?.setCameraState('on', cam.previewElement());
        })
        .catch((e) => {
          console.warn('[block-stack] カメラなしで続けます（スペースで遊べます）', e);
          if (my === token) runner?.setCameraState('off');
        });
    }
    g.start();
    if (paused) g.pause();

    if (import.meta.env.DEV) {
      const { synthFrame } = await import('./synth-pose');
      if (my !== token) return;
      let timer: ReturnType<typeof setInterval> | null = null;
      let seed = 1;
      let holdUntil = 0;
      let lastPress = 0;
      const feed = (p: SynthPose | null) => runner?.onCameraFrame(synthFrame(p));
      const hook: DevHook = {
        game: () => runner,
        feed,
        bot(mode, opts = {}) {
          if (timer) clearInterval(timer);
          timer = null;
          if (mode === 'off') return;
          const sw = opts.sw ?? 0.16;
          timer = setInterval(() => {
            if (paused || !runner) return;
            seed++;
            const base = { sw, jitter: 0.002, seed };
            if (mode === 'away') return feed(null);
            const now = performance.now();
            const s = runner.debugState();
            const pose = mode === 'clap' ? 'clap' : 'up';
            const rest = mode === 'clap' ? 'apart' : 'down';
            if (now < holdUntil) return feed({ ...base, arms: pose });
            if (mode === 'idle') return feed({ ...base, arms: 'down' });
            let want = false;
            if (s.phase === 'howto' || s.phase === 'result') want = now - lastPress > 3000;
            else if (s.phase === 'play' && s.sliderX !== null && !s.falling && s.count <= 0) {
              // good：ほぼ まん中で落とす（反応の おくれを見こむ）。clumsy：ときどき ずれる
              const tol = mode === 'clumsy' ? 1.0 : 0.35;
              const lead = mode === 'clumsy' ? 0.9 : 0.5;
              // カメラの合図は CAM_LATENCY_MS 前の位置で落ちるので、その位置で ねらう
              want = Math.abs((s.sliderBackX ?? s.sliderX) - s.topX) < tol * lead + 0.1 && now - lastPress > 450;
            }
            if (want) {
              holdUntil = now + 180;
              lastPress = now;
              return feed({ ...base, arms: pose });
            }
            feed({ ...base, arms: rest });
          }, 1000 / 30);
        },
      };
      (window as unknown as { __blockStack?: DevHook }).__blockStack = hook;
      offs.push(() => {
        if (timer) clearInterval(timer);
        delete (window as unknown as { __blockStack?: DevHook }).__blockStack;
      });
    }
  },

  async unmount() {
    token++;
    offs.forEach((f) => f());
    offs = [];
    runner?.destroy();
    runner = null;
    try {
      ctxRef?.camera?.stop();
    } catch {
      /* もう止まっている */
    }
    ctxRef = null;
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
