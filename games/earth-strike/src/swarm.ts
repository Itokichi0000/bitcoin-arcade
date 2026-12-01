// 地面を走る虫型の宇宙人（群れ）。InstancedMesh 1回の描画で 140 体まで。
// 形（手続き生成）：黒曜石のような殻を重ねた胴、殻のすき間が酸の黄緑に光る、頭に さんご色の目が6つ、
// 前の2本は鎌（かま）、うしろの4本で走る。足の動き・噛みつき・やられは頂点シェーダーで動かす（ボーンなし）。
//
// アートチームの GLB（manifest.bug.url）が来たら：最初のメッシュの形を取り出して同じ InstancedMesh で使う。
// そのときは足の区別がないので「低い頂点ほど左右にゆれる」汎用の走り方になる（aLeg = -1）。
import * as THREE from 'three';
import { vatMaterial, vatDepthMaterial, type VatBake } from './vat';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUG_BITE_GRACE, ENEMY, clamp } from './rules';

export type BugState = 'run' | 'drop' | 'leap' | 'retreat' | 'dead' | 'off';

export interface Bug {
  i: number;
  elite: boolean;
  state: BugState;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  heading: number;
  hp: number;
  maxHp: number;
  speed: number;
  phase: number; // 足の位相
  t: number; // 今の状態になってからの秒
  flash: number;
  attack: number; // 鎌をふり上げる 0..1
  weave: number; // 左右にゆれる位相
  weaveAmp: number;
  laneX: number; // ねらう横の位置（プレイヤーのまわりに散らばる）
  spitT: number; // 酸をはくまでの秒（-1＝はかない）
  dropFrom: THREE.Vector3 | null; // 屋上から飛びおりる（着地点）
  dropStart: THREE.Vector3;
  scale: number;
  radius: number;
  bit: boolean;
}

export interface SwarmEvents {
  bite: (b: Bug, dmg: number) => void;
  spit: (b: Bug, from: THREE.Vector3) => void;
  land: (b: Bug) => void;
}

// ---- 形 ----
interface Part {
  geo: THREE.BufferGeometry;
  leg: number;
  hip: THREE.Vector3;
  glow: number;
  col: THREE.Color;
}

function part(geo: THREE.BufferGeometry, m: THREE.Matrix4, leg: number, hip: THREE.Vector3, glow: number, col: THREE.Color): Part {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(m);
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  return { geo: g, leg, hip, glow, col };
}

const M = (p: [number, number, number], r: [number, number, number] = [0, 0, 0], s: [number, number, number] = [1, 1, 1]) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r, 'YXZ')), new THREE.Vector3(...s));

// 2点を結ぶ細長い円すい台
function limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg = 5) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, false);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return { g, m: new THREE.Matrix4().compose(a, q, new THREE.Vector3(1, 1, 1)) };
}

