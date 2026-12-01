import Phaser from "phaser";
import { BAD_ITEMS, coinValue, ECONOMY, findCosmetic, ITEM_NAMES, type ItemKind } from "../../config/economy";
import { BIRD, GROUND_HEIGHT, INTRO, PARALLAX, RES, TIMING, ZONE } from "../constants";
import { getDifficulty, type Difficulty } from "../difficulty";
import { gameBridge } from "../bridge";
import { useGameStore, type RunStats } from "../store";
import { bgm } from "../bgm";
import { sfx } from "../audio";
import { Bird, BIRD_SKINS } from "../objects/Bird";
import { Cosmetics } from "../objects/Cosmetics";
import { EnemyField } from "../objects/enemies/EnemyField";
import { ObstacleField } from "../objects/obstacles/ObstacleField";
import { Parallax } from "../objects/Parallax";
import { ITEM_TEX, PickupField, type Pickup } from "../objects/pickups/PickupField";
import { ensureSkinTexture, PICKUP_TEX, RAINBOW_HUES, TEX } from "../textures";
import { ZONES, zoneIndexForScore, type ZoneDef } from "../zones";
import { fx, fxTex, JTEX } from "../juice";
import { ART, ART_SCALE } from "../art";

/** How long each timed item lasts (shield and coin rain are not timed). */
const ITEM_DURATION: Record<ItemKind, number> = {
  magnet: ECONOMY.magnetMs,
  shield: 0,
  rocket: ECONOMY.rocketMs,
  slow: ECONOMY.slowMs,
  double: ECONOMY.doubleMs,
  mini: ECONOMY.miniMs,
  laser: ECONOMY.laserMs,
  feather: ECONOMY.featherMs,
  coinRain: 0,
  heavy: ECONOMY.heavyMs,
  smoke: ECONOMY.smokeMs,
};

type RunState = "menu" | "ready" | "playing" | "paused" | "dying" | "gameover";
type HitSource = "obstacle" | "ground";

/**
 * The whole game lives in this scene. The world idles behind the React start
 * screen ("menu"), then runs ready -> playing -> dying -> gameover. Zones
 * change with the score: background crossfade, physics scale, obstacle mix.
 */
export class PlayScene extends Phaser.Scene {
  private bird!: Bird;
  private field!: ObstacleField;
  private parallax!: Parallax;
  private groundZone!: Phaser.GameObjects.Zone;
  private scoreText!: Phaser.GameObjects.Text;
  private flashRect!: Phaser.GameObjects.Rectangle;
  private pickups!: PickupField;
  private cosmetics!: Cosmetics;
  private satsIcon!: Phaser.GameObjects.Image;
  private satsText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private itemIcon!: Phaser.GameObjects.Image;
  private itemBarBg!: Phaser.GameObjects.Rectangle;
  private itemBar!: Phaser.GameObjects.Rectangle;
  private shieldIcon!: Phaser.GameObjects.Image;
  private shieldRing!: Phaser.GameObjects.Image;
  private flame!: Phaser.GameObjects.Image;
  private enemies!: EnemyField;
  /** Laser eyes beam, smoke screen (bad item) and the upside-down tint (gimmick). */
  private laserBeam!: Phaser.GameObjects.Rectangle;
  private smoke!: Phaser.GameObjects.TileSprite;
  private flipTint!: Phaser.GameObjects.Rectangle;
  /** London fog banks drifting over the obstacles. */
  private fogBanks: Phaser.GameObjects.TileSprite[] = [];
  private nextFogAt = Number.POSITIVE_INFINITY;
  /** Gravity flip gimmick (Mars / galaxy): warning, then upside down until flipEndsAt. */
  private nextFlipAt = Number.POSITIVE_INFINITY;
  private flipEndsAt = 0;
  private flipTimer?: Phaser.Time.TimerEvent;
  private flipIcon?: Phaser.GameObjects.Image;

  private runSats = 0;
  /** runSats at the moment of a continue: the second report only asks for what came after. */
  private runSatsReported = 0;
  private combo = 0;
  private activeItem: { kind: ItemKind; until: number; duration: number } | null = null;
  private shielded = false;
  /** Scroll speed multiplier (rocket). */
  private speedMul = 1;
  /** World time scale (slow-mo). */
  private worldScale = 1;
  /** Paid lightning mode: available once per run, 5 s of invincibility. */
  private lightningMode = false;
  private lightningUsed = false;
  private lightningUntil = 0;
  private lightningTween?: Phaser.Tweens.Tween;
  private lightningEmitter?: Phaser.GameObjects.Particles.ParticleEmitter;
  private continued = false;
  private runStats: RunStats = { bestCombo: 0, itemsUsed: 0, shieldsBroken: 0, rocketPoints: 0, lightningUses: 0, continues: 0 };
  private rainbowTimer?: Phaser.Time.TimerEvent;
  private rainbowIndex = 0;

  private state: RunState = "menu";
  private score = 0;
  /** Start zone's score threshold: difficulty and zone progression continue from here, points count from 0. */
  private scoreOffset = 0;
  private difficulty: Difficulty = getDifficulty(0);
  private zoneIndex = 0;
  private runStartZone = 0;
  /** Obstacle hits are ignored until this time (zone change grace). */
  private graceUntil = 0;
  /** はじめの まもり：残り時間（ms、プレイ中だけ減る）と金色の輪 */
  private guardLeft = 0;
  private guardRing!: Phaser.GameObjects.Image;
  private nextGustAt = Number.POSITIVE_INFINITY;
  private nextFlashAt = Number.POSITIVE_INFINITY;
  private gustTimer?: Phaser.Time.TimerEvent;
  private gustIcon?: Phaser.GameObjects.Image;
  private deathTimer?: Phaser.Time.TimerEvent;
  private gameOverAt = 0;
  private disposers: Array<() => void> = [];
  /** ブース版：スコアの台座、年のチップ、ローソク足の中心を結ぶ「値動きの線」、くぐった連続数。 */
  private scorePlate!: Phaser.GameObjects.Graphics;
  private yearText!: Phaser.GameObjects.Text;
  private priceLine!: Phaser.GameObjects.Graphics;
  private streak = 0;
  private recordShown = false;
  private bannerText?: Phaser.GameObjects.Text;

  constructor() {
    super("Play");
  }

  private get zone(): ZoneDef {
    return ZONES[this.zoneIndex];
  }

  /** 論理サイズ（キャンバスは RES 倍。カメラが RES 倍にズームしている）。 */
  get view(): { width: number; height: number } {
    return { width: this.scale.width / RES, height: this.scale.height / RES };
  }

  private get groundY(): number {
    return this.view.height - GROUND_HEIGHT;
  }

  private get scrollSpeed(): number {
    return Math.round(this.difficulty.speed * this.zone.speedScale * this.speedMul);
  }

