"""美術方針のラフ（1 枚絵）。大通りの奥に沈む夕日、逆光の街、群れで走ってくるスカトラー、空をふさぐ母船の影。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/rough.py -- --out <png>
（bug.glb を先に作っておく）
"""
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import common as C  # noqa: E402
from common import rig  # noqa: E402

OUT = C.arg('--out', '/tmp/rough.png')
random.seed(3)
sc = rig.reset(engine='CYCLES', samples=28)
sc.render.film_transparent = False

# 空：天頂の墨緑 → 酸化血 → 錆 → 残り火 → 地平線の光
w = sc.world
nt = w.node_tree
nt.nodes.clear()
tc = nt.nodes.new('ShaderNodeTexCoord')
sep = nt.nodes.new('ShaderNodeSeparateXYZ')
ramp = nt.nodes.new('ShaderNodeValToRGB')
bg = nt.nodes.new('ShaderNodeBackground')
out = nt.nodes.new('ShaderNodeOutputWorld')
nt.links.new(tc.outputs['Generated'], sep.inputs[0])
nt.links.new(sep.outputs['Z'], ramp.inputs[0])
nt.links.new(ramp.outputs[0], bg.inputs[0])
nt.links.new(bg.outputs[0], out.inputs[0])
cr = ramp.color_ramp
stops = [(0.0, 'SHADOW_TEAL'), (0.47, 'FOG'), (0.505, 'SKY_GLOW'), (0.53, 'SKY_EMBER'), (0.6, 'SKY_RUST'), (0.72, 'SKY_OXBLOOD'), (1.0, 'SKY_ZENITH')]
cr.elements[0].position, cr.elements[0].color = stops[0][0], C.lin(stops[0][1])
cr.elements[1].position, cr.elements[1].color = stops[-1][0], C.lin(stops[-1][1])
for p, c in stops[1:-1]:
    e = cr.elements.new(p)
    e.color = C.lin(c)
bg.inputs[1].default_value = 1.6

C.dusk_lights(world=False)
for o in bpy.data.objects:
    if o.type == 'LIGHT' and o.name == 'Sun':
        o.rotation_euler = (math.radians(84), 0, math.radians(180))
        o.data.energy = 5
    if o.type == 'LIGHT' and o.name == 'Front':
        o.data.energy = 60
        o.data.color = tuple(C.lin('#5E8C88')[:3])


def mat_emit(name, col, s):
    m = rig.material(name, C.lin('#000000'), 0.5, 0, C.lin(col), s)
    return m


concrete = rig.material('concrete', C.lin('CONCRETE'), 0.85)
asphalt = rig.material('asphalt', C.lin('ASPHALT'), 0.55)


def windows_mat(seed):
    m = bpy.data.materials.new(f'win{seed}')
    m.use_nodes = True
    t = m.node_tree
    b = t.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = C.lin('CONCRETE')
    b.inputs['Roughness'].default_value = 0.8
    br = t.nodes.new('ShaderNodeTexBrick')
    br.inputs['Scale'].default_value = 1.0
    br.inputs['Color1'].default_value = C.lin('WINDOW_WARM')
    br.inputs['Color2'].default_value = C.lin('SODIUM')
    br.inputs['Mortar'].default_value = (0, 0, 0, 1)
    br.inputs['Mortar Size'].default_value = 0.35
    br.inputs['Brick Width'].default_value = 1.6
    br.inputs['Row Height'].default_value = 3.2
    br.offset = 0
    noise = t.nodes.new('ShaderNodeTexWhiteNoise')
    tc = t.nodes.new('ShaderNodeTexCoord')
    geo = t.nodes.new('ShaderNodeNewGeometry')
    sp = t.nodes.new('ShaderNodeSeparateXYZ')
    t.links.new(geo.outputs['Position'], sp.inputs[0])
    add = t.nodes.new('ShaderNodeMath')
    t.links.new(sp.outputs['X'], add.inputs[0])
    t.links.new(sp.outputs['Y'], add.inputs[1])
    cb = t.nodes.new('ShaderNodeCombineXYZ')
    t.links.new(add.outputs[0], cb.inputs['X'])
    t.links.new(sp.outputs['Z'], cb.inputs['Y'])
    t.links.new(cb.outputs[0], br.inputs['Vector'])
    mul = t.nodes.new('ShaderNodeMix')
    mul.data_type = 'RGBA'
    mul.blend_type = 'MULTIPLY'
    mul.inputs['Factor'].default_value = 1
    t.links.new(br.outputs['Color'], mul.inputs[6])
    gt = t.nodes.new('ShaderNodeMath')
    gt.operation = 'GREATER_THAN'
    gt.inputs[1].default_value = 0.72
    t.links.new(br.outputs['Fac'], noise.inputs['Vector'])
    t.links.new(noise.outputs['Value'], gt.inputs[0])
    t.links.new(gt.outputs[0], mul.inputs[7])
    t.links.new(mul.outputs[2], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 2.5
    return m


# 道と歩道
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 120, 0))
road = bpy.context.active_object
road.scale = (18, 300, 1)
road.data.materials.append(asphalt)
for sx in (1, -1):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(sx * 12, 120, 0.1))
    s = bpy.context.active_object
    s.scale = (6, 300, 0.2)
    s.data.materials.append(concrete)

