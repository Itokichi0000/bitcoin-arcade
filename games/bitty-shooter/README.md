# ビッティシューター（bitty-shooter）

仕様：`docs/games/bitty-shooter.md`。進み具合と統括への依頼は `NOTES.md`。

- `src/index.ts` … GameModule（meta・mount/unmount・pause/resume）。Phaser は mount() の中で動的 import
- `src/scene.ts` … ゲーム本体（流れ・隊列・ボス・支払い・観客課金・2P）
- `art/build.py` … 敵・ボス・自機の機体・弾などを Blender で作ってプリレンダーする（下の「絵の作りなおし」）
- `src/assets/*.webp` … プリレンダーの絵（キー＝ファイル名。テクスチャの大きさ＝表示の大きさ）
- `src/art.ts` … プリレンダーの絵の読みこみ、こうか・背景（宇宙＋東京の夜景）を Canvas 2D で描く
- `src/sounds.ts` … このゲーム専用の効果音を波形合成して `registerSound` で登録（`bs_` で始まる名前）
- 操作：←→ で移動、スペース長押しで撃つ、X でおみせの「ライトニングれんしゃ」を買う。2台目のゲームパッドで A を押すと 2P 参加

## 絵の作りなおし（Blender）

```
BS_TMP=<中間PNGの置き場> nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
  --python games/bitty-shooter/art/build.py -- [coin,bill,tag,boss,bossM,bossA,ship,ally,bolt,ebullet,bbullet,pbullet,sats,planet,blocks]
```
名前を省くと全部（CPU で 20 秒ほど）。照明・色は `tools/blender/rig.py`。ふちどりは書き出したあとに numpy でつける。
bitty くんの 3D 版（`packages/ui/assets/bitty3d/front-idle.webp`）が入ると、自動でそれを使う（`art.ts` の `useBitty3d`）。
