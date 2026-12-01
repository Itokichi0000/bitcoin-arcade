"""月面（ゾーン moon）：遠くの山なみ（far）・手前の岩とクレーター（near）・地面（ground-moon）。
横にくり返すため、山の形は周期的な関数で作り、表面の細かい模様は右に余分に描いてつなぎ目を溶かす。
"""
import math
import random

import bpy
import bmesh

import rig
import build_ground

U = 1 / 720
L = 1.0
EXTRA = 0.12


def grey(name, hexc, rough=0.9, bump=0.6, scale=60.0):
    m = rig.material(name, rig.hexcolor(hexc), rough)
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = scale
    nz.inputs['Detail'].default_value = 8
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = bump
    nt.links.new(nz.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    # 色のむら
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    nt.links.new(nz.outputs['Fac'], mix.inputs['Factor'])
    c = rig.hexcolor(hexc)
    mix.inputs['A'].default_value = tuple(x * 0.7 for x in c[:3]) + (1,)
    mix.inputs['B'].default_value = tuple(min(1, x * 1.2) for x in c[:3]) + (1,)
    nt.links.new(mix.outputs['Result'], b.inputs['Base Color'])
    return m


def ridge(name, heights, z_scale, y, mat, x0=-0.3, x1=1.0 + EXTRA + 0.3, n=360, m=24, depth=0.25):
    """周期的な山なみ：高さの場（手前から奥へ山になる地形）。斜面に光が当たって立体的に見える。"""
    bm = bmesh.new()
    grid = []
    for j in range(m + 1):
        v = j / m
        prof = math.sin(math.pi * min(1.0, v * 1.6)) ** 0.8
        row = []
        for i in range(n + 1):
            x = x0 + (x1 - x0) * i / n
            h = sum(a * (1 - abs(math.sin(math.pi * k * x / L + ph + v * k * 0.4))) for k, a, ph in heights)
            row.append(bm.verts.new((x, y + depth * v, max(0.0, h * prof) * z_scale)))
        grid.append(row)
    for j in range(m):
        for i in range(n):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.data.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = True
    return o


def moon_light():
    sc = bpy.context.scene
    bg = sc.world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.2, 0.22, 0.35, 1)
    bg.inputs[1].default_value = 0.25
    for o in sc.objects:
        if o.type == 'LIGHT':
            o.data.color = (0.92, 0.95, 1.0)
            if o.name == 'Fill':
                o.data.energy *= 0.4


def camera(H):
    sc = bpy.context.scene
    d = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    d.type = 'ORTHO'
    W = L + EXTRA
    d.ortho_scale = W
    cam.location = (W / 2, -3, H * U / 2)
    cam.rotation_euler = (math.radians(90), 0, 0)
    return int(1440 * W), H * 2


def run(B):
    rng = random.Random(42)
    # 遠くの山なみ（2列）
    rig.reset(samples=40)
    B.samples(40)
    moon_light()
    m1 = grey('far1', '#9A9EB3', bump=0.15, scale=8)
    m2 = grey('far2', '#6E7390', bump=0.15, scale=8)
    ridge('r1', [(1, 0.9, 0.3), (2, 0.6, 1.1), (5, 0.25, 2.0), (9, 0.12, 0.5)], 95 * U, 0.3, m2)
    ridge('r2', [(2, 0.7, 2.0), (3, 0.5, 0.2), (7, 0.2, 1.4), (13, 0.08, 0.9)], 60 * U, 0.0, m1)
    w, h = camera(190)
    p = B.render_to('city-moon-far', w, h)
    B.seamless_h(p, 1440, w - 1440)

    # 手前：岩とクレーターの縁
    rig.reset(samples=40)
    B.samples(40)
    moon_light()
    rock = grey('rock', '#A3A6B8', bump=0.8, scale=40)
    dark = grey('rock2', '#7D8197', bump=0.8, scale=40)
    ridge('rim', [(2, 0.8, 0.5), (4, 0.5, 1.7), (11, 0.2, 0.2)], 30 * U, 0.0, dark, depth=0.08)
    objs = []
    for i in range(26):
        x = rng.uniform(0, L)
        r = rng.uniform(6, 22) * U
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=r, location=(x, -0.02, r * 0.4))
        o = bpy.context.active_object
        o.scale = (rng.uniform(1, 1.8), 1, rng.uniform(0.6, 1.0))
        o.rotation_euler = (rng.random(), rng.random(), rng.random())
        dsp = o.modifiers.new('d', 'DISPLACE')
        tex = bpy.data.textures.new('t', 'CLOUDS')
        tex.noise_scale = r * 1.5
        dsp.texture = tex
        dsp.strength = r * 0.5
        bpy.ops.object.shade_smooth()
        o.data.materials.append(rng.choice([rock, dark]))
        objs.append(o)
    # 右端の続き（くり返しの継ぎ目用）に複製
    for o in objs:
        c = o.copy()
        c.location.x += L
        bpy.context.scene.collection.objects.link(c)
        c2 = o.copy()
        c2.location.x -= L
        bpy.context.scene.collection.objects.link(c2)
    w, h = camera(140)
    p = B.render_to('city-moon-near', w, h)
    B.seamless_h(p, 1440, w - 1440)

    # 地面（道路と同じカメラ）
    rig.reset(samples=40)
    B.samples(40)
    moon_light()
    g = grey('regolith', '#B4B6C4', bump=1.0, scale=160)
    # クレーター：ボロノイで凹み
    nt = g.node_tree
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'F1'
    vor.inputs['Scale'].default_value = 6
    # 中心ほど深いお椀（クレーター）＋ふちの盛り上がり
    cr = nt.nodes.new('ShaderNodeMapRange')
    cr.inputs['From Min'].default_value = 0.0
    cr.inputs['From Max'].default_value = 0.32
    cr.inputs['To Min'].default_value = 0.0
    cr.inputs['To Max'].default_value = 1.0
    nt.links.new(vor.outputs['Distance'], cr.inputs['Value'])
    bp2 = nt.nodes.new('ShaderNodeBump')
    bp2.inputs['Strength'].default_value = 1.0
    bp2.inputs['Distance'].default_value = 0.02
    nt.links.new(cr.outputs['Result'], bp2.inputs['Height'])
    b = nt.nodes['Principled BSDF']
    old = [l for l in nt.links if l.to_socket == b.inputs['Normal']][0]
    nt.links.new(old.from_node.outputs['Normal'], bp2.inputs['Normal'])
    nt.links.new(bp2.outputs['Normal'], b.inputs['Normal'])
    x0, x1 = -0.2, 1.0 + build_ground.EXTRA + 0.2
    build_ground.plane('top', x0, x1, -0.6, build_ground.S + 0.3, 0, g)
    sc = bpy.context.scene
    W = 1.0 + build_ground.EXTRA
    w_px, h_px = int(256 * W), 112
    import mathutils
    d = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    d.type = 'ORTHO'
    d.ortho_scale = W
    TH = build_ground.TH
    look = mathutils.Vector((0, math.cos(TH), -math.sin(TH)))
    up = mathutils.Vector((0, math.sin(TH), math.cos(TH)))
    v_top = build_ground.S * math.sin(TH)
    v_c = v_top - (h_px / w_px) * W / 2
    cam.location = mathutils.Vector((W / 2, 0, 0)) + up * v_c - look * 3
    cam.rotation_euler = look.to_track_quat('-Z', 'Y').to_euler()
    sc.render.film_transparent = False
    p = B.render_to('ground-moon', w_px, h_px)
    B.seamless_h(p, 256, w_px - 256)
