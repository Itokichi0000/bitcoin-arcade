"""よけろ！ビッティ のプリレンダー素材（Blender 5.0、ヘッドレス）。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python games/bitty-dodge/art/build.py -- [fire coin gold rock plane moon city ...] [--preview]
何も指定しなければ全部。--preview は 1/2 の大きさ・少ないサンプルで試し撮り（src/assets には書かない）。

出力：中間の透過PNG は $DODGE_ART_TMP（既定 /tmp/bitty-dodge-art）、WebP は games/bitty-dodge/src/assets/。
絵の大きさはゲーム画面（1920×1080）でのピクセルにそろえてある（art.ts がそのまま同じ大きさのテクスチャにする）。
照明・色・カメラの向きは共通の tools/blender/rig.py。
"""
import math
import os
import random
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import rig  # noqa: E402

ASSETS = os.path.join(HERE, '..', 'src', 'assets')
TMP = os.environ.get('DODGE_ART_TMP', '/tmp/bitty-dodge-art')
os.makedirs(TMP, exist_ok=True)
os.makedirs(ASSETS, exist_ok=True)

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = '--preview' in ARGS
ARGS = [a for a in ARGS if not a.startswith('--')]

# ---------------------------------------------------------------- 共通の部品


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))


def smooth(o):
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def uv_sphere(name, r=1.0, seg=64, ring=32, loc=(0, 0, 0), scale=(1, 1, 1)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=ring, radius=r)
    o = smooth(mesh_obj(name, bm))
    o.location = loc
    o.scale = scale
    return o


def ico(name, r=1.0, sub=4):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    return smooth(mesh_obj(name, bm))


def cylinder(name, r=1.0, depth=1.0, seg=64, loc=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r, depth=depth)
    o = mesh_obj(name, bm)
    o.location = loc
    return o


