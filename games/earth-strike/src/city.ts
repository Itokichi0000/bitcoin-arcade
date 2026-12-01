// アートチームの街（city.glb ＋ CITY データ ＋ sky.webp ＋ LOOK の光）を、world.ts と同じ World として使う。
// - 空：正距円筒の sky.webp を球に貼り、ボス戦では酸の色にそめる（uBoss）
// - 光：LOOK の太陽（奥の低い空から＝敵は逆光）・半球光・カメラ側の照り返し。太陽の影はプレイヤーのまわりだけ（追いかける）
// - 街灯：CITY.lights のうち、近い 6 本にだけ PointLight を置き直す（数は固定＝シェーダーの作り直しなし）
// - 壊れるビル：intact を消して broken を出し、chunk を外向き＋下へ落とす
// - 路地：読み込み時に、道の両側へ水平に光線を飛ばして「何も当たらない所」を路地として覚える（虫が出てくる所）
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { ArtExtras } from './contracts';
import type { Destructible, World } from './world';

export interface CityWorld extends World {
  focus(p: THREE.Vector3): void;
  alleys: { z: number; side: number }[];
  roofAt(side: number, z: number): number;
  buildingLine: number;
  plaza: { cx: number; cz: number; r: number };
}

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */ `
  varying vec3 vDir; uniform sampler2D uSky; uniform float uBoss; uniform float uTime;
  void main(){
    vec3 d = normalize(vDir);
    vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
    vec3 c = texture2D(uSky, uv).rgb;
    // ボス戦：上のほうが酸の色にそまる
    c = mix(c, c * vec3(0.8, 1.05, 0.7) + vec3(0.012, 0.03, 0.0), uBoss * smoothstep(0.05, 0.6, d.y));
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function buildCityWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, gltf: GLTF, extras: ArtExtras, skyTex: THREE.Texture | null): CityWorld {
  const look = extras.look;
  const data = extras.city;
  const disposables: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // ---- 空 ----
  const skyMat = own(
    new THREE.ShaderMaterial({
      uniforms: { uSky: { value: skyTex }, uBoss: { value: 0 }, uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 0.1, -1) } },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    }),
  );
  const skyGeo = own(new THREE.SphereGeometry(1500, 48, 24));
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);
  if (skyTex) {
    skyTex.mapping = THREE.EquirectangularReflectionMapping;
    const pm = new THREE.PMREMGenerator(renderer);
    const rt = own(pm.fromEquirectangular(skyTex));
    pm.dispose();
    scene.environment = rt.texture;
    scene.environmentIntensity = 0.35;
  }

  // ---- フォグ ----
  const fogC = look?.fog.color ?? '#6E3F33';
  scene.fog = new THREE.Fog(fogC, look?.fog.near ?? 40, look?.fog.far ?? 320);

  // ---- 光 ----
  const sunDir = new THREE.Vector3(...((look?.sun.dir ?? [0.08, 0.11, -1]) as [number, number, number])).normalize();
  const sun = new THREE.DirectionalLight(look?.sun.color ?? '#FF9B55', look?.sun.intensity ?? 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = look?.shadow.bias ?? -0.0004;
  sun.shadow.normalBias = look?.shadow.normalBias ?? 0.04;
  Object.assign(sun.shadow.camera, { left: -42, right: 42, top: 42, bottom: -42, near: 10, far: 400 });
  scene.add(sun, sun.target);
  const hemi = new THREE.HemisphereLight(look?.hemi.sky ?? '#2E4A4A', look?.hemi.ground ?? '#3A2418', look?.hemi.intensity ?? 1.3);
  scene.add(hemi);
  const fillDir = new THREE.Vector3(...((look?.fill.dir ?? [0.2, 0.3, 1]) as [number, number, number])).normalize();
  const fill = new THREE.DirectionalLight(look?.fill.color ?? '#FFA040', look?.fill.intensity ?? 0.7);
  fill.position.copy(fillDir).multiplyScalar(50);
  scene.add(fill);

  // 街灯（近い 6 本だけ）
  const streetLights = (data?.lights ?? []).map((l) => new THREE.Vector3(l[0], l[1], l[2]));
  const lamps: THREE.PointLight[] = [];
  for (let i = 0; i < 6; i++) {
    const p = new THREE.PointLight('#FFA040', 0, 30, 2);
    scene.add(p);
    lamps.push(p);
  }

  // ---- 街 ----
  const root = gltf.scene;
  const cityEmi = look?.emissive.city ?? 1.4;
  const statics: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    const st = o.userData?.state;
    if (st === 'broken' || st === 'chunk') o.visible = false;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mt of mats) {
        const sm = mt as THREE.MeshStandardMaterial;
        if (sm.emissiveMap) sm.emissiveIntensity = cityEmi;
        sm.envMapIntensity = 0.5;
      }
      if (!st) statics.push(m);
    }
  });
  scene.add(root);
  root.updateMatrixWorld(true);

  // 壊れるビル
  interface Chunk {
    o: THREE.Object3D;
    base: THREE.Vector3;
    v: THREE.Vector3;
    rv: THREE.Vector3;
  }
  const destructibles: (Destructible & { broken: THREE.Object3D | null; chunks: Chunk[]; intact: THREE.Object3D })[] = [];
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const ctr = new THREE.Vector3();
  for (const dd of data?.destructible ?? []) {
    const g = root.getObjectByName(dd.name);
    if (!g) continue;
    let intact: THREE.Object3D | null = null;
    let broken: THREE.Object3D | null = null;
    const chunks: Chunk[] = [];
    for (const c of g.children) {
      const st = c.userData?.state;
      if (st === 'intact') intact = c;
      else if (st === 'broken') broken = c;
      else if (st === 'chunk') chunks.push({ o: c, base: c.position.clone(), v: new THREE.Vector3(), rv: new THREE.Vector3() });
    }
    if (!intact) continue;
    box.setFromObject(intact);
    box.getSize(size);
    box.getCenter(ctr);
    destructibles.push({
      group: g as THREE.Group,
      body: intact as THREE.Mesh,
      rubble: (broken ?? intact) as THREE.Mesh,
      intact,
      broken,
      chunks,
      x: ctr.x,
      z: ctr.z,
      w: size.x,
      d: size.z,
      h: dd.height || size.y,
      alive: true,
      t: -1,
      dir: Math.random() < 0.5 ? -1 : 1,
    });
  }

  // 燃えている所（壊れるビルの足もと・広場のまわり）
  const pc = data?.anchors.plazaCenter ?? [0, 0, -262];
  const burnSpots = [
    new THREE.Vector3(-9, 0.6, -58),
    new THREE.Vector3(10, 0.6, -128),
    new THREE.Vector3(-8, 0.6, -186),
    new THREE.Vector3(pc[0] + 16, 0.6, pc[2] + 6),
    new THREE.Vector3(pc[0] - 20, 0.6, pc[2] - 12),
  ];

  // ---- 路地と屋上（光線で調べる） ----
  const ray = new THREE.Raycaster();
  const targets = [...statics, ...destructibles.map((d) => d.intact)];
  const half = data?.road.halfWidth ?? 12;
  const walk = data?.road.sidewalk ?? 6;
  const buildingLine = half + walk;
  const avenueEnd = data?.road.avenueEnd ?? -212;
  const alleys: { z: number; side: number }[] = [];
  const dirV = new THREE.Vector3();
  const org = new THREE.Vector3();
  for (const side of [-1, 1]) {
    let runStart: number | null = null;
    for (let z = -20; z > avenueEnd + 6; z -= 2) {
      org.set(side * (buildingLine - 2.5), 3, z);
      dirV.set(side, 0, 0);
      ray.set(org, dirV);
      ray.far = 26;
      const open = ray.intersectObjects(targets, false).length === 0;
      if (open && runStart === null) runStart = z;
      if ((!open || z - 2 <= avenueEnd + 6) && runStart !== null) {
        if (runStart - z >= 4) alleys.push({ z: (runStart + z) / 2, side });
        runStart = null;
      }
    }
  }
  const down = new THREE.Vector3(0, -1, 0);
  const roofAt = (side: number, z: number) => {
    org.set(side * (buildingLine + 3), 120, z);
    ray.set(org, down);
    ray.far = 125;
    const hit = ray.intersectObjects(targets, false)[0];
    return hit ? hit.point.y : 0;
  };

  const tmpV = new THREE.Vector3();
  const focusP = new THREE.Vector3(0, 0, 14);
  let collapsing: Destructible[] = [];
  const order: number[] = [];
  return {
    sky,
    skyMat,
    destructibles,
    burnSpots,
    streetLights,
    alleys,
    roofAt,
    buildingLine,
    plaza: { cx: pc[0], cz: pc[2], r: data?.road.plazaRadius ?? 46 },
    focus(p) {
      focusP.copy(p);
      // 影はプレイヤーの前を中心に（2m 単位で動かして、影のちらつきを抑える）
      const cx = Math.round(p.x / 2) * 2;
      const cz = Math.round((p.z - 26) / 2) * 2;
      sun.target.position.set(cx, 0, cz);
      sun.position.set(cx + sunDir.x * 180, sunDir.y * 180 + 20, cz + sunDir.z * 180);
      sun.target.updateMatrixWorld();
      // 近い街灯
      order.length = 0;
      for (let i = 0; i < streetLights.length; i++) if (streetLights[i].z < p.z + 12 && streetLights[i].z > p.z - 90) order.push(i);
      order.sort((a, b) => Math.abs(streetLights[a].z - p.z + 20) - Math.abs(streetLights[b].z - p.z + 20));
      lamps.forEach((l, i) => {
        const s = streetLights[order[i]];
        if (s) {
          l.position.set(s.x, s.y - 0.4, s.z);
          l.intensity = 60;
        } else l.intensity = 0;
      });
    },
    update(dt, t) {
      skyMat.uniforms.uTime.value = t;
      collapsing = [];
      for (const d of destructibles) {
        if (d.t < 0) continue;
        d.t += dt;
        const k = Math.min(1, d.t / 2.6);
        if (d.t < 0.35) {
          // ゆれてから崩れる
          d.intact.position.x = Math.sin(d.t * 60) * 0.35;
        } else if (d.intact.visible) {
          d.intact.visible = false;
          d.intact.position.x = 0;
          if (d.broken) d.broken.visible = true;
          for (const c of d.chunks) {
            c.o.visible = true;
            c.o.position.copy(c.base);
            tmpV.set(c.base.x - d.x, 0, c.base.z - d.z).normalize();
            c.v.set(tmpV.x * (3 + Math.random() * 4), Math.random() * 2, tmpV.z * (3 + Math.random() * 4));
            c.rv.set((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2);
          }
        }
        if (!d.intact.visible) {
          for (const c of d.chunks) {
            if (!c.o.visible) continue;
            c.v.y -= 18 * dt;
            c.o.position.addScaledVector(c.v, dt);
            c.o.rotation.x += c.rv.x * dt;
            c.o.rotation.z += c.rv.z * dt;
            if (c.o.position.y < -8) c.o.visible = false;
          }
        }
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
      scene.remove(root, sky, sun, sun.target, hemi, fill, ...lamps);
      sun.dispose();
      hemi.dispose();
      fill.dispose();
      lamps.forEach((l) => l.dispose());
      disposables.forEach((x) => x.dispose());
    },
  };
}
