// サンプルゲーム：ボタンを押すとスコアが増えるだけ。
// 支払い→プレイ→アイテム→コンティニュー→ランキング→メニュー の全部の流れを確かめるためのもの（本番では出ない）。
import type { GameContext, GameModule } from '@bg/types';
import { colors, el, fonts, howToPanel } from '@bg/ui';
import thumbnail from './thumb.svg';

const PLAY_MS = 20_000;
const CONTINUE_BONUS_MS = 10_000;
const CONTINUE_WAIT_MS = 10_000;
const DOUBLE_MS = 10_000;

type Phase = 'howto' | 'play' | 'continue' | 'end';

let ctx: GameContext | null = null;
let root: HTMLElement | null = null;
let raf = 0;
let offs: (() => void)[] = [];
let timers: number[] = [];

let phase: Phase = 'howto';
let paused = false;
let score = 0;
let remainMs = PLAY_MS; // 残り時間（pause中は減らない）
let doubleMs = 0; // 「2ばい」アイテムの残り
let continueMs = 0;
let lastT = 0;
let busy = false; // 支払い中

const ui = {
  score: null as HTMLElement | null,
  time: null as HTMLElement | null,
  msg: null as HTMLElement | null,
};

const game: GameModule = {
  meta: {
    id: '_sample',
    title: 'サンプル',
    subtitle: 'ボタンを れんだ！',
    thumbnail,
    controls: 'keyboard',
    players: 1,
    pricing: {
      play: 10,
      continue: 5,
      items: [{ id: 'double', label: '2ばい（10びょう）', sats: 3 }],
    },
  },

  async mount(container, c) {
    ctx = c;
    phase = 'howto';
    paused = false;
    score = 0;
    remainMs = PLAY_MS;
    doubleMs = 0;
    busy = false;

    ui.score = el('div', { style: { font: `200px ${fonts.retro}`, color: colors.orange } }, '0');
    ui.time = el('div', { style: { font: `64px ${fonts.retro}` } });
    ui.msg = el('div', { style: { font: `800 48px ${fonts.body}`, textAlign: 'center', whiteSpace: 'pre-line' } });
    root = el(
      'div',
      {
        style: {
          position: 'absolute',
          inset: '0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '24px',
          background: colors.navy,
          color: colors.white,
        },
      },
      ui.time,
      ui.score,
      ui.msg,
    );
    container.append(root);

    // 操作説明（3秒）
    const howto = howToPanel([
      { icon: '⌨️', text: 'スペースで +1' },
      { icon: '✖️', text: 'Xで 2ばい' },
      { icon: '⏱️', text: '20びょう' },
    ]);
    howto.style.position = 'absolute';
    root.append(howto);
    timers.push(
      window.setTimeout(() => {
        howto.remove();
        phase = 'play';
      }, 3000),
    );

    offs.push(
      c.input.on('ok', onOk),
      c.input.on('button2', () => void buyDouble()),
    );

    // 観客課金（今はダミー。フェーズ2で本物になる）
    c.spectator.offer({ itemId: 'bonus', label: '+10てん おくる', sats: 21 });
    offs.push(
      c.spectator.on('bonus', () => {
        score += 10;
        render();
      }),
    );

    lastT = performance.now();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(100, t - lastT);
      lastT = t;
      if (!paused) update(dt);
      render();
    };
    raf = requestAnimationFrame(loop);
  },

  async unmount() {
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    timers = [];
    offs.forEach((f) => f());
    offs = [];
    ctx?.spectator.withdraw('bonus');
    root?.remove();
    root = null;
    ctx = null;
  },

  pause() {
    paused = true;
  },

  resume() {
    paused = false;
    lastT = performance.now();
  },
};

function update(dt: number) {
  if (phase === 'play') {
    remainMs -= dt;
    doubleMs = Math.max(0, doubleMs - dt);
    if (remainMs <= 0) {
      remainMs = 0;
      ctx?.audio.sfx('gameover');
      if (game.meta.pricing.continue !== undefined) {
        phase = 'continue';
        continueMs = CONTINUE_WAIT_MS;
      } else void finish();
    }
  } else if (phase === 'continue') {
    continueMs -= dt;
    if (continueMs <= 0) void finish();
  }
}

function render() {
  if (!ui.score || !ui.time || !ui.msg) return;
  ui.score.textContent = String(score);
  ui.time.textContent = `のこり ${Math.ceil(remainMs / 1000)}びょう${doubleMs > 0 ? '　✖️2ばい！' : ''}`;
  const p = game.meta.pricing; // 金額は必ず meta.pricing から読む（管理画面の上書きが反映される）
  if (phase === 'play') ui.msg.textContent = paused ? 'ていし中' : `スペースで +1　／　Xで 2ばい（${p.items?.[0].sats} sats）`;
  else if (phase === 'continue')
    ui.msg.textContent = `コンティニュー？（${p.continue} sats）\nスペースで つづける　あと${Math.ceil(continueMs / 1000)}`;
  else if (phase === 'end') ui.msg.textContent = 'おしまい！';
  else ui.msg.textContent = '';
}

function onOk() {
  if (paused || busy) return;
  if (phase === 'play') {
    score += doubleMs > 0 ? 2 : 1;
    ctx?.audio.sfx('score');
  } else if (phase === 'continue') {
    void doContinue();
  }
  render(); // 押した瞬間に反映
}

// ① 区切りで払う：アイテム
async function buyDouble() {
  if (!ctx || paused || busy || phase !== 'play') return;
  const item = game.meta.pricing.items![0];
  busy = true;
  game.pause();
  try {
    await ctx.pay.request({ sats: item.sats, reason: 'item', itemId: item.id });
    doubleMs = DOUBLE_MS;
    render();
  } catch {
    /* キャンセル・期限切れ：何もしない */
  }
  busy = false;
  game.resume();
}

// ① 区切りで払う：コンティニュー
async function doContinue() {
  if (!ctx) return;
  busy = true;
  game.pause();
  try {
    await ctx.pay.request({ sats: game.meta.pricing.continue!, reason: 'continue' });
    remainMs = CONTINUE_BONUS_MS;
    phase = 'play';
    busy = false;
    game.resume();
  } catch {
    busy = false;
    void finish();
  }
}

async function finish() {
  if (!ctx || phase === 'end') return;
  phase = 'end';
  const c = ctx;
  await c.ranking.submit(score);
  c.exit({ score });
}

export default game;
