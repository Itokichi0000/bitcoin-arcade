# ゲームの雛形（Phaser 3）

## 使い方

```bash
cp -R games/_template games/<id>
```

1. `games/<id>/package.json` の `name` を `@bg/game-<id>` に変える
2. `src/index.ts` の `meta` を仕様書（`docs/games/<id>.md`）どおりに書き換える。**`meta.id` はフォルダ名と同じ**
3. `src/thumb.svg` をメニュー用の画像（16:9）に差し替える
4. `src/scene.ts` にゲームを書く
5. `npm install`（リポジトリの直下で。新しいワークスペースを登録するため）→ `npm run dev` で http://localhost:5173 のメニューに出る

## 雛形に入っているもの

- `mount()` で Phaser を動的 import して起動、1920×1080 基準で画面に収まるようにスケール
- `pause()`/`resume()`：Phaser のループごと止める（更新・物理・タイマー・tween）。何度呼んでも安全
- `isPaused()`：`ctx.input` のイベントは止まっていても届くので、これで無視する
- 操作説明（3秒）→ プレイ → ゲームオーバー → コンティニュー？（10秒）→ `ctx.ranking.submit()` → `ctx.exit()`
- アイテム購入とコンティニューの支払い（`pause()` → `ctx.pay.request()` → 付与 → `resume()`）
- 金額は `meta.pricing` から読んで表示

## 3Dゲーム（Three.js）の場合

同じ形で、`mount()` の中で `await import('three')` してレンダラーを `container` に入れる。`pause()` で `requestAnimationFrame` のループと時計を止め、`unmount()` で `renderer.dispose()` とイベント解除をする。

## 確認

- `npm test` が通る
- メニューから起動 → 支払い（P でテスト支払い）→ プレイ → F8 で止まる → コンティニュー → 名前入力 → メニュー、が通る
