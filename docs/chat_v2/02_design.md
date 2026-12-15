以下は、`docs/chat_v2/02_design.md` にそのまま保存できる基本設計・詳細設計書の案です。ソースコードは出力せず、ご指定の 1〜7 の全項目および対応する `DES-CHAT-V2` ID / `REQ-CHAT-V2` ID、表・処理順・画面遷移、リポジトリや環境で未確認の項目に対する「要確認」表記を網羅しています。

---

# 設計書：リアルタイムチャット V2（パスワード付きルーム機能）

## 0. 設計方針と前提条件（確認状況）

本設計書は、既存の Express・TypeScript・EJS・Socket.IO・Neon 構成および Vercel デプロイ前提のもと、`01_requirements.md`（`REQ-CHAT-V2-001`〜`009`）を実現するためのアーキテクチャおよび処理フローを定義する。

### 既存構成の確認状況（リポジトリ・環境別）

| 確認項目 | 確認結果・現在の構成 | 備考・未確認事項 |
| --- | --- | --- |
| **エントリ・起動設定** | ルート直下 `index.ts`（ローカル起動）、`api/index.ts`（Vercel 用エクスポート）、`vercel.json`（全リクエストを `/api` へリライト）、`src/server.ts`（`httpServer` 生成・Socket.IO 初期化）、`src/app.ts`（Express 設定）。 | Vercel プロジェクトの Fluid compute 有効化状態および環境変数登録状況は本番・プレビュー環境で**要確認**。 |
| **V1 チャット構成** | `src/apps/chat/` 配下に `chatRouter.ts`、`chatController.ts`、`chatModel.ts`、`chatSocket.ts`、`views/chat/index.ejs` が存在。 | V1 側 `chatSocket.ts` で使用しているイベント名・ネームスペース（デフォルト `/` 使用有無）との衝突回避は結合時に**要確認**。 |
| **DB 接続基盤** | ルート直下 `db.ts`（または `src/db.ts`）にて Neon（PostgreSQL）接続プールを提供。 | `db.ts` がトランザクション用クライアント貸出（`pool.connect()`）に対応しているかは実装時に**要確認**。 |
| **外部共有基盤（Redis）** | Socket.IO インスタンス間配信用の `@socket.io/redis-adapter` および Redis 接続先 URL。 | 検証用 Vercel 環境で利用可能な Redis インスタンス（Upstash 等）の有無と接続環境変数名は**要確認**。 |
| **学生判断事項（要件定義7章）** | 文字数制限・同名ルーム禁止・試行制限の推奨案（案A）を基準に設計を記述。 | レビュー後の最終採用案が変更された場合はバリデーション定数を差し替える（**要確認**）。 |

---

## 1. 全体構成・画面遷移・ファイル分割方針（DES-CHAT-V2-001）

* **対応要件**: `REQ-CHAT-V2-001`, `REQ-CHAT-V2-008`, `REQ-CHAT-V2-009`

### 1.1 画面遷移と URL 設計

V2 は単一ページ構成（`/chat/v2/` 配下での画面状態切替）または一覧画面とルーム画面の遷移構成をとるが、HTTP エントリポイントの統一とセッション維持の観点から、`/chat/v2/` を起点としたクライアント状態制御（または `/chat/v2/` 一覧と `/chat/v2/rooms/:roomId` の 2 画面構成）を採用する。以下に画面遷移を示す。

```text
[既存 TOP / V1 (/chat)]
        │
        ▼ (リンク遷移)
┌───────────────────────────────────────────────────────────┐
│ 画面A: V2 ルーム一覧・作成・入室モーダル (/chat/v2/)       │
│  ・開催中ルーム一覧表示（最大5部屋・空席数・終了予定時刻） │
│  ・新規ルーム作成フォーム（ルーム名 / パスワード / 維持時間）│
│  ・パスワード入力フォーム（選択したルームへの入室申込）    │
└─────────┬───────────────────────────────────┬─────────────┘
          │ ① 新規作成成功（一覧更新）        │ ② パスワード認証＋席確保成功
          │   ※作成者も一覧からパスワード入室 │    （または有効トークンで自動復帰）
          ▼                                   ▼
   [画面Aに留まり一覧再描画]          ┌─────────────────────────────────────┐
                                      │ 画面B: V2 ルーム内チャット画面       │
                                      │  ・ルーム情報（名前・残り時間・席番号）│
                                      │  ・履歴領域（最新20件・古い順）      │
                                      │  ・新着領域（入室後の受信メッセージ）│
                                      │  ・投稿フォーム / 明示退出ボタン     │
                                      └───────┬─────────────────────────────┘
                                              │ ③ 「退出」押下 / ルーム終了検知
                                              ▼
                                      [画面A (/chat/v2/) へ戻る（席解放済）]

```

### 1.2 V1 との共存および HTTP と Socket.IO の責務分担

| 区分 | V1（既存機能） | V2（新規機能） | 責務と分離方針 |
| --- | --- | --- | --- |
| **HTTP ルート** | `GET /chat` | `GET /chat/v2/`<br>

<br>`GET /chat/v2/api/rooms`<br>

<br>`POST /chat/v2/api/rooms`<br>

<br>`POST /chat/v2/api/rooms/:roomId/join`<br>

<br>`POST /chat/v2/api/rooms/:roomId/rejoin`<br>

