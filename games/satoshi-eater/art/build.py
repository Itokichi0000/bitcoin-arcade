"""サトシイーターの絵を Blender で作る（プリレンダー → 透過PNG → WebP）。

実行（作業コピーのルートで）:
  nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
      --python games/satoshi-eater/art/build.py -- [ghosts] [items] [maze] [quick]
  そのあと  sh games/satoshi-eater/art/webp.sh  で src/assets/ に WebP を書き出す。

- 何も指定しなければ全部。quick を付けると samples を下げて小さく試し描き
- 中間の PNG は SE_RAW（既定：/tmp/se-art）に置く（リポジトリには入れない）
- 照明・色・カメラは tools/blender/rig.py（全ゲーム共通の撮影セット）
- おばけの目の位置は src/artMeta.ts に書き出す（黒目は別の絵で、進む向きを見る）
- 迷路は src/maze.ts の文字の地図をそのまま読み、1マス＝ゲームの1マスに ぴったり合う大きさで描く
"""
import sys, os, math, json, re, struct, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.normpath(os.path.join(HERE, '..'))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import bpy, bmesh  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402
from bpy_extras.object_utils import world_to_camera_view  # noqa: E402
import rig  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
QUICK = 'quick' in ARGS
PARTS = [a for a in ARGS if a in ('ghosts', 'items', 'maze')] or ['ghosts', 'items', 'maze']
ONLY = [a[5:] for a in ARGS if a.startswith('only=')]  # only=g-agaru など
RAW = os.environ.get('SE_RAW', '/tmp/se-art')
FINAL = os.path.join(RAW, 'final')
os.makedirs(FINAL, exist_ok=True)
SAMPLES = 16 if QUICK else 48


def setup(samples=SAMPLES):
    sc = rig.reset(samples=samples)
    # 他のエージェントも同時に描くので、使うスレッドを控えめに
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 6
    return sc


# ---------------------------------------------------------------- 画像の後処理（numpy）

def load_png(path):
    im = bpy.data.images.load(path, check_existing=False)
    w, h = im.size
    buf = np.empty(w * h * 4, dtype=np.float32)
    im.pixels.foreach_get(buf)
    bpy.data.images.remove(im)
    return buf.reshape(h, w, 4)[::-1].copy()  # 上から下へ


def save_png(path, a):
    """a: (h, w, 4) float 0..1、ストレートアルファ。自前の PNG 書き出し（色の変換をしない）"""
    h, w = a.shape[:2]
    b = (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    raw = b''.join(b'\x00' + b[y].tobytes() for y in range(h))

    def chunk(t, d):
        c = struct.pack('>I', len(d)) + t + d
        return c + struct.pack('>I', zlib.crc32(t + d) & 0xFFFFFFFF)

    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 9)))
        f.write(chunk(b'IEND', b''))
    print('[se] wrote', path)


def hex3(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], dtype=np.float32)


def dilate(alpha, r):
    """円の形に太らせる（ふちどり用）。r はピクセル"""
    h, w = alpha.shape
    out = alpha.copy()
    R = int(math.ceil(r + 1))
    pad = np.pad(alpha, R)
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            d = math.hypot(dx, dy)
            if d > r + 1:
                continue
            wgt = 1.0 if d <= r else (r + 1 - d)
            sh = pad[R + dy:R + dy + h, R + dx:R + dx + w]
            np.maximum(out, sh * wgt, out=out)
    return out


def blur(x, r):
    """ボックスぼかし3回（ガウスに近い）。x: (h, w) か (h, w, c)"""
    r = max(1, int(r))
    y = x.astype(np.float32)
    for _ in range(3):
        for ax in (0, 1):
            n = y.shape[ax]
            c = np.cumsum(np.pad(y, [(r + 1, r) if i == ax else (0, 0) for i in range(y.ndim)], mode='edge'), axis=ax)
            hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=ax)
            lo = np.take(c, np.arange(0, n), axis=ax)
            y = (hi - lo) / (2 * r + 1)
    return y


def over(top, bot):
    """ストレートアルファ同士の重ね合わせ"""
    ta = top[..., 3:4]
    ba = bot[..., 3:4]
    oa = ta + ba * (1 - ta)
    rgb = (top[..., :3] * ta + bot[..., :3] * ba * (1 - ta)) / np.maximum(oa, 1e-6)
    return np.concatenate([rgb, oa], axis=-1)


def solid(alpha, color, k=1.0):
    h, w = alpha.shape
    o = np.zeros((h, w, 4), np.float32)
    o[..., :3] = hex3(color) if isinstance(color, str) else color
    o[..., 3] = np.clip(alpha * k, 0, 1)
    return o


def outlined(img, color, r, glow=None, glow_r=0, glow_k=0.0):
    """太いふちどり（小さく出しても形が分かる）。glow で外側に色の光"""
    a = img[..., 3]
    out = over(img, solid(dilate(a, r), color))
    if glow:
        g = blur(dilate(a, r), glow_r)
        out = over(out, solid(g, glow, glow_k))
    return out


def rimmed(img, dark, light, r):
    """こい ふちどり ＋ その外に 明るい細い線（暗い背景でも 形が はっきり）"""
    a = img[..., 3]
    out = over(img, solid(dilate(a, r * 0.7), dark))
    return over(out, solid(dilate(a, r), light, 0.95))


# ---------------------------------------------------------------- 形づくりの道具

U = 2.6 / 128  # おばけ：もとのキャンバス（128px）の1px → Blender の長さ


def cv(px, py):
    """キャンバスの座標（128px、下向きがy）→ (x, z)"""
    return ((px - 64) * U, (128 - py) * U)


class Path2:
    def __init__(self):
        self.p = []

    def M(self, x, y):
        self.p.append(cv(x, y))
        return self

    L = M

    def Q(self, cx, cy, x, y, n=10):
        x0, z0 = self.p[-1]
        c = cv(cx, cy)
        e = cv(x, y)
        for i in range(1, n + 1):
            t = i / n
            self.p.append(((1 - t) ** 2 * x0 + 2 * (1 - t) * t * c[0] + t * t * e[0],
                           (1 - t) ** 2 * z0 + 2 * (1 - t) * t * c[1] + t * t * e[1]))
        return self

    def C(self, ax, ay, bx, by, x, y, n=16):
        x0, z0 = self.p[-1]
        a = cv(ax, ay)
        b = cv(bx, by)
        e = cv(x, y)
        for i in range(1, n + 1):
            t = i / n
            u = 1 - t
            self.p.append((u ** 3 * x0 + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t ** 3 * e[0],
                           u ** 3 * z0 + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t ** 3 * e[1]))
        return self


