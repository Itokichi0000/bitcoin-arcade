// Blender でプリレンダーした絵（生成：art/build.py → art/webp.sh）。scene.ts（mount の中で動的 import）からだけ読む
import bg from './assets/bg.webp';
import markO from './assets/mark_o.webp';
import markX from './assets/mark_x.webp';
import panelO from './assets/panel_o.webp';
import panelX from './assets/panel_x.webp';

/** Phaser のテクスチャ名 → URL */
export const IMAGES: Record<string, string> = {
  mb_bg: bg,
  mb_mark_o: markO,
  mb_mark_x: markX,
  mb_panel_o: panelO,
  mb_panel_x: panelX,
};

// 共通キャラ bitty くん（packages/ui/assets/bitty3d/、512×512、足もとは anchor (0.5, 0.92)、side-* は右むき）
const B3D = import.meta.glob(
  '../../../packages/ui/assets/bitty3d/{side-run-*,front-idle,front-surprised,front-armsup,front-hurt,front-happy,front-look-up,front-jump}.webp',
  { eager: true, query: '?url', import: 'default' },
) as Record<string, string>;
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
  'front-look-up',
  'front-jump',
] as const;
export type BittyFrame = (typeof BITTY_FRAMES)[number];
export const BITTY_RUN = BITTY_FRAMES.filter((f) => f.startsWith('side-run'));
export const BITTY_ANCHOR_Y = 0.92;
for (const f of BITTY_FRAMES) {
  const url = B3D[`../../../packages/ui/assets/bitty3d/${f}.webp`];
  if (url) IMAGES[`bb_${f}`] = url;
}
