// アート（src/assets/manifest.ts）とサウンド（src/sound/index.ts）を「あれば使う・なければ仮のもの」で読む。
// import.meta.glob はファイルが無いと空のオブジェクトになるので、ビルドもテストも通る。
import type { ArtExtras, CreateSound, Manifest, SoundApi } from './contracts';

const manifests = import.meta.glob('./assets/manifest.ts');
const sounds = import.meta.glob('./sound/index.ts');

function isStr(v: unknown): v is string {
  return typeof v === 'string';
}

// 形が少し違っても落ちないように、仮の manifest と混ぜる
function merge(base: Manifest, m: Partial<Manifest> | undefined): Manifest {
  if (!m || typeof m !== 'object') return base;
  const out: Manifest = JSON.parse(JSON.stringify(base));
  for (const k of ['bug', 'bugElite', 'ufo', 'walker', 'mothership', 'city'] as const) {
    const v = m[k] as unknown as Record<string, unknown> | undefined;
    if (v && typeof v === 'object') Object.assign((out as unknown as Record<string, Record<string, unknown>>)[k] ?? ((out as unknown as Record<string, unknown>)[k] = {}), v);
  }
  if (m.pickups && typeof m.pickups === 'object') {
    for (const k of ['shotgun', 'rocket', 'laser'] as const) if (isStr(m.pickups[k])) out.pickups[k] = m.pickups[k];
  }
  if (m.textures && typeof m.textures === 'object') out.textures = { ...m.textures };
  return out;
}

export async function loadManifest(): Promise<{ manifest: Manifest; extras: ArtExtras; fromArt: boolean }> {
  const { PLACEHOLDER } = await import('./placeholder');
  const load = manifests['./assets/manifest.ts'];
  if (!load) return { manifest: PLACEHOLDER, extras: {}, fromArt: false };
  try {
    const mod = (await load()) as { ASSETS?: Partial<Manifest>; default?: Partial<Manifest>; CITY?: unknown; LOOK?: unknown; MOTHERSHIP?: unknown; FLIPBOOK?: unknown };
    const a = mod.ASSETS ?? mod.default;
    const obj = (v: unknown) => (v && typeof v === 'object' ? v : undefined);
    const extras: ArtExtras = {
      city: obj(mod.CITY) as ArtExtras['city'],
      look: obj(mod.LOOK) as ArtExtras['look'],
      mothership: obj(mod.MOTHERSHIP) as ArtExtras['mothership'],
      flipbook: obj(mod.FLIPBOOK) as ArtExtras['flipbook'],
    };
    return { manifest: merge(PLACEHOLDER, a), extras, fromArt: !!a };
  } catch (e) {
    console.warn('[earth-strike] manifest が読めないので仮の形で動かします', e);
    return { manifest: PLACEHOLDER, extras: {}, fromArt: false };
  }
}

export async function loadSound(): Promise<CreateSound> {
  const load = sounds['./sound/index.ts'];
  if (load) {
    try {
      const mod = (await load()) as { createSound?: CreateSound };
      if (typeof mod.createSound === 'function') return mod.createSound;
    } catch (e) {
      console.warn('[earth-strike] 音が読めないので無音で動かします', e);
    }
  }
  return (await import('./soundStub')).createSound;
}

// 音のモジュールが例外を出してもゲームは止めない
export function safeSound(s: SoundApi): SoundApi {
  const wrap =
    <A extends unknown[]>(f: (...a: A) => void) =>
    (...a: A) => {
      try {
        f.apply(s, a);
      } catch (e) {
        if (import.meta.env.DEV) console.warn('[earth-strike] sound', e);
      }
    };
  return {
    play: wrap(s.play),
    music: wrap(s.music),
    setIntensity: wrap(s.setIntensity),
    pause: wrap(s.pause),
    resume: wrap(s.resume),
    dispose: wrap(s.dispose),
  };
}
