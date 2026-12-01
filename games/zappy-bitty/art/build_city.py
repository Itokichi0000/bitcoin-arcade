"""背景の街並み（横にくり返すパララックスの2層：遠く far と 近く near）。

ゾーンごとに 昼（渋谷）・桜・夕焼け（タワー）・夜（湾岸）・ネオン街の照明で描き出す。
1 BU = 論理 720px（＝くり返しの幅）。左右に同じ街を複製して置くので、端と端が自然につながる。
"""
import math
import random

import bpy

import rig

U = 1 / 720  # 論理 1px の BU
L = 1.0  # くり返しの幅（論理 720px）
FAR_H = 190
NEAR_H = 140

ZONES = {
    # zone: (照明, 遠くのもや色, 遠くのもやの強さ, 種類)
    'shibuya': ('day', '#BFDDF7', 0.42, None),
    'sakura': ('day', '#F6D8E4', 0.42, 'sakura'),
    'tower': ('dusk', '#E79A78', 0.40, 'tower'),
    'bay': ('night', '#24427A', 0.38, 'bridge'),
    'neon': ('neon', '#1B2650', 0.30, 'neon'),
}

WALLS_DAY = ['#D9D6CF', '#A9B4C4', '#E6DCC8', '#6F7E96', '#F0F0F0', '#B48E74', '#59647A', '#CFC2AE', '#8C9DB3', '#C4A58A']
WALLS_NIGHT = ['#3E4660', '#2F364A', '#4A4F63', '#2A3044', '#565C72', '#3A3F55', '#4B4458']


def hx(h):
    return rig.hexcolor(h)


# ------------------------------------------------------------ マテリアル

def window_material(name, wall, glass, lit_color, lit_prob, lit_strength, cw, ch, shop=None, style='grid'):
    """壁＋窓のグリッド（オブジェクト座標）。夜は窓がランダムに光る。"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    N, Lk = nt.nodes, nt.links
    for n in list(N):
        N.remove(n)
    out = N.new('ShaderNodeOutputMaterial')
    bsdf = N.new('ShaderNodeBsdfPrincipled')
    Lk.new(bsdf.outputs[0], out.inputs[0])
    tc = N.new('ShaderNodeTexCoord')
    sep = N.new('ShaderNodeSeparateXYZ')
    Lk.new(tc.outputs['Object'], sep.inputs[0])

    def math_node(op, a, b=None, v=None):
        n = N.new('ShaderNodeMath')
        n.operation = op
        for i, x in enumerate((a, b)):
            if x is None:
                continue
            if isinstance(x, (int, float)):
                n.inputs[i].default_value = x
            else:
                Lk.new(x, n.inputs[i])
        return n.outputs[0]

    hcoord = math_node('ADD', sep.outputs[0], sep.outputs[1])
    zc = sep.outputs[2]
    gx = math_node('DIVIDE', hcoord, cw)
    gz = math_node('DIVIDE', zc, ch)
    fx = math_node('FRACT', gx)
    fz = math_node('FRACT', gz)
    # grid：ふつうの窓 ／ curtain：全面ガラス（細い桟）／ band：横に連なる窓
    x0, x1, z0, z1 = {'grid': (0.22, 0.82, 0.28, 0.86), 'curtain': (0.06, 0.94, 0.08, 0.96), 'band': (-1, 2, 0.34, 0.84)}[style]
    mx = math_node('MULTIPLY', math_node('GREATER_THAN', fx, x0), math_node('LESS_THAN', fx, x1))
    mz = math_node('MULTIPLY', math_node('GREATER_THAN', fz, z0), math_node('LESS_THAN', fz, z1))
    mask = math_node('MULTIPLY', mx, mz)
    # 1階より上だけ窓（下は店）
    above = math_node('GREATER_THAN', zc, 14 * U)
    mask = math_node('MULTIPLY', mask, above)
    cell = N.new('ShaderNodeCombineXYZ')
    Lk.new(math_node('FLOOR', gx), cell.inputs[0])
    Lk.new(math_node('FLOOR', gz), cell.inputs[1])
    oi = N.new('ShaderNodeObjectInfo')
    Lk.new(math_node('MULTIPLY', oi.outputs['Random'], 100.0), cell.inputs[2])
    wn = N.new('ShaderNodeTexWhiteNoise')
    wn.noise_dimensions = '3D'
    Lk.new(cell.outputs[0], wn.inputs['Vector'])
    lit = math_node('LESS_THAN', wn.outputs['Value'], lit_prob)
    litmask = math_node('MULTIPLY', mask, lit)

    mix = N.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    Lk.new(mask, mix.inputs['Factor'])
    mix.inputs['A'].default_value = wall
    mix.inputs['B'].default_value = glass
    Lk.new(mix.outputs['Result'], bsdf.inputs['Base Color'])
    rmix = math_node('ADD', math_node('MULTIPLY', mask, -0.55), 0.75)
    Lk.new(rmix, bsdf.inputs['Roughness'])
    # 窓の明かりの色：あたたかい色と白っぽい色をまぜる
    wn2 = N.new('ShaderNodeTexWhiteNoise')
    wn2.noise_dimensions = '3D'
    Lk.new(cell.outputs[0], wn2.inputs['Vector'])
    wn2.inputs['Vector'].default_value = (0, 0, 0)
    cmix = N.new('ShaderNodeMix')
    cmix.data_type = 'RGBA'
    Lk.new(wn2.outputs['Color'], cmix.inputs['Factor'])
    cmix.inputs['A'].default_value = lit_color
    cmix.inputs['B'].default_value = hx('#D6E8FF')
    Lk.new(cmix.outputs['Result'], bsdf.inputs['Emission Color'])
    em = math_node('MULTIPLY', litmask, lit_strength)
    if shop is not None:
        # 1階の店の明かり（夜）
        band = math_node('MULTIPLY', math_node('LESS_THAN', zc, 11 * U), math_node('GREATER_THAN', zc, 2 * U))
        em = math_node('ADD', em, math_node('MULTIPLY', band, shop))
    Lk.new(em, bsdf.inputs['Emission Strength'])
    return m


def emit(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = color
    b.inputs['Emission Color'].default_value = color
    b.inputs['Emission Strength'].default_value = strength
    return m


# ------------------------------------------------------------ 形

def box(name, x, y, z0, w, d, h, rot=0.0, mat=None):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = bpy.context.active_object
    o.name = name
    o.scale = (w, d, h)
    bpy.ops.object.transform_apply(scale=True)
    # 原点は地面の高さ（オブジェクト座標の z ＝ 地面からの高さ。窓と店の明かりの位置に使う）
    for v in o.data.vertices:
        v.co.z += z0 + h / 2
    o.location = (x, y, 0)
    o.rotation_euler = (0, 0, rot)
    if mat:
        o.data.materials.append(mat)
    return o


def cyl(name, x, y, z0, r, h, mat=None, verts=16):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, vertices=verts)
    o = bpy.context.active_object
    o.name = name
    o.location = (x, y, z0 + h / 2)
    bpy.ops.object.shade_smooth()
    if mat:
        o.data.materials.append(mat)
    return o


def bar(name, p1, p2, r, mat):
    """2点を結ぶ細い棒"""
    from mathutils import Vector
    a, b = Vector(p1), Vector(p2)
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=d.length, vertices=6)
    o = bpy.context.active_object
    o.name = name
    o.location = (a + b) / 2
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.data.materials.append(mat)
    return o


# ------------------------------------------------------------ 街

def make_city(layer, light, rng, extra):
    """layer='far'|'near'。複製用に、作ったオブジェクトのリストを返す（x は 0..L）。"""
    night = light in ('night', 'neon')
    objs = []
    H = FAR_H if layer == 'far' else NEAR_H
    walls = WALLS_NIGHT if night else WALLS_DAY
    if light == 'dusk':
        walls = ['#9C8C98', '#857A8C', '#B09A95', '#6F6880', '#A89090']
    lit_prob = {'day': 0.0, 'dusk': 0.22, 'night': 0.3, 'neon': 0.34}[light]
    lit_col = hx('#FFD58A')
    glass = hx('#3E5878' if not night else '#141B2E')
    if light == 'day':
        glass = hx('#41618A')
    if light == 'dusk':
        glass = hx('#C98A6E')
    mats = []
    for i, wc in enumerate(walls):
        cw = (6 if layer == 'near' else 4) * U * rng.choice([1, 1, 1.3])
        chh = (8 if layer == 'near' else 6) * U
        style = ['grid', 'grid', 'curtain', 'band'][i % 4]
        g = glass
        if style == 'curtain':
            g = tuple(c * 0.8 for c in glass[:3]) + (1,)
        mats.append(window_material(f'w{layer}{i}', hx(wc), g, lit_col, lit_prob * (0.7 if style == 'curtain' else 1),
                                    1.6 if night else 1.0, cw, chh,
                                    shop=(0.9 if night else (0.4 if light == 'dusk' else None)), style=style))
    roof = rig.material('roof', hx('#4A505C' if not night else '#1E2230'), 0.7)
    red = emit('redlamp', hx('#FF3B3B'), 6.0 if night else 0.0)
    x = 0.0
    while x < L - 6 * U:
        if layer == 'near':
            w = rng.uniform(34, 92) * U
            h = rng.uniform(52, H - 6) * U
        else:
            w = rng.uniform(22, 64) * U
            h = rng.uniform(60, H - 4) * U
            if rng.random() < 0.15:
                h = rng.uniform(150, H - 2) * U
                w *= 0.8
        if x + w > L:
            w = L - x
        d = w * rng.uniform(0.6, 1.0)
        rot = math.radians(rng.choice([-1, 1]) * rng.uniform(12, 32))
        cx = x + w / 2
        y = rng.uniform(0, 30) * U
        m = rng.choice(mats)
        b = box('bld', cx, y, 0, w * 0.86, d, h, rot, m)
        objs.append(b)
        # 上の段（セットバック）
        if rng.random() < 0.4 and h > 80 * U:
            h2 = rng.uniform(10, 26) * U
            objs.append(box('setback', cx, y, h, w * 0.6, d * 0.7, h2, rot, m))
            top = h + h2
        else:
            top = h
        # 屋上のもの
        r = rng.random()
        if r < 0.3:
            objs.append(cyl('tank', cx + rng.uniform(-0.2, 0.2) * w, y, top, 4 * U, 7 * U, roof))
        elif r < 0.55:
            for k in range(rng.randint(1, 3)):
                objs.append(box('ac', cx + rng.uniform(-0.3, 0.3) * w, y, top, 6 * U, 5 * U, 4 * U, rot, roof))
        if rng.random() < 0.3:
            ah = rng.uniform(10, 24) * U
            objs.append(cyl('antenna', cx, y, top, 0.7 * U, ah, roof, 6))
            if night:
                bpy.ops.mesh.primitive_uv_sphere_add(radius=1.6 * U, location=(cx, y - 2 * U, top + ah))
                s = bpy.context.active_object
                s.data.materials.append(red)
                objs.append(s)
        # ネオン街：たての看板と横の看板
        if extra == 'neon' and layer == 'near':
            objs += neon_signs(cx, y, w, h, rot, rng)
        x += w * rng.uniform(0.78, 1.0)
    if extra == 'tower' and layer == 'far':
        objs += lattice_tower(0.62, 30 * U, 182 * U)
    if extra == 'bridge' and layer == 'far':
        objs += bridge(0.18, 0.62, rng)
    if extra == 'sakura' and layer == 'near':
        objs += sakura_trees(rng)
    return objs


NEON = ['#FF2E88', '#21E6FF', '#FFE14D', '#7CFF4F', '#FF8A1F', '#B05CFF']
WORDS_V = ['GAME', 'ANIME', 'BTC', 'SATS', 'CAFE', 'RADIO', 'HOBBY', 'PC']
WORDS_H = ['BITCOIN', 'COIN', 'ARCADE', 'SATS', 'NODE', 'LIGHTNING']


def neon_text(text, size, mat, loc, rot_z, vertical=False):
    objs = []
    chars = list(text) if vertical else [text]
    for i, ch in enumerate(chars):
        cu = bpy.data.curves.new('t', 'FONT')
        cu.body = ch
        cu.size = size
        cu.align_x = 'CENTER'
        cu.align_y = 'CENTER'
        cu.extrude = size * 0.03
        o = bpy.data.objects.new('t', cu)
        bpy.context.scene.collection.objects.link(o)
        o.data.materials.append(mat)
        o.rotation_euler = (math.radians(90), 0, rot_z)
        dz = -i * size * 0.95 if vertical else 0
        o.location = (loc[0], loc[1], loc[2] + dz)
        objs.append(o)
    return objs


def neon_signs(cx, y, w, h, rot, rng):
    objs = []
    dark = rig.material('signbg', hx('#11131C'), 0.4)
    n = rng.randint(1, 2)
    for k in range(n):
        col = hx(rng.choice(NEON))
        word = rng.choice(WORDS_V)
        size = rng.uniform(7.5, 10) * U
        sh = size * 0.95 * len(word) + size * 0.4
        if sh > h * 0.9:
            word = word[:max(2, int(h * 0.9 / (size * 0.95)) - 1)]
            sh = size * 0.95 * len(word) + size * 0.4
        sx = cx + (k - 0.5) * w * 0.45 + rng.uniform(-3, 3) * U
        sz = rng.uniform(16 * U, max(17 * U, h - sh - 4 * U)) + sh
        board = box('sign', sx, y - w * 0.55 - 4 * U, sz - sh, size * 1.2, 1.2 * U, sh, 0, dark)
        objs.append(board)
        # ふちの光る枠
        frame = box('signframe', sx, y - w * 0.55 - 3.3 * U, sz - sh - 0.6 * U, size * 1.32, 0.6 * U, sh + 1.2 * U, 0, emit('nf', col, 3.0))
        objs.append(frame)
        objs += neon_text(word, size * 0.85, emit('nt', col, 5.0), (sx, y - w * 0.55 - 5 * U, sz - size * 0.65), 0, vertical=True)
    if rng.random() < 0.55 and w > 50 * U:
        col = hx(rng.choice(NEON))
        word = rng.choice(WORDS_H)
        size = 8 * U
        bw = min(w * 0.95, size * 0.62 * len(word) + 6 * U)
        size = min(size, (bw - 4 * U) / (0.62 * len(word)))
        bz = rng.uniform(22, max(23, h / U - 16)) * U
        objs.append(box('bill', cx, y - w * 0.55 - 6 * U, bz, bw, 1.2 * U, size * 1.5, 0, dark))
        objs += neon_text(word, size, emit('bt', col, 5.0), (cx, y - w * 0.55 - 7.5 * U, bz + size * 0.75), 0)
    return objs


def lattice_tower(x, y, height):
    """赤と白の電波塔（オリジナルの形：4本脚＋展望台2つ）。"""
    objs = []
    red = rig.material('tred', hx('#E8452C'), 0.45)
    white = rig.material('twhite', hx('#F4F1EA'), 0.45)
    lamp = emit('tlamp', hx('#FFB25A'), 2.0)
    base = 30 * U
    levels = 14
    pts = []
    for i in range(levels + 1):
        t = i / levels
        z = height * 0.86 * t
        half = base * (1 - t) ** 1.7 + 2.2 * U
        pts.append((z, half))
    for i in range(levels):
        (z1, h1), (z2, h2) = pts[i], pts[i + 1]
        m = red if (i // 2) % 2 == 0 else white
        for sx in (-1, 1):
            for sy in (-1, 1):
                objs.append(bar('leg', (x + sx * h1, y + sy * h1, z1), (x + sx * h2, y + sy * h2, z2), 1.0 * U, m))
            objs.append(bar('br', (x + sx * h1, y - h1, z1), (x - sx * h2, y - h2, z2), 0.5 * U, m))
            objs.append(bar('br', (x - h1, y + sx * h1, z1), (x - h2, y - sx * h2, z2), 0.5 * U, m))
    for zf, sz in ((0.36, 7.5), (0.62, 4.5)):
        z = height * zf
        objs.append(box('deck', x, y, z, sz * 2 * U, sz * 2 * U, 5 * U, 0, white))
        objs.append(box('deckwin', x, y - 0.2 * U, z + 1.5 * U, sz * 2.05 * U, sz * 2.05 * U, 2 * U, 0, lamp))
    objs.append(bar('mast', (x, y, height * 0.86), (x, y, height), 1.0 * U, white))
    return objs


def bridge(x0, x1, rng):
    """夜の湾岸のつり橋（光る点）"""
    objs = []
    steel = rig.material('steel', hx('#C8D2E6'), 0.4, metal=0.6)
    lamp = emit('blamp', hx('#FFF2C8'), 5.0)
    deck_z = 40 * U
    for tx in (x0 + 0.08, x1 - 0.08):
        for dy in (-3 * U, 3 * U):
            objs.append(box('tower', tx, dy, 0, 4 * U, 3 * U, 120 * U, 0, steel))
        objs.append(box('tbeam', tx, 0, 100 * U, 4 * U, 9 * U, 3 * U, 0, steel))
        objs.append(box('tbeam', tx, 0, 60 * U, 4 * U, 9 * U, 3 * U, 0, steel))
    objs.append(box('deck', (x0 + x1) / 2, 0, deck_z, (x1 - x0), 8 * U, 3 * U, 0, steel))
    # ケーブルと明かり
    ta, tb = x0 + 0.08, x1 - 0.08
    n = 40
    prev = None
    for i in range(n + 1):
        t = i / n
        xx = ta + (tb - ta) * t
        zz = deck_z + 8 * U + (118 - 8) * U * (2 * t - 1) ** 2
        p = (xx, -4 * U, zz)
        if prev:
            objs.append(bar('cable', prev, p, 0.6 * U, steel))
        prev = p
        if i % 2 == 0:
            bpy.ops.mesh.primitive_uv_sphere_add(radius=1.4 * U, location=(xx, -5 * U, zz))
            s = bpy.context.active_object
            s.data.materials.append(lamp)
            objs.append(s)
    for i in range(30):
        xx = x0 + (x1 - x0) * i / 29
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1.2 * U, location=(xx, -5 * U, deck_z + 3.5 * U))
        s = bpy.context.active_object
        s.data.materials.append(lamp)
        objs.append(s)
    return objs


def sakura_trees(rng):
    objs = []
    trunk = rig.material('trunk', hx('#5A3A2E'), 0.8)
    pinks = [rig.material(f'pk{i}', hx(c), 0.6) for i, c in enumerate(['#FFC1D6', '#FFB0C8', '#FFD6E4', '#F79BBB'])]
    for k in range(9):
        x = (k + rng.uniform(0.1, 0.9)) / 9 * L
        y = -40 * U
        th = rng.uniform(18, 28) * U
        objs.append(bar('trunk', (x, y, 0), (x + rng.uniform(-3, 3) * U, y, th), 2.2 * U, trunk))
        for j in range(16):
            rr = rng.uniform(6, 11) * U
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=rr,
                                                  location=(x + rng.uniform(-18, 18) * U, y + rng.uniform(-4, 6) * U, th + rng.uniform(-4, 14) * U))
            s = bpy.context.active_object
            bpy.ops.object.shade_smooth()
            s.data.materials.append(rng.choice(pinks))
            objs.append(s)
    return objs


# ------------------------------------------------------------ 照明

def apply_light(light):
    sc = bpy.context.scene
    bg = sc.world.node_tree.nodes['Background']
    lights = [o for o in sc.objects if o.type == 'LIGHT']
    if light == 'day':
        return
    if light == 'dusk':
        bg.inputs[0].default_value = (0.55, 0.35, 0.45, 1)
        bg.inputs[1].default_value = 0.35
        for o in lights:
            o.data.energy *= 0.75
            o.data.color = (1.0, 0.72, 0.5) if o.name == 'Key' else (0.75, 0.6, 0.9)
        return
    bg.inputs[0].default_value = (0.12, 0.16, 0.32, 1)
    bg.inputs[1].default_value = 0.25
    for o in lights:
        o.data.energy *= 0.12
        o.data.color = (0.6, 0.7, 1.0)


def render_layer(B, zone, layer):
    light, haze, haze_k, extra = ZONES[zone]
    rig.reset(samples=40)
    B.samples(40)
    apply_light(light)
    seed = {'far': 11, 'near': 23}[layer] + (7 if light in ('night', 'neon') else 0)
    rng = random.Random(seed + (100 if extra == 'neon' else 0))
    objs = make_city(layer, light, rng, extra)
    # 左右に複製（くり返しの継ぎ目をなくす）
    for o in objs:
        for dx in (-L, L):
            c = o.copy()
            c.location.x += dx
            bpy.context.scene.collection.objects.link(c)
    H = FAR_H if layer == 'far' else NEAR_H
    W_PX, H_PX = 1440, H * 2
    sc = bpy.context.scene
    d = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    d.type = 'ORTHO'
    d.ortho_scale = L
    d.shift_y = 0
    cam.location = (L / 2, -3, H * U / 2)
    cam.rotation_euler = (math.radians(90), 0, 0)
    # 縦の大きさ：ortho_scale は長い辺（横）に合う
    sc.render.resolution_x = W_PX
    sc.render.resolution_y = H_PX
    name = f'city-{zone}-{layer}'
    p = B.render_to(name, W_PX, H_PX)
    if layer == 'far':
        a = B.load_px(p)
        hc = rig.hexcolor(haze)
        srgb = [int(haze.lstrip('#')[i:i + 2], 16) / 255 for i in (0, 2, 4)]
        k = haze_k
        for i in range(3):
            a[..., i] = a[..., i] * (1 - k) + srgb[i] * k
        B.save_px(p, a)
    return p


def run(B):
    import sys
    only = [a[5:] for a in sys.argv if a.startswith('zone=')]
    for zone in ZONES:
        if only and zone not in only:
            continue
        for layer in ('far', 'near'):
            render_layer(B, zone, layer)
