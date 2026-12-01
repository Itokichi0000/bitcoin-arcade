"""Zappy Bitty の絵（プリレンダー）を Blender で作る。

実行（作業コピーのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python games/zappy-bitty/art/build.py -- <部品...> [--out DIR] [--preview]
部品: candles coin fx city ground sky moon （省略時は全部）
  --out     PNG の書き出し先（既定: $TMPDIR/zappy-art）。WebP への変換は art/export.sh
  --preview 解像度を半分・サンプル少なめで確認用に

単位：1 BU = 論理 200px（＝描き出し 400px、ゲームはキャンバス2倍）。描き出しは「論理px × 2」の解像度。
照明・色管理・カメラの基本は tools/blender/rig.py（全ゲーム共通）。
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', '..', 'tools', 'blender'))
sys.path.insert(0, HERE)

import bpy  # noqa: E402
import bmesh  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Vector  # noqa: E402

import rig  # noqa: E402

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = '--preview' in ARGV
OUT = os.environ.get('TMPDIR', '/tmp') + '/zappy-art'
if '--out' in ARGV:
    OUT = ARGV[ARGV.index('--out') + 1]
PARTS = [a for a in ARGV if not a.startswith('--') and a != OUT] or ['candles', 'coin', 'fx', 'city', 'ground', 'sky', 'moon']
os.makedirs(OUT, exist_ok=True)

PX = 1 / 400  # 描き出し 1px あたりの BU（論理 1px = 2 描き出しpx）


def lp(v):
    """論理px → BU"""
    return v * 2 * PX


# ---------------------------------------------------------------- 共通の道具

def cam_exact(cx, cz, w_px, h_px, y=-10.0, look=(0, 1, 0)):
    """正面（+Y を見る）の正投影カメラ。中心 (cx, cz)、描き出し w_px × h_px が BU にぴったり合う。"""
    sc = bpy.context.scene
    cam = sc.camera
    if cam is None:
        d = bpy.data.cameras.new('Cam')
        cam = bpy.data.objects.new('Cam', d)
        sc.collection.objects.link(cam)
        sc.camera = cam
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = max(w_px, h_px) * PX
    cam.data.clip_start = 0.01
    cam.data.clip_end = 100
    cam.location = (cx, y, cz)
    cam.rotation_euler = Vector(look).to_track_quat('-Z', 'Z').to_euler()
    sc.render.resolution_x = w_px
    sc.render.resolution_y = h_px
    return cam


def render_to(name, w, h):
    path = os.path.join(OUT, name + '.png')
    rig.render(path, width=w, height=h)
    return path


def load_px(path):
    img = bpy.data.images.load(path)
    w, h = img.size
    a = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)  # 下の行から
    bpy.data.images.remove(img)
    return a[::-1].copy()  # 上の行から


def save_px(path, a):
    h, w = a.shape[:2]
    img = bpy.data.images.new('tmp', w, h, alpha=True)
    img.alpha_mode = 'STRAIGHT'
    img.pixels[:] = a[::-1].reshape(-1).tolist()
    img.filepath_raw = path
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)


def seamless_v(path, tile_h, overlap):
    """縦につなげられるように：高さ tile_h+overlap の画像の、下の overlap 行を上の行へ溶かし込む。"""
    a = load_px(path)
    out = a[:tile_h].copy()
    t = np.linspace(0, 1, overlap, dtype=np.float32)[:, None, None]
    out[:overlap] = a[tile_h:tile_h + overlap] * (1 - t) + a[:overlap] * t
    save_px(path, out)


def seamless_h(path, tile_w, overlap):
    a = load_px(path)
    out = a[:, :tile_w].copy()
    t = np.linspace(0, 1, overlap, dtype=np.float32)[None, :, None]
    out[:, :overlap] = a[:, tile_w:tile_w + overlap] * (1 - t) + a[:, :overlap] * t
    save_px(path, out)


def fade_bottom(path, rows):
    a = load_px(path)
    h = a.shape[0]
    t = np.linspace(1, 0, rows, dtype=np.float32)[:, None]
    a[h - rows:, :, 3] *= t
    save_px(path, a)


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def rounded_prism(name, w, d, h, r, segs=6, z0=0.0):
    """角を丸めた四角柱（断面 w × d、角の半径 r、高さ h、z0 から上へ）。"""
    bm = bmesh.new()
    pts = []
    for cx, cy, a0 in ((w / 2 - r, d / 2 - r, 0), (-w / 2 + r, d / 2 - r, 90), (-w / 2 + r, -d / 2 + r, 180), (w / 2 - r, -d / 2 + r, 270)):
        for i in range(segs + 1):
            a = math.radians(a0 + 90 * i / segs)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    bottom = [bm.verts.new((x, y, z0)) for x, y in pts]
    top = [bm.verts.new((x, y, z0 + h)) for x, y in pts]
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((bottom[i], bottom[j], top[j], top[i]))
    bm.faces.new(list(reversed(bottom)))
    bm.faces.new(top)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = link(bpy.data.objects.new(name, me))
    for p in me.polygons:
        p.use_smooth = len(p.vertices) == 4
    return o


def add_bevel(o, width, segs=3):
    m = o.modifiers.new('Bevel', 'BEVEL')
    m.width = width
    m.segments = segs
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(50)
    m.harden_normals = False
    return m


def cylinder(name, r, h, z0=0.0, verts=48, axis='Z', loc=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, vertices=verts, location=(0, 0, 0))
    o = bpy.context.active_object
    o.name = name
    bpy.ops.object.shade_smooth()
    if axis == 'Z':
        o.location = (loc[0], loc[1], z0 + h / 2)
    elif axis == 'Y':
        o.rotation_euler = (math.radians(90), 0, 0)
        o.location = loc
    return o


def mat_glass(name, tint, rough=0.06, ior=1.45):
    m = rig.material(name, tint, rough)
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Transmission Weight'].default_value = 1.0
    b.inputs['IOR'].default_value = ior
    b.inputs['Coat Weight'].default_value = 0.6
    b.inputs['Coat Roughness'].default_value = 0.03
    return m


def mat_emit(name, color, strength):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    e = nt.nodes.new('ShaderNodeEmission')
    e.inputs[0].default_value = color
    e.inputs[1].default_value = strength
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(e.outputs[0], out.inputs[0])
    return m


def setmat(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)
    return o


def samples(n):
    sc = bpy.context.scene
    if sc.render.engine == 'CYCLES':
        sc.cycles.samples = max(8, n // 2) if PREVIEW else n


# ---------------------------------------------------------------- ローソク足（ガラスとネオンの柱）

CANDLE_KINDS = {
    # 名前: (幅 論理px, ガラスの色, ネオンの芯の色, ふちの金属)
    'bull': (48, '#1FCB6E', '#8DFFC0', '#0A3B22'),
    'bear': (48, '#F0453A', '#FFB0A0', '#4A100B'),
    'vol': (36, '#3E7BEA', '#B8D4FF', '#10275A'),
}


def build_candle_scene(kind, total_h_lp, cap=False):
    """縦に長い柱を1本作る。cap=True なら上の端（すき間を向く側）を作る。返り値：上端の z。"""
    w_lp, glass_hex, core_hex, rim_hex = CANDLE_KINDS[kind]
    w = lp(w_lp)
    d = w * 0.62
    H = lp(total_h_lp)
    z0 = -H if cap else -H / 2
    top = z0 + H
    gc = rig.hexcolor(glass_hex)
    # ガラスの外側（角を大きく丸めた四角柱。うすく色のついたガラス）
    shell = rounded_prism('shell', w * 0.96, d, H, w * 0.3, segs=10, z0=z0)
    if cap:
        add_bevel(shell, w * 0.12, 5)
    g = mat_glass('glass', tuple(0.55 + 0.45 * c for c in gc[:3]) + (1,), 0.08)
    setmat(shell, g)
    # 中の色のついた柱（光をにじませる。昼でも色がはっきり見える）
    fill = rounded_prism('fill', w * 0.78, d * 0.7, H - (lp(5) if cap else 0), w * 0.22, segs=8, z0=z0)
    if cap:
        add_bevel(fill, w * 0.1, 4)
    fm = rig.material('fill', gc, 0.5, emission=gc, strength=0.16)
    fb = fm.node_tree.nodes['Principled BSDF']
    fb.inputs['Subsurface Weight'].default_value = 0.4
    fb.inputs['Subsurface Radius'].default_value = (0.05, 0.05, 0.05)
    setmat(fill, fm)
    # ネオンの芯（手前寄りの細い管）
    core = cylinder('core', w * 0.075, H - (lp(9) if cap else 0), z0=z0, verts=24)
    core.location.y = -d * 0.36
    setmat(core, mat_emit('core', rig.hexcolor(core_hex), 2.2))
    # うしろの濃い板（輪郭がくっきり見える）
    back = rounded_prism('back', w, d * 0.2, H - (lp(2) if cap else 0), w * 0.1, z0=z0)
    back.location.y = d * 0.45
    setmat(back, rig.material('back', rig.hexcolor(rim_hex), 0.5, metal=0.3))
    # 金属の輪（論理 48px ごと。くり返しの周期と合わせる）
    rm = rig.material('ring', rig.hexcolor('#B8C2D0'), 0.22, metal=1.0)
    step = lp(48)
    k0 = math.floor(z0 / step)
    zt = top - (lp(22) if cap else 0)
    k = k0
    while k * step + step * 0.5 < zt:
        zz = k * step + step * 0.5
        if zz > z0:
            r = rounded_prism('ring', w * 1.0, d * 1.04, lp(2.2), w * 0.31, segs=10, z0=zz)
            add_bevel(r, lp(0.8), 2)
            setmat(r, rm)
        k += 1
    if cap:
        # 端の金属の口金と、光る輪
        ring = rounded_prism('bezel', w, d * 1.08, lp(5), w * 0.22, z0=top - lp(14))
        add_bevel(ring, lp(1.2), 3)
        setmat(ring, rig.material('bezel', rig.hexcolor('#C9D3E0'), 0.18, metal=1.0))
        glow = rounded_prism('glowring', w * 0.96, d * 1.02, lp(1.6), w * 0.2, z0=top - lp(8))
        setmat(glow, mat_emit('glowring', rig.hexcolor(core_hex), 4.0))
    return top


def render_candles():
    for kind, (w_lp, *_rest) in CANDLE_KINDS.items():
        W = w_lp * 2
        # 胴（縦にくり返す）：論理 96px ぶん＋重ね 16px
        tile, ov = 192, 32
        rig.reset(samples=48)
        samples(48)
        build_candle_scene(kind, 400)
        cam_exact(0, 0, W, tile + ov)
        p = render_to(f'candle-{kind}-body', W, tile + ov)
        seamless_v(p, tile, ov)
        # 端（すき間を向く側。上が端）：論理 28px
        rig.reset(samples=48)
        samples(48)
        top = build_candle_scene(kind, 200, cap=True)
        ch = 56
        cam_exact(0, top - (ch / 2 - 4) * PX, W, ch)
        p = render_to(f'candle-{kind}-cap', W, ch)
        fade_bottom(p, 10)
        if kind == 'vol':
            continue
        # 下向きの端（上から下がる柱）：見る方向の軸で 180° 回す（光は同じ向きのまま）
        piv = link(bpy.data.objects.new('pivot', None))
        for o in list(bpy.context.scene.objects):
            if o.type == 'MESH':
                o.parent = piv
        piv.rotation_euler = (0, math.radians(180), 0)
        bpy.context.view_layer.update()
        cam_exact(0, -(top - (ch / 2 - 4) * PX), W, ch)
        p = render_to(f'candle-{kind}-capdown', W, ch)
        a = load_px(p)
        h = a.shape[0]
        a[:10, :, 3] *= np.linspace(0, 1, 10, dtype=np.float32)[:, None]
        save_px(p, a)
    # ヒゲ（細いネオン管）：幅 論理8px
    for kind in ('bull', 'bear'):
        _, glass_hex, core_hex, rim_hex = CANDLE_KINDS[kind]
        rig.reset(samples=32)
        samples(32)
        H = lp(200)
        tube = cylinder('tube', lp(3.2), H, z0=-H / 2, verts=32)
        setmat(tube, mat_glass('tglass', rig.hexcolor(glass_hex), 0.05))
        core = cylinder('tcore', lp(1.3), H, z0=-H / 2, verts=16)
        setmat(core, mat_emit('tcore', rig.hexcolor(core_hex), 8.0))
        tile, ov = 64, 16
        cam_exact(0, 0, 16, tile + ov)
        p = render_to(f'wick-{kind}', 16, tile + ov)
        seamless_v(p, tile, ov)
        # ヒゲの先の光る玉
        rig.reset(samples=32)
        samples(32)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=lp(4.2), segments=32, ring_count=16)
        s = bpy.context.active_object
        bpy.ops.object.shade_smooth()
        setmat(s, rig.material('tip', rig.hexcolor(core_hex), 0.2, emission=rig.hexcolor(core_hex), strength=1.0))
        cam_exact(0, 0, 20, 20)
        render_to(f'wick-{kind}-tip', 20, 20)


# ---------------------------------------------------------------- 実行

if __name__ == '__main__':
    if 'candles' in PARTS:
        render_candles()
    for extra in ('coin', 'fx', 'city', 'ground', 'sky', 'moon'):
        if extra in PARTS:
            mod = __import__('build_' + extra)
            mod.run(sys.modules[__name__])
    print('[zappy-art] done ->', OUT)