<br>`POST /chat/v2/api/rooms/:roomId/leave`<br>

<br>`GET /chat/v2/api/rooms/:roomId/messages` | **HTTP の責務**: 初期 HTML 描画、一覧取得、ルーム作成（上限5部屋排他制御）、パスワード照合と席確保（上限5席排他制御）、再入室検証、履歴20件取得、明示退出処理。状態変更のトランザクション確定は HTTP API 側で行う。 |
| **Socket.IO** | デフォルト名前空間 `/`（既存イベント） | 専用名前空間 `/chat-v2`（またはプレフィックス `chat:v2:*`） | **Socket.IO の責務**: 入室資格確認済みのソケットに対するルーム単位のリアルタイムメッセージ配信、ルーム終了通知、およびサーバー側での投稿保存トリガー。V1 とは名前空間・イベント名を完全に分離する。 |
| **枠カウント** | カウント対象外 | 開催中最大 5 部屋・各 5 席 | DB テーブルを V1（`chat_messages`）と V2（`chat_v2_*`）で完全に分離し、V1 の利用状況が V2 の枠を圧迫しない構成とする。 |

### 1.3 新規作成・変更ファイル一覧

| 区分 | ファイルパス | 役割・変更内容 |
| --- | --- | --- |
| **変更** | `src/app.ts` | `/chat/v2` ルーターのマウント追加（既存 `/chat`, `/todo`, `/ai`, 404 ハンドラは変更しない）。 |
| **変更** | `src/server.ts` | Socket.IO サーバー初期化時に Redis Adapter のアタッチ処理および V2 ソケットハンドラ登録を追加。 |
| **新規** | `views/chat/v2/index.ejs` | V2 一覧・作成・入室およびルーム内チャット画面の EJS テンプレート。 |
| **新規** | `src/apps/chat_v2/routes/chatV2Router.ts` | V2 の画面表示および JSON API エンドポイントのルーティング定義。 |
| **新規** | `src/apps/chat_v2/controllers/chatV2Controller.ts` | HTTP リクエストのパラメータ検証、Service 呼び出し、HTTP ステータス・JSON 応答の返却。 |
| **新規** | `src/apps/chat_v2/sockets/chatV2Socket.ts` | `/chat-v2` 名前空間でのソケット認証、ルーム参加（`socket.join`）、投稿イベント受信・配信制御。 |
| **新規** | `src/apps/chat_v2/services/roomService.ts` | ルーム一覧取得、終了時刻計算、5部屋上限作成、パスワードハッシュ化・照合・試行制限の業務ロジック。 |
| **新規** | `src/apps/chat_v2/services/seatService.ts` | 5席上限入室、再入室資格検証、切断中席保持、明示退出・終了時の席解放の業務ロジック。 |
| **新規** | `src/apps/chat_v2/services/messageService.ts` | 入室資格確認付きの最新20件履歴取得、および DB 保存後のブロードキャスト連携業務ロジック。 |
| **新規** | `src/apps/chat_v2/models/roomModel.ts` | `chat_v2_rooms` テーブルに対する検索・作成（ロック付き件数確認）・論理終了更新の SQL 実行。 |
| **新規** | `src/apps/chat_v2/models/seatModel.ts` | `chat_v2_seats` テーブルに対する席確保（ロック付き空席確認）・トークン検証・解放の SQL 実行。 |
| **新規** | `src/apps/chat_v2/models/messageModel.ts` | `chat_v2_messages` テーブルに対するメッセージ挿入および最新20件取得の SQL 実行。 |
| **新規** | `public/js/chat_v2/apiClient.js` | ブラウザから HTTP API（一覧・作成・入室・再入室・退出・履歴）を呼び出す通信モジュール。 |
| **新規** | `public/js/chat_v2/socketClient.js` | ブラウザ側の Socket.IO（`/chat-v2`）接続・切断検知・再接続・イベント送受信モジュール。 |
| **新規** | `public/js/chat_v2/roomListView.js` | ルーム一覧描画、作成フォーム、パスワード入力 UI の DOM 操作モジュール。 |
| **新規** | `public/js/chat_v2/chatRoomView.js` | ルーム内チャット画面の履歴領域・新着領域の分離描画、重複除去、送信フォーム・退出操作の DOM モジュール。 |
| **新規** | `public/js/chat_v2/main.js` | 画面初期化、`sessionStorage` による再入室トークン管理、各 View・Client モジュール間の制御統括。 |

---

## 2. データ設計・入室資格・パスワード・再入室管理（DES-CHAT-V2-002）

* **対応要件**: `REQ-CHAT-V2-001`, `REQ-CHAT-V2-002`, `REQ-CHAT-V2-003`, `REQ-CHAT-V2-005`, `REQ-CHAT-V2-006`

### 2.1 データベーステーブル設計（Neon / PostgreSQL）

V1 の `chat_messages` とは独立して、以下の 3 テーブルを新設する。

#### (1) ルーム管理テーブル（`chat_v2_rooms`）

