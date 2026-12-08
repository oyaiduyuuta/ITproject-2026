既存コードの構成（`index.ts`、`package.json`、`db.ts`、TODO・AIアプリのレイヤー構造）および確認済みの要件定義書（`docs/chat/02_requirements.md`）に基づき、ステップ2の設計書（`docs/chat/03_design.md`）を作成しました。

以下の Markdown をそのまま `docs/chat/03_design.md` に保存してください（保存コマンドも末尾に載せています）。

---

```markdown
# リアルタイムチャット機能 設計書 (`docs/chat/03_design.md`)

- **作成日**: 2026-12-08
- **対象システム**: ITproject-2026（Express / TypeScript / EJS / Neon PostgreSQL / Socket.IO）
- **参照ドキュメント**: `01_request.md`, `docs/chat/02_requirements.md`

---

## 1. 設計項目一覧（DES-CHAT-xxx と REQ-CHAT-xxx の対応）

| 設計ID | 対応要件ID | 設計項目名 | 設計概要 |
| :--- | :--- | :--- | :--- |
| **DES-CHAT-001** | REQ-CHAT-001<br>REQ-CHAT-011 | モジュール分割・ルーティング・HTTPサーバー統合設計 | `index.ts` からExpress `app` と `httpServer` を分離・統合し、`/chat`・`/api/chat/*`・静的ファイル・Socket.IOパスを既存ルートや404/エラー処理と競合せず配置する。 |
| **DES-CHAT-002** | REQ-CHAT-001<br>REQ-CHAT-003<br>REQ-CHAT-006 | HTTP API および Socket.IO イベント仕様設計 | Socketの「物理接続（`connect`）」と「ルーム参加（`chat:join`）」を分離し、イベント名・ペイロード・ack・HTTP補助APIの参加資格検証を定義する。 |
| **DES-CHAT-003** | REQ-CHAT-002<br>REQ-CHAT-003<br>REQ-CHAT-006<br>REQ-CHAT-007 | データベーススキーマおよびSQLクエリ設計 | 投稿履歴テーブル（`chat_messages`）と座席管理テーブル（`chat_room_seats`）を定義し、最新20件（古い順）の取得とパラメータ化クエリを設計する。 |
| **DES-CHAT-004** | REQ-CHAT-002<br>REQ-CHAT-003<br>REQ-CHAT-004<br>REQ-CHAT-005 | 通信シーケンス・重複排除・リスナー管理設計 | 入室→履歴取得→投稿→配信→切断→再入室の一連の順序と、IDベース重複排除・再接続時にイベントリスナーが増殖しないフロントエンド構造を設計する。 |
| **DES-CHAT-005** | REQ-CHAT-006<br>REQ-CHAT-007<br>REQ-CHAT-009 | 定員管理（最大5名）および複数インスタンス同期設計 | 外部Redisを追加せず、Neon（PostgreSQL）のトランザクション排他制御とDB差分ポーリング同期により、1台・複数台・Vercel間で定員5名と配信を保証する。 |
| **DES-CHAT-006** | REQ-CHAT-008<br>REQ-CHAT-009<br>REQ-CHAT-010 | バリデーション・XSS対策・例外ハンドリング・環境変数設計 | 型・空白・コードポイント文字数検証、`textContent` / `<%= %>` によるエスケープ、HTTP共通エラー処理とSocket個別捕捉・ログ出力を設計する。 |
| **DES-CHAT-007** | REQ-CHAT-012 | Vercel Functions（Fluid compute）およびローカル起動構成設計 | `vercel.json` によるエントリーポイント指定、`export default httpServer` とローカル専用 `listen` の分離、`transports: ["websocket"]` 固定、座席期限回収を設計する。 |

---

## 2. アーキテクチャ・ファイル構成・ルーティング設計（DES-CHAT-001）

### 2.1. レイヤー分割と各ファイルの責務

既存の TODO（`src/apps/todo/`）および AI（`src/apps/ai/`）のレイヤー構造を踏襲しつつ、1ファイル肥大化を防ぐため責務ごとにファイルを分割する。

| レイヤー | ファイルパス | 主な責務 |
| :--- | :--- | :--- |
| **HTTPサーバー統合・起動** | `src/app.ts`（Expressアプリ構築）<br>`src/server.ts`（`httpServer` + Socket.IO生成）<br>`index.ts`（Vercelエントリー兼ローカル起動分岐） | Expressのミドルウェア・ルーター登録、`createServer(app)` へのSocket.IOアタッチ、Vercel向け `export default httpServer` とローカル専用 `httpServer.listen(3000)` の分離。 |
| **Router（HTTP入口）** | `src/apps/chat/chatRouter.ts` | 画面表示用ページルーター（`chatPageRouter`）と、履歴・同期用JSON APIルーター（`chatApiRouter`）の定義。 |
| **Controller（HTTP制御）** | `src/apps/chat/chatController.ts` | `GET /chat` のEJSレンダリング、`GET /api/chat/rooms/:roomId/messages` における参加トークン（座席ID）検証とHTTP応答・`next(err)` 連携。 |
| **Service（業務ロジック）** | `src/apps/chat/chatSocketHandler.ts`<br>`src/apps/chat/chatSeatService.ts`<br>`src/apps/chat/chatMessageService.ts` | ・`chatSocketHandler.ts`: Socket接続・切断・イベント受信とルーム配信制御<br>・`chatSeatService.ts`: 定員5名チェック、座席確保・ハートビート更新・解放・期限切れ回収<br>・`chatMessageService.ts`: 入力検証、履歴取得、投稿保存ロジック |
| **Model（DBアクセス）** | `src/apps/chat/chatSeatModel.ts`<br>`src/apps/chat/chatMessageModel.ts` | `db.ts` の `pool` を利用したパラメータ化SQL実行（トランザクション制御含む）。HTTP・Socketの概念を持たず純粋なデータ操作のみ担う。 |
| **View（画面テンプレート）** | `views/chat/index.ejs` | チャット画面のHTML構造定義。EJSタグはすべてエスケープ出力（`<%= ... %>`）を使用。 |
| **ブラウザJS（クライアント）** | `public/chat/chatState.js`<br>`public/chat/chatView.js`<br>`public/chat/chat.js` | ・`chatState.js`: 参加状態・座席トークン・メッセージ一覧のID重複排除＆ソート管理<br>・`chatView.js`: `textContent` を用いた安全なDOM描画・フォーム活性制御<br>・`chat.js`: Socket.IO（WebSocket限定）接続、イベント登録（1回限り）、DB同期ポーリング制御 |
| **SQL（マイグレーション）** | `sql/chat/050_create_chat_tables.sql` | 既存SQL番号（`020_create_todo_tasks.sql`、AI用 `040_...`）に続く連番で `chat_messages` と `chat_room_seats` を定義。 |

### 2.2. 実URL一覧・ミドルウェア登録順・404およびエラーハンドラーへの影響

Express（`app.ts` / `index.ts`）における登録順序を以下の通り定義する。

1. **ボディパーサー・静的ファイル配信（最優先）**
   - `app.use(express.json())`
   - `app.use(express.urlencoded({ extended: true }))`
   - `app.use(express.static(path.join(process.cwd(), 'public')))`
     - 実URL `/chat/chat.js`、`/chat/chatState.js`、`/chat/chatView.js` は `public/chat/*` から直接配信される。
2. **Socket.IO エンドポイント（HTTPサーバー層）**
   - `httpServer` にアタッチされた Socket.IO が `/socket.io/*`（クライアントスクリプト `/socket.io/socket.io.js` および WebSocketアップグレード要求）をExpressより手前でインターセプトして処理する。そのため、Expressのルートや404ハンドラーには到達しない。
3. **既存機能およびチャット機能のルート登録**
   - `app.use('/api/v1/todos', todoRouter)`（既存）
   - `app.use('/ai', aiRouter)` / `app.use('/ai/v2', aiV2PageRouter)` / `app.use('/api/ai/v2', aiV2ApiRouter)`（既存）
   - `app.use('/chat', chatPageRouter)` → 実URL: `GET /chat`
   - `app.use('/api/chat', chatApiRouter)` → 実URL: `GET /api/chat/rooms/:roomId/messages`
   - `app.get('/', ...)` / `app.get('/todo', ...)` / `app.get('/api/db-check', ...)`（既存）
4. **404ハンドラーおよび共通エラーハンドラー（末尾に配置）**
   - 上記いずれにも一致しないパスは既存の404処理へフォールバックする。
   - `/chat` および `/api/chat/*` の同期・非同期処理内で発生した予期しない例外は `next(error)` で共通エラーハンドラーへ渡し、`/api/chat/*` にはJSON形式で `500` を返却する。

---

## 3. HTTP API および Socket.IO イベント仕様（DES-CHAT-002）

### 3.1. 「接続（Connection）」と「ルーム参加（Room Join）」の区別
- **接続（`connect`）**: ブラウザとサーバー間でWebSocket通信路が確立しただけの状態。この時点では**未入室（席未確保）**であり、履歴の閲覧・新着受信・投稿はいずれも許可しない。
- **ルーム参加（`chat:join`）**: 接続確立後、クライアントがルームID（初期値 `"default"`）と既存座席トークン（再接続時のみ）を添えて入室を要求し、サーバーがDB上で空き席（5席未満）を確認・確保して初めて**入室済み**となる。
- 入室成功時、サーバーはDBで発行した一意の **座席ID（`seatId`）および秘密トークン（`seatToken`）** を `ack` でクライアントへ返却する。

### 3.2. HTTP エンドポイント一覧

| メソッド | パス | 認可・参加資格検証 | 正常応答 | エラー応答 |
| :--- | :--- | :--- | :--- | :--- |
| **GET** | `/chat` | 不要（誰でも画面HTMLは取得可能。履歴データはHTMLに含めない） | `200 OK`（`views/chat/index.ejs` のHTML） | `500`（共通エラーハンドラー） |
| **GET** | `/api/chat/rooms/:roomId/messages` | **必須**：リクエストヘッダ `X-Chat-Seat-Token`（またはクエリ `seatToken`）を受け取り、DBの `chat_room_seats` に該当ルームの**有効期限内の座席が存在すること**を検証する。未入室・満席拒否・期限切れトークンは拒否する。 | `200 OK`<br>`{ "items": [ { "id": number, "roomId": string, "username": string, "comment": string, "createdAt": string } ] }` | ・`400`: `roomId` または `afterId` 不正<br>・`403`: 参加資格なし（未入室・席期限切れ）<br>・`503`: DB障害（安全側で拒否） |

※`GET /api/chat/rooms/:roomId/messages` は、クエリ `?afterId=<数値>` を指定することで「指定IDより新しい差分メッセージ取得（複数インスタンス環境でのDB同期補完）」にも兼用する。

### 3.3. Socket.IO イベント一覧

| イベント名 | 方向（送信元 → 受信先） | ペイロード（データ形式） | ack 応答形式 | 失敗時の挙動 |
| :--- | :--- | :--- | :--- | :--- |
| **`chat:join`** | クライアント → サーバー | `{ roomId: string, prevSeatToken?: string }` | 成功: `{ ok: true, seatId: number, seatToken: string, messages: Message[] }`<br>失敗: `{ ok: false, code: "ROOM_FULL" \| "DB_ERROR" \| "INVALID_INPUT", message: string }` | `ROOM_FULL` 時はルームに参加（`socket.join`）させず、履歴も返さない。クライアントは満席案内を表示しフォームを無効化する。 |
| **`chat:send`** | クライアント → サーバー | `{ roomId: string, seatToken: string, username: string, comment: string }` | 成功: `{ ok: true, message: Message }`<br>失敗: `{ ok: false, code: "UNAUTHORIZED" \| "INVALID_INPUT" \| "DB_ERROR", message: string }` | 検証失敗またはDB保存失敗時は**他クライアントへ配信しない**。送信元へエラーackを返し、クライアントは入力欄の文字列を保持したままエラー表示する。 |
| **`chat:message`** | サーバー → 同一ルーム参加者（`io.to(roomId)`） | `{ message: { id: number, roomId: string, username: string, comment: string, createdAt: string } }` | なし（片方向ブロードキャスト） | 受信側クライアントは `message.id` を確認し、既に描画済みのIDであれば無視する（重複防止）。 |
| **`chat:heartbeat`** | クライアント → サーバー | `{ roomId: string, seatToken: string }` | `{ ok: boolean }` | `ok: false`（期限切れ等で席喪失）の場合、クライアントは未入室状態へ遷移し自動再入室を試みる。 |
| **`chat:leave`** | クライアント → サーバー（任意・明示退室時） | `{ roomId: string, seatToken: string }` | `{ ok: true }` | サーバーは該当座席レコードを即座に削除する。 |

---

## 4. データベース設計（DES-CHAT-003）

### 4.1. テーブル定義（`sql/chat/050_create_chat_tables.sql`）

#### (1) `chat_messages`（チャット投稿履歴テーブル）

| 列名 | データ型 | 制約 | 説明 |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | 投稿ID（単調増加連番・並び順確定に使用） |
| `room_id` | `VARCHAR(50)` | `NOT NULL DEFAULT 'default'` | ルーム識別子 |
| `username` | `VARCHAR(20)` | `NOT NULL CHECK (char_length(btrim(username)) BETWEEN 1 AND 20)` | 投稿者表示名（トリム後1〜20文字） |
| `comment` | `VARCHAR(500)` | `NOT NULL CHECK (char_length(btrim(comment)) BETWEEN 1 AND 500)` | コメント本文（トリム後1〜500文字） |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 投稿日時 |

- **インデックス**: `CREATE INDEX idx_chat_messages_room_id_id ON chat_messages (room_id, id DESC);`
  - ルームごとの最新20件取得および `id > $2` の差分取得を高速化する。

#### (2) `chat_room_seats`（ルーム座席・定員管理テーブル）

| 列名 | データ型 | 制約 | 説明 |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | 座席ID |
| `room_id` | `VARCHAR(50)` | `NOT NULL` | ルーム識別子 |
| `seat_token` | `VARCHAR(64)` | `NOT NULL UNIQUE` | クライアント検証用ランダムトークン（UUID等） |
| `socket_id` | `VARCHAR(64)` | `NOT NULL` | 現在のSocket.IO接続ID（ローカル切断解放用） |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | 座席の有効期限（ハートビートごとに延長） |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 入室日時 |

- **インデックス**: `CREATE INDEX idx_chat_room_seats_room_expires ON chat_room_seats (room_id, expires_at);`

### 4.2. パラメータ化クエリと「最新20件を古い順に表示」するSQL方針

すべてのSQLは `pg` のプレースホルダ（`$1, $2, ...`）を使用し、文字列連結を禁止する。

- **最新20件を古い順（昇順）に取得するクエリ**:
  サブクエリで対象ルームの `id DESC LIMIT 20` により直近20件を抽出し、外側クエリで `ORDER BY id ASC` に並べ替える。
  ```sql
  SELECT id, room_id, username, comment, created_at
  FROM (
    SELECT id, room_id, username, comment, created_at
    FROM chat_messages
    WHERE room_id = \$1
    ORDER BY id DESC
    LIMIT 20
  ) AS recent
  ORDER BY id ASC;

```

* **差分新着取得クエリ（DB同期用）**:
```sql
SELECT id, room_id, username, comment, created_at
FROM chat_messages
WHERE room_id = \$1 AND id > \$2
ORDER BY id ASC
LIMIT 50;

```



---

## 5. 処理シーケンス・重複排除・リスナー管理設計（DES-CHAT-004）

### 5.1. 入室・履歴取得・投稿・配信・切断・再入室の順序

1. **初期表示と接続**:
* ブラウザが `GET /chat` を取得 → `chat.js` が初期化時に1回だけ `const socket = io({ transports: ["websocket"] })` を実行し、全イベントリスナー（`connect`, `disconnect`, `chat:message`）を登録する。


2. **入室要求と初期履歴取得（競合防止）**:
* `connect` 発火時にクライアントは `socket.emit('chat:join', { roomId, prevSeatToken }, ackCallback)` を送信する。
* サーバー側では DB上で座席を確保した直後に `socket.join(roomId)` を実行し、その直後に `chat_messages` から最新20件を取得して `ack` で返却する。
* もし `socket.join(roomId)` から `ack` 受信までのわずかな間に他者の `chat:message` がブラウザへ先に届いた場合、クライアント側の `chatState.js` は先に届いた新着を一時保持し、`ack` の20件と**投稿ID（`id`）をキーにしてマージ・重複排除・`id`昇順ソート**して描画する。


3. **投稿検証・DB保存・同一ルーム配信**:
* クライアントが `chat:send` を送信 → サーバーが入室資格（`seatToken` 有効期限）と入力値を検証 → `INSERT INTO chat_messages ... RETURNING *` で確定データを取得 → `io.to(roomId).emit('chat:message', { message })` で同一ルームへ配信し、送信者へ `ack({ ok: true, message })` を返す。
* クライアントの画面描画は `chat:message` 受信時（および `ack` 受信時のフォールバック）に `chatState.addMessage(message)` を通す。`addMessage` は既存の `id` セットに存在するIDを無視するため、**送信者本人の画面にも必ず1件だけ**表示される。


4. **切断と再入室**:
* `disconnect` 発火時、クライアントは即座にステータスを「切断中（自動再接続待機）」へ変更し、送信フォームを無効化する。
* Socket.IOの自動再接続により `connect` が再発火すると、同じ `chat:join`（保存していた `prevSeatToken` を添付）が実行され、座席の継続/再確保と最新20件の再取得が自動で行われる。



### 5.2. 切断後にイベントリスナーが増殖しない設計

* `io(...)` のインスタンス生成および `socket.on(...)` の登録は、ページ読み込み時の初期化関数（`initChat()`）内で**1回だけ**実行する。
* `connect` イベントのコールバック内では `socket.emit('chat:join', ...)` の呼び出しのみを行い、**`connect` コールバックの中で `socket.on('chat:message', ...)` を登録しない**構造とする。これにより、Vercel の `maxDuration` 切断等で何度再接続が発生してもリスナーは常に1つに保たれる。

---

## 6. 定員管理（最大5名）および複数インスタンス同期設計（DES-CHAT-005）

### 6.1. 採用方式：Neon（PostgreSQL）共有状態管理 ＋ DB差分同期補完

外部インメモリDB（Redis）を新規契約・構築せず、既存の Neon（PostgreSQL）を単一の真実のソース（Single Source of Truth）として採用する。

### 6.2. 1台・複数台共通の原子的（Atomic）座席確保・解放・期限回収

* **席の確保（トランザクション排他制御）**:
入室要求時、PostgreSQL のトランザクション内でアドバイザリロック（`SELECT pg_advisory_xact_lock(hashtext($1))`）を取得し、同一ルームに対する同時入室判定を直列化する。
1. 期限切れ座席の削除: `DELETE FROM chat_room_seats WHERE room_id = $1 AND expires_at <= NOW()`
2. 再接続時の既存席確認: `prevSeatToken` が有効なら `expires_at` を延長して再利用（席数を増やさない）。
3. 現在の有効席数カウント: `SELECT COUNT(*) FROM chat_room_seats WHERE room_id = $1`
4. `count >= 5` ならばロールバックして `ROOM_FULL` を返却。`count < 5` ならば `INSERT INTO chat_room_seats` を実行してコミットする。


* **席の解放と異常終了時の回収**:
* **正常切断時**: `socket.on('disconnect')` で `DELETE FROM chat_room_seats WHERE socket_id = $1` を実行し即座に席を空ける。
* **異常終了・サーバーレス強制終了時**: クライアントは **25秒間隔** で `chat:heartbeat` を送信し、サーバーは `expires_at = NOW() + INTERVAL '60 seconds'` に延長する。ブラウザ強制終了やプロセス消滅でハートビートが途絶えた席は60秒後に期限切れとなり、次の入室判定または定期クリーンアップ時に自動回収される。


* **DB障害時の扱い**:
* Neon への接続やトランザクションが失敗した場合、サーバーは安全側（フェイルクローズ）に倒し、`DB_ERROR` を返して新規入室・投稿・履歴閲覧を拒否する（メモリ上の仮カウントで入室させることはしない）。



### 6.3. 複数インスタンス間のメッセージ配信同期

* 同一インスタンスに接続している参加者へは `io.to(roomId).emit('chat:message', ...)` により即時配信される。
* **別インスタンスに接続している参加者への同期**:
* 入室済みクライアントは、一定間隔（例: **3秒間隔**）で `GET /api/chat/rooms/:roomId/messages?afterId=<保持中の最大ID>` を呼び出す（または他インスタンスからの投稿を補完取得する）。
* 取得した差分メッセージは `chatState` のID重複排除ロジックを通すため、同一インスタンスからのWebSocket配信とDB同期取得の両方が届いても画面上は1件のみ表示される。


* **接続先が別の2台を使う確認方法**:
* ローカル環境で環境変数 `PORT=3000` と `PORT=3001` を指定して2プロセス起動し、両方とも同じ Neon の `DATABASE_URL` を向ける。
* ブラウザAは `http://localhost:3000/chat`、ブラウザBは `http://localhost:3001/chat` を開き、相互のメッセージ同期および合計5名制限・6人目拒否を検証する。



---

## 7. セキュリティ・入力検証・例外処理設計（DES-CHAT-006）

### 7.1. 入力バリデーション（サーバー側必須・クライアント側補助）

* **型チェック**: `typeof username === 'string'` かつ `typeof comment === 'string'` であること。
* **空白除去と空文字禁止**: `const trimmedName = username.trim()`, `const trimmedComment = comment.trim()` がともに長さ1以上であること（半角スペース・全角スペース・改行のみは拒否）。
* **文字数上限（コードポイント単位）**:
* `Array.from(trimmedName).length` が **1〜20文字** 以内であること。
* `Array.from(trimmedComment).length` が **1〜500文字** 以内であること。
* 保存時は前後の不要な空白を除去した `trimmedName` と `trimmedComment` をDBへ保存する。



### 7.2. 画面のエスケープ（XSS対策）

* **ブラウザJS（`public/chat/chatView.js`）**: ユーザー名・コメント・投稿日時のDOM挿入にはすべて `element.textContent = value` を使用し、`innerHTML` や `insertAdjacentHTML` を一切使用しない。
* **EJS（`views/chat/index.ejs`）**: サーバー側からの初期値埋め込みには `<%= ... %>` のみを使用する。

### 7.3. エラー処理と秘密情報管理

* **HTTPリクエスト**: `chatController.ts` 内の `try / catch` で捕捉し、想定内の業務エラー（400/403）はJSONで返却、予期しないシステム例外は `next(error)` へ渡して既存の共通エラーハンドラーで処理する。
* **Socketイベント**: 各イベントハンドラ（`chat:join`, `chat:send`, `chat:heartbeat`）全体を `try / catch` で囲み、サーバープロセスが未処理例外でクラッシュするのを防ぐ。エラー時は `console.error('[chat]', ...)` に詳細を記録し、クライアントには内部エラー詳細やSQL文を伏せた安全なエラーメッセージのみを `ack` で返す。
* **秘密情報**: `DATABASE_URL` はサーバー側の `db.ts`（`process.env.DATABASE_URL`）のみで読み込み、フロントエンドやログに露出させない。

---

## 8. Vercel Functions（Fluid compute）およびローカル起動設計（DES-CHAT-007）

### 8.1. サーバー起動構成（Vercel と ローカルの両立）

既存の `index.ts` は末尾で無条件に `app.listen(port)` を実行しているが、Vercel Functions ではプラットフォーム側がHTTPサーバーのポートバインドを制御するため、以下のように分離する。

* **`src/app.ts`**: Express インスタンス（`app`）を生成し、全ミドルウェア・ルーターを設定して `export default app` する。
* **`src/server.ts`**: `createServer(app)` で `httpServer` を生成し、`new Server(httpServer, { transports: ['websocket'] })` をアタッチしてチャットイベントを登録し、`export default httpServer` する。
* **`index.ts`（エントリーポイント）**:
* `httpServer` をデフォルトエクスポート（`export default httpServer`）し、Vercel Functions の実行対象とする。
* ローカル実行時のみ待機するよう、Vercel環境変数がない場合（`if (!process.env.VERCEL)`）に限り `httpServer.listen(port)` を実行する（二重 `listen` の防止）。



### 8.2. `vercel.json` および環境変数・WebSocket限定設定

* **`vercel.json`**:
Vercel に `index.ts` をサーバーレス関数（Node.js / Fluid compute）として認識させ、WebSocket および全ルートをルーティングする設定を配置する。
* `functions`: `"index.ts": { "maxDuration": 300 }`（Hobbyプラン上限の300秒を設定。Fluid compute は Vercel プロジェクト設定画面で有効化）。
* `rewrites`: `[{ "source": "/(.*)", "destination": "/index.ts" }]`（静的ファイル `public/*` は Vercel の CDN 優先配信または Express static 経由で配信）。


* **WebSocket限定設定（双方向統一）**:
* サーバー側: `new Server(httpServer, { path: '/socket.io/', transports: ['websocket'] })`
* クライアント側: `io({ path: '/socket.io/', transports: ['websocket'], reconnection: true, reconnectionDelay: 1000, reconnectionDelayMax: 5000 })`
* これにより HTTP long-polling を完全に無効化し、複数インスタンス環境での `400 Session ID unknown` を防止する。


* **環境変数**:
* `DATABASE_URL`: Neon PostgreSQL 接続文字列（Vercel の Environment Variables に登録）。
* `AI_V2_ENABLED`: 既存仕様通り未設定または `false`（AI V2 API の公開停止状態を維持）。



### 8.3. 参照公式資料と判断理由

* **確認日**: 2026-12-08
* **参照URL**:
* Vercel Functions WebSocket 対応: `https://vercel.com/docs/functions/websockets`
* Vercel Fluid compute 仕様・`maxDuration`: `https://vercel.com/docs/fluid-compute`
* Socket.IO Server / Client トランスポート設定: `https://socket.io/docs/v4/server-options/#transports`


* **判断理由**:
1. Vercel Functions は Fluid compute 有効時に WebSocket 接続をサポートするが、インスタンス間のスティッキーセッションが保証されないため、HTTP long-polling を禁止し `transports: ["websocket"]` に限定する必要がある。
2. `maxDuration`（最大300秒）到達時にサーバー側から強制切断されるため、クライアント側の自動再接続＋DB上の座席有効期限（60秒＋ハートビート更新）および `afterId` によるDB差分同期を組み合わせることで、サーバーレス環境でも定員5名保証と欠損のない履歴復元を両立できる。



---

## 9. 前提および未確定事項のまとめ

### 9.1. 前提条件

* 既存の Neon PostgreSQL データベース（`db.ts` の `pool`）および Express 5 / TypeScript 環境をそのまま利用する。
* ログイン機能は設けず、1つのブラウザタブ（1 Socket接続）を1席としてカウントする。
* ルームは初期実装では単一のデフォルトルーム（`room_id = 'default'`）を使用し、DB設計上は複数ルーム拡張可能な構造とする。

### 9.2. 未確定事項（実装前〜テスト時に実環境で確認する項目）

* **Vercel プロジェクトの実設定値**: 対象 Vercel プロジェクトのプラン（Hobby / Pro）、設定画面上の Fluid compute 有効状態、および実測での `maxDuration` 切断秒数（早期デプロイ工程 A で実機確認する）。
* **文字数上限の最終確認**: 本設計ではユーザー名20文字・コメント500文字としたが、要望書やテスト基準に合わせて調整が必要な場合は `chatMessageService.ts` と SQL の `CHECK` 制約を同時に変更する。

```

---

### 保存用コマンド（PowerShell）

VS Code のターミナルで以下を実行すると、`docs/chat/03_design.md` を自動生成できます。

```powershell
New-Item -ItemType Directory -Force -Path "docs/chat" | Out-Null

```

（上記の Markdown 内容を `docs/chat/03_design.md` に貼り付けて保存してください）

確認が終わりましたら、次は **ステップ3：実装手順書（`docs/chat/04_implementation.md`）の作成とA〜Fの段階的実装** に進めます！