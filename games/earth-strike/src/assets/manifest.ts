// アースストライク！ のアセット一覧（アートチームが生成。元のスクリプトは games/earth-strike/art/）
// 本体は ASSETS だけ import すればよい。ほかの export（CITY・LOOK・FLIPBOOK など）は使うと楽になる補助データ。
//
// ■ 共通
// - 単位はメートル、地面 y=0、正面（顔・砲口・母船の角）は +Z。lookAt(カメラ) でこちらを向く。
// - 宇宙人 4 種は同じアトラス（ベースカラー＋エミッシブ＋ORM）の 1 マテリアル。光るのは ACID の黄緑だけ。
//   読み込んだら material.emissiveIntensity = LOOK.emissive.alien（2.2 前後）にし、ブルームをかけると映える。
//   被弾フラッシュは material.emissive を一瞬白へ寄せる（マテリアルは clone して個体ごとに持つか、共有のまま全体を光らせる）。
// - GLB の画像は EXT_texture_webp（Chrome は OK）。Draco・meshopt は使っていないので GLTFLoader だけで読める。
//
// ■ 虫（bug / bugElite）：SkinnedMesh 1 つ（1152 / 1308 三角形）、剛体スキニング（ボーン 25 本）
//   const g = await loader.loadAsync(ASSETS.bug.url);
//   const one = SkeletonUtils.clone(g.scene);            // three/examples/jsm/utils/SkeletonUtils.js
//   const mixer = new AnimationMixer(one);
//   const clip = (n: string) => AnimationClip.findByName(g.animations, n);
//   mixer.clipAction(clip(ASSETS.bug.anims.run)).play();  // 0.4 秒ループ。1 ループで 2.4m 進む速さ（6 m/s）が基準。
//                                                         // 速さを変えたら action.timeScale = 速さ / 6
//   攻撃: attack（0.8 秒。0.45 秒目で前脚を振り下ろす＝当たり／酸を吐くタイミング）。ループ可。
//   やられ: die（1.0 秒）。action.setLoop(LoopOnce, 1); action.clampWhenFinished = true; 最後はひっくり返って止まる。
//   切りかえは action.crossFadeTo(other, 0.15)。60 体でも mixer.update を毎フレーム全員に呼んで 60fps（計測済み）。
//   遠い個体は mixer.update を 2 フレームに 1 回にすると更に軽い。frustumCulled は false 推奨（スキンの境界箱が小さいため）。
//   ルートモーションなし（その場で動く）。向き・移動は本体で。bugElite は scale 1.45 で使う想定（形も別：骨の装甲・とげ 7 本）。
//
// ■ 円盤（ufo）：SkinnedMesh 1 つ（1114 三角形）。idle（2 秒ループ：ゆれ＋ひれが回る＋瞳が脈動）。
//   撃つ位置はノード "muzzle"（下面の瞳）。getObjectByName('muzzle').getWorldPosition(v)。直径 6.4m。
//
// ■ 歩行メカ（walker）：SkinnedMesh 1 つ（2214 三角形）。高さ約 10m（scale 1.2 で約 12m）。
//   walk（1.6 秒ループ、1 ループ 3.2m＝2 m/s）、fire（1.0 秒、0.35 秒で発射＝反動）、die（2.0 秒、前に崩れて止まる）。
//   ノード "muzzle"（砲口）、"core"（背中の光る核。弱点にするならここ）。
//
// ■ 母船（mothership）：アニメなし（4404 三角形）。全幅約 150m、原点＝三日月の中心。
//   CITY.anchors.mothership に置くと、広場から見上げた構図になる（角がこちらに伸びる）。
//   弱点 wp_0..wp_4（ASSETS.mothership.weakPoints）。各 wp_i の子:
//     wp_i_core  … 光る芯（当たり判定は半径 MOTHERSHIP.weakPointRadius×scale の球）
//     wp_i_lid   … ふた（花びら wp_i_petal_0..5 の親）。開く: 各花びらの rotation.x に MOTHERSHIP.openAngle を足す
//                  （0.4 秒ほどで補間すると「開く」に見える）。手抜きなら lid.scale を 0.01 にするだけでも可。
//   閉じた弱点は芯を暗く（emissiveIntensity 0.3）、開いた弱点は明るく（4 以上）＋脈動させると読みやすい。
//   おすすめの開く順: MOTHERSHIP.openOrder。
//
// ■ 街（city）：city_static（1 メッシュ）＋壊れるビル bldg_00..（ASSETS.city.destructible）。約 3 万三角形。
//   読み込んだら、各 bldg の子で userData.state === 'broken' と 'chunk' を visible=false に（'intact' だけ見せる）。
//   壊す: intact.visible=false; broken.visible=true; chunk を全部 visible=true にして、それぞれ外向き＋下へ落とし、
//         回転させ、地面の下に沈んだら消す（原点はかけらの中心）。同時に explosion / smoke を何枚か。
//   エミッシブ（窓・街灯・ネオン）は emissiveIntensity = LOOK.emissive.city（1.4 前後）。
//   レール・止まる場所・街灯の位置は CITY（glTF 座標そのまま）。街灯の PointLight は近い数本だけにする。
//
// ■ アイテム（pickups）：それぞれ 400 三角形前後、高さ約 1.9m。ノード frame / icon。
//   本体で y 軸回転（0.8 rad/s）＋上下 0.15m のゆれ。icon を逆回転させると形が読みやすい。色＝種類（PALETTE.PICK_*）。
//
// ■ テクスチャ（textures）
//   sky       … 2048×1024 正距円筒。tex.mapping = EquirectangularReflectionMapping; tex.colorSpace = SRGBColorSpace;
//               scene.background = tex（太陽は -Z 方向＝進む方向）。scene.environment にも使える（弱め推奨）。
//   explosion … 8×8＝64 コマの連番（FLIPBOOK.explosion）。通常の αブレンド、depthWrite=false。
//   smoke     … 8×8＝64 コマ（FLIPBOOK.smoke）。通常の αブレンド。
//   flash / acid / shockwave / spark … 加算ブレンド（AdditiveBlending、depthWrite=false）。flash は 2×2＝4 種。
//   コマの UV: flipbookUV(frame, cols, rows) → { offsetX, offsetY, repeatX, repeatY }（tex.flipY は既定の true のまま）

