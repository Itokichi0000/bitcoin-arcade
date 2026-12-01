"""共通キャラ「bitty くん」を Blender で手続き的に作り、全ポーズを描き出す。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python tools/blender/bitty.py -- [--poses front-idle,side-run-0] [--size 512] [--samples 40] [--glb] [--png-dir DIR]

- 引数なし：全ポーズ（512px）＋ bitty.glb ＋ manifest.json を packages/ui/assets/bitty3d/ に出力
- 中間の透過PNG は --png-dir（既定は $TMPDIR/bitty3d-png）に置き、cwebp -q 85 で WebP にする
- 照明・色・カメラの向きは rig.py（全ゲーム共通の撮影セット）
- 毛並み：レンダーは Blender のヘアカーブ（本物の毛）。GLB は毛を書き出せないので、
  とげ状の房（体の輪郭のギザギザ）＋毛の流れのノーマルマップ・色ムラのテクスチャで表現
"""
import math
import os
import random
import subprocess
import sys
import json

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Quaternion, Euler, Matrix, kdtree
from bpy_extras.object_utils import world_to_camera_view

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rig  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OUT = os.path.join(ROOT, 'packages', 'ui', 'assets', 'bitty3d')
FONT = '/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf'
CWEBP = '/opt/homebrew/bin/cwebp'

# ---- 体の寸法（body ローカル。原点＝体の中心） ----
BX, BY, BZ = 1.0, 1.0, 0.95
BODY_Z = 1.17          # 地面からの体の中心の高さ（標準）
FOOT_FRAC = 0.08       # 足もと（地面）が画像の下から 8%
ORTHO = 3.7            # カメラの写す幅（全ポーズ共通＝大きさがそろう）
CAM_DIR = Vector((0, -1, 0.12)).normalized()   # rig.frame の front と同じ向き
LOOK_Z = 1.3

# ---- 色 ----
C_FUR = '#F7931A'
C_FUR_DARK = '#C85A06'
C_FUR_LIGHT = '#FFB347'
C_CREAM = '#FFF4E2'
C_BLACK = '#17110D'
C_NOSE = '#E8263A'
C_SHOE = '#7B4524'
C_SOLE = '#3A2414'
C_GLOVE = '#FAFAF7'
C_MOUTH = '#4A140E'
C_TONGUE = '#F06A78'
C_TEAR = '#8FD3FF'

# ============================================================ 小道具

def link(ob, parent=None):
    bpy.context.scene.collection.objects.link(ob)
    if parent is not None:
        ob.parent = parent
    return ob


def mat(name, hexc, rough=0.5, **kw):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = rig.material(name, rig.hexcolor(hexc), rough=rough)
    b = m.node_tree.nodes['Principled BSDF']
    for k, v in kw.items():
        b.inputs[k].default_value = v
    return m


def surf(u, v, out=0.0):
    """顔の角度（u=横 ラジアン、+はキャラの左＝+X、v=縦 ラジアン、+は上）→ 体の表面の点と法線"""
    n = Vector((math.sin(u) * math.cos(v), -math.cos(u) * math.cos(v), math.sin(v)))
    p = Vector((n.x * BX, n.y * BY, n.z * BZ))
    nn = Vector((p.x / BX ** 2, p.y / BY ** 2, p.z / BZ ** 2)).normalized()
    return p + nn * out, nn


def uv_of(d):
    """単位方向 → (u, v)"""
    return math.atan2(d.x, -d.y), math.asin(max(-1, min(1, d.z)))


def mesh_obj(name, bm, material=None, smooth=True, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    if material:
        me.materials.append(material)
    return link(ob, parent)


def ellipsoid_bm(r, center=(0, 0, 0), seg=32, rings=16):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * r[0] + center[0], v.co.y * r[1] + center[1], v.co.z * r[2] + center[2]))
    return bm


def to_mesh(ob, name=None, material=None):
    """カーブ・文字・メタボールを普通のメッシュに（GLB に出せるように）"""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    nm = name or ob.name
    mw0 = ob.matrix_world.copy()
    parent = ob.parent
    bpy.data.objects.remove(ob)
    new = bpy.data.objects.new(nm, me)
    new.matrix_world = mw0
    link(new)
    if parent:
        mw = new.matrix_world.copy()
        new.parent = parent
        new.matrix_world = mw
    if material:
        me.materials.clear()
        me.materials.append(material)
    me.shade_smooth()
    return new


_mb_count = [0]


def metaball(name, elems, res=0.022):
    """elems: (type, co, surface_radius, extra, rot_quat)。表面の半径で指定（threshold 0.6 の換算）"""
    _mb_count[0] += 1
    mb = bpy.data.metaballs.new(f'mb{_mb_count[0]}')
    mb.resolution = res
    mb.render_resolution = res
    mb.threshold = 0.6
    k = 1 / 0.575
    for typ, co, r, extra, rot in elems:
        e = mb.elements.new(type=typ)
        e.co = co
        e.radius = r * k
        if typ == 'CAPSULE':
            e.size_x = extra
        elif typ == 'ELLIPSOID':
            e.size_x, e.size_y, e.size_z = extra
        if rot is not None:
            e.rotation = rot
    ob = bpy.data.objects.new(f'mbobj{_mb_count[0]}', mb)
    link(ob)
    bpy.context.view_layer.update()
    return to_mesh(ob, name)


def curve_tube(name, pts, radius, material, radii=None, parent=None, res=12):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = 4
    cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(pts) - 1)
    for i, p in enumerate(pts):
        bp = sp.bezier_points[i]
        bp.co = p
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
        if radii:
            bp.radius = radii[i]
    cu.resolution_u = res
    ob = bpy.data.objects.new(name, cu)
    link(ob)
    bpy.context.view_layer.update()
    ob = to_mesh(ob, name, material)
    if parent:
        ob.parent = parent
    return ob


def rounded_caps(ob, pts_first, pts_last, r, material):
    """カーブの両端を丸く（球で）"""
    pass


def capsule_stroke(name, a, b, r, material, parent=None):
    """2点を結ぶ丸い棒（× の目など）"""
    bm = bmesh.new()
    d = (b - a)
    L = d.length
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
    for v in bm.verts:
        z = v.co.z
        v.co = Vector((v.co.x * r, v.co.y * r, z * r + (L / 2 if z > 0 else -L / 2)))
    q = d.normalized().to_track_quat('Z', 'Y')
    m = Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return mesh_obj(name, bm, material, parent=parent)


