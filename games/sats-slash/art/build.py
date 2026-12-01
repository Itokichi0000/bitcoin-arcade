"""satsスラッシュの絵（Blender 5.0 で手続き的に作ってプリレンダーする）。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python games/sats-slash/art/build.py -- [coin gold halves bomb props] [--preview]

作るもの（games/sats-slash/src/assets/ に WebP で書き出す）:
- coin.webp / gold.webp … コインが縦軸のまわりに1回転する 32 コマ（8×4 のスプライトシート）。
  コマ0 が表（sats マーク／₿）、コマ16 が裏（いなずま）。ふちのギザギザ・盛り上がった刻印・金属のつや
- coin_l / coin_r / gold_l / gold_r … 刃で2つに割れた半分。切り口が中から光る
- bomb.webp … インフレばくだん（トゲの機雷・赤く光るひび・帯の「インフレ」・物価の矢印）。bomb.json に中心と導火線の先の位置
- 背景の小物 … 自販機・室外機・電柱（props_*.webp）

大きさはゲーム画面のピクセルと 1:1（config.ts の COIN_R / GOLD_R / BOMB_R に合わせる）。
照明・色は共通の撮影セット tools/blender/rig.py を使う。
"""
import json
import math
import os
import subprocess
import sys
import tempfile

import bmesh
import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, os.path.join(ROOT, 'tools', 'blender'))
import rig  # noqa: E402

OUT = os.path.join(HERE, '..', 'src', 'assets')
TMP = os.environ.get('ART_TMP', os.path.join(tempfile.gettempdir(), 'sats-slash-art'))
os.makedirs(OUT, exist_ok=True)
os.makedirs(TMP, exist_ok=True)

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = '--preview' in ARGV
JOBS = [a for a in ARGV if not a.startswith('--')] or ['coin', 'gold', 'halves', 'bomb', 'props']

# config.ts と同じ値
COIN_R = 72
GOLD_R = 88
BOMB_R = 74
FRAMES = 32
COLS = 8

FONT_JA = os.path.join(ROOT, 'node_modules', '@fontsource', 'm-plus-rounded-1c', 'files', 'm-plus-rounded-1c-japanese-900-normal.woff')
FONT_B = os.path.join(ROOT, 'node_modules', '@fontsource', 'm-plus-rounded-1c', 'files', 'm-plus-rounded-1c-latin-900-normal.woff')
CAM_DIR = Vector((0, -1, 0.12)).normalized()  # rig.frame('front') と同じ向き


def sh(*cmd):
    print('[build]', ' '.join(cmd))
    subprocess.run(cmd, check=True)


def webp(src, dst, q=86):
    sh('cwebp', '-quiet', '-q', str(q), '-alpha_q', '90', '-m', '6', src, '-o', dst)


# ---------------------------------------------------------------- 共通

def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))


def smooth(o, angle=35):
    for p in o.data.polygons:
        p.use_smooth = True
    o.data.set_sharp_from_angle(angle=math.radians(angle))


def apply_mods(o):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    o.modifiers.clear()
    old = o.data
    o.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)


def text_mesh(name, body, font, size, extrude, bevel=0.0, align='CENTER'):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.font = bpy.data.fonts.load(font, check_existing=True)
    cu.size = size
    cu.extrude = extrude
    cu.bevel_depth = bevel
    cu.bevel_resolution = 2
    cu.align_x = align
    cu.align_y = 'CENTER'
    cu.resolution_u = 6
    tmp = link(bpy.data.objects.new(name + '_c', cu))
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    return link(bpy.data.objects.new(name, me))


def principled(name, color, rough=0.4, metal=0.0, emission=None, strength=0.0, coat=0.0, aniso=0.0):
    m = rig.material(name, color, rough, metal, emission, strength)
    b = m.node_tree.nodes['Principled BSDF']
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.08
    if aniso:
        b.inputs['Anisotropic'].default_value = aniso
    return m, b


def softboxes(strength=1.0):
    """金属に映りこむ大きな光の板（カメラには写らない）。rig の照明に足して、金属らしい照り返しを作る。"""
    def box(name, loc, size, color, energy):
        me = bpy.data.meshes.new(name)
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=size / 2)
        bm.to_mesh(me)
        bm.free()
        o = link(bpy.data.objects.new(name, me))
        o.location = loc
        o.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('Z', 'Y').to_euler()
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        em = nt.nodes.new('ShaderNodeEmission')
        em.inputs[0].default_value = (*color, 1)
        em.inputs[1].default_value = energy * strength
        out = nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(em.outputs[0], out.inputs[0])
        o.data.materials.append(m)
        o.visible_camera = False
        o.visible_shadow = False
        return o

    box('sb_key', (-4, -5, 5), 5, (1.0, 0.93, 0.82), 3.2)
    box('sb_fill', (5, -4, 0.5), 4, (0.75, 0.85, 1.0), 1.4)
    box('sb_top', (0, 1, 7), 6, (1.0, 1.0, 1.0), 1.2)
    box('sb_low', (-2, -4, -4), 4, (1.0, 0.55, 0.3), 0.8)
    box('sb_front', (0.8, -8, 1.6), 3, (1.0, 0.97, 0.92), 1.6)


