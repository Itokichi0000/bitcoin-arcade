// 敵（UFO・インフレかいじゅう・インフレだいまおう・敵の弾）と、ライトニング砲の 3D モデル。
// 形は Blender で作った GLB（art/build.py → assets/defense.glb）。ジオメトリは全員で共有し、
// マテリアルだけは「当たったら白く光る」「かいじゅうの色ちがい」のために敵ごとに複製する。
// 頂点カラー（COLOR_0）は Blender で焼いたアンビエントオクルージョン（くぼみの影）。
import * as THREE from 'three';
import { glowTexture, canvasTexture } from './world';
import { findPart, type Art } from './art';

export type Kind = 'ufo' | 'monster' | 'boss' | 'shot';

export interface FlashMat {
  m: THREE.MeshStandardMaterial;
  base: THREE.Color;
  baseI: number;
}

export interface Model {
  obj: THREE.Group;
  mats: FlashMat[];
  parts: Record<string, THREE.Object3D>;
  radius: number;
}

export const MONSTER_COLORS = ['#a24ae0', '#e8485f', '#33b56b', '#ec8a2c'];

function dashTexture() {
  const t = canvasTexture(256, 8, (g, w, h) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff';
    for (let i = 0; i < 12; i++) g.fillRect(i * (w / 12) + 2, 0, w / 24, h);
  });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

type Std = THREE.MeshStandardMaterial;

// 光るマテリアル（名前が _glow）はブルームに乗るよう少し強める
function tuneMaterial(m: Std) {
  if (m.name.endsWith('_glow')) {
    // Blender の強さ（2〜4）のままだとブルームでにじみすぎるので半分くらいに
    m.emissiveIntensity *= 0.5;
  }
  m.envMapIntensity = m.metalness > 0.5 ? 0.75 : 0.6;
}

export class Kit {
  geo: Record<string, THREE.BufferGeometry> = {};
  tex: Record<string, THREE.Texture> = {};
  private shared: THREE.Material[] = [];

