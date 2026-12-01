import Phaser from "phaser";
import { OBSTACLES, TOP_MARGIN } from "../../constants";
import { ObstacleEntry, type SpawnContext } from "./types";
import { JTEX } from "../../juice";
import { ART, ART_SCALE } from "../../art";


/** Volume histogram bars rising from the ground. No top obstacle: fly over them. */
export function spawnVolume(ctx: SpawnContext, x: number): ObstacleEntry[] {
  const { barWidth, minBars, maxBars, minHeightRatio, maxHeightRatio } = OBSTACLES.volume;
  const bars = ctx.rng.between(minBars, maxBars);
  const playHeight = ctx.groundY - TOP_MARGIN;
  const heights = Array.from({ length: bars }, () =>
    Math.round(playHeight * ctx.rng.realInRange(minHeightRatio, maxHeightRatio)),
  );
  const totalWidth = bars * barWidth;
  const left = x - totalWidth / 2;
  const parts: Phaser.GameObjects.GameObject[] = [];
  let anchor: Phaser.GameObjects.TileSprite | null = null;

  heights.forEach((h, i) => {
    const cx = left + i * barWidth + barWidth / 2;
    const overflow = 48;
    const art = ctx.scene.textures.exists(ART.bodyVol);
    const rect = ctx.scene.add
      .tileSprite(cx, ctx.groundY - h / 2 + overflow / 2, barWidth, h + overflow, art ? ART.bodyVol : JTEX.vol)
      .setDepth(10);
    if (art) rect.setTileScale(ART_SCALE);
    ctx.addPart(rect, true);
    const cap = art
      ? ctx.scene.add.image(cx, ctx.groundY - h, ART.capVol).setOrigin(0.5, 0).setScale(ART_SCALE).setDepth(11)
      : ctx.scene.add.image(cx, ctx.groundY - h + 5, JTEX.volCap).setDisplaySize(barWidth, 10).setDepth(11);
    ctx.addPart(cap, false);
    parts.push(rect, cap);
    anchor ??= rect;
  });

  const maxHeight = Math.max(...heights);
  const flyY = ctx.groundY - maxHeight - 72;
  // Bias the next candle gap upwards so the stream stays passable.
  ctx.lastCenter = Phaser.Math.Clamp(flyY, TOP_MARGIN + ctx.gap / 2, ctx.groundY - 28 - ctx.gap / 2);

  return [
    new ObstacleEntry(
      "volume",
      1,
      anchor!,
      totalWidth - barWidth / 2,
      totalWidth / 2 - barWidth / 2,
      parts,
      ctx.group,
      () => flyY,
    ),
  ];
}