| カラム名 | データ型 | 制約・デフォルト | 役割・管理方針 |
| --- | --- | --- | --- |
| `id` | `UUID` (または `SERIAL`) | `PRIMARY KEY` | ルーム一意識別子。推測困難性の観点から UUID 推奨。 |
| `room_name` | `VARCHAR(30)` | `NOT NULL` | ルーム表示名（前後の空白除去済み）。 |
| `password_hash` | `TEXT` | `NOT NULL` | ソルト付きパスワードハッシュ（平文は一切保存しない）。 |
| `duration_minutes` | `INTEGER` | `NOT NULL` | 維持時間（1〜60 の整数分）。 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 作成日時（DB サーバー時刻基準）。 |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | 確定終了時刻（`created_at + duration_minutes * interval '1 minute'`）。 |
| `closed_at` | `TIMESTAMPTZ` | `NULL` | 講師による手動終了や全席解放完了時に記録する終了確定日時。`NULL` かつ `expires_at > NOW()` の場合のみ「開催中」とみなす。 |

#### (2) 席・入室状態管理テーブル（`chat_v2_seats`）

| カラム名 | データ型 | 制約・デフォルト | 役割・管理方針 |
| --- | --- | --- | --- |
| `id` | `UUID` | `PRIMARY KEY` | 席レコード一意識別子。 |
| `room_id` | `UUID` | `NOT NULL REFERENCES chat_v2_rooms(id)` | 所属ルーム ID。 |
| `seat_number` | `INTEGER` | `NOT NULL` (`1`〜`5`) | ルーム内の席番号（1〜5 の整数）。 |
| `seat_token_hash` | `TEXT` | `NOT NULL UNIQUE` | ブラウザタブに発行する再入室トークンのハッシュ値。 |
| `joined_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 入室日時。 |
| `last_seen_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 最終通信・再接続確認日時。 |
| `released_at` | `TIMESTAMPTZ` | `NULL` | 解放日時。`NULL` の間は「占有中（切断中含む）」として席を保持し、明示退出またはルーム終了時に現在時刻を設定して解放する。 |
| *(複合制約)* | `UNIQUE (room_id, seat_number) WHERE released_at IS NULL` | 部分ユニークインデックス | 同一ルーム内で有効な席番号（1〜5）が重複占有されることを DB レベルで防止する。 |

#### (3) メッセージ履歴テーブル（`chat_v2_messages`）

| カラム名 | データ型 | 制約・デフォルト | 役割・管理方針 |
| --- | --- | --- | --- |
| `id` | `BIGSERIAL` | `PRIMARY KEY` | メッセージ連番 ID（新着との重複除去および順序保証に使用）。 |
| `room_id` | `UUID` | `NOT NULL REFERENCES chat_v2_rooms(id)` | 投稿先ルーム ID。 |
| `seat_id` | `UUID` | `NOT NULL REFERENCES chat_v2_seats(id)` | 投稿者の席 ID（監査・送信元識別用）。 |
| `sender_name` | `VARCHAR(20)` | `NOT NULL DEFAULT '匿名'` | 投稿時の表示名。 |
| `content` | `TEXT` | `NOT NULL` | メッセージ本文。 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 投稿確定日時（DB サーバー時刻）。 |

### 2.2 状態管理と入室資格の検証ルール

| 管理対象 | 保存場所・形式 | 検証・運用の仕組み |
| --- | --- | --- |
| **ルームの終了時刻** | `chat_v2_rooms.expires_at`（DB サーバー時刻基準） | 作成時に確定保存する。全操作（一覧・入室・再入室・履歴・投稿）の SQL 条件に `closed_at IS NULL AND expires_at > NOW()` を必ず含め、期限切れルームを論理的に即時無効化する。期限切れルームの未解放席（`released_at IS NULL`）はアクセス検知時またはクリーンアップ処理で一括解放する。 |
| **パスワードハッシュ** | `chat_v2_rooms.password_hash`（Node.js 標準 `crypto.scrypt` + ランダムソルト） | 作成時にハッシュ化して保存し、入室時にタイミング攻撃耐性のある比較（`crypto.timingSafeEqual`）で照合する。レスポンス JSON や EJS テンプレート変数には `password_hash` カラムを絶対に渡さない。 |
| **入室状態・再入室情報** | クライアント側：`sessionStorage`（キー：`chat_v2_session`）<br>

<br>サーバー側：`chat_v2_seats` テーブル | 入室成功時にサーバーがランダムな `seatToken` を発行し、クライアントはタブ固有の `sessionStorage` に `{ roomId, seatToken, senderName }` を保存する。`localStorage` や Cookie を使わないことで「1タブ＝1席」の独立性を担保し、タブを閉じた場合は新規タブでの不正流用を防ぐ。 |
| **履歴・投稿時の入室資格確認** | HTTP ヘッダ（`X-Seat-Token`）および Socket.IO 接続時 `auth` ペイロード | 履歴取得 API・投稿イベント・ソケットルーム参加のすべてにおいて、受信した `roomId` と `seatToken`（ハッシュ照合）を `chat_v2_seats` と突合し、**(1) 該当席が存在すること、(2) `released_at IS NULL` であること、(3) 対象ルームが `closed_at IS NULL AND expires_at > NOW()` であること**の 3 条件を毎回検証する。1つでも満たさない場合はリクエストを拒否する。 |

---

## 3. 上限管理・排他制御・席保持と解放の処理順（DES-CHAT-V2-003）

* **対応要件**: `REQ-CHAT-V2-002`, `REQ-CHAT-V2-004`, `REQ-CHAT-V2-006`

### 3.1 同時作成時の「最大5部屋」を守る処理順

