import Phaser from "phaser";
import { BIRD } from "../constants";
import { sfx } from "../audio";
import { TEX } from "../textures";
import { JTEX } from "../juice";
import { ART } from "../art";

/** 3D の bitty くん（プリレンダー）の表示の大きさ：論理px ÷ テクスチャpx。 */
const LOOK_SIZE = 84;
/** 体の中心の高さ（共通素材の manifest.json の center.y ÷ 512）。ここを当たりの円の中心に合わせる。 */
const LOOK_CENTER_Y = 309 / 512;

/**
 * A skin is a texture key (plus, later, optional animation frames).
 * The gold skin from the brief plugs in here in stage 2.
 */
export interface BirdSkin {
  id: string;
  textureKey: string;
}

export const BIRD_SKINS = {
  default: { id: "default", textureKey: TEX.bitty },
  gold: { id: "gold", textureKey: TEX.bittyGold },
} satisfies Record<string, BirdSkin>;

/**
 * bitty. Flapping is a single image animated with rotation and
 * squash & stretch, as requested; frame-based animation can be layered on
 * top later via setSkin().
 */
export class Bird extends Phaser.Physics.Arcade.Sprite {
  declare body: Phaser.Physics.Arcade.Body;

  /** Collisions with candles are ignored while true (lightning mode, stage 2). */
  invincible = false;

  private bobTween?: Phaser.Tweens.Tween;
  private stretchTween?: Phaser.Tweens.Tween;
  private deathTween?: Phaser.Tweens.Tween;
  private targetAngle = 0;
  private airborne = false;
  private gravity = BIRD.gravity;
  private flapVelocity = BIRD.flapVelocity;
  /** Items scale gravity on top of the zone (heavy weight, feather). */
  private gravityMul = 1;
  /** Gravity points up (Mars / galaxy gimmick); a flap pushes down. */
  private flipped = false;
  /** Size multiplier (mini item); flaps squash around it. */
  private baseScale = 1;

  /** ブース版：羽ばたく羽（体の後ろ）と、ぶつかった後に頭の上を回る星。 */
  private wing: Phaser.GameObjects.Image;
  private wingTween?: Phaser.Tweens.Tween;
  private wingIdle = 0;
  private dizzy: Phaser.GameObjects.Image[] = [];
  private dizzyT = 0;
  /**
   * 見た目：共通素材の3Dの bitty くん（横向き・羽ばたき2コマ・やられ）。自分（スプライト）は描かず、
   * 当たり判定と動きだけを受け持つ（当たりの円は元のスプライトの大きさのまま）。素材が無ければ元のドット絵。
   */
  private look?: Phaser.GameObjects.Image;
  private lookK = 1;
  private flapUntil = 0;
  private hurt = false;

  constructor(scene: Phaser.Scene, x: number, y: number, skin: BirdSkin = BIRD_SKINS.default) {
    super(scene, x, y, skin.textureKey);
    scene.add.existing(this);
    this.wing = scene.add.image(x, y, JTEX.wing).setOrigin(0.95, 0.35).setDepth(19);
    if (scene.textures.exists(ART.bittyUp) && scene.textures.exists(ART.bittyDown)) {
      this.look = scene.add.image(x, y, ART.bittyDown).setOrigin(0.5, LOOK_CENTER_Y).setDepth(20);
      this.lookK = LOOK_SIZE / this.look.width;
    }
    for (let i = 0; i < 3; i++) this.dizzy.push(scene.add.image(x, y, JTEX.dizzy).setDepth(21).setVisible(false));
    this.once(Phaser.GameObjects.Events.DESTROY, () => {
      this.wingTween?.stop();
      this.wing.destroy();
      this.look?.destroy();
      for (const d of this.dizzy) d.destroy();
    });
    scene.physics.add.existing(this);
    this.setDepth(20);
    this.body.setAllowGravity(false);
    this.body.setMaxVelocityY(BIRD.maxFallSpeed);
    this.applyHitbox();
  }

  protected preUpdate(time: number, delta: number): void {
    super.preUpdate(time, delta);
    this.syncWing(delta);
    this.syncLook(time);
  }

  private get lookOn(): boolean {
    return !!this.look && this.texture.key === BIRD_SKINS.default.textureKey;
  }

  willRender(camera: Phaser.Cameras.Scene2D.Camera): boolean {
    return !this.lookOn && super.willRender(camera);
  }