def box(name, size=(1, 1, 1), loc=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    o = mesh_obj(name, bm)
    o.location = loc
    return o


def torus(name, R=1.0, r=0.1, seg=96, seg2=16, arc=math.tau):
    bm = bmesh.new()
    rows = []
    closed = arc >= math.tau - 1e-6
    n = seg if closed else seg + 1
    for i in range(n):
        a = arc * i / seg
        row = []
        for j in range(seg2):
            b = math.tau * j / seg2
            p = Vector((math.cos(a) * (R + r * math.cos(b)), math.sin(a) * (R + r * math.cos(b)), r * math.sin(b)))
            row.append(bm.verts.new(p))
        rows.append(row)
    for i in range(n if closed else n - 1):
        a, b2 = rows[i], rows[(i + 1) % n]
        for j in range(seg2):
            bm.faces.new((a[j], a[(j + 1) % seg2], b2[(j + 1) % seg2], b2[j]))
    return smooth(mesh_obj(name, bm))


def bevel(o, w=0.03, seg=3):
    m = o.modifiers.new('bevel', 'BEVEL')
    m.width = w
    m.segments = seg
    m.limit_method = 'ANGLE'
    return o


def subsurf(o, lv=2):
    m = o.modifiers.new('sub', 'SUBSURF')
    m.levels = lv
    m.render_levels = lv
    return o


def mat(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)
    return o


def text_mesh(name, body, size=1.0, extrude=0.05, bev=0.01, offset=0.0, font=None):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.bevel_depth = bev
    cu.offset = offset
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    if font:
        cu.font = font
    o = link(bpy.data.objects.new(name, cu))
    # メッシュにする（あとで回転・材質をつけやすく）
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    o2 = link(bpy.data.objects.new(name + '_m', me))
    bpy.data.objects.remove(o)
    return o2


def nodes_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    return m, nt, out


def ramp(nt, stops, interp='LINEAR'):
    r = nt.nodes.new('ShaderNodeValToRGB')
    cr = r.color_ramp
    cr.interpolation = interp
    while len(cr.elements) > len(stops):
        cr.elements.remove(cr.elements[-1])
    while len(cr.elements) < len(stops):
        cr.elements.new(0.5)
    for el, (pos, col) in zip(cr.elements, stops):
        el.position = pos
        el.color = col
    return r


def principled(name, color, rough=0.5, metal=0.0, coat=0.0, sss=0.0, bump=None):
    """rig.material に、ノイズの凹凸（bump=(scale, strength)）とクリアコートを足したもの"""
    m = rig.material(name, color, rough, metal)
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.08
    if sss:
        b.inputs['Subsurface Weight'].default_value = sss
        b.inputs['Subsurface Radius'].default_value = (1.0, 0.4, 0.2)
        b.inputs['Subsurface Scale'].default_value = 0.08
    if bump:
        nz = nt.nodes.new('ShaderNodeTexNoise')
        nz.inputs['Scale'].default_value = bump[0]
        nz.inputs['Detail'].default_value = 8
        bp = nt.nodes.new('ShaderNodeBump')
        bp.inputs['Strength'].default_value = bump[1]
        nt.links.new(nz.outputs['Fac'], bp.inputs['Height'])
        nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    return m


def camera_px(w_px, h_px, ppu, center=(0, 0, 0), view='front'):
    """rig.frame のカメラ（向き・正投影）を、1 単位 = ppu ピクセルに合わせなおす。"""
    tmp = box('_cam_tmp', (0.1, 0.1, 0.1), center)
    cam = rig.frame([tmp], view=view)
    bpy.data.objects.remove(tmp)
    c = Vector(center)
    d = (cam.location - Vector((0, 0, 0))).normalized()
    dirs = {'front': Vector((0, -1, 0.12)), 'three_quarter': Vector((0.6, -1, 0.3)), 'side': Vector((1, 0, 0.05)), 'top': Vector((0, -0.25, 1))}
    d = dirs[view].normalized()
    cam.location = c + d * 30
    cam.rotation_euler = (c - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(w_px, h_px) / ppu
    cam.data.clip_end = 200
    return cam


def shoot(name, w, h, samples=48):
    """透過PNG（1倍＝ゲーム画面のピクセル）を撮って WebP にする"""
    sc = bpy.context.scene
    sc.cycles.samples = 16 if PREVIEW else samples
    scale = 0.5 if PREVIEW else 1.0
    png = os.path.join(TMP, name + ('-pv' if PREVIEW else '') + '.png')
    rig.render(png, width=max(1, round(w * scale)), height=max(1, round(h * scale)))
    if not PREVIEW:
        webp = os.path.join(ASSETS, name + '.webp')
        subprocess.run(['cwebp', '-quiet', '-q', '86', '-alpha_q', '90', '-exact', png, '-o', webp], check=True)
        print('[dodge] wrote', webp)


# ---------------------------------------------------------------- インフレの火の玉
# テクスチャ 180×203。玉の中心は下から 66px（FIRE_R=52 + 14）、半径 52px。しっぽ（炎）は上へ。


def flame_mesh(name, r, tail, wob, seed):
    """しずく形：上の半分を とがらせて引きのばす。ノイズでゆらす"""
    rnd = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=40, radius=r)
    ph = [rnd.uniform(0, math.tau) for _ in range(4)]
    for v in bm.verts:
        x, y, z = v.co
        t = min(1.0, max(0.0, z / r))
        a = math.atan2(y, x)
        # 上ほど細く、高く
        k = (1 - t) ** 1.25 * (1 - 0.15 * t)
        k = max(k, 0.0)
        lift = tail * t ** 1.6
        # ゆらめき（炎の舌）
        w = wob * t ** 1.2 * (math.sin(a * 3 + ph[0]) * 0.6 + math.sin(a * 5 + ph[1]) * 0.4)
        sway = wob * 1.6 * t ** 2 * math.sin(ph[2])
        v.co = Vector((x * (k + w) + sway * r, y * (k + w), z + lift * r))
    o = smooth(mesh_obj(name, bm))
    return o


def fire_material(name, core, mid, edge, alpha_edge=0.0, strength=1.0):
    m, nt, out = nodes_mat(name)
    lw = nt.nodes.new('ShaderNodeLayerWeight')
    lw.inputs['Blend'].default_value = 0.45
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Object'], sep.inputs[0])
    # 高さ（object z）0..3 → 0..1
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = 0.2
    mr.inputs['From Max'].default_value = 3.2
    nt.links.new(sep.outputs['Z'], mr.inputs['Value'])
    # ノイズ（炎のすじ）
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 2.2
    nz.inputs['Detail'].default_value = 6
    nz.inputs['Distortion'].default_value = 1.2
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    # fac = facing*0.75 + height*0.6 + (noise-0.5)*0.35
    add1 = nt.nodes.new('ShaderNodeMath')
    add1.operation = 'MULTIPLY_ADD'
    nt.links.new(lw.outputs['Facing'], add1.inputs[0])
    add1.inputs[1].default_value = 0.75
    nt.links.new(mr.outputs['Result'], add1.inputs[2])
    nm = nt.nodes.new('ShaderNodeMath')
    nm.operation = 'MULTIPLY_ADD'
    nt.links.new(nz.outputs['Fac'], nm.inputs[0])
    nm.inputs[1].default_value = 0.45
    nm.inputs[2].default_value = -0.22
    add2 = nt.nodes.new('ShaderNodeMath')
    add2.operation = 'ADD'
    add2.use_clamp = True
    nt.links.new(add1.outputs[0], add2.inputs[0])
    nt.links.new(nm.outputs[0], add2.inputs[1])
    cr = ramp(nt, [(0.0, core), (0.38, mid), (0.8, edge), (1.0, edge)])
    nt.links.new(add2.outputs[0], cr.inputs['Fac'])
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Strength'].default_value = strength
    nt.links.new(cr.outputs['Color'], em.inputs['Color'])
    if alpha_edge > 0:
        tr = nt.nodes.new('ShaderNodeBsdfTransparent')
        mix = nt.nodes.new('ShaderNodeMixShader')
        pw = nt.nodes.new('ShaderNodeMath')
        pw.operation = 'POWER'
        nt.links.new(lw.outputs['Facing'], pw.inputs[0])
        pw.inputs[1].default_value = 2.5
        mul = nt.nodes.new('ShaderNodeMath')
        mul.operation = 'MULTIPLY'
        mul.use_clamp = True
        nt.links.new(pw.outputs[0], mul.inputs[0])
        mul.inputs[1].default_value = alpha_edge
        nt.links.new(mul.outputs[0], mix.inputs['Fac'])
        nt.links.new(em.outputs[0], mix.inputs[1])
        nt.links.new(tr.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], out.inputs['Surface'])
    else:
        nt.links.new(em.outputs[0], out.inputs['Surface'])
    return m


