"""地面（歩道・縁石・車道）。横にくり返すタイル 論理 128×56px（描き出し 256×112）。
1 BU = 論理 128px。少し上から見下ろす正投影。昼・夕・夜の3種類。
"""
import math

import bpy
from mathutils import Vector

import rig

TH = math.radians(38)  # 見下ろす角度
S = (11 / 128) / math.sin(TH)  # 歩道の奥行き（画面で 11px）
C = (3 / 128) / math.cos(TH)  # 縁石の高さ（画面で 3px）
EXTRA = 0.25  # 継ぎ目用に右へ余分に描く（BU）


def nodes_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(b.outputs[0], out.inputs[0])
    return m, nt, b


def mnode(nt, op, a, b=None):
    n = nt.nodes.new('ShaderNodeMath')
    n.operation = op
    for i, x in enumerate((a, b)):
        if x is None:
            continue
        if isinstance(x, (int, float)):
            n.inputs[i].default_value = x
        else:
            nt.links.new(x, n.inputs[i])
    return n.outputs[0]


def mix_rgb(nt, fac, a, b):
    n = nt.nodes.new('ShaderNodeMix')
    n.data_type = 'RGBA'
    if isinstance(fac, (int, float)):
        n.inputs['Factor'].default_value = fac
    else:
        nt.links.new(fac, n.inputs['Factor'])
    for key, v in (('A', a), ('B', b)):
        if isinstance(v, tuple):
            n.inputs[key].default_value = v
        else:
            nt.links.new(v, n.inputs[key])
    return n.outputs['Result']


def coords(nt):
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Object'], sep.inputs[0])
    return sep.outputs[0], sep.outputs[1], tc.outputs['Object']


def noise(nt, vec, scale, detail=4):
    n = nt.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = scale
    n.inputs['Detail'].default_value = detail
    nt.links.new(vec, n.inputs['Vector'])
    return n.outputs['Fac']


