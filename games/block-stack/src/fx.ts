// 演出：パーティクル（紙ふぶき・ほこり・キラキラ）、花火、パーフェクトの光の輪
import * as THREE from 'three';
import { glowTexture } from './world';

interface P {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  max: number;
  size: number;
  grav: number;
  drag: number;
}

const MAX = 500;

export class Fx {
  private mesh: THREE.InstancedMesh;
  private ps: P[] = [];
  private dummy = new THREE.Object3D();
  private col = new THREE.Color();
  private glowTex = glowTexture();
  // 花火（点の集まり）
  private bursts: { pts: THREE.Points; vel: Float32Array; t: number; max: number; mat: THREE.PointsMaterial }[] = [];
  private rings: { m: THREE.Mesh; t: number; max: number; mat: THREE.MeshBasicMaterial }[] = [];
  private ringGeo = new THREE.RingGeometry(0.85, 1, 48).rotateX(-Math.PI / 2);

  constructor(private scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(1, 1, 0.25);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.25 });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (let i = 0; i < MAX; i++) {
      this.ps.push({ alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0, max: 1, size: 0.1, grav: 0, drag: 0 });
      this.mesh.setColorAt(i, this.col.set('#ffffff'));
    }
    scene.add(this.mesh);
  }

  private spawn(pos: THREE.Vector3, vel: THREE.Vector3, color: string | THREE.Color, life: number, size: number, grav: number, drag = 0.5) {
    const i = this.ps.findIndex((p) => !p.alive);
    if (i < 0) return;
    const p = this.ps[i];
    p.alive = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    p.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
    p.life = 0;
    p.max = life;
    p.size = size;
    p.grav = grav;
    p.drag = drag;
    this.mesh.setColorAt(i, typeof color === 'string' ? this.col.set(color) : color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** ブロックが のったときの ほこり（左右に） */
  dust(x: number, y: number, w: number, d: number) {
    for (let i = 0; i < 18; i++) {
      const side = i % 2 ? 1 : -1;
      const z = (Math.random() - 0.5) * d;
      this.spawn(new THREE.Vector3(x + side * (w / 2) * Math.random(), y, z), new THREE.Vector3(side * (1 + Math.random() * 2), 0.5 + Math.random(), (Math.random() - 0.5) * 2), '#fff4dc', 0.5, 0.08 + Math.random() * 0.06, -2, 2.5);
    }
  }

  /** パーフェクトの キラキラ＋光の輪 */
  perfect(x: number, y: number, w: number, d: number, combo: number) {
    const cols = ['#FFE14F', '#FFFFFF', '#F7931A', '#5CF2FF'];
    const n = 24 + Math.min(combo, 8) * 6;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 3.5;
      this.spawn(new THREE.Vector3(x + (Math.random() - 0.5) * w, y + 0.05, (Math.random() - 0.5) * d), new THREE.Vector3(Math.cos(a) * sp, 3 + Math.random() * 5, Math.sin(a) * sp), cols[i % cols.length], 0.9 + Math.random() * 0.5, 0.12 + Math.random() * 0.08, -9, 0.8);
    }
    this.ring(x, y + 0.03, Math.max(w, d) * 0.75, combo >= 2 ? '#FFE14F' : '#ffffff');
  }

  ring(x: number, y: number, r: number, color: string) {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.position.set(x, y, 0);
    m.scale.setScalar(r);
    this.scene.add(m);
    this.rings.push({ m, t: 0, max: 0.55, mat });
  }

  /** 紙ふぶき（節目・おわり） */
  confetti(center: THREE.Vector3, n = 120) {
    const cols = ['#FF4D5E', '#FFE14F', '#3DDC84', '#5CB8FF', '#F7931A', '#FF6FD0'];
    for (let i = 0; i < n; i++) {
      this.spawn(
        new THREE.Vector3(center.x + (Math.random() - 0.5) * 14, center.y + 6 + Math.random() * 4, center.z + (Math.random() - 0.5) * 6),
        new THREE.Vector3((Math.random() - 0.5) * 3, -1 - Math.random() * 2, (Math.random() - 0.5) * 2),
        cols[i % cols.length],
        3 + Math.random() * 1.5,
        0.14 + Math.random() * 0.08,
        -1.5,
        0.4,
      );
    }
  }

  /** 花火を1発 */
  firework(pos: THREE.Vector3, color?: THREE.Color) {
    const n = 160;
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    const cols = new Float32Array(n * 3);
    const base = color ?? new THREE.Color().setHSL(Math.random(), 0.9, 0.6);
    const c2 = new THREE.Color().setHSL((base.getHSL({ h: 0, s: 0, l: 0 }).h + 0.15) % 1, 0.9, 0.7);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).normalize().multiplyScalar(5 + Math.random() * 3);
      p.set([pos.x, pos.y, pos.z], i * 3);
      vel.set([v.x, v.y, v.z], i * 3);
      const c = i % 3 ? base : c2;
      cols.set([c.r * 2, c.g * 2, c.b * 2], i * 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const mat = new THREE.PointsMaterial({ size: 0.7, map: this.glowTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.bursts.push({ pts, vel, t: 0, max: 1.6, mat });
  }

  update(dt: number) {
    let n = 0;
    for (let i = 0; i < MAX; i++) {
      const p = this.ps[i];
      if (!p.alive) continue;
      p.life += dt;
      if (p.life >= p.max) {
        p.alive = false;
        continue;
      }
      p.vel.y += p.grav * dt;
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      p.rot.addScaledVector(p.spin, dt);
      const k = 1 - p.life / p.max;
      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(p.rot.x, p.rot.y, p.rot.z);
      this.dummy.scale.setScalar(p.size * Math.min(1, k * 3));
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      n = i + 1;
    }
    // 使っていない番号は見えないように
    for (let i = 0; i < n; i++) {
      if (!this.ps[i].alive) {
        this.dummy.scale.setScalar(0);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this.dummy.matrix);
      }
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      const pos = b.pts.geometry.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const drag = Math.exp(-2.2 * dt);
      for (let k = 0; k < b.vel.length; k += 3) {
        b.vel[k] *= drag;
        b.vel[k + 1] = b.vel[k + 1] * drag - 3 * dt;
        b.vel[k + 2] *= drag;
        arr[k] += b.vel[k] * dt;
        arr[k + 1] += b.vel[k + 1] * dt;
        arr[k + 2] += b.vel[k + 2] * dt;
      }
      pos.needsUpdate = true;
      b.mat.opacity = Math.max(0, 1 - Math.pow(b.t / b.max, 2));
      if (b.t >= b.max) {
        this.scene.remove(b.pts);
        b.pts.geometry.dispose();
        b.mat.dispose();
        this.bursts.splice(i, 1);
      }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = r.t / r.max;
      r.m.scale.multiplyScalar(1 + dt * 3.2);
      r.mat.opacity = Math.max(0, 1 - k);
      if (k >= 1) {
        this.scene.remove(r.m);
        r.mat.dispose();
        this.rings.splice(i, 1);
      }
    }
  }

  clear() {
    this.ps.forEach((p) => (p.alive = false));
    this.mesh.count = 0;
    for (const b of this.bursts) {
      this.scene.remove(b.pts);
      b.pts.geometry.dispose();
      b.mat.dispose();
    }
    this.bursts = [];
    for (const r of this.rings) {
      this.scene.remove(r.m);
      r.mat.dispose();
    }
    this.rings = [];
  }

  dispose() {
    this.clear();
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
    this.glowTex.dispose();
    this.ringGeo.dispose();
  }
}