def angry_face(z0=0.0, front=-1.0, scale=1.0, mood='angry'):
    """顔（白目・黒目・ハイライト・まゆ・口）。front は顔の y（カメラは -y）"""
    s = scale
    objs = []
    white = principled('eyeWhite', rig.hexcolor('#FFF8EC'), 0.25, coat=0.6)
    black = principled('pupil', rig.hexcolor('#1A0A06'), 0.2, coat=0.8)
    brow = principled('brow', rig.hexcolor('#3A0E04'), 0.5)
    shine = rig.material('shine', (1, 1, 1, 1), 0.1, emission=(1, 1, 1, 1), strength=2.0)
    for sd in (-1, 1):
        e = uv_sphere('eye', 0.3 * s, 32, 16, (sd * 0.34 * s, front * 0.9, z0 + 0.04 * s), (0.82, 0.45, 1.05))
        mat(e, white)
        p = uv_sphere('pupil', 0.15 * s, 24, 12, (sd * 0.28 * s, front * 1.02, z0 - 0.01 * s), (0.9, 0.4, 1.0))
        mat(p, black)
        h = uv_sphere('hl', 0.05 * s, 12, 8, (sd * 0.28 * s - 0.05 * s, front * 1.09, z0 + 0.06 * s))
        mat(h, shine)
        # まゆ：内がわが下がる（おこり顔）。y 軸の回転は +x のはしを下げる
        b = box('brow', (0.44 * s, 0.12 * s, 0.12 * s), (sd * 0.34 * s, front * 0.97, z0 + 0.38 * s))
        b.rotation_euler = (0, -sd * math.radians(24 if mood == 'angry' else -12), 0)
        bevel(b, 0.05 * s, 3)
        mat(b, brow)
        objs += [e, p, h, b]
    # 口：への字（トーラスの一部：上に山）
    m = torus('mouth', 0.2 * s, 0.05 * s, 32, 10, math.radians(140))
    m.rotation_euler = (math.radians(90), math.radians(-20), 0)
    m.location = (0, front * 0.96, z0 - 0.5 * s)
    mat(m, brow)
    objs.append(m)
    return objs


