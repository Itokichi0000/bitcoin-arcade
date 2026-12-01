"""武器アイテム 3 種：浮かぶ六角のカプセル＋中に武器の形。色で種類がわかる（琥珀＝散弾／赤＝ロケット／水色＝レーザー）。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/pickups.py -- [--preview <dir>]

出力: src/assets/pickup_shotgun.glb / pickup_rocket.glb / pickup_laser.glb
  - 高さ約 1.6m、原点＝カプセルの中心。アニメなし（本体側で y 軸回転＋上下にゆらす）
  - ノード: frame（カプセルの枠）/ icon（中の武器。frame と逆に回すと見やすい）
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common as C  # noqa: E402
from common import mix, rig, srgb  # noqa: E402

KINDS = {'shotgun': 'PICK_SHOTGUN', 'rocket': 'PICK_ROCKET', 'laser': 'PICK_LASER'}


def build_atlas(col):
    W, H = 256, 64
    cells = [('metal_dark', '#1A1918', '#34312C', None, 0.35, 0.85), ('metal', '#6E6A62', '#B8B2A6', None, 0.3, 0.9),
             ('glow', col, '#FFFFFF', col, 0.3, 0.0), ('glow_dim', col, col, col, 0.4, 0.0),
             ('white', '#E8E2D6', '#FFFFFF', '#FFFFFF', 0.3, 0.0), ('paint', col, col, None, 0.35, 0.2),
             ('black', '#080808', '#141414', None, 0.5, 0.2), ('bone', 'BONE', 'BONE_SHADE', None, 0.5, 0.0)]
    b = np.zeros((H, W, 3), np.float32)
    e = np.zeros((H, W, 3), np.float32)
    o = np.zeros((H, W, 3), np.float32)
    o[..., 0] = 1
    idx = {}
    for i, (n, c0, c1, ec, r, m) in enumerate(cells):
        x = i * 32
        g = np.linspace(1, 0, H, dtype=np.float32)[:, None].repeat(32, 1)
        b[:, x:x + 32] = mix(srgb(c1), srgb(c0), 1 - g)  # 上＝c1
        if ec:
            e[:, x:x + 32] = srgb(ec) * (0.55 if n == 'glow_dim' else 1.0)
        o[:, x:x + 32, 1] = r
        o[:, x:x + 32, 2] = m
        idx[n] = i
    return idx, (C.to_image('pk_base', b), C.to_image('pk_emit', e), C.to_image('pk_orm', o, colorspace='Non-Color'))


def build(kind):
    rig.reset(engine='CYCLES', samples=24)
    C._ALIEN_MAT.clear()
    idx, imgs = build_atlas(KINDS[kind])
    MAT = C.atlas_material('pickup_' + kind, imgs)

    def cell(n, flip=False):
        i = idx[n]
        return lambda t, s: ((i + 0.2 + 0.6 * s) / 8, 0.1 + 0.8 * ((1 - t) if flip else t))

    fr = C.Part('frame')
    # 上下の六角リング
    for z, sgn in ((0.78, 1), (-0.78, -1)):
        C.lathe(fr, [(0.62, z - 0.07 * sgn), (0.66, z), (0.62, z + 0.07 * sgn), (0.5, z + 0.07 * sgn), (0.5, z - 0.07 * sgn)], sides=6, uv=cell('metal_dark'), close_top=False, close_bottom=False)
        C.lathe(fr, [(0.5, z), (0.0, z + 0.16 * sgn)] if sgn > 0 else [(0.0, z + 0.16 * sgn), (0.5, z)], sides=6, uv=cell('metal'), close_top=False, close_bottom=False)
        C.lathe(fr, [(0.665, z - 0.02), (0.68, z), (0.665, z + 0.02)], sides=6, uv=cell('glow'), close_top=False, close_bottom=False)
    # 3 本の細い柱（暗い金属。中の武器を隠さない）
    for k in range(3):
        a = 2 * math.pi * k / 3 + math.pi / 6
        p = Vector((math.cos(a), math.sin(a), 0)) * 0.6
        C.tube(fr, [p + Vector((0, 0, -0.74)), p + Vector((0, 0, 0.74))], [(0.03, 0.03)] * 2, sides=4, uv=cell('metal_dark'))
    # 中心のぼんやりした光の芯（裏返しにしない小さな八面体）
    C.lathe(fr, [(0.0, -0.2), (0.16, 0.0), (0.0, 0.2)], sides=6, center=Vector((0, 0, -0.62)), uv=cell('glow'))

    ic = C.Part('icon')
    if kind == 'shotgun':
        # 3 本の銃身が扇に開く＋太い機関部
        C.box(ic, (0, 0.18, 0), (0.22, 0.4, 0.2), uv=lambda fi, k: cell('metal_dark')(0.5, 0.5))
        for k, ang in enumerate((-20, 0, 20)):
            d = Vector((math.sin(math.radians(ang)), -1, 0)).normalized()
            p0 = Vector((0, 0, 0.0))
            C.tube(ic, [p0, p0 + d * 0.62], [0.065, 0.07], sides=6, uv=cell('paint'))
            C.lathe(ic, [(0.06, 0), (0.06, 0.05)], sides=6, center=p0 + d * 0.62, rot=Vector((0, 0, 1)).rotation_difference(d), uv=cell('glow'))
        C.tube(ic, [(0, 0.35, -0.02), (0, 0.55, -0.16)], [(0.08, 0.06), (0.1, 0.07)], sides=4, uv=cell('paint'))
        # 散る粒（光る小さな玉 5 つ）
        for k in range(5):
            a = math.radians(-30 + k * 15)
            c = Vector((math.sin(a) * 0.95, -math.cos(a) * 0.95 + 0.2, 0.05 * ((k % 2) * 2 - 1)))
            C.lathe(ic, [(0.0, -0.05), (0.05, 0.0), (0.0, 0.05)], sides=4, center=c, uv=cell('glow'))
        ic.v = [(x, y + 0.32, z) for (x, y, z) in ic.v]  # 中心へ寄せる
        icon_rot = (math.radians(90), 0, math.radians(90))
    elif kind == 'rocket':
        C.lathe(ic, [(0.0, -0.55), (0.1, -0.5), (0.12, -0.3), (0.12, 0.25), (0.09, 0.4), (0.0, 0.62)], sides=8, uv=cell('paint'))
        C.lathe(ic, [(0.122, 0.12), (0.125, 0.2)], sides=8, uv=cell('white'), close_top=False, close_bottom=False)
        for k in range(4):
            a = 2 * math.pi * k / 4 + math.pi / 4
            d = Vector((math.cos(a), math.sin(a), 0))
            C.tube(ic, [d * 0.1 + Vector((0, 0, -0.3)), d * 0.28 + Vector((0, 0, -0.52))], [(0.09, 0.012), (0.04, 0.012)], sides=4, uv=cell('metal_dark'), up=(0, 0, 1))
        C.lathe(ic, [(0.08, -0.55), (0.11, -0.66), (0.0, -0.78)], sides=8, uv=cell('glow'), close_bottom=False)
        icon_rot = (0, math.radians(35), 0)
    else:  # laser
        C.lathe(ic, [(0.0, -0.62), (0.16, -0.25), (0.18, 0.0), (0.16, 0.25), (0.0, 0.62)], sides=6, uv=cell('glow'))
        for z in (-0.32, 0.0, 0.32):
            C.lathe(ic, [(0.24, z - 0.04), (0.27, z), (0.24, z + 0.04), (0.2, z)], sides=6, uv=cell('metal'), close_top=False, close_bottom=False)
        for k in range(3):
            a = 2 * math.pi * k / 3
            d = Vector((math.cos(a), math.sin(a), 0))
            C.tube(ic, [d * 0.27 + Vector((0, 0, -0.32)), d * 0.32, d * 0.27 + Vector((0, 0, 0.32))], [0.02, 0.025, 0.02], sides=4, uv=cell('metal_dark'))
        icon_rot = (0, math.radians(25), 0)

    fo = fr.to_object(MAT, sharp_angle=40)
    io = ic.to_object(MAT, sharp_angle=40)
    io.rotation_mode = 'ZYX'
    io.rotation_euler = icon_rot
    io.scale = (1.3, 1.3, 1.3)
    print('[earth] tris', kind, fr.tris() + ic.tris())
    root = bpy.data.objects.new('pickup_' + kind, None)
    bpy.context.scene.collection.objects.link(root)
    fo.parent = root
    io.parent = root
    out = os.path.join(C.ASSETS, f'pickup_{kind}.glb')
    C.export_glb(out, [root, fo, io], anims=False)
    if C.PREVIEW:
        os.makedirs(C.PREVIEW, exist_ok=True)
        C.dusk_lights()
        C.set_emit_strength(MAT, 3)
        bpy.context.scene.render.film_transparent = False
        cam = rig.frame([fo, io], view='three_quarter', margin=1.4)
        rig.render(os.path.join(C.PREVIEW, f'pickup_{kind}.png'), size=256)


for k in KINDS:
    build(k)