export function buildBugGeometry(): THREE.BufferGeometry {
  const parts: Part[] = [];
  const O = new THREE.Vector3();
  const shell = new THREE.Color('#1b191c');
  const shell2 = new THREE.Color('#2a2427');
  const belly = new THREE.Color('#57463c');
  const leg = new THREE.Color('#1d1a1c');
  // 腹（うしろ）：殻3枚＋すき間の光る帯
  parts.push(part(new THREE.SphereGeometry(1, 10, 7), M([0, 0.95, -0.9], [0.12, 0, 0], [0.88, 0.6, 1.12]), 0, O, 0, belly));
  for (let k = 0; k < 3; k++) {
    const z = -0.45 - k * 0.38;
    const s = 1 - k * 0.12;
    parts.push(part(new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI * 0.5), M([0, 1.12 - k * 0.04, z], [0.25 + k * 0.08, 0, 0], [0.92 * s, 0.5 * s, 0.5]), 0, O, 0, k % 2 ? shell2 : shell));
    parts.push(part(new THREE.TorusGeometry(0.62 * s, 0.035, 4, 14, Math.PI), M([0, 1.1 - k * 0.04, z - 0.24], [0, 0, 0], [1.25, 0.75, 1]), 0, O, 1, shell));
  }
  // 背中のとげ（先が光る）
  for (let k = 0; k < 3; k++) {
    parts.push(part(new THREE.ConeGeometry(0.08, 0.42, 5), M([0, 1.42 - k * 0.1, -0.35 - k * 0.4], [-0.5, 0, 0]), 0, O, k === 0 ? 1 : 0, shell2));
  }
  // 胸
  parts.push(part(new THREE.SphereGeometry(1, 9, 7), M([0, 0.98, 0.15], [0, 0, 0], [0.6, 0.5, 0.58]), 0, O, 0, shell2));
  // 頭（低く前へつきだす）
  parts.push(part(new THREE.SphereGeometry(1, 9, 7), M([0, 0.9, 0.78], [0.35, 0, 0], [0.44, 0.34, 0.5]), 0, O, 0, shell));
  // 目：6つ（2列）
  const eyes: [number, number, number, number][] = [
    [0.14, 0.99, 1.0, 0.075],
    [-0.14, 0.99, 1.0, 0.075],
    [0.25, 0.94, 0.9, 0.06],
    [-0.25, 0.94, 0.9, 0.06],
    [0.08, 1.08, 0.92, 0.05],
    [-0.08, 1.08, 0.92, 0.05],
  ];
  for (const [x, y, z, r] of eyes) parts.push(part(new THREE.SphereGeometry(r, 6, 4), M([x, y, z]), 0, O, 2, shell));
  // あご
  for (const s of [-1, 1]) {
    parts.push(part(new THREE.ConeGeometry(0.06, 0.4, 4), M([s * 0.13, 0.72, 1.08], [1.9, s * -0.4, 0]), 0, O, 0, shell2));
  }
  // 鎌（leg 1,2）：肩 → ひじ（上）→ 刃（前下へ）
  for (const s of [-1, 1]) {
    const id = s < 0 ? 1 : 2;
    const hip = new THREE.Vector3(s * 0.32, 1.05, 0.38);
    const elbow = new THREE.Vector3(s * 0.55, 1.75, 0.6);
    const tip = new THREE.Vector3(s * 0.48, 1.05, 1.45);
    const a = limb(hip, elbow, 0.12, 0.09);
    parts.push(part(a.g, a.m, id, hip, 0, leg));
    const b = limb(elbow, tip, 0.08, 0.015, 4);
    parts.push(part(b.g, b.m, id, hip, 0, shell2));
    // 刃のふちが光る
    const c = limb(elbow.clone().add(new THREE.Vector3(0, -0.05, 0.05)), tip.clone().add(new THREE.Vector3(0, -0.04, 0)), 0.03, 0.01, 3);
    parts.push(part(c.g, c.m, id, hip, 1, shell2));
  }
  // 走る足（leg 3..6）：腰 → ひざ（高く）→ 地面
  const legs: [number, number, number][] = [
    [-1, 0.1, 3],
    [1, 0.1, 4],
    [-1, -0.45, 5],
    [1, -0.45, 6],
  ];
  for (const [s, z, id] of legs) {
    const hip = new THREE.Vector3(s * 0.38, 0.95, z);
    const knee = new THREE.Vector3(s * 1.1, 1.45, z + (z > 0 ? 0.25 : -0.2));
    const foot = new THREE.Vector3(s * 1.45, 0.02, z + (z > 0 ? 0.55 : -0.5));
    const a = limb(hip, knee, 0.12, 0.08);
    parts.push(part(a.g, a.m, id, hip, 0, leg));
    const b = limb(knee, foot, 0.08, 0.02, 4);
    parts.push(part(b.g, b.m, id, hip, 0, leg));
    parts.push(part(new THREE.SphereGeometry(0.075, 5, 3), M([knee.x, knee.y, knee.z]), id, hip, 1, leg));
  }
  const geos = parts.map((p) => {
    const n = p.geo.attributes.position.count;
    const legA = new Float32Array(n).fill(p.leg);
    const hipA = new Float32Array(n * 3);
    const glowA = new Float32Array(n).fill(p.glow);
    const colA = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      hipA.set([p.hip.x, p.hip.y, p.hip.z], i * 3);
      colA.set([p.col.r, p.col.g, p.col.b], i * 3);
    }
    p.geo.setAttribute('aLeg', new THREE.BufferAttribute(legA, 1));
    p.geo.setAttribute('aHip', new THREE.BufferAttribute(hipA, 3));
    p.geo.setAttribute('aGlow', new THREE.BufferAttribute(glowA, 1));
    p.geo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    return p.geo;
  });
  const out = mergeGeometries(geos, false)!;
  geos.forEach((g) => g.dispose());
  out.computeBoundingSphere();
  return out;
}

