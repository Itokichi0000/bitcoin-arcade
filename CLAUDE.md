# CLAUDE.md — ビットコインゲームセンター

キオスクやブラウザで遊べるミニゲーム群。大人から子どもまで、見た瞬間にルールがわかることを優先する。
設定に応じて Lightning でプレイ料金などを受け取れる。

## 必ず守ること

- **自分の担当フォルダ以外を変更しない。** ゲーム担当は `games/<自分のid>/` だけ。`packages/` や `server/` を変えたいときは、変更内容を `games/<id>/NOTES.md` に書いて統括に依頼する
- ゲームは `docs/00_全体設計.md` の **GameModule インターフェース** を必ず守る。シェルから読み込めないゲームは本番で使えない
- 決済は **必ず `ctx.pay`（区切りで払う）か `ctx.spectator`（観客が払う）経由**。後から支払いの場面を足すときも同じ。ゲームの中でbarkdやNWCを直接呼ばない、自前のQRを出さない。秘密情報（トークン、NWC接続文字列）をフロントに置かない
- すべてのゲームは `pause()` / `resume()` で進行を完全に止められる作りにする。支払いQRを出す前は必ず `pause()`
- 運任せの有料アイテム（ガチャ・くじ）とチャージ式のゲーム内コインは作らない
- 開発中は決済を **mockモード** で動かす（`VITE_PAY_MODE=mock`）。本物の決済は統合フェーズで切り替える
- 名前・キャラクター・音・画面は **すべてオリジナル**。既存の商用ゲームの名前、キャラ、効果音、ステージ構成を真似しない。遊び方（ジャンル）を参考にするのはOK
- 素材は無料で使えるものだけ（ライセンスを `games/<id>/CREDITS.md` に記録）。推奨：Kenney（CC0）、OpenGameArtのCC0素材、フォントはDotGothic16 / M PLUS Rounded 1c（OFL）
- 参加者が払ったsatsを賞金に回す仕組みは作らない。景品は運営が別に出す
- カメラ映像は保存も送信もしない。パソコンの中で処理するだけ

## 技術

- TypeScript + Vite、npm workspaces のモノレポ
- 2Dゲーム：Phaser 3 ／ 3Dゲーム：Three.js ／ カメラ：@mediapipe/tasks-vision
- 決済サーバー：Node.js（Fastify + WebSocket）。barkd REST（第一候補）と NWC（@getalby/sdk）とmockを切り替え可能
- 本番はChromeの全画面（キオスク）で動かす。画面は1920×1080を基準に、どの解像度でも全体が収まるようにスケールする

## ゲーム共通の体験ルール

- 1プレイは1〜2分で必ず終わる。放置されたら30秒でタイトルに戻る
- 操作説明は画面に絵で出す（文字は最小限、ひらがな多め、大きく）
- 終了時にスコアを `ctx.ranking.submit()` に送る。ハイスコア上位は運営が景品を渡す
- 効果音は必須、BGMは音量控えめ（会場がうるさいので効果音を大きめに）

## よく使うコマンド

- `npm install` → `npm run fetch:models` … 最初に1回（worktree を作ったときも）。fetch:models はカメラ用のMediaPipeモデルを `apps/shell/public/mediapipe/` に置く
- `npm run dev` … シェル＋全ゲームを起動（ブラウザ内mock決済・サーバー不要）→ http://localhost:5173 、管理画面は /admin.html
- `npm run dev:server` … 決済サーバー起動（127.0.0.1:8787）
- `npm run dev:all` … 決済サーバー＋シェル（サーバー経由の決済。統合フェーズ用）
- `npm run build` … 本番ビルド（`apps/shell/dist`。決済サーバーが配信する。決済は既定でサーバー経由。mock でビルドするときは `npm run build:mock`）
- `npm run booth` … キオスク起動（チェック → ビルド → 決済サーバー → Chrome）。手順は `README.md`
- `npm test` … 型チェック＋適合テスト（全ゲームが GameModule を満たすか）＋サーバーのテスト

## フェーズ0で決まった実装上の約束

- Phaser・Three.js・ゲーム本体は `mount()` の中で動的 import する（トップで import しない。メニュー表示と `npm test` を軽くするため）。雛形 `games/_template` がその形
- `pause()` / `resume()` は何度続けて呼ばれても安全に（シェルも支払いQRの前後で呼ぶ）。止まっている間も `ctx.input` のイベントは届くので、ゲーム側で無視する
- 金額は表示も支払いも `meta.pricing` から読む。管理画面の上書きはシェルが `meta.pricing` に書き戻す
- `ctx.ranking.submit()` は、ハイスコアならシェルの名前入力が終わってから resolve する。その後 `ctx.exit()` を呼ぶ
- 放置30秒でタイトルに戻すのはシェルが全ゲーム共通で行う（カメラの前に人がいる間は放置とみなさない）
- 音は `ctx.audio.sfx(name)`。共通の効果音名：ok, cancel, move, paid, coin, score, jump, hit, explode, countdown, go, gameover, highscore（`packages/ui` で合成。素材不要）。独自の音は `registerSound(name, url)`（`@bg/ui`）で登録して同じ名前で鳴らす
- スタッフ操作：F8 一時停止／再開、F9 支払いを完了扱い、Esc 長押し（1秒）でメニュー、P でテスト支払い（mockのみ）