  create(): void {
    const { width, height } = this.view;
    this.cameras.main.setOrigin(0, 0).setZoom(RES);

    this.parallax = new Parallax(this, width, height, ZONES[0]);
    this.pickups = new PickupField(this);
    this.field = new ObstacleField(this, (report) => this.pickups.place(report));
    this.bird = new Bird(this, width / 2, height * 0.42);
    this.cosmetics = new Cosmetics(this, this.bird);
    // シールド：Blender の光る輪（水色、加算）。無ければ元のドット絵
    this.shieldRing = this.textures.exists(ART.ring)
      ? this.add.image(0, 0, ART.ring).setTint(0x7dd3fc).setBlendMode(Phaser.BlendModes.ADD).setScale(1.3).setDepth(22).setAlpha(0.9).setVisible(false)
      : this.add.image(0, 0, PICKUP_TEX.shieldRing).setDepth(22).setAlpha(0.8).setVisible(false);
    // はじめの まもり：シールドと同じ輪を金色で
    this.guardRing = (this.textures.exists(ART.ring)
      ? this.add.image(0, 0, ART.ring).setBlendMode(Phaser.BlendModes.ADD).setScale(1.3)
      : this.add.image(0, 0, PICKUP_TEX.shieldRing)
    )
      .setTint(0xffd23f)
      .setDepth(22)
      .setVisible(false);
    this.flame = this.add.image(0, 0, PICKUP_TEX.flame).setDepth(19).setVisible(false);
    this.enemies = new EnemyField(this);
    this.laserBeam = this.add.rectangle(0, 0, ECONOMY.laserRange, 4, 0xff3355).setOrigin(0, 0.5).setDepth(21).setVisible(false);
    this.smoke = this.add.tileSprite(0, 0, width, height, PICKUP_TEX.smokeCloud).setOrigin(0).setDepth(38).setAlpha(0.72).setVisible(false);
    this.flipTint = this.add.rectangle(0, 0, width, height, 0x8b5cf6).setOrigin(0).setDepth(37).setAlpha(0).setVisible(false);

    this.groundZone = this.add.zone(0, this.groundY, width, GROUND_HEIGHT).setOrigin(0, 0);
    this.physics.add.existing(this.groundZone, true);

    this.flashRect = this.add.rectangle(0, 0, width, height, 0xffffff).setOrigin(0).setDepth(40).setAlpha(0);

    const fontFamily = (this.registry.get("fontFamily") as string | undefined) || "monospace";
    this.priceLine = this.add.graphics().setDepth(8);
    this.scorePlate = this.add.graphics().setDepth(49).setVisible(false);
    this.drawScorePlate(width);
    this.scoreText = this.add
      .text(width / 2, 40, "0", {
        resolution: RES,
        fontFamily,
        fontSize: "38px",
        color: "#ffb347",
        stroke: "#13203d",
        strokeThickness: 6,
      })
      .setOrigin(0.5)
      .setDepth(50)
      .setVisible(false);
    this.yearText = this.add
      .text(width / 2, 74, "", { resolution: RES, fontFamily, fontSize: "15px", color: "#ffffff", stroke: "#13203d", strokeThickness: 4 })
      .setOrigin(0.5)
      .setDepth(50)
      .setVisible(false);

    const hudStyle = { resolution: RES, fontFamily, fontSize: "18px", color: "#ffffff", stroke: "#1b2a4a", strokeThickness: 4 };
    this.satsIcon = this.textures.exists(ART.coin)
      ? this.add.image(18, 22, ART.coin, 0).setDepth(50).setScale(1.4 * ART_SCALE)
      : this.add.image(18, 22, PICKUP_TEX.coin).setDepth(50).setScale(1.3);
    this.satsText = this.add.text(32, 22, "0", hudStyle).setOrigin(0, 0.5).setDepth(50);
    this.comboText = this.add
      .text(14, 44, "", { ...hudStyle, fontSize: "14px", color: "#ffe08a" })
      .setOrigin(0, 0.5)
      .setDepth(50);
    this.itemIcon = this.add.image(width - 18, 22, PICKUP_TEX.magnet).setDepth(50).setVisible(false);
    this.itemBarBg = this.add.rectangle(width - 32, 22, 64, 8, 0x1b2a4a).setOrigin(1, 0.5).setDepth(50).setVisible(false);
    this.itemBar = this.add.rectangle(width - 34, 22, 60, 4, 0xffe08a).setOrigin(1, 0.5).setDepth(51).setVisible(false);
    this.shieldIcon = this.add.image(width - 18, 48, PICKUP_TEX.shield).setDepth(50).setVisible(false);
    this.setHudVisible(false);

    this.physics.add.overlap(this.bird, this.pickups.group, (_bird, obj) => this.onPickup(obj as Pickup));
    this.physics.add.overlap(this.bird, this.field.group, () => this.onHit("obstacle"));
    this.physics.add.overlap(this.bird, this.field.hazardGroup, () => this.onHit("obstacle"));
    this.physics.add.overlap(this.bird, this.enemies.group, () => this.onHit("obstacle"));
    this.physics.add.overlap(this.bird, this.groundZone, () => this.onHit("ground"));

    this.input.on(Phaser.Input.Events.POINTER_DOWN, () => this.onTap(false));
    const keyboard = this.input.keyboard;
    if (keyboard) {
      // No global capture: typing a space into a form must still work. onKey prevents
      // scrolling only when it actually handles the key as a tap.
      keyboard.on("keydown-SPACE", this.onKey, this);
      keyboard.on("keydown-UP", this.onKey, this);
      keyboard.on("keydown-ENTER", this.onKey, this);
    }

    this.disposers.push(
      gameBridge.on("start", ({ zoneIndex, lightning }) => this.enterReady(zoneIndex, lightning === true)),
      gameBridge.on("menu", () => this.enterMenu()),
      gameBridge.on("resume", () => this.resumeRun()),
      gameBridge.on("lightning", () => this.activateLightning()),
      gameBridge.on("continue", () => this.continueRun()),
    );
    this.game.events.on(Phaser.Core.Events.HIDDEN, this.onHidden, this);
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onResize, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.dispose, this);
    // ブース版：シェルは game.destroy() で終わらせる。そのときは SHUTDOWN ではなく DESTROY が来るので、
    // ここでも外さないと gameBridge に前のシーンが残り、次のプレイで壊れたシーンに命令が届く
    this.events.once(Phaser.Scenes.Events.DESTROY, this.dispose, this);

    // ブース版：飛び出す文字と年のバナーを先に作っておく（プレイ中に作ると一瞬カクッとする）
    for (let i = 0; i < 4; i++) fx.pop(this, -200, -200, "+1", "#ffffff");
    this.showYearBanner(0);
    this.bannerText?.setVisible(false);
    this.tweens.killTweensOf(this.bannerText!);