  constructor(private art: Art) {
    const G = this.geo;
    // UFO の下の光と、撃つ前のビーム（コードで作る光の演出）
    G.under = new THREE.CircleGeometry(0.34, 32).rotateX(Math.PI / 2);
    G.beam = new THREE.ConeGeometry(0.75, 2.2, 24, 1, true).translate(0, -1.1, 0);
    // 敵の弾（光の玉なのでコードのまま）
    G.shot = new THREE.IcosahedronGeometry(0.55, 2);
    G.shotRing = new THREE.TorusGeometry(0.85, 0.07, 6, 28);
    this.tex = { dash: dashTexture(), glow: glowTexture() };
    for (const r of Object.values(art.roots))
      r.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => tuneMaterial(x as Std));
      });
  }

  dispose() {
    Object.values(this.geo).forEach((g) => g.dispose());
    Object.values(this.tex).forEach((t) => t.dispose());
    this.shared.forEach((m) => m.dispose());
    this.art.dispose();
  }

  /** GLB のルートを複製する。マテリアルは名前ごとに1つずつ複製（同じ敵の中では共有） */
  private instance(name: string, override?: (m: Std, mesh: THREE.Mesh) => THREE.Material | null) {
    const src = this.art.roots[name];
    const obj = src.clone(true) as THREE.Group;
    obj.position.set(0, 0, 0);
    obj.rotation.set(0, 0, 0);
    obj.scale.set(1, 1, 1);
    const byName = new Map<string, THREE.Material>();
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = mesh.material as Std;
      let c = byName.get(m.name);
      if (!c) {
        c = (override && override(m, mesh)) || m.clone();
        byName.set(m.name, c);
      }
      mesh.material = c;
    });
    return { obj, byName };
  }

  private flashList(byName: Map<string, THREE.Material>, first: string[]) {
    const mats: FlashMat[] = [];
    const add = (m: THREE.Material | undefined) => {
      const s = m as Std | undefined;
      if (!s || !(s as Std).isMeshStandardMaterial) return;
      mats.push({ m: s, base: s.emissive.clone(), baseI: s.emissiveIntensity });
    };
    for (const n of first) add(byName.get(n));
    for (const [n, m] of byName) if (!first.includes(n) && !n.endsWith('_glow') && n !== 'u_glass' && n !== 'u_rim') add(m);
    return mats;
  }

  private glowSprite(color: THREE.ColorRepresentation, size: number, opacity = 1) {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.tex.glow, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    s.scale.setScalar(size);
    return s;
  }

  build(kind: Kind): Model {
    if (kind === 'ufo') return this.ufo();
    if (kind === 'monster') return this.monster();
    if (kind === 'boss') return this.boss();
    return this.shot();
  }

  private ufo(): Model {
    let rim: THREE.Mesh | null = null;
    let tip: THREE.Mesh | null = null;
    const { obj, byName } = this.instance('ufo', (m, mesh) => {
      if (m.name === 'u_rim') {
        rim = mesh;
        return new THREE.MeshStandardMaterial({ name: 'u_rim', color: '#3a3420', emissive: new THREE.Color('#ffd27a'), emissiveMap: this.tex.dash, emissiveIntensity: 1.0, roughness: 0.4, vertexColors: false });
      }
      if (m.name === 'u_tip_glow') {
        tip = mesh;
        return new THREE.MeshBasicMaterial({ name: 'u_tip_glow', color: new THREE.Color(3, 0.4, 0.4) });
      }
      if (m.name === 'u_glass') {
        return new THREE.MeshPhysicalMaterial({
          name: 'u_glass',
          color: '#b8f4ff',
          transparent: true,
          opacity: 0.28,
          roughness: 0.04,
          metalness: 0.0,
          clearcoat: 1,
          clearcoatRoughness: 0.05,
          envMapIntensity: 1.6,
          emissive: new THREE.Color('#0f4050'),
          depthWrite: false,
          side: THREE.DoubleSide,
        });
      }
      return null;
    });
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.Material).name === 'u_glass') mesh.renderOrder = 2;
    });
    const spin = findPart(obj, 'spin')!;
    // 下の光る窓（攻撃の前に強く光る）
    const under = new THREE.Mesh(this.geo.under, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.2, 1.4), side: THREE.DoubleSide, fog: false }));
    under.position.y = -0.222;
    const beam = new THREE.Mesh(
      this.geo.beam,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 1.0), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    );
    beam.position.y = -0.22;
    const charge = this.glowSprite(new THREE.Color(0.6, 3, 1.6), 1.2, 0);
    charge.position.y = -0.35;
    obj.add(under, beam, charge);
    const mats = this.flashList(byName, ['u_hull', 'u_dark']);
    return { obj, mats, parts: { spin, rim: rim!, under, tip: tip!, beam, charge }, radius: 4 };
  }

  private monster(): Model {
    const ci = Math.floor(Math.random() * MONSTER_COLORS.length);
    const color = new THREE.Color(MONSTER_COLORS[ci]);
    const { obj, byName } = this.instance('monster');
    const skin = byName.get('m_skin') as Std;
    skin.color.copy(color);
    skin.emissive.copy(color);
    skin.emissiveIntensity = 0.12; // 夜でも色がわかるよう、ほんの少し自分で光る
    const wing = byName.get('m_wing') as Std | undefined;
    if (wing) {
      wing.color.copy(color).lerp(new THREE.Color('#000'), 0.4);
      wing.side = THREE.DoubleSide;
    }
    // mats[2] の色＝破片の色（game.ts）。うでも skin なので skin を入れる
    const mats = this.flashList(byName, ['m_skin', 'm_horn']);
    mats.splice(2, 0, mats[0]);
    const parts: Record<string, THREE.Object3D> = {};
    for (const n of ['body', 'armL', 'armR', 'wingL', 'wingR']) {
      const p = findPart(obj, n);
      if (p) parts[n] = p;
    }
    return { obj, mats, parts, radius: 2.4 };
  }

  private boss(): Model {
    let core: THREE.Mesh | null = null;
    const { obj, byName } = this.instance('boss', (m, mesh) => {
      if (m.name === 'b_core') {
        core = mesh;
        return new THREE.MeshStandardMaterial({ name: 'b_core', color: '#ff4fd8', emissive: new THREE.Color('#ff3fd0'), emissiveIntensity: 3, roughness: 0.1, metalness: 0.1, flatShading: true });
      }
      return null;
    });
    const skin = byName.get('b_skin') as Std;
    skin.emissive.setRGB(0, 0, 0);
    skin.emissiveIntensity = 0.45; // いかりのとき、からだが赤く光る（game.ts が emissive を変える）
    const parts: Record<string, THREE.Object3D> = {};
    for (const n of ['body', 'crown', 'armL', 'armR', 'coreGroup']) {
      const p = findPart(obj, n);
      if (p) parts[n] = p;
    }
    parts.core = core!;
    const coreGlow = this.glowSprite(new THREE.Color(2.4, 0.5, 2.1), 5, 0.75);
    parts.coreGroup.add(coreGlow);
    parts.coreGlow = coreGlow;
    // まわりを回るお金（¥ $ € £ のコイン）
    const coins = new THREE.Group();
    const kinds = ['coin_yen', 'coin_usd', 'coin_eur', 'coin_gbp'];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const c = this.art.roots[kinds[i % 4]].clone(true);
      c.position.set(Math.cos(a) * 12, Math.sin(a * 2) * 1.5, Math.sin(a) * 12);
      c.rotation.set(0, 0, 0);
      coins.add(c);
    }
    obj.add(coins);
    const aura = this.glowSprite(new THREE.Color(1.2, 0.2, 1.4), 34, 0.3);
    aura.position.z = -6;
    obj.add(aura);
    const mats = this.flashList(byName, ['b_skin']);
    return { obj, mats, parts: { ...parts, coins, aura }, radius: 10.5 };
  }

  private shot(): Model {
    const G = this.geo;
    const obj = new THREE.Group();
    const core = new THREE.Mesh(G.shot, new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 0.5, 0.4) }));
    const ring = new THREE.Mesh(G.shotRing, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 1.1, 0.2), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    const glow = this.glowSprite(new THREE.Color(2.2, 0.35, 0.25), 4.2, 0.9);
    obj.add(core, ring, glow);
    return { obj, mats: [], parts: { core, ring, glow }, radius: 1.7 };
  }

  // ライトニング砲（カメラに付ける）。+z が砲口
  buildGun(): { gun: THREE.Group; muzzle: THREE.Object3D; coilMat: THREE.MeshStandardMaterial; backMat: THREE.MeshStandardMaterial; orb: THREE.Sprite; flash: THREE.Sprite; mats: THREE.Material[] } {
    const { obj: gun, byName } = this.instance('gun');
    const mats = [...byName.values()];
    const coilMat = byName.get('g_coil') as Std;
    const backMat = byName.get('g_back') as Std;
    coilMat.emissive.set('#ffd84a');
    backMat.emissive.set('#ffb030');
    // 地の色は暗く（光る色がそのまま出る。白くとばない）
    coilMat.color.set('#3a3010');
    backMat.color.set('#2a1600');
    // 手前に大きく映るので、光をきちんと受けるように（遠くの霧の影響を受けない）
    for (const m of mats) (m as Std).fog = false;
    const muzzle = findPart(gun, 'muzzle') ?? new THREE.Object3D();
    const orb = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color: new THREE.Color(2.2, 1.2, 0.3), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    mats.push(orb.material);
    orb.position.z = 0.95;
    orb.scale.setScalar(0.01);
    gun.add(orb);
    const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color: new THREE.Color(2.2, 1.7, 0.7), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    mats.push(flash.material);
    flash.position.z = 0.95;
    gun.add(flash);
    return { gun, muzzle, coilMat, backMat, orb, flash, mats };
  }
}
