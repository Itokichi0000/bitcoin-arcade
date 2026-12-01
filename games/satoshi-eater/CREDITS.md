# 素材のクレジット

外部の素材は使っていない。

| 素材 | 作者 | ライセンス | 入手元URL | 使った場所 |
| --- | --- | --- | --- | --- |
| 迷路、ネオン管の壁、インフレおばけ、sats・₿ コイン・模様のマスの絵 | 自作（Blender で手続き的にモデリングしてプリレンダー。art/build.py → src/assets/*.webp） | — | — | ゲーム全体 |
| 光・火花・₿ の輪 | 自作（Canvas 2D でコードから描画） | — | — | 演出 |
| bittyくん | 共通素材（packages/ui の bittyUrl） | 共通素材の CREDITS.md を参照 | — | プレイヤー |
| 効果音（食べる音のメロディー、₿、おばけを食べる、つかまる、クリア、よーい、ラストスパート など） | 自作（src/sound.ts で波形を計算して WAV にし registerSound で登録） | — | — | 効果音 |
| 一部の効果音（go / paid / gameover など） | packages/ui の合成音（ctx.audio.sfx） | — | — | 効果音 |
| フォント DotGothic16 / M PLUS Rounded 1c | @fontsource（packages/ui） | OFL | — | 文字 |