複数インスタンスから同時にルーム作成要求が来た場合でも開催中 5 部屋を超えないよう、Neon（PostgreSQL）のトランザクションおよびアドバイザリロック（`pg_advisory_xact_lock`）を用いる。

1. **入力バリデーション（Controller / Service）**: ルーム名（空白除去後 1〜30 文字）、パスワード（4〜32 文字）、維持時間（1〜60 の整数）を検証し、不正なら即座に 400 エラーを返す。
2. **トランザクション開始とロック取得（Model）**: DB トランザクションを開始し、ルーム作成専用のトランザクションスコープ・アドバイザリロックを取得して同時作成要求を直列化する。
3. **期限切れルームの整理と開催中件数の確認（Model）**:
* `expires_at <= NOW()` かつ `closed_at IS NULL` のルームを終了状態に更新し、紐づく席を解放する。
* `closed_at IS NULL AND expires_at > NOW()` の件数をカウントする。
* 同名ルーム禁止ルール（採用時）に基づき、開催中ルームに同名が存在しないか確認する。


4. **上限判定（Service）**:
* 開催中件数が **5 件以上** の場合：トランザクションをロールバックし、「開催中のルームが上限（5部屋）に達しています」のエラー（HTTP 409）を返す。
* 開催中件数が **4 件以下** の場合：次へ進む。


5. **パスワードハッシュ化とレコード挿入（Service / Model）**:
* パスワードをソルト付きハッシュ化し、`expires_at = NOW() + 維持時間` として `chat_v2_rooms` に 1 レコード挿入する。


6. **コミットと応答（Model / Controller）**: トランザクションをコミット（同時にアドバイザリロック自動解放）し、作成されたルーム情報（パスワード除く）を返す。

### 3.2 同時入室時の「最大5席」を守る処理順

4 席埋まっているルームへ 2 タブが同時に入室要求を送った場合でも、片方のみが 5 席目を確保できるよう、対象ルーム行のロック（`SELECT ... FOR UPDATE`）を用いる。

1. **入力・試行制限チェック（Service）**: パスワード未入力チェックおよび同一タブ・セッションからの連続失敗回数制限（5回失敗で30秒ロック等）を確認する。
2. **トランザクション開始とルーム行ロック（Model）**: トランザクションを開始し、`chat_v2_rooms` の対象 `room_id` 行を `FOR UPDATE` でロックする（同一ルームへの入室処理を直列化）。
3. **ルーム有効性とパスワード照合（Service）**:
* ルームが存在し、`closed_at IS NULL AND expires_at > NOW()` であることを確認する（終了済みならロールバックし終了エラーを返す）。
* 入力パスワードと `password_hash` を照合する（不一致なら失敗回数を記録し、ロールバックして認証エラーを返す）。


4. **占有中席の確認と空き席番号（1〜5）の特定（Model / Service）**:
* `chat_v2_seats` から `room_id = 対象ID AND released_at IS NULL` のレコード一覧を取得する。
* 占有数が **5 件以上** の場合：ロールバックし、「満席のため入室できません」のエラー（HTTP 409）を返す。
* 占有数が **4 件以下** の場合：1〜5 のうち未使用の最小の `seat_number` を 1 つ決定する。


5. **席トークン発行と席レコード挿入（Service / Model）**:
* ランダムな `seatToken` を生成し、そのハッシュ値と `seat_number` を `chat_v2_seats` に `released_at = NULL` で挿入する（部分ユニーク制約により万一の重複も DB レベルで阻止）。


6. **コミットと応答（Model / Controller）**: コミット後、クライアントへ `{ roomId, roomName, seatNumber, seatToken, expiresAt }` を返す。

### 3.3 切断中の席保持・再入室・解放の条件（二重カウント防止）

| イベント | DB 上の席レコード状態（`chat_v2_seats`） | 席カウントへの影響 | 二重カウント防止と解放の条件 |
| --- | --- | --- | --- |
| **新規入室成功** | 新規行作成（`released_at = NULL`） | `+1 席`（1〜5 の空き番号を割当） | 1 タブの `sessionStorage` に 1 トークンのみ保存。別ルームへ移動する場合は先に旧ルームの明示退出 API を呼ぶ。 |
| **通信切断・タブ閉鎖・リロード** | **変更なし（`released_at = NULL` を維持）** | `±0 席`（ルーム終了まで席を保持） | Socket.IO の `disconnect` イベント発生時はソケットのルーム離脱のみ行い、DB の `released_at` は更新しない。 |
| **有効トークンによる再入室（復帰）** | 既存行の `last_seen_at` のみ更新（`INSERT` しない） | `±0 席`（同じ `seat_number` を再利用） | 再入室 API（`POST /rejoin`）は新規席を発行せず、既存 `seat_token_hash` に一致し `released_at IS NULL` かつルーム開催中の行が存在する場合のみ復帰を許可する。これにより再接続や複数タブ連打でも席は増えない。 |
| **明示退出操作（「退出」ボタン・一覧へ戻る）** | 該当席行の `released_at = NOW()` を更新 | `-1 席`（即座に空席化） | 該当 `seat_token_hash` のレコードを論理削除（解放）し、クライアントの `sessionStorage` からもトークンを削除する。 |
| **ルーム終了（期限満了・講師強制終了）** | 対象ルームの全未解放席に `released_at = NOW()` を一括更新 | 残席すべて解放（`0 席`） | ルームの `closed_at` 設定または期限超過検知時に、当該 `room_id` に紐づく全席の `released_at` を一括更新し、接続中ソケットへ終了通知を送って強制退出させる。 |

