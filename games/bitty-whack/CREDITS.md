# 素材のクレジット

外部の素材ファイルは使っていない。インフレもぐら（ふつう・きんいろ・ボス、表情つき）・穴・ピコハン・背景（夕方の丘と遠くの電気街）は Blender 5.0 で手続き的に作ったオリジナルの3Dモデルをプリレンダーした WebP（`src/assets/`、生成スクリプトは `art/build.py`・`art/scenery.py`・`art/background.py`、照明は `tools/blender/rig.py`）。星・コインなどの粒は `src/art.ts` でコード（Canvas 2D）で描いたオリジナル。効果音は `src/sfx.ts` の Web Audio 合成（オリジナル）。背景の看板の文字は Blender 内蔵フォント。

| 素材 | 作者 | ライセンス | 入手元URL | 使った場所 |
| --- | --- | --- | --- | --- |
| フォント DotGothic16 / M PLUS Rounded 1c | Fontworks / M+ FONTS | OFL | `@bg/ui` 経由（@fontsource） | 文字 |
| bittyくん（共通の3D素材 front-idle／front-hurt／front-happy） | 運営（共通素材） | 運営のキャラクター | `packages/ui/assets/bitty3d/` | 味方として穴から出る・あそびかた・結果画面 |
| 共通の効果音 | packages/ui の合成音 | — | `ctx.audio.sfx` | スタート・カウントダウンなど |