import bugUrl from './bug.glb?url';
import bugEliteUrl from './bug_elite.glb?url';
import ufoUrl from './ufo.glb?url';
import walkerUrl from './walker.glb?url';
import mothershipUrl from './mothership.glb?url';
import cityUrl from './city.glb?url';
import pickupShotgunUrl from './pickup_shotgun.glb?url';
import pickupRocketUrl from './pickup_rocket.glb?url';
import pickupLaserUrl from './pickup_laser.glb?url';
import skyUrl from './sky.webp?url';
import explosionUrl from './explosion.webp?url';
import smokeUrl from './smoke.webp?url';
import flashUrl from './flash.webp?url';
import acidUrl from './acid.webp?url';
import shockwaveUrl from './shockwave.webp?url';
import sparkUrl from './spark.webp?url';
import cityData from './city.json';

export const ASSETS = {
  bug: { url: bugUrl, scale: 1, anims: { run: 'run', attack: 'attack', die: 'die' } },
  bugElite: { url: bugEliteUrl, scale: 1.45, anims: { run: 'run', attack: 'attack', die: 'die' } },
  ufo: { url: ufoUrl, scale: 1, anims: { idle: 'idle' } },
  walker: { url: walkerUrl, scale: 1.2, anims: { walk: 'walk', fire: 'fire', die: 'die' } },
  mothership: { url: mothershipUrl, scale: 1, weakPoints: ['wp_0', 'wp_1', 'wp_2', 'wp_3', 'wp_4'] },
  city: { url: cityUrl, scale: 1, destructible: cityData.destructible.map((d) => d.name) },
  pickups: { shotgun: pickupShotgunUrl, rocket: pickupRocketUrl, laser: pickupLaserUrl },
  textures: {
    sky: skyUrl,
    explosion: explosionUrl,
    smoke: smokeUrl,
    flash: flashUrl,
    acid: acidUrl,
    shockwave: shockwaveUrl,
    spark: sparkUrl,
  } as { [name: string]: string },
};

