// 手続き生成の形：円盤（偵察ポッド）・歩行メカ・母船・武器アイテム・自分の銃。
// どれも「黒曜石の殻＋酸の黄緑のすじ＋さんご色の目／弱点」でそろえる（swarm.ts の虫と同じ方針）。
// アートチームの GLB が来たら、game.ts が差し替える（ノード名で弱点・動く部分を探す）。
import * as THREE from 'three';
import { canvasTexture } from './world';
import type { WeaponId } from './rules';

export const ACID = new THREE.Color('#c6ff2e');
export const CORAL = new THREE.Color('#ff4a1f'); // NEON_RED

export class Kit {
  private own: { dispose(): void }[] = [];
  hull: THREE.MeshPhysicalMaterial;
  hull2: THREE.MeshStandardMaterial;
  seam: THREE.MeshBasicMaterial;
  eye: THREE.MeshBasicMaterial;
  metal: THREE.MeshStandardMaterial;
  glowTex: THREE.Texture;
  constructor(glowTex: THREE.Texture) {
    this.glowTex = glowTex;
    this.hull = this.o(
      new THREE.MeshPhysicalMaterial({ color: '#2b2729', roughness: 0.3, metalness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.3, iridescence: 0.5, envMapIntensity: 1.2 }),
    );
    this.hull2 = this.o(new THREE.MeshStandardMaterial({ color: '#4a3f3c', roughness: 0.55, metalness: 0.3 }));
    this.seam = this.o(new THREE.MeshBasicMaterial({ color: ACID.clone().multiplyScalar(2.6) }));
    this.eye = this.o(new THREE.MeshBasicMaterial({ color: CORAL.clone().multiplyScalar(3) }));
    this.metal = this.o(new THREE.MeshStandardMaterial({ color: '#3a3836', roughness: 0.35, metalness: 0.85, envMapIntensity: 1.4 }));
  }
  o<T extends { dispose(): void }>(x: T): T {
    this.own.push(x);
    return x;
  }
  g<T extends THREE.BufferGeometry>(x: T): T {
    this.own.push(x);
    return x;
  }
  dispose() {
    this.own.forEach((x) => x.dispose());
  }