def disc_grid(n=16):
    """正方形グリッドを円板に写した bmesh（中まで頂点がある＝球面に貼ってもへこまない）"""
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=n, y_segments=n, size=1.0)
    for v in bm.verts:
        x, y = v.co.x, v.co.y
        v.co = Vector((x * math.sqrt(max(0, 1 - y * y / 2)), y * math.sqrt(max(0, 1 - x * x / 2)), 0))
    return bm


def wrap_bm(bm, u0, v0, out):
    """平面（x=横、y=縦、z=厚み 外向き+）の形を体の表面に巻きつける"""
    for v in bm.verts:
        x, y, z = v.co
        p, nn = surf(u0 + x / max(0.3, math.cos(v0 + y)), v0 + y, out + z)
        v.co = p


# ============================================================ 毛並み（レンダー用・本物のヘアカーブ）

def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def face_w(u, v):
    return math.exp(-((u / 0.66) ** 2 + ((v - 0.3) / 0.5) ** 2))


BELLY = dict(u0=0.0, v0=-0.42, a=0.66, b=0.48)


def belly_in(u, v, grow=0.0):
    return (u / (BELLY['a'] + grow)) ** 2 + ((v - BELLY['v0']) / (BELLY['b'] + grow)) ** 2


def fur_params(d, rng):
    u, v = uv_of(d)
    fw = face_w(u, v)
    top = smoothstep(0.45, 0.97, d.z)
    bi = belly_in(u, v)
    belly = 1.0 if bi < 1 else 0.0
    L = 0.115 * (0.75 + 0.5 * rng.random()) * (1 - 0.78 * fw)
    # まゆのまわりは毛を短く（極太まゆが毛に埋もれない）
    bw = math.exp(-(((abs(u) - EYE_U) / 0.32) ** 2 + ((v - 0.68) / 0.2) ** 2))
    L *= (1 - 0.75 * bw)
    L += 0.30 * top * (0.4 + 0.8 * rng.random())
    if belly:
        L = 0.016 * (0.7 + 0.6 * rng.random())
    # 下側（足もと）は少し長く垂れる
    L += 0.05 * smoothstep(-0.2, -0.9, d.z)
    return L, fw, top, belly


def make_fur(parent, n=24000, seed=7, K=5):
    rng = random.Random(seed)
    golden = math.pi * (3 - math.sqrt(5))

    def fib(i, N, jit):
        z = 1 - 2 * (i + 0.5) / N
        r = math.sqrt(max(0, 1 - z * z))
        ph = i * golden + jit
        return Vector((r * math.cos(ph), r * math.sin(ph), z))

    def ell(d):
        p = Vector((d.x * BX, d.y * BY, d.z * BZ))
        nn = Vector((p.x / BX ** 2, p.y / BY ** 2, p.z / BZ ** 2)).normalized()
        return p, nn

    def strand(d, L, fw, top, r2):
        p, nn = ell(d)
        down = Vector((0, 0, -1))
        flow = (down - nn * nn.dot(down))
        if flow.length < 1e-4:
            flow = Vector((0, -1, 0))
        flow.normalize()
        # 顔のまわりは顔の中心から外へ流す
        u, v = uv_of(d)
        fc, _ = ell(Vector((0, -math.cos(0.25), math.sin(0.25))))
        away = (p - fc)
        away = (away - nn * nn.dot(away))
        if away.length > 1e-4:
            away.normalize()
            flow = (flow * (1 - fw) + away * fw * 1.2).normalized()
        rnd = Vector((r2.uniform(-1, 1), r2.uniform(-1, 1), r2.uniform(-1, 1))) * 0.3
        up_amt = 0.7 + 0.4 * top - 0.45 * fw
        dirv = (nn * up_amt + flow * (0.85 * (1 - top) + 0.15) + rnd).normalized()
        pts = []
        root = p - nn * 0.012
        for k in range(K):
            t = k / (K - 1)
            q = root + dirv * L * t + flow * L * 0.45 * t * t * (1 - top)
            pts.append(q)
        return pts

    # 房（クランプ）の芯
    M = 520
    centers = []
    kd = kdtree.KDTree(M)
    crng = random.Random(seed + 1)
    for i in range(M):
        d = fib(i, M, crng.uniform(-0.3, 0.3))
        d = (d + Vector((crng.uniform(-1, 1), crng.uniform(-1, 1), crng.uniform(-1, 1))) * 0.03).normalized()
        L, fw, top, belly = fur_params(d, crng)
        centers.append((d, strand(d, L * 1.1, fw, top, crng)))
        kd.insert(d, i)
    kd.balance()

    pos = []
    shade = []
    bel = []
    rad = []
    for i in range(n):
        d = fib(i, n, rng.uniform(-0.002, 0.002) * n)
        L, fw, top, belly = fur_params(d, rng)
        if belly and rng.random() < 0.55:
            continue
        pts = strand(d, L, fw, top, rng)
        _, ci, _ = kd.find(d)
        cd, g = centers[ci]
        cs = (0.45 + 0.4 * top - 0.3 * fw) * (0.25 if belly else 1.0)
        if belly_in(*uv_of(cd)) < 1 and not belly:
            cs *= 0.3
        off = pts[0] - g[0]
        for k in range(K):
            t = k / (K - 1)
            tgt = g[k] + off * (1 - t)
            w = cs * t ** 1.2
            pts[k] = pts[k] * (1 - w) + tgt * w
        for k in range(K):
            pos.extend(pts[k])
            t = k / (K - 1)
            rad.append(0.0068 * (1 - t) + 0.0012)
        shade.append(rng.random())
        bel.append(belly)

    cd = bpy.data.hair_curves.new('fur')
    cd.add_curves([K] * len(shade))
    cd.position_data.foreach_set('vector', pos)
    ra = cd.attributes.get('radius') or cd.attributes.new('radius', 'FLOAT', 'POINT')
    ra.data.foreach_set('value', rad)
    sa = cd.attributes.new('shade', 'FLOAT', 'CURVE')
    sa.data.foreach_set('value', shade)
    ba = cd.attributes.new('belly', 'FLOAT', 'CURVE')
    ba.data.foreach_set('value', bel)
    ob = bpy.data.objects.new('fur', cd)
    link(ob, parent)
    cd.materials.append(fur_material())
    return ob


