"""よけろ！ビッティ：体に合わせて動く bitty くんの「パーツ」を描き出す（Blender 5.0、ヘッドレス）。

共通キャラ bitty くんの作り方（毛並み・顔・手袋・靴・色）は tools/blender/bitty.py をそのまま使い、
このゲーム用に「体（顔つき）」「手袋（左右）」「靴（左右）」を別々の透過画像にする。
ゲームではカメラで取った関節の位置に、それぞれを置いて動かす（src/scene.ts の drawAvatar）。

実行（リポジトリのルートで）:
    nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
        --python games/bitty-dodge/art/bitty_parts.py -- [body_n body_h body_o glove shoe] [--preview]

大きさ：体の半径（bitty.py の 1 単位）＝ゲーム画面の BALL_R=165px。
"""
import math
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
BITTY = os.environ.get('BITTY_PY', os.path.join(ROOT, 'tools', 'blender', 'bitty.py'))
sys.path.insert(0, os.path.dirname(BITTY))

import bpy  # noqa: E402
from mathutils import Euler, Vector  # noqa: E402

import rig  # noqa: E402

# 共通の bitty.py を読みこむ（main は `if __name__ == '__main__':` の中なので、部品と設定だけ使える）
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location('bitty_shared', BITTY)
_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mod)
B = vars(_mod)

ASSETS = os.path.join(HERE, '..', 'src', 'assets')
TMP = os.environ.get('DODGE_ART_TMP', '/tmp/bitty-dodge-art')
os.makedirs(TMP, exist_ok=True)

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PREVIEW = '--preview' in ARGS
ARGS = [a for a in ARGS if not a.startswith('--')]

PPU = 165.0  # 1 単位（体の半径）＝ 165px
FUR = 16000 if PREVIEW else 42000
SAMPLES = 16 if PREVIEW else 40


