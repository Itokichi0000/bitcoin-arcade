// まち（夕暮れ〜夜の空、遠景、道路と車の光、窓が光るビル、ネオン看板、街の看板、自分の屋上）。
// ビルの窓はシェーダーで描くので、ビルの大きさが違っても窓の大きさがそろう。描画はビル1回＋部品数回にまとめる。
import * as THREE from 'three';
import { mergedGeometry, type Art } from './art';

export const ROOF_Y = 13; // プレイヤーが立つビルの屋上
export const EYE_Y = 15; // カメラの高さ
export const SUN_DIR = new THREE.Vector3(-0.62, 0.05, -0.78).normalize();

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.75)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// ---------------- 空 ----------------
const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */ `
  varying vec3 vDir; uniform vec3 uSun;
  void main(){
    vec3 d = normalize(vDir); float y = d.y;
    vec3 top = vec3(0.006, 0.010, 0.040);
    vec3 mid = vec3(0.040, 0.022, 0.110);
    vec3 hor = vec3(0.42, 0.11, 0.17);
    vec3 c = mix(mid, top, smoothstep(0.06, 0.65, y));
    c = mix(hor, c, smoothstep(-0.02, 0.26, y));
    vec2 h = normalize(d.xz + 1e-5); vec2 sh = normalize(uSun.xz);
    float s = max(0.0, dot(h, sh));
    c += vec3(1.0, 0.36, 0.10) * pow(s, 5.0) * (1.0 - smoothstep(-0.02, 0.4, y)) * 0.85;
    c += vec3(1.2, 0.55, 0.18) * pow(s, 60.0) * (1.0 - smoothstep(0.0, 0.07, y)) * 1.4;
    // うすい雲のすじ
    float band = sin(d.x * 9.0 + d.z * 4.0) * sin(d.z * 7.0 - d.x * 3.0);
    c = mix(c, c * 0.62 + vec3(0.05, 0.015, 0.04) * pow(s, 2.0), smoothstep(0.35, 0.9, band) * smoothstep(0.03, 0.12, y) * (1.0 - smoothstep(0.25, 0.45, y)) * 0.6);
    if (y < 0.0) c = mix(c, hor * 0.35, smoothstep(0.0, -0.08, y));
    gl_FragColor = vec4(c, 1.0);
  }`;

function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSun: { value: SUN_DIR.clone() } },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

// 映り込み用の環境マップ（夕焼けの空＋ネオンの光）
export function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  const own: { dispose(): void }[] = [];
  const sg = new THREE.SphereGeometry(50, 32, 16);
  const sm = skyMaterial();
  env.add(new THREE.Mesh(sg, sm));
  own.push(sg, sm);
  const pg = new THREE.PlaneGeometry(1, 1);
  own.push(pg);
  const panels: [string, number, number, number, number][] = [
    ['#ff8a40', -0.6, 0.02, -0.8, 30],
    ['#ff4fd8', 0.9, 0.1, 0.3, 10],
    ['#4ff0ff', 0.2, 0.15, 0.95, 10],
    ['#ffd080', -0.8, 0.3, 0.5, 8],
  ];
  for (const [col, x, y, z, s] of panels) {
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(4), side: THREE.DoubleSide });
    own.push(m);
    const p = new THREE.Mesh(pg, m);
    p.position.set(x * 40, y * 40, z * 40);
    p.scale.set(s, s * 0.4, 1);
    p.lookAt(0, 0, 0);
    env.add(p);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.03);
  pm.dispose();
  own.forEach((o) => o.dispose());
  return rt;
}

