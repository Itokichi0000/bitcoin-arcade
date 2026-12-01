"""ビットコイン ○×クイズ の絵を Blender で作って透過PNGに描き出す（プリレンダー）。

実行（リポジトリのルートで）:
  nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
    --python games/maru-batsu/art/build.py -- <出力フォルダ> [部品...] [--size 0.5] [--samples 48]
  部品: bg lit mark（省略すると全部）
  - bg      … クイズ番組のスタジオ（大きなモニター・○と×の光る床パネル・クイズの看板・スポットライト）1920×1080
  - lit     … 光った床パネル（○・×）。bg と同じカメラで、パネルのところだけ切り抜き（panel_o.png / panel_x.png）
  - mark    … 正解発表の立体の ○ と ×（mark_o.png / mark_x.png）
  そのあと art/webp.sh <出力フォルダ> で WebP にして src/assets/ へ入れる。
  bg を描くと <出力フォルダ>/layout.json に「画面のどこに何があるか」（モニターの画面・パネル・足もとの線）を書き出す。
  数字は src/art.ts の LAYOUT にうつす。
"""
import json
import math
import os
import sys

import bmesh
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = ARGS[0] if ARGS else '/tmp/maru-batsu-art'
SIZE = 1.0
SAMPLES = 48
PARTS = []
i = 1
while i < len(ARGS):
    a = ARGS[i]
    if a == '--size':
        SIZE = float(ARGS[i + 1])
        i += 2
        continue
    if a == '--samples':
        SAMPLES = int(ARGS[i + 1])
        i += 2
        continue
    PARTS.append(a)
    i += 1
os.makedirs(OUT, exist_ok=True)

C = rig.hexcolor
W, H = 1920, 1080

O_COL = '#FF3B5C'  # ○ は あか
X_COL = '#2F86FF'  # × は あお
ORANGE = '#F7931A'


# ------------------------------------------------------------------ 共通の道具

def m4(rot):
    """Quaternion / Euler / 3x3 Matrix → 4x4"""
    return rot.to_4x4() if isinstance(rot, Matrix) else rot.to_matrix().to_4x4()


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def mesh_obj(name, bm, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = link(bpy.data.objects.new(name, me))
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if mat:
        me.materials.append(mat)
    return o


def box(name, center, size, mat, bevel=0.0, rot=None, seg=4):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    M = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    if rot is not None:
        M = m4(rot) @ M
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ M, verts=bm.verts)
    o = mesh_obj(name, bm, mat, smooth=bevel > 0)
    if bevel > 0:
        b = o.modifiers.new('bev', 'BEVEL')
        b.width = bevel
        b.segments = seg
        b.limit_method = 'NONE'
        o.modifiers.new('wn', 'WEIGHTED_NORMAL')
    return o


def cylinder(name, center, r, depth, mat, rot=None, verts=48, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r, radius2=r, depth=depth)
    M = Matrix.Identity(4)
    if rot is not None:
        M = m4(rot)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ M, verts=bm.verts)
    o = mesh_obj(name, bm, mat, smooth=False)
    if bevel:
        b = o.modifiers.new('bev', 'BEVEL')
        b.width = bevel
        b.segments = 3
        b.limit_method = 'ANGLE'
    return o


def torus(name, center, R, r, mat, rot=None, major=96, minor=32):
    bm = bmesh.new()
    verts = []
    for i in range(major):
        a = i / major * math.pi * 2
        ring = []
        for j in range(minor):
            b = j / minor * math.pi * 2
            ring.append(bm.verts.new(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), r * math.sin(b))))
        verts.append(ring)
    for i in range(major):
        for j in range(minor):
            bm.faces.new((verts[i][j], verts[(i + 1) % major][j], verts[(i + 1) % major][(j + 1) % minor], verts[i][(j + 1) % minor]))
    M = Matrix.Identity(4)
    if rot is not None:
        M = m4(rot)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ M, verts=bm.verts)
    return mesh_obj(name, bm, mat)


def ring_flat(name, center, R0, R1, h, mat, seg=96, bottom=False):
    """ひらたい輪（○ の しるし）。bottom で底のふたも はる"""
    bm = bmesh.new()
    outer, inner, outer2, inner2 = [], [], [], []
    for i in range(seg):
        a = i / seg * math.pi * 2
        c, s = math.cos(a), math.sin(a)
        outer.append(bm.verts.new((R1 * c, R1 * s, 0)))
        inner.append(bm.verts.new((R0 * c, R0 * s, 0)))
        outer2.append(bm.verts.new((R1 * c, R1 * s, h)))
        inner2.append(bm.verts.new((R0 * c, R0 * s, h)))
    for i in range(seg):
        j = (i + 1) % seg
        bm.faces.new((outer2[i], outer2[j], inner2[j], inner2[i]))
        bm.faces.new((outer[i], outer[j], outer2[j], outer2[i]))
        bm.faces.new((inner2[i], inner2[j], inner[j], inner[i]))
        if bottom:
            bm.faces.new((inner[i], inner[j], outer[j], outer[i]))
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)), verts=bm.verts)
    return mesh_obj(name, bm, mat, smooth=False)


def mat(name, color, rough=0.5, metal=0.0, coat=0.0, emission=None, strength=1.0, spec=0.5):
    m = rig.material(name, color, rough, metal, emission, strength)
    b = m.node_tree.nodes.get('Principled BSDF')
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.06
    b.inputs['Specular IOR Level'].default_value = spec
    return m


def glow(name, color, strength):
    """光るだけの材質（LED・モニター）"""
    return mat(name, C('#000000'), 1.0, emission=C(color), strength=strength, spec=0.0)


def text_obj(name, body, size, depth, m, loc, bevel=None):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = depth
    cu.bevel_depth = depth * 0.35 if bevel is None else bevel
    cu.bevel_resolution = 3
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.materials.append(m)
    o = bpy.data.objects.new(name, cu)
    o.rotation_euler = (math.pi / 2, 0, 0)
    o.location = loc
    return link(o)


def setup(samples=None):
    sc = rig.reset(samples=samples or SAMPLES)
    sc.cycles.use_adaptive_sampling = True
    sc.render.film_transparent = True
    return sc


def out(name):
    return os.path.join(OUT, name + '.png')


# ------------------------------------------------------------------ スタジオ

CAM_LOC = Vector((0, -19.5, 8.2))
CAM_AIM = Vector((0, 1.0, 3.75))
CAM_LENS = 26

# 床パネル（○ は左、× は右）。まんなかの「どっちでもない」帯は |x| < BAND
BAND = 1.0
PANEL_X0, PANEL_X1 = BAND + 0.15, 8.4
PANEL_Y0, PANEL_Y1 = -5.6, 0.6
FOOT_Y = -2.6  # bitty くんが立つ線（パネルの まんなか）

MON_C = Vector((0, 7.6, 6.0))
MON_W, MON_H = 19.6, 6.6


def studio_camera():
    sc = bpy.context.scene
    cam_d = bpy.data.cameras.new('Cam')
    cam = link(bpy.data.objects.new('Cam', cam_d))
    sc.camera = cam
    cam.location = CAM_LOC
    cam.rotation_euler = (CAM_AIM - CAM_LOC).to_track_quat('-Z', 'Y').to_euler()
    cam_d.lens = CAM_LENS
    cam_d.sensor_width = 36
    cam_d.clip_end = 200
    sc.render.resolution_x = int(W * SIZE)
    sc.render.resolution_y = int(H * SIZE)
    return cam