    this.enterMenu();
  }

  update(_time: number, delta: number): void {
    const speed =
      this.state === "playing"
        ? this.scrollSpeed
        : this.state === "menu" || this.state === "ready"
          ? PARALLAX.idleSpeed
          : 0;
    this.parallax.update(delta * this.worldScale, speed);
    // 次のゾーンの背景を前もって用意（ゾーンが変わる瞬間にカクッとしないように）
    const nextZone = ZONES[this.zoneIndex + 1];
    if (nextZone && (this.state === "playing" || this.state === "ready")) this.parallax.prepare(nextZone);
    this.cosmetics.update();
    this.drawPriceLine();
    this.shieldRing.setPosition(this.bird.x, this.bird.y);
    this.updateGuard(this.state === "playing" ? delta : 0);
    this.flame.setPosition(this.bird.x - 34, this.bird.y + 6).setRotation(this.bird.rotation);

    if (this.state !== "playing") return;
    const now = this.time.now;

    this.field.maintain(this.difficulty, this.zone, this.groundY, now);
    const gained = this.field.update(this.bird.x, delta * this.worldScale);
    if (gained > 0) this.addScore(gained);
    const { width } = this.view;
    const avoid = [this.field.recommendedY(width - 40, NaN), this.field.recommendedY(width + 120, NaN)].filter((y) => !Number.isNaN(y));
    this.enemies.maintain(this.zone, now, this.groundY, width, this.bird.x, avoid);
    this.enemies.update(delta * this.worldScale, this.bird.x, this.bird.y, this.groundY);
    const missed = this.pickups.update(delta, this.bird.x, this.bird.y, this.activeItem?.kind === "magnet");
    if (missed > 0 && this.combo > 0) {
      this.combo = 0;
      this.updateHud();
    }
    this.bird.updateRotation(delta * this.worldScale);
    this.updateItem(now);
    this.updateFog(now, delta);
    this.updateFlip(now);
    if (this.lightningUntil && now >= this.lightningUntil) this.endLightning();

    // Soft ceiling: the bird can't leave the screen upwards.
    const ceiling = BIRD.hitboxRadius + 4;
    if (this.bird.y < ceiling) {
      this.bird.y = ceiling;
      if (this.bird.body.velocity.y < 0) this.bird.body.setVelocityY(0);
    }

    if (this.zone.gust && now >= this.nextGustAt && !this.gustTimer) this.startGust();
    if (this.zone.palette.rain && now >= this.nextFlashAt) {
      this.lightningFlash();
      this.nextFlashAt = now + Phaser.Math.Between(ZONE.flashMinMs, ZONE.flashMaxMs);
    }
  }

  // ---- state transitions -------------------------------------------------

  private enterMenu(): void {
    this.cancelDeath();
    this.clearGust();
    this.clearGimmicks();
    if (this.scene.isPaused()) this.scene.resume();
    this.state = "menu";
    this.score = 0;
    this.difficulty = getDifficulty(0);
    this.zoneIndex = 0;
    this.runStartZone = 0;
    this.parallax.setZone(this.zone, false);
    this.field.reset(this.time.now, this.zone);
    this.field.setSpeed(0);
    this.enemies.reset(this.time.now, this.zone);
    this.enemies.setSpeed(0);
    this.resetRunState();
    this.bird.resetTo(this.view.width / 2, this.view.height * 0.42);
    this.bird.setPhysicsScale(1, 1);
    this.bird.startBobbing();
    this.scoreText.setVisible(false);
    this.scorePlate.setVisible(false);
    this.yearText.setVisible(false);
    this.resetJuice();
    this.setHudVisible(false);
    const store = useGameStore.getState();
    store.setZone(0, false);
    store.setScore(0);
    store.setPhase("menu");
    bgm.setZone(0);
    bgm.play();
  }

  /** Places the bird for a new run starting in the chosen zone. Every run is a real run. */
  private enterReady(zoneIndex: number, lightning = false): void {
    this.cancelDeath();
    this.clearGust();
    this.clearGimmicks();
    if (this.scene.isPaused()) this.scene.resume();
    this.state = "ready";
    this.runStartZone = Phaser.Math.Clamp(Math.floor(zoneIndex), 0, ZONES.length - 1);
    this.zoneIndex = this.runStartZone;
    this.score = 0;
    this.scoreOffset = this.zone.startScore;
    this.difficulty = getDifficulty(this.effectiveScore());
    this.graceUntil = 0;
    this.parallax.setZone(this.zone, false);
    this.field.reset(this.time.now, this.zone);
    this.field.setSpeed(0);
    this.enemies.reset(this.time.now, this.zone);
    this.enemies.setSpeed(0);
    this.pickups.setZone(this.zoneIndex);
    this.resetRunState();
    this.lightningMode = lightning;
    this.bird.resetTo(BIRD.x, this.view.height * 0.45);
    this.bird.setPhysicsScale(this.zone.gravityScale, this.zone.flapScale);
    this.bird.startBobbing();
    this.scoreText.setText(String(this.score)).setScale(1).setVisible(true);
    this.scorePlate.setVisible(true);
    this.yearText.setVisible(true);
    this.resetJuice();
    this.setHudVisible(true);
    this.updateHud();
    const store = useGameStore.getState();
    store.beginRun(this.runStartZone);
    store.setRunSats(0);
    store.setLightning({ mode: lightning, used: false, active: false });
    store.setPhase("ready");
    bgm.setZone(this.zoneIndex);
    bgm.play();
  }

  private startRun(): void {
    this.state = "playing";
    this.guardLeft = INTRO.guardMs;
    this.bird.launch();
    this.bird.flap();
    this.cosmetics.setTrailActive(true);
    this.applySpeed();
    this.enemies.reset(this.time.now, this.zone);
    this.scheduleZoneEvents(this.time.now);
    useGameStore.getState().setPhase("playing");
  }

  private resumeRun(): void {
    if (this.state !== "paused") return;
    this.state = "playing";
    this.scene.resume();
    // A courtesy flap so the bird doesn't drop the moment the game resumes.
    this.bird.flap();
    useGameStore.getState().setPhase("playing");
  }

  private addScore(points: number): void {
    this.score += points;
    if (this.activeItem?.kind === "rocket") this.runStats.rocketPoints += points;
    this.difficulty = getDifficulty(this.effectiveScore());
    const nextZone = zoneIndexForScore(this.effectiveScore());
    if (nextZone !== this.zoneIndex) this.enterZone(nextZone);
    else this.applySpeed();
    this.scoreText.setText(String(this.score));
    this.tweens.killTweensOf(this.scoreText);
    this.scoreText.setScale(1);
    this.tweens.add({ targets: this.scoreText, scale: 1.45, duration: 90, yoyo: true, ease: "Quad.easeOut" });
    // くぐった！：鳥の後ろに輪っか、+1 が飛び出す、続けるほど音が上がる
    this.streak += points;
    const gold = this.streak % 5 === 0;
    fx.ring(this, this.bird.x - 6, this.bird.y, gold ? 0xffd23f : 0xffffff, gold ? 3.4 : 2.4);
    fx.pop(this, this.bird.x + 4, this.bird.y - 34, `+${points}`, gold ? "#ffd23f" : "#ffffff", gold ? 26 : 20);
    if (gold) fx.burst(this, this.bird.x, this.bird.y, JTEX.star, 8, { tints: [0xffd23f, 0xffffff], speed: [80, 150], life: 450 });
    sfx.pass(this.streak - 1);
    // ギリギリ！：すき間のふちすれすれを抜けたら、汗マークとひとこと
    const passed = this.field.lastPassed;
    // （はじめの まもりで すりぬけた直後は出さない：文字が重なってうるさい）
    if (passed && (passed.kind === "candle" || passed.kind === "movingCandle") && this.time.now >= this.graceUntil) {
      const edge = passed.gap / 2 - BIRD.hitboxRadius;
      if (Math.abs(this.bird.y - passed.center) > edge - 12) {
        fx.pop(this, this.bird.x + 40, this.bird.y - 8, "ギリギリ!", "#7dd3fc", 16);
        fx.burst(this, this.bird.x + 16, this.bird.y - 18, JTEX.puff, 3, { tints: [0x7dd3fc], speed: [20, 50], life: 400, scale: [0.6, 0.2] });
      }
    }
    useGameStore.getState().setScore(this.score);
  }

  /** Zone change mid-run: crossfade the background, rescale physics, grant a short grace period. */
  private enterZone(index: number): void {
    this.zoneIndex = index;
    this.parallax.setZone(this.zone, true);
    this.bird.setPhysicsScale(this.zone.gravityScale, this.zone.flapScale);
    this.applySpeed();
    this.graceUntil = this.time.now + ZONE.graceMs;
    this.clearGust();
    // Fog banks drift out and an enemy already flying finishes its pass; a flip only
    // carries on into a zone that has the flip gimmick too.
    if (!this.zone.flip) this.endFlip(true);
    this.enemies.reschedule(this.time.now, this.zone);
    this.pickups.setZone(index);
    this.scheduleZoneEvents(this.time.now);
    sfx.zone();
    bgm.setZone(index);
    const store = useGameStore.getState();
    store.setZone(index, true);
    store.markReached(index);
  }

  private scheduleZoneEvents(now: number): void {
    this.nextGustAt = this.zone.gust ? now + Phaser.Math.Between(this.zone.gust.minMs, this.zone.gust.maxMs) : Number.POSITIVE_INFINITY;
    this.nextFlashAt = this.zone.palette.rain
      ? now + Phaser.Math.Between(ZONE.flashMinMs, ZONE.flashMaxMs)
      : Number.POSITIVE_INFINITY;
    this.nextFogAt = this.zone.fog ? now + Phaser.Math.Between(ZONE.fogMinMs, ZONE.fogMaxMs) : Number.POSITIVE_INFINITY;
    this.nextFlipAt = this.zone.flip
      ? now + Phaser.Math.Between(this.zone.flip.minMs, this.zone.flip.maxMs)
      : Number.POSITIVE_INFINITY;
  }

  /** London: a bank of fog drifts across now and then, hiding part of the course. */
  private updateFog(now: number, delta: number): void {
    if (now >= this.nextFogAt) {
      const { width } = this.view;
      const bank = this.add
        .tileSprite(width, 0, ZONE.fogWidth, this.groundY, TEX.fog)
        .setOrigin(0)
        .setDepth(16)
        .setAlpha(ZONE.fogAlpha);
      bank.tilePositionY = Phaser.Math.Between(0, 255);
      this.fogBanks.push(bank);
      this.nextFogAt = now + Phaser.Math.Between(ZONE.fogMinMs, ZONE.fogMaxMs);
    }
    const dx = ((this.scrollSpeed * 0.85) * delta * this.worldScale) / 1000;
    this.fogBanks = this.fogBanks.filter((bank) => {
      bank.x -= dx;
      bank.tilePositionX += dx * 0.2;
      if (bank.x + bank.width > -10) return true;
      bank.destroy();
      return false;
    });
  }

  /** Mars / galaxy: gravity turns upside down for a while (announced first). */
  private updateFlip(now: number): void {
    const flip = this.zone.flip;
    if (this.flipEndsAt && now >= this.flipEndsAt) {
      this.setFlipped(false);
      if (flip) this.nextFlipAt = now + Phaser.Math.Between(flip.minMs, flip.maxMs);
      return;
    }
    if (!flip || this.flipTimer || this.flipEndsAt || now < this.nextFlipAt) return;
    this.flipIcon = this.add.image(this.bird.x + 46, this.bird.y - 42, TEX.iconFlip).setDepth(30);
    this.tweens.add({ targets: this.flipIcon, alpha: 0.2, duration: 120, yoyo: true, repeat: 3 });
    sfx.warning();
    this.flipTimer = this.time.delayedCall(ZONE.flipWarningMs, () => {
      this.flipTimer = undefined;
      this.flipIcon?.destroy();
      this.flipIcon = undefined;
      if (this.state !== "playing") return;
      this.setFlipped(true);
      this.flipEndsAt = this.time.now + flip.durationMs;
    });
  }

  private setFlipped(on: boolean): void {
    this.bird.setGravityFlipped(on);
    // Start the new direction from a standstill so the switch is never a surprise death.
    this.bird.body.setVelocityY(0);
    this.flipEndsAt = 0;
    this.flipTint.setVisible(true);
    this.tweens.killTweensOf(this.flipTint);
    this.tweens.add({ targets: this.flipTint, alpha: on ? 0.16 : 0, duration: 250 });
    sfx.gust();
  }

  /** Fog banks and the gravity flip end with the zone, the run or a continue. */
  private clearGimmicks(): void {
    for (const bank of this.fogBanks) bank.destroy();
    this.fogBanks = [];
    this.endFlip(false);
  }

  /** Cancels a pending flip and puts gravity back: smoothly mid-run, at once otherwise. */
  private endFlip(smooth: boolean): void {
    this.flipTimer?.remove(false);
    this.flipTimer = undefined;
    this.flipIcon?.destroy();
    this.flipIcon = undefined;
    if (smooth && this.bird.isFlipped) {
      this.setFlipped(false);
      return;
    }
    this.flipEndsAt = 0;
    if (this.bird.isFlipped) this.bird.setGravityFlipped(false);
    this.tweens.killTweensOf(this.flipTint);
    this.flipTint.setAlpha(0).setVisible(false);
  }

  /** Storm gust: warn next to the bird, then push it up or down. */
  private startGust(): void {
    const gust = this.zone.gust;
    if (!gust) return;
    const direction = Math.random() < 0.5 ? -1 : 1;
    this.gustIcon = this.add
      .image(this.bird.x + 46, this.bird.y - 42, direction < 0 ? TEX.iconGustUp : TEX.iconGustDown)
      .setDepth(30);
    this.tweens.add({ targets: this.gustIcon, alpha: 0.2, duration: 100, yoyo: true, repeat: 3 });
    sfx.warning();
    this.gustTimer = this.time.delayedCall(ZONE.gustWarningMs, () => {
      this.gustTimer = undefined;
      this.gustIcon?.destroy();
      this.gustIcon = undefined;
      if (this.state !== "playing") return;
      this.bird.applyGust(direction * gust.force);
      sfx.gust();
      this.nextGustAt = this.time.now + Phaser.Math.Between(gust.minMs, gust.maxMs);
    });
  }

  private clearGust(): void {
    this.gustTimer?.remove(false);
    this.gustTimer = undefined;
    this.gustIcon?.destroy();
    this.gustIcon = undefined;
  }

  private lightningFlash(): void {
    this.flashRect.setAlpha(0.45);
    this.tweens.add({ targets: this.flashRect, alpha: 0, duration: 180, ease: "Quad.easeOut" });
  }

  /** はじめの まもり：輪を bitty に合わせ、残りが少なくなったら点滅、終わったら はじけて消える。 */
  private updateGuard(delta: number): void {
    if (this.guardLeft <= 0) return;
    this.guardLeft -= delta;
    const ring = this.guardRing;
    if (this.guardLeft <= 0 || this.state === "dying" || this.state === "gameover") {
      this.guardLeft = 0;
      ring.setVisible(false);
      if (this.state === "playing") {
        // 終わった瞬間にぶつかって終わり、にならないよう少しだけ猶予
        this.graceUntil = Math.max(this.graceUntil, this.time.now + 800);
        const [k, ik] = fxTex(this, JTEX.ring);
        const pop = this.add.image(this.bird.x, this.bird.y, k).setDepth(22).setTint(0xffd23f).setScale(ik).setAlpha(0.9);
        this.tweens.add({ targets: pop, scale: 2.6 * ik, alpha: 0, duration: 320, ease: "Cubic.easeOut", onComplete: () => pop.destroy() });
      }
      return;
    }
    const t = this.time.now;
    // 残り 2.5 秒から点滅して「もうすぐ おわり」
    const blink = this.guardLeft < 2500 ? (Math.floor(t / 120) % 2 === 0 ? 0.25 : 0.85) : 0.6 + 0.25 * Math.sin(t / 160);
    ring.setVisible(this.bird.visible).setPosition(this.bird.x, this.bird.y).setAlpha(blink).setAngle(t / 12);
  }

  /** はじめの まもり中にぶつかった：ローソク足は 0.7 秒すりぬけ、地面は はねかえる。助けたら true。 */
  private guardSave(source: HitSource): boolean {
    const now = this.time.now;
    if (source === "obstacle") {
      if (now < this.graceUntil) return true;
      this.graceUntil = now + 700;
    } else {
      this.bird.y = Math.min(this.bird.y, this.groundY - BIRD.hitboxRadius - 2);
      this.bird.flap();
      this.graceUntil = Math.max(this.graceUntil, now + 500);
    }
    this.cameras.main.shake(110, 0.006);
    sfx.shieldBreak();
    fx.pop(this, this.bird.x + 8, this.bird.y - 36, "セーフ!", "#ffd23f", 22);
    const [k, ik] = fxTex(this, JTEX.ring);
    const ring = this.add.image(this.bird.x, this.bird.y, k).setDepth(22).setTint(0xffd23f).setScale(ik);
    this.tweens.add({ targets: ring, scale: 2.2 * ik, alpha: 0, duration: 260, ease: "Cubic.easeOut", onComplete: () => ring.destroy() });
    return true;
  }

  private onHit(source: HitSource): void {
    if (this.state === "dying") {
      if (source === "ground") this.finishRun();
      return;
    }
    if (this.state !== "playing") return;
    if (this.guardLeft > 0 && this.guardSave(source)) return;
    if (source === "obstacle" && (this.bird.invincible || this.time.now < this.graceUntil)) return;
    if (source === "obstacle" && this.shielded) {
      // The HODL shield absorbs one hit and grants a moment to get clear.
      this.shielded = false;
      this.shieldRing.setVisible(false);
      this.runStats.shieldsBroken += 1;
      this.graceUntil = this.time.now + 700;
      this.cameras.main.shake(150, 0.008);
      sfx.shieldBreak();
      this.updateHud();
      return;
    }

    this.state = "dying";
    useGameStore.getState().setPhase("dying");
    sfx.hit();
    // ヒットストップ：一瞬すべてを止めてから、くるくる落ちる
    this.physics.pause();
    this.time.delayedCall(source === "ground" ? 60 : 140, () => this.physics.resume());
    this.cameras.main.flash(120, 255, 236, 220);
    this.cameras.main.shake(260, 0.014);
    this.zoomPunch(1.06, 70);
    const [impactKey, ik] = fxTex(this, JTEX.star);
    const impact = this.add.image(this.bird.x + 14, this.bird.y, impactKey).setDepth(26).setScale(ik).setTint(0xfff3b0);
    this.tweens.add({ targets: impact, scale: 4.5 * ik, alpha: 0, angle: 45, duration: 260, ease: "Cubic.easeOut", onComplete: () => impact.destroy() });
    fx.burst(this, this.bird.x, this.bird.y, JTEX.feather, 9, { speed: [70, 170], life: 900, gravity: 160, scale: [1.6, 1.2], spin: true });
    fx.burst(this, this.bird.x + 10, this.bird.y, JTEX.star, 6, { tints: [0xffffff, 0xffe066], speed: [120, 220], life: 320 });
    this.streak = 0;
    this.clearItem();
    this.endLightning();
    this.cosmetics.setTrailActive(false);
    this.field.setSpeed(0);
    this.pickups.setSpeed(0);
    this.enemies.setSpeed(0);
    this.enemies.stop();
    this.clearGust();
    this.endFlip(false);
    this.bird.die();

    if (source === "ground") {
      this.finishRun();
    } else {
      this.deathTimer = this.time.delayedCall(TIMING.deathToGameOverMs, () => this.finishRun());
    }
  }

  private finishRun(): void {
    if (this.state !== "dying") return;
    this.cancelDeath();
    this.state = "gameover";
    this.gameOverAt = this.time.now;
    this.bird.settle(this.groundY);
    sfx.thud();
    this.cameras.main.shake(140, 0.008);
    fx.burst(this, this.bird.x, this.groundY - 4, JTEX.puff, 7, { tints: [0xe9e2d0], speed: [30, 80], life: 520, scale: [1.2, 2.2], gravity: -40 });
    const store = useGameStore.getState();
    store.finishRun(this.score, this.runSats, this.runStats, this.runSats - this.runSatsReported);
    if (useGameStore.getState().isNewBest) sfx.newBest();
  }

  /** Score as the difficulty curve sees it: points earned plus the start zone's threshold. */
  private effectiveScore(): number {
    return this.score + this.scoreOffset;
  }

  private cancelDeath(): void {
    this.deathTimer?.remove(false);
    this.deathTimer = undefined;
  }

  // ---- sats, items, cosmetics ---------------------------------------------

  private resetRunState(): void {
    this.clearItem();
    this.endLightning();
    this.lightningMode = false;
    this.lightningUsed = false;
    this.continued = false;
    this.pickups.reset();
    this.pickups.setSpeed(0);
    this.runSats = 0;
    this.runSatsReported = 0;
    this.combo = 0;
    this.shielded = false;
    this.shieldRing.setVisible(false);
    this.guardLeft = 0;
    this.guardRing.setVisible(false);
    this.runStats = { bestCombo: 0, itemsUsed: 0, shieldsBroken: 0, rocketPoints: 0, lightningUses: 0, continues: 0 };
    this.recordShown = false;
    const { equipped, owned } = useGameStore.getState();
    this.applySkin(equipped.skin, owned);
    this.cosmetics.apply(equipped);
    this.cosmetics.setTrailActive(false);
    this.updateHud();
  }

  /** Picks the bird texture for the equipped skin (every paid skin must be owned). */
  private applySkin(skinId: string, owned: string[]): void {
    this.rainbowTimer?.remove(false);
    this.rainbowTimer = undefined;
    this.bird.clearTint();
    if (skinId === "gold" && owned.includes("gold")) {
      this.bird.setSkin(BIRD_SKINS.gold);
      return;
    }
    const def = findCosmetic(skinId);
    if (!def || def.slot !== "skin" || (def.price > 0 && !owned.includes(skinId))) {
      this.bird.setSkin(BIRD_SKINS.default);
      return;
    }
    if (skinId === "rainbow") {
      const keys = RAINBOW_HUES.map((h, i) => ensureSkinTexture(this, `rainbow${i}`, h));
      this.bird.setSkin({ id: "rainbow", textureKey: keys[0] });
      this.rainbowTimer = this.time.addEvent({
        delay: 160,
        loop: true,
        callback: () => {
          this.rainbowIndex = (this.rainbowIndex + 1) % keys.length;
          this.bird.setTexture(keys[this.rainbowIndex]);
        },
      });
      return;
    }
    if (def.hue === undefined) {
      this.bird.setSkin(BIRD_SKINS.default);
      return;
    }
    const key = ensureSkinTexture(this, skinId, def.hue, def.lightness ?? 1);
    this.bird.setSkin({ id: skinId, textureKey: key });
  }

  /** Pushes the current scroll speed to everything that scrolls. */
  private applySpeed(): void {
    this.field.setSpeed(this.scrollSpeed);
    this.pickups.setSpeed(this.scrollSpeed);
    this.enemies.setSpeed(this.scrollSpeed);
  }

  private onPickup(pickup: Pickup): void {
    if (this.state !== "playing" || pickup.collected) return;
    if (pickup.pickupKind === "coin") {
      const value = coinValue(this.combo, this.activeItem?.kind === "double");
      this.combo += 1;
      this.runStats.bestCombo = Math.max(this.runStats.bestCombo, this.combo);
      this.runSats += value;
      sfx.coin();
      useGameStore.getState().setRunSats(this.runSats);
      this.pickups.collect(pickup);
      this.updateHud();
      this.tweens.add({ targets: this.satsText, scale: 1.25, duration: 70, yoyo: true });
      return;
    }
    this.pickups.collect(pickup);
    this.activateItem(pickup.pickupKind);
  }

  private activateItem(kind: ItemKind): void {
    const bad = BAD_ITEMS.includes(kind);
    if (bad) sfx.warning();
    else sfx.item();
    this.showItemName(kind, bad);
    if (!bad) this.runStats.itemsUsed += 1;
    if (kind === "shield") {
      this.shielded = true;
      this.shieldRing.setVisible(true);
      this.updateHud();
      return;
    }
    if (kind === "coinRain") {
      // Instant: drops a line of coins ahead and leaves the running item alone.
      this.pickups.rain(this.bird.x, this.groundY, (x) => this.field.recommendedY(x, this.bird.y));
      return;
    }
    this.clearItem();
    const duration = ITEM_DURATION[kind];
    this.activeItem = { kind, until: this.time.now + duration, duration };
    if (kind === "rocket") {
      this.speedMul = ECONOMY.rocketSpeed;
      this.bird.invincible = true;
      this.flame.setVisible(true);
      this.applySpeed();
      sfx.rocket();
    } else if (kind === "slow") {
      this.worldScale = ECONOMY.slowScale;
      this.physics.world.timeScale = 1 / ECONOMY.slowScale;
    } else if (kind === "mini") {
      this.bird.setBaseScale(ECONOMY.miniScale);
    } else if (kind === "feather") {
      this.bird.setGravityMul(ECONOMY.featherGravity);
    } else if (kind === "heavy") {
      this.bird.setGravityMul(ECONOMY.heavyGravity);
    } else if (kind === "laser") {
      this.laserBeam.setVisible(true);
    } else if (kind === "smoke") {
      this.smoke.setX(this.bird.x + ECONOMY.smokeClearPx).setVisible(true);
    }
    useGameStore.getState().setActiveItem(kind);
    this.updateHud();
  }

  /** Ends the timed item (if any) and restores normal physics. */
  private clearItem(): void {
    if (!this.activeItem) return;
    const wasRocket = this.activeItem.kind === "rocket";
    this.activeItem = null;
    this.speedMul = 1;
    this.worldScale = 1;
    this.physics.world.timeScale = 1;
    // Lightning mode keeps its own invincibility; leaving the rocket gets a moment to get clear.
    this.bird.invincible = this.lightningUntil > 0;
    if (wasRocket && this.state === "playing") this.graceUntil = Math.max(this.graceUntil, this.time.now + ZONE.rocketGraceMs);
    this.flame.setVisible(false);
    this.bird.setBaseScale(1);
    this.bird.setGravityMul(1);
    this.laserBeam.setVisible(false);
    this.smoke.setVisible(false);
    if (this.state === "playing") this.applySpeed();
    useGameStore.getState().setActiveItem(null);
    this.updateHud();
  }

  private updateItem(now: number): void {
    if (!this.activeItem) return;
    const remaining = this.activeItem.until - now;
    if (remaining <= 0) {
      this.clearItem();
      return;
    }
    this.itemBar.width = Math.max(1, 60 * (remaining / this.activeItem.duration));
    if (this.activeItem.kind === "laser") this.fireLaser();
    else if (this.activeItem.kind === "smoke") this.smoke.tilePositionX += 0.6;
  }

  /** Laser eyes: everything just ahead of bitty burns away and still counts. */
  private fireLaser(): void {
    const from = this.bird.x;
    const to = from + ECONOMY.laserRange;
    this.laserBeam.setPosition(from + 10, this.bird.y - 4).setAlpha(0.55 + 0.45 * Math.random());
    const { points, hits } = this.field.blast(from, to);
    const enemyX = this.enemies.blast(from, to);
    if (enemyX !== null) hits.push(enemyX);
    for (const x of hits) this.burst(x, this.bird.y);
    if (points > 0) this.addScore(points);
  }

  private burst(x: number, y: number): void {
    const spark = this.add.image(x, y, PICKUP_TEX.sparkle).setDepth(23).setTint(0xff3355).setScale(3);
    this.tweens.add({ targets: spark, scale: 0, alpha: 0, duration: 260, onComplete: () => spark.destroy() });
  }

  /** The item's name floats up from bitty (red for the bad ones). */
  private showItemName(kind: ItemKind, bad: boolean): void {
    const name = ITEM_NAMES[kind][useGameStore.getState().locale];
    const fontFamily = (this.registry.get("fontFamily") as string | undefined) || "monospace";
    const label = this.add
      .text(this.bird.x, this.bird.y - 34, name, {
        fontFamily,
        fontSize: "14px",
        color: bad ? "#ff8a8a" : "#ffe08a",
        stroke: "#1b2a4a",
        strokeThickness: 4,
      })
      .setOrigin(0.5)
      .setDepth(52);
    this.tweens.add({ targets: label, y: label.y - 26, alpha: 0, delay: 500, duration: 600, onComplete: () => label.destroy() });
  }

  private setHudVisible(visible: boolean): void {
    this.satsIcon.setVisible(visible);
    this.satsText.setVisible(visible);
    this.comboText.setVisible(visible);
    if (!visible) {
      this.itemIcon.setVisible(false);
      this.itemBarBg.setVisible(false);
      this.itemBar.setVisible(false);
      this.shieldIcon.setVisible(false);
    }
  }

  private updateHud(): void {
    this.satsText.setText(String(this.runSats));
    this.comboText.setText(this.combo >= 2 ? `×${this.combo}` : "");
    const item = this.activeItem;
    const hudOn = this.satsText.visible;
    this.itemIcon.setVisible(hudOn && item !== null);
    this.itemBarBg.setVisible(hudOn && item !== null);
    this.itemBar.setVisible(hudOn && item !== null);
    if (item) {
      this.itemIcon.setTexture(ITEM_TEX[item.kind]);
    }
    this.shieldIcon.setVisible(hudOn && this.shielded);
  }

  // ---- paid features: lightning mode, continue ----------------------------

  /** Fires the once-per-run lightning mode bought on the start screen. */
  private activateLightning(): void {
    if (this.state !== "playing" || !this.lightningMode || this.lightningUsed) return;
    this.lightningUsed = true;
    this.runStats.lightningUses += 1;
    this.lightningUntil = this.time.now + 5000;
    this.bird.invincible = true;
    sfx.lightning();
    this.cameras.main.flash(120, 255, 240, 120);
    this.lightningTween = this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 120,
      yoyo: true,
      repeat: -1,
      onUpdate: (tw) => this.bird.setTint((tw.getValue() ?? 0) > 0.5 ? 0xffff66 : 0xffffff),
    });
    this.lightningEmitter = this.add.particles(0, 0, PICKUP_TEX.sparkle, {
      speed: { min: 60, max: 160 },
      lifespan: 420,
      scale: { start: 1.4, end: 0 },
      alpha: { start: 1, end: 0 },
      frequency: 18,
      tint: [0xffff66, 0x7dd3fc, 0xffffff],
    });
    this.lightningEmitter.setDepth(23);
    this.lightningEmitter.startFollow(this.bird);
    useGameStore.getState().setLightning({ used: true, active: true });
  }

  private endLightning(): void {
    if (!this.lightningUntil) return;
    this.lightningUntil = 0;
    this.lightningTween?.stop();
    this.lightningTween = undefined;
    this.lightningEmitter?.destroy();
    this.lightningEmitter = undefined;
    this.bird.clearTint();
    if (this.activeItem?.kind !== "rocket") this.bird.invincible = false;
    useGameStore.getState().setLightning({ active: false });
  }

  /** Paid continue: clears the obstacles around the bird and resumes with the same score. */
  private continueRun(): void {
    if (this.state !== "gameover" || this.continued) return;
    this.continued = true;
    this.runStats.continues += 1;
    this.cancelDeath();
    this.state = "playing";
    // The total keeps counting across the continue; the first report already banked this much.
    this.runSatsReported = this.runSats;
    this.combo = 0;
    this.field.clearAhead(this.bird.x + 260, this.zone);
    this.enemies.clear(this.time.now, this.zone);
    this.clearGimmicks();
    this.pickups.reset();
    this.bird.resetTo(BIRD.x, this.view.height * 0.45);
    this.bird.setPhysicsScale(this.zone.gravityScale, this.zone.flapScale);
    this.bird.launch();
    this.bird.flap();
    this.graceUntil = this.time.now + 1500;
    // ブース版：払ってつづけた直後に 1 秒で落ちて終わり、にならないよう、はじめの まもりを 4 秒（支払い画面から戻ってすぐは手が出ない）
    this.guardLeft = Math.max(this.guardLeft, 4000);
    this.resetJuice();
    this.cosmetics.setTrailActive(true);
    this.applySpeed();
    this.scheduleZoneEvents(this.time.now);
    this.updateHud();
    sfx.zone();
    useGameStore.getState().continueRun();
  }

  // ---- input ---------------------------------------------------------------

  /** `fromKey`: Space / Enter / Up on PC. Pointer taps on the canvas never leave game over. */
  /** ブース版：ラッパーから ctx.input の決定ボタンで呼ぶため public。 */
  onTap(fromKey = false): void {
    switch (this.state) {
      case "ready":
        this.startRun();
        break;
      case "playing":
        this.bird.flap();
        this.flapPuff();
        break;
      case "gameover":
        // Only a key press, and only once the result buttons are up (after the continue
        // question): a flap still in the player's fingers must not skip the game-over screen.
        if (fromKey && useGameStore.getState().quickRetry && this.time.now - this.gameOverAt > TIMING.gameOverInputLockMs) {
          this.enterReady(this.runStartZone);
        }
        break;
      case "menu":
        // Pointer taps never reach the canvas here (the DOM start screen is on top);
        // this is the keyboard shortcut for PC players.
        this.enterReady(0);
        break;
      default:
        break;
    }
  }

  private onKey(event: KeyboardEvent): void {
    if (event.repeat) return;
    // Keys typed into a form, or while a dialog is open, belong to the DOM, not the game.
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    if (document.querySelector("[role='dialog']")) return;
    event.preventDefault();
    this.onTap(true);
  }

  // ---- lifecycle -----------------------------------------------------------

  /** The tab was hidden: freeze the run and wait for an explicit tap to resume. */
  private onHidden(): void {
    if (this.state !== "playing") return;
    this.state = "paused";
    useGameStore.getState().setPhase("paused");
    this.scene.pause();
  }

  private onResize(gameSize: Phaser.Structs.Size): void {
    const width = gameSize.width / RES;
    const height = gameSize.height / RES;
    this.parallax.layout(width, height);
    this.groundZone.setPosition(0, height - GROUND_HEIGHT).setSize(width, GROUND_HEIGHT);
    (this.groundZone.body as Phaser.Physics.Arcade.StaticBody).updateFromGameObject();
    this.flashRect.setSize(width, height);
    this.flipTint.setSize(width, height);
    this.smoke.setSize(width, height);
    this.scoreText.setPosition(width / 2, 40);
    this.yearText.setPosition(width / 2, 74);
    this.drawScorePlate(width);
    this.itemIcon.setPosition(width - 18, 22);
    this.itemBarBg.setPosition(width - 32, 22);
    this.itemBar.setPosition(width - 34, 22);
    this.shieldIcon.setPosition(width - 18, 48);
    if (this.state === "menu") {
      this.bird.resetTo(width / 2, height * 0.42);
      this.bird.startBobbing();
    } else if (this.state === "ready") {
      this.bird.resetTo(BIRD.x, height * 0.45);
      this.bird.startBobbing();
    }
  }

  // ---- booth juice ---------------------------------------------------------

  /** Physics and camera back to normal (after a hit stop / zoom punch). */
  private resetJuice(): void {
    this.physics.resume();
    this.tweens.killTweensOf(this.cameras.main);
    this.zoomTween?.stop();
    this.cameras.main.setZoom(RES).setScroll(0, 0);
    this.streak = 0;
  }

  private zoomTween?: Phaser.Tweens.Tween;

  /** 画面の中心を保ったまま、カメラを一瞬だけ寄せる（カメラの原点は左上）。 */
  private zoomPunch(amount: number, duration: number): void {
    this.zoomTween?.stop();
    const cam = this.cameras.main;
    const { width, height } = this.view;
    this.zoomTween = this.tweens.addCounter({
      from: 1,
      to: amount,
      duration,
      yoyo: true,
      ease: "Quad.easeOut",
      onUpdate: (tw) => {
        const k = tw.getValue() ?? 1;
        cam.setZoom(RES * k).setScroll((width / 2) * (1 - 1 / k), (height / 2) * (1 - 1 / k));
      },
      onComplete: () => {
        cam.setZoom(RES).setScroll(0, 0);
      },
    });
  }

  /** Dark rounded plate behind the score (with a small orange rim) — the run's "ticker". */
  private drawScorePlate(width: number): void {
    const g = this.scorePlate;
    g.clear();
    g.fillStyle(0x13203d, 0.72);
    g.fillRoundedRect(width / 2 - 52, 14, 104, 72, 14);
    g.lineStyle(2, 0xf7931a, 0.9);
    g.strokeRoundedRect(width / 2 - 52, 14, 104, 72, 14);
  }

  /** The line through every gap centre: the run reads like a price chart, and it shows the way. */
  private drawPriceLine(): void {
    const g = this.priceLine;
    g.clear();
    if (this.state === "menu" || this.state === "ready") return;
    const pts = this.field.pathPoints();
    if (pts.length < 2) return;
    g.lineStyle(6, 0x13203d, 0.18);
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.strokePath();
    g.lineStyle(2, 0xffe08a, 0.55);
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.strokePath();
    for (const p of pts) {
      g.fillStyle(p.scored ? 0xffd23f : 0xffffff, p.scored ? 0.95 : 0.6);
      g.fillRect(p.x - 3, p.y - 3, 6, 6);
    }
  }

  /** Two little puffs under bitty on every flap. */
  private flapPuff(): void {
    for (let i = 0; i < 2; i++) {
      const p = this.add
        .image(this.bird.x - 10 - i * 6, this.bird.y + 14, JTEX.puff)
        .setDepth(18)
        .setAlpha(0.8)
        .setScale(0.8);
      this.tweens.add({ targets: p, x: p.x - 26, y: p.y + 10, scale: 1.6, alpha: 0, duration: 360, ease: "Quad.easeOut", onComplete: () => p.destroy() });
    }
  }

  /** ブース版：年表。スコア台座の下に年を出し、年が変わるたびに少し跳ねる。 */
  setYear(text: string, bump: boolean): void {
    this.yearText.setText(text);
    if (!bump) return;
    this.tweens.killTweensOf(this.yearText);
    this.yearText.setScale(1.6).setColor("#ffd23f");
    this.tweens.add({ targets: this.yearText, scale: 1, duration: 320, ease: "Back.easeOut", onComplete: () => this.yearText.setColor("#ffffff") });
  }

  /** ブース版：出来事のある年。画面の上で大きく年が「どん」と出て、紙ふぶきが少し舞う。 */
  showYearBanner(year: number): void {
    const { width } = this.view;
    if (!this.bannerText) {
      const fontFamily = (this.registry.get("fontFamily") as string | undefined) || "monospace";
      this.bannerText = this.add
        .text(0, 0, "", { resolution: RES, fontFamily, fontSize: "56px", color: "#ffb347", stroke: "#13203d", strokeThickness: 8 })
        .setOrigin(0.5)
        .setDepth(55);
    }
    const t = this.bannerText;
    this.tweens.killTweensOf(t);
    t.setText(String(year)).setPosition(width / 2, 140).setScale(2.4).setAlpha(0).setVisible(true);
    this.tweens.add({ targets: t, scale: 1, alpha: 0.95, duration: 260, ease: "Back.easeOut" });
    this.tweens.add({ targets: t, alpha: 0, y: 120, delay: 1100, duration: 400, onComplete: () => t.setVisible(false) });
    fx.burst(this, width / 2, 140, JTEX.confetti, 14, {
      tints: [0xf7931a, 0xffd23f, 0x2fc677, 0xec4f3d, 0x7dd3fc],
      speed: [90, 200],
      life: 900,
      gravity: 260,
      spin: true,
    });
  }

  /** ブース版：今日のいちばんを抜いた瞬間（1プレイに1回）。 */
  celebrateRecord(): void {
    if (this.recordShown || this.state !== "playing") return;
    this.recordShown = true;
    const { width } = this.view;
    sfx.newBest();
    fx.pop(this, this.bird.x + 30, this.bird.y - 50, "NEW RECORD!", "#ffd23f", 22);
    for (let k = 0; k < 2; k++) {
      fx.burst(this, k === 0 ? 40 : width - 40, 120, JTEX.confetti, 18, {
        tints: [0xf7931a, 0xffd23f, 0x2fc677, 0xec4f3d, 0x7dd3fc, 0xffffff],
        speed: [100, 240],
        life: 1300,
        gravity: 220,
        spin: true,
      });
    }
  }

  private dispose(): void {
    this.game?.events?.off(Phaser.Core.Events.HIDDEN, this.onHidden, this);
    this.scale?.off(Phaser.Scale.Events.RESIZE, this.onResize, this);
    for (const dispose of this.disposers) dispose();
    this.disposers = [];
  }
}
