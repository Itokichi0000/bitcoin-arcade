"""ポーズで くぐれ！インフレのかべ の絵を Blender で作って PNG に描き出す（プリレンダー）。

実行（リポジトリのルートで）:
  nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
    --python games/pose-wall/art/build.py -- <出力フォルダ> [部品...] [--size 0.5] [--samples 40]
  部品: stage wall boss confetti（省略すると全部）
そのあと art/webp.sh <出力フォルダ> で WebP にして src/assets/ へ入れる。

- stage   … 1920×1080 テレビのバラエティ番組のスタジオ。奥の「ゲート」からかべが出てくる。上に ゲームの看板
- wall    … 1600×1000 インフレのかべ（正面）。レンガ＋ネオンの「↑」「%」。人の形の穴はゲームのコードで あける
- boss    … 1600×1000 さいごの金のかべ
- conf_*  … 紙吹雪（白い紙・星・₿コイン。色はゲームで tint）
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = ARGS[0] if ARGS else '/tmp/pose-wall-art'
SIZE = 1.0
SAMPLES = 40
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


def want(p):
    return not PARTS or p in PARTS


# ------------------------------------------------------------------ 共通の道具

def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def mesh_obj(name, bm, m=None, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = link(bpy.data.objects.new(name, me))
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    if m:
        me.materials.append(m)
    return o


def box(name, center, size, m, bevel=0.0, segs=3, rot=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    M = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    if rot is not None:
        M = rot.to_matrix().to_4x4() @ M
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ M, verts=bm.verts)
    o = mesh_obj(name, bm, m)
    if bevel:
        b = o.modifiers.new('bev', 'BEVEL')
        b.width = bevel
        b.segments = segs
        b.limit_method = 'NONE'
    return o


def cyl(name, center, r, depth, m, axis='Z', seg=32):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=depth)
    R = Matrix.Identity(4)
    if axis == 'X':
        R = Matrix.Rotation(math.pi / 2, 4, 'Y')
    elif axis == 'Y':
        R = Matrix.Rotation(math.pi / 2, 4, 'X')
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ R, verts=bm.verts)
    return mesh_obj(name, bm, m, smooth=True)


def sphere(name, center, r, m, seg=24):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2, radius=r)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return mesh_obj(name, bm, m, smooth=True)


def tube(name, pts, radius, m, closed=False):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = 4
    cu.use_fill_caps = True
    sp = cu.splines.new('POLY')
    sp.points.add(len(pts) - 1)
    for k, p in enumerate(pts):
        sp.points[k].co = (p[0], p[1], p[2], 1.0)
    sp.use_cyclic_u = closed
    o = link(bpy.data.objects.new(name, cu))
    cu.materials.append(m)
    return o


def mat(name, color, rough=0.5, metal=0.0, emission=None, strength=1.0, coat=0.0):
    m = rig.material(name, color, rough, metal, emission, strength)
    if coat:
        b = m.node_tree.nodes.get('Principled BSDF')
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.05
    return m


def neon(name, hexc, strength=9.0):
    return mat(name, C(hexc), 0.3, emission=C(hexc), strength=strength)


def text(name, body, size, center, m, extrude=0.05, rot=(90, 0, 0)):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.bevel_depth = extrude * 0.3
    o = link(bpy.data.objects.new(name, cu))
    o.location = center
    o.rotation_euler = [math.radians(a) for a in rot]
    cu.materials.append(m)
    return o


def setup(samples=None):
    rig.reset(samples=samples or SAMPLES)
    sc = bpy.context.scene
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 6
    return sc


def ortho_front(center, width, height):
    cam_d = bpy.data.cameras.new('Cam')
    cam = link(bpy.data.objects.new('Cam', cam_d))
    bpy.context.scene.camera = cam
    cam_d.type = 'ORTHO'
    cam_d.ortho_scale = max(width, height)
    cam.location = Vector(center) + Vector((0, -30, 0))
    cam.rotation_euler = (math.radians(90), 0, 0)
    cam_d.clip_end = 100
    return cam


def render(name, w, h):
    rig.render(os.path.join(OUT, name + '.png'), width=int(w * SIZE), height=int(h * SIZE))


# ------------------------------------------------------------------ かべ

def arrow_pts(cx, cz, s):
    """上むきの矢印（ネオン管の線）。x-z 平面"""
    p = [(0, -1.0), (0, 0.9), (-0.55, 0.35), (0, 0.9), (0.55, 0.35)]
    return [(cx + x * s, 0, cz + z * s) for x, z in p]


def circle_pts(cx, cz, r, n=28):
    return [(cx + math.cos(t) * r, 0, cz + math.sin(t) * r) for t in [k / n * math.tau for k in range(n)]]


def build_wall(boss=False):
    """かべの正面。幅 16 × 高さ 10（1単位 = 100px）。手前（-y）を向く"""
    setup()
    sc = bpy.context.scene
    sc.render.film_transparent = True
    W, H = 16.0, 10.0
    rnd = random.Random(7 if not boss else 11)
    if boss:
        cols = ['#E7A92B', '#F2C14E', '#D18E1C', '#FFD66B', '#C67C12']
        mortar = '#5A3410'
    else:
        cols = ['#A8244E', '#B8325E', '#8E1E48', '#C23E68', '#7E1A40']
        mortar = '#3A1530'
    mats = [mat(f'brick{k}', C(c), 0.62 if not boss else 0.32, metal=0.0 if not boss else 0.6) for k, c in enumerate(cols)]
    box('mortar', (0, 0.2, 0), (W, 0.3, H), mat('mortar', C(mortar), 0.9))
    bw, bh = 1.0, 0.5
    rows = int(H / bh)
    for r in range(rows):
        z = -H / 2 + bh / 2 + r * bh
        off = 0 if r % 2 == 0 else bw / 2
        x = -W / 2 - off
        while x < W / 2:
            x0 = max(x, -W / 2)
            x1 = min(x + bw, W / 2)
            if x1 - x0 > 0.08:
                d = rnd.uniform(-0.03, 0.03)
                box(f'b{r}_{x:.1f}', ((x0 + x1) / 2, d, z), (x1 - x0 - 0.06, 0.3, bh - 0.06), rnd.choice(mats), bevel=0.035, segs=2)
            x += bw
    # ふち（金属のわく＋電球）
    frame_m = mat('frame', C('#2B2140' if not boss else '#3B2208'), 0.35, metal=0.7)
    t = 0.32
    box('fT', (0, -0.2, H / 2 - t / 2), (W, 0.5, t), frame_m, bevel=0.08)
    box('fB', (0, -0.2, -H / 2 + t / 2), (W, 0.5, t), frame_m, bevel=0.08)
    box('fL', (-W / 2 + t / 2, -0.2, 0), (t, 0.5, H), frame_m, bevel=0.08)
    box('fR', (W / 2 - t / 2, -0.2, 0), (t, 0.5, H), frame_m, bevel=0.08)
    bulb = mat('bulb', C('#FFE9A8'), 0.2, emission=C('#FFD36B'), strength=6)
    n = 22
    for k in range(n):
        x = -W / 2 + 0.5 + (W - 1) * k / (n - 1)
        sphere(f'bt{k}', (x, -0.5, H / 2 - t / 2), 0.11, bulb, seg=12)
        sphere(f'bb{k}', (x, -0.5, -H / 2 + t / 2), 0.11, bulb, seg=12)
    for k in range(13):
        z = -H / 2 + 0.5 + (H - 1) * k / 12
        sphere(f'bl{k}', (-W / 2 + t / 2, -0.5, z), 0.11, bulb, seg=12)
        sphere(f'br{k}', (W / 2 - t / 2, -0.5, z), 0.11, bulb, seg=12)
    # ネオンの模様（「↑」と「%」）。真ん中は人の穴になるので、はしに大きく
    ns = 10 if not boss else 12
    up = neon('neonUp', '#3DFF8A' if not boss else '#FF3B5C', ns)
    pc = neon('neonPct', '#FFE14D' if not boss else '#FFFFFF', ns)
    cy = neon('neonCy', '#5CE1FF', ns)
    y = -0.25
    for (cx, cz, s, m) in [(-6.1, 2.2, 1.5, up), (6.0, -2.4, 1.3, up), (-6.4, -3.0, 0.8, cy), (6.6, 3.3, 0.7, cy), (-3.9, 3.9, 0.5, up), (3.7, -4.0, 0.45, cy)]:
        tube('arrow', [(p[0], y, p[2]) for p in arrow_pts(cx, cz, s)], 0.09, m)
    for (cx, cz, s, m) in [(6.0, 1.8, 1.3, pc), (-6.0, -1.6, 1.0, pc), (-2.6, -4.1, 0.4, pc), (2.9, 4.0, 0.42, pc)]:
        tube('pa', [(p[0], y, p[2]) for p in circle_pts(cx - 0.5 * s, cz + 0.55 * s, 0.28 * s)], 0.08, m, closed=True)
        tube('pb', [(p[0], y, p[2]) for p in circle_pts(cx + 0.5 * s, cz - 0.55 * s, 0.28 * s)], 0.08, m, closed=True)
        tube('pl', [(cx + 0.6 * s, y, cz + 0.9 * s), (cx - 0.6 * s, y, cz - 0.9 * s)], 0.08, m)
    if boss:
        crown = neon('crown', '#FFE14D', 12)
        tube('crown', [(x, y, z) for x, z in [(-1.2, 3.6), (-1.2, 4.3), (-0.6, 3.9), (0, 4.5), (0.6, 3.9), (1.2, 4.3), (1.2, 3.6)]], 0.1, crown, closed=True)
    # 正面からの光（rig の照明に加えて、かべが平らに見えないよう 斜めから）
    L = bpy.data.lights.new('wallKey', 'AREA')
    L.energy = 700
    L.size = 10
    o = link(bpy.data.objects.new('wallKey', L))
    o.location = (-6, -12, 7)
    o.rotation_euler = (o.location * -1).to_track_quat('-Z', 'Y').to_euler()
    ortho_front((0, 0, 0), W, H)
    render('boss' if boss else 'wall', 1600, 1000)


# ------------------------------------------------------------------ スタジオ

def floor_material():
    m = bpy.data.materials.new('floor')
    m.use_nodes = True
    nt = m.node_tree
    N, Lk = nt.nodes, nt.links
    b = N.get('Principled BSDF')
    tc = N.new('ShaderNodeTexCoord')
    ch = N.new('ShaderNodeTexChecker')
    ch.inputs['Scale'].default_value = 1.0
    ch.inputs['Color1'].default_value = C('#1C1440')
    ch.inputs['Color2'].default_value = C('#2A1F5A')
    mp = N.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (0.5, 0.5, 0.5)
    Lk.new(tc.outputs['Object'], mp.inputs['Vector'])
    Lk.new(mp.outputs['Vector'], ch.inputs['Vector'])
    Lk.new(ch.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.12
    b.inputs['Coat Weight'].default_value = 0.6
    b.inputs['Coat Roughness'].default_value = 0.03
    return m


def build_stage():
    setup(samples=SAMPLES)
    sc = bpy.context.scene
    sc.render.film_transparent = False
    w = sc.world.node_tree.nodes.get('Background')
    w.inputs[0].default_value = C('#140C2E')
    w.inputs[1].default_value = 0.6
    rnd = random.Random(3)

    floor = floor_material()
    box('floor', (0, 12, -0.1), (26, 50, 0.2), floor)
    # ランウェイ（奥のゲートから手前へ）のふちの光
    edge = neon('edge', '#F7931A', 7)
    for sx in (-1, 1):
        box(f'edge{sx}', (sx * 4.2, 9, 0.02), (0.12, 36, 0.04), edge)
    stripe = neon('stripe', '#7A5CFF', 4)
    for k in range(10):
        yy = -6 + k * 3.2
        box(f'st{k}', (0, yy, 0.015), (8.2, 0.08, 0.03), stripe)

    # 奥のかべ（スタジオのセット）
    back_m = mat('back', C('#241A4E'), 0.6)
    box('back', (0, 27, 6), (30, 0.4, 14), back_m)
    # LED パネル（色とりどりの点）
    led_cols = ['#F7931A', '#FF4FA3', '#5CE1FF', '#7CFF6B', '#FFE14D', '#9B6BFF']
    led_m = [neon(f'led{k}', c, 3.0) for k, c in enumerate(led_cols)]
    for sx in (-1, 1):
        for r in range(7):
            for c in range(6):
                x = sx * (7.0 + c * 1.05)
                z = 1.2 + r * 1.05
                box(f'led{sx}{r}{c}', (x, 26.7, z), (0.9, 0.1, 0.9), led_m[(r + c + (sx > 0)) % len(led_m)] if rnd.random() < 0.55 else back_m, bevel=0.06, segs=2)

    # ゲート（かべが出てくる 穴）
    gate_m = mat('gate', C('#2E2260'), 0.3, metal=0.6)
    gw, gh = 9.0, 7.0
    box('gL', (-gw / 2 - 0.5, 26, gh / 2), (1.0, 1.4, gh), gate_m, bevel=0.15)
    box('gR', (gw / 2 + 0.5, 26, gh / 2), (1.0, 1.4, gh), gate_m, bevel=0.15)
    box('gT', (0, 26, gh + 0.5), (gw + 2, 1.4, 1.0), gate_m, bevel=0.15)
    box('gHole', (0, 33.5, gh / 2), (gw, 0.2, gh), mat('void', C('#07041A'), 0.9))
    gneon = neon('gneon', '#F7931A', 12)
    tube('gn', [(-gw / 2 - 0.05, 25.25, 0.0), (-gw / 2 - 0.05, 25.25, gh + 0.05), (gw / 2 + 0.05, 25.25, gh + 0.05), (gw / 2 + 0.05, 25.25, 0.0)], 0.1, gneon)
    pink = neon('pink', '#FF4FA3', 10)
    tube('gn2', [(-gw / 2 - 0.85, 25.25, 0.0), (-gw / 2 - 0.85, 25.25, gh + 0.85), (gw / 2 + 0.85, 25.25, gh + 0.85), (gw / 2 + 0.85, 25.25, 0.0)], 0.08, pink)
    # ゲートの中の「奥行き」の線（トンネル）
    tun = neon('tun', '#5CE1FF', 2.5)
    for k in range(4):
        d = 27.5 + k * 1.8
        s = 1 - k * 0.12
        tube(f'tn{k}', [(-gw / 2 * s, d, 0.05), (-gw / 2 * s, d, gh * s), (gw / 2 * s, d, gh * s), (gw / 2 * s, d, 0.05)], 0.05, tun)

    # ゲームの看板
    sign_m = mat('sign', C('#120A2A'), 0.4, metal=0.3)
    box('sign', (0, 25.0, 10.0), (15.5, 0.5, 2.8), sign_m, bevel=0.2)
    tube('signRim', [(-7.75, 24.7, 8.6), (-7.75, 24.7, 11.4), (7.75, 24.7, 11.4), (7.75, 24.7, 8.6)], 0.07, neon('rim2', '#FFE14D', 8), closed=True)
    text('t1', 'POSE WALL', 1.3, (0.0, 24.65, 10.0), neon('signT', '#FFFFFF', 6), extrude=0.06)
    # ₿ コインの飾り（看板の左右）
    coin_m = mat('coin', C('#F7931A'), 0.25, metal=0.8)
    for sx in (-1, 1):
        cyl(f'coin{sx}', (sx * 9.4, 25.0, 10.0), 1.15, 0.3, coin_m, axis='Y', seg=48)
        text(f'ct{sx}', 'B', 1.3, (sx * 9.4, 24.8, 10.0), mat(f'cw{sx}', C('#FFF4DC'), 0.3), extrude=0.04)
        box(f'cb1{sx}', (sx * 9.4 - 0.12, 24.8, 10.0), (0.06, 0.06, 1.55), mat(f'cbm{sx}', C('#FFF4DC'), 0.3))

    # トラス（上の照明の骨組み）とスポットライト
    truss_m = mat('truss', C('#9AA0B8'), 0.3, metal=0.9)
    lamp_m = mat('lamp', C('#202030'), 0.4, metal=0.5)
    lens_cols = ['#FFFFFF', '#FFB648', '#FF6FD0', '#5CE1FF']
    for k, yy in enumerate([4.0, 13.0, 21.0]):
        for zz in (11.4, 12.0):
            cyl(f'tr{k}{zz}', (0, yy, zz), 0.07, 26, truss_m, axis='X', seg=10)
        for j in range(14):
            x = -12.5 + j * 1.9
            tube(f'tz{k}{j}', [(x, yy, 11.4), (x + 0.95, yy, 12.0), (x + 1.9, yy, 11.4)], 0.035, truss_m)
        for j in range(6):
            x = -10 + j * 4
            cyl(f'lp{k}{j}', (x, yy, 10.9), 0.32, 0.7, lamp_m, seg=20)
            cyl(f'ln{k}{j}', (x, yy, 10.53), 0.26, 0.04, neon(f'lens{k}{j}', lens_cols[(j + k) % 4], 15), seg=20)

    # 横のかべ（ライトの柱）
    side_m = mat('side', C('#1E1544'), 0.55)
    for sx in (-1, 1):
        box(f'side{sx}', (sx * 13, 12, 6), (0.4, 32, 14), side_m)
        for k in range(6):
            yy = -2 + k * 5
            box(f'col{sx}{k}', (sx * 12.6, yy, 4), (0.4, 0.6, 8), neon(f'colm{sx}{k}', ['#5CE1FF', '#FF4FA3', '#F7931A'][k % 3], 5), bevel=0.1)

    # 観客席（手前の左右に、まるい頭のシルエット）
    seat_m = mat('seat', C('#2A1F55'), 0.6)
    head_m = mat('head', C('#0E0820'), 0.7)
    for sx in (-1, 1):
        for r in range(3):
            yy = -3.5 + r * 1.6
            zz = 0.5 + r * 0.55
            box(f'bench{sx}{r}', (sx * 9.6, yy, zz - 0.3), (5.2, 1.2, 0.4 + r * 0.55), seat_m, bevel=0.05)
            for c in range(5):
                x = sx * (7.7 + c * 0.95 + rnd.uniform(-0.15, 0.15))
                hz = zz + 0.55 + rnd.uniform(-0.05, 0.1)
                sphere(f'hd{sx}{r}{c}', (x, yy, hz), 0.3, head_m, seg=16)
                box(f'bd{sx}{r}{c}', (x, yy, hz - 0.55), (0.62, 0.4, 0.7), head_m, bevel=0.15)

    # 照明：上からのスポット（色つき）と正面
    for k, (x, col) in enumerate([(-6, (1.0, 0.7, 0.4)), (6, (0.6, 0.7, 1.0)), (0, (1.0, 0.5, 0.9))]):
        L = bpy.data.lights.new(f'spot{k}', 'SPOT')
        L.energy = 9000
        L.color = col
        L.spot_size = math.radians(38)
        L.spot_blend = 0.6
        o = link(bpy.data.objects.new(f'spot{k}', L))
        o.location = (x, 13 + k, 11)
        o.rotation_euler = (Vector((x * 0.3, 6 + k * 3, 0)) - o.location).to_track_quat('-Z', 'Y').to_euler()
    L = bpy.data.lights.new('gateGlow', 'AREA')
    L.energy = 260
    L.color = (1.0, 0.65, 0.3)
    L.size = 8
    o = link(bpy.data.objects.new('gateGlow', L))
    o.location = (0, 22, 3.5)
    o.rotation_euler = (math.radians(90), 0, math.radians(180))

    # カメラ：手前から奥のゲートを見る（ゲームの消失点＝ゲートの中心）
    cam_d = bpy.data.cameras.new('Cam')
    cam = link(bpy.data.objects.new('Cam', cam_d))
    sc.camera = cam
    cam_d.lens = 24
    cam.location = (0, -10, 4.2)
    cam.rotation_euler = (Vector((0, 26, 2.5)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam_d.clip_end = 200
    render('stage', 1920, 1080)


# ------------------------------------------------------------------ 紙吹雪

def build_confetti():
    """白い紙（ゲームで色をつける）・星・₿コイン。1枚ずつ 96px"""
    shapes = {
        'conf_paper': None,
        'conf_curl': None,
        'conf_star': None,
        'conf_coin': None,
    }
    for name in shapes:
        setup(samples=24)
        sc = bpy.context.scene
        sc.render.film_transparent = True
        white = mat('w', C('#FFFFFF'), 0.45)
        if name == 'conf_paper':
            o = box('p', (0, 0, 0), (1.2, 0.04, 0.7), white, bevel=0.02)
            o.rotation_euler = (math.radians(20), math.radians(25), math.radians(10))
        elif name == 'conf_curl':
            bm = bmesh.new()
            n = 20
            vs = []
            for k in range(n + 1):
                t = k / n
                a = t * math.pi * 1.4
                x = math.cos(a) * 0.45
                y = math.sin(a) * 0.45
                z = -0.6 + t * 1.2
                vs.append((bm.verts.new((x, y, z - 0.12)), bm.verts.new((x, y, z + 0.12))))
            for k in range(n):
                bm.faces.new((vs[k][0], vs[k + 1][0], vs[k + 1][1], vs[k][1]))
            o = mesh_obj('c', bm, white, smooth=True)
            s = o.modifiers.new('sol', 'SOLIDIFY')
            s.thickness = 0.03
            o.rotation_euler = (math.radians(70), 0, math.radians(30))
        elif name == 'conf_star':
            bm = bmesh.new()
            top = []
            bot = []
            for k in range(10):
                a = math.pi / 2 + k * math.pi / 5
                r = 0.6 if k % 2 == 0 else 0.26
                top.append(bm.verts.new((math.cos(a) * r, -0.08, math.sin(a) * r)))
                bot.append(bm.verts.new((math.cos(a) * r, 0.08, math.sin(a) * r)))
            ct = bm.verts.new((0, -0.2, 0))
            cb = bm.verts.new((0, 0.2, 0))
            for k in range(10):
                j = (k + 1) % 10
                bm.faces.new((ct, top[j], top[k]))
                bm.faces.new((cb, bot[k], bot[j]))
                bm.faces.new((top[k], top[j], bot[j], bot[k]))
            o = mesh_obj('s', bm, mat('gold', C('#FFD23F'), 0.25, metal=0.7))
            o.rotation_euler = (0, math.radians(15), math.radians(12))
        else:
            o = cyl('coin', (0, 0, 0), 0.55, 0.12, mat('cg', C('#F7931A'), 0.25, metal=0.8), axis='Y', seg=40)
            t = text('ct', 'B', 0.7, (0, -0.07, 0), mat('cw', C('#FFF4DC'), 0.3), extrude=0.02)
            o.rotation_euler = (0, math.radians(18), 0)
            t.rotation_euler = (math.radians(90), math.radians(18), 0)
        ortho_front((0, 0, 0), 1.5, 1.5)
        render(name, 96, 96)


if want('wall'):
    build_wall(False)
if want('boss'):
    build_wall(True)
if want('stage'):
    build_stage()
if want('confetti'):
    build_confetti()
