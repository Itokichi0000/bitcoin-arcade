# 素材のクレジット

外部の素材は使っていない。

| 素材 | 作者 | ライセンス | 入手元 | 使った場所 |
| --- | --- | --- | --- | --- |
| 敵・コイン・月・ビル街の絵 | 自作（Blender で手続き的に作ってプリレンダー、`art/build.py` → `src/assets/*.webp`） | — | — | 全体 |
| ビッティの体・手袋・くつ・毛のあし | 自作（リポジトリ共通の `tools/blender/bitty.py` の作り方で描き出し、`art/bitty_parts.py`） | リポジトリの規定どおり | — | 自分の体・あそびかた・結果 |
| 空・床・ハート・粒など | 自作（Canvas2D で実行時に生成、`src/art.ts`） | — | — | 全体 |
| 効果音 | 自作（WebAudio で合成、`src/sfx.ts`）＋ `@bg/ui` の共通効果音 | — | — | 全体 |
| フォント DotGothic16 / M PLUS Rounded 1c | `@bg/ui` 経由 | OFL | — | 文字 |
