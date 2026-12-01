// games/*/src/index.ts を一覧化して読み込む。meta が無いゲーム（作りかけ）はメニューに出さない。
import type { GameModule, PayReason, Pricing, Settings } from '@bg/types';

const modules = import.meta.glob<{ default?: GameModule }>(['../../../games/*/src/index.ts', '!../../../games/_template/**']);

export interface LoadedGame {
  folder: string;
  module: GameModule;
  basePricing: Pricing; // 上書き前の値
}

function folderOf(path: string): string {
  return path.split('/').at(-3)!;
}

function visible(folder: string): boolean {
  if (folder === '_template') return false;
  if (folder === '_sample') return import.meta.env.DEV || import.meta.env.VITE_SHOW_SAMPLE === '1';
  return true;
}

export async function loadGames(): Promise<LoadedGame[]> {
  const out: LoadedGame[] = [];
  for (const [path, load] of Object.entries(modules)) {
    const folder = folderOf(path);
    if (!visible(folder)) continue;
    try {
      const mod = (await load()).default;
      if (!mod?.meta) continue; // meta を外したゲームはメニューから消える
      if (mod.meta.id !== folder) {
        console.warn(`[shell] meta.id "${mod.meta.id}" がフォルダ名 "${folder}" と違うので読み込みません`);
        continue;
      }
      out.push({ folder, module: mod, basePricing: structuredClone(mod.meta.pricing) });
    } catch (e) {
      console.error(`[shell] ${folder} の読み込みに失敗`, e);
    }
  }
  // _sample は最後に
  return out.sort((a, b) => Number(a.folder.startsWith('_')) - Number(b.folder.startsWith('_')));
}

// 管理画面の上書きを meta.pricing に書き戻す（ゲームは meta.pricing を読んで金額を表示する）
export function applyPrices(games: LoadedGame[], settings: Settings): void {
  for (const g of games) {
    const o = settings.prices[g.folder] ?? {};
    const p = g.module.meta.pricing;
    const base = g.basePricing;
    p.play = o.play ?? base.play;
    if (base.continue !== undefined || o.continue !== undefined) p.continue = o.continue ?? base.continue;
    if (base.items) {
      p.items = base.items.map((it) => ({ ...it, sats: o.items?.[it.id] ?? it.sats }));
    }
  }
}

// 支払いの金額を決める。管理画面の上書きがあればそれを優先（ゲームが金額を直書きしていても正しくなる）
export function effectivePrice(g: LoadedGame, reason: PayReason, itemId: string | undefined, requested: number): number {
  const p = g.module.meta.pricing;
  if (reason === 'play') return p.play;
  if (reason === 'continue') return p.continue ?? requested;
  const item = p.items?.find((i) => i.id === itemId);
  return item ? item.sats : requested;
}

export function reasonLabel(g: LoadedGame, reason: PayReason, itemId?: string): string {
  if (reason === 'play') return '1プレイ';
  if (reason === 'continue') return 'コンティニュー';
  return g.module.meta.pricing.items?.find((i) => i.id === itemId)?.label ?? 'アイテム';
}
