"""円盤「レンズ」：骨色の分厚いレンズ＋回る 3 枚の刃のひれ＋下面の黄緑の瞳。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/ufo.py -- [--preview <dir>]

出力: src/assets/ufo.glb（1 メッシュ・1 マテリアル・剛体スキニング）
  - ボーン: root / body（ゆれ）/ ring（ひれが回る）/ iris（瞳の脈動）
  - アニメ: idle（2 秒ループ）。直径約 6.4m、原点＝円盤の中心
  - 撃つ位置（瞳の中心）: ノード "muzzle"（body の子の Empty → glTF ではボーンでない Object3D）
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common as C  # noqa: E402
from common import rig  # noqa: E402

rig.reset(engine='CYCLES', samples=24)
MAT = C.atlas_material('alien', C.build_alien_atlas())

bones = [
    ('root', None, (0, 0, -1.2), (0, 0.5, -1.2), (0, 0, 1)),
    ('body', 'root', (0, 0, 0), (0, 0, 1.0), (0, -1, 0)),
    ('ring', 'body', (0, 0, -0.05), (0, 0, 0.6), (0, -1, 0)),
    ('iris', 'body', (0, 0, -0.45), (0, 0, -0.95), (0, -1, 0)),
]
P = C.Part('ufo')


def reg(region, t0, t1, flip=False):
    return lambda t, s: C.region_uv(region, s * (2 if region == 'ARMOR' else 3), t0 + (t1 - t0) * ((1 - t) if flip else t))


def cell(name, flip=False):
    return lambda t, s: C.cell_uv(name, (1 - t) if flip else t, s)


SIDES = 28
# 上のドーム（骨の装甲）
C.lathe(P, [(3.15, -0.02), (3.0, 0.16), (2.5, 0.36), (1.8, 0.55), (1.15, 0.72), (0.75, 0.86), (0.0, 0.92)], sides=SIDES,
        uv=reg('ARMOR', 0.0, 1.0), bone='body', close_bottom=False)
# 下の腹（黒い殻、同心円のすき間が光る）
C.lathe(P, [(0.62, -0.6), (1.0, -0.56), (1.7, -0.48), (2.5, -0.32), (3.0, -0.16), (3.15, -0.02)], sides=SIDES,
        uv=reg('SHELL', 0.15, 0.95), bone='body', close_bottom=False, close_top=False)
# ふちの光の帯
C.lathe(P, [(3.17, -0.07), (3.24, -0.02), (3.17, 0.04)], sides=SIDES, uv=cell('acid'), bone='body', close_top=False, close_bottom=False)
# 瞳（下面中央）：花びらの骨のふち＋芯
C.lathe(P, [(0.66, -0.58), (0.55, -0.72), (0.3, -0.8), (0.0, -0.82)], sides=14, uv=cell('core'), bone='iris', close_bottom=False)
for k in range(7):
    a = 2 * math.pi * k / 7
    d = Vector((math.cos(a), math.sin(a), 0))
    p0 = d * 0.6 + Vector((0, 0, -0.56))
    p1 = d * 0.95 + Vector((0, 0, -0.66))
    p2 = d * 1.15 + Vector((0, 0, -0.6))
    C.tube(P, [p0, p1, p2], [(0.16, 0.05), (0.13, 0.05), 0.0], sides=4, uv=cell('bone'), bone='body', up=(0, 0, 1))
# 上の冠：3 本の光るスリット
for k in range(3):
    a = 2 * math.pi * k / 3 + 0.5
    d = Vector((math.cos(a), math.sin(a), 0))
    C.tube(P, [d * 0.85 + Vector((0, 0, 0.84)), d * 1.6 + Vector((0, 0, 0.62)), d * 2.25 + Vector((0, 0, 0.42))],
           [(0.07, 0.05), (0.08, 0.05), (0.03, 0.03)], sides=4, uv=cell('acid'), bone='body')
# 回るひれ：3 枚の刃（接線方向に流れ、先が少し下がる）
for k in range(3):
    a0 = 2 * math.pi * k / 3
    pts, rad = [], []
    for j in range(6):
        f = j / 5
        a = a0 + f * 1.05
        r = 2.9 + f * 1.25
        pts.append(Vector((math.cos(a) * r, math.sin(a) * r, 0.02 - f * f * 0.35)))
        rad.append(((0.34 * (1 - f) + 0.02), (0.07 * (1 - f) + 0.01)))
    rad[-1] = 0.0
    C.tube(P, pts, rad, sides=4, uv=lambda t, s: C.cell_uv('bone_tip', max(0.0, (t - 0.8) / 0.2) * 0.9, s), bone='ring', up=(0, 0, 1))
    # 付け根の光る節
    C.lathe(P, [(0.0, -0.18), (0.22, -0.1), (0.22, 0.12), (0.0, 0.2)], sides=6,
            center=Vector((math.cos(a0) * 2.95, math.sin(a0) * 2.95, 0.02)), uv=cell('acid'), bone='ring')

mesh = P.to_object(MAT, sharp_angle=50, ao=C.ao_height(-0.9, 0.9, 0.55, 0.7))
print('[earth] tris', P.tris())
R = C.Rig('ufo_rig', bones)
R.bind(mesh)
mz = bpy.data.objects.new('muzzle', None)
bpy.context.scene.collection.objects.link(mz)
mz.parent = R.ob
mz.parent_type = 'BONE'
mz.parent_bone = 'iris'
mz.matrix_world = Matrix.Translation((0, 0, -0.85))

N = 60


def idle(f):
    t = f / N
    ph = 2 * math.pi * t
    poses = {'root': R.rest['root'].copy()}
    W = C.mat_t((0, 0, 0.18 * math.sin(ph))) @ C.mat_r(x=4 * math.sin(ph + 1.0), y=3 * math.sin(2 * ph))
    poses['body'] = W @ R.rest['body']
    poses['ring'] = R.child_of(poses, 'ring', C.mat_r(y=-120 * t))
    s = 1 + 0.12 * math.sin(4 * ph)
    poses['iris'] = R.child_of(poses, 'iris', Matrix.Diagonal((s, 1 + 0.2 * math.sin(4 * ph), s, 1)))
    return poses


R.clip('idle', N, idle)
out = os.path.join(C.ASSETS, 'ufo.glb')
C.export_glb(out, [R.ob, mesh, mz], anims=True)

if C.PREVIEW:
    os.makedirs(C.PREVIEW, exist_ok=True)
    C.dusk_lights()
    C.set_emit_strength(MAT, 3)
    sc = bpy.context.scene
    sc.render.film_transparent = False
    for fr, view, el in [(0, 'three_quarter', 0.3), (15, 'under', -0.5)]:
        sc.frame_set(fr)
        cam = rig.frame([mesh], view='three_quarter', margin=1.5)
        cam.location = Vector((7, -9, 9 * el))
        cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        cam.data.type = 'PERSP'
        cam.data.lens = 40
        rig.render(os.path.join(C.PREVIEW, f'ufo_{view}.png'), size=320)
        bpy.data.objects.remove(cam)