def build_fire():
    PPU = 52.0  # 1 単位 = 52px（玉の半径）
    hot = rig.hexcolor('#FFFBE6')
    yel = rig.hexcolor('#FFC81E')
    ora = rig.hexcolor('#FF6A0C')
    red = rig.hexcolor('#D2220A')
    for f in range(3):
        rig.reset(samples=40)
        rnd = random.Random(100 + f * 13)
        # うしろの大きな炎（半とうめいのふち）
        outer = flame_mesh('outer', 1.2, 1.7, 0.3, 11 + f * 7)
        outer.location.y = 0.25
        mat(outer, fire_material('outerM', yel, ora, red, alpha_edge=0.95, strength=1.15))
        # 炎の舌（ちらちら、外へ反る）
        for i in range(5):
            ang = -1.0 + 2.0 * i / 4 + rnd.uniform(-0.15, 0.15)
            t = flame_mesh('tongue', 0.55 + rnd.uniform(0, 0.12), 1.25 + rnd.uniform(0, 0.6) - abs(ang) * 0.4, 0.38, 50 + i + f * 9)
            t.location = (math.sin(ang) * 0.62, 0.35, 0.35 + rnd.uniform(0, 0.25) - abs(ang) * 0.2)
            t.rotation_euler = (0, ang * 0.55, 0)
            mat(t, fire_material('tongueM', yel, ora, red, alpha_edge=0.85, strength=1.1))
        # 玉（まんなかが白く熱い）
        ball = uv_sphere('ball', 1.0, 64, 32)
        mat(ball, fire_material('ballM', hot, yel, ora, 0.0, 1.25))
        angry_face(-0.02, -1.0, 1.0)
        # 画像 180×203：玉の中心は 下から 66px → 画像の中心は 玉の中心より (101.5-66)/52 上
        camera_px(180, 203, PPU, (0, 0, (101.5 - 66) / PPU))
        shoot(f'fire{f}', 180, 203, 40)


# ---------------------------------------------------------------- ₿コイン


def btc_glyph(name, size, depth, material, font_offset=0.025):
    """₿（B に たての線 2本）。標準フォントの B を太らせて使う"""
    b = text_mesh(name, 'B', size=size, extrude=depth, bev=depth * 0.35, offset=font_offset)
    parts = [b]
    for x in (-0.12, 0.1):
        for zs in (1, -1):
            bar = box('bar', (0.075 * size, depth * 2, 0.2 * size), (x * size, 0, zs * 0.42 * size))
            bevel(bar, 0.012 * size, 2)
            parts.append(bar)
    # B は xy 平面にできるので、xz（正面）に立てる
    b.rotation_euler = (math.radians(90), 0, 0)
    for p in parts[1:]:
        p.location.y = 0
    for p in parts:
        mat(p, material)
    return parts


def build_coin(gold):
    R = C_GOLD_R if gold else C_COIN_R
    S = R * 2 + 8
    PPU = R  # 1 単位 = 半径
    rig.reset(samples=48)
    if gold:
        body = principled('goldBody', rig.hexcolor('#F4B42A'), 0.22, 1.0)
        face = principled('goldFace', rig.hexcolor('#FFC93A'), 0.32, 1.0, bump=(60, 0.05))
        glyph = principled('goldGlyph', rig.hexcolor('#F7931A'), 0.28, 0.0, coat=1.0)
    else:
        body = principled('coinBody', rig.hexcolor('#E9A93A'), 0.25, 1.0)
        face = principled('coinFace', rig.hexcolor('#F7931A'), 0.3, 0.0, coat=1.0)
        glyph = principled('coinGlyph', rig.hexcolor('#FFFFFF'), 0.35, 0.0, coat=0.6)
    disk = cylinder('disk', 1.0, 0.2, 128)
    disk.rotation_euler = (math.radians(90), 0, 0)
    bevel(disk, 0.05, 4)
    mat(smooth(disk), body)
    # ふち（ギザ）
    for i in range(72):
        a = math.tau * i / 72
        g = box('reed', (0.035, 0.17, 0.05), (math.cos(a) * 0.995, 0, math.sin(a) * 0.995))
        g.rotation_euler = (0, -a, 0)
        mat(g, body)
    rim = torus('rim', 0.88, 0.055, 128, 16)
    rim.rotation_euler = (math.radians(90), 0, 0)
    rim.location.y = -0.1
    mat(rim, body)
    inner = cylinder('face', 0.84, 0.2, 128, (0, -0.005, 0))
    inner.rotation_euler = (math.radians(90), 0, 0)
    mat(smooth(inner), face)
    if gold:
        # 金のコイン：まわりに小さな点の輪
        for i in range(36):
            a = math.tau * i / 36
            d = uv_sphere('dot', 0.025, 12, 8, (math.cos(a) * 0.74, -0.105, math.sin(a) * 0.74))
            mat(d, glyph)
    parts = btc_glyph('btc', 1.15, 0.05, glyph)
    for p in parts:
        p.location.y += -0.12
    g = parts
    # ₿ をすこし右に かたむける（ロゴのように）
    piv = bpy.data.objects.new('piv', None)
    link(piv)
    for p in g:
        p.parent = piv
    piv.rotation_euler = (0, math.radians(14), 0)
    camera_px(S, S, PPU, (0, 0, 0))
    bpy.context.scene.camera.location.z -= 0.0
    shoot('gold' if gold else 'coin', S, S, 48)


C_COIN_R = 58
C_GOLD_R = 72