def camera(center, ortho_scale, w, h, fit='AUTO'):
    sc = bpy.context.scene
    cd = bpy.data.cameras.new('Cam')
    cd.type = 'ORTHO'
    cd.ortho_scale = ortho_scale
    cd.sensor_fit = fit
    cd.clip_end = 100
    cam = link(bpy.data.objects.new('Cam', cd))
    cam.location = Vector(center) + CAM_DIR * 20
    cam.rotation_euler = (Vector(center) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    sc.render.resolution_x = w
    sc.render.resolution_y = h
    return cam


def to_px(cam, p):
    from bpy_extras.object_utils import world_to_camera_view
    sc = bpy.context.scene
    v = world_to_camera_view(sc, cam, Vector(p))
    return (v.x * sc.render.resolution_x, (1 - v.y) * sc.render.resolution_y)


def render(path):
    sc = bpy.context.scene
    sc.render.filepath = path
    sc.render.resolution_percentage = 100
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------- コイン

def coin_body(reeds=118, steps=472):
    """回転体のプロファイルからコインの本体を作る（Z が表）。ふちはギザギザ（リーディング）。"""
    # (r, z)：裏の中心 → ふち → 表の中心
    F = 0.066  # 面（へこんだ所）の高さ
    T = 0.100  # 外の輪（盛り上がり）の高さ
    E = 0.078  # 側面の高さ
    prof = [
        (0.0, F), (0.40, F), (0.70, F), (0.775, F), (0.79, F + 0.008), (0.805, T), (0.93, T),
        (0.965, T - 0.006), (0.99, E + 0.004), (1.0, E - 0.008), (1.0, -E + 0.008), (0.99, -E - 0.004),
        (0.965, -T + 0.006), (0.93, -T), (0.805, -T), (0.79, -F - 0.008), (0.775, -F), (0.70, -F), (0.40, -F), (0.0, -F),
    ]
    bm = bmesh.new()
    rings = []
    for i in range(steps):
        a = i / steps * math.tau
        ca, sa = math.cos(a), math.sin(a)
        reed = 0.5 + 0.5 * math.cos(a * reeds)  # 1=山 0=谷
        ring = []
        for (r, z) in prof:
            rr = r
            if r >= 0.999:
                rr = r - 0.016 * (1 - reed) ** 1.6
            elif r >= 0.985:
                rr = r - 0.006 * (1 - reed)
            ring.append(bm.verts.new((rr * ca, rr * sa, z)))
        rings.append(ring)
    for i in range(steps):
        r0, r1 = rings[i], rings[(i + 1) % steps]
        for j in range(len(prof) - 1):
            if prof[j][0] == 0 and prof[j + 1][0] == 0:
                continue
            vs = [r0[j], r1[j], r1[j + 1], r0[j + 1]]
            if prof[j][0] == 0:
                vs = [r0[j], r1[j + 1], r0[j + 1]]
            elif prof[j + 1][0] == 0:
                vs = [r0[j], r1[j], r0[j + 1]]
            try:
                bm.faces.new(vs)
            except ValueError:
                pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # 材質の番号：0=面（つや消し）1=輪・ふち（みがき）
    for f in bm.faces:
        c = f.calc_center_median()
        rr = math.hypot(c.x, c.y)
        f.material_index = 0 if rr < 0.78 else 1
    o = mesh_obj('coin_body', bm)
    smooth(o, 40)
    return o


def boxes_mesh(name, rects, z0, h, bevel):
    """rects=[(cx, cy, w, l, rot)] の角を丸めた直方体（刻印）"""
    bm = bmesh.new()
    for (cx, cy, w, l, rot) in rects:
        geom = bmesh.ops.create_cube(bm, size=1.0)
        vs = geom['verts']
        M = Matrix.Translation((cx, cy, z0 + h / 2)) @ Matrix.Rotation(rot, 4, 'Z') @ Matrix.Diagonal((w, l, h, 1))
        bmesh.ops.transform(bm, matrix=M, verts=vs)
    o = mesh_obj(name, bm)
    bev = o.modifiers.new('bev', 'BEVEL')
    bev.width = bevel
    bev.segments = 3
    bev.limit_method = 'NONE'
    apply_mods(o)
    smooth(o, 50)
    return o


def poly_mesh(name, pts, z0, h, bevel):
    bm = bmesh.new()
    bot = [bm.verts.new((x, y, z0)) for x, y in pts]
    top = [bm.verts.new((x, y, z0 + h)) for x, y in pts]
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    n = len(pts)
    for i in range(n):
        bm.faces.new([bot[i], bot[(i + 1) % n], top[(i + 1) % n], top[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = mesh_obj(name, bm)
    bev = o.modifiers.new('bev', 'BEVEL')
    bev.width = bevel
    bev.segments = 3
    bev.limit_method = 'ANGLE'
    apply_mods(o)
    smooth(o, 50)
    return o


def flip_to_back(o):
    """表（+Z）に作った刻印を裏（-Z）へ。裏から見て正しい向きになるよう X も反転"""
    o.data.transform(Matrix.Diagonal((-1, 1, -1, 1)))
    o.data.flip_normals()


def beads(name, n, r, z, size):
    bm = bmesh.new()
    for i in range(n):
        a = i / n * math.tau
        g = bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=6, radius=size)
        bmesh.ops.transform(bm, matrix=Matrix.Translation((r * math.cos(a), r * math.sin(a), z)) @ Matrix.Diagonal((1, 1, 0.55, 1)), verts=g['verts'])
    o = mesh_obj(name, bm)
    smooth(o, 80)
    return o


def coin_materials(kind):
    if kind == 'gold':
        base, deep, pol = '#FFD040', '#F0B424', '#FFEA90'
    else:
        base, deep, pol = '#F7931A', '#D86C08', '#FFD49A'
    field, fb = principled(kind + '_field', rig.hexcolor(deep), rough=0.34, metal=1.0)
    # 面はこまかい凹凸（鋳造のざらつき）
    nt = field.node_tree
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 60
    nz.inputs['Detail'].default_value = 6
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.08
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    nt.links.new(nz.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], fb.inputs['Normal'])
    rim, _ = principled(kind + '_rim', rig.hexcolor(base), rough=0.2, metal=1.0)
    relief, _ = principled(kind + '_relief', rig.hexcolor(pol), rough=0.42, metal=0.75)
    return field, rim, relief


def bitcoin_b(z0, h):
    """₿：太字の B ＋ 上下に出る2本の短い縦線"""
    t = text_mesh('btxt', 'B', FONT_B, 1.08, h / 2, bevel=0.012)
    t.data.transform(Matrix.Translation((0.03, -0.02, z0 + h / 2)))
    bars = boxes_mesh('bbars', [(-0.09, 0.47, 0.075, 0.2, 0), (0.1, 0.47, 0.075, 0.2, 0), (-0.09, -0.51, 0.075, 0.2, 0), (0.1, -0.51, 0.075, 0.2, 0)], z0, h, 0.012)
    return [t, bars]


def sats_mark(z0, h):
    s = 0.74
    bars = [(0, dy * s, 0.86 * s, 0.15 * s, 0) for dy in (-0.3, 0, 0.3)]
    # 縦棒は少し高くして、横線と面が重ならないように
    return [boxes_mesh('sats_v', [(0, 0, 0.13 * s, 1.24 * s, 0)], z0, h + 0.008, 0.018), boxes_mesh('sats_h', bars, z0, h, 0.018)]


def bolt(z0, h):
    s = 0.74
    P = [(0.12, -0.7), (-0.36, 0.08), (-0.02, 0.08), (-0.14, 0.7), (0.38, -0.12), (0.04, -0.12)]
    pts = [(x * s, -y * s) for x, y in P]
    return [poly_mesh('bolt', pts, z0, h, 0.016)]


def build_coin(kind):
    """コインを作り、表が -Y（カメラ側）を向いた状態の親（empty）を返す"""
    field, rim, relief = coin_materials(kind)
    body = coin_body()
    body.data.materials.append(field)
    body.data.materials.append(rim)
    F = 0.066
    H = 0.036
    front = bitcoin_b(F - 0.004, H + 0.004) if kind == 'gold' else sats_mark(F - 0.004, H + 0.004)
    back = bolt(F - 0.004, H + 0.004)
    for o in back:
        flip_to_back(o)
    bf = beads('beads_f', 64, 0.705, F, 0.022)
    bb = beads('beads_b', 64, 0.705, -F, 0.022)
    parts = [body, bf, bb] + front + back
    for o in parts[1:]:
        o.data.materials.append(relief)
    root = bpy.data.objects.new('coin', None)
    link(root)
    for o in parts:
        o.parent = root
    # Z（表）→ -Y（カメラ側）
    root.rotation_euler = (math.radians(90), 0, 0)
    return root, parts


def coin_scene(kind):
    rig.reset(samples=24 if PREVIEW else 56)
    softboxes()
    root, parts = build_coin(kind)
    r = GOLD_R if kind == 'gold' else COIN_R
    size = (r + 6) * 2
    cam = camera((0, 0, 0), size / r, size, size)
    return root, parts, cam, size


def render_coin(kind):
    root, parts, cam, size = coin_scene(kind)
    # 縦軸（Z）のまわりに回す：rotation = (90°, 0, a) だと表の向きが回る
    holder = link(bpy.data.objects.new('holder', None))
    root.parent = holder
    d = os.path.join(TMP, kind)
    os.makedirs(d, exist_ok=True)
    n = 4 if PREVIEW else FRAMES
    for k in range(n):
        a = k / n * math.tau
        holder.rotation_euler = (0, 0, a)
        render(os.path.join(d, f'f{k:02d}.png'))
    if PREVIEW:
        return
    sheet = os.path.join(TMP, f'{kind}_sheet.png')
    sh('ffmpeg', '-y', '-loglevel', 'error', '-i', os.path.join(d, 'f%02d.png'), '-filter_complex', f'tile={COLS}x{FRAMES // COLS}', '-pix_fmt', 'rgba', '-frames:v', '1', sheet)
    webp(sheet, os.path.join(OUT, f'{kind}.webp'))


def render_halves(kind):
    root, parts, cam, size = coin_scene(kind)
    glow, gb = principled('cut', rig.hexcolor('#FFB347'), rough=0.3, emission=rig.hexcolor('#FFA838'), strength=3.6)
    bpy.context.view_layer.update()
    for side in ('l', 'r'):
        # 半分ずつ：大きな箱で反対側を削り、切り口は光る材質に
        objs = []
        for o in parts:
            c = o.copy()
            c.data = o.data.copy()
            link(c)
            c.parent = None
            c.matrix_world = o.matrix_world.copy()
            c.hide_render = False
            objs.append(c)
        cutter_me = bpy.data.meshes.new('cutter')
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=4)
        bm.to_mesh(cutter_me)
        bm.free()
        cutter = link(bpy.data.objects.new('cutter', cutter_me))
        cutter.data.materials.append(glow)
        cutter.location = (2.0, 0, 0) if side == 'l' else (-2.0, 0, 0)
        for c in objs:
            if not c.name.startswith('coin_body'):
                # 刻印（文字など）は面が閉じていないことがあるので、平面で切り落とすだけ
                bm = bmesh.new()
                bm.from_mesh(c.data)
                bm.transform(c.matrix_world)
                n = Vector((1, 0, 0)) if side == 'l' else Vector((-1, 0, 0))
                bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=n, clear_outer=True)
                bm.transform(c.matrix_world.inverted())
                bm.to_mesh(c.data)
                bm.free()
                continue
            if glow.name not in c.data.materials:
                c.data.materials.append(glow)
            m = c.modifiers.new('cut', 'BOOLEAN')
            m.operation = 'DIFFERENCE'
            m.solver = 'EXACT'
            m.object = cutter
            m.material_mode = 'TRANSFER'
            apply_mods(c)
        bpy.data.objects.remove(cutter)
        # 切り口が少し見えるように、切り口の線（x=0）を軸にひねる
        piv = link(bpy.data.objects.new('piv', None))
        for c in objs:
            c.parent = piv
            c.matrix_parent_inverse = piv.matrix_world.inverted()
        piv.rotation_euler = (0, 0, math.radians(-28 if side == 'l' else 28))
        for o in parts:
            o.hide_render = True
        render(os.path.join(TMP, f'{kind}_{side}.png'))
        for c in objs:
            bpy.data.objects.remove(c)
        bpy.data.objects.remove(piv)
        if not PREVIEW:
            webp(os.path.join(TMP, f'{kind}_{side}.png'), os.path.join(OUT, f'{kind}_{side}.webp'))