---

## 4. Vercel・複数インスタンス対応と障害時・検証設計（DES-CHAT-V2-004）

* **対応要件**: `REQ-CHAT-V2-007`, `REQ-CHAT-V2-008`

### 4.1 複数インスタンス間の状態共有と配信アーキテクチャ

Vercel 上で複数のサーバーレス実行インスタンスが同時に起動した場合でも、部屋数・席数・リアルタイム配信の整合性を保つため、**永続状態は Neon（PostgreSQL）、インスタンス間の Pub/Sub メッセージ中継は Socket.IO Redis Adapter** を組み合わせる構成を採用する。

```text
[ブラウザA (タブ1)] ──(WS/Polling)──▶ [Vercel インスタンス #1] ──┐
                                              │                 ├──▶ [Neon (PostgreSQL)]
[ブラウザB (タブ2)] ──(WS/Polling)──▶ [Vercel インスタンス #2] ──┘    (部屋・席・履歴の正データ)
                                              ▲
                                              │ Pub/Sub (同一ルーム配信)
                                              ▼
                                    [Redis (Socket.IO Adapter)]

```

### 4.2 Vercel 起動・WebSocket 接続・トランスポート設定

| 項目 | 設計仕様 |
| --- | --- |
| **起動方法** | 既存の `vercel.json`（`/(.*)` → `/api`）および `api/index.ts`（`src/server.ts` の `httpServer` をエクスポート）をそのまま活用する。Vercel プロジェクト設定で **Fluid compute を有効化**し、サーバーレス関数インスタンスが WebSocket 接続を保持できるようにする。 |
| **Socket.IO 名前空間** | V2 クライアントは専用名前空間 `/chat-v2` へ接続する（V1 の `/` とは分離）。接続時の `handshake.auth` に `{ roomId, seatToken }` を付与する。 |
| **使用するトランスポート** | クライアント・サーバー双方で `transports: ["websocket", "polling"]` を許可する。初回接続の安定性とプロキシ環境への適合のため HTTP Long-Polling からのアップグレード（または WebSocket 直接接続）に対応させ、再接続時も自動的に同じトランスポート交渉を行う。 |
| **ルーム購読（Join）** | サーバー側の `/chat-v2` 接続ハンドラにて、`seatService` で `{ roomId, seatToken }` の有効性を DB 検証したうえで、`socket.join("room:" + roomId)` を実行する。Redis Adapter を介すことで、別インスタンスに接続中の同室メンバーにも `io.of("/chat-v2").to("room:" + roomId).emit(...)` が到達する。 |

### 4.3 共有サービス障害時の画面表示と処理

Neon（DB）または Redis（Adapter）に一時障害が発生した場合、サーバープロセスをクラッシュさせず安全に縮退・通知する。

| 障害箇所 | サーバー側の処理 | クライアント画面の表示と挙動 |
| --- | --- | --- |
| **Neon（DB）接続・クエリ失敗** | `try-catch` で例外を捕捉し、サーバーログへエラー詳細（秘密情報除く）を出力。トランザクションは必ず `ROLLBACK` し、HTTP 503 または Socket.IO エラーイベント（`chat:v2:error`）を返す。未保存メッセージの配信は行わない。 | 画面上部のアラート領域に「データベースとの通信に失敗しました。しばらく待ってから再試行してください」と表示する。投稿フォームの入力内容は消去せず保持し、再送可能にする。 |
| **Redis（Adapter）接続失敗・遅延** | 起動時および運用時の Redis 接続エラーイベントを監視・捕捉し、プロセス終了を防ぐ。Redis 未設定・障害時はインメモリ Adapter へのフォールバック可否をログに記録する（マルチインスタンス環境では警告表示）。 | リアルタイム配信が遅延・停止している可能性がある場合、画面ステータスに「リアルタイム通信が不安定です（再接続中...）」と表示し、再接続後に履歴再取得 API で最新メッセージの欠落を補完する。 |

### 4.4 Vercel プレビュー環境での検証方法

1. **環境変数設定**: Vercel の Preview 環境に対し、`DATABASE_URL`（検証用 Neon ブランチ）および `REDIS_URL`（検証用 Redis、導入する場合）を設定する。
2. **プレビューデプロイ**: 作業ブランチを GitHub へプッシュし、Vercel が発行するプレビュー URL（`[https://...-git-...vercel.app/chat/v2/](https://...-git-...vercel.app/chat/v2/)`）を開く。
3. **検証手順**:
* **接続・トランスポート確認**: ブラウザ開発者ツール（Network タブ）で `/socket.io/?EIO=4&transport=websocket`（または `polling`）の接続確立と `/chat-v2` 名前空間への接続を確認する。
* **複数ブラウザ・複数インスタンス検証**: PC ブラウザとスマートフォン（またはシークレットウィンドウ複数起動）から同じプレビュー URL へアクセスし、ルーム作成（5部屋上限）、入室（5席上限）、メッセージ即時同期を確認する。
* **切断・再入室検証**: 片方のタブをリロード（または一時オフライン化後に復帰）し、席番号が増えずに同じ席で再入室でき、履歴が再読み込みされることを確認する。
* **既存機能回帰確認**: 同一プレビュー URL の `/chat`（V1）、TOP、TODO、AI 質問、存在しない URL（404）が正常に動作することを確認する。