  /** 3D の bitty くんを自分の位置・傾き・伸び縮みに合わせる。羽ばたいた直後は手を下ろしたコマ。 */
  private syncLook(time: number): void {
    const look = this.look;
    if (!look) return;
    const on = this.lookOn;
    look.setVisible(on && this.visible);
    if (!on) return;
    const tex = this.scene.textures;
    let key: string = ART.bittyUp;
    if (this.hurt) key = tex.exists(ART.bittyHurt) ? ART.bittyHurt : ART.bittyDown;
    else if (time < this.flapUntil) key = ART.bittyDown;
    else if (!this.airborne) key = Math.floor(time / 190) % 2 ? ART.bittyDown : ART.bittyUp; // 待っている間は ぱたぱた
    else if (this.body.velocity.y * (this.flipped ? -1 : 1) > 330 && tex.exists(ART.bittyFall)) key = ART.bittyFall;
    if (look.texture.key !== key) look.setTexture(key);
    // やられの絵は正面向き：回転はゆるめに
    const rot = this.hurt ? this.rotation * 0.35 : this.rotation * 0.8;
    look
      .setPosition(this.x, this.y)
      .setRotation(rot)
      .setScale(this.scaleX * this.lookK, this.scaleY * this.lookK)
      .setFlipY(this.flipY)
      .setAlpha(this.alpha);
    if (this.isTinted) look.setTint(this.tintTopLeft);
    else look.clearTint();
  }

  /** Keeps the wing on bitty's back (rotating with bitty) and gently flutters it between flaps. */
  private syncWing(delta: number): void {
    const rad = this.rotation;
    const s = this.scaleY;
    const ox = -9 * this.scaleX;
    const oy = (this.flipY ? 1 : -1) * s;
    this.wing.setPosition(this.x + ox * Math.cos(rad) - oy * Math.sin(rad), this.y + ox * Math.sin(rad) + oy * Math.cos(rad));
    this.wing.setScale(this.scaleX, this.flipY ? -s : s).setVisible(this.visible && !this.lookOn);
    const dir = this.flipY ? -1 : 1;
    if (this.wingTween && this.wingTween.isPlaying()) {
      this.wing.rotation = rad + dir * this.wingAngle;
    } else {
      this.wingIdle += delta;
      const flutter = this.dizzy[0].visible ? 0 : Math.sin(this.wingIdle / (this.airborne ? 140 : 90)) * 0.3;
      this.wing.rotation = rad + dir * (0.3 + flutter);
    }
    if (this.dizzy[0].visible) {
      this.dizzyT += delta / 1000;
      this.dizzy.forEach((d, i) => {
        const a = this.dizzyT * 5 + (i * Math.PI * 2) / 3;
        d.setPosition(this.x + Math.cos(a) * 18, this.y - 26 + Math.sin(a) * 6).setDepth(Math.sin(a) > 0 ? 21 : 19);
      });
    }
  }

  private wingAngle = 0.3;

  private flapWing(): void {
    this.wingTween?.stop();
    this.wingAngle = -1.05;
    this.wingTween = this.scene.tweens.addCounter({
      from: -1.05,
      to: 0.3,
      duration: 240,
      ease: "Back.easeOut",
      onUpdate: (tw) => (this.wingAngle = tw.getValue() ?? 0.3),
    });
  }

  private setDizzy(on: boolean): void {
    this.dizzyT = 0;
    for (const d of this.dizzy) d.setVisible(on);
  }

  get isAirborne(): boolean {
    return this.airborne;
  }

  setSkin(skin: BirdSkin): this {
    this.setTexture(skin.textureKey);
    this.applyHitbox();
    return this;
  }

  /** Places the bird for the menu / ready screens and clears all motion. */
  resetTo(x: number, y: number): void {
    this.stopBobbing();
    this.stretchTween?.stop();
    this.deathTween?.stop();
    this.setDizzy(false);
    this.hurt = false;
    this.flipped = false;
    this.gravityMul = 1;
    this.baseScale = 1;
    this.setFlipY(false);
    this.setScale(1).setAngle(0).setPosition(x, y).setVisible(true);
    this.body.reset(x, y);
    this.body.setAllowGravity(false);
    this.body.setVelocity(0, 0);
    this.airborne = false;
    this.invincible = false;
    this.targetAngle = 0;
  }

  /** Gentle hover used while the game is idle. */
  startBobbing(): void {
    this.stopBobbing();
    this.bobTween = this.scene.tweens.add({
      targets: this,
      y: this.y - 8,
      duration: 650,
      yoyo: true,
      repeat: -1,
      ease: "Sine.easeInOut",
    });
  }

  stopBobbing(): void {
    if (this.bobTween) {
      this.bobTween.stop();
      this.bobTween = undefined;
    }
  }