# ---------------------------------------------------------------- インフレばくだん

def fib_dirs(n):
    out = []
    g = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        z = 1 - (i + 0.5) / n * 2
        r = math.sqrt(1 - z * z)
        out.append(Vector((math.cos(g * i) * r, math.sin(g * i) * r, z)))
    return out


def wrap_sphere(o, R, front_y=-1):
    """平らに作った物（XZ 平面、Y=手前）を半径 R の球の表面に貼る"""
    for v in o.data.vertices:
        x, y, z = v.co
        d = R + (-y)  # y<0 ほど外へ（厚み）
        lon = x / R
        lat = z / R
        v.co = Vector((d * math.cos(lat) * math.sin(lon), -d * math.cos(lat) * math.cos(lon), d * math.sin(lat)))


def wrap_cyl(o, R):
    for v in o.data.vertices:
        x, y, z = v.co
        d = R + (-y)
        a = x / R
        v.co = Vector((d * math.sin(a), -d * math.cos(a), z))


def build_bomb():
    # 本体：重い黒鉄。ひびから赤い光（ボロノイの境目）
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=96, v_segments=48, radius=1.0)
    body = mesh_obj('bomb', bm)
    smooth(body, 80)
    m, b = principled('bomb_body', rig.hexcolor('#2A2236'), rough=0.38, metal=0.75, coat=0.4)
    nt = m.node_tree
    tc = nt.nodes.new('ShaderNodeTexCoord')
    vor = nt.nodes.new('ShaderNodeTexVoronoi')
    vor.feature = 'DISTANCE_TO_EDGE'
    vor.inputs['Scale'].default_value = 3.2
    vor.inputs['Randomness'].default_value = 1.0
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 2.2
    nz.inputs['Detail'].default_value = 3
    warp = nt.nodes.new('ShaderNodeVectorMath')
    warp.operation = 'ADD'
    sc = nt.nodes.new('ShaderNodeVectorMath')
    sc.operation = 'SCALE'
    sc.inputs[3].default_value = 0.25
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    nt.links.new(nz.outputs['Color'], sc.inputs[0])
    nt.links.new(tc.outputs['Object'], warp.inputs[0])
    nt.links.new(sc.outputs[0], warp.inputs[1])
    nt.links.new(warp.outputs[0], vor.inputs['Vector'])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (1, 1, 1, 1)
    ramp.color_ramp.elements[1].position = 0.024
    ramp.color_ramp.elements[1].color = (0, 0, 0, 1)
    nt.links.new(vor.outputs['Distance'], ramp.inputs['Fac'])
    # ひびは下半分ほど多く（上は黒鉄の照り）
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Object'], sep.inputs[0])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = 0.7
    mr.inputs['From Max'].default_value = -0.2
    nt.links.new(sep.outputs['Z'], mr.inputs['Value'])
    nz2 = nt.nodes.new('ShaderNodeTexNoise')
    nz2.inputs['Scale'].default_value = 1.6
    nt.links.new(tc.outputs['Object'], nz2.inputs['Vector'])
    mr2 = nt.nodes.new('ShaderNodeMapRange')
    mr2.inputs['From Min'].default_value = 0.42
    mr2.inputs['From Max'].default_value = 0.6
    nt.links.new(nz2.outputs['Fac'], mr2.inputs['Value'])
    mask = nt.nodes.new('ShaderNodeMath')
    mask.operation = 'MULTIPLY'
    nt.links.new(mr.outputs['Result'], mask.inputs[0])
    nt.links.new(mr2.outputs['Result'], mask.inputs[1])
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    nt.links.new(ramp.outputs['Color'], mul.inputs[0])
    nt.links.new(mask.outputs[0], mul.inputs[1])
    b.inputs['Emission Color'].default_value = rig.hexcolor('#FF2A40')
    nt.links.new(mul.outputs[0], b.inputs['Emission Strength'])
    mul2 = nt.nodes.new('ShaderNodeMath')
    mul2.operation = 'MULTIPLY'
    mul2.inputs[1].default_value = 7.0
    nt.links.new(mul.outputs[0], mul2.inputs[0])
    nt.links.new(mul2.outputs[0], b.inputs['Emission Strength'])
    # ひびのへこみ
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.35
    bump.invert = True
    nt.links.new(ramp.outputs['Color'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], b.inputs['Normal'])
    body.data.materials.append(m)
    parts = [body]

    # トゲ（機雷）：先が赤く光る
    spike_m, _ = principled('spike', rig.hexcolor('#4A4258'), rough=0.3, metal=0.9)
    tip_m, _ = principled('tip', rig.hexcolor('#FF3348'), rough=0.25, emission=rig.hexcolor('#FF2A40'), strength=3.0)
    bm = bmesh.new()
    bmt = bmesh.new()
    for d in fib_dirs(26):
        # 導火線・帯・正面（文字と矢印）・画面の下からはみ出す所は空ける
        if d.z > 0.8 or d.z < -0.86 or abs(d.z) < 0.3 or d.y < -0.5:
            continue
        q = d.to_track_quat('Z', 'Y')
        M = Matrix.Translation(d * 1.0) @ q.to_matrix().to_4x4()
        g = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.15, radius2=0.035, depth=0.32)
        bmesh.ops.transform(bm, matrix=M @ Matrix.Translation((0, 0, 0.12)), verts=g['verts'])
        g = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.2, radius2=0.2, depth=0.06)
        bmesh.ops.transform(bm, matrix=M @ Matrix.Translation((0, 0, -0.01)), verts=g['verts'])
        g = bmesh.ops.create_uvsphere(bmt, u_segments=12, v_segments=8, radius=0.055)
        bmesh.ops.transform(bmt, matrix=M @ Matrix.Translation((0, 0, 0.29)), verts=g['verts'])
    sp = mesh_obj('spikes', bm)
    smooth(sp, 40)
    sp.data.materials.append(spike_m)
    tp = mesh_obj('tips', bmt)
    smooth(tp, 80)
    tp.data.materials.append(tip_m)
    parts += [sp, tp]

    # 帯（赤い金属）
    band_m, _ = principled('band', rig.hexcolor('#B0102A'), rough=0.3, metal=0.6, coat=0.6)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=False, segments=96, radius1=1.035, radius2=1.035, depth=0.52)
    band = mesh_obj('band', bm)
    sol = band.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.05
    bev = band.modifiers.new('bev', 'BEVEL')
    bev.width = 0.012
    bev.segments = 2
    apply_mods(band)
    smooth(band, 40)
    band.data.materials.append(band_m)
    parts.append(band)
    # 帯のふちのびょう
    bm = bmesh.new()
    for z in (-0.22, 0.22):
        for i in range(28):
            a = i / 28 * math.tau
            g = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=0.022)
            bmesh.ops.transform(bm, matrix=Matrix.Translation((1.09 * math.cos(a), 1.09 * math.sin(a), z)), verts=g['verts'])
    rv = mesh_obj('rivets', bm)
    smooth(rv, 80)
    rv.data.materials.append(spike_m)
    parts.append(rv)

    # 「インフレ」の文字（帯に巻きつけて光らせる）
    txt_m, _ = principled('txt', rig.hexcolor('#FFE0E4'), rough=0.3, emission=rig.hexcolor('#FFD0D8'), strength=2.2)
    t = text_mesh('inf', 'インフレ', FONT_JA, 0.46, 0.02, bevel=0.004)
    # テキストは XY 平面 → XZ 平面（Y=手前）へ
    t.data.transform(Matrix.Rotation(math.radians(90), 4, 'X'))
    bb = [v.co.copy() for v in t.data.vertices]
    zc = (min(v.z for v in bb) + max(v.z for v in bb)) / 2
    t.data.transform(Matrix.Translation((0, -0.03, -zc)))
    wrap_cyl(t, 1.085)
    t.data.materials.append(txt_m)
    smooth(t, 30)
    parts.append(t)

    # 物価の矢印（下半分。黄色く光る）
    arr_m, _ = principled('arrow', rig.hexcolor('#FFD23F'), rough=0.3, emission=rig.hexcolor('#FFC21F'), strength=1.6)
    pts = [(-0.42, -0.66), (-0.12, -0.46), (0.06, -0.56), (0.36, -0.34)]
    bm = bmesh.new()
    for (x0, z0), (x1, z1) in zip(pts, pts[1:]):
        L = math.hypot(x1 - x0, z1 - z0)
        g = bmesh.ops.create_cube(bm, size=1)
        ang = math.atan2(z1 - z0, x1 - x0)
        M = Matrix.Translation(((x0 + x1) / 2, -0.03, (z0 + z1) / 2)) @ Matrix.Rotation(-ang, 4, 'Y') @ Matrix.Diagonal((L + 0.07, 0.05, 0.075, 1))
        bmesh.ops.transform(bm, matrix=M, verts=g['verts'])
    # 矢じり
    hx, hz = 0.5, -0.24
    ang = math.atan2(-0.34 - (-0.56), 0.36 - 0.06)
    tri = [(0, 0.0), (-0.2, 0.11), (-0.2, -0.11)]
    vs = []
    for dy in (-0.005, -0.055):
        for (u, w) in tri:
            x = hx + u * math.cos(ang) - w * math.sin(ang)
            z = hz + u * math.sin(ang) + w * math.cos(ang)
            vs.append(bm.verts.new((x, dy, z)))
    bm.faces.new(vs[:3])
    bm.faces.new(list(reversed(vs[3:])))
    for i in range(3):
        bm.faces.new([vs[i], vs[(i + 1) % 3], vs[3 + (i + 1) % 3], vs[3 + i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ar = mesh_obj('arrow', bm)
    wrap_sphere(ar, 1.0)
    ar.data.materials.append(arr_m)
    parts.append(ar)

    # 口金と導火線
    cap_m, _ = principled('cap', rig.hexcolor('#7A7090'), rough=0.25, metal=1.0)
    bm = bmesh.new()
    g = bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=0.24, radius2=0.22, depth=0.22)
    bmesh.ops.transform(bm, matrix=Matrix.Translation((0, 0, 0.99)), verts=g['verts'])
    g = bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=0.27, radius2=0.27, depth=0.05)
    bmesh.ops.transform(bm, matrix=Matrix.Translation((0, 0, 1.1)), verts=g['verts'])
    cap = mesh_obj('cap', bm)
    bev = cap.modifiers.new('bev', 'BEVEL')
    bev.width = 0.015
    bev.segments = 2
    apply_mods(cap)
    smooth(cap, 40)
    cap.data.materials.append(cap_m)
    parts.append(cap)

    fuse_m, fb = principled('fuse', rig.hexcolor('#8A6A44'), rough=0.8)
    cu = bpy.data.curves.new('fuse', 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = 0.045
    cu.bevel_resolution = 3
    sp_ = cu.splines.new('BEZIER')
    sp_.bezier_points.add(2)
    P = [(0, 0, 1.1), (0.12, -0.05, 1.42), (0.5, -0.02, 1.5)]
    for bp, p in zip(sp_.bezier_points, P):
        bp.co = p
        bp.handle_left_type = bp.handle_right_type = 'AUTO'
    fo = link(bpy.data.objects.new('fuse', cu))
    fo.data.materials.append(fuse_m)
    # 縄のねじれ（縞のバンプ）
    nt = fuse_m.node_tree
    tc = nt.nodes.new('ShaderNodeTexCoord')
    wv = nt.nodes.new('ShaderNodeTexWave')
    wv.inputs['Scale'].default_value = 9
    wv.wave_profile = 'SAW'
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.6
    nt.links.new(tc.outputs['Object'], wv.inputs['Vector'])
    nt.links.new(wv.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], fb.inputs['Normal'])
    # 先の焦げ
    bm = bmesh.new()
    g = bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.06)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(P[-1]), verts=g['verts'])
    ember = mesh_obj('ember', bm)
    ember_m, _ = principled('ember', rig.hexcolor('#FFB040'), emission=rig.hexcolor('#FFC060'), strength=6.0)
    ember.data.materials.append(ember_m)
    parts += [fo, ember]
    return parts, Vector(P[-1])


