// Blender で作ってプリレンダーした絵（games/zappy-bitty/art/build.py → art/export.sh → src/assets/art/*.webp）。
// 絵は「論理px × RES」の解像度で描き出してあるので、表示は 1/RES 倍（ART_SCALE）にする。
import Phaser from "phaser";
import { RES } from "./constants";

const files = import.meta.glob("../assets/art/*.webp", { eager: true, import: "default" }) as Record<string, string>;

/** ファイル名（拡張子なし）→ URL */
const URLS: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) URLS[path.replace(/^.*\//, "").replace(/\.webp$/, "")] = url;

/** テクスチャのキー（＝ファイル名に "art-" をつけたもの） */
export const ART = {
  bodyBull: "art-candle-bull-body",
  bodyBear: "art-candle-bear-body",
  bodyVol: "art-candle-vol-body",
  capBull: "art-candle-bull-cap",
  capBear: "art-candle-bear-cap",
  capVol: "art-candle-vol-cap",
  capBullDown: "art-candle-bull-capdown",
  capBearDown: "art-candle-bear-capdown",
  wickBull: "art-wick-bull",
  wickBear: "art-wick-bear",
  tipBull: "art-wick-bull-tip",
  tipBear: "art-wick-bear-tip",
  coin: "art-coin",
  ring: "art-fx-ring",
  star: "art-fx-star",
  spark: "art-fx-spark",
  puff: "art-fx-puff",
  feather: "art-fx-feather",
  glow: "art-fx-glow",
  bittyUp: "art-bitty-up",
  bittyDown: "art-bitty-down",
  bittyHurt: "art-bitty-hurt",
  bittyFall: "art-bitty-fall",
} as const;

/** プリレンダーの絵の表示倍率（描き出しは論理px × RES）。 */
export const ART_SCALE = 1 / RES;

/** 横にくり返す背景（ゾーンごと）："art-city-<zone>-far" / "-near" / "art-ground-<kind>" */
export function hasArt(scene: Phaser.Scene, key: string): boolean {
  return scene.textures.exists(key);
}

/** BootScene.preload で呼ぶ。コインはスプライトシート（8コマの回転）。 */
export function preloadArt(scene: Phaser.Scene): void {
  for (const [name, url] of Object.entries(URLS)) {
    const key = "art-" + name;
    if (scene.textures.exists(key)) continue;
    if (name === "coin") scene.load.spritesheet(key, url, { frameWidth: 32, frameHeight: 32 });
    else scene.load.image(key, url);
  }
}

/** BootScene.create で呼ぶ：なめらかに拡大縮小する（ほかのドット絵はくっきりのまま）。 */
export function finishArt(scene: Phaser.Scene): void {
  for (const name of Object.keys(URLS)) {
    const t = scene.textures.get("art-" + name);
    if (t && t.key !== "__MISSING") t.setFilter(Phaser.Textures.FilterMode.LINEAR);
  }
  if (scene.textures.exists(ART.coin) && !scene.anims.exists("art-coin-spin")) {
    scene.anims.create({ key: "art-coin-spin", frames: scene.anims.generateFrameNumbers(ART.coin, {}), frameRate: 12, repeat: -1 });
  }
}
