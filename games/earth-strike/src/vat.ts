// スキンつきの GLB（虫）を、InstancedMesh で何百体でも 1 回で描けるようにする。
//
// やり方（VAT ＝ ボーン行列のテクスチャ）：
//   読み込み時に、アニメ（run / attack / die）を 30fps で 1 コマずつ進め、各ボーンの「骨→形」の行列を
//   浮動小数テクスチャに焼く（横＝ボーン×4 列、縦＝コマ）。描くときは頂点シェーダーで、
//   個体ごとの属性 aAnim（走りの位相・攻撃の重み・被弾の光・やられの進み）からコマを選び、
//   となりのコマと補間してスキニングする。CPU 側は個体ごとに行列 1 つと vec4 1 つを書くだけ。
//   影（customDepthMaterial）にも同じ変形を入れるので、影もアニメどおりに動く。
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';

export interface VatClip {
  start: number; // テクスチャの何行目から
  frames: number;
  dur: number;
}

export interface VatBake {
  geo: THREE.BufferGeometry;
  tex: THREE.DataTexture;
  bones: number;
  rows: number;
  clips: Record<string, VatClip>;
  material: THREE.MeshStandardMaterial;
  /** 形の高さ（m、スケール 1） */
  height: number;
}

export function bakeVat(gltf: GLTF, clipNames: string[], fps = 30): VatBake | null {
  let sm: THREE.SkinnedMesh | null = null;
  gltf.scene.traverse((o) => {
    if (!sm && (o as THREE.SkinnedMesh).isSkinnedMesh) sm = o as THREE.SkinnedMesh;
  });
  if (!sm) return null;
  const mesh = sm as THREE.SkinnedMesh;
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const skel = mesh.skeleton;
  const nb = skel.bones.length;

  const clips: Record<string, VatClip> = {};
  let rows = 0;
  const found: { name: string; clip: THREE.AnimationClip; frames: number }[] = [];
  for (const name of clipNames) {
    const clip = THREE.AnimationClip.findByName(gltf.animations, name);
    if (!clip) continue;
    const frames = Math.max(2, Math.ceil(clip.duration * fps) + 1);
    clips[name] = { start: rows, frames, dur: clip.duration };
    found.push({ name, clip, frames });
    rows += frames;
  }
  if (!found.length) return null;

  const width = nb * 4;
  const data = new Float32Array(width * rows * 4);
  const mixer = new THREE.AnimationMixer(root);
  const B = new THREE.Matrix4();
  const tmp = new THREE.Matrix4();
  const meshW = new THREE.Matrix4();
  for (const f of found) {
    mixer.stopAllAction();
    const act = mixer.clipAction(f.clip);
    act.reset();
    act.setLoop(THREE.LoopOnce, 1);
    act.clampWhenFinished = true;
    act.play();
    for (let k = 0; k < f.frames; k++) {
      const t = (k / (f.frames - 1)) * f.clip.duration;
      mixer.setTime(Math.min(t, f.clip.duration - 1e-4));
      root.updateMatrixWorld(true);
      skel.update();
      meshW.copy(mesh.matrixWorld);
      const row = clips[f.name].start + k;
      for (let b = 0; b < nb; b++) {
        // 形のローカル → 形のワールド（root 基準）：meshW · bindInv · bone · bind
        tmp.fromArray(skel.boneMatrices!, b * 16);
        B.copy(meshW).multiply(mesh.bindMatrixInverse).multiply(tmp).multiply(mesh.bindMatrix);
        const e = B.elements; // 列優先：列ごとに 1 テクセル
        const o = (row * width + b * 4) * 4;
        for (let c = 0; c < 16; c++) data[o + c] = e[c];
      }
    }
    act.stop();
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(root);

  const tex = new THREE.DataTexture(data, width, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  const geo = mesh.geometry.clone();
  geo.computeBoundingBox();
  const height = geo.boundingBox ? geo.boundingBox.max.y - geo.boundingBox.min.y : 1.6;
  const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
  const material = src.clone();
  return { geo, tex, bones: nb, rows, clips, material, height };
}

// 頂点シェーダーに入れる共通部分。aAnim = (走りの位相 0..1, 攻撃の重み 0..1, 被弾の光, やられ -1 / 0..1)
const VAT_HEAD = /* glsl */ `
uniform sampler2D uVat;
uniform vec2 uVatSize;
uniform vec3 uRun;   // start, frames, -
uniform vec3 uAtk;
uniform vec3 uDie;
attribute vec4 aAnim;
attribute vec4 skinIndex;
attribute vec4 skinWeight;
mat4 vatBone(float bone, float row) {
  float v = (row + 0.5) / uVatSize.y;
  float x = bone * 4.0;
  return mat4(
    texture2D(uVat, vec2((x + 0.5) / uVatSize.x, v)),
    texture2D(uVat, vec2((x + 1.5) / uVatSize.x, v)),
    texture2D(uVat, vec2((x + 2.5) / uVatSize.x, v)),
    texture2D(uVat, vec2((x + 3.5) / uVatSize.x, v)));
}
mat4 vatSkin(float row) {
  mat4 m = vatBone(skinIndex.x, row) * skinWeight.x;
  if (skinWeight.y > 0.0) m += vatBone(skinIndex.y, row) * skinWeight.y;
  if (skinWeight.z > 0.0) m += vatBone(skinIndex.z, row) * skinWeight.z;
  if (skinWeight.w > 0.0) m += vatBone(skinIndex.w, row) * skinWeight.w;
  return m;
}
mat4 vatClip(vec3 c, float t) {
  float f = clamp(t, 0.0, 1.0) * (c.y - 1.0);
  float f0 = floor(f);
  float f1 = min(f0 + 1.0, c.y - 1.0);
  float a = f - f0;
  return vatSkin(c.x + f0) * (1.0 - a) + vatSkin(c.x + f1) * a;
}
mat4 vatMatrix() {
  if (aAnim.w >= 0.0) return vatClip(uDie, aAnim.w);
  mat4 run = vatClip(uRun, fract(aAnim.x));
  if (aAnim.y <= 0.001) return run;
  // 攻撃：振り上げ（0.2）→ 振り下ろし（0.56＝当たり）を重みで進める
  mat4 atk = vatClip(uAtk, 0.15 + aAnim.y * 0.42);
  return run * (1.0 - aAnim.y) + atk * aAnim.y;
}
`;

function vatUniforms(b: VatBake) {
  const c = (n: string, fb: string) => b.clips[n] ?? b.clips[fb] ?? Object.values(b.clips)[0];
  const run = c('run', 'run');
  const atk = c('attack', 'run');
  const die = c('die', 'run');
  return {
    uVat: { value: b.tex },
    uVatSize: { value: new THREE.Vector2(b.bones * 4, b.rows) },
    uRun: { value: new THREE.Vector3(run.start, run.frames, 0) },
    uAtk: { value: new THREE.Vector3(atk.start, atk.frames, 0) },
    uDie: { value: new THREE.Vector3(die.start, die.frames, 0) },
  };
}

/** 本体の材質（GLB の材質を元に、VAT の変形＋被弾の白い光＋やられで光が消える） */
export function vatMaterial(b: VatBake, emissive: number, uTime: { value: number }): THREE.MeshStandardMaterial {
  const m = b.material;
  m.emissiveIntensity = emissive;
  m.envMapIntensity = 0.6;
  const u = vatUniforms(b);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uTime });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VAT_HEAD}\nvarying float vFlash; varying float vDie;`)
      .replace(
        '#include <beginnormal_vertex>',
        `mat4 vatM = vatMatrix();\nvec3 objectNormal = normalize(mat3(vatM) * vec3(normal));\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif`,
      )
      .replace('#include <begin_vertex>', `vec3 transformed = (vatM * vec4(position, 1.0)).xyz;\nvFlash = aAnim.z; vDie = max(aAnim.w, 0.0);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFlash; varying float vDie;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= (1.0 - smoothstep(0.1, 0.7, vDie)) * (0.35 + 0.65 * smoothstep(1.5, 6.0, length(vViewPosition)));\ntotalEmissiveRadiance += vec3(1.0, 0.95, 0.8) * vFlash * 1.6;`,
      );
  };
  m.customProgramCacheKey = () => 'es-vat';
  return m;
}

/** 影用（同じ変形） */
export function vatDepthMaterial(b: VatBake): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const u = vatUniforms(b);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VAT_HEAD}`)
      .replace('#include <begin_vertex>', `mat4 vatM = vatMatrix();\nvec3 transformed = (vatM * vec4(position, 1.0)).xyz;`);
  };
  m.customProgramCacheKey = () => 'es-vat-depth';
  return m;
}