def render_bomb():
    rig.reset(samples=24 if PREVIEW else 64)
    softboxes(0.7)
    parts, fuse_tip = build_bomb()
    # 前の絵と同じ大きさ・中心（art.ts の BOMB_TEX）
    w = math.ceil(BOMB_R * 2.7)
    h = math.ceil(BOMB_R * 2.9)
    cx, cy = w / 2, h / 2 + 16
    # 球の中心が (cx, cy) に来るよう、カメラの中心をずらす
    sc_ = h / BOMB_R  # 縦の ortho_scale
    off_x = (w / 2 - cx) / BOMB_R
    off_y = (cy - h / 2) / BOMB_R
    right = Vector((1, 0, 0))
    up = right.cross(-CAM_DIR).normalized()
    center = right * off_x + up * off_y
    cam = camera(center, sc_, w, h, fit='VERTICAL')
    bpy.context.view_layer.update()
    pc = to_px(cam, (0, 0, 0))
    pf = to_px(cam, fuse_tip)
    meta = {'w': w, 'h': h, 'cx': round(pc[0], 1), 'cy': round(pc[1], 1), 'fuseX': round(pf[0], 1), 'fuseY': round(pf[1], 1)}
    print('[build] bomb meta', meta)
    png = os.path.join(TMP, 'bomb.png')
    render(png)
    if not PREVIEW:
        webp(png, os.path.join(OUT, 'bomb.webp'))
        with open(os.path.join(OUT, 'bomb.json'), 'w') as f:
            json.dump(meta, f)


