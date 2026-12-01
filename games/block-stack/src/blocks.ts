// ビットコインのブロック（Blender の block を、はばに合わせて のばす）と、正面の「#高さ ₿ 取引の模様」パネル。
// のばし方：はしから EDGE（0.25）以内の点は はしからの距離を保ち、まん中だけ のびちぢみさせる（角の丸みがくずれない）
import * as THREE from 'three';
import { BLOCK_D, BLOCK_H, BLOCK_W } from './config';

const EDGE = 0.25;
const HALF = BLOCK_W / 2;

// 段ごとの色（オレンジ → こがね → あかね … を くりかえす）
const PALETTE = ['#F7931A', '#FF8F1F', '#F59E0B', '#F7801A', '#FF7433', '#EE9A00'];

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
}

export interface Block {
  obj: THREE.Group;
  panel: THREE.MeshBasicMaterial | null;
  w: number;
  dispose(): void;
}

function remapX(src: THREE.BufferGeometry, w: number): THREE.BufferGeometry {
  const g = src.clone();
  const pos = g.attributes.position as THREE.BufferAttribute;
  const half = w / 2;
  const tiny = half < EDGE * 1.2;
  const midScale = Math.max(0, half - EDGE) / (HALF - EDGE);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    let nx: number;
    if (tiny) nx = (x / HALF) * half;
    else if (Math.abs(x) > HALF - EDGE) nx = Math.sign(x) * (half - (HALF - Math.abs(x)));
    else nx = x * midScale;
    pos.setX(i, nx);
  }
  pos.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export class BlockKit {
  private parts: Part[] = [];
  private bodyMats: THREE.MeshStandardMaterial[] = [];
  private panelGeo = new THREE.PlaneGeometry(1, 1);

  constructor(root: THREE.Object3D) {
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const geo = m.geometry.clone();
      geo.applyMatrix4(inv.clone().multiply(m.matrixWorld));
      const mat = (m.material as THREE.MeshPhysicalMaterial).clone();
      mat.envMapIntensity = 0.35;
      if (mat.name === 'blk_top') mat.color.set('#FFB52E');
      if ('clearcoat' in mat) mat.clearcoat = Math.min(mat.clearcoat, 0.35);
      this.parts.push({ geo, mat });
    });
    const body = this.parts.find((p) => p.mat.name === 'blk_body');
    if (body) {
      for (const c of PALETTE) {
        const m = body.mat.clone();
        m.color.set(c);
        this.bodyMats.push(m);
      }
    }
  }

  /** 段 level（1〜）・はば w のブロック。原点は底の中心 */
  /** 色ちがいの数（シェーダーの下準備用） */
  get variants(): number {
    return Math.max(1, this.bodyMats.length);
  }

  make(w: number, level: number, withPanel = true): Block {
    const obj = new THREE.Group();
    const geos: THREE.BufferGeometry[] = [];
    for (const p of this.parts) {
      const g = remapX(p.geo, w);
      geos.push(g);
      const mat = p.mat.name === 'blk_body' && this.bodyMats.length ? this.bodyMats[Math.floor(level / 3) % this.bodyMats.length] : p.mat;
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      obj.add(mesh);
    }
    let panel: THREE.MeshBasicMaterial | null = null;
    let tex: THREE.CanvasTexture | null = null;
    const pw = w - 0.5;
    if (withPanel && pw > 0.35) {
      const ph = 0.6;
      tex = this.panelTexture(level, pw, ph);
      panel = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
      const m = new THREE.Mesh(this.panelGeo, panel);
      m.scale.set(pw, ph, 1);
      m.position.set(0, BLOCK_H * 0.5, BLOCK_D / 2 - 0.035 + 0.012);
      m.renderOrder = 1;
      obj.add(m);
    }
    return {
      obj,
      panel,
      w,
      dispose() {
        geos.forEach((g) => g.dispose());
        tex?.dispose();
        panel?.dispose();
      },
    };
  }

  /** 正面のパネル：#高さ・₿・取引の模様（光るバー） */
  private panelTexture(level: number, pw: number, ph: number): THREE.CanvasTexture {
    const H = 96;
    const W = Math.max(32, Math.min(512, Math.round((H * pw) / ph)));
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    roundRect(g, 2, 2, W - 4, H - 4, 14);
    g.fillStyle = 'rgba(20,12,40,0.88)';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255,214,120,0.9)';
    g.stroke();
    let x = 12;
    // #高さ
    const label = `#${level}`;
    g.font = '800 54px "M PLUS Rounded 1c", sans-serif';
    g.textBaseline = 'middle';
    let lw = g.measureText(label).width;
    if (lw + 24 > W) {
      // 細いブロックでも #高さ は かならず出す（文字を小さく）
      const fs = Math.max(22, Math.floor((54 * (W - 20)) / lw));
      g.font = `800 ${fs}px "M PLUS Rounded 1c", sans-serif`;
      lw = g.measureText(label).width;
    }
    if (lw + 16 < W) {
      g.fillStyle = '#FFFFFF';
      g.fillText(label, x, H / 2 + 2);
      x += lw + 14;
    }
    // ₿ のまる
    if (x + 64 < W) {
      g.beginPath();
      g.arc(x + 30, H / 2, 30, 0, Math.PI * 2);
      g.fillStyle = '#F7931A';
      g.fill();
      g.fillStyle = '#FFFFFF';
      g.font = '800 42px "M PLUS Rounded 1c", sans-serif';
      g.textAlign = 'center';
      g.fillText('₿', x + 30, H / 2 + 2);
      g.textAlign = 'left';
      x += 72;
    }
    // 取引の模様（ならんだ光るバー。段ごとに同じ並び）
    let seed = level * 9301 + 49297;
    const rnd = () => ((seed = (seed * 233280 + 49297) % 233280) / 233280);
    const cols = ['#5CF2FF', '#FFE45C', '#8CFF7A', '#FF8AD8'];
    for (let row = 0; row < 4; row++) {
      let bx = x;
      const by = 16 + row * 17;
      while (bx < W - 16) {
        const bw = 8 + rnd() * 34;
        if (bx + bw > W - 12) break;
        g.fillStyle = cols[Math.floor(rnd() * cols.length)];
        g.globalAlpha = 0.55 + rnd() * 0.45;
        roundRect(g, bx, by, bw, 10, 4);
        g.fill();
        bx += bw + 5;
      }
    }
    g.globalAlpha = 1;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  dispose() {
    this.parts.forEach((p) => {
      p.geo.dispose();
      p.mat.dispose();
    });
    this.bodyMats.forEach((m) => m.dispose());
    this.panelGeo.dispose();
  }
}
