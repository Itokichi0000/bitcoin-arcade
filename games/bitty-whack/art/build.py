"""インフレもぐらたたき の絵を Blender で作って透過PNGに描き出す（プリレンダー）。

実行（リポジトリのルートで）:
  nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
    --python games/bitty-whack/art/build.py -- <出力フォルダ> [部品...] [--size 0.5] [--samples 48]
  部品: mole gold boss hole hammer bg（省略すると全部）。1つの絵だけなら mole:hit のように書く
そのあと art/webp.sh <出力フォルダ> で WebP にして src/assets/ へ入れる。

単位：1 = ゲーム画面の 100px（テクスチャは2倍の解像度で描き出し、ゲームでは 0.5 倍で表示する）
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

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = ARGS[0] if ARGS else '/tmp/bitty-whack-art'
SIZE = 1.0  # 解像度の倍率（確認用に 0.5 など）
SAMPLES = 48
PARTS = []
i = 1
while i < len(ARGS):
    a = ARGS[i]
    if a == '--size':
        SIZE = float(ARGS[i + 1])
        i += 2
        continue
    if a == '--samples':
        SAMPLES = int(ARGS[i + 1])
        i += 2
        continue
    PARTS.append(a)
    i += 1
os.makedirs(OUT, exist_ok=True)
PX = 200  # 1単位あたりのピクセル（ゲームの 100px ×2）

C = rig.hexcolor


# ------------------------------------------------------------------ 共通の道具

def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def mesh_obj(name, bm, mat=None, smooth=True, subsurf=0):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = link(bpy.data.objects.new(name, me))
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if mat:
        me.materials.append(mat)
    if subsurf:
        m = o.modifiers.new('sub', 'SUBSURF')
        m.levels = subsurf
        m.render_levels = subsurf
    return o


def sphere(name, center, radii, mat, seg=48, rings=24, rot=None, subsurf=0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    M = Matrix.Diagonal((radii[0], radii[1], radii[2], 1.0))
    if rot is not None:
        M = rot.to_matrix().to_4x4() @ M
    M = Matrix.Translation(Vector(center)) @ M
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    return mesh_obj(name, bm, mat, subsurf=subsurf)


def tube(name, pts, radius, mat, radii=None, closed=False, order=3):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = 5
    cu.use_fill_caps = True
    cu.resolution_u = 16
    sp = cu.splines.new('NURBS')
    sp.points.add(len(pts) - 1)
    for k, p in enumerate(pts):
        sp.points[k].co = (p[0], p[1], p[2], 1.0)
        sp.points[k].radius = radii[k] if radii else 1.0
    sp.order_u = min(order, len(pts))
    sp.use_endpoint_u = not closed
    sp.use_cyclic_u = closed
    o = link(bpy.data.objects.new(name, cu))
    cu.materials.append(mat)
    return o


def rounded_box(name, center, size, bevel, mat, rot=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    M = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    if rot is not None:
        M = rot.to_matrix().to_4x4() @ M
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ M, verts=bm.verts)
    o = mesh_obj(name, bm, mat)
    b = o.modifiers.new('bev', 'BEVEL')
    b.width = bevel
    b.segments = 5
    b.limit_method = 'NONE'
    return o


def nodes_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    return m, nt, bsdf


def mat(name, color, rough=0.5, metal=0.0, coat=0.0, sheen=0.0, sss=0.0, emission=None, strength=1.0, spec=0.5):
    m = rig.material(name, color, rough, metal, emission, strength)
    b = m.node_tree.nodes.get('Principled BSDF')
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.08
    if sheen:
        b.inputs['Sheen Weight'].default_value = sheen
        b.inputs['Sheen Roughness'].default_value = 0.35
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Scale'].default_value = 0.05
    b.inputs['Specular IOR Level'].default_value = spec
    return m


def fixed_camera(center, width, height, elev_deg=7.0):
    """rig.frame でカメラを作り（共通の撮影セット）、絵ごとにずれないよう大きさと向きを固定する"""
    ref = sphere('ref', center, (width / 2, 0.05, height / 2), None, seg=8, rings=4)
    cam = rig.frame([ref], view='front', margin=1.0)
    bpy.data.objects.remove(ref)
    e = math.radians(elev_deg)
    d = Vector((0, -math.cos(e), math.sin(e)))
    cam.location = Vector(center) + d * 30
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    cam.data.ortho_scale = max(width, height)
    cam.data.clip_end = 100
    return cam


def render(name, w, h):
    rig.render(os.path.join(OUT, name + '.png'), width=int(w * SIZE), height=int(h * SIZE))


def setup(samples=None):
    rig.reset(samples=samples or SAMPLES)
    sc = bpy.context.scene
    sc.cycles.use_adaptive_sampling = True
    sc.render.film_transparent = True
    return sc


# ------------------------------------------------------------------ もぐら

PAL = {
    'mole': dict(fur='#F0588F', fur2='#FF9EC0', dark='#A4245C', belly='#FFE1EA', nose='#8E1546', inner='#FFB3CB', brow='#5A0F33', eye='#3B1A10'),
    'gold': dict(fur='#FFC21E', fur2='#FFF0A0', dark='#C97800', belly='#FFF4CF', nose='#B04E00', inner='#FFD9A0', brow='#6B3A00', eye='#3A2000'),
    'boss': dict(fur='#7444E8', fur2='#B596FF', dark='#2E117A', belly='#DCCBFF', nose='#24104F', inner='#C9A8FF', brow='#14062E', eye='#2A0A16'),
}

BODY_C = Vector((0, 0, 0.95))
BODY_R = Vector((1.04, 0.86, 1.55))


def widen(z):
    t = (z - BODY_C.z) / BODY_R.z
    return 1.0 + 0.11 * max(-1.0, min(1.0, -t))


class Face:
    """顔の表面（体と口もとの楕円体）に、部品を貼り付けるための道具"""

    def __init__(self):
        self.ells = []  # (center, radii, widen?)

    def add(self, c, r, w=False):
        self.ells.append((Vector(c), Vector(r), w))

    def point(self, x, z, out=0.0):
        best = None
        for c, r, w in self.ells:
            k = widen(z) if w else 1.0
            a, b, cz = r.x * k, r.y * k, r.z
            q = 1 - ((x - c.x) / a) ** 2 - ((z - c.z) / cz) ** 2
            if q <= 0:
                continue
            y = c.y - b * math.sqrt(q)
            if best is None or y < best[0].y:
                p = Vector((x, y, z))
                n = Vector(((x - c.x) / a ** 2, (y - c.y) / b ** 2, (z - c.z) / cz ** 2)).normalized()
                best = (p, n)
        if best is None:
            return Vector((x, 0, z)), Vector((0, -1, 0))
        p, n = best
        return p + n * out, n

    def line(self, pts2d, out):
        return [self.point(x, z, out)[0] for x, z in pts2d]


def fur_material(name, P, kind):
    m, nt, b = nodes_mat(name)
    N = nt.nodes
    L = nt.links
    tc = N.new('ShaderNodeTexCoord')

    def ramp_mask(center, scale, lo, hi):
        mp = N.new('ShaderNodeMapping')
        mp.inputs['Location'].default_value = (-center[0] / scale[0], -center[1] / scale[1], -center[2] / scale[2])
        mp.inputs['Scale'].default_value = (1 / scale[0], 1 / scale[1], 1 / scale[2])
        L.new(tc.outputs['Object'], mp.inputs['Vector'])
        g = N.new('ShaderNodeTexGradient')
        g.gradient_type = 'SPHERICAL'
        L.new(mp.outputs['Vector'], g.inputs['Vector'])
        mr = N.new('ShaderNodeMapRange')
        mr.inputs['From Min'].default_value = lo
        mr.inputs['From Max'].default_value = hi
        L.new(g.outputs['Fac'], mr.inputs['Value'])
        return mr.outputs['Result']

    # 上から光が当たったような明るい→暗いの色（体の高さで）
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(tc.outputs['Object'], sep.inputs['Vector'])
    hr = N.new('ShaderNodeMapRange')
    hr.inputs['From Min'].default_value = -0.4
    hr.inputs['From Max'].default_value = 2.6
    L.new(sep.outputs['Z'], hr.inputs['Value'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].color = C(P['dark'])
    cr.color_ramp.elements[1].color = C(P['fur2'])
    cr.color_ramp.elements.new(0.55).color = C(P['fur'])
    L.new(hr.outputs['Result'], cr.inputs['Fac'])
    # 毛なみのむら
    nz = N.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 9.0
    nz.inputs['Detail'].default_value = 6.0
    L.new(tc.outputs['Object'], nz.inputs['Vector'])
    mixn = N.new('ShaderNodeMix')
    mixn.data_type = 'RGBA'
    mixn.blend_type = 'OVERLAY'
    mixn.inputs['Factor'].default_value = 0.18
    L.new(cr.outputs['Color'], mixn.inputs['A'])
    L.new(nz.outputs['Color'], mixn.inputs['B'])
    # おなか（前の下のほう）
    belly = ramp_mask((0, -0.9, 0.15), (0.85, 0.7, 0.95), 0.0, 0.18)
    mixb = N.new('ShaderNodeMix')
    mixb.data_type = 'RGBA'
    L.new(belly, mixb.inputs['Factor'])
    L.new(mixn.outputs['Result'], mixb.inputs['A'])
    mixb.inputs['B'].default_value = C(P['belly'])
    # ほっぺの赤み
    last = mixb.outputs['Result']
    for s in (-1, 1):
        ck = ramp_mask((s * 0.62, -0.6, 1.25), (0.26, 0.4, 0.2), 0.0, 0.6)
        mc = N.new('ShaderNodeMix')
        mc.data_type = 'RGBA'
        mcf = N.new('ShaderNodeMath')
        mcf.operation = 'MULTIPLY'
        mcf.inputs[1].default_value = 0.55
        L.new(ck, mcf.inputs[0])
        L.new(mcf.outputs[0], mc.inputs['Factor'])
        L.new(last, mc.inputs['A'])
        mc.inputs['B'].default_value = C('#FF4F7E') if kind != 'gold' else C('#FF8A3A')
        last = mc.outputs['Result']
    L.new(last, b.inputs['Base Color'])
    # 毛の質感：シーン（産毛のつや）＋細かいでこぼこ
    b.inputs['Roughness'].default_value = 0.42 if kind != 'gold' else 0.3
    b.inputs['Sheen Weight'].default_value = 0.8
    b.inputs['Sheen Roughness'].default_value = 0.3
    b.inputs['Sheen Tint'].default_value = C(P['fur2'])
    b.inputs['Subsurface Weight'].default_value = 0.12
    b.inputs['Subsurface Scale'].default_value = 0.04
    b.inputs['Coat Weight'].default_value = 0.12 if kind != 'gold' else 0.5
    b.inputs['Coat Roughness'].default_value = 0.2
    if kind == 'gold':
        b.inputs['Metallic'].default_value = 0.55
    fz = N.new('ShaderNodeTexNoise')
    fz.inputs['Scale'].default_value = 140.0
    fz.inputs['Detail'].default_value = 3.0
    L.new(tc.outputs['Object'], fz.inputs['Vector'])
    bump = N.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.22
    bump.inputs['Distance'].default_value = 0.02
    L.new(fz.outputs['Fac'], bump.inputs['Height'])
    L.new(bump.outputs['Normal'], b.inputs['Normal'])
    if kind == 'gold':
        # きらきらの粒
        vo = N.new('ShaderNodeTexVoronoi')
        vo.inputs['Scale'].default_value = 38.0
        vo.feature = 'F1'
        L.new(tc.outputs['Object'], vo.inputs['Vector'])
        vm = N.new('ShaderNodeMapRange')
        vm.inputs['From Min'].default_value = 0.06
        vm.inputs['From Max'].default_value = 0.02
        L.new(vo.outputs['Distance'], vm.inputs['Value'])
        rnd = N.new('ShaderNodeMath')
        rnd.operation = 'GREATER_THAN'
        rnd.inputs[1].default_value = 0.8
        L.new(vo.outputs['Color'], rnd.inputs[0])
        ml = N.new('ShaderNodeMath')
        ml.operation = 'MULTIPLY'
        L.new(vm.outputs['Result'], ml.inputs[0])
        L.new(rnd.outputs[0], ml.inputs[1])
        b.inputs['Emission Color'].default_value = (1, 0.95, 0.75, 1)
        L.new(ml.outputs[0], b.inputs['Emission Strength'])
    return m


def build_mole(kind, expr):
    """kind: mole/gold/boss、expr: up(出る) puff(ふくらむ) hit(たたかれた) flee(逃げる) ko(目を回す)"""
    P = PAL[kind]
    setup()
    fur = fur_material('fur', P, kind)
    belly_m = mat('belly', C(P['belly']), 0.5, sheen=0.6, sss=0.1)
    white = mat('white', C('#FFFFFF'), 0.12, coat=0.6, sss=0.05)
    teeth_m = mat('teeth', C('#FFFDF4'), 0.25, coat=0.3, sss=0.2)
    iris_m = mat('iris', C(P['eye']), 0.08, coat=1.0)
    hl_m = mat('hl', C('#FFFFFF'), 0.5, emission=C('#FFFFFF'), strength=6.0)
    line_m = mat('line', C(P['brow']), 0.55, sheen=0.4)
    nose_m = mat('nose', C(P['nose']), 0.12, coat=1.0, sss=0.1)
    mouth_m = mat('mouth', C('#3A0614'), 0.6)
    tongue_m = mat('tongue', C('#FF6A8A'), 0.25, coat=0.4, sss=0.3)
    inner_m = mat('inner', C(P['inner']), 0.5, sheen=0.5)
    claw_m = mat('claw', C('#FFF6E8'), 0.3, coat=0.4)

    puff = expr == 'puff'
    face = Face()
    # 体（下ぶくれの まるい体。下は穴の中へ続く）
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=1.0)
    for v in bm.verts:
        z = BODY_C.z + v.co.z * BODY_R.z
        k = widen(z)
        v.co = Vector((v.co.x * BODY_R.x * k, v.co.y * BODY_R.y * k, z))
    body = mesh_obj('body', bm, fur, subsurf=2)
    face.add(BODY_C, BODY_R, True)
    # 口もと（ふっくらした鼻すじ）
    mz = Vector((0, -0.62, 1.08))
    mr = Vector((0.44, 0.34, 0.33))
    sphere('muzzle', mz, mr, belly_m, subsurf=1)
    face.add(mz, mr)
    if puff:
        # ほっぺを ぷくーっと（インフレ）
        for s in (-1, 1):
            c = Vector((s * 0.52, -0.52, 1.08))
            r = Vector((0.4, 0.36, 0.36))
            sphere('cheek', c, r, fur, subsurf=1)
            face.add(c, r)

    # 耳
    for s in (-1, 1):
        rot = Vector((0, 0, 1)).rotation_difference(Vector((s * 0.9, -0.2, 0.4)).normalized())
        sphere('ear', (s * 0.78, 0.05, 2.12), (0.2, 0.2, 0.08), fur, rot=rot, subsurf=1)
        sphere('ear_in', (s * 0.8, 0.0, 2.1), (0.13, 0.13, 0.06), inner_m, rot=rot)

    # 頭のてっぺんの毛（ボスは王冠なので なし）
    for k, (x, h, tilt) in enumerate(((-0.12, 0.32, -0.5), (0.04, 0.42, 0.1), (0.18, 0.3, 0.6))):
        if kind == 'boss':
            break
        base = Vector((x, -0.05, 2.42))
        tip = base + Vector((tilt * 0.35, -0.08, h))
        mid = (base + tip) / 2 + Vector((tilt * -0.05, 0, 0.04))
        tube('tuft', [base, mid, tip], 0.06, fur, radii=[1.4, 0.9, 0.15])

    eye_z = 1.66
    eye_x = 0.34
    er = 0.235

    def eye_center(s):
        p, n = face.point(s * eye_x, eye_z)
        return p - n * er * 0.42, n

    fwd = Vector((0, -1, 0.12)).normalized()

    def eyeball(s, gaze=(0, 0), big=1.0, iris=1.0, lid=None, lower=None, star=False):
        c, n = eye_center(s)
        r = er * big
        sphere('sclera', c, (r, r * 0.9, r * 1.12), white, seg=48, rings=24)
        d = (fwd + Vector((gaze[0], 0, gaze[1]))).normalized()
        ir = r * 0.56 * iris
        ip = c + Vector((d.x * r, d.y * r * 0.9, d.z * r * 1.12)) * 0.93
        q = Vector((0, -1, 0)).rotation_difference(d)
        sphere('iris', ip, (ir, ir * 0.3, ir * 1.08), iris_m, rot=q)
        # ひとみの光
        hp = ip + Vector((-ir * 0.35, -ir * 0.3, ir * 0.42))
        if star:
            star_shape('hl', hp + Vector((0, -0.01, 0)), ir * 0.55, ir * 0.22, 0.01, hl_m, face_dir=d)
        else:
            sphere('hl', hp, (ir * 0.26, ir * 0.12, ir * 0.3), hl_m, seg=16, rings=8)
            sphere('hl2', ip + Vector((ir * 0.38, -ir * 0.3, -ir * 0.36)), (ir * 0.12, ir * 0.06, ir * 0.12), hl_m, seg=12, rings=6)
        if lid is not None:
            eyelid(c, r * 1.07, lid[0], lid[1], s, fur, line_m, upper=True)
        if lower is not None:
            eyelid(c, r * 1.07, lower[0], lower[1], s, fur, line_m, upper=False)

    # ---- 表情 ----
    brow_r = 0.055
    if expr == 'up':
        if kind == 'gold':
            for s in (-1, 1):
                eyeball(s, gaze=(0, 0.05), big=1.12, iris=1.05, star=True)
            brows(face, ((-0.6, 2.05), (-0.36, 2.16), (-0.14, 2.08)), brow_r, line_m)
        else:
            # にやっ（半目・いじわる）
            for s in (-1, 1):
                eyeball(s, gaze=(0.22, -0.06), lid=(0.18, -0.22 * s))
            brows(face, ((-0.6, 1.98), (-0.38, 2.04), (-0.12, 1.94)), brow_r, line_m, right=((0.1, 2.0), (0.36, 2.14), (0.6, 2.12)))
    elif expr == 'puff':
        for s in (-1, 1):
            eyeball(s, gaze=(0, 0.1), big=1.08, iris=0.62)
        brows(face, ((-0.58, 2.02), (-0.36, 2.14), (-0.14, 2.1)), brow_r, line_m)
    elif expr == 'hit':
        for s in (-1, 1):
            cx = s * eye_x
            pts = [(cx - s * 0.17, eye_z + 0.15), (cx + s * 0.1, eye_z), (cx - s * 0.17, eye_z - 0.15)]
            tube('xeye', face.line(pts, 0.03), 0.045, line_m, order=2)
        brows(face, ((-0.6, 1.98), (-0.38, 2.08), (-0.14, 2.16)), brow_r, line_m)
    elif expr == 'flee':
        eyeball(-1, gaze=(-0.15, 0.08), big=1.05)
        cx = eye_x
        pts = [(cx - 0.18, eye_z - 0.02), (cx, eye_z + 0.08), (cx + 0.18, eye_z - 0.02)]
        tube('wink', face.line(pts, 0.03), 0.04, line_m)
        brows(face, ((-0.6, 2.0), (-0.38, 2.14), (-0.14, 2.08)), brow_r, line_m, right=((0.12, 2.02), (0.36, 2.1), (0.6, 2.02)))
    elif expr == 'ko':
        for s in (-1, 1):
            c, n = eye_center(s)
            sphere('sclera', c, (er, er * 0.9, er * 1.12), white)
            pts = []
            for k in range(60):
                a = k * 0.32 * s
                rr = 0.02 + k * 0.0032
                pts.append((s * eye_x + math.cos(a) * rr, eye_z + math.sin(a) * rr * 1.1))
            sp = [c + Vector((x - s * eye_x, 0, z - eye_z)) + Vector((0, -er * 0.95, 0)) for x, z in pts]
            # 白目の表面にのせる
            sp2 = []
            for p in sp:
                dx, dz = (p.x - c.x) / er, (p.z - c.z) / (er * 1.12)
                q = max(0.0, 1 - dx * dx - dz * dz)
                sp2.append(Vector((p.x, c.y - er * 0.9 * math.sqrt(q) - 0.012, p.z)))
            tube('spiral', sp2, 0.014, line_m, order=3)
    else:
        raise ValueError(expr)
    if kind == 'boss' and expr == 'up':
        pass

    # ---- 鼻 ----
    np_, nn = face.point(0, 1.3, -0.04)
    sphere('nose', np_ + Vector((0, -0.06, 0)), (0.2, 0.15, 0.15), nose_m, subsurf=1)
    sphere('nose_hl', np_ + Vector((-0.07, -0.2, 0.07)), (0.05, 0.02, 0.035), hl_m, seg=12, rings=6)

    # ---- 口 ----
    if expr in ('up', 'flee') and kind != 'boss' or (expr == 'up' and kind == 'boss' and False):
        if kind == 'gold':
            open_mouth(face, (0, 0.92), 0.17, 0.15, mouth_m, tongue_m, line_m, smile=True)
            if expr == 'flee':
                tp, tn = face.point(0.04, 0.8, 0.0)
                sphere('tongue', tp + Vector((0, -0.1, -0.02)), (0.12, 0.08, 0.15), tongue_m, subsurf=1)
        else:
            # にやり（片方が上がる）
            pts = [(-0.3, 1.0), (-0.12, 0.93), (0.1, 0.94), (0.3, 1.06)]
            tube('mouth', face.line(pts, 0.02), 0.03, line_m)
            teeth(face, teeth_m, line_m)
            if expr == 'flee':
                # べー
                tp, tn = face.point(0.04, 0.8, 0.0)
                sphere('tongue', tp + Vector((0, -0.08, 0)), (0.12, 0.08, 0.15), tongue_m, subsurf=1)
                tube('tline', [tp + Vector((0.04, -0.17, 0.08)), tp + Vector((0.04, -0.18, -0.04))], 0.008, mouth_m)
    elif expr == 'up' and kind == 'boss':
        # 歯を くいしばる
        mp, mn = face.point(0, 0.93, 0.0)
        rounded_box('grit', mp + Vector((0, -0.02, 0)), (0.44, 0.1, 0.16), 0.05, teeth_m)
        for k in (-1.5, -0.5, 0.5, 1.5):
            tube('gap', [mp + Vector((k * 0.1, -0.08, 0.07)), mp + Vector((k * 0.1, -0.08, -0.07))], 0.007, mouth_m, order=2)
        tube('gapm', [mp + Vector((-0.2, -0.08, 0)), mp + Vector((0.2, -0.08, 0))], 0.006, mouth_m, order=2)
        tube('lips', face.line([(-0.28, 0.98), (-0.1, 1.03), (0.1, 1.03), (0.28, 0.98)], 0.03), 0.03, line_m)
    elif expr == 'puff':
        # 口をきゅっと とじる
        pts = [(-0.1, 0.92), (0, 0.95), (0.1, 0.92)]
        tube('mouth', face.line(pts, 0.02), 0.028, line_m)
    elif expr == 'hit':
        open_mouth(face, (0, 0.88), 0.2, 0.2, mouth_m, tongue_m, line_m)
        teeth(face, teeth_m, line_m, z=1.07, small=True)
    elif expr == 'ko':
        open_mouth(face, (0, 0.9), 0.17, 0.12, mouth_m, tongue_m, line_m)
        tp, tn = face.point(0.06, 0.8, 0.0)
        sphere('tongue', tp + Vector((0, -0.08, -0.02)), (0.11, 0.08, 0.15), tongue_m, subsurf=1)

    # ---- ひげ ----
    wh_m = mat('whisker', C(P['brow']), 0.4)
    for s in (-1, 1):
        for k, dz in enumerate((0.07, 0.0, -0.07)):
            a, _ = face.point(s * 0.36, 1.15 + dz, 0.0)
            b = a + Vector((s * 0.42, -0.12, dz * 1.8 + 0.02))
            m_ = (a + b) / 2 + Vector((0, -0.05, 0.03))
            tube('whisker', [a, m_, b], 0.009, wh_m, radii=[1.0, 0.8, 0.3])

    # ---- 手（穴のふちに かける） ----
    for s in (-1, 1):
        p, n = face.point(s * 0.6, 0.74, 0.0)
        c = p + Vector((0, -0.05, 0))
        sphere('paw', c, (0.22, 0.15, 0.13), belly_m if kind != 'gold' else fur, subsurf=1)
        for k in (-1, 0, 1):
            cp = c + Vector((k * 0.1 + s * 0.02, -0.13, -0.06))
            sphere('claw', cp, (0.035, 0.05, 0.06), claw_m, rot=Vector((0, 0, -1)).rotation_difference(Vector((0, -0.6, -1)).normalized()))

    # ---- かざり ----
    if kind == 'mole' and expr != 'hit':
        price_tag(fur)
    if kind == 'gold':
        gold_m = mat('star', C('#FFE15A'), 0.18, metal=1.0, coat=0.6)
        star_shape('star', Vector((0.05, -0.1, 2.72)), 0.3, 0.13, 0.12, gold_m, face_dir=Vector((0, -1, 0.15)).normalized(), tilt=0.15)
    if kind == 'boss':
        crown(tilt=0.5 if expr == 'ko' else 0.0)
    if expr == 'hit':
        # たんこぶ
        bp = Vector((0.12, -0.15, 2.45))
        sphere('bump', bp, (0.2, 0.18, 0.16), fur, subsurf=1)
        sphere('bump_hl', bp + Vector((-0.06, -0.12, 0.08)), (0.05, 0.02, 0.04), hl_m, seg=12, rings=6)
    if expr == 'puff':
        # あせ
        drop_m = mat('drop', C('#9FE4FF'), 0.03, coat=1.0)
        drop_m.node_tree.nodes['Principled BSDF'].inputs['Transmission Weight'].default_value = 0.6
        d = sphere('drop', (-0.86, -0.4, 2.12), (0.08, 0.06, 0.1), drop_m)
        tube('drop_t', [Vector((-0.86, -0.42, 2.18)), Vector((-0.85, -0.42, 2.28)), Vector((-0.84, -0.42, 2.34))], 0.06, drop_m, radii=[1.0, 0.6, 0.05])
    if expr == 'flee':
        pass

    fixed_camera((0, 0, 1.5), 2.6, 3.0)
    name = {'up': kind, 'puff': kind + '_puff', 'hit': kind + '_hit', 'flee': kind + '_flee', 'ko': kind + '_ko'}[expr]
    render(name, 520, 600)


def eyelid(c, R, d, tilt, s, fur, line_m, upper=True):
    """まぶた：目より少し大きい球を、かたむけた平面で切った ふた"""
    n = Vector((math.sin(tilt), 0, math.cos(tilt))) if upper else Vector((math.sin(tilt), 0, -math.cos(tilt)))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=1.0)
    M = Matrix.Translation(c) @ Matrix.Diagonal((R, R * 0.92, R * 1.12, 1))
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=c + n * d * R * 1.12, plane_no=n, clear_inner=True)
    mesh_obj('lid', bm, fur)
    # まつげの線（切り口の前半分）
    u = Vector((math.cos(tilt), 0, -math.sin(tilt))) if upper else Vector((math.cos(tilt), 0, math.sin(tilt)))
    pts = []
    for k in range(13):
        a = math.pi + k * math.pi / 12
        loc = n * d * R * 1.12
        rr = math.sqrt(max(0.0, 1 - d * d))
        dirv = u * math.cos(a) + Vector((0, 1, 0)) * math.sin(a)
        p = c + loc + Vector((dirv.x * R * rr, dirv.y * R * 0.92 * rr, dirv.z * R * 1.12 * rr))
        pts.append(p + Vector((0, -0.006, 0)))
    tube('lash', pts, 0.022, line_m)


def brows(face, left, r, m, right=None):
    if right is None:
        right = [(-x, z) for x, z in reversed(left)]
    for pts in (left, right):
        tube('brow', face.line(pts, 0.04), r, m, radii=[0.6, 1.3, 0.7])


def teeth(face, m, line_m, z=0.9, small=False):
    for s in (-1, 1):
        p, n = face.point(s * 0.065, z, 0.0)
        h = 0.11 if small else 0.15
        rounded_box('tooth', p + Vector((0, -0.04, -h / 2 + 0.02)), (0.12, 0.06, h), 0.03, m)


def open_mouth(face, at, rx, rz, mouth_m, tongue_m, line_m, smile=False):
    p, n = face.point(at[0], at[1], 0.0)
    q = Vector((0, -1, 0)).rotation_difference(-n)
    sphere('mouth', p - n * 0.02, (rx, 0.09, rz), mouth_m, rot=q)
    sphere('tongue', p + Vector((0, -0.05, -rz * 0.45)), (rx * 0.7, 0.06, rz * 0.4), tongue_m, rot=q)
    pts = []
    for k in range(25):
        a = k / 24 * math.pi * 2
        pts.append((at[0] + math.cos(a) * rx * 1.02, at[1] + math.sin(a) * rz * 1.02 - (0.04 * math.sin(a) if smile and math.sin(a) > 0 else 0)))
    tube('lip', face.line(pts, 0.01), 0.022, line_m, closed=True)


def star_shape(name, center, R, r, depth, m, face_dir=Vector((0, -1, 0)), tilt=0.0):
    bm = bmesh.new()
    verts_f, verts_b = [], []
    for k in range(10):
        a = math.pi / 2 + k * math.pi / 5
        rr = R if k % 2 == 0 else r
        verts_f.append(bm.verts.new((math.cos(a) * rr, -depth / 2, math.sin(a) * rr)))
        verts_b.append(bm.verts.new((math.cos(a) * rr, depth / 2, math.sin(a) * rr)))
    cf = bm.verts.new((0, -depth / 2 - depth * 0.6, 0))
    cb = bm.verts.new((0, depth / 2 + depth * 0.3, 0))
    for k in range(10):
        j = (k + 1) % 10
        bm.faces.new((cf, verts_f[j], verts_f[k]))
        bm.faces.new((cb, verts_b[k], verts_b[j]))
        bm.faces.new((verts_f[k], verts_f[j], verts_b[j], verts_b[k]))
    q = Vector((0, -1, 0)).rotation_difference(face_dir)
    M = Matrix.Translation(center) @ q.to_matrix().to_4x4() @ Matrix.Rotation(tilt, 4, 'Y')
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    o = mesh_obj(name, bm, m, smooth=False)
    b = o.modifiers.new('bev', 'BEVEL')
    b.width = min(depth * 0.3, 0.02)
    b.segments = 3
    return o


def price_tag(fur):
    """インフレの ねふだ（↑ ねあがり）。耳から ひもで ぶらさがる"""
    paper = mat('paper', C('#FFF8EC'), 0.6, sheen=0.3)
    red = mat('red', C('#FF2D55'), 0.35, coat=0.5)
    string = mat('string', C('#B8864B'), 0.7)
    S = 1.45  # 大きさ
    rot = Matrix.Rotation(-0.22, 4, 'Y')
    c = Vector((1.0, -0.4, 2.12))
    # カード（五角形を厚みのある板に）
    shape = [(-0.2, 0.16), (0.14, 0.16), (0.26, 0.0), (0.14, -0.16), (-0.2, -0.16)]
    bm = bmesh.new()
    f = [bm.verts.new((x * S, -0.012, z * S)) for x, z in shape]
    bk = [bm.verts.new((x * S, 0.012, z * S)) for x, z in shape]
    bm.faces.new(f)
    bm.faces.new(list(reversed(bk)))
    for k in range(5):
        j = (k + 1) % 5
        bm.faces.new((f[k], f[j], bk[j], bk[k]))
    rot90 = Matrix.Rotation(math.radians(90), 4, 'Y')  # とがった方を上へ
    bmesh.ops.transform(bm, matrix=Matrix.Translation(c) @ rot @ rot90, verts=bm.verts)
    o = mesh_obj('tag', bm, paper, smooth=False)
    bv = o.modifiers.new('bev', 'BEVEL')
    bv.width = 0.03
    bv.segments = 4
    # 赤い ↑（三角の頭と四角の軸。どちらも凸なので きれいに面が張れる）
    for poly in ([(0.0, 0.2), (0.15, 0.04), (-0.15, 0.04)], [(0.055, 0.05), (0.055, -0.16), (-0.055, -0.16), (-0.055, 0.05)]):
        bm = bmesh.new()
        f = [bm.verts.new((x * S, -0.032, z * S)) for x, z in poly]
        bk = [bm.verts.new((x * S, -0.01, z * S)) for x, z in poly]
        bm.faces.new(f)
        for k in range(len(poly)):
            j = (k + 1) % len(poly)
            bm.faces.new((f[k], f[j], bk[j], bk[k]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.transform(bm, matrix=Matrix.Translation(c + Vector((0, 0, -0.02 * S))) @ rot, verts=bm.verts)
        a = mesh_obj('arrow', bm, red, smooth=False)
        bv = a.modifiers.new('bev', 'BEVEL')
        bv.width = 0.006
        bv.segments = 2
    # 穴と ひも
    hole_p = c + (rot @ Vector((0, 0, 0.19 * S)).to_4d()).to_3d()
    ring = mat('ring', C('#C9A24A'), 0.2, metal=1.0)
    sphere('eyelet', hole_p + Vector((0, -0.02, 0)), (0.035, 0.012, 0.035), ring)
    tube('string', [Vector((0.74, -0.05, 2.25)), Vector((0.84, -0.3, 2.62)), hole_p + Vector((-0.02, -0.03, 0.06)), hole_p], 0.01, string)


def crown(tilt=0.0):
    gold = mat('crown', C('#FFC83A'), 0.16, metal=1.0, coat=0.4)
    ruby = mat('ruby', C('#FF1F4F'), 0.04, coat=1.0, sss=0.2)
    sapph = mat('sapph', C('#2DE1FF'), 0.04, coat=1.0, sss=0.2)
    bm = bmesh.new()
    n = 80
    R = 0.6
    lower, upper = [], []
    for k in range(n):
        a = k / n * math.pi * 2
        # 5つの とんがり
        ph = (k / n * 5) % 1.0
        spike = 0.36 * (1 - abs(ph - 0.5) * 2) ** 1.6
        lower.append(bm.verts.new((math.cos(a) * R, math.sin(a) * R, 0)))
        upper.append(bm.verts.new((math.cos(a) * R * 1.08, math.sin(a) * R * 1.08, 0.2 + spike)))
    for k in range(n):
        j = (k + 1) % n
        bm.faces.new((lower[k], lower[j], upper[j], upper[k]))
    bmesh.ops.transform(bm, matrix=Matrix.Translation((0.0, 0.05, 2.24)) @ Matrix.Rotation(tilt, 4, 'Y') @ Matrix.Rotation(-0.12, 4, 'X'), verts=bm.verts)
    o = mesh_obj('crown', bm, gold)
    so = o.modifiers.new('sol', 'SOLIDIFY')
    so.thickness = 0.04
    sub = o.modifiers.new('sub', 'SUBSURF')
    sub.levels = 1
    sub.render_levels = 1
    M = Matrix.Translation((0.0, 0.05, 2.24)) @ Matrix.Rotation(tilt, 4, 'Y') @ Matrix.Rotation(-0.12, 4, 'X')
    # ふちの帯
    for zz in (0.02, 0.2):
        pts = []
        for k in range(41):
            a = k / 40 * math.pi * 2
            pts.append((M @ Vector((math.cos(a) * R * (1.02 + zz * 0.4), math.sin(a) * R * (1.02 + zz * 0.4), zz)).to_4d()).to_3d())
        tube('band', pts, 0.035, gold, closed=True)
    # 宝石
    for k in range(5):
        a = k * (2 * math.pi / 5)  # とんがりの あいだ（谷）
        p = (M @ Vector((math.cos(a) * R * 1.1, math.sin(a) * R * 1.1, 0.12)).to_4d()).to_3d()
        if p.y < 0.2:
            sphere('gem', p, (0.075, 0.05, 0.075), ruby if k == 4 else sapph)
    for k in range(5):
        a = math.pi / 5 + k * (2 * math.pi / 5)  # とんがりの先
        p = (M @ Vector((math.cos(a) * R * 1.08, math.sin(a) * R * 1.08, 0.58)).to_4d()).to_3d()
        sphere('ball', p, (0.055, 0.055, 0.055), gold)


# ------------------------------------------------------------------ 実行

MOLES = {
    'mole': ['up', 'puff', 'hit', 'flee'],
    'gold': ['up', 'puff', 'hit', 'flee'],
    'boss': ['up', 'hit', 'ko'],
}


def want(part, sub=None):
    if not PARTS:
        return True
    for p in PARTS:
        if p == part or (sub and p == part + ':' + sub):
            return True
    return False


for kind, exprs in MOLES.items():
    for e in exprs:
        if want(kind, e):
            build_mole(kind, e)

if not PARTS or any(p.split(':')[0] in ('hole', 'hammer', 'bg') for p in PARTS):
    sys.path.insert(0, HERE)
    import scenery  # noqa: E402
    scenery.build(want, OUT, SIZE, SAMPLES)
