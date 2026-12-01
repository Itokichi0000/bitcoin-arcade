"""母船「クレセント」：空をふさぐ三日月形の巨体。角（つの）がプレイヤー側へ伸びる。下面に 5 つの弱点。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/mothership.py -- [--preview <dir>]

出力: src/assets/mothership.glb（アニメなし。全部 alien マテリアル 1 つ）
  ノード（glTF / Three.js の名前）:
  - hull …… 本体（1 メッシュ）
  - wp_0 … wp_4 …… 弱点（下面。ローカル -Y が真下＝外向き）。中に:
      wp_i_core …… 光る芯（撃つ所。当たり判定は半径 WP_RADIUS の球で）
      wp_i_lid  …… ふた（6 枚の花びら wp_i_petal_0..5 の親）。開く＝各花びらを rotation.x に OPEN_ANGLE 足す
                    （簡単にするなら lid.scale を 1→0.01 にしてもよい）
  マテリアル: alien_dim（船体・ふた。emissiveFactor 0.5）と alien（芯だけ。1.0）。
  原点＝三日月の中心。全幅約 150m、厚み約 22m。正面（角の向き）は +Z。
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
IMGS = C.build_alien_atlas()
MAT = C.atlas_material('alien', IMGS)               # 弱点の芯（明るい）
DIM = C.atlas_material('alien_dim', IMGS, 0.5)      # 船体・ふた（エミッシブ半分＝弱点が目立つ）

R0 = 60.0
TH0, TH1 = -125.0, 125.0
WP_RADIUS = 3.2
OPEN_ANGLE = -1.15  # rad。花びらの rotation.x に足す


def arc(th, r=R0):
    a = math.radians(th)
    return Vector((r * math.sin(a), r * math.cos(a), 0))


def thick(f):
    """f: -1..1（角の先 → 中央 → 角の先）で太さ 0..1"""
    return max(0.0, 1 - abs(f) ** 2.2) ** 0.55


def cell(name, flip=False):
    return lambda t, s: C.cell_uv(name, (1 - t) if flip else t, s)


def hull_face_uv(t0, t1, s0, s1):
    """上半分＝骨の装甲、下半分＝黒い殻（すき間が光る）"""
    top = (s0 + s1) / 2 < 0.5
    reg = 'ARMOR' if top else 'SHELL'
    sc = 3.0 if top else 4.0

    def f(t, s):
        return C.region_uv(reg, s * sc, C.tri(t * (10 if top else 14)))
    return [f(t0, s0), f(t0, s1), f(t1, s1), f(t1, s0)]


hull = C.Part('hull')
N = 40
# 断面（r＝外向き、z＝上）。外側は刃のように薄く、内側は丸い。上は骨の装甲、下は黒い殻
SEC = [(1.0, 0.0), (0.72, 0.22), (0.35, 0.42), (-0.05, 0.5), (-0.45, 0.42), (-0.8, 0.25), (-1.0, 0.02),
       (-0.85, -0.25), (-0.5, -0.5), (-0.05, -0.62), (0.4, -0.45), (0.75, -0.2)]
HW, HH = 22.0, 11.0


def section_z(k):
    return 4 * (1 - k)


rings = []
verts = []
for i in range(N + 1):
    f = -1 + 2 * i / N
    th = TH0 + (TH1 - TH0) * i / N
    k = max(0.03, thick(f))
    c = arc(th) + Vector((0, 0, section_z(k)))
    out = arc(th).normalized()
    ring = []
    for r, z in SEC:
        ring.append(len(verts))
        verts.append(c + out * r * HW * k + Vector((0, 0, z * HH * k)))
    rings.append(ring)
faces, uvs = [], []
M = len(SEC)
for i in range(N):
    t0, t1 = i / N, (i + 1) / N
    for j in range(M):
        j2 = (j + 1) % M
        a, b, c2, d = rings[i][j], rings[i][j2], rings[i + 1][j2], rings[i + 1][j]
        faces.append([a, d, c2, b])
        top = SEC[j][1] + SEC[j2][1] > 0
        reg = 'ARMOR' if top else 'SHELL'
        sj, sj2 = j / M * (4 if top else 5), (j + 1) / M * (4 if top else 5)
        tf = 16 if top else 22

        def uv(t, s, reg=reg, tf=tf):
            return C.region_uv(reg, s, C.tri(t * tf))
        uvs.append([uv(t0, sj), uv(t1, sj), uv(t1, sj2), uv(t0, sj2)])
for ring, flip in ((rings[0], False), (rings[-1], True)):
    faces.append(list(reversed(ring)) if not flip else list(ring))
    uvs.append([C.cell_uv('chitin_dark')] * M)
hull.add(verts, faces, uvs)

# 背の稜線（骨の板が並ぶ）
for i in range(2, N - 1, 2):
    f = -1 + 2 * i / N
    th = TH0 + (TH1 - TH0) * i / N
    k = thick(f)
    base = arc(th) + arc(th).normalized() * (-0.05 * HW * k) + Vector((0, 0, section_z(k) + 0.5 * HH * k - 0.3))
    tang = (arc(th + 1) - arc(th - 1)).normalized()
    C.tube(hull, [base - tang * 3 * k, base + Vector((0, 0, 5 * k)) + tang * 1.5 * k, base + tang * 4 * k + Vector((0, 0, 1.5 * k))],
           [(2.2 * k, 0.6 * k), (1.2 * k, 0.4 * k), 0.0], sides=4, uv=cell('bone_tip'), up=(0, 0, 1))

# 内側のふちの光の窓（まばら）
for i in range(2, N - 1, 2):
    f = -1 + 2 * i / N
    th = TH0 + (TH1 - TH0) * i / N
    k = thick(f)
    c = arc(th) + arc(th).normalized() * (-0.97 * HW * k) + Vector((0, 0, section_z(k) + 0.05 * HH * k))
    tang = (arc(th + 1) - arc(th - 1)).normalized()
    C.tube(hull, [c - tang * 1.6 * k, c + tang * 1.6 * k], [(0.5 * k + 0.1, 0.9 * k + 0.1)] * 2, sides=4, uv=cell('acid'), up=(0, 0, 1))

# 中央の塔（脳のようなドーム）
hub_c = arc(0) + Vector((0, 0, 3.5))
C.lathe(hull, [(17, 0), (16, 4), (13, 9), (9, 13), (5, 15.5), (0, 16.3)], sides=20, center=hub_c,
        uv=lambda t, s: C.region_uv('ARMOR', s * 4, t), close_bottom=False)
for k in range(10):
    a = 2 * math.pi * k / 10
    d = Vector((math.cos(a), math.sin(a), 0))
    C.tube(hull, [hub_c + d * 15.2 + Vector((0, 0, 4.5)), hub_c + d * 12.6 + Vector((0, 0, 9.4))], [(0.9, 0.5), (0.6, 0.4)], sides=4, uv=cell('acid'))
# 塔の上のアンテナのとげ
for k in range(5):
    a = 2 * math.pi * k / 5 + 0.3
    d = Vector((math.cos(a), math.sin(a), 0))
    b0 = hub_c + d * 4 + Vector((0, 0, 14.5))
    C.tube(hull, [b0, b0 + d * 3 + Vector((0, 0, 9)), b0 + d * 7 + Vector((0, 0, 15))], [(1.3, 1.0), (0.7, 0.5), 0.0], sides=5, uv=cell('bone_tip'))

# 下面のつらら（光る先）
import random  # noqa: E402
random.seed(7)
for i in range(30):
    f = random.uniform(-0.85, 0.85)
    th = TH0 + (TH1 - TH0) * (f + 1) / 2
    k = thick(f)
    off = random.uniform(-0.75, 0.75) * 19 * k
    base = arc(th, R0 + off) + Vector((0, 0, section_z(k) - 0.55 * HH * k * math.sqrt(max(0, 1 - (off / (19 * k + 1e-3)) ** 2)) + 0.8))
    ln = random.uniform(4, 11) * k
    C.tube(hull, [base, base + Vector((random.uniform(-1, 1), random.uniform(-1, 1), -ln * 0.5)), base + Vector((0, 0, -ln))],
           [(1.2 * k, 0.9 * k), (0.7 * k, 0.5 * k), 0.0], sides=4, uv=cell('bone_tip', flip=True))

hull_ob = hull.to_object(DIM, sharp_angle=40)
print('[earth] tris hull', hull.tris())

# ---------------------------------------------------------------- 弱点
objs = [hull_ob]
WP_TH = [-82, -42, 0, 42, 82]
total = hull.tris()


def make_obj(part, M, mat=None):
    ob = part.to_object(mat or DIM, sharp_angle=40)
    ob.data.transform(M.inverted())
    ob.matrix_world = M
    return ob


def parent_keep(ob, parent):
    mw = ob.matrix_world.copy()
    ob.parent = parent
    ob.matrix_parent_inverse = parent.matrix_world.inverted()
    ob.matrix_world = mw


for i, th in enumerate(WP_TH):
    f = -1 + 2 * (th - TH0) / (TH1 - TH0)
    k = thick(f)
    bottom_z = section_z(k) - 0.6 * HH * k
    c = arc(th) + Vector((0, 0, bottom_z + 0.6))
    tang = (arc(th + 1) - arc(th - 1)).normalized()
    # 弱点のローカル座標：X＝接線、Z＝上（Blender）→ 外向き＝ -Z
    Mw = Matrix((tang, Vector((0, 0, 1)).cross(tang), (0, 0, 1))).transposed().to_4x4()
    Mw.translation = c
    g = bpy.data.objects.new(f'wp_{i}', None)
    bpy.context.scene.collection.objects.link(g)
    g.matrix_world = Mw
    objs.append(g)
    # 受け口（暗い金属の輪、本体の一部として hull に混ぜず、弱点ノードの子に）
    sock = C.Part(f'wp_{i}_socket')
    C.lathe(sock, [(WP_RADIUS * 1.9, 0.9), (WP_RADIUS * 1.75, -0.4), (WP_RADIUS * 1.3, -0.9), (WP_RADIUS * 1.15, -0.3)], sides=16, center=c, uv=cell('metal'), close_top=False, close_bottom=False)
    for k2 in range(8):
        a = 2 * math.pi * k2 / 8
        d = Mw.to_3x3() @ Vector((math.cos(a), math.sin(a), 0))
        C.tube(sock, [c + d * WP_RADIUS * 1.85 + Vector((0, 0, 0.3)), c + d * WP_RADIUS * 2.3 + Vector((0, 0, -0.9)), c + d * WP_RADIUS * 2.0 + Vector((0, 0, -2.4))],
               [(0.7, 0.35), (0.5, 0.25), 0.0], sides=4, uv=cell('bone_tip', flip=True))
    so = make_obj(sock, Mw)
    parent_keep(so, g)
    objs.append(so)
    total += sock.tris()
    # 芯
    core = C.Part(f'wp_{i}_core')
    C.lathe(core, [(0.0, 0.2), (WP_RADIUS * 0.9, 0.0), (WP_RADIUS, -1.0), (WP_RADIUS * 0.75, -2.2), (0.0, -2.8)], sides=14, center=c, uv=cell('core', flip=True))
    co = make_obj(core, Mw, MAT)
    parent_keep(co, g)
    objs.append(co)
    total += core.tris()
    # ふた（花びら 6 枚、つぼみ形に閉じる）
    lid = bpy.data.objects.new(f'wp_{i}_lid', None)
    bpy.context.scene.collection.objects.link(lid)
    lid.matrix_world = Mw
    parent_keep(lid, g)
    objs.append(lid)
    for p in range(6):
        a = 2 * math.pi * p / 6
        radial = Vector((math.cos(a), math.sin(a), 0))
        tl = Vector((-math.sin(a), math.cos(a), 0))
        hinge_l = radial * WP_RADIUS * 1.25
        # 花びらのローカル：原点＝ちょうつがい、X＝接線（回転軸）、Y＝内向き、Z＝上
        Lp = Matrix((tl, -radial, (0, 0, 1))).transposed().to_4x4()
        Lp.translation = hinge_l
        Mp = Mw @ Lp
        pet = C.Part(f'wp_{i}_petal_{p}')
        # ローカルで作ってから世界へ
        lp = [Vector((0, -0.3, 0.2)), Vector((0, WP_RADIUS * 0.45, -1.6)), Vector((0, WP_RADIUS * 1.05, -2.9)), Vector((0, WP_RADIUS * 1.3, -3.2))]
        wp = [Mp @ v for v in lp]
        C.tube(pet, wp, [(WP_RADIUS * 0.72, 0.45), (WP_RADIUS * 0.66, 0.4), (WP_RADIUS * 0.38, 0.3), 0.0], sides=4,
               uv=lambda t, s: C.region_uv('ARMOR', s, 0.3 + 0.5 * t), up=tuple(Mp.to_3x3() @ Vector((0, 0, 1))))
        po = make_obj(pet, Mp)
        parent_keep(po, lid)
        objs.append(po)
        total += pet.tris()

print('[earth] tris', total)
out = os.path.join(C.ASSETS, 'mothership.glb')
C.export_glb(out, objs, anims=False)

if C.PREVIEW:
    os.makedirs(C.PREVIEW, exist_ok=True)
    C.dusk_lights(strength=1)
    C.set_emit_strength(MAT, 3)
    C.set_emit_strength(DIM, 1.5)
    sc = bpy.context.scene
    sc.render.film_transparent = False
    # 2 番目の弱点だけ開いた状態
    for p in range(6):
        ob = bpy.data.objects[f'wp_2_petal_{p}']
        ob.rotation_euler.x += OPEN_ANGLE
    for name, loc, tgt in [('ms_below', (30, -110, -70), (0, 10, 0)), ('ms_top', (90, -120, 60), (0, 0, 0))]:
        cd = bpy.data.cameras.new(name)
        cam = bpy.data.objects.new(name, cd)
        sc.collection.objects.link(cam)
        sc.camera = cam
        cam.location = loc
        cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        cd.lens = 30
        cd.clip_end = 2000
        rig.render(os.path.join(C.PREVIEW, f'{name}.png'), width=480, height=270)
