以下は、`docs/chat_v2/03_implementation_plan.md` にそのまま保存できる実装手順書の案です。ソースコードは掲載せず、レビュー済みの要件定義書（`01_requirements.md`）と設計書（`02_design.md`）に基づき、工程 A〜E の 1 工程ずつ実行できる手順、対応する REQ / DES、分割対象ファイル、作業内容、確認手順、期待結果、失敗時の確認箇所をまとめています。

---

# 実装手順書：リアルタイムチャット V2（パスワード付きルーム機能）

## 0. 実装の前提と確認済みリソース

本手順書は、`01_requirements.md` および `02_design.md` に基づき、既存アプリケーションを破壊せずにチャット V2 を段階的に実装・検証するための実行計画である。

### 確認済みの既存リソース・スクリプト・環境変数

| 項目 | 確認済みの内容 | 備考・未確認事項 |
| --- | --- | --- |
| **作業ブランチ** | 現在の `main` ブランチから V2 用の作業ブランチ（例：`feat/chat-v2`）を作成して作業する。 | リモート上の既存ブランチ命名規則は `git branch -a` で**要確認**。 |
| **既存エントリ・共通基盤** | `index.ts`（起動・ルーター登録）、`api/index.ts`（Vercel 用エントリ）、`src/server.ts`（`httpServer` と Socket.IO 初期化）、`src/app.ts`（Express 設定）、`db.ts`（Neon DB 接続）、`vercel.json`、`package.json`、`tsconfig.json`。 | `db.ts` の配置場所（ルート直下または `src/` 配下）およびトランザクション用クライアント取得メソッドの有無は実装前に**要確認**。 |
| **既存 V1 チャット関連** | `src/apps/chat/chatController.ts`、`src/apps/chat/chatModel.ts`、`src/apps/chat/chatRouter.ts`、`src/apps/chat/chatSocket.ts`、`views/chat/index.ejs`。 | V1 で使用している Socket.IO イベント名との非干渉を保つため、V2 は専用名前空間 `/chat-v2` を使用する。 |
| **起動・ビルドスクリプト** | 開発起動は `npm run dev`（または `package.json` 定義の起動スクリプト）、依存導入は `npm install`。 | TypeScript ビルド（`npm run build`）や型チェック（`tsc --noEmit`）の定義名は `package.json` の `scripts` 欄で**要確認**。 |
| **環境変数** | `DATABASE_URL`（Neon 接続文字列）。Vercel 上で `VERCEL` 環境変数が自動付与される。 | 複数インスタンス間配信に Redis Adapter を導入する場合の接続環境変数名（`REDIS_URL` 等）は検証環境の準備時に**要確認**。 |

---

## 工程 A：V1 の動作確認、検証用環境の準備、V2 骨格作成と一覧・作成・5部屋上限の実装

### 1. 対応する要件・設計 ID

* **対応要件**: `REQ-CHAT-V2-001`, `REQ-CHAT-V2-002`, `REQ-CHAT-V2-008`, `REQ-CHAT-V2-009`
* **対応設計**: `DES-CHAT-V2-001`, `DES-CHAT-V2-002`, `DES-CHAT-V2-003`, `DES-CHAT-V2-007`

### 2. 対象ファイル（新規作成・変更・分割構成）

| 区分 | ファイルパス | 役割・分割責務 |
| --- | --- | --- |
| **新規（DB定義）** | `sql/chat_v2/001_create_chat_v2_tables.sql`（管理用DDL） | `chat_v2_rooms`、`chat_v2_seats`、`chat_v2_messages` および部分ユニークインデックスの作成定義。 |
| **新規（Model）** | `src/apps/chat_v2/models/roomModel.ts` | `chat_v2_rooms` に対する開催中一覧取得、トランザクション・アドバイザリロック付き件数確認、新規レコード挿入、期限切れ論理終了更新。 |
| **新規（Service）** | `src/apps/chat_v2/services/roomService.ts` | ルーム名・パスワード・維持時間（1〜60分整数）の検証、終了時刻計算、パスワードハッシュ化、開催中 5 部屋上限と同名禁止判定。 |
| **新規（Controller / Route）** | `src/apps/chat_v2/controllers/chatV2Controller.ts` |  |



