// まち：夕暮れの空（シェーダー）・遠景・大通りと広場・窓が光るビル（シェーダー）・壊れるビル・街灯・車・ネオン看板・煙の柱。
// 美術方針（仮・STYLE.md が来たら合わせる）：
//   空は「焼けた地平線のオレンジ → 煤けた深い青緑」。人間側の光はナトリウム灯の橙・白。
//   宇宙人側の光は「酸のような黄緑」と「さんご色の目」。紫の光・青紫グラデは使わない。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EYE_Y } from './rules';

export const PAL = {
  horizon: new THREE.Color('#ff6a2a'),
  ember: new THREE.Color('#c2401f'),
  zenith: new THREE.Color('#061219'),
  haze: new THREE.Color('#3b2a26'),
  sodium: new THREE.Color('#ffae55'),
  acid: new THREE.Color('#c6ff2e'),
  coral: new THREE.Color('#ff4f6d'),
  btc: new THREE.Color('#f7931a'),
  concrete: new THREE.Color('#5d5a57'),
};

export const SUN_DIR = new THREE.Vector3(-0.35, 0.09, -0.93).normalize();
export const ROAD_HALF = 8; // 車道の半分の幅
export const WALK = 4; // 歩道の幅
export const STREET_EDGE = ROAD_HALF + WALK; // ビルが始まる x
export const ALLEYS = [-62, -134, -200]; // 横道の z
export const PLAZA = { z0: -214, z1: -316, half: 48, cz: -270 };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
let seed = 7;
const srand = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};
const sr = (a: number, b: number) => a + srand() * (b - a);

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------- 空 ----------------
const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */ `
  varying vec3 vDir; uniform vec3 uSun; uniform float uTime; uniform float uBoss;
  float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
  float fbm(vec2 p){ float s=0.0, a=0.5; for(int i=0;i<5;i++){ s+=a*n2(p); p=p*2.03+vec2(1.7,9.2); a*=0.5; } return s; }
  void main(){
    vec3 d = normalize(vDir); float y = d.y;
    vec3 zen = vec3(0.020, 0.052, 0.066);
    vec3 mid = vec3(0.090, 0.085, 0.090);
    vec3 hor = vec3(1.00, 0.36, 0.12);
    vec3 low = vec3(0.55, 0.15, 0.07);
    float sunAmt = max(0.0, dot(d, normalize(uSun)));
    vec3 c = mix(mid, zen, smoothstep(0.10, 0.75, y));
    c = mix(mix(low, hor, smoothstep(-0.02, 0.05, y)), c, smoothstep(0.02, 0.32, y));
    // 太陽（地平線ちかく・ぼやけた大きな円）
    c += vec3(1.6, 0.7, 0.25) * pow(sunAmt, 900.0) * 6.0;
    c += vec3(1.0, 0.42, 0.14) * pow(sunAmt, 12.0) * 0.9;
    c += vec3(0.6, 0.2, 0.08) * pow(sunAmt, 3.0) * 0.35 * (1.0 - smoothstep(0.0, 0.5, y));
    // 雲：下から照らされたすじ雲（流れる）
    vec2 uv = d.xz / max(0.08, y + 0.12);
    float cl = fbm(uv * vec2(0.9, 2.4) + vec2(uTime * 0.01, 0.0));
    cl = smoothstep(0.48, 0.85, cl) * smoothstep(0.03, 0.14, y) * (1.0 - smoothstep(0.35, 0.7, y));
    vec3 lit = mix(vec3(0.16, 0.08, 0.07), vec3(1.0, 0.45, 0.2), pow(sunAmt, 4.0) * 0.8 + 0.15);
    c = mix(c, lit * (0.55 + 0.6 * (1.0 - y)), cl * 0.75);
    // 地平線のもや・遠くの火事の照り返し
    float glow = fbm(vec2(atan(d.x, -d.z) * 6.0, 0.0) + uTime * 0.03);
    c += vec3(0.9, 0.25, 0.05) * glow * 0.35 * (1.0 - smoothstep(0.0, 0.12, abs(y)));
    // ボス戦：空が酸の色にそまる
    c = mix(c, c * vec3(0.85, 1.0, 0.75) + vec3(0.01, 0.025, 0.0), uBoss * smoothstep(0.05, 0.6, y));
    // 星（うすく）
    vec2 sp = floor(d.xz / max(0.2, y) * 160.0);
    float st = step(0.9975, h21(sp)) * smoothstep(0.35, 0.8, y) * (0.6 + 0.4 * sin(uTime * 3.0 + h21(sp + 3.0) * 40.0));
    c += vec3(0.8, 0.9, 1.0) * st * 0.8;
    if (y < 0.0) c = mix(c, low * 0.25, smoothstep(0.0, -0.1, y));
    gl_FragColor = vec4(c, 1.0);
  }`;