---

## 5. 保存後配信・履歴20件・重複除去・ルーム移動時の処理（DES-CHAT-V2-005）

* **対応要件**: `REQ-CHAT-V2-005`

### 5.1 「保存してから配信」の処理順

未保存メッセージが一部参加者にだけ見える不整合を防ぐため、必ず Neon への `INSERT` コミット完了後に Socket.IO 配信を行う。

1. クライアントが送信フォームからメッセージ本文（および任意の送信者名）を送信する（Socket.IO イベント `chat:v2:send` または投稿 HTTP API）。
2. サーバー側で送信者ソケット（またはリクエスト）の `{ roomId, seatToken }` を検証し、席有効かつルーム開催中（`expires_at > NOW()`）であることを確認する。
3. メッセージ本文（1〜500文字・空白のみ不可）と送信者名（1〜20文字・未入力時は「匿名」）をバリデーションする。
4. `messageModel` が Neon の `chat_v2_messages` テーブルへ `INSERT ... RETURNING id, room_id, sender_name, content, created_at` を実行し、DB 確定済みのレコード（連番 `id` とサーバー時刻 `created_at` 付き）を取得する。
5. DB 保存成功後、`io.of("/chat-v2").to("room:" + roomId).emit("chat:v2:message", savedMessage)` を実行し、同一ルームの全員（送信者本人を含む）へ 1 件配信する。
6. DB 保存に失敗した場合は配信を行わず、送信元クライアントにのみ `chat:v2:error` を返して画面にエラーを表示する。

### 5.2 最新20件の表示順と「履歴」と「新着」の分離・重複除去

* **履歴取得の順序**:
* 入室直後および再入室直後に `GET /chat/v2/api/rooms/:roomId/messages` を呼び出す。
* DB クエリでは `WHERE room_id = $1 ORDER BY id DESC LIMIT 20` で最新 20 件を抽出したあと、アプリケーション側（またはサブクエリ）で **`id ASC`（古い順・時系列昇順）に並べ替えて**返却する。


* **履歴領域と新着領域の分離表示**:
* 画面上のメッセージ一覧コンテナを「過去履歴エリア（入室時点の最新20件）」と「新着メッセージエリア（入室後にリアルタイム受信したメッセージ）」に視覚的・DOM 構造的に分離して描画する（境界に「── ここから新着メッセージ ──」等の区切り線を配置）。


* **重複除去（冪等性保証）**:
* クライアント側のメモリ（`Set` 構造：`renderedMessageIds`）に描画済みの `message.id` をすべて記録する。
* 入室時の履歴描画とリアルタイム受信（`chat:v2:message`）のタイミングが重なった場合や、再接続時に履歴を再取得した場合でも、`renderedMessageIds.has(message.id)` が真であれば DOM への追加をスキップする。これにより、同じメッセージが 2 回表示されることを確実に防ぐ。



### 5.3 ルーム移動時の古い履歴・イベントの扱い

1 タブにつき同時入室できるルームは 1 つまでとし、別ルームへ移動する際は以下のクリーンアップ手順を厳守する。

1. **旧ルームの明示退出**: 利用者が「一覧へ戻る（退出）」操作を行った場合、まず旧ルームに対する退出 API（`POST /leave`）を呼び出して DB 上の席を解放し、`sessionStorage` の旧トークンを破棄する。
2. **Socket.IO の購読解除とリスナー整理**:
* サーバー側では旧ルームのソケットルームから `socket.leave("room:" + oldRoomId)` を実行し、旧ルーム宛ての新着イベントが届かないようにする。
* クライアント側では旧ルームの `currentRoomId` をクリアし、受信イベントハンドラ側でも `payload.roomId !== currentRoomId` のメッセージは即座に破棄するガード条件を設ける。


3. **DOM と状態のリセット**: 移動先ルームへ入室する際、クライアントの履歴エリア・新着エリアの DOM 要素および `renderedMessageIds`（重複除去用 `Set`）を完全に空にリセットしてから、移動先ルームの最新 20 件履歴を新規描画する。

---

## 6. セキュリティ対策（試行制限・エスケープ・秘密情報管理）（DES-CHAT-V2-006）

* **対応要件**: `REQ-CHAT-V2-003`

| 対策項目 | 具体的な設計仕様 |
| --- | --- |
| **パスワード試行制限** | ・**制限単位**: ブラウザタブ（クライアント生成の識別子またはセッション）× 対象 `roomId` の組み合わせ、およびサーバー側インメモリ（または DB カウンタ）による対象 `roomId` 単位の連続失敗カウントで二重管理する。<br>

<br>・**しきい値とロック**: 連続 **5 回** パスワードが不一致となった場合、対象ルームへの入室試行を **30 秒間** ロック（HTTP 429 Too Many Requests）し、残り待機秒数を画面に案内する。正しいパスワードで入室成功した場合は失敗カウンタをリセットする。 |
| **画面のエスケープ（XSS 対策）** | ・**EJS テンプレート側**: サーバーサイドレンダリング箇所では非エスケープ出力（`<%- ... %>`）を使用せず、必ず HTML エスケープ出力（`<%= ... %>`）を使用する。<br>

