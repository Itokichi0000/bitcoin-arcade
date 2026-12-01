# よけろ！ビッティ（bitty-dodge）

カメラの まえで からだを うごかして、とんでくる「わるいもの」を よけるゲーム（1ぷん15びょう）。

- 画面の ビッティ（もふもふ）が じぶんの からだ。よこに うごく・しゃがむ・ジャンプ で よける
- インフレの ひのたま（上から）／さぎメールの かみひこうき（よこ・あたまの高さ → しゃがむ）／たかい てすうりょうの いわ（よこ・足もと → ジャンプ）
- ₿コインは 手で タッチして とる。ハート3つ。さいごの15びょうは「インフレの あらし」
- キーボード：← → いどう、↓ しゃがむ、スペース ジャンプ

## ファイル

- `src/gesture.ts` … カメラの骨格 → 体の位置・しゃがみ・ジャンプ・手（Phaser なしの純粋関数）
- `src/avatar.ts` … ビッティの体の形・当たり判定・コイン判定（純粋関数）
- `src/scene.ts` … ゲーム本体、`src/art.ts` … テクスチャ（プリレンダーの絵を同じ大きさに＋Canvas で描く空・床・粒）、`src/sfx.ts` … 効果音（WebAudio で合成）
- `art/build.py` … Blender で敵・コイン・月・ビル街を作って `src/assets/*.webp` に描き出す
- `art/bitty_parts.py` … 共通の `tools/blender/bitty.py` の作り方で、ビッティの体（ふつう・にっこり・いたい）・手袋・くつ・毛のあしを描き出す
  - 実行：`nice -n 10 /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python games/bitty-dodge/art/build.py`（`bitty_parts.py` も同じ。`--preview` で試し撮り）
- `src/config.ts` … 調整値まとめ
- `src/synth-pose.ts` … 開発用の合成フレーム（本番ビルドには入らない）

## 確認

- `node games/bitty-dodge/scripts/gesture-check.ts` … 身振り判定・当たり判定のテスト（大人／遠くの子ども）
- 開発時だけ `window.__dodgeGesture.feed({ cx, sw, crouch, rise, l, r })` で合成フレームを流せる