def fur_material():
    m = bpy.data.materials.new('fur')
    m.use_nodes = True
    nt = m.node_tree
    N = nt.nodes
    b = N['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.55
    b.inputs['Specular IOR Level'].default_value = 0.35
    sh = N.new('ShaderNodeAttribute')
    sh.attribute_name = 'shade'
    be = N.new('ShaderNodeAttribute')
    be.attribute_name = 'belly'
    hi = N.new('ShaderNodeHairInfo')
    ramp = N.new('ShaderNodeValToRGB')
    el = ramp.color_ramp.elements
    el[0].position = 0.0
    el[0].color = rig.hexcolor('#FA8410')
    el[1].position = 1.0
    el[1].color = rig.hexcolor('#FFB445')
    mid = el.new(0.55)
    mid.color = rig.hexcolor(C_FUR)
    nt.links.new(sh.outputs['Fac'], ramp.inputs['Fac'])
    # 根元を暗く・先を明るく
    rr = N.new('ShaderNodeValToRGB')
    e2 = rr.color_ramp.elements
    e2[0].position = 0.0
    e2[0].color = (0.74, 0.7, 0.66, 1)
    e2[1].position = 0.45
    e2[1].color = (1, 1, 1, 1)
    e3 = e2.new(1.0)
    e3.color = (1.25, 1.2, 1.1, 1)
    nt.links.new(hi.outputs['Intercept'], rr.inputs['Fac'])
    mul = N.new('ShaderNodeMix')
    mul.data_type = 'RGBA'
    mul.blend_type = 'MULTIPLY'
    mul.inputs['Factor'].default_value = 1.0
    nt.links.new(ramp.outputs['Color'], mul.inputs[6])
    nt.links.new(rr.outputs['Color'], mul.inputs[7])
    # おなかはクリーム色
    cream = N.new('ShaderNodeMix')
    cream.data_type = 'RGBA'
    nt.links.new(be.outputs['Fac'], cream.inputs['Factor'])
    nt.links.new(mul.outputs[2], cream.inputs[6])
    cream.inputs[7].default_value = rig.hexcolor(C_CREAM)
    nt.links.new(cream.outputs[2], b.inputs['Base Color'])
    return m


# ============================================================ パーツ

def build_body_render(root, P):
    body = bpy.data.objects.new('body', bpy.data.meshes.new('body'))
    bm = ellipsoid_bm((BX * 0.985, BY * 0.985, BZ * 0.985), seg=64, rings=32)
    bm.to_mesh(body.data)
    bm.free()
    body.data.shade_smooth()
    body.data.materials.append(mat('under', '#E8770C', rough=0.9))
    link(body, root)
    place_body(body, P)
    return body


def place_body(body, P):
    body.location = (0, 0, P['body_z'])
    body.rotation_euler = Euler((math.radians(P['lean']), math.radians(P['tilt']), 0))
    body.scale = P['body_scale']


def build_belly(body, with_fur):
    m_w = mat('belly', C_CREAM, rough=0.75)
    m_b = mat('btc', C_FUR, rough=0.4, **{'Coat Weight': 0.3})
    bm = disc_grid(18)
    for v in bm.verts:
        v.co.x *= BELLY['a'] * 1.03
        v.co.y *= BELLY['b'] * 1.03
    wrap_bm(bm, 0, BELLY['v0'], -0.004 if with_fur else 0.04)
    patch = mesh_obj('belly_patch', bm, m_w, parent=body)
    # ₿：丸ゴシックの B ＋ 上下の2本の棒、14° 傾ける
    cu = bpy.data.curves.new('B', 'FONT')
    cu.body = 'B'
    if os.path.exists(FONT):
        cu.font = bpy.data.fonts.load(FONT)
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.size = 0.68
    cu.extrude = 0.018
    cu.bevel_depth = 0.006
    cu.resolution_u = 6
    tob = bpy.data.objects.new('Btxt', cu)
    link(tob)
    bpy.context.view_layer.update()
    tob = to_mesh(tob, 'Bmesh')
    me = tob.data
    xs = [v.co.x for v in me.vertices]
    ys = [v.co.y for v in me.vertices]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    bm = bmesh.new()
    bm.from_mesh(me)
    w, h = x1 - x0, y1 - y0
    for bx in (x0 + 0.27 * w, x0 + 0.56 * w):
        for (ya, yb) in ((y1 - 0.05 * h, y1 + 0.13 * h), (y0 - 0.13 * h, y0 + 0.05 * h)):
            ret = bmesh.ops.create_cube(bm, size=1.0)
            for v in ret['verts']:
                v.co = Vector((bx + v.co.x * 0.075 * w, (ya + yb) / 2 + v.co.y * (yb - ya), v.co.z * 0.036))
    a = math.radians(-14)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    # 中まで頂点を増やして球面に沿わせる
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for _ in range(2):
        bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 0.04], cuts=1, use_grid_fill=True)
    for v in bm.verts:
        x, y = v.co.x - cx, v.co.y - cy
        v.co = Vector((x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), v.co.z))
    wrap_bm(bm, 0, BELLY['v0'] + 0.02, 0.03 if with_fur else 0.05)
    bpy.data.objects.remove(tob)
    em = mesh_obj('btc', bm, m_b, smooth=False, parent=body)
    return join([patch, em], 'belly')


def join(obs, name):
    """obs を1つのメッシュに（マテリアルは残す）。親は最初のもの"""
    obs = [o for o in obs if o is not None]
    base = obs[0]
    bm = bmesh.new()
    mats = []
    inv = base.matrix_basis.inverted()
    for o in obs:
        tmp = bmesh.new()
        tmp.from_mesh(o.data)
        m = inv @ o.matrix_basis
        bmesh.ops.transform(tmp, matrix=m, verts=tmp.verts)
        offs = []
        for mt in o.data.materials:
            if mt not in mats:
                mats.append(mt)
            offs.append(mats.index(mt))
        for f in tmp.faces:
            if offs:
                f.material_index = offs[f.material_index]
        me = bpy.data.meshes.new('tmp')
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for mt in mats:
        me.materials.append(mt)
    ob = bpy.data.objects.new(name, me)
    link(ob, base.parent)
    ob.matrix_basis = base.matrix_basis.copy()
    # 面ごとのスムーズは引き継がれる
    for o in obs:
        bpy.data.objects.remove(o)
    return ob