// GLB のメッシュを、この InstancedMesh で使える形に（足の区別なし＝aLeg -1）
export function adaptExternalGeometry(src: THREE.BufferGeometry, scale: number, emissiveMask?: Float32Array): THREE.BufferGeometry {
  const g = (src.index ? src.toNonIndexed() : src.clone()) as THREE.BufferGeometry;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  g.scale(scale, scale, scale);
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  g.translate(0, -bb.min.y, 0);
  const n = g.attributes.position.count;
  g.setAttribute('aLeg', new THREE.BufferAttribute(new Float32Array(n).fill(-1), 1));
  g.setAttribute('aHip', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aGlow', new THREE.BufferAttribute(emissiveMask ?? new Float32Array(n), 1));
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.7), 3));
  if (!g.attributes.normal) g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

function bugMaterial(uTime: { value: number }) {
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.38,
    metalness: 0.15,
    clearcoat: 0.6,
    clearcoatRoughness: 0.3,
    iridescence: 0.7,
    iridescenceIOR: 1.8,
    envMapIntensity: 0.45,
  });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        attribute float aLeg; attribute vec3 aHip; attribute float aGlow;
        attribute vec4 aAnim; // x=足の位相 y=鎌 z=光る w=やられ
        varying float vGlow; varying float vFlash; varying float vDie; varying float vEyeK; varying vec3 vLp;
        mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
        mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }
        mat3 rotZ(float a){ float c=cos(a), s=sin(a); return mat3(c,s,0., -s,c,0., 0.,0.,1.); }`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGlow = aGlow; vFlash = aAnim.z; vDie = aAnim.w; vEyeK = step(1.5, aGlow); vLp = position;
        float ph = aAnim.x; float atk = aAnim.y; float die = aAnim.w;
        if (aLeg > 2.5) {
          // 走る足：対角の足が同時に動く（3と6、4と5）
          float off = (aLeg == 3.0 || aLeg == 6.0) ? 0.0 : 3.14159;
          float sw = sin(ph + off) * 0.5 * (1.0 - die);
          float lift = max(0.0, cos(ph + off)) * 0.35 * (1.0 - die);
          vec3 r = transformed - aHip;
          float side = sign(aHip.x);
          r = rotY(sw * side) * r;
          r = rotZ(side * (lift - die * 1.4)) * r;
          transformed = aHip + r;
        } else if (aLeg > 0.5) {
          // 鎌：ふだんは小さくゆれる。噛みつくとき大きく振り下ろす
          vec3 r = transformed - aHip;
          float a = -0.35 + sin(uTime * 5.0 + aHip.x * 3.0) * 0.08 - atk * 1.0 + atk * atk * 2.2 + die * 1.2;
          r = rotX(a) * r;
          transformed = aHip + r;
        } else if (aLeg < -0.5) {
          // 外部モデル：低い頂点ほど左右にゆれる
          float low = 1.0 - smoothstep(0.0, 0.9, transformed.y);
          transformed.x += sin(ph + transformed.z * 4.0) * 0.18 * low * (1.0 - die);
          transformed.y += max(0.0, cos(ph + transformed.z * 4.0)) * 0.12 * low * (1.0 - die);
        }
        // 胴の上下ゆれ・噛みつきの前のめり
        if (aLeg < 0.5) {
          transformed.y += sin(ph * 2.0) * 0.05 * (1.0 - die);
        }
        transformed = rotX(-atk * 0.35) * (transformed - vec3(0.0, 0.9, 0.0)) + vec3(0.0, 0.9, 0.0);
        // やられ：つぶれて、ひっくり返りかける
        transformed.y *= 1.0 - die * 0.55;
        transformed.x *= 1.0 + die * 0.25;`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime; varying float vGlow; varying float vFlash; varying float vDie; varying float vEyeK; varying vec3 vLp;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float seam = step(0.5, vGlow) * (1.0 - vEyeK);
          float pulse = 0.75 + 0.35 * sin(uTime * 6.0 + gl_FragCoord.x * 0.02);
          totalEmissiveRadiance += vec3(0.78, 1.0, 0.18) * seam * 2.4 * pulse * (1.0 - vDie * 0.85);
          totalEmissiveRadiance += vec3(1.0, 0.31, 0.43) * vEyeK * 1.7 * (1.0 - vDie);
          // 殻のすじ（背中の上だけ、前後に流れる光）
          float band = smoothstep(0.86, 0.97, fract(vLp.z * 2.3 + 0.15)) * step(1.02, vLp.y) * step(vLp.z, 0.2) * (1.0 - vEyeK);
          totalEmissiveRadiance += vec3(0.78, 1.0, 0.18) * band * 1.6 * (0.7 + 0.5 * sin(uTime * 5.0 - vLp.z * 6.0)) * (1.0 - vDie);
          // ふちの光（シルエットを夕日と酸の色で）
          float rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0);
          totalEmissiveRadiance += (vec3(1.0, 0.45, 0.16) * 0.3 + vec3(0.5, 0.8, 0.1) * 0.22) * rim * (1.0 - vDie * 0.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), vFlash * 0.7);
          totalEmissiveRadiance += vec3(1.0, 0.95, 0.85) * vFlash * 1.6;
          diffuseColor.rgb *= 1.0 - vDie * 0.5;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'es-bug';
  return mat;
}

