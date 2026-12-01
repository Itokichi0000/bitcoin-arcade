"""ピタッと bitty の絵（Blender 5.0、ヘッドレス）。

実行（リポジトリのルートで）:
  nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
      --python games/bitty-freeze/art/build.py -- [out_dir] [--only oni,props,bg] [--scale 0.5] [--samples 32]

out_dir（既定は $TMPDIR/bitty-freeze-art）に透過PNGを書き出す。WebP への変換と配置は art/export.sh。

- インフレおに（ふうせんのように ふくらんだ むらさきの おに）：
  back（うしろむきで数える）/ turn（ふりむき途中の横顔）/ front（こっちを見る）/ peek（ちらっと見る）/
  angry（みーつけた）/ dizzy（タッチされた）
- 小物：ちょうちん（消えている／ともっている）、ちょうちんの柱、スタートの旗
- 背景：夕やけの街・丘・木・石だたみの道（1920×1080、空ごと）
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = os.path.join(os.environ.get('TMPDIR', '/tmp'), 'bitty-freeze-art')
ONLY = None
SCALE = 1.0
SAMPLES = 40
i = 0
while i < len(argv):
    a = argv[i]
    if a == '--only':
        ONLY = set(argv[i + 1].split(','))
        i += 2
    elif a == '--scale':
        SCALE = float(argv[i + 1])
        i += 2
    elif a == '--samples':
        SAMPLES = int(argv[i + 1])
        i += 2
    else:
        OUT = a
        i += 1
os.makedirs(OUT, exist_ok=True)

H = rig.hexcolor
TAU = math.pi * 2


def want(name):
    return ONLY is None or name in ONLY or any(name.startswith(o) for o in ONLY)


# ---------------------------------------------------------------- 部品

def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def smooth(o):
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def sphere(name, loc, scale, mat, seg=64, rings=32):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = scale
    smooth(o)
    o.data.materials.append(mat)
    return o


def curve_obj(name, pts, bevel, mat, radii=None, closed=False, res=16, caps=True):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.resolution_u = res
    cu.bevel_depth = bevel
    cu.bevel_resolution = 6
    cu.use_fill_caps = caps
    sp = cu.splines.new('NURBS')
    sp.points.add(len(pts) - 1)
    for k, p in enumerate(pts):
        sp.points[k].co = (p[0], p[1], p[2], 1)
        if radii:
            sp.points[k].radius = radii[k]
    sp.use_endpoint_u = True
    sp.order_u = min(4, len(pts))
    sp.use_cyclic_u = closed
    o = bpy.data.objects.new(name, cu)
    cu.materials.append(mat)
    return link(o)


def flat_shape(name, pts2d, depth, mat, bevel=0.0):
    """XZ 平面の2Dの形（-Y を向く）を厚み depth で押し出す"""
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '2D'
    cu.fill_mode = 'BOTH'
    cu.extrude = depth
    cu.bevel_depth = bevel
    cu.bevel_resolution = 3
    sp = cu.splines.new('POLY')
    sp.points.add(len(pts2d) - 1)
    for k, (x, y) in enumerate(pts2d):
        sp.points[k].co = (x, y, 0, 1)
    sp.use_cyclic_u = True
    o = bpy.data.objects.new(name, cu)
    if mat:
        cu.materials.append(mat)
    o.rotation_euler = (math.pi / 2, 0, 0)  # 曲線の XY → 世界の XZ、表が -Y
    return link(o)


def text_obj(name, body, size, depth, mat):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = depth
    cu.bevel_depth = depth * 0.4
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.materials.append(mat)
    o = bpy.data.objects.new(name, cu)
    o.rotation_euler = (math.pi / 2, 0, 0)
    return link(o)


def to_mesh(o):
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.ops.object.convert(target='MESH')
    return bpy.context.active_object


def parent(objs, root):
    for o in objs:
        o.parent = root


def mat_balloon(name, color, coat=0.8):
    m = rig.material(name, color, rough=0.32)
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = 0.06
    b.inputs['Subsurface Weight'].default_value = 0.25
    b.inputs['Subsurface Radius'].default_value = (0.9, 0.35, 1.0)
    b.inputs['Subsurface Scale'].default_value = 0.25
    return m


def mat_gloss(name, color, rough=0.25, coat=0.5):
    m = rig.material(name, color, rough=rough)
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = 0.08
    return m


def star_pts(r1, r2, n=5, rot=math.pi / 2):
    pts = []
    for k in range(n * 2):
        a = rot + k * math.pi / n
        r = r1 if k % 2 == 0 else r2
        pts.append((math.cos(a) * r, math.sin(a) * r))
    return pts


# ---------------------------------------------------------------- インフレおに

BODY_C = Vector((0, 0, 2.25))
BODY_S = Vector((2.0, 1.82, 2.05))


def on_body(d, push=0.0):
    """体（だ円体）の表面の点と法線。d は方向"""
    d = Vector(d).normalized()
    # だ円体の表面：中心 + S*u（u は単位ベクトル）。d の向きの点を求める
    u = Vector((d.x / BODY_S.x, d.y / BODY_S.y, d.z / BODY_S.z))
    u.normalize()
    p = BODY_C + Vector((u.x * BODY_S.x, u.y * BODY_S.y, u.z * BODY_S.z))
    n = Vector((u.x / BODY_S.x, u.y / BODY_S.y, u.z / BODY_S.z)).normalized()
    return p + n * push, n


MOUTHS = {
    # (2D の点, 体の上の向き)
    'grin': ([(0.78 * t, 0.16 * t * t + 0.02) for t in [x / 10 for x in range(-10, 11)]]
             + [(0.78 * t, 0.42 * t * t - 0.38) for t in [x / 10 for x in range(10, -11, -1)]]),
    'smirk': ([(0.5 * t, 0.1 * t * t + 0.06 * t) for t in [x / 8 for x in range(-8, 9)]]
              + [(0.5 * t, 0.26 * t * t - 0.2 + 0.06 * t) for t in [x / 8 for x in range(8, -9, -1)]]),
    'shout': [(0.62 * math.cos(a) * (1 + 0.12 * math.sin(a)), 0.5 * math.sin(a) - 0.12) for a in [k / 32 * TAU for k in range(32)]],
    'o': [(0.3 * math.cos(a) + 0.03 * math.sin(3 * a), 0.36 * math.sin(a) - 0.05) for a in [k / 32 * TAU for k in range(32)]],
    'wavy': [(0.42 * math.cos(a), (0.24 + 0.05 * math.cos(5 * a)) * math.sin(a) - 0.05) for a in [k / 40 * TAU for k in range(40)]],
}


def build_oni(pose):
    """pose: back / turn / front / peek / angry / dizzy。根元の Empty を返す（-Y が おにの まえ）"""
    angry = pose == 'angry'
    dizzy = pose == 'dizzy'
    col_body = H('#E0336F') if angry else H('#8B45F0')
    col_dark = H('#9E1648') if angry else H('#5A22B8')
    m_body = mat_balloon('oni_body', col_body)
    m_limb = mat_balloon('oni_limb', col_dark, coat=0.5)
    m_belly = mat_balloon('oni_belly', H('#FFC7DA') if angry else H('#E4D2FF'), coat=0.4)
    m_horn = mat_gloss('oni_horn', H('#FFC23A'), rough=0.3, coat=0.7)
    m_white = mat_gloss('eye_white', H('#FFFFFF'), rough=0.15, coat=0.9)
    m_pupil = mat_gloss('pupil', H('#E0122E') if angry else H('#1A0B2E'), rough=0.1, coat=1.0)
    m_ink = mat_gloss('ink', H('#22093F'), rough=0.4, coat=0.2)
    m_mouth = rig.material('mouth', H('#4A0620'), rough=0.6)
    m_tongue = mat_gloss('tongue', H('#FF6F93'), rough=0.35)
    m_fang = mat_gloss('fang', H('#FFFDF5'), rough=0.2, coat=0.8)
    m_arrow = mat_gloss('arrow', H('#FF3D57'), rough=0.25, coat=0.9)
    m_tag = mat_gloss('tag', H('#FF5C7A'), rough=0.45, coat=0.3)
    m_tagw = rig.material('tagw', H('#FFFFFF'), rough=0.5)
    m_str = rig.material('string', H('#F4E6C8'), rough=0.8)
    m_cheek = rig.material('cheek', H('#FF5C9A'), rough=0.6)
    m_star = mat_gloss('star', H('#FFD84A'), rough=0.25, coat=0.8)
    m_star.node_tree.nodes['Principled BSDF'].inputs['Emission Color'].default_value = H('#FFB020')
    m_star.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 0.6

    objs = []
    root = bpy.data.objects.new('oni_root', None)
    link(root)

    sx = 1.0
    sz = 1.0
    if angry:
        sx, sz = 1.04, 1.04  # ぷんぷんで ふくらむ
    if dizzy:
        sx, sz = 1.05, 0.93  # ぺしゃっと
    BODY_S.x, BODY_S.y, BODY_S.z = 2.0 * sx, 1.82 * sx, 2.05 * sz
    BODY_C.z = 0.38 + BODY_S.z * 0.92

    # 体
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=1, location=BODY_C)
    body = bpy.context.active_object
    body.name = 'body'
    body.scale = BODY_S
    bpy.ops.object.transform_apply(scale=True)
    # 下を少し ふくらませて ふうせんらしい しずく形に
    for v in body.data.vertices:
        z = (v.co.z) / BODY_S.z
        if z < 0:
            k = 1 + 0.06 * (-z)
            v.co.x *= k
            v.co.y *= k
        else:
            k = 1 - 0.05 * z * z
            v.co.x *= k
            v.co.y *= k
    smooth(body)
    body.data.materials.append(m_body)
    objs.append(body)

    face = pose not in ('back',)
    # おなか（明るい だ円）
    bp, bn = on_body((0, -1, -0.8), push=-0.72)
    belly = sphere('belly', bp, (1.38 * sx, 0.95, 1.05 * sz), m_belly)
    objs.append(belly)
    # 口（くりぬき）
    mouth_kind = {'front': 'grin', 'peek': 'smirk', 'turn': 'o', 'angry': 'shout', 'dizzy': 'wavy'}.get(pose)
    if mouth_kind:
        p, n = on_body((0, -1, 0.1 if mouth_kind != 'shout' else 0.04))
        cutter = flat_shape('mouth_cut', MOUTHS[mouth_kind], 1.2, None)
        cutter = to_mesh(cutter)
        cutter.location = p + Vector((0, 0.6, -0.12))
        cutter.location.y -= 0.0
        bpy.context.view_layer.update()
        for tgt in (body, belly):
            mod = tgt.modifiers.new('mouth', 'BOOLEAN')
            mod.operation = 'DIFFERENCE'
            mod.solver = 'EXACT'
            mod.object = cutter
        cutter.hide_render = True
        cutter.hide_viewport = True
        # 口の中
        inner = sphere('mouth_in', p + Vector((0, 0.55, -0.18)), (0.9, 0.5, 0.65), m_mouth)
        objs.append(inner)
        if mouth_kind in ('shout', 'wavy', 'o'):
            objs.append(sphere('tongue', p + Vector((0, 0.18, -0.55 if mouth_kind == 'shout' else -0.38)),
                               (0.36 if mouth_kind == 'shout' else 0.22, 0.3, 0.2), m_tongue))
        # きば
        if mouth_kind in ('grin', 'shout', 'smirk'):
            fy = {'grin': 0.0, 'shout': 0.28, 'smirk': 0.04}[mouth_kind]
            fx = {'grin': 0.36, 'shout': 0.3, 'smirk': 0.24}[mouth_kind]
            fl = {'grin': 0.22, 'shout': 0.3, 'smirk': 0.16}[mouth_kind]
            for s in (-1, 1):
                bpy.ops.mesh.primitive_cone_add(vertices=24, radius1=0.1, radius2=0.0, depth=fl,
                                                location=p + Vector((s * fx, 0.03, -0.12 + fy - fl / 2)))
                f = bpy.context.active_object
                f.rotation_euler = (math.pi, 0, 0)
                smooth(f)
                f.data.materials.append(m_fang)
                objs.append(f)
        for tgt in (body, belly):
            bpy.ops.object.select_all(action='DESELECT')
            tgt.select_set(True)
            bpy.context.view_layer.objects.active = tgt
            bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
            bpy.ops.object.modifier_apply(modifier='mouth')
            bpy.ops.object.shade_auto_smooth(angle=math.radians(50))

    ap, an = on_body((0, -1, -0.7), push=0.0)
    arrow = flat_shape('arrow', [(0, 0.5), (0.4, 0.06), (0.15, 0.06), (0.15, -0.42), (-0.15, -0.42), (-0.15, 0.06), (-0.4, 0.06)],
                       0.05, m_arrow, bevel=0.03)
    arrow.location = Vector((0, bp.y - 0.95 + 0.06, bp.z - 0.12))
    arrow.rotation_euler = (math.pi / 2 - 0.08, 0, 0)
    arrow.scale = (1.1, 1.1, 1.0)
    objs.append(arrow)
    if dizzy:
        # しぼんで ↑が ↓に（ねだんが さがる）
        arrow.rotation_euler = (math.pi / 2 - 0.12, math.pi, 0)
        arrow.location.y -= 0.0
        arrow.location.z -= 0.0

    # つの
    for s in (-1, 1):
        hp, hn = on_body((s * 0.42, -0.05, 0.9), push=-0.15)
        tip = hp + Vector((s * 0.55, -0.05, 1.05))
        mid = hp + Vector((s * 0.12, -0.05, 0.62))
        h = curve_obj(f'horn{s}', [hp, mid, tip + Vector((-s * 0.08, 0, -0.1)), tip], 0.36, m_horn, radii=[1.0, 0.8, 0.35, 0.02])
        objs.append(h)
        # つのの わ（ねもと）
        bpy.ops.mesh.primitive_torus_add(major_radius=0.33, minor_radius=0.08, location=hp + Vector((s * 0.03, 0, 0.14)))
        ring = bpy.context.active_object
        ring.rotation_euler = (0, -s * 0.35, 0)
        smooth(ring)
        ring.data.materials.append(m_horn)
        objs.append(ring)

    # ねふだ（%）を右のつのから さげる
    hp, _ = on_body((0.42, -0.05, 0.9), push=-0.15)
    hook = hp + Vector((0.42, -0.1, 0.62))
    tag_c = hook + Vector((0.55, -0.15, -0.75))
    s_str = curve_obj('tag_str', [hook, hook + Vector((0.3, -0.12, -0.15)), tag_c + Vector((0, 0, 0.42))], 0.025, m_str)
    objs.append(s_str)
    tag = flat_shape('tag', [(-0.32, 0.18), (0, 0.45), (0.32, 0.18), (0.32, -0.48), (-0.32, -0.48)], 0.06, m_tag, bevel=0.025)
    tag.location = tag_c
    tag.rotation_euler = (math.pi / 2, 0, -0.25)
    objs.append(tag)
    pct = text_obj('pct', '%', 0.58, 0.02, m_tagw)
    pct.location = tag_c + Vector((0.01, -0.07, -0.12))
    pct.rotation_euler = (math.pi / 2, 0, -0.25)
    objs.append(pct)
    hole = sphere('tag_hole', tag_c + Vector((-0.06, -0.06, 0.26)), (0.06, 0.06, 0.06), m_str, 16, 8)
    objs.append(hole)

    # ふうせんの むすび目（せなかの下）＋ くるんとした ひも
    kp, kn = on_body((0, 0.8, -0.55), push=0.02)
    knot = sphere('knot', kp, (0.22, 0.2, 0.2), m_body, 32, 16)
    objs.append(knot)
    bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=0.32, radius2=0.12, depth=0.28, location=kp + kn * 0.22)
    lip = bpy.context.active_object
    lip.rotation_mode = 'QUATERNION'
    lip.rotation_quaternion = (-kn).to_track_quat('-Z', 'Y')
    smooth(lip)
    lip.data.materials.append(m_body)
    objs.append(lip)
    sp = kp + kn * 0.36
    tail = [sp + Vector((0.3 * math.sin(t * 6.0) * (1 - t * 0.4), 0.1 + t * 0.35, -0.75 * t + 0.2 * math.cos(t * 6.0) - 0.2)) for t in [k / 14 for k in range(15)]]
    objs.append(curve_obj('tail', tail, 0.03, m_str))

    # 目・まゆ・ほっぺ
    if face:
        look = {'front': Vector((-0.42, 0, -0.05)), 'peek': Vector((0.45, 0, -0.05)), 'turn': Vector((0, 0, 0.05)),
                'angry': Vector((-0.48, 0, -0.08)), 'dizzy': Vector((0, 0, 0))}[pose]
        for s in (-1, 1):
            ep, en = on_body((s * 0.36, -1, 0.58), push=-0.12)
            er = 0.56 if pose != 'turn' else 0.62
            eye = sphere(f'eye{s}', ep, (er, er * (0.42 if dizzy else 0.55), er * 1.13), m_white)
            eye.rotation_mode = 'QUATERNION'
            eye.rotation_quaternion = (-en).to_track_quat('-Y', 'Z')
            objs.append(eye)
            front = ep + (-en) * 0 + Vector((0, -er * 0.5, 0))
            if dizzy:
                sp = [front + Vector((math.cos(a) * (0.03 + a * 0.042) * s, -0.1 + 0.006 * a, math.sin(a) * (0.03 + a * 0.042) * 1.1))
                      for a in [k * 0.3 for k in range(36)]]
                objs.append(curve_obj(f'spiral{s}', sp, 0.042, m_ink))
            else:
                pr = 0.27 if pose != 'turn' else 0.22
                pc = front + Vector((look.x * er, -0.03, look.z * er + (0.05 if angry else 0)))
                pu = sphere(f'pupil{s}', pc, (pr, 0.1, pr * 1.1), m_pupil, 32, 16)
                objs.append(pu)
                hl = sphere(f'hl{s}', pc + Vector((-0.09, -0.09, 0.1)), (0.075, 0.04, 0.075),
                            rig.material('hl', H('#FFFFFF'), emission=H('#FFFFFF'), strength=2.0), 16, 8)
                objs.append(hl)
                if angry:
                    # まぶた（上が かくれて こわい目）
                    lid = sphere(f'lid{s}', ep + Vector((s * 0.05, -0.04, 0.42)), (er * 1.08, er * 0.62, er * 0.55), m_body, 48, 24)
                    lid.rotation_euler = (0, -s * 0.38, 0)
                    objs.append(lid)
            # まゆ
            by = ep + Vector((0, -0.25, er * 1.25))
            if angry:
                bpts = [by + Vector((s * 0.62, 0.05, 0.32)), by + Vector((s * 0.25, -0.04, 0.05)), by + Vector((-s * 0.12, -0.02, -0.2))]
            elif dizzy:
                bpts = [by + Vector((s * 0.55, 0.05, -0.05)), by + Vector((s * 0.2, -0.04, 0.12)), by + Vector((-s * 0.1, -0.02, 0.0))]
            elif pose == 'turn':
                bpts = [by + Vector((s * 0.55, 0.05, 0.12)), by + Vector((s * 0.2, -0.04, 0.28)), by + Vector((-s * 0.12, -0.02, 0.18))]
            else:
                bpts = [by + Vector((s * 0.62, 0.05, 0.22)), by + Vector((s * 0.25, -0.04, 0.12)), by + Vector((-s * 0.1, -0.02, -0.04))]
            bpts = [on_body(q - BODY_C, push=0.09)[0] for q in bpts]
            objs.append(curve_obj(f'brow{s}', bpts, 0.11, m_ink, radii=[0.6, 1.0, 0.8]))
            # ほっぺ
            cp, cn = on_body((s * 0.66, -1, 0.16), push=-0.04)
            ch = sphere(f'cheek{s}', cp, (0.26, 0.06, 0.15), m_cheek, 24, 12)
            ch.rotation_mode = 'QUATERNION'
            ch.rotation_quaternion = (-cn).to_track_quat('-Y', 'Z')
            objs.append(ch)

    # 足
    for s in (-1, 1):
        f = sphere(f'foot{s}', (s * 0.92, -0.35, 0.26), (0.55, 0.72, 0.3), m_limb, 48, 24)
        objs.append(f)

    # うで（肩 → ひじ → 手）
    def arm(s, elbow, hand, fist=False, point=False):
        sh, sn = on_body((s * 1, 0, 0.12), push=-0.25)
        a = curve_obj(f'arm{s}', [sh, sh.lerp(elbow, 0.5) + Vector((0, 0, 0.1)), elbow, hand], 0.3, m_limb, radii=[1.1, 1.0, 0.95, 0.9])
        objs.append(a)
        hs = sphere(f'hand{s}', hand, (0.42, 0.38, 0.4) if not fist else (0.4, 0.4, 0.4), m_limb, 48, 24)
        objs.append(hs)
        d = (hand - elbow).normalized()
        if point:
            objs.append(curve_obj(f'finger{s}', [hand + d * 0.2, hand + d * 0.45, hand + d * 0.7], 0.12, m_limb))
        else:
            # おやゆび
            th = hand + Vector((-s * 0.05, -0.25, 0.25))
            objs.append(sphere(f'thumb{s}', th, (0.16, 0.16, 0.2), m_limb, 24, 12))

    if pose == 'back' or pose == 'peek':
        for s in (-1, 1):
            if pose == 'peek':
                arm(s, Vector((s * 2.5, -0.2, 1.8)), Vector((s * 2.2, -0.75, 1.05)))
            else:
                arm(s, Vector((s * 2.6, -0.7, 3.55)), Vector((s * 0.65, -1.95, 3.2)))
    elif pose == 'turn':
        for s in (-1, 1):
            arm(s, Vector((s * 2.55, -0.4, 1.75)), Vector((s * 2.3, -0.9, 1.05)))
    elif pose == 'front':
        for s in (-1, 1):
            arm(s, Vector((s * 2.7, -0.25, 1.9)), Vector((s * 1.95, -0.9, 1.35)))  # こしに手
    elif pose == 'angry':
        arm(-1, Vector((-2.35, -1.2, 2.5)), Vector((-2.2, -2.2, 2.85)), point=True)  # bitty を ゆびさす
        arm(1, Vector((2.5, -0.3, 2.9)), Vector((2.2, -0.5, 4.0)), fist=True)  # こぶしを ふりあげる
    elif pose == 'dizzy':
        for s in (-1, 1):
            arm(s, Vector((s * 2.35, -0.5, 1.45)), Vector((s * 2.4, -0.95, 0.6)))
        # あたまの上を まわる ほし
        for k in range(3):
            a = k / 3 * TAU + 0.4
            st = flat_shape(f'star{k}', star_pts(0.32, 0.14), 0.08, m_star, bevel=0.03)
            st.location = (math.cos(a) * 1.6, math.sin(a) * 0.9 - 0.3, BODY_C.z + BODY_S.z + 0.75 + 0.18 * math.sin(a * 2))
            st.rotation_euler = (math.pi / 2, 0, 0.3 * k)
            objs.append(st)

    parent(objs, root)
    rot = {'back': 180, 'peek': -118, 'turn': -62}.get(pose, 0)
    root.rotation_euler = (0, 0, math.radians(rot))
    # 正面は bitty（左）のほうへ 少し むく
    if pose in ('front', 'angry', 'dizzy'):
        root.rotation_euler = (0, 0, math.radians(-12))
    return root, objs


ONI_W, ONI_H, ONI_FOOT = 520, 600, 569  # art.ts と同じ（足もと y=569）
PX_PER_UNIT = 88  # 1 単位 = 88px（体の はば 約 400px）


def oni_camera():
    """全ポーズで同じ大きさ・同じ足もとになるよう、固定の箱で rig.frame する"""
    ortho = ONI_H / PX_PER_UNIT
    cz = (ONI_FOOT - ONI_H / 2) / PX_PER_UNIT  # 足もと（z=0）が下から 31px
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, cz))
    box = bpy.context.active_object
    box.scale = (0.5, 0.5, ortho)
    box.hide_render = True
    cam = rig.frame([box], view='front', margin=1.0)
    # rig の 'front' は少し上から。足もとが ずれないよう 中心を合わせなおす
    return cam


def render_oni():
    for pose in ('back', 'turn', 'front', 'peek', 'angry', 'dizzy'):
        if not want('oni_' + pose) and not want('oni'):
            continue
        rig.reset(samples=SAMPLES)
        build_oni(pose)
        oni_camera()
        rig.render(os.path.join(OUT, f'oni_{pose}.png'), width=int(ONI_W * SCALE), height=int(ONI_H * SCALE))


# ---------------------------------------------------------------- 小物

def build_lantern(lit):
    m_paper = rig.material('paper', H('#FF7A1A') if lit else H('#B8471A'), rough=0.55)
    b = m_paper.node_tree.nodes['Principled BSDF']
    b.inputs['Subsurface Weight'].default_value = 0.6
    b.inputs['Subsurface Radius'].default_value = (1.0, 0.5, 0.2)
    if lit:
        b.inputs['Emission Color'].default_value = H('#FF8A2A')
        b.inputs['Emission Strength'].default_value = 1.3
    m_cap = mat_gloss('cap', H('#2A1608'), rough=0.35, coat=0.6)
    m_rib = rig.material('rib', H('#7A2E08'), rough=0.6)
    m_mark = rig.material('mark', H('#3A0E04'), rough=0.5)
    objs = []
    body = sphere('lantern', (0, 0, 0), (0.62, 0.62, 0.8), m_paper, 64, 32)
    objs.append(body)
    for k in range(-3, 4):
        z = k * 0.2
        r = math.sqrt(max(0.0, 1 - (z / 0.8) ** 2)) * 0.625
        bpy.ops.mesh.primitive_torus_add(major_radius=r, minor_radius=0.012, location=(0, 0, z))
        t = bpy.context.active_object
        t.data.materials.append(m_rib)
        smooth(t)
        objs.append(t)
    for z, s in ((0.72, 1), (-0.72, -1)):
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.36, depth=0.16, location=(0, 0, z + s * 0.03))
        c = bpy.context.active_object
        c.data.materials.append(m_cap)
        bpy.ops.object.modifier_add(type='BEVEL')
        c.modifiers['Bevel'].width = 0.03
        c.modifiers['Bevel'].segments = 3
        smooth(c)
        objs.append(c)
    mk = text_obj('btc', '₿', 0.62, 0.015, m_mark)
    mk.location = (0, -0.6, -0.02)
    bpy.ops.object.select_all(action='DESELECT')
    mk = to_mesh(mk)
    sw = mk.modifiers.new('sw', 'SHRINKWRAP')
    sw.target = body
    sw.offset = 0.03
    objs.append(mk)
    # つりひも
    objs.append(curve_obj('hang', [(0, 0, 0.8), (0, 0, 1.0), (0, 0, 1.25)], 0.025, m_cap))
    # ふさ
    objs.append(curve_obj('tassel', [(0, 0, -0.8), (0, 0, -0.95), (0, 0, -1.15)], 0.05, m_rib, radii=[0.6, 1, 1.4]))
    if lit:
        L = bpy.data.lights.new('in', 'POINT')
        L.energy = 12
        L.color = (1, 0.7, 0.35)
        L.shadow_soft_size = 0.2
        lo = bpy.data.objects.new('in', L)
        lo.location = (0, 0, 0)
        link(lo)
    return objs


def build_post():
    m_wood = rig.material('wood', H('#5A3418'), rough=0.7)
    m_wood2 = rig.material('wood2', H('#7A4A22'), rough=0.6)
    objs = []
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1.8))
    p = bpy.context.active_object
    p.scale = (0.16, 0.16, 3.6)
    bpy.ops.object.modifier_add(type='BEVEL')
    p.modifiers['Bevel'].width = 0.04
    p.modifiers['Bevel'].segments = 3
    p.data.materials.append(m_wood)
    objs.append(p)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 3.55))
    a = bpy.context.active_object
    a.scale = (1.0, 0.2, 0.18)
    bpy.ops.object.modifier_add(type='BEVEL')
    a.modifiers['Bevel'].width = 0.05
    a.modifiers['Bevel'].segments = 3
    a.data.materials.append(m_wood2)
    objs.append(a)
    # 台石
    m_stone = rig.material('stone', H('#9A8B7E'), rough=0.85)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.1))
    s = bpy.context.active_object
    s.scale = (0.42, 0.42, 0.2)
    bpy.ops.object.modifier_add(type='BEVEL')
    s.modifiers['Bevel'].width = 0.05
    s.data.materials.append(m_stone)
    objs.append(s)
    return objs


def build_flag():
    m_pole = mat_gloss('pole', H('#F4F4F4'), rough=0.3)
    m_cloth = rig.material('cloth', H('#F7931A'), rough=0.6)
    m_cloth.node_tree.nodes['Principled BSDF'].inputs['Sheen Weight'].default_value = 0.4
    m_gold = mat_gloss('gold', H('#FFC23A'), rough=0.25, coat=0.6)
    m_w = rig.material('w', H('#FFFFFF'), rough=0.5)
    objs = []
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.07, depth=4.2, location=(0, 0, 2.1))
    pole = bpy.context.active_object
    smooth(pole)
    pole.data.materials.append(m_pole)
    objs.append(pole)
    objs.append(sphere('ball', (0, 0, 4.28), (0.14, 0.14, 0.14), m_gold, 32, 16))
    # はた（波うつ）
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=40, y_subdivisions=20, size=1, location=(0, 0, 0))
    g = bpy.context.active_object
    for v in g.data.vertices:
        u = v.co.x + 0.5  # 0..1 ポールから
        w = v.co.y + 0.5
        x = u * 1.7
        z = 4.05 - w * 1.2 * (1 - 0.15 * u)
        y = 0.16 * math.sin(u * 5.2 + 0.5) * u + 0.05 * math.sin(w * 3 + u * 4)
        v.co = Vector((x, y, z - (1 - w) * 0 + u * (w - 0.5) * 0.25))
    bpy.ops.object.modifier_add(type='SOLIDIFY')
    g.modifiers['Solidify'].thickness = 0.03
    smooth(g)
    g.data.materials.append(m_cloth)
    objs.append(g)
    mk = text_obj('flag_btc', '₿', 0.6, 0.01, m_w)
    mk.location = (0.8, -0.08, 3.45)
    objs.append(mk)
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.3, depth=0.14, location=(0, 0, 0.07))
    base = bpy.context.active_object
    base.data.materials.append(m_pole)
    objs.append(base)
    root = bpy.data.objects.new('flag_root', None)
    link(root)
    parent(objs, root)
    root.rotation_euler = (0, 0, math.radians(-28))
    return objs


def fixed_cam(w_units, h_units, cz, view='front', ortho=True, lens=50):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, cz))
    box = bpy.context.active_object
    box.scale = (w_units, 0.3, h_units)
    box.hide_render = True
    return rig.frame([box], view=view, margin=1.0, ortho=ortho, lens=lens)


def render_props():
    if want('lantern'):
        for lit in (False, True):
            rig.reset(samples=SAMPLES)
            build_lantern(lit)
            fixed_cam(1.0, 2.7, 0.0)
            rig.render(os.path.join(OUT, f'lantern_{"on" if lit else "off"}.png'), width=int(200 * SCALE), height=int(256 * SCALE))
    if want('post'):
        rig.reset(samples=SAMPLES)
        build_post()
        fixed_cam(1.0, 4.0, 2.0)
        rig.render(os.path.join(OUT, 'post.png'), width=int(160 * SCALE), height=int(480 * SCALE))
    if want('flag'):
        rig.reset(samples=SAMPLES)
        build_flag()
        fixed_cam(1.0, 4.6, 2.3)
        rig.render(os.path.join(OUT, 'flag.png'), width=int(480 * SCALE), height=int(552 * SCALE))


# ---------------------------------------------------------------- 背景

ROAD_HALF = 2.2  # 道の奥ゆき（半分）。中心線 y=0 を bitty が歩く
ROAD_X = 12.6  # 道の はし（画面の x=120 / 1860 に合わせる）
BG_ELEV = 15.0  # カメラの見おろす角度（度）
BG_LENS = 24


def emis(name, col, s):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree
    n.nodes.remove(n.nodes['Principled BSDF'])
    em = n.nodes.new('ShaderNodeEmission')
    em.inputs[0].default_value = col
    em.inputs[1].default_value = s
    n.links.new(em.outputs[0], n.nodes['Material Output'].inputs[0])
    return m


def fade_mat(name, col, strength, axis='Y', lo=0.0, hi=1.0, alpha=1.0, facing=False):
    """光る うすい板（もや・後光）。generated 座標の axis にそって 透明 → 色"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree
    n.nodes.remove(n.nodes['Principled BSDF'])
    em = n.nodes.new('ShaderNodeEmission')
    em.inputs[0].default_value = col
    em.inputs[1].default_value = strength
    tr = n.nodes.new('ShaderNodeBsdfTransparent')
    rp = n.nodes.new('ShaderNodeValToRGB')
    rp.color_ramp.elements[0].position = lo
    rp.color_ramp.elements[0].color = (alpha, alpha, alpha, 1)
    rp.color_ramp.elements[1].position = hi
    rp.color_ramp.elements[1].color = (0, 0, 0, 1)
    if facing:
        g = n.nodes.new('ShaderNodeTexGradient')
        g.gradient_type = 'SPHERICAL'
        tc = n.nodes.new('ShaderNodeTexCoord')
        mp = n.nodes.new('ShaderNodeMapping')
        mp.inputs['Location'].default_value = (0, 0, 0)
        mp.inputs['Scale'].default_value = (2, 2, 2)
        n.links.new(tc.outputs['Object'], mp.inputs[0])
        n.links.new(mp.outputs[0], g.inputs[0])
        inv = n.nodes.new('ShaderNodeMath')
        inv.operation = 'SUBTRACT'
        inv.inputs[0].default_value = 1.0
        n.links.new(g.outputs['Fac'], inv.inputs[1])
        n.links.new(inv.outputs[0], rp.inputs[0])
    else:
        tc = n.nodes.new('ShaderNodeTexCoord')
        sp = n.nodes.new('ShaderNodeSeparateXYZ')
        n.links.new(tc.outputs['Generated'], sp.inputs[0])
        n.links.new(sp.outputs[axis], rp.inputs[0])
    mx = n.nodes.new('ShaderNodeMixShader')
    n.links.new(rp.outputs[0], mx.inputs[0])
    n.links.new(tr.outputs[0], mx.inputs[1])
    n.links.new(em.outputs[0], mx.inputs[2])
    n.links.new(mx.outputs[0], n.nodes['Material Output'].inputs[0])
    return m


