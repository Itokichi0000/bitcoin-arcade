"""ビッティシューターの絵（プリレンダーのスプライト）を Blender で作る。

実行（作業コピーのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python games/bitty-shooter/art/build.py -- [名前,名前...] [--preview]

- 1 BU = 100px（正面からの正射影。テクスチャの大きさ＝ゲーム内の表示の大きさ）
- 中間の PNG は scratchpad（環境変数 BS_TMP、なければ /tmp/bs-art）、WebP は src/assets/ に書く
- 照明・色管理は tools/blender/rig.py（全ゲーム共通）
"""
import math
import os
import subprocess
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import rig  # noqa: E402

ASSETS = os.path.join(HERE, '..', 'src', 'assets')
TMP = os.environ.get('BS_TMP', '/tmp/bs-art')
os.makedirs(ASSETS, exist_ok=True)
os.makedirs(TMP, exist_ok=True)

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = '--preview' in argv
ONLY = set(a for a in argv if not a.startswith('--'))
if ONLY:
    ONLY = set(','.join(ONLY).split(','))

OUTLINE = (0x1A / 255, 0x0F / 255, 0x2E / 255)
H = rig.hexcolor

# ---------------------------------------------------------------- 部品
_mats = {}


def mat(name, hexc, rough=0.45, metal=0.0, coat=0.0, emit=None, strength=1.0, sss=0.0, alpha=1.0):
    key = (name, hexc, rough, metal, coat, emit, strength, sss, alpha)
    if key in _mats:
        return _mats[key]
    m = rig.material(name, H(hexc), rough, metal, H(emit) if emit else None, strength)
    b = m.node_tree.nodes['Principled BSDF']
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.08
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (0.4, 0.2, 0.1)
        b.inputs['Subsurface Scale'].default_value = 0.05
    if alpha < 1:
        b.inputs['Alpha'].default_value = alpha
    _mats[key] = m
    return m


def _finish(o, m, smooth=True, bevel=0.0, seg=3, subsurf=0):
    if m is not None:
        o.data.materials.append(m)
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
    if bevel:
        md = o.modifiers.new('bev', 'BEVEL')
        md.width = bevel
        md.segments = seg
        md.limit_method = 'ANGLE'
    if subsurf:
        md = o.modifiers.new('sub', 'SUBSURF')
        md.levels = subsurf
        md.render_levels = subsurf
    return o


def _place(o, loc, rot, scale):
    o.location = loc
    o.rotation_euler = [math.radians(a) for a in rot]
    o.scale = scale if isinstance(scale, (tuple, list)) else (scale, scale, scale)


def sphere(loc, scale, m, rot=(0, 0, 0), seg=48):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=seg, ring_count=seg // 2)
    o = bpy.context.active_object
    _place(o, loc, rot, scale)
    return _finish(o, m)


def box(loc, size, m, rot=(0, 0, 0), bevel=0.02, seg=4):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.active_object
    _place(o, loc, rot, size)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return _finish(o, m, smooth=True, bevel=bevel, seg=seg)


def cyl(loc, r, depth, m, rot=(90, 0, 0), bevel=0.0, verts=64, scale=None):
    """既定では手前（-Y）を向く円柱（コインの面など）"""
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts)
    o = bpy.context.active_object
    _place(o, loc, rot, scale or (1, 1, 1))
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    _finish(o, m, smooth=False, bevel=bevel, seg=3)
    # 側面だけなめらかに
    for p in o.data.polygons:
        p.use_smooth = len(p.vertices) == 4
    return o


def torus(loc, R, r, m, rot=(90, 0, 0), scale=None):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=72, minor_segments=18)
    o = bpy.context.active_object
    _place(o, loc, rot, scale or (1, 1, 1))
    return _finish(o, m)


def cone(loc, r1, r2, depth, m, rot=(0, 0, 0), verts=32):
    bpy.ops.mesh.primitive_cone_add(radius1=r1, radius2=r2, depth=depth, vertices=verts)
    o = bpy.context.active_object
    _place(o, loc, rot, (1, 1, 1))
    return _finish(o, m)


