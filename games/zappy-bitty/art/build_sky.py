"""空の雲（横にくり返す。論理 720×200、描き出し 1440×400）。昼・桜・夕焼けのゾーン用。
メタボールのかたまりを、やわらかい白（表面下散乱）で描く。左右に同じ雲を複製してつなぎ目をなくす。
"""
import math
import random

import bpy

import rig

U = 1 / 720
L = 1.0
H = 200

ZONES = {
    'shibuya': ('day', '#FFFFFF', 5),
    'sakura': ('day', '#FFF1F6', 9),
    'tower': ('dusk', '#FFD2B0', 13),
}


def cloud(x, z, w, rng, mat):
    mb = bpy.data.metaballs.new('cloud')
    mb.resolution = 2.2 * U
    mb.render_resolution = 1.6 * U
    o = bpy.data.objects.new('cloud', mb)
    bpy.context.scene.collection.objects.link(o)
    o.data.materials.append(mat)
    n = int(w / (9 * U)) + 4
    for i in range(n):
        t = i / max(1, n - 1)
        el = mb.elements.new()
        el.co = ((t - 0.5) * w, rng.uniform(-6, 6) * U, math.sin(t * math.pi) * rng.uniform(6, 14) * U + rng.uniform(-2, 3) * U)
        el.radius = rng.uniform(9, 15) * U * (0.6 + 0.6 * math.sin(t * math.pi))
    # 下はたいら
    o.location = (x, 0, z)
    return o


def run(B):
    for zone, (light, col, seed) in ZONES.items():
        rig.reset(samples=40)
        B.samples(40)
        sc = bpy.context.scene
        if light == 'dusk':
            for o in sc.objects:
                if o.type == 'LIGHT':
                    o.data.color = (1.0, 0.7, 0.5) if o.name == 'Key' else (0.8, 0.6, 0.9)
            sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.6, 0.38, 0.5, 1)
        rng = random.Random(seed)
        m = rig.material('cloud', rig.hexcolor(col), 0.9)
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Subsurface Weight'].default_value = 0.35
        b.inputs['Subsurface Radius'].default_value = (0.02, 0.02, 0.02)
        objs = []
        x = rng.uniform(0, 0.1)
        while x < L:
            w = rng.uniform(50, 130) * U
            z = rng.uniform(25, H - 40) * U
            if x + w / 2 < L:
                objs.append(cloud(x + w / 2, z, w, rng, m))
            x += w + rng.uniform(40, 130) * U
        for o in objs:
            for dx in (-L, L):
                c = o.copy()
                c.location.x += dx
                sc.collection.objects.link(c)
        d = bpy.data.cameras.new('Cam')
        cam = bpy.data.objects.new('Cam', d)
        sc.collection.objects.link(cam)
        sc.camera = cam
        d.type = 'ORTHO'
        d.ortho_scale = L
        cam.location = (L / 2, -3, H * U / 2)
        cam.rotation_euler = (math.radians(90), 0, 0)
        p = B.render_to(f'clouds-{zone}', 1440, H * 2)
        # 雲は少しすける（空になじむ）
        a = B.load_px(p)
        a[..., 3] *= 0.92
        B.save_px(p, a)