_PROTO = {}


def proto(kind, mat):
    """形（sphere/cube/plane/cyl）と マテリアルごとに メッシュを1つだけ作って使い回す（bpy.ops を何千回も呼ぶと遅い）"""
    key = (kind, mat.name if mat else None)
    if key not in _PROTO:
        if kind == 'sphere':
            bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=1)
        elif kind == 'sphere_hi':
            bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=1)
        elif kind == 'cube':
            bpy.ops.mesh.primitive_cube_add(size=1)
        elif kind == 'plane':
            bpy.ops.mesh.primitive_plane_add(size=1)
        elif kind == 'cyl':
            bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=1, depth=1)
        o = bpy.context.active_object
        me = o.data
        if kind.startswith('sphere'):
            for pg in me.polygons:
                pg.use_smooth = True
        if mat:
            me.materials.append(mat)
        bpy.data.objects.remove(o)
        _PROTO[key] = me
    return _PROTO[key]


def inst(kind, mat, loc, scale, rot=(0, 0, 0), bevel=0.0):
    o = bpy.data.objects.new(kind, proto(kind, mat))
    o.location = loc
    o.scale = scale
    o.rotation_euler = rot
    if bevel:
        md = o.modifiers.new('b', 'BEVEL')
        md.width = bevel
        md.segments = 2
    return link(o)


def build_background():
    """夕やけの街と公園の道（空ごと 1920×1080）"""
    import random
    R = random.Random(11)
    sc = bpy.context.scene
    sc.render.film_transparent = False
    # 背景は広いので、キャラ用の近い照明（Key/Fill/Rim）は弱めて 太陽光に置きかえる
    for nm in ('Key', 'Fill', 'Rim'):
        o = bpy.data.objects.get(nm)
        if o:
            bpy.data.objects.remove(o)

    # 空：画面の上が紺、地平線が オレンジ（カメラに見える分だけ）。照らす光は うすい紫
    w = sc.world
    nt = w.node_tree
    for nd in list(nt.nodes):
        if nd.type != 'OUTPUT_WORLD':
            nt.nodes.remove(nd)
    out = nt.nodes['World Output']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(tc.outputs['Window'], sep.inputs[0])
    nt.links.new(sep.outputs['Y'], ramp.inputs[0])
    cr = ramp.color_ramp
    stops = [(0.30, '#FFC46B'), (0.42, '#FF9E5A'), (0.55, '#D4567A'), (0.72, '#5A2A7A'), (1.0, '#1B1046')]
    cr.elements[0].position, cr.elements[0].color = stops[0][0], H(stops[0][1])
    cr.elements[1].position, cr.elements[1].color = stops[-1][0], H(stops[-1][1])
    for p, c in stops[1:-1]:
        cr.elements.new(p).color = H(c)
    sky = nt.nodes.new('ShaderNodeBackground')
    nt.links.new(ramp.outputs[0], sky.inputs[0])
    amb = nt.nodes.new('ShaderNodeBackground')
    amb.inputs[0].default_value = H('#9C7CC8')
    amb.inputs[1].default_value = 0.55
    lp = nt.nodes.new('ShaderNodeLightPath')
    mix = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(lp.outputs['Is Camera Ray'], mix.inputs[0])
    nt.links.new(amb.outputs[0], mix.inputs[1])
    nt.links.new(sky.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])

    # 太陽光：夕日（左おく・低い・オレンジ）と、手前からの やわらかい光
    def sun(name, energy, color, rot, angle=5):
        d = bpy.data.lights.new(name, 'SUN')
        d.energy = energy
        d.color = color
        d.angle = math.radians(angle)
        o = bpy.data.objects.new(name, d)
        o.rotation_euler = [math.radians(a) for a in rot]
        link(o)
    sun('Sunset', 3.0, (1.0, 0.6, 0.35), (80, 0, 205))
    sun('Front', 1.3, (1.0, 0.88, 0.8), (55, 0, -20), 15)

    # 夕日（左の 街の うしろ）＋ 後光
    SUN_P = Vector((-30, 95, 15))
    s_ = sphere('sun', SUN_P, (12, 0.5, 12), emis('sun', H('#FFD98A'), 1.5), 64, 16)
    m_halo = fade_mat('halo', H('#FFB070'), 1.3, lo=0.0, hi=1.0, alpha=0.75, facing=True)
    bpy.ops.mesh.primitive_plane_add(size=1, location=SUN_P + Vector((0, 2, 0)))
    hp = bpy.context.active_object
    hp.rotation_euler = (math.pi / 2, 0, 0)
    hp.scale = (90, 90, 1)
    hp.data.materials.append(m_halo)
    # 夕日の横すじ
    m_band = emis('band', H('#FFD7A0'), 1.4)
    for k in range(4):
        inst('cube', m_band, SUN_P + Vector((0, -1.0, -2 - k * 2.6)), (26 + k * 2, 0.1, 0.5 + k * 0.18))

    # 星（上のほう）
    m_starp = emis('starp', H('#FFF0DC'), 3.0)
    for k in range(110):
        x = -120 + R.random() * 240
        z = 52 + R.random() * 45
        r = 0.18 if R.random() < 0.85 else 0.32
        inst('sphere', m_starp, (x, 150, z), (r, r, r))

    # 雲（うすい ピンク）
    m_cloud = rig.material('cloud', H('#F5A6B8'), rough=0.9)
    cb = m_cloud.node_tree.nodes['Principled BSDF']
    cb.inputs['Emission Color'].default_value = H('#E98AA8')
    cb.inputs['Emission Strength'].default_value = 0.5
    for cx, cz, cs in ((-48, 45, 1.3), (35, 40, 1.0), (62, 52, 1.2), (-5, 58, 0.8)):
        for k in range(6):
            inst('sphere', m_cloud, (cx + (k - 2.5) * 4 * cs + R.random() * 2, 110, cz + R.random() * 1.5 - abs(k - 2.5) * 0.6),
                 (5 * cs, 2, 2.2 * cs))

    # 街：ローソク足の形のビル（とおくほど もやで うすむらさき）
    win_on = emis('win_on', H('#FFC56E'), 2.0)
    win_pk = emis('win_pk', H('#FF9AB0'), 1.3)
    layers = [
        (62, 7, 21, '#7A4A98', 48, 0.0),  # y, hmin, hmax, 色, はば, まどの確率
        (44, 4, 14, '#4E2C72', 34, 0.36),
    ]
    for li, (y0, hmin, hmax, col, half, wp) in enumerate(layers):
        m_b = rig.material(f'bldg{li}', H(col), rough=0.75)
        x = -half
        hh = (hmin + hmax) / 2
        while x < half:
            wdt = 2.2 + R.random() * 2.2 + li * 0.0
            hh = max(hmin, min(hmax, hh + (R.random() - 0.42) * 5))
            y = y0 + R.random() * 3
            inst('cube', m_b, (x + wdt / 2, y, hh / 2), (wdt, 2.5, hh))
            # ひげ（ローソク足）
            inst('cube', m_b, (x + wdt / 2, y, hh + 1.2), (0.3, 0.3, 2.0 + R.random() * 2))
            if wp > 0:
                wy = 1.4
                while wy < hh - 1.0:
                    wx = x + 0.6
                    while wx < x + wdt - 0.6:
                        if R.random() < wp:
                            inst('plane', win_on if R.random() < 0.72 else win_pk, (wx + 0.2, y - 1.27, wy), (0.4, 0.55, 1), (math.pi / 2, 0, 0))
                        wx += 0.85
                    wy += 1.2
            else:
                # とおくの まどは 小さな点で
                for k in range(int(hh * wdt * 0.25)):
                    inst('plane', win_on if R.random() < 0.6 else win_pk, (x + 0.4 + R.random() * (wdt - 0.8), y - 1.27, 1 + R.random() * (hh - 2)),
                         (0.35, 0.45, 1), (math.pi / 2, 0, 0))
            x += wdt + 0.4 + R.random() * 0.8

    # もや（街の足もと）
    m_fog = fade_mat('fog', H('#FF9F8A'), 1.0, axis='Y', lo=0.0, hi=1.0, alpha=0.6)
    for y, hgt in ((36, 10), (56, 14)):
        bpy.ops.mesh.primitive_plane_add(size=1, location=(0, y, hgt / 2 - 0.5))
        f = bpy.context.active_object
        f.rotation_euler = (math.pi / 2, 0, 0)
        f.scale = (160, hgt, 1)
        f.data.materials.append(m_fog)

    # 地面（芝生）
    m_grass = rig.material('grass', H('#4E7F34'), rough=0.85)
    gnt = m_grass.node_tree
    noise = gnt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 0.6
    noise.inputs['Detail'].default_value = 6
    gr = gnt.nodes.new('ShaderNodeValToRGB')
    gr.color_ramp.elements[0].color = H('#3A6A28')
    gr.color_ramp.elements[1].color = H('#6E9A3E')
    gnt.links.new(noise.outputs['Fac'], gr.inputs[0])
    gnt.links.new(gr.outputs[0], gnt.nodes['Principled BSDF'].inputs['Base Color'])
    bump = gnt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.5
    n2 = gnt.nodes.new('ShaderNodeTexNoise')
    n2.inputs['Scale'].default_value = 25
    gnt.links.new(n2.outputs['Fac'], bump.inputs['Height'])
    gnt.links.new(bump.outputs[0], gnt.nodes['Principled BSDF'].inputs['Normal'])
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 20, 0))
    gp = bpy.context.active_object
    gp.scale = (200, 80, 1)
    gp.data.materials.append(m_grass)

    # 丘
    m_hill = rig.material('hill', H('#3E5A3C'), rough=0.9)
    for k in range(11):
        x = -45 + k * 9 + R.random() * 3
        inst('sphere_hi', m_hill, (x, 26 + R.random() * 4, -2.0), (9 + R.random() * 3, 5, 4.0 + R.random() * 1.5))

    # 木（まるい葉っぱの かたまり）
    m_trunk = rig.material('trunk', H('#4A2C18'), rough=0.8)
    m_leaf = [rig.material(f'leaf{k}', H(c), rough=0.65) for k, c in enumerate(['#3E7D3A', '#4F9142', '#2F6630', '#5BA04A'])]
    for lm in m_leaf:
        b = lm.node_tree.nodes['Principled BSDF']
        b.inputs['Subsurface Weight'].default_value = 0.15
        b.inputs['Sheen Weight'].default_value = 0.4

    def tree(x, y, s):
        inst('cyl', m_trunk, (x, y, 1.2 * s), (0.2 * s, 0.2 * s, 2.4 * s))
        for k in range(8):
            a = k / 7 * TAU
            rr = 0.0 if k == 0 else 0.75 * s
            inst('sphere_hi', m_leaf[R.randrange(4)], (x + math.cos(a) * rr, y + math.sin(a) * rr * 0.7, (3.0 + R.random() * 0.7) * s - (0 if k == 0 else 0.35 * s)),
                 ((0.95 + R.random() * 0.3) * s,) * 3)
    for k in range(17):
        x = -26 + k * 3.3 + R.random() * 1.2
        tree(x, 9.5 + R.random() * 3.0, 1.0 + R.random() * 0.4)

    # 草むら（道の おく と 手前）
    m_bush = [rig.material(f'bush{k}', H(c), rough=0.75) for k, c in enumerate(['#3F7A30', '#4C8A36', '#356A2A'])]
    for b in m_bush:
        b.node_tree.nodes['Principled BSDF'].inputs['Sheen Weight'].default_value = 0.5
    for k in range(80):
        x = -20 + k * 0.52 + R.random() * 0.3
        y = ROAD_HALF + 1.0 + R.random() * 1.6
        s = 0.35 + R.random() * 0.35
        inst('sphere', m_bush[R.randrange(3)], (x, y, s * 0.35), (s * 1.4, s, s))
    for k in range(34):
        x = -17 + k * 1.0 + R.random() * 0.5
        y = -ROAD_HALF - 2.4 - R.random() * 0.8
        s = 0.35 + R.random() * 0.25
        inst('sphere', m_bush[R.randrange(3)], (x, y, s * 0.1), (s * 1.6, s, s * 0.8))
    # 花（ところどころ）
    m_fl = [rig.material(f'fl{k}', H(c), rough=0.5) for k, c in enumerate(['#FFD84A', '#FF8FB0', '#FFFFFF'])]
    for k in range(90):
        x = -16 + R.random() * 32
        y = ROAD_HALF + 0.6 + R.random() * 2.5 if k % 2 else -ROAD_HALF - 0.5 - R.random() * 2.0
        inst('sphere', m_fl[R.randrange(3)], (x, y, 0.08), (0.08, 0.08, 0.06))

    # 道（石だたみ）
    m_st = [rig.material(f'stone{k}', H(c), rough=0.75) for k, c in enumerate(['#E3C39A', '#D4AF85', '#C9A078', '#EBD0AA'])]
    m_edge = rig.material('edge', H('#8A6446'), rough=0.8)
    m_curb = rig.material('curb', H('#B8A48C'), rough=0.8)
    inst('cube', m_edge, (0, 0, 0.03), (2 * ROAD_X + 0.4, 2 * ROAD_HALF + 0.25, 0.06))
    rows = 6
    for r in range(rows):
        y = -ROAD_HALF + (r + 0.5) * 2 * ROAD_HALF / rows
        x = -ROAD_X + (0.3 if r % 2 else 0.0)
        while x < ROAD_X:
            wdt = min(0.6 + R.random() * 0.5, ROAD_X - x)
            if wdt < 0.15:
                break
            inst('cube', m_st[R.randrange(4)], (x + wdt / 2, y, 0.08 + R.random() * 0.02), (wdt - 0.06, 2 * ROAD_HALF / rows - 0.06, 0.07), bevel=0.03)
            x += wdt
    for yy in (-ROAD_HALF - 0.15, ROAD_HALF + 0.15):
        inst('cube', m_curb, (0, yy, 0.09), (2 * ROAD_X + 0.6, 0.22, 0.18), bevel=0.05)
    for xx in (-ROAD_X - 0.2, ROAD_X + 0.2):
        inst('cube', m_curb, (xx, 0, 0.09), (0.22, 2 * ROAD_HALF + 0.5, 0.18), bevel=0.05)

    # カメラ（rig.frame の遠近カメラを、道が見える角度に）
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1.6))
    bx = bpy.context.active_object
    bx.scale = (8.0, 0.2, 1.0)
    bx.hide_render = True
    cam = rig.frame([bx], view='front', margin=1.0, ortho=False, lens=BG_LENS)
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.clip_end = 1000
    e = math.radians(BG_ELEV)
    cam.location = Vector((0, -math.cos(e), math.sin(e))) * 20
    cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    return cam


def render_background():
    if not want('bg'):
        return
    from bpy_extras.object_utils import world_to_camera_view
    rig.reset(samples=max(24, SAMPLES - 8))
    sc = bpy.context.scene
    cam = build_background()
    Wd, Hd = 1920, 1080
    sc.render.resolution_x = Wd
    sc.render.resolution_y = Hd
    # 道の中心線：x=-12.6 → 画面 120px、x=12.6 → 1860px、y=872px（art.ts の GROUND_Y）
    for _ in range(40):
        bpy.context.view_layer.update()
        a = world_to_camera_view(sc, cam, Vector((-ROAD_X, 0, 0)))
        b = world_to_camera_view(sc, cam, Vector((ROAD_X, 0, 0)))
        span = (b.x - a.x) * Wd
        ypx = (1 - a.y) * Hd
        cam.location = cam.location * (span / 1740)
        cam.data.shift_y -= (ypx - 872) / Wd * 0.8
        cam.data.shift_x += ((a.x + b.x) / 2 * Wd - 990) / Wd * 0.8
    a = world_to_camera_view(sc, cam, Vector((-ROAD_X, 0, 0)))
    b = world_to_camera_view(sc, cam, Vector((ROAD_X, 0, 0)))
    f = world_to_camera_view(sc, cam, Vector((0, -ROAD_HALF, 0)))
    k = world_to_camera_view(sc, cam, Vector((0, ROAD_HALF, 0)))
    print('[bf] road', round(a.x * Wd), round((1 - a.y) * Hd), round(b.x * Wd), round((1 - b.y) * Hd),
          'front', round((1 - f.y) * Hd), 'back', round((1 - k.y) * Hd))
    rig.render(os.path.join(OUT, 'bg.png'), width=int(Wd * SCALE), height=int(Hd * SCALE))


# ---------------------------------------------------------------- 実行

render_oni()
render_props()
render_background()
print('[bf] done ->', OUT)