def resample(poly, step=0.025, closed=True):
    pts = list(poly) + ([poly[0]] if closed else [])
    out = []
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        d = math.hypot(x1 - x0, z1 - z0)
        n = max(1, int(d / step))
        for i in range(n):
            t = i / n
            out.append((x0 + (x1 - x0) * t, z0 + (z1 - z0) * t))
    if not closed:
        out.append(pts[-1])
    # 重なった点を除く
    res = [out[0]]
    for p in out[1:]:
        if math.hypot(p[0] - res[-1][0], p[1] - res[-1][1]) > 1e-5:
            res.append(p)
    return res


def chaikin(poly, n=2):
    for _ in range(n):
        q = []
        for i in range(len(poly)):
            a = poly[i]
            b = poly[(i + 1) % len(poly)]
            q.append((a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25))
            q.append((a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75))
        poly = q
    return poly


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


def mesh_obj(name, bm, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    o = bpy.data.objects.new(name, me)
    if mat:
        me.materials.append(mat)
    return link(o)


def apply_mods(o):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    o.modifiers.clear()
    old = o.data
    o.data = me
    bpy.data.meshes.remove(old)


def seg_dist(px, pz, poly):
    """点群 (px, pz) から 多角形の辺までの最短距離"""
    P = np.array(poly, dtype=np.float64)
    A = P
    B = np.roll(P, -1, axis=0)
    AB = B - A
    L2 = np.maximum((AB ** 2).sum(1), 1e-12)
    best = np.full(px.shape, 1e9)
    for i in range(0, len(A), 64):
        a = A[i:i + 64][None]
        ab = AB[i:i + 64][None]
        l2 = L2[i:i + 64][None]
        q = np.stack([px, pz], -1)[:, None, :]
        t = np.clip(((q - a) * ab).sum(-1) / l2, 0, 1)
        c = a + ab * t[..., None]
        d = np.sqrt(((q - c) ** 2).sum(-1)).min(1)
        best = np.minimum(best, d)
    return best


def pillow(name, poly, depth=0.3, R=0.35, bulge=0.22, mat=None, back=None, voxel=0.028):
    """2Dの形 poly（(x,z) のリスト）を ふっくら ふくらませた立体にする（ピクサーの ぬいぐるみの ような 体）"""
    poly = resample(poly, 0.02)
    bm = bmesh.new()
    vs = [bm.verts.new((x, 0.0, z)) for x, z in poly]
    f = bm.faces.new(vs)
    r = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [e for e in r['geom'] if isinstance(e, bmesh.types.BMVert)]:
        v.co.y += 0.14
    o = mesh_obj(name, bm, mat)
    m = o.modifiers.new('rm', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    apply_mods(o)
    me = o.data
    n = len(me.vertices)
    co = np.empty(n * 3, np.float64)
    me.vertices.foreach_get('co', co)
    co = co.reshape(n, 3)
    d = seg_dist(co[:, 0], co[:, 2], poly)
    dmax = max(d.max(), 1e-6)
    t = np.clip(d / R, 0, 1)
    prof = depth * np.sqrt(1 - (1 - t) ** 2) + bulge * np.sqrt(d / dmax)
    bk = back if back is not None else 1.0
    front = co[:, 1] < 0.07
    co[:, 1] = np.where(front, -prof, prof * bk)
    me.vertices.foreach_set('co', co.ravel())
    me.update()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.004)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    sm = o.modifiers.new('sm', 'SMOOTH')
    sm.iterations = 4
    sm.factor = 0.5
    apply_mods(o)
    sd = o.modifiers.new('sd', 'SUBSURF')
    sd.levels = 1
    sd.render_levels = 1
    apply_mods(o)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


class Surf:
    """体の前の面の高さ（y）を調べる（目・まゆ・口を 体の表面に のせる）"""

    def __init__(self, objs):
        self.objs = objs if isinstance(objs, list) else [objs]
        self.dg = bpy.context.evaluated_depsgraph_get()

    def y(self, x, z, default=-0.3):
        best = None
        for o in self.objs:
            mi = o.matrix_world.inverted()
            org = mi @ Vector((x, -10, z))
            dr = (mi.to_3x3() @ Vector((0, 1, 0))).normalized()
            hit, loc, nor, idx = o.ray_cast(org, dr, depsgraph=self.dg)
            if hit:
                wy = (o.matrix_world @ loc).y
                best = wy if best is None else min(best, wy)
        return default if best is None else best


def decal(name, poly_or_bm, surf, mat, off=0.01, thick=0.025, holes=None):
    """平らな形を体の表面に貼りつける（少し厚みをつけて浮き出す）"""
    if isinstance(poly_or_bm, bmesh.types.BMesh):
        bm = poly_or_bm
    else:
        bm = bmesh.new()
        vs = [bm.verts.new((x, 0, z)) for x, z in resample(poly_or_bm, 0.03)]
        bm.faces.new(vs)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for _ in range(2):
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for v in bm.verts:
        v.co.y = surf.y(v.co.x, v.co.z) - off
    r = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    for v in [e for e in r['geom'] if isinstance(e, bmesh.types.BMVert)]:
        v.co.y -= thick
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return mesh_obj(name, bm, mat, smooth=False)


def text_bm(txt, size, cx, cz, bold=True, extrude=0.0):
    cu = bpy.data.curves.new('t', 'FONT')
    cu.body = txt
    cu.size = size
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.offset_x = 0
    if bold:
        cu.offset = 0.012 * size / 0.3  # 太字の代わりに少し太らせる
    o = link(bpy.data.objects.new('t', cu))
    o.rotation_euler = (math.radians(90), 0, 0)
    o.location = (cx, 0, cz)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(o.matrix_world)
    bpy.data.objects.remove(o)
    bpy.data.meshes.remove(me)
    for v in bm.verts:
        v.co.y = 0
    return bm


def tube(name, pts_xz, surf, r, mat, off=0.0, caps=True, y_fn=None):
    """表面に そった ふとい線（まゆ・口・ひげ）"""
    pts = resample(pts_xz, 0.03, closed=False)
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = r
    cu.bevel_resolution = 4
    cu.use_fill_caps = True
    sp = cu.splines.new('POLY')
    sp.points.add(len(pts) - 1)
    w3 = []
    for i, (x, z) in enumerate(pts):
        y = y_fn(x, z) if y_fn else surf.y(x, z) - off
        sp.points[i].co = (x, y, z, 1)
        w3.append((x, y, z))
    o = link(bpy.data.objects.new(name, cu))
    o.data.materials.append(mat)
    if caps:
        for p in (w3[0], w3[-1]):
            sphere(name + '_cap', p, (r, r, r), mat, seg=16)
    return o


def sphere(name, loc, scale, mat, seg=32):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=1.0)
    o = mesh_obj(name, bm, mat)
    o.location = loc
    o.scale = scale
    return o


