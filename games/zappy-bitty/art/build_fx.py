"""エフェクトの小さな絵：きらめき（4本の光）・光る輪・ふわっとした煙・羽根。
どれも白～淡い色で描き、ゲーム側で色をつける（tint）。大きさは元のドット絵の2倍の解像度。
"""
import math

import bpy
import bmesh

import rig


def emit(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = color
    b.inputs['Emission Color'].default_value = color
    b.inputs['Emission Strength'].default_value = strength
    return m


def star_mesh(r_out, r_in, points=4, thick=0.0):
    bm = bmesh.new()
    c = bm.verts.new((0, 0, 0))
    ring = []
    for i in range(points * 2):
        a = math.pi / 2 + i * math.pi / points
        r = r_out if i % 2 == 0 else r_in
        ring.append(bm.verts.new((r * math.cos(a), -thick, r * math.sin(a))))
    for i in range(len(ring)):
        bm.faces.new((c, ring[i], ring[(i + 1) % len(ring)]))
    me = bpy.data.meshes.new('star')
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('star', me)
    bpy.context.scene.collection.objects.link(o)
    return o


def run(B):
    PX = B.PX
    # きらめき 24×24（論理 12）：白い4本の光＋中心の玉
    rig.reset(samples=32)
    B.samples(32)
    s = star_mesh(11.5 * PX, 2.0 * PX)
    s.data.materials.append(emit('st', (1, 1, 1, 1), 1.2))
    s2 = star_mesh(6 * PX, 1.6 * PX)
    s2.rotation_euler = (0, math.radians(45), 0)
    s2.location.y = -0.001
    s2.data.materials.append(emit('st2', (1, 1, 1, 1), 1.0))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=2.4 * PX, location=(0, -0.002, 0))
    bpy.ops.object.shade_smooth()
    bpy.context.active_object.data.materials.append(emit('sc', (1, 1, 1, 1), 1.5))
    B.cam_exact(0, 0, 24, 24)
    B.render_to('fx-star', 24, 24)

    # 光る輪 48×48（論理 24）：つややかな白い輪
    rig.reset(samples=32)
    B.samples(32)
    bpy.ops.mesh.primitive_torus_add(major_radius=19 * PX, minor_radius=2.6 * PX, major_segments=64, minor_segments=16,
                                     rotation=(math.radians(90), 0, 0))
    bpy.ops.object.shade_smooth()
    bpy.context.active_object.data.materials.append(rig.material('ring', (1, 1, 1, 1), 0.2, emission=(1, 1, 1, 1), strength=0.6))
    B.cam_exact(0, 0, 48, 48)
    B.render_to('fx-ring', 48, 48)

    # 煙 32×32（論理 16）：ふわっとした白い玉のかたまり
    rig.reset(samples=32)
    B.samples(32)
    import random
    rng = random.Random(3)
    white = rig.material('puff', (0.95, 0.95, 0.95, 1), 0.9)
    wb = white.node_tree.nodes['Principled BSDF']
    wb.inputs['Subsurface Weight'].default_value = 0.6
    for i in range(7):
        rr = rng.uniform(5, 8) * PX
        a = i / 7 * math.tau
        d = 0 if i == 0 else 5 * PX
        bpy.ops.mesh.primitive_uv_sphere_add(radius=rr if i else 8.5 * PX, location=(d * math.cos(a), 0, d * math.sin(a)))
        bpy.ops.object.shade_smooth()
        bpy.context.active_object.data.materials.append(white)
    B.cam_exact(0, 0, 32, 32)
    B.render_to('fx-puff', 32, 32)

    # 羽根 32×16（論理 16×8）：オレンジの羽根（軸＋ふさ）
    rig.reset(samples=32)
    B.samples(32)
    bm = bmesh.new()
    n = 12
    top, bot = [], []
    for i in range(n + 1):
        t = i / n
        x = (-14 + 28 * t) * PX
        w = math.sin(math.pi * min(1, t * 1.1)) * 7.5 * PX * (1 - 0.3 * t)
        bend = math.sin(math.pi * t) * 1.5 * PX
        top.append(bm.verts.new((x, 0, bend + w)))
        bot.append(bm.verts.new((x, 0, bend - w * 0.8)))
    for i in range(n):
        bm.faces.new((bot[i], bot[i + 1], top[i + 1], top[i]))
    me = bpy.data.meshes.new('feather')
    bm.to_mesh(me)
    bm.free()
    f = bpy.data.objects.new('feather', me)
    bpy.context.scene.collection.objects.link(f)
    f.data.materials.append(rig.material('fth', rig.hexcolor('#FF9A1F'), 0.7))
    sol = f.modifiers.new('s', 'SOLIDIFY')
    sol.thickness = 0.8 * PX
    bpy.ops.mesh.primitive_cylinder_add(radius=0.6 * PX, depth=30 * PX, vertices=8, rotation=(0, math.radians(90), 0),
                                        location=(0, -1 * PX, 0.6 * PX))
    bpy.context.active_object.data.materials.append(rig.material('quill', rig.hexcolor('#FFE6BF'), 0.5))
    B.cam_exact(0, 0, 32, 16)
    B.render_to('fx-feather', 32, 16)