def floor_material():
    m = bpy.data.materials.new('floor')
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    # 大きなタイルの目地
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(tc.outputs['Object'], sep.inputs['Vector'])

    def grid(axis, scale):
        mm = N.new('ShaderNodeMath')
        mm.operation = 'MULTIPLY'
        mm.inputs[1].default_value = scale
        L.new(sep.outputs[axis], mm.inputs[0])
        pp = N.new('ShaderNodeMath')
        pp.operation = 'PINGPONG'
        pp.inputs[1].default_value = 0.5
        L.new(mm.outputs[0], pp.inputs[0])
        lt = N.new('ShaderNodeMath')
        lt.operation = 'LESS_THAN'
        lt.inputs[1].default_value = 0.012
        L.new(pp.outputs[0], lt.inputs[0])
        return lt

    gx = grid('X', 1 / 2.0)
    gy = grid('Y', 1 / 2.0)
    mx = N.new('ShaderNodeMath')
    mx.operation = 'MAXIMUM'
    L.new(gx.outputs[0], mx.inputs[0])
    L.new(gy.outputs[0], mx.inputs[1])
    nz = N.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 0.6
    nz.inputs['Detail'].default_value = 4
    L.new(tc.outputs['Object'], nz.inputs['Vector'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].color = C('#0C0F2A')
    cr.color_ramp.elements[1].color = C('#1B1E48')
    L.new(nz.outputs['Fac'], cr.inputs['Fac'])
    mix = N.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    L.new(mx.outputs[0], mix.inputs['Factor'])
    L.new(cr.outputs['Color'], mix.inputs['A'])
    mix.inputs['B'].default_value = C('#3A3F86')
    L.new(mix.outputs['Result'], b.inputs['Base Color'])
    rr = N.new('ShaderNodeMapRange')
    L.new(mx.outputs[0], rr.inputs['Value'])
    rr.inputs['To Min'].default_value = 0.12
    rr.inputs['To Max'].default_value = 0.5
    L.new(rr.outputs['Result'], b.inputs['Roughness'])
    b.inputs['Coat Weight'].default_value = 0.6
    b.inputs['Coat Roughness'].default_value = 0.08
    return m


def panel_glass(name, color, strength):
    """床パネルの すりガラス（下から光る）"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    # まんなかが明るい
    grad = N.new('ShaderNodeTexGradient')
    grad.gradient_type = 'SPHERICAL'
    mp = N.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (0.2, 0.3, 1)
    L.new(tc.outputs['Object'], mp.inputs['Vector'])
    L.new(mp.outputs['Vector'], grad.inputs['Vector'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].color = tuple(c * 0.35 for c in C(color)[:3]) + (1,)
    cr.color_ramp.elements[1].color = C(color)
    L.new(grad.outputs['Fac'], cr.inputs['Fac'])
    L.new(cr.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = strength
    b.inputs['Base Color'].default_value = C('#10142E')
    b.inputs['Roughness'].default_value = 0.25
    b.inputs['Coat Weight'].default_value = 0.8
    b.inputs['Coat Roughness'].default_value = 0.05
    return m


def build_panels(lit_strength, group):
    """○ と × の床パネル。group に作ったものを入れる（lit のとき切り抜きに使う）"""
    for side, col, sym in ((-1, O_COL, 'o'), (1, X_COL, 'x')):
        objs = []
        cx = side * (PANEL_X0 + PANEL_X1) / 2
        cy = (PANEL_Y0 + PANEL_Y1) / 2
        pw = PANEL_X1 - PANEL_X0
        ph = PANEL_Y1 - PANEL_Y0
        glass = panel_glass(f'glass_{sym}', col, lit_strength * 0.55)
        objs.append(box(f'panel_{sym}', (cx, cy, 0.04), (pw, ph, 0.08), glass, bevel=0.05))
        led = glow(f'led_{sym}', col, lit_strength * 3.2)
        t = 0.12
        objs.append(box(f'edge_{sym}_n', (cx, PANEL_Y1 + t / 2, 0.06), (pw + 2 * t, t, 0.1), led))
        objs.append(box(f'edge_{sym}_s', (cx, PANEL_Y0 - t / 2, 0.06), (pw + 2 * t, t, 0.1), led))
        objs.append(box(f'edge_{sym}_w', (cx - pw / 2 - t / 2, cy, 0.06), (t, ph, 0.1), led))
        objs.append(box(f'edge_{sym}_e', (cx + pw / 2 + t / 2, cy, 0.06), (t, ph, 0.1), led))
        symm = glow(f'sym_{sym}', '#FFFFFF', lit_strength * 1.3)
        # しるしは床の上で、カメラから見て まるく見えるように 奥行きを のばす
        if sym == 'o':
            o = ring_flat('sym_o', (0, 0, 0), 1.3, 1.95, 0.03, symm)
            o.matrix_world = Matrix.Translation((cx, cy, 0.09)) @ Matrix.Diagonal((1, 1.2, 1, 1))
            objs.append(o)
        else:
            for a in (45, -45):
                bar = box(f'sym_x{a}', (0, 0, 0), (4.6, 0.66, 0.03), symm)
                bar.matrix_world = Matrix.Translation((cx, cy, 0.1)) @ Matrix.Diagonal((1, 1.25, 1, 1)) @ Matrix.Rotation(math.radians(a), 4, 'Z')
                objs.append(bar)
        group.extend(objs)


def build_studio(panel_strength=0.9):
    floor_m = floor_material()
    floor = box('floor', (0, 2, -0.25), (60, 40, 0.5), floor_m)
    # まんなかの帯（どっちでもない）：くらい みぞ と 矢印のライン
    band_m = mat('band', C('#070818'), 0.6)
    box('band', (0, (PANEL_Y0 + PANEL_Y1) / 2, 0.01), (BAND * 2 - 0.1, PANEL_Y1 - PANEL_Y0 + 0.4, 0.04), band_m)
    dash = glow('dash', '#FFE6A8', 1.2)
    for k in range(7):
        y = PANEL_Y0 + 0.4 + k * (PANEL_Y1 - PANEL_Y0 - 0.6) / 6
        box(f'dash{k}', (0, y, 0.04), (0.16, 0.42, 0.03), dash)
    # ステージのふち（手前の段差）
    rim = glow('stage_rim', ORANGE, 2.0)
    box('stage_front', (0, PANEL_Y0 - 1.2, 0.03), (22, 0.1, 0.06), rim)
    group = []
    build_panels(panel_strength, group)

    # ---- うしろの かべ ----
    wall_m = mat('wall', C('#0E1238'), 0.55)
    box('wall', (0, 9.4, 8), (60, 1, 20), wall_m)
    # かべの たて柱（LED のすじ）
    pillar_m = mat('pillar', C('#1A1F55'), 0.35, metal=0.4, coat=0.5)
    for k, x in enumerate((-15.5, -11.5, 11.5, 15.5)):
        box(f'pillar{k}', (x, 8.6, 6), (1.4, 0.6, 14), pillar_m, bevel=0.08)
        colk = O_COL if x < 0 else X_COL
        box(f'pillar_led{k}', (x, 8.28, 6), (0.18, 0.05, 13), glow(f'pled{k}', colk, 4.0))
    # かべの下と上の 光のライン
    box('wall_base', (0, 8.88, 0.5), (60, 0.04, 0.08), glow('wall_base', '#5B6CFF', 2.5))
    for k, z in enumerate((11.2, 11.6)):
        box(f'wall_top{k}', (0, 8.88, z), (60, 0.04, 0.06), glow(f'wall_top{k}', '#7A5BFF' if k else '#3D4FD6', 1.6))
    # 六角形のパネル（かべのもよう）
    hex_m = mat('hex', C('#161B4C'), 0.4, metal=0.2)
    hex_led = glow('hexled', '#3D4FD6', 0.9)
    for row in range(5):
        for col in range(-11, 12):
            x = col * 1.32 + (0.66 if row % 2 else 0)
            z = 1.4 + row * 1.15
            if abs(x) < MON_W / 2 + 1.2 and z > MON_C.z - MON_H / 2 - 1.2:
                continue
            if abs(x) > 10.6:
                continue
            cylinder(f'hex{row}_{col}', (x, 8.85, z), 0.62, 0.12, hex_m if (row + col) % 3 else hex_led,
                     rot=Matrix.Rotation(math.pi / 2, 3, 'X') @ Matrix.Rotation(math.radians(30), 3, 'Z'), verts=6, bevel=0.03)

    # ---- 大きなモニター ----
    frame_m = mat('mon_frame', C('#1C2050'), 0.25, metal=0.7, coat=0.6)
    box('mon_frame', (MON_C.x, MON_C.y + 0.25, MON_C.z), (MON_W + 0.7, 0.5, MON_H + 0.7), frame_m, bevel=0.18)
    trim = glow('mon_trim', ORANGE, 3.0)
    box('mon_trim_b', (MON_C.x, MON_C.y - 0.03, MON_C.z - MON_H / 2 - 0.22), (MON_W + 0.2, 0.06, 0.07), trim)
    box('mon_trim_t', (MON_C.x, MON_C.y - 0.03, MON_C.z + MON_H / 2 + 0.22), (MON_W + 0.2, 0.06, 0.07), trim)
    scr = bpy.data.materials.new('screen')
    scr.use_nodes = True
    nt = scr.node_tree
    N, L = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    sep = N.new('ShaderNodeSeparateXYZ')
    L.new(tc.outputs['Object'], sep.inputs['Vector'])
    mr = N.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = MON_C.z - MON_H / 2
    mr.inputs['From Max'].default_value = MON_C.z + MON_H / 2
    L.new(sep.outputs['Z'], mr.inputs['Value'])
    cr = N.new('ShaderNodeValToRGB')
    cr.color_ramp.elements[0].color = C('#0A1450')
    cr.color_ramp.elements[1].color = C('#1F3AA8')
    L.new(mr.outputs['Result'], cr.inputs['Fac'])
    L.new(cr.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 0.9
    b.inputs['Base Color'].default_value = C('#000000')
    b.inputs['Roughness'].default_value = 0.9
    b.inputs['Specular IOR Level'].default_value = 0.0
    screen = box('mon_screen', (MON_C.x, MON_C.y - 0.02, MON_C.z), (MON_W, 0.04, MON_H), scr)

    # ---- クイズの看板 ----
    sign_z = MON_C.z + MON_H / 2 + 1.25
    box('sign_back', (0, 8.55, sign_z), (12.2, 0.3, 1.6), mat('sign_back', C('#141846'), 0.3, metal=0.5, coat=0.6), bevel=0.3, seg=6)
    box('sign_edge', (0, 8.38, sign_z), (12.35, 0.05, 1.75), glow('sign_edge', ORANGE, 2.0), bevel=0.3, seg=6)
    box('sign_inner', (0, 8.36, sign_z), (12.0, 0.06, 1.42), mat('sign_inner', C('#0B0E30'), 0.3), bevel=0.25, seg=6)
    letters = mat('letters', C('#FFFFFF'), 0.25, emission=C('#FFF3DD'), strength=2.2)
    txt = text_obj('sign_txt', 'BITCOIN QUIZ', 0.95, 0.06, letters, (0.4, 8.3, sign_z - 0.02))
    txt.data.space_character = 1.06
    # ₿ コイン（看板の左）
    coin_m = mat('coin', C(ORANGE), 0.3, coat=0.8, emission=C(ORANGE), strength=1.2)
    cylinder('coin', (-5.45, 8.3, sign_z), 0.6, 0.12, coin_m, rot=Matrix.Rotation(math.pi / 2, 3, 'X'), verts=64, bevel=0.03)
    text_obj('coin_b', 'B', 0.82, 0.04, mat('coin_b', C('#FFFFFF'), 0.3, emission=C('#FFFFFF'), strength=1.5), (-5.45, 8.22, sign_z - 0.02))
    for dx in (-0.1, 0.1):
        box(f'coin_bar{dx}', (-5.45 + dx - 0.04, 8.21, sign_z), (0.06, 0.04, 0.92), mat(f'coin_bar{dx}', C('#FFFFFF'), 0.3, emission=C('#FFFFFF'), strength=1.5))

    # ---- 天井のトラスとスポットライト ----
    truss_m = mat('truss', C('#9AA3C7'), 0.3, metal=0.9)
    tz = 12.6
    for dy in (-0.35, 0.35):
        for dz in (-0.35, 0.35):
            cylinder(f'truss{dy}{dz}', (0, 3.5 + dy, tz + dz), 0.07, 34, truss_m, rot=Matrix.Rotation(math.pi / 2, 3, 'Y'), verts=12)
    for k in range(-16, 17):
        x = k * 1.0
        a = cylinder(f'tr_d{k}', (x, 3.5, tz), 0.04, 1.0, truss_m, rot=Matrix.Rotation(math.radians(45 if k % 2 else -45), 3, 'X'), verts=8)
    lamp_body = mat('lamp', C('#1A1C2E'), 0.35, metal=0.6)
    lens_m = glow('lamp_lens', '#FFF6E0', 25.0)
    for k, x in enumerate((-12, -7.2, -2.4, 2.4, 7.2, 12)):
        aim = Vector((x * 0.35, -2.5, 0)) - Vector((x, 3.1, tz - 0.9))
        q = aim.to_track_quat('-Z', 'Y')
        base = Vector((x, 3.1, tz - 0.9))
        can = cylinder(f'can{k}', (0, 0, 0), 0.42, 1.1, lamp_body, verts=32, bevel=0.03)
        can.matrix_world = Matrix.Translation(base) @ q.to_matrix().to_4x4()
        lens = cylinder(f'lens{k}', (0, 0, -0.56), 0.34, 0.04, lens_m, verts=32)
        lens.matrix_world = Matrix.Translation(base) @ q.to_matrix().to_4x4()
        yoke = box(f'yoke{k}', (x, 3.4, tz - 0.4), (0.9, 0.08, 0.7), lamp_body)
    # ステージの床を照らす光（本物のスポットライト）
    for k, (x, col) in enumerate(((-4.7, '#FFD9E0'), (4.7, '#D8E6FF'), (0, '#FFF2DC'))):
        d = bpy.data.lights.new(f'spot{k}', 'SPOT')
        d.energy = 2600 if k < 2 else 1400
        d.color = C(col)[:3]
        d.spot_size = math.radians(38)
        d.spot_blend = 0.6
        d.shadow_soft_size = 0.4
        o = link(bpy.data.objects.new(f'spot{k}', d))
        o.location = (x, -4, tz - 1)
        o.rotation_euler = (Vector((x, FOOT_Y + 1, 0)) - o.location).to_track_quat('-Z', 'Y').to_euler()
    # モニターを少し照らす
    d = bpy.data.lights.new('wallwash', 'AREA')
    d.energy = 900
    d.size = 14
    d.color = C('#8FA0FF')[:3]
    o = link(bpy.data.objects.new('wallwash', d))
    o.location = (0, 2, 13)
    o.rotation_euler = (math.radians(-35), 0, 0)
    return group, screen


def project(cam, p):
    sc = bpy.context.scene
    v = world_to_camera_view(sc, cam, Vector(p))
    return [round(v.x * W, 1), round((1 - v.y) * H, 1)]


def write_layout(cam):
    sc = bpy.context.scene
    bpy.context.view_layer.update()
    sc.render.resolution_x, sc.render.resolution_y = W, H
    lay = {
        'monitor': {
            'tl': project(cam, (MON_C.x - MON_W / 2, MON_C.y - 0.05, MON_C.z + MON_H / 2)),
            'br': project(cam, (MON_C.x + MON_W / 2, MON_C.y - 0.05, MON_C.z - MON_H / 2)),
        },
        'foot': {
            'y': project(cam, (0, FOOT_Y, 0))[1],
            'band_l': project(cam, (-BAND, FOOT_Y, 0))[0],
            'band_r': project(cam, (BAND, FOOT_Y, 0))[0],
            'panel_l': project(cam, (-PANEL_X1, FOOT_Y, 0))[0],
            'panel_r': project(cam, (PANEL_X1, FOOT_Y, 0))[0],
            'o_center': project(cam, (-(PANEL_X0 + PANEL_X1) / 2, FOOT_Y, 0)),
            'x_center': project(cam, ((PANEL_X0 + PANEL_X1) / 2, FOOT_Y, 0)),
            'px_per_unit': round(project(cam, (1, FOOT_Y, 0))[0] - project(cam, (0, FOOT_Y, 0))[0], 2),
        },
        'panels': {},
    }
    for side, sym in ((-1, 'o'), (1, 'x')):
        xs = sorted((side * (PANEL_X0 - 0.2), side * (PANEL_X1 + 0.2)))
        pts = [project(cam, (x, y, 0.1)) for x in xs for y in (PANEL_Y0 - 0.2, PANEL_Y1 + 0.2)]
        lay['panels'][sym] = {
            'x0': math.floor(min(p[0] for p in pts)), 'y0': math.floor(min(p[1] for p in pts)),
            'x1': math.ceil(max(p[0] for p in pts)), 'y1': math.ceil(max(p[1] for p in pts)),
        }
    sc.render.resolution_x, sc.render.resolution_y = int(W * SIZE), int(H * SIZE)
    with open(os.path.join(OUT, 'layout.json'), 'w') as f:
        json.dump(lay, f, indent=1)
    print('[maru-batsu] layout', json.dumps(lay))
    return lay


def build_bg():
    setup()
    cam = studio_camera()
    build_studio(0.9)
    write_layout(cam)
    rig.render(out('bg'), width=int(W * SIZE), height=int(H * SIZE))


def build_lit():
    """光ったパネルだけを、bg と同じカメラで切り抜いて描く"""
    for sym in ('o', 'x'):
        setup(max(16, SAMPLES // 2))
        cam = studio_camera()
        group, _ = build_studio(3.0)
        lay = write_layout(cam)
        keep = {o.name for o in group}
        for o in bpy.context.scene.objects:
            if o.type in ('MESH', 'CURVE', 'FONT') and o.name not in keep:
                o.hide_render = True
        for o in group:
            if (sym == 'o') != (o.name.endswith('_o') or '_o_' in o.name or o.name == 'sym_o'):
                o.hide_render = True
        p = lay['panels'][sym]
        sc = bpy.context.scene
        sc.render.use_border = True
        sc.render.use_crop_to_border = True
        sc.render.border_min_x = p['x0'] / W
        sc.render.border_max_x = p['x1'] / W
        sc.render.border_min_y = 1 - p['y1'] / H
        sc.render.border_max_y = 1 - p['y0'] / H
        # ワールドの光を消す（パネル自身の光だけ）
        sc.world.node_tree.nodes['Background'].inputs[1].default_value = 0.0
        rig.render(out('panel_' + sym), width=int(W * SIZE), height=int(H * SIZE))


# ------------------------------------------------------------------ 正解発表の 立体の ○ と ×

def build_mark(sym):
    setup()
    col = O_COL if sym == 'o' else X_COL
    body = mat('mark_' + sym, C(col), 0.22, coat=1.0, spec=0.6)
    b = body.node_tree.nodes['Principled BSDF']
    b.inputs['Subsurface Weight'].default_value = 0.15
    b.inputs['Emission Color'].default_value = C(col)
    b.inputs['Emission Strength'].default_value = 0.25
    rim = mat('rim_' + sym, C('#FFFFFF'), 0.2, coat=1.0, emission=C('#FFFFFF'), strength=0.6)
    # 正面（-Y）を向いた XZ 平面の しるしを、少しだけ ななめにして立体感を出す
    tilt = (Matrix.Rotation(math.radians(-16), 4, 'Z') @ Matrix.Rotation(math.radians(10), 4, 'X'))
    objs = []

    def bevel(o, w, seg=6):
        bv = o.modifiers.new('bev', 'BEVEL')
        bv.width = w
        bv.segments = seg
        bv.limit_method = 'ANGLE'
        o.modifiers.new('wn', 'WEIGHTED_NORMAL')
        return o

    if sym == 'o':
        for name, m, r0, r1, d, y in (('o_body', body, 0.6, 1.16, 0.46, 0.0), ('o_rim', rim, 0.52, 1.26, 0.3, 0.14)):
            o = ring_flat(name, (0, 0, -d / 2), r0, r1, d, m, seg=128, bottom=True)
            o.matrix_world = tilt @ Matrix.Translation((0, y, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X')
            bevel(o, 0.13 if name == 'o_body' else 0.08)
            objs.append(o)
    else:
        for a in (45, -45):
            o = box('x_' + str(a), (0, 0, 0), (2.75, 0.46 if a > 0 else 0.42, 0.6), body)
            o.matrix_world = tilt @ Matrix.Rotation(math.radians(a), 4, 'Y')
            bevel(o, 0.14)
            objs.append(o)
            r = box('xr_' + str(a), (0, 0, 0), (2.95, 0.3 if a > 0 else 0.27, 0.8), rim)
            r.matrix_world = tilt @ Matrix.Translation((0, 0.14, 0)) @ Matrix.Rotation(math.radians(a), 4, 'Y')
            bevel(r, 0.12)
            objs.append(r)
    cam = rig.frame(objs, view='front', margin=1.18)
    cam.data.ortho_scale = 3.3
    rig.render(out('mark_' + sym), width=int(640 * SIZE), height=int(640 * SIZE))


def want(p):
    return not PARTS or p in PARTS


if want('bg'):
    build_bg()
if want('lit'):
    build_lit()
if want('mark'):
    build_mark('o')
    build_mark('x')
