// 景品の判定をサーバー（server/src/prizes.ts）と
// ブラウザ内 mock（apps/shell/src/prizes.ts）の両方がこの関数で判定するので、どちらでも同じ結果になる。
// 実際の sats を送る処理はない（ステッカー交換は記録だけ）。
import type { PrizeConfig, PrizeLog, PrizeStatus, PrizeTier, PrizeWin, StickerConfig, TierStatus } from './api';

const HOUR = 60 * 60 * 1000;
const PRIZE_ID_RE = /^[a-z0-9_-]{1,32}$/;
const GAME_RE = /^[a-z0-9_-]{1,64}$/;
const TIME_RE = /^([01]\d|2[0-4]):([0-5]\d)$/;
export const PRIZE_LIMITS = { tiers: 8, name: 24, icon: 8, total: 10000, score: 1e12, holdMax: 120, stickerText: 60 };

export const DEFAULT_PRIZES: PrizeConfig = {
  tiers: [],
  start: '00:00',
  end: '24:00',
  mode: 'off',
  holdMin: 10,
};

export const DEFAULT_STICKER: StickerConfig = { on: false, text: 'ステッカーを もらってね', sats: 0, per: 1 };

const int = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? [...v.trim()].slice(0, max).join('') : undefined);
const minutes = (t: string) => {
  const m = TIME_RE.exec(t)!;
  return Number(m[1]) * 60 + Number(m[2]);
};

// 管理画面から来た景品の設定を検証する。だめな値は捨てる（tiers が無い・空でないのに全部だめ → undefined＝既定のまま）
export function cleanPrizeConfig(x: unknown): PrizeConfig | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const c = x as Partial<PrizeConfig>;
  if (!Array.isArray(c.tiers)) return undefined;
  const tiers: PrizeTier[] = [];
  const ids = new Set<string>();
  for (const t of c.tiers.slice(0, PRIZE_LIMITS.tiers)) {
    if (!t || typeof t !== 'object') continue;
    const id = typeof t.id === 'string' && PRIZE_ID_RE.test(t.id) ? t.id : undefined;
    const name = str(t.name, PRIZE_LIMITS.name);
    const total = int(t.total, 0, PRIZE_LIMITS.total);
    if (!id || ids.has(id) || !name || total === undefined) continue;
    ids.add(id);
    const minScores: Record<string, number> = {};
    if (t.minScores && typeof t.minScores === 'object')
      for (const [g, v] of Object.entries(t.minScores)) {
        const n = int(v, 0, PRIZE_LIMITS.score);
        if (GAME_RE.test(g) && n !== undefined) minScores[g] = n;
      }
    const tier: PrizeTier = { id, name, icon: str(t.icon, PRIZE_LIMITS.icon) ?? '🎁', total, minScores };
    const ph = int(t.perHour, 0, PRIZE_LIMITS.total);
    if (ph !== undefined) tier.perHour = ph;
    tiers.push(tier);
  }
  let start = typeof c.start === 'string' && TIME_RE.test(c.start) ? c.start : DEFAULT_PRIZES.start;
  let end = typeof c.end === 'string' && TIME_RE.test(c.end) ? c.end : DEFAULT_PRIZES.end;
  if (minutes(start) > 24 * 60 || minutes(end) > 24 * 60 || minutes(start) >= minutes(end)) [start, end] = [DEFAULT_PRIZES.start, DEFAULT_PRIZES.end];
  const mode = c.mode === 'on' || c.mode === 'off' ? c.mode : 'auto';
  const holdMin = int(c.holdMin, 0, PRIZE_LIMITS.holdMax) ?? DEFAULT_PRIZES.holdMin;
  return { tiers, start, end, mode, holdMin };
}

export function cleanSticker(x: unknown): StickerConfig | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const s = x as Partial<StickerConfig>;
  return {
    on: s.on !== false,
    text: str(s.text, PRIZE_LIMITS.stickerText) ?? DEFAULT_STICKER.text,
    sats: int(s.sats, 0, 1_000_000) ?? DEFAULT_STICKER.sats,
    per: int(s.per, 1, 100) ?? DEFAULT_STICKER.per,
  };
}