<br>・**ブラウザ側 JavaScript（動的 DOM 生成）**: ルーム名・送信者名・メッセージ本文を画面に描画する際、`innerHTML` や `insertAdjacentHTML` へ生文字列を埋め込まず、必ず `document.createElement` と **`textContent`（または `innerText`）** を用いてテキストノードとして挿入する。 |
| **秘密情報の扱い（パスワード・トークン・接続情報）** | ・**DB 保存**: ルームパスワードは `crypto.scrypt`（ソルト16バイト以上）でハッシュ化して保存し、平文はメモリ処理後即座に破棄する。席トークンも DB には SHA-256 ハッシュ値を保存し、生トークンは発行直後の応答にのみ含める。<br>

<br>・**URL・一覧・DOM への非露出**: パスワードおよび席トークンは URL パスやクエリパラメータ（`?password=...`）に一切含めない。ルーム一覧 API のレスポンス型から `password_hash` を除外する。<br>

<br>・**ログ出力のマスク**: サーバーおよびブラウザのコンソールログにリクエストボディ全体（`req.body`）や `handshake.auth` をそのままダンプしない。ログ出力時は `roomId` と `seatNumber` のみを記録し、`password` および `seatToken` はマスク（`***`）する。<br>

<br>・**環境変数管理**: `DATABASE_URL` および `REDIS_URL` は `.env` と Vercel 環境変数で管理し、フロントエンド JS や Git リポジトリには一切含めない。 |

---

## 7. モジュール分割設計と処理フロー追跡（DES-CHAT-V2-007）

* **対応要件**: `REQ-CHAT-V2-009`

### 7.1 分割理由と各層の責務・参照関係

V1 ではコントローラとモデル・ソケットが直接やり取りしていたが、V2 では「5部屋・5席の上限排他」「パスワードハッシュ照合」「再入室トークン検証」「画面上の履歴・新着分離」など業務ルールが増加するため、変更容易性とテスト容易性を高める目的で以下の 3 領域（計 13 ファイル）に分割する。

```text
[ブラウザ側 JavaScript (public/js/chat_v2/ : 5ファイル)]
   main.js (全体制御・sessionStorage)
     ├── roomListView.js (一覧・作成・入室フォームDOM)
     ├── chatRoomView.js (履歴・新着分離DOM・投稿フォームDOM)
     ├── apiClient.js    (HTTP API通信) ───────────┐
     └── socketClient.js (Socket.IO /chat-v2通信) ──┼──┐
                                                    │  │
[サーバー側 Controller / Socket (2ファイル)]        ▼  ▼
   chatV2Controller.ts (HTTP受付・入力検証)    chatV2Socket.ts (WS接続・部屋購読・配信)
          │                                         │
          ▼                                         ▼
[サーバー側 Service 層 (src/apps/chat_v2/services/ : 3ファイル)] ※業務ルール統括
   ├── roomService.ts    (一覧、5部屋上限作成、終了判定、パスワード照合・試行制限)
   ├── seatService.ts    (5席上限入室、再入室検証、切断席保持、明示退出・終了時解放)
   └── messageService.ts (入室資格確認付き履歴20件取得、保存後配信連携)
          │
          ▼
[サーバー側 Model 層 (src/apps/chat_v2/models/ : 3ファイル)] ※DB・SQL・ロック専任
   ├── roomModel.ts      (chat_v2_rooms の SQL・アドバイザリロック・行ロック)
   ├── seatModel.ts      (chat_v2_seats の SQL・空き席確保・解放更新)
   └── messageModel.ts   (chat_v2_messages の SQL・INSERT・最新20件SELECT)

```

| 層 | ファイル名（ファイル数） | 責務と分割理由 | 許可される参照方向 |
| --- | --- | --- | --- |
| **Service 層** | `roomService.ts`<br>

<br>`seatService.ts`<br>

<br>`messageService.ts`<br>

<br>（計 3 ファイル） | **業務ロジックの統括**: 上限値（5部屋・5席）の判定、終了時刻計算、パスワードハッシュ化・照合、入室資格チェックを担う。HTTP と Socket.IO の両方から再利用できるよう、Express の `req/res` や `socket` オブジェクトに依存しない純粋な業務処理として分離する。 | Model 層のみを参照する（Controller や Socket は参照しない）。 |
| **Model 層** | `roomModel.ts`<br>

<br>`seatModel.ts`<br>

<br>`messageModel.ts`<br>

<br>（計 3 ファイル） | **DB 操作と排他制御の専任**: Neon（PostgreSQL）への SQL 発行、トランザクション制御、`FOR UPDATE` / アドバイザリロック、テーブル行からドメイン型への変換を担う。SQL 文を Model 層に閉じ込めることで、業務ロジックとデータ永続化を切り離す。 | 共通 DB 接続（`db.ts`）のみを参照する。 |
| **ブラウザ側 JS** | `main.js`<br>

<br>`apiClient.js`<br>

<br>`socketClient.js`<br>

<br>`roomListView.js`<br>

<br>`chatRoomView.js`<br>

