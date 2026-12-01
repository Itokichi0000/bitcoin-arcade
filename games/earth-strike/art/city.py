"""夕暮れ〜夜の街：大通り（約 210m）→ 円形の広場 → 北の空が開けた母船の場所。壊れるビルつき。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/city.py -- [--preview <dir>]

出力: src/assets/city.glb（全部 city マテリアル 1 つ：ベースカラー＋エミッシブ（窓・街灯・ネオン）＋ORM）
  ノード:
  - city_static …… 道・歩道・壊れないビル・街灯・車の残骸・遠景（1 メッシュ）
  - bldg_00 … bldg_NN …… 壊れるビル（Empty）。子:
      bldg_NN_intact …… 無事な姿（最初は表示）
      bldg_NN_broken …… 壊れた後の姿（最初は非表示にする＝本体側で visible=false）
      bldg_NN_chunk_0..k …… 崩れ落ちる上の部分のかけら（最初は非表示。壊れた瞬間に表示して落とす。
                              各かけらの原点はかけらの中心なので、そのまま回転・落下させてよい）
  - 座標は manifest.ts の CITY（レール・止まる場所・街灯の位置など）を見る。進む方向は -Z、地面 y=0。
"""
import json
import math
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import common as C  # noqa: E402
from common import fbm, mix, rig, smooth, srgb  # noqa: E402

random.seed(2026)
rng = np.random.default_rng(2026)
rig.reset(engine='CYCLES', samples=24)

# ================================================================ atlas（1024）
A = 1024
base = np.zeros((A, A, 3), np.float32)
emit = np.zeros((A, A, 3), np.float32)
orm = np.zeros((A, A, 3), np.float32)
orm[..., 0] = 1
orm[..., 1] = 0.85
TILES = {}   # name -> (u0, v0, uw, vh)


def put(name, x, y, w, h, b, e, r=0.85, m=0.0):
    base[y:y + h, x:x + w] = b
    emit[y:y + h, x:x + w] = e
    orm[y:y + h, x:x + w, 1] = r if np.ndim(r) == 0 else r
    orm[y:y + h, x:x + w, 2] = m
    # 端 2px を内側へ（にじみ防止のため UV は内側を使う）
    TILES[name] = ((x + 1.5) / A, 1 - (y + h - 1.5) / A, (w - 3) / A, (h - 3) / A)


LIT = [srgb('WINDOW_WARM'), srgb('SODIUM'), srgb('#C9773A'), srgb('#FFD9A0'), srgb('#E8E2D0')]


def window_glass(h, w, seed):
    yy = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    g = mix(srgb('#3A2A26'), srgb('#0D1416'), np.repeat(yy, w, 1))  # 上が空の照り返し
    return g * (0.85 + 0.3 * fbm(w, h, 2, 2, seed=seed, wrap=False))[..., None]


def lit_interior(h, w, col, seed):
    r = np.random.default_rng(seed)
    c = np.tile(col, (h, w, 1)).astype(np.float32)
    yy = np.linspace(0, 1, h)[:, None]
    c *= (0.7 + 0.3 * yy)[..., None]  # 天井が明るい
    if r.random() < 0.4:  # ブラインド
        stripes = (np.arange(h) % 4 < 2)[:, None]
        c *= np.where(stripes, 1.0, 0.65)[..., None]
    c[int(h * 0.72):] *= 0.62  # 机・窓台の影
    if r.random() < 0.45:  # 左右のカーテン
        cw = max(2, int(w * r.uniform(0.12, 0.3)))
        c[:, :cw] *= 0.45
        if r.random() < 0.5:
            c[:, w - cw:] *= 0.45
    return c


