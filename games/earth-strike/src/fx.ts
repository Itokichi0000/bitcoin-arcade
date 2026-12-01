// 演出：ビルボードの粒（加算＝火・光・火花・弾のすじ／ふつう＝煙・土ぼこり）を各1回の描画で。
// ほかに がれき（InstancedMesh）・sats のコイン（InstancedMesh）・爆発の光（PointLight 3つを使い回す）・レーザーの帯。
import * as THREE from 'three';
import { canvasTexture } from './world';

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// 2×2 のアトラス：0=光の玉 1=煙 2=わっか 3=十字の光
function atlas() {
  return canvasTexture(
    256,
    256,
    (g) => {
      // 0 光
      let grd = g.createRadialGradient(64, 64, 0, 64, 64, 62);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.25, 'rgba(255,255,255,0.65)');
      grd.addColorStop(0.6, 'rgba(255,255,255,0.12)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 128, 128);
      // 1 煙（もこもこ）
      for (let i = 0; i < 30; i++) {
        const x = 192 + rand(-30, 30);
        const y = 64 + rand(-30, 30);
        const r = rand(12, 34);
        grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, `rgba(255,255,255,${rand(0.15, 0.3)})`);
        grd.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grd;
        g.fillRect(128, 0, 128, 128);
      }
      // 2 わっか
      g.save();
      g.beginPath();
      g.rect(0, 128, 128, 128);
      g.clip();
      grd = g.createRadialGradient(64, 192, 36, 64, 192, 62);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.7, 'rgba(255,255,255,0.9)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(0, 128, 128, 128);
      g.restore();
      // 3 十字の光
      grd = g.createRadialGradient(192, 192, 0, 192, 192, 60);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.2, 'rgba(255,255,255,0.3)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grd;
      g.fillRect(128, 128, 128, 128);
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillRect(132, 190, 120, 4);
      g.fillRect(190, 132, 4, 120);
    },
    false,
  );
}

const PVERT = /* glsl */ `
  attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iData; attribute vec3 iVel;
  varying vec2 vUv; varying vec4 vCol;
  uniform float uStretch; uniform vec2 uGrid;
  void main(){
    // iData: x=size y=rot z=tex w=stretch
    vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
    vec2 q = position.xy;
    float c = cos(iData.y), s = sin(iData.y);
    vec2 off;
    if (iData.w > 0.0) {
      // 速さの向きに伸ばす（弾のすじ・火花）
      vec3 vv = (modelViewMatrix * vec4(iVel, 0.0)).xyz;
      vec2 d = vv.xy; float l = length(d);
      d = l > 1e-4 ? d / l : vec2(1.0, 0.0);
      vec2 n = vec2(-d.y, d.x);
      off = d * q.x * (iData.x + iData.w) + n * q.y * iData.x;
    } else {
      off = vec2(c * q.x - s * q.y, s * q.x + c * q.y) * iData.x;
    }
    mv.xy += off;
    gl_Position = projectionMatrix * mv;
    float t = iData.z;
    vUv = vec2((uv.x + mod(t, uGrid.x)) / uGrid.x, (uv.y + uGrid.y - 1.0 - floor(t / uGrid.x)) / uGrid.y);
    vCol = iCol;
  }`;
const PFRAG = /* glsl */ `
  uniform sampler2D uMap; varying vec2 vUv; varying vec4 vCol;
  void main(){
    vec4 t = texture2D(uMap, vUv);
    gl_FragColor = vec4(vCol.rgb * t.rgb, t.a * vCol.a);
    if (gl_FragColor.a < 0.003) discard;
  }`;