export const SWARM_MAX = 150;
const ELITE_MAX = 16;

export interface SwarmArt {
  bug: VatBake;
  elite: VatBake | null;
  emissive: number;
}

export class Swarm {
  mesh: THREE.InstancedMesh;
  /** アートの GLB（VAT）を使うときのエリート用 */
  private meshE: THREE.InstancedMesh | null = null;
  private animE: THREE.InstancedBufferAttribute | null = null;
  private vat = false;
  private eliteScale = 1.9;
  private extra: { dispose(): void }[] = [];
  bugs: Bug[] = [];
  private anim: THREE.InstancedBufferAttribute;
  private geo: THREE.BufferGeometry;
  private mat: THREE.MeshPhysicalMaterial;
  private uTime = { value: 0 };
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();
  private tmp = new THREE.Vector3();
  grace = false;
  spitOn = false;
  aliveCount = 0;
  private eliteCol = new THREE.Color('#ff9a80');
  private normalCol = new THREE.Color('#ffffff');

  constructor(scene: THREE.Scene, external?: THREE.BufferGeometry | null, art?: SwarmArt | null) {
    this.anim = new THREE.InstancedBufferAttribute(new Float32Array(SWARM_MAX * 4), 4);
    this.anim.setUsage(THREE.DynamicDrawUsage);
    if (art) {
      // アートの虫（スキンつき GLB を VAT にして InstancedMesh で描く）
      this.vat = true;
      this.geo = art.bug.geo;
      this.geo.setAttribute('aAnim', this.anim);
      this.mat = vatMaterial(art.bug, art.emissive, this.uTime) as unknown as THREE.MeshPhysicalMaterial;
      this.mesh = new THREE.InstancedMesh(this.geo, this.mat, SWARM_MAX);
      this.mesh.customDepthMaterial = vatDepthMaterial(art.bug);
      this.extra.push(this.mesh.customDepthMaterial);
      const eb = art.elite ?? art.bug;
      const eGeo = art.elite ? art.elite.geo : art.bug.geo.clone();
      this.animE = new THREE.InstancedBufferAttribute(new Float32Array(ELITE_MAX * 4), 4);
      this.animE.setUsage(THREE.DynamicDrawUsage);
      eGeo.setAttribute('aAnim', this.animE);
      const eMat = art.elite ? vatMaterial(art.elite, art.emissive * 1.1, this.uTime) : this.mat;
      this.meshE = new THREE.InstancedMesh(eGeo, eMat, ELITE_MAX);
      this.meshE.customDepthMaterial = vatDepthMaterial(eb);
      this.extra.push(eGeo, this.meshE.customDepthMaterial, this.meshE);
      if (eMat !== this.mat) this.extra.push(eMat);
      this.eliteScale = art.elite ? 1.45 * 1.12 : 1.6;
      for (const m of [this.mesh, this.meshE]) {
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.frustumCulled = false;
        m.castShadow = true;
        m.receiveShadow = true;
        m.count = 0;
      }
      scene.add(this.meshE);
    } else {
      this.geo = external ?? buildBugGeometry();
      this.geo.setAttribute('aAnim', this.anim);
      this.mat = bugMaterial(this.uTime);
      this.mesh = new THREE.InstancedMesh(this.geo, this.mat, SWARM_MAX);
    }
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < SWARM_MAX; i++) {
      this.bugs.push({
        i,
        elite: false,
        state: 'off',
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        heading: 0,
        hp: 1,
        maxHp: 1,
        speed: 8,
        phase: 0,
        t: 0,
        flash: 0,
        attack: 0,
        weave: 0,
        weaveAmp: 0,
        laneX: 0,
        spitT: -1,
        dropFrom: null,
        dropStart: new THREE.Vector3(),
        scale: 1,
        radius: 1,
        bit: false,
      });
      if (!this.vat) this.mesh.setColorAt(i, this.normalCol);
    }
    scene.add(this.mesh);
  }

  spawn(elite: boolean, at: THREE.Vector3, opts: { drop?: THREE.Vector3; laneX?: number } = {}): Bug | null {
    if (elite && this.vat && this.bugs.filter((x) => x.elite && x.state !== 'off').length >= ELITE_MAX) elite = false;
    const b = this.bugs.find((x) => x.state === 'off');
    if (!b) return null;
    const cfg = elite ? ENEMY.elite : ENEMY.bug;
    b.elite = elite;
    b.state = opts.drop ? 'drop' : 'run';
    b.pos.copy(opts.drop ?? at);
    b.dropFrom = opts.drop ? at.clone() : null; // drop のとき at は着地点
    if (opts.drop) b.dropStart.copy(opts.drop);
    b.vel.set(0, 0, 0);
    b.hp = b.maxHp = cfg.hp;
    b.speed = cfg.speed[0] + Math.random() * (cfg.speed[1] - cfg.speed[0]);
    b.phase = Math.random() * 6.28;
    b.t = 0;
    b.flash = 0;
    b.attack = 0;
    b.weave = Math.random() * 6.28;
    b.weaveAmp = elite ? 0.3 : 0.6 + Math.random() * 1.2;
    b.laneX = opts.laneX ?? (Math.random() - 0.5) * 7;
    b.spitT = !elite && this.spitOn && Math.random() < 0.16 ? 1.5 + Math.random() * 2 : -1;
    b.scale = elite ? this.eliteScale : 0.92 + Math.random() * 0.18;
    b.radius = cfg.radius;
    b.bit = false;
    if (!this.vat) {
      this.mesh.setColorAt(b.i, elite ? this.eliteCol : this.normalCol);
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
    return b;
  }

  // 中心（当たり判定に使う位置）
  center(b: Bug, out: THREE.Vector3) {
    return out.set(b.pos.x, b.pos.y + 0.95 * b.scale, b.pos.z);
  }

  hit(b: Bug, dmg: number): boolean {
    if (b.state === 'dead' || b.state === 'off') return false;
    b.hp -= dmg;
    b.flash = 1;
    if (b.hp <= 0) {
      b.state = 'dead';
      b.t = 0;
      return true;
    }
    return false;
  }

  // 逃げる（地点の時間切れ）
  retreatAll() {
    for (const b of this.bugs) if (b.state === 'run' || b.state === 'leap' || b.state === 'drop') this.retreat(b);
  }
  private retreat(b: Bug) {
    b.state = 'retreat';
    b.t = 0;
  }

  clear() {
    for (const b of this.bugs) b.state = 'off';
  }

  update(dt: number, time: number, player: THREE.Vector3, forward: THREE.Vector3, ev: SwarmEvents) {
    this.uTime.value = time;
    let n = 0;
    let nE = 0;
    this.aliveCount = 0;
    const rightX = -forward.z;
    const rightZ = forward.x;
    for (const b of this.bugs) {
      if (b.state === 'off') continue;
      b.t += dt;
      b.flash = Math.max(0, b.flash - dt * 7);
      if (b.state !== 'dead') this.aliveCount++;
      // ねらう場所：プレイヤーの前 2m、横に散らばる
      const tx = player.x + forward.x * 2.2 + rightX * b.laneX * 0.4;
      const tz = player.z + forward.z * 2.2 + rightZ * b.laneX * 0.4;
      if (b.state === 'drop') {
        // 屋上から飛びおりる（放物線）
        const k = clamp(b.t / 1.0, 0, 1);
        const land = b.dropFrom!;
        const st = b.dropStart;
        b.pos.x = st.x + (land.x - st.x) * k;
        b.pos.z = st.z + (land.z - st.z) * k;
        b.pos.y = st.y * (1 - k * k) + Math.sin(k * Math.PI) * 3;
        b.heading = Math.atan2(land.x - st.x, land.z - st.z);
        b.phase += dt * 10;
        if (k >= 1) {
          b.pos.y = 0;
          b.state = 'run';
          b.t = 0;
          ev.land(b);
        }
      } else if (b.state === 'run') {
        const dx = tx - b.pos.x;
        const dz = tz - b.pos.z;
        const dist = Math.hypot(dx, dz);
        b.weave += dt * (2.2 + b.weaveAmp);
        const ux = dx / (dist || 1);
        const uz = dz / (dist || 1);
        const w = Math.sin(b.weave) * b.weaveAmp * clamp(dist / 20, 0, 1);
        const sp = b.speed * (dist < 10 ? 0.8 : 1);
        b.vel.set((ux + -uz * w * 0.5) * sp, 0, (uz + ux * w * 0.5) * sp);
        b.pos.addScaledVector(b.vel, dt);
        b.heading = Math.atan2(b.vel.x, b.vel.z);
        b.phase += dt * sp * 1.6;
        // 酸をはく（中くらいの距離で一度だけ）
        if (b.spitT > 0 && dist < 30 && dist > 10) {
          b.spitT -= dt;
          if (b.spitT <= 0) {
            b.spitT = -1;
            b.attack = 1;
            ev.spit(b, this.center(b, new THREE.Vector3()));
          }
        }
        b.attack = Math.max(0, b.attack - dt * 2);
        if (dist < 2.4 + b.scale * 0.6) {
          b.state = 'leap';
          b.t = 0;
        }
      } else if (b.state === 'leap') {
        // 飛びかかる → 噛みつく → うしろへ跳ねて消える
        b.attack = clamp(b.t / 0.35, 0, 1);
        b.heading = Math.atan2(player.x - b.pos.x, player.z - b.pos.z);
        b.pos.y = Math.sin(clamp(b.t / 0.5, 0, 1) * Math.PI) * 1.6;
        if (b.t > 0.32 && !b.bit) {
          b.bit = true;
          const cfg = b.elite ? ENEMY.elite : ENEMY.bug;
          ev.bite(b, this.grace ? BUG_BITE_GRACE : cfg.bite);
        }
        if (b.t > 0.55) this.retreat(b);
      } else if (b.state === 'retreat') {
        // 横の暗がりへ走り去る（だんだん沈む）
        const away = b.pos.x >= player.x ? 1 : -1;
        b.vel.set(away * 9 - forward.x * 4, 0, -forward.z * 4 + rightZ * away * 2);
        b.pos.addScaledVector(b.vel, dt);
        b.heading = Math.atan2(b.vel.x, b.vel.z);
        b.phase += dt * 14;
        b.attack = Math.max(0, b.attack - dt * 3);
        if (b.t > 0.6) b.pos.y -= dt * 3;
        if (b.t > 1.6) b.state = 'off';
      } else if (b.state === 'dead') {
        if (b.t > 0.9) {
          b.pos.y -= dt * 2.5;
          if (b.t > 1.5) b.state = 'off';
        }
      }
      // 描く
      if (this.vat && this.meshE && this.animE) {
        this.e.set(0, b.heading, 0);
        this.q.setFromEuler(this.e);
        this.s.setScalar(b.scale * (1 + b.flash * 0.06));
        this.m4.compose(b.pos, this.q, this.s);
        const dieT = b.state === 'dead' ? clamp(b.t / 1.0, 0, 1) : -1;
        const loops = b.phase / (1.6 * 2.4);
        if (b.elite) {
          this.meshE.setMatrixAt(nE, this.m4);
          this.animE.setXYZW(nE, loops, b.attack, b.flash, dieT);
          nE++;
        } else {
          this.mesh.setMatrixAt(n, this.m4);
          this.anim.setXYZW(n, loops, b.attack, b.flash, dieT);
          n++;
        }
        continue;
      }
      const die = b.state === 'dead' ? clamp(b.t / 0.25, 0, 1) : 0;
      this.e.set(die * 0.3, b.heading, die * 0.6 * (b.i % 2 ? 1 : -1));
      this.q.setFromEuler(this.e);
      this.s.setScalar(b.scale * (1 + b.flash * 0.08));
      this.m4.compose(b.pos, this.q, this.s);
      // 配列の前から詰めて描く（count を減らせる）
      this.mesh.setMatrixAt(n, this.m4);
      this.anim.setXYZW(n, b.phase, b.attack, b.flash, die);
      if (this.mesh.instanceColor) {
        const c = b.elite ? this.eliteCol : this.normalCol;
        this.mesh.instanceColor.setXYZ(n, c.r, c.g, c.b);
      }
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.anim.needsUpdate = true;
    if (this.meshE && this.animE) {
      this.meshE.count = nE;
      this.meshE.instanceMatrix.needsUpdate = true;
      this.animE.needsUpdate = true;
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
    for (const x of this.extra) x.dispose();
  }
}
