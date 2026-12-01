"""2D テクスチャ（numpy で手続き生成 → WebP）。

    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/earth-strike/art/textures.py -- [--preview <dir>]

出力（src/assets/）:
  sky.webp        2048×1024 正距円筒（scene.background / environment に EquirectangularReflectionMapping で）。
                  沈んだ太陽は -Z 方向（進む方向）。焼けた雲の帯・天頂のかすかな星（煙の柱は 3D の smoke で足す）
  explosion.webp  1024×1024、8×8＝64 コマ（各 128px）。白い芯 → 炎 → 黒煙に変わって消える。通常の αブレンド
  smoke.webp      1024×1024、8×8＝64 コマ。黒煙のかたまりがふくらんで消える。通常の αブレンド
  flash.webp      512×512、2×2＝4 種のマズルフラッシュ（加算ブレンド、中心が白）
  acid.webp       256×256、酸の弾の光（加算ブレンド、ACID 色）
  shockwave.webp  512×512、衝撃波の輪（加算ブレンド。スケールを広げながら消す）
  spark.webp      128×128、火花・sats の光の粒（加算）
コマの順番：左上から右へ、次の行へ（row-major）。Three.js では texture.repeat=(1/8,1/8)、offset=(col/8, 1-(row+1)/8)。
"""
import math
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import common as C  # noqa: E402
from common import fbm, mix, smooth, srgb  # noqa: E402

TMP = C.PREVIEW or '/tmp'
os.makedirs(TMP, exist_ok=True)
rng = np.random.default_rng(11)


def save(name, rgb, alpha=None, q=85):
    """rgb (h,w,3) 0..1 → PNG（一時）→ WebP（assets）"""
    import bpy
    img = C.to_image('tx_' + name, rgb, alpha)
    png = os.path.join(TMP, name + '.png')
    C.save_png(img, png)
    out = os.path.join(C.ASSETS, name + '.webp')
    args = ['cwebp', '-quiet', '-q', str(q)]
    if alpha is not None:
        args += ['-alpha_q', '90', '-exact']
    subprocess.run(args + [png, '-o', out], check=True)
    print(f'[earth] wrote {out} {os.path.getsize(out) // 1024}KB')
    bpy.data.images.remove(img)


def bilinear(tex, u, v):
    """tex (h,w) を u,v（ピクセル単位、折り返し）で双一次補間"""
    h, w = tex.shape
    x0 = np.floor(u).astype(int)
    y0 = np.floor(v).astype(int)
    fx = u - x0
    fy = v - y0
    x0 %= w
    y0 %= h
    x1 = (x0 + 1) % w
    y1 = (y0 + 1) % h
    a = tex[y0, x0] * (1 - fx) + tex[y0, x1] * fx
    b = tex[y1, x0] * (1 - fx) + tex[y1, x1] * fx
    return a * (1 - fy) + b * fy


def ramp(x, stops):
    """x (…) 0..1 → 色。stops: [(pos, '#hex'), ...]"""
    out = np.zeros(x.shape + (3,), np.float32)
    ps = [p for p, _ in stops]
    cs = [srgb(c) for _, c in stops]
    xc = np.clip(x, ps[0], ps[-1])
    for i in range(len(stops) - 1):
        m = (xc >= ps[i]) & (xc <= ps[i + 1])
        t = ((xc - ps[i]) / max(1e-6, ps[i + 1] - ps[i]))[m]
        out[m] = cs[i] + (cs[i + 1] - cs[i]) * t[:, None]
    return out


