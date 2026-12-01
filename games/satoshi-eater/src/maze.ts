// 迷路のデータ（すべて自作）。左半分を書いて左右反転でつなげる。
// 記号：# 壁 ／ . sats（ドット）／ o ₿（HODLモード）／ 空白 通路（ドットなし。トンネル）
//       L 文字の島（壁。mask で文字の部分をオレンジに塗る）／ - おばけの家の戸 ／ G おばけの家 ／ P bittyくんのスタート

export interface MazeDef {
  name: string;
  half: string[]; // 各行 15 文字（0〜14列。14列目が中心）
  // 島（L）の上に描く文字。'X' がオレンジ
  mask: string[];
}

// 1面：まんなかにひし形の模様
const MAZE1: MazeDef = {
  name: 'Diamond',
  half: [
    '###############',
    '#o.............',
    '#.###.##.LLLLLL',
    '#.###.##.LLLLLL',
    '#........LLLLLL',
    '###.####.LLLLLL',
    '###.####.LLLLLL',
    '#.....#........',
    '#.###.#.#.###--',
    ' ...#...#.#GGGG',
    '#.#.#.###.#####',
    '#.#...#.......P',
    '#.###.#.#####.#',
    '#.....#...#...#',
    '###.#####.#.###',
    '#o..#.....#....',
    '#.#.#.#.###.##.',
    '#.....#........',
    '###############',
  ],
  mask: [
    '.....X.....',
    '...X...X...',
    '.X.......X.',
    '...X...X...',
    '.....X.....',
  ],
};

// 2面：まんなかに大きな「₿」
const MAZE2: MazeDef = {
  name: 'BTC',
  half: [
    '###############',
    '#o.............',
    '#.##.####.#.LLL',
    '#.##.####.#.LLL',
    '#.........#.LLL',
    '###.#.###...LLL',
    '#...#...#.#.LLL',
    '#.#####.#.#.LLL',
    '#.......#.#.LLL',
    '###.###.#.#....',
    '    #...#.#.#--',
    '###.#.###...#GG',
    '#o..#.....#.###',
    '#.#.#.###.#....',
    '#.#...#...#.#.#',
    '#.###.#.###.#.P',
    '#.....#.......#',
    '#.#####.#####.#',
    '#..............',
    '###############',
  ],
  mask: ['.X.X.', 'XXXX.', 'X...X', 'XXXX.', 'X...X', 'XXXX.', '.X.X.'],
};

export const MAZES: MazeDef[] = [MAZE1, MAZE2];

export interface Maze {
  cols: number;
  rows: number;
  cells: string[][]; // [row][col]
  letter: boolean[][]; // 島の上でオレンジに塗るマス
  start: { x: number; y: number };
  door: { x: number; y: number }; // 戸の真上の通路（おばけが出入りする場所）
  houseY: number; // おばけの家の中の行
  houseX0: number;
  houseX1: number;
  powers: { x: number; y: number }[];
}

export function buildMaze(def: MazeDef): Maze {
  const lines = def.half.map((r) => r + [...r.slice(0, 14)].reverse().join(''));
  const rows = lines.length;
  const cols = lines[0].length;
  const cells = lines.map((l) => [...l]);
  const letter = cells.map((r) => r.map(() => false));
  let start = { x: 14, y: 11 };
  let doorY = 0;
  let houseY = 0;
  let houseX0 = 99;
  let houseX1 = -1;
  let islandX = 99;
  let islandY = 99;
  const powers: { x: number; y: number }[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const c = cells[y][x];
      if (c === 'P') {
        start = { x, y };
        cells[y][x] = ' ';
      } else if (c === '-') doorY = y;
      else if (c === 'G') {
        houseY = y;
        houseX0 = Math.min(houseX0, x);
        houseX1 = Math.max(houseX1, x);
      } else if (c === 'o') powers.push({ x, y });
      else if (c === 'L') {
        islandX = Math.min(islandX, x);
        islandY = Math.min(islandY, y);
      }
    }
  }
  def.mask.forEach((row, my) =>
    [...row].forEach((ch, mx) => {
      if (ch === 'X' && letter[islandY + my]) letter[islandY + my][islandX + mx] = true;
    }),
  );
  return {
    cols,
    rows,
    cells,
    letter,
    start,
    door: { x: 14, y: doorY - 1 },
    houseY,
    houseX0,
    houseX1,
    powers,
  };
}

export function isWall(m: Maze, x: number, y: number): boolean {
  const c = m.cells[y]?.[((x % m.cols) + m.cols) % m.cols];
  return c === undefined || c === '#' || c === 'L' || c === '-' || c === 'G';
}