# ---------------------------------------------------------------- 高い手数料の岩
# テクスチャ 216×216（ROCK_R=96 + 余白 12）。ねふだの文字は art.ts で書く（日本語フォント）


def build_rock():
    PPU = 96.0
    rig.reset(samples=48)
    rnd = random.Random(7)
    # ごつごつの岩：低い分割の球を でこぼこにして、角を少し丸める
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    for v in bm.verts:
        v.co *= 1.0 + rnd.uniform(-0.2, 0.12)
    o = mesh_obj('rock', bm)
    o.scale = (1.03, 0.95, 0.98)
    bv = o.modifiers.new('bev', 'BEVEL')
    bv.width = 0.06
    bv.segments = 2
    subsurf(o, 1)
    tex2 = bpy.data.textures.new('rockN', 'CLOUDS')
    tex2.noise_scale = 0.25
    d2 = o.modifiers.new('disp2', 'DISPLACE')
    d2.texture = tex2
    d2.strength = 0.05
    m, nt, out = nodes_mat('rockM')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(b.outputs[0], out.inputs['Surface'])
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 3.0
    nz.inputs['Detail'].default_value = 10
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    cr = ramp(nt, [(0.35, rig.hexcolor('#4A4360')), (0.5, rig.hexcolor('#756D8E')), (0.68, rig.hexcolor('#A69DBF'))])
    nt.links.new(nz.outputs['Fac'], cr.inputs['Fac'])
    # ひびの中（ボロノイのふち）を こく
    vo = nt.nodes.new('ShaderNodeTexVoronoi')
    vo.feature = 'DISTANCE_TO_EDGE'
    vo.inputs['Scale'].default_value = 1.8
    vo.inputs['Randomness'].default_value = 1.0
    nt.links.new(tc.outputs['Object'], vo.inputs['Vector'])
    crack = ramp(nt, [(0.0, (0.7, 0.68, 0.76, 1)), (0.03, (1, 1, 1, 1))])
    nt.links.new(vo.outputs['Distance'], crack.inputs['Fac'])
    mul = nt.nodes.new('ShaderNodeMix')
    mul.data_type = 'RGBA'
    mul.blend_type = 'MULTIPLY'
    mul.inputs['Factor'].default_value = 1.0
    nt.links.new(cr.outputs['Color'], mul.inputs[6])
    nt.links.new(crack.outputs['Color'], mul.inputs[7])
    nt.links.new(mul.outputs[2], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.88
    nz2 = nt.nodes.new('ShaderNodeTexNoise')
    nz2.inputs['Scale'].default_value = 22.0
    nz2.inputs['Detail'].default_value = 12
    nt.links.new(tc.outputs['Object'], nz2.inputs['Vector'])
    hsum = nt.nodes.new('ShaderNodeMath')
    hsum.operation = 'MULTIPLY_ADD'
    nt.links.new(vo.outputs['Distance'], hsum.inputs[0])
    hsum.inputs[1].default_value = 2.0
    nt.links.new(nz2.outputs['Fac'], hsum.inputs[2])
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.45
    nt.links.new(hsum.outputs[0], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    mat(smooth(o), m)
    # ねふだ（紙）＋赤い帯＋ひも：文字は art.ts で書く
    paper = principled('paper', rig.hexcolor('#FFF3D6'), 0.7, sss=0.1, bump=(40, 0.05))
    red = principled('tagRed', rig.hexcolor('#E8344E'), 0.45)
    piv = link(bpy.data.objects.new('tagPiv', None))
    piv.location = (0.05, -0.98, -0.3)
    piv.rotation_euler = (math.radians(8), 0, math.radians(-8))
    tag = box('tag', (1.12, 0.05, 0.42), (0, 0, 0))
    bevel(tag, 0.07, 4)
    mat(tag, paper)
    band = box('band', (1.12, 0.06, 0.07), (0, -0.005, 0.15))
    mat(band, red)
    hole = cylinder('hole', 0.045, 0.07, 24, (-0.47, -0.01, 0.04))
    hole.rotation_euler = (math.radians(90), 0, 0)
    mat(hole, principled('holeM', rig.hexcolor('#5A4A3A'), 0.6))
    string = torus('string', 0.22, 0.018, 48, 8, math.radians(200))
    string.rotation_euler = (math.radians(90), math.radians(-60), 0)
    string.location = (-0.6, 0.02, 0.2)
    mat(string, principled('stringM', rig.hexcolor('#C9A26B'), 0.8))
    for ob in (tag, band, hole, string):
        ob.parent = piv
    piv.rotation_euler.y = math.radians(-9)
    camera_px(216, 216, PPU, (0, 0, 0))
    bpy.context.view_layer.update()
    # ねふだの中心が絵のどこに来るか（art.ts で文字を書く位置）
    from bpy_extras.object_utils import world_to_camera_view
    sc = bpy.context.scene
    for nm, pt in (('tag', tag.matrix_world.translation), ('tagR', tag.matrix_world @ Vector((0.56, 0, 0)))):
        v = world_to_camera_view(sc, sc.camera, pt)
        print('[dodge] rock', nm, 'px', round(v.x * 216, 1), round((1 - v.y) * 216, 1))
    shoot('rock', 216, 216, 48)


# ---------------------------------------------------------------- さぎメールの紙ひこうき
# テクスチャ 220×130（PLANE_R=60）、はなは右向き


def build_plane():
    rig.reset(samples=48)
    bm = bmesh.new()
    V = lambda *p: bm.verts.new(p)  # noqa: E731
    N = V(1.75, 0, 0.02)
    T = V(-1.25, 0, 0.0)
    K = V(-1.0, 0, -0.42)
    L = V(-1.35, 0.95, 0.42)
    R = V(-1.35, -0.95, 0.42)
    KL = V(-1.0, 0.03, -0.42)
    TL = V(-1.25, 0.03, 0.0)
    bm.faces.new((N, T, L))
    bm.faces.new((N, R, T))
    bm.faces.new((N, K, T))
    bm.faces.new((N, TL, KL))
    o = mesh_obj('plane', bm)
    so = o.modifiers.new('sol', 'SOLIDIFY')
    so.thickness = 0.015
    # 便せんの紙（うすい罫線）
    pm, nt, out = nodes_mat('pp')
    bs = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bs.outputs[0], out.inputs['Surface'])
    tc = nt.nodes.new('ShaderNodeTexCoord')
    wv = nt.nodes.new('ShaderNodeTexWave')
    wv.wave_type = 'BANDS'
    wv.bands_direction = 'Y'
    wv.inputs['Scale'].default_value = 3.0
    nt.links.new(tc.outputs['Object'], wv.inputs['Vector'])
    lr = ramp(nt, [(0.0, rig.hexcolor('#C9D3F5')), (0.06, rig.hexcolor('#FBFAFF'))])
    nt.links.new(wv.outputs['Fac'], lr.inputs['Fac'])
    nt.links.new(lr.outputs['Color'], bs.inputs['Base Color'])
    bs.inputs['Roughness'].default_value = 0.6
    bs.inputs['Subsurface Weight'].default_value = 0.15
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 30
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.05
    nt.links.new(nz.outputs['Fac'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], bs.inputs['Normal'])
    mat(o, pm)
    # あやしい赤いシール（！）：右の翼の上
    red = principled('seal', rig.hexcolor('#F02D5C'), 0.35, coat=0.7)
    seal = cylinder('seal', 0.24, 0.03, 48, (-0.6, 0.42, 0.215))
    seal.rotation_euler = (math.atan2(0.42, 0.95), 0, 0)
    bevel(seal, 0.01, 2)
    mat(smooth(seal), red)
    white = principled('w', rig.hexcolor('#FFFFFF'), 0.3)
    ex = text_mesh('ex', '!', size=0.36, extrude=0.01, bev=0.003, offset=0.015)
    ex.location = (-0.6, 0.41, 0.245)
    ex.rotation_euler = (math.atan2(0.42, 0.95), 0, 0)
    mat(ex, white)
    for ob in (seal, ex):
        ob.parent = o
    # 斜め上から見る（翼の上と、下の折り目の両方が見える）
    o.rotation_euler = (math.radians(26), math.radians(-6), math.radians(-14))
    camera_px(220, 130, 62.0, (0.15, 0, -0.04))
    shoot('plane', 220, 130, 48)


# ---------------------------------------------------------------- 背景：月とローソク足のビル街


def btc_flat(name, size, depth, material, y=0.0):
    parts = btc_glyph(name, size, depth, material)
    for p in parts:
        p.location.y += y
    return parts


def build_moon():
    # 240×240、月の半径 92px
    rig.reset(samples=40)
    o = uv_sphere('moon', 1.0, 96, 48)
    m, nt, out = nodes_mat('moonM')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    em = nt.nodes.new('ShaderNodeEmission')
    add = nt.nodes.new('ShaderNodeAddShader')
    nt.links.new(b.outputs[0], add.inputs[0])
    nt.links.new(em.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], out.inputs['Surface'])
    tc = nt.nodes.new('ShaderNodeTexCoord')
    vo = nt.nodes.new('ShaderNodeTexVoronoi')
    vo.inputs['Scale'].default_value = 3.2
    nt.links.new(tc.outputs['Object'], vo.inputs['Vector'])
    nz = nt.nodes.new('ShaderNodeTexNoise')
    nz.inputs['Scale'].default_value = 2.0
    nz.inputs['Detail'].default_value = 8
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    col = ramp(nt, [(0.35, rig.hexcolor('#E9B46A')), (0.6, rig.hexcolor('#FFE7B5'))])
    nt.links.new(nz.outputs['Fac'], col.inputs['Fac'])
    nt.links.new(col.outputs['Color'], b.inputs['Base Color'])
    nt.links.new(col.outputs['Color'], em.inputs['Color'])
    em.inputs['Strength'].default_value = 0.55
    b.inputs['Roughness'].default_value = 0.9
    # クレーター（ボロノイの距離をくぼみに）
    cr = ramp(nt, [(0.0, (0, 0, 0, 1)), (0.35, (1, 1, 1, 1))])
    nt.links.new(vo.outputs['Distance'], cr.inputs['Fac'])
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = 0.6
    nt.links.new(cr.outputs['Color'], bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    mat(o, m)
    glyph = principled('moonGlyph', rig.hexcolor('#EDB46E'), 0.85)
    parts = btc_flat('mb', 1.0, 0.012, glyph, -0.985)
    piv = link(bpy.data.objects.new('piv', None))
    for p in parts:
        p.parent = piv
    piv.rotation_euler = (0, math.radians(14), 0)
    camera_px(240, 240, 92.0, (0, 0, 0))
    shoot('moon', 240, 240, 40)


def window_material(name, facade, glow, lit_ratio, seed):
    m, nt, out = nodes_mat(name)
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    b.inputs['Base Color'].default_value = facade
    b.inputs['Roughness'].default_value = 0.6
    b.inputs['Metallic'].default_value = 0.2
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Location'].default_value = (seed * 0.37, 0, seed * 0.11)
    nt.links.new(geo.outputs['Position'], mp.inputs['Vector'])
    # 正面（xz）に窓を並べる：x→u, z→v
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(mp.outputs[0], sep.inputs[0])
    com = nt.nodes.new('ShaderNodeCombineXYZ')
    nt.links.new(sep.outputs['X'], com.inputs['X'])
    nt.links.new(sep.outputs['Z'], com.inputs['Y'])
    br = nt.nodes.new('ShaderNodeTexBrick')
    br.offset = 0.0
    br.squash = 1.0
    br.inputs['Scale'].default_value = 1.0
    br.inputs['Mortar Size'].default_value = 0.045
    br.inputs['Brick Width'].default_value = 0.12
    br.inputs['Row Height'].default_value = 0.18
    br.inputs['Color1'].default_value = (0, 0, 0, 1)
    br.inputs['Color2'].default_value = (1, 1, 1, 1)
    br.inputs['Mortar'].default_value = (0, 0, 0, 1)
    nt.links.new(com.outputs[0], br.inputs['Vector'])
    lit = ramp(nt, [(0.0, (0, 0, 0, 1)), (1 - lit_ratio, (0, 0, 0, 1)), (1 - lit_ratio + 0.01, (1, 1, 1, 1))], 'CONSTANT')
    nt.links.new(br.outputs['Color'], lit.inputs['Fac'])
    # 正面だけ（法線 -y）
    nsep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(geo.outputs['Normal'], nsep.inputs[0])
    front = nt.nodes.new('ShaderNodeMath')
    front.operation = 'LESS_THAN'
    nt.links.new(nsep.outputs['Y'], front.inputs[0])
    front.inputs[1].default_value = -0.5
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    nt.links.new(lit.outputs['Color'], mul.inputs[0])
    nt.links.new(front.outputs[0], mul.inputs[1])
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = glow
    nt.links.new(mul.outputs[0], em.inputs['Strength'])
    add = nt.nodes.new('ShaderNodeAddShader')
    nt.links.new(b.outputs[0], add.inputs[0])
    nt.links.new(em.outputs[0], add.inputs[1])
    nt.links.new(add.outputs[0], out.inputs['Surface'])
    return m


def build_city():
    """1920×470（地平線の上）。1 単位 = 100px。ローソク足の形のビル（陽線＝みどり、陰線＝あか）"""
    W, H, PPU = 1920, 470, 100.0
    rig.reset(samples=32)
    rnd = random.Random(11)
    neon_up = rig.hexcolor('#4DFFB0')
    neon_dn = rig.hexcolor('#FF5A8C')
    win_up = rig.hexcolor('#9CFFD2')
    win_dn = rig.hexcolor('#FFB0C8')
    wick = principled('wick', rig.hexcolor('#1A1630'), 0.5, 0.5)
    mats = {}

    def get_mat(kind, layer):
        key = (kind, layer)
        if key not in mats:
            if kind == 'up':
                fac = rig.hexcolor('#1B3A52' if layer == 0 else '#16243F')
                mats[key] = window_material(f'w{kind}{layer}', fac, win_up, 0.34 if layer == 0 else 0.22, layer * 3 + 1)
            else:
                fac = rig.hexcolor('#46203F' if layer == 0 else '#2A1838')
                mats[key] = window_material(f'w{kind}{layer}', fac, win_dn, 0.3 if layer == 0 else 0.2, layer * 3 + 2)
        return mats[key]

    neon_m = {
        'up': rig.material('neonU', neon_up, 0.3, emission=neon_up, strength=2.2),
        'dn': rig.material('neonD', neon_dn, 0.3, emission=neon_dn, strength=2.2),
    }
    orange = rig.material('neonO', rig.ORANGE, 0.3, emission=rig.ORANGE, strength=3.0)
    redlamp = rig.material('lamp', rig.hexcolor('#FF3030'), 0.3, emission=rig.hexcolor('#FF3030'), strength=4.0)
    half = W / PPU / 2
    ground = 0.0
    # うしろの列（高い・暗い）→ まえの列
    for layer, (y, hmin, hmax, wmin, wmax) in enumerate([(0.0, 1.2, 3.4, 0.36, 0.66), (1.2, 2.0, 4.3, 0.5, 0.9)][::-1]):
        layer_id = 1 - layer  # 0 = まえ
        x = -half - 0.2 + rnd.uniform(0, 0.3)
        level = 1.6
        while x < half + 0.4:
            w = rnd.uniform(wmin, wmax)
            kind = 'up' if rnd.random() < 0.55 else 'dn'
            level += rnd.uniform(-0.45, 0.47)
            level = max(hmin, min(hmax, level))
            top = level + rnd.uniform(-0.2, 0.5)
            cx = x + w / 2
            wbase = w
            bld = box('b', (w, 0.6, top - ground), (cx, y, (top + ground) / 2))
            mat(bld, get_mat(kind, layer_id))
            # だんだんの屋上（ときどき）
            if rnd.random() < 0.35:
                n0 = box('n0', (w + 0.02, 0.62, 0.025), (cx, y, top))
                mat(n0, neon_m[kind])
                w2 = w * rnd.uniform(0.5, 0.7)
                h2 = rnd.uniform(0.25, 0.55)
                t2 = box('b2', (w2, 0.45, h2), (cx, y, top + h2 / 2))
                mat(t2, get_mat(kind, layer_id))
                top += h2
                w = w2
            # 屋上のふち（ネオン）
            n = box('n', (w + 0.02, 0.62, 0.03), (cx, y, top))
            mat(n, neon_m[kind])
            # しん（ローソク足のひげ）＋赤いランプ
            wl = rnd.uniform(0.25, 0.6)
            wk = box('wk', (0.06, 0.06, wl), (cx, y, top + wl / 2))
            mat(wk, wick)
            lamp = uv_sphere('lamp', 0.035, 12, 8, (cx, y - 0.03, top + wl))
            mat(lamp, redlamp)
            # たまに ₿ のネオン看板
            if layer_id == 0 and rnd.random() < 0.12 and w > 0.6:
                for p in btc_flat('sign', 0.34, 0.03, orange, y - 0.33):
                    p.location.x += cx
                    p.location.z += top - 0.35
            x += wbase + rnd.uniform(0.04, 0.16)
    # 遠近（パース）のカメラ：ビルの横の面がすこし見えて立体的に
    cam = camera_px(W, H, PPU, (0, 0, H / PPU / 2 - 0.02))
    cam.data.type = 'PERSP'
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.sensor_width = 36
    dist = 30.0
    cam.data.lens = 36 * dist / (W / PPU)
    cam.location = (0, -dist, H / PPU / 2 - 0.02)
    cam.rotation_euler = (math.radians(90), 0, 0)
    shoot('city', W, H, 32)


# ---------------------------------------------------------------- メイン

JOBS = {
    'fire': build_fire,
    'coin': lambda: build_coin(False),
    'gold': lambda: build_coin(True),
    'rock': build_rock,
    'plane': build_plane,
    'moon': build_moon,
    'city': build_city,
}

if __name__ == '__main__':
    todo = ARGS or list(JOBS)
    for k in todo:
        print('[dodge] ===', k)
        JOBS[k]()