EYE_U, EYE_V = 0.30, 0.30
EYE_R = (0.19, 0.12, 0.205)


def eye_frame(side):
    p, nn = surf(side * EYE_U, EYE_V, -0.025)
    q = nn.to_track_quat('-Y', 'Z')
    return Matrix.Translation(p) @ q.to_matrix().to_4x4()


def build_eye(body, side, P):
    """side: +1 = キャラの左（画面の右）、-1 = 右"""
    name = 'eye_l' if side > 0 else 'eye_r'
    mode = P['eyes']
    M = eye_frame(side)
    m_ink = mat('ink', C_BLACK, rough=0.35)
    parts = []
    if mode in ('half', 'wide'):
        m_w = mat('sclera', '#FBFBF8', rough=0.25, **{'Coat Weight': 0.4})
        m_p = mat('pupil', '#0C0A0A', rough=0.15, **{'Coat Weight': 0.6})
        m_hl = bpy.data.materials.get('hl') or rig.material('hl', (1, 1, 1, 1), rough=0.2, emission=(1, 1, 1, 1), strength=2.5)
        bm = ellipsoid_bm(EYE_R)
        parts.append(mesh_obj('sclera', bm, m_w))
        lx, lz = P['look']
        ps = 0.07 if mode == 'half' else 0.055
        px, pz = lx * 0.085, lz * 0.075 + (-0.035 if mode == 'half' else 0)
        e = max(0.0, 1 - (px / EYE_R[0]) ** 2 - (pz / EYE_R[2]) ** 2)
        py = -EYE_R[1] * math.sqrt(e)
        nrm = Vector((px / EYE_R[0] ** 2, py / EYE_R[1] ** 2, pz / EYE_R[2] ** 2)).normalized()
        q = nrm.to_track_quat('-Y', 'Z')
        bm = ellipsoid_bm((ps, 0.03, ps * 1.12))
        bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector((px, py, pz)) + nrm * -0.012) @ q.to_matrix().to_4x4(), verts=bm.verts)
        parts.append(mesh_obj('pupil', bm, m_p))
        hlc = Vector((px - 0.026, py, pz + 0.03)) + nrm * 0.012
        bm = ellipsoid_bm((0.019, 0.01, 0.019), center=hlc, seg=12, rings=8)
        parts.append(mesh_obj('hl', bm, m_hl))
        # まぶた（毛の色）＋ふちの黒い線
        cut = P['lid'] if mode == 'half' else 0.17
        tilt = math.radians(P['lid_tilt'] * side)
        pn = Vector((math.sin(tilt) * -1, 0, math.cos(tilt)))
        if mode == 'half':
            m_lid = mat('lid', '#F08A16', rough=0.7)
            bm = ellipsoid_bm((EYE_R[0] * 1.07, EYE_R[1] * 1.12, EYE_R[2] * 1.07))
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=pn * cut, plane_no=pn, clear_inner=True)
            parts.append(mesh_obj('lid', bm, m_lid))
        bm = ellipsoid_bm((EYE_R[0] * 1.09, EYE_R[1] * 1.16, EYE_R[2] * 1.09))
        g = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=g, plane_co=pn * (cut - 0.022), plane_no=pn, clear_inner=True)
        g = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=g, plane_co=pn * (cut + (0.035 if mode == 'half' else 0.06)), plane_no=pn, clear_outer=True)
        parts.append(mesh_obj('lash', bm, m_ink))
    elif mode == 'happy':
        # ∩ の形の閉じた目
        pts = []
        for i in range(7):
            a = math.pi * i / 6
            pts.append(Vector((-math.cos(a) * 0.15, -0.13 + 0.03 * math.sin(a), math.sin(a) * 0.1 - 0.03)))
        o = curve_tube('arc', pts, 0.03, m_ink)
        parts.append(o)
    elif mode == 'x':
        s = 0.12
        parts.append(capsule_stroke('x1', Vector((-s, -0.12, -s)), Vector((s, -0.12, s)), 0.03, m_ink))
        parts.append(capsule_stroke('x2', Vector((-s, -0.12, s)), Vector((s, -0.12, -s)), 0.03, m_ink))
    ob = join(parts, name)
    # 目のローカル → body ローカル
    ob.data.transform(M)
    ob.parent = body
    ob.matrix_parent_inverse = Matrix.Identity(4)
    ob.matrix_basis = Matrix.Identity(4)
    return ob


def build_brow(body, side, P):
    """元の絵の「太くて黒い、まっすぐ気味の極太まゆ」：角の丸い角材を顔の表面に沿わせる。
    長さ＝目の幅くらい、太さ＝目の高さの半分くらい、外側が少しつり上がる"""
    name = 'brow_l' if side > 0 else 'brow_r'
    raise_ = P['brow_raise'][0 if side > 0 else 1]
    ang = math.radians(P['brow_angle'][0 if side > 0 else 1])
    vc = 0.63 + raise_
    n, m = 16, 20
    bm = bmesh.new()
    rings = []
    for i in range(n):
        t = i / (n - 1)          # 0=内側（鼻側）、1=外側
        du = (t - 0.5) * 0.48
        u = side * (EYE_U + 0.005 + du)
        v = vc + du * math.tan(ang) + 0.012 * math.sin(math.pi * t)
        p, nn = surf(u, v, 0.1)
        p2, _ = surf(u + side * 0.002, v + 0.002 * math.tan(ang), 0.1)
        T = (p2 - p).normalized()
        B = nn.cross(T).normalized()
        if B.z < 0:
            B = -B
        e = max(0.3, (1 - abs(2 * t - 1) ** 5) ** 0.5)   # 両端を丸く
        h = 0.095 * e * (1.0 + 0.06 * math.sin(math.pi * t))
        d = 0.06 * max(e, 0.6)
        ring = []
        for k in range(m):
            a = 2 * math.pi * k / m
            c, s_ = math.cos(a), math.sin(a)
            cx = math.copysign(abs(c) ** 0.45, c)
            sy = math.copysign(abs(s_) ** 0.45, s_)
            ring.append(bm.verts.new(p + B * (sy * h) + nn * (cx * d)))
        rings.append(ring)
    for i in range(n - 1):
        for k in range(m):
            a, b = rings[i][k], rings[i][(k + 1) % m]
            c, d_ = rings[i + 1][(k + 1) % m], rings[i + 1][k]
            bm.faces.new((a, b, c, d_))
    for ring, rev in ((rings[0], True), (rings[-1], False)):
        ctr = bm.verts.new(sum((v.co for v in ring), Vector()) / m)
        for k in range(m):
            vs = (ring[k], ring[(k + 1) % m], ctr)
            bm.faces.new(vs[::-1] if rev else vs)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return mesh_obj(name, bm, mat('ink', C_BLACK, rough=0.35), parent=body)


