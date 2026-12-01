# Blender で絵・3Dモデルを作る（共通の撮影セット）

- `rig.py` … 全ゲーム共通の照明・色・カメラ・書き出し。絵のトーンをそろえるため、必ずこれを使う
- 実行：`nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/<id>/art/build.py`
  - `--factory-startup` 必須（このMacのアドオンを読まない）
  - Cycles は CPU（GPU=Metal はヘッドレスで止まる）。毛並みなど重いものは samples を下げる・解像度を小さく
- モデルは **Python で手続き的に作る**（`games/<id>/art/build.py` を実行すれば何度でも同じ絵が出る）。.blend を手で編集して保存する運用にしない
- 色は `rig.hexcolor('#F7931A')` で渡す（sRGB の数値をそのまま入れるとくすむ）
- 出力：
  - 2D（Phaser）用：透過PNGで描き出し → `cwebp -q 85` か ffmpeg で WebP にして `games/<id>/src/assets/` へ。1ゲーム合計 2MB 程度まで
  - 3D（Three.js）用：`rig.export_glb()`。テクスチャは焼き込み（1024px まで）、1モデル 1〜2MB まで。Draco 圧縮は使わない
- 共通キャラ bitty くんは `packages/ui/assets/bitty3d/`（生成は `tools/blender/bitty.py`）。各ゲームで別の bitty を作らない
