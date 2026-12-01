// 背景：空のグラデーション・星・地面（浮き島）・台座・小物（気球・雲・人工衛星・ロケット・わく星・月・星雲）。
// 小物は Blender 製（stack.glb）。10段ごとに 空 → 雲の上 → 宇宙 → 月 → 銀河 と、カメラが上がると自然に見えてくる位置に置く。
import * as THREE from 'three';
import type { Art } from './art';
import { BASE_TOP, BLOCK_H } from './config';

const lv = (n: number) => BASE_TOP + n * BLOCK_H; // n 段目の上面の高さ

// 空の色（段ごと）：[段, 上の色, 地平の色, 環境光の強さ]
const SKY: [number, string, string, number][] = [
  [0, '#4FA8FF', '#D4F1FF', 1.0],
  [8, '#3C8CFF', '#BFE6FF', 1.0],
  [13, '#3A6FE8', '#FFD9A8', 0.95],
  [19, '#1B2A78', '#6A4FB0', 0.8],
  [23, '#070B24', '#1E1A5C', 0.7],
  [33, '#04050E', '#171338', 0.7],
  [42, '#14052E', '#4A1670', 0.75],
  [60, '#1E0838', '#7A2A8A', 0.8],
];

export function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.7)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function nebulaTexture(c1: string, c2: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  let seed = c1.length * 77 + c2.charCodeAt(2);
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 14; i++) {
    const x = 128 + (rnd() - 0.5) * 120;
    const y = 128 + (rnd() - 0.5) * 80;
    const r = 40 + rnd() * 70;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const col = i % 2 ? c1 : c2;
    gr.addColorStop(0, col + '55');
    gr.addColorStop(1, col + '00');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Prop {
  obj: THREE.Object3D;
  base: THREE.Vector3;
  kind: string;
  phase: number;
  speed: number;
}

export class World {
  group = new THREE.Group();
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  private sky: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private stars: THREE.Points;
  private starMat: THREE.PointsMaterial;
  private props: Prop[] = [];
  private rocket: THREE.Object3D;
  private rocketT = -1;
  private rocketFrom = new THREE.Vector3();
  private rocketTo = new THREE.Vector3();
  private disposables: { dispose(): void }[] = [];
  private top = new THREE.Color();
  private bottom = new THREE.Color();
  private tmpA = new THREE.Color();
  private tmpB = new THREE.Color();
  level = 0;

  constructor(
    private scene: THREE.Scene,
    art: Art,
  ) {
    scene.add(this.group);
    // 空
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new THREE.Color('#4FA8FF') }, bottom: { value: new THREE.Color('#D4F1FF') } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader:
        'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y*1.4+0.25,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, pow(h,0.8)),1.0); }',
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), this.skyMat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    scene.add(this.sky);
    this.disposables.push(this.sky.geometry, this.skyMat);

    // 星
    const n = 1400;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 1.4 - 0.4, Math.random() * 2 - 1).normalize().multiplyScalar(420);
      pos.set([v.x, v.y, v.z], i * 3);
      c.setHSL(Math.random() < 0.7 ? 0.6 : 0.1, 0.5, 0.75 + Math.random() * 0.25);
      col.set([c.r, c.g, c.b], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const glow = glowTexture();
    this.starMat = new THREE.PointsMaterial({ size: 7, sizeAttenuation: false, map: glow, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -9;
    scene.add(this.stars);
    this.disposables.push(sg, this.starMat, glow);

    // 光
    this.hemi = new THREE.HemisphereLight('#dff1ff', '#6a5a48', 1.2);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff3dd', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -9;
    sc.right = 9;
    sc.top = 9;
    sc.bottom = -9;
    sc.near = 1;
    sc.far = 60;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.02;
    scene.add(this.sun, this.sun.target);

    // 地面と台座
    const R = art.roots;
    // 白い雲・月は ひかりが強すぎると とんでしまうので少し おさえる（共有マテリアル）
    const tone: Record<string, string> = { cl_white: '#E6ECF7', mn_rock: '#B9B5AC' };
    for (const r of Object.values(R))
      r.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m && tone[m.name]) {
          m.color.set(tone[m.name]);
          m.envMapIntensity = 0.3;
        }
      });
    const ground = R.ground.clone(true);
    ground.traverse((o) => ((o as THREE.Mesh).isMesh ? ((o as THREE.Mesh).receiveShadow = true) : null));
    this.group.add(ground);
    const gen = R.genesis.clone(true);
    gen.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.receiveShadow = true;
        m.castShadow = true;
      }
    });
    this.group.add(gen);

    const add = (kind: string, x: number, y: number, z: number, s: number, ry = 0, speed = 1) => {
      const o = R[kind].clone(true);
      o.position.set(x, y, z);
      o.scale.setScalar(s);
      o.rotation.y = ry;
      this.group.add(o);
      this.props.push({ obj: o, base: new THREE.Vector3(x, y, z), kind, phase: Math.random() * 6, speed });
      return o;
    };
    // 気球（そら）
    add('balloon', -13, lv(4), -10, 1.0, 0.3);
    add('balloon', 15, lv(7.5), -16, 1.2, -0.4);
    add('balloon', -20, lv(11), -26, 1.3, 0.2);
    // 低い雲
    add('cloud', 18, lv(2.5), -30, 1.6, 0.4, 0.4);
    add('cloud', -24, lv(5), -36, 2.0, -0.2, 0.3);
    // 雲の海（10段目あたり）
    // 雲の海（10段目あたり）：カメラの うしろ・頭の上には置かない（下から見上げると灰色のかたまりになる）
    for (let i = 0; i < 14; i++) {
      const a = Math.PI * (1.02 + (i / 13) * 0.96); // 奥がわの半円
      const d = 14 + (i % 3) * 8;
      add('cloud', Math.cos(a) * d, lv(9.2) + (i % 2) * 0.8, Math.sin(a) * d, 1.6 + (i % 4) * 0.35, a, 0.3);
    }
    for (let i = 0; i < 4; i++) add('cloud', (i % 2 ? 1 : -1) * (22 + i * 3), lv(9.0), 6 - i * 3, 1.8, i, 0.3);
    add('cloud', 10, lv(15), -22, 1.5, 0.3, 0.4);
    add('cloud', -14, lv(17), -18, 1.2, 0.3, 0.4);
    // 宇宙
    add('satellite', -12, lv(22), -12, 1.0, 0.5, 0.6);
    add('satellite', 14, lv(27), -18, 1.2, -0.6, 0.5);
    add('planet', -34, lv(30), -70, 2.4, 0.2, 0.2);
    // 月
    add('moon', 34, lv(43), -130, 2.6, 0.6, 0.05);
    add('satellite', -10, lv(36), -14, 0.9, 1.2, 0.7);
    // 銀河の星雲
    const nebs: [string, string, number, number, number, number][] = [
      ['#ff4fd8', '#7a5cff', -40, lv(44), -120, 120],
      ['#4ff0ff', '#7a5cff', 50, lv(52), -140, 140],
      ['#ffb648', '#ff4fd8', 0, lv(60), -150, 130],
    ];
    for (const [c1, c2, x, y, z, s] of nebs) {
      const tex = nebulaTexture(c1, c2);
      const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, opacity: 0.9 });
      const sp = new THREE.Sprite(m);
      sp.position.set(x, y, z);
      sp.scale.set(s, s * 0.7, 1);
      this.group.add(sp);
      this.disposables.push(tex, m);
    }
    // ロケット（宇宙に入ると ときどき横切る）
    this.rocket = R.rocket.clone(true);
    this.rocket.scale.setScalar(0.9);
    this.rocket.visible = false;
    this.group.add(this.rocket);
  }

  /** 空の色・星・光を、いまの高さ（段・小数あり）に合わせる */
  setLevel(level: number) {
    this.level = level;
    let i = 0;
    while (i < SKY.length - 2 && level >= SKY[i + 1][0]) i++;
    const [l0, t0, b0, a0] = SKY[i];
    const [l1, t1, b1, a1] = SKY[i + 1];
    const k = THREE.MathUtils.clamp((level - l0) / (l1 - l0), 0, 1);
    this.top.copy(this.tmpA.set(t0)).lerp(this.tmpB.set(t1), k);
    this.bottom.copy(this.tmpA.set(b0)).lerp(this.tmpB.set(b1), k);
    this.skyMat.uniforms.top.value.copy(this.top);
    this.skyMat.uniforms.bottom.value.copy(this.bottom);
    const amb = a0 + (a1 - a0) * k;
    this.starMat.opacity = THREE.MathUtils.clamp((level - 14) / 7, 0, 1);
    const space = THREE.MathUtils.clamp((level - 16) / 8, 0, 1);
    this.hemi.intensity = 1.2 * amb;
    this.hemi.color.set('#dff1ff').lerp(this.tmpA.set('#b9b4ff'), space);
    this.hemi.groundColor.set('#6a5a48').lerp(this.tmpA.set('#2a2450'), space);
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.copy(this.bottom);
      fog.near = 60 + space * 60;
      fog.far = 220 + space * 260;
    }
  }

  /** 毎フレーム：空を カメラに ついていかせる・小物を ゆらす・ロケット */
  update(dt: number, t: number, cam: THREE.Camera, topY: number) {
    this.sky.position.copy(cam.position);
    this.stars.position.copy(cam.position);
    this.sun.position.set(topY * 0 + 8, topY + 14, 10);
    this.sun.target.position.set(0, topY - 2, 0);
    for (const p of this.props) {
      const o = p.obj;
      const ph = t * p.speed + p.phase;
      if (p.kind === 'balloon') {
        o.position.y = p.base.y + Math.sin(ph * 0.8) * 0.6;
        o.rotation.y += dt * 0.15;
      } else if (p.kind === 'cloud') {
        o.position.x = p.base.x + Math.sin(ph * 0.2) * 1.5;
      } else if (p.kind === 'satellite') {
        o.rotation.y += dt * 0.3 * p.speed;
        o.rotation.z = Math.sin(ph * 0.5) * 0.3;
        o.position.y = p.base.y + Math.sin(ph) * 0.4;
      } else if (p.kind === 'planet') {
        o.rotation.y += dt * 0.05;
      } else if (p.kind === 'moon') {
        o.rotation.y += dt * 0.02;
      }
    }
    // ロケット
    if (this.rocketT < 0 && this.level > 19 && this.level < 46 && Math.random() < dt / 9) {
      this.rocketT = 0;
      const dir = Math.random() < 0.5 ? -1 : 1;
      this.rocketFrom.set(dir * 34, topY - 10, -28);
      this.rocketTo.set(-dir * 34, topY + 16, -28);
      this.rocket.visible = true;
      this.rocket.rotation.set(0, 0, dir * -0.9);
    }
    if (this.rocketT >= 0) {
      this.rocketT += dt / 5;
      this.rocket.position.lerpVectors(this.rocketFrom, this.rocketTo, this.rocketT);
      if (this.rocketT >= 1) {
        this.rocketT = -1;
        this.rocket.visible = false;
      }
    }
  }

  dispose() {
    this.scene.remove(this.group, this.sky, this.stars, this.hemi, this.sun, this.sun.target);
    this.disposables.forEach((d) => d.dispose());
  }
}