`src/apps/chat_v2/routes/chatV2Router.ts` | `GET /chat/v2/`（画面表示）、`GET /chat/v2/api/rooms`（一覧取得）、`POST /chat/v2/api/rooms`（新規作成）の受付と応答。 |
| **新規（View）** | `views/chat/v2/index.ejs` | V2 ルーム一覧表示領域、新規作成フォーム（ルーム名・パスワード・維持時間）、エラー表示領域、入室用モーダル枠の HTML 構造。 |
| **新規（ブラウザJS）** | `public/js/chat_v2/apiClient.js`



`public/js/chat_v2/roomListView.js`



`public/js/chat_v2/main.js` | `apiClient.js`（一覧・作成 API 通信）、`roomListView.js`（一覧 DOM 描画・フォーム入力収集・エスケープ描画）、`main.js`（初期起動と一覧更新制御）。 |
| **変更** | `src/app.ts` | `/chat/v2` ルーターのマウント追加（既存ルートより前、404 ハンドラより前に配置）。 |

### 3. 作業内容

1. **作業ブランチの作成と V1 ベースライン確認**: `main` から作業ブランチを作成し、`npm run dev` でローカルサーバーを起動して既存の `/chat`（V1 全体チャット）の送受信と履歴表示が正常に動くことを確認する。
2. **検証用 Neon テーブルの構築**: Neon の SQL Editor にて、`chat_v2_rooms`、`chat_v2_seats`、`chat_v2_messages` の 3 テーブルおよび部分ユニークインデックスを作成する（既存の `chat_messages` は変更しない）。
3. **V2 ディレクトリ骨格と一覧・作成機能の実装**:
* `src/apps/chat_v2/` 配下に `routes`、`controllers`、`services`、`models`、`sockets` ディレクトリを作成する。
* `roomModel.ts` にアドバイザリロックを用いた開催中カウント（`closed_at IS NULL AND expires_at > NOW()`）と作成処理を実装する。
* `roomService.ts` にバリデーション（空欄・空白のみ拒否、維持時間 1〜60 分整数判定、同名ルームチェック）とパスワードのソルト付きハッシュ化処理を実装する。
* `views/chat/v2/index.ejs` とブラウザ側 JS（`apiClient.js`, `roomListView.js`, `main.js`）を作成し、`/chat/v2/` で一覧表示と新規作成ができるようにする。



### 4. 確認手順と期待結果

| 確認手順 | 観察できる期待結果 |
| --- | --- |
| 1. ブラウザで `http://localhost:3000/chat/v2/` を開く。 | V2 の一覧・作成画面が表示され、コンソールエラーや 404 エラーが発生しないこと。 |
| 2. ルーム名・パスワード空欄、維持時間 `0`・`61`・`10.5` で作成ボタンを押す。 | 作成が拒否され、画面上にエラー理由が表示されること。 |
| 3. 有効な値（例：維持時間 `1` 分および `30` 分）で作成し、別ブラウザで `/chat/v2/` を開く。 | 作成されたルーム名と確定終了時刻が両ブラウザの一覧に表示され、レスポンスや HTML にパスワードが含まれないこと。 |
| 4. 合計 5 部屋まで作成し、6 部屋目の作成を試みる（および 4 部屋から 2 タブ同時作成を試みる）。 | 5 部屋まで作成でき、6 部屋目（および同時作成の片方）は上限エラーとして拒否されること。 |
| 5. 維持時間 `1` 分で作ったルームの終了時刻経過後に一覧を再取得する。 | 期限切れルームが一覧から除外され、空いた枠で新しいルームを作成できること。 |
| 6. `/chat`（V1）を開き、V2 で 5 部屋作成済みの状態でも V1 の送受信ができるか確認する。 | V1 の会話・履歴が正常に動作し、V2 の 5 部屋カウントに影響を与えないこと。 |

