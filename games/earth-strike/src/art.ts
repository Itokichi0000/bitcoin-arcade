// アートチームの GLB・テクスチャを読む（manifest の url が空のものは読まない＝手続き生成の形を使う）。
// mount() の中から動的 import される。読めなかったものは null（ゲームは手続き生成の形で続ける）。
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { ArtExtras, Manifest } from './contracts';
import type { WeaponId } from './rules';
import { bakeVat, type VatBake } from './vat';

export interface Art {
  /** 虫（スキンつき GLB を VAT に焼いたもの） */
  bugVat: VatBake | null;
  eliteVat: VatBake | null;
  /** 互換：古い形（使わない） */
  bugGeo: THREE.BufferGeometry | null;
  ufo: GLTF | null;
  walker: GLTF | null;
  mothership: GLTF | null;
  city: GLTF | null;
  pickups: Partial<Record<WeaponId, GLTF>>;
  tex: { [name: string]: THREE.Texture };
  extras: ArtExtras;
  dispose(): void;
}

async function load(loader: GLTFLoader, url: string | undefined): Promise<GLTF | null> {
  if (!url) return null;
  try {
    return await loader.loadAsync(url);
  } catch (e) {
    console.warn('[earth-strike] GLB が読めないので手続き生成の形を使います', url, e);
    return null;
  }
}

async function loadTex(loader: THREE.TextureLoader, url: string | undefined): Promise<THREE.Texture | null> {
  if (!url) return null;
  try {
    const t = await loader.loadAsync(url);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  } catch (e) {
    console.warn('[earth-strike] テクスチャが読めません', url, e);
    return null;
  }
}

function disposeScene(o: THREE.Object3D) {
  o.traverse((x) => {
    const mesh = x as THREE.Mesh;
    mesh.geometry?.dispose();
    const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const mt of mats) {
      for (const v of Object.values(mt)) if (v instanceof THREE.Texture) v.dispose();
      mt.dispose();
    }
  });
}

export async function loadArt(m: Manifest, extras: ArtExtras = {}): Promise<Art> {
  const loader = new GLTFLoader();
  const tl = new THREE.TextureLoader();
  const texNames = Object.keys(m.textures ?? {});
  const [bug, elite, ufo, walker, mothership, city, pShot, pRock, pLas, ...texs] = await Promise.all([
    load(loader, m.bug?.url),
    load(loader, m.bugElite?.url),
    load(loader, m.ufo?.url),
    load(loader, m.walker?.url),
    load(loader, m.mothership?.url),
    load(loader, m.city?.url),
    load(loader, m.pickups?.shotgun),
    load(loader, m.pickups?.rocket),
    load(loader, m.pickups?.laser),
    ...texNames.map((n) => loadTex(tl, m.textures[n])),
  ]);
  const tex: { [name: string]: THREE.Texture } = {};
  texNames.forEach((n, i) => {
    const t = texs[i] as THREE.Texture | null;
    if (t) tex[n] = t;
  });
  let bugVat: VatBake | null = null;
  let eliteVat: VatBake | null = null;
  try {
    if (bug) bugVat = bakeVat(bug as GLTF, ['run', 'attack', 'die']);
    if (elite) eliteVat = bakeVat(elite as GLTF, ['run', 'attack', 'die']);
  } catch (e) {
    console.warn('[earth-strike] 虫の GLB を群れ用にできませんでした', e);
    bugVat = eliteVat = null;
  }
  const all = [bug, elite, ufo, walker, mothership, city, pShot, pRock, pLas] as (GLTF | null)[];
  const pickups: Partial<Record<WeaponId, GLTF>> = {};
  if (pShot) pickups.shotgun = pShot as GLTF;
  if (pRock) pickups.rocket = pRock as GLTF;
  if (pLas) pickups.laser = pLas as GLTF;
  return {
    bugVat,
    eliteVat,
    bugGeo: null,
    ufo: ufo as GLTF | null,
    walker: walker as GLTF | null,
    mothership: mothership as GLTF | null,
    city: city as GLTF | null,
    pickups,
    tex,
    extras,
    dispose() {
      for (const g of all) if (g) disposeScene(g.scene);
      for (const t of Object.values(tex)) t.dispose();
      for (const v of [bugVat, eliteVat]) {
        v?.tex.dispose();
        v?.geo.dispose();
        v?.material.dispose();
      }
    },
  };
}