def mat(name, color, rough=0.4, metal=0.0, coat=0.0, sss=0.0, emission=None, strength=1.0, alpha=1.0):
    m = rig.material(name, rig.hexcolor(color) if isinstance(color, str) else color, rough, metal,
                     rig.hexcolor(emission) if isinstance(emission, str) else emission, strength)
    b = m.node_tree.nodes.get('Principled BSDF')
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.08
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (0.4, 0.15, 0.08)
        b.inputs['Subsurface Scale'].default_value = 0.08
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
    return m


def shade(hexc, k):
    c = hex3(hexc)
    c = np.clip(c * k, 0, 1)
    return '#' + ''.join('%02x' % int(v * 255) for v in c)


# ---------------------------------------------------------------- おばけ

KINDS = [
    dict(key='g-agaru', color='#ff4060', dark='#7a0a26', shape='flame', eyeY=66, eyeDX=17),
    dict(key='g-satsuta', color='#36e08a', dark='#0b5a35', shape='bill', eyeY=62, eyeDX=19),
    dict(key='g-nefuda', color='#ff7ad9', dark='#6e1458', shape='tag', eyeY=70, eyeDX=16),
    dict(key='g-tesuu', color='#a77bff', dark='#3a1680', shape='gear', eyeY=64, eyeDX=16),
    dict(key='g-yobi', color='#ffd23f', dark='#7a5a00', shape='blob', eyeY=64, eyeDX=16),
]
GHOST_PX = 256
WEAK_BODY = '#a8dcff'
WEAK_INK = '#1d3f86'


def outline_of(shape):
    m = 64
    p = Path2()
    if shape == 'flame':
        # ↑ の形に とがった ほのお（ねだんが あがる）。すそは 3つの なみ
        p.M(m, 8).C(m + 16, 26, m + 44, 34, m + 42, 70).C(m + 42, 98, m + 28, 114, m + 24, 118)
        p.Q(m + 16, 102, m + 8, 116).Q(m, 100, m - 8, 116).Q(m - 16, 102, m - 24, 118)
        p.C(m - 28, 114, m - 42, 98, m - 42, 70).C(m - 44, 34, m - 16, 26, m, 8)
        return p.p[:-1]
    if shape == 'bill':
        top, bot = 24, 106
        p.M(14, top)
        x = 14
        while x <= 114:
            p.L(x, top + math.sin(x / 14) * 4)
            x += 3
        x = 114
        while x >= 14:
            p.L(x, bot + math.sin(x / 14) * 4)
            x -= 3
        return chaikin(p.p, 2)
    if shape == 'tag':
        p.M(m, 20).L(128 - 20, 44).Q(128 - 16, 46, 128 - 16, 54).L(128 - 16, 106).Q(128 - 16, 116, 128 - 26, 116)
        p.L(26, 116).Q(16, 116, 16, 106).L(16, 54).Q(16, 46, 20, 44)
        return chaikin(p.p, 2)
    if shape == 'gear':
        n = 12
        for i in range(n * 4):
            a = (i / (n * 4)) * math.pi * 2 - math.pi / 2
            r = 52 if (i % 4) in (0, 1) else 44
            p.M(m + math.cos(a) * r, m + 4 + math.sin(a) * r)
        return chaikin(p.p, 2)
    if shape == 'blob':
        p.M(m - 40, 70).C(m - 44, 22, m + 44, 22, m + 40, 70).C(m + 42, 98, m + 36, 114, m + 22, 112)
        p.Q(m + 11, 104, m, 114).Q(m - 11, 104, m - 22, 112).C(m - 36, 114, m - 42, 98, m - 40, 70)
        return p.p[:-1]