### 5. 失敗時に確認する場所

* **画面が 404 になる場合**: `src/app.ts` における `/chat/v2` ルーターの登録位置（404 ミドルウェアより後ろになっていないか）および `chatV2Router.ts` のパス定義。
* **DB 接続・SQL エラーが出る場合**: `.env` の `DATABASE_URL`、Neon 上のテーブル名・カラム名スペル、`db.ts` からの接続インポートパス。
* **5 部屋を超えて作成できてしまう場合**: `roomModel.ts` のトランザクション開始・コミット範囲と、開催中条件（`closed_at IS NULL AND expires_at > NOW()`）の SQL 条件。

---

## 工程 B：パスワード照合、席の確保・解放、満席時の表示の実装

### 1. 対応する要件・設計 ID

* **対応要件**: `REQ-CHAT-V2-003`, `REQ-CHAT-V2-004`, `REQ-CHAT-V2-009`
* **対応設計**: `DES-CHAT-V2-002`, `DES-CHAT-V2-003`, `DES-CHAT-V2-006`, `DES-CHAT-V2-007`

### 2. 対象ファイル（新規作成・変更・分割構成）

| 区分 | ファイルパス | 役割・分割責務 |
| --- | --- | --- |
| **新規（Model）** | `src/apps/chat_v2/models/seatModel.ts` | ルーム行の `FOR UPDATE` ロック、占有中席数取得、空き席番号（1〜5）の割当挿入、席トークン検証、明示退出時の `released_at` 更新。 |
| **新規（Service）** | `src/apps/chat_v2/services/seatService.ts` | パスワード照合連携後の 5 席上限判定、ランダム `seatToken` 発行とハッシュ化、満席エラー制御、明示退出による席解放業務ロジック。 |
| **新規（ブラウザJS）** | `public/js/chat_v2/chatRoomView.js` | ルーム内チャット画面のヘッダ（ルーム名・席番号・残り時間）表示、退出ボタンの DOM 操作と画面切替表示。 |
| **変更（Service / Model）** | `src/apps/chat_v2/services/roomService.ts` |  |



`src/apps/chat_v2/models/roomModel.ts` | パスワード照合メソッド（`timingSafeEqual`）、連続失敗回数による試行制限（5回失敗で30秒ロック）、一覧への現在の占有席数付与。 |
| **変更（Controller / Route）** | `src/apps/chat_v2/controllers/chatV2Controller.ts`



`src/apps/chat_v2/routes/chatV2Router.ts` | `POST /chat/v2/api/rooms/:roomId/join`（入室申込）および `POST /chat/v2/api/rooms/:roomId/leave`（明示退出）の追加。 |
| **変更（View / ブラウザJS）** | `views/chat/v2/index.ejs`



`public/js/chat_v2/apiClient.js`



`public/js/chat_v2/roomListView.js`



`public/js/chat_v2/main.js` | ルーム選択時のパスワード入力フォーム、入室後のチャット画面表示切替、`sessionStorage` への `{ roomId, seatToken, seatNumber }` 保存、退出時の破棄と一覧復帰。 |

### 3. 作業内容

1. **パスワード照合と試行制限の実装**: `roomService.ts` にパスワード一致検証と失敗カウンタ制限を実装し、未入力・不一致・連続失敗時は入室を拒否する。
2. **排他制御付き 5 席確保・解放の実装**: `seatModel.ts` と `seatService.ts` にて、対象ルーム行ロック下で占有席数を数え、空き番号（1〜5）を割り当てて `seatToken` を発行する入室処理、および `released_at = NOW()` を設定する退出処理を実装する。
3. **フロントエンド入室・退出フローの実装**: `roomListView.js` からパスワードを送信して入室成功時に `sessionStorage` へトークンを保存し、`chatRoomView.js` へ切り替える。退出ボタン押下時は退出 API 実行後に `sessionStorage` を消去して一覧へ戻る。

### 4. 確認手順と期待結果