def build_nose(body):
    p, nn = surf(0, 0.12, 0.035)
    bm = ellipsoid_bm((0.072, 0.06, 0.06), seg=24, rings=12)
    q = nn.to_track_quat('-Y', 'Z')
    bmesh.ops.transform(bm, matrix=Matrix.Translation(p) @ q.to_matrix().to_4x4(), verts=bm.verts)
    ob = mesh_obj('nose', bm, mat('nose', C_NOSE, rough=0.22, **{'Coat Weight': 0.8}), parent=body)
    return ob


def build_mouth(body, mode):
    m_ink = mat('mouthline', '#3A1A10', rough=0.5)
    if mode == 'smirk':
        pts = [surf(u, v, 0.05)[0] for u, v in ((-0.12, -0.0), (-0.03, -0.035), (0.07, -0.025), (0.14, 0.025))]
        return curve_tube('mouth', pts, 0.022, m_ink)
    if mode == 'wavy':
        pts = [surf(-0.12 + 0.04 * i, -0.04 + (0.018 if i % 2 else -0.012), 0.03)[0] for i in range(7)]
        return curve_tube('mouth', pts, 0.015, m_ink)
    if mode in ('open', 'o'):
        m_in = mat('mouth_in', C_MOUTH, rough=0.6)
        m_t = mat('tongue', C_TONGUE, rough=0.5)
        bm = disc_grid(10)
        for v in bm.verts:
            x, y = v.co.x, v.co.y
            if mode == 'open':
                # D の形（上がまっすぐ、下が丸い）
                y2 = y * 0.5 - 0.5 if y < 0 else y * 0.12 - 0.5 + 0.0
                v.co = Vector((x * 0.15 * (1 if y < 0 else 1.0), (y2 + 0.5) * 0.16 - 0.04, 0))
            else:
                v.co = Vector((x * 0.065, y * 0.08, 0))
        wrap_bm(bm, 0, -0.04 if mode == 'open' else -0.06, 0.02)
        inner = mesh_obj('mouth_in', bm, m_in)
        bm = disc_grid(6)
        for v in bm.verts:
            v.co = Vector((v.co.x * (0.08 if mode == 'open' else 0.035), v.co.y * 0.04 - (0.085 if mode == 'open' else 0.045), 0.006))
        wrap_bm(bm, 0, -0.04 if mode == 'open' else -0.06, 0.02)
        tg = mesh_obj('tongue', bm, m_t)
        return join([inner, tg], 'mouth')
    return None


def build_tears(body):
    m = mat('tear', C_TEAR, rough=0.05, **{'Coat Weight': 1.0, 'Emission Color': rig.hexcolor('#BFE8FF'), 'Emission Strength': 0.25})
    obs = []
    for side in (1, -1):
        for k, (du, dv, s) in enumerate(((0.17, -0.12, 1.0), (0.22, -0.30, 0.8))):
            p, nn = surf(side * (EYE_U + du), EYE_V + dv, 0.06)
            elems = [('BALL', p, 0.05 * s, None, None), ('BALL', p + Vector((0, 0, 0.07 * s)), 0.018 * s, None, None)]
            obs.append(metaball(f'tear{side}{k}', elems, res=0.012))
    return join(obs, 'tears')


def build_glove(name, side):
    """手首が原点、指は +Z、手のひらは -Y（こちら向き）。4本指（3本＋親指）のマンガ手袋"""
    s = side
    E = []
    E.append(('ELLIPSOID', (0, 0, 0.03), 0.1, (1.2, 1.2, 0.5), None))          # 折り返しの袖口
    E.append(('ELLIPSOID', (0, 0, 0.17), 0.1, (1.12, 0.72, 1.05), None))       # 手のひら
    for i, dx in enumerate((-0.062, 0.0, 0.062)):
        q = Quaternion((0, 1, 0), math.radians(dx * 120 * -1)) @ Quaternion((0, 0, 1), math.radians(90))
        # capsule は x 方向に伸びる → z 方向に向ける
        q = Quaternion((0, 1, 0), math.radians(-90 + dx * 140))
        E.append(('CAPSULE', (dx * 1.15, -0.005, 0.29 + (0.012 if i == 1 else 0)), 0.04, 0.065, q))
    qt = Quaternion((0, 1, 0), math.radians(-90 - s * -50))
    E.append(('CAPSULE', (-s * 0.11, -0.03, 0.17), 0.04, 0.05, qt))           # 親指
    ob = metaball(name, E, res=0.014)
    ob.data.materials.append(mat('glove', C_GLOVE, rough=0.55, **{'Sheen Weight': 0.4}))
    return ob


def build_shoe(name):
    """原点＝靴底の中心（地面）、つま先は -Y"""
    E = [
        ('ELLIPSOID', (0, -0.05, 0.12), 0.12, (1.25, 1.85, 0.95), None),
        ('BALL', (0, -0.2, 0.1), 0.1, None, None),
    ]
    up = metaball(name + '_up', E, res=0.02)
    up.data.materials.append(mat('shoe', C_SHOE, rough=0.45, **{'Coat Weight': 0.35}))
    bm = ellipsoid_bm((0.165, 0.3, 0.045), center=(0, -0.06, 0.047))
    sole = mesh_obj(name + '_sole', bm, mat('sole', C_SOLE, rough=0.8))
    return join([up, sole], name)


def place(ob, spec, side):
    """spec はキャラの左（+X）基準。右側（side=-1）は鏡に映して置く"""
    x, y, z = spec['loc']
    rx, ry, rz = spec['rot']
    if side < 0:
        x, ry, rz = -x, -ry, -rz
    ob.location = (x, y, z)
    ob.rotation_euler = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), 'XYZ')


# ============================================================ ポーズ

