// ハイスコアの名前入力。ひらがな・英字で最大6文字。大きなソフトキーボード。
import { el, sfx } from '@bg/ui';
import type { InputController } from '@bg/input';
import { cleanName } from './ng';
import { onRepeat } from './nav';

const MAX = 6;
const IDLE_MS = 30_000;
const COLS = 10;
const OPEN_GUARD_MS = 650; // 出た直後はゲーム中の連打の残りを受けつけない

const KANA = [
  'あいうえおかきくけこ',
  'さしすせそたちつてと',
  'なにぬねのはひふへほ',
  'まみむめもや　ゆ　よ',
  'らりるれろわをんー！',
  'ぁぃぅぇぉっゃゅょ゛',
];
const ALPHA = ['ABCDEFGHIJ', 'KLMNOPQRST', 'UVWXYZ　　　　', '0123456789'];
const SMALL = new Set([...'ぁぃぅぇぉっゃゅょ']);

const DAKU: Record<string, string> = Object.fromEntries(
  ['かが', 'きぎ', 'くぐ', 'けげ', 'こご', 'さざ', 'しじ', 'すず', 'せぜ', 'そぞ', 'ただ', 'ちぢ', 'つづ', 'てで', 'とど', 'はば', 'ひび', 'ふぶ', 'へべ', 'ほぼ', 'ばぱ', 'びぴ', 'ぶぷ', 'べぺ', 'ぼぽ', 'ぱは', 'ぴひ', 'ぷふ', 'ぺへ', 'ぽほ', 'がか', 'ぎき', 'ぐく', 'げけ', 'ごこ', 'ざさ', 'じし', 'ずす', 'ぜせ', 'ぞそ', 'だた', 'ぢち', 'づつ', 'でて', 'どと'].map(
    (s) => [s[0], s[1]],
  ),
);

type Key = { label: string; action: 'char' | 'mode' | 'del' | 'done'; ch?: string };

// 管理画面の「メニューへ」などで、開いている名前入力を打ち切る（入れかけの名前で確定する）
let closeOpen: (() => void) | null = null;
export function closeNameEntry() {
  closeOpen?.();
}

