// 3チーム（本体・アート・サウンド）の受け渡しの約束（NEWGAME3_BRIEF「受け渡しの約束」そのまま）。
// 本体はこの型だけを見て、アート（src/assets/manifest.ts）とサウンド（src/sound/index.ts）を使う。
// どちらも「まだ無い」「形が少し違う」ことがあるので、読む側（loaders.ts）は必ず守りに入る。

export interface AnimSet {
  [name: string]: string;
}

export interface ModelEntry {
  url: string; // GLB（Vite の ?url）。空文字＝まだ無い → 本体が手続き生成の形を使う
  scale: number;
  anims?: AnimSet;
}

export interface Manifest {
  bug: ModelEntry & { anims?: { run: string; attack: string; die: string } };
  bugElite?: ModelEntry & { anims?: { run: string; attack: string; die: string } };
  ufo: ModelEntry & { anims?: { idle: string } };
  walker: ModelEntry & { anims?: { walk: string; fire: string; die: string } };
  mothership: ModelEntry & { weakPoints: string[] };
  city: ModelEntry & { destructible: string[] };
  pickups: { shotgun: string; rocket: string; laser: string };
  textures: { [name: string]: string };
}

export type SoundName =
  | 'mg'
  | 'shotgun'
  | 'rocket'
  | 'laser'
  | 'explosionS'
  | 'explosionL'
  | 'bugDie'
  | 'bugScreech'
  | 'acidSpit'
  | 'shieldHit'
  | 'shieldLow'
  | 'pickup'
  | 'bomb'
  | 'combo'
  | 'multikill'
  | 'ufoHum'
  | 'walkerStep'
  | 'bossAlarm'
  | 'weakOpen'
  | 'bossDie'
  | 'buildingCollapse'
  | 'radio'
  | 'countdown'
  | 'go'
  | 'clear'
  | 'gameover';

export type MusicState = 'title' | 'stage1' | 'stage2' | 'boss' | 'clear' | 'gameover' | 'off';

export interface SoundApi {
  play(name: SoundName, opts?: { pan?: number; gain?: number; pitch?: number }): void;
  music(state: MusicState): void;
  setIntensity(x: number): void;
  pause(): void;
  resume(): void;
  dispose(): void;
}

export type CreateSound = (ctx: AudioContext, out: AudioNode) => SoundApi;

// アートの manifest のおまけ（CITY・LOOK・MOTHERSHIP・FLIPBOOK）。無くても動く。
export interface CityData {
  rail: number[][];
  stops: { [k: string]: { pos: number[]; look: number[] } };
  anchors: { mothership: number[]; walker: number[]; plazaCenter: number[] };
  road: { halfWidth: number; sidewalk: number; avenueEnd: number; plazaRadius: number };
  lights: number[][];
  destructible: { name: string; center: number[]; height: number; brokenHeight: number; chunks: number }[];
}
export interface LookData {
  exposure: number;
  sun: { color: string; intensity: number; dir: number[] };
  hemi: { sky: string; ground: string; intensity: number };
  fill: { color: string; intensity: number; dir: number[] };
  fog: { color: string; near: number; far: number };
  bloom: { strength: number; radius: number; threshold: number };
  emissive: { alien: number; city: number; pickup: number };
  shadow: { bias: number; normalBias: number };
}
export interface ArtExtras {
  city?: CityData;
  look?: LookData;
  mothership?: { weakPointRadius: number; openAngle: number; petals: number; openOrder: number[] };
  flipbook?: { [name: string]: { cols: number; rows: number; frames: number; fps: number } };
}
