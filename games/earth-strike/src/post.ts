// ポストエフェクト：ブルーム（光るものだけ）→ 色の仕上げ（影は青緑・光は橙に寄せる、周辺減光、
// 被弾の赤いふち・色ずれ、細かい粒子）→ 出力（ACES）。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uHurt: { value: 0 }, // 被弾（赤いふち）
    uAberr: { value: 0 }, // 色ずれ
    uLow: { value: 0 }, // シールドが少ない（心臓の鼓動のように赤く）
    uBomb: { value: 0 }, // ボムの白い閃光
    uAspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uHurt; uniform float uAberr; uniform float uLow; uniform float uBomb; uniform float uAspect;
    varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - 0.5;
      float r2 = dot(c * vec2(uAspect, 1.0), c * vec2(uAspect, 1.0));
      vec2 off = c * (0.0012 + uAberr * 0.02) * (0.3 + r2 * 2.0);
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + off).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - off).b;
      // 色の仕上げ（リニアのまま）：暗いところは青緑、明るいところは橙
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * vec3(0.86, 1.02, 1.06), (1.0 - smoothstep(0.0, 0.35, l)) * 0.5);
      col = mix(col, col * vec3(1.06, 0.98, 0.9), smoothstep(0.4, 1.4, l) * 0.4);
      // 周辺減光
      col *= 1.0 - smoothstep(0.35, 1.25, r2) * 0.55;
      // 被弾・ピンチ
      float edge = smoothstep(0.25, 1.1, r2);
      float beat = uLow * (0.55 + 0.45 * sin(uTime * 7.0));
      col = mix(col, vec3(0.9, 0.05, 0.08) * (0.4 + l), edge * clamp(uHurt * 0.85 + beat * 0.45, 0.0, 0.9));
      col += vec3(1.0, 0.95, 0.85) * uBomb;
      // 粒子（フィルムっぽさ）
      col += (h(vUv * 1000.0 + fract(uTime) * 100.0) - 0.5) * 0.012;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export interface Post {
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  setSize(w: number, h: number, pr: number): void;
  render(): void;
  dispose(): void;
}

export function makePost(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Post {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.6, 0.45, 1.0);
  composer.addPass(bloom);
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  composer.addPass(new OutputPass());
  return {
    composer,
    bloom,
    grade,
    setSize(w, h, pr) {
      composer.setPixelRatio(pr);
      composer.setSize(w, h);
      bloom.resolution.set(Math.round((w * pr) / 2), Math.round((h * pr) / 2));
      grade.uniforms.uAspect.value = w / h;
    },
    render() {
      composer.render();
    },
    dispose() {
      bloom.dispose();
      grade.dispose?.();
      composer.dispose();
    },
  };
}
