# satsスラッシュ（sats-slash）

飛んでくるsatsを手を振って切るカメラゲーム。仕様は `docs/games/sats-slash.md`。

- `src/index.ts` … GameModule（mount/unmount/pause/resume、カメラの起動と背景映像）
- `src/scene.ts` … ゲーム本体（Phaser）
- `src/slice.ts` … 切る判定（線分と円の交差、速さのしきい値、指先の追跡）
- `src/art.ts` … コードで描く絵＋Blender の絵の読みこみ
- `art/build.py` … Blender の絵の生成（`src/assets/` に WebP を書き出す）。実行方法はファイルの先頭
- `src/config.ts` … **調整値はここだけ**（出る間隔・速さ・切る速さ・爆弾の割合など）

開発中は `window.__satsSlash` でシーンを触れる（DEV のみ）。