def build_ghost(k, state):
    """state: normal / weak / weak2 / eyes"""
    setup()
    sc = bpy.context.scene
    weak = state in ('weak', 'weak2')
    if state == 'weak':
        body_c, ink_c = WEAK_BODY, WEAK_INK
    elif state == 'weak2':
        body_c, ink_c = '#ffffff', k['dark']
    else:
        body_c, ink_c = k['color'], shade(k['dark'], 0.8)
    shape = k['shape']
    gear = shape == 'gear'
    bill = shape == 'bill'
    m_body = mat('body', body_c, rough=0.32 if not gear else 0.28, metal=0.25 if gear else 0.0,
                 coat=0.5, sss=0.0 if gear or bill else 0.12)
    m_ink = mat('ink', ink_c, rough=0.35, coat=0.3)
    m_eye = mat('eye', '#fdfdff', rough=0.12, coat=0.6)
    m_white = mat('white', '#ffffff', rough=0.25, coat=0.3)
    m_hole = mat('hole', '#0b1030', rough=0.6)
    m_gold = mat('gold', '#ffcf6a', rough=0.22, metal=1.0)
    objs = []

    poly = outline_of(shape)
    depth = {'flame': 0.36, 'bill': 0.2, 'tag': 0.22, 'gear': 0.2, 'blob': 0.38}[shape]
    R = {'flame': 0.45, 'bill': 0.22, 'tag': 0.25, 'gear': 0.14, 'blob': 0.5}[shape]
    bulge = {'flame': 0.22, 'bill': 0.1, 'tag': 0.12, 'gear': 0.08, 'blob': 0.2}[shape]
    body = pillow('body', poly, depth, R, bulge, m_body)
    objs.append(body)
    if bill:
        # うしろに もう1枚（札束）
        m_b2 = mat('body2', shade(body_c, 0.72) if not weak else shade(body_c, 0.8), rough=0.4)
        b2 = pillow('bill2', poly, 0.16, 0.2, 0.06, m_b2)
        b2.location = (0.12, 0.1, 0.1)
        b2.rotation_euler = (0, math.radians(-5), 0)
        objs.append(b2)
    surf = Surf(body)
    ey = cv(64, k['eyeY'])[1]
    edx = k['eyeDX'] * U
    eye_r = (0.25, 0.13, 0.29)

    deco_ink = m_ink if not weak else mat('faded', shade(ink_c, 1.0), rough=0.4)
    # ---- かざり
    if shape == 'flame' and not weak:
        p = Path2().M(64, 26).L(74, 39).L(68.5, 39).L(68.5, 48).L(59.5, 48).L(59.5, 39).L(54, 39).p
        decal('arrow', chaikin(p, 1), surf, m_white, thick=0.04)
    if bill:
        # おさつの わく（点線）と すみの まる
        x0, x1, z0, z1 = cv(24, 34)[0], cv(104, 34)[0], cv(0, 98)[1], cv(0, 34)[1]
        segs = []
        per = 0.2
        for (ax, az, bx, bz) in [(x0, z1, x1, z1), (x1, z1, x1, z0), (x1, z0, x0, z0), (x0, z0, x0, z1)]:
            L = math.hypot(bx - ax, bz - az)
            nseg = int(L / per)
            for i in range(nseg):
                t0, t1 = i / nseg, (i + 0.6) / nseg
                segs.append([(ax + (bx - ax) * t0, az + (bz - az) * t0), (ax + (bx - ax) * t1, az + (bz - az) * t1)])
        for s in segs:
            tube('frame', s, surf, 0.025, deco_ink, caps=False)
        for (px, py) in [(30, 40), (98, 40), (30, 92), (98, 92)]:
            cx, cz = cv(px, py)
            decal('corner', [(cx - 0.08, cz - 0.08), (cx + 0.08, cz - 0.08), (cx + 0.08, cz + 0.08), (cx - 0.08, cz + 0.08)],
                  surf, deco_ink, thick=0.02)
        if not weak:
            decal('x100', text_bm('×100', 0.36, 0, cv(0, 92)[1]), surf, deco_ink, thick=0.02)
    if shape == 'tag':
        hx, hz = cv(64, 38)
        # ひもの穴（金の はとめ）
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, radius=0.11, segments=32)
        hole = mesh_obj('hole', bm, m_hole)
        hole.rotation_euler = (math.radians(90), 0, 0)
        hole.location = (hx, surf.y(hx, hz) - 0.01, hz)
        bpy.ops.mesh.primitive_torus_add(major_radius=0.13, minor_radius=0.045, location=(hx, surf.y(hx, hz) - 0.01, hz),
                                         rotation=(math.radians(90), 0, 0))
        tor = bpy.context.active_object
        tor.data.materials.append(m_gold)
        bpy.ops.object.shade_smooth()
        # ひも
        p = Path2().M(64, 38).Q(78, 16, 70, 0).p
        tube('string', p, surf, 0.028, mat('string', '#ffe9a8', rough=0.6), caps=False,
             y_fn=lambda x, z: surf.y(hx, hz) - 0.04)
        if not weak:
            decal('pct', text_bm('+%', 0.32, 0.02, cv(0, 107)[1]), surf, deco_ink, thick=0.02)
    if gear:
        cx, cz = cv(64, 68)
        bpy.ops.mesh.primitive_torus_add(major_radius=34 * U, minor_radius=0.05, location=(cx, surf.y(cx + 34 * U, cz) - 0.0, cz),
                                         rotation=(math.radians(90), 0, 0), major_segments=72)
        tor = bpy.context.active_object
        tor.data.materials.append(deco_ink if weak else mat('rim', shade(body_c, 1.15), rough=0.25, metal=0.4))
        bpy.ops.object.shade_smooth()
        # まんなかの じく
    if shape == 'blob':
        p = Path2().M(64, 30).L(70, 10).p
        ax, az = cv(70, 10)
        tube('ant', p, surf, 0.04, deco_ink, caps=False, y_fn=lambda x, z: -0.05)
        sphere('antball', (ax, -0.05, az), (0.12, 0.12, 0.12), m_white if not weak else deco_ink)

    # ---- 顔
    eyes = []
    for sx in (-1, 1):
        ex = sx * edx
        y = surf.y(ex, ey) + eye_r[1] * 0.45
        eyes.append(sphere('eye', (ex, y, ey), eye_r, m_eye))

    def eye_front(i):
        e = eyes[i]
        cx, cy, cz = e.location

        def f(x, z):
            u = ((x - cx) / eye_r[0]) ** 2 + ((z - cz) / eye_r[2]) ** 2
            return cy - eye_r[1] * math.sqrt(max(0.0, 1 - u)) - 0.012
        return f

    def L(pts):
        return [cv(*p) for p in pts]

    m = 64
    e = k['eyeY']
    if not weak:
        brows = {
            'flame': [[(m - 31, e - 24), (m - 8, e - 14)], [(m + 31, e - 24), (m + 8, e - 14)]],
            'bill': [[(m - 31, e - 17), (m - 10, e - 19)], [(m + 30, e - 28), (m + 10, e - 19)]],
            'tag': [[(m - 27, e - 17), (m - 8, e - 24)], [(m + 27, e - 17), (m + 8, e - 24)]],
            'gear': [[(m - 29, e - 20), (m - 6, e - 20)], [(m + 29, e - 20), (m + 6, e - 20)]],
            'blob': [[(m - 27, e - 21), (m - 10, e - 17)], [(m + 27, e - 21), (m + 10, e - 17)]],
        }[shape]
    else:
        # こまり まゆ（内がわが上がる）
        brows = [[(m - 28, e - 16), (m - 8, e - 24)], [(m + 28, e - 16), (m + 8, e - 24)]]
    for b in brows:
        tube('brow', L(b), surf, 0.065, m_ink, off=0.02)
    my = e + 22
    if not weak:
        if shape == 'flame':
            mp = Path2().M(m - 16, my - 4).Q(m, my + 22, m + 16, my - 4).Q(m, my + 1, m - 16, my - 4).p
            decal('mouth', mp, surf, mat('mouthin', '#2a0010', rough=0.5), thick=0.02)
            for i in range(4):
                tp = Path2().M(m - 12.5 + i * 7, my - 1).L(m - 9 + i * 7, my + 5.5).L(m - 5.5 + i * 7, my - 1).p
                decal('tooth', tp, surf, m_white, off=0.035, thick=0.015)
        elif shape == 'bill':
            tube('mouth', Path2().M(m - 13, my).Q(m + 2, my + 9, m + 17, my - 7).p, surf, 0.045, m_ink, off=0.02)
        elif shape == 'tag':
            cx, cz = cv(m, my)
            sphere('mouth', (cx, surf.y(cx, cz) - 0.01, cz), (0.09, 0.05, 0.1), m_ink)
        elif shape == 'gear':
            tube('mouth', Path2().M(m - 12, my + 3).Q(m, my - 8, m + 12, my + 3).p, surf, 0.045, m_ink, off=0.02)
            tube('must', Path2().M(m - 3, my - 8).Q(m - 16, my - 13, m - 23, my - 4).p, surf, 0.035, m_ink, off=0.02)
            tube('must', Path2().M(m + 3, my - 8).Q(m + 16, my - 13, m + 23, my - 4).p, surf, 0.035, m_ink, off=0.02)
        else:
            tube('mouth', Path2().M(m - 11, my - 2).Q(m, my + 9, m + 11, my - 2).p, surf, 0.045, m_ink, off=0.02)
    else:
        # ふるえる口（ジグザグ）
        zz = Path2().M(m - 15, my)
        for i in range(1, 8):
            zz.L(m - 15 + i * 30 / 7, my + (-4 if i % 2 else 3))
        tube('mouth', zz.p, surf, 0.04, m_ink, off=0.02)
        # ぐるぐる目
        for i, sx in enumerate((-1, 1)):
            cx, cz = sx * edx, ey
            sp = []
            a = 0.0
            while a < math.pi * 4.2:
                rr = 0.02 + a * 0.017
                sp.append((cx + math.cos(a * sx) * rr, cz + math.sin(a * sx) * rr * 1.1))
                a += 0.25
            tube('swirl', sp, surf, 0.022, m_ink, y_fn=eye_front(i))
        # あせ
        sx_, sz_ = cv(m + 36, e - 16)
        dp = Path2().M(m + 36, e - 26).Q(m + 44, e - 10, m + 36, e - 8).Q(m + 28, e - 10, m + 36, e - 26).p
        decal('sweat', dp, surf, mat('sweat', '#5cc4ff', rough=0.05, coat=1.0), thick=0.05)
        # 大きな ↓（ねさがり）
        ap = Path2().M(m - 4, 16).L(m + 4, 16).L(m + 4, 24).L(m + 9, 24).L(m, 33).L(m - 9, 24).L(m - 4, 24).p
        decal('down', ap, surf, m_ink, thick=0.03)

    # ---- カメラ（全部のおばけで同じ枠）
    helper = sphere('frame', (0, 0, 1.3), (1.3, 0.5, 1.3), None, seg=8)
    cam = rig.frame([helper], view='front', margin=1.0)
    cam.data.ortho_scale = 2.6
    bpy.context.view_layer.update()
    helper.hide_render = True
    # 目の位置（テクスチャ 128 の中で）を書き出す
    meta = {}
    for i, eobj in enumerate(eyes):
        u = world_to_camera_view(sc, cam, eobj.location)
        meta['l' if i == 0 else 'r'] = (u.x * 128, (1 - u.y) * 128)
    if state == 'eyes':
        keep = set(eyes)
        for o in sc.objects:
            if o.type in ('MESH', 'CURVE') and o not in keep:
                o.hide_render = True
    out = os.path.join(RAW, f"{k['key']}-{state}.png")
    rig.render(out, size=128 if QUICK else GHOST_PX)
    return out, meta