# ---------------------------------------------------------------- 背景の小物

def box(name, size, loc, mat, bevel=0.02, seg=2):
    bm = bmesh.new()
    g = bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(loc) @ Matrix.Diagonal((*size, 1)), verts=g['verts'])
    o = mesh_obj(name, bm)
    if bevel:
        b = o.modifiers.new('bev', 'BEVEL')
        b.width = bevel
        b.segments = seg
        apply_mods(o)
    smooth(o, 40)
    o.data.materials.append(mat)
    return o


def cyl(name, r, depth, loc, mat, rot=(0, 0, 0), seg=24):
    from mathutils import Euler
    bm = bmesh.new()
    g = bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=depth)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(loc) @ Euler(rot).to_matrix().to_4x4(), verts=g['verts'])
    o = mesh_obj(name, bm)
    smooth(o, 40)
    o.data.materials.append(mat)
    return o


_EMIT = {}


def emit(name, hexc, strength):
    key = (hexc, strength)
    if key not in _EMIT:
        _EMIT[key], _ = principled(name, rig.hexcolor(hexc), rough=0.4, emission=rig.hexcolor(hexc), strength=strength)
    return _EMIT[key]


def flat_text(name, body, font, size, loc, mat, extrude=0.01):
    t = text_mesh(name, body, font, size, extrude)
    t.data.transform(Matrix.Rotation(math.radians(90), 4, 'X'))
    t.data.transform(Matrix.Translation(loc))
    t.data.materials.append(mat)
    return t