  // ---- 円盤（レンズ形の胴＋下にたれる3枚のひれ＋下の酸のリング＋さんご色の目） ----
  buildUfo() {
    const root = new THREE.Group();
    const spin = new THREE.Group();
    root.add(spin);
    const prof = [
      [0, -0.9],
      [1.2, -0.85],
      [2.6, -0.4],
      [3.3, 0],
      [2.8, 0.35],
      [1.6, 0.75],
      [0.5, 1.15],
      [0, 1.2],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const hull = new THREE.Mesh(this.g(new THREE.LatheGeometry(prof, 24)), this.hull);
    spin.add(hull);
    const ring = new THREE.Mesh(this.g(new THREE.TorusGeometry(3.0, 0.07, 4, 32)), this.seam);
    ring.rotation.x = Math.PI / 2;
    spin.add(ring);
    const ring2 = new THREE.Mesh(this.g(new THREE.TorusGeometry(1.6, 0.12, 4, 24)), this.seam);
    ring2.rotation.x = Math.PI / 2;
    ring2.position.y = -0.82;
    spin.add(ring2);
    const finGeo = this.g(new THREE.ConeGeometry(0.35, 2.6, 4));
    finGeo.translate(0, -1.3, 0);
    for (let k = 0; k < 3; k++) {
      const f = new THREE.Mesh(finGeo, this.hull2);
      const a = (k / 3) * Math.PI * 2;
      f.position.set(Math.cos(a) * 2.1, -0.4, Math.sin(a) * 2.1);
      f.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
      spin.add(f);
    }
    const eye = new THREE.Mesh(this.g(new THREE.SphereGeometry(0.55, 12, 8)), this.eye.clone());
    this.own.push(eye.material as THREE.Material);
    eye.position.y = -0.95;
    root.add(eye);
    // 背中のとげ
    const sp = new THREE.Mesh(this.g(new THREE.ConeGeometry(0.25, 1.4, 5)), this.hull2);
    sp.position.y = 1.7;
    spin.add(sp);
    const halo = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: ACID.clone().multiplyScalar(1.4), blending: THREE.AdditiveBlending, depthWrite: false })));
    halo.scale.set(9, 4, 1);
    halo.position.y = -0.9;
    root.add(halo);
    return { root, spin, eye, eyeMat: eye.material as THREE.MeshBasicMaterial, flashMats: [hull.material as THREE.Material] };
  }

  // ---- 歩行メカ（4本足のカニ型。胴の前に目の集まり＝弱点） ----
  buildWalker() {
    const root = new THREE.Group();
    const body = new THREE.Group();
    body.position.y = 11;
    root.add(body);
    const shell = new THREE.Mesh(this.g(new THREE.SphereGeometry(1, 20, 12)), this.hull);
    shell.scale.set(5.2, 2.6, 6.5);
    body.add(shell);
    // 殻の板（重なり）
    for (let k = 0; k < 4; k++) {
      const p = new THREE.Mesh(this.g(new THREE.SphereGeometry(1, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2)), this.hull2);
      p.scale.set(5.4 - k * 0.6, 1.8, 2.0);
      p.position.set(0, 1.0 + k * 0.1, 2.4 - k * 2.0);
      p.rotation.x = -0.25;
      body.add(p);
      const s = new THREE.Mesh(this.g(new THREE.TorusGeometry(1, 0.05, 4, 24, Math.PI)), this.seam);
      s.scale.set(5.2 - k * 0.6, 2.1, 1);
      s.position.set(0, 0.8 + k * 0.1, 1.4 - k * 2.0);
      body.add(s);
    }
    // 目の集まり（弱点）
    const core = new THREE.Group();
    core.position.set(0, -0.2, 6.2);
    body.add(core);
    const coreMat = this.o(this.eye.clone());
    const coreBall = new THREE.Mesh(this.g(new THREE.SphereGeometry(1.25, 16, 10)), coreMat);
    core.add(coreBall);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const e = new THREE.Mesh(this.g(new THREE.SphereGeometry(0.45, 8, 6)), coreMat);
      e.position.set(Math.cos(a) * 1.9, Math.sin(a) * 1.1, -0.5);
      core.add(e);
    }
    const coreHalo = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: CORAL.clone().multiplyScalar(1.5), blending: THREE.AdditiveBlending, depthWrite: false })));
    coreHalo.scale.setScalar(7);
    core.add(coreHalo);
    // 下の酸の砲
    const gun = new THREE.Mesh(this.g(new THREE.CylinderGeometry(0.6, 1.0, 2.2, 8)), this.metal);
    gun.position.set(0, -2.6, 3.5);
    gun.rotation.x = 0.6;
    body.add(gun);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, -3.6, 4.4);
    body.add(muzzle);
    // 足：腰 → もも（上へ）→ すね（下へ）
    const legs: { hip: THREE.Group; knee: THREE.Group; side: number; front: number }[] = [];
    const thighGeo = this.g(new THREE.CylinderGeometry(0.55, 0.8, 9, 6));
    thighGeo.translate(0, 4.5, 0);
    const shinGeo = this.g(new THREE.CylinderGeometry(0.2, 0.6, 15, 6));
    shinGeo.translate(0, -7.5, 0);
    const kneeGeo = this.g(new THREE.SphereGeometry(0.9, 8, 6));
    for (const [side, front] of [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ]) {
      const hip = new THREE.Group();
      hip.position.set(side * 4.2, 0, front * 3);
      body.add(hip);
      const thigh = new THREE.Mesh(thighGeo, this.hull2);
      hip.add(thigh);
      hip.rotation.z = -side * 1.0;
      hip.rotation.x = front * 0.25;
      const knee = new THREE.Group();
      knee.position.y = 9;
      hip.add(knee);
      knee.add(new THREE.Mesh(kneeGeo, this.metal));
      const kseam = new THREE.Mesh(this.g(new THREE.TorusGeometry(0.95, 0.08, 4, 16)), this.seam);
      knee.add(kseam);
      const shin = new THREE.Mesh(shinGeo, this.hull);
      knee.add(shin);
      knee.rotation.z = side * 1.75;
      legs.push({ hip, knee, side, front });
    }
    return { root, body, core, coreMat, legs, muzzle, flashMats: [shell.material as THREE.Material] };
  }

  // ---- 母船（横に長い三日月形の巨体。下に弱点のつぼみ5つ＋まんなかのコア） ----
  buildMothership(weakNames: string[]) {
    const root = new THREE.Group();
    const hullGeo = this.g(new THREE.SphereGeometry(1, 48, 20));
    // 三日月っぽく：前が少しへこんだ平たいだ円
    const pos = hullGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      z -= 0.35 * (1 - x * x) * (z > 0 ? 1 : 0.2);
      y *= y > 0 ? 1 : 0.55;
      // 表面のうねり（生き物っぽい）
      const n = Math.sin(x * 12) * Math.cos(z * 9) * 0.03;
      pos.setXYZ(i, x * (1 + n), y + n, z);
    }
    hullGeo.computeVertexNormals();
    const hull = new THREE.Mesh(hullGeo, this.hull);
    hull.scale.set(95, 16, 52);
    root.add(hull);
    // 上のとげの列（シルエット）
    const spGeo = this.g(new THREE.ConeGeometry(2.4, 26, 6));
    for (let k = -4; k <= 4; k++) {
      const s = new THREE.Mesh(spGeo, this.hull2);
      s.position.set(k * 17, 14 + (4 - Math.abs(k)) * 3, -8 - Math.abs(k) * 2);
      s.rotation.z = -k * 0.08;
      s.scale.y = 0.6 + (4 - Math.abs(k)) * 0.2;
      root.add(s);
    }
    // 下面のすじ（酸の光）
    for (let k = 0; k < 5; k++) {
      const r = new THREE.Mesh(this.g(new THREE.TorusGeometry(1, 0.012, 3, 64)), this.seam);
      r.rotation.x = Math.PI / 2;
      r.scale.set(30 + k * 14, 18 + k * 7, 1);
      r.position.y = -7 + k * 0.6;
      root.add(r);
    }
    // 弱点（つぼみ）：花びら4枚が開くと中のさんご色の玉が見える
    const pods: { group: THREE.Object3D; petals: THREE.Object3D[]; ball: THREE.Mesh; mat: THREE.MeshBasicMaterial; halo: THREE.Sprite; name: string; setOpen(e: number): void }[] = [];
    const petalGeo = this.g(new THREE.SphereGeometry(1, 10, 6, 0, Math.PI / 2, 0, Math.PI / 2));
    const ballGeo = this.g(new THREE.SphereGeometry(4.6, 16, 10));
    const podPos: [number, number][] = [
      [-52, 4],
      [-26, 22],
      [0, 30],
      [26, 22],
      [52, 4],
    ];
    weakNames.slice(0, 5).forEach((name, i) => {
      const g = new THREE.Group();
      g.name = name;
      const [x, z] = podPos[i] ?? [0, 0];
      g.position.set(x, -8.5 + Math.abs(x) * 0.02, z * 0.6);
      root.add(g);
      const mat = this.o(new THREE.MeshBasicMaterial({ color: CORAL.clone().multiplyScalar(0.6) }));
      const ball = new THREE.Mesh(ballGeo, mat);
      g.add(ball);
      const petals: THREE.Object3D[] = [];
      for (let k = 0; k < 4; k++) {
        const pv = new THREE.Group();
        pv.rotation.y = (k / 4) * Math.PI * 2;
        const p = new THREE.Mesh(petalGeo, this.hull2);
        p.scale.set(7, 7, 7);
        p.rotation.x = Math.PI; // 下向きのおわん
        pv.add(p);
        g.add(pv);
        petals.push(pv);
      }
      const halo = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: CORAL.clone().multiplyScalar(2), blending: THREE.AdditiveBlending, depthWrite: false })));
      halo.scale.setScalar(0.01);
      g.add(halo);
      pods.push({ group: g, petals, ball, mat, halo, name, setOpen: (e: number) => petals.forEach((pv) => (pv.children[0].rotation.x = Math.PI + e * 1.25)) });
    });
    // まんなかのコア（さいご）
    const core = new THREE.Group();
    core.position.set(0, -9, 6);
    root.add(core);
    const coreMat = this.o(new THREE.MeshBasicMaterial({ color: ACID.clone().multiplyScalar(0.5) }));
    const coreBall = new THREE.Mesh(this.g(new THREE.IcosahedronGeometry(6, 1)), coreMat);
    core.add(coreBall);
    const coreHalo = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: ACID.clone().multiplyScalar(1.5), blending: THREE.AdditiveBlending, depthWrite: false })));
    coreHalo.scale.setScalar(0.01);
    core.add(coreHalo);
    // 下を照らす光（会場の大画面で「上に何かいる」が分かる）
    const under = new THREE.PointLight('#c6ff2e', 0, 160, 1.5);
    under.position.set(0, -14, 10);
    root.add(under);
    return { root, hull, pods, core, coreBall, coreMat, coreHalo, under };
  }

  // ---- 武器アイテム（オレンジの補給カプセル＋武器の絵） ----
  buildPickup(kind: WeaponId, glb?: THREE.Object3D) {
    const root = new THREE.Group();
    if (glb) {
      // アートのアイテム（六角のカプセル）＋武器の絵（読みやすさのため残す）
      root.add(glb);
      const icon = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.o(weaponIcon(kind)), depthTest: false, transparent: true })));
      icon.scale.setScalar(2.2);
      icon.position.y = 2.1;
      icon.renderOrder = 5;
      root.add(icon);
      const col = kind === 'shotgun' ? '#FFB000' : kind === 'rocket' ? '#FF4A2E' : '#7FF6FF';
      const halo = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color(col).multiplyScalar(1.3), blending: THREE.AdditiveBlending, depthWrite: false })));
      halo.scale.setScalar(4.5);
      root.add(halo);
      return { root, capsule: glb, icon };
    }
    const capsule = new THREE.Mesh(this.g(new THREE.CapsuleGeometry(0.7, 1.0, 4, 10)), this.o(new THREE.MeshStandardMaterial({ color: '#f7931a', roughness: 0.35, metalness: 0.5, emissive: '#f7931a', emissiveIntensity: 0.6 })));
    capsule.rotation.z = Math.PI / 2;
    root.add(capsule);
    const band = new THREE.Mesh(this.g(new THREE.TorusGeometry(0.78, 0.08, 4, 20)), this.o(new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff1d0').multiplyScalar(2) })));
    band.rotation.y = Math.PI / 2;
    root.add(band);
    const icon = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.o(weaponIcon(kind)), depthTest: false, transparent: true })));
    icon.scale.setScalar(2.4);
    icon.position.y = 1.9;
    icon.renderOrder = 5;
    root.add(icon);
    const halo = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color('#ffae55').multiplyScalar(1.6), blending: THREE.AdditiveBlending, depthWrite: false })));
    halo.scale.setScalar(5);
    root.add(halo);
    return { root, capsule, icon };
  }

  // ---- 自分の銃（右下に見える）：横から見た形を押し出して、面取りした本体＋銃身・冷却リング・照準器 ----
  buildGun() {
    const gun = new THREE.Group();
    const dark = this.o(new THREE.MeshStandardMaterial({ color: '#2a2725', roughness: 0.42, metalness: 0.8, envMapIntensity: 1.4 }));
    const mid = this.o(new THREE.MeshStandardMaterial({ color: '#5a524b', roughness: 0.35, metalness: 0.85, envMapIntensity: 1.5 }));
    const grip = this.o(new THREE.MeshStandardMaterial({ color: '#1a1716', roughness: 0.85, metalness: 0.1 }));
    const accent = this.o(new THREE.MeshStandardMaterial({ color: '#f7931a', roughness: 0.3, metalness: 0.3, emissive: '#f7931a', emissiveIntensity: 1.4 }));
    // 横から見た形（+x が銃口）
    const sh = new THREE.Shape();
    sh.moveTo(-1.5, 0.05);
    sh.lineTo(-1.45, 0.32);
    sh.lineTo(-0.7, 0.3);
    sh.lineTo(-0.55, 0.42);
    sh.lineTo(0.55, 0.42);
    sh.lineTo(0.75, 0.3);
    sh.lineTo(1.05, 0.28);
    sh.lineTo(1.05, 0.02);
    sh.lineTo(0.45, -0.02);
    sh.lineTo(0.3, -0.25);
    sh.lineTo(0.05, -0.25);
    sh.lineTo(-0.05, -0.02);
    sh.lineTo(-0.55, -0.02);
    sh.lineTo(-1.5, -0.22);
    sh.lineTo(-1.5, 0.05);
    const bodyGeo = this.g(new THREE.ExtrudeGeometry(sh, { depth: 0.26, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.035, bevelSegments: 2, steps: 1 }));
    bodyGeo.translate(0, 0, -0.13);
    bodyGeo.rotateY(Math.PI / 2);
    const body = new THREE.Mesh(bodyGeo, dark);
    gun.add(body);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, p: [number, number, number], r: [number, number, number] = [0, 0, 0]) => {
      const m = new THREE.Mesh(this.g(geo), mat);
      m.position.set(...p);
      m.rotation.set(...r);
      gun.add(m);
      return m;
    };
    // 握り（下へ）
    const gs = new THREE.Shape();
    gs.moveTo(0, 0);
    gs.lineTo(0.22, 0);
    gs.lineTo(0.14, -0.5);
    gs.lineTo(-0.06, -0.5);
    gs.lineTo(0, 0);
    const gg = this.g(new THREE.ExtrudeGeometry(gs, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 }));
    gg.translate(0, 0, -0.09);
    gg.rotateY(Math.PI / 2);
    const g1 = new THREE.Mesh(gg, grip);
    g1.position.set(0, -0.0, 0.62);
    gun.add(g1);
    // 上の板・照準器
    add(new THREE.BoxGeometry(0.18, 0.06, 1.0), mid, [0, 0.47, -0.02]);
    add(new THREE.BoxGeometry(0.12, 0.16, 0.2), dark, [0, 0.58, 0.2]);
    add(new THREE.BoxGeometry(0.1, 0.1, 0.02), this.o(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff7a3d').multiplyScalar(2) })), [0, 0.6, 0.095]);
    // 光るすじ（横）
    add(new THREE.BoxGeometry(0.02, 0.035, 1.3), accent, [0.17, 0.22, -0.1]);
    add(new THREE.BoxGeometry(0.02, 0.035, 0.5), accent, [0.17, 0.12, 0.85]);
    // 銃身・冷却リング
    const barrel = add(new THREE.CylinderGeometry(0.075, 0.085, 1.2, 12), mid, [0, 0.16, -1.5], [Math.PI / 2, 0, 0]);
    for (let k = 0; k < 5; k++) add(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 12), k % 2 ? dark : mid, [0, 0.16, -1.15 - k * 0.14], [Math.PI / 2, 0, 0]);
    add(new THREE.CylinderGeometry(0.12, 0.1, 0.2, 8), dark, [0, 0.16, -2.12], [Math.PI / 2, 0, 0]);
    // ドラム弾倉
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.2, 14), mid, [0, -0.12, -0.25], [0, 0, Math.PI / 2]);
    add(new THREE.TorusGeometry(0.2, 0.025, 4, 18), accent, [0.105, -0.12, -0.25], [0, Math.PI / 2, 0]);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.16, -2.28);
    gun.add(muzzle);
    const flash = new THREE.Sprite(this.o(new THREE.SpriteMaterial({ map: this.glowTex, color: new THREE.Color('#ffc070').multiplyScalar(3), blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false })));
    flash.position.copy(muzzle.position);
    flash.scale.setScalar(0.001);
    flash.renderOrder = 10;
    gun.add(flash);
    gun.traverse((o) => (o.renderOrder = Math.max(o.renderOrder, 9)));
    return { gun, muzzle, flash, accent, barrel };
  }
}

