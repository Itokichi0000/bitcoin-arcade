import Phaser from "phaser";
import { GAME_WIDTH, MIN_HEIGHT, RES } from "./constants";
import { BootScene } from "./scenes/BootScene";
import { PlayScene } from "./scenes/PlayScene";

/**
 * ブース版：シェルのコンテナ内に Phaser を起動する。
 * 論理サイズは元のPC版と同じ 9:16（360×640）で、親要素に収まるように FIT する。
 * キーボードは Phaser では受けず、ラッパーが ctx.input（キーボード＋ゲームパッド）から渡す。
 */
export function createGame(parent: HTMLElement, fontFamily: string): Phaser.Game {
  return new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: GAME_WIDTH * RES,
    height: MIN_HEIGHT * RES,
    backgroundColor: "#3f8fe0",
    pixelArt: true,
    roundPixels: true,
    fps: { target: 60, smoothStep: true },
    physics: { default: "arcade", arcade: { gravity: { x: 0, y: 0 }, debug: false } },
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: GAME_WIDTH * RES,
      height: MIN_HEIGHT * RES,
    },
    input: { keyboard: false, mouse: true, touch: true },
    disableContextMenu: true,
    audio: { noAudio: true },
    scene: [BootScene, PlayScene],
    callbacks: {
      preBoot: (g) => g.registry.set("fontFamily", fontFamily),
    },
  });
}

/**
 * Phaser の不具合よけ：Graphics.generateTexture が使う共有カメラ（Graphics.TargetCamera）は
 * 描いた Graphics を renderList にため続け、最後のシーンも握ったままにする。
 * そのままだと、終わったゲームが丸ごとメモリに残る（1プレイで約2MB ずつ増えた）。
 * テクスチャを作り終えたときと unmount のときに空にする。
 */
export function releaseGraphicsCamera(): void {
  const cam = (Phaser.GameObjects.Graphics as unknown as { TargetCamera?: Record<string, unknown> & { renderList: unknown[] } }).TargetCamera;
  if (!cam) return;
  cam.renderList.length = 0;
  cam.scene = null;
  cam.sceneManager = null;
  cam.scaleManager = null;
  cam.cameraManager = null;
}
