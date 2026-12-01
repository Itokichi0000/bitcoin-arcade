"""穴・ピコハン・背景（build.py から呼ばれる）"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

import rig

C = rig.hexcolor


def _B():
    import __main__
    return __main__


# ------------------------------------------------------------------ 土・草の材質

def soil_material(name='soil'):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    nz = N.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 6.0
    nz.inputs['Detail'].default_value = 8.0
    nz.inputs['Roughness'].default_value = 0.6
    L.new(tc.outputs['Object'], nz.inputs['Vector'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].position = 0.3
    cr.color_ramp.elements[0].color = C('#6B4024')
    cr.color_ramp.elements[1].position = 0.75
    cr.color_ramp.elements[1].color = C('#B98352')
    cr.color_ramp.elements.new(0.52).color = C('#94603A')
    L.new(nz.outputs['Fac'], cr.inputs['Fac'])
    # 深いところは暗く（穴の中）
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(tc.outputs['Object'], sep.inputs['Vector'])
    mr = N.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = -0.42
    mr.inputs['From Max'].default_value = 0.06
    L.new(sep.outputs['Z'], mr.inputs['Value'])
    mix = N.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    pw = N.new('ShaderNodeMath')
    pw.operation = 'POWER'
    pw.inputs[1].default_value = 2.2
    L.new(mr.outputs['Result'], pw.inputs[0])
    L.new(pw.outputs[0], mix.inputs['Factor'])
    mix.inputs['A'].default_value = C('#0E0604')
    L.new(cr.outputs['Color'], mix.inputs['B'])
    L.new(mix.outputs['Result'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.92
    # 土のつぶつぶ
    vo = N.new('ShaderNodeTexVoronoi')
    vo.inputs['Scale'].default_value = 45.0
    L.new(tc.outputs['Object'], vo.inputs['Vector'])
    n2 = N.new('ShaderNodeTexNoise')
    n2.inputs['Scale'].default_value = 30.0
    n2.inputs['Detail'].default_value = 4.0
    L.new(tc.outputs['Object'], n2.inputs['Vector'])
    add = N.new('ShaderNodeMath')
    add.operation = 'ADD'
    L.new(vo.outputs['Distance'], add.inputs[0])
    L.new(n2.outputs['Fac'], add.inputs[1])
    bump = N.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.6
    bump.inputs['Distance'].default_value = 0.03
    L.new(add.outputs[0], bump.inputs['Height'])
    L.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m


def grass_materials():
    out = []
    for k, (c1, c2) in enumerate((('#3E9A3A', '#9BE36A'), ('#2F8034', '#7FD35A'), ('#4FAE3F', '#C2EE7A'))):
        m = bpy.data.materials.new('grass%d' % k)
        m.use_nodes = True
        nt = m.node_tree
        N, L = nt.nodes, nt.links
        b = N.get('Principled BSDF')
        tc = N.new('ShaderNodeTexCoord')
        sep = N.new('ShaderNodeSeparateXYZ')
        L.new(tc.outputs['UV'], sep.inputs['Vector'])
        cr = N.new('ShaderNodeValToRGB')
        cr.color_ramp.elements[0].color = C(c1)
        cr.color_ramp.elements[1].color = C(c2)
        L.new(sep.outputs['Y'], cr.inputs['Fac'])
        L.new(cr.outputs['Color'], b.inputs['Base Color'])
        b.inputs['Roughness'].default_value = 0.45
        b.inputs['Subsurface Weight'].default_value = 0.3
        b.inputs['Subsurface Scale'].default_value = 0.02
        b.inputs['Sheen Weight'].default_value = 0.3
        out.append(m)
    return out


def grass_blades(name, items, mats, seed=1):
    """items: [(base Vector, height, lean dir Vector)]。1本ずつ 細長い葉を作る"""
    rnd = random.Random(seed)
    groups = [bmesh.new() for _ in mats]
    uvs = []
    for base, h, lean in items:
        k = rnd.randrange(len(mats))
        bm = groups[k]
        uvl = bm.loops.layers.uv.verify()
        w = rnd.uniform(0.022, 0.038)
        side = Vector((-lean.y, lean.x, 0)).normalized() if lean.length > 1e-4 else Vector((1, 0, 0))
        side = (side + Vector((rnd.uniform(-0.5, 0.5), rnd.uniform(-0.5, 0.5), 0))).normalized()
        segs = 5
        prev = None
        for s in range(segs + 1):
            t = s / segs
            ww = w * (1 - t) ** 0.8 + 0.002
            p = base + Vector((0, 0, h * t)) + lean * (h * 0.6 * t * t)
            a = bm.verts.new(p - side * ww)
            bb = bm.verts.new(p + side * ww)
            if prev:
                f = bm.faces.new((prev[0], prev[1], bb, a))
                for li, l in enumerate(f.loops):
                    l[uvl].uv = (li in (1, 2) and 1 or 0, (t if li >= 2 else prev[2]))
            prev = (a, bb, t)
    objs = []
    for k, bm in enumerate(groups):
        if len(bm.verts) == 0:
            bm.free()
            continue
        objs.append(_B().mesh_obj('%s%d' % (name, k), bm, mats[k]))
    return objs


# ------------------------------------------------------------------ 穴

HOLE_RX = 1.5  # 穴の内がわの半径（ゲームの HOLE_RX=150px）
ELEV = math.degrees(math.asin(44 / 150))  # 楕円の縦横比 44/150 になる見おろし角


def hole_profile():
    # (半径, 高さ)：穴の底 → 内壁 → ふちの盛りあがり → 外へなだらかに
    return [
        (1.2, -1.3), (1.34, -0.75), (1.43, -0.32), (1.48, -0.06), (1.51, 0.07), (1.56, 0.16),
        (1.64, 0.21), (1.74, 0.2), (1.86, 0.14), (1.98, 0.07), (2.1, 0.025), (2.22, 0.0),
    ]


def build_rim(seed=3):
    prof = hole_profile()
    n = 160
    bm = bmesh.new()
    rings = []
    for (r, z) in prof:
        ring = []
        for k in range(n):
            a = k / n * math.pi * 2
            d = Vector((math.cos(a), math.sin(a), 0))
            # 土のでこぼこ（ふちほど大きく）
            w = max(0.0, 1 - abs(r - 1.65) / 0.6) if z > -0.3 else 0.3
            nv = noise.noise(Vector((math.cos(a) * 2.2, math.sin(a) * 2.2, seed + r * 1.3)))
            nv2 = noise.noise(Vector((math.cos(a) * 7, math.sin(a) * 7, seed * 2 + r * 3)))
            rr = r + (nv * 0.06 + nv2 * 0.02) * (0.5 + w)
            zz = z + (nv * 0.05 + nv2 * 0.025) * w
            ring.append(bm.verts.new((d.x * rr, d.y * rr, zz)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for k in range(n):
            j = (k + 1) % n
            bm.faces.new((rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]))
    # 底
    bm.faces.new(list(reversed(rings[0])))
    return bm


def scatter_on_rim(rnd, count, rmin, rmax, front=None):
    out = []
    for _ in range(count):
        a = rnd.uniform(0, math.pi * 2)
        if front is not None and ((math.sin(a) < 0) != front):
            continue
        r = rnd.uniform(rmin, rmax)
        prof = hole_profile()
        z = 0.0
        for (r0, z0), (r1, z1) in zip(prof, prof[1:]):
            if r0 <= r <= r1:
                z = z0 + (z1 - z0) * (r - r0) / (r1 - r0)
        out.append((a, r, z))
    return out


def build_hole(part, OUT, SIZE, SAMPLES):
    Bm = _B()
    Bm.setup(SAMPLES)
    soil = soil_material()
    stone = Bm.mat('stone', C('#9A8B7A'), 0.7)
    stone2 = Bm.mat('stone2', C('#6E6158'), 0.8)
    gm = grass_materials()
    front = part == 'lip'
    bm = build_rim()
    if front:
        # 手前半分だけ（もぐらの前に重ねる）
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0.0, 0), plane_no=(0, 1, 0), clear_outer=True)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, -0.04), plane_no=(0, 0, 1), clear_inner=True)
    rim = Bm.mesh_obj('rim', bm, soil, subsurf=1)
    rnd = random.Random(7)
    # 小石
    for a, r, z in scatter_on_rim(rnd, 70, 1.56, 2.1):
        if front and math.sin(a) > -0.02:
            continue
        p = Vector((math.cos(a) * r, math.sin(a) * r, z + 0.01))
        s = rnd.uniform(0.025, 0.06)
        Bm.sphere('stone', p, (s * 1.3, s, s * 0.7), stone if rnd.random() < 0.6 else stone2, seg=10, rings=6,
                  rot=Vector((0, 0, 1)).rotation_difference(Vector((rnd.uniform(-.3, .3), rnd.uniform(-.3, .3), 1)).normalized()))
    # 草（外がわに ふさふさ。手前の左右に多め）
    rnd = random.Random(11)
    items = []
    clumps = []
    for _ in range(46):
        a = rnd.uniform(0, math.pi * 2)
        clumps.append(a)
    for a0 in clumps:
        r0 = rnd.uniform(1.86, 2.2)
        nblade = rnd.randint(16, 28)
        for _ in range(nblade):
            a = a0 + rnd.uniform(-0.09, 0.09)
            r = r0 + rnd.uniform(-0.06, 0.06)
            base = Vector((math.cos(a) * r, math.sin(a) * r, 0.0))
            out = Vector((math.cos(a), math.sin(a), 0))
            lean = (out * rnd.uniform(0.1, 0.5) + Vector((rnd.uniform(-0.3, 0.3), rnd.uniform(-0.3, 0.3), 0)))
            h = rnd.uniform(0.14, 0.34)
            if front and base.y > 0.0:
                continue
            if not front and base.y < -0.05:
                # 奥の絵（back）にも手前の草を入れると、もぐらの前に出ないので入れない
                continue
            items.append((base, h, lean))
    grass_blades('grass', items, gm)
    # 地面の影（影だけを写す板）
    if not front:
        # 地面（写らないが、地面の下の 穴の外がわを かくす）
        gb = bmesh.new()
        bmesh.ops.create_circle(gb, cap_ends=False, segments=96, radius=1.0)
        inner = [v for v in gb.verts]
        for v in inner:
            v.co *= 1.6
        outer = [gb.verts.new(v.co * (8.0 / 1.6)) for v in inner]
        for k in range(96):
            j = (k + 1) % 96
            gb.faces.new((inner[k], inner[j], outer[j], outer[k]))
        g = Bm.mesh_obj('ground', gb, None, smooth=False)
        g.is_holdout = True
    # カメラ：見おろし角で 穴が 150×44 の楕円になるように。テクスチャ 400×240（ゲームの px）、穴の中心＝絵の中心
    Bm.fixed_camera((0, 0, 0), 4.0, 2.4, elev_deg=ELEV)
    Bm.render('hole_' + ('lip' if front else 'back'), 800, 480)


# ------------------------------------------------------------------ ピコハン

def build_hammer(color, OUT, SIZE, SAMPLES):
    Bm = _B()
    Bm.setup(SAMPLES)
    main, dark = color
    bel = Bm.mat('bellows', C(main), 0.22, coat=0.8, sss=0.15)
    cap = Bm.mat('cap', C('#FFD23A'), 0.2, coat=0.9, sss=0.1)
    stick = Bm.mat('stick', C('#FFC21E'), 0.22, coat=0.8)
    grip = Bm.mat('grip', C(dark), 0.55, sheen=0.3)
    ring = Bm.mat('ringm', C('#FFF4D0'), 0.3, coat=0.5)
    # 単位：テクスチャ 250×270（ゲームの px）→ 2.5×2.7。絵の中心（125,135）＝ 原点
    head_z = (135 - 66) / 100  # 頭の中心
    grip_z = (135 - 258) / 100  # 持つところ
    L = 1.62
    folds = 7
    # じゃばら（横向きの回転体）
    bm = bmesh.new()
    n = 64
    rings = []
    steps = folds * 8
    for s in range(steps + 1):
        t = s / steps
        x = -L / 2 + 0.06 + t * (L - 0.12)
        r = 0.44 + 0.045 * (0.5 + 0.5 * math.cos(t * folds * math.pi * 2))
        ring_v = []
        for k in range(n):
            a = k / n * math.pi * 2
            ring_v.append(bm.verts.new((x, math.cos(a) * r, head_z + math.sin(a) * r)))
        rings.append(ring_v)
    for i in range(len(rings) - 1):
        for k in range(n):
            j = (k + 1) % n
            bm.faces.new((rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]))
    Bm.mesh_obj('bellows', bm, bel, subsurf=1)
    # りょうはしの ふた
    for s in (-1, 1):
        bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=0.5, depth=0.14, location=(s * (L / 2), 0, head_z), rotation=(0, math.pi / 2, 0))
        o = bpy.context.active_object
        o.data.materials.append(cap)
        bpy.ops.object.shade_smooth()
        bv = o.modifiers.new('bev', 'BEVEL')
        bv.width = 0.05
        bv.segments = 6
        Bm.tube('capring', [Vector((s * (L / 2 + 0.072), math.cos(a) * 0.32, head_z + math.sin(a) * 0.32)) for a in [k / 32 * math.pi * 2 for k in range(33)]], 0.02, ring, closed=True)
    # え（持ち手）
    top = head_z - 0.42
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.12, depth=top - grip_z, location=(0, 0, (top + grip_z) / 2))
    o = bpy.context.active_object
    o.data.materials.append(stick)
    bpy.ops.object.shade_smooth()
    bv = o.modifiers.new('bev', 'BEVEL')
    bv.width = 0.04
    bv.segments = 4
    # にぎり
    g0 = grip_z + 0.06
    g1 = grip_z + 0.82
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.17, depth=g1 - g0, location=(0, 0, (g0 + g1) / 2))
    o = bpy.context.active_object
    o.data.materials.append(grip)
    bpy.ops.object.shade_smooth()
    bv = o.modifiers.new('bev', 'BEVEL')
    bv.width = 0.07
    bv.segments = 6
    for k in range(5):
        z = g0 + 0.12 + k * 0.14
        Bm.tube('gripring', [Vector((math.cos(a) * 0.172, math.sin(a) * 0.172, z)) for a in [q / 32 * math.pi * 2 for q in range(33)]], 0.022, grip, closed=True)
    # 頭の えの つけね
    Bm.sphere('joint', (0, 0, top + 0.02), (0.17, 0.17, 0.08), stick)
    # 少し ななめから（ふたが見えるように）
    Bm.fixed_camera((0, 0, 0), 2.5, 2.7, elev_deg=12)
    cam = bpy.context.scene.camera
    cam.location = Matrix.Rotation(math.radians(-24), 4, 'Z') @ cam.location
    cam.rotation_euler = (-cam.location).to_track_quat('-Z', 'Y').to_euler()
    return main


# ------------------------------------------------------------------ 実行

def build(want, OUT, SIZE, SAMPLES):
    Bm = _B()
    if want('hole') or want('hole', 'back'):
        build_hole('back', OUT, SIZE, SAMPLES)
    if want('hole') or want('hole', 'lip'):
        build_hole('lip', OUT, SIZE, SAMPLES)
    for i, col in enumerate((('#22B8FF', '#0A5FA8'), ('#FF4A2E', '#A81C0C'))):
        if want('hammer') or want('hammer', str(i)):
            build_hammer(col, OUT, SIZE, SAMPLES)
            Bm.render('hammer%d' % i, 500, 540)
    if want('bg'):
        import background
        background.build(OUT, SIZE, SAMPLES)