<br>（計 5 ファイル） | **通信と画面操作の分離**: 通信処理（`apiClient.js`, `socketClient.js`）と DOM 操作（`roomListView.js`, `chatRoomView.js`）を分離し、`main.js` が `sessionStorage` の状態遷移を統括する。これにより、API 仕様変更と UI レイアウト変更が互いに影響しない構造とする。 | `main.js` が各 View と Client を呼び出す。View は通信モジュールを直接呼ばず、イベントコールバック経由で `main.js` へ通知する。 |

### 7.2 主要 4 処理のエンドツーエンド処理フロー追跡

#### (1) ルーム作成処理の追跡

1. **[ブラウザ] `roomListView.js**`: 作成フォーム送信を検知し、入力値（ルーム名・パスワード・維持時間）を収集して `main.js` のハンドラへ渡す。
2. **[ブラウザ] `main.js` → `apiClient.js**`: クライアント側で事前入力チェック後、`POST /chat/v2/api/rooms` へ JSON を送信する。
3. **[サーバー] `chatV2Controller.ts**`: リクエストボディの型・必須・範囲検証を行い、`roomService.createRoom()` を呼び出す。
4. **[サーバー] `roomService.ts` → `roomModel.ts**`: `roomModel` でトランザクションとアドバイザリロックを取得し、期限切れルーム整理後に開催中件数が 5 件未満であることを確認する。`roomService` でパスワードをハッシュ化し、`roomModel` で `chat_v2_rooms` へ挿入・コミットする。
5. **[ブラウザ] `apiClient.js` → `main.js` → `roomListView.js**`: 作成成功応答を受け取り、一覧再取得（`GET /chat/v2/api/rooms`）を実行して画面の一覧と作成フォームを最新状態に更新する。

#### (2) ルーム入室処理の追跡

1. **[ブラウザ] `roomListView.js` → `main.js` → `apiClient.js**`: 一覧からルーム選択とパスワード入力を受け取り、`POST /chat/v2/api/rooms/:roomId/join` を送信する。
2. **[サーバー] `chatV2Controller.ts` → `roomService.ts` & `seatService.ts**`:
* `roomService` で試行制限確認、対象ルーム有効性確認、パスワードハッシュ照合を行う。
* `seatService` と `seatModel` で対象ルーム行を `FOR UPDATE` ロックし、占有席数が 5 未満であることを確認して空き席番号（1〜5）を割り当て、`seatToken` ハッシュを `chat_v2_seats` へ挿入・コミットする。


3. **[ブラウザ] `main.js` → `socketClient.js` & `chatRoomView.js**`:
* 返却された `{ roomId, seatToken, seatNumber }` を `sessionStorage` に保存する。
* 画面表示をルーム内チャット画面（`chatRoomView.js`）へ切り替え、`apiClient.js` で履歴 20 件（`GET /messages`）を取得して履歴領域へ古い順に描画する。
* 同時に `socketClient.js` が `/chat-v2` へ `auth: { roomId, seatToken }` 付きで接続する。


4. **[サーバー] `chatV2Socket.ts` → `seatService.ts**`: ソケット接続時に `seatService.verifySeat()` で入室資格を再確認し、`socket.join("room:" + roomId)` を完了する。

#### (3) メッセージ投稿処理の追跡

1. **[ブラウザ] `chatRoomView.js` → `main.js` → `socketClient.js**`: 投稿フォーム送信を検知し、接続状態と空文字チェック後、`socketClient.js` から `chat:v2:send` イベント（`{ content, senderName }`）を送信する。
2. **[サーバー] `chatV2Socket.ts` → `messageService.ts**`: 受信ソケットに紐づく `{ roomId, seatToken }` をもとに `messageService.postMessage()` を呼び出す。
3. **[サーバー] `messageService.ts` → `seatModel.ts` & `messageModel.ts**`: `seatModel` で席が未解放かつルーム開催中であることを検証し、`messageModel` で `chat_v2_messages` へ `INSERT` して確定レコード（ID・時刻付き）を取得する。
4. **[サーバー] `chatV2Socket.ts` → Redis Adapter**: DB 保存完了後に `io.of("/chat-v2").to("room:" + roomId).emit("chat:v2:message", savedMessage)` を実行し、全インスタンスの同室参加者へ配信する。
5. **[ブラウザ] `socketClient.js` → `main.js` → `chatRoomView.js**`: `chat:v2:message` を受信し、`renderedMessageIds` で重複確認のうえ新着メッセージ領域へテキストエスケープ済み DOM として追記する。

#### (4) 明示退出処理の追跡

1. **[ブラウザ] `chatRoomView.js` → `main.js` → `apiClient.js**`: 利用者が「退出（一覧へ戻る）」ボタンを押下すると、`POST /chat/v2/api/rooms/:roomId/leave`（ヘッダに `X-Seat-Token`）を送信する。
2. **[サーバー] `chatV2Controller.ts` → `seatService.ts` → `seatModel.ts**`: `seatModel` で該当 `seat_token_hash` のレコードに `released_at = NOW()` を設定し、即座に席を解放する。
3. **[ブラウザ] `main.js` → `socketClient.js` & `roomListView.js**`:
* `sessionStorage` から `chat_v2_session` を削除する。
* `socketClient.js` で `/chat-v2` 接続を切断し、`chatRoomView.js` の履歴・新着 DOM と重複管理 `Set` をクリアする。
* 画面をルーム一覧（`roomListView.js`）へ戻し、最新の一覧（空席が 1 増えた状態）を再描画する。