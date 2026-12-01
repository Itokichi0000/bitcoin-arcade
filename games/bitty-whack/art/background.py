"""背景：夕方の丘の原っぱ（芝生・花・しげみ・木・さく・街灯）と、遠くの電気街（窓の明かり・ネオン）"""
import math
import random

import bmesh
import bpy
from mathutils import Vector, noise

import rig
import scenery

C = rig.hexcolor


def _B():
    import __main__
    return __main__


def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


CREST_Y = 13.0


def height(x, y):
    z = 0.045 * (y + 20)
    if y > CREST_Y:
        z -= (y - CREST_Y) ** 1.4 * 0.22
    z += 2.6 * smooth(11, 26, abs(x)) * smooth(-14, 6, y)
    z += 0.22 * noise.noise(Vector((x / 7, y / 7, 0.3)))
    z += 0.05 * noise.noise(Vector((x / 2, y / 2, 1.7)))
    return z


def terrain(mat):
    bm = bmesh.new()
    nx, ny = 220, 140
    x0, x1, y0, y1 = -60, 60, -30, 40
    vs = []
    for j in range(ny + 1):
        row = []
        for i in range(nx + 1):
            x = x0 + (x1 - x0) * i / nx
            y = y0 + (y1 - y0) * j / ny
            row.append(bm.verts.new((x, y, height(x, y))))
        vs.append(row)
    for j in range(ny):
        for i in range(nx):
            bm.faces.new((vs[j][i], vs[j][i + 1], vs[j + 1][i + 1], vs[j + 1][i]))
    return _B().mesh_obj('terrain', bm, mat)


def lawn_material():
    m = bpy.data.materials.new('lawn')
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    nz = N.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 0.12
    nz.inputs['Detail'].default_value = 6.0
    L.new(tc.outputs['Object'], nz.inputs['Vector'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].position = 0.35
    cr.color_ramp.elements[0].color = C('#3F9B3C')
    cr.color_ramp.elements[1].position = 0.7
    cr.color_ramp.elements[1].color = C('#7BCB52')
    L.new(nz.outputs['Fac'], cr.inputs['Fac'])
    # 芝刈りのしま（たて）
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(tc.outputs['Object'], sep.inputs['Vector'])
    mx = N.new('ShaderNodeMath')
    mx.operation = 'MULTIPLY'
    mx.inputs[1].default_value = 1 / 2.4
    L.new(sep.outputs['X'], mx.inputs[0])
    fr = N.new('ShaderNodeMath')
    fr.operation = 'PINGPONG'
    fr.inputs[1].default_value = 0.5
    L.new(mx.outputs[0], fr.inputs[0])
    st = N.new('ShaderNodeMath')
    st.operation = 'GREATER_THAN'
    st.inputs[1].default_value = 0.25
    L.new(fr.outputs[0], st.inputs[0])
    sm = N.new('ShaderNodeMath')
    sm.operation = 'MULTIPLY'
    sm.inputs[1].default_value = 0.1
    L.new(st.outputs[0], sm.inputs[0])
    mix = N.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'SCREEN'
    L.new(sm.outputs[0], mix.inputs['Factor'])
    L.new(cr.outputs['Color'], mix.inputs['A'])
    mix.inputs['B'].default_value = C('#D8FFB0')
    L.new(mix.outputs['Result'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.8
    b.inputs['Sheen Weight'].default_value = 0.4
    n2 = N.new('ShaderNodeTexNoise')
    n2.inputs['Scale'].default_value = 40.0
    n2.inputs['Detail'].default_value = 4.0
    L.new(tc.outputs['Object'], n2.inputs['Vector'])
    bump = N.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.9
    L.new(n2.outputs['Fac'], bump.inputs['Height'])
    L.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m


def instancer(name, child, points):
    """points の位置に child を並べる（頂点インスタンス。数が多くても軽い）"""
    bm = bmesh.new()
    for p in points:
        bm.verts.new(p)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.instance_type = 'VERTS'
    child.parent = o
    child.location = (0, 0, 0)
    return o


def grass_clump(name, mats, seed, size):
    rnd = random.Random(seed)
    items = []
    for _ in range(9):
        a = rnd.uniform(0, math.pi * 2)
        r = rnd.uniform(0, 0.06) * size
        base = Vector((math.cos(a) * r, math.sin(a) * r, -0.02))
        lean = Vector((math.cos(a), math.sin(a), 0)) * rnd.uniform(0.1, 0.5)
        items.append((base, rnd.uniform(0.6, 1.0) * size, lean))
    objs = scenery.grass_blades(name, items, mats, seed=seed)
    # 1つに まとめる
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def flower(name, petal_color, seed):
    Bm = _B()
    pm = Bm.mat(name + '_p', C(petal_color), 0.5, sss=0.3, sheen=0.3)
    cm = Bm.mat(name + '_c', C('#FFB020'), 0.5)
    parts = []
    s = 0.07
    for k in range(6):
        a = k / 6 * math.pi * 2
        parts.append(Bm.sphere(name, (math.cos(a) * s, math.sin(a) * s, 0.12), (s * 0.9, s * 0.45, s * 0.18), pm, seg=12, rings=6,
                               rot=Vector((1, 0, 0)).rotation_difference(Vector((math.cos(a), math.sin(a), 0)))))
    parts.append(Bm.sphere(name, (0, 0, 0.13), (s * 0.5, s * 0.5, s * 0.3), cm, seg=12, rings=6))
    stem = Bm.mat(name + '_s', C('#3E8E3A'), 0.6)
    parts.append(Bm.tube(name + 'st', [Vector((0, 0, -0.02)), Vector((0.01, 0, 0.06)), Vector((0, 0, 0.12))], 0.008, stem))
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        if o.type == 'CURVE':
            bpy.context.view_layer.objects.active = o
            o.select_set(True)
            bpy.ops.object.convert(target='MESH')
            o = bpy.context.view_layer.objects.active
        o.select_set(True)
    bpy.ops.object.select_all(action='DESELECT')
    for o in bpy.context.scene.objects:
        if o.name.startswith(name):
            o.select_set(True)
            bpy.context.view_layer.objects.active = o
    bpy.ops.object.join()
    return bpy.context.view_layer.objects.active


def leaf_material(name, c1, c2):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    vo = N.new('ShaderNodeTexVoronoi')
    vo.inputs['Scale'].default_value = 7.0
    L.new(tc.outputs['Object'], vo.inputs['Vector'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].color = C(c2)
    cr.color_ramp.elements[1].color = C(c1)
    L.new(vo.outputs['Distance'], cr.inputs['Fac'])
    L.new(cr.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.6
    b.inputs['Subsurface Weight'].default_value = 0.2
    b.inputs['Subsurface Scale'].default_value = 0.1
    b.inputs['Sheen Weight'].default_value = 0.5
    bump = N.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.8
    L.new(vo.outputs['Distance'], bump.inputs['Height'])
    L.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m


def blob_cluster(center, size, m, rnd, n=7, flat=0.8):
    Bm = _B()
    for k in range(n):
        off = Vector((rnd.uniform(-1, 1), rnd.uniform(-0.6, 0.6), rnd.uniform(-0.3, 0.6))) * size * 0.55
        r = size * rnd.uniform(0.45, 0.7)
        Bm.sphere('blob', Vector(center) + off, (r, r, r * flat), m, seg=24, rings=12, subsurf=1)


def tree(x, y, s, rnd, leaves, bark):
    Bm = _B()
    z = height(x, y)
    Bm.tube('trunk', [Vector((x, y, z - 0.3)), Vector((x + 0.1 * s, y, z + 1.2 * s)), Vector((x - 0.05 * s, y, z + 2.2 * s))], 0.22 * s, bark, radii=[1.3, 0.9, 0.6])
    blob_cluster((x, y, z + 2.9 * s), 2.0 * s, leaves, rnd, n=9, flat=0.85)


def lamp(x, y, metal, glass):
    Bm = _B()
    z = height(x, y)
    Bm.tube('pole', [Vector((x, y, z - 0.2)), Vector((x, y, z + 2.6))], 0.06, metal, order=2)
    Bm.tube('arm', [Vector((x, y, z + 2.6)), Vector((x, y, z + 2.9)), Vector((x + 0.35, y, z + 2.95))], 0.04, metal)
    Bm.sphere('bulb', (x + 0.38, y, z + 2.78), (0.18, 0.18, 0.22), glass, seg=24, rings=12)
    Bm.sphere('hat', (x + 0.38, y, z + 2.97), (0.26, 0.26, 0.07), metal, seg=24, rings=12)
    ld = bpy.data.lights.new('lampL', 'POINT')
    ld.energy = 60
    ld.color = (1.0, 0.75, 0.45)
    ld.shadow_soft_size = 0.3
    lo = bpy.data.objects.new('lampL', ld)
    lo.location = (x + 0.38, y - 0.3, z + 2.7)
    bpy.context.scene.collection.objects.link(lo)


def window_material(name, wall, seed):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    br = N.new('ShaderNodeTexBrick')
    br.inputs['Scale'].default_value = 1.0
    br.inputs['Mortar Size'].default_value = 0.3
    br.inputs['Brick Width'].default_value = 0.9
    br.inputs['Row Height'].default_value = 1.1
    br.offset = 0.0
    br.inputs['Color1'].default_value = (1, 1, 1, 1)
    br.inputs['Color2'].default_value = (0, 0, 0, 1)
    br.inputs['Mortar'].default_value = (0, 0, 0, 1)
    br.inputs['Bias'].default_value = 0.0
    mp = N.new('ShaderNodeMapping')
    mp.inputs['Location'].default_value = (seed * 3.1, seed * 1.7, 0)
    L.new(tc.outputs['Object'], mp.inputs['Vector'])
    # 面の向きに関係なく：x+y を横、z をたて
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(mp.outputs['Vector'], sep.inputs['Vector'])
    ad = N.new('ShaderNodeMath')
    ad.operation = 'ADD'
    L.new(sep.outputs['X'], ad.inputs[0])
    L.new(sep.outputs['Y'], ad.inputs[1])
    cmb = N.new('ShaderNodeCombineXYZ')
    L.new(ad.outputs[0], cmb.inputs['X'])
    L.new(sep.outputs['Z'], cmb.inputs['Y'])
    L.new(cmb.outputs['Vector'], br.inputs['Vector'])
    gt = N.new('ShaderNodeMath')
    gt.operation = 'GREATER_THAN'
    gt.inputs[1].default_value = 0.68
    L.new(br.outputs['Color'], gt.inputs[0])
    b.inputs['Base Color'].default_value = C(wall)
    b.inputs['Roughness'].default_value = 0.7
    b.inputs['Emission Color'].default_value = C('#FFD27A')
    em = N.new('ShaderNodeMath')
    em.operation = 'MULTIPLY'
    em.inputs[1].default_value = 2.2
    L.new(gt.outputs[0], em.inputs[0])
    L.new(em.outputs[0], b.inputs['Emission Strength'])
    return m


def city(rnd):
    Bm = _B()
    walls = ['#2B1B57', '#3A2470', '#24184A', '#432A78']
    wmats = [window_material('win%d' % k, w, k) for k, w in enumerate(walls)]
    neon_cols = ['#FF3FA4', '#00E5FF', '#FFB020', '#7CFF6B', '#FF5A3C']
    neons = [Bm.mat('neon%d' % k, C(c), 0.5, emission=C(c), strength=9.0) for k, c in enumerate(neon_cols)]
    roof = Bm.mat('roof', C('#1A0F38'), 0.8)
    x = -120.0
    while x < 120:
        w = rnd.uniform(3, 7)
        d = rnd.uniform(4, 8)
        y = rnd.uniform(68, 84)
        near_center = abs(x) < 30
        h = rnd.uniform(7, 16) + (3 if near_center else 0)
        base = -22
        Bm.rounded_box('bld', (x + w / 2, y + d / 2, base + h / 2), (w, d, h), 0.05, wmats[rnd.randrange(4)])
        Bm.rounded_box('roof', (x + w / 2, y + d / 2, base + h + 0.2), (w * 0.9, d * 0.9, 0.4), 0.05, roof)
        if rnd.random() < 0.35:
            Bm.tube('antenna', [Vector((x + w * 0.6, y + d / 2, base + h)), Vector((x + w * 0.6, y + d / 2, base + h + rnd.uniform(1.5, 3.5)))], 0.06, roof, order=2)
        if rnd.random() < 0.3:
            bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.6, depth=1.1, location=(x + w * 0.3, y + d / 2, base + h + 0.9))
            bpy.context.active_object.data.materials.append(roof)
        if rnd.random() < 0.5:
            nm = neons[rnd.randrange(len(neons))]
            sh = min(5.5, h * 0.4)
            Bm.rounded_box('neon', (x + w * rnd.uniform(0.2, 0.8), y - 0.3, base + h - sh / 2 - 1), (0.7, 0.3, sh), 0.1, nm)
        if rnd.random() < 0.3:
            nm = neons[rnd.randrange(len(neons))]
            Bm.rounded_box('neonh', (x + w / 2, y - 0.3, base + h * rnd.uniform(0.4, 0.7)), (w * 0.7, 0.3, 0.45), 0.1, nm)
        x += w + rnd.uniform(0.3, 1.5)
    # 街の看板（ビルの上）
    panel = Bm.mat('panel', C('#120A2A'), 0.5)
    sign = Bm.mat('sign', C('#FFE0A8'), 0.4, emission=C('#FFC060'), strength=6.0)
    frame_m = Bm.mat('signframe', C('#FF3FA4'), 0.4, emission=C('#FF3FA4'), strength=6.0)
    bx, by, bz = -25.0, 64.0, -6.2
    Bm.rounded_box('board', (bx, by, bz), (17.0, 0.4, 2.6), 0.1, panel)
    for zz in (-1.3, 1.3):
        Bm.tube('bframe', [Vector((bx - 8.5, by - 0.25, bz + zz)), Vector((bx + 8.5, by - 0.25, bz + zz))], 0.09, frame_m, order=2)
    for xx in (-6, 6):
        Bm.tube('bleg', [Vector((bx + xx, by + 0.3, bz - 1.3)), Vector((bx + xx, by + 0.3, bz - 9))], 0.18, roof, order=2)
    bpy.ops.object.text_add(location=(bx, by - 0.3, bz))
    t = bpy.context.active_object
    t.data.body = 'ARCADE'
    t.data.align_x = 'CENTER'
    t.data.align_y = 'CENTER'
    t.data.size = 1.75
    t.data.extrude = 0.05
    t.rotation_euler = (math.pi / 2, 0, 0)
    t.data.materials.append(sign)
    # ビットコインの まるい看板（ビルの上）
    orange = Bm.mat('coin', C('#F7931A'), 0.4, emission=C('#F7931A'), strength=2.5)
    white = Bm.mat('coinw', C('#FFFFFF'), 0.4, emission=C('#FFFFFF'), strength=6.0)
    cx, cy, cz = 34.0, 74.0, -3.0
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=2.2, depth=0.4, location=(cx, cy, cz), rotation=(math.pi / 2, 0, 0))
    o = bpy.context.active_object
    o.data.materials.append(orange)
    bpy.ops.object.text_add(location=(cx, cy - 0.3, cz))
    t = bpy.context.active_object
    t.data.body = 'B'
    t.data.align_x = 'CENTER'
    t.data.align_y = 'CENTER'
    t.data.size = 2.9
    t.data.extrude = 0.08
    t.rotation_euler = (math.pi / 2, 0, math.radians(-12))
    t.rotation_euler = (math.pi / 2, 0, 0)
    t.data.materials.append(white)
    for dx in (-0.33, 0.33):
        Bm.rounded_box('coinbar', (cx + dx - 0.18, cy - 0.3, cz), (0.2, 0.2, 2.9), 0.05, white)
    Bm.tube('coinpole', [Vector((cx, cy + 0.5, cz - 2.2)), Vector((cx, cy + 0.5, -10))], 0.25, roof, order=2)


def sky():
    m = bpy.data.materials.new('sky')
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    for n in list(N):
        if n.type != 'OUTPUT_MATERIAL':
            N.remove(n)
    out = [n for n in N if n.type == 'OUTPUT_MATERIAL'][0]
    tc = N.new('ShaderNodeTexCoord')
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(tc.outputs['Object'], sep.inputs['Vector'])
    mr = N.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = -30
    mr.inputs['From Max'].default_value = 60
    L.new(sep.outputs['Z'], mr.inputs['Value'])
    cr = N.new('ShaderNodeValToRGB')
    els = cr.color_ramp.elements
    els[0].position = 0.0
    els[0].color = C('#FFC27A')
    els[1].position = 1.0
    els[1].color = C('#140C3C')
    els.new(0.14).color = C('#FF8A6A')
    els.new(0.3).color = C('#C8508A')
    els.new(0.55).color = C('#4A2382')
    L.new(mr.outputs['Result'], cr.inputs['Fac'])
    # 夕日（右）
    mp = N.new('ShaderNodeMapping')
    mp.inputs['Location'].default_value = (-1.0 * 0, 0, 0)
    sun_c = Vector((75, 150, -12))
    vm = N.new('ShaderNodeVectorMath')
    vm.operation = 'DISTANCE'
    vm.inputs[1].default_value = sun_c
    L.new(tc.outputs['Object'], vm.inputs[0])
    sm = N.new('ShaderNodeMapRange')
    sm.inputs['From Min'].default_value = 70
    sm.inputs['From Max'].default_value = 4
    L.new(vm.outputs['Value'], sm.inputs['Value'])
    sp = N.new('ShaderNodeMath')
    sp.operation = 'POWER'
    sp.inputs[1].default_value = 2.5
    L.new(sm.outputs['Result'], sp.inputs[0])
    mix = N.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.blend_type = 'ADD'
    L.new(sp.outputs[0], mix.inputs['Factor'])
    L.new(cr.outputs['Color'], mix.inputs['A'])
    mix.inputs['B'].default_value = (1.0, 0.85, 0.55, 1)
    # 星
    vo = N.new('ShaderNodeTexVoronoi')
    vo.inputs['Scale'].default_value = 0.35
    vo.inputs['Randomness'].default_value = 1.0
    L.new(tc.outputs['Object'], vo.inputs['Vector'])
    smv = N.new('ShaderNodeMapRange')
    smv.inputs['From Min'].default_value = 0.09
    smv.inputs['From Max'].default_value = 0.0
    L.new(vo.outputs['Distance'], smv.inputs['Value'])
    hz = N.new('ShaderNodeMapRange')
    hz.inputs['From Min'].default_value = 15
    hz.inputs['From Max'].default_value = 50
    L.new(sep.outputs['Z'], hz.inputs['Value'])
    sm2 = N.new('ShaderNodeMath')
    sm2.operation = 'MULTIPLY'
    L.new(smv.outputs['Result'], sm2.inputs[0])
    L.new(hz.outputs['Result'], sm2.inputs[1])
    mix2 = N.new('ShaderNodeMix')
    mix2.data_type = 'RGBA'
    mix2.blend_type = 'ADD'
    L.new(sm2.outputs[0], mix2.inputs['Factor'])
    L.new(mix.outputs['Result'], mix2.inputs['A'])
    mix2.inputs['B'].default_value = (1, 1, 1, 1)
    em = N.new('ShaderNodeEmission')
    em.inputs['Strength'].default_value = 1.0
    L.new(mix2.outputs['Result'], em.inputs['Color'])
    L.new(em.outputs[0], out.inputs['Surface'])
    bm = bmesh.new()
    a = bm.verts.new((-400, 150, -80))
    b_ = bm.verts.new((400, 150, -80))
    c = bm.verts.new((400, 150, 160))
    d = bm.verts.new((-400, 150, 160))
    bm.faces.new((a, b_, c, d))
    o = _B().mesh_obj('sky', bm, m, smooth=False)
    o.visible_shadow = False
    # 雲（うすいピンク）
    cloud = bpy.data.materials.new('cloud')
    cloud.use_nodes = True
    cb = cloud.node_tree.nodes.get('Principled BSDF')
    cb.inputs['Base Color'].default_value = C('#FFB0C8')
    cb.inputs['Emission Color'].default_value = C('#FF9AB8')
    cb.inputs['Emission Strength'].default_value = 0.5
    cb.inputs['Roughness'].default_value = 1.0
    rnd = random.Random(5)
    for (x, z, s) in ((-70, 30, 1.0), (-20, 42, 0.7), (40, 26, 0.9), (90, 40, 0.6), (-110, 18, 0.8)):
        for k in range(6):
            _B().sphere('cloud', (x + (k - 2.5) * 7 * s + rnd.uniform(-2, 2), 140, z + rnd.uniform(-2, 3) * s), (8 * s, 2, 3.2 * s), cloud, seg=20, rings=10)


def build(OUT, SIZE, SAMPLES):
    Bm = _B()
    sc = Bm.setup(min(SAMPLES, 40))
    sc.render.film_transparent = False
    # 共通セットの照明は 小さなキャラ用（原点のまわり数m）なので、広い景色では弱める（色の管理・環境光はそのまま）
    for n in ('Key', 'Fill', 'Rim'):
        bpy.data.objects[n].data.energy *= 0.0
    rnd = random.Random(2026)
    lawn = lawn_material()
    terrain(lawn)
    sky()
    city(random.Random(9))
    # 夕日の光（右うしろから）＋ 空の明るさ
    sd = bpy.data.lights.new('Sun', 'SUN')
    sd.energy = 3.2
    sd.color = (1.0, 0.82, 0.62)
    sd.angle = math.radians(3)
    so = bpy.data.objects.new('Sun', sd)
    so.rotation_euler = (math.radians(55), 0, math.radians(125))
    sc.collection.objects.link(so)
    sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.5, 0.75, 1)
    sc.world.node_tree.nodes['Background'].inputs[1].default_value = 1.3

    # 草（3種類の大きさのかたまりを たくさん）
    gm = scenery.grass_materials()
    clumps = [grass_clump('gc%d' % k, gm, 100 + k, s) for k, s in enumerate((0.18, 0.26, 0.34))]
    for k, cl in enumerate(clumps):
        pts = []
        for _ in range(7000 if k < 2 else 2500):
            x = rnd.uniform(-34, 34)
            y = rnd.uniform(-22, CREST_Y + 0.5)
            # 穴の並ぶ まんなかは うすく（すっきり見せる）
            if abs(x) < 14 + rnd.uniform(-2, 2):
                continue
            pts.append((x, y, height(x, y)))
        instancer('gi%d' % k, cl, pts)
    # 花
    for k, col in enumerate(('#FFFFFF', '#FFE27A', '#FF9DB8', '#9FE8FF')):
        f = flower('fl%d' % k, col, k)
        pts = []
        for _ in range(260):
            x = rnd.uniform(-30, 30)
            y = rnd.uniform(-20, CREST_Y)
            # 穴のあたり（まんなか）は少なめ
            if abs(x) < 9 and y < 6 and rnd.random() < 0.7:
                continue
            pts.append((x, y, height(x, y)))
        instancer('fi%d' % k, f, pts)
    # しげみ・木
    leaves = leaf_material('leaves', '#7FD35A', '#2E7A34')
    leaves2 = leaf_material('leaves2', '#9BE06A', '#3F8E3A')
    bark = Bm.mat('bark', C('#6B4226'), 0.8)
    for x, y, s in ((-24, 6, 1.5), (-31, 1, 1.9), (23, 7, 1.4), (30, 2, 2.0), (-17, 12, 1.0), (16, 12.5, 1.1), (-40, 10, 2.2), (40, 9, 2.3)):
        tree(x, y, s, rnd, leaves if rnd.random() < 0.5 else leaves2, bark)
    for k in range(26):
        side = -1 if k % 2 else 1
        x = side * rnd.uniform(13, 30)
        y = rnd.uniform(-14, CREST_Y)
        blob_cluster((x, y, height(x, y) + 0.3), rnd.uniform(0.9, 1.6), leaves2 if k % 3 else leaves, rnd, n=5)
    # さく（丘のてっぺん）
    wood = Bm.mat('wood', C('#F2E6D0'), 0.6)
    x = -40.0
    while x <= 40:
        z = height(x, CREST_Y)
        Bm.rounded_box('post', (x, CREST_Y, z + 0.45), (0.14, 0.14, 1.0), 0.03, wood)
        x += 1.6
    for zz in (0.35, 0.75):
        pts = [Vector((xx, CREST_Y - 0.08, height(xx, CREST_Y) + zz)) for xx in range(-40, 41, 2)]
        Bm.tube('rail', pts, 0.045, wood)
    # 街灯
    metal = Bm.mat('metal', C('#2A2440'), 0.35, metal=0.8)
    glass = Bm.mat('glass', C('#FFE2A0'), 0.2, emission=C('#FFD080'), strength=12.0)
    for x in (-21, -9, 9, 21):
        lamp(x, CREST_Y - 0.6, metal, glass)

    # カメラ
    cam_d = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.location = Vector((0, -28, 13.5))
    target = Vector((0, 6, -3.4))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam_d.lens = 30
    cam_d.shift_y = 0.08
    cam_d.clip_end = 1000
    Bm.render('bg', 1920, 1080)