BASE = dict(
    rot=0, body_z=BODY_Z, body_scale=(1, 1, 1), lean=0, tilt=0,
    hand_l=dict(loc=(1.0, -0.05, 1.02), rot=(0, 112, 0)),
    hand_r=None,
    foot_l=dict(loc=(0.36, -0.06, 0), rot=(0, 0, -14)),
    foot_r=None,
    eyes='half', look=(0.35, 0.0), lid=0.03, lid_tilt=6,
    brow_raise=(0.02, 0.0), brow_angle=(14, 18),
    mouth='smirk', tears=False,
)


def pose(**kw):
    P = dict(BASE)
    P.update(kw)
    return P


def run_pose(i, n=8):
    ph = 2 * math.pi * i / n
    def foot(phase):
        fwd = 0.42 * math.cos(phase)
        lift = 0.3 * max(0.0, math.sin(phase))
        return dict(loc=(0.3, -fwd, lift), rot=(-22 * math.cos(phase + 0.6), 0, -6))
    def hand(phase):
        fwd = -0.5 * math.cos(phase)
        return dict(loc=(0.98, -fwd, 1.0 + 0.1 * abs(fwd)), rot=(-fwd * 90, 100, 0))
    return pose(rot=46, lean=10, body_z=BODY_Z + 0.06 + 0.07 * math.cos(2 * ph),
                foot_r=foot(ph), foot_l=foot(ph + math.pi), hand_r=hand(ph + math.pi), hand_l=hand(ph),
                look=(0.0, 0.0), lid=0.05, brow_angle=(14, 14), mouth='smirk')


POSES = {
    'front-idle': pose(),
    'front-happy': pose(eyes='happy', mouth='open', brow_raise=(0.1, 0.1), brow_angle=(-8, -8),
                        hand_l=dict(loc=(1.02, -0.2, 1.65), rot=(0, 25, 0)), body_scale=(0.98, 0.98, 1.03)),
    'front-hurt': pose(eyes='x', tears=True, mouth='wavy', brow_raise=(0.07, 0.07), brow_angle=(-18, -18), tilt=8,
                       hand_l=dict(loc=(1.12, -0.1, 1.35), rot=(0, 60, 0)), hand_r=dict(loc=(1.08, -0.1, 0.85), rot=(0, 130, 0))),
    'front-surprised': pose(eyes='wide', look=(0, 0), mouth='o', brow_raise=(0.13, 0.13), brow_angle=(-6, -6),
                            hand_l=dict(loc=(1.0, -0.3, 1.38), rot=(10, 28, 0)), body_scale=(0.96, 0.96, 1.05)),
    'front-armsup': pose(mouth='open', look=(0, 0.25), lid=0.1, brow_raise=(0.08, 0.08), brow_angle=(0, 0),
                         hand_l=dict(loc=(1.0, -0.05, 2.05), rot=(0, 25, 0)), body_scale=(0.97, 0.97, 1.04)),
    'front-crouch': pose(body_z=0.98, body_scale=(1.12, 1.1, 0.84), look=(0, -0.2), lid=0.02, brow_angle=(18, 18),
                         hand_l=dict(loc=(1.1, -0.15, 0.62), rot=(0, 140, 0)), foot_l=dict(loc=(0.42, -0.06, 0), rot=(0, 0, -20))),
    'front-jump': pose(body_z=1.55, body_scale=(0.95, 0.95, 1.07), mouth='open', look=(0, 0.3), lid=0.12, brow_raise=(0.08, 0.08),
                       brow_angle=(0, 0), hand_l=dict(loc=(1.12, -0.05, 1.95), rot=(0, 40, 0)),
                       foot_l=dict(loc=(0.3, -0.02, 0.36), rot=(25, 0, -14))),
    'front-look-left': pose(look=(-1.0, 0)),
    'front-look-right': pose(look=(1.0, 0)),
    'front-look-up': pose(look=(0, 1.0), lid=0.14, brow_raise=(0.06, 0.06)),
    'front-look-down': pose(look=(0, -1.0), lid=-0.02),
    'side-jump': pose(rot=46, body_z=1.52, lean=-6, mouth='open', look=(0, 0.3), lid=0.1, brow_angle=(4, 4),
                      hand_l=dict(loc=(0.98, 0.15, 1.85), rot=(-30, 45, 0)),
                      foot_l=dict(loc=(0.3, 0.15, 0.38), rot=(30, 0, -6))),
    'side-fall': pose(rot=46, body_z=1.5, lean=4, eyes='wide', look=(0, -0.4), mouth='o', brow_raise=(0.13, 0.13), brow_angle=(-8, -8),
                      hand_l=dict(loc=(1.0, -0.25, 2.0), rot=(20, 25, 0)), hand_r=dict(loc=(1.0, 0.2, 1.9), rot=(-20, 35, 0)),
                      foot_l=dict(loc=(0.3, -0.12, 0.08), rot=(-15, 0, -6)), foot_r=dict(loc=(0.3, 0.08, 0.15), rot=(10, 0, -6))),
    'side-flap-up': pose(rot=46, body_z=1.35, lean=6, look=(0, 0.2), lid=0.06, brow_angle=(16, 16),
                         hand_l=dict(loc=(1.05, 0.15, 2.0), rot=(-25, 30, 0)), foot_l=dict(loc=(0.3, 0.05, 0.12), rot=(15, 0, -6))),
    'side-flap-down': pose(rot=46, body_z=1.4, lean=6, look=(0, 0.2), lid=0.06, brow_angle=(16, 16),
                           hand_l=dict(loc=(1.08, 0.05, 0.62), rot=(20, 160, 0)), foot_l=dict(loc=(0.3, 0.05, 0.16), rot=(15, 0, -6))),
    'three-quarter-idle': pose(rot=30, look=(0.5, 0)),
    'back': pose(rot=180),
}
for _i in range(8):
    POSES[f'side-run-{_i}'] = run_pose(_i)

ORDER = (['front-idle', 'front-happy', 'front-hurt', 'front-surprised', 'front-armsup', 'front-crouch', 'front-jump',
          'front-look-left', 'front-look-right', 'front-look-up', 'front-look-down']
         + [f'side-run-{i}' for i in range(8)]
         + ['side-jump', 'side-fall', 'side-flap-up', 'side-flap-down', 'three-quarter-idle', 'back'])

FACING = {k: ('right' if k.startswith('side') else 'front') for k in ORDER}
FACING['three-quarter-idle'] = 'three-quarter-right'
FACING['back'] = 'back'


# ============================================================ 組み立て

