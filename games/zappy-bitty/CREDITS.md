# 素材のクレジット

| 素材 | 出どころ | ライセンス | 使った場所 |
| --- | --- | --- | --- |
| ゲーム本体 src/game/、src/config/ | Zappy Bitty（itokichi0000/flappy-bitty、作者本人） | 自作 | ゲーム全体 |
| bittyくん src/assets/bitty-sprite.png | 同上 public/assets/bitty-sprite.png | 自作 | プレイヤー |
| 背景・障害物・効果音・BGM | 同上（すべてコードで描画・合成） | 自作 | — |
| プリレンダーの絵 src/assets/art/（ローソク足・街並み・雲・地面・月面・コイン・エフェクト） | Blender で手続き的に作成（art/build*.py、外部のモデル・テクスチャは不使用。看板の文字は Blender 内蔵フォント） | 自作 | 障害物・背景・コイン・エフェクト |
| 3Dの bittyくん src/assets/art/bitty-*.webp | 共通素材 packages/ui/assets/bitty3d（tools/blender/bitty.py）を縮小 | 自作 | プレイヤー |
| メニュー用画像 src/assets/thumb.webp・screenshot.jpg | このゲームのスクリーンショット | 自作 | メニュー |
| フォント DotGothic16 | @fontsource（packages/ui 経由） | OFL | スコア表示 |