// 設定の読み取り（保存されていなければ既定）。mock の設定は検証されないので、ここでも検証を通す
export function prizeConfigOf(s: { prizes?: unknown }): PrizeConfig {
  return (s.prizes !== undefined && cleanPrizeConfig(s.prizes)) || DEFAULT_PRIZES;
}
export function stickerOf(s: { sticker?: unknown }): StickerConfig {
  return (s.sticker !== undefined && cleanSticker(s.sticker)) || DEFAULT_STICKER;
}

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

const at = (now: number, hhmm: string) => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime() + minutes(hhmm) * 60 * 1000;
};

// いまの「1時間の枠」。時間帯の中なら 開始時刻から1時間ずつ。時間帯の外で「いま配る」にしたときは時計の1時間を枠にして、
// 1日の枠の数で均等に割る（残りを一気に出さないため）
export interface Slot {
  open: number;
  close: number;
  start: number;
  end: number;
  left: number; // いまの枠を含めて残りの枠の数
  inWindow: boolean;
  active: boolean;
  reason: PrizeStatus['reason'];
}
export function slotOf(cfg: PrizeConfig, now: number): Slot {
  const open = at(now, cfg.start);
  const close = at(now, cfg.end);
  const n = Math.max(1, Math.ceil((close - open) / HOUR));
  const inWindow = now >= open && now < close;
  if (inWindow) {
    const k = Math.floor((now - open) / HOUR);
    const start = open + k * HOUR;
    return { open, close, start, end: Math.min(close, start + HOUR), left: n - k, inWindow, active: cfg.mode !== 'off', reason: cfg.mode === 'off' ? 'off' : 'open' };
  }
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  const start = d.getTime();
  const reason: PrizeStatus['reason'] = cfg.mode === 'off' ? 'off' : cfg.mode === 'on' ? 'forced' : now < open ? 'before' : 'after';
  return { open, close, start, end: start + HOUR, left: n, inWindow, active: cfg.mode === 'on', reason };
}

const counts = (w: PrizeWin) => w.status === 'pending' || w.status === 'given';

// 景品ごとの数（渡した・保留・残り・この1時間の残り・次の1時間の予定）
export function tierStatus(cfg: PrizeConfig, wins: PrizeWin[], now: number, slot = slotOf(cfg, now)): TierStatus[] {
  const today = dayKey(now);
  const todays = wins.filter((w) => dayKey(w.at) === today && counts(w));
  return cfg.tiers.map((t) => {
    const mine = todays.filter((w) => w.tierId === t.id);
    const given = mine.filter((w) => w.status === 'given').length;
    const pending = mine.length - given;
    const left = Math.max(0, t.total - mine.length);
    const before = mine.filter((w) => w.at < slot.start).length;
    const inSlot = mine.filter((w) => w.at >= slot.start && w.at < slot.end).length;
    const stockAtStart = Math.max(0, t.total - before);
    const hourQuota = t.perHour ?? Math.ceil(stockAtStart / Math.max(1, slot.left));
    const hourLeft = slot.active ? Math.max(0, Math.min(hourQuota - inSlot, left)) : 0;
    // 次の1時間：いまの1時間の残りを出しきったとして
    let nextHour: number | undefined;
    if (slot.inWindow && slot.left > 1) {
      const after = Math.max(0, left - hourLeft);
      nextHour = Math.min(after, t.perHour ?? Math.ceil(after / (slot.left - 1)));
    } else if (!slot.inWindow && now < slot.open) nextHour = Math.min(left, t.perHour ?? Math.ceil(left / Math.max(1, slot.left)));
    // 売り切れのとき「つぎは ○じ」
    let nextAt: number | undefined;
    if (left > 0 && hourLeft === 0 && cfg.mode !== 'off') {
      if (slot.inWindow && slot.left > 1) nextAt = slot.end;
      else if (!slot.inWindow && now < slot.open && cfg.mode === 'auto') nextAt = slot.open;
      else if (cfg.mode === 'on' && !slot.inWindow) nextAt = slot.end;
    }
    return { id: t.id, name: t.name, icon: t.icon, total: t.total, minScores: t.minScores, given, pending, left, hourQuota, hourLeft, nextHour, nextAt };
  });
}

