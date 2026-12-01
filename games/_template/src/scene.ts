// ゲーム本体（雛形）。四角を矢印で動かして ⚡ を取るだけ。60秒で終わる。
// 流れ：操作説明（3秒）→ プレイ → ゲームオーバー → コンティニュー？（10秒）→ ランキング送信 → ctx.exit()
import Phaser from 'phaser';
import type { GameContext, GameModule } from '@bg/types';
import { colorsHex, fonts } from '@bg/ui';
import { isPaused } from './index';

const PLAY_SECONDS = 60;
const CONTINUE_SECONDS = 10;
const SPEED = 600;

export class MainScene extends Phaser.Scene {
  private player!: Phaser.GameObjects.Rectangle;
  private coin!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private timeText!: Phaser.GameObjects.Text;
  private msgText!: Phaser.GameObjects.Text;
  private score = 0;
  private timeLeft = PLAY_SECONDS;
  private state: 'howto' | 'play' | 'continue' | 'end' = 'howto';
  private speedUntil = 0;
  private busy = false; // 支払い中
  private offs: (() => void)[] = [];

  constructor(
    private ctx: GameContext,
    private game_: GameModule,
  ) {
    super('main');
  }

  create() {
    const { width, height } = this.scale;
    this.player = this.add.rectangle(width / 2, height / 2, 120, 120, colorsHex.orange);
    this.coin = this.add.text(0, 0, '⚡', { fontSize: '96px' }).setOrigin(0.5);
    this.placeCoin();
    this.scoreText = this.add.text(40, 30, '0', { fontFamily: fonts.retro, fontSize: '80px', color: '#F7931A' });
    this.timeText = this.add.text(width - 40, 30, '', { fontFamily: fonts.retro, fontSize: '64px' }).setOrigin(1, 0);
    this.msgText = this.add
      .text(width / 2, height - 120, '', { fontFamily: fonts.body, fontSize: '56px', fontStyle: '800', align: 'center' })
      .setOrigin(0.5);

    // 操作説明（3秒）。絵＋短い文字、ひらがな多め
    const howto = this.add
      .text(width / 2, height / 2 - 200, '⬅️ ➡️ ⬆️ ⬇️\nやじるしで うごかして ⚡を とろう！', {
        fontFamily: fonts.body,
        fontSize: '72px',
        fontStyle: '800',
        align: 'center',
      })
      .setOrigin(0.5);
    this.time.delayedCall(3000, () => {
      howto.destroy();
      this.state = 'play';
    });

    // 1秒ごとに残り時間を減らす（Phaser の時計なので pause で止まる）
    this.time.addEvent({
      delay: 1000,
      loop: true,
      callback: () => {
        if (this.state !== 'play') return;
        this.timeLeft--;
        if (this.timeLeft <= 0) this.gameOver();
      },
    });

    // 決定ボタン（ctx.input は止まっていても届くので isPaused() で無視する）
    this.offs.push(
      this.ctx.input.on('ok', () => {
        if (isPaused() || this.busy) return;
        if (this.state === 'continue') void this.doContinue();
      }),
      this.ctx.input.on('button2', () => {
        if (isPaused() || this.busy || this.state !== 'play') return;
        void this.buySpeed();
      }),
    );
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.offs.forEach((f) => f()));
    this.events.once(Phaser.Scenes.Events.DESTROY, () => this.offs.forEach((f) => f()));
  }

  update(_t: number, dtMs: number) {
    const dt = dtMs / 1000;
    if (this.state === 'play') {
      const inp = this.ctx.input;
      const v = SPEED * (this.time.now < this.speedUntil ? 1.8 : 1);
      if (inp.isDown('left')) this.player.x -= v * dt;
      if (inp.isDown('right')) this.player.x += v * dt;
      if (inp.isDown('up')) this.player.y -= v * dt;
      if (inp.isDown('down')) this.player.y += v * dt;
      this.player.x = Phaser.Math.Clamp(this.player.x, 60, this.scale.width - 60);
      this.player.y = Phaser.Math.Clamp(this.player.y, 160, this.scale.height - 200);
      if (Phaser.Math.Distance.Between(this.player.x, this.player.y, this.coin.x, this.coin.y) < 100) {
        this.score++;
        this.ctx.audio.sfx('coin');
        this.placeCoin();
      }
    }
    this.render_();
  }

  private render_() {
    const p = this.game_.meta.pricing; // 金額は必ず meta.pricing から読む
    this.scoreText.setText(String(this.score));
    this.timeText.setText(`のこり ${Math.max(0, this.timeLeft)}`);
    if (this.state === 'play') this.msgText.setText(`Xで スピードアップ（${p.items?.[0]?.sats} sats）`);
    if (this.state === 'continue') this.msgText.setText(`コンティニュー？（${p.continue} sats）\nスペースで つづける`);
  }

  private placeCoin() {
    this.coin.setPosition(Phaser.Math.Between(120, this.scale.width - 120), Phaser.Math.Between(220, this.scale.height - 260));
  }

  private gameOver() {
    this.ctx.audio.sfx('gameover');
    if (this.game_.meta.pricing.continue === undefined) return void this.finish();
    this.state = 'continue';
    let left = CONTINUE_SECONDS;
    const tick = this.time.addEvent({
      delay: 1000,
      repeat: CONTINUE_SECONDS - 1,
      callback: () => {
        if (this.state !== 'continue' || this.busy) return;
        left--;
        this.timeText.setText(`あと ${left}`);
        if (left <= 0) void this.finish();
      },
    });
    this.events.once('continue-done', () => tick.remove());
  }

  // ① 区切りで払う：コンティニュー
  private async doContinue() {
    this.busy = true;
    this.game_.pause(); // 支払いQRを出す前に必ず pause
    try {
      await this.ctx.pay.request({ sats: this.game_.meta.pricing.continue!, reason: 'continue' });
      this.events.emit('continue-done');
      this.timeLeft = 20;
      this.state = 'play';
    } catch {
      this.events.emit('continue-done');
      this.busy = false;
      return void this.finish();
    }
    this.busy = false;
    this.game_.resume();
  }

  // ① 区切りで払う：アイテム
  private async buySpeed() {
    const item = this.game_.meta.pricing.items![0];
    this.busy = true;
    this.game_.pause();
    try {
      await this.ctx.pay.request({ sats: item.sats, reason: 'item', itemId: item.id });
      this.speedUntil = this.time.now + 15000;
    } catch {
      /* キャンセル・期限切れ：何もしない（元の状態で再開） */
    }
    this.busy = false;
    this.game_.resume();
  }

  private async finish() {
    if (this.state === 'end') return;
    this.state = 'end';
    this.msgText.setText('おしまい！');
    await this.ctx.ranking.submit(this.score); // ハイスコアならシェルが名前入力を出す
    this.ctx.exit({ score: this.score });
  }
}