export function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSun: { value: SUN_DIR.clone() }, uTime: { value: 0 }, uBoss: { value: 0 } },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

export function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  const sg = new THREE.SphereGeometry(50, 32, 16);
  const sm = skyMaterial();
  env.add(new THREE.Mesh(sg, sm));
  const pg = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.Material[] = [];
  for (const [col, x, y, z, s] of [
    ['#ffae55', 0.9, 0.05, 0.2, 14],
    ['#ffae55', -0.9, 0.05, 0.2, 14],
    ['#c6ff2e', 0.0, 0.8, -0.4, 10],
  ] as [string, number, number, number, number][]) {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2.5), side: THREE.DoubleSide });
    mats.push(m);
    const p = new THREE.Mesh(pg, m);
    p.position.set(x * 40, y * 40, z * 40);
    p.scale.set(s, s * 0.4, 1);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.04);
  pm.dispose();
  sg.dispose();
  sm.dispose();
  pg.dispose();
  mats.forEach((m) => m.dispose());
  return rt;
}

// ---------------- テクスチャ ----------------
function roadTexture() {
  // 横 32m（車道16＋歩道4×2＋余白）× 縦 16m 分
  const t = canvasTexture(512, 256, (g, w, h) => {
    const px = w / 32;
    g.fillStyle = '#1c1b1d';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5000; i++) {
      const v = Math.random();
      g.fillStyle = `rgba(${v < 0.5 ? '255,240,220' : '0,0,0'},${rand(0.02, 0.07)})`;
      g.fillRect(rand(0, w), rand(0, h), rand(1, 3), rand(1, 3));
    }
    // 歩道
    const sx0 = (16 - ROAD_HALF - WALK) * px;
    const sx1 = (16 + ROAD_HALF) * px;
    for (const x of [sx0, sx1]) {
      g.fillStyle = '#3a3633';
      g.fillRect(x, 0, WALK * px, h);
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 1;
      for (let y = 0; y < h; y += px * 1.2) {
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + WALK * px, y);
        g.stroke();
      }
      g.fillStyle = '#7a746c';
      g.fillRect(x === sx0 ? x + WALK * px - 3 : x, 0, 3, h); // 縁石
    }
    // 車線
    g.fillStyle = 'rgba(240,230,200,0.75)';
    for (const lx of [-ROAD_HALF / 2, ROAD_HALF / 2]) for (let y = 0; y < h; y += px * 6) g.fillRect((16 + lx) * px - 2, y, 4, px * 3);
    g.fillStyle = 'rgba(255,190,70,0.85)';
    g.fillRect(16 * px - 6, 0, 4, h);
    g.fillRect(16 * px + 2, 0, 4, h);
    // ひび・焦げ
    for (let i = 0; i < 6; i++) {
      const cx = rand(sx0 + 40, sx1 - 10);
      const cy = rand(0, h);
      const gr = g.createRadialGradient(cx, cy, 2, cx, cy, rand(12, 30));
      gr.addColorStop(0, 'rgba(0,0,0,0.6)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(cx - 40, cy - 40, 80, 80);
    }
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    for (let i = 0; i < 10; i++) {
      let x = rand(sx0 + WALK * px, sx1);
      let y = rand(0, h);
      g.lineWidth = rand(0.8, 2);
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) {
        x += rand(-10, 10);
        y += rand(-10, 10);
        g.lineTo(x, y);
      }
      g.stroke();
    }
  });
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function plazaTexture() {
  const t = canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#2a2624';
    g.fillRect(0, 0, w, h);
    const n = 8;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const s = w / n;
        const l = 30 + Math.random() * 14;
        g.fillStyle = `hsl(20, 8%, ${l}%)`;
        g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
      }
    for (let i = 0; i < 3000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${rand(0.02, 0.08)})`;
      g.fillRect(rand(0, w), rand(0, h), 2, 2);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(24, 24);
  t.anisotropy = 8;
  return t;
}

const SIGN_WORDS = ['ラーメン', 'カラオケ', 'でんき', 'ホテル', 'くすり', 'ゲーム', 'ノード', 'サトシ', 'BITCOIN', 'ちかてつ'];
const SIGN_COLORS = ['#ff3b3b', '#ffae55', '#fff1d0', '#ff6a2a', '#7dfcff', '#ffd23a', '#f7931a', '#ff4f6d', '#f7931a', '#fff1d0'];

function signAtlas() {
  const n = SIGN_WORDS.length;
  return canvasTexture(128 * n, 512, (g) => {
    SIGN_WORDS.forEach((word, i) => {
      const x0 = i * 128;
      const col = SIGN_COLORS[i];
      g.fillStyle = '#100b0a';
      g.fillRect(x0, 0, 128, 512);
      g.strokeStyle = col;
      g.lineWidth = 5;
      g.shadowColor = col;
      g.shadowBlur = 10;
      g.strokeRect(x0 + 9, 9, 110, 494);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const chars = [...word];
      const step = Math.min(108, 470 / chars.length);
      const fs = Math.min(84, step * 0.92);
      chars.forEach((ch, k) => {
        const y = 256 + (k - (chars.length - 1) / 2) * step;
        g.font = `900 ${fs}px "M PLUS Rounded 1c", sans-serif`;
        g.shadowBlur = 16;
        g.fillStyle = col;
        g.fillText(ch, x0 + 64, y);
        g.shadowBlur = 0;
        g.fillStyle = 'rgba(255,255,255,0.7)';
        g.font = `900 ${fs * 0.9}px "M PLUS Rounded 1c", sans-serif`;
        g.fillText(ch, x0 + 64, y);
      });
    });
  });
}

function billboardTexture() {
  return canvasTexture(1024, 384, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, w, h);
    grd.addColorStop(0, '#1a0f08');
    grd.addColorStop(1, '#2a1406');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#f7931a';
    g.lineWidth = 10;
    g.strokeRect(14, 14, w - 28, h - 28);
    g.fillStyle = '#f7931a';
    g.beginPath();
    g.arc(170, h / 2, 110, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = '900 170px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.translate(170, h / 2 + 8);
    g.rotate(0.22);
    g.fillText('₿', 0, 0);
    g.restore();
    g.textAlign = 'left';
    g.fillStyle = '#fff4e0';
    g.font = '900 96px "M PLUS Rounded 1c", sans-serif';
    g.fillText('BITCOIN', 320, h / 2 - 52);
    g.fillStyle = '#ffae55';
    g.font = '900 84px "M PLUS Rounded 1c", sans-serif';
    g.fillText('ARCADE', 320, h / 2 + 56);
  });
}

export function softTexture(kind: 'glow' | 'smoke' | 'ring' | 'spark') {
  return canvasTexture(
    128,
    128,
    (g) => {
      if (kind === 'glow') {
        const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
        grd.addColorStop(0, 'rgba(255,255,255,1)');
        grd.addColorStop(0.2, 'rgba(255,255,255,0.7)');
        grd.addColorStop(0.5, 'rgba(255,255,255,0.18)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(0, 0, 128, 128);
      } else if (kind === 'smoke') {
        for (let i = 0; i < 26; i++) {
          const x = 64 + rand(-26, 26);
          const y = 64 + rand(-26, 26);
          const r = rand(14, 34);
          const grd = g.createRadialGradient(x, y, 0, x, y, r);
          grd.addColorStop(0, `rgba(255,255,255,${rand(0.12, 0.25)})`);
          grd.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = grd;
          g.fillRect(0, 0, 128, 128);
        }
      } else if (kind === 'ring') {
        g.strokeStyle = 'rgba(255,255,255,1)';
        g.shadowColor = '#fff';
        g.shadowBlur = 10;
        g.lineWidth = 7;
        g.beginPath();
        g.arc(64, 64, 52, 0, Math.PI * 2);
        g.stroke();
      } else {
        const grd = g.createLinearGradient(0, 64, 128, 64);
        grd.addColorStop(0, 'rgba(255,255,255,0)');
        grd.addColorStop(0.5, 'rgba(255,255,255,1)');
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(0, 54, 128, 20);
      }
    },
    false,
  );
}

// ---------------- ビルの窓（シェーダー） ----------------
// ローカル座標で窓を描く（ビルが沈んでも窓がずれない）。インスタンスの大きさは instanceMatrix から取り出す
function addWindows(mat: THREE.MeshStandardMaterial, u: { uWin: { value: number }; uTime: { value: number } }) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWin = u.uWin;
    sh.uniforms.uTime = u.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSeed; varying vec3 vLp; varying vec3 vLn; varying float vSeed;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 bScl = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
          vLp = (transformed + vec3(0.0, 0.5, 0.0)) * bScl;
          vSeed = float(gl_InstanceID) * 1.37;
        #else
          vLp = transformed + vec3(0.0, aSeed > 0.0 ? 0.0 : 0.0, 0.0);
          vSeed = aSeed;
        #endif
        vLn = objectNormal;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLp; varying vec3 vLn; varying float vSeed; uniform float uWin; uniform float uTime;
        float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec3 an = abs(vLn);
          if (an.y < 0.5) {
            float u = an.x > an.z ? vLp.z : vLp.x;
            float v = vLp.y;
            vec2 cell = vec2(u / 2.6, v / 3.3);
            vec2 id = floor(cell) + vec2(vSeed * 13.0, vSeed * 7.0 + (an.x > an.z ? 50.0 : 0.0));
            vec2 f = fract(cell);
            float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.34, f.y) * step(f.y, 0.8);
            float mull = 1.0 - step(0.47, f.x) * step(f.x, 0.53) * 0.8; // 窓の桟
            float r = wHash(id);
            float lit = step(0.72, r) * (0.45 + 0.55 * wHash(id + 1.7));
            float flick = 0.75 + 0.25 * sin(uTime * (3.0 + r * 20.0) + r * 50.0) * step(0.97, r);
            vec3 wc = mix(vec3(1.0, 0.5, 0.2), vec3(1.0, 0.75, 0.45), wHash(id + 3.1));
            wc = mix(wc, vec3(0.55, 0.85, 1.0), step(0.94, wHash(id + 9.2)));
            float ground = 1.0 - step(4.2, v);
            // 窓ガラス（消えている窓も少しだけ空を映す）
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.07), win * 0.85 * (1.0 - ground));
            totalEmissiveRadiance += win * mull * (1.0 - ground) * (lit * wc * 0.6 * flick * (0.75 + 0.25 * f.y) + vec3(0.012, 0.01, 0.008)) * uWin;
            // 1階：店のガラス（明るい店・暗い店）とシャッター、上に看板の帯
            float bay = fract(u / 6.0);
            float inBay = step(0.06, bay) * step(bay, 0.94);
            float shop = ground * step(0.4, v) * step(v, 3.2) * inBay;
            float shopLit = step(0.5, wHash(floor(vec2(u / 6.0, 3.0)) + vSeed));
            float shutter = (1.0 - shopLit) * shop;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.04, 0.035, 0.03), shop * shopLit);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.31, 0.3) * (0.75 + 0.25 * step(0.5, fract(v * 4.0))), shutter);
            totalEmissiveRadiance += shop * shopLit * vec3(1.0, 0.52, 0.24) * (0.25 + 0.55 * smoothstep(3.2, 0.4, v)) * uWin;
            float signBand = ground * step(3.35, v) * step(v, 4.1) * inBay;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.06, 0.05), signBand);
            totalEmissiveRadiance += signBand * step(0.6, wHash(floor(vec2(u / 6.0, 9.0)) + vSeed)) * mix(vec3(1.0, 0.25, 0.2), vec3(1.0, 0.7, 0.3), wHash(floor(vec2(u / 6.0, 5.0)))) * 0.9 * uWin;
            // 階ごとの帯（陰影）
            diffuseColor.rgb *= 0.9 + 0.1 * step(0.12, fract(v / 3.4));
            // 足もとを暗く（地面からの照り返しが無いぶん）
            diffuseColor.rgb *= 0.55 + 0.45 * smoothstep(0.0, 9.0, v);
          } else {
            diffuseColor.rgb *= 0.55;
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'es-windows';
}

// ---------------- 壊れるビル ----------------
export interface Destructible {
  group: THREE.Group;
  body: THREE.Mesh;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  alive: boolean;
  t: number; // 崩れはじめてからの秒（-1＝無事）
  dir: number; // 倒れる向き
  rubble: THREE.Mesh;
}

export interface World {
  sky: THREE.Mesh;
  skyMat: THREE.ShaderMaterial;
  destructibles: Destructible[];
  update(dt: number, t: number): { collapsing: Destructible[] };
  collapse(d: Destructible): boolean;
  near(p: THREE.Vector3, r: number): Destructible | null;
  burnSpots: THREE.Vector3[];
  streetLights: THREE.Vector3[];
  dispose(): void;
}

export function buildWorld(scene: THREE.Scene, glowTex: THREE.Texture): World {
  seed = 11;
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const winU = { uWin: { value: 1 }, uTime: { value: 0 } };

  // 空
  const skyMat = own(skyMaterial());
  const skyGeo = own(new THREE.SphereGeometry(1200, 48, 24));
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  // 光
  const hemi = new THREE.HemisphereLight('#ffb27a', '#1a1412', 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ff9a52', 2.2);
  sun.position.copy(SUN_DIR).multiplyScalar(100);
  scene.add(sun);
  const back = new THREE.DirectionalLight('#7fa6b0', 0.35); // 空の青緑からの返し
  back.position.set(0.4, 1, 0.6);
  scene.add(back);

  // 地面：大通り
  const roadTex = own(roadTexture());
  const roadLen = 300;
  roadTex.repeat.set(1, roadLen / 16);
  const roadMat = own(new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.82, metalness: 0.05 }));
  const roadGeo = own(new THREE.PlaneGeometry(32, roadLen));
  const road = new THREE.Mesh(roadGeo, roadMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, 50 - roadLen / 2);
  scene.add(road);
  // 広場
  const plazaTex = own(plazaTexture());
  const plazaMat = own(new THREE.MeshStandardMaterial({ map: plazaTex, roughness: 0.7, metalness: 0.08 }));
  const plazaGeo = own(new THREE.PlaneGeometry(PLAZA.half * 2 + 20, PLAZA.z0 - PLAZA.z1 + 30));
  const plaza = new THREE.Mesh(plazaGeo, plazaMat);
  plaza.rotation.x = -Math.PI / 2;
  plaza.position.set(0, 0.02, (PLAZA.z0 + PLAZA.z1) / 2 - 5);
  scene.add(plaza);
  // 遠くの地面
  const farGeo = own(new THREE.PlaneGeometry(3000, 3000));
  const farMat = own(new THREE.MeshStandardMaterial({ color: '#1b1716', roughness: 1 }));
  const far = new THREE.Mesh(farGeo, farMat);
  far.rotation.x = -Math.PI / 2;
  far.position.y = -0.05;
  scene.add(far);

  // ビル（静かなもの：InstancedMesh 1回）
  const boxGeo = own(new THREE.BoxGeometry(1, 1, 1));
  const bMat = own(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0.12, envMapIntensity: 0.6 }));
  addWindows(bMat, winU);
  const statics: { x: number; z: number; w: number; d: number; h: number; c: THREE.Color }[] = [];
  const destrSpots: { x: number; z: number; w: number; d: number; h: number }[] = [];
  const facade = () => new THREE.Color().setHSL(sr(0.03, 0.09), sr(0.05, 0.16), sr(0.2, 0.36));
  // 大通りの両側
  for (const side of [-1, 1]) {
    let z = 46;
    while (z > PLAZA.z0 + 4) {
      const d = sr(12, 22);
      const zc = z - d / 2;
      const inAlley = ALLEYS.some((a) => Math.abs(zc - a) < d / 2 + 6);
      if (!inAlley) {
        const w = sr(14, 22);
        const h = sr(16, 52) * (srand() < 0.15 ? 1.6 : 1);
        const x = side * (STREET_EDGE + w / 2 + 0.2);
        // 地点の近く（前方 10〜60m）にあるものは壊れるビル
        const nearStop = [-34, -100, -168].some((s) => zc < s - 8 && zc > s - 60);
        if (nearStop && destrSpots.length < 14 && srand() < 0.75) destrSpots.push({ x, z: zc, w, d: d - 1, h: Math.min(h, 46) });
        else statics.push({ x, z: zc, w, d: d - 1, h, c: facade() });
        // 2列目（高い）
        statics.push({ x: side * (STREET_EDGE + w + sr(8, 18)), z: zc, w: sr(12, 20), d: d - 1, h: sr(30, 90), c: facade() });
      }
      z -= d + (inAlley ? 0 : sr(0.4, 2));
    }
  }
  // 横道の奥（向こうの通り）
  for (const a of ALLEYS) for (const side of [-1, 1]) statics.push({ x: side * sr(48, 60), z: a, w: sr(14, 20), d: 14, h: sr(24, 60), c: facade() });
  // 広場のまわり
  for (let i = 0; i < 22; i++) {
    const ang = Math.PI * (0.62 + (i / 21) * 0.76) - Math.PI / 2;
    const r = sr(68, 80);
    const x = Math.cos(ang) * r * 0.95;
    const zz = PLAZA.cz + Math.sin(ang) * -r * 0.75 - 12;
    if (zz > PLAZA.z0 + 2 && Math.abs(x) < STREET_EDGE + 30) continue;
    // 正面の奥（母船が見える方向）は低く、横は高く
    const front = Math.abs(x) < 50 && zz < PLAZA.cz;
    const big = !front && srand() < 0.4;
    const w = sr(16, 26);
    const h = front ? sr(14, 24) : big ? sr(60, 110) : sr(26, 50);
    if (!big && destrSpots.length < 20 && srand() < 0.5 && Math.abs(x) < 70) destrSpots.push({ x, z: zz, w, d: w, h });
    else statics.push({ x, z: zz, w, d: w, h, c: facade() });
  }
  // 遠くのビル群（地平線の切り絵）
  for (let i = 0; i < 70; i++) {
    const ang = sr(-Math.PI, Math.PI);
    const r = sr(220, 420);
    const x = Math.sin(ang) * r;
    const z = -Math.cos(ang) * r - 120;
    if (Math.abs(x) < 60 && z > -330) continue;
    const lowFront = Math.abs(x) < 200 && z < -300;
    statics.push({ x, z, w: sr(20, 40), d: sr(20, 40), h: lowFront ? sr(15, 45) : sr(40, 160), c: new THREE.Color().setHSL(0.05, 0.1, sr(0.1, 0.18)) });
  }
  const im = new THREE.InstancedMesh(boxGeo, bMat, statics.length);
  const m4 = new THREE.Matrix4();
  statics.forEach((b, i) => {
    m4.compose(new THREE.Vector3(b.x, b.h / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w, b.h, b.d));
    im.setMatrixAt(i, m4);
    im.setColorAt(i, b.c);
  });
  scene.add(im);

  // 屋上のふち（暗い帯）とアンテナの赤ランプ
  const capGeo = own(new THREE.BoxGeometry(1, 1, 1));
  const capMat = own(new THREE.MeshStandardMaterial({ color: '#1d1a19', roughness: 0.9 }));
  const near = statics.filter((b) => Math.abs(b.x) < 90 && b.z > -330);
  const caps = new THREE.InstancedMesh(capGeo, capMat, near.length * 2);
  near.forEach((b, i) => {
    m4.compose(new THREE.Vector3(b.x, b.h + 0.5, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w + 0.6, 1, b.d + 0.6));
    caps.setMatrixAt(i * 2, m4);
    const tw = sr(2, 5);
    m4.compose(new THREE.Vector3(b.x + sr(-b.w / 4, b.w / 4), b.h + 1 + tw / 2, b.z + sr(-b.d / 4, b.d / 4)), new THREE.Quaternion(), new THREE.Vector3(sr(2, 5), tw, sr(2, 5)));
    caps.setMatrixAt(i * 2 + 1, m4);
  });
  scene.add(caps);
  const redMat = own(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#ff3020').multiplyScalar(3), blending: THREE.AdditiveBlending, depthWrite: false }));
  const reds: THREE.Sprite[] = [];
  for (const b of statics) {
    if (b.h < 50 || srand() > 0.5) continue;
    const s = new THREE.Sprite(redMat);
    s.position.set(b.x, b.h + 4, b.z);
    s.scale.setScalar(Math.abs(b.x) > 150 ? 8 : 3.5);
    scene.add(s);
    reds.push(s);
  }

  // ネオン看板（縦長、ビルの通り側の面）
  const signTex = own(signAtlas());
  const signGeo = own(new THREE.PlaneGeometry(1, 1));
  const signMats = SIGN_WORDS.map((_, i) => {
    const t = signTex.clone();
    t.needsUpdate = true;
    t.repeat.set(1 / SIGN_WORDS.length, 1);
    t.offset.set(i / SIGN_WORDS.length, 0);
    own(t);
    return own(new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.8, 1.8, 1.8), side: THREE.DoubleSide, fog: true }));
  });
  const addSign = (parent: THREE.Object3D, x: number, y: number, z: number, side: number, h: number) => {
    const m = new THREE.Mesh(signGeo, signMats[Math.floor(srand() * signMats.length)]);
    m.scale.set(h / 4, h, 1);
    m.position.set(x, y, z);
    m.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    parent.add(m);
    return m;
  };
  for (const b of statics) {
    if (Math.abs(b.x) > STREET_EDGE + 30 || b.z < PLAZA.z0 || srand() > 0.45) continue;
    const side = Math.sign(b.x);
    const sh = sr(5, 9);
    addSign(scene, b.x - side * (b.w / 2 + 0.9), sr(6, Math.max(7, b.h - sh)), b.z + sr(-b.d / 3, b.d / 3), side, sh);
  }
  // 街の大看板
  const bbTex = own(billboardTexture());
  const bbMat = own(new THREE.MeshBasicMaterial({ map: bbTex, color: new THREE.Color(1.5, 1.5, 1.5) }));
  const bbGeo = own(new THREE.PlaneGeometry(24, 9));
  const bb = new THREE.Mesh(bbGeo, bbMat);
  bb.position.set(-22, 30, PLAZA.z1 - 6);
  bb.rotation.y = 0.25;
  scene.add(bb);

  // 壊れるビル（1つずつのメッシュ。崩れると沈んで、がれきの山が残る）
  const dMat = own(bMat.clone());
  addWindows(dMat, winU);
  const rubGeo = own(new THREE.DodecahedronGeometry(1, 0));
  const rubMat = own(new THREE.MeshStandardMaterial({ color: '#3c3734', roughness: 1, flatShading: true }));
  const destructibles: Destructible[] = destrSpots.map((s, i) => {
    const g = new THREE.Group();
    g.position.set(s.x, 0, s.z);
    const geo = own(new THREE.BoxGeometry(s.w, s.h, s.d, 1, 1, 1));
    geo.translate(0, s.h / 2, 0);
    const seedAttr = new Float32Array(geo.attributes.position.count).fill(i * 3.3 + 1);
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seedAttr, 1));
    const m = dMat.clone();
    own(m);
    m.color = facade();
    addWindows(m, winU);
    const body = new THREE.Mesh(geo, m);
    g.add(body);
    // 屋上のふち
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.scale.set(s.w + 0.6, 1, s.d + 0.6);
    cap.position.y = s.h + 0.5;
    body.add(cap);
    const side = Math.sign(s.x) || 1;
    if (srand() < 0.7) addSign(body, -side * (s.w / 2 + 0.9), Math.min(s.h - 6, sr(8, 16)), 0, side, sr(5, 8));
    const rubble = new THREE.Mesh(rubGeo, rubMat);
    rubble.scale.set(s.w * 0.6, 0.01, s.d * 0.6);
    rubble.visible = false;
    g.add(rubble);
    scene.add(g);
    return { group: g, body, x: s.x, z: s.z, w: s.w, d: s.d, h: s.h, alive: true, t: -1, dir: srand() < 0.5 ? -1 : 1, rubble };
  });

  // 街灯（ナトリウム灯の光の粒）と、乗り捨てられた車
  const poleGeo = own(new THREE.CylinderGeometry(0.12, 0.16, 8, 6));
  poleGeo.translate(0, 4, 0);
  const armGeo = own(new THREE.BoxGeometry(2.4, 0.18, 0.3));
  const poleMat = own(new THREE.MeshStandardMaterial({ color: '#2a2827', roughness: 0.6, metalness: 0.6 }));
  const lampMat = own(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#ffae55').multiplyScalar(2.2), blending: THREE.AdditiveBlending, depthWrite: false }));
  const poolMat = own(new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color('#ff9a40').multiplyScalar(0.35), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  const poolGeo = own(new THREE.PlaneGeometry(1, 1));
  const streetLights: THREE.Vector3[] = [];
  for (let z = 30; z > PLAZA.z0; z -= 26) {
    for (const side of [-1, 1]) {
      const zz = z + (side > 0 ? 13 : 0);
      if (ALLEYS.some((a) => Math.abs(zz - a) < 7)) continue;
      const x = side * (ROAD_HALF + 1.2);
      const p = new THREE.Mesh(poleGeo, poleMat);
      p.position.set(x, 0, zz);
      scene.add(p);
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(x - side * 1.1, 8, zz);
      scene.add(arm);
      const broken = srand() < 0.25;
      if (!broken) {
        const l = new THREE.Sprite(lampMat);
        l.position.set(x - side * 2.1, 7.8, zz);
        l.scale.setScalar(3.2);
        scene.add(l);
        const pool = new THREE.Mesh(poolGeo, poolMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.set(x - side * 2.5, 0.04, zz);
        pool.scale.setScalar(13);
        scene.add(pool);
        streetLights.push(l.position.clone());
      }
    }
  }

  // 車（低ポリの箱の組み合わせ）：InstancedMesh 2回（車体・窓）
  // 車体：横から見た形を押し出す（ボンネット・屋根・トランク）
  const cs = new THREE.Shape();
  cs.moveTo(-2.25, 0.35);
  cs.lineTo(2.25, 0.35);
  cs.lineTo(2.3, 0.85);
  cs.lineTo(1.25, 0.98);
  cs.lineTo(0.7, 1.5);
  cs.lineTo(-0.9, 1.5);
  cs.lineTo(-1.6, 1.0);
  cs.lineTo(-2.25, 0.95);
  cs.lineTo(-2.25, 0.35);
  const carBodyGeo = own(new THREE.ExtrudeGeometry(cs, { depth: 1.8, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 1 }));
  carBodyGeo.translate(0, 0, -0.9);
  carBodyGeo.rotateY(Math.PI / 2);
  const carTopGeo = own(new THREE.BoxGeometry(1.72, 0.42, 1.5));
  carTopGeo.translate(0, 1.22, 0.1);
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 1.95, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  const w1 = wheelGeo.clone().translate(0, 0.36, 1.45);
  const w2 = wheelGeo.clone().translate(0, 0.36, -1.45);
  const carWheelGeo = own(mergeGeometries([w1, w2])!);
  wheelGeo.dispose();
  w1.dispose();
  w2.dispose();
  const carMat = own(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.7, envMapIntensity: 1.2 }));
  const glassMat = own(new THREE.MeshStandardMaterial({ color: '#0b0d10', roughness: 0.1, metalness: 0.9, envMapIntensity: 1.5 }));
  const cars: THREE.Matrix4[] = [];
  const carCols: THREE.Color[] = [];
  const burnSpots: THREE.Vector3[] = [];
  for (let i = 0; i < 26; i++) {
    const z = sr(PLAZA.z0 + 10, 30);
    if ([-34, -100, -168].some((s) => Math.abs(z - s) < 7)) continue; // 自分の車の場所はあける
    const x = sr(-ROAD_HALF + 1.4, ROAD_HALF - 1.4);
    if (Math.abs(x) < 2.8) continue; // 真ん中は自分の通り道
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(srand() < 0.15 ? Math.PI * 0.5 : 0, sr(-0.6, 0.6) + (srand() < 0.5 ? Math.PI : 0), 0));
    cars.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), q, new THREE.Vector3(1, 1, 1)));
    carCols.push(new THREE.Color().setHSL(srand(), sr(0.0, 0.35), sr(0.06, 0.22)));
    if (srand() < 0.35) burnSpots.push(new THREE.Vector3(x, 1.2, z));
  }
  const carIm = new THREE.InstancedMesh(carBodyGeo, carMat, cars.length);
  const carTop = new THREE.InstancedMesh(carTopGeo, glassMat, cars.length);
  const tireMat = own(new THREE.MeshStandardMaterial({ color: '#0d0c0c', roughness: 0.9 }));
  const carWheels = new THREE.InstancedMesh(carWheelGeo, tireMat, cars.length);
  cars.forEach((m, i) => {
    carIm.setMatrixAt(i, m);
    carIm.setColorAt(i, carCols[i]);
    carTop.setMatrixAt(i, m);
    carWheels.setMatrixAt(i, m);
  });
  scene.add(carIm, carTop, carWheels);
  // 広場の記念碑（こわれた ₿ の像の台座）
  const baseGeo = own(new THREE.CylinderGeometry(7, 8, 2.4, 8));
  const baseMesh = new THREE.Mesh(baseGeo, rubMat);
  baseMesh.position.set(0, 1.2, PLAZA.cz - 18);
  scene.add(baseMesh);
  burnSpots.push(new THREE.Vector3(14, 0.5, PLAZA.cz - 8), new THREE.Vector3(-18, 0.5, PLAZA.cz - 20), new THREE.Vector3(30, 0.5, -150), new THREE.Vector3(-26, 8, -75));

  const tmpV = new THREE.Vector3();
  let collapsing: Destructible[] = [];
  return {
    sky,
    skyMat,
    destructibles,
    burnSpots,
    streetLights,
    update(dt, t) {
      winU.uTime.value = t;
      skyMat.uniforms.uTime.value = t;
      collapsing = [];
      for (const d of destructibles) {
        if (d.t < 0) continue;
        d.t += dt;
        const k = Math.min(1, d.t / 2.6);
        const e = k * k;
        d.body.position.y = -d.h * 0.78 * e;
        d.body.position.x = Math.sin(d.t * 38) * 0.25 * (1 - k);
        d.body.rotation.z = d.dir * 0.12 * e;
        d.body.rotation.x = d.dir * 0.05 * e;
        d.rubble.visible = true;
        d.rubble.scale.y = Math.min(1, k * 1.2) * d.h * 0.12;
        if (k < 1) collapsing.push(d);
      }
      return { collapsing };
    },
    collapse(d) {
      if (!d.alive) return false;
      d.alive = false;
      d.t = 0;
      return true;
    },
    near(p, r) {
      let best: Destructible | null = null;
      let bd = Infinity;
      for (const d of destructibles) {
        if (!d.alive) continue;
        tmpV.set(Math.max(Math.abs(p.x - d.x) - d.w / 2, 0), Math.max(p.y - d.h, 0), Math.max(Math.abs(p.z - d.z) - d.d / 2, 0));
        const dist = tmpV.length();
        if (dist < r && dist < bd) {
          bd = dist;
          best = d;
        }
      }
      return best;
    },
    dispose() {
      im.dispose();
      caps.dispose();
      carIm.dispose();
      carTop.dispose();
      carWheels.dispose();
      disposables.forEach((x) => x.dispose());
    },
  };
}

export const CAMERA_START = new THREE.Vector3(0, EYE_Y, 14);