// 武器の絵（ゲーム内のアイテムと HUD で同じ絵を使う）
export function weaponIconSvg(kind: WeaponId, color = '#fff'): string {
  const c = color;
  if (kind === 'shotgun')
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g fill="${c}"><circle cx="20" cy="50" r="9"/><circle cx="58" cy="22" r="7"/><circle cx="66" cy="50" r="7"/><circle cx="58" cy="78" r="7"/><circle cx="86" cy="34" r="5"/><circle cx="88" cy="66" r="5"/></g><g stroke="${c}" stroke-width="4" stroke-linecap="round" opacity=".6"><path d="M30 46 L50 26 M30 50 H56 M30 54 L50 74"/></g></svg>`;
  if (kind === 'rocket')
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="${c}" d="M18 44 h46 l22 6 -22 6 h-46z"/><path fill="${c}" d="M22 44 l-10 -12 h10 l10 12z M22 56 l-10 12 h10 l10 -12z"/><circle cx="88" cy="50" r="6" fill="${c}" opacity=".5"/></svg>`;
  if (kind === 'laser')
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="8" y="44" width="84" height="12" rx="6" fill="${c}"/><rect x="8" y="34" width="84" height="32" rx="16" fill="${c}" opacity=".3"/><g fill="${c}"><circle cx="34" cy="50" r="10" opacity=".9"/><circle cx="66" cy="50" r="10" opacity=".9"/></g></svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g fill="${c}"><rect x="10" y="44" width="16" height="12" rx="3"/><rect x="36" y="44" width="16" height="12" rx="3"/><rect x="62" y="44" width="16" height="12" rx="3"/><path d="M80 44 h6 l8 6 -8 6 h-6z"/></g></svg>`;
}

function weaponIcon(kind: WeaponId) {
  const t = canvasTexture(128, 128, (g) => {
    g.fillStyle = 'rgba(16,10,6,0.85)';
    g.beginPath();
    g.arc(64, 64, 58, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffae55';
    g.lineWidth = 6;
    g.stroke();
  });
  // SVG を上に描く（読み込みは非同期。描けたら更新）
  const img = new Image();
  img.onload = () => {
    const c = t.image as HTMLCanvasElement;
    const g = c.getContext('2d')!;
    g.drawImage(img, 22, 22, 84, 84);
    t.needsUpdate = true;
  };
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(weaponIconSvg(kind, '#ffe2b0'))}`;
  return t;
}