class Particles {
  mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private n = 0;
  private cap: number;
  // CPU 側
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array; // r g b a0
  private data: Float32Array; // size grow rot rotV
  private life: Float32Array; // t max drag gravity
  private tex: Float32Array; // tex stretch fadeIn
  // GPU 側
  private aPos: THREE.InstancedBufferAttribute;
  private aCol: THREE.InstancedBufferAttribute;
  private aData: THREE.InstancedBufferAttribute;
  private aVel: THREE.InstancedBufferAttribute;
  private frames = 0;
  constructor(scene: THREE.Scene, map: THREE.Texture, cap: number, additive: boolean, grid: [number, number] = [2, 2], frames = 0) {
    this.cap = cap;
    this.frames = frames;
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.attributes.position);
    this.geo.setAttribute('uv', base.attributes.uv);
    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 4);
    this.data = new Float32Array(cap * 4);
    this.life = new Float32Array(cap * 4);
    this.tex = new Float32Array(cap * 3);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aData = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aVel = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.aPos);
    this.geo.setAttribute('iCol', this.aCol);
    this.geo.setAttribute('iData', this.aData);
    this.geo.setAttribute('iVel', this.aVel);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uStretch: { value: 1 }, uGrid: { value: new THREE.Vector2(grid[0], grid[1]) } },
      vertexShader: PVERT,
      fragmentShader: PFRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 3 : 2;
    scene.add(this.mesh);
  }
  emit(p: THREE.Vector3, v: THREE.Vector3 | null, col: THREE.Color, alpha: number, size: number, grow: number, life: number, opts: { tex?: number; drag?: number; gravity?: number; stretch?: number; rot?: number; rotV?: number; fadeIn?: number } = {}) {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set(v ? [v.x, v.y, v.z] : [0, 0, 0], i * 3);
    this.col.set([col.r, col.g, col.b, alpha], i * 4);
    this.data.set([size, grow, opts.rot ?? Math.random() * 6.28, opts.rotV ?? 0], i * 4);
    this.life.set([0, life, opts.drag ?? 0, opts.gravity ?? 0], i * 4);
    this.tex.set([opts.tex ?? 0, opts.stretch ?? 0, opts.fadeIn ?? 0], i * 3);
  }
  private kill(i: number) {
    const j = --this.n;
    if (i === j) return;
    this.pos.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.vel.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.col.copyWithin(i * 4, j * 4, j * 4 + 4);
    this.data.copyWithin(i * 4, j * 4, j * 4 + 4);
    this.life.copyWithin(i * 4, j * 4, j * 4 + 4);
    this.tex.copyWithin(i * 3, j * 3, j * 3 + 3);
  }
  update(dt: number) {
    for (let i = 0; i < this.n; ) {
      const L = i * 4;
      this.life[L] += dt;
      if (this.life[L] >= this.life[L + 1]) {
        this.kill(i);
        continue;
      }
      i++;
    }
    const ap = this.aPos.array as Float32Array;
    const ac = this.aCol.array as Float32Array;
    const ad = this.aData.array as Float32Array;
    const av = this.aVel.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const P = i * 3;
      const L = i * 4;
      const k = this.life[L] / this.life[L + 1];
      const drag = Math.max(0, 1 - this.life[L + 2] * dt);
      this.vel[P] *= drag;
      this.vel[P + 1] = this.vel[P + 1] * drag - this.life[L + 3] * dt;
      this.vel[P + 2] *= drag;
      this.pos[P] += this.vel[P] * dt;
      this.pos[P + 1] += this.vel[P + 1] * dt;
      this.pos[P + 2] += this.vel[P + 2] * dt;
      this.data[L + 2] += this.data[L + 3] * dt;
      const fi = this.tex[P + 2];
      // 連番（frames>0）はコマの中で消えていくので、最後に少しだけ薄くする
      const a = this.col[L + 3] * (fi > 0 ? Math.min(1, k / fi) : 1) * (this.frames ? Math.min(1, (1 - k) * 5) : (1 - k) * (1 - k * 0.3));
      ap[P] = this.pos[P];
      ap[P + 1] = this.pos[P + 1];
      ap[P + 2] = this.pos[P + 2];
      av[P] = this.vel[P];
      av[P + 1] = this.vel[P + 1];
      av[P + 2] = this.vel[P + 2];
      ac[L] = this.col[L];
      ac[L + 1] = this.col[L + 1];
      ac[L + 2] = this.col[L + 2];
      ac[L + 3] = a;
      ad[L] = this.data[L] + this.data[L + 1] * this.life[L];
      ad[L + 1] = this.data[L + 2];
      ad[L + 2] = this.frames ? Math.min(this.frames - 1, Math.floor(k * this.frames)) : this.tex[P];
      ad[L + 3] = this.tex[P + 1] * Math.min(1, Math.hypot(this.vel[P], this.vel[P + 1], this.vel[P + 2]) / 30);
    }
    this.geo.instanceCount = this.n;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aData.needsUpdate = this.aVel.needsUpdate = true;
  }
  clear() {
    this.n = 0;
    this.geo.instanceCount = 0;
  }
  get count() {
    return this.n;
  }
  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// がれき・コイン（InstancedMesh ＋ 簡単な物理）