def vending():
    """自販機（₿のステッカー、光る見本の缶）"""
    paint, _ = principled('vm_paint', rig.hexcolor('#E8EEF5'), rough=0.35, coat=0.5)
    red, _ = principled('vm_red', rig.hexcolor('#D8203A'), rough=0.3, coat=0.6)
    dark, _ = principled('vm_dark', rig.hexcolor('#1A1824'), rough=0.5)
    glass, gb = principled('vm_glass', rig.hexcolor('#CFE8FF'), rough=0.05)
    gb.inputs['Alpha'].default_value = 0.18
    back = emit('vm_back', '#F4FAFF', 2.2)
    objs = [
        # 本体は窓のところがへこむ：うしろの箱＋下の前板＋左右の柱
        box('vm_body', (1.0, 0.6, 1.8), (0, 0.1, 0.9), paint, 0.03),
        box('vm_lower', (1.0, 0.22, 0.64), (0, -0.29, 0.32), paint, 0.02),
        box('vm_pil_l', (0.07, 0.22, 1.1), (-0.465, -0.29, 1.1), paint, 0.015),
        box('vm_pil_r', (0.07, 0.22, 1.1), (0.465, -0.29, 1.1), paint, 0.015),
        box('vm_top', (1.02, 0.82, 0.28), (0, 0, 1.68), red, 0.03),
        box('vm_win_back', (0.86, 0.02, 0.92), (0, -0.19, 1.1), back, 0),
        box('vm_glass', (0.88, 0.02, 0.94), (0, -0.405, 1.1), glass, 0.005),
        box('vm_slot', (0.62, 0.06, 0.2), (-0.06, -0.39, 0.24), dark, 0.02),
        box('vm_panel', (0.18, 0.04, 0.32), (0.34, -0.41, 0.48), dark, 0.01),
        box('vm_base', (1.0, 0.8, 0.06), (0, 0, 0.03), dark, 0.01),
    ]
    cols = ['#F7931A', '#2AA7FF', '#FF3FA4', '#3BD16F', '#FFD23F', '#8A5AFF']
    cans = {}
    for row in range(3):
        z = 0.74 + row * 0.3
        objs.append(box(f'vm_shelf{row}', (0.84, 0.2, 0.02), (0, -0.3, z - 0.13), paint, 0.003))
        for i in range(6):
            c = cols[(i + row * 2) % len(cols)]
            if c not in cans:
                cans[c], _ = principled('can' + c, rig.hexcolor(c), rough=0.25, metal=0.6)
            x = -0.35 + i * 0.14
            objs.append(cyl(f'can{row}{i}', 0.045, 0.18, (x, -0.3, z - 0.03), cans[c]))
            objs.append(box(f'btn{row}{i}', (0.06, 0.02, 0.025), (x, -0.41, z - 0.115), emit('btn', '#7CFF6B', 2.5), 0.004))
    objs.append(cyl('vm_coin', 0.07, 0.01, (0.34, -0.435, 0.52), emit('vm_btc', '#F7931A', 1.6), rot=(math.radians(90), 0, 0)))
    objs.append(flat_text('vm_logo', 'SATS', FONT_B, 0.16, (0, -0.415, 1.68), emit('vm_logo', '#FFFFFF', 2.0)))
    return objs, 1.85