/** アニメの長さ（秒）と、動きの中の大事な瞬間（秒） */
export const ANIM = {
  bug: { run: 0.4, attack: 0.8, die: 1.0, attackHitAt: 0.45, runSpeed: 6 },
  ufo: { idle: 2.0 },
  walker: { walk: 1.6, fire: 1.0, die: 2.0, fireAt: 0.35, walkSpeed: 2 },
};

export const MOTHERSHIP = {
  weakPointRadius: 3.2,
  openAngle: -1.15, // 花びらの rotation.x に足す（ラジアン）
  petals: 6,
  openOrder: [2, 0, 4, 1, 3],
};

export const FLIPBOOK = {
  explosion: { cols: 8, rows: 8, frames: 64, fps: 40 }, // 1.6 秒。大きい爆発は fps を下げてゆっくり
  smoke: { cols: 8, rows: 8, frames: 64, fps: 24 },
  flash: { cols: 2, rows: 2, frames: 4, fps: 0 }, // 毎発ランダムに 1 つ選ぶ
};

export function flipbookUV(frame: number, cols: number, rows: number) {
  const f = Math.max(0, Math.min(cols * rows - 1, Math.floor(frame)));
  const c = f % cols;
  const r = Math.floor(f / cols);
  return { offsetX: c / cols, offsetY: 1 - (r + 1) / rows, repeatX: 1 / cols, repeatY: 1 / rows };
}

/** 街のレール・止まる場所・目印（glTF 座標。進む方向は -Z） */
export const CITY = cityData as {
  rail: number[][];
  stops: { [k: string]: { pos: number[]; look: number[] } };
  anchors: { mothership: number[]; walker: number[]; plazaCenter: number[] };
  road: { halfWidth: number; sidewalk: number; avenueEnd: number; plazaRadius: number };
  lights: number[][];
  destructible: { name: string; center: number[]; height: number; brokenHeight: number; chunks: number }[];
};

/** 美術方針（art/STYLE.md）の色。HUD・エフェクト・ライトはここから取る */
export const PALETTE = {
  SKY_GLOW: '#FFC27A', SKY_EMBER: '#F2703A', SKY_RUST: '#9C3328', SKY_OXBLOOD: '#3A1C1F', SKY_ZENITH: '#0E1A1C', FOG: '#6E3F33',
  CONCRETE_LIT: '#B98A6A', CONCRETE: '#4E4642', ASPHALT: '#232120', SHADOW_TEAL: '#12292B', SODIUM: '#FFA040',
  WINDOW_WARM: '#FFE2B0', NEON_RED: '#FF4A1F', NEON_YELLOW: '#FFD23F', BTC: '#F7931A',
  CHITIN: '#15140F', CHITIN_SHEEN: '#3E4A38', BONE: '#D8D0BA', BONE_SHADE: '#7C7462', ACID: '#C8FF2E', ACID_DEEP: '#4F9A0C', CORE_WHITE: '#F8FFD8',
  HUD_WHITE: '#F4EFE6', HUD_INK: '#0E1A1C', FIRE_CORE: '#FFFFFF', FIRE_HOT: '#FFE08A', FIRE: '#FF8A1F', FIRE_DEEP: '#C2341C', SMOKE: '#2A2422',
  PICK_SHOTGUN: '#FFB000', PICK_ROCKET: '#FF4A2E', PICK_LASER: '#7FF6FF',
} as const;

/** 確認用ビューアで決めた見え方（Three.js r187）。合わせると、art/ のレンダーと同じ絵になる */
export const LOOK = {
  toneMapping: 'ACESFilmic', exposure: 1.0,
  sun: { color: '#FF9B55', intensity: 3.2, dir: [0.08, 0.11, -1] }, // 奥（-Z）の低い空から＝敵は逆光で輪郭が光る
  hemi: { sky: '#2E4A4A', ground: '#3A2418', intensity: 1.3 },
  fill: { color: '#FFA040', intensity: 0.7, dir: [0.2, 0.3, 1] }, // カメラ側からの弱い街灯の照り返し
  fog: { color: '#6E3F33', near: 40, far: 320 },
  bloom: { strength: 0.7, radius: 0.5, threshold: 0.82 }, // UnrealBloomPass
  emissive: { alien: 2.2, city: 1.4, pickup: 2.0 },
  shadow: { bias: -0.0004, normalBias: 0.04 },
};