| 確認手順 | 観察できる期待結果 |
| --- | --- |
| 1. 一覧からルームを選び、パスワード未入力または誤ったパスワードで入室を押す。 | 入室が拒否されエラーメッセージが表示されること。また連続 5 回失敗時に一時ロック案内が出ること。 |
| 2. 正しいパスワードで入室する。 | ルーム内画面へ切り替わり、割り当てられた席番号（1〜5）が表示されること。URL やログにパスワードやトークンが出ていないこと。 |
| 3. 別タブ・別ブラウザで同じルームに 4 席まで入室させ、残り 1 席の状態で 2 タブ同時に入室ボタンを押す。 | 排他制御により片方のみが 5 席目として入室成功し、もう片方は「満席のため入室できません」と表示されること。 |
| 4. 満席状態で入室中の 1 タブが「退出」ボタンを押す。 | 一覧画面へ戻り、空席が 1 つ増え、待機していた別タブから新たに入室できるようになること。 |

### 5. 失敗時に確認する場所

* **正しいパスワードでも不一致になる場合**: `roomService.ts` における作成時のハッシュ化フォーマット（ソルトとハッシュの結合区切り文字）と、照合時の分解・エンコーディング（`hex` / `base64`）の一致。
* **同時入室で 6 席目が作られる場合**: `seatModel.ts` でトランザクション内の `SELECT ... FOR UPDATE` が対象ルーム行にかかっているか、および `chat_v2_seats` の部分ユニークインデックス（`WHERE released_at IS NULL`）が有効になっているか。
* **退出後も満席のままになる場合**: `apiClient.js` が退出 API のリクエストヘッダ（`X-Seat-Token`）を正しく送信しているか、`seatModel.ts` の `WHERE` 条件がハッシュ値で一致しているか。

---

## 工程 C：ルームごとの履歴・投稿保存・新着配信、ルーム移動の実装

### 1. 対応する要件・設計 ID

* **対応要件**: `REQ-CHAT-V2-003`, `REQ-CHAT-V2-005`, `REQ-CHAT-V2-009`
* **対応設計**: `DES-CHAT-V2-001`, `DES-CHAT-V2-002`, `DES-CHAT-V2-005`, `DES-CHAT-V2-006`, `DES-CHAT-V2-007`

### 2. 対象ファイル（新規作成・変更・分割構成）

| 区分 | ファイルパス | 役割・分割責務 |
| --- | --- | --- |
| **新規（Model）** | `src/apps/chat_v2/models/messageModel.ts` | `chat_v2_messages` へのメッセージ挿入（確定 ID・時刻返却）および最新 20 件取得（取得後古い順に整列）。 |
| **新規（Service）** | `src/apps/chat_v2/services/messageService.ts` | 履歴取得・投稿双方での入室資格検証（席有効＋ルーム開催中）、本文・送信者名バリデーション、DB 保存実行。 |
| **新規（Socket）** | `src/apps/chat_v2/sockets/chatV2Socket.ts` | Socket.IO `/chat-v2` 名前空間での接続時席認証、`socket.join("room:" + roomId)`、`chat:v2:send` 受信後の保存・ルーム限定配信。 |
| **新規（ブラウザJS）** | `public/js/chat_v2/socketClient.js` | `/chat-v2` 名前空間への接続、送信イベント発行、新着メッセージ・エラー受信ハンドラ管理。 |
| **変更** | `src/server.ts` |  |



`src/apps/chat_v2/controllers/chatV2Controller.ts`



`src/apps/chat_v2/routes/chatV2Router.ts`



`views/chat/v2/index.ejs`



`public/js/chat_v2/apiClient.js`



`public/js/chat_v2/chatRoomView.js`



`public/js/chat_v2/main.js` | `src/server.ts` への `chatV2Socket` 登録、`GET /chat/v2/api/rooms/:roomId/messages` 追加、履歴領域と新着領域の分離描画、XSS エスケープ描画、ルーム移動時の状態クリア。 |

### 3. 作業内容

