import Phaser from "phaser";
import { buildGoldBird, buildPlaceholderBird, buildSharedTextures, buildZoneTextures, TEX } from "../textures";
import { ZONES } from "../zones";
import { buildJuiceTextures } from "../juice";
import { releaseGraphicsCamera } from "../createGame";
import { finishArt, preloadArt } from "../art";
import bittySprite from "../../assets/bitty-sprite.png";

export class BootScene extends Phaser.Scene {
  constructor() {
    super("Boot");
  }

  preload(): void {
    // Pre-shrunk from public/assets/bitty.png by `npm run assets:sprite`.
    // Relative so the same code works on the Next.js site and in the standalone build.
    this.load.image(TEX.bitty, bittySprite);
    preloadArt(this);
  }

  create(): void {
    if (!this.textures.exists(TEX.bitty)) buildPlaceholderBird(this);
    finishArt(this);
    buildGoldBird(this);
    buildSharedTextures(this);
    buildJuiceTextures(this);
    for (const zone of ZONES) buildZoneTextures(this, zone);
    releaseGraphicsCamera();
    // ブース版：すべての絵を一度だけ小さく描いて GPU に載せておく（プレイ中に初めて出る絵＝桜の出来高バー・銀河の敵などで
    // 1〜数フレーム止まるのを防ぐ）。描いたらすぐ消して Play へ
    const warm = this.textures
      .getTextureKeys()
      .filter((k) => !k.startsWith("__"))
      .map((k) => this.add.image(2, 2, k).setDisplaySize(2, 2).setAlpha(0.01));
    this.game.events.once(Phaser.Core.Events.POST_RENDER, () => {
      for (const w of warm) w.destroy();
      this.scene.start("Play");
    });
  }
}
