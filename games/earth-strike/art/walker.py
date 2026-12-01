"""歩行メカ「ストライダー」：4 本の逆関節の脚＋前にせり出す骨の頭＋大きな光る砲口。高さ約 12m。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/walker.py -- [--preview <dir>]

出力: src/assets/walker.glb（1 メッシュ・1 マテリアル・剛体スキニング）
  - アニメ: walk（1.6 秒ループ、その場で足踏み。1 ループで約 3.2m 進む速さ＝2 m/s に合わせる）/ fire（1.0 秒、0.35 秒で発射）/ die（2.0 秒、最後で止める）
  - 撃つ位置: ノード "muzzle"（砲口の中心、前向き）。弱点にしたければ "core"（背中の光る核、Empty）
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

BODY_Z = 8.2
BODY_C = Vector((0, 0.4, BODY_Z))
LEGS = []
for side, sx in (('L', 1), ('R', -1)):
    for end, y in (('F', -1.0), ('B', 1.9)):
        hip = Vector((sx * 1.55, y, BODY_Z - 0.3))
        knee = Vector((sx * 2.9, y - 1.7, BODY_Z - 3.3))
        ankle = Vector((sx * 3.3, y + 0.9, 2.1))
        toe = Vector((sx * 3.45, y - 0.3, 0.0))
        LEGS.append(dict(n=f'leg_{side}{end}', sx=sx, end=end, hip=hip, knee=knee, ankle=ankle, toe=toe,
                         a=(knee - hip).length, b=(ankle - knee).length, ank_off=ankle - toe))

F = (0, -1, 0)
bones = [
    ('root', None, (0, 0, 0), (0, 1, 0), (0, 0, 1)),
    ('body', 'root', tuple(BODY_C + Vector((0, 1.5, 0))), tuple(BODY_C + Vector((0, -1.5, 0))), (0, 0, 1)),
    ('head', 'body', (0, -1.6, BODY_Z + 0.6), (0, -4.2, BODY_Z + 0.5), (0, 0, 1)),
    ('cannon', 'head', (0, -3.6, BODY_Z + 0.35), (0, -5.0, BODY_Z + 0.3), (0, 0, 1)),
]
for L in LEGS:
    pole = (L['sx'] * 0.3, -1, 0)
    bones += [
        (L['n'] + '_a', 'body', tuple(L['hip']), tuple(L['knee']), pole),
        (L['n'] + '_b', L['n'] + '_a', tuple(L['knee']), tuple(L['ankle']), pole),
        (L['n'] + '_c', L['n'] + '_b', tuple(L['ankle']), tuple(L['toe']), pole),
    ]
    L['pole'] = Vector(pole).normalized()

P = C.Part('walker')


def cell(name, flip=False):
    return lambda t, s: C.cell_uv(name, (1 - t) if flip else t, s)


def reg(region, t0=0, t1=1, rep=1):
    return lambda t, s: C.region_uv(region, s * rep, t0 + (t1 - t0) * t)


# 胴：前後に長い甲殻
C.lathe(P, [(0.0, -1.8), (1.0, -1.6), (1.65, -0.8), (1.85, 0.4), (1.7, 1.6), (1.2, 2.5), (0.0, 2.9)], sides=14,
        center=BODY_C, axis='Y', scale=(1.0, 1, 0.72), uv=reg('ARMOR', 0, 1, 2), bone='body')
# 胴の下の暗い機関部
C.lathe(P, [(0.0, -1.2), (1.2, -0.9), (1.4, 0.6), (1.0, 1.9), (0.0, 2.2)], sides=10,
        center=BODY_C + Vector((0, 0, -0.75)), axis='Y', scale=(1.1, 1, 0.6), uv=reg('SHELL', 0, 1, 2), bone='body')
# 背中の核（光る、弱点にもできる）とまわりの骨の爪
C.lathe(P, [(0.75, 0), (0.7, 0.35), (0.4, 0.6), (0.0, 0.68)], sides=12, center=BODY_C + Vector((0, 0.7, 1.05)), uv=cell('core'), bone='body', close_bottom=False)
for k in range(6):
    a = 2 * math.pi * k / 6
    d = Vector((math.cos(a), math.sin(a), 0))
    b0 = BODY_C + Vector((0, 0.7, 1.0)) + d * 0.7
    C.tube(P, [b0, b0 + d * 0.35 + Vector((0, 0, 0.7)), b0 - d * 0.15 + Vector((0, 0, 1.25))], [(0.2, 0.08), (0.14, 0.06), 0.0], sides=4, uv=cell('bone'), bone='body')
# 背中のとげ（後ろへ）
for j, (x, z, ln) in enumerate([(0.9, 0.7, 2.0), (-0.9, 0.7, 2.0), (0.0, 0.85, 2.6)]):
    b0 = BODY_C + Vector((x, 1.7, z))
    d = Vector((x * 0.25, 1.0, 0.55)).normalized()
    C.tube(P, [b0, b0 + d * ln * 0.5, b0 + d * ln], [(0.32, 0.18), (0.18, 0.1), 0.0], sides=5, uv=cell('bone_tip'), bone='body')

# 頭：前にせり出す骨の甲殻
HC = Vector((0, -3.0, BODY_Z + 0.5))


def head_def(v):
    r = v - HC
    if r.z > 0:
        r.z *= 1.0 + 0.35 * max(0.0, -r.y) / 1.6  # 額が前に張り出す
    else:
        r.z *= 0.8
    return HC + r


C.lathe(P, [(0.0, -1.7), (0.9, -1.62), (1.5, -1.2), (1.75, -0.2), (1.6, 0.8), (1.1, 1.5), (0.0, 1.7)], sides=14,
        center=HC, axis='Y', scale=(1.12, 1, 0.78), uv=reg('ARMOR', 0, 1, 2), bone='head', deform=head_def)
# 首の暗い蛇腹
for k in range(3):
    C.lathe(P, [(0.95 - k * 0.05, -0.18), (1.1 - k * 0.05, 0.0), (0.95 - k * 0.05, 0.18)], sides=10,
            center=Vector((0, -1.25 - k * 0.38, BODY_Z + 0.45)), axis='Y', uv=cell('metal'), bone='head', close_top=False, close_bottom=False)
# 横の光るえら
for sx in (1, -1):
    for k in range(3):
        y = -2.4 - k * 0.45
        C.tube(P, [(sx * 1.78, y, BODY_Z + 0.9), (sx * 1.93, y - 0.08, BODY_Z + 0.45), (sx * 1.82, y - 0.12, BODY_Z - 0.05)],
               [(0.07, 0.05)] * 3, sides=4, uv=cell('acid'), bone='head')
# 小さな目の列（左右 3 つ）
for sx in (1, -1):
    for k, (x, z, r) in enumerate([(0.95, 1.05, 0.16), (1.3, 0.8, 0.12), (1.5, 0.5, 0.09)]):
        c = Vector((sx * x, -4.25 + k * 0.2, BODY_Z + 0.5 + z * 0.8))
        rot = Vector((0, 0, 1)).rotation_difference(Vector((sx * 0.4, -1, 0.3)).normalized())
        C.lathe(P, [(r, 0), (r * 0.8, r * 0.5), (0, r * 0.7)], sides=6, center=c, rot=rot, uv=cell('eye'), bone='head', close_bottom=False)
# 砲口：花びらの縁＋芯
cn_rot = Vector((0, 0, 1)).rotation_difference(Vector((0, -1, -0.05)))
C.lathe(P, [(0.95, 0.0), (1.0, 0.35), (0.85, 0.6), (0.62, 0.5), (0.55, 0.2)], sides=14, center=Vector((0, -4.3, BODY_Z + 0.32)), rot=cn_rot,
        uv=cell('metal'), bone='cannon', close_bottom=False, close_top=False)
C.lathe(P, [(0.6, 0.15), (0.45, 0.42), (0.0, 0.5)], sides=14, center=Vector((0, -4.3, BODY_Z + 0.32)), rot=cn_rot, uv=cell('core'), bone='cannon', close_bottom=False)
for k in range(5):
    a = 2 * math.pi * k / 5 + 0.3
    d = Vector((math.cos(a), 0, math.sin(a)))
    b0 = Vector((0, -4.85, BODY_Z + 0.32)) + d * 0.95
    C.tube(P, [b0, b0 + Vector((0, -0.5, 0)) + d * 0.2, b0 + Vector((0, -0.85, 0)) - d * 0.05], [(0.22, 0.08), (0.15, 0.06), 0.0], sides=4, uv=cell('bone'), bone='cannon', up=(0, -1, 0))

# 脚
for L in LEGS:
    n, hip, knee, ankle, toe, sx = L['n'], L['hip'], L['knee'], L['ankle'], L['toe'], L['sx']
    # 腰の関節
    C.lathe(P, [(0.0, -0.6), (0.62, -0.42), (0.7, 0.0), (0.62, 0.42), (0.0, 0.6)], sides=8, center=hip, rot=Vector((0, 0, 1)).rotation_difference(Vector((sx, 0, 0))),
            uv=cell('metal'), bone=n + '_a')
    dk = knee - hip
    # もも：骨の装甲板（太い）
    C.tube(P, [hip + dk * 0.05, hip + dk * 0.35 + Vector((sx * 0.15, 0, 0.2)), hip + dk * 0.75, knee], [(0.62, 0.48), (0.7, 0.55), (0.5, 0.42), (0.36, 0.32)], sides=6,
           uv=lambda t, s: C.region_uv('ARMOR', s, 0.2 + 0.6 * t), bone=n + '_a')
    # ひざの球と前に出るとげ
    C.lathe(P, [(0.0, -0.45), (0.45, -0.3), (0.5, 0.0), (0.45, 0.3), (0.0, 0.45)], sides=8, center=knee, rot=Vector((0, 0, 1)).rotation_difference(Vector((sx, 0, 0))), uv=cell('metal'), bone=n + '_b')
    C.tube(P, [knee + Vector((0, 0.1, 0.1)), knee + Vector((sx * 0.1, -0.9, 0.5)), knee + Vector((sx * 0.1, -1.5, 1.2))], [(0.28, 0.16), (0.16, 0.1), 0.0], sides=4, uv=cell('bone_tip'), bone=n + '_b')
    # すね：細い暗い軸＋光るピストン
    da = ankle - knee
    C.tube(P, [knee, knee + da * 0.5, ankle], [(0.3, 0.26), (0.24, 0.2), (0.2, 0.18)], sides=6, uv=cell('metal', flip=True), bone=n + '_b')
    perp = da.cross(Vector((sx, 0, 0))).normalized() * 0.32
    C.tube(P, [knee + da * 0.12 + perp, ankle - da * 0.15 + perp], [0.09, 0.09], sides=4, uv=cell('acid_dim'), bone=n + '_b')
    # 足首と 3 本の爪
    C.lathe(P, [(0.0, -0.32), (0.32, -0.2), (0.34, 0.0), (0.32, 0.2), (0.0, 0.32)], sides=6, center=ankle, rot=Vector((0, 0, 1)).rotation_difference(Vector((sx, 0, 0))), uv=cell('metal'), bone=n + '_c')
    dt = toe - ankle
    for k, off in enumerate([Vector((0, -0.55, 0)), Vector((sx * 0.55, 0.15, 0)), Vector((-sx * 0.45, 0.25, 0))]):
        tip = toe + off * (1.4 if k == 0 else 1.0)
        C.tube(P, [ankle, ankle + dt * 0.55 + off * 0.5 + Vector((0, 0, 0.2)), tip + Vector((0, 0, 0.05))], [(0.2, 0.16), (0.15, 0.12), 0.0], sides=4, uv=cell('spine', flip=True), bone=n + '_c')

mesh = P.to_object(MAT, sharp_angle=45, ao=C.ao_height(0.0, 9.0, 0.45, 0.55))
print('[earth] tris', P.tris())
R = C.Rig('walker_rig', bones)
R.bind(mesh)


def empty_on(name, bone, loc):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.parent = R.ob
    e.parent_type = 'BONE'
    e.parent_bone = bone
    e.matrix_world = Matrix.Translation(loc)
    return e


mz = empty_on('muzzle', 'cannon', (0, -4.9, BODY_Z + 0.3))
core = empty_on('core', 'body', BODY_C + Vector((0, 0.7, 1.5)))


def env(t, keys):
    if t <= keys[0][0]:
        return keys[0][1]
    for (t0, v0), (t1, v1) in zip(keys, keys[1:]):
        if t <= t1:
            u = (t - t0) / (t1 - t0) if t1 > t0 else 1
            u = u * u * (3 - 2 * u)
            return v0 + (v1 - v0) * u
    return keys[-1][1]


def body_W(off=(0, 0, 0), pitch_up=0, roll=0, yaw=0):
    c = BODY_C
    return C.mat_t(c + Vector(off)) @ C.mat_r(z=yaw) @ C.mat_r(x=-pitch_up) @ C.mat_r(y=roll) @ C.mat_t(-c)


def make_pose(W, toes, head=(0, 0), recoil=0.0, toe_lift=None):
    poses = {'root': R.rest['root'].copy()}
    poses['body'] = W @ R.rest['body']
    poses['head'] = R.child_of(poses, 'head', C.mat_r(x=head[0], z=head[1]))
    poses['cannon'] = R.child_of(poses, 'cannon', C.mat_t((0, -recoil, 0)))
    W3 = W.to_3x3()
    for L in LEGS:
        n = L['n']
        toe = toes[n]
        lift = (toe_lift or {}).get(n, 0.0)
        ankle = toe + Vector((L['ank_off'].x, L['ank_off'].y + lift * 0.6, L['ank_off'].z - lift * 0.3))
        hip = W @ L['hip']
        pole = W3 @ L['pole']
        knee = C.ik2(hip, ankle, L['a'], L['b'], pole)
        poses[n + '_a'] = C.bone_matrix(hip, knee, pole)
        poses[n + '_b'] = C.bone_matrix(knee, ankle, pole)
        poses[n + '_c'] = C.bone_matrix(ankle, toe, pole)
    return poses


WALK_N = 48
PHASE = {'leg_LF': 0.0, 'leg_RB': 0.08, 'leg_RF': 0.5, 'leg_LB': 0.58}


def walk(f):
    t = f / WALK_N
    S, H, duty = 1.6, 1.3, 0.62
    toes, lifts = {}, {}
    for L in LEGS:
        u = (t + PHASE[L['n']]) % 1.0
        T0 = L['toe']
        if u < duty:
            w = u / duty
            y = T0.y - S + 2 * S * w
            z = 0.0
            lift = 0.0
        else:
            w = (u - duty) / (1 - duty)
            e = w * w * (3 - 2 * w)
            y = T0.y + S - 2 * S * e
            z = H * math.sin(math.pi * w)
            lift = math.sin(math.pi * w)
        toes[L['n']] = Vector((T0.x, y, z))
        lifts[L['n']] = lift
    ph = 2 * math.pi * t
    W = body_W(off=(0.12 * math.sin(ph), 0, -0.25 + 0.22 * math.cos(2 * ph)), pitch_up=1.5 * math.sin(2 * ph), roll=2.5 * math.sin(ph), yaw=2 * math.sin(ph))
    return make_pose(W, toes, head=(-1.5 * math.sin(2 * ph + 0.6), -3 * math.sin(ph)), toe_lift=lifts)


FIRE_N = 30


def fire(f):
    t = f / FIRE_N
    toes = {L['n']: L['toe'].copy() for L in LEGS}
    crouch = env(t, [(0, -0.25), (0.3, -0.8), (0.4, -0.55), (0.6, -0.7), (1, -0.25)])
    pu = env(t, [(0, 0), (0.3, -3), (0.37, 5), (0.55, 2), (1, 0)])
    W = body_W(off=(0, env(t, [(0, 0), (0.35, 0), (0.42, 0.45), (1, 0)]), crouch), pitch_up=pu)
    head = (env(t, [(0, 0), (0.3, -4), (0.36, 8), (0.6, 3), (1, 0)]), 0)
    recoil = env(t, [(0, 0), (0.33, 0), (0.37, 0.9), (0.7, 0.2), (1, 0)])
    return make_pose(W, toes, head=head, recoil=recoil)


DIE_N = 60


def die(f):
    t = f / DIE_N
    toes = {}
    for L in LEGS:
        sp = env(t, [(0, 0), (0.25, 0.3), (0.6, 1.4), (1, 1.6)])
        toes[L['n']] = L['toe'] + Vector((L['sx'] * sp, (-0.6 if L['end'] == 'F' else 0.4) * sp, 0))
    z = env(t, [(0, -0.25), (0.12, 0.2), (0.3, -1.2), (0.55, -4.0), (0.62, -4.6), (0.7, -4.3), (1, -4.4)])
    pu = env(t, [(0, 0), (0.12, 8), (0.55, -22), (0.65, -26), (0.75, -23), (1, -24)])
    roll = env(t, [(0, 0), (0.3, -6), (0.6, 9), (1, 10)])
    W = body_W(off=(0.3 * t, -1.0 * env(t, [(0, 0), (0.6, 1), (1, 1)]), z), pitch_up=pu, roll=roll, yaw=env(t, [(0, 0), (1, 8)]))
    head = (env(t, [(0, 0), (0.12, 14), (0.6, -28), (0.7, -34), (1, -32)]), env(t, [(0, 0), (0.6, 10), (1, 12)]))
    return make_pose(W, toes, head=head, recoil=env(t, [(0, 0), (0.6, 0.6), (1, 0.6)]))


R.clip('walk', WALK_N, walk)
R.clip('fire', FIRE_N, fire)
R.clip('die', DIE_N, die)
out = os.path.join(C.ASSETS, 'walker.glb')
C.export_glb(out, [R.ob, mesh, mz, core], anims=True)

if C.PREVIEW:
    os.makedirs(C.PREVIEW, exist_ok=True)
    C.dusk_lights()
    C.set_emit_strength(MAT, 3)
    bpy.ops.mesh.primitive_plane_add(size=80)
    bpy.context.active_object.data.materials.append(rig.material('asphalt', C.lin('ASPHALT'), 0.85))
    sc = bpy.context.scene
    sc.render.film_transparent = False
    tracks = {t.name: t for t in R.ob.animation_data.nla_tracks}
    for clipn, fr in [('walk', 10), ('fire', 12), ('die', 60)]:
        for n, tr in tracks.items():
            tr.mute = n != clipn
        sc.frame_set(fr)
        cam = rig.frame([mesh], view='three_quarter', margin=1.4)
        cam.location = Vector((16, -22, 9))
        cam.rotation_euler = (Vector((0, 0, 5.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
        cam.data.type = 'PERSP'
        cam.data.lens = 40
        rig.render(os.path.join(C.PREVIEW, f'walker_{clipn}.png'), size=320)
        bpy.data.objects.remove(cam)
