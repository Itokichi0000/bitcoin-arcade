// アートチームの GLB（円盤・歩行メカ・母船・アイテム）を、models.ts の手続き生成と同じ形にして返す。
// ゲーム本体（game.ts）はどちらでも同じコードで動く（違うところは mixer / setOpen / setFlash だけ）。
import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { ArtExtras } from './contracts';

export const ACID_C = new THREE.Color('#C8FF2E');
export const CORE_WHITE = new THREE.Color('#F8FFD8');

/** 宇宙人の材質を複製して、被弾で白く光らせる uFlash を足す */
export function alienMat(src: THREE.Material, emissive: number): THREE.MeshStandardMaterial {
  const m = (src as THREE.MeshStandardMaterial).clone();
  m.emissiveIntensity = emissive;
  m.envMapIntensity = 0.6;
  const uFlash = { value: 0 };
  m.userData.uFlash = uFlash;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFlash = uFlash;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uFlash;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.96, 0.85) * uFlash;');
  };
  m.customProgramCacheKey = () => 'es-alien-flash';
  return m;
}

/** 被弾の光（GLB の材質でも手続き生成の材質でも） */
export function setFlash(m: THREE.Material, v: number) {
  const u = m.userData?.uFlash as { value: number } | undefined;
  if (u) u.value = v;
  else (m as THREE.MeshStandardMaterial).emissive?.setRGB(v, v, v * 0.9);
}

function glowSprite(tex: THREE.Texture, color: THREE.Color, size: number) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.scale.setScalar(size);
  return s;
}

function prepMeshes(o: THREE.Object3D, mat: THREE.Material | null, shadow: boolean) {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    if (!m.isMesh) return;
    if (mat) m.material = mat;
    m.castShadow = shadow;
    m.receiveShadow = true;
    m.frustumCulled = false;
  });
}

function firstMaterial(o: THREE.Object3D): THREE.Material | null {
  let mat: THREE.Material | null = null;
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    if (!mat && m.isMesh) mat = Array.isArray(m.material) ? m.material[0] : m.material;
  });
  return mat;
}