def build_pupil():
    setup()
    sphere('pupil', (0, 0, 0), (1, 0.6, 1), mat('pupil', '#0b1030', rough=0.12, coat=1.0), seg=48)
    helper = sphere('frame', (0, 0, 0), (1.04, 0.5, 1.04), None, seg=8)
    cam = rig.frame([helper], view='front', margin=1.0)
    cam.data.ortho_scale = 2.08
    helper.hide_render = True
    out = os.path.join(RAW, 'pupil.png')
    rig.render(out, size=48)
    save_png(os.path.join(FINAL, 'pupil.png'), load_png(out))


def ghosts():
    metas = {}
    kinds = [k for k in KINDS if not ONLY or k['key'] in ONLY]
    for k in kinds:
        paths = {}
        for st in ('normal', 'weak', 'weak2', 'eyes'):
            p, meta = build_ghost(k, st)
            paths[st] = p
            if st == 'normal':
                metas[k['key']] = meta
        S = (128 if QUICK else GHOST_PX) / 256
        R = 9 * S
        dark = shade(k['dark'], 0.55)
        n = load_png(paths['normal'])
        save_png(os.path.join(FINAL, f"{k['key']}.png"), rimmed(n, dark, k['color'], R))
        save_png(os.path.join(FINAL, f"{k['key']}-weak.png"), rimmed(load_png(paths['weak']), shade(WEAK_INK, 0.6), '#bfe6ff', R))
        save_png(os.path.join(FINAL, f"{k['key']}-weak2.png"), rimmed(load_png(paths['weak2']), dark, '#ffffff', R))
        # 食べられた：目だけが 家へ帰る。体は うすい たましい
        a = n[..., 3]
        soul = solid(a, k['color'], 0.16)
        ring = np.clip(dilate(a, 3 * S) - a * 0.85, 0, 1)
        soul = over(solid(ring, k['color'], 0.75), soul)
        ey = load_png(paths['eyes'])
        ey = outlined(ey, '#0b1030', 6 * S)
        save_png(os.path.join(FINAL, f"{k['key']}-ghost.png"), over(ey, soul))
    build_pupil()
    if not ONLY:
        lines = ['// build.py が書き出した（手で直さない）。おばけの目の中心（テクスチャ 128 の中の座標）',
                 'export const GHOST_EYES: Record<string, { l: [number, number]; r: [number, number] }> = {']
        for key, mt in metas.items():
            lines.append(f"  '{key}': {{ l: [{mt['l'][0]:.1f}, {mt['l'][1]:.1f}], r: [{mt['r'][0]:.1f}, {mt['r'][1]:.1f}] }},")
        lines.append('};')
        with open(os.path.join(GAME, 'src', 'artMeta.ts'), 'w') as f:
            f.write('\n'.join(lines) + '\n')
        print('[se] eyes', metas)


# ---------------------------------------------------------------- 小物（sats・₿・LED・コイン）

def frame_square(half, center=(0, 0, 0), view='front'):
    helper = sphere('frame', center, (half, half * 0.3, half), None, seg=8)
    cam = rig.frame([helper], view=view, margin=1.0)
    cam.data.ortho_scale = half * 2
    helper.hide_render = True
    return cam


def reflect_cards():
    # 金属が うつしこむ 白い板（カメラには うつらない）
    em = mat('card', '#000000', emission='#ffffff', strength=6)
    for loc, rot, sz in [((-2.5, -3, 3), (55, 0, -35), 2.5), ((3, -2, 2.5), (60, 0, 50), 1.5)]:
        bpy.ops.mesh.primitive_plane_add(size=sz, location=loc, rotation=[math.radians(a) for a in rot])
        o = bpy.context.active_object
        o.data.materials.append(em)
        o.visible_camera = False


