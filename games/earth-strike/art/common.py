"""アースストライク！ アートの共通部品（Blender 5.0、ヘッドレス）。

- パレット（STYLE.md と同じ 16 進）
- 宇宙人アトラス alien_atlas（512px：ベースカラー／エミッシブ／ORM）を numpy で手続き的に描く
- 低ポリの形（チューブ・回転体・変形した球）を bmesh なしで作るヘルパー
- 剛体スキニング（パーツごとに 1 本のボーンへ重み 1）と、行列で姿勢を決めるアニメの焼き込み
- GLB 書き出し（アニメは NLA トラック名＝クリップ名）
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

ASSETS = os.path.normpath(os.path.join(HERE, '..', 'src', 'assets'))
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def arg(name, default=None):
    return ARGV[ARGV.index(name) + 1] if name in ARGV else default


PREVIEW = arg('--preview')

# ---------------------------------------------------------------- palette
P = dict(
    SKY_GLOW='#FFC27A', SKY_EMBER='#F2703A', SKY_RUST='#9C3328', SKY_OXBLOOD='#3A1C1F', SKY_ZENITH='#0E1A1C', FOG='#6E3F33',
    CONCRETE_LIT='#B98A6A', CONCRETE='#4E4642', ASPHALT='#232120', SHADOW_TEAL='#12292B', SODIUM='#FFA040',
    WINDOW_WARM='#FFE2B0', NEON_RED='#FF4A1F', NEON_YELLOW='#FFD23F', BTC='#F7931A',
    CHITIN='#15140F', CHITIN_SHEEN='#3E4A38', BONE='#D8D0BA', BONE_SHADE='#7C7462', ACID='#C8FF2E', ACID_DEEP='#4F9A0C',
    CORE_WHITE='#F8FFD8', HUD_WHITE='#F4EFE6', SMOKE='#2A2422',
    PICK_SHOTGUN='#FFB000', PICK_ROCKET='#FF4A2E', PICK_LASER='#7FF6FF',
)


def srgb(h):
    """'#RRGGBB' → numpy sRGB 0..1（画像に書く値）"""
    h = P.get(h, h).lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


def lin(h):
    return rig.hexcolor(P.get(h, h))


# ---------------------------------------------------------------- noise
def value_noise(w, h, cells, seed=0, wrap=True):
    rng = np.random.default_rng(seed)
    cx, cy = cells if isinstance(cells, tuple) else (cells, cells)
    g = rng.random((cy + 1, cx + 1)).astype(np.float32)
    if wrap:
        g[:, -1] = g[:, 0]
        g[-1, :] = g[0, :]
    xs = np.linspace(0, cx, w, endpoint=False)
    ys = np.linspace(0, cy, h, endpoint=False)
    x0 = np.floor(xs).astype(int)
    y0 = np.floor(ys).astype(int)
    fx = xs - x0
    fy = ys - y0
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    a = g[y0][:, x0]
    b = g[y0][:, x0 + 1]
    c = g[y0 + 1][:, x0]
    d = g[y0 + 1][:, x0 + 1]
    top = a + (b - a) * fx[None, :]
    bot = c + (d - c) * fx[None, :]
    return top + (bot - top) * fy[:, None]


def fbm(w, h, base=4, octaves=5, seed=0, wrap=True, aspect=1):
    out = np.zeros((h, w), np.float32)
    amp, tot = 1.0, 0.0
    bx, by = base if isinstance(base, tuple) else (base * aspect, base)
    for o in range(octaves):
        out += amp * value_noise(w, h, (max(1, int(bx * 2 ** o)), max(1, int(by * 2 ** o))), seed + o * 17, wrap)
        tot += amp
        amp *= 0.5
    return out / tot


def voronoi(w, h, n, seed=0, wrap=True, aspect=1.0):
    """(d1, d2, id) 0..1 空間。wrap=True で横方向だけでなく両方向タイル。"""
    # ジッターつき格子（点が重なると、くさび形のにじみが出るので純粋な乱数は使わない）
    rng = np.random.default_rng(seed)
    g = max(2, int(round(math.sqrt(n))))
    gy, gx = np.mgrid[0:g, 0:g].astype(np.float32)
    pts = np.stack([(gx.ravel() + 0.5 + (rng.random(g * g) - 0.5) * 0.75) / g,
                    (gy.ravel() + 0.5 + (rng.random(g * g) - 0.5) * 0.75) / g], 1).astype(np.float32)
    n = len(pts)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    xs = (xs + 0.5) / w
    ys = (ys + 0.5) / h
    offs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 0), (0, 1), (1, -1), (1, 0), (1, 1)] if wrap else [(0, 0)]
    allp = np.array([(px + ox, py + oy) for (px, py) in pts for ox, oy in offs], np.float32)
    owner = np.repeat(np.arange(n), len(offs))
    d = np.sqrt(((xs[None] - allp[:, 0, None, None]) * aspect) ** 2 + (ys[None] - allp[:, 1, None, None]) ** 2)
    order = np.argsort(d, axis=0)[:2]
    d1 = np.take_along_axis(d, order[0:1], 0)[0]
    d2 = np.take_along_axis(d, order[1:2], 0)[0]
    ids = owner[order[0]]
    return d1, d2, ids


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t)[..., None] if np.ndim(t) else t
    return a + (b - a) * t


# ---------------------------------------------------------------- images
def to_image(name, rgb, alpha=None, colorspace='sRGB'):
    """rgb: (h, w, 3) 0..1、行0＝画像の上。Blender の画像（下から）に変換。"""
    h, w = rgb.shape[:2]
    img = bpy.data.images.get(name) or bpy.data.images.new(name, w, h, alpha=alpha is not None)
    if img.size[0] != w:
        img.scale(w, h)
    # 色空間は画素を書く前に（あとで変えると生成画像が作り直されて真っ黒になる）
    img.colorspace_settings.name = colorspace
    a = np.ones((h, w, 1), np.float32) if alpha is None else alpha[..., None].astype(np.float32)
    px = np.ascontiguousarray(np.concatenate([np.clip(rgb, 0, 1).astype(np.float32), a], axis=2)[::-1])
    img.pixels.foreach_set(px.ravel())
    img.update()
    img.pack()
    return img


def save_png(img, path):
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()


# ---------------------------------------------------------------- alien atlas
# 512×512。上半分＝2 枚の「面」テクスチャ、下半分＝8×4 のパレットセル（各 64px、縦グラデーション）。
#   SHELL  : u 0.0–0.5, v 0.5–1.0  殻（u＝胴のまわり、v＝前→後ろ）。帯状の板＋すき間が光る
#   ARMOR  : u 0.5–1.0, v 0.5–1.0  骨の装甲（ボロノイの板＋溝が ACID_DEEP でかすかに光る）
#   CELLS  : 名前 → (列, 行)。行 0 が v=0.5 のすぐ下
ATLAS = 512
CELLS = {}
_cell_defs = [
    # name, top color, bottom color, emissive top, emissive bottom, rough, metal
    ('chitin', 'CHITIN_SHEEN', 'CHITIN', None, None, 0.28, 0.15),
    ('chitin_dark', '#0B0A08', '#1C1D16', None, None, 0.45, 0.0),
    ('bone', 'BONE', 'BONE_SHADE', None, None, 0.62, 0.0),
    ('bone_tip', 'ACID', 'BONE', 'ACID', '#000000', 0.5, 0.0),     # 上（v 大）が光る
    ('acid', 'ACID', 'ACID_DEEP', 'ACID', 'ACID_DEEP', 0.3, 0.0),
    ('core', 'CORE_WHITE', 'ACID', 'CORE_WHITE', 'ACID', 0.2, 0.0),
    ('eye', '#060805', '#101408', 'ACID', 'ACID_DEEP', 0.08, 0.0),
    ('leg', 'BONE_SHADE', 'CHITIN', None, None, 0.35, 0.1),
    ('metal', '#3A3833', '#141311', None, None, 0.4, 0.8),
    ('acid_dim', 'ACID_DEEP', '#1A3005', 'ACID_DEEP', '#000000', 0.35, 0.0),
    ('inner', '#2B0F0C', '#0A0606', '#3A0A04', '#000000', 0.6, 0.0),  # 傷口・口の中
    ('spine', 'BONE', 'CHITIN', None, None, 0.4, 0.0),
    ('bone_glow_edge', 'BONE', 'BONE_SHADE', '#000000', 'ACID_DEEP', 0.6, 0.0),
    ('white_hot', '#FFFFFF', 'CORE_WHITE', '#FFFFFF', 'CORE_WHITE', 0.2, 0.0),
]


def cell_uv(name, t=0.5, s=0.5):
    """セル内の UV（t: 0=下 1=上、s: 横）。端のにじみを避けて内側 10% を使う。"""
    col, row = CELLS[name]
    cw = 0.5 / 8 * 2  # 8 列で u 全幅 → 1/8
    cw = 1 / 8
    ch = 0.5 / 4
    u = col * cw + cw * (0.15 + 0.7 * s)
    v = 0.5 - (row + 1) * ch + ch * (0.12 + 0.76 * t)
    return (u, v)


def tri(x):
    """三角波（0→1→0…）：UV を鏡でくり返すとき用"""
    x = x % 2.0
    return 2.0 - x if x > 1.0 else x


def region_uv(region, s, t):
    """SHELL / ARMOR の UV。s, t は 0..1。"""
    # 1 を超えたら折り返し（鏡）でくり返す：つなぎ目で UV が逆走しない
    s = s % 2.0
    if s > 1.0:
        s = 2.0 - s
    t = min(max(t, 0.0), 1.0)
    u0 = 0.0 if region == 'SHELL' else 0.5
    return (u0 + 0.004 + s * 0.492, 0.5 + 0.004 + t * 0.492)


def build_alien_atlas():
    N = ATLAS
    base = np.zeros((N, N, 3), np.float32)
    emit = np.zeros((N, N, 3), np.float32)
    orm = np.zeros((N, N, 3), np.float32)
    orm[..., 0] = 1.0
    H = N // 2
    # --- SHELL (rows 0..H of the image = v 0.5..1, image row 0 = v 1)
    w = H
    yy, xx = np.mgrid[0:w, 0:w].astype(np.float32) / w
    t = 1 - yy  # v: 0 前 → 1 後ろ（画像では下が前）
    s = xx
    bands = 5
    bt = t * bands
    band_f = bt - np.floor(bt)          # 板の中の位置
    warp = fbm(w, w, 3, 4, seed=3) * 0.25
    seam = np.abs(((t + warp * 0.12) * bands) % 1.0 - 0.0)
    seam = np.minimum(seam, 1 - seam)
    seam_line = 1 - smooth(0.0, 0.06, seam)
    # 背中の中心線（s=0.25 と 0.75 が背と腹になるように回転体を作る：s=0.25 を背中に）
    dorsal = np.exp(-((s - 0.25) ** 2) / 0.0015)
    side_spots = np.exp(-((s - 0.08) ** 2) / 0.0006) + np.exp(-((s - 0.42) ** 2) / 0.0006)
    spots = side_spots * (np.sin(bt * math.pi * 2 - 1.2) > 0.85)
    n = fbm(w, w, 6, 5, seed=11)
    d1, d2, _ = voronoi(w, w, 90, seed=5)
    pits = smooth(0.0, 0.018, d1)
    sheen = smooth(0.15, 0.95, 1 - band_f) * 0.7 + 0.3 * n
    c0, c1 = srgb('CHITIN'), srgb('CHITIN_SHEEN')
    shell = mix(c0, c1, np.clip(sheen * 0.85, 0, 1))
    shell *= (0.75 + 0.25 * pits)[..., None]
    belly = np.exp(-((s - 0.75) ** 2) / 0.02)
    shell = mix(shell, srgb('#2A2618'), belly * 0.6)
    crackmask = smooth(0.42, 0.62, fbm(w, w, 4, 3, seed=19))  # すき間は所々だけ光る（全部光るとハチの縞に見える）
    glow = np.clip(seam_line * crackmask * (0.6 + 0.4 * n) + dorsal * 0.25 * (band_f < 0.35) + spots * 0.9, 0, 1)
    shell = mix(shell, srgb('#050604'), seam_line * 0.8)
    shell = mix(shell, srgb('ACID_DEEP'), glow * 0.6)
    e = mix(np.zeros(3, np.float32), srgb('ACID'), glow)
    base[0:H, 0:H] = shell
    emit[0:H, 0:H] = e
    orm[0:H, 0:H, 1] = 0.22 + 0.25 * (1 - pits) + 0.15 * n
    orm[0:H, 0:H, 2] = 0.2
    # --- ARMOR
    d1, d2, ids = voronoi(w, w, 16, seed=21, aspect=1.0)
    edge = d2 - d1
    groove = 1 - smooth(0.0, 0.009, edge)
    bevel = smooth(0.0, 0.05, edge)
    n2 = fbm(w, w, 5, 5, seed=31)
    rng = np.random.default_rng(4)
    tint = rng.random(64)[ids] * 0.12
    armor = mix(srgb('BONE_SHADE'), srgb('BONE'), np.clip(0.55 + 0.45 * bevel - tint + (n2 - 0.5) * 0.25, 0, 1))
    armor = mix(armor, srgb('#3A342A'), groove * 0.75)
    # 細い筋（陶器の貫入）
    cracks = 1 - smooth(0.0, 0.006, np.abs(fbm(w, w, 9, 3, seed=8) - 0.5))
    armor = mix(armor, srgb('BONE_SHADE'), cracks * 0.35)
    glow2 = groove * smooth(0.6, 0.7, fbm(w, w, 2, 3, seed=40))
    base[0:H, H:N] = mix(armor, srgb('ACID_DEEP'), glow2 * 0.5)
    emit[0:H, H:N] = mix(np.zeros(3, np.float32), srgb('ACID'), glow2 * 0.7)
    orm[0:H, H:N, 1] = 0.55 + 0.2 * n2 + groove * 0.2
    orm[0:H, H:N, 2] = 0.0
    # --- CELLS
    cw, ch = N // 8, H // 4
    vg = np.linspace(1, 0, ch, dtype=np.float32)[:, None]  # 画像の上＝t=1
    nz = fbm(N, H, 8, 4, seed=77)
    for i, (name, ct, cb, et, eb, r, m) in enumerate(_cell_defs):
        col, row = i % 8, i // 8
        CELLS[name] = (col, row)
        y0 = H + row * ch
        x0 = col * cw
        g = np.repeat(vg, cw, axis=1)
        sl = (slice(y0, y0 + ch), slice(x0, x0 + cw))
        base[sl] = mix(srgb(cb), srgb(ct), g) * (0.92 + 0.08 * nz[sl[0].start - H:sl[0].stop - H, sl[1]])[..., None]
        if et:
            emit[sl] = mix(srgb(eb), srgb(et), g)
        orm[sl + (1,)] = r
        orm[sl + (2,)] = m
    imgs = (to_image('alien_base', base), to_image('alien_emit', emit), to_image('alien_orm', orm, colorspace='Non-Color'))
    return imgs


_ALIEN_MAT = {}


def atlas_material(name, imgs, emit_strength=1.0):
    """ベースカラー＋エミッシブ＋ORM（G=粗さ, B=金属）の 1 マテリアル。glTF にそのまま出る形。"""
    if name in _ALIEN_MAT:
        return _ALIEN_MAT[name]
    base_img, emit_img, orm_img = imgs
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get('Principled BSDF')
    tb = nt.nodes.new('ShaderNodeTexImage')
    tb.image = base_img
    te = nt.nodes.new('ShaderNodeTexImage')
    te.image = emit_img
    to = nt.nodes.new('ShaderNodeTexImage')
    to.image = orm_img
    sep = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(tb.outputs['Color'], b.inputs['Base Color'])
    nt.links.new(te.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = emit_strength
    nt.links.new(to.outputs['Color'], sep.inputs['Color'])
    nt.links.new(sep.outputs['Green'], b.inputs['Roughness'])
    nt.links.new(sep.outputs['Blue'], b.inputs['Metallic'])
    _ALIEN_MAT[name] = m
    return m


def set_emit_strength(mat, s):
    mat.node_tree.nodes.get('Principled BSDF').inputs['Emission Strength'].default_value = s


# ---------------------------------------------------------------- geometry
class Part:
    """頂点・面・面ごとの UV を貯めて、最後に 1 つのメッシュにする。"""

    def __init__(self, name):
        self.name = name
        self.v = []
        self.f = []
        self.uv = []   # 面ごとに [(u,v),...]
        self.bone = []  # 頂点ごとのボーン名
        self.smooth = []

    def add(self, verts, faces, uvs, bone=None, smooth=True):
        o = len(self.v)
        self.v += [tuple(x) for x in verts]
        self.bone += [bone] * len(verts)
        for f, u in zip(faces, uvs):
            self.f.append([i + o for i in f])
            self.uv.append(u)
            self.smooth.append(smooth)
        return self

    def tris(self):
        return sum(len(f) - 2 for f in self.f)

    def to_object(self, mat=None, sharp_angle=50, ao=None):
        """ao(pos, normal) → 0..1 を頂点カラー（COLOR_0）に焼く。Three.js ではベースカラーに掛け算（光る部分は変わらない）"""
        me = bpy.data.meshes.new(self.name)
        me.from_pydata(self.v, [], self.f)
        me.update()
        if ao is not None:
            ca = me.color_attributes.new(name='Col', type='BYTE_COLOR', domain='CORNER')
            for poly in me.polygons:
                nrm = poly.normal
                for li in poly.loop_indices:
                    v = me.vertices[me.loops[li].vertex_index].co
                    c = max(0.0, min(1.0, ao(v, nrm)))
                    ca.data[li].color = (c, c, c, 1.0)
            me.color_attributes.active_color = ca
        uvl = me.uv_layers.new(name='UVMap')
        li = 0
        for poly, uvs in zip(me.polygons, self.uv):
            for k, loop in enumerate(poly.loop_indices):
                uvl.data[loop].uv = uvs[k]
        for poly, sm in zip(me.polygons, self.smooth):
            poly.use_smooth = sm
        if sharp_angle:
            me.set_sharp_from_angle(angle=math.radians(sharp_angle))
        if mat:
            me.materials.append(mat)
        ob = bpy.data.objects.new(self.name, me)
        bpy.context.scene.collection.objects.link(ob)
        groups = {}
        for i, b in enumerate(self.bone):
            if b is None:
                continue
            groups.setdefault(b, []).append(i)
        for b, idx in groups.items():
            ob.vertex_groups.new(name=b).add(idx, 1.0, 'REPLACE')
        return ob


def _frame_at(points, i, up=Vector((0, 0, 1))):
    n = len(points)
    if i == 0:
        d = points[1] - points[0]
    elif i == n - 1:
        d = points[-1] - points[-2]
    else:
        d = (points[i + 1] - points[i - 1])
    d = d.normalized()
    ref = up if abs(d.dot(up)) < 0.95 else Vector((1, 0, 0))
    x = d.cross(ref).normalized()
    y = d.cross(x).normalized()
    return d, x, y


def tube(part, pts, radii, sides=5, uv=None, bone=None, cap_start=True, cap_end=True, flat=None, up=(0, 0, 1), twist=0.0, smooth=True, face_uv=None):
    """ポリラインに沿ったチューブ。radii は数値 or (rx, ry)。uv(t, s) → (u, v)。半径 0 の端は尖る。"""
    pts = [Vector(p) for p in pts]
    up = Vector(up)
    verts, faces, uvs = [], [], []
    rings = []
    for i, p in enumerate(pts):
        d, x, y = _frame_at(pts, i, up)
        r = radii[i]
        rx, ry = (r, r) if not isinstance(r, (tuple, list)) else r
        if rx < 1e-5 and ry < 1e-5:
            rings.append([len(verts)])
            verts.append(p)
            continue
        ring = []
        for k in range(sides):
            a = 2 * math.pi * k / sides + twist
            ring.append(len(verts))
            verts.append(p + x * math.cos(a) * rx + y * math.sin(a) * ry)
        rings.append(ring)
    n = len(pts)
    uvf = uv or (lambda t, s: (0.5, 0.5))
    for i in range(n - 1):
        A, B = rings[i], rings[i + 1]
        t0, t1 = i / (n - 1), (i + 1) / (n - 1)
        if len(A) == 1 and len(B) == 1:
            continue
        if len(A) == 1 or len(B) == 1:
            tip, ring, tt, tr = (A[0], B, t0, t1) if len(A) == 1 else (B[0], A, t1, t0)
            for k in range(sides):
                k2 = (k + 1) % sides
                if len(A) == 1:
                    faces.append([tip, ring[k2], ring[k]])
                else:
                    faces.append([ring[k], ring[k2], tip])
                s0, s1 = k / sides, (k + 1) / sides
                if len(A) == 1:
                    uvs.append([uvf(tt, (s0 + s1) / 2), uvf(tr, s1), uvf(tr, s0)])
                else:
                    uvs.append([uvf(tr, s0), uvf(tr, s1), uvf(tt, (s0 + s1) / 2)])
            continue
        for k in range(sides):
            k2 = (k + 1) % sides
            faces.append([A[k], A[k2], B[k2], B[k]])
            s0, s1 = k / sides, (k + 1) / sides
            if face_uv:
                uvs.append(face_uv(t0, t1, s0, s1))
            else:
                uvs.append([uvf(t0, s0), uvf(t0, s1), uvf(t1, s1), uvf(t1, s0)])
    if cap_start and len(rings[0]) > 1:
        faces.append(list(reversed(rings[0])))
        uvs.append([uvf(0, 0.5)] * sides)
    if cap_end and len(rings[-1]) > 1:
        faces.append(list(rings[-1]))
        uvs.append([uvf(1, 0.5)] * sides)
    part.add(verts, faces, uvs, bone, smooth)
    return part


def lathe(part, profile, sides=16, center=(0, 0, 0), uv=None, bone=None, axis='Z', rot=None, scale=(1, 1, 1), smooth=True, close_top=True, close_bottom=True, deform=None):
    """profile: [(r, h), ...] 下から上。axis 方向の回転体。uv(t, s)。deform(v)->v で頂点を変形。"""
    c = Vector(center)
    verts, faces, uvs = [], [], []
    rings = []
    uvf = uv or (lambda t, s: (0.5, 0.5))
    n = len(profile)
    M = rot.to_matrix() if rot is not None else Matrix.Identity(3)
    for i, (r, h) in enumerate(profile):
        if r < 1e-5:
            rings.append([len(verts)])
            p = Vector((0, 0, h))
            if axis == 'Y':
                p = Vector((0, h, 0))
            v = M @ Vector((p.x * scale[0], p.y * scale[1], p.z * scale[2])) + c
            verts.append(deform(v) if deform else v)
            continue
        ring = []
        for k in range(sides):
            a = 2 * math.pi * k / sides
            if axis == 'Z':
                p = Vector((math.cos(a) * r, math.sin(a) * r, h))
            else:  # Y 軸：前後に長い
                p = Vector((math.cos(a) * r, h, math.sin(a) * r))
            v = M @ Vector((p.x * scale[0], p.y * scale[1], p.z * scale[2])) + c
            ring.append(len(verts))
            verts.append(deform(v) if deform else v)
        rings.append(ring)
    for i in range(n - 1):
        A, B = rings[i], rings[i + 1]
        t0, t1 = i / (n - 1), (i + 1) / (n - 1)
        for k in range(sides):
            k2 = (k + 1) % sides
            s0, s1 = k / sides, (k + 1) / sides
            if axis == 'Y':
                s0, s1 = 1 - s0, 1 - s1
            if len(A) == 1 and len(B) == 1:
                break
            if len(A) == 1:
                faces.append([A[0], B[k2], B[k]] if axis == 'Z' else [A[0], B[k], B[k2]])
                uvs.append([uvf(t0, (s0 + s1) / 2), uvf(t1, s1), uvf(t1, s0)] if axis == 'Z' else [uvf(t0, (s0 + s1) / 2), uvf(t1, s0), uvf(t1, s1)])
            elif len(B) == 1:
                faces.append([A[k], A[k2], B[0]] if axis == 'Z' else [A[k2], A[k], B[0]])
                uvs.append([uvf(t0, s0), uvf(t0, s1), uvf(t1, (s0 + s1) / 2)] if axis == 'Z' else [uvf(t0, s1), uvf(t0, s0), uvf(t1, (s0 + s1) / 2)])
            else:
                if axis == 'Z':
                    faces.append([A[k], A[k2], B[k2], B[k]])
                    uvs.append([uvf(t0, s0), uvf(t0, s1), uvf(t1, s1), uvf(t1, s0)])
                else:
                    faces.append([A[k], B[k], B[k2], A[k2]])
                    uvs.append([uvf(t0, s0), uvf(t1, s0), uvf(t1, s1), uvf(t0, s1)])
    if close_bottom and len(rings[0]) > 1:
        faces.append(list(reversed(rings[0])) if axis == 'Z' else list(rings[0]))
        uvs.append([uvf(0, 0.5)] * sides)
    if close_top and len(rings[-1]) > 1:
        faces.append(list(rings[-1]) if axis == 'Z' else list(reversed(rings[-1])))
        uvs.append([uvf(1, 0.5)] * sides)
    part.add(verts, faces, uvs, bone, smooth)
    return part


def box(part, center, size, uv=None, bone=None, rot=None, smooth=False, taper=1.0):
    """直方体（taper で上面を縮める）。uv: 面ごとに cell 名か関数(face_index, corner)"""
    cx, cy, cz = center
    sx, sy, sz = (s / 2 for s in size)
    M = rot.to_matrix() if rot is not None else Matrix.Identity(3)
    pts = []
    for z in (-1, 1):
        for y in (-1, 1):
            for x in (-1, 1):
                k = taper if z > 0 else 1
                pts.append(M @ Vector((x * sx * k, y * sy * k, z * sz)) + Vector(center))
    faces = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    uvf = uv if callable(uv) else (lambda fi, k: cell_uv(uv or 'bone', [0, 0, 1, 1][k], [0, 1, 1, 0][k]))
    uvs = [[uvf(fi, k) for k in range(4)] for fi in range(6)]
    part.add(pts, faces, uvs, bone, smooth)
    return part


def ao_height(z0, z1, low=0.45, down=0.55):
    """下ほど暗く、下向きの面はさらに暗い（安い AO）"""
    def f(v, n):
        t = (v.z - z0) / (z1 - z0)
        t = max(0.0, min(1.0, t))
        h = low + (1 - low) * (t * t * (3 - 2 * t))
        d = 1.0 - (1 - down) * max(0.0, -n.z)
        return h * d
    return f


# ---------------------------------------------------------------- armature & animation
def bone_matrix(head, tail, zref):
    """Blender のボーン行列（Y＝ボーン方向、Z＝zref に寄せる）。"""
    head, tail, zref = Vector(head), Vector(tail), Vector(zref)
    y = (tail - head).normalized()
    z = (zref - y * zref.dot(y))
    if z.length < 1e-6:
        z = Vector((0, 0, 1)) if abs(y.z) < 0.9 else Vector((0, 1, 0))
        z = z - y * z.dot(y)
    z.normalize()
    x = y.cross(z)
    m = Matrix((x, y, z)).transposed().to_4x4()
    m.translation = head
    return m


class Rig:
    """bones: [(name, parent, head, tail, zref)] 。姿勢は「アーマチュア空間の 4x4」で与えて焼き込む。"""

    def __init__(self, name, bones):
        self.name = name
        self.defs = {b[0]: b for b in bones}
        self.order = [b[0] for b in bones]
        arm = bpy.data.armatures.new(name)
        ob = bpy.data.objects.new(name, arm)
        bpy.context.scene.collection.objects.link(ob)
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.mode_set(mode='EDIT')
        for n, parent, head, tail, zref in bones:
            eb = arm.edit_bones.new(n)
            eb.head = Vector(head)
            eb.tail = Vector(tail)
            eb.align_roll(Vector(zref))
            if parent:
                eb.parent = arm.edit_bones[parent]
            eb.use_deform = True
        bpy.ops.object.mode_set(mode='OBJECT')
        self.ob = ob
        self.rest = {b.name: b.matrix_local.copy() for b in arm.bones}
        for pb in ob.pose.bones:
            pb.rotation_mode = 'QUATERNION'

    def rest_pose(self):
        return {n: self.rest[n].copy() for n in self.order}

    def child_of(self, poses, name, delta=None):
        """親の姿勢に、休みの相対行列＋ローカル回転 delta を掛けた姿勢。"""
        parent = self.defs[name][1]
        L = self.rest[parent].inverted() @ self.rest[name] if parent else self.rest[name]
        P = poses[parent] if parent else Matrix.Identity(4)
        D = delta if delta is not None else Matrix.Identity(4)
        return P @ L @ D

    def key(self, poses, frame):
        for n in self.order:
            parent = self.defs[n][1]
            L = self.rest[parent].inverted() @ self.rest[n] if parent else self.rest[n]
            P = poses[parent] if parent else Matrix.Identity(4)
            B = L.inverted() @ P.inverted() @ poses[n]
            pb = self.ob.pose.bones[n]
            loc, rot, sca = B.decompose()
            pb.location = loc
            pb.rotation_quaternion = rot
            pb.scale = sca
            pb.keyframe_insert('location', frame=frame)
            pb.keyframe_insert('rotation_quaternion', frame=frame)
            pb.keyframe_insert('scale', frame=frame)

    def clip(self, name, frames, pose_fn):
        """pose_fn(f) → {bone: Matrix}（アーマチュア空間）。NLA トラック name に積む。"""
        ad = self.ob.animation_data or self.ob.animation_data_create()
        act = bpy.data.actions.new(name)
        ad.action = act
        for f in range(frames + 1):
            self.key(pose_fn(f), f)
        # 四元数の符号の飛びを直す
        ad.action = None
        tr = ad.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 0, act)
        st.name = name
        tr.mute = False
        return act

    def bind(self, mesh_ob):
        mesh_ob.parent = self.ob
        mod = mesh_ob.modifiers.new('Armature', 'ARMATURE')
        mod.object = self.ob
        return mesh_ob


def ik2(hip, foot, a, b, pole):
    """2 本のボーンの IK。knee の位置を返す。"""
    hip, foot, pole = Vector(hip), Vector(foot), Vector(pole)
    d = foot - hip
    L = d.length
    L = min(max(L, abs(a - b) + 1e-3), a + b - 1e-3)
    dirv = d.normalized()
    ca = (a * a + L * L - b * b) / (2 * a * L)
    ca = max(-1, min(1, ca))
    sa = math.sqrt(1 - ca * ca)
    perp = pole - dirv * pole.dot(dirv)
    perp.normalize()
    return hip + dirv * (ca * a) + perp * (sa * a)


def mat_t(v):
    return Matrix.Translation(Vector(v))


def mat_r(x=0, y=0, z=0):
    """度。XYZ の順。"""
    from mathutils import Euler
    return Euler((math.radians(x), math.radians(y), math.radians(z)), 'XYZ').to_matrix().to_4x4()


# ---------------------------------------------------------------- export
def export_glb(path, objs, anims=False, fps=30):
    sc = bpy.context.scene
    sc.render.fps = fps
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_apply=False,
              export_yup=True, export_texcoords=True, export_normals=True, export_cameras=False, export_lights=False,
              export_image_format='WEBP', export_image_quality=88, export_extras=True)
    if any(o.type == 'MESH' and o.data.color_attributes for o in objs):
        kw.update(export_vertex_color='ACTIVE')
    if anims:
        kw.update(export_animations=True, export_animation_mode='NLA_TRACKS', export_force_sampling=True,
                  export_skins=True, export_def_bones=True, export_optimize_animation_size=True,
                  export_anim_single_armature=True, export_reset_pose_bones=True)
    else:
        kw.update(export_animations=False)
    bpy.ops.export_scene.gltf(**kw)
    kb = os.path.getsize(path) / 1024
    print(f'[earth] wrote {path} {kb:.0f}KB')
    return kb


def tri_count(obs):
    t = 0
    for o in obs:
        if o.type == 'MESH':
            t += sum(len(p.vertices) - 2 for p in o.data.polygons)
    return t


# ---------------------------------------------------------------- preview lighting (ナトリウム・ダスク)
def dusk_lights(strength=1.0, world=True):
    """STYLE.md の光：奥の地平線から低い逆光の橙＋上から弱い青緑の環境光。rig.reset() の照明を置き換える。"""
    for o in list(bpy.data.objects):
        if o.type == 'LIGHT':
            bpy.data.objects.remove(o)
    sc = bpy.context.scene
    if world:
        nt = sc.world.node_tree
        bg = nt.nodes.get('Background')
        bg.inputs[0].default_value = lin('#1E3436')
        bg.inputs[1].default_value = 0.6
    rig._light('Sun', 'SUN', 4.5 * strength, (0, 30, 3), (82, 0, 180), tuple(lin('#FF9B55')[:3]))
    rig._light('Front', 'AREA', 260 * strength, (-3, -6, 4), (60, 0, -25), tuple(lin('#FFB070')[:3]), 5)
    rig._light('Sky', 'AREA', 120 * strength, (0, 0, 8), (0, 0, 0), tuple(lin('#5E8C88')[:3]), 10)