# ビル（四角くまっすぐ＝人間側）
wm = [windows_mat(i) for i in range(3)]
y = -5
i = 0
while y < 260:
    for sx in (1, -1):
        h = random.uniform(14, 60) * (1.0 if y < 150 else 1.4)
        wdt = random.uniform(10, 18)
        d = random.uniform(10, 16)
        bpy.ops.mesh.primitive_cube_add(size=1, location=(sx * (17 + d / 2), y + wdt / 2, h / 2))
        b = bpy.context.active_object
        b.scale = (d, wdt, h)
        b.data.materials.append(wm[i % 3])
        i += 1
        if random.random() < 0.35:
            # 壊れたビル：上が斜めに欠けている
            b.rotation_euler = (0, math.radians(random.uniform(-6, 6)) * sx, 0)
    y += random.uniform(12, 20)

# ナトリウム灯
lamp_m = mat_emit('sodium', 'SODIUM', 25)
for yy in range(0, 200, 22):
    for sx in (1, -1):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.12, depth=8, location=(sx * 10, yy, 4))
        bpy.context.active_object.data.materials.append(concrete)
        bpy.ops.mesh.primitive_cube_add(size=1, location=(sx * 9, yy, 8))
        g = bpy.context.active_object
        g.scale = (1.4, 0.4, 0.2)
        g.data.materials.append(lamp_m)
        L = bpy.data.lights.new('lamp', 'POINT')
        L.energy = 700
        L.color = tuple(C.lin('SODIUM')[:3])
        L.shadow_soft_size = 0.6
        lo = bpy.data.objects.new('lamp', L)
        lo.location = (sx * 8.5, yy, 7.4)
        sc.collection.objects.link(lo)

# ネオン看板（BTC 橙と赤橙）
for yy, sx, col in [(30, 1, 'BTC'), (55, -1, 'NEON_RED'), (90, 1, 'NEON_YELLOW'), (120, -1, 'BTC')]:
    bpy.ops.mesh.primitive_cube_add(size=1, location=(sx * 16.6, yy, 12))
    n = bpy.context.active_object
    n.scale = (0.3, 6, 1.6)
    n.data.materials.append(mat_emit('neon' + col, col, 8))

# 母船の影（空をふさぐ三日月）
alien = C.atlas_material('alien', C.build_alien_atlas(), 4.0)
bpy.ops.mesh.primitive_torus_add(major_radius=90, minor_radius=16, major_segments=48, minor_segments=12, location=(-10, 250, 105))
ms = bpy.context.active_object
ms.scale = (1.0, 0.6, 0.18)
ms.rotation_euler = (math.radians(8), 0, math.radians(20))
ms.data.materials.append(rig.material('ms', C.lin('#1A1612'), 0.6))
for k in range(9):
    a = math.radians(-60 + k * 15)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=4.5, location=(-10 + math.cos(a) * 90, 250 + math.sin(a) * 54 * 0.9, 100))
    bpy.context.active_object.data.materials.append(mat_emit('acidlight', 'ACID', 12))

# 虫の群れ（bug.glb を読み込んで複製）
bpy.ops.import_scene.gltf(filepath=os.path.join(C.ASSETS, 'bug.glb'))
arm = [o for o in bpy.context.selected_objects if o.type == 'ARMATURE'][0]
mesh = [o for o in bpy.context.selected_objects if o.type == 'MESH'][0]
for m in mesh.data.materials:
    C.set_emit_strength(m, 4.0) if m.node_tree.nodes.get('Principled BSDF') else None
act = bpy.data.actions.get('run')
positions = [(random.uniform(-9, 9), random.uniform(14, 70)) for _ in range(26)]
positions.sort(key=lambda p: p[1])
for j, (x, yy) in enumerate(positions):
    a2 = arm.copy()
    a2.animation_data_create()
    a2.animation_data.action = act
    if hasattr(a2.animation_data, 'action_slot') and act.slots:
        a2.animation_data.action_slot = act.slots[0]
    a2.animation_data.action_extrapolation = 'HOLD'
    # 各個体で走りの位相をずらす
    for tr in list(a2.animation_data.nla_tracks):
        a2.animation_data.nla_tracks.remove(tr)
    sc.collection.objects.link(a2)
    m2 = mesh.copy()
    m2.parent = a2
    m2.modifiers['Armature'].object = a2 if 'Armature' in m2.modifiers else None
    sc.collection.objects.link(m2)
    a2.location = (x, yy, 0)
    a2.rotation_euler = (0, 0, math.radians(random.uniform(-15, 15)))
    a2.scale = (1, 1, 1)
arm.hide_render = True
mesh.hide_render = True
sc.frame_set(4)

# カメラ：人の目の高さ、少しあおり
cd = bpy.data.cameras.new('cam')
cd.lens = 24
cam = bpy.data.objects.new('cam', cd)
sc.collection.objects.link(cam)
sc.camera = cam
cam.location = (1.5, -6, 2.4)
cam.rotation_euler = (math.radians(96), 0, math.radians(-3))
cd.clip_end = 2000
sc.view_settings.view_transform = 'AgX'
sc.view_settings.look = 'AgX - Punchy'
rig.render(OUT, width=960, height=540)
