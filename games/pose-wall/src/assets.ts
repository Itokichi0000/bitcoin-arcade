// Blender でプリレンダーした絵（生成：art/build.py → art/webp.sh）。scene.ts（mount の中で動的 import）からだけ読む
import stage from './assets/stage.webp';
import wall from './assets/wall.webp';
import boss from './assets/boss.webp';
import confPaper from './assets/conf_paper.webp';
import confCurl from './assets/conf_curl.webp';
import confStar from './assets/conf_star.webp';
import confCoin from './assets/conf_coin.webp';

/** Phaser のテクスチャ名 → URL */
export const IMAGES: Record<string, string> = {
  pw_stage: stage,
  pw_wall: wall,
  pw_boss: boss,
  pw_conf_paper: confPaper,
  pw_conf_curl: confCurl,
  pw_conf_star: confStar,
  pw_conf_coin: confCoin,
};

// 共通キャラ bitty くん（packages/ui/assets/bitty3d/、512×512、足もとは anchor (0.5, 0.92)）
const B3D = import.meta.glob('../../../packages/ui/assets/bitty3d/{front-idle,front-happy,front-hurt,front-surprised,front-armsup,front-crouch,front-jump}.webp', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;
export const BITTY_FRAMES = ['front-idle', 'front-happy', 'front-hurt', 'front-surprised', 'front-armsup', 'front-crouch', 'front-jump'] as const;
export type BittyFrame = (typeof BITTY_FRAMES)[number];
export const BITTY_ANCHOR_Y = 0.92;
for (const f of BITTY_FRAMES) {
  const url = B3D[`../../../packages/ui/assets/bitty3d/${f}.webp`];
  if (url) IMAGES[`bb_${f}`] = url;
}
