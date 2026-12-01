"""ゲーム共通の「撮影セット」（Blender 5.0、ヘッドレス）。

全ゲームの絵（プリレンダーのスプライト・3Dモデル）の照明・色・カメラをそろえるための共通部品。
使い方（各ゲームの生成スクリプトの先頭で）:

    import sys, os; sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', '..', 'tools', 'blender'))
    import rig
    rig.reset()                      # 空のシーン＋共通の照明・色管理
    obj = ...                        # モデルを作る（bpy で手続き的に）
    rig.frame([obj], view='front')   # カメラを合わせる（front / three_quarter / side / top）
    rig.render('/path/out.png', size=512)          # 透過PNG
    rig.export_glb('/path/model.glb', [obj])       # Three.js 用

実行（--factory-startup を必ず付ける。ユーザーのアドオンを読まない）:
    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/<id>/art/build.py
レンダラーは既定で Cycles の CPU（GPU=Metal はヘッドレスで止まるので使わない）。速さ優先なら rig.reset(engine='EEVEE')。
"""
import math
import bpy
from mathutils import Vector

def hexcolor(h, a=1.0):
    """'#F7931A' → Blender のリニア色（Base Color にはこれを渡す。sRGB の値をそのまま入れるとくすむ）"""
    h = h.lstrip('#')

    def lin(c):
        c = int(c, 16) / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (lin(h[0:2]), lin(h[2:4]), lin(h[4:6]), a)


# ブースの色（packages/ui と同じ系統）
ORANGE = hexcolor('#F7931A')
NAVY = hexcolor('#0B1430')
WHITE = hexcolor('#F4F4F4')


def reset(engine='CYCLES', samples=48, gpu=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    if engine == 'EEVEE':
        sc.render.engine = 'BLENDER_EEVEE'
    else:
        sc.render.engine = 'CYCLES'
        sc.cycles.samples = samples
        sc.cycles.use_denoising = True
        sc.cycles.device = 'CPU'
        # このMacでは Cycles の GPU（Metal）がヘッドレスで止まるので既定は CPU（球1つ 512px で約1秒）
        if gpu:
            prefs = bpy.context.preferences.addons['cycles'].preferences
            prefs.compute_device_type = 'METAL'
            prefs.get_devices()
            for d in prefs.devices:
                d.use = True
            sc.cycles.device = 'GPU'
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    # Standard：ブースの色（#F7931A など）をそのまま鮮やかに出す（AgX はオレンジがくすむ）
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0.0
    # 世界：うすい紺の環境光（影がまっ黒にならない）
    w = bpy.data.worlds.new('World')
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes.get('Background') or nt.nodes.new('ShaderNodeBackground')
    out = nt.nodes.get('World Output') or nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(bg.outputs[0], out.inputs[0])
    bg.inputs[0].default_value = (0.35, 0.38, 0.5, 1)
    bg.inputs[1].default_value = 0.35
    _lights()
    return sc


def _light(name, kind, energy, loc, rot, color=(1, 1, 1), size=1.0):
    d = bpy.data.lights.new(name, kind)
    d.energy = energy
    d.color = color
    if kind == 'AREA':
        d.size = size
    o = bpy.data.objects.new(name, d)
    o.location = loc
    o.rotation_euler = [math.radians(a) for a in rot]
    bpy.context.scene.collection.objects.link(o)
    return o


def _lights():
    # キー（左上・あたたかい）、フィル（右・つめたい）、リム（うしろ上・輪郭を光らせる）
    _light('Key', 'AREA', 420, (-3.5, -4, 5), (50, 0, -40), (1.0, 0.95, 0.88), 3)
    _light('Fill', 'AREA', 140, (4, -3, 2), (70, 0, 50), (0.8, 0.88, 1.0), 4)
    _light('Rim', 'AREA', 450, (0.5, 4, 4), (-50, 0, 180), (1.0, 0.9, 0.8), 2)


def material(name, color, rough=0.5, metal=0.0, emission=None, strength=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get('Principled BSDF')
    if b is None:
        b = nt.nodes.new('ShaderNodeBsdfPrincipled')
        out = nt.nodes.get('Material Output') or nt.nodes.new('ShaderNodeOutputMaterial')
        nt.links.new(b.outputs[0], out.inputs[0])
    b.inputs['Base Color'].default_value = color
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emission:
        b.inputs['Emission Color'].default_value = emission
        b.inputs['Emission Strength'].default_value = strength
    return m


def frame(objs, view='front', margin=1.15, ortho=True, lens=50):
    """objs 全体が画面に収まるようにカメラを置く。"""
    sc = bpy.context.scene
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = (lo + hi) / 2
    size = max(hi - lo) * margin
    cam_d = bpy.data.cameras.new('Cam')
    cam = bpy.data.objects.new('Cam', cam_d)
    sc.collection.objects.link(cam)
    sc.camera = cam
    dirs = {
        'front': Vector((0, -1, 0.12)),
        'three_quarter': Vector((0.6, -1, 0.3)),
        'side': Vector((1, 0, 0.05)),
        'top': Vector((0, -0.25, 1)),
    }
    d = dirs[view].normalized()
    cam.location = center + d * size * 3
    cam.rotation_euler = (center - cam.location).to_track_quat('-Z', 'Y').to_euler()
    if ortho:
        cam_d.type = 'ORTHO'
        cam_d.ortho_scale = size
    else:
        cam_d.lens = lens
    cam_d.clip_end = size * 20
    return cam


def render(path, size=512, width=None, height=None):
    sc = bpy.context.scene
    sc.render.resolution_x = width or size
    sc.render.resolution_y = height or size
    sc.render.resolution_percentage = 100
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('[rig] wrote', path)


def export_glb(path, objs=None):
    if objs is not None:
        bpy.ops.object.select_all(action='DESELECT')
        for o in objs:
            o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=objs is not None, export_apply=True)
    print('[rig] wrote', path)