class Chunks {
  mesh: THREE.InstancedMesh;
  private items: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; rv: THREE.Vector3; s: number; t: number; life: number; bounce: boolean }[] = [];
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private sv = new THREE.Vector3();
  constructor(scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, private cap: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  emit(p: THREE.Vector3, v: THREE.Vector3, s: number, life: number, col?: THREE.Color, bounce = true) {
    if (this.items.length >= this.cap) this.items.shift();
    this.items.push({ p: p.clone(), v: v.clone(), r: new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6)), rv: new THREE.Vector3(rand(-8, 8), rand(-8, 8), rand(-8, 8)), s, t: 0, life, bounce });
    void col;
  }
  /** カメラの位置（近すぎるかけらは小さくして、画面をふさがないようにする） */
  eye: THREE.Vector3 | null = null;
  update(dt: number) {
    let n = 0;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      it.t += dt;
      if (it.t > it.life) {
        this.items.splice(i, 1);
        i--;
        continue;
      }
      it.v.y -= 22 * dt;
      it.p.addScaledVector(it.v, dt);
      if (it.p.y < it.s * 0.5) {
        it.p.y = it.s * 0.5;
        if (it.bounce) {
          it.v.y = Math.abs(it.v.y) * 0.3;
          it.v.x *= 0.6;
          it.v.z *= 0.6;
          it.rv.multiplyScalar(0.6);
        } else it.v.set(0, 0, 0);
      }
      it.r.x += it.rv.x * dt;
      it.r.y += it.rv.y * dt;
      it.r.z += it.rv.z * dt;
      let fade = Math.min(1, (it.life - it.t) * 2);
      if (this.eye) {
        const d = it.p.distanceTo(this.eye);
        fade *= Math.min(1, Math.max(0, (d - 2.5) / 6));
      }
      this.q.setFromEuler(it.r);
      this.sv.setScalar(it.s * fade);
      this.m4.compose(it.p, this.q, this.sv);
      this.mesh.setMatrixAt(n++, this.m4);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() {
    this.items = [];
    this.mesh.count = 0;
  }
  dispose() {
    this.mesh.dispose();
  }
}

const C = {
  fire: new THREE.Color(3.2, 1.3, 0.35),
  fireDeep: new THREE.Color(2.2, 0.5, 0.12),
  white: new THREE.Color(3, 2.7, 2.2),
  acid: new THREE.Color(1.6, 2.6, 0.4),
  acidDim: new THREE.Color(0.5, 0.9, 0.12),
  flashFire: new THREE.Color(2.6, 2.0, 1.3),
  flashAcid: new THREE.Color(1.8, 2.6, 1.2),
  boomTint: new THREE.Color(2.2, 1.8, 1.5), // 連番の火（ブルームが少しかかる明るさ）
  puffTint: new THREE.Color(0.55, 0.5, 0.48),
  shockFire: new THREE.Color(1.6, 1.1, 0.6),
  acidTint: new THREE.Color(1.3, 1.8, 0.7),
  coral: new THREE.Color(3, 2.6, 1.6), // 弱点に当たった：白っぽい光（CORE_WHITE 寄り）
  smoke: new THREE.Color(0.16, 0.13, 0.12),
  dust: new THREE.Color(0.42, 0.36, 0.31),
  tracer: new THREE.Color(3.4, 1.9, 0.6),
};
export const FXC = C;

export interface FxArt {
  explosion?: THREE.Texture;
  smoke?: THREE.Texture;
  flash?: THREE.Texture;
  shockwave?: THREE.Texture;
  acid?: THREE.Texture;
  spark?: THREE.Texture;
}

