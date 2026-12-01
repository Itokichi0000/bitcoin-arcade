// Blender でプリレンダーした絵（生成：art/build.py → art/export.sh）。scene.ts（mount の中で動的 import）からだけ読む
import bg from './assets/bg.webp';
import flag from './assets/flag.webp';
import lanternOff from './assets/lantern_off.webp';
import lanternOn from './assets/lantern_on.webp';
import oniAngry from './assets/oni_angry.webp';
import oniBack from './assets/oni_back.webp';
import oniDizzy from './assets/oni_dizzy.webp';
import oniFront from './assets/oni_front.webp';
import oniPeek from './assets/oni_peek.webp';
import oniTurn from './assets/oni_turn.webp';
import post from './assets/post.webp';

/** Phaser のテクスチャ名 → URL */
export const IMAGES: Record<string, string> = {
  bf_bg: bg,
  bf_flag: flag,
  bf_post: post,
  bf_lantern_off: lanternOff,
  bf_lantern_on: lanternOn,
  bf_oni_back: oniBack,
  bf_oni_turn: oniTurn,
  bf_oni_front: oniFront,
  bf_oni_peek: oniPeek,
  bf_oni_angry: oniAngry,
  bf_oni_dizzy: oniDizzy,
};

// 共通キャラ bitty くん（packages/ui/assets/bitty3d/、512×512、足もとは anchor (0.5, 0.92)、side-* は右むき）
const B3D = import.meta.glob('../../../packages/ui/assets/bitty3d/{side-run-*,front-idle,front-surprised,front-armsup,front-hurt,front-happy}.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
export const BITTY_FRAMES = [
  'side-run-0',
  'side-run-1',
  'side-run-2',
  'side-run-3',
  'side-run-4',
  'side-run-5',
  'side-run-6',
  'side-run-7',
  'front-idle',
  'front-surprised',
  'front-armsup',
  'front-hurt',
  'front-happy',
] as const;
export type BittyFrame = (typeof BITTY_FRAMES)[number];
export const BITTY_RUN = BITTY_FRAMES.filter((f) => f.startsWith('side-run'));
export const BITTY_ANCHOR_Y = 0.92;
for (const f of BITTY_FRAMES) {
  const url = B3D[`../../../packages/ui/assets/bitty3d/${f}.webp`];
  if (url) IMAGES[`bb_${f}`] = url;
}