export function prizeStatus(cfg: PrizeConfig, sticker: StickerConfig, wins: PrizeWin[], now: number): PrizeStatus {
  const slot = slotOf(cfg, now);
  const tiers = tierStatus(cfg, wins, now, slot);
  return {
    at: now,
    active: slot.active,
    reason: slot.reason,
    start: cfg.start,
    end: cfg.end,
    mode: cfg.mode,
    slotStart: slot.start,
    slotEnd: slot.end,
    tiers,
    pending: tiers.reduce((s, t) => s + t.pending, 0),
    sticker,
  };
}

// 来なかった当たりを在庫に戻す（holdMin 分たった保留を expired に）。変わったら true
export function expireStale(cfg: PrizeConfig, log: PrizeLog, now: number): boolean {
  if (!cfg.holdMin) return false;
  let changed = false;
  for (const w of log.wins)
    if (w.status === 'pending' && now - w.at >= cfg.holdMin * 60 * 1000) {
      w.status = 'expired';
      w.doneAt = now;
      changed = true;
    }
  return changed;
}

export interface ClaimDecision {
  tier?: PrizeTier;
  near?: { tierId: string; name: string; icon: string; need: number }; // 届かなかった人：いちばん近い景品まで あと何点
}

// 当たりの決め方：最低スコアを満たす景品のうち、上の段から順に「この1時間の残り」があるものを1つ。
// 当たらなければ、この1時間に残りがある景品の中で いちばん近いもの（あと何点）を返す
export function decide(cfg: PrizeConfig, wins: PrizeWin[], gameId: string, score: number, now: number): ClaimDecision {
  const slot = slotOf(cfg, now);
  if (!slot.active) return {};
  const st = tierStatus(cfg, wins, now, slot);
  for (let i = 0; i < cfg.tiers.length; i++) {
    const min = cfg.tiers[i].minScores[gameId];
    if (min !== undefined && score >= min && st[i].hourLeft > 0) return { tier: cfg.tiers[i] };
  }
  let near: ClaimDecision['near'];
  cfg.tiers.forEach((t, i) => {
    const min = t.minScores[gameId];
    if (min === undefined || score >= min || st[i].hourLeft <= 0) return;
    if (!near || min - score < near.need) near = { tierId: t.id, name: t.name, icon: t.icon, need: min - score };
  });
  return near ? { near } : {};
}

// 判定して記録まで（呼び出し側は同期で呼ぶこと＝同時に2件来ても数がずれない）
export function claimInto(cfg: PrizeConfig, log: PrizeLog, gameId: string, score: number, now: number): { win?: PrizeWin; near?: ClaimDecision['near'] } {
  expireStale(cfg, log, now);
  const d = decide(cfg, log.wins, gameId, score, now);
  if (!d.tier) return { near: d.near };
  const today = dayKey(now);
  const no = log.wins.filter((w) => dayKey(w.at) === today).length + 1;
  const win: PrizeWin = {
    id: `w_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    no,
    code: `#${String(no).padStart(3, '0')}`,
    at: now,
    gameId,
    score,
    tierId: d.tier.id,
    name: d.tier.name,
    icon: d.tier.icon,
    status: 'pending',
  };
  log.wins.push(win);
  return { win };
}

// 渡した／取り消し（在庫に戻す）
export function actOn(log: PrizeLog, id: string, action: 'give' | 'cancel', now: number): PrizeWin | undefined {
  const w = log.wins.find((x) => x.id === id);
  if (!w) return undefined;
  if (action === 'give' && (w.status === 'pending' || w.status === 'expired')) w.status = 'given';
  else if (action === 'cancel' && w.status !== 'canceled') w.status = 'canceled';
  else return w;
  w.doneAt = now;
  return w;
}

// 来場者向けの時刻の言い方「3じ」「3じはん」
export function hourLabel(t: number): string {
  const d = new Date(t);
  const h = d.getHours();
  const m = d.getMinutes();
  return `${h}じ${m === 0 ? '' : m === 30 ? 'はん' : `${m}ふん`}`;
}

export function isValidScore(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= PRIZE_LIMITS.score;
}
export { GAME_RE as PRIZE_GAME_RE };
