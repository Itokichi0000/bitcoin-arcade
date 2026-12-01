// ブース版の小さな状態置き場。元の store.ts（zustand・サーバー決済・ランキング・保存）を置き換える。
// Phaser 側（PlayScene）が使う項目だけを持ち、ラッパー（src/index.ts）が phase を見て
// コンティニューと終了を判断する。
import type { RunStats } from '../config/achievements';
import { DEFAULT_EQUIPPED, type Equipped } from '../lib/storage';

export type { RunStats };
export type Phase = 'loading' | 'menu' | 'ready' | 'playing' | 'paused' | 'dying' | 'gameover';

export interface Viewport {
  left: number;
  top: number;
  width: number;
  height: number;
  gameWidth: number;
  gameHeight: number;
  scale: number;
}

interface LightningState {
  mode: boolean;
  used: boolean;
  active: boolean;
}

export interface BoothState {
  phase: Phase;
  score: number;
  runSats: number;
  zoneIndex: number;
  isNewBest: boolean;
  locale: 'ja';
  quickRetry: boolean;
  continueUsed: boolean;
  equipped: Equipped;
  owned: string[];
  activeItem: string | null;
  lightning: LightningState;
  viewport: Viewport | null;
  setPhase(p: Phase): void;
  setScore(n: number): void;
  setRunSats(n: number): void;
  setZone(i: number, announce: boolean): void;
  markReached(i: number): void;
  beginRun(startZone: number): void;
  finishRun(score: number, runSats: number, stats: RunStats, unreported: number): void;
  continueRun(): void;
  setActiveItem(kind: string | null): void;
  setLightning(l: Partial<LightningState>): void;
  setViewport(v: Viewport): void;
}

type Listener = (s: BoothState, prev: BoothState) => void;
const listeners = new Set<Listener>();
let state: BoothState;

function set(patch: Partial<BoothState>) {
  const prev = state;
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state, prev));
}

function initial(): BoothState {
  return {
    phase: 'loading',
    score: 0,
    runSats: 0,
    zoneIndex: 0,
    isNewBest: false,
    locale: 'ja',
    quickRetry: false,
    continueUsed: false,
    equipped: { ...DEFAULT_EQUIPPED },
    owned: [],
    activeItem: null,
    lightning: { mode: false, used: false, active: false },
    viewport: null,
    setPhase: (phase) => set({ phase }),
    setScore: (score) => set({ score }),
    setRunSats: (runSats) => set({ runSats }),
    setZone: (zoneIndex) => set({ zoneIndex }),
    markReached: () => {},
    beginRun: (zoneIndex) => set({ zoneIndex, score: 0, runSats: 0, continueUsed: false, isNewBest: false }),
    finishRun: (score, runSats) => set({ score, runSats, phase: 'gameover', activeItem: null }),
    continueRun: () => set({ phase: 'playing', continueUsed: true }),
    setActiveItem: (activeItem) => set({ activeItem }),
    setLightning: (l) => set({ lightning: { ...state.lightning, ...l } }),
    setViewport: (viewport) => set({ viewport }),
  };
}
state = initial();

export const useGameStore = {
  getState: () => state,
  subscribe(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  reset() {
    listeners.clear();
    state = initial();
  },
};
