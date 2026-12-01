// 設定・ランキング・支払い記録をファイルに保存する（data/ はコミットしない）
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PaymentLogEntry, ScoreEntry, Settings, Stats } from '@bg/types';
import { cleanPrizeConfig, cleanSticker } from '@bg/types/prizes';

export const GAME_ID_RE = /^[a-z0-9_-]{1,64}$/;

export type PaymentRecord = PaymentLogEntry;

export function todayKey(t = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export class Store {
  private records: PaymentRecord[] = [];

  constructor(private dir: string) {
    mkdirSync(join(dir, 'scores'), { recursive: true });
    const log = join(dir, 'payments.jsonl');
    if (existsSync(log)) {
      for (const line of readFileSync(log, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          this.records.push(JSON.parse(line));
        } catch {
          /* 壊れた行は無視 */
        }
      }
    }
  }

  // ---- 設定 ----
  getSettings(): Settings {
    const f = join(this.dir, 'settings.json');
    if (!existsSync(f)) return { freePlay: false, prices: {} };
    try {
      return this.cleanSettings(JSON.parse(readFileSync(f, 'utf8')));
    } catch {
      return { freePlay: false, prices: {} };
    }
  }

  private cleanSettings(s: Settings): Settings {
    const clean: Settings = { freePlay: !!s.freePlay, prices: {} };
    if (Array.isArray(s.hiddenGames)) clean.hiddenGames = [...new Set(s.hiddenGames.filter((g) => typeof g === 'string' && GAME_ID_RE.test(g)))];
    if (typeof s.notice === 'string' && s.notice.trim()) clean.notice = s.notice.trim().slice(0, 120);
    if (s.controls && typeof s.controls === 'object') clean.controls = { voice: s.controls.voice !== false, gesture: s.controls.gesture !== false };
    if (s.volume && typeof s.volume === 'object') {
      const v = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 1);
      clean.volume = { sfx: v(s.volume.sfx), bgm: v(s.volume.bgm) };
    }
    // 景品・ステッカー：名前の長さ・数・スコア・時刻を検証（packages/types/src/prizes.ts）。だめなら保存しない＝既定
    const prizes = cleanPrizeConfig(s.prizes);
    if (prizes) clean.prizes = prizes;
    const sticker = cleanSticker(s.sticker);
    if (sticker) clean.sticker = sticker;
    for (const [id, p] of Object.entries(s.prices ?? {})) {
      if (!GAME_ID_RE.test(id) || !p) continue;
      const o: Settings['prices'][string] = {};
      if (isSats(p.play)) o.play = p.play;
      if (isSats(p.continue)) o.continue = p.continue;
      if (p.items) {
        o.items = {};
        for (const [k, v] of Object.entries(p.items)) if (isSats(v)) o.items[k] = v;
      }
      clean.prices[id] = o;
    }
    return clean;
  }

  setSettings(s: Settings): Settings {
    const clean = this.cleanSettings(s);
    writeFileSync(join(this.dir, 'settings.json'), JSON.stringify(clean, null, 2));
    return clean;
  }

  // ---- 支払い記録 ----
  appendPayment(r: PaymentRecord) {
    this.records.push(r);
    appendFileSync(join(this.dir, 'payments.jsonl'), JSON.stringify(r) + '\n');
  }

  recentPayments(n: number): PaymentRecord[] {
    return this.records.slice(-n).reverse();
  }

  stats(): Stats {
    const today = todayKey();
    const s: Stats = { satsToday: 0, playsToday: 0, byGame: {} };
    for (const r of this.records) {
      if (r.status !== 'paid' || todayKey(r.at) !== today || r.gameId === '_admin') continue;
      const g = (s.byGame[r.gameId] ??= { sats: 0, plays: 0 });
      if (r.method === 'lightning') {
        s.satsToday += r.sats;
        g.sats += r.sats;
      }
      if (r.reason === 'play') {
        s.playsToday++;
        g.plays++;
      }
    }
    return s;
  }

  // ---- ランキング ----
  private scoreFile(gameId: string) {
    if (!GAME_ID_RE.test(gameId)) throw new Error('bad gameId');
    return join(this.dir, 'scores', `${gameId}.json`);
  }

  private allScores(gameId: string): ScoreEntry[] {
    const f = this.scoreFile(gameId);
    if (!existsSync(f)) return [];
    try {
      return JSON.parse(readFileSync(f, 'utf8'));
    } catch {
      return [];
    }
  }

  topScores(gameId: string, n: number): ScoreEntry[] {
    const today = todayKey();
    return this.allScores(gameId)
      .filter((e) => todayKey(e.at) === today)
      .sort((a, b) => b.score - a.score || a.at - b.at)
      .slice(0, n);
  }

  submitScore(gameId: string, e: ScoreEntry): { rank: number } {
    const rank = this.topScores(gameId, 100000).filter((x) => x.score > e.score).length + 1;
    const all = this.allScores(gameId);
    all.push(e);
    writeFileSync(this.scoreFile(gameId), JSON.stringify(all));
    return { rank };
  }

  // 今日の全件（管理画面で1件ずつ消すため）
  todayScores(gameId: string): ScoreEntry[] {
    return this.topScores(gameId, 100000);
  }

  // 1件だけ消す（不適切な名前など）。at・name・score が一致する最初の1件
  removeScore(gameId: string, e: Pick<ScoreEntry, 'at' | 'name' | 'score'>): boolean {
    const all = this.allScores(gameId);
    const i = all.findIndex((x) => x.at === e.at && x.name === e.name && x.score === e.score);
    if (i < 0) return false;
    all.splice(i, 1);
    writeFileSync(this.scoreFile(gameId), JSON.stringify(all));
    return true;
  }

  resetScores(gameId?: string) {
    const dir = join(this.dir, 'scores');
    for (const f of readdirSync(dir)) {
      if (!gameId || f === `${gameId}.json`) rmSync(join(dir, f));
    }
  }
}

function isSats(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000;
}