  /** Zones scale gravity and flap strength (the moon zone is floaty). */
  setPhysicsScale(gravityScale: number, flapScale: number): void {
    this.gravity = BIRD.gravity * gravityScale;
    this.flapVelocity = BIRD.flapVelocity * flapScale;
    this.applyGravity();
  }

  /** Item effect on gravity: > 1 heavier, < 1 floatier. */
  setGravityMul(mul: number): void {
    this.gravityMul = mul;
    this.applyGravity();
  }

  get isFlipped(): boolean {
    return this.flipped;
  }

  /** Turns gravity upside down (or back); the sprite flips with it. */
  setGravityFlipped(on: boolean): void {
    this.flipped = on;
    this.setFlipY(on);
    this.applyGravity();
  }

  /** Shrinks (or restores) bitty; the circular hitbox scales with the sprite. */
  setBaseScale(scale: number): void {
    this.baseScale = scale;
    this.stretchTween?.stop();
    this.setScale(scale);
  }

  private applyGravity(): void {
    if (!this.airborne) return;
    const g = this.gravity * this.gravityMul;
    this.body.setGravityY(this.flipped ? -g : g);
  }

  /** Vertical push from a gust of wind (px/s, negative = upwards). */
  applyGust(force: number): void {
    if (!this.airborne) return;
    this.body.setVelocityY(this.body.velocity.y + force);
  }

  /** Enables gravity; the first flap usually follows immediately. */
  launch(): void {
    this.stopBobbing();
    this.body.setAllowGravity(true);
    this.airborne = true;
    this.applyGravity();
  }

  flap(): void {
    if (!this.airborne) return;
    this.body.setVelocityY(this.flipped ? -this.flapVelocity : this.flapVelocity);
    this.targetAngle = this.flipped ? -BIRD.minAngle : BIRD.minAngle;
    this.setAngle(this.targetAngle);
    this.squash();
    this.flapWing();
    this.flapUntil = this.scene.time.now + 170;
    sfx.flap();
  }

  /** Smoothly tilts the sprite: nose up while rising, nose down while falling. */
  updateRotation(deltaMs: number): void {
    if (!this.airborne) return;
    // Upside down, "falling" means moving up: mirror the velocity and the angle.
    const sign = this.flipped ? -1 : 1;
    const vy = this.body.velocity.y * sign;
    if (vy < 0) {
      this.targetAngle = BIRD.minAngle * sign;
    } else {
      const t = Phaser.Math.Clamp(vy / BIRD.maxFallSpeed, 0, 1);
      this.targetAngle = Phaser.Math.Linear(BIRD.minAngle, BIRD.maxAngle, t * t) * sign;
    }
    const k = Math.min(1, (BIRD.rotationLerp * deltaMs) / 1000);
    this.setAngle(this.angle + (this.targetAngle - this.angle) * k);
  }

  /** Crash: small hop, then tumble nose-first until settle() is called. */
  die(): void {
    this.hurt = true;
    this.airborne = false;
    this.stopBobbing();
    this.stretchTween?.stop();
    this.flipped = false;
    this.setFlipY(false);
    this.setScale(this.baseScale);
    this.body.setAllowGravity(true);
    this.body.setGravityY(this.gravity);
    this.body.setVelocity(-30, -260);
    this.wingTween?.stop();
    // Tumble: a full spin on the way down, ending nose-first.
    this.deathTween = this.scene.tweens.add({
      targets: this,
      angle: this.angle + 450,
      duration: 700,
      ease: "Quad.easeIn",
    });
  }

  /** Lands the crashed bird on the ground. */
  settle(groundY: number): void {
    this.deathTween?.stop();
    this.body.setVelocity(0, 0);
    this.body.setAllowGravity(false);
    this.setAngle(90);
    this.setDizzy(true);
    this.y = groundY - this.width / 2 + 4;
    this.body.reset(this.x, this.y);
  }

  private applyHitbox(): void {
    const r = BIRD.hitboxRadius;
    this.body.setCircle(r, this.width / 2 - r, this.height / 2 - r);
  }

  private squash(): void {
    this.stretchTween?.stop();
    const base = this.baseScale;
    this.setScale(base);
    this.stretchTween = this.scene.tweens.add({
      targets: this,
      scaleX: BIRD.stretch.scaleX * base,
      scaleY: BIRD.stretch.scaleY * base,
      duration: BIRD.stretch.durationMs,
      yoyo: true,
      ease: "Quad.easeOut",
      onComplete: () => this.setScale(this.baseScale),
    });
  }
}