export class Fx {
  add: Particles;
  // アートの連番・光（なければ null で、手続きの粒だけ）
  private boom: Particles | null = null;
  private puff: Particles | null = null;
  private flash: Particles | null = null;
  private shock: Particles | null = null;
  private acidB: Particles | null = null;
  private spark: Particles | null = null;
  norm: Particles;
  debris: Chunks;
  coins: Chunks;
  private tex: THREE.Texture;
  private lights: { l: THREE.PointLight; t: number; max: number; i: number }[] = [];
  private own: { dispose(): void }[] = [];
  laser: THREE.Mesh;
  private laserMat: THREE.MeshBasicMaterial;
  private v = new THREE.Vector3();
  private w = new THREE.Vector3();
  constructor(scene: THREE.Scene, art: FxArt = {}) {
    this.tex = atlas();
    this.norm = new Particles(scene, this.tex, 1400, false);
    this.add = new Particles(scene, this.tex, 3000, true);
    // 爆発・煙：8×8 の連番（ふつうの αブレンド）。光・衝撃波・酸・火花：加算
    if (art.explosion) this.boom = new Particles(scene, art.explosion, 120, false, [8, 8], 64);
    if (art.smoke) this.puff = new Particles(scene, art.smoke, 160, false, [8, 8], 64);
    if (art.flash) this.flash = new Particles(scene, art.flash, 160, true, [2, 2]);
    if (art.shockwave) this.shock = new Particles(scene, art.shockwave, 40, true, [1, 1]);
    if (art.acid) this.acidB = new Particles(scene, art.acid, 160, true, [1, 1]);
    if (art.spark) this.spark = new Particles(scene, art.spark, 400, true, [1, 1]);
    // 火の玉は煙より手前に描く（煙が火の上にかぶると黒い穴に見える）
    if (this.boom) this.boom.mesh.renderOrder = 2.6;
    if (this.puff) this.puff.mesh.renderOrder = 1.9;
    const dGeo = new THREE.DodecahedronGeometry(1, 0);
    const dMat = new THREE.MeshStandardMaterial({ color: '#3a3330', roughness: 0.9, flatShading: true });
    this.debris = new Chunks(scene, dGeo, dMat, 260);
    const cGeo = new THREE.CylinderGeometry(1, 1, 0.22, 12);
    cGeo.rotateX(Math.PI / 2);
    const cMat = new THREE.MeshStandardMaterial({ color: '#f7931a', roughness: 0.25, metalness: 0.9, emissive: '#c46f00', emissiveIntensity: 0.9, envMapIntensity: 1.5 });
    this.coins = new Chunks(scene, cGeo, cMat, 220);
    this.own.push(dGeo, dMat, cGeo, cMat, this.tex);
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight('#ff9a40', 0, 40, 1.6);
      scene.add(l);
      this.lights.push({ l, t: 1, max: 1, i: 0 });
    }
    // レーザー（細長い円柱。向きは毎フレーム合わせる）
    const lg = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    lg.translate(0, 0.5, 0);
    lg.rotateX(Math.PI / 2);
    this.laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 3.2, 3.4), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    this.laser = new THREE.Mesh(lg, this.laserMat);
    this.laser.visible = false;
    this.laser.frustumCulled = false;
    this.laser.renderOrder = 4;
    scene.add(this.laser);
    this.own.push(lg, this.laserMat);
  }

  private extra(): Particles[] {
    return [this.boom, this.puff, this.flash, this.shock, this.acidB, this.spark].filter((q): q is Particles => !!q);
  }

  flashLight(p: THREE.Vector3, color: string | THREE.Color, intensity: number, dur: number) {
    const s = this.lights.reduce((a, b) => (a.t / a.max > b.t / b.max ? a : b));
    s.l.position.copy(p);
    s.l.color.set(color);
    s.i = intensity;
    s.t = 0;
    s.max = dur;
  }

  // 弾のすじ（銃口 → 当たった場所へ飛ぶ光）
  tracer(from: THREE.Vector3, to: THREE.Vector3, col = C.tracer, width = 0.09) {
    this.v.copy(to).sub(from);
    const d = this.v.length();
    const speed = Math.max(220, d * 9);
    this.v.multiplyScalar(speed / (d || 1));
    this.add.emit(from, this.v, col, 1, width, 0, Math.min(0.12, d / speed + 0.02), { tex: 0, stretch: Math.min(9, d * 0.35) });
  }

  muzzle(p: THREE.Vector3, col = C.fire) {
    this.add.emit(p, null, col, 1, 0.5, 2, 0.05, { tex: 3 });
  }

  // 小さな火花（弾が当たった）
  hit(p: THREE.Vector3, col = C.acid, n = 6) {
    for (let i = 0; i < n; i++) {
      this.v.set(rand(-1, 1), rand(-0.3, 1.2), rand(-1, 1)).normalize().multiplyScalar(rand(6, 16));
      this.add.emit(p, this.v, col, 1, 0.07, 0, rand(0.15, 0.35), { gravity: 18, stretch: 0.6, drag: 2 });
    }
    if (this.spark) this.spark.emit(p, null, col, 1, 0.9, 4, 0.09, { rot: Math.random() * 6.28 });
    else this.add.emit(p, null, C.white, 0.9, 0.5, 3, 0.07, { tex: 0 });
  }

  // 虫がやられた：酸のしぶき＋殻のかけら＋コイン
  bugBurst(p: THREE.Vector3, big: boolean) {
    const k = big ? 2.2 : 1;
    for (let i = 0; i < 14 * k; i++) {
      this.v.set(rand(-1, 1), rand(0, 1.4), rand(-1, 1)).normalize().multiplyScalar(rand(4, 12) * (big ? 1.3 : 1));
      this.add.emit(p, this.v, C.acid, 1, rand(0.08, 0.16), 0, rand(0.3, 0.7), { gravity: 20, stretch: 0.5, drag: 1 });
    }
    this.add.emit(p, null, C.acid, 0.9, 1.2 * k, 6 * k, 0.18, { tex: 0 });
    this.add.emit(p, null, C.white, 1, 0.8 * k, 4, 0.08, { tex: 3 });
    for (let i = 0; i < 2 * k; i++) {
      this.w.set(rand(-1, 1), rand(0.2, 1), rand(-1, 1)).multiplyScalar(2);
      this.norm.emit(p, this.w, C.acidDim.clone().multiplyScalar(0.5), 0.5, 1.0 * k, 2.5, rand(0.6, 1.0), { tex: 1, drag: 2, gravity: -1 });
    }
    for (let i = 0; i < 3 * k; i++) {
      this.v.set(rand(-1, 1), rand(0.6, 1.4), rand(-1, 1)).multiplyScalar(rand(4, 9));
      this.debris.emit(p, this.v, rand(0.08, 0.18) * k, rand(1.2, 2), new THREE.Color('#1c1a1c'));
    }
    this.satsBurst(p, big ? 6 : 2);
  }

  satsBurst(p: THREE.Vector3, n: number) {
    for (let i = 0; i < n; i++) {
      this.v.set(rand(-1, 1), rand(1.2, 2.2), rand(-1, 1)).multiplyScalar(rand(3, 6));
      this.coins.emit(p, this.v, rand(0.16, 0.24), rand(1.1, 1.6));
    }
  }

  // 爆発（大きさ s）
  explode(p: THREE.Vector3, s: number, palette: 'fire' | 'acid' = 'fire') {
    const hot = palette === 'fire' ? C.fire : C.acid;
    const deep = palette === 'fire' ? C.fireDeep : C.acidDim;
    if (this.flash) this.flash.emit(p, null, palette === 'fire' ? C.flashFire : C.flashAcid, 1, s * 2.2, s * 8, 0.14, { tex: Math.floor(Math.random() * 4) });
    else this.add.emit(p, null, C.white, 1, s * 1.4, s * 10, 0.12, { tex: 3 });
    if (palette === 'fire' && this.boom) {
      // アートの連番の火の玉：大きい爆発ほどゆっくり
      const life = 64 / (s >= 2.5 ? 26 : 40);
      this.boom.emit(p, null, C.boomTint, 1, s * 6.5, s * 1.2, life, { rot: Math.random() * 6.28 });
      if (s >= 2) for (let i = 0; i < 2; i++) {
        this.w.copy(p).add(this.v.set(rand(-1, 1), rand(-0.3, 0.8), rand(-1, 1)).multiplyScalar(s * 0.9));
        this.boom.emit(this.w, null, C.boomTint, 1, s * rand(3.8, 5), s * 1.0, life * rand(0.8, 1.1), { rot: Math.random() * 6.28 });
      }
      if (this.puff) for (let i = 0; i < (s >= 2 ? 3 : 1); i++) {
        this.w.copy(p).add(this.v.set(rand(-1, 1), rand(0, 1), rand(-1, 1)).multiplyScalar(s * 0.5));
        this.v.set(rand(-0.6, 0.6), rand(0.8, 1.8), rand(-0.6, 0.6)).multiplyScalar(s);
        this.puff.emit(this.w, this.v, C.puffTint, 0.6, s * rand(2.6, 3.4), s * 1.4, rand(2.4, 3.2), { drag: 0.8, fadeIn: 0.3, rot: Math.random() * 6.28 });
      }
    }
    if (palette === 'acid' && this.acidB) {
      for (let i = 0; i < 4; i++) {
        this.v.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize().multiplyScalar(rand(2, 5) * s);
        this.acidB.emit(p, this.v, C.acidTint, 1, s * rand(1.2, 2), s * 2, rand(0.35, 0.6), { drag: 3, rot: Math.random() * 6.28 });
      }
    }
    for (let i = 0; i < (this.boom && palette === 'fire' ? 4 : 10); i++) {
      this.v.set(rand(-1, 1), rand(-0.2, 1), rand(-1, 1)).normalize().multiplyScalar(rand(2, 6) * s * 0.5);
      this.w.copy(p).addScaledVector(this.v, 0.05);
      this.add.emit(this.w, this.v, i % 2 ? hot : deep, 0.95, s * rand(0.6, 1.1), s * 1.8, rand(0.35, 0.7), { tex: 0, drag: 3, fadeIn: 0.05 });
    }
    for (let i = 0; i < 24 + s * 4; i++) {
      this.v.set(rand(-1, 1), rand(-0.1, 1.3), rand(-1, 1)).normalize().multiplyScalar(rand(10, 26) * Math.sqrt(s));
      this.add.emit(p, this.v, hot, 1, rand(0.06, 0.14) * Math.sqrt(s), 0, rand(0.4, 1.0), { gravity: 16, stretch: 0.9, drag: 1.2 });
    }
    // 衝撃波のわっか
    if (this.shock) this.shock.emit(p, null, palette === 'fire' ? C.shockFire : C.acidTint, 0.9, s * 1.2, s * 26, 0.36, { rot: Math.random() * 6.28 });
    else this.add.emit(p, null, hot.clone().multiplyScalar(0.6), 0.8, s * 0.8, s * 22, 0.32, { tex: 2 });
    // 煙
    for (let i = 0; i < (this.puff && palette === 'fire' ? 2 : 6 + s); i++) {
      this.v.set(rand(-1, 1), rand(0.4, 1.4), rand(-1, 1)).multiplyScalar(rand(1, 3) * s * 0.4);
      this.w.copy(p).add(new THREE.Vector3(rand(-1, 1), rand(-0.5, 1), rand(-1, 1)).multiplyScalar(s * 0.4));
      this.norm.emit(this.w, this.v, C.smoke, 0.75, s * rand(0.9, 1.4), s * 0.9, rand(1.6, 2.6), { tex: 1, drag: 1.2, gravity: -0.8, fadeIn: 0.12, rotV: rand(-0.5, 0.5) });
    }
    for (let i = 0; i < 4 + s * 1.5; i++) {
      this.v.set(rand(-1, 1), rand(0.5, 1.6), rand(-1, 1)).multiplyScalar(rand(6, 14));
      this.debris.emit(p, this.v, rand(0.15, 0.45) * Math.sqrt(s), rand(1.5, 3), new THREE.Color().setHSL(0.05, 0.1, rand(0.08, 0.2)));
    }
    this.flashLight(p, palette === 'fire' ? '#ff8a3a' : '#c6ff2e', 40 * s, 0.35 + s * 0.03);
  }

  // ビルが崩れる：土ぼこりの雲・がれき
  collapseDust(base: THREE.Vector3, w: number, d: number, h: number, k: number) {
    // k：崩れの進み（毎フレーム呼ぶ。粒の数は少なめ）
    const n = 2;
    for (let i = 0; i < n; i++) {
      this.w.set(base.x + rand(-w / 2, w / 2), rand(0, Math.max(2, h * (1 - k) * 0.6)), base.z + rand(-d / 2, d / 2));
      this.v.set(rand(-4, 4), rand(1, 4), rand(-4, 4));
      this.norm.emit(this.w, this.v, C.dust, 0.55, rand(4, 7), 3.5, rand(2.2, 3.4), { tex: 1, drag: 0.9, gravity: -0.3, fadeIn: 0.15, rotV: rand(-0.4, 0.4) });
    }
    if (Math.random() < 0.6) {
      this.w.set(base.x + rand(-w / 2, w / 2), h * (1 - k * 0.8), base.z + rand(-d / 2, d / 2));
      this.v.set(rand(-6, 6), rand(0, 6), rand(-6, 6));
      this.debris.emit(this.w, this.v, rand(0.4, 1.2), rand(2, 3.5), new THREE.Color().setHSL(0.06, 0.08, rand(0.18, 0.32)));
    }
  }

  // 燃えている場所（常に）
  burn(p: THREE.Vector3, dt: number, scale = 1) {
    if (Math.random() < dt * 14 * scale) {
      this.w.copy(p).add(new THREE.Vector3(rand(-0.6, 0.6), 0, rand(-0.6, 0.6)).multiplyScalar(scale));
      this.v.set(rand(-0.4, 0.4), rand(2, 4), rand(-0.4, 0.4));
      this.add.emit(this.w, this.v, Math.random() < 0.5 ? C.fire : C.fireDeep, 0.8, rand(0.8, 1.5) * scale, -0.5, rand(0.4, 0.8), { tex: 0, drag: 1 });
    }
    if (Math.random() < dt * 5 * scale) {
      this.w.copy(p).add(new THREE.Vector3(0, 1.5 * scale, 0));
      this.v.set(rand(-0.6, 0.6) + 1.2, rand(2.5, 4), rand(-0.6, 0.6));
      this.norm.emit(this.w, this.v, C.smoke, 0.6, rand(1.5, 2.5) * scale, 2.2 * scale, rand(3.5, 5.5), { tex: 1, drag: 0.3, fadeIn: 0.1, rotV: rand(-0.3, 0.3) });
    }
  }

  // 酸の弾のしっぽ
  trail(p: THREE.Vector3, col = C.acid, size = 0.6) {
    this.add.emit(p, null, col, 0.7, size, -size, 0.25, { tex: 0 });
  }

  // ボムの衝撃波（プレイヤーのまわり）
  bombWave(p: THREE.Vector3) {
    for (let i = 0; i < 3; i++) this.add.emit(p, null, new THREE.Color(2.4, 2.0, 1.2), 0.9, 2 + i * 2, 90 + i * 30, 0.6 + i * 0.12, { tex: 2 });
    this.add.emit(p, null, C.white, 1, 10, 160, 0.3, { tex: 0 });
  }

  setLaser(on: boolean, from?: THREE.Vector3, to?: THREE.Vector3, width = 0.12, t = 0) {
    this.laser.visible = on;
    if (!on || !from || !to) return;
    this.laser.position.copy(from);
    this.laser.lookAt(to);
    const d = from.distanceTo(to);
    const wob = 1 + Math.sin(t * 60) * 0.25;
    this.laser.scale.set(width * wob, width * wob, d);
    this.laserMat.opacity = 0.75 + Math.random() * 0.25;
  }

  update(dt: number, eye?: THREE.Vector3) {
    if (eye) this.debris.eye = this.coins.eye = eye;
    this.add.update(dt);
    this.norm.update(dt);
    for (const q of this.extra()) q.update(dt);
    this.debris.update(dt);
    this.coins.update(dt);
    for (const s of this.lights) {
      s.t += dt;
      const k = Math.max(0, 1 - s.t / s.max);
      s.l.intensity = s.i * k * k;
    }
  }

  clear() {
    this.add.clear();
    this.norm.clear();
    for (const q of this.extra()) q.clear();
    this.debris.clear();
    this.coins.clear();
    this.laser.visible = false;
  }

  dispose() {
    this.add.dispose();
    this.norm.dispose();
    for (const q of this.extra()) q.dispose();
    this.debris.dispose();
    this.coins.dispose();
    this.own.forEach((x) => x.dispose());
  }
}
