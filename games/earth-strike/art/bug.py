"""虫型の宇宙人「スカトラー」（群れ用）と大型個体「スカトラー・ブルート」。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/bug.py -- [--elite] [--preview <dir>]

出力: src/assets/bug.glb（--elite で bug_elite.glb）
  - 1 メッシュ（SkinnedMesh）1 マテリアル、剛体スキニング（パーツごとに 1 ボーン）
  - アニメ: run（0.4 秒ループ）/ attack（0.8 秒ループ可）/ die（1.0 秒、最後の姿勢で止める）
  - その場で動く（ルートモーションなし）。正面＝+Z（glTF）、足もと y=0、体長約 2.6m
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common as C  # noqa: E402
from common import rig  # noqa: E402

ELITE = '--elite' in C.ARGV
NAME = 'bug_elite' if ELITE else 'bug'

rig.reset(engine='CYCLES', samples=24)
imgs = C.build_alien_atlas()
MAT = C.atlas_material('alien', imgs)

# ---------------------------------------------------------------- layout（Blender：正面 -Y、上 +Z）
BODY_C = Vector((0, 0.05, 0.95))
LEG_Y = [-0.5, 0.08, 0.62]
FOOT = {}  # 立ちポーズの足先
LEGS = []
for i, y in enumerate(LEG_Y):
    for side, sx in (('L', 1), ('R', -1)):
        spread = [-0.55, 0.0, 0.55][i]
        hip = Vector((sx * 0.5, y, 0.86))
        cox = Vector((sx * 0.82, y + spread * 0.25, 0.98))
        knee = Vector((sx * 1.18, y + spread * 0.55, 1.28 + (0.08 if i == 0 else 0)))
        foot = Vector((sx * 1.58, y + spread * 1.05, 0.0))
        if ELITE:
            knee.z += 0.12
        pole = Vector((sx * 0.6, spread * 0.3, 1.0)).normalized()
        n = f'leg_{side}{i}'
        LEGS.append(dict(n=n, side=side, sx=sx, i=i, hip=hip, cox=cox, knee=knee, foot=foot, pole=pole,
                         a=(knee - cox).length, b=(foot - knee).length))
        FOOT[n] = foot

UP = (0, 0, 1)
bones = [
    ('root', None, (0, 0, 0), (0, 0.5, 0), UP),
    ('body', 'root', (0, 0.35, 0.95), (0, -0.45, 0.95), UP),
    ('head', 'body', (0, -0.78, 0.93), (0, -1.3, 0.86), UP),
    ('mand_L', 'head', (0.17, -1.22, 0.74), (0.3, -1.68, 0.64), UP),
    ('mand_R', 'head', (-0.17, -1.22, 0.74), (-0.3, -1.68, 0.64), UP),
    ('tail', 'body', (0, 0.85, 0.98), (0, 1.65, 1.1), UP),
    ('crest', 'body', (0, -0.05, 1.32), (0, 0.55, 1.55), UP),
]
for L in LEGS:
    bones += [
        (L['n'] + '_a', 'body', tuple(L['hip']), tuple(L['cox']), tuple(L['pole'])),
        (L['n'] + '_b', L['n'] + '_a', tuple(L['cox']), tuple(L['knee']), tuple(L['pole'])),
        (L['n'] + '_c', L['n'] + '_b', tuple(L['knee']), tuple(L['foot']), tuple(L['pole'])),
    ]

# ---------------------------------------------------------------- mesh
P = C.Part(NAME)
SH = 'ARMOR' if ELITE else 'SHELL'


def shell_uv(t0, t1, region='SHELL'):
    return lambda t, s: C.region_uv(region, 1 - s, t0 + (t1 - t0) * t)


def cell(name, flip=False):
    return lambda t, s: C.cell_uv(name, 1 - t if flip else t, s)


# 殻：前が低く後ろが高い盾。背中に稜線
k = 1.3 if ELITE else 1.12


def cara_def(v):
    x, y, z = v.x, v.y, v.z
    dz = z - BODY_C.z
    if dz < 0:
        dz *= 0.55
    ridge = 0.16 * k * math.exp(-(x * x) / 0.035) * (1 if dz > 0 else 0)
    # 後ろ半分を少し持ち上げる
    lift = 0.12 * max(0, (y - BODY_C.y)) / 0.9
    # ふちを少し下に垂らす（盾の縁）
    edge = -0.08 * (abs(x) / 0.8) ** 3
    return Vector((x * (1.05 if ELITE else 1.0), y, BODY_C.z + dz + ridge + lift + edge))


prof = [(0.0, -0.78), (0.32, -0.7), (0.56, -0.48), (0.7, -0.15), (0.74, 0.2), (0.7, 0.5), (0.56, 0.75), (0.3, 0.92), (0.0, 0.98)]
prof = [(r * k, h) for r, h in prof]
C.lathe(P, prof, sides=12, center=BODY_C, axis='Y', scale=(1, 1, 0.62), uv=shell_uv(0.0, 1.0, SH), bone='body', deform=cara_def)
# 腹（暗い）
C.lathe(P, [(0.0, -0.6), (0.36, -0.45), (0.46, 0.0), (0.4, 0.5), (0.0, 0.7)], sides=8, center=BODY_C + Vector((0, 0, -0.18)),
        axis='Y', scale=(1, 1, 0.55), uv=cell('chitin_dark'), bone='body')

# 頭：くさび形
def head_def(v):
    rel = v - Vector((0, -1.05, 0.86))
    if rel.z > 0:
        rel.z *= 0.8 + 0.6 * max(0, -rel.y) / 0.4   # 眉の張り出し
    return Vector((0, -1.05, 0.86)) + rel


C.lathe(P, [(0.0, -0.32), (0.26, -0.26), (0.38, -0.08), (0.4, 0.1), (0.3, 0.26), (0.0, 0.32)], sides=10,
        center=Vector((0, -1.05, 0.86)), axis='Y', scale=(1.05, 1, 0.62), uv=shell_uv(0.0, 0.3, SH), bone='head', deform=head_def)

# 目：左右 3 つずつ（前の 1 対が大きい）
eyes = [((0.15, -1.33, 0.93), 0.085), ((0.27, -1.27, 0.99), 0.06), ((0.34, -1.17, 1.02), 0.045)]
if ELITE:
    eyes += [((0.08, -1.3, 1.02), 0.04)]
for (x, y, z), r in eyes:
    for sx in (1, -1):
        c = Vector((x * sx, y, z))
        n = (c - Vector((0, -1.0, 0.8))).normalized()
        rot = Vector((0, 0, 1)).rotation_difference(n)
        C.lathe(P, [(r, 0), (r * 0.82, r * 0.55), (0.0, r * 0.75)], sides=6, center=c - n * r * 0.25, axis='Z', rot=rot,
                uv=cell('eye'), bone='head', close_bottom=False)

# 大あご：外へ曲がって先が内向きのかぎ
for sx, bn in ((1, 'mand_L'), (-1, 'mand_R')):
    s = 1.35 if ELITE else 1.0
    pts = [(0.17 * sx, -1.2, 0.74), (0.3 * sx, -1.4, 0.7), (0.36 * sx, -1.58 * s + 0.0, 0.66), (0.28 * sx, -1.72 * s + 0.02, 0.62), (0.12 * sx, -1.78 * s + 0.08, 0.6)]
    C.tube(P, pts, [0.075 * s, 0.07 * s, 0.055 * s, 0.035 * s, 0.0], sides=4, uv=cell('spine'), bone=bn)

# 背中のとげ（後ろへ流れる王冠）
nsp = 7 if ELITE else 5
for j in range(nsp):
    f = j / (nsp - 1)
    y0 = -0.35 + f * 1.05
    ln = (0.55 + 0.45 * math.sin(f * math.pi)) * (1.3 if ELITE else 1.0)
    base = Vector((0, y0, 1.28 + 0.12 * math.sin(f * math.pi) + (0.08 if ELITE else 0)))
    d = Vector((0, 0.75, 1.0)).normalized()
    tip = base + d * ln
    mid = base + d * ln * 0.5 + Vector((0, 0.12, 0))
    C.tube(P, [base - d * 0.12, mid, tip], [(0.09, 0.05), (0.06, 0.035), 0.0], sides=4, uv=cell('bone_tip'), bone='crest', cap_start=False)
    if ELITE and j % 2 == 0:
        for sx in (1, -1):
            b2 = Vector((0.42 * sx, y0, 1.12))
            d2 = Vector((0.7 * sx, 0.4, 0.6)).normalized()
            C.tube(P, [b2 - d2 * 0.08, b2 + d2 * 0.35, b2 + d2 * 0.6], [(0.07, 0.04), 0.035, 0.0], sides=4, uv=cell('bone_tip'), bone='body', cap_start=False)

# しっぽ（腹節）：上に反る
C.lathe(P, [(0.0, 0.0), (0.3, 0.1), (0.42, 0.35), (0.38, 0.6), (0.26, 0.82), (0.12, 0.95), (0.0, 1.0)], sides=10,
        center=Vector((0, 0.8, 0.98)), axis='Y', rot=C.mat_r(x=14).to_quaternion(), scale=(1, 0.85, 0.75),
        uv=shell_uv(0.35, 1.0, SH), bone='tail')

# 脚
for L in LEGS:
    n, hip, cox, knee, foot = L['n'], L['hip'], L['cox'], L['knee'], L['foot']
    th = 1.25 if ELITE else 1.0
    C.tube(P, [hip, (hip + cox) / 2 + Vector((0, 0, 0.04)), cox], [0.11 * th, 0.12 * th, 0.09 * th], sides=5, uv=cell('chitin'), bone=n + '_a')
    dk = (knee - cox)
    C.tube(P, [cox, cox + dk * 0.35 + Vector((0, 0, 0.05)), cox + dk * 0.8, knee], [(0.11 * th, 0.13 * th), (0.14 * th, 0.17 * th), (0.1 * th, 0.12 * th), 0.075 * th], sides=5, uv=cell('chitin'), bone=n + '_b')
    # ひざのとげ
    kd = (dk.normalized() + Vector((0, 0, 0.6))).normalized()
    C.tube(P, [knee - dk.normalized() * 0.1, knee + kd * 0.22 * th], [0.04 * th, 0.0], sides=3, uv=cell('bone_tip'), bone=n + '_b', cap_start=True)
    df = (foot - knee)
    C.tube(P, [knee, knee + df * 0.3 + Vector((L['sx'] * 0.05, 0, 0)), knee + df * 0.8, foot], [(0.08 * th, 0.06 * th), (0.1 * th, 0.07 * th), (0.05 * th, 0.035 * th), 0.0], sides=4, uv=cell('spine', flip=True), bone=n + '_c')

mesh = P.to_object(MAT, sharp_angle=55, ao=C.ao_height(0.0, 1.3, 0.4, 0.5))
print('[earth] tris', P.tris())

R = C.Rig(NAME + '_rig', bones)
R.bind(mesh)


# ---------------------------------------------------------------- poses
def env(t, keys):
    """keys: [(t, v), ...] を smoothstep でつなぐ。"""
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
    Rm = C.mat_r(z=yaw) @ C.mat_r(x=-pitch_up) @ C.mat_r(y=roll)
    return C.mat_t(c + Vector(off)) @ Rm @ C.mat_t(-c)


def make_pose(W, feet, head=(0, 0), mand=10, tail=(0, 0), crest=0):
    poses = {'root': R.rest['root'].copy()}
    poses['body'] = W @ R.rest['body']
    poses['head'] = R.child_of(poses, 'head', C.mat_r(x=head[0], z=head[1]))
    poses['mand_L'] = R.child_of(poses, 'mand_L', C.mat_r(z=mand))
    poses['mand_R'] = R.child_of(poses, 'mand_R', C.mat_r(z=-mand))
    poses['tail'] = R.child_of(poses, 'tail', C.mat_r(x=tail[0], z=tail[1]))
    poses['crest'] = R.child_of(poses, 'crest', C.mat_r(x=crest))
    W3 = W.to_3x3()
    for L in LEGS:
        n = L['n']
        poses[n + '_a'] = R.child_of(poses, n + '_a')
        cox = W @ L['cox']
        pole = W3 @ L['pole']
        foot = feet[n]
        knee = C.ik2(cox, foot, L['a'], L['b'], pole)
        poses[n + '_b'] = C.bone_matrix(cox, knee, pole)
        poses[n + '_c'] = C.bone_matrix(knee, foot, pole)
    return poses


TRIPOD_A = {'leg_L0', 'leg_R1', 'leg_L2'}
RUN_N = 12


def run_pose(f):
    ph = f / RUN_N * 2 * math.pi
    S, H = 0.42, 0.5
    feet = {}
    for L in LEGS:
        u = ((f / RUN_N) + (0 if L['n'] in TRIPOD_A else 0.5)) % 1.0
        F = FOOT[L['n']]
        if u < 0.5:
            w = u / 0.5
            y = F.y - S + 2 * S * w
            z = 0.0
        else:
            w = (u - 0.5) / 0.5
            e = w * w * (3 - 2 * w)
            y = F.y + S - 2 * S * e
            z = H * math.sin(math.pi * w)
        feet[L['n']] = Vector((F.x, y, z))
    W = body_W(off=(0, 0, 0.07 * math.cos(2 * ph) - 0.04), pitch_up=-5 + 2 * math.sin(2 * ph), roll=3.5 * math.sin(ph), yaw=2.5 * math.sin(ph))
    return make_pose(W, feet, head=(4 * math.sin(2 * ph + 1), -3 * math.sin(ph)), mand=14 + 10 * math.sin(2 * ph * 2),
                     tail=(6 * math.sin(2 * ph + 2), 9 * math.sin(ph + 0.5)), crest=3 * math.sin(2 * ph + 0.7))


ATK_N = 24


def attack_pose(f):
    t = f / ATK_N
    pu = env(t, [(0, 0), (0.32, 26), (0.42, 30), (0.52, -16), (0.66, -12), (1.0, 0)])
    lift = env(t, [(0, 0), (0.32, 0.32), (0.45, 0.35), (0.52, -0.05), (0.7, -0.05), (1, 0)])
    lunge = env(t, [(0, 0), (0.32, 0.18), (0.45, 0.2), (0.53, -0.55), (0.7, -0.5), (1, 0)])
    feet = {}
    for L in LEGS:
        F = FOOT[L['n']]
        if L['i'] == 0:
            up = env(t, [(0, 0), (0.3, 1.25), (0.45, 1.35), (0.53, 0.0), (1, 0)])
            fw = env(t, [(0, 0), (0.3, -0.25), (0.45, -0.35), (0.53, -1.0), (0.72, -0.9), (1, 0)])
            feet[L['n']] = Vector((F.x * env(t, [(0, 1), (0.35, 0.75), (0.55, 0.9), (1, 1)]), F.y + fw, up))
        else:
            feet[L['n']] = F.copy()
    W = body_W(off=(0, lunge, lift), pitch_up=pu, roll=0, yaw=env(t, [(0, 0), (0.35, -4), (0.55, 3), (1, 0)]))
    mand = env(t, [(0, 12), (0.3, 42), (0.47, 46), (0.53, -6), (0.65, -4), (1, 12)])
    crest = env(t, [(0, 0), (0.3, 28), (0.5, 30), (0.7, 8), (1, 0)])
    head = (env(t, [(0, 0), (0.32, 18), (0.48, 20), (0.53, -14), (1, 0)]), 0)
    tail = (env(t, [(0, 0), (0.32, 22), (0.53, -10), (1, 0)]), 0)
    return make_pose(W, feet, head=head, mand=mand, tail=tail, crest=crest)


DIE_N = 30


def die_pose(f):
    t = f / DIE_N
    pu = env(t, [(0, 0), (0.15, 28), (0.4, 10), (0.7, 0), (1, 0)])
    roll = env(t, [(0, 0), (0.15, -10), (0.62, 168), (0.75, 176), (0.85, 172), (1, 172)])
    z = env(t, [(0, 0), (0.15, 0.3), (0.4, 0.45), (0.62, -0.32), (0.72, -0.24), (0.82, -0.3), (1, -0.3)])
    x = env(t, [(0, 0), (0.62, -0.55), (1, -0.6)])
    W = body_W(off=(x, 0.1 * t, z), pitch_up=pu, roll=roll, yaw=env(t, [(0, 0), (0.6, 12), (1, 14)]))
    curl = env(t, [(0, 0), (0.12, 0.0), (0.55, 1.0), (1, 1.0)])
    splay = env(t, [(0, 0), (0.12, 1.0), (0.4, 0.4), (0.55, 0.0), (1, 0)])
    feet = {}
    for L in LEGS:
        F = FOOT[L['n']]
        tw = 0.0
        if t > 0.72:
            tw = 0.08 * math.sin((t - 0.72) * 60 + L['i'] * 2 + (0 if L['sx'] > 0 else 1.3)) * (1 - t) / 0.28
        stance = F + Vector((L['sx'] * 0.35 * splay, 0, 0.25 * splay))
        tuck_local = Vector((L['sx'] * (0.95 + tw), L['hip'].y * 0.8 + tw, 0.42 + tw * 3))
        tuck = W @ tuck_local
        feet[L['n']] = stance.lerp(tuck, curl)
    mand = env(t, [(0, 12), (0.15, 50), (0.6, 30), (1, 34)])
    return make_pose(W, feet, head=(env(t, [(0, 0), (0.15, 25), (1, -10)]), 0), mand=mand,
                     tail=(env(t, [(0, 0), (0.15, 30), (0.7, -20), (1, -24)]), 0), crest=env(t, [(0, 0), (0.15, 30), (1, -10)]))


R.clip('run', RUN_N, run_pose)
R.clip('attack', ATK_N, attack_pose)
R.clip('die', DIE_N, die_pose)

out = os.path.join(C.ASSETS, NAME + '.glb')
os.makedirs(C.ASSETS, exist_ok=True)
C.export_glb(out, [R.ob, mesh], anims=True)

# ---------------------------------------------------------------- preview
if C.PREVIEW:
    os.makedirs(C.PREVIEW, exist_ok=True)
    C.dusk_lights()
    C.set_emit_strength(MAT, 3.0)
    bpy.ops.mesh.primitive_plane_add(size=30)
    gnd = bpy.context.active_object
    gnd.data.materials.append(rig.material('asphalt', C.lin('ASPHALT'), 0.85))
    sc = bpy.context.scene
    sc.render.film_transparent = False
    tracks = {t.name: t for t in R.ob.animation_data.nla_tracks}

    def solo(name):
        for n, t in tracks.items():
            t.mute = n != name

    shots = [('run', 3, 'three_quarter'), ('run', 9, 'side'), ('attack', 11, 'three_quarter'), ('die', 30, 'three_quarter')]
    for clipn, fr, view in shots:
        solo(clipn)
        sc.frame_set(fr)
        cam = rig.frame([mesh], view=view, margin=1.6)
        if view == 'three_quarter':
            cam.location = Vector((3.6, -5.2, 2.4)) * (1.25 if ELITE else 1.0)
            cam.rotation_euler = (Vector((0, -0.1, 0.8)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
            cam.data.type = 'PERSP'
            cam.data.lens = 45
        rig.render(os.path.join(C.PREVIEW, f'{NAME}_{clipn}{fr}_{view}.png'), size=320)
        bpy.data.objects.remove(cam)