// ---- 円盤 ----
export function glbUfo(g: GLTF, glowTex: THREE.Texture, emissive: number) {
  const root = new THREE.Group();
  const spin = new THREE.Group();
  root.add(spin);
  const model = SkeletonUtils.clone(g.scene);
  const mat = alienMat(firstMaterial(model)!, emissive);
  prepMeshes(model, mat, true);
  spin.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const idle = THREE.AnimationClip.findByName(g.animations, 'idle') ?? g.animations[0];
  if (idle) {
    const a = mixer.clipAction(idle);
    a.play();
    a.time = Math.random() * idle.duration;
  }
  // 撃つ前に光る「瞳」（muzzle の位置）
  const muzzle = model.getObjectByName('muzzle') ?? model;
  const eyeMat = new THREE.SpriteMaterial({ map: glowTex, color: ACID_C.clone().multiplyScalar(2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const eye = new THREE.Sprite(eyeMat);
  eye.scale.setScalar(3.2);
  muzzle.add(eye);
  return { root, spin, eye, eyeMat, flashMats: [mat as THREE.Material], mixer };
}

// ---- 歩行メカ ----
export function glbWalker(g: GLTF, glowTex: THREE.Texture, emissive: number, scale: number) {
  const root = new THREE.Group();
  const model = SkeletonUtils.clone(g.scene);
  model.scale.setScalar(scale);
  const mat = alienMat(firstMaterial(model)!, emissive);
  prepMeshes(model, mat, true);
  root.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const clip = (n: string) => THREE.AnimationClip.findByName(g.animations, n);
  const act = (n: string) => {
    const c = clip(n);
    return c ? mixer.clipAction(c) : null;
  };
  const walk = act('walk');
  const fire = act('fire');
  const die = act('die');
  if (fire) {
    fire.setLoop(THREE.LoopOnce, 1);
    fire.clampWhenFinished = false;
  }
  if (die) {
    die.setLoop(THREE.LoopOnce, 1);
    die.clampWhenFinished = true;
  }
  const body = model.getObjectByName('body') ?? model;
  const muzzle = model.getObjectByName('muzzle') ?? body;
  // 弱点：正面から見える大きな砲口（背中の core はプレイヤーから見えないので使わない）
  const core = muzzle;
  // 核の光（撃つ前に強くなる）
  const coreMat = new THREE.SpriteMaterial({ map: glowTex, color: ACID_C.clone().multiplyScalar(2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const coreGlow = new THREE.Sprite(coreMat);
  coreGlow.scale.setScalar(5 / scale);
  core.add(coreGlow);
  return {
    root,
    body,
    core,
    coreMat,
    legs: [] as { hip: THREE.Object3D; knee: THREE.Object3D; side: number; front: number }[],
    muzzle,
    flashMats: [mat as THREE.Material],
    mixer,
    anims: { walk, fire, die },
  };
}

// ---- 母船 ----
export interface PodView {
  group: THREE.Object3D;
  petals: THREE.Object3D[];
  ball: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  halo: THREE.Sprite;
  name: string;
  setOpen(e: number): void;
}

export function glbMothership(g: GLTF, glowTex: THREE.Texture, extras: ArtExtras, weakNames: string[]) {
  const root = new THREE.Group();
  const model = g.scene;
  const dimEmi = 1.6;
  model.traverse((x) => {
    const m = x as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
    const mt = m.material as THREE.MeshStandardMaterial;
    if (mt.emissiveMap) mt.emissiveIntensity = dimEmi * 1.9;
    mt.fog = true;
  });
  root.add(model);
  const hull = (model.getObjectByName('hull') as THREE.Mesh) ?? model;
  const openAngle = extras.mothership?.openAngle ?? -1.15;
  const pods: PodView[] = [];
  weakNames.slice(0, 5).forEach((name) => {
    const wp = model.getObjectByName(name);
    if (!wp) return;
    const coreMesh = model.getObjectByName(`${name}_core`) as THREE.Mesh | undefined;
    const petals: THREE.Object3D[] = [];
    for (let k = 0; k < 8; k++) {
      const p = model.getObjectByName(`${name}_petal_${k}`);
      if (p) petals.push(p);
    }
    const base = petals.map((p) => p.rotation.x);
    // 芯：光る材質にとりかえる（開くと白く・閉じると暗い黄緑）
    const mat = new THREE.MeshBasicMaterial({ color: ACID_C.clone().multiplyScalar(0.4) });
    if (coreMesh) coreMesh.material = mat;
    const holder = coreMesh ?? wp;
    const halo = glowSprite(glowTex, CORE_WHITE.clone().multiplyScalar(1.6), 0.01);
    wp.add(halo);
    halo.position.y = -1.5;
    pods.push({
      group: holder,
      petals,
      ball: (coreMesh ?? new THREE.Mesh()) as THREE.Mesh,
      mat,
      halo,
      name,
      setOpen(e: number) {
        petals.forEach((p, i) => (p.rotation.x = base[i] + openAngle * e));
      },
    });
  });
  // さいごのコア：まんなかの弱点（wp_2）の下から大きな玉が出てくる
  const core = new THREE.Group();
  const mid = model.getObjectByName(weakNames[2] ?? 'wp_2');
  if (mid) core.position.copy(mid.position).add(new THREE.Vector3(0, -7, 4));
  else core.position.set(0, -12, -40);
  root.add(core);
  const coreMat = new THREE.MeshBasicMaterial({ color: ACID_C.clone().multiplyScalar(0.5) });
  const coreBall = new THREE.Mesh(new THREE.IcosahedronGeometry(5.5, 2), coreMat);
  core.add(coreBall);
  const coreHalo = glowSprite(glowTex, ACID_C.clone().multiplyScalar(1.5), 0.01);
  core.add(coreHalo);
  const under = new THREE.PointLight('#c8ff2e', 0, 220, 1.5);
  under.position.set(0, -20, 0);
  root.add(under);
  return { root, hull, pods, core, coreBall, coreMat, coreHalo, under };
}

// ---- アイテム ----
export function glbPickupModel(g: GLTF, emissive: number) {
  const model = g.scene.clone(true);
  model.traverse((x) => {
    const m = x as THREE.Mesh;
    if (!m.isMesh) return;
    const mt = (m.material as THREE.MeshStandardMaterial).clone();
    if (mt.emissiveMap || mt.emissive.getHex() !== 0) mt.emissiveIntensity = emissive;
    m.material = mt;
    m.castShadow = true;
  });
  const box = new THREE.Box3().setFromObject(model);
  const c = box.getCenter(new THREE.Vector3());
  model.position.sub(c);
  const icon = model.getObjectByName('icon');
  return { model, icon };
}