1. **履歴取得 API と資格検証の実装**: `messageModel.ts` と `messageService.ts` を作成し、有効な `X-Seat-Token` を持つ参加者のみが対象ルームの最新 20 件を古い順で取得できるようにする（未入室・不正トークンは HTTP 403 で拒否）。
2. **Socket.IO `/chat-v2` 名前空間と保存後配信の実装**: `chatV2Socket.ts` を作成し、接続時に `seatService` でトークンを検証して該当ルームへ `join` させる。投稿イベント受信時は `messageService` で DB 保存が完了した直後にのみ、同一ルーム全員へ配信する。
3. **履歴・新着の分離描画とルーム移動処理の実装**: `chatRoomView.js` に過去履歴エリアと新着エリアを分けて描画する機能（必ず `textContent` でエスケープ）を実装する。別ルームへ移動する際は、旧ルーム退出・ソケット切断・旧 DOM および記憶状態の完全リセットを行ってから新ルームへ入室する。

### 4. 確認手順と期待結果

| 確認手順 | 観察できる期待結果 |
| --- | --- |
| 1. 入室せずに直接 `GET /chat/v2/api/rooms/:roomId/messages` を叩く（または不正トークンで送信する）。 | 履歴データは返却されず、認証エラー（403）として拒否されること。 |
| 2. 同じルームに 2 タブで入室し、一方からメッセージを送信する（`<script>alert(1)</script>` 等の HTML 文字列も含める）。 | DB 保存後に両タブの新着領域へ 1 件ずつ即座に表示され、スクリプトが実行されず文字列のまま表示されること。 |
| 3. 別のルーム（ルーム B）を開いているタブに、ルーム A のメッセージが届かないことを確認する。 | ルーム A の投稿はルーム B には一切表示されないこと。 |
| 4. ルーム A に 25 件投稿した状態で新規タブからルーム A に入室する。 | 入室時の履歴領域に最新 20 件（6件目〜25件目）が古い順（昇順）に表示されること。 |
| 5. ルーム A から退出して一覧へ戻り、ルーム B へ入室する。 | ルーム A の履歴・新着は画面から消え、ルーム B の履歴と新着のみが表示されること。 |

### 5. 失敗時に確認する場所

* **Socket.IO が接続できない場合**: `src/server.ts` で `chatV2Socket` が初期化されているか、クライアント側の接続先名前空間（`/chat-v2`）とサーバー側の定義が一致しているか。
* **送信しても自分または相手に届かない場合**: `chatV2Socket.ts` の `socket.join` で指定したルームキー文字列と、`io.of("/chat-v2").to(...)` のルームキー文字列が完全一致しているか。
* **履歴の並び順が逆（新しい順）になっている場合**: `messageModel.ts` で `ORDER BY id DESC LIMIT 20` 取得後に昇順（`id ASC`）へ並べ替えているか。

---

## 工程 D：切断中の席保持、再接続、ルーム終了時の席と枠の解放、履歴と新着の重複除去の実装

### 1. 対応する要件・設計 ID

* **対応要件**: `REQ-CHAT-V2-002`, `REQ-CHAT-V2-004`, `REQ-CHAT-V2-005`, `REQ-CHAT-V2-006`, `REQ-CHAT-V2-009`
* **対応設計**: `DES-CHAT-V2-002`, `DES-CHAT-V2-003`, `DES-CHAT-V2-005`, `DES-CHAT-V2-007`

### 2. 対象ファイル（新規作成・変更・分割構成）

| 区分 | ファイルパス | 役割・分割責務 |
| --- | --- | --- |
| **変更（Model / Service）** | `src/apps/chat_v2/models/seatModel.ts` |  |



`src/apps/chat_v2/services/seatService.ts`



`src/apps/chat_v2/models/roomModel.ts`



`src/apps/chat_v2/services/roomService.ts` | 有効トークンによる再入室検証（新規席を作らず既存席の `last_seen_at` のみ更新）、ルーム終了時の全残席一括解放（`released_at = NOW()`）、検証用ルーム強制終了処理。 |
| **変更（Controller / Route / Socket）** | `src/apps/chat_v2/controllers/chatV2Controller.ts`