def cam_at(center, w_px, h_px):
    """bitty.py と同じ向き（正面・すこし上から）の正射影カメラを、center が絵の中心に来るように置く"""
    sc = bpy.context.scene
    cd = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', cd)
    sc.collection.objects.link(cam)
    sc.camera = cam
    c = Vector(center)
    cam.location = c + B['CAM_DIR'] * 30
    cam.rotation_euler = (c - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cd.type = 'ORTHO'
    cd.ortho_scale = max(w_px, h_px) / PPU
    cd.clip_end = 100
    return cam


def setup():
    sc = rig.reset(samples=SAMPLES)
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 4
    sc.cycles.transparent_max_bounces = 4
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = int(os.environ.get('BITTY_THREADS', '6'))
    try:
        sc.cycles_curves.shape = 'THICK'
    except Exception:
        pass
    return sc


def shoot(name, w, h):
    s = 0.5 if PREVIEW else 1.0
    png = os.path.join(TMP, name + ('-pv' if PREVIEW else '') + '.png')
    rig.render(png, width=round(w * s), height=round(h * s))
    if not PREVIEW:
        webp = os.path.join(ASSETS, name + '.webp')
        subprocess.run(['cwebp', '-quiet', '-q', '85', '-alpha_q', '90', '-exact', png, '-o', webp], check=True)
        print('[dodge] wrote', webp)


# 顔つき：n＝ふだん（ジト目）、h＝コインを取った（にっこり）、o＝当たった（×目・なみだ）
FACES = {
    'body_n': B['pose'](look=(0.0, 0.05), lid=0.03),
    'body_h': B['pose'](eyes='happy', mouth='open', brow_raise=(0.1, 0.1), brow_angle=(-8, -8)),
    'body_o': B['pose'](eyes='x', tears=True, mouth='wavy', brow_raise=(0.07, 0.07), brow_angle=(-18, -18)),
}
BODY_PX = 480  # 体の絵（正方形）。中心＝体の中心


def build_body(name):
    setup()
    P = dict(FACES[name])
    P['body_z'] = 0.0
    root, body, parts = B['build'](P, fur_n=FUR)
    # 手袋と靴は別の絵にするので消す
    for ob in list(root.children_recursive):
        if ob.name.startswith(('hand_', 'foot_')):
            bpy.data.objects.remove(ob, do_unlink=True)
    cam_at((0, 0, 0), BODY_PX, BODY_PX)
    shoot(name, BODY_PX, BODY_PX)


GLOVE_PX = 128
GLOVE_S = 1.6  # bitty.py の 1.3 より大きめ（遠くからでも手の位置がわかるように）


def build_glove():
    for key, side in (('glove_l', -1), ('glove_r', 1)):
        setup()
        g = B['build_glove'](key, side)
        g.scale = (GLOVE_S,) * 3
        # 指は上、手のひらはこちら。すこしひねって立体感
        g.rotation_euler = Euler((math.radians(-8), math.radians(side * 10), math.radians(side * 16)))
        bpy.context.view_layer.update()
        # 手のひらの中心（手首から 0.17 上）を絵の中心に
        c = g.matrix_world @ Vector((0, 0, 0.17))
        cam_at(c, GLOVE_PX, GLOVE_PX)
        shoot(key, GLOVE_PX, GLOVE_PX)


SHOE_W, SHOE_H = 150, 96
SHOE_S = 1.5


def build_shoe():
    for key, side in (('shoe_l', -1), ('shoe_r', 1)):
        setup()
        f = B['build_shoe'](key)
        f.scale = (SHOE_S,) * 3
        f.rotation_euler = Euler((math.radians(6), 0, math.radians(side * -34)))
        bpy.context.view_layer.update()
        c = f.matrix_world @ Vector((0, -0.05, 0.1))
        cam_at(c, SHOE_W, SHOE_H)
        shoot(key, SHOE_W, SHOE_H)


LEG_W, LEG_H = 100, 200  # 絵の大きさ。上の関節は y=36、下の関節は y=164（骨の長さ 128px）
LEG_TOP, LEG_BONE = 36, 128


def build_leg():
    """毛のあし（ひざからひざ下までの1本ぶん）。上下の関節のあいだを ゲームで のばして使う"""
    import random
    from mathutils import Vector as V
    setup()
    r = 0.13
    L = LEG_BONE / PPU
    bm = B['bmesh'].new()
    B['bmesh'].ops.create_cone(bm, cap_ends=True, segments=32, radius1=r, radius2=r, depth=L)
    me = bpy.data.meshes.new('leg')
    bm.to_mesh(me)
    bm.free()
    leg = bpy.data.objects.new('leg', me)
    bpy.context.scene.collection.objects.link(leg)
    leg.data.materials.append(B['mat']('under', '#E8770C', rough=0.9))
    rng = random.Random(3)
    K = 4
    pos, rad, shade, bel = [], [], [], []
    n = 2600 if PREVIEW else 6000
    for i in range(n):
        z = rng.uniform(-L / 2 - r * 0.6, L / 2 + r * 0.6)
        a = rng.uniform(0, math.tau)
        # 上下のはしは丸く（カプセル）
        zz = max(-L / 2, min(L / 2, z))
        cap = (z - zz) / (r * 0.6)
        rr = r * math.sqrt(max(0.0, 1 - cap * cap))
        nn = V((math.cos(a) * (rr / r), math.sin(a) * (rr / r), cap)).normalized()
        root = V((math.cos(a) * rr, math.sin(a) * rr, z))
        ln = rng.uniform(0.06, 0.11)
        d = (nn * 0.75 + V((0, 0, -0.65)) + V((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))) * 0.25).normalized()
        for k in range(K):
            t = k / (K - 1)
            q = root + d * ln * t + V((0, 0, -0.03)) * t * t
            pos.extend(q)
            rad.append(0.0068 * (1 - t) + 0.0012)
        shade.append(rng.random())
        bel.append(0.0)
    cd = bpy.data.hair_curves.new('legfur')
    cd.add_curves([K] * n)
    cd.position_data.foreach_set('vector', pos)
    ra = cd.attributes.get('radius') or cd.attributes.new('radius', 'FLOAT', 'POINT')
    ra.data.foreach_set('value', rad)
    cd.attributes.new('shade', 'FLOAT', 'CURVE').data.foreach_set('value', shade)
    cd.attributes.new('belly', 'FLOAT', 'CURVE').data.foreach_set('value', bel)
    fur = bpy.data.objects.new('legfur', cd)
    bpy.context.scene.collection.objects.link(fur)
    cd.materials.append(B['fur_material']())
    # 絵の中心：骨の中点（上の関節 y=36、下の関節 y=164 → 中点 100 は 絵の中心 100 と同じ）
    cam_at((0, 0, 0), LEG_W, LEG_H)
    shoot('leg', LEG_W, LEG_H)


JOBS = {
    'body_n': lambda: build_body('body_n'),
    'body_h': lambda: build_body('body_h'),
    'body_o': lambda: build_body('body_o'),
    'glove': build_glove,
    'shoe': build_shoe,
    'leg': build_leg,
}

for k in ARGS or list(JOBS):
    print('[dodge] ===', k)
    JOBS[k]()