// ---------------- テクスチャ ----------------
function roadTexture() {
  // 1マス（14m）ぶん。まんなかが歩道つきの区画、ふちが道路
  const t = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#16182a';
    g.fillRect(0, 0, w, h);
    // アスファルトのざらつき
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${rand(0.02, 0.06)})`;
      g.fillRect(rand(0, w), rand(0, h), 2, 2);
    }
    const r = 54; // 道路の幅（片側）
    g.fillStyle = '#2a2c40';
    g.fillRect(r, r, w - r * 2, h - r * 2); // 歩道
    g.fillStyle = '#20223a';
    g.fillRect(r + 8, r + 8, w - r * 2 - 16, h - r * 2 - 16);
    g.strokeStyle = '#3c3f5a';
    g.lineWidth = 3;
    g.strokeRect(r + 1, r + 1, w - r * 2 - 2, h - r * 2 - 2);
    // 中央線（区画のふち＝道路のまんなか）
    g.fillStyle = '#c9a24a';
    for (let i = 0; i < w; i += 22) {
      if (i > r && i < w - r) {
        g.fillRect(i, 0, 11, 3);
        g.fillRect(i, h - 3, 11, 3);
        g.fillRect(0, i, 3, 11);
        g.fillRect(w - 3, i, 3, 11);
      }
    }
    // 横断歩道
    g.fillStyle = 'rgba(220,220,240,0.55)';
    for (let k = 0; k < 6; k++) {
      const o = r + 10 + k * 14;
      g.fillRect(o, r - 26, 8, 20);
      g.fillRect(o, h - r + 6, 8, 20);
      g.fillRect(r - 26, o, 20, 8);
      g.fillRect(w - r + 6, o, 20, 8);
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function skylineTexture(far: boolean) {
  const t = canvasTexture(2048, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    let x = 0;
    while (x < w) {
      const bw = rand(24, 80);
      const bh = far ? rand(30, 150) : rand(40, 210);
      const grd = g.createLinearGradient(0, h - bh, 0, h);
      if (far) {
        grd.addColorStop(0, '#2a1840');
        grd.addColorStop(1, '#4a2048');
      } else {
        grd.addColorStop(0, '#120c28');
        grd.addColorStop(1, '#1e1238');
      }
      g.fillStyle = grd;
      g.fillRect(x, h - bh, bw, bh);
      if (Math.random() < 0.18) {
        g.fillRect(x + bw / 2 - 1, h - bh - 34, 3, 34);
        g.fillStyle = '#ff3040';
        g.fillRect(x + bw / 2 - 2, h - bh - 36, 5, 4);
      }
      if (!far) {
        for (let yy = h - bh + 8; yy < h - 6; yy += 9)
          for (let xx = x + 4; xx < x + bw - 4; xx += 7)
            if (Math.random() < 0.22) {
              g.fillStyle = Math.random() < 0.8 ? 'rgba(255,205,130,0.8)' : 'rgba(140,220,255,0.8)';
              g.fillRect(xx, yy, 3, 4);
            }
      }
      x += bw + rand(0, 6);
    }
    // 遠くの電波塔
    if (!far) {
      const tx = w * 0.62;
      g.strokeStyle = '#1a1030';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(tx - 30, h);
      g.lineTo(tx, 20);
      g.lineTo(tx + 30, h);
      g.stroke();
      for (let y = 40; y < h; y += 30) {
        g.beginPath();
        g.moveTo(tx - (30 * (y - 20)) / (h - 20), y);
        g.lineTo(tx + (30 * (y - 20)) / (h - 20), y);
        g.stroke();
      }
      g.fillStyle = '#ff3040';
      g.fillRect(tx - 3, 14, 6, 6);
    }
  });
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(2, 1);
  return t;
}

const SIGN_WORDS = ['ラーメン', 'カラオケ', 'ビット', 'サトシ', 'でんき', 'ゲーム', 'ホドル', 'ノード'];
const SIGN_COLORS = ['#ff4fd8', '#4ff0ff', '#ffd84f', '#ff7a3d', '#7dff6a', '#b07dff', '#ff5a6a', '#5ab8ff'];

function signAtlas() {
  const n = SIGN_WORDS.length;
  return canvasTexture(128 * n, 512, (g) => {
    SIGN_WORDS.forEach((word, i) => {
      const x0 = i * 128;
      const col = SIGN_COLORS[i];
      g.fillStyle = '#0a0818';
      g.fillRect(x0, 0, 128, 512);
      g.strokeStyle = col;
      g.lineWidth = 6;
      g.shadowColor = col;
      g.shadowBlur = 14;
      g.strokeRect(x0 + 8, 8, 112, 496);
      g.font = 'bold 84px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const chars = [...word];
      const step = Math.min(110, 470 / chars.length);
      chars.forEach((ch, k) => {
        const y = 256 + (k - (chars.length - 1) / 2) * step;
        g.shadowBlur = 18;
        g.fillStyle = col;
        g.fillText(ch, x0 + 64, y);
        g.shadowBlur = 0;
        g.fillStyle = 'rgba(255,255,255,0.75)';
        g.font = 'bold 80px sans-serif';
        g.fillText(ch, x0 + 64, y);
        g.font = 'bold 84px sans-serif';
      });
    });
  });
}

function roofTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#4a4c5e';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 3000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${rand(0.02, 0.07)})`;
      g.fillRect(rand(0, w), rand(0, h), 2, 2);
    }
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    g.lineWidth = 2;
    for (let i = 0; i <= w; i += 64) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, h);
      g.stroke();
      g.beginPath();
      g.moveTo(0, i);
      g.lineTo(w, i);
      g.stroke();
    }
    // ヘリポートふうの ₿ マーク
    g.strokeStyle = '#f7931a';
    g.lineWidth = 18;
    g.beginPath();
    g.arc(256, 256, 170, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#f7931a';
    g.font = 'bold 240px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.save();
    g.translate(256, 268);
    g.rotate(0.24);
    g.fillText('₿', 0, 0);
    g.restore();
  });
}

function moonTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const halo = g.createRadialGradient(128, 128, 30, 128, 128, 128);
  halo.addColorStop(0, 'rgba(255,240,220,0.5)');
  halo.addColorStop(1, 'rgba(255,240,220,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, 256, 256);
  const disc = g.createRadialGradient(112, 112, 4, 128, 128, 40);
  disc.addColorStop(0, '#fffaf0');
  disc.addColorStop(1, '#e8d8c0');
  g.fillStyle = disc;
  g.beginPath();
  g.arc(128, 128, 38, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(160,140,130,0.35)';
  for (const [x, y, r] of [[116, 118, 8], [140, 136, 6], [124, 146, 5], [142, 112, 4]]) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ビルの窓を描くシェーダーの追加分
function addWindows(mat: THREE.MeshStandardMaterial, gain: { value: number }) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWin = gain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBdPos; varying vec3 vBdN; varying float vBdSeed;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 bdW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
          vBdN = normalize(mat3(modelMatrix * instanceMatrix) * objectNormal);
          vBdSeed = float(gl_InstanceID);
        #else
          vec4 bdW = modelMatrix * vec4(transformed, 1.0);
          vBdN = normalize(mat3(modelMatrix) * objectNormal);
          vBdSeed = 0.0;
        #endif
        vBdPos = bdW.xyz;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBdPos; varying vec3 vBdN; varying float vBdSeed; uniform float uWin;
        float bdHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          vec3 n = normalize(vBdN);
          if (abs(n.y) < 0.5) {
            float hc = abs(n.x) > 0.5 ? vBdPos.z : vBdPos.x;
            vec2 cell = vec2(hc / 2.3, (vBdPos.y - 0.4) / 3.1);
            vec2 id = floor(cell); vec2 f = fract(cell);
            float win = step(0.16, f.x) * step(f.x, 0.84) * step(0.22, f.y) * step(f.y, 0.82);
            float r = bdHash(id + vec2(vBdSeed * 3.17, vBdSeed * 1.31) + n.xz * 17.0);
            float lit = step(0.6, r) * step(1.0, cell.y);
            vec3 wc = r > 0.97 ? vec3(0.55, 0.85, 1.0) : (r > 0.95 ? vec3(1.0, 0.55, 0.75) : mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.85, 0.6), fract(r * 31.0)));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.04, 0.07), win * 0.85);
            totalEmissiveRadiance += win * lit * wc * (0.55 + 0.9 * fract(r * 7.3)) * uWin;
            // 1階はお店の明かり
            float shop = (1.0 - step(2.6, vBdPos.y)) * step(0.5, vBdPos.y) * step(0.3, fract(hc / 6.0));
            totalEmissiveRadiance += shop * mix(vec3(1.0, 0.8, 0.5), vec3(0.6, 0.9, 1.0), step(0.5, bdHash(id.xx + vBdSeed))) * 0.55;
            // 下ほど少し暗く（地面の近くの影）
            diffuseColor.rgb *= 0.55 + 0.45 * smoothstep(0.0, 12.0, vBdPos.y);
          } else {
            diffuseColor.rgb *= 0.55;
          }
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'bd-windows';
}

interface Spot {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
}

export interface World {
  update(dt: number, t: number): void;
  dispose(): void;
}