`src/apps/chat_v2/routes/chatV2Router.ts`



`src/apps/chat_v2/sockets/chatV2Socket.ts` | `POST /chat/v2/api/rooms/:roomId/rejoin`（再入室確認 API）追加、`disconnect` 時に DB の席を解放しない制御、ルーム終了検知時の終了通知イベント配信。 |
| **変更（ブラウザJS）** | `public/js/chat_v2/main.js`



`public/js/chat_v2/apiClient.js`



`public/js/chat_v2/socketClient.js`



`public/js/chat_v2/chatRoomView.js` | ページ読込時の `sessionStorage` 検知と自動再入室、切断中の送信フォーム無効化、再接続時の履歴再取得、`Set`（`renderedMessageIds`）による履歴・新着の重複除去、ルーム終了検知時の操作停止と一覧誘導。 |

### 3. 作業内容

1. **切断中の席保持と再入室処理の実装**: Socket.IO の `disconnect` では DB の `released_at` を更新せず席を保持する。タブのリロードやネットワーク復帰時は `sessionStorage` のトークンで `POST /rejoin` を呼び出し、有効な席と開催中ルームであれば同じ席番号のまま復帰・履歴再読み込みを行う（席数を二重に増やさない）。
2. **履歴と新着の重複除去の実装**: `chatRoomView.js` に描画済みメッセージ ID を管理する `Set` を導入し、初期履歴・再接続時の再取得履歴・リアルタイム新着イベントが交錯しても同一 ID のメッセージが二重描画されないようにする。
3. **ルーム終了時の席・枠一括解放と画面停止の実装**: 終了時刻経過（および検証用の終了操作）時に `closed_at` 更新と未解放席の一括解放を行い、入室中の画面では送信フォーム無効化・再入室不可・終了メッセージ表示を行う。

### 4. 確認手順と期待結果

| 確認手順 | 観察できる期待結果 |
| --- | --- |
| 1. ルーム入室中にブラウザ開発者ツールでネットワークをオフライン（切断）にする。 | 画面ステータスが切断中になり、メッセージの投稿ボタンが無効化されて送信できないこと。別タブの一覧でも占有席数が減っていないこと。 |
| 2. 開催時間内にネットワークをオンラインへ戻す、またはページをリロード（F5）する。 | パスワード再入力なしで同じ席番号のまま自動復帰し、切断中に他者が送ったメッセージを含む最新履歴が再読み込みされ、席数が二重にカウントされないこと。 |
| 3. 履歴取得と新着受信を連続発生させた状態でメッセージ一覧を確認する。 | 同じメッセージが 2 重に表示されないこと。 |
| 4. ルームの終了時刻を過ぎたあと（または終了操作後）にメッセージ送信やリロードによる再入室を試みる。 | 投稿・新着受信・再入室がいずれも停止・拒否され、終了した旨の案内が表示され、一覧の部屋枠と席がすべて解放されていること。 |

### 5. 失敗時に確認する場所

* **リロード後に席数が 1 つ増えてしまう場合**: `main.js` の初期処理で `POST /rejoin` ではなく新規 `POST /join` を呼んでいないか、`seatModel.ts` の再入室処理が `UPDATE` のみで `INSERT` していないか。
* **タブを閉じたあと新規タブで勝手に入室できてしまう場合**: トークン保存先に `localStorage` ではなくタブ単位の `sessionStorage` を使っているか。
* **再接続時に同じメッセージが 2 件表示される場合**: `chatRoomView.js` の重複除去 `Set` に登録するキーの型（数値 `number` と文字列 `string` の不一致）が履歴 API と Socket イベントで揃っているか。

---

## 工程 E：Vercel プレビューデプロイ、インスタンス間通信、回帰確認

### 1. 対応する要件・設計 ID

* **対応要件**: `REQ-CHAT-V2-007`, `REQ-CHAT-V2-008`
* **対応設計**: `DES-CHAT-V2-001`, `DES-CHAT-V2-004`