def atm():
    """ビットコインATM（光る画面に ₿）"""
    body, _ = principled('atm_body', rig.hexcolor('#2B2F3E'), rough=0.35, metal=0.5, coat=0.4)
    orange, _ = principled('atm_or', rig.hexcolor('#F7931A'), rough=0.3, coat=0.6)
    dark, _ = principled('atm_dark', rig.hexcolor('#0E0F16'), rough=0.3)
    steel, _ = principled('atm_steel', rig.hexcolor('#B8BCC8'), rough=0.25, metal=1.0)
    objs = [
        box('atm_body', (0.7, 0.6, 1.7), (0, 0, 0.85), body, 0.04),
        box('atm_band', (0.72, 0.62, 0.12), (0, 0, 1.58), orange, 0.02),
        box('atm_hood', (0.74, 0.18, 0.06), (0, -0.33, 1.38), body, 0.02),
        box('atm_bezel', (0.56, 0.04, 0.42), (0, -0.31, 1.1), dark, 0.02),
        box('atm_screen', (0.48, 0.01, 0.34), (0, -0.333, 1.1), emit('atm_scr', '#20A8FF', 1.3), 0),
        box('atm_pad', (0.4, 0.2, 0.05), (0, -0.36, 0.78), steel, 0.01),
        box('atm_cash', (0.36, 0.05, 0.06), (0, -0.32, 0.55), dark, 0.01),
        box('atm_base', (0.72, 0.62, 0.08), (0, 0, 0.04), dark, 0.01),
        box('atm_stripe', (0.02, 0.02, 1.2), (-0.3, -0.305, 0.75), emit('atm_led', '#F7931A', 2.0), 0),
        box('atm_stripe2', (0.02, 0.02, 1.2), (0.3, -0.305, 0.75), emit('atm_led', '#F7931A', 2.0), 0),
    ]
    objs[5].rotation_euler = (math.radians(-20), 0, 0)
    b = text_mesh('atm_b', 'B', FONT_B, 0.22, 0.005)
    b.data.transform(Matrix.Rotation(math.radians(90), 4, 'X'))
    b.data.transform(Matrix.Translation((0, -0.345, 1.11)))
    b.data.materials.append(emit('atm_bw', '#FFFFFF', 2.2))
    objs.append(b)
    for dx in (-0.018, 0.022):  # ₿ の上下の短い線
        for dz in (0.105, -0.11):
            objs.append(box('atm_bb', (0.016, 0.006, 0.045), (dx, -0.345, 1.11 + dz), emit('atm_bw', '#FFFFFF', 2.2), 0))
    objs.append(flat_text('atm_t', 'BTC ATM', FONT_B, 0.085, (0, -0.32, 1.58), emit('atm_tw', '#FFFFFF', 1.8)))
    return objs, 1.7