export function buildWorld(scene: THREE.Scene, glow: THREE.Texture, art: Art): World {
  const own: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (own.push(x), x);
  const FOG = new THREE.Color('#1e1230');
  scene.fog = new THREE.FogExp2(FOG, 0.0038);
  scene.background = FOG.clone();

  // 空
  const sky = new THREE.Mesh(keep(new THREE.SphereGeometry(600, 48, 24)), keep(skyMaterial()));
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  // 星（またたく）
  const starGeo = keep(new THREE.BufferGeometry());
  const sp: number[] = [];
  const ph: number[] = [];
  for (let i = 0; i < 520; i++) {
    const th = Math.random() * Math.PI * 2;
    const el = Math.asin(rand(0.12, 1));
    sp.push(Math.cos(th) * Math.cos(el) * 550, Math.sin(el) * 550, Math.sin(th) * Math.cos(el) * 550);
    ph.push(Math.random() * 100);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  starGeo.setAttribute('aPh', new THREE.Float32BufferAttribute(ph, 1));
  const starMat = keep(
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: `attribute float aPh; uniform float uTime; varying float vA;
        void main(){ vA = 0.55 + 0.45 * sin(uTime * (1.0 + fract(aPh) * 2.0) + aPh) ; vA *= smoothstep(20.0, 160.0, position.y);
          gl_PointSize = 1.5 + fract(aPh * 3.7) * 2.0; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0, 0.95, 0.9) * vA * smoothstep(0.5, 0.1, d), 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  scene.add(stars);

  // 月
  const moon = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: keep(moonTexture()), fog: false, depthWrite: false, transparent: true, color: new THREE.Color(1.6, 1.5, 1.4) })));
  moon.position.set(260, 300, 300);
  moon.scale.setScalar(110);
  moon.renderOrder = -8;
  scene.add(moon);

  // 遠景のビル（2層）
  for (const [far, r, y, hgt] of [[true, 480, 30, 100], [false, 420, 36, 110]] as const) {
    const sk = new THREE.Mesh(
      keep(new THREE.CylinderGeometry(r, r, hgt, 64, 1, true)),
      keep(new THREE.MeshBasicMaterial({ map: keep(skylineTexture(far)), transparent: true, side: THREE.BackSide, fog: false, depthWrite: false })),
    );
    sk.position.y = y;
    sk.rotation.y = far ? 1.3 : 0;
    sk.renderOrder = -7;
    scene.add(sk);
  }

  // 地面と道
  const CELL = 14;
  const N = 86;
  const roadTex = keep(roadTexture());
  roadTex.repeat.set(N, N);
  roadTex.offset.set(0.5, 0.5);
  const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(CELL * N, CELL * N)), keep(new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.75, metalness: 0.1 })));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  // ---- ビルの配置 ----
  const spots: Spot[] = [];
  const signSpot = { x: -10, z: -22, w: 10, d: 8, h: ROOF_Y + 1 };
  const sign2Spot = { x: 26, z: 20, w: 10, d: 10, h: 24 };
  spots.push(signSpot, sign2Spot);
  for (let gx = -11; gx <= 11; gx++)
    for (let gz = -11; gz <= 11; gz++) {
      const x = gx * CELL + rand(-1, 1);
      const z = gz * CELL + rand(-1, 1);
      const dist = Math.hypot(x, z);
      if (dist < 13 || dist > 165 || Math.random() < 0.12) continue;
      if (Math.hypot(x - signSpot.x, z - signSpot.z) < 11 || Math.hypot(x - sign2Spot.x, z - sign2Spot.z) < 11) continue;
      const maxH = dist < 30 ? 12 : dist < 60 ? 19 : dist < 100 ? 40 : 60;
      const h = Math.max(5, rand(5, maxH) * (0.55 + Math.random() * 0.45));
      spots.push({ x, z, w: rand(7, 10.5), d: rand(7, 10.5), h });
    }
  // 自分のビル
  spots.push({ x: 0, z: 0, w: 12, d: 12, h: ROOF_Y });

  // 本体（段のあるビルは上の段も足す）
  const bodies: Spot[] = [];
  for (const s of spots) {
    bodies.push(s);
    if (s.h > 22 && Math.random() < 0.55 && s !== sign2Spot) {
      const k = rand(0.55, 0.8);
      bodies.push({ x: s.x + rand(-0.5, 0.5), z: s.z + rand(-0.5, 0.5), w: s.w * k, d: s.d * k, h: s.h + rand(6, 16), y0: s.h } as Spot & { y0: number });
    }
  }
  const winGain = { value: 0.62 };
  const bMat = keep(new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.2, envMapIntensity: 0.5 }));
  addWindows(bMat, winGain);
  const bGeo = keep(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
  const buildings = new THREE.InstancedMesh(bGeo, bMat, bodies.length);
  const m = new THREE.Matrix4();
  const palette = ['#3b4266', '#4a4072', '#2f4a68', '#55465e', '#3e4a5c', '#5a5070', '#2e3a5a'];
  const col = new THREE.Color();
  bodies.forEach((s, i) => {
    const y0 = (s as Spot & { y0?: number }).y0 ?? 0;
    m.makeScale(s.w, s.h - y0, s.d).setPosition(s.x, y0, s.z);
    buildings.setMatrixAt(i, m);
    buildings.setColorAt(i, col.set(palette[i % palette.length]).multiplyScalar(rand(0.85, 1.15)));
  });
  scene.add(buildings);

  // 屋上のふち（パラペット）と屋上の機械
  const capGeo = keep(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0));
  const capMat = keep(new THREE.MeshStandardMaterial({ color: '#2a2c40', roughness: 0.8 }));
  const caps = new THREE.InstancedMesh(capGeo, capMat, bodies.length * 2);
  let ci = 0;
  const units: { x: number; z: number; y: number; w: number; h: number; d: number }[] = [];
  const tanks: { x: number; z: number; y: number }[] = [];
  const huts: { x: number; z: number; y: number }[] = [];
  const dishes: { x: number; z: number; y: number }[] = [];
  const vents: { x: number; z: number; y: number }[] = [];
  const antennas: { x: number; z: number; y: number; h: number }[] = [];
  const blinks: number[] = [];
  const strips: { s: Spot; color: THREE.Color }[] = [];
  bodies.forEach((s) => {
    if (s.x === 0 && s.z === 0) return;
    const signRoof = s === signSpot || s === sign2Spot;
    m.makeScale(s.w + 0.35, 0.5, s.d + 0.35).setPosition(s.x, s.h - 0.1, s.z);
    caps.setMatrixAt(ci++, m);
    m.makeScale(s.w + 0.5, 0.35, s.d + 0.5).setPosition(s.x, s.h * 0.0 + 2.8, s.z); // 1階のひさし
    caps.setMatrixAt(ci++, m);
    const r = signRoof ? 1 : Math.random();
    if (r < 0.45) units.push({ x: s.x + rand(-s.w, s.w) * 0.25, z: s.z + rand(-s.d, s.d) * 0.25, y: s.h, w: rand(2, 3.5), h: rand(1.2, 2.4), d: rand(2, 3.5) });
    else if (r < 0.7) tanks.push({ x: s.x + rand(-s.w, s.w) * 0.2, z: s.z + rand(-s.d, s.d) * 0.2, y: s.h });
    if (!signRoof && s.w > 7 && Math.random() < 0.45) huts.push({ x: s.x + s.w * 0.28 * (Math.random() < 0.5 ? -1 : 1), z: s.z + s.d * 0.28 * (Math.random() < 0.5 ? -1 : 1), y: s.h });
    if (!signRoof && Math.random() < 0.3) dishes.push({ x: s.x + rand(-s.w, s.w) * 0.3, z: s.z + rand(-s.d, s.d) * 0.3, y: s.h });
    if (!signRoof && Math.random() < 0.4) vents.push({ x: s.x + rand(-s.w, s.w) * 0.3, z: s.z + rand(-s.d, s.d) * 0.3, y: s.h });
    if (s.h > 28 && !signRoof && Math.random() < 0.6) {
      const ah = rand(5, 11);
      antennas.push({ x: s.x, z: s.z, y: s.h, h: ah });
      blinks.push(s.x, s.h + ah + 0.2, s.z, Math.random() * 6);
    }
    if (Math.random() < 0.22 && s.h > 10) strips.push({ s, color: new THREE.Color(SIGN_COLORS[Math.floor(Math.random() * SIGN_COLORS.length)]).multiplyScalar(3) });
  });
  caps.count = ci;
  scene.add(caps);

  // 屋上の小物は Blender のモデル（色とくぼみの影を頂点カラーに焼いたもの）を InstancedMesh で並べる
  const unitMat = keep(new THREE.MeshStandardMaterial({ color: '#5a6070', roughness: 0.6, metalness: 0.4 }));
  const propMat = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.2, envMapIntensity: 0.6 }));
  const propGeo = (name: string) => keep(mergedGeometry(art.roots[name]));
  const placeProps = (name: string, list: { x: number; z: number; y: number; sx?: number; sy?: number; sz?: number; ry?: number }[]) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(propGeo(name), propMat, list.length);
    const qq = new THREE.Quaternion();
    const yAxis = new THREE.Vector3(0, 1, 0);
    list.forEach((u, i) => {
      qq.setFromAxisAngle(yAxis, u.ry ?? 0);
      m.compose(new THREE.Vector3(u.x, u.y, u.z), qq, new THREE.Vector3(u.sx ?? 1, u.sy ?? 1, u.sz ?? 1));
      im.setMatrixAt(i, m);
    });
    scene.add(im);
  };
  const quarter = () => Math.floor(Math.random() * 4) * (Math.PI / 2);
  placeProps('p_ac', units.map((u) => ({ x: u.x, z: u.z, y: u.y, sx: u.w, sy: u.h, sz: u.d, ry: quarter() })));
  placeProps('p_tank', tanks.map((u) => ({ ...u, ry: Math.random() * 6.28 })));
  placeProps('p_hut', huts.map((u) => ({ ...u, ry: quarter() })));
  placeProps('p_dish', dishes.map((u) => ({ ...u, ry: Math.random() * 6.28, sx: 1.6, sy: 1.6, sz: 1.6 })));
  placeProps('p_vent', vents.map((u) => ({ ...u, ry: quarter() })));

  const antGeo = keep(new THREE.CylinderGeometry(0.08, 0.18, 1, 6).translate(0, 0.5, 0));
  const antMesh = new THREE.InstancedMesh(antGeo, unitMat, Math.max(1, antennas.length));
  antennas.forEach((a, i) => {
    m.makeScale(1, a.h, 1).setPosition(a.x, a.y, a.z);
    antMesh.setMatrixAt(i, m);
  });
  antMesh.count = antennas.length;
  scene.add(antMesh);

  // 屋上のふちの LED（ネオンのライン）
  const stripGeo = keep(new THREE.BoxGeometry(1, 1, 1));
  const stripMat = keep(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const stripMesh = new THREE.InstancedMesh(stripGeo, stripMat, Math.max(1, strips.length * 4));
  let si = 0;
  for (const { s, color } of strips) {
    for (let k = 0; k < 4; k++) {
      const alongX = k < 2;
      const sign = k % 2 ? 1 : -1;
      if (alongX) m.makeScale(s.w + 0.4, 0.22, 0.22).setPosition(s.x, s.h + 0.42, s.z + sign * (s.d / 2 + 0.2));
      else m.makeScale(0.22, 0.22, s.d + 0.4).setPosition(s.x + sign * (s.w / 2 + 0.2), s.h + 0.42, s.z);
      stripMesh.setMatrixAt(si, m);
      stripMesh.setColorAt(si, color);
      si++;
    }
  }
  stripMesh.count = si;
  scene.add(stripMesh);

  // ネオン看板（縦長。種類ごとに1回の描画）
  const atlas = keep(signAtlas());
  const signGeo = keep(new THREE.PlaneGeometry(2.2, 8.8));
  const signHolders: THREE.InstancedMesh[] = [];
  const perType: THREE.Matrix4[][] = SIGN_WORDS.map(() => []);
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const s of spots) {
    const dist = Math.hypot(s.x, s.z);
    if (s.h < 14 || dist > 120 || dist < 15 || Math.random() > 0.5 || s === signSpot) continue;
    // 自分のほうを向いた面にはる
    const toMe = Math.atan2(-s.x, -s.z);
    const face = Math.round(toMe / (Math.PI / 2)) * (Math.PI / 2);
    const nx = Math.sin(face);
    const nz = Math.cos(face);
    const half = Math.abs(nx) > 0.5 ? s.w / 2 : s.d / 2;
    const along = rand(-0.3, 0.3) * (Math.abs(nx) > 0.5 ? s.d : s.w);
    const px = s.x + nx * (half + 0.08) + (Math.abs(nx) > 0.5 ? 0 : along);
    const pz = s.z + nz * (half + 0.08) + (Math.abs(nx) > 0.5 ? along : 0);
    q.setFromAxisAngle(up, face);
    const mm = new THREE.Matrix4().compose(new THREE.Vector3(px, Math.min(s.h - 5, rand(7, s.h * 0.6)), pz), q, new THREE.Vector3(1, 1, 1));
    perType[Math.floor(Math.random() * SIGN_WORDS.length)].push(mm);
  }
  perType.forEach((list, i) => {
    if (!list.length) return;
    const t = atlas.clone();
    t.repeat.set(1 / SIGN_WORDS.length, 1);
    t.offset.set(i / SIGN_WORDS.length, 0);
    keep(t);
    const mat = keep(new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(1.5, 1.5, 1.5) }));
    const im = new THREE.InstancedMesh(signGeo, mat, list.length);
    list.forEach((mm, k) => im.setMatrixAt(k, mm));
    scene.add(im);
    signHolders.push(im);
  });

  // ---- 光のつぶ（街灯・車・アンテナの赤いランプ）を1回で描く ----
  const lightPts: number[] = [];
  const lightCol: number[] = [];
  const lightSize: number[] = [];
  const lightPh: number[] = [];
  const addPt = (x: number, y: number, z: number, c: THREE.Color, size: number, phase: number) => {
    lightPts.push(x, y, z);
    lightCol.push(c.r, c.g, c.b);
    lightSize.push(size);
    lightPh.push(phase);
  };
  const lamp = new THREE.Color(2.2, 1.5, 0.8);
  for (let gx = -11; gx <= 11; gx++)
    for (let gz = -11; gz <= 11; gz++) {
      const x = gx * CELL + CELL / 2;
      const z = gz * CELL + CELL / 2;
      if (Math.hypot(x, z) > 170) continue;
      addPt(x - 2.6, 5.2, z - 2.6, lamp, 1.6, -1);
      if ((gx + gz) % 2 === 0) addPt(x - 2.6, 5.2, z - 9.5, lamp, 1.6, -1);
    }
  for (let i = 0; i < blinks.length; i += 4) addPt(blinks[i], blinks[i + 1], blinks[i + 2], new THREE.Color(3, 0.25, 0.2), 1.8, blinks[i + 3]);
  const lampCount = lightPts.length / 3;
  // 車（ヘッドライト白・テールランプ赤）
  const CARS = 90;
  const cars: { lane: number; ax: 'x' | 'z'; dir: number; p: number; speed: number }[] = [];
  for (let i = 0; i < CARS; i++) {
    const ax = Math.random() < 0.5 ? 'x' : 'z';
    const line = Math.floor(rand(-10, 10)) * CELL + CELL / 2;
    const dir = Math.random() < 0.5 ? 1 : -1;
    cars.push({ lane: line + dir * 1.6, ax, dir, p: rand(-160, 160), speed: rand(10, 18) });
    const c = dir > 0 ? new THREE.Color(2.4, 2.3, 2.0) : new THREE.Color(2.6, 0.2, 0.15);
    addPt(0, 0.9, 0, c, 1.3, -2);
  }
  const lightGeo = keep(new THREE.BufferGeometry());
  lightGeo.setAttribute('position', new THREE.Float32BufferAttribute(lightPts, 3).setUsage(THREE.DynamicDrawUsage));
  lightGeo.setAttribute('aColor', new THREE.Float32BufferAttribute(lightCol, 3));
  lightGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(lightSize, 1));
  lightGeo.setAttribute('aPh', new THREE.Float32BufferAttribute(lightPh, 1));
  const lightMat = keep(
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 }, uMap: { value: glow } },
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aPh; uniform float uTime; uniform float uScale; varying vec3 vC;
        void main(){ float b = aPh < 0.0 ? 1.0 : step(0.55, fract(uTime * 0.7 + aPh));
          vC = aColor * b; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / -mv.z, 1.5, 60.0); gl_Position = projectionMatrix * mv;
          float fogF = 1.0 - exp(-0.00004 * mv.z * mv.z); vC *= 1.0 - fogF * 0.85; }`,
      fragmentShader: `uniform sampler2D uMap; varying vec3 vC; void main(){ float a = texture2D(uMap, gl_PointCoord).a; gl_FragColor = vec4(vC * a, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  const lights = new THREE.Points(lightGeo, lightMat);
  lights.frustumCulled = false;
  scene.add(lights);

  // ---- 自分の屋上 ----
  const roofTex = keep(roofTexture());
  const roof = new THREE.Mesh(keep(new THREE.PlaneGeometry(12, 12)), keep(new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.85 })));
  roof.rotation.x = -Math.PI / 2;
  roof.position.y = ROOF_Y + 0.02;
  scene.add(roof);
  const wallMat = keep(new THREE.MeshStandardMaterial({ color: '#3a3d52', roughness: 0.8 }));
  const ledMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.4, 0.2) }));
  const wallGeo = keep(new THREE.BoxGeometry(12.4, 1.1, 0.4));
  const ledGeo = keep(new THREE.BoxGeometry(12.4, 0.08, 0.1));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const w = new THREE.Mesh(wallGeo, wallMat);
    w.position.set(Math.sin(a) * 6.0, ROOF_Y + 0.55, Math.cos(a) * 6.0);
    w.rotation.y = a;
    const l = new THREE.Mesh(ledGeo, ledMat);
    l.position.set(Math.sin(a) * 6.12, ROOF_Y + 1.04, Math.cos(a) * 6.12);
    l.rotation.y = a;
    scene.add(w, l);
  }
  // 屋上の機械とアンテナ
  placeProps('p_ac', [
    { x: 3.8, z: 3.9, y: ROOF_Y, sx: 2.2, sy: 1.25, sz: 1.5, ry: Math.PI },
    { x: 1.4, z: 4.3, y: ROOF_Y, sx: 1.5, sy: 1.0, sz: 1.2, ry: Math.PI },
  ]);
  placeProps('p_dish', [{ x: -4.2, z: 4.2, y: ROOF_Y, ry: 2.4 }]);

  // ---- 街の看板（2つ。Blender のモデル：立体のネオン文字・枠・足場・照明）----
  const neonMats: { m: THREE.MeshStandardMaterial; i: number }[] = [];
  art.roots.billboard.traverse((o) => {
    const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (mm && /bb_neon/.test(mm.name) && !neonMats.some((x) => x.m === mm)) neonMats.push({ m: mm, i: mm.emissiveIntensity });
  });
  const frameMat = keep(new THREE.MeshStandardMaterial({ color: '#1c2030', metalness: 0.8, roughness: 0.35 }));
  const legG = keep(new THREE.CylinderGeometry(0.18, 0.22, 1, 8).translate(0, 0.5, 0));
  const bulbPts: number[] = [];
  const bulbIdx: number[] = [];
  const makeSign = (pos: THREE.Vector3, w: number, lookAt: THREE.Vector3, legH: number) => {
    const g = new THREE.Group();
    const h = w * 0.375;
    const k = w / 9; // モデルは幅 9
    const board = art.roots.billboard.clone(true);
    board.position.set(0, 0, 0);
    board.scale.setScalar(k);
    g.add(board);
    for (const s of [-1, 1]) {
      const leg = new THREE.Mesh(legG, frameMat);
      leg.scale.y = legH + h / 2;
      leg.position.set(s * w * 0.32, -(h / 2) - legH, -0.4);
      g.add(leg);
    }
    g.position.copy(pos);
    g.lookAt(lookAt.x, pos.y, lookAt.z);
    scene.add(g);
    g.updateMatrixWorld(true);
    // ふちの電球（チカチカ流れる）
    const per = Math.round((w + h) * 2 * 1.6);
    const v = new THREE.Vector3();
    for (let i = 0; i < per; i++) {
      const t = i / per;
      const P = 2 * (w + h);
      let d = t * P;
      const hw = w / 2 + 0.3 * k;
      const hh = h / 2 + 0.3 * k;
      const bz = 0.24 * k;
      if (d < w) v.set(-hw + d, hh, bz);
      else if ((d -= w) < h) v.set(hw, hh - d, bz);
      else if ((d -= h) < w) v.set(hw - d, -hh, bz);
      else v.set(-hw, -hh + (d - w), bz);
      v.applyMatrix4(g.matrixWorld);
      bulbPts.push(v.x, v.y, v.z);
      bulbIdx.push(i);
    }
  };
  makeSign(new THREE.Vector3(signSpot.x, signSpot.h + 4.6, signSpot.z + 1), 9, new THREE.Vector3(0, 0, 0), 2.4);
  makeSign(new THREE.Vector3(sign2Spot.x, sign2Spot.h + 7, sign2Spot.z), 14, new THREE.Vector3(0, 0, 0), 2.6);
  const bulbGeo = keep(new THREE.BufferGeometry());
  bulbGeo.setAttribute('position', new THREE.Float32BufferAttribute(bulbPts, 3));
  bulbGeo.setAttribute('aIdx', new THREE.Float32BufferAttribute(bulbIdx, 1));
  const bulbMat = keep(
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 }, uMap: { value: glow } },
      vertexShader: `attribute float aIdx; uniform float uTime; uniform float uScale; varying float vB;
        void main(){ vB = 0.25 + 0.75 * step(0.66, fract(aIdx / 3.0 - uTime * 2.5)); vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(0.55 * uScale / -mv.z, 2.0, 30.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D uMap; varying float vB; void main(){ float a = texture2D(uMap, gl_PointCoord).a; gl_FragColor = vec4(vec3(3.0, 2.2, 1.2) * vB * a, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    }),
  );
  const bulbs = new THREE.Points(bulbGeo, bulbMat);
  bulbs.frustumCulled = false;
  scene.add(bulbs);

  // ---- 光 ----
  const hemi = new THREE.HemisphereLight('#6a64d0', '#201020', 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ff9a66', 1.3); // 夕日（キーライト）
  sun.position.copy(SUN_DIR).multiplyScalar(200).setY(40);
  scene.add(sun);
  const rim = new THREE.DirectionalLight('#6fa8ff', 1.1); // 月あかり（リムライト）
  rim.position.set(260, 300, 300);
  scene.add(rim);

  let flick = 0;
  const posAttr = lightGeo.attributes.position as THREE.BufferAttribute;
  return {
    update(dt, t) {
      starMat.uniforms.uTime.value = t;
      lightMat.uniforms.uTime.value = t;
      bulbMat.uniforms.uTime.value = t;
      // 看板のネオンがときどきチラつく
      flick -= dt;
      if (flick <= 0) {
        flick = Math.random() < 0.08 ? 0.06 : rand(0.05, 0.4);
        const on = flick > 0.06 || Math.random() < 0.5;
        for (const n of neonMats) n.m.emissiveIntensity = on ? n.i : n.i * 0.35;
      }
      // 車を走らせる
      for (let i = 0; i < CARS; i++) {
        const c = cars[i];
        c.p += c.dir * c.speed * dt;
        if (c.p > 165) c.p = -165;
        else if (c.p < -165) c.p = 165;
        const k = lampCount + i;
        if (c.ax === 'x') posAttr.setXYZ(k, c.p, 0.9, c.lane);
        else posAttr.setXYZ(k, c.lane, 0.9, c.p);
      }
      posAttr.needsUpdate = true;
    },
    dispose() {
      own.forEach((o) => o.dispose());
      own.length = 0;
    },
  } satisfies World & { setScale?: (s: number) => void };
}

// Points の大きさの基準（画面の高さに合わせる）
export function setPointScale(scene: THREE.Scene, s: number) {
  scene.traverse((o) => {
    const m = (o as THREE.Points).material as THREE.ShaderMaterial | undefined;
    if ((o as THREE.Points).isPoints && m?.uniforms?.uScale) m.uniforms.uScale.value = s;
  });
}