def coin_model(r=1.0, th=0.2, emboss=True):
    m_gold = mat('gold', '#ffb43c', rough=0.22, metal=1.0)
    m_face = mat('goldface', '#f7931a', rough=0.3, metal=0.85)
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=r, depth=th, rotation=(math.radians(90), 0, 0))
    c = bpy.context.active_object
    c.data.materials.append(m_gold)
    bv = c.modifiers.new('bv', 'BEVEL')
    bv.width = th * 0.35
    bv.segments = 4
    bpy.ops.object.shade_smooth()
    # ふち（ギザギザ）
    bpy.ops.mesh.primitive_torus_add(major_radius=r * 0.82, minor_radius=r * 0.05, location=(0, -th / 2, 0),
                                     rotation=(math.radians(90), 0, 0), major_segments=96)
    t = bpy.context.active_object
    t.data.materials.append(m_gold)
    bpy.ops.object.shade_smooth()
    # 面（少しへこんだ オレンジ）
    bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=r * 0.78, depth=0.02, location=(0, -th / 2 - 0.0, 0),
                                        rotation=(math.radians(90), 0, 0))
    f = bpy.context.active_object
    f.data.materials.append(m_face)
    parts = [c, t, f]
    if emboss:
        m_b = mat('bmark', '#fff3d6', rough=0.25, metal=0.2, emission='#ffe8b0', strength=0.45)
        cu = bpy.data.curves.new('B', 'FONT')
        cu.body = 'B'
        cu.size = r * 1.15
        cu.align_x = 'CENTER'
        cu.align_y = 'CENTER'
        cu.extrude = 0.05
        cu.bevel_depth = 0.012
        cu.offset = 0.03
        o = link(bpy.data.objects.new('B', cu))
        o.rotation_euler = (math.radians(90), 0, math.radians(0))
        o.location = (0.02 * r, -th / 2 - 0.06, -0.02 * r)
        o.data.materials.append(m_b)
        parts.append(o)
        # ₿ の たての 2本線
        for dx in (-0.12, 0.1):
            for dz, h in ((0.5, 0.16), (-0.5, 0.16)):
                bpy.ops.mesh.primitive_cube_add(size=1, location=(dx * r, -th / 2 - 0.06, dz * r * 1.02))
                b = bpy.context.active_object
                b.scale = (0.075 * r, 0.05, h * r)
                b.data.materials.append(m_b)
                bb = b.modifiers.new('bv', 'BEVEL')
                bb.width = 0.012
                bb.segments = 2
                parts.append(b)
    return parts


def items():
    # ₿ コイン（大）
    setup()
    reflect_cards()
    parts = coin_model()
    root = bpy.data.objects.new('root', None)
    link(root)
    for p in parts:
        p.parent = root
    root.rotation_euler = (math.radians(-12), math.radians(8), math.radians(-14))
    frame_square(1.18)
    p = os.path.join(RAW, 'power.png')
    rig.render(p, size=96 if QUICK else 176)
    S = (96 if QUICK else 176) / 176
    save_png(os.path.join(FINAL, 'power.png'), outlined(load_png(p), '#4a1f00', 6 * S))

    # 小さなコイン（演出のパーティクル）
    setup(samples=24)
    reflect_cards()
    parts = coin_model(emboss=False)
    m_b = mat('bmark2', '#fff3d6', rough=0.25, metal=0.6)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.2, 0))
    b = bpy.context.active_object
    b.scale = (0.16, 0.05, 0.85)
    b.data.materials.append(m_b)
    root = bpy.data.objects.new('root', None)
    link(root)
    for q in parts + [b]:
        q.parent = root
    root.rotation_euler = (math.radians(-10), 0, math.radians(-10))
    frame_square(1.15)
    p = os.path.join(RAW, 'coin.png')
    rig.render(p, size=48)
    save_png(os.path.join(FINAL, 'coin.png'), outlined(load_png(p), '#4a1f00', 2))

    # sats の粒：光る オレンジの 六角形チップ（ななめ上から）
    setup()
    bpy.ops.mesh.primitive_cylinder_add(vertices=6, radius=1.0, depth=0.5, rotation=(math.radians(90), 0, math.radians(0)))
    d = bpy.context.active_object
    d.rotation_euler = (math.radians(90), math.radians(30), 0)
    bv = d.modifiers.new('bv', 'BEVEL')
    bv.width = 0.22
    bv.segments = 3
    d.data.materials.append(mat('sat', '#ff9a1f', rough=0.18, coat=1.0, emission='#ff7a00', strength=0.6))
    bpy.ops.object.shade_smooth_by_angle(angle=0.6)
    # まんなかの つや
    sphere('shine', (-0.28, -0.3, 0.3), (0.2, 0.05, 0.2), mat('shine', '#fff1c9', rough=0.1, emission='#fff1c9', strength=1.5))
    d2 = d
    d2.rotation_euler = (math.radians(90 - 25), math.radians(30), math.radians(0))
    frame_square(1.25)
    p = os.path.join(RAW, 'dot.png')
    rig.render(p, size=64)
    im = load_png(p)
    save_png(os.path.join(FINAL, 'dot.png'), outlined(im, '#4a1800', 3, glow='#ff9a1f', glow_r=4, glow_k=0.55))

    # 模様の光るマス：つやのある オレンジのキー（真上から少し手前に）
    setup()
    bpy.ops.mesh.primitive_cube_add(size=2)
    kq = bpy.context.active_object
    kq.scale = (1, 1, 0.45)
    bv = kq.modifiers.new('bv', 'BEVEL')
    bv.width = 0.32
    bv.segments = 5
    kq.data.materials.append(mat('key', '#f7931a', rough=0.2, coat=1.0, sss=0.1, emission='#ff7a00', strength=0.35))
    bpy.ops.object.shade_smooth()
    # 上の面の つや
    bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0.45, 0.47))
    hl = bpy.context.active_object
    hl.scale = (0.62, 0.18, 0.02)
    b2 = hl.modifiers.new('bv', 'BEVEL')
    b2.width = 0.1
    b2.segments = 3
    hl.data.materials.append(mat('khl', '#ffe2b0', rough=0.1, emission='#ffd08a', strength=0.8))
    helper = sphere('frame', (0, 0, 0), (1.25, 1.25, 0.5), None, seg=8)
    cam = rig.frame([helper], view='top', margin=1.0)
    cam.data.ortho_scale = 2.6
    helper.hide_render = True
    p = os.path.join(RAW, 'led.png')
    rig.render(p, size=128)
    save_png(os.path.join(FINAL, 'led.png'), outlined(load_png(p), '#3a1600', 3))