def ac_unit():
    """室外機（丸いファンの網）"""
    paint, _ = principled('ac_paint', rig.hexcolor('#C9C6BC'), rough=0.45)
    grill, _ = principled('ac_grill', rig.hexcolor('#2A2A30'), rough=0.4, metal=0.6)
    dark, _ = principled('ac_dark', rig.hexcolor('#0A0A10'), rough=0.6)
    pipe, _ = principled('ac_pipe', rig.hexcolor('#B08050'), rough=0.3, metal=1.0)
    fan, _ = principled('ac_fan', rig.hexcolor('#5A5A66'), rough=0.5)
    objs = [box('ac_body', (0.8, 0.3, 0.55), (0, 0, 0.275), paint, 0.02)]
    objs.append(cyl('ac_hole', 0.2, 0.02, (-0.1, -0.15, 0.28), dark, rot=(math.radians(90), 0, 0), seg=48))
    for k in range(3):
        bl = box(f'ac_blade{k}', (0.06, 0.01, 0.17), (0, 0, 0.09), fan, 0.01)
        bl.data.transform(Matrix.Rotation(k * math.tau / 3, 4, 'Y'))
        bl.location = (-0.1, -0.13, 0.28)
        objs.append(bl)
    # 網：同心円（細い輪）＋十字
    bm = bmesh.new()
    for k in range(1, 6):
        g = bmesh.ops.create_cone(bm, cap_ends=False, segments=48, radius1=0.04 * k, radius2=0.04 * k, depth=0.008)
        bmesh.ops.transform(bm, matrix=Matrix.Translation((-0.1, -0.165, 0.28)) @ Matrix.Rotation(math.radians(90), 4, 'X'), verts=g['verts'])
    o = mesh_obj('ac_rings', bm)
    sol = o.modifiers.new('sol', 'SOLIDIFY')
    sol.thickness = 0.008
    apply_mods(o)
    o.data.materials.append(grill)
    objs.append(o)
    objs.append(box('ac_x1', (0.42, 0.01, 0.012), (-0.1, -0.165, 0.28), grill, 0))
    objs.append(box('ac_x2', (0.012, 0.01, 0.42), (-0.1, -0.165, 0.28), grill, 0))
    for i in range(7):
        objs.append(box(f'ac_slat{i}', (0.14, 0.012, 0.014), (0.26, -0.155, 0.12 + i * 0.05), dark, 0.002))
    objs.append(cyl('ac_p1', 0.018, 0.4, (0.3, 0.02, -0.05), pipe))
    objs.append(cyl('ac_p2', 0.014, 0.4, (0.34, 0.02, -0.05), pipe))
    for x in (-0.3, 0.3):
        objs.append(box('ac_leg', (0.06, 0.32, 0.04), (x, 0, -0.02), dark, 0.005))
    return objs, 0.6


PROPS = {
    # 名前: (作る関数, 高さ px, 見る向き)
    'vending': (vending, 270, Vector((0.38, -1, 0.06))),
    'atm': (atm, 250, Vector((-0.4, -1, 0.06))),
    'ac': (ac_unit, 100, Vector((0.3, -1, 0.18))),
}


def render_props():
    import numpy as np
    meta = {}
    for name, (fn, hpx, view) in PROPS.items():
        rig.reset(samples=24 if PREVIEW else 64)
        softboxes(0.6)
        _EMIT.clear()
        objs, height = fn()
        bpy.context.view_layer.update()
        pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        center = (lo + hi) / 2
        ext = (hi - lo).length * 1.05
        ppu = hpx / height
        w = h = math.ceil(ext * ppu / 2) * 2
        cd = bpy.data.cameras.new('Cam')
        cd.type = 'ORTHO'
        cd.ortho_scale = ext
        cam = link(bpy.data.objects.new('Cam', cd))
        cam.location = center + view.normalized() * 20
        cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.scene.camera = cam
        bpy.context.scene.render.resolution_x = w
        bpy.context.scene.render.resolution_y = h
        png = os.path.join(TMP, f'props_{name}.png')
        render(png)
        # 透明な余白を切りつめる
        img = bpy.data.images.load(png)
        px = np.array(img.pixels[:]).reshape(h, w, 4)[::-1]
        ys, xs = np.nonzero(px[:, :, 3] > 0.02)
        x0, y0 = max(0, int(xs.min()) - 2), max(0, int(ys.min()) - 2)
        x1, y1 = min(w, int(xs.max()) + 3), min(h, int(ys.max()) + 3)
        meta[name] = {'w': x1 - x0, 'h': y1 - y0}
        out = os.path.join(TMP, f'props_{name}_c.png')
        sh('ffmpeg', '-y', '-loglevel', 'error', '-i', png, '-vf', f'crop={x1 - x0}:{y1 - y0}:{x0}:{y0}', '-pix_fmt', 'rgba', out)
        if not PREVIEW:
            webp(out, os.path.join(OUT, f'props_{name}.webp'), q=84)
    print('[build] props', meta)


if __name__ == '__main__':
    for job in JOBS:
        if job in ('coin', 'gold'):
            render_coin(job)
        elif job == 'halves':
            render_halves('coin')
            render_halves('gold')
        elif job == 'bomb':
            render_bomb()
        elif job == 'props':
            render_props()
    print('[build] done', JOBS)