### 2. 対象ファイル（新規作成・変更・確認対象）

| 区分 | ファイルパス | 役割・確認内容 |
| --- | --- | --- |
| **変更（依存・サーバー）** | `package.json` |  |



`src/server.ts` | 複数インスタンス間配信用アダプタ（`@socket.io/redis-adapter` 等）の導入と、`REDIS_URL` 設定時のアタッチ処理および障害時エラーハンドリング。 |
| **確認（デプロイ設定）** | `vercel.json`



`api/index.ts` | 全リクエスト（`/chat/v2/*` および `/socket.io/*`）が `api/index.ts` 経由で `httpServer` へルーティングされる構成の維持確認。 |
| **確認（回帰対象）** | `src/apps/chat/*`



`views/chat/index.ejs`



既存 TOP / TODO / AI 質問 / 404 ルート | V2 追加によるルーティング干渉・ビルドエラー・Socket 名前空間衝突がないことの確認。 |

### 3. 作業内容

1. **インスタンス間配信アダプタと障害耐性の組み込み**: `src/server.ts` にて Redis Adapter の接続設定とエラー捕捉（DB・Redis 障害時にプロセスを落とさず画面へ案内を返す処理）を組み込み、ローカルで TypeScript ビルドがエラーなく通ることを確認する。
2. **Vercel プレビュー環境の設定とデプロイ**:
* Vercel ダッシュボードにて **Fluid compute が Enabled** になっていること、および Preview 環境変数に `DATABASE_URL`（と `REDIS_URL`）が登録されていることを確認する。
* 作業ブランチを GitHub へプッシュし、発行された Vercel プレビュー URL にアクセスする。


3. **複数ブラウザ・複数インスタンス検証および既存機能回帰テスト**: プレビュー URL 上で V2 の全シナリオおよび既存全機能の動作確認を実施する。

### 4. 確認手順と期待結果

| 確認手順 | 観察できる期待結果 |
| --- | --- |
| 1. プレビュー URL の `/chat/v2/` を PC ブラウザとスマートフォン（または別ブラウザ）の複数セッションで同時に開く。 | WebSocket（または Polling フォールバック）で接続が完了し、インスタンスをまたいでも開催中 5 部屋・各 5 席の上限が厳密に守られること。 |
| 2. 異なる端末・ブラウザ間で同一ルームに入室し、メッセージを相互送信する。 | リロードなしで双方の画面に新着メッセージが 1 件ずつリアルタイムに届くこと。 |
| 3. 片方の端末でリロード（再接続）を行い、その後ルームを終了させる。 | 再接続後も同じ席番号で復帰でき、ルーム終了後は部屋枠と席が解放されて新規ルーム作成が可能になること。 |
| 4. 同一プレビュー URL で `/chat`（V1 全体チャット）、TOP 画面、TODO 機能、AI 質問機能、および存在しない URL（例：`/not-found-test`）へアクセスする。 | V1 チャットの履歴・リアルタイム通信、TOP・TODO・AI 質問がすべて正常動作し、存在しないパスでは適切な 404 応答が返ること。 |

### 5. 失敗時に確認する場所

* **Vercel ビルドが失敗する場合**: TypeScript の型エラー（`tsc` 実行結果）および新規追加パッケージが `package.json` の `dependencies` に記載されているか。
* **Vercel 上で Socket.IO が接続エラー（404 やタイムアウト）になる場合**: Vercel の **Settings → Functions → Fluid compute** が Enabled になっているか、`vercel.json` の `rewrites` 設定が変更されていないか。
* **別ブラウザ間でメッセージが届かない場合**: Vercel の Preview 環境変数に `REDIS_URL` が正しく設定されているか、Vercel の Runtime Logs に Redis 接続エラーが出ていないか。
* **既存の TOP / TODO / AI 質問 / 404 が動かなくなった場合**: `src/app.ts` でのミドルウェア・ルーター登録順序（ワイルドカードやエラーハンドラの位置）と、V1 の Socket.IO 名前空間（`/`）への影響有無。