"""つみあげろ！ブロックチェーン の 3D モデル（Blender 5.0 で手続き的に生成 → GLB）。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/block-stack/art/build.py
    （確認用の画像も出すとき: ... -- --preview <dir>）

出力: games/block-stack/src/assets/stack.glb
  ルートの名前（Three.js 側 src/art.ts・blocks.ts・world.ts が名前で探す）:
  - block    …… ビットコインのブロック 1段ぶん（幅4 × 奥行4 × 高さ1、原点は底の中心）。
                 Three 側で「はしの 0.25 はそのまま、まん中だけのばす」ので、どんな幅でも角の丸みがくずれない
                 マテリアル blk_body（オレンジ）/ blk_top（明るい金）/ blk_base（こん）
  - genesis  …… いちばん下の台（ジェネシスブロックの台座）。上面の高さ 1.7
  - ground   …… 地面（芝生の広場・木・家・旗）
  - cloud / balloon / satellite / planet / moon / rocket …… 背景の小物
  正面は Blender の -Y（glTF/Three では +Z）。
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

OUT = os.path.join(HERE, '..', 'src', 'assets', 'stack.glb')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None

C = rig.hexcolor
MATS = {}


def mat(name, color, rough=0.5, metal=0.0, emission=None, strength=1.0, coat=0.0):
    if name in MATS:
        return MATS[name]
    m = rig.material(name, C(color), rough, metal, C(emission) if emission else None, strength)
    if coat:
        b = m.node_tree.nodes.get('Principled BSDF')
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.12
    MATS[name] = m
    return m


def link(o, parent=None):
    bpy.context.scene.collection.objects.link(o)
    if parent is not None:
        bpy.context.view_layer.update()
        o.parent = parent
        o.matrix_parent_inverse = parent.matrix_world.inverted()
    return o


def empty(name, parent=None):
    o = bpy.data.objects.new(name, None)
    return link(o, parent)


def from_bm(name, bm, m, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    if smooth:
        me.shade_smooth()
    return link(o)


def rbox(name, size, loc, m, bevel=0.05, segs=3):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    o = from_bm(name, bm, m)
    o.location = loc
    if bevel:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = segs
        md.limit_method = 'NONE'
        o.modifiers.new('wn', 'WEIGHTED_NORMAL').keep_sharp = True
    return o


def sphere(name, r, loc, m, scale=(1, 1, 1), seg=20, rings=12):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    o = from_bm(name, bm, m)
    o.location = loc
    o.scale = scale
    return o


def ico(name, r, loc, m, sub=3):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    o = from_bm(name, bm, m)
    o.location = loc
    return o


def cyl(name, r, depth, loc, m, seg=24, r2=None, rot=(0, 0, 0), bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=depth)
    o = from_bm(name, bm, m)
    o.data.set_sharp_from_angle(angle=math.radians(40))
    o.location = loc
    o.rotation_euler = rot
    if bevel:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = 2
        md.limit_method = 'ANGLE'
    return o


def lathe(name, prof, m, seg=32, loc=(0, 0, 0)):
    verts, faces, rings = [], [], []
    for r, h in prof:
        if r < 1e-6:
            rings.append([len(verts)])
            verts.append((0, 0, h))
        else:
            ring = []
            for i in range(seg):
                a = 2 * math.pi * i / seg
                ring.append(len(verts))
                verts.append((r * math.cos(a), r * math.sin(a), h))
            rings.append(ring)
    for A, B in zip(rings, rings[1:]):
        if len(A) == 1 and len(B) == 1:
            continue
        if len(A) == 1:
            for i in range(seg):
                faces.append((A[0], B[(i + 1) % seg], B[i]))
        elif len(B) == 1:
            for i in range(seg):
                faces.append((A[i], A[(i + 1) % seg], B[0]))
        else:
            for i in range(seg):
                faces.append((A[i], A[(i + 1) % seg], B[(i + 1) % seg], B[i]))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    me.materials.append(m)
    me.shade_smooth()
    o.location = loc
    return link(o)


def text_mesh(name, body, size, depth, loc, m, rot=(math.pi / 2, 0, 0)):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = depth
    cu.bevel_depth = depth * 0.3
    cu.bevel_resolution = 1
    cu.resolution_u = 3
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    o = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.ops.object.convert(target='MESH')
    o = bpy.context.active_object
    o.name = name
    o.data.materials.clear()
    o.data.materials.append(m)
    o.location = loc
    o.rotation_euler = rot
    return o


def join(objs, name):
    """モディファイアを適用して1つのメッシュにまとめる"""
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.convert(target='MESH')
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return o


def root_of(name, objs):
    m = join(objs, name + '_m')
    r = empty(name)
    m.parent = r
    return r


# ---------------------------------------------------------------- ブロック
def build_block():
    body = mat('blk_body', '#F7931A', 0.38, 0.05, coat=0.5)
    top = mat('blk_top', '#FFC24A', 0.3, 0.15, coat=0.6)
    base = mat('blk_base', '#2A1B3D', 0.5, 0.2)
    parts = [
        rbox('blk_mid', (3.9, 3.9, 0.74), (0, 0, 0.5), body, bevel=0.06),
        rbox('blk_cap', (4.0, 4.0, 0.2), (0, 0, 0.9), top, bevel=0.07),
        rbox('blk_foot', (3.96, 3.96, 0.16), (0, 0, 0.08), base, bevel=0.05),
    ]
    # 角の 4本の柱（金属のふち。ブロックらしさ）
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(rbox('blk_post', (0.2, 0.2, 0.72), (sx * 1.9, sy * 1.9, 0.5), top, bevel=0.05))
    return root_of('block', parts)


def build_genesis():
    stone = mat('gen_stone', '#5B6386', 0.7)
    stone2 = mat('gen_stone2', '#7983AA', 0.6)
    gold = mat('gen_gold', '#FFC24A', 0.25, 0.8)
    glow = mat('gen_glow', '#FFB648', 0.3, 0.0, emission='#FF9E2C', strength=3.0)
    parts = [
        rbox('g1', (7.2, 7.2, 0.8), (0, 0, 0.4), stone, bevel=0.12),
        rbox('g2', (5.6, 5.6, 0.6), (0, 0, 1.1), stone2, bevel=0.1),
        rbox('g3', (4.6, 4.6, 0.12), (0, 0, 1.46), gold, bevel=0.04),
        rbox('g4', (4.3, 4.3, 0.2), (0, 0, 1.6), stone, bevel=0.05),
    ]
    # 正面のマーク
    parts.append(cyl('gem', 0.42, 0.1, (0, -2.81, 1.1), gold, seg=32, rot=(math.pi / 2, 0, 0)))
    t = text_mesh('gtxt', '₿', 0.55, 0.04, (0, -2.88, 1.1), glow)
    parts.append(t)
    # 四すみの ちいさな ランプ
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(cyl('lp', 0.18, 0.5, (sx * 3.2, sy * 3.2, 1.05), gold, seg=12))
            parts.append(sphere('lpg', 0.22, (sx * 3.2, sy * 3.2, 1.42), glow, seg=12, rings=8))
    return root_of('genesis', parts)


def build_ground():
    random.seed(21)
    grass = mat('gr_grass', '#5CC46A', 0.85)
    grass2 = mat('gr_grass2', '#3E9E55', 0.85)
    plaza = mat('gr_plaza', '#D9CBB0', 0.8)
    trunk = mat('gr_trunk', '#7A4E2D', 0.8)
    leaf = mat('gr_leaf', '#2F9E4E', 0.7)
    leaf2 = mat('gr_leaf2', '#7CCB4A', 0.7)
    wall = mat('gr_wall', '#F5EEDC', 0.7)
    roof = mat('gr_roof', '#E0503C', 0.6)
    roof2 = mat('gr_roof2', '#3C7BE0', 0.6)
    flag = mat('gr_flag', '#F7931A', 0.5)
    pole = mat('gr_pole', '#DDDDDD', 0.3, 0.8)
    parts = []
    # 浮き島：上は芝生、下は土の すい形
    parts.append(lathe('island', [(0, 0.0), (26, 0.0), (26.6, -0.6), (24, -3), (16, -7), (6, -11), (0, -12.5)], mat('gr_dirt', '#8B5E3C', 0.9), seg=48))
    parts.append(cyl('grass', 26.4, 0.6, (0, 0, -0.15), grass, seg=48, bevel=0.2))
    parts.append(cyl('plaza', 7.0, 0.1, (0, 0, 0.18), plaza, seg=40))
    # 道（4方向）
    for a in range(4):
        r = rbox('road', (2.2, 18, 0.08), (0, 0, 0.17), plaza, bevel=0.0)
        r.rotation_euler = (0, 0, a * math.pi / 2 + math.pi / 4)
        r.location = (math.cos(a * math.pi / 2 + math.pi / 4 + math.pi / 2) * 15, math.sin(a * math.pi / 2 + math.pi / 4 + math.pi / 2) * 15, 0.17)
        parts.append(r)
    # 木
    for i in range(34):
        a = random.uniform(0, math.pi * 2)
        d = random.uniform(13, 25)
        if abs(((a - math.pi / 4) % (math.pi / 2)) - math.pi / 4) > math.pi / 4 - 0.12:
            continue  # 道の上は さける
        x, y = math.cos(a) * d, math.sin(a) * d
        s = random.uniform(0.8, 1.4)
        parts.append(cyl('tr', 0.22 * s, 1.4 * s, (x, y, 0.7 * s), trunk, seg=8))
        if random.random() < 0.5:
            parts.append(ico('lf', 1.1 * s, (x, y, 1.9 * s), leaf if random.random() < 0.6 else leaf2, sub=2))
        else:
            parts.append(cyl('lfc', 1.2 * s, 2.6 * s, (x, y, 2.3 * s), leaf, seg=10, r2=0.05))
    # 家
    for i in range(10):
        a = (i + 0.5) / 10 * math.pi * 2 + random.uniform(-0.15, 0.15)
        d = random.uniform(18, 24)
        x, y = math.cos(a) * d, math.sin(a) * d
        w = random.uniform(2.2, 3.2)
        h = random.uniform(1.6, 2.6)
        b = rbox('house', (w, w * 0.8, h), (x, y, h / 2), wall, bevel=0.06)
        b.rotation_euler = (0, 0, a)
        parts.append(b)
        rf = cyl('roof', w * 0.8, w * 0.7, (x, y, h + w * 0.3), roof if i % 2 else roof2, seg=4, r2=0.02)
        rf.rotation_euler = (0, 0, a + math.pi / 4)
        parts.append(rf)
    # 広場の まわりの 旗
    for i in range(8):
        a = i / 8 * math.pi * 2 + math.pi / 8
        x, y = math.cos(a) * 6.4, math.sin(a) * 6.4
        parts.append(cyl('pole', 0.06, 3.2, (x, y, 1.8), pole, seg=8))
        f = rbox('flag', (0.04, 1.0, 0.6), (x, y, 3.0), flag, bevel=0.0)
        f.rotation_euler = (0, 0, a)
        parts.append(f)
    # 芝生の まだら
    for i in range(12):
        a = random.uniform(0, math.pi * 2)
        d = random.uniform(9, 23)
        parts.append(cyl('patch', random.uniform(1.5, 3), 0.05, (math.cos(a) * d, math.sin(a) * d, 0.16), grass2, seg=16))
    return root_of('ground', parts)


def build_cloud():
    w = mat('cl_white', '#FFFFFF', 0.95)
    random.seed(4)
    parts = []
    for i in range(9):
        x = random.uniform(-2.6, 2.6)
        r = 1.6 - abs(x) * 0.3 + random.uniform(-0.2, 0.3)
        parts.append(ico('cl', r, (x, random.uniform(-0.8, 0.8), r * 0.45), w, sub=3))
    parts.append(sphere('clb', 3.0, (0, 0, 0.3), w, scale=(1.25, 0.6, 0.25)))
    return root_of('cloud', parts)


def build_balloon():
    o = mat('bl_orange', '#F7931A', 0.45, coat=0.3)
    wt = mat('bl_white', '#FFF6E5', 0.5)
    bas = mat('bl_basket', '#9A6A3A', 0.85)
    rope = mat('bl_rope', '#5B4636', 0.9)
    glow = mat('bl_glow', '#FFE08A', 0.4, emission='#FFC24A', strength=2.0)
    prof = [(0, 4.6)]
    for i in range(1, 15):
        t = i / 14
        a = t * math.pi * 0.86
        prof.append((2.0 * math.sin(a) * (1 - 0.25 * t * t), 2.7 + 1.9 * math.cos(a) * (1 + 0.35 * t)))
    prof += [(0.5, 0.5), (0.42, 0.38)]
    env = lathe('env', prof, o, seg=24)
    parts = [env]
    # 白い たてじま（ふくろを細長い球にして、色ちがいを重ねる）
    for k in range(6):
        st = lathe('stripe', [(r * 1.012 if r > 0 else 0, h) for r, h in prof], wt, seg=24)
        st.scale = (0.18, 1.0, 1.0)
        st.rotation_euler = (0, 0, k * math.pi / 6)
        parts.append(st)
    parts.append(text_mesh('btc', '₿', 1.1, 0.05, (0, -1.9, 2.7), wt))
    parts.append(rbox('basket', (0.8, 0.8, 0.55), (0, 0, -0.45), bas, bevel=0.06))
    parts.append(sphere('fire', 0.18, (0, 0, 0.25), glow, seg=10, rings=6))
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(cyl('rope', 0.025, 0.9, (sx * 0.34, sy * 0.34, 0.2), rope, seg=5))
    return root_of('balloon', parts)


def build_satellite():
    foil = mat('st_foil', '#E8B43A', 0.3, 0.9)
    panel = mat('st_panel', '#2346A8', 0.25, 0.6, emission='#1B3FA0', strength=0.4)
    frame = mat('st_frame', '#C9CED8', 0.3, 0.8)
    dish = mat('st_dish', '#F2F2F2', 0.4, 0.2)
    red = mat('st_light', '#FF4D5E', 0.3, emission='#FF4D5E', strength=4)
    parts = [rbox('core', (1.2, 1.2, 1.6), (0, 0, 0), foil, bevel=0.08)]
    for sx in (-1, 1):
        parts.append(cyl('arm', 0.06, 1.0, (sx * 1.1, 0, 0), frame, seg=8, rot=(0, math.pi / 2, 0)))
        for k in range(3):
            parts.append(rbox('pnl', (0.9, 0.06, 1.3), (sx * (1.8 + k * 0.95), 0, 0), panel, bevel=0.02))
    d = lathe('dish', [(0, -0.2), (0.4, -0.16), (0.75, 0.05), (0.78, 0.1), (0, 0.0)], dish, seg=24)
    d.location = (0, 0, 1.2)
    parts.append(d)
    parts.append(cyl('ant', 0.03, 0.6, (0, 0, 1.4), frame, seg=6))
    parts.append(sphere('blink', 0.09, (0, 0, 1.72), red, seg=8, rings=6))
    return root_of('satellite', parts)


def build_planet():
    body = mat('pl_body', '#8E6BE8', 0.6)
    band = mat('pl_band', '#C7A8FF', 0.6)
    ring = mat('pl_ring', '#FFD58A', 0.5)
    parts = [sphere('pl', 4.0, (0, 0, 0), body, seg=40, rings=24)]
    for z, s in ((1.2, 3.82), (-0.6, 3.95)):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=False, segments=40, radius1=s + 0.04, radius2=s + 0.04, depth=0.5)
        b = from_bm('pband', bm, band)
        b.location = (0, 0, z)
        parts.append(b)
    r = lathe('ring', [(5.2, 0.04), (7.6, 0.0), (5.2, -0.04)], ring, seg=64)
    r.rotation_euler = (math.radians(18), math.radians(8), 0)
    parts.append(r)
    return root_of('planet', parts)


def build_moon():
    m = mat('mn_rock', '#D7D3C8', 0.95)
    random.seed(7)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=6, radius=10.0)
    craters = []
    for i in range(46):
        v = Vector((random.gauss(0, 1), random.gauss(0, 1), random.gauss(0, 1))).normalized()
        craters.append((v, random.uniform(0.08, 0.32) if i > 5 else random.uniform(0.3, 0.45)))
    for vert in bm.verts:
        n = vert.co.normalized()
        h = 0.0
        for c, r in craters:
            d = (n - c).length / r
            if d < 1.0:
                h -= (1 - d * d) * r * 1.8  # すりばち
            elif d < 1.35:
                h += math.sin((d - 1.0) / 0.35 * math.pi) * r * 0.6  # ふち
        h += math.sin(n.x * 9) * math.sin(n.y * 7) * 0.08
        vert.co = n * (10.0 + h)
    o = from_bm('moon', bm, m)
    # 旗（BITCOIN の オレンジ）
    pole = mat('mn_pole', '#DDDDDD', 0.3, 0.8)
    flag = mat('mn_flag', '#F7931A', 0.5)
    p = cyl('mpole', 0.12, 3.0, (0, 0, 11.2), pole, seg=8)
    f = rbox('mflag', (2.0, 0.06, 1.2), (1.0, 0, 12.0), flag, bevel=0.0)
    t = text_mesh('mbtc', '₿', 0.8, 0.03, (1.0, -0.06, 12.0), mat('mn_white', '#FFFFFF', 0.5))
    return root_of('moon', [o, p, f, t])


def build_rocket():
    wt = mat('rk_white', '#F4F4F4', 0.35, 0.1, coat=0.5)
    red = mat('rk_red', '#E8485F', 0.4)
    win = mat('rk_win', '#6FD3FF', 0.1, 0.3, emission='#2C9BD8', strength=0.8)
    fl = mat('rk_flame', '#FFB648', 0.5, emission='#FF8A1A', strength=5)
    parts = [lathe('rbody', [(0, 3.2), (0.35, 2.8), (0.7, 2.0), (0.8, 0.8), (0.75, -0.6), (0.55, -1.0), (0, -1.0)], wt, seg=24)]
    parts.append(lathe('rnose', [(0, 3.25), (0.37, 2.8), (0.62, 2.3), (0.0, 2.3)], red, seg=24))
    for k in range(3):
        a = k * math.pi * 2 / 3
        f = rbox('fin', (0.08, 0.9, 1.1), (math.cos(a) * 0.8, math.sin(a) * 0.8, -0.5), red, bevel=0.03)
        f.rotation_euler = (0, 0, a + math.pi / 2)
        parts.append(f)
    parts.append(cyl('win', 0.3, 0.1, (0, -0.76, 1.5), win, seg=20, rot=(math.pi / 2, 0, 0)))
    parts.append(lathe('flame', [(0, -1.0), (0.45, -1.1), (0.3, -1.8), (0, -2.6)], fl, seg=12))
    return root_of('rocket', parts)


def build_all():
    rig.reset(engine='CYCLES', samples=24)
    roots = [build_block(), build_genesis(), build_ground(), build_cloud(), build_balloon(), build_satellite(), build_planet(), build_moon(), build_rocket()]
    for r in roots:
        r.location = (0, 0, 0)
    return roots


def descendants(root):
    out = [root]
    for ch in root.children:
        out += descendants(ch)
    return out


def export(roots):
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for r in roots:
        for o in descendants(r):
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    print('[stack] wrote', OUT, os.path.getsize(OUT), 'bytes')


def preview(roots, d):
    os.makedirs(d, exist_ok=True)
    for r in roots:
        for o in bpy.data.objects:
            if o.type in ('MESH', 'EMPTY'):
                o.hide_render = True
        ds = descendants(r)
        for o in ds:
            o.hide_render = False
        ms = [o for o in ds if o.type == 'MESH']
        cam = rig.frame(ms, view='three_quarter', margin=1.1)
        rig.render(os.path.join(d, r.name + '.png'), size=256)
        bpy.data.objects.remove(cam)


if __name__ == '__main__':
    roots = build_all()
    export(roots)
    for r in roots:
        t = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in descendants(r) if o.type == 'MESH')
        print('[stack]', r.name, 'tris', t)
    if PREVIEW:
        preview(roots, PREVIEW)