# ================================================================ sky
def sky():
    W, H = 2048, 1024
    u = (np.arange(W) + 0.5) / W
    v = 1 - (np.arange(H) + 0.5) / H          # 行 0＝上
    el = (v - 0.5) * 180.0                   # 仰角（度）
    az = (u - 0.25) * 2 * math.pi            # 0＝-Z（太陽の方向）
    EL = np.repeat(el[:, None], W, 1)
    AZ = np.repeat(az[None, :], H, 0)
    AZw = np.angle(np.exp(1j * AZ))          # -π..π
    sun = np.exp(-(AZw / 0.75) ** 2)         # 太陽側の強さ
    sun_tight = np.exp(-(AZw / 0.22) ** 2)
    # 仰角のグラデーション（太陽側／反対側で 2 本作って混ぜる）
    e = np.clip(EL, -90, 90)
    near = ramp((e + 90) / 180, [(0.0, '#0A1314'), (0.42, '#1E1E1E'), (0.497, 'FOG'), (0.5, 'SKY_GLOW'), (0.515, 'SKY_EMBER'),
                                 (0.56, 'SKY_RUST'), (0.66, 'SKY_OXBLOOD'), (0.85, 'SKY_ZENITH'), (1.0, '#0A1415')])
    far = ramp((e + 90) / 180, [(0.0, '#0A1314'), (0.42, '#1A1A1B'), (0.497, '#5A3430'), (0.5, '#B0563A'), (0.52, '#7A2E28'),
                                (0.58, '#4A2024'), (0.68, '#24181C'), (0.85, 'SKY_ZENITH'), (1.0, '#0A1415')])
    col = mix(far, near, sun * 0.85 + 0.15)
    # 地平線の光のにじみ（太陽のまわり）
    glow = np.exp(-np.clip(EL, 0, None) / 5.0) * (EL > -1.5) * sun_tight
    col = col + srgb('#FFD9A0') * (glow * 0.55)[..., None]
    halo = np.exp(-np.abs(EL) / 14.0) * sun
    col = col + srgb('#FF8A40') * (halo * 0.18)[..., None]
    # 雲：仰角 2〜38 度の層雲（横に長い）
    base = fbm(1024, 256, (6, 10), 6, seed=21)
    uu = np.repeat((u * 1024)[None, :], H, 0)
    vv = (np.clip(EL, 0, 60) / 60) * 256 * 0.9
    n = bilinear(base, uu, vv)
    n2 = bilinear(fbm(1024, 256, (14, 20), 4, seed=29), uu * 1.0, vv * 1.0)
    band = smooth(1.5, 6, EL) * (1 - smooth(22, 40, EL))
    dens = smooth(0.44, 0.7, n * 0.8 + n2 * 0.3) * band
    under = mix(srgb('#4A2824'), srgb('#FF9A5A'), np.clip(sun * 1.2 - EL / 50, 0, 1))  # 下側が太陽で焼ける
    edge = smooth(0.0, 0.15, dens) * (1 - smooth(0.15, 0.6, dens))
    cloud = mix(srgb('#2A1A1C'), under, np.clip(0.35 + 0.65 * (1 - n2), 0, 1))
    col = mix(col, cloud, dens * 0.78)
    col = col + srgb('#FFB070') * (edge * sun * 0.35)[..., None]   # 銀の縁ならぬ、残り火の縁
    # 地平線の下：遠い街のもや
    below = smooth(0, -6, EL)
    col = mix(col, mix(srgb('#3A2622'), srgb('#14100E'), smooth(-2, -30, EL)), below * 0.9)
    # 星（天頂のあたりだけ、太陽から遠いほど多い）
    stars = (rng.random((H, W)) > 0.9985) * smooth(38, 70, EL) * (1 - sun * 0.8)
    col = col + (stars * rng.uniform(0.25, 0.7, (H, W)))[..., None] * srgb('#E8E2D0')
    # わずかな粒（バンディング防止）
    col = col + (rng.random((H, W, 1)) - 0.5) / 255 * 1.5
    save('sky', np.clip(col, 0, 1), q=82)


# ================================================================ flipbooks
FB = 8
FS = 128
YY, XX = np.mgrid[0:FS, 0:FS].astype(np.float32)
CX = (XX + 0.5) / FS * 2 - 1
CY = (YY + 0.5) / FS * 2 - 1
R = np.sqrt(CX ** 2 + CY ** 2)
ANG = np.arctan2(CY, CX)
NOISE = fbm(512, 512, 4, 4, seed=77)
NOISE2 = fbm(512, 512, 8, 3, seed=78)


def turb(scale, shift, n=NOISE):
    return bilinear(n, (CX * scale + shift[0]) * 80 + 256, (CY * scale + shift[1]) * 80 + 256)