def sidewalk_mat(base, groove):
    m, nt, b = nodes_mat('sidewalk')
    x, y, vec = coords(nt)
    gx = mnode(nt, 'LESS_THAN', mnode(nt, 'FRACT', mnode(nt, 'MULTIPLY', x, 16)), 0.07)
    gy = mnode(nt, 'LESS_THAN', mnode(nt, 'FRACT', mnode(nt, 'MULTIPLY', y, 1 / (S / 2))), 0.09)
    g = mnode(nt, 'MAXIMUM', gx, gy)
    cell = nt.nodes.new('ShaderNodeCombineXYZ')
    nt.links.new(mnode(nt, 'MODULO', mnode(nt, 'FLOOR', mnode(nt, 'MULTIPLY', x, 16)), 16), cell.inputs[0])
    nt.links.new(mnode(nt, 'FLOOR', mnode(nt, 'MULTIPLY', y, 1 / (S / 2))), cell.inputs[1])
    wn = nt.nodes.new('ShaderNodeTexWhiteNoise')
    nt.links.new(cell.outputs[0], wn.inputs['Vector'])
    tile_col = mix_rgb(nt, mnode(nt, 'MULTIPLY', wn.outputs['Value'], 0.25), base, tuple(c * 0.85 for c in base[:3]) + (1,))
    tile_col = mix_rgb(nt, mnode(nt, 'MULTIPLY', noise(nt, vec, 90), 0.25), tile_col, tuple(c * 0.9 for c in base[:3]) + (1,))
    col = mix_rgb(nt, g, tile_col, groove)
    nt.links.new(col, b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.8
    return m


def road_mat(base, line_w, line_y):
    m, nt, b = nodes_mat('road')
    x, y, vec = coords(nt)
    n1 = noise(nt, vec, 140, 6)
    n2 = noise(nt, vec, 18, 3)
    col = mix_rgb(nt, mnode(nt, 'MULTIPLY', n1, 0.5), base, tuple(c * 1.35 for c in base[:3]) + (1,))
    col = mix_rgb(nt, mnode(nt, 'MULTIPLY', n2, 0.35), col, tuple(c * 0.75 for c in base[:3]) + (1,))
    # 縁石ぞいの白線
    wl = mnode(nt, 'MULTIPLY', mnode(nt, 'LESS_THAN', y, -0.025), mnode(nt, 'GREATER_THAN', y, -0.045))
    col = mix_rgb(nt, wl, col, line_w)
    # 中央の黄色の破線（論理 64px ごと）
    dy = mnode(nt, 'MULTIPLY', mnode(nt, 'LESS_THAN', y, line_y + 0.012), mnode(nt, 'GREATER_THAN', y, line_y - 0.012))
    dx = mnode(nt, 'LESS_THAN', mnode(nt, 'FRACT', mnode(nt, 'MULTIPLY', x, 2)), 0.55)
    dl = mnode(nt, 'MULTIPLY', dy, dx)
    col = mix_rgb(nt, dl, col, rig.hexcolor('#F2C230'))
    nt.links.new(col, b.inputs['Base Color'])
    rough = mnode(nt, 'ADD', mnode(nt, 'MULTIPLY', n2, 0.3), 0.45)
    nt.links.new(rough, b.inputs['Roughness'])
    return m


def plane(name, x0, x1, y0, y1, z, mat):
    me = bpy.data.meshes.new(name)
    me.from_pydata([(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [], [(0, 1, 2, 3)])
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.data.materials.append(mat)
    return o


def build(light):
    night = light == 'night'
    sw = sidewalk_mat(rig.hexcolor('#B9B3A6' if not night else '#59586A'), rig.hexcolor('#6E6A62' if not night else '#2C2C38'))
    rd = road_mat(rig.hexcolor('#3B3E46' if not night else '#22242E'), rig.hexcolor('#E9E9E4' if not night else '#B8BCC8'), -0.21)
    curb = rig.material('curb', rig.hexcolor('#CFCBC2' if not night else '#6C6C7C'), 0.7)
    x0, x1 = -0.2, 1.0 + EXTRA + 0.2
    plane('sidewalk', x0, x1, 0, S + 0.2, 0, sw)
    # 縁石：前の面（少し丸めた箱）
    bpy.ops.mesh.primitive_cube_add(size=1)
    c = bpy.context.active_object
    c.scale = (x1 - x0, 0.03, C)
    bpy.ops.object.transform_apply(scale=True)
    c.location = ((x0 + x1) / 2, 0.015, -C / 2 + 0.001)
    bev = c.modifiers.new('b', 'BEVEL')
    bev.width = 0.006
    bev.segments = 3
    c.data.materials.append(curb)
    plane('road', x0, x1, -0.6, 0.0, -C, rd)
    # 夜：街灯の明かりのたまり（論理 64px ごと）
    if night:
        for i in range(4):
            bpy.ops.object.light_add(type='POINT', location=(i * 0.5 + 0.25, 0.02, 0.18))
            l = bpy.context.active_object
            l.data.energy = 1.2
            l.data.color = (1.0, 0.8, 0.55)
            l.data.shadow_soft_size = 0.05


def apply_light(light):
    sc = bpy.context.scene
    bg = sc.world.node_tree.nodes['Background']
    lights = [o for o in sc.objects if o.type == 'LIGHT']
    if light == 'dusk':
        bg.inputs[0].default_value = (0.55, 0.35, 0.45, 1)
        for o in lights:
            o.data.energy *= 0.7
            o.data.color = (1.0, 0.75, 0.55)
    elif light == 'night':
        bg.inputs[0].default_value = (0.12, 0.16, 0.32, 1)
        bg.inputs[1].default_value = 0.3
        for o in lights:
            o.data.energy *= 0.15


def run(B):
    for light in ('day', 'dusk', 'night'):
        rig.reset(samples=40)
        B.samples(40)
        apply_light(light)
        build(light)
        sc = bpy.context.scene
        W = 1.0 + EXTRA
        w_px, h_px = int(256 * W), 112
        d = bpy.data.cameras.new('Cam')
        cam = bpy.data.objects.new('Cam', d)
        sc.collection.objects.link(cam)
        sc.camera = cam
        d.type = 'ORTHO'
        d.ortho_scale = W
        look = Vector((0, math.cos(TH), -math.sin(TH)))
        up = Vector((0, math.sin(TH), math.cos(TH)))
        v_top = S * math.sin(TH)
        v_c = v_top - (h_px / w_px) * W / 2
        target = Vector((W / 2, 0, 0)) + up * v_c
        cam.location = target - look * 3
        cam.rotation_euler = look.to_track_quat('-Z', 'Y').to_euler()
        sc.render.film_transparent = False
        p = B.render_to(f'ground-{light}', w_px, h_px)
        B.seamless_h(p, 256, w_px - 256)
