// エフェクト：火花（1回の描画でまとめる Points）、破片とコイン（InstancedMesh）、爆発のスプライト、稲妻ビーム、爆発の光。
// すべて最初に作ってプールで使い回す（プレイ中に new しない）。
import * as THREE from 'three';

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const BLACK = new THREE.Color(0, 0, 0);

// ---------- 火花 ----------
class Sparks {
  points: THREE.Points;
  private geo = new THREE.BufferGeometry();
  private mat: THREE.ShaderMaterial;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private base: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private max: Float32Array;
  private s0: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private next = 0;
  private alive = 0;

  constructor(private n: number) {
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.base = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.s0 = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.drag = new Float32Array(n);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: /* glsl */ `
        attribute vec3 aColor; attribute float aSize; uniform float uScale; varying vec3 vColor;
        void main(){ vColor = aColor; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = min(240.0, aSize * uScale / max(0.5, -mv.z)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main(){ vec2 c = gl_PointCoord - 0.5; float d = length(c); float a = smoothstep(0.5, 0.0, d);
          a = a * a + smoothstep(0.18, 0.0, d); gl_FragColor = vec4(vColor * a, 1.0); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
  }

  setScale(s: number) {
    this.mat.uniforms.uScale.value = s;
  }

  emit(at: THREE.Vector3, count: number, speed: number, color: THREE.Color, size: number, life: number, grav = 14, drag = 2.5, spread = 1) {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      const j = i * 3;
      this.pos[j] = at.x;
      this.pos[j + 1] = at.y;
      this.pos[j + 2] = at.z;
      // 球面上にばらまく
      const u = rand(-1, 1);
      const th = rand(0, Math.PI * 2);
      const r = Math.sqrt(1 - u * u);
      const sp = speed * rand(0.35, 1);
      this.vel[j] = r * Math.cos(th) * sp * spread;
      this.vel[j + 1] = u * sp + speed * 0.15;
      this.vel[j + 2] = r * Math.sin(th) * sp * spread;
      const tint = rand(0.75, 1.25);
      this.base[j] = color.r * tint;
      this.base[j + 1] = color.g * tint;
      this.base[j + 2] = color.b * tint;
      this.life[i] = this.max[i] = life * rand(0.6, 1.2);
      this.s0[i] = size * rand(0.6, 1.3);
      this.grav[i] = grav;
      this.drag[i] = drag;
    }
    this.alive = this.n;
  }

  // 動かない火花（ビームの残光など）
  dot(at: THREE.Vector3, color: THREE.Color, size: number, life: number) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const j = i * 3;
    this.pos[j] = at.x;
    this.pos[j + 1] = at.y;
    this.pos[j + 2] = at.z;
    this.vel[j] = rand(-0.4, 0.4);
    this.vel[j + 1] = rand(0, 0.8);
    this.vel[j + 2] = rand(-0.4, 0.4);
    this.base[j] = color.r;
    this.base[j + 1] = color.g;
    this.base[j + 2] = color.b;
    this.life[i] = this.max[i] = life;
    this.s0[i] = size;
    this.grav[i] = 0;
    this.drag[i] = 1;
    this.alive = this.n;
  }

  update(dt: number) {
    if (this.alive === 0) return;
    let any = 0;
    for (let i = 0; i < this.n; i++) {
      const j = i * 3;
      if (this.life[i] <= 0) {
        if (this.size[i] !== 0) {
          this.size[i] = 0;
          any++;
        }
        continue;
      }
      any++;
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.max[i]);
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[j] *= dr;
      this.vel[j + 1] = this.vel[j + 1] * dr - this.grav[i] * dt;
      this.vel[j + 2] *= dr;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      const f = k * k;
      this.col[j] = this.base[j] * f;
      this.col[j + 1] = this.base[j + 1] * f;
      this.col[j + 2] = this.base[j + 2] * f;
      this.size[i] = this.s0[i] * (0.4 + 0.6 * k);
    }
    if (any === 0) this.alive = 0;
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.size.fill(0);
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ---------- 破片とコイン ----------
class Chunks {
  mesh: THREE.InstancedMesh;
  private pos: THREE.Vector3[] = [];
  private vel: THREE.Vector3[] = [];
  private rot: THREE.Euler[] = [];
  private spin: THREE.Vector3[] = [];
  private life: number[] = [];
  private size: number[] = [];
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private dirty = true;

  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, private n: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < n; i++) {
      this.pos.push(new THREE.Vector3());
      this.vel.push(new THREE.Vector3());
      this.rot.push(new THREE.Euler());
      this.spin.push(new THREE.Vector3());
      this.life.push(0);
      this.size.push(0);
      this.mesh.setColorAt(i, new THREE.Color('#ffffff'));
      this.m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, this.m);
    }
  }

  emit(at: THREE.Vector3, count: number, speed: number, size: number, color?: THREE.Color) {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.n;
      this.pos[i].copy(at);
      this.vel[i].set(rand(-1, 1), rand(-0.2, 1.3), rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.4, 1));
      this.rot[i].set(rand(0, 6), rand(0, 6), rand(0, 6));
      this.spin[i].set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
      this.life[i] = rand(0.9, 1.6);
      this.size[i] = size * rand(0.6, 1.3);
      if (color) this.mesh.setColorAt(i, color);
    }
    if (color && this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.dirty = true;
  }

  update(dt: number) {
    if (!this.dirty) return;
    let any = false;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      this.vel[i].y -= 22 * dt;
      this.pos[i].addScaledVector(this.vel[i], dt);
      this.rot[i].x += this.spin[i].x * dt;
      this.rot[i].y += this.spin[i].y * dt;
      this.rot[i].z += this.spin[i].z * dt;
      const sc = this.life[i] > 0 ? this.size[i] * Math.min(1, this.life[i] * 3) : 0;
      this.q.setFromEuler(this.rot[i]);
      this.s.setScalar(sc);
      this.m.compose(this.pos[i], this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!any) this.dirty = false;
  }

  clear() {
    for (let i = 0; i < this.n; i++) {
      this.life[i] = 0;
      this.m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------- 爆発のスプライト ----------
interface Puff {
  s: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  life: number;
  max: number;
  s0: number;
  s1: number;
  vel: THREE.Vector3;
  c0: THREE.Color;
  c1: THREE.Color;
  a0: number;
  spin: number;
}

// ---------- ビーム ----------
interface Seg {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  max: number;
  w: number;
}

export class Fx {
  group = new THREE.Group();
  sparks = new Sparks(900);
  private debris: Chunks;
  private coins: Chunks;
  private puffs: Puff[] = [];
  private segs: Seg[] = [];
  private light = new THREE.PointLight('#ffb060', 0, 90, 1.6);
  private lightLife = 0;
  private lightMax = 1;
  private lightPeak = 0;
  private own: { dispose(): void }[] = [];
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private jit = new THREE.Vector3();
  private from2 = new THREE.Vector3();
  private c = new THREE.Color();
  private c2 = new THREE.Color();
  eye = new THREE.Vector3();

  constructor(scene: THREE.Scene, glow: THREE.Texture) {
    scene.add(this.group);
    this.group.add(this.sparks.points);

    const chunkGeo = new THREE.DodecahedronGeometry(0.5, 0);
    const chunkMat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.3, flatShading: true, emissive: new THREE.Color('#401000') });
    this.debris = new Chunks(chunkGeo, chunkMat, 140);
    const coinGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.1, 16);
    const coinMat = new THREE.MeshStandardMaterial({ color: '#ffc23a', metalness: 1, roughness: 0.25, emissive: new THREE.Color('#ff8a00'), emissiveIntensity: 0.6 });
    this.coins = new Chunks(coinGeo, coinMat, 120);
    this.group.add(this.debris.mesh, this.coins.mesh);
    this.own.push(chunkGeo, chunkMat, coinGeo, coinMat, this.sparks);

    const ring = ringTexture();
    const smoke = smokeTexture();
    this.own.push(ring, smoke);
    for (let i = 0; i < 70; i++) {
      const kind = i < 44 ? glow : i < 58 ? smoke : ring;
      const isSmoke = kind === smoke;
      const mat = new THREE.SpriteMaterial({
        map: kind,
        transparent: true,
        depthWrite: false,
        blending: isSmoke ? THREE.NormalBlending : THREE.AdditiveBlending,
        fog: isSmoke,
      });
      const s = new THREE.Sprite(mat);
      s.visible = false;
      this.group.add(s);
      this.own.push(mat);
      this.puffs.push({ s, mat, life: 0, max: 1, s0: 1, s1: 1, vel: new THREE.Vector3(), c0: new THREE.Color(), c1: new THREE.Color(), a0: 1, spin: 0 });
      (s.userData as { kind: string }).kind = isSmoke ? 'smoke' : kind === ring ? 'ring' : 'glow';
    }

    const segGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
    this.own.push(segGeo);
    for (let i = 0; i < 90; i++) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      const mesh = new THREE.Mesh(segGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.own.push(mat);
      this.segs.push({ mesh, mat, life: 0, max: 1, w: 1 });
    }
    this.group.add(this.light);
  }

  setScale(s: number) {
    this.sparks.setScale(s);
  }

  private puff(kind: 'glow' | 'smoke' | 'ring', at: THREE.Vector3, life: number, s0: number, s1: number, c0: THREE.Color, c1: THREE.Color, a0 = 1, vel?: THREE.Vector3) {
    let best: Puff | null = null;
    for (const p of this.puffs) {
      if ((p.s.userData as { kind: string }).kind !== kind) continue;
      if (p.life <= 0) {
        best = p;
        break;
      }
      if (!best || p.life < best.life) best = p;
    }
    if (!best) return;
    best.life = best.max = life;
    best.s0 = s0;
    best.s1 = s1;
    best.c0.copy(c0);
    best.c1.copy(c1);
    best.a0 = a0;
    best.spin = rand(-1, 1);
    best.vel.copy(vel ?? this.tmp2.set(0, 0, 0));
    best.s.position.copy(at);
    best.s.visible = true;
    best.mat.rotation = rand(0, 6);
    best.s.scale.setScalar(s0);
    best.mat.color.copy(c0);
    best.mat.opacity = a0;
  }

  private flashLight(at: THREE.Vector3, color: THREE.ColorRepresentation, peak: number, life: number) {
    if (this.lightLife > 0 && this.lightPeak * (this.lightLife / this.lightMax) > peak) return;
    this.light.position.copy(at);
    this.light.color.set(color);
    this.lightPeak = peak;
    this.lightLife = this.lightMax = life;
  }

  // 命中の火花（小）
  hit(at: THREE.Vector3, weak = false) {
    this.sparks.emit(at, weak ? 14 : 7, weak ? 22 : 14, weak ? this.c.setRGB(3, 0.8, 2.6) : this.c.setRGB(3, 2.4, 0.8), weak ? 0.9 : 0.6, 0.35, 10, 4);
    this.puff('glow', at, 0.12, weak ? 3.5 : 2, weak ? 5 : 3, weak ? this.c.setRGB(3, 1, 3) : this.c.setRGB(3, 2.5, 1.2), BLACK, 1);
  }

  // 爆発（size: 1〜16）
  explode(at: THREE.Vector3, size: number, tint: 'fire' | 'pink' | 'green' = 'fire', chunkColor?: THREE.Color, coins = 0) {
    const big = size >= 6;
    // カメラのすぐ近くの爆発は小さく（画面がまっしろにならないように）
    const near = Math.min(1, Math.max(0.15, (at.distanceTo(this.eye) - 2) / 18));
    const hot = tint === 'pink' ? this.c.setRGB(2.2, 0.8, 2.0) : tint === 'green' ? this.c.setRGB(1.1, 2.2, 1.2) : this.c.setRGB(2.3, 1.5, 0.6);
    const c0 = hot.clone();
    // 白い閃光
    this.puff('glow', at, 0.14, size * 1.0, size * 2.6 * near, this.c2.setRGB(2.6, 2.2, 1.7), BLACK, 0.9);
    // 火の玉（少しずつずらして重ねる）
    const n = big ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const p = this.tmp.copy(at).add(this.tmp2.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(size * 0.35));
      this.puff('glow', p, rand(0.45, 0.7), size * 0.7 * near, size * rand(1.6, 2.1) * near, c0, this.c2.setRGB(0.6, 0.08, 0.03), 0.8, this.tmp2.set(0, size * 0.5, 0));
    }
    // 衝撃波のわっか
    this.puff('ring', at, big ? 0.45 : 0.3, size * 0.5 * near, size * (big ? 4.2 : 3) * near, c0, this.c2.setRGB(0.5, 0.15, 0.04), 0.8);
    // けむり
    if (big) for (let i = 0; i < 2; i++) this.puff('smoke', this.tmp.copy(at).add(this.tmp2.set(rand(-1, 1), 0, rand(-1, 1)).multiplyScalar(size * 0.3)), rand(1.1, 1.6), size * 1.2, size * 3.2, new THREE.Color('#2a2236'), new THREE.Color('#120e18'), 0.65, this.tmp2.set(0, size * 0.6, 0));
    // 火花・破片・コイン
    this.sparks.emit(at, Math.min(70, Math.round(14 + size * 5)), size * 6, c0, Math.max(0.5, size * 0.16), 0.75, 16, 2.2);
    if (chunkColor) this.debris.emit(at, Math.min(14, Math.round(size * 1.6)), size * 4.5, Math.max(0.35, size * 0.12), chunkColor);
    if (coins > 0) this.coins.emit(at, coins, size * 4.5, Math.max(0.5, size * 0.14));
    this.flashLight(at, tint === 'pink' ? '#ff60e0' : '#ffa850', 900 * size, big ? 0.5 : 0.25);
  }

  // ギザギザの稲妻。core=中心の白い線、glow=外側の色の帯
  bolt(from: THREE.Vector3, to: THREE.Vector3, eye: THREE.Vector3, width: number, color: THREE.Color, life: number, jag = 0.03, segs = 7) {
    const len = from.distanceTo(to);
    const prev = this.tmp.copy(from);
    const next = new THREE.Vector3();
    for (let i = 1; i <= segs; i++) {
      next.copy(from).lerp(to, i / segs);
      if (i < segs) next.add(this.jit.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(len * jag));
      const far = prev.distanceTo(eye);
      const wd = width * (0.5 + far * 0.04);
      this.seg(prev, next, wd * 2.4, color, life, 0.45);
      this.seg(prev, next, wd, this.c.setRGB(2.0, 2.0, 1.8), life * 0.8, 1);
      prev.copy(next);
    }
  }

  // 太いまっすぐのビーム（ため撃ち）
  beam(from: THREE.Vector3, to: THREE.Vector3, eye: THREE.Vector3, width: number, color: THREE.Color, life: number) {
    this.seg(from, to, width * 3.5, color, life, 0.5);
    this.seg(from, to, width * 1.6, color, life, 0.9);
    this.seg(from, to, width * 0.6, this.c.setRGB(5, 5, 4.5), life * 0.85, 1);
    // ビームのまわりをはしる細い稲妻
    for (let k = 0; k < 2; k++) this.bolt(this.from2.copy(from), to, eye, width * 0.15, color, life * 0.7, 0.05, 6);
    // 通り道に残る光のつぶ
    const d = new THREE.Vector3().subVectors(to, from);
    for (let i = 0; i < 18; i++) this.sparks.dot(this.tmp2.copy(from).addScaledVector(d, Math.random()), color, width * rand(1.5, 3), rand(0.3, 0.6));
  }

  private seg(a: THREE.Vector3, b: THREE.Vector3, w: number, color: THREE.Color, life: number, opacity: number) {
    let s: Seg | undefined;
    for (const x of this.segs) if (x.life <= 0) {
      s = x;
      break;
    }
    if (!s) return;
    s.life = s.max = life;
    s.w = w;
    s.mat.color.copy(color);
    s.mat.opacity = opacity;
    s.mesh.userData.o = opacity;
    s.mesh.visible = true;
    s.mesh.position.copy(a);
    s.mesh.scale.set(w, w, Math.max(0.01, a.distanceTo(b)));
    s.mesh.lookAt(b);
  }

  // ためているあいだ、砲口に光を吸いこむ
  chargeSuck(at: THREE.Vector3, k: number) {
    if (Math.random() > 0.35 + k * 0.6) return;
    this.tmp.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(0.5, 1.0));
    this.sparks.dot(this.tmp2.copy(at).add(this.tmp), this.c.setRGB(3, 1.6 + k, 0.4), 0.05 + k * 0.05, 0.18);
  }

  trail(at: THREE.Vector3, color: THREE.Color, size: number) {
    this.sparks.dot(at, color, size, 0.35);
  }

  update(dt: number) {
    this.sparks.update(dt);
    this.debris.update(dt);
    this.coins.update(dt);
    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.s.visible = false;
        continue;
      }
      const t = 1 - p.life / p.max;
      const e = 1 - (1 - t) * (1 - t) * (1 - t);
      p.s.scale.setScalar(p.s0 + (p.s1 - p.s0) * e);
      p.mat.color.copy(p.c0).lerp(p.c1, t);
      p.mat.opacity = p.a0 * (1 - t) * (1 - t * 0.3);
      p.mat.rotation += p.spin * dt;
      p.s.position.addScaledVector(p.vel, dt);
    }
    for (const s of this.segs) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const k = Math.max(0, s.life / s.max);
      s.mat.opacity = (s.mesh.userData.o as number) * Math.min(1, k * 1.6);
      // 細くなりながら消える
      const w = s.w * (0.4 + 0.6 * k);
      s.mesh.scale.x = w;
      s.mesh.scale.y = w;
      if (s.life <= 0) s.mesh.visible = false;
    }
    if (this.lightLife > 0) {
      this.lightLife -= dt;
      const k = Math.max(0, this.lightLife / this.lightMax);
      this.light.intensity = this.lightPeak * k * k;
    } else this.light.intensity = 0;
  }

  clear() {
    this.sparks.clear();
    this.debris.clear();
    this.coins.clear();
    for (const p of this.puffs) {
      p.life = 0;
      p.s.visible = false;
    }
    for (const s of this.segs) {
      s.life = 0;
      s.mesh.visible = false;
    }
    this.lightLife = 0;
    this.light.intensity = 0;
  }

  dispose() {
    this.own.forEach((o) => o.dispose());
    this.own = [];
  }
}

function ringTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 30, 64, 64, 62);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.75, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.85, 'rgba(255,255,255,1)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  return t;
}

function smokeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 14; i++) {
    const x = 64 + rand(-22, 22);
    const y = 64 + rand(-22, 22);
    const r = rand(20, 36);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(c);
}
