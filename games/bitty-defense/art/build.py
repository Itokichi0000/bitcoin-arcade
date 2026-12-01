"""ビッティ防衛隊の 3D モデル（Blender 5.0 で手続き的に生成 → GLB）。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/bitty-defense/art/build.py
    （プレビュー画像も出すとき: ... --python games/bitty-defense/art/build.py -- --preview <dir>）

出力: games/bitty-defense/src/assets/defense.glb
  - ufo / monster / boss / coin_* / gun …… 敵と砲（パーツ別ノード。動かす部分は Empty を軸にしている）
  - p_ac / p_tank / p_hut / p_dish / p_vent …… 屋上の小物（1メッシュ1マテリアル。色は頂点カラーに焼き込み → InstancedMesh で描く）

約束（Three.js 側 models.ts / world.ts が名前で探す）:
  - 正面は Blender の -Y（glTF/Three では +Z）。lookAt でカメラを向く面
  - 頂点カラー COLOR_0 = アンビエントオクルージョン（Cycles で焼き込み）。Three ではマテリアルの色に掛け算される
  - 光る部分（*_glow, g_coil, g_back, b_core など）は焼き込みなし
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

OUT = os.path.join(HERE, '..', 'src', 'assets', 'defense.glb')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None

C = rig.hexcolor
MATS = {}


def mat(name, color, rough=0.5, metal=0.0, emission=None, strength=1.0, coat=0.0):
    if name in MATS:
        return MATS[name]
    m = rig.material(name, C(color) if isinstance(color, str) else color, rough, metal, C(emission) if isinstance(emission, str) else emission, strength)
    if coat:
        b = m.node_tree.nodes.get('Principled BSDF')
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.15
    MATS[name] = m
    return m


def link(o, parent=None):
    bpy.context.scene.collection.objects.link(o)
    if parent is not None:
        bpy.context.view_layer.update()
        o.parent = parent
        o.matrix_parent_inverse = parent.matrix_world.inverted()
    return o


def empty(name, loc=(0, 0, 0), parent=None, rot=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    o.empty_display_size = 0.2
    o.location = loc
    o.rotation_euler = rot
    return link(o, parent)


def mesh_obj(name, verts, faces, m=None, parent=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.validate()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    if smooth:
        me.shade_smooth()
    return link(o, parent)


def subsurf(o, levels=1):
    md = o.modifiers.new('sub', 'SUBSURF')
    md.levels = levels
    md.render_levels = levels
    return o


def sphere(name, r, loc, scale=(1, 1, 1), m=None, parent=None, seg=18, rings=10, sub=0, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    me.shade_smooth()
    o.location = loc
    o.scale = scale
    o.rotation_euler = rot
    link(o, parent)
    if sub:
        subsurf(o, sub)
    return o


def lathe(name, prof, m=None, parent=None, seg=32, loc=(0, 0, 0), sub=0, axis='Z'):
    """prof: [(r, h)]。r=0 の点は軸上の1点にまとめる。axis='Z' か '-Y'（軸が Y、h は y 座標）"""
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
                faces.append((A[0], B[i], B[(i + 1) % seg]))
        elif len(B) == 1:
            for i in range(seg):
                faces.append((A[i], B[0], A[(i + 1) % seg]))
        else:
            for i in range(seg):
                faces.append((A[i], B[i], B[(i + 1) % seg], A[(i + 1) % seg]))
    if axis == '-Y':
        verts = [(x, z, y) for x, y, z in verts]  # 軸を Y に（h はそのまま Blender の y 座標）
    o = mesh_obj(name, verts, faces, m, parent)
    o.data.flip_normals() if axis == '-Y' else None
    fix_normals(o)
    o.location = loc
    if sub:
        subsurf(o, sub)
    return o


def fix_normals(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()


def tube(name, pts, radii, m=None, parent=None, seg=10, sub=1, cap=True):
    """点の列に沿った管（ツノ・うで・ほね）。半径は点ごと。最後の半径が 0 ならとがる"""
    pts = [Vector(p) for p in pts]
    verts, faces, rings = [], [], []
    prev_n = None
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if prev_n is None:
            ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
            n = t.cross(ref).normalized()
        else:
            n = (prev_n - t * prev_n.dot(t)).normalized()
        prev_n = n
        b = t.cross(n)
        r = radii[i]
        if r < 1e-5:
            rings.append([len(verts)])
            verts.append(p)
            continue
        ring = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ring.append(len(verts))
            verts.append(p + (n * math.cos(a) + b * math.sin(a)) * r)
        rings.append(ring)
    for A, B in zip(rings, rings[1:]):
        if len(B) == 1:
            for k in range(seg):
                faces.append((A[k], A[(k + 1) % seg], B[0]))
        else:
            for k in range(seg):
                faces.append((A[k], A[(k + 1) % seg], B[(k + 1) % seg], B[k]))
    if cap and len(rings[0]) > 1:
        faces.append(tuple(reversed(rings[0])))
    if cap and len(rings[-1]) > 1:
        faces.append(tuple(rings[-1]))
    o = mesh_obj(name, verts, faces, m, parent)
    fix_normals(o)
    if sub:
        subsurf(o, sub)
    return o


def rbox(name, size, loc, m=None, parent=None, bevel=0.02, segs=2, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    o.location = loc
    o.rotation_euler = rot
    link(o, parent)
    if bevel:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = segs
        md.limit_method = 'NONE'
        me.shade_smooth()
        o.modifiers.new('wn', 'WEIGHTED_NORMAL').keep_sharp = True
    return o


def cyl(name, r, depth, loc, m=None, parent=None, seg=24, rot=(0, 0, 0), bevel=0.0, r2=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=depth)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    o.location = loc
    o.rotation_euler = rot
    link(o, parent)
    if bevel:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = 2
        md.limit_method = 'ANGLE'
        me.shade_smooth()
        o.modifiers.new('wn', 'WEIGHTED_NORMAL').keep_sharp = True
    else:
        me.shade_smooth()
        me.set_sharp_from_angle(angle=math.radians(40))
    return o


def torus(name, R, r, loc, m=None, parent=None, seg=32, mseg=8, rot=(0, 0, 0)):
    verts, faces = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        for j in range(mseg):
            b = 2 * math.pi * j / mseg
            verts.append(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b)))
    for i in range(seg):
        for j in range(mseg):
            a0 = i * mseg + j
            a1 = i * mseg + (j + 1) % mseg
            b0 = ((i + 1) % seg) * mseg + j
            b1 = ((i + 1) % seg) * mseg + (j + 1) % mseg
            faces.append((a0, b0, b1, a1))
    o = mesh_obj(name, verts, faces, m, parent)
    o.location = loc
    o.rotation_euler = rot
    return o


def cone(name, r, h, loc, m=None, parent=None, seg=10, rot=(0, 0, 0)):
    """底面が loc、+Z 方向にとがる円すい（rot で向ける）"""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=0.0, depth=h)
    bmesh.ops.translate(bm, vec=Vector((0, 0, h / 2)), verts=bm.verts)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(60))
    o.location = loc
    o.rotation_euler = rot
    return link(o, parent)


def text_mesh(name, body, size, depth, loc, m=None, parent=None, rot=(math.pi / 2, 0, 0)):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = depth
    cu.bevel_depth = depth * 0.35
    cu.bevel_resolution = 1
    cu.resolution_u = 4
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
    if m is not None:
        o.data.materials.append(m)
    o.location = loc
    o.rotation_euler = rot
    if parent is not None:
        bpy.context.view_layer.update()
        o.parent = parent
        o.matrix_parent_inverse = parent.matrix_world.inverted()
    return o


def half(o, keep_below=True, z=0.0):
    """メッシュを z=0（ローカル）で切って半分だけ残す（口の形など）"""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=(0, 0, 1), clear_outer=keep_below, clear_inner=not keep_below)
    edges = [e for e in bm.edges if e.is_boundary]
    if edges:
        bmesh.ops.holes_fill(bm, edges=edges, sides=0)
    bm.to_mesh(o.data)
    bm.free()
    return o


def outline_plate(name, pts2d, thick, m=None, parent=None):
    """XZ 平面の輪郭（x, z）を -Y 向きの板にする（羽・矢印）"""
    bm = bmesh.new()
    vs = [bm.verts.new((x, 0, z)) for x, z in pts2d]
    f = bm.faces.new(vs)
    bmesh.ops.triangulate(bm, faces=[f], quad_method='BEAUTY', ngon_method='BEAUTY')
    ext = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    bmesh.ops.translate(bm, vec=(0, thick, 0), verts=[v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.translate(bm, vec=(0, -thick / 2, 0), verts=bm.verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    if m is not None:
        me.materials.append(m)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(50))
    return link(o, parent)


def mirror_x(o, name):
    """左右反転のコピー（スケールは焼き込む）"""
    c = o.copy()
    c.data = o.data.copy()
    c.name = name
    bpy.context.scene.collection.objects.link(c)
    c.parent = o.parent
    c.matrix_parent_inverse = o.matrix_parent_inverse.copy()
    mw = o.matrix_world.copy()
    c.matrix_world = Matrix.Scale(-1, 4, (1, 0, 0)) @ mw
    for md in o.modifiers:
        pass
    return c


def descendants(root):
    out = [root]
    for ch in root.children:
        out += descendants(ch)
    return out


def apply_all(root):
    """モディファイアを適用・負のスケールを焼き込み（GLB に出す前）"""
    for o in descendants(root):
        if o.type != 'MESH':
            continue
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        for md in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=md.name)
        if o.scale.x < 0 or o.scale.y < 0 or o.scale.z < 0 or (o.scale - Vector((1, 1, 1))).length > 1e-4:
            if not o.children:
                bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        if o.matrix_world.determinant() < 0:
            o.data.flip_normals()


KEEP = {'core', 'glass'}


def consolidate(root):
    """同じ親（Empty）の下のメッシュを1つにまとめる（描画回数を減らす。マテリアルごとに分かれて出る）"""
    for e in [o for o in descendants(root) if o.type == 'EMPTY']:
        ms = [c for c in e.children if c.type == 'MESH' and c.name not in KEEP]
        if len(ms) > 1:
            join(ms, e.name + '_m')
        elif len(ms) == 1:
            ms[0].name = e.name + '_m'


def glow_name(m):
    return m is not None and (m.name.endswith('_glow') or m.name in NO_AO)


NO_AO = set()


def bake_ao(root, dist, floor=0.28, gamma=1.0):
    """root 以下のメッシュに AO を頂点カラー（Col）として焼き込む。光る部分は白"""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 48
    sc.render.bake.target = 'VERTEX_COLORS'
    sc.world.light_settings.distance = dist
    meshes = [o for o in descendants(root) if o.type == 'MESH']
    bake = []
    for o in meshes:
        me = o.data
        attr = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        me.color_attributes.active_color = attr
        me.attributes.active_color = attr
        if all(glow_name(m) for m in me.materials):
            for d in attr.data:
                d.color = (1, 1, 1, 1)
        else:
            bake.append(o)
    if bake:
        bpy.ops.object.select_all(action='DESELECT')
        for o in bake:
            o.select_set(True)
        bpy.context.view_layer.objects.active = bake[0]
        bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    for o in bake:
        me = o.data
        attr = me.color_attributes['Col']
        glow_faces = set()
        for p in me.polygons:
            m = me.materials[p.material_index] if me.materials else None
            if glow_name(m):
                glow_faces.update(p.loop_indices)
        for i, d in enumerate(attr.data):
            if i in glow_faces:
                d.color = (1, 1, 1, 1)
                continue
            a = max(0.0, min(1.0, d.color[0])) ** gamma
            v = floor + (1 - floor) * a
            d.color = (v, v, v, 1)


def flatten_colors(o):
    """頂点カラー（AO）にマテリアルの色を掛けて1マテリアルにまとめる（InstancedMesh 用の小物）"""
    me = o.data
    pt = me.color_attributes['Col']
    ao = [tuple(d.color) for d in pt.data]
    me.color_attributes.remove(pt)
    attr = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    me.color_attributes.active_color = attr
    for li, lp in enumerate(me.loops):
        attr.data[li].color = ao[lp.vertex_index]
    for p in me.polygons:
        m = me.materials[p.material_index]
        b = m.node_tree.nodes['Principled BSDF']
        col = b.inputs['Base Color'].default_value
        em = b.inputs['Emission Strength'].default_value if m.name.endswith('_glow') else 0
        for li in p.loop_indices:
            a = attr.data[li].color
            if em:
                ec = b.inputs['Emission Color'].default_value
                attr.data[li].color = (min(1, ec[0] * 1.0), min(1, ec[1] * 1.0), min(1, ec[2] * 1.0), 1)
            else:
                attr.data[li].color = (col[0] * a[0], col[1] * a[1], col[2] * a[2], 1)
    me.materials.clear()
    me.materials.append(mat('p_prop', '#ffffff', 0.75, 0.15))


def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    return o


# =====================================================================
# UFO（半径 ~1.04。Three 側で 3 倍）
# =====================================================================
def build_ufo():
    root = empty('ufo')
    hull = mat('u_hull', '#c9d3e6', 0.28, 0.85, coat=0.4)
    dark = mat('u_dark', '#3a4258', 0.4, 0.8)
    trim = mat('u_trim', '#ffb02e', 0.3, 0.9)
    port = mat('u_port_glow', '#7dffc0', 0.3, 0.0, '#5dffb0', 3.0)
    spin = empty('spin', parent=root)
    # 上の殻（なめらか）と下の殻（濃い色）を分けて、境目にみぞを作る
    lathe('hull_top', [(1.03, 0.0), (1.02, 0.03), (0.95, 0.075), (0.78, 0.12), (0.62, 0.155), (0.56, 0.175), (0.53, 0.19), (0.0, 0.195)], hull, spin, seg=48, sub=1)
    lathe('hull_bot', [(0.0, -0.215), (0.34, -0.215), (0.4, -0.2), (0.62, -0.17), (0.88, -0.09), (0.99, -0.035), (1.0, -0.012)], dark, spin, seg=48, sub=1)
    # 金のふち
    torus('trim', 1.012, 0.022, (0, 0, -0.008), trim, spin, seg=64, mseg=8)
    # 上面のパネルの継ぎ目（細いリング2本）
    torus('seam1', 0.86, 0.008, (0, 0, 0.105), dark, spin, seg=56, mseg=6)
    torus('seam2', 0.66, 0.008, (0, 0, 0.148), dark, spin, seg=48, mseg=6)
    # ドームのまわりのえり（光る窓つき）
    lathe('collar', [(0.48, 0.17), (0.62, 0.17), (0.6, 0.235), (0.5, 0.25), (0.48, 0.25)], dark, spin, seg=40)
    for i in range(10):
        a = 2 * math.pi * i / 10
        sphere(f'port{i}', 0.032, (math.cos(a) * 0.605, math.sin(a) * 0.605, 0.205), (1, 1, 1.25), port, spin, seg=10, rings=6, sub=0)
    # 回る電球（UV の u = 角度。Three 側で流れる光のテクスチャを当てる）
    bulbs = []
    N = 24
    for i in range(N):
        a = 2 * math.pi * (i + 0.5) / N
        b = sphere(f'bulb{i}', 0.038, (math.cos(a) * 1.035, math.sin(a) * 1.035, 0.0), m=mat('u_rim', '#fff2c0', 0.4, 0.0), parent=spin, seg=8, rings=5, sub=0)
        bulbs.append((b, (i + 0.5) / N))
    for b, u in bulbs:
        uv = b.data.uv_layers.new(name='UVMap')
        for d in uv.data:
            d.uv = (u, 0.5)
    rim = join([b for b, _ in bulbs], 'rim')
    # 下のスラスター3つ
    thr = mat('u_thr_glow', '#7ff7ff', 0.3, 0.0, '#40e8ff', 3.0)
    for i in range(3):
        a = 2 * math.pi * i / 3 + 0.5
        x, y = math.cos(a) * 0.58, math.sin(a) * 0.58
        lathe(f'pod{i}', [(0.0, -0.05), (0.11, -0.08), (0.13, -0.15), (0.1, -0.24), (0.0, -0.24)], dark, spin, seg=16, loc=(x, y, -0.06), sub=1)
        cyl(f'podglow{i}', 0.065, 0.02, (x, y, -0.305), thr, spin, seg=16)
    # ガラスのドーム（Three 側でガラスにする）
    lathe('glass', [(0.5, 0.0), (0.49, 0.1), (0.45, 0.22), (0.37, 0.33), (0.25, 0.42), (0.12, 0.47), (0.0, 0.485)], mat('u_glass', '#a8f0ff', 0.05, 0.0), root, seg=40, loc=(0, 0, 0.2))
    # 宇宙人（大きな黒目・小さい体）
    skin = mat('u_alien', '#7be08f', 0.45, 0.0, coat=0.5)
    eye = mat('u_eye', '#0a0614', 0.08, 0.2, coat=1.0)
    lathe('alien_body', [(0.0, 0.2), (0.16, 0.21), (0.19, 0.26), (0.14, 0.33), (0.08, 0.36), (0.0, 0.37)], skin, root, seg=16, sub=1)
    sphere('alien_head', 0.27, (0, 0, 0.5), (1, 0.9, 0.86), skin, root, seg=20, rings=10, sub=1)
    for s in (-1, 1):
        sphere(f'alien_eye{s}', 0.11, (s * 0.115, -0.2, 0.52), (0.62, 0.45, 1.0), eye, root, seg=14, rings=8, rot=(0, s * 0.5, 0))
        sphere(f'alien_glint{s}', 0.022, (s * 0.1, -0.26, 0.56), m=mat('u_glint_glow', '#ffffff', 0.2, 0, '#ffffff', 2.0), parent=root, seg=8, rings=4, sub=0)
        tube(f'alien_ant{s}', [(s * 0.1, 0, 0.7), (s * 0.15, 0.0, 0.8), (s * 0.2, 0.02, 0.86)], [0.014, 0.012, 0.01], skin, root, seg=6, sub=0)
        sphere(f'alien_antball{s}', 0.035, (s * 0.2, 0.02, 0.88), m=mat('u_antball_glow', '#ffe070', 0.3, 0, '#ffd040', 3.0), parent=root, seg=8, rings=5, sub=0)
    # 口（にやり）
    tube('alien_mouth', [(-0.07, -0.235, 0.41), (0, -0.25, 0.395), (0.07, -0.235, 0.415)], [0.012, 0.014, 0.012], mat('u_mouth', '#1a3a22', 0.6), root, seg=6, sub=0)
    # ドームの上のアンテナ
    cyl('antenna', 0.014, 0.3, (0, 0, 0.83), dark, root, seg=8)
    sphere('tip', 0.05, (0, 0, 1.0), m=mat('u_tip_glow', '#ff6060', 0.3, 0, '#ff3030', 3.0), parent=root, seg=10, rings=6, sub=0)
    NO_AO.update({'u_rim'})
    return root


# =====================================================================
# インフレかいじゅう（半径 ~1。Three 側で 1.45 倍）
# =====================================================================
def build_monster():
    root = empty('monster')
    body = empty('body', parent=root)
    skin = mat('m_skin', '#a24ae0', 0.5, 0.0, coat=0.35)
    belly = mat('m_belly', '#ffe9c8', 0.6, 0.0)
    horn = mat('m_horn', '#fff1cf', 0.35, 0.0, coat=0.6)
    white = mat('m_eyewhite', '#fbfbff', 0.2, 0.0, coat=0.8)
    iris = mat('m_iris_glow', '#ff3a2a', 0.3, 0.0, '#ff2a1a', 1.2)
    black = mat('m_black', '#120814', 0.25, 0.0, coat=0.6)
    mouth = mat('m_mouth', '#3a0a18', 0.6, 0.0)
    tongue = mat('m_tongue', '#ff6b8a', 0.45, 0.0)
    cheek = mat('m_cheek', '#ff7fa0', 0.6, 0.0)
    wing = mat('m_wing', '#5a2a80', 0.55, 0.0)
    arrow = mat('m_arrow', '#e83a3a', 0.4, 0.0, coat=0.5)
    glint = mat('m_glint_glow', '#ffffff', 0.2, 0.0, '#ffffff', 2.0)
    # 体（洋なし形）
    lathe('torso', [(0.0, -0.93), (0.42, -0.88), (0.78, -0.66), (0.97, -0.3), (1.0, 0.0), (0.93, 0.36), (0.74, 0.68), (0.42, 0.9), (0.0, 0.96)], skin, body, seg=32, sub=1)
    bpy.data.objects['torso'].scale = (1, 0.92, 1)
    # おなか と ↑ の矢印（インフレ）
    sphere('belly', 0.6, (0, -0.52, -0.38), (1.0, 0.62, 0.86), belly, body, seg=24, rings=12, sub=1)
    arr = [(-0.07, -0.24), (0.07, -0.24), (0.07, -0.03), (0.19, -0.03), (0.0, 0.2), (-0.19, -0.03), (-0.07, -0.03)]
    a = outline_plate('arrow', arr, 0.05, arrow, body)
    a.location = (0, -0.905, -0.4)
    a.rotation_euler = (-0.3, 0, 0)
    # 目
    for s in (-1, 1):
        sphere(f'eye{s}', 0.235, (s * 0.3, -0.7, 0.24), (1, 0.7, 1.1), white, body, seg=24, rings=12)
        sphere(f'iris{s}', 0.13, (s * 0.27, -0.84, 0.22), (1, 0.45, 1.05), iris, body, seg=16, rings=8)
        sphere(f'pupil{s}', 0.065, (s * 0.265, -0.895, 0.215), (1, 0.4, 1.15), black, body, seg=12, rings=6)
        sphere(f'glint{s}', 0.03, (s * 0.24 - 0.04, -0.915, 0.27), m=glint, parent=body, seg=8, rings=4, sub=0)
        # おこりまゆ（中央に向かって下がる）
        tube(f'brow{s}', [(s * 0.52, -0.78, 0.55), (s * 0.32, -0.88, 0.48), (s * 0.1, -0.92, 0.36)], [0.05, 0.065, 0.045], black, body, seg=8, sub=1)
        sphere(f'cheek{s}', 0.11, (s * 0.58, -0.74, -0.04), (1, 0.4, 0.7), cheek, body, seg=12, rings=6)
        # ツノ（外に反って上へ）
        tube(f'horn{s}', [(s * 0.42, -0.05, 0.72), (s * 0.58, -0.06, 0.95), (s * 0.66, -0.02, 1.15), (s * 0.62, 0.04, 1.32), (s * 0.55, 0.08, 1.4)], [0.17, 0.13, 0.09, 0.045, 0.0], horn, body, seg=12, sub=1)
    # 口（下半分の楕円）とキバ・舌
    mo = sphere('mouth', 0.25, (0, -0.83, -0.04), (1.0, 0.45, 0.62), mouth, body, seg=20, rings=10, sub=0)
    half(mo, keep_below=True)
    subsurf(mo, 1)
    sphere('tongue', 0.12, (0, -0.9, -0.16), (1.1, 0.5, 0.5), tongue, body, seg=12, rings=6)
    for s in (-1, 1):
        cone(f'fang{s}', 0.045, 0.13, (s * 0.11, -0.93, -0.01), horn, body, seg=8, rot=(math.pi, 0, 0))
    # 背中のトゲ
    for i in range(4):
        ang = 0.35 + i * 0.38
        cone(f'spike{i}', 0.11 - i * 0.012, 0.32 - i * 0.03, (0, math.sin(ang) * 0.86, math.cos(ang) * 0.92), horn, body, seg=8, rot=(-ang, 0, 0))
    # うで（肩が軸）
    for s, nm in ((-1, 'armL'), (1, 'armR')):
        piv = empty(nm, (s * 0.85, -0.25, -0.1), body)
        tube(f'{nm}_m', [(s * 0.85, -0.25, -0.05), (s * 0.92, -0.3, -0.3), (s * 0.94, -0.36, -0.5)], [0.16, 0.14, 0.13], skin, piv, seg=10, sub=1)
        sphere(f'{nm}_hand', 0.16, (s * 0.94, -0.38, -0.58), (1, 1, 0.9), skin, piv, seg=12, rings=6)
        for k in (-1, 0, 1):
            cone(f'{nm}_claw{k}', 0.035, 0.1, (s * 0.94 + k * 0.07, -0.5, -0.62), horn, piv, seg=6, rot=(math.pi * 0.62, 0, -k * 0.3))
    # あし
    for s in (-1, 1):
        sphere(f'foot{s}', 0.22, (s * 0.42, -0.18, -0.9), (1, 1.35, 0.7), skin, body, seg=14, rings=8)
        for k in (-1, 0, 1):
            sphere(f'toe{s}{k}', 0.05, (s * 0.42 + k * 0.1, -0.47, -0.93), (1, 1.2, 0.8), horn, body, seg=8, rings=4, sub=0)
    # こうもりの羽（根元が軸。XZ 平面の板 ＋ ほね）
    out = [(0.0, 0.05), (0.35, 0.55), (0.75, 0.86), (1.55, 0.92), (1.42, 0.62), (1.38, 0.42), (1.22, 0.42), (1.1, 0.36), (1.02, 0.12), (0.88, 0.16), (0.76, 0.1), (0.66, -0.14), (0.5, -0.06), (0.3, -0.06), (0.0, -0.2)]
    for s, nm in ((1, 'wingR'), (-1, 'wingL')):
        piv = empty(nm, (s * 0.35, 0.75, 0.3), body)
        pl = outline_plate(f'{nm}_m', [(s * x, z) for x, z in out], 0.035, wing, piv)
        pl.location = (s * 0.35, 0.75, 0.3)
        bones = [[(0, 0, 0.0), (0.35 * s, 0, 0.55), (0.75 * s, 0, 0.86), (1.55 * s, 0, 0.92)], [(0.75 * s, 0, 0.86), (1.38 * s, 0, 0.42)], [(0.75 * s, 0, 0.86), (1.02 * s, 0, 0.12)], [(0.75 * s, 0, 0.86), (0.66 * s, 0, -0.14)]]
        for bi, bp in enumerate(bones):
            pts = [(s * 0.35 + x, 0.75 - 0.005, 0.3 + z) for x, _, z in bp]
            rr = [0.045] * (len(pts) - 1) + [0.012]
            tube(f'{nm}_bone{bi}', pts, rr, wing, piv, seg=6, sub=0)
        cone(f'{nm}_claw', 0.04, 0.14, (s * 0.35 + 0.75 * s, 0.75, 0.3 + 0.86), horn, piv, seg=6, rot=(0, -s * 0.4, 0))
    return root


# =====================================================================
# インフレだいまおう（半径 ~7。Three 側で 1.25 倍）
# =====================================================================
def build_boss():
    root = empty('boss')
    body = empty('body', parent=root)
    skin = mat('b_skin', '#7a1f6a', 0.45, 0.0, coat=0.35)
    bellym = mat('b_belly', '#c45a8e', 0.55, 0.0)
    gold = mat('b_gold', '#ffc93d', 0.22, 1.0)
    horn = mat('b_horn', '#2a1220', 0.3, 0.2, coat=0.8)
    eye = mat('b_eye_glow', '#ffe070', 0.3, 0.0, '#ffb020', 2.5)
    black = mat('b_black', '#12040e', 0.3, 0.0, coat=0.5)
    mouth = mat('b_mouth', '#1a0010', 0.6)
    throat = mat('b_throat_glow', '#ff7a2a', 0.5, 0.0, '#ff5a10', 2.2)
    teeth = mat('b_teeth', '#fff4dc', 0.3, 0.0, coat=0.6)
    gem = mat('b_gem_glow', '#ff2050', 0.1, 0.2, '#ff1040', 2.0)
    claw = mat('b_claw', '#fff0d8', 0.35, 0.0, coat=0.5)
    core = mat('b_core', '#ff4fd8', 0.1, 0.1, '#ff3fd0', 3.0)
    lathe('bskin', [(0.0, -6.7), (3.2, -6.4), (5.8, -4.6), (6.95, -1.6), (7.0, 0.6), (6.4, 3.3), (5.0, 5.4), (2.8, 6.7), (0.0, 7.0)], skin, body, seg=48, sub=1)
    bpy.data.objects['bskin'].scale = (1, 0.92, 1)
    sphere('bbelly', 4.6, (0, -2.9, -3.3), (1.0, 0.6, 0.76), bellym, body, seg=24, rings=12, sub=1)
    # 目（光る）・たて長のひとみ・まゆ
    for s in (-1, 1):
        sphere(f'beye{s}', 1.2, (s * 2.25, -5.65, 1.55), (1.15, 0.6, 0.9), eye, body, seg=20, rings=10, sub=1, rot=(0, -s * 0.15, 0))
        sphere(f'bpupil{s}', 0.42, (s * 2.15, -6.3, 1.5), (0.45, 0.3, 1.5), black, body, seg=12, rings=6)
        sphere(f'blid{s}', 1.35, (s * 2.25, -5.4, 2.05), (1.25, 0.65, 0.55), skin, body, seg=20, rings=10, rot=(0.15, s * 0.35, -s * 0.2))
        tube(f'bbrow{s}', [(s * 4.1, -4.9, 3.5), (s * 2.6, -5.9, 3.1), (s * 0.7, -6.35, 2.2)], [0.42, 0.5, 0.36], black, body, seg=10, sub=1)
        # ツノ（外へ → 上へ → 内へ）
        tube(f'bhorn{s}', [(s * 4.3, -0.6, 4.4), (s * 6.0, -0.9, 5.6), (s * 7.0, -0.6, 7.6), (s * 6.8, 0.0, 9.5), (s * 5.9, 0.6, 10.6)], [1.25, 1.0, 0.72, 0.38, 0.0], horn, body, seg=14, sub=1)
        for k in range(3):
            torus(f'bhornring{s}{k}', 1.0 - k * 0.2, 0.12, (s * (5.3 + k * 0.75), -0.8 + k * 0.1, 5.1 + k * 0.85), gold, body, seg=20, mseg=6, rot=(0, s * (0.9 - k * 0.25), 0))
    # 口（大きな下半分の楕円）・のどの光・キバ
    mo = sphere('bmouth', 3.1, (0, -5.5, -0.7), (1.0, 0.42, 0.72), mouth, body, seg=24, rings=12, sub=0)
    half(mo, keep_below=True)
    subsurf(mo, 1)
    sphere('bthroat', 1.5, (0, -6.0, -1.5), (1.2, 0.3, 0.55), throat, body, seg=16, rings=8)
    for i in range(-3, 4):
        x = i * 0.78
        y = -6.32 + abs(i) * 0.12
        cone(f'btooth{i}', 0.32, 0.9 if i % 2 else 1.25, (x, y, -0.62), teeth, body, seg=8, rot=(math.pi, 0, 0))
    for i in (-2, -1, 0, 1, 2):
        cone(f'blow{i}', 0.24, 0.6, (i * 0.9, -6.2 + abs(i) * 0.12, -2.6 + abs(i) * 0.25), teeth, body, seg=8, rot=(0.1, 0, 0))
    # ひたいの % のもんしょう
    disc = cyl('bbadge', 1.05, 0.3, (0, -6.1, 4.35), black, body, seg=32, rot=(math.pi / 2 - 0.55, 0, 0), bevel=0.06)
    torus('bbadge_ring', 1.08, 0.12, (0, -6.12, 4.36), gold, body, seg=32, mseg=6, rot=(math.pi / 2 - 0.55, 0, 0))
    text_mesh('bpercent', '%', 1.5, 0.12, (0, -6.3, 4.45), gold, body, rot=(math.pi / 2 - 0.55, 0, 0))
    # 王冠（回る）
    crown = empty('crown', (0, 0, 5.9), body, rot=(-0.12, 0, 0))
    lathe('crown_band', [(3.1, 5.9), (3.25, 6.0), (3.3, 6.8), (3.45, 7.05), (3.1, 7.15), (2.9, 7.0), (2.85, 6.1)], gold, crown, seg=48)
    for i in range(6):
        ang = 2 * math.pi * i / 6
        cx, cy = math.cos(ang) * 3.1, math.sin(ang) * 3.1
        cone(f'crown_spike{i}', 0.55, 2.3, (cx, cy, 6.9), gold, crown, seg=8, rot=(-math.sin(ang) * 0.18, math.cos(ang) * 0.18, 0))
        sphere(f'crown_ball{i}', 0.28, (cx * 1.07, cy * 1.07, 9.15), m=gold, parent=crown, seg=10, rings=6, sub=0)
        g = sphere(f'crown_gem{i}', 0.42, (math.cos(ang + 0.52) * 3.38, math.sin(ang + 0.52) * 3.38, 6.5), (1, 1, 1.3), gem, crown, seg=4, rings=2, sub=0)
        g.data.shade_flat()
    # 背中のトゲ（りゅうのような列）
    for i in range(6):
        ang = 0.15 + i * 0.32
        cone(f'bspike{i}', 0.9 - i * 0.07, 2.6 - i * 0.2, (0, math.sin(ang) * 6.4, math.cos(ang) * 6.6), horn, body, seg=10, rot=(-ang, 0, 0))
    # 肩あて
    for s in (-1, 1):
        sphere(f'bpad{s}', 2.0, (s * 6.3, -0.4, 1.2), (1.0, 1.0, 0.65), gold, body, seg=18, rings=8, rot=(0, s * 0.45, 0))
        for k in range(3):
            cone(f'bpadspike{s}{k}', 0.38, 1.4, (s * (5.6 + k * 0.75), -0.4 + (k - 1) * 0.6, 2.2 - k * 0.25), horn, body, seg=8, rot=(0, s * (0.5 + k * 0.25), 0))
    # うで（肩が軸。まっすぐ下にたらした形。Three 側で外へ開く）
    for s, nm in ((-1, 'armL'), (1, 'armR')):
        piv = empty(nm, (s * 6.6, -1.0, -0.5), body)
        tube(f'{nm}_m', [(s * 6.6, -1.0, 0.3), (s * 6.7, -1.1, -1.4), (s * 6.65, -1.25, -3.1)], [1.15, 1.0, 0.95], skin, piv, seg=14, sub=1)
        torus(f'{nm}_cuff', 1.05, 0.28, (s * 6.65, -1.25, -3.0), gold, piv, seg=24, mseg=8)
        sphere(f'{nm}_hand', 1.5, (s * 6.65, -1.35, -4.3), (1, 0.95, 0.95), skin, piv, seg=16, rings=8, sub=1)
        for k in (-1, 0, 1):
            cone(f'{nm}_claw{k}', 0.38, 1.35, (s * 6.65 + k * 0.75, -2.2, -4.9), claw, piv, seg=8, rot=(math.pi * 0.72, 0, -k * 0.25))
    # 弱点：むねのコア（グループごと前に傾ける）
    cg = empty('coreGroup', (0, -5.45, -4.3), body, rot=(0.65, 0, 0))
    ico = bpy.data.meshes.new('core')
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.25)
    bm.to_mesh(ico)
    bm.free()
    co = bpy.data.objects.new('core', ico)
    ico.materials.append(core)
    co.location = (0, -5.45, -4.3)
    link(co, cg)
    torus('core_frame', 1.6, 0.28, (0, -5.45, -4.3), gold, cg, seg=32, mseg=10, rot=(math.pi / 2 + 0.65, 0, 0))
    for k in range(4):
        ang = k * math.pi / 2 + math.pi / 4
        v = Vector((math.cos(ang) * 1.75, 0, math.sin(ang) * 1.75))
        v.rotate(Matrix.Rotation(0.65, 3, 'X'))
        sphere(f'core_rivet{k}', 0.26, (v.x, -5.45 + v.y, -4.3 + v.z), m=gold, parent=cg, seg=10, rings=6, sub=0)
    NO_AO.update({'b_core'})
    return root


def build_coins():
    gold = mat('c_gold', '#e8b030', 0.38, 1.0)
    face = mat('c_face', '#d49a22', 0.38, 1.0)
    sym = mat('c_sym', '#5a3200', 0.45, 0.6)
    roots = []
    for nm, ch in (('coin_yen', '¥'), ('coin_usd', '$'), ('coin_eur', '€'), ('coin_gbp', '£')):
        root = empty(nm)
        # 縁の盛り上がったコイン（軸は Y = Three の Z）
        lathe(f'{nm}_m', [(0.0, -0.09), (0.9, -0.09), (0.95, -0.12), (1.1, -0.11), (1.12, 0.0), (1.1, 0.11), (0.95, 0.12), (0.9, 0.09), (0.0, 0.09)], gold, root, seg=32, axis='-Y')
        for side, ry in ((-1, 0.0), (1, math.pi)):
            t = text_mesh(f'{nm}_t{side}', ch, 1.25, 0.03, (0, side * 0.1, -0.02), sym, root, rot=(math.pi / 2, 0, ry))
            t.location = (0, side * 0.105, 0.0)
        roots.append(root)
    return roots


# =====================================================================
# ライトニング砲（Three: +Z が砲口 = Blender -Y。長さ y +0.32 〜 -0.92）
# =====================================================================
def build_gun():
    root = empty('gun')
    shell = mat('g_shell', '#f7931a', 0.32, 0.1, coat=0.8)
    darkm = mat('g_dark', '#1b2238', 0.35, 0.7)
    metal = mat('g_metal', '#4a5268', 0.3, 0.9)
    chrome = mat('g_chrome', '#d8dde8', 0.12, 1.0)
    grip = mat('g_grip', '#15181f', 0.8, 0.0)
    coil = mat('g_coil', '#7a5a20', 0.3, 0.8, '#ffd84a', 1.0)
    back = mat('g_back', '#ffb030', 0.3, 0.2, '#ffb030', 1.0)
    lens = mat('g_lens_glow', '#80f0ff', 0.1, 0.0, '#40d8ff', 2.0)
    NO_AO.update({'g_coil', 'g_back'})
    # 胴体：前が細くなる丸いハウジング（-Y 向きの回転体）を少しつぶす
    h = lathe('housing', [(0.0, -0.3), (0.12, -0.3), (0.17, -0.27), (0.195, -0.2), (0.2, 0.0), (0.2, 0.1), (0.19, 0.18), (0.21, 0.2), (0.21, 0.26), (0.18, 0.3), (0.0, 0.3)], shell, root, seg=32, axis='-Y', sub=1)
    h.scale = (1.0, 1.0, 0.92)
    # 黒い帯2本とサイドパネル
    torus('band1', 0.2, 0.022, (0, 0.14, 0), darkm, root, seg=40, mseg=8, rot=(math.pi / 2, 0, 0)).scale = (1, 1, 1)
    torus('band2', 0.2, 0.022, (0, -0.1, 0), darkm, root, seg=40, mseg=8, rot=(math.pi / 2, 0, 0))
    for s in (-1, 1):
        rbox(f'panel{s}', (0.03, 0.2, 0.13), (s * 0.19, 0.02, 0.0), darkm, root, bevel=0.01)
        for k in range(5):
            rbox(f'fin{s}{k}', (0.05, 0.016, 0.16), (s * 0.215, -0.06 + k * 0.042, 0.0), metal, root, bevel=0.005, segs=1)
    # おしり：光る ₿ のエンブレム（ためると明るくなる）
    cyl('backplate', 0.165, 0.03, (0, 0.315, 0), darkm, root, seg=40, rot=(math.pi / 2, 0, 0), bevel=0.008)
    torus('backring', 0.14, 0.014, (0, 0.33, 0), coil, root, seg=40, mseg=6, rot=(math.pi / 2, 0, 0))
    b = text_mesh('backB', 'B', 0.2, 0.012, (0, 0.335, 0.0), back, root, rot=(math.pi / 2, 0, math.pi))
    for dx in (-0.02, 0.02):
        for dz in (-0.085, 0.085):
            rbox(f'backbar{dx}{dz}', (0.014, 0.012, 0.04), (dx - 0.006, 0.338, dz), back, root, bevel=0.0)
    # 砲身・コイル・ケージ・砲口
    cyl('barrel', 0.058, 0.66, (0, -0.56, 0), metal, root, seg=20, rot=(math.pi / 2, 0, 0), r2=0.07)
    for i in range(4):
        torus(f'coil{i}', 0.088, 0.024, (0, -0.33 - i * 0.1, 0), coil, root, seg=24, mseg=8, rot=(math.pi / 2, 0, 0))
    for k in range(3):
        a = k * 2 * math.pi / 3 + math.pi / 2
        tube(f'cage{k}', [(math.cos(a) * 0.12, -0.24, math.sin(a) * 0.12), (math.cos(a) * 0.125, -0.5, math.sin(a) * 0.125), (math.cos(a) * 0.105, -0.76, math.sin(a) * 0.105)], [0.012, 0.012, 0.012], chrome, root, seg=6, sub=0)
    lathe('muzzle_m', [(0.0, -0.78), (0.07, -0.78), (0.095, -0.8), (0.095, -0.88), (0.08, -0.9), (0.05, -0.9), (0.05, -0.86), (0.0, -0.86)], chrome, root, seg=24, axis='-Y')
    torus('muzzle_ring', 0.078, 0.014, (0, -0.9, 0), coil, root, seg=24, mseg=6, rot=(math.pi / 2, 0, 0))
    # 上のレールとスコープ
    rbox('rail', (0.07, 0.34, 0.03), (0, 0.02, 0.2), darkm, root, bevel=0.006)
    lathe('scope', [(0.0, 0.12), (0.03, 0.12), (0.042, 0.1), (0.042, -0.06), (0.048, -0.09), (0.048, -0.12), (0.0, -0.12)], darkm, root, seg=16, axis='-Y', loc=(0, 0, 0.255))
    cyl('scope_lens', 0.036, 0.01, (0, -0.125, 0.255), lens, root, seg=16, rot=(math.pi / 2, 0, 0))
    for y in (-0.03, 0.08):
        rbox(f'scope_mount{y}', (0.03, 0.025, 0.05), (0, y, 0.225), metal, root, bevel=0.004)
    # グリップとトリガーガード
    # 下のバッテリーパック（グリップは画面に入ると黒い棒に見えるので付けない）
    rbox('battery', (0.16, 0.22, 0.07), (0, 0.06, -0.2), grip, root, bevel=0.02)
    for k in range(3):
        rbox(f'cell{k}', (0.03, 0.05, 0.012), (-0.045 + k * 0.045, 0.06, -0.165), mat('g_cell_glow', '#7dffb0', 0.3, 0, '#40ff90', 2.0), root, bevel=0.0)
    # エネルギーパイプ（胴から砲身へ）
    for s in (-1, 1):
        tube(f'pipe{s}', [(s * 0.15, 0.2, 0.1), (s * 0.2, 0.05, 0.13), (s * 0.13, -0.24, 0.09), (s * 0.075, -0.34, 0.06)], [0.018] * 4, mat('g_pipe', '#c86a1a', 0.3, 0.9), root, seg=8, sub=1)
    m = empty('muzzle', (0, -0.9, 0), root)
    return root


# =====================================================================
# 屋上の小物（1メッシュ・1マテリアル。InstancedMesh で並べる）
# =====================================================================
def build_props():
    out = []
    grey = mat('pr_grey', '#7a8090', 0.6, 0.4)
    dk = mat('pr_dark', '#2a2e3a', 0.7, 0.2)
    wall = mat('pr_wall', '#4a4f66', 0.85, 0.0)
    rust = mat('pr_tank', '#8a96a8', 0.5, 0.6)
    lamp = mat('pr_lamp_glow', '#ffd8a0', 0.4, 0, '#ffd090', 3.0)
    # エアコンの室外機（1×1×1、足もとが原点）
    r = empty('p_ac')
    rbox('ac_box', (1.0, 1.0, 0.9), (0, 0, 0.5), grey, r, bevel=0.04)
    cyl('ac_fanring', 0.36, 0.06, (0, -0.5, 0.5), dk, r, seg=24, rot=(math.pi / 2, 0, 0))
    for k in range(5):
        rbox(f'ac_grille{k}', (0.7, 0.03, 0.025), (0, -0.53, 0.26 + k * 0.12), grey, r, bevel=0.0)
    for k in range(8):
        rbox(f'ac_vent{k}', (0.03, 0.02, 0.6), (0.5, -0.35 + k * 0.1, 0.5), dk, r, bevel=0.0)
    rbox('ac_foot', (1.05, 0.95, 0.08), (0, 0, 0.04), dk, r, bevel=0.0)
    out.append(r)
    # 給水タンク（脚つき。高さ ~4.3）
    r = empty('p_tank')
    lathe('tank_m', [(0.0, 1.8), (1.2, 1.8), (1.25, 1.9), (1.25, 4.1), (1.1, 4.3), (0.6, 4.45), (0.0, 4.5)], rust, r, seg=24)
    for z in (2.3, 3.0, 3.7):
        torus(f'tank_hoop{z}', 1.27, 0.035, (0, 0, z), dk, r, seg=32, mseg=6)
    for sx in (-1, 1):
        for sy in (-1, 1):
            rbox(f'tank_leg{sx}{sy}', (0.12, 0.12, 1.8), (sx * 0.8, sy * 0.8, 0.9), dk, r, bevel=0.0)
    rbox('tank_beam1', (1.8, 0.08, 0.08), (0, -0.8, 1.0), dk, r, bevel=0.0)
    rbox('tank_beam2', (1.8, 0.08, 0.08), (0, 0.8, 1.0), dk, r, bevel=0.0)
    for k in range(9):
        rbox(f'tank_rung{k}', (0.4, 0.04, 0.04), (0, -1.3, 0.4 + k * 0.45), dk, r, bevel=0.0)
    for s in (-1, 1):
        rbox(f'tank_rail{s}', (0.04, 0.04, 4.2), (s * 0.2, -1.3, 2.1), dk, r, bevel=0.0)
    out.append(r)
    # 階段室（自分の屋上。2.6×2.2×2.6、ドアと明かり）
    r = empty('p_hut')
    rbox('hut_box', (2.6, 2.2, 2.6), (0, 0, 1.3), wall, r, bevel=0.03)
    rbox('hut_roof', (2.85, 2.45, 0.18), (0, 0, 2.66), dk, r, bevel=0.02)
    rbox('hut_door', (0.95, 0.06, 1.95), (0, -1.1, 0.98), mat('pr_door', '#2e5a78', 0.5, 0.5), r, bevel=0.015)
    rbox('hut_knob', (0.07, 0.06, 0.07), (0.32, -1.15, 1.0), grey, r, bevel=0.0)
    rbox('hut_lamp', (0.32, 0.12, 0.14), (0, -1.15, 2.2), lamp, r, bevel=0.0)
    rbox('hut_sign', (0.6, 0.04, 0.22), (0, -1.12, 2.45), mat('pr_sign_glow', '#40ff90', 0.4, 0, '#40ff90', 2.0), r, bevel=0.0)
    out.append(r)
    # パラボラアンテナ
    r = empty('p_dish')
    cyl('dish_pole', 0.06, 1.4, (0, 0, 0.7), dk, r, seg=8)
    d = lathe('dish_m', [(0.0, 0.0), (0.3, 0.03), (0.55, 0.12), (0.7, 0.22), (0.68, 0.24), (0.53, 0.14), (0.28, 0.06), (0.0, 0.03)], mat('pr_dish', '#d8dce4', 0.5, 0.2), r, seg=24)
    d.location = (0, -0.1, 1.45)
    d.rotation_euler = (math.radians(-60), 0, 0)
    tube('dish_arm', [(0, -0.2, 1.5), (0, -0.55, 1.75)], [0.015, 0.015], dk, r, seg=6, sub=0)
    rbox('dish_base', (0.5, 0.5, 0.1), (0, 0, 0.05), dk, r, bevel=0.0)
    out.append(r)
    # 換気ダクト（L 字のパイプとキノコ形の換気口）
    r = empty('p_vent')
    tube('vent_pipe', [(0, 0, 0), (0, 0, 0.9), (0, -0.1, 1.15), (0, -0.4, 1.25)], [0.18, 0.18, 0.18, 0.18], grey, r, seg=12, sub=0)
    lathe('vent_cap', [(0.0, 1.0), (0.32, 0.95), (0.36, 1.05), (0.0, 1.25)], grey, r, seg=16, loc=(0.9, 0, 0))
    cyl('vent_stem', 0.12, 1.0, (0.9, 0, 0.5), grey, r, seg=12)
    out.append(r)
    return out


# =====================================================================
# 街の看板（幅 9、高さ 3.375。中心が原点、正面 -Y）
# 立体のネオン文字・枠・うしろの骨組み・下の足場・照明。脚は Three 側で足す
# =====================================================================
def build_billboard():
    root = empty('billboard')
    frame = mat('bb_frame', '#22283a', 0.4, 0.85)
    panel = mat('bb_panel', '#0c1430', 0.55, 0.2)
    truss = mat('bb_truss', '#3a4256', 0.5, 0.8)
    neon = mat('bb_neon_glow', '#ffb24a', 0.3, 0.0, '#ff9a20', 3.2)
    neon2 = mat('bb_neon2_glow', '#9ae4ff', 0.3, 0.0, '#5cc8ff', 3.0)
    coin = mat('bb_coin', '#f7931a', 0.35, 0.2)
    white = mat('bb_white_glow', '#fff6e0', 0.3, 0.0, '#fff2d8', 1.7)
    lampm = mat('bb_lamp_glow', '#fff2d0', 0.3, 0.0, '#ffe8c0', 4.0)
    W, H = 9.0, 3.375
    rbox('bb_panel', (W, 0.16, H), (0, 0.0, 0), panel, root, bevel=0.03)
    for z in (H / 2 + 0.08, -H / 2 - 0.08):
        rbox(f'bb_fr{z}', (W + 0.36, 0.34, 0.18), (0, -0.04, z), frame, root, bevel=0.04)
    for x in (W / 2 + 0.09, -W / 2 - 0.09):
        rbox(f'bb_fc{x}', (0.18, 0.34, H + 0.34), (x, -0.04, 0), frame, root, bevel=0.04)
    # パネルの細い横じま（看板らしい継ぎ目）
    for k in range(1, 4):
        rbox(f'bb_seam{k}', (W - 0.1, 0.02, 0.025), (0, -0.085, -H / 2 + k * H / 4), frame, root, bevel=0.0)
    # 左：光る ₿ コイン
    cyl('bb_coin', 1.15, 0.12, (-3.15, -0.12, 0.0), coin, root, seg=40, rot=(math.pi / 2, 0, 0), bevel=0.03)
    torus('bb_coinring', 1.2, 0.06, (-3.15, -0.16, 0.0), white, root, seg=40, mseg=6, rot=(math.pi / 2, 0, 0))
    tilt = 0.24
    text_mesh('bb_B', 'B', 1.55, 0.06, (-3.15, -0.22, 0.0), white, root, rot=(math.pi / 2, tilt, 0))
    for dx in (-0.14, 0.14):
        for dz in (-0.66, 0.66):
            x = -3.15 + 0.03 + dx * math.cos(tilt) + dz * math.sin(tilt)
            z = -dx * math.sin(tilt) + dz * math.cos(tilt)
            rbox(f'bb_Bbar{dx}{dz}', (0.1, 0.07, 0.3), (x, -0.22, z), white, root, bevel=0.0, rot=(0, tilt, 0))
    # 右：BITCOIN / ARCADE（立体のネオン文字）
    text_mesh('bb_t1', 'BITCOIN', 1.0, 0.07, (1.05, -0.16, 0.85), neon, root)
    text_mesh('bb_t2', 'ARCADE', 1.0, 0.07, (1.05, -0.16, -0.18), neon, root)
    rbox('bb_line', (4.6, 0.05, 0.05), (1.05, -0.12, -0.78), neon2, root, bevel=0.0)
    # うしろの骨組み（X 字のすじかい）
    for x in (-3.0, 0.0, 3.0):
        tube(f'bb_post{x}', [(x, 0.35, -H / 2), (x, 0.35, H / 2)], [0.07, 0.07], truss, root, seg=6, sub=0)
        for sgn in (-1, 1):
            tube(f'bb_x{x}{sgn}', [(x - 1.4, 0.35, -sgn * H / 2 * 0.9), (x + 1.4, 0.35, sgn * H / 2 * 0.9)], [0.04, 0.04], truss, root, seg=5, sub=0)
    for z in (-H / 2 + 0.2, H / 2 - 0.2):
        tube(f'bb_rail{z}', [(-W / 2, 0.35, z), (W / 2, 0.35, z)], [0.06, 0.06], truss, root, seg=6, sub=0)
    # 下の足場と手すり
    rbox('bb_walk', (W + 0.4, 0.9, 0.08), (0, -0.45, -H / 2 - 0.3), truss, root, bevel=0.0)
    for k in range(13):
        x = -W / 2 - 0.1 + k * (W + 0.2) / 12
        tube(f'bb_rp{k}', [(x, -0.88, -H / 2 - 0.26), (x, -0.88, -H / 2 + 0.3)], [0.025, 0.025], truss, root, seg=5, sub=0)
    tube('bb_handrail', [(-W / 2 - 0.1, -0.88, -H / 2 + 0.3), (W / 2 + 0.1, -0.88, -H / 2 + 0.3)], [0.035, 0.035], truss, root, seg=6, sub=0)
    # 看板を照らす照明（上から4つ）
    for k in range(4):
        x = -3.3 + k * 2.2
        tube(f'bb_arm{k}', [(x, 0.0, H / 2 + 0.15), (x, -0.5, H / 2 + 0.45), (x, -1.0, H / 2 + 0.45)], [0.035, 0.035, 0.035], truss, root, seg=5, sub=0)
        cyl(f'bb_lamphead{k}', 0.16, 0.3, (x, -1.05, H / 2 + 0.38), frame, root, seg=12, rot=(-0.9, 0, 0))
        cyl(f'bb_lamp{k}', 0.13, 0.02, (x, -1.13, H / 2 + 0.25), lampm, root, seg=12, rot=(-0.9, 0, 0))
    return root


def build_all():
    rig.reset(samples=48)
    sc = bpy.context.scene
    roots = []
    ufo = build_ufo()
    mon = build_monster()
    boss = build_boss()
    coins = build_coins()
    gun = build_gun()
    props = build_props()
    bb = build_billboard()
    roots = [ufo, mon, boss, gun, bb] + coins + props
    for r in roots:
        apply_all(r)
        if r not in props:
            consolidate(r)
    # 焼き込み：モデルどうしが干渉しないよう離して置く
    spacing = {id(ufo): (0.25, 0.3), id(mon): (0.3, 0.3), id(boss): (2.2, 0.3), id(gun): (0.08, 0.35), id(bb): (0.4, 0.35)}
    for i, r in enumerate(roots):
        r.location = (i * 40.0, 0, 0)
    bpy.context.view_layer.update()
    for r in roots:
        dist, floor = spacing.get(id(r), (0.35, 0.35))
        if r in coins:
            dist, floor = 0.25, 0.45
        bake_ao(r, dist, floor)
    # 小物は色を頂点カラーに焼き込んで1メッシュに
    for r in props:
        ms = [o for o in descendants(r) if o.type == 'MESH']
        for o in ms:
            flatten_colors(o)
        join(ms, r.name + '_m')
    for r in roots:
        r.location = (0, 0, 0)
    bpy.context.view_layer.update()
    # 小物のメッシュは原点＝足もとにそろえる（Three 側でそのまま InstancedMesh にする）
    for r in props:
        o = r.children[0]
        mw = o.matrix_world.copy()
        o.parent = None
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
        o.parent = r
        o.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    return roots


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
        export_vertex_color='ACTIVE',
        export_all_vertex_colors=False,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    print('[defense] wrote', OUT, os.path.getsize(OUT), 'bytes')


def preview(roots, d):
    """確認用：各モデルを rig のカメラで撮る（頂点カラー×色で表示）"""
    os.makedirs(d, exist_ok=True)
    for m in bpy.data.materials:
        if not m.use_nodes:
            continue
        nt = m.node_tree
        b = nt.nodes.get('Principled BSDF')
        if b is None or b.inputs['Base Color'].is_linked:
            continue
        ca = nt.nodes.new('ShaderNodeVertexColor')
        ca.layer_name = 'Col'
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1.0
        mix.inputs[6].default_value = b.inputs['Base Color'].default_value
        nt.links.new(ca.outputs['Color'], mix.inputs[7])
        nt.links.new(mix.outputs[2], b.inputs['Base Color'])
    bpy.context.scene.cycles.samples = 32
    for r in roots:
        if r.name.startswith('coin_') and r.name != 'coin_yen':
            continue
        for o in bpy.data.objects:
            if o.type in ('MESH', 'EMPTY'):
                o.hide_render = True
        ds = descendants(r)
        for o in ds:
            o.hide_render = False
        ms = [o for o in ds if o.type == 'MESH']
        cam = rig.frame(ms, view='three_quarter' if r.name != 'gun' else 'side', margin=1.1)
        rig.render(os.path.join(d, r.name + '.png'), size=384)
        bpy.data.objects.remove(cam)


if __name__ == '__main__':
    roots = build_all()
    export(roots)
    tris = 0
    for o in bpy.data.objects:
        if o.type == 'MESH':
            tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
    print('[defense] triangles total', tris)
    for r in roots:
        t = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in descendants(r) if o.type == 'MESH')
        print('[defense]', r.name, 'tris', t, 'meshes', sum(1 for o in descendants(r) if o.type == 'MESH'))
    if PREVIEW:
        preview(roots, PREVIEW)