export function nameEntry(
  stage: HTMLElement,
  input: InputController,
  info: { rank: number; score: number; gameTitle: string },
): Promise<string> {
  return new Promise((resolve) => {
    let mode: 'kana' | 'alpha' = 'kana';
    let name = '';
    let sel = { r: 0, c: 0 };
    let lastActivity = Date.now();
    const openedAt = performance.now();
    const ready = () => performance.now() - openedAt >= OPEN_GUARD_MS;

    // 入れた字は6つの枠に1字ずつ。次に入る枠が点滅する
    const slots = Array.from({ length: MAX }, () => el('span', { className: 'slot' }));
    const nameBox = el('div', { className: 'name retro' }, ...slots);
    const keysBox = el('div', { className: 'keys' });
    const root = el(
      'div',
      { className: 'name-entry' },
      el('div', { className: 'ne-badge' }, el('span', {}, '🏆'), `きょうの ${info.rank}位！`),
      el('h2', {}, 'ハイスコア！'),
      el('div', { className: 'rank' }, el('span', { className: 'ne-game' }, info.gameTitle), el('b', {}, `${info.score.toLocaleString('ja-JP')}`), 'てん'),
      el('div', { className: 'ne-ask' }, 'なまえを いれてね（6もじまで）'),
      nameBox,
      keysBox,
      el(
        'div',
        { className: 'ne-help' },
        el('span', {}, el('kbd', {}, '↑↓←→'), 'えらぶ'),
        el('span', {}, el('kbd', {}, 'スペース'), 'いれる'),
        el('span', {}, el('kbd', {}, 'X'), 'けす'),
        el('span', { className: 'ne-help-sub' }, 'キーボードの A〜Z でも うてます'),
      ),
    );
    stage.append(root);
    root.animate(
      [
        { opacity: 0, transform: 'scale(1.03)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' },
    );

    const rows = (): Key[][] => {
      const src = mode === 'kana' ? KANA : ALPHA;
      const grid: Key[][] = src.map((line) =>
        [...line].map((ch) => ({ label: ch === '　' ? '' : ch === '゛' ? '゛゜' : ch, action: 'char' as const, ch: ch === '　' ? undefined : ch })),
      );
      grid.push([
        { label: mode === 'kana' ? 'ABC' : 'かな', action: 'mode' },
        { label: 'けす', action: 'del' },
        { label: 'おわり', action: 'done' },
      ]);
      return grid;
    };

    // キーは文字の種類を替えたときだけ作り直す。選択の移動はクラスの付けかえだけ（ちらつかない・軽い）
    let grid = rows();
    let keyEls: HTMLElement[][] = [];
    const build = () => {
      grid = rows();
      keysBox.replaceChildren();
      keyEls = grid.map((row, r) => {
        const isLast = r === grid.length - 1;
        const line = el('div', { className: `krow${isLast ? ' last' : ''}` });
        const els = row.map((k, c) => {
          const cls = ['key'];
          if (isLast) cls.push('wide', `k-${k.action}`);
          if (!k.label) cls.push('empty');
          if (k.ch && SMALL.has(k.ch)) cls.push('small');
          if (k.ch === '゛') cls.push('daku');
          const key = el(
            'div',
            {
              className: cls.join(' '),
              onclick: () => {
                sel = { r, c };
                press(true);
              },
            },
            k.label,
          );
          line.append(key);
          return key;
        });
        keysBox.append(line);
        return els;
      });
    };
    let selEl: HTMLElement | null = null;
    const paintSel = () => {
      selEl?.classList.remove('sel');
      selEl = keyEls[sel.r]?.[sel.c] ?? null;
      selEl?.classList.add('sel');
    };
    const paintName = (popAt = -1) => {
      const chars = [...name];
      slots.forEach((s, i) => {
        s.textContent = chars[i] ?? '';
        s.classList.toggle('filled', i < chars.length);
        s.classList.toggle('caret', i === chars.length);
      });
      if (popAt >= 0 && slots[popAt])
        slots[popAt].animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'cubic-bezier(.2,1.4,.4,1)' });
      const full = chars.length >= MAX;
      root.classList.toggle('full', full);
    };
    const doneRow = () => grid.length - 1;
    // 6文字入れたら「おわり」へ自動で移る（あとはスペースを押すだけ）
    const jumpToDoneIfFull = () => {
      if ([...name].length >= MAX) {
        sel = { r: doneRow(), c: 2 };
        paintSel();
      }
    };

    const add = (ch: string) => {
      if (ch === '゛') {
        const last = name.at(-1);
        if (last && DAKU[last]) {
          name = name.slice(0, -1) + DAKU[last];
          paintName([...name].length - 1);
        }
        return;
      }
      if ([...name].length < MAX) {
        name += ch;
        paintName([...name].length - 1);
        jumpToDoneIfFull();
      }
    };
    const del = () => {
      if (!name) return;
      name = [...name].slice(0, -1).join('');
      sfx('cancel');
      paintName();
    };

    const press = (fromPointer = false) => {
      if (!fromPointer && !ready()) return;
      lastActivity = Date.now();
      const k = grid[sel.r]?.[sel.c];
      if (!k || !k.label) return;
      if (k.action === 'del') return del();
      sfx('move');
      if (k.action === 'char' && k.ch) add(k.ch);
      if (k.action === 'mode') {
        mode = mode === 'kana' ? 'alpha' : 'kana';
        build();
        sel = { r: grid.length - 1, c: 0 };
        paintSel();
      }
      if (k.action === 'done') return finish();
    };

    const move = (dr: number, dc: number) => {
      if (!ready()) return;
      lastActivity = Date.now();
      const g = grid;
      let { r, c } = sel;
      if (dr !== 0) {
        // 縦：行を移り、同じ列（無ければ近い列）の空いていないキーへ
        r = (r + dr + g.length) % g.length;
        const lastRow = r === g.length - 1;
        const fromLast = sel.r === g.length - 1;
        if (lastRow) c = Math.min(2, Math.floor((c / COLS) * 3));
        else if (fromLast) c = Math.min(COLS - 1, Math.round((c / 2) * (COLS - 1)));
        c = Math.min(c, g[r].length - 1);
        for (let d = 0; d < COLS && !g[r][c].label; d++) {
          if (g[r][c - d]?.label) c -= d;
          else if (g[r][c + d]?.label) c += d;
        }
      } else {
        // 横：空白を飛ばして隣へ
        for (let i = 0; i < COLS; i++) {
          c = (c + dc + g[r].length) % g[r].length;
          if (g[r][c].label) break;
        }
      }
      sel = { r, c };
      sfx('move');
      paintSel();
    };

    const offs = [
      onRepeat(input, 'up', () => move(-1, 0)),
      onRepeat(input, 'down', () => move(1, 0)),
      onRepeat(input, 'left', () => move(0, -1)),
      onRepeat(input, 'right', () => move(0, 1)),
      input.on('ok', () => press()),
      input.on('button2', () => ready() && del()),
      input.on('cancel', () => ready() && del()),
    ];
    // キーボードから直接 英数字も打てる
    const onKey = (e: KeyboardEvent) => {
      lastActivity = Date.now();
      if (!ready() || e.repeat) return;
      // X はソフトキーボードの「けす」（input の button2）と同じキーなので、ここでは字として入れない
      if (/^[a-zA-Z0-9]$/.test(e.key) && e.code !== 'KeyX') {
        add(e.key.toUpperCase());
      } else if (e.key === 'Backspace') {
        del();
      }
    };
    window.addEventListener('keydown', onKey);
    const idle = setInterval(() => {
      if (Date.now() - lastActivity > IDLE_MS) finish();
    }, 1000);

    let done = false;
    closeOpen = finish;
    function finish() {
      if (done) return;
      done = true;
      if (closeOpen === finish) closeOpen = null;
      offs.forEach((f) => f());
      window.removeEventListener('keydown', onKey);
      clearInterval(idle);
      const a = root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
      a.onfinish = () => root.remove();
      a.oncancel = () => root.remove();
      sfx('ok');
      resolve(cleanName(name));
    }

    sfx('highscore');
    build();
    paintSel();
    paintName();
  });
}
