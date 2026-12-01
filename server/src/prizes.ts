// 景品の当たり・ステッカー交換の記録（data/prizes.json）。判定と在庫の減算は claim() の中で同期的に一度に行う
// （Node は1本のスレッドなので、2つのタブ・同時終了でも数がずれない）。書き込みは一時ファイル→rename で、途中で落ちても壊れない
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrizeAdminView, PrizeClaimResult, PrizeConfig, PrizeLog, PrizeStatus, PrizeWin, StickerConfig, StickerSwap } from '@bg/types';
import { actOn, claimInto, dayKey, expireStale, prizeStatus } from '@bg/types/prizes';

export class PrizeBook {
  private log: PrizeLog = { wins: [], swaps: [] };
  private file: string;

  constructor(dir: string) {
    this.file = join(dir, 'prizes.json');
    if (existsSync(this.file)) {
      try {
        const j = JSON.parse(readFileSync(this.file, 'utf8'));
        this.log = { wins: Array.isArray(j.wins) ? j.wins : [], swaps: Array.isArray(j.swaps) ? j.swaps : [] };
      } catch {
        /* 壊れていたら空から（元のファイルは残す） */
        renameSync(this.file, `${this.file}.broken-${Date.now()}`);
      }
    }
  }

  private save() {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.log));
    renameSync(tmp, this.file);
  }

  // 来なかった当たりを在庫に戻す。戻したら true
  expire(cfg: PrizeConfig, now = Date.now()): boolean {
    const changed = expireStale(cfg, this.log, now);
    if (changed) this.save();
    return changed;
  }

  status(cfg: PrizeConfig, sticker: StickerConfig, now = Date.now()): PrizeStatus {
    this.expire(cfg, now);
    return prizeStatus(cfg, sticker, this.log.wins, now);
  }

  claim(cfg: PrizeConfig, gameId: string, score: number, now = Date.now()): PrizeClaimResult {
    const r = claimInto(cfg, this.log, gameId, score, now);
    if (r.win) this.save();
    else this.expire(cfg, now); // claimInto の中で戻した分も保存
    return r;
  }

  act(id: string, action: 'give' | 'cancel', now = Date.now()): PrizeWin | undefined {
    const w = actOn(this.log, id, action, now);
    if (w) this.save();
    return w;
  }

  addSwap(sticker: StickerConfig, now = Date.now()): StickerSwap {
    const s: StickerSwap = { id: `s_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`, at: now, sats: sticker.sats, stickers: sticker.per };
    this.log.swaps.push(s);
    this.save();
    return s;
  }

  removeSwap(id: string): boolean {
    const i = this.log.swaps.findIndex((s) => s.id === id);
    if (i < 0) return false;
    this.log.swaps.splice(i, 1);
    this.save();
    return true;
  }

  admin(cfg: PrizeConfig, sticker: StickerConfig, now = Date.now()): PrizeAdminView {
    const status = this.status(cfg, sticker, now);
    const today = dayKey(now);
    return {
      status,
      wins: this.log.wins.filter((w) => dayKey(w.at) === today).reverse(),
      swaps: this.log.swaps.filter((s) => dayKey(s.at) === today).reverse(),
    };
  }
}
