# 素材のクレジット

外部の素材ファイルは使っていない。
- コイン・₿コイン・割れた半分・インフレ爆弾・背景の小物（自販機・ATM・室外機）は `art/build.py` で Blender（手続き的なモデル）からプリレンダーしたオリジナル（`src/assets/*.webp`）。刻印・看板の文字は M PLUS Rounded 1c（OFL）の字形を使った
- 背景の街・ネオン看板・ハート・火花は `src/art.ts` でコード（Canvas 2D）で描いたオリジナル

| 素材 | 作者 | ライセンス | 入手元URL | 使った場所 |
| --- | --- | --- | --- | --- |
| フォント DotGothic16 / M PLUS Rounded 1c | Fontworks / M+ FONTS | OFL | `@bg/ui` 経由（@fontsource） | 文字（Blender の刻印・「インフレ」の文字にも使用） |
| bittyくん 3D（bitty3d/front-happy・front-idle） | 共通素材（packages/ui/assets/bitty3d） | オリジナル | packages/ui | おしまい画面 |
| 効果音 | packages/ui の合成音 | — | `ctx.audio.sfx` | 全部 |