# ---------------------------------------------------------------- 迷路の壁

def read_mazes():
    src = open(os.path.join(GAME, 'src', 'maze.ts'), encoding='utf-8').read()
    out = []
    for name in ('MAZE1', 'MAZE2'):
        blk = src[src.index(f'const {name}'):]
        half_s = blk[blk.index('half:'):blk.index('mask:')]
        mask_s = blk[blk.index('mask:'):blk.index('};')]
        half = re.findall(r"'([^']*)'", half_s)
        mask = re.findall(r"'([^']*)'", mask_s)
        lines = [r + r[:14][::-1] for r in half]
        cells = [list(l) for l in lines]
        # 文字の島
        ix = min(x for y, r in enumerate(cells) for x, c in enumerate(r) if c == 'L')
        iy = min(y for y, r in enumerate(cells) for x, c in enumerate(r) if c == 'L')
        letter = [[False] * len(cells[0]) for _ in cells]
        for my, row in enumerate(mask):
            for mx, ch in enumerate(row):
                if ch == 'X':
                    letter[iy + my][ix + mx] = True
        out.append((cells, letter))
    return out


def trace_loops(mask):
    """2値の格子（True＝中）の境界を、つながった輪っかの点列にする（格子の角の座標）"""
    h, w = mask.shape
    edges = {}
    M = np.pad(mask, 1)
    # 中を左に見て進む向きの辺
    for y in range(h + 1):
        for x in range(w + 1):
            pass
    ys, xs = np.nonzero(M[1:-1, 1:-1])
    nxt = {}
    for y, x in zip(ys, xs):
        yy, xx = y + 1, x + 1
        if not M[yy - 1, xx]:  # 上が外 → 上の辺を 左→右
            nxt.setdefault((x, y), []).append((x + 1, y))
        if not M[yy + 1, xx]:  # 下 → 右→左
            nxt.setdefault((x + 1, y + 1), []).append((x, y + 1))
        if not M[yy, xx - 1]:  # 左 → 下→上
            nxt.setdefault((x, y + 1), []).append((x, y))
        if not M[yy, xx + 1]:  # 右 → 上→下
            nxt.setdefault((x + 1, y), []).append((x + 1, y + 1))
    loops = []
    while nxt:
        start = next(iter(nxt))
        loop = [start]
        cur = start
        prev_dir = None
        while True:
            outs = nxt[cur]
            # 角で2本あるとき（斜めに接する）は 左に曲がるほうを選ぶ
            if len(outs) > 1 and prev_dir is not None:
                def turn(o):
                    d = (o[0] - cur[0], o[1] - cur[1])
                    cr = prev_dir[0] * d[1] - prev_dir[1] * d[0]
                    return -cr
                outs.sort(key=turn)
            n = outs.pop(0)
            if not outs:
                del nxt[cur]
            prev_dir = (n[0] - cur[0], n[1] - cur[1])
            cur = n
            if cur == start:
                break
            loop.append(cur)
        # 一直線の点を除く
        simp = []
        L = len(loop)
        for i in range(L):
            a, b, c = loop[i - 1], loop[i], loop[(i + 1) % L]
            if (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) != 0:
                simp.append(b)
        loops.append(simp)
    return loops


def round_corners(loop, r, seg=6):
    out = []
    L = len(loop)
    for i in range(L):
        a, b, c = np.array(loop[i - 1], float), np.array(loop[i], float), np.array(loop[(i + 1) % L], float)
        da = a - b
        dc = c - b
        la, lc = np.linalg.norm(da), np.linalg.norm(dc)
        rr = min(r, la * 0.5, lc * 0.5)
        p0 = b + da / la * rr
        p1 = b + dc / lc * rr
        for j in range(seg + 1):
            t = j / seg
            q = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * b + t * t * p1
            out.append((q[0], q[1]))
    return out


def erode(mask, n):
    m = mask.copy()
    for _ in range(n):
        p = np.pad(m, 1)
        m = m & p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:]
    return m