def explosion_frame(t, seed):
    Rf = 0.3 + 0.62 * (1 - (1 - t) ** 3)               # 大きさ（はじめ速く、あとゆっくり）
    sh = (seed * 0.37 + t * 0.15, seed * 0.11 - t * 0.35)  # 煙は少し上へ流れる
    n = turb(2.2 / max(Rf, 0.3), sh)
    n2 = turb(5.0 / max(Rf, 0.3), (sh[0] * 2, sh[1] * 2), NOISE2)
    lift = t * 0.18                                       # 全体が上がる
    rr = np.sqrt(CX ** 2 + (CY + lift) ** 2)
    edge = rr + (n - 0.5) * 0.85 * Rf + (n2 - 0.5) * 0.2 * Rf
    dens = smooth(Rf * 1.05, Rf * 0.62, edge)
    heat = 1.25 * (1 - t) ** 1.6
    T = np.clip((1 - rr / max(Rf, 1e-3)) * heat + (n - 0.5) * 0.9 * heat + (n2 - 0.5) * 0.5 * heat + 0.2 * heat, 0, 1.2)
    fire = ramp(np.clip(T, 0, 1), [(0.0, 'SMOKE'), (0.18, '#5A2014'), (0.32, '#C2341C'), (0.5, '#FF8A1F'), (0.72, '#FFE08A'), (0.9, '#FFFFFF'), (1.0, '#FFFFFF')])
    # 煙の陰影（上が明るい）
    shade = np.clip(0.55 + (turb(2.2 / max(Rf, 0.3), (sh[0], sh[1] - 0.04)) - n) * 6 - CY * 0.25, 0.25, 1.1)
    smoke = mix(srgb('#1A1412'), srgb('#6A5048'), np.clip(shade - 0.3, 0, 1))
    hot = smooth(0.12, 0.35, T)
    col = mix(smoke, fire * np.clip(0.55 + shade * 0.6, 0.5, 1.15)[..., None], hot)  # 炎にも立体の陰影
    # 最初の数コマは白い閃光
    flash = np.exp(-(R / (0.35 + t)) ** 2) * max(0.0, 1 - t * 7)
    col = col + flash[..., None]
    a = dens * (1 - smooth(0.55, 1.0, t)) * (0.85 + 0.15 * hot)
    a = np.clip(a + flash * 0.8, 0, 1)
    return np.clip(col, 0, 1), a


def smoke_frame(t, seed):
    Rf = 0.45 + 0.5 * (1 - (1 - t) ** 2)
    sh = (seed * 0.3 + t * 0.1, -t * 0.3)
    dens = np.zeros_like(R)
    r2 = np.random.default_rng(seed)
    for k in range(6):
        ox, oy = r2.uniform(-0.35, 0.35) * Rf, r2.uniform(-0.3, 0.2) * Rf - t * 0.12
        rk = Rf * r2.uniform(0.55, 0.8)
        dk = np.sqrt((CX - ox) ** 2 + (CY - oy) ** 2)
        bump = turb(1.6 / Rf, (sh[0] + k * 0.7, sh[1]))
        dens = dens + smooth(rk, rk * 0.15, dk + (bump - 0.5) * 0.75 * rk) * 0.55
    dens = np.clip(dens, 0, 1)
    n = turb(2.2 / Rf, sh)
    # 上から光が当たったような陰影（ノイズを少し上にずらした差）
    lit = np.clip(0.5 - CY * 0.5 + (n - 0.5) * 0.7 - (dens - 0.5) * 0.25, 0, 1)
    col = mix(srgb('#120E0E'), srgb('#7A5E52'), lit)
    a = smooth(0.05, 0.6, dens) * (0.85 + 0.15 * n) * smooth(0.0, 0.08, t) * (1 - smooth(0.45, 1.0, t))
    return col, a


def flipbook(name, fn, seed):
    S = FB * FS
    rgb = np.zeros((S, S, 3), np.float32)
    al = np.zeros((S, S), np.float32)
    for f in range(FB * FB):
        t = f / (FB * FB - 1)
        c, a = fn(t, seed)
        r, k = divmod(f, FB)
        rgb[r * FS:(r + 1) * FS, k * FS:(k + 1) * FS] = c
        al[r * FS:(r + 1) * FS, k * FS:(k + 1) * FS] = a
    save(name, rgb, al, q=86)