def facade(style, seed):
    """256×256 = 横 4 窓（12m）× 縦 4 階（14m）"""
    r = np.random.default_rng(seed)
    S = 256
    n = fbm(S, S, 6, 5, seed=seed)
    streak = fbm(S, S, (16, 2), 4, seed=seed + 1)
    b = np.zeros((S, S, 3), np.float32)
    e = np.zeros((S, S, 3), np.float32)
    rough = np.full((S, S), 0.85, np.float32)
    if style == 'office':
        wall = mix(srgb('CONCRETE'), srgb('#6A5E56'), n * 0.8)
        b[:] = wall
        for fl in range(4):
            for col in range(4):
                y0, x0 = fl * 64 + 12, col * 64 + 7
                hh, ww = 40, 50
                if r.random() < (0.38 if seed % 2 else 0.55):
                    lc = LIT[r.integers(0, len(LIT))] * r.uniform(0.6, 1.0)
                    li = lit_interior(hh, ww, lc, seed * 31 + fl * 4 + col)
                    e[y0:y0 + hh, x0:x0 + ww] = li
                    b[y0:y0 + hh, x0:x0 + ww] = li * 0.5
                else:
                    b[y0:y0 + hh, x0:x0 + ww] = window_glass(hh, ww, seed + fl * 7 + col)
                rough[y0:y0 + hh, x0:x0 + ww] = 0.15
                b[y0 + hh:y0 + hh + 3, x0 - 2:x0 + ww + 2] = srgb('#8A7A6C')  # 窓台
    elif style == 'glass':
        b[:] = mix(srgb('#1A2224'), srgb('#2E2622'), n)
        for fl in range(4):
            y0 = fl * 64
            band = window_glass(48, S, seed + fl)
            b[y0 + 2:y0 + 50] = band
            rough[y0 + 2:y0 + 50] = 0.08
            b[y0 + 50:y0 + 64] = mix(srgb('#121516'), srgb('#2A2826'), n[y0 + 50:y0 + 64])  # スパンドレル
            if r.random() < (0.3 if seed % 2 else 0.5):
                x0 = r.integers(0, 128)
                x1 = min(S, x0 + r.integers(48, 200))
                lc = LIT[r.integers(0, 4)] * r.uniform(0.55, 0.9)
                e[y0 + 4:y0 + 48, x0:x1] = lc
                b[y0 + 4:y0 + 48, x0:x1] = lc * 0.45
            for x in range(0, S, 32):
                b[y0:y0 + 50, x:x + 2] = srgb('#3A3A36')
                e[y0:y0 + 50, x:x + 2] = 0
    elif style == 'apart':
        wall = mix(srgb('#6A5A50'), srgb('CONCRETE_LIT'), n * 0.7)
        b[:] = wall * 0.85
        for fl in range(4):
            for col in range(4):
                y0, x0 = fl * 64 + 14, col * 64 + 14
                hh, ww = 30, 36
                if r.random() < 0.5:
                    lc = LIT[r.integers(0, 3)] * r.uniform(0.6, 1.0)
                    li = lit_interior(hh, ww, lc, seed * 17 + fl * 4 + col)
                    e[y0:y0 + hh, x0:x0 + ww] = li
                    b[y0:y0 + hh, x0:x0 + ww] = li * 0.5
                else:
                    b[y0:y0 + hh, x0:x0 + ww] = window_glass(hh, ww, seed + 3 * fl + col)
                # ベランダの手すり
                b[y0 + hh + 6:y0 + hh + 16, col * 64 + 2:col * 64 + 62] = srgb('#2A2624')
                b[y0 + hh + 6:y0 + hh + 8, col * 64 + 2:col * 64 + 62] = srgb('#9A8A7A')
                if r.random() < 0.4:  # 室外機
                    b[y0 + hh + 4:y0 + hh + 14, col * 64 + 48:col * 64 + 60] = srgb('#B8B0A0')
    else:  # brick
        bx = (np.arange(S)[None, :] + (np.arange(S)[:, None] // 6 % 2) * 6) % 12
        mortar = (np.arange(S)[:, None] % 6 == 0) | (bx == 0)
        brick = mix(srgb('#5A3426'), srgb('#7A4A34'), fbm(S, S, 32, 2, seed=seed + 5))
        b[:] = np.where(mortar[..., None], srgb('#3A302A'), brick)
        for fl in range(4):
            for col in range(4):
                y0, x0 = fl * 64 + 10, col * 64 + 16
                hh, ww = 42, 32
                b[y0 - 5:y0, x0 - 4:x0 + ww + 4] = srgb('#8A7A68')  # まぐさ
                if r.random() < 0.32:
                    lc = LIT[r.integers(0, 3)] * r.uniform(0.6, 1.0)
                    li = lit_interior(hh, ww, lc, seed * 13 + fl * 4 + col)
                    e[y0:y0 + hh, x0:x0 + ww] = li
                    b[y0:y0 + hh, x0:x0 + ww] = li * 0.5
                else:
                    b[y0:y0 + hh, x0:x0 + ww] = window_glass(hh, ww, seed + fl + col * 5)
    # 汚れ：縦の雨だれ＋すす（侵略で焼けた跡）
    b *= (0.82 + 0.18 * streak)[..., None]
    soot = smooth(0.62, 0.8, fbm(S, S, 3, 4, seed=seed + 9))
    b = mix(b, srgb('#120E0C'), soot * 0.75)
    e *= (1 - soot * 0.9)[..., None]
    return b, e, rough


def storefront(seed):
    r = np.random.default_rng(seed)
    W, H = 256, 128
    b = np.zeros((H, W, 3), np.float32)
    e = np.zeros((H, W, 3), np.float32)
    n = fbm(W, H, 8, 3, seed=seed, wrap=False)
    b[:] = mix(srgb('#2A2624'), srgb('#4A4038'), n)
    for k in range(2):
        x0 = k * 128 + 6
        # 看板の帯
        sc = [srgb('NEON_RED'), srgb('NEON_YELLOW'), srgb('BTC'), srgb('WINDOW_WARM')][r.integers(0, 4)]
        b[8:30, x0:x0 + 116] = srgb('#151312')
        if r.random() < 0.75:
            # 文字の代わりの光るブロック列（読めない架空の看板）
            for j in range(r.integers(3, 6)):
                bx = x0 + 10 + j * 20
                e[13:25, bx:bx + 14] = sc * r.uniform(0.7, 1.0)
                b[13:25, bx:bx + 14] = sc * 0.6
        if r.random() < 0.5:
            # 明るい店（ガラス）
            li = lit_interior(80, 116, LIT[r.integers(0, 4)] * 0.5, seed + k)
            e[38:118, x0:x0 + 116] = li
            b[38:118, x0:x0 + 116] = li * 0.5
            b[38:118, x0 + 56:x0 + 60] = srgb('#1A1816')
            e[38:118, x0 + 56:x0 + 60] = 0
        else:
            # シャッター（へこんだもの・破れたもの）
            sh = np.where((np.arange(80) % 6 < 3)[:, None], 0.55, 0.42)
            b[38:118, x0:x0 + 116] = srgb('#5E5A52')[None, None, :] * sh[..., None] * (0.8 + 0.4 * n[38:118, x0:x0 + 116, None])
            if r.random() < 0.4:
                b[80:118, x0 + 30:x0 + 70] = srgb('#0A0808')
    return b, e


# 並べる
STYLES = ['office', 'glass', 'apart', 'brick']
for i, st in enumerate(STYLES):
    for v in range(2):
        b, e, ro = facade(st, i * 10 + v + 1)
        x = (i % 2) * 512 + v * 256
        y = (i // 2) * 256
        put(f'{st}{v}', x, y, 256, 256, b, e, ro)
for k in range(4):
    b, e = storefront(100 + k)
    put(f'store{k}', k * 256, 512, 256, 128, b, e, 0.6)

# 道（12m×12m：u=0 中央線 → u=1 縁石）
S = 256
n = fbm(S, S, 12, 5, seed=300)
road = mix(srgb('#1A1918'), srgb('#2E2B28'), n)
cr = 1 - smooth(0.0, 0.012, np.abs(fbm(S, S, 5, 4, seed=301) - 0.5))
road = mix(road, srgb('#0C0B0A'), cr * 0.8)
yy = np.arange(S)[:, None]
xx = np.arange(S)[None, :]
paint = np.zeros((S, S), np.float32)
paint += ((xx < 5) & (yy % 128 < 70)).astype(np.float32)           # 中央の破線
paint += ((np.abs(xx - 128) < 3) & (yy % 128 < 50)).astype(np.float32)  # 車線
paint += (np.abs(xx - 240) < 3).astype(np.float32)                   # 外側線
paint = np.clip(paint, 0, 1) * (0.55 + 0.45 * smooth(0.3, 0.6, fbm(S, S, 8, 3, seed=302)))
road = mix(road, srgb('#B8B0A0'), paint)
put('road', 0, 640, 256, 256, road, np.zeros_like(road), 0.7 - 0.3 * paint)
# 歩道（平板＋黄色い点字ブロック）
sw = mix(srgb('#5A524C'), srgb('#7A7068'), fbm(S, S, 16, 3, seed=310))
grid = (xx % 32 < 2) | (yy % 32 < 2)
sw = np.where(grid[..., None], srgb('#3A3430'), sw)
tact = (np.abs(xx - 200) < 14)
sw = np.where(tact[..., None], srgb('#B8902A') * (0.8 + 0.2 * ((xx % 6 < 3) & (yy % 6 < 3)))[..., None], sw)
put('sidewalk', 256, 640, 256, 256, sw, np.zeros_like(sw), 0.8)
# 屋上
rf = mix(srgb('#3A3632'), srgb('#5A544E'), fbm(S, S, 6, 5, seed=320))
rf *= (0.8 + 0.2 * smooth(0.3, 0.7, fbm(S, S, 3, 3, seed=321)))[..., None]
put('roof', 512, 640, 256, 256, rf, np.zeros_like(rf), 0.9)
# がれき・断面（壊れた所）
d1, d2, _ = C.voronoi(S, S, 60, seed=330)
rub = mix(srgb('#3A3430'), srgb('#8A7E72'), smooth(0.0, 0.08, d2 - d1) * (0.6 + 0.4 * fbm(S, S, 8, 3, seed=331)))
burn = smooth(0.5, 0.75, fbm(S, S, 3, 3, seed=332))
rub = mix(rub, srgb('#100C0A'), burn * 0.8)
ember = smooth(0.78, 0.86, fbm(S, S, 6, 3, seed=333)) * burn
put('rubble', 768, 640, 256, 256, rub, srgb('#FF6A1A') * ember[..., None] * 0.9, 0.95)

# パレットのセル（64×128 が 16 個）
CELLS = [
    ('metal_dark', '#1E1C1A', '#2E2C2A', None, 0.45, 0.8), ('metal', '#6A6660', '#8A8680', None, 0.4, 0.8),
    ('car_red', '#5A1E16', '#8A2E22', None, 0.35, 0.3), ('car_cream', '#9A9078', '#CFC2A0', None, 0.35, 0.3),
    ('car_teal', '#24363A', '#3E5A58', None, 0.35, 0.3), ('car_black', '#0E0E0E', '#2A2A2A', None, 0.3, 0.3),
    ('tire', '#0E0E0E', '#1A1A1A', None, 0.9, 0.0), ('glass', '#0A0E10', '#2A2420', None, 0.1, 0.0),
    ('sodium', '#FFA040', '#FFE2B0', 'SODIUM', 0.4, 0.0), ('neon_red', '#FF4A1F', '#FF7A50', 'NEON_RED', 0.4, 0.0),
    ('neon_yellow', '#FFD23F', '#FFE88A', 'NEON_YELLOW', 0.4, 0.0), ('btc', '#F7931A', '#FFB050', 'BTC', 0.4, 0.0),
    ('white_glow', '#F4EFE6', '#FFFFFF', 'HUD_WHITE', 0.4, 0.0), ('concrete', '#4E4642', '#6A605A', None, 0.85, 0.0),
    ('hazard', None, None, None, 0.6, 0.0), ('leaf', '#1C2014', '#3E3A22', None, 0.9, 0.0),
]
CELL = {}
for i, (nm, c0, c1, ec, ro, me) in enumerate(CELLS):
    x, y, w, h = i * 64, 896, 64, 128
    if nm == 'hazard':
        st = (((np.arange(h)[:, None] + np.arange(w)[None, :]) // 16) % 2).astype(np.float32)
        b = mix(srgb('#151312'), srgb('#D8A020'), st)
    else:
        g = np.linspace(1, 0, h, dtype=np.float32)[:, None].repeat(w, 1)
        b = mix(srgb(c0), srgb(c1), g)
    e = np.tile(srgb(ec), (h, w, 1)) if ec else np.zeros((h, w, 3), np.float32)
    put(nm, x, y, w, h, b, e, ro, me)
    CELL[nm] = TILES[nm]

base_img = C.to_image('city_base', base)
emit_img = C.to_image('city_emit', emit)
orm_img = C.to_image('city_orm', orm, colorspace='Non-Color')
MAT = C.atlas_material('city', (base_img, emit_img, orm_img))


def tuv(name, u, v):
    u0, v0, uw, vh = TILES[name]
    return (u0 + min(max(u, 0), 1) * uw, v0 + min(max(v, 0), 1) * vh)


def cuv(name, t=0.5):
    return tuv(name, 0.5, t)


# ================================================================ geometry helpers
def quad(part, p0, p1, p2, p3, uvs, smooth_=False):
    part.add([p0, p1, p2, p3], [[0, 1, 2, 3]], [uvs], smooth=smooth_)


def wall(part, a, b, z0, z1, style, var=None, tw=12.0, th=14.0, store=False):
    """a→b（外から見て左→右）の壁面を、タイル境界で分割して貼る"""
    a, b = Vector(a), Vector(b)
    L = (b - a).length
    dirv = (b - a).normalized()
    zs = z0
    if store and z1 - z0 > 6:
        # 1 階：店の帯（4.5m）
        x = 0.0
        while x < L - 1e-3:
            x1 = min(L, x + 12.0)
            k = random.randint(0, 3)
            u1 = (x1 - x) / 12.0
            quad(part, a + dirv * x + Vector((0, 0, z0)), a + dirv * x1 + Vector((0, 0, z0)), a + dirv * x1 + Vector((0, 0, z0 + 4.5)), a + dirv * x + Vector((0, 0, z0 + 4.5)),
                 [tuv(f'store{k}', 0, 0), tuv(f'store{k}', u1, 0), tuv(f'store{k}', u1, 1), tuv(f'store{k}', 0, 1)])
            x = x1
        zs = z0 + 4.5
    z = zs
    while z < z1 - 1e-3:
        z2 = min(z1, z + th)
        v1 = (z2 - z) / th
        x = 0.0
        while x < L - 1e-3:
            x1 = min(L, x + tw)
            u1 = (x1 - x) / tw
            nm = f'{style}{var if var is not None else random.randint(0, 1)}'
            quad(part, a + dirv * x + Vector((0, 0, z)), a + dirv * x1 + Vector((0, 0, z)), a + dirv * x1 + Vector((0, 0, z2)), a + dirv * x + Vector((0, 0, z2)),
                 [tuv(nm, 0, 0), tuv(nm, u1, 0), tuv(nm, u1, v1), tuv(nm, 0, v1)])
            x = x1
        z = z2


def cboxuv(part, center, size, cell, rot_z=0.0, rot=None):
    """セル 1 色の箱（小物用）"""
    M = rot.to_matrix() if rot is not None else Matrix.Rotation(rot_z, 3, 'Z')

    def uvf(fi, k):
        return cuv(cell, [0.1, 0.1, 0.9, 0.9][k])
    C.box(part, center, size, uv=uvf, rot=M.to_quaternion())


def building(part, x0, y0, w, d, h, style, store=True, roof_props=True, z0=0.0):
    """x0,y0＝南西の角。4 面＋屋上。外向きの面の順番に注意（反時計回り）"""
    p = [Vector((x0, y0, 0)), Vector((x0 + w, y0, 0)), Vector((x0 + w, y0 + d, 0)), Vector((x0, y0 + d, 0))]
    var = random.randint(0, 1)
    for i in range(4):
        wall(part, p[i], p[(i + 1) % 4], z0, h, style, var if random.random() < 0.5 else None, store=store and z0 == 0)
    # パラペット＋屋上
    rz = h
    quad(part, p[0] + Vector((0, 0, rz)), p[1] + Vector((0, 0, rz)), p[2] + Vector((0, 0, rz)), p[3] + Vector((0, 0, rz)),
         [tuv('roof', 0, 0), tuv('roof', min(1, w / 16), 0), tuv('roof', min(1, w / 16), min(1, d / 16)), tuv('roof', 0, min(1, d / 16))])
    for i in range(4):
        a, b = p[i], p[(i + 1) % 4]
        dv = (b - a).normalized()
        nrm = Vector((dv.y, -dv.x, 0))
        cboxuv(part, ((a + b) / 2) + Vector((0, 0, h + 0.5)) - nrm * 0.2, ((b - a).length + 0.4, 0.4, 1.0), 'concrete', rot_z=math.atan2(dv.y, dv.x))
    if roof_props:
        for _ in range(random.randint(1, 4)):
            px = x0 + random.uniform(2, max(2.1, w - 2))
            py = y0 + random.uniform(2, max(2.1, d - 2))
            kind = random.random()
            if kind < 0.4:
                cboxuv(part, (px, py, h + 0.8), (random.uniform(1.5, 3), random.uniform(1.5, 3), 1.6), 'metal')
            elif kind < 0.7:
                C.lathe(part, [(1.4, 0), (1.4, 2.6), (0.0, 3.0)], sides=8, center=Vector((px, py, h + 1.2)), uv=lambda t, s: cuv('metal', t))
                for lx, ly in ((0.9, 0.9), (-0.9, 0.9), (0.9, -0.9), (-0.9, -0.9)):
                    cboxuv(part, (px + lx, py + ly, h + 0.6), (0.15, 0.15, 1.2), 'metal_dark')
            else:
                C.tube(part, [(px, py, h), (px, py, h + random.uniform(5, 12))], [0.12, 0.05], sides=4, uv=lambda t, s: cuv('metal_dark', t))
                cboxuv(part, (px, py, h + 0.3), (0.6, 0.6, 0.6), 'metal_dark')


def streetlight(part, x, y, side):
    C.tube(part, [(x, y, 0), (x, y, 7.6), (x - side * 0.6, y, 8.4), (x - side * 2.6, y, 8.5)], [0.16, 0.12, 0.1, 0.09], sides=6, uv=lambda t, s: cuv('metal_dark', t))
    cboxuv(part, (x - side * 2.9, y, 8.4), (1.3, 0.45, 0.22), 'metal_dark')
    cboxuv(part, (x - side * 2.9, y, 8.27), (1.05, 0.32, 0.06), 'sodium')


def car(part, x, y, rotz, cell, flip=False, crushed=0.0):
    R3 = Matrix.Rotation(rotz, 4, 'Z') @ (Matrix.Rotation(math.pi, 4, 'Y') if flip else Matrix.Identity(4))
    T = Matrix.Translation((x, y, 1.45 if flip else 0.0))

    def P(v):
        return (T @ R3 @ Vector(v).to_4d()).to_3d()
    # 車体（下）とキャビン（上）
    loc = P((0, 0, 0.75))
    q = (T @ R3).to_quaternion()
    C.box(part, loc, (1.8, 4.3, 0.8), uv=lambda fi, k: cuv(cell, [0.1, 0.1, 0.9, 0.9][k]), rot=q)
    C.box(part, P((0, 0.2, 1.4 - crushed * 0.4)), (1.6, 2.2, 0.6 - crushed * 0.3), uv=lambda fi, k: cuv('glass', [0.2, 0.2, 0.8, 0.8][k]), rot=q, taper=0.85)
    for wx, wy in ((0.85, 1.35), (-0.85, 1.35), (0.85, -1.35), (-0.85, -1.35)):
        c = P((wx, wy, 0.38))
        ax = (T @ R3).to_3x3() @ Vector((1, 0, 0))
        C.lathe(part, [(0.38, -0.12), (0.38, 0.12)], sides=8, center=c, rot=Vector((0, 0, 1)).rotation_difference(ax), uv=lambda t, s: cuv('tire', t))
    # 光るテールランプ（赤）
    C.box(part, P((0, -2.16, 0.95)), (1.4, 0.05, 0.12), uv=lambda fi, k: cuv('neon_red', 0.5), rot=q)


def rubble_pile(part, x, y, r, n=6):
    """コンクリートの板・かたまりが積み重なった山（低い盛り土＋傾いた箱＋鉄筋）"""
    # 低い盛り土（平たい六角すい）
    C.lathe(part, [(r * 1.1, 0.0), (r * 0.6, r * 0.22), (0.0, r * 0.3)], sides=7, center=Vector((x, y, 0)),
            uv=lambda t, s_: tuv('rubble', s_, t), close_bottom=False,
            deform=lambda v: Vector((v.x + random.uniform(-0.2, 0.2) * r, v.y + random.uniform(-0.2, 0.2) * r, v.z)))
    for _ in range(n + 2):
        cx, cy = x + random.uniform(-r, r) * 0.8, y + random.uniform(-r, r) * 0.8
        sx = random.uniform(0.5, 1.6) * r * 0.55
        sy = random.uniform(0.3, 1.0) * r * 0.55
        sz = random.uniform(0.12, 0.45) * r * 0.55
        q = C.mat_r(x=random.uniform(-35, 35), y=random.uniform(-35, 35), z=random.uniform(0, 180)).to_quaternion()
        cell = random.choice(['concrete', 'concrete', 'rubble'])
        if cell == 'rubble':
            uvf = lambda fi, k: tuv('rubble', [0.1, 0.9, 0.9, 0.1][k], [0.1, 0.1, 0.9, 0.9][k])
        else:
            uvf = lambda fi, k: cuv('concrete', [0.2, 0.2, 0.8, 0.8][k])
        C.box(part, (cx, cy, sz * 0.3 + random.uniform(0, 0.25) * r * 0.3), (sx, sy, sz), uv=uvf, rot=q)
    for _ in range(2):
        p0 = Vector((x + random.uniform(-r, r) * 0.5, y + random.uniform(-r, r) * 0.5, 0.1))
        C.tube(part, [p0, p0 + Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(0.8, 1.6))) * r * 0.5], [0.04, 0.02], sides=3, uv=lambda t, s_: cuv('metal_dark', t))


def text_mesh(part, text, loc, size, rotz, cell, extrude=0.08):
    cu = bpy.data.curves.new('t', 'FONT')
    cu.body = text
    cu.size = size
    cu.extrude = extrude
    cu.align_x = 'CENTER'
    ob = bpy.data.objects.new('t', cu)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (math.pi / 2, 0, rotz)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = ob.evaluated_get(dg).to_mesh()
    M = ob.matrix_world
    verts = [M @ v.co for v in me.vertices]
    faces = [list(p.vertices) for p in me.polygons]
    part.add(verts, faces, [[cuv(cell)] * len(f) for f in faces], smooth=False)
    ob.evaluated_get(dg).to_mesh_clear()
    bpy.data.objects.remove(ob)


# ================================================================ layout（Blender：+Y が奥、x=0 が道の中心）
ROAD_HALF = 12.0
WALK = 6.0
AVE_END = 212.0
PLAZA_C = Vector((0, 262, 0))
PLAZA_R = 46.0

static = C.Part('city_static')

# 道（南 -40 から広場の手前まで）
y = -40.0
while y < AVE_END:
    y1 = min(AVE_END, y + 12)
    v1 = (y1 - y) / 12
    for side in (1, -1):
        a, b = (0, ROAD_HALF * side)
        if side > 0:
            quad(static, Vector((0, y, 0)), Vector((ROAD_HALF, y, 0)), Vector((ROAD_HALF, y1, 0)), Vector((0, y1, 0)),
                 [tuv('road', 0, 0), tuv('road', 1, 0), tuv('road', 1, v1), tuv('road', 0, v1)])
        else:
            quad(static, Vector((-ROAD_HALF, y, 0)), Vector((0, y, 0)), Vector((0, y1, 0)), Vector((-ROAD_HALF, y1, 0)),
                 [tuv('road', 1, 0), tuv('road', 0, 0), tuv('road', 0, v1), tuv('road', 1, v1)])
        # 歩道（15cm 高い）＋縁石
        x0, x1 = (ROAD_HALF, ROAD_HALF + WALK) if side > 0 else (-ROAD_HALF - WALK, -ROAD_HALF)
        quad(static, Vector((x0, y, 0.15)), Vector((x1, y, 0.15)), Vector((x1, y1, 0.15)), Vector((x0, y1, 0.15)),
             [tuv('sidewalk', 0, 0), tuv('sidewalk', 1, 0), tuv('sidewalk', 1, v1), tuv('sidewalk', 0, v1)] if side > 0 else
             [tuv('sidewalk', 1, 0), tuv('sidewalk', 0, 0), tuv('sidewalk', 0, v1), tuv('sidewalk', 1, v1)])
        xc = ROAD_HALF * side
        if side > 0:
            quad(static, Vector((xc, y1, 0)), Vector((xc, y, 0)), Vector((xc, y, 0.15)), Vector((xc, y1, 0.15)), [cuv('concrete', 0.2), cuv('concrete', 0.2), cuv('concrete', 0.8), cuv('concrete', 0.8)])
        else:
            quad(static, Vector((xc, y, 0)), Vector((xc, y1, 0)), Vector((xc, y1, 0.15)), Vector((xc, y, 0.15)), [cuv('concrete', 0.2), cuv('concrete', 0.2), cuv('concrete', 0.8), cuv('concrete', 0.8)])
    y = y1

# 広場の床（円盤：歩道タイル）
segs = 40
cverts = [PLAZA_C + Vector((0, 0, 0.02))]
cuvs = []
for k in range(segs):
    a = 2 * math.pi * k / segs
    cverts.append(PLAZA_C + Vector((math.cos(a) * (PLAZA_R + 20), math.sin(a) * (PLAZA_R + 20), 0.02)))
faces, fuvs = [], []
for k in range(segs):
    faces.append([0, 1 + k, 1 + (k + 1) % segs])
    a0, a1 = 2 * math.pi * k / segs, 2 * math.pi * (k + 1) / segs
    fuvs.append([tuv('sidewalk', 0.5, 0.5), tuv('sidewalk', 0.5 + 0.5 * math.cos(a0), 0.5 + 0.5 * math.sin(a0)), tuv('sidewalk', 0.5 + 0.5 * math.cos(a1), 0.5 + 0.5 * math.sin(a1))])
static.add(cverts, faces, fuvs, smooth=False)
# 広場の外の地面（大きい暗い面：遠くまで）
quad(static, Vector((-900, -300, -0.05)), Vector((900, -300, -0.05)), Vector((900, 900, -0.05)), Vector((-900, 900, -0.05)), [cuv('concrete', 0.1)] * 4)

# 広場の中心：折れた記念塔（ビルの柱）＋ 街の大看板
C.lathe(static, [(6, 0), (6, 1.2), (4.5, 1.2), (4.5, 2.0)], sides=12, center=PLAZA_C, uv=lambda t, s: cuv('concrete', t))
C.tube(static, [PLAZA_C + Vector((0, 0, 2)), PLAZA_C + Vector((0, 0, 9)), PLAZA_C + Vector((0.6, 0.3, 13.5))], [(1.8, 1.8), (1.5, 1.5), (1.1, 1.3)], sides=6, uv=lambda t, s: tuv('rubble', s, t))
rubble_pile(static, PLAZA_C.x + 4, PLAZA_C.y - 3, 3.5, 7)

random.seed(101)  # 区画ごとに乱数を固定（前の区画を直しても配置が変わらない）
# ビル群（大通りの両側）
DESTRUCT = []  # (x0, y0, w, d, h, style, side)
y = -36.0
idx = 0
while y < AVE_END - 8:
    for side in (1, -1):
        w = random.uniform(11, 20)  # 通りに沿った長さ（y）
        d = random.uniform(12, 18)
        h = random.choice([random.uniform(14, 26), random.uniform(24, 46), random.uniform(40, 72)])
        st = random.choice(STYLES)
        xin = ROAD_HALF + WALK + random.uniform(0.0, 1.5)
        x0 = xin if side > 0 else -xin - d
        # ギャップ（路地）
        if random.random() < 0.12:
            continue
        if 10 < y < AVE_END - 20 and random.random() < 0.38 and len(DESTRUCT) < 12:
            DESTRUCT.append((x0, y, d, w, max(h, 22), st, side))
        else:
            building(static, x0, y, d, w, h, st)
    y += random.uniform(13, 21)

random.seed(202)  # 区画ごとに乱数を固定（前の区画を直しても配置が変わらない）
# 広場を囲むビル（南の入口と北は低く空ける）
for k in range(16):
    a = math.radians(-70 + k * (320 / 15))
    a_deg = math.degrees(a) % 360
    if 245 < a_deg < 295:   # 南：大通りの入口
        continue
    nb = 60 < a_deg < 120     # 北：母船が見えるように低い
    r = PLAZA_R + 15 + random.uniform(0, 5)
    cx, cy = PLAZA_C.x + math.cos(a) * r, PLAZA_C.y + math.sin(a) * r
    w = random.uniform(14, 20)
    h = random.uniform(10, 18) if nb else random.uniform(36, 80)
    st = random.choice(STYLES)
    if not nb and len(DESTRUCT) < 16 and k % 3 == 0:
        DESTRUCT.append((cx - w / 2, cy - w / 2, w, w, h, st, 0))
    else:
        building(static, cx - w / 2, cy - w / 2, w, w, h, st)

random.seed(303)  # 区画ごとに乱数を固定（前の区画を直しても配置が変わらない）
# 遠景（地平線に並ぶ高いビルの影：北は低く・まばらに）
for k in range(70):
    a = random.uniform(0, 2 * math.pi)
    r = random.uniform(380, 650)
    cx, cy = math.cos(a) * r, 120 + math.sin(a) * r
    north = math.sin(a) > 0.6
    h = random.uniform(30, 90) if north else random.uniform(60, 220)
    w = random.uniform(25, 60)
    p0 = Vector((cx - w / 2, cy - w / 2, 0))
    st = random.choice(['glass', 'office'])
    # 遠景はタイルを大きく（24m×28m）して三角形を節約
    pts = [p0, p0 + Vector((w, 0, 0)), p0 + Vector((w, w, 0)), p0 + Vector((0, w, 0))]
    for i in range(4):
        wall(static, pts[i], pts[(i + 1) % 4], 0, h, st, tw=48, th=56)

# 街路樹（歩道に、街灯のあいだ）と広場の飾り
random.seed(707)


def tree(part, x, y, h):
    C.tube(part, [(x, y, 0.1), (x + random.uniform(-0.2, 0.2), y, h * 0.55), (x + random.uniform(-0.4, 0.4), y + random.uniform(-0.3, 0.3), h * 0.8)],
           [0.18, 0.13, 0.08], sides=5, uv=lambda t, s_: cuv('metal_dark', t))
    for k in range(3):
        c = Vector((x + random.uniform(-0.9, 0.9), y + random.uniform(-0.9, 0.9), h * random.uniform(0.62, 0.9)))
        r = h * random.uniform(0.18, 0.26)
        C.lathe(part, [(0.0, -r * 0.7), (r, -r * 0.2), (r * 0.85, r * 0.4), (0.0, r * 0.75)], sides=6, center=c,
                uv=lambda t, s_: cuv('leaf', t), deform=lambda v, c=c, r=r: c + (v - c) * random.uniform(0.85, 1.15))


for yy in range(-7, int(AVE_END) - 10, 26):
    for side in (1, -1):
        if random.random() < 0.8:
            tree(static, side * (ROAD_HALF + 2.2), yy + (13 if side > 0 else 0) + random.uniform(-2, 2), random.uniform(5.5, 7.5))
# 広場：同心円の石の帯・ベンチ・植え込み
for rr in (14, 27):
    segs = 36
    for k in range(segs):
        a0, a1 = 2 * math.pi * k / segs, 2 * math.pi * (k + 1) / segs
        p = [PLAZA_C + Vector((math.cos(a) * r_, math.sin(a) * r_, 0.04)) for a, r_ in ((a0, rr), (a1, rr), (a1, rr + 1.4), (a0, rr + 1.4))]
        quad(static, p[0], p[1], p[2], p[3], [cuv('concrete', 0.1), cuv('concrete', 0.1), cuv('concrete', 0.3), cuv('concrete', 0.3)])
for k in range(10):
    a = 2 * math.pi * k / 10 + 0.15
    c = PLAZA_C + Vector((math.cos(a) * 33, math.sin(a) * 33, 0))
    if math.sin(a) < -0.75:
        continue
    cboxuv(static, (c.x, c.y, 0.45), (4.0, 4.0, 0.9), 'concrete', rot_z=a)
    tree(static, c.x, c.y, random.uniform(6, 8.5))
    cb = PLAZA_C + Vector((math.cos(a + 0.16) * 31, math.sin(a + 0.16) * 31, 0))
    cboxuv(static, (cb.x, cb.y, 0.45), (2.2, 0.6, 0.12), 'metal', rot_z=a + math.pi / 2)

# 街灯
LIGHTS = []
for yy in range(-20, int(AVE_END), 26):
    for side in (1, -1):
        x = (ROAD_HALF + 0.8) * side
        streetlight(static, x, yy + (13 if side < 0 else 0), side)
        LIGHTS.append((x - side * 2.9, yy + (13 if side < 0 else 0), 8.2))
for k in range(8):
    a = 2 * math.pi * k / 8 + 0.2
    x, yy = PLAZA_C.x + math.cos(a) * (PLAZA_R - 6), PLAZA_C.y + math.sin(a) * (PLAZA_R - 6)
    streetlight(static, x, yy, 1 if math.cos(a) > 0 else -1)
    LIGHTS.append((x - (1 if math.cos(a) > 0 else -1) * 2.9, yy, 8.2))

random.seed(404)  # 区画ごとに乱数を固定（前の区画を直しても配置が変わらない）
# 車の残骸・バリケード・がれき
CAR_CELLS = ['car_red', 'car_cream', 'car_teal', 'car_black']
for k in range(16):
    yy = random.uniform(-10, AVE_END - 10)
    x = random.choice([-1, 1]) * random.uniform(4.8, 10.5)
    car(static, x, yy, random.uniform(-0.6, 0.6) + (math.pi if random.random() < 0.5 else 0), random.choice(CAR_CELLS), flip=random.random() < 0.25)
for k in range(5):
    a = random.uniform(-0.6, math.pi + 0.6)  # 南（カメラ側）には置かない
    rr = random.uniform(14, PLAZA_R - 8)
    car(static, PLAZA_C.x + math.cos(a) * rr, PLAZA_C.y + math.sin(a) * rr, random.uniform(0, 6.28), random.choice(CAR_CELLS), flip=random.random() < 0.3)
for yy in (70, 140, 205):
    for k in range(4):
        x = random.choice([-1, 1]) * random.uniform(4.5, 10.5)  # 中央（レール）はあける
        cboxuv(static, (x, yy + random.uniform(-2, 2), 0.55), (2.4, 0.5, 1.1), 'hazard', rot_z=random.uniform(-0.4, 0.4))
for k in range(14):
    rubble_pile(static, random.choice([-1, 1]) * random.uniform(5.5, 10.5), random.uniform(0, AVE_END), random.uniform(1.2, 2.4), random.randint(3, 6))
# クレーター（暗い円）
for k in range(8):
    cx, cy = random.uniform(-9, 9), random.uniform(15, AVE_END - 5)
    rr = random.uniform(2, 4)
    vs = [Vector((cx, cy, 0.03))] + [Vector((cx + math.cos(2 * math.pi * j / 10) * rr * random.uniform(0.8, 1.15), cy + math.sin(2 * math.pi * j / 10) * rr * random.uniform(0.8, 1.15), 0.03)) for j in range(10)]
    static.add(vs, [[0, 1 + j, 1 + (j + 1) % 10] for j in range(10)],
               [[tuv('rubble', 0.5, 0.5), tuv('rubble', 0.5 + 0.5 * math.cos(2 * math.pi * j / 10), 0.5 + 0.5 * math.sin(2 * math.pi * j / 10)), tuv('rubble', 0.5 + 0.5 * math.cos(2 * math.pi * (j + 1) / 10), 0.5 + 0.5 * math.sin(2 * math.pi * (j + 1) / 10))] for j in range(10)], smooth=False)

random.seed(505)  # 区画ごとに乱数を固定（前の区画を直しても配置が変わらない）
# ネオン看板（ビルの壁から張り出す縦長の看板）＋ 大看板
SIGNS = [('SATS', 'btc'), ('24H', 'neon_yellow'), ('RAMEN', 'neon_red'), ('HODL', 'btc'), ('KARAOKE', 'neon_yellow'), ('CAFE', 'neon_red')]
for k, (txt, cell) in enumerate(SIGNS):
    side = 1 if k % 2 == 0 else -1
    yy = 25 + k * 31
    x = (ROAD_HALF + WALK - 0.3) * side
    cboxuv(static, (x - side * 0.9, yy, 11), (1.6, 0.25, 7.5), 'metal_dark')
    for j, ch in enumerate(txt[:5]):
        text_mesh(static, ch, (x - side * 0.9, yy - 0.14, 13.4 - j * 1.4), 1.1, 0, cell, 0.06)

# 広場の大看板（北東のビルの上、通りから見える）
bb = PLAZA_C + Vector((-26, 44, 0))
C.tube(static, [bb + Vector((-6, 0, 0)), bb + Vector((-6, 0, 16))], [0.4, 0.4], sides=4, uv=lambda t, s: cuv('metal_dark', t))
C.tube(static, [bb + Vector((6, 0, 0)), bb + Vector((6, 0, 16))], [0.4, 0.4], sides=4, uv=lambda t, s: cuv('metal_dark', t))
cboxuv(static, bb + Vector((0, 0.3, 19)), (17, 0.5, 7), 'metal_dark')
text_mesh(static, 'EARTH', bb + Vector((0, -0.05, 19.6)), 2.2, 0, 'btc', 0.12)
text_mesh(static, 'STRIKE', bb + Vector((0, -0.05, 16.4)), 2.2, 0, 'white_glow', 0.12)

static_ob = static.to_object(MAT, sharp_angle=30)
print('[earth] tris static', static.tris())
objs = [static_ob]
total = static.tris()


random.seed(606)  # 区画ごとに乱数を固定（前の区画を直しても配置が変わらない）
# ================================================================ 壊れるビル
def make_obj(part, origin):
    ob = part.to_object(MAT, sharp_angle=30)
    ob.data.transform(Matrix.Translation(-Vector(origin)))
    ob.location = origin
    return ob


def parent_keep(ob, parent):
    mw = ob.matrix_world.copy()
    ob.parent = parent
    ob.matrix_parent_inverse = parent.matrix_world.inverted()
    ob.matrix_world = mw


DESTR_INFO = []
for i, (x0, y0, w, d, h, st, side) in enumerate(DESTRUCT):
    name = f'bldg_{i:02d}'
    c = Vector((x0 + w / 2, y0 + d / 2, 0))
    g = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(g)
    g.location = c
    objs.append(g)
    state = random.getstate()
    intact = C.Part(name + '_intact')
    building(intact, x0, y0, w, d, h, st)
    random.setstate(state)
    hb = h * random.uniform(0.38, 0.58)
    broken = C.Part(name + '_broken')
    random.setstate(state)
    building(broken, x0, y0, w, d, hb, st, roof_props=False)
    # ぎざぎざの断面：屋上を消して、がれきの面＋飛び出た床＋鉄筋
    broken.f = [f for f in broken.f]
    # 上にぎざぎざのふた
    per = []
    corners = [Vector((x0, y0)), Vector((x0 + w, y0)), Vector((x0 + w, y0 + d)), Vector((x0, y0 + d))]
    for k in range(4):
        a, b = corners[k], corners[(k + 1) % 4]
        for j in range(4):
            p = a.lerp(b, j / 4)
            per.append(Vector((p.x, p.y, hb + random.uniform(-2.5, 3.5))))
    ctr = Vector((x0 + w / 2, y0 + d / 2, hb - 3))
    vs = [ctr] + per
    fs = [[0, 1 + j, 1 + (j + 1) % len(per)] for j in range(len(per))]
    broken.add(vs, fs, [[tuv('rubble', 0.5, 0.5), tuv('rubble', (j % 4) / 4, 0), tuv('rubble', ((j + 1) % 4) / 4 + 0.25, 0)] for j in range(len(per))], smooth=False)
    # 壁のぎざぎざ（外側に、がれきの縁の三角）
    for j in range(len(per)):
        a, b = per[j], per[(j + 1) % len(per)]
        a0, b0 = Vector((a.x, a.y, hb - 0.01)), Vector((b.x, b.y, hb - 0.01))
        if a.z > hb or b.z > hb:
            broken.add([a0, b0, Vector((b.x, b.y, max(hb, b.z))), Vector((a.x, a.y, max(hb, a.z)))], [[0, 1, 2, 3]],
                       [[tuv(f'{st}0', 0.1, 0.5), tuv(f'{st}0', 0.4, 0.5), tuv(f'{st}0', 0.4, 0.7), tuv(f'{st}0', 0.1, 0.7)]], smooth=False)
    for k in range(3):
        zf = hb - 3.5 * (k + 1) + 1.5
        sx = random.uniform(-0.3, 0.3)
        cboxuv(broken, (ctr.x + sx * w, ctr.y, zf), (w * random.uniform(0.6, 1.05), d * random.uniform(0.5, 1.05), 0.35), 'concrete', rot=C.mat_r(x=random.uniform(-8, 8), y=random.uniform(-8, 8)).to_quaternion())
    for k in range(8):
        p = per[random.randint(0, len(per) - 1)]
        C.tube(broken, [p, p + Vector((random.uniform(-1, 1), random.uniform(-1, 1), random.uniform(1.5, 3.5)))], [0.06, 0.03], sides=3, uv=lambda t, s: cuv('metal_dark', t))
    # 下に崩れたがれきの山（ビルの前）
    random.seed(i * 99)
    rubble_pile(broken, ctr.x - side * (w / 2 + 2), ctr.y, 4.0, 8)
    io = make_obj(intact, c)
    bo = make_obj(broken, c)
    parent_keep(io, g)
    parent_keep(bo, g)
    bo['state'] = 'broken'
    io['state'] = 'intact'
    objs += [io, bo]
    total += intact.tris() + broken.tris()
    # かけら（上の部分を 2×2×n に割った箱。外側の面だけ窓のタイル）
    nz = max(1, int((h - hb) / 9))
    ci = 0
    for kz in range(nz):
        za, zb = hb + (h - hb) * kz / nz, hb + (h - hb) * (kz + 1) / nz
        for kx in range(2):
            for ky in range(2):
                ch = C.Part(f'{name}_chunk_{ci}')
                cx0, cx1 = x0 + w * kx / 2, x0 + w * (kx + 1) / 2
                cy0, cy1 = y0 + d * ky / 2, y0 + d * (ky + 1) / 2
                pts = [Vector((cx0, cy0, 0)), Vector((cx1, cy0, 0)), Vector((cx1, cy1, 0)), Vector((cx0, cy1, 0))]
                for e in range(4):
                    wall(ch, pts[e], pts[(e + 1) % 4], za, zb, st, 0, store=False)
                quad(ch, pts[0] + Vector((0, 0, zb)), pts[1] + Vector((0, 0, zb)), pts[2] + Vector((0, 0, zb)), pts[3] + Vector((0, 0, zb)), [cuv('rubble', 0.2)] * 4)
                quad(ch, pts[3] + Vector((0, 0, za)), pts[2] + Vector((0, 0, za)), pts[1] + Vector((0, 0, za)), pts[0] + Vector((0, 0, za)), [tuv('rubble', 0, 0), tuv('rubble', 1, 0), tuv('rubble', 1, 1), tuv('rubble', 0, 1)])
                cc = Vector(((cx0 + cx1) / 2, (cy0 + cy1) / 2, (za + zb) / 2))
                co = make_obj(ch, cc)
                co['state'] = 'chunk'
                parent_keep(co, g)
                objs.append(co)
                total += ch.tris()
                ci += 1
    DESTR_INFO.append(dict(name=name, center=[c.x, 0, -c.y], height=h, brokenHeight=hb, chunks=ci))

print('[earth] tris', total, 'destructible', len(DESTRUCT))
out = os.path.join(C.ASSETS, 'city.glb')
C.export_glb(out, objs, anims=False)


# ================================================================ レール・止まる場所（glTF 座標：x, z_blender, -y_blender）
def g(v):
    return [round(v[0], 2), round(v[2], 2), round(-v[1], 2)]


data = dict(
    rail=[g((0, -20, 1.7)), g((0, 40, 1.7)), g((0, 100, 1.7)), g((0, 160, 1.7)), g((0, 205, 1.7)), g((0, 225, 1.7)), g((0, 240, 1.7))],
    stops=dict(
        stage1a=dict(pos=g((0, 20, 1.7)), look=g((0, 90, 2.5))),
        stage1b=dict(pos=g((0, 95, 1.7)), look=g((0, 170, 2.5))),
        stage2=dict(pos=g((0, 222, 1.7)), look=g((0, 275, 6))),
        boss=dict(pos=g((0, 240, 1.7)), look=g((0, 330, 70))),
    ),
    anchors=dict(mothership=g((0, 340, 85)), walker=g((0, 290, 0)), plazaCenter=g(tuple(PLAZA_C))),
    road=dict(halfWidth=ROAD_HALF, sidewalk=WALK, avenueEnd=-AVE_END, plazaRadius=PLAZA_R),
    lights=[g(p) for p in LIGHTS],
    destructible=DESTR_INFO,
)
with open(os.path.join(C.ASSETS, 'city.json'), 'w') as f:
    json.dump(data, f, separators=(',', ':'))
print('[earth] wrote city.json')

if C.PREVIEW:
    os.makedirs(C.PREVIEW, exist_ok=True)
    C.save_png(base_img, os.path.join(C.PREVIEW, 'city_base.png'))
    C.save_png(emit_img, os.path.join(C.PREVIEW, 'city_emit.png'))
