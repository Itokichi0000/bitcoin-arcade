// Blender で作った 3D モデルを読み込む（このファイルごと mount() の中で動的 import される）
// - stack.glb：ブロック・台座・地面・背景の小物（art/build.py）
// - bitty.glb：共通キャラ bitty くん（packages/ui/assets/bitty3d/。パーツ別ノード body / hand_l / hand_r / foot_l / foot_r …）
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import stackUrl from './assets/stack.glb?url';
import bittyUrl from '../../../packages/ui/assets/bitty3d/bitty.glb?url';

export interface Art {
  roots: Record<string, THREE.Object3D>;
  bitty: THREE.Object3D;
  dispose(): void;
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => {
      for (const v of Object.values(x)) if (v instanceof THREE.Texture) v.dispose();
      x.dispose();
    });
  });
}

export async function loadArt(): Promise<Art> {
  const loader = new GLTFLoader();
  const [stack, bitty] = await Promise.all([loader.loadAsync(stackUrl), loader.loadAsync(bittyUrl)]);
  const roots: Record<string, THREE.Object3D> = {};
  for (const o of [...stack.scene.children]) roots[o.name] = o;
  const b = bitty.scene.getObjectByName('bitty') ?? bitty.scene;
  return {
    roots,
    bitty: b,
    dispose() {
      disposeTree(stack.scene);
      disposeTree(bitty.scene);
    },
  };
}

/** ルートの下の最初のメッシュ */
export function firstMesh(root: THREE.Object3D): THREE.Mesh {
  let hit: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!hit && (o as THREE.Mesh).isMesh) hit = o as THREE.Mesh;
  });
  if (!hit) throw new Error('mesh not found');
  return hit;
}
