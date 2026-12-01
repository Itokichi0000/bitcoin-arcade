// Blender でプリレンダーした絵（games/bitty-dodge/art/build.py が作る透過 WebP）。
// Phaser の preload で 'src_<名前>' として読み、art.ts がゲームで使う大きさのテクスチャにする。
import type Phaser from 'phaser';

const files = import.meta.glob('./assets/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export const ART: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) ART[path.replace(/^.*\/(.+)\.webp$/, '$1')] = url;

export function preloadArt(scene: Phaser.Scene) {
  for (const [name, url] of Object.entries(ART)) scene.load.image(`src_${name}`, url);
}

/** 読みこんだ絵（なければ null） */
export function artImage(scene: Phaser.Scene, name: string): CanvasImageSource | null {
  const key = `src_${name}`;
  if (!scene.textures.exists(key)) return null;
  return scene.textures.get(key).getSourceImage() as CanvasImageSource;
}