def build(P, for_glb=False, fur_n=24000):
    root = bpy.data.objects.new('bitty', None)
    link(root)
    root.rotation_euler = (0, 0, math.radians(P['rot']))
    if for_glb:
        body = build_body_glb(root, P)
    else:
        body = build_body_render(root, P)
        make_fur(body, n=fur_n)
    parts = [body]
    belly = build_belly(body, not for_glb)
    parts.append(belly)
    for side in (1, -1):
        parts.append(build_eye(body, side, P))
        parts.append(build_brow(body, side, P))
    parts.append(build_nose(body))
    mouth = build_mouth(body, P['mouth'])
    extra = [mouth]
    if P['tears']:
        extra.append(build_tears(body))
    for side, key in ((1, 'l'), (-1, 'r')):
        h = build_glove(f'hand_{key}', side)
        link_parent(h, root)
        spec = P[f'hand_{key}'] or P['hand_l']
        place(h, spec, side)
        h.scale = (1.3, 1.3, 1.3)
        f = build_shoe(f'foot_{key}')
        link_parent(f, root)
        spec = P[f'foot_{key}'] or P['foot_l']
        place(f, spec, side)
        parts += [h, f]
    if for_glb:
        # 口は body に含める（ノード名をブリーフどおりにそろえる）
        base_parent = body.parent
        mw = body.matrix_world.copy()
        mouth.parent = body
        newb = join_into(body, [m for m in extra if m])
        parts[0] = newb
        body = newb
    else:
        for m in extra:
            if m:
                m.parent = body
                m.matrix_parent_inverse = Matrix.Identity(4)
    return root, body, parts


def link_parent(ob, parent):
    ob.parent = parent


def join_into(body, others):
    """body のメッシュに others を足す（body の名前・親・変換は保つ）"""
    bpy.context.view_layer.update()
    bm = bmesh.new()
    bm.from_mesh(body.data)
    mats = list(body.data.materials)
    inv = body.matrix_world.inverted()
    for o in others:
        tmp = bmesh.new()
        tmp.from_mesh(o.data)
        bmesh.ops.transform(tmp, matrix=inv @ o.matrix_world, verts=tmp.verts)
        offs = []
        for mt in o.data.materials:
            if mt not in mats:
                mats.append(mt)
            offs.append(mats.index(mt))
        for f in tmp.faces:
            if offs:
                f.material_index = offs[f.material_index]
        me = bpy.data.meshes.new('t')
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        bpy.data.objects.remove(o)
    uv_ok = body.data.uv_layers.active is not None
    bm.to_mesh(body.data)
    bm.free()
    body.data.materials.clear()
    for mt in mats:
        body.data.materials.append(mt)
    return body


# ============================================================ GLB 用の体（とげ状の房＋毛のテクスチャ）

def fur_textures(W=512):
    rng = np.random.default_rng(11)
    H = W
    base = rng.random((H, W)).astype(np.float32)

    def blur(a, axis, r):
        c = np.cumsum(np.concatenate([a.take(range(-r, 0), axis=axis), a, a.take(range(0, r), axis=axis)], axis=axis), axis=axis)
        n = a.shape[axis]
        hi = c.take(range(2 * r, 2 * r + n), axis=axis)
        lo = c.take(range(0, n), axis=axis)
        return (hi - lo) / (2 * r)

    s = blur(blur(base, 0, 20), 1, 1)     # 縦（毛の流れ）にのびた筋
    s = (s - s.min()) / (s.max() - s.min() + 1e-6)
    s2 = blur(blur(rng.random((H, W)).astype(np.float32), 0, 6), 1, 1)
    s2 = (s2 - s2.min()) / (s2.max() - s2.min() + 1e-6)
    h = 0.65 * s + 0.35 * s2
    dark = np.array(rig.hexcolor('#E37208')[:3], np.float32)
    light = np.array(rig.hexcolor('#FFAA33')[:3], np.float32)
    mid = np.array(rig.ORANGE[:3], np.float32)
    t = h[..., None]
    col = np.where(t < 0.5, dark + (mid - dark) * (t / 0.5), mid + (light - mid) * ((t - 0.5) / 0.5))
    col = np.clip(col, 0, 1)
    # 8bit の sRGB 画像に入れるので、リニア → sRGB に戻す
    col = np.where(col <= 0.0031308, col * 12.92, 1.055 * np.power(col, 1 / 2.4) - 0.055)
    rgba = np.concatenate([col, np.ones((H, W, 1), np.float32)], axis=2)
    gy, gx = np.gradient(h)
    k = 9.0
    nx, ny, nz = -gx * k, -gy * k * 0.4, np.ones_like(h)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    nrm = np.stack([nx / ln, ny / ln, nz / ln], axis=2) * 0.5 + 0.5
    nrgba = np.concatenate([nrm, np.ones((H, W, 1), np.float32)], axis=2)

    def img(name, arr, noncolor):
        im = bpy.data.images.new(name, W, H, alpha=False, float_buffer=False)
        if noncolor:
            im.colorspace_settings.name = 'Non-Color'
        im.pixels.foreach_set(arr.astype(np.float32).ravel())
        im.file_format = 'JPEG'
        im.pack()
        return im
    return img('fur_color', rgba, False), img('fur_normal', nrgba, True)


