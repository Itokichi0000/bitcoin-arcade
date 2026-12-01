"""コイン（ゲーム内のポイント。₿ ではなく bitty くんの顔を浮き彫りにした金貨）。
8コマの回転を横に並べたスプライトシート（1コマ 32×32、表示は論理 16px）。
"""
import math

import bpy
import numpy as np

import rig


def build(B):
    r = 13 * B.PX
    t = 3.2 * B.PX
    gold = rig.material('gold', rig.hexcolor('#FFC93C'), 0.3, metal=0.85, emission=rig.hexcolor('#FFB020'), strength=0.35)
    dark = rig.material('golddark', rig.hexcolor('#8A4A08'), 0.5, metal=0.6)
    parts = []
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=t, vertices=48, rotation=(math.radians(90), 0, 0))
    c = bpy.context.active_object
    bpy.ops.object.shade_smooth()
    bev = c.modifiers.new('b', 'BEVEL')
    bev.width = 0.9 * B.PX
    bev.segments = 3
    c.data.materials.append(gold)
    parts.append(c)
    for side in (-1, 1):
        # ふちの盛り上がり
        bpy.ops.mesh.primitive_torus_add(major_radius=r * 0.86, minor_radius=0.9 * B.PX, rotation=(math.radians(90), 0, 0),
                                         location=(0, side * t / 2, 0))
        tr = bpy.context.active_object
        bpy.ops.object.shade_smooth()
        tr.data.materials.append(gold)
        parts.append(tr)
        # 顔：まゆ（太い）・目・口
        for sx in (-1, 1):
            bpy.ops.mesh.primitive_cube_add(size=1, location=(sx * 3.6 * B.PX * side, side * t / 2, 3.0 * B.PX))
            br = bpy.context.active_object
            br.scale = (4.6 * B.PX, 1.6 * B.PX, 1.6 * B.PX)
            br.rotation_euler = (0, sx * side * math.radians(-18), 0)
            bv = br.modifiers.new('b', 'BEVEL')
            bv.width = 0.5 * B.PX
            bv.segments = 2
            br.data.materials.append(dark)
            parts.append(br)
            bpy.ops.mesh.primitive_uv_sphere_add(radius=1.5 * B.PX, location=(sx * 3.4 * B.PX * side, side * t / 2, -0.2 * B.PX))
            ey = bpy.context.active_object
            ey.scale = (1, 0.5, 1)
            bpy.ops.object.shade_smooth()
            ey.data.materials.append(dark)
            parts.append(ey)
        bpy.ops.mesh.primitive_torus_add(major_radius=3.2 * B.PX, minor_radius=0.7 * B.PX, rotation=(math.radians(90), 0, 0),
                                         location=(0, side * t / 2, -2.6 * B.PX))
        m = bpy.context.active_object
        # 下半分だけ残す（にっこり）
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='DESELECT')
        bpy.ops.object.mode_set(mode='OBJECT')
        for v in m.data.vertices:
            v.select = (m.matrix_world @ v.co).z > -2.6 * B.PX + 0.2 * B.PX
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.delete(type='VERT')
        bpy.ops.object.mode_set(mode='OBJECT')
        bpy.ops.object.shade_smooth()
        m.data.materials.append(dark)
        parts.append(m)
    piv = bpy.data.objects.new('pivot', None)
    bpy.context.scene.collection.objects.link(piv)
    for p in parts:
        p.parent = piv
    return piv


def run(B):
    rig.reset(samples=48)
    B.samples(48)
    piv = build(B)
    B.cam_exact(0, 0, 32, 32)
    frames = []
    for i in range(8):
        piv.rotation_euler = (0, 0, math.radians(i * 180 / 8))
        bpy.context.view_layer.update()
        p = B.render_to(f'tmp-coin-{i}', 32, 32)
        frames.append(B.load_px(p))
    sheet = np.concatenate(frames, axis=1)
    import os
    B.save_px(os.path.join(B.OUT, 'coin.png'), sheet)
    for i in range(8):
        os.remove(os.path.join(B.OUT, f'tmp-coin-{i}.png'))