def maze_tile(rows):
    return min(48, (1080 - 100 - 78) // rows)


def maze(idx, cells, letter):
    rows, cols = len(cells), len(cells[0])
    T = maze_tile(rows)
    pad = 24
    Wpx, Hpx = cols * T + pad * 2, rows * T + pad * 2
    setup(samples=12 if QUICK else 40)
    sc = bpy.context.scene
    S = 0.1  # 1マス＝0.1（rig の照明が ちょうどよく当たる大きさ）
    N = 20  # 1マスを 20 に分けて形を作る
    isW = lambda x, y: 0 <= y < rows and 0 <= x < cols and cells[y][x] in '#L'
    mask = np.zeros((rows * N, cols * N), bool)
    ins = 2  # 0.1マス 細くする（となりが壁でない側）
    for y in range(rows):
        for x in range(cols):
            if not isW(x, y):
                continue
            x0 = x * N + (0 if isW(x - 1, y) else ins)
            x1 = (x + 1) * N - (0 if isW(x + 1, y) else ins)
            y0 = y * N + (0 if isW(x, y - 1) else ins)
            y1 = (y + 1) * N - (0 if isW(x, y + 1) else ins)
            mask[y0:y1, x0:x1] = True

    # 画面の座標（gx 右, gy 下・マス単位）→ 世界の座標。カメラを90°回して、rig のキーライトが左上から当たるようにする
    def W3(gx, gy, z):
        return Vector((gy * S, gx * S, z))

    H_WALL = 0.42 * S
    SHEAR = 0.24 * S  # 下の面が見えるように、壁の根もとを 画面の下へずらす（ななめ上から見た感じ）
    loops = trace_loops(mask)
    m_wall = mat('wall', '#262b88', rough=0.22, coat=0.7)
    m_top = m_wall
    cu = bpy.data.curves.new('walls', 'CURVE')
    cu.dimensions = '2D'
    cu.fill_mode = 'BOTH'
    cu.extrude = H_WALL / 2
    cu.bevel_depth = 0.05 * S
    cu.bevel_resolution = 3
    cu.offset = -0.05 * S
    for lp in loops:
        pts = round_corners([(p[0] / N, p[1] / N) for p in lp], 0.22)
        sp = cu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for i, (gx, gy) in enumerate(pts):
            v = W3(gx, gy, 0)
            sp.points[i].co = (v.x, v.y, 0, 1)
        sp.use_cyclic_u = True
    wo = link(bpy.data.objects.new('walls', cu))
    wo.location.z = H_WALL / 2
    wo.data.materials.append(m_top)
    bpy.context.view_layer.objects.active = wo
    wo.select_set(True)
    bpy.ops.object.convert(target='MESH')
    wo = bpy.context.active_object
    me = wo.data
    for v in me.vertices:
        z = v.co.z + wo.location.z
        t = 1 - min(1, max(0, z / H_WALL))
        v.co.x += t * SHEAR
    for p in me.polygons:
        p.use_smooth = True
    # 上の面を少し明るく、横の面は暗く（材質を分ける）
    m_side = mat('side', '#0a0c30', rough=0.5)
    me.materials.append(m_side)
    for p in me.polygons:
        if p.normal.z < 0.6:
            p.material_index = 1

    # ネオン管：壁の上のふちの 少し内がわを 1本の管が 走る（左の紫 → 右の水色）
    neon_mask = erode(mask, 3)
    m_neon = bpy.data.materials.new('neon')
    m_neon.use_nodes = True
    nt = m_neon.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    mr = nt.nodes.new('ShaderNodeMapRange')
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    nt.links.new(sep.outputs['Y'], mr.inputs[0])  # 世界の y ＝ 画面の 横
    nt.links.new(mr.outputs[0], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], em.inputs[0])
    nt.links.new(em.outputs[0], out.inputs[0])
    ramp.color_ramp.elements[0].color = rig.hexcolor('#b070ff')
    ramp.color_ramp.elements[1].color = rig.hexcolor('#22f0e0')
    mid = ramp.color_ramp.elements.new(0.5)
    mid.color = rig.hexcolor('#4f9dff')
    em.inputs[1].default_value = 3.2
    ncu = bpy.data.curves.new('neon', 'CURVE')
    ncu.dimensions = '3D'
    ncu.bevel_depth = 0.045 * S
    ncu.bevel_resolution = 3
    for lp in trace_loops(neon_mask):
        pts = round_corners([(p[0] / N, p[1] / N) for p in lp], 0.18)
        sp = ncu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for i, (gx, gy) in enumerate(pts):
            v = W3(gx, gy, H_WALL + 0.085 * S)
            sp.points[i].co = (v.x, v.y, v.z, 1)
        sp.use_cyclic_u = True
    no = link(bpy.data.objects.new('neon', ncu))
    no.data.materials.append(m_neon)

    # 回路の線（となりの壁マスの中心どうし）と パッド
    m_trace = mat('trace', '#9fb8ff', rough=0.3, metal=0.9, emission='#6fa8ff', strength=0.6)
    tcu = bpy.data.curves.new('traces', 'CURVE')
    tcu.dimensions = '3D'
    tcu.bevel_depth = 0.022 * S
    tcu.bevel_resolution = 2
    zt = H_WALL + 0.055 * S
    nwall = 0
    pads = []
    isT = lambda x, y: isW(x, y) and not letter[y][x]
    for y in range(rows):
        for x in range(cols):
            if not isT(x, y):
                continue
            nwall += 1
            r_ = isT(x + 1, y)
            d_ = isT(x, y + 1)
            for ok, (bx, by) in ((r_, (x + 1, y)), (d_, (x, y + 1))):
                if ok:
                    sp = tcu.splines.new('POLY')
                    sp.points.add(1)
                    a = W3(x + 0.5, y + 0.5, zt)
                    b = W3(bx + 0.5, by + 0.5, zt)
                    sp.points[0].co = (a.x, a.y, a.z, 1)
                    sp.points[1].co = (b.x, b.y, b.z, 1)
            deg = r_ + d_ + isT(x - 1, y) + isT(x, y - 1)
            if deg != 2 or nwall % 5 == 0:
                pads.append((W3(x + 0.5, y + 0.5, zt), 0.09 if deg == 1 else 0.07))
    to = link(bpy.data.objects.new('traces', tcu))
    to.data.materials.append(m_trace)
    for loc, r in pads:
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=r * S, depth=0.03 * S, location=loc)
        bpy.context.active_object.data.materials.append(m_trace)

    # 床：影だけを受ける（背景はゲーム側の絵）
    bpy.ops.mesh.primitive_plane_add(size=1, location=W3(cols / 2, rows / 2, 0))
    fl = bpy.context.active_object
    fl.scale = (rows * S * 1.4, cols * S * 1.4, 1)
    fl.is_shadow_catcher = True

    # カメラ：真上から（rig の front/top を元に、マスに ぴったり合わせる）
    cam = rig.frame([wo], view='top', margin=1.0)
    c = W3((cols * T + 2 * pad) / T / 2 - pad / T, (rows * T + 2 * pad) / T / 2 - pad / T, 5)
    cam.location = c
    cam.rotation_euler = (0, 0, math.radians(90))
    cam.data.ortho_scale = Wpx / T * S
    cam.data.clip_end = 20
    raw = os.path.join(RAW, f'maze{idx}.png')
    rig.render(raw, width=Wpx // (2 if QUICK else 1), height=Hpx // (2 if QUICK else 1))
    im = load_png(raw)
    # ネオンの光（明るいところを ぼかして 足す）
    lum = im[..., :3].max(-1) * im[..., 3]
    hot = np.clip((lum - 0.75) / 0.25, 0, 1)
    col = im[..., :3] * hot[..., None]
    g1 = blur(np.concatenate([col, hot[..., None]], -1), 3)
    g2 = blur(np.concatenate([col, hot[..., None]], -1), 9)
    g = g1 * 0.7 + g2 * 0.8
    ga = np.clip(g[..., 3], 0, 1)
    gc = g[..., :3] / np.maximum(g[..., 3:4], 1e-4)
    glow = np.concatenate([np.clip(gc * 1.1, 0, 1), ga[..., None] * 0.9], -1)
    out_im = over(im, glow)
    save_png(os.path.join(FINAL, f'maze{idx}.png'), out_im)


def mazes():
    for i, (cells, letter) in enumerate(read_mazes()):
        if ONLY and f'maze{i}' not in ONLY:
            continue
        maze(i, cells, letter)


if 'ghosts' in PARTS:
    ghosts()
if 'items' in PARTS:
    items()
if 'maze' in PARTS:
    mazes()
print('[se] done')
