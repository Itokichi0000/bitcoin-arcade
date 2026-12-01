// Blender で作った 3D モデル（art/build.py → assets/defense.glb）を読み込む。
// three と GLTFLoader はこのファイルごと mount() の中で動的 import される。
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import glbUrl from './assets/defense.glb?url';

export interface Art {
  /** ufo / monster / boss / gun / billboard / coin_* / p_* のルート */
  roots: Record<string, THREE.Object3D>;
  dispose(): void;
}

export async function loadArt(): Promise<Art> {
  const gltf = await new GLTFLoader().loadAsync(glbUrl);
  const roots: Record<string, THREE.Object3D> = {};
  for (const o of [...gltf.scene.children]) roots[o.name] = o;
  return {
    roots,
    dispose() {
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
    },
  };
}

/** 名前でノードを探す（Blender の "armL.001" は Three では "armL001" になる） */
export function findPart(root: THREE.Object3D, name: string): THREE.Object3D | undefined {
  const re = new RegExp(`^${name}\\d*$`);
  let hit: THREE.Object3D | undefined;
  root.traverse((o) => {
    if (!hit && re.test(o.name)) hit = o;
  });
  return hit;
}

/** ルート以下のメッシュを1つのジオメトリにまとめる（InstancedMesh 用。小物は1マテリアル） */
export function mergedGeometry(root: THREE.Object3D): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert();
  let geo: THREE.BufferGeometry | null = null;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!geo && m.isMesh) {
      geo = m.geometry.clone();
      geo.applyMatrix4(inv.clone().multiply(m.matrixWorld));
    }
  });
  return geo ?? new THREE.BoxGeometry(1, 1, 1);
}