def build_body_glb(root, P):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=6, radius=1.0)
    # 房（とげ）の芯
    rng = random.Random(5)
    M = 420
    kd = kdtree.KDTree(M)
    tufts = []
    golden = math.pi * (3 - math.sqrt(5))
    for i in range(M):
        z = 1 - 2 * (i + 0.5) / M
        r = math.sqrt(1 - z * z)
        ph = i * golden + rng.uniform(-0.25, 0.25)
        d = Vector((r * math.cos(ph), r * math.sin(ph), z)).normalized()
        kd.insert(d, i)
        tufts.append((d, rng.uniform(0.6, 1.0)))
    kd.balance()
    for v in bm.verts:
        d = v.co.normalized()
        u, vv = uv_of(d)
        fw = face_w(u, vv)
        top = smoothstep(0.45, 0.97, d.z)
        bel = belly_in(u, vv, 0.08)
        amt = (1 - 0.85 * fw) * (0.1 if bel < 1 else 1.0)
        best = 0.0
        shift = Vector((0, 0, 0))
        for (co, idx, dist) in kd.find_n(d, 3):
            td, hgt = tufts[idx]
            ang = d.angle(td)
            rr = 0.17
            if ang < rr:
                f = (1 - ang / rr) ** 2.2 * hgt
                if f > best:
                    best = f
        hgt = best * (0.2 + 0.3 * top) * amt
        down = Vector((0, 0, -1))
        flow = down - d * d.dot(down)
        if flow.length > 1e-4:
            flow.normalize()
        pos = d * (1.0 + 0.02 + hgt * 0.75) + flow * hgt * 0.6 * (1 - top)
        v.co = Vector((pos.x * BX, pos.y * BY, pos.z * BZ))
    # 球の UV（縦の筋＝毛の流れ）
    uvl = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        us = []
        for l in f.loops:
            d = l.vert.co.normalized()
            us.append(math.atan2(d.x, -d.y) / (2 * math.pi) + 0.5)
        mx = max(us)
        for l, u in zip(f.loops, us):
            if mx - u > 0.5:
                u += 1.0
            d = l.vert.co.normalized()
            l[uvl].uv = (u * 3.0, (1 - math.acos(max(-1, min(1, d.z))) / math.pi) * 1.5)
    col, nrm = fur_textures()
    m = bpy.data.materials.new('fur_glb')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = 0.8
    tc = nt.nodes.new('ShaderNodeTexImage')
    tc.image = col
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = nrm
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nm.inputs['Strength'].default_value = 1.0
    nt.links.new(tc.outputs['Color'], b.inputs['Base Color'])
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    body = mesh_obj('body', bm, m, parent=root)
    place_body(body, P)
    return body


# ============================================================ カメラ・レンダー

def camera():
    sc = bpy.context.scene
    cd = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    target = Vector((0, 0, LOOK_Z))
    cam.location = target + CAM_DIR * 30
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cd.type = 'ORTHO'
    cd.ortho_scale = ORTHO
    cd.clip_end = 100
    # 正射影：地面の原点が画像の下から FOOT_FRAC の高さに来るよう、カメラを上下にずらす
    up = cam.rotation_euler.to_quaternion() @ Vector((0, 1, 0))
    n0 = 0.5 + (Vector((0, 0, 0)) - cam.location).dot(up) / ORTHO
    cd.shift_y = n0 - FOOT_FRAC
    return cam


def setup(samples):
    sc = rig.reset(samples=samples)
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 4
    sc.cycles.transparent_max_bounces = 4
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = int(os.environ.get('BITTY_THREADS', '6'))
    try:
        sc.cycles_curves.shape = os.environ.get('BITTY_CURVES', 'THICK')
    except Exception:
        pass
    camera()
    return sc


def to_webp(png, webp):
    subprocess.run([CWEBP, '-quiet', '-q', '85', '-alpha_q', '90', png, '-o', webp], check=True)


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {'poses': None, 'size': '512', 'samples': '40', 'png-dir': None, 'fur': '55000', 'out': OUT}
    flags = set()
    i = 0
    while i < len(argv):
        a = argv[i]
        if a.startswith('--') and a[2:] in opts:
            opts[a[2:]] = argv[i + 1]
            i += 2
        else:
            flags.add(a.lstrip('-'))
            i += 1
    all_ = opts['poses'] is None and 'glb' not in flags
    names = ORDER if opts['poses'] in (None, 'all') else [p for p in opts['poses'].split(',') if p]
    if 'glb' in flags and opts['poses'] is None:
        names = []
    out = opts['out']
    os.makedirs(out, exist_ok=True)
    png_dir = opts['png-dir'] or os.path.join(os.environ.get('TMPDIR', '/tmp'), 'bitty3d-png')
    os.makedirs(png_dir, exist_ok=True)
    size = int(opts['size'])
    for name in names:
        setup(int(opts['samples']))
        build(POSES[name], fur_n=int(opts['fur']))
        png = os.path.join(png_dir, name + '.png')
        rig.render(png, size=size)
        if 'bbox' in flags:
            im = bpy.data.images.load(png)
            px = np.array(im.pixels[:], np.float32).reshape(im.size[1], im.size[0], 4)[..., 3]
            rows = np.where(px.max(axis=1) > 0.5)[0]
            cols = np.where(px.max(axis=0) > 0.5)[0]
            print(f'[bbox] {name} bottom={rows.min() / im.size[1]:.3f} top={rows.max() / im.size[1]:.3f} '
                  f'left={cols.min() / im.size[0]:.3f} right={cols.max() / im.size[0]:.3f}')
        to_webp(png, os.path.join(out, name + '.webp'))
    if 'glb' in flags or all_:
        rig.reset(engine='EEVEE')
        root, body, parts = build(POSES['front-idle'], for_glb=True)
        bpy.context.view_layer.update()
        rig.export_glb(os.path.join(out, 'bitty.glb'), [root] + list(root.children_recursive))
    if all_ or 'manifest' in flags:
        write_manifest(out, size)


def write_manifest(out, size):
    files = []
    for n in ORDER:
        files.append({'name': n, 'file': n + '.webp', 'facing': FACING[n]})
    man = {
        'character': 'bitty',
        'size': [size, size],
        'anchor': {'x': 0.5, 'y': 1 - FOOT_FRAC},
        'foot': {'x': size // 2, 'y': round(size * (1 - FOOT_FRAC))},
        'center': {'x': size // 2, 'y': round(size * (1 - FOOT_FRAC) - size * (BODY_Z / ORTHO))},
        'note': 'anchor/foot = 足もと（地面）の位置（左上原点）。center = 体の中心（標準ポーズ）。side-* は右向き。全ポーズ同じ縮尺。',
        'frames': files,
        'animations': {
            'run': [f'side-run-{i}' for i in range(8)],
            'flap': ['side-flap-up', 'side-flap-down'],
        },
        'glb': {'file': 'bitty.glb', 'nodes': ['body', 'brow_l', 'brow_r', 'eye_l', 'eye_r', 'nose', 'belly',
                                                'hand_l', 'hand_r', 'foot_l', 'foot_r'],
                'units': '1 = 体の半径。原点は足もと。+Y が上、キャラの正面は +Z'},
    }
    with open(os.path.join(out, 'manifest.json'), 'w') as f:
        json.dump(man, f, ensure_ascii=False, indent=2)
    print('[bitty] wrote manifest')


if __name__ == '__main__':  # import したときはパーツだけ使える（各ゲームの art/ から流用）
    main()