# ================================================================ small additive sprites（黒背景＋α＝明るさ）
def flashes():
    S = 256
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    cx = (xx + 0.5) / S * 2 - 1
    cy = (yy + 0.5) / S * 2 - 1
    r = np.sqrt(cx ** 2 + cy ** 2)
    a = np.arctan2(cy, cx)
    out = np.zeros((512, 512, 3), np.float32)
    al = np.zeros((512, 512), np.float32)
    for k in range(4):
        r2 = np.random.default_rng(k)
        nspk = [7, 9, 8, 6][k]
        rot = r2.uniform(0, math.pi)
        jl = 0.55 + 0.45 * bilinear(NOISE, (a + rot) * 30 + 256, 40.0 + k * 50)  # 炎の舌の長さをばらばらに
        spikes = np.abs(np.cos((a + rot) * nspk / 2)) ** 5 * np.clip(1 - r / jl, 0, 1) * 1.4
        petal = np.exp(-(r / 0.42) ** 2)
        core = np.exp(-(r / 0.12) ** 2)
        jag = 0.8 + 0.4 * bilinear(NOISE2, cx * 90 + 256 + k * 40, cy * 90 + 256)
        I = np.clip(petal * 0.7 * jag + spikes * jag + core, 0, 1.5)
        c = ramp(np.clip(I, 0, 1), [(0, '#C2341C'), (0.35, '#FF8A1F'), (0.7, '#FFE08A'), (1.0, '#FFFFFF')])
        y0, x0 = (k // 2) * 256, (k % 2) * 256
        out[y0:y0 + S, x0:x0 + S] = c * np.clip(I, 0, 1)[..., None]
        al[y0:y0 + S, x0:x0 + S] = np.clip(I, 0, 1)
    save('flash', out, al)


def acid():
    S = 256
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    cx = (xx + 0.5) / S * 2 - 1
    cy = (yy + 0.5) / S * 2 - 1
    r = np.sqrt(cx ** 2 + cy ** 2)
    n = bilinear(NOISE, cx * 120 + 256, cy * 120 + 256)
    blob = smooth(0.42 + (n - 0.5) * 0.25, 0.1, r)
    glow = np.exp(-(r / 0.55) ** 2) * 0.7
    I = np.clip(blob + glow, 0, 1)
    c = mix(srgb('ACID_DEEP'), srgb('ACID'), np.clip(glow * 1.4, 0, 1))
    c = mix(c, srgb('CORE_WHITE'), smooth(0.25, 0.0, r))
    save('acid', c * I[..., None], I)


def shockwave():
    S = 512
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    cx = (xx + 0.5) / S * 2 - 1
    cy = (yy + 0.5) / S * 2 - 1
    r = np.sqrt(cx ** 2 + cy ** 2)
    a = np.arctan2(cy, cx)
    n = bilinear(NOISE2, (a / math.pi) * 256 + 256, r * 64)
    ring = np.exp(-((r - 0.82) / (0.05 + 0.04 * n)) ** 2)
    inner = smooth(0.85, 0.3, r) * 0.18
    I = np.clip(ring * (0.7 + 0.5 * n) + inner, 0, 1)
    c = mix(srgb('#FF8A1F'), srgb('#FFF2D0'), np.clip(ring, 0, 1))
    save('shockwave', c * I[..., None], I)


def spark():
    S = 128
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    cx = (xx + 0.5) / S * 2 - 1
    cy = (yy + 0.5) / S * 2 - 1
    r = np.sqrt(cx ** 2 + cy ** 2)
    star = np.exp(-(np.abs(cx) * np.abs(cy)) * 120) * np.exp(-r * 2.5)
    I = np.clip(np.exp(-(r / 0.18) ** 2) + star * 0.9 + np.exp(-(r / 0.5) ** 2) * 0.25, 0, 1)
    c = mix(srgb('#FFB050'), srgb('#FFFFFF'), np.clip(I * 1.2 - 0.2, 0, 1))
    save('spark', c * I[..., None], I)


sky()
flipbook('explosion', explosion_frame, 3)
flipbook('smoke', smoke_frame, 5)
flashes()
acid()
shockwave()
spark()
