# ビットコインゲームセンター

ミニゲーム13本、対戦スコア、管理画面、Lightning 決済をまとめたゲームコレクションです。

## 中身

| ファイル | 内容 | 誰が読む |
| --- | --- | --- |
| `CLAUDE.md` | 全セッション共通のルール（触ってよい範囲、技術、禁止事項） | すべてのClaude Codeセッション |
| `docs/00_全体設計.md` | 構成図、フォルダ構成、ゲームと共通部分の約束事（インターフェース） | 全員 |
| `docs/01_決済.md` | Bark（barkd / NWC）でのプレイ料金・コンティニューの仕組み | 決済担当セッション、全ゲーム |
| `docs/02_シェルと共通UI.md` | ゲーム選択メニュー、ランキング、支払いQR画面、管理画面 | 土台担当セッション |
| `docs/03_カメラ.md` | MediaPipeで体・手を読み取る共通モジュール | カメラゲーム担当 |
| `docs/games/*.md` | ゲーム1本ずつの仕様書（MVPと追加要素） | 各ゲーム担当セッション |

## 動かし方

```bash
npm install
npm run fetch:models   # カメラ用モデル（最初に1回）
npm run dev            # http://localhost:5173 （mock決済、サーバー不要）
npm test               # 型チェック＋適合テスト
```

- 管理画面：http://localhost:5173/admin.html
- サーバー経由の決済で試す：`npm run dev:all`（決済サーバー＋シェル）
- キオスク起動は `server/.env.example` を参考にローカルの `server/.env` を用意し、`npm run booth` を実行します。管理画面から使用するゲームと料金を設定できます。
- プレイとコンティニューの初期料金は無料です。観客向けの有料アイテム、景品、交換案内は管理画面で設定できます。
- 配布用の静的ファイルは `npm run build:web` で `apps/shell/dist-web` に生成します。
- 新しいゲームは `games/_template` をコピーして作る（使い方は `games/_template/README.md`）。`games/_sample` は流れの確認用で、開発中だけメニューに出る

## 構成

| 場所 | 中身 |
| --- | --- |
| `packages/types` | GameModule / GameContext などの約束事、サーバーとのデータの形 |
| `packages/pay-client` | 決済・ランキングのクライアント（ブラウザ内mock／サーバー） |
| `packages/ui` | 色・フォント・効果音（Web Audio合成）・共通部品 |
| `packages/input` | キーボード／ゲームパッド2台の共通入力 |
| `packages/camera` | MediaPipe（ジャンプ検出・手の位置） |
| `apps/shell` | メニュー、支払いQR、名前入力、ランキング、デモ画面、管理画面 |
| `server` | 決済サーバー（Fastify + WebSocket、mock／barkd／NWC） |
| `games/_sample` | 流れの確認用サンプル |
| `games/_template` | ゲームの雛形（Phaser 3） |
| `tests` | 適合テスト・シェルの部品のテスト |