def prism(points, depth, m, y=0.0, bevel=0.02, seg=3):
    """XZ 平面の多角形を Y 方向に厚みをつけた板（手前が -Y）"""
    me = bpy.data.meshes.new('prism')
    bm = bmesh.new()
    front = [bm.verts.new((x, y - depth / 2, z)) for x, z in points]
    back = [bm.verts.new((x, y + depth / 2, z)) for x, z in points]
    bm.faces.new(front[::-1])
    bm.faces.new(back)
    n = len(points)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([front[i], front[j], back[j], back[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('prism', me)
    bpy.context.scene.collection.objects.link(o)
    _finish(o, m, smooth=False, bevel=bevel, seg=seg)
    return o


def tube(pts, r, m, taper=None):
    """点列を通る丸いチューブ（うで・ひも）"""
    cu = bpy.data.curves.new('tube', 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = r
    cu.bevel_resolution = 6
    cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts):
        bp.co = p
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
    o = bpy.data.objects.new('tube', cu)
    bpy.context.scene.collection.objects.link(o)
    o.data.materials.append(m)
    return o


def text(body, loc, size, depth, m, rot=(90, 0, 0), bold=True):
    cu = bpy.data.curves.new('txt', 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = depth
    cu.bevel_depth = depth * 0.35
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    o = bpy.data.objects.new('txt', cu)
    bpy.context.scene.collection.objects.link(o)
    _place(o, loc, rot, (1, 1, 1))
    o.data.materials.append(m)
    return o


def btc(loc, size, depth, m, tilt=14):
    """₿（B に たての線を2本たす。フォントに ₿ がなくても描ける）"""
    o = text('B', loc, size, depth, m)
    o.rotation_euler = (math.radians(90), math.radians(tilt), 0)
    objs = [o]
    for dx in (-0.12, 0.1):
        for dz in (0.36, -0.36):
            # B の上下に はみ出す 2本の線
            x = loc[0] + dx * size
            z = loc[2] + dz * size
            b = box((x, loc[1], z), (0.075 * size, depth * 2, 0.16 * size), m, bevel=0.01 * size)
            # 傾きにあわせる
            b.rotation_euler = (0, math.radians(tilt), 0)
            cx, cz = loc[0], loc[2]
            ang = math.radians(tilt)
            rx, rz = x - cx, z - cz
            b.location = (cx + rx * math.cos(ang) + rz * math.sin(ang), loc[1], cz - rx * math.sin(ang) + rz * math.cos(ang))
            objs.append(b)
    return objs


# ---------------------------------------------------------------- カメラ・書き出し
def camera(w, h, center=(0, 0), tilt=4.0):
    sc = bpy.context.scene
    cd = bpy.data.cameras.new('Cam')
    cd.type = 'ORTHO'
    cd.ortho_scale = max(w, h) / 100
    cd.clip_end = 100
    cam = bpy.data.objects.new('Cam', cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    t = math.radians(tilt)
    d = 30
    cam.location = (center[0], -d * math.cos(t), center[1] + d * math.sin(t))
    cam.rotation_euler = (math.radians(90) - t, 0, 0)
    return cam


def outline(png, px):
    """透過PNGのまわりに、ふちどり（全キャラ共通の色）をつける"""
    if px <= 0:
        return
    img = bpy.data.images.load(png)
    w, h = img.size
    a = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(img)
    al = a[:, :, 3]
    pad = int(math.ceil(px)) + 1
    P = np.pad(al, pad)
    dil = np.zeros_like(al)
    r2 = px * px
    for dy in range(-pad, pad + 1):
        for dx in range(-pad, pad + 1):
            d2 = dx * dx + dy * dy
            if d2 > (px + 0.5) ** 2:
                continue
            k = 1.0 if d2 <= r2 else (px + 0.5 - math.sqrt(d2))
            sh = P[pad + dy:pad + dy + h, pad + dx:pad + dx + w] * max(0.0, min(1.0, k))
            dil = np.maximum(dil, sh)
    out = np.zeros_like(a)
    sa = al[..., None]
    oa = dil[..., None] * (1 - sa)
    ta = sa + oa
    rgb = a[:, :, :3] * sa + np.array(OUTLINE, dtype=np.float32) * oa
    out[:, :, :3] = np.where(ta > 1e-5, rgb / np.maximum(ta, 1e-5), 0)
    out[:, :, 3:] = ta
    img2 = bpy.data.images.new('ol', w, h, alpha=True)
    img2.pixels = out.ravel()
    img2.filepath_raw = png
    img2.file_format = 'PNG'
    img2.save()
    bpy.data.images.remove(img2)


def webp(png, name, q=86):
    dst = os.path.join(ASSETS, name + '.webp')
    subprocess.run(['cwebp', '-quiet', '-q', str(q), '-alpha_q', '100', '-exact', png, '-o', dst], check=True)
    print('[bs] wrote', dst, os.path.getsize(dst))


def shoot(name, w, h, center=(0, 0), ol=2.0, samples=48, tilt=4.0, q=86):
    rig_scene = bpy.context.scene
    if rig_scene.render.engine == 'CYCLES':
        rig_scene.cycles.samples = 24 if PREVIEW else samples
    camera(w, h, center, tilt)
    png = os.path.join(TMP, name + '.png')
    rig.render(png, width=w, height=h)
    outline(png, ol)
    webp(png, name, q)


def want(name):
    return not ONLY or name in ONLY or name.rstrip('0123456789') in ONLY


# ---------------------------------------------------------------- かお（てき共通）
DARK = '#1A0F2E'


def face(cx, cz, s, mood, look=0.0, y=-0.2, angry=1.0):
    """おこった かお。mood 0=歯をくいしばる 1=さけぶ。s は大きさ（1 = コインくらい）"""
    white = mat('eyewhite', '#FFFFFF', 0.25, coat=0.6)
    pupil = mat('pupil', '#160F2A', 0.15, coat=1.0)
    shine = mat('shine', '#FFFFFF', 0.2, emit='#FFFFFF', strength=3)
    brow = mat('brow', DARK, 0.5)
    cheek = mat('cheek', '#FF6B8A', 0.6, alpha=0.75)
    for sx in (-1, 1):
        ex = cx + sx * 0.105 * s
        sphere((ex, y, cz), (0.072 * s, 0.035 * s, 0.08 * s), white)
        px = ex + (0.012 + look * 0.02) * s
        sphere((px, y - 0.03 * s, cz - 0.016 * s), (0.04 * s, 0.02 * s, 0.047 * s), pupil)
        sphere((px - 0.012 * s, y - 0.048 * s, cz + 0.004 * s), (0.014 * s, 0.006 * s, 0.014 * s), shine)
        # まゆ（つりあがり）
        box((cx + sx * 0.12 * s, y - 0.04 * s, cz + 0.105 * s), (0.17 * s, 0.04 * s, 0.045 * s), brow,
            rot=(0, -sx * 24 * angry, 0), bevel=0.018 * s)
        sphere((cx + sx * 0.19 * s, y + 0.005 * s, cz - 0.09 * s), (0.055 * s, 0.015 * s, 0.032 * s), cheek)
    mz = cz - 0.15 * s
    if mood == 1:
        box((cx, y - 0.01 * s, mz), (0.16 * s, 0.05 * s, 0.12 * s), mat('mouth', '#3A0D1C', 0.4), bevel=0.05 * s)
        sphere((cx, y - 0.045 * s, mz - 0.03 * s), (0.05 * s, 0.015 * s, 0.028 * s), mat('tongue', '#FF5A78', 0.35))
        box((cx, y - 0.04 * s, mz + 0.045 * s), (0.12 * s, 0.02 * s, 0.025 * s), white, bevel=0.008 * s)
    else:
        box((cx, y - 0.01 * s, mz), (0.18 * s, 0.05 * s, 0.07 * s), white, bevel=0.022 * s)
        for dx in (-0.03, 0.03):
            box((cx + dx * s, y - 0.035 * s, mz), (0.008 * s, 0.01 * s, 0.07 * s), brow, bevel=0)
        box((cx, y - 0.035 * s, mz), (0.18 * s, 0.01 * s, 0.008 * s), brow, bevel=0)


# ---------------------------------------------------------------- てき
def build_coin(f):
    gold = mat('gold', '#FFD23A', 0.32, metal=0.12, coat=0.8, sss=0.05, emit='#FFC21A', strength=0.25)
    rim = mat('goldrim', '#F0A318', 0.3, metal=0.2, coat=0.6, emit='#E08A10', strength=0.15)
    shoe = mat('shoe', '#5A3A14', 0.45, coat=0.5)
    sole = mat('sole', '#2A1A0A', 0.6)
    cz = 0.04
    cyl((0, 0, cz), 0.34, 0.14, gold, bevel=0.03)
    torus((0, -0.07, cz), 0.335, 0.045, rim)
    # ぎざぎざ（ふちの みぞ）
    for i in range(44):
        a = i / 44 * math.tau
        box((math.cos(a) * 0.378, 0, cz + math.sin(a) * 0.378), (0.02, 0.1, 0.03), rim, rot=(0, -math.degrees(a), 0), bevel=0.006)
    torus((0, -0.075, cz), 0.27, 0.014, rim)
    # あし（くつ）
    for sx, up in ((-1, f == 1), (1, f == 0)):
        z = -0.39 + (0.05 if up else 0)
        box((sx * 0.15, -0.02, z), (0.17, 0.16, 0.1), shoe, bevel=0.045)
        box((sx * 0.15, -0.02, z - 0.045), (0.175, 0.165, 0.025), sole, bevel=0.01)
        box((sx * 0.12, -0.02, z + 0.08), (0.04, 0.04, 0.12), sole, bevel=0.015)
    face(0, cz - 0.01, 1.08, f, y=-0.1)


def build_bill(f):
    paper = mat('paper', '#93DC84', 0.75, sss=0.2)
    ink = mat('ink', '#2F7A3A', 0.6)
    win = mat('billwin', '#EFFDE6', 0.6)
    glove = mat('glove', '#FFFFFF', 0.4, coat=0.3)
    # さつ（すこし そって、紙が波うつ）
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=40, y_subdivisions=24, size=1)
    o = bpy.context.active_object
    o.rotation_euler = (math.radians(90), 0, 0)
    o.scale = (0.98, 0.6, 1)
    bpy.ops.object.transform_apply(rotation=True, scale=True)
    bend = 0.035 if f else -0.035
    for v in o.data.vertices:
        x, z = v.co.x, v.co.z
        v.co.z = z + bend * (1 - (x / 0.49) ** 2)
        v.co.y = 0.04 * math.sin(x * 7 + (1.5 if f else 0)) - 0.03 * (1 - (x / 0.49) ** 2)
    md = o.modifiers.new('sol', 'SOLIDIFY')
    md.thickness = 0.035
    _finish(o, paper, smooth=True)
    wobble = lambda x: 0.04 * math.sin(x * 7 + (1.5 if f else 0)) - 0.03 * (1 - (x / 0.49) ** 2)  # noqa: E731
    by = lambda x, z=0: wobble(x)  # noqa: E731
    # わくの もよう（こい みどりの すじ）
    for z in (0.21, -0.21):
        for i in range(9):
            x = -0.36 + i * 0.09
            box((x, by(x) - 0.03, z + bend * (1 - (x / 0.49) ** 2)), (0.07, 0.015, 0.018), ink, bevel=0.005)
    for x in (-0.4, 0.4):
        for i in range(4):
            z = -0.135 + i * 0.09
            box((x, by(x) - 0.03, z), (0.018, 0.015, 0.07), ink, bevel=0.005)
    for x, z in ((-0.4, 0.21), (0.4, 0.21), (-0.4, -0.21), (0.4, -0.21)):
        cyl((x, by(x) - 0.03, z + bend * (1 - (x / 0.49) ** 2)), 0.045, 0.02, ink, bevel=0.006)
        cyl((x, by(x) - 0.042, z + bend * (1 - (x / 0.49) ** 2)), 0.02, 0.01, win)
    # かおの まど
    cyl((0, by(0) - 0.03, bend), 0.25, 0.02, win, bevel=0.008, scale=(1, 0.88, 1))
    torus((0, by(0) - 0.04, bend), 0.25, 0.012, ink, scale=(1, 0.88, 1))
    # うで（ばたばた）＋てぶくろ
    ay = 0.3 if f else -0.26
    for sx in (-1, 1):
        x0 = sx * 0.48
        tube([(x0 - sx * 0.03, 0, 0), (sx * 0.56, -0.02, ay * 0.45), (sx * 0.6, -0.02, ay)], 0.03, ink)
        sphere((sx * 0.6, -0.04, ay), (0.07, 0.06, 0.07), glove)
        sphere((sx * 0.6 - sx * 0.045, -0.06, ay + 0.03), (0.03, 0.025, 0.035), glove)
    face(0, bend - 0.01, 0.86, f, look=(1 if f else -1), y=by(0) - 0.07)


def build_tag(f):
    red = mat('tagred', '#FF4A62', 0.38, coat=0.7, sss=0.1)
    edge = mat('tagedge', '#FFB3BE', 0.4)
    metal = mat('grommet', '#D8D2E8', 0.25, metal=1.0)
    hole = mat('hole', '#0D0820', 0.8)
    string = mat('string', '#FFF4D8', 0.7)
    yel = mat('sticker', '#FFD23F', 0.35, coat=0.6)
    dark = mat('pct', DARK, 0.4)
    pts = [(-0.48, 0), (-0.24, 0.34), (0.56, 0.34), (0.56, -0.34), (-0.24, -0.34)]
    prism(pts, 0.09, red, bevel=0.035, seg=4)
    inner = [(-0.4, 0), (-0.205, 0.28), (0.5, 0.28), (0.5, -0.28), (-0.205, -0.28)]
    # うちがわの ふち（白い すじ）
    for i in range(5):
        a, b = inner[i], inner[(i + 1) % 5]
        mx, mz = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        ang = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        box((mx, -0.05, mz), (L, 0.01, 0.014), edge, rot=(0, -ang, 0), bevel=0.004)
    # あな（金属の わ）
    cyl((-0.33, -0.04, 0), 0.05, 0.03, hole)
    torus((-0.33, -0.055, 0), 0.055, 0.018, metal)
    # ひも（ゆれる）
    if f:
        tube([(-0.33, -0.06, 0), (-0.48, -0.03, 0.12), (-0.56, -0.02, 0.32)], 0.012, string)
    else:
        tube([(-0.33, -0.06, 0), (-0.5, -0.03, -0.04), (-0.6, -0.02, -0.3)], 0.012, string)
    # かお
    face(0.14, -0.04, 0.9, f, look=(1 if f else 0), y=-0.08)
    # ％ シール
    cyl((0.46, -0.06, 0.24), 0.135, 0.04, yel, bevel=0.012)
    t = text('%', (0.46, -0.09, 0.235), 0.22, 0.012, dark)
    t.data.offset = 0.006  # 小さくても よめるよう 太く


ENEMY_SPECS = {'coin': (100, 100, build_coin), 'bill': (128, 92, build_bill), 'tag': (128, 92, build_tag)}


# ---------------------------------------------------------------- ボス（インフレだいまおう）
def build_boss(f, stage):
    """stage 0=ふつう 1=おこった 2=ほんき"""
    cape_c = ['#3B1460', '#4A1258', '#5A0C2E'][stage]
    lining_c = ['#8E1A4A', '#B0204E', '#E0143C'][stage]
    head_c = ['#E9C8F7', '#F5B3D2', '#FF8FA8'][stage]
    eye_c = ['#FFB000', '#FF7A00', '#FF2A3A'][stage]
    cape = mat('cape%d' % stage, cape_c, 0.55, sss=0.0, coat=0.2)
    lining = mat('lining%d' % stage, lining_c, 0.4, emit=(lining_c if stage == 2 else None), strength=0.4)
    bundle_a = mat('bundleA', '#C978E2', 0.6)
    bundle_b = mat('bundleB', '#A653C7', 0.6)
    edge = mat('papere', '#F7EAFF', 0.7)
    gold = mat('bgold', '#FFC93A', 0.3, metal=0.4, coat=0.6)
    skin = mat('bskin%d' % stage, head_c, 0.45, sss=0.25, coat=0.15)
    fist = mat('bfist', '#D7A8EE', 0.45, sss=0.2)
    arm = mat('barm', '#9A45BC', 0.55)
    horn = mat('horn', '#F4EAD2', 0.35, coat=0.4)
    dark = mat('bdark', DARK, 0.45)
    mouth = mat('bmouth', '#2A0A1E', 0.4)
    tongue = mat('btongue', '#FF4D6E', 0.35)
    white = mat('bwhite', '#FFFFFF', 0.25, coat=0.6)
    iris = mat('biris%d' % stage, eye_c, 0.3, emit=eye_c, strength=4 if stage == 2 else 2.5)
    Z = lambda py: 1.9 - py / 100  # noqa: E731  キャンバスの y(px) → z
    # マント（うしろに カーブした 板）
    cape_pts = [(-1.4, Z(120)), (-2.0, Z(230)), (-2.3, Z(368)), (-1.5, Z(340)), (-0.9, Z(372)), (0, Z(344)),
                (0.9, Z(372)), (1.5, Z(340)), (2.3, Z(368)), (2.0, Z(230)), (1.4, Z(120))]
    c = prism(cape_pts, 0.08, cape, y=0.5, bevel=0.03)
    for v in c.data.vertices:
        v.co.y += 0.12 * (v.co.x ** 2) - 0.0
    lin_l = [(-1.2, Z(140)), (-1.85, Z(250)), (-1.95, Z(345)), (-1.42, Z(328)), (-1.08, Z(170))]
    for sx in (-1, 1):
        pts = [(sx * x if sx > 0 else x, z) for x, z in lin_l]
        if sx > 0:
            pts = [(-x, z) for x, z in lin_l][::-1]
        l2 = prism(pts, 0.04, lining, y=0.35, bevel=0.015)
        for v in l2.data.vertices:
            v.co.y += 0.12 * (v.co.x ** 2) - 0.0
    # からだ（さつたば を つみかさねた）
    for i in range(5):
        y = 150 + i * 36
        w = (250 - i * 10) / 100
        mid = Z(y + 20)
        box((0, 0, mid), (w, 0.9, 0.38), bundle_a if i % 2 == 0 else bundle_b, bevel=0.09, seg=4)
        # 紙の はし（しろい すじ）
        for k in range(3):
            box((0, -0.44, mid + 0.1 - k * 0.1), (w - 0.25, 0.04, 0.025), edge, bevel=0.01)
    # おび（きん）
    box((0, -0.47, Z(243)), (0.52, 0.06, 1.86), gold, bevel=0.04)
    # むねの エンブレム
    em = mat('emb%d' % stage, '#FF3355' if stage == 2 else '#FFE27A', 0.25, metal=0.0 if stage == 2 else 0.6,
             coat=0.8, emit=('#FF3355' if stage == 2 else None), strength=0.6)
    cyl((0, -0.52, Z(262)), 0.42, 0.1, em, bevel=0.03)
    torus((0, -0.57, Z(262)), 0.42, 0.04, gold)
    text('%', (0, -0.6, Z(264)), 0.55, 0.03, dark)
    # うで（こぶし）
    fy = Z(175 if f else 225)
    for sx in (-1, 1):
        tube([(sx * 1.15, -0.1, Z(178)), (sx * 1.6, -0.2, (Z(178) + fy) / 2 + 0.08), (sx * 1.92, -0.25, fy)], 0.11, arm)
        sphere((sx * 2.0, -0.3, fy), (0.33, 0.3, 0.3), fist)
        for k in range(3):
            sphere((sx * (1.86 + k * 0.0), -0.56, fy + 0.13 - k * 0.12), (0.1, 0.07, 0.065), fist)
        # そでぐち（きん）
        torus((sx * 1.72, -0.24, fy + (Z(178) - fy) * 0.25), 0.15, 0.04, gold, rot=(90, 0, sx * 60))
    # あたま
    hz = Z(127)
    box((0, -0.2, hz), (2.36, 1.1, 1.5), skin, bevel=0.48, seg=8)
    # つの
    for sx in (-1, 1):
        tube([(sx * 0.95, -0.1, Z(80)), (sx * 1.45, -0.1, Z(52)), (sx * 1.55, -0.1, Z(14))], 0.12, horn)
        cone((sx * 1.55, -0.1, Z(6)), 0.12, 0.0, 0.2, horn, rot=(0, sx * -8, 0))
    # かんむり
    cyl((0, -0.1, Z(62)), 0.82, 0.22, gold, rot=(0, 0, 0), bevel=0.03, scale=(1, 0.55, 1))
    for k, (x, hgt) in enumerate(((-0.72, 0.42), (-0.38, 0.32), (0, 0.6), (0.38, 0.32), (0.72, 0.42))):
        cone((x, -0.42 + abs(x) * 0.12, Z(62) + 0.1 + hgt / 2), 0.16, 0.02, hgt, gold)
        sphere((x, -0.48 + abs(x) * 0.12, Z(62) + 0.1 + hgt), (0.06, 0.06, 0.06), gold)
    for x, col in ((0, '#FF3355'), (-0.5, '#3DD6FF'), (0.5, '#3DDC84')):
        sphere((x, -0.58 + abs(x) * 0.1, Z(56)), (0.1, 0.06, 0.1), mat('gem' + col, col, 0.08, coat=1.0, emit=col, strength=0.6))
    # め（ひかる）
    for sx in (-1, 1):
        sphere((sx * 0.56, -0.74, Z(110)), (0.36, 0.08, 0.17), white, rot=(0, sx * -12, 0))
        sphere((sx * 0.54, -0.8, Z(112)), (0.14, 0.05, 0.14), iris)
        sphere((sx * 0.54, -0.85, Z(112)), (0.05, 0.02, 0.1), mat('slit', '#1A0610', 0.2))
        sphere((sx * 0.5, -0.87, Z(106)), (0.03, 0.01, 0.03), mat('shine', '#FFFFFF', 0.2, emit='#FFFFFF', strength=3))
        # まゆ（ほんきほど つりあがる）
        ang = [18, 26, 32][stage]
        box((sx * 0.6, -0.8, Z(86) - stage * 0.03), (0.9, 0.12, 0.16), dark, rot=(0, -sx * ang, 0), bevel=0.06)
    # くち
    if f:
        box((0, -0.72, Z(167)), (1.28, 0.12, 0.54), mouth, bevel=0.2, seg=6)
        sphere((0, -0.77, Z(184)), (0.36, 0.05, 0.12), tongue)
    else:
        box((0, -0.72, Z(162)), (1.28, 0.12, 0.28), mouth, bevel=0.12, seg=6)
    ty = Z(140 if f else 150)
    for sx in (-1, 1):
        cone((sx * 0.41, -0.79, ty - 0.11), 0.09, 0.0, 0.24, white, rot=(180, 0, 0))
    # おこりマーク・ゆげ
    if stage >= 1:
        vein = mat('vein', '#FF2A3A', 0.35, emit='#FF2A3A', strength=1.2)
        vx, vz = 1.0, Z(68)
        for a in (45, 135, 225, 315):
            r = math.radians(a)
            box((vx + math.cos(r) * 0.1, -0.78, vz + math.sin(r) * 0.1), (0.14, 0.05, 0.05), vein,
                rot=(0, -a + 45, 0), bevel=0.02)
    if stage == 2:
        steam = mat('steam', '#FFE3EA', 0.8, alpha=0.85)
        for sx in (-1, 1):
            for k, (dx, dz, r) in enumerate(((0.0, 0.0, 0.13), (0.12, 0.14, 0.1), (0.02, 0.27, 0.08))):
                sphere((sx * (1.42 + dx), -0.2, Z(150) + 0.0 + dz), (r, r, r), steam)


# ---------------------------------------------------------------- じぶんの機体・みかた機
def build_ship():
    """bitty くんが のる ホバーマシン（正面、少し上から）"""
    white = mat('hull', '#F4F1EA', 0.32, coat=0.8)
    orange = mat('shipor', '#F7931A', 0.35, coat=0.7)
    dark = mat('shipdk', '#2A2140', 0.4, metal=0.3)
    glass = mat('lamp', '#7AE7FF', 0.1, emit='#7AE7FF', strength=4)
    jet = mat('jet', '#FF9A2E', 0.2, emit='#FF8A1E', strength=2.5)
    # 円盤
    sphere((0, 0, 0), (0.62, 0.42, 0.13), white)
    torus((0, 0, -0.01), 0.6, 0.05, orange, rot=(0, 0, 0), scale=(1, 0.68, 1))
    sphere((0, 0, -0.07), (0.5, 0.33, 0.09), dark)
    # ランプ（ふちに ならぶ）
    for i in range(9):
        x = -0.44 + i * 0.11
        zz = -0.03 - 0.04 * (1 - (x / 0.5) ** 2)
        sphere((x, -0.38 * math.sqrt(max(0.0, 1 - (x / 0.64) ** 2)) - 0.02, zz), (0.026, 0.02, 0.026), glass)
    # のる ところ（立つ台）
    cyl((0, 0, 0.1), 0.24, 0.08, orange, rot=(0, 0, 0), bevel=0.02, scale=(1, 0.6, 1))
    # 左右の エンジン
    for sx in (-1, 1):
        sphere((sx * 0.66, 0.02, -0.02), (0.13, 0.13, 0.16), orange)
        cyl((sx * 0.66, 0.02, -0.17), 0.085, 0.06, dark, rot=(0, 0, 0), bevel=0.01)
        cone((sx * 0.66, 0.02, -0.26), 0.07, 0.015, 0.14, jet, rot=(180, 0, 0))
        sphere((sx * 0.62, -0.1, 0.04), (0.035, 0.02, 0.035), glass)
    # ₿ のマーク（まえ）
    for o in btc((0, -0.42, -0.0), 0.13, 0.01, mat('shipbtc', '#FFFFFF', 0.3, emit='#FFFFFF', strength=0.5)):
        pass


def build_ally():
    """みかた機（オレンジの ちいさな ジェット。上を むく）"""
    orange = mat('allyor', '#F7931A', 0.35, coat=0.7)
    white = mat('allyw', '#F4F1EA', 0.35, coat=0.6)
    canopy = mat('canopy', '#9BEFFF', 0.05, coat=1.0, emit='#3DD6FF', strength=0.6)
    dark = mat('allydk', '#2A2140', 0.4, metal=0.3)
    jet = mat('ajet', '#FF9A2E', 0.2, emit='#FF8A1E', strength=2.5)
    sphere((0, 0, 0.02), (0.13, 0.12, 0.36), orange)
    cone((0, 0, 0.36), 0.08, 0.0, 0.14, white)
    sphere((0, -0.07, 0.08), (0.065, 0.06, 0.12), canopy)
    wing = [(0.08, 0.12), (0.44, -0.12), (0.44, -0.2), (0.1, -0.14)]
    for sx in (-1, 1):
        prism([(sx * x, z) for x, z in (wing if sx > 0 else wing[::-1])], 0.04, orange, bevel=0.015)
        box((sx * 0.42, 0, -0.14), (0.04, 0.06, 0.16), white, bevel=0.015)
        cyl((sx * 0.08, 0.02, -0.33), 0.05, 0.08, dark, rot=(0, 0, 0), bevel=0.01)
        cone((sx * 0.08, 0.02, -0.4), 0.04, 0.005, 0.1, jet, rot=(180, 0, 0))
    box((0, -0.1, -0.1), (0.05, 0.02, 0.2), white, bevel=0.008)


# ---------------------------------------------------------------- 弾・アイテム
def build_bolt():
    core = mat('boltc', '#FFFFFF', 0.3, emit='#FFFBE0', strength=6)
    glow = mat('boltg', '#FFE066', 0.3, emit='#FFD23F', strength=4)
    pts = [(0.14, 0.26), (0.02, -0.01), (0.11, -0.01), (0.06, -0.26), (0.21, 0.07), (0.12, 0.07), (0.18, 0.26)]
    pts = [(x - 0.11, z) for x, z in pts]
    prism(pts, 0.05, glow, bevel=0.012)
    inner = [(0.155, 0.2), (0.07, 0.02), (0.13, 0.02), (0.1, -0.14), (0.165, 0.04), (0.115, 0.04), (0.165, 0.2)]
    prism([(x - 0.11, z) for x, z in inner], 0.03, core, y=-0.03, bevel=0.006)


def build_ebullet():
    red = mat('eb', '#FF3B6B', 0.12, coat=1.0, emit='#FF2D6A', strength=1.6)
    sphere((0, 0, -0.06), (0.1, 0.1, 0.12), red)
    cone((0, 0, 0.08), 0.098, 0.0, 0.22, red)
    sphere((-0.03, -0.08, -0.04), (0.03, 0.02, 0.05), mat('ebh', '#FFFFFF', 0.1, emit='#FFE0EA', strength=3))


def build_bbullet():
    orb = mat('bb', '#FF9F1C', 0.2, coat=0.9, emit='#FF8A00', strength=0.9)
    sphere((0, 0, 0), (0.18, 0.18, 0.18), orb)
    cyl((0, -0.15, 0), 0.11, 0.04, mat('bbf', '#FFF1C1', 0.3, emit='#FFF1C1', strength=0.4), bevel=0.01)
    text('%', (0, -0.18, -0.005), 0.15, 0.008, mat('bbt', '#B03A00', 0.4))


def build_pbullet():
    orb = mat('pb', '#C86BFF', 0.15, coat=1.0, emit='#B44DFF', strength=1.8)
    sphere((0, 0, 0), (0.12, 0.12, 0.12), orb)
    sphere((-0.02, -0.08, 0.02), (0.05, 0.04, 0.05), mat('pbc', '#FFFFFF', 0.2, emit='#F6E6FF', strength=3))


def build_sats():
    gold = mat('sgold', '#F7931A', 0.3, metal=0.3, coat=0.7)
    rim = mat('srim', '#D87A00', 0.3, metal=0.4, coat=0.4)
    face_ = mat('sface', '#FFB648', 0.3, metal=0.25, coat=0.8)
    cyl((0, 0, 0), 0.25, 0.07, gold, bevel=0.02)
    torus((0, -0.036, 0), 0.24, 0.025, rim)
    cyl((0, -0.03, 0), 0.2, 0.02, face_, bevel=0.006)
    btc((0, -0.05, -0.005), 0.26, 0.015, mat('sbtc', '#FFFFFF', 0.25, coat=0.8))


# ---------------------------------------------------------------- 背景：わくせい
def build_planet():
    # 表面：しまもよう（ウェーブ＋ノイズ）
    m = bpy.data.materials.new('planet')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 3.0
    noise.inputs['Detail'].default_value = 6
    wave = nt.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'Z'
    wave.inputs['Scale'].default_value = 1.4
    wave.inputs['Distortion'].default_value = 1.6
    wave.inputs['Detail'].default_value = 3
    nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
    nt.links.new(tc.outputs['Object'], wave.inputs['Vector'])
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'FLOAT'
    mix.inputs['Factor'].default_value = 0.35
    nt.links.new(wave.outputs['Fac'], mix.inputs['A'])
    nt.links.new(noise.outputs['Fac'], mix.inputs['B'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    el = ramp.color_ramp.elements
    el[0].position = 0.2
    el[0].color = H('#8A3A12')
    el[1].position = 0.85
    el[1].color = H('#FFD9A0')
    e2 = el.new(0.45)
    e2.color = H('#D9732A')
    e3 = el.new(0.65)
    e3.color = H('#F5A85A')
    nt.links.new(mix.outputs['Result'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.7
    sphere((0, 0, 0), (1.3, 1.3, 1.3), m, rot=(0, 18, 0), seg=96)
    # わ（うすい円盤、外がわほど すける）
    rm = bpy.data.materials.new('ring')
    rm.use_nodes = True
    nt = rm.node_tree
    b = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    grad = nt.nodes.new('ShaderNodeTexGradient')
    grad.gradient_type = 'SPHERICAL'
    mapn = nt.nodes.new('ShaderNodeMapping')
    mapn.inputs['Scale'].default_value = (1 / 2.4, 1 / 2.4, 1 / 2.4)
    nt.links.new(tc.outputs['Object'], mapn.inputs['Vector'])
    nt.links.new(mapn.outputs['Vector'], grad.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    el = ramp.color_ramp.elements
    el[0].position = 0.0
    el[0].color = (1, 1, 1, 0.0)
    el[1].position = 0.55
    el[1].color = (1, 1, 1, 0.0)
    for p, a in ((0.05, 0.7), (0.12, 0.25), (0.2, 0.8), (0.3, 0.5), (0.36, 0.0)):
        e = el.new(p)
        e.color = (1, 1, 1, a)
    nt.links.new(grad.outputs['Fac'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Alpha'], b.inputs['Alpha'])
    b.inputs['Base Color'].default_value = H('#FFD2A0')
    b.inputs['Roughness'].default_value = 0.6
    b.inputs['Emission Color'].default_value = H('#FFB070')
    b.inputs['Emission Strength'].default_value = 0.15
    bpy.ops.mesh.primitive_circle_add(vertices=128, radius=2.4, fill_type='NGON')
    ring = bpy.context.active_object
    ring.data.materials.append(rm)
    ring.rotation_euler = (math.radians(-13), math.radians(-17), 0)


# ---------------------------------------------------------------- 盾のブロック
def build_block(kind, cracked):
    base = {0: '#FFA22E', 1: '#FFF6E4'}[kind]
    if cracked:
        base = {0: '#C46A10', 1: '#D2BE94'}[kind]
    # 12px と小さいので、少し自分で光らせて あざやかに（ネオンの夜景に負けないよう）
    m = mat('blk%d%d' % (kind, cracked), base, 0.35, coat=0.6, emit=base, strength=0.35)
    box((0, 0, 0), (0.12, 0.12, 0.12), m, bevel=0.022, seg=3)
    if cracked:
        dk = mat('crack', '#2A1204', 0.6)
        box((-0.01, -0.062, 0.01), (0.06, 0.004, 0.012), dk, rot=(0, 30, 0), bevel=0)
        box((0.02, -0.062, -0.02), (0.04, 0.004, 0.01), dk, rot=(0, -50, 0), bevel=0)


# ---------------------------------------------------------------- 実行
def run():
    jobs = []
    for kind, (w, h, fn) in ENEMY_SPECS.items():
        for f in (0, 1):
            jobs.append(('%s%d' % (kind, f), w, h, (lambda fn=fn, f=f: fn(f)), dict(ol=2.2)))
    for stage, key in enumerate(('boss', 'bossM', 'bossA')):
        for f in (0, 1):
            jobs.append(('%s%d' % (key, f), 480, 380, (lambda f=f, s=stage: build_boss(f, s)), dict(ol=3.5, samples=40, tilt=6)))
    jobs += [
        ('ship', 180, 84, build_ship, dict(ol=2.0, center=(0, -0.02), tilt=14)),
        ('ally', 100, 86, build_ally, dict(ol=2.0, center=(0, 0.0), tilt=0)),
        ('bolt', 34, 64, build_bolt, dict(ol=0, tilt=0)),
        ('ebullet', 36, 48, build_ebullet, dict(ol=1.2, tilt=0)),
        ('bbullet', 48, 48, build_bbullet, dict(ol=1.5, tilt=0)),
        ('pbullet', 36, 36, build_pbullet, dict(ol=1.2, tilt=0)),
        ('sats', 64, 64, build_sats, dict(ol=1.8, tilt=0)),
        ('planet', 520, 340, build_planet, dict(ol=0, tilt=0, samples=48)),
    ]
    for name, w, h, fn, kw in jobs:
        if not want(name):
            continue
        rig.reset(samples=48)
        _mats.clear()
        fn()
        shoot(name, w, h, **kw)
    # 盾のブロック：4コマ（オレンジ・クリーム × ふつう・ひび）を 1枚に ならべる
    if want('blocks'):
        tiles = []
        for kind in (0, 1):
            for cr in (0, 1):
                rig.reset(samples=32)
                _mats.clear()
                build_block(kind, cr)
                camera(12, 12, tilt=0)
                png = os.path.join(TMP, 'blk%d%d.png' % (kind, cr))
                rig.render(png, width=12, height=12)
                img = bpy.data.images.load(png)
                tiles.append(np.array(img.pixels[:], dtype=np.float32).reshape(12, 12, 4))
                bpy.data.images.remove(img)
        sheet = np.concatenate(tiles, axis=1)
        img = bpy.data.images.new('blocks', 48, 12, alpha=True)
        img.pixels = sheet.ravel()
        png = os.path.join(TMP, 'blocks.png')
        img.filepath_raw = png
        img.file_format = 'PNG'
        img.save()
        webp(png, 'blocks', q=95)


run()
