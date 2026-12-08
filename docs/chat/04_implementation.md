確認済みの要件定義書（`docs/chat/02_requirements.md`）、設計書（`docs/chat/03_design.md`）、および既存プロジェクト構成（`package.json`、`index.ts`、`db.ts`、`tsconfig.json` 等）に基づき、ステップ3の実装手順書（`docs/chat/04_implementation.md`）を作成しました。

以下の Markdown をそのまま `docs/chat/04_implementation.md` に保存して、工程 A から順に進めてください。

---

```markdown
# リアルタイムチャット機能 実装手順書 (`docs/chat/04_implementation.md`)

- **作成日**: 2026-12-08
- **対象システム**: ITproject-2026（Express 5 / TypeScript / EJS / Neon PostgreSQL / Socket.IO）
- **参照ドキュメント**: `01_request.md`, `docs/chat/02_requirements.md`, `docs/chat/03_design.md`

---

## 0. 事前確認：既存プロジェクトの根拠情報と不明箇所の調べ方

実装を始める前に、既存リポジトリから判明している根拠情報と、環境依存で事前に確認すべき項目を整理する。

### 0.1. 既存リポジトリの根拠情報
- **npm スクリプト**（`package.json` より）:
  - 開発起動: `npm run dev`（実体: `tsx watch ./index.ts`）
  - ビルド（型チェック＆出力）: `npm run build`（実体: `tsc`）
  - 本番起動: `npm start`（実体: `node ./dist/index.js`）
- **サーバー起動箇所**（`index.ts` より）:
  - `index.ts` で Express アプリ生成・ミドルウェア設定・ルート登録を行い、末尾で `app.listen(3000)` を直接実行している。
- **既存ルート構成**（`index.ts` より）:
  - `GET /`、`GET /todo`、`/api/v1/todos`、`/ai`、`/ai/v2`、`/api/ai/v2`、`GET /api/db-check`
- **DB接続・環境変数**:
  - `db.ts` から `pool` をインポートして利用する。
  - ローカルの `.env` には `DATABASE_URL`（Neon接続文字列）等が定義されている（実値は出力・コミット禁止）。

### 0.2. 不明箇所の調べ方（コマンド）
作業前にプロジェクトルートで以下を実行し、`db.ts` が参照している環境変数名、`tsconfig.json` の出力先（`outDir`）、既存エラー処理の書き方を確認する。

```powershell
# db.ts と tsconfig.json と TODOコントローラーの参照
Get-Content db.ts, tsconfig.json, src\apps\todo\todoController.ts

```

> **DB接続変数の再利用方針**: `db.ts` で `process.env.DATABASE_URL` を使用している場合はそれをそのまま再利用する。もし `DATABASE_URL_POOLED` を使う設計になっている場合も `db.ts` の `pool` を共通利用すれば接続設定を一本化できる。

---

## 工程 A：既存動作確認・ブランチ作成・Socket.IO導入・Vercel向け起動構成・早期デプロイ

### 1. 目的と対応ID

* **目的**: 既存機能の正常動作を確認したうえで作業ブランチを作成し、`socket.io` を導入する。Express の `app` と `httpServer` を分離して Vercel Functions（Fluid compute）とローカル起動の両方に対応させ、最小構成の `/chat` と WebSocket 接続を早期デプロイで確認する。
* **対応ID**: `REQ-CHAT-001`, `REQ-CHAT-011`, `REQ-CHAT-012` / `DES-CHAT-001`, `DES-CHAT-007`

### 2. 変更・追加ファイル

* `package.json` / `package-lock.json`（`socket.io` 追加）
* `src/app.ts`（新規：Express アプリ定義を `index.ts` から切り出し）
* `src/server.ts`（新規：`createServer(app)` と `Server(httpServer, { transports: ['websocket'] })` の統合）
* `index.ts`（変更：`export default httpServer` とローカル専用 `listen` の分離）
* `vercel.json`（新規：Vercel Functions 実行対象・`maxDuration: 300`・ルーティング設定）
* `src/apps/chat/chatRouter.ts` / `src/apps/chat/chatController.ts`（新規：`GET /chat` 最小表示）
* `views/chat/index.ejs` / `public/chat/chat.js`（新規：最小画面と WebSocket 接続確認）

### 3. 追加・変更する処理（最小コード例）

#### (1) `src/app.ts`（Expressアプリ分離）

```ts
import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import { pool } from '../db';
import todoRouter from './apps/todo/todoRouter';
import aiRouter from './apps/ai/aiRouter';
import { aiV2PageRouter, aiV2ApiRouter } from './apps/ai/v2/aiV2Router';
import { chatPageRouter, chatApiRouter } from './apps/chat/chatRouter';

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(process.cwd(), 'public')));

app.set('view engine', 'ejs');
app.set('views', path.join(process.cwd(), 'views'));

app.use('/api/v1/todos', todoRouter);
app.use('/ai', aiRouter);
app.use('/ai/v2', aiV2PageRouter);
app.use('/api/ai/v2', aiV2ApiRouter);
app.use('/chat', chatPageRouter);
app.use('/api/chat', chatApiRouter);

app.get('/', (_req: Request, res: Response): void => {
  res.send('Hello World!');
});

app.get('/todo', (_req: Request, res: Response): void => {
  res.render('todo/index');
});

app.get('/api/db-check', async (_req: Request, res: Response) => {
  try {
    const result = await pool.query('SELECT 1 AS connection_test');
    res.json({
      status: 'ok',
      database: result.rows[0].connection_test === 1 ? 'connected' : 'error',
    });
  } catch (error) {
    console.error('DB接続確認に失敗しました。', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

// 404ハンドラー
app.use((req: Request, res: Response): void => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not Found' } });
    return;
  }
  res.status(404).send('404 Not Found');
});

// 共通エラーハンドラー
app.use((err: unknown, req: Request, res: Response, _next: NextFunction): void => {
  console.error('[App Error]', err);
  if (req.path.startsWith('/api/')) {
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'サーバーエラーが発生しました。' } });
    return;
  }
  res.status(500).send('Internal Server Error');
});

export default app;

```

#### (2) `src/server.ts`（HTTPサーバーと Socket.IO の統合）

```ts
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import app from './app';

const httpServer = createServer(app);

export const io = new Server(httpServer, {
  path: '/socket.io/',
  transports: ['websocket'],
});

io.on('connection', (socket) => {
  console.log('[chat] connected:', socket.id);
  socket.on('disconnect', (reason) => {
    console.log('[chat] disconnected:', socket.id, reason);
  });
});

export default httpServer;

```

#### (3) `index.ts`（Vercel向けエクスポートとローカル専用 listen の分離）

```ts
import 'dotenv/config';
import httpServer from './src/server';

const port = Number(process.env.PORT) || 3000;

// ローカル実行時のみポート待機（Vercel環境では二重listenを防ぐ）
if (!process.env.VERCEL) {
  httpServer.listen(port, (): void => {
    console.log(`Server started: http://localhost:${port}`);
  });
}

// Vercel Functions の実行対象として HTTP サーバーをエクスポート
export default httpServer;

```

#### (4) `vercel.json`（Vercel Functions 実行設定）

```json
{
  "\$schema": "[https://openapi.vercel.sh/vercel.json](https://openapi.vercel.sh/vercel.json)",
  "functions": {
    "index.ts": {
      "maxDuration": 300
    }
  },
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/index.ts"
    }
  ]
}

```

#### (5) `views/chat/index.ejs` と `public/chat/chat.js`（最小接続確認）

```html
<!-- views/chat/index.ejs -->
<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <title><%= title %></title>
</head>
<body>
  <h1><%= title %></h1>
  <p id="status">接続中...</p>
  <script src="/socket.io/socket.io.js"></script>
  <script src="/chat/chat.js" defer></script>
</body>
</html>

```

```js
// public/chat/chat.js
document.addEventListener('DOMContentLoaded', () => {
  const statusEl = document.getElementById('status');
  const socket = io({ path: '/socket.io/', transports: ['websocket'] });

  socket.on('connect', () => {
    statusEl.textContent = `接続完了 (ID: ${socket.id})`;
  });

  socket.on('connect_error', () => {
    statusEl.textContent = 'WebSocket接続に失敗しました。';
  });
});

```

### 4. コマンドと実行場所（プロジェクトルート直下）

```powershell
# 1. 既存アプリの動作確認後、作業ブランチを作成
git status
git checkout -b feat/realtime-chat

# 2. socket.io のインストール（v4系はTypeScript型定義を内蔵）
npm install socket.io

# 3. ディレクトリ作成と型チェック・ローカル起動
New-Item -ItemType Directory -Force -Path "src/apps/chat", "views/chat", "public/chat", "sql/chat" | Out-Null
npm run build
npm run dev

```

### 5. 確認操作と期待結果（ローカル＆Vercel早期デプロイ）

1. **ローカル確認**:
* `http://localhost:3000/chat` を開き、ブラウザ開発者ツール（Network → **WS** タブ）を開く。
* **期待結果**: `socket.io/?EIO=4&transport=websocket` がステータス `101 Switching Protocols` で接続され、HTTP long-polling（`transport=polling`）が発生していないこと。ターミナルに `[chat] connected: <socket.id>` が出力されること。


2. **Vercel 早期デプロイ確認**:
* Vercel ダッシュボードのプロジェクト設定（Settings → Functions）で **Fluid compute が Enabled**、Node.js バージョンが 20.x/22.x であること、Environment Variables に `DATABASE_URL` が設定されていることを確認する。
* ブランチをプッシュ（または `npx vercel` でプレビューデプロイ）し、公開URLの `/chat` にアクセスする。
* **期待結果**: 公開URLでも `101 Switching Protocols` で WebSocket 接続が成立し、Vercel の Logs（Runtime Logs）に `[chat] connected:` が出力されること。



### 6. つまずいたときの切り分け

* **`/chat` が 404 になる**: `src/app.ts` で `app.use('/chat', chatPageRouter)` が 404 ハンドラーより前に登録されているか確認する。
* **HTTP 400 (`Session ID unknown`) や polling になる**: サーバー側 `new Server` とクライアント側 `io(...)` の両方に `transports: ['websocket']` が指定されているか確認する。
* **Vercel で起動エラー・タイムアウト**: `index.ts` で `if (!process.env.VERCEL)` による `listen` スキップと `export default httpServer` があるか確認する。

---

## 工程 B：検証用 Neon への SQL 適用・Model での投稿保存と最新 20 件取得

### 1. 目的と対応ID

* **目的**: 検証用 Neon データベースにチャット履歴テーブル（`chat_messages`）と座席管理テーブル（`chat_room_seats`）を作成し、Model 層でパラメータ化クエリによる投稿保存と「最新20件を古い順（昇順）に取得」する処理を実装する。
* **対応ID**: `REQ-CHAT-002`, `REQ-CHAT-003`, `REQ-CHAT-007` / `DES-CHAT-003`

### 2. 変更・追加ファイル

* `sql/chat/050_create_chat_tables.sql`（新規）
* `src/apps/chat/chatMessageModel.ts`（新規）

### 3. 追加・変更する処理（最小コード例）

#### (1) `sql/chat/050_create_chat_tables.sql`

```sql
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id VARCHAR(50) NOT NULL DEFAULT 'default',
  username VARCHAR(20) NOT NULL CHECK (char_length(btrim(username)) BETWEEN 1 AND 20),
  comment VARCHAR(500) NOT NULL CHECK (char_length(btrim(comment)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_id_id
  ON chat_messages (room_id, id DESC);

CREATE TABLE IF NOT EXISTS chat_room_seats (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_id VARCHAR(50) NOT NULL,
  seat_token VARCHAR(64) NOT NULL UNIQUE,
  socket_id VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_room_seats_room_expires
  ON chat_room_seats (room_id, expires_at);

```

#### (2) `src/apps/chat/chatMessageModel.ts`

```ts
import { pool } from '../../../db';

export interface ChatMessage {
  id: number;
  room_id: string;
  username: string;
  comment: string;
  created_at: string;
}

export const insertChatMessage = async (
  roomId: string,
  username: string,
  comment: string
): Promise<ChatMessage> => {
  const result = await pool.query<ChatMessage>(
    `INSERT INTO chat_messages (room_id, username, comment)
     VALUES ($1, $2, $3)
     RETURNING id, room_id, username, comment, created_at`,
    [roomId, username, comment]
  );
  return result.rows[0];
};

export const getLatestMessagesOldestFirst = async (
  roomId: string,
  limit = 20
): Promise<ChatMessage[]> => {
  const result = await pool.query<ChatMessage>(
    `SELECT id, room_id, username, comment, created_at
     FROM (
       SELECT id, room_id, username, comment, created_at
       FROM chat_messages
       WHERE room_id = $1
       ORDER BY id DESC
       LIMIT $2
     ) AS recent
     ORDER BY id ASC`,
    [roomId, limit]
  );
  return result.rows;
};

export const getMessagesAfterId = async (
  roomId: string,
  afterId: number,
  limit = 50
): Promise<ChatMessage[]> => {
  const result = await pool.query<ChatMessage>(
    `SELECT id, room_id, username, comment, created_at
     FROM chat_messages
     WHERE room_id = $1 AND id > $2
     ORDER BY id ASC
     LIMIT $3`,
    [roomId, afterId, limit]
  );
  return result.rows;
};

```

### 4. コマンドと実行場所（プロジェクトルート直下）

```powershell
# 検証用 Neon に SQL を適用する（.env の DATABASE_URL を使用）
node -e "require('dotenv').config(); const fs = require('fs'); const { Pool } = require('pg'); const pool = new Pool({ connectionString: process.env.DATABASE_URL }); pool.query(fs.readFileSync('sql/chat/050_create_chat_tables.sql', 'utf8')).then(() => { console.log('Chat tables created'); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });"

```

### 5. 確認操作と期待結果

* Neon コンソールの Tables 画面（または `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`）を確認する。
* **期待結果**: `chat_messages` と `chat_room_seats` の2テーブルとインデックスが作成されていること。

### 6. つまずいたときの切り分け

* **`DATABASE_URL` 接続エラー**: `.env` に正しい検証用 Neon の接続文字列が設定されているか確認する（本番用DBと混同しないこと）。
* **SQL構文エラー**: `050_create_chat_tables.sql` の文字コードが UTF-8（BOMなし）になっているか確認する。

---

## 工程 C：投稿フォーム・サーバー検証・保存後の同一ルーム配信・2タブ確認

### 1. 目的と対応ID

* **目的**: ユーザー名とコメントの入力フォームを実装し、サーバー側の入力検証（型・前後空白・文字数上限）→ Neon への保存 → 同一ルームへのリアルタイム配信（`chat:message`）→ ID重複排除による単一表示を2タブで確認する。
* **対応ID**: `REQ-CHAT-002`, `REQ-CHAT-003`, `REQ-CHAT-004`, `REQ-CHAT-008`, `REQ-CHAT-010` / `DES-CHAT-002`, `DES-CHAT-004`, `DES-CHAT-006`

### 2. 変更・追加ファイル

* `src/apps/chat/chatMessageService.ts`（新規：入力検証・保存サービス）
* `src/apps/chat/chatSocketHandler.ts`（新規：`chat:send` 受信・検証・保存・`io.to(roomId).emit`）
* `views/chat/index.ejs`（変更：履歴表示エリア・ユーザー名入力・コメント入力・送信フォーム追加、`<%= ... %>` のみ使用）
* `public/chat/chatState.js` / `public/chat/chatView.js` / `public/chat/chat.js`（新規・変更：`textContent` 描画、ID重複排除）

### 3. 追加・変更する処理（実装のポイント）

* **サーバー検証（`chatMessageService.ts`）**:
* `typeof username === 'string'` かつ `typeof comment === 'string'` を検証。
* `const trimmedName = username.trim()`, `const trimmedComment = comment.trim()` を行い、`Array.from(trimmedName).length` が 1〜20、`Array.from(trimmedComment).length` が 1〜500 であることを確認する。
* DB保存成功後にのみ `io.to(roomId).emit('chat:message', { message })` を実行し、送信元には `ack({ ok: true, message })` を返す。


* **フロントエンド描画（`chatState.js` / `chatView.js`）**:
* `chatState.js` に `renderedIds = new Set()` を持たせ、`chat:message` と `ack` のどちらが先に届いても同じ `message.id` は1回だけDOMへ追加する。
* ユーザー名・コメントの描画はすべて `div.textContent = msg.username` のように `textContent` を使い、`innerHTML` を禁止する。



### 4. コマンドと実行場所

```powershell
npm run build
npm run dev

```

### 5. 確認操作と期待結果

1. ブラウザで `http://localhost:3000/chat` を **2つのタブ（タブA・タブB）** で開く。
2. タブAからユーザー名「田中」、コメント「こんにちは」を送信する。
* **期待結果**: タブA・タブBの**両方**に「田中: こんにちは」が**各1件だけ**即時に表示され、Neon の `chat_messages` に1行だけ保存される。


3. タブBから `<script>alert('xss')</script>` をコメントとして送信する。
* **期待結果**: アラートダイアログは実行されず、画面上に文字列 `<script>alert('xss')</script>` がそのまま表示される。


4. 空白のみや501文字以上のコメントを送信する。
* **期待結果**: サーバーからエラー `ack` が返り、エラーメッセージ表示と入力内容の保持が行われ、他タブには配信されない。



### 6. つまずいたときの切り分け

* **片方のタブにしか表示されない**: 両タブが同じ `roomId`（`'default'`）に対して `socket.join(roomId)` を完了しているか、サーバーログで確認する。
* **送信者本人に2件表示される**: `chatState.js` の `renderedIds.has(message.id)` による重複排除が `ack` と `chat:message` の両経路を通っているか確認する。

---

## 工程 D：5人制限・切断時の席解放・再入室と履歴同期・画面への例外表示

### 1. 目的と対応ID

* **目的**: 1ルーム最大5接続の定員制限を実装し、6人目（6接続目）の入室・履歴閲覧・投稿を制限する。また、切断時の送信抑止・席解放、再接続時の自動再入室・最新20件再取得、リスナー増殖防止、および DB/通信エラー時の画面案内を実装する。
* **対応ID**: `REQ-CHAT-004`, `REQ-CHAT-005`, `REQ-CHAT-006`, `REQ-CHAT-009` / `DES-CHAT-002`, `DES-CHAT-004`, `DES-CHAT-005`

### 2. 変更・追加ファイル

* `src/apps/chat/chatSeatModel.ts`（新規：トランザクション排他制御付きの座席確保・解放・ハートビート延長・期限切れ削除）
* `src/apps/chat/chatSeatService.ts`（新規：定員5名判定・座席トークン発行）
* `src/apps/chat/chatSocketHandler.ts`（変更：`chat:join`・`chat:heartbeat`・`disconnect` の統合、イベント内 `try/catch`）
* `public/chat/chat.js` / `public/chat/chatView.js`（変更：満席表示・再試行ボタン・切断中の送信無効化・再接続時の自動 `chat:join`）

### 3. 追加・変更する処理（実装のポイント）

* **座席確保のトランザクション（`chatSeatModel.ts`）**:
* `BEGIN` → `SELECT pg_advisory_xact_lock(hashtext($1))` → 期限切れ削除（`expires_at <= NOW()`） → 席数カウント（`COUNT(*) < 5`） → `INSERT INTO chat_room_seats` → `COMMIT`。
* 5席埋まっている場合は `ROLLBACK` し、`ROOM_FULL` を返す（`socket.join` も履歴返却も行わない）。


* **ハートビートと切断解放**:
* クライアントは入室中、25秒ごとに `chat:heartbeat` を送信し、サーバーは `expires_at` を60秒後へ延長する。
* `disconnect` 時は `DELETE FROM chat_room_seats WHERE socket_id = $1` で即座に席を解放する。


* **リスナー増殖防止（`chat.js`）**:
* `socket.on('connect', ...)` や `socket.on('chat:message', ...)` は初期ロード時に1回だけ登録し、`connect` ハンドラ内では `emit('chat:join', ...)` のみを行う。



### 4. コマンドと実行場所

```powershell
npm run build
npm run dev

```

### 5. 確認操作と期待結果

1. ブラウザのタブ（または別ウィンドウ）を **5つ** 開いて `/chat` に接続する。
* **期待結果**: 5タブすべて入室成功し、最新20件が表示される。


2. **6つ目のタブ** で `/chat` を開く。
* **期待結果**: 画面に「満席のため入室できません（定員5名）」と表示され、履歴は表示されず、他タブで投稿しても新着が届かず、入力フォームも無効化されていること。


3. 最初の5タブのうち **1つを閉じる**。その後、6つ目のタブで「再試行」ボタンを押す。
* **期待結果**: 空いた1席に入室でき、最新20件の履歴が表示され、投稿も可能になること。


4. 開発者ツールの Network タブで一時的に `Offline` にしてから戻す（切断復帰テスト）。
* **期待結果**: Offline 中は送信ボタンが無効化され、Online に戻ると自動再入室して、切断中に他タブで投稿されたメッセージも含めて最新20件が同期されること。



### 6. つまずいたときの切り分け

* **タブを閉じても満席のままになる**: `disconnect` イベントで `socket_id` に紐づくレコードが `chat_room_seats` から削除されているか、`SELECT * FROM chat_room_seats` で確認する。
* **再接続後にメッセージが2重・3重に表示される**: `connect` イベントの中で `socket.on('chat:message', ...)` を重複登録していないか確認する。

---

## 工程 E：複数インスタンス向け同期と共有定員管理・異なる2台確認・回帰確認

### 1. 目的と対応ID

* **目的**: サーバーが複数プロセス（複数インスタンス）に分かれていても、異なるインスタンスに接続した利用者間でメッセージが同期され、かつ全インスタンス合計で1ルーム5名の定員上限が守られることを確認する。あわせて既存機能（TOP / TODO / AI / 404）の回帰確認を行う。
* **対応ID**: `REQ-CHAT-007`, `REQ-CHAT-009`, `REQ-CHAT-011` / `DES-CHAT-005`

### 2. 変更・追加ファイル

* `src/apps/chat/chatController.ts` / `src/apps/chat/chatRouter.ts`（新規：`GET /api/chat/rooms/:roomId/messages` 参加トークン検証付き差分取得API）
* `public/chat/chat.js`（変更：入室中3秒間隔での `afterId` 差分同期ポーリング追加・ID重複排除マージ）

### 3. 追加・変更する処理（実装のポイント）

* **参加資格検証付き履歴API（`chatController.ts`）**:
* リクエストヘッダ `X-Chat-Seat-Token` を受け取り、`chat_room_seats` に有効期限内の座席レコードが存在するか確認する。未入室・期限切れの場合は `403 Forbidden` を返す。


* **クライアント差分同期（`chat.js`）**:
* 入室中かつ `afterId`（保持している最大メッセージID）が存在する場合、3秒間隔で `GET /api/chat/rooms/default/messages?afterId=<最大ID>` を取得し、`chatState` にマージする。別インスタンス経由でDBに書き込まれた投稿も最大3秒以内に同期され、同一インスタンスからの WebSocket 配信と重複しても ID 判定で1件にまとまる。



### 4. コマンドと実行場所（異なる2ポートでのローカル2プロセス起動）

ターミナルを2つ開き、それぞれプロジェクトルートで実行する（同じ `.env` の検証用 Neon を参照）。

```powershell
# ターミナル1（インスタンスA: ポート3000）
\$env:PORT=3000; npm run dev

# ターミナル2（インスタンスB: ポート3001）
\$env:PORT=3001; npm run dev

```

### 5. 確認操作と期待結果

1. **異なる2インスタンス間の双方向同期**:
* ブラウザAで `http://localhost:3000/chat`、ブラウザBで `http://localhost:3001/chat` を開く。
* ブラウザAから送信したメッセージがブラウザBに、ブラウザBから送信したメッセージがブラウザAにそれぞれ1件ずつ表示されること。


2. **全台合計5名定員の排他制御**:
* ポート3000側に3タブ、ポート3001側に1タブ（合計4接続）入室させた状態にする。
* ポート3000側とポート3001側のそれぞれで新規タブをほぼ同時に開く（合計6接続目を作ろうとする）。
* **期待結果**: DBトランザクションロックにより片方（5席目）のみが入室成功し、もう片方（6席目）は満席拒否されること（`SELECT COUNT(*) FROM chat_room_seats` が 5 を超えないこと）。


3. **既存機能の回帰確認**:
* `http://localhost:3000/`（TOP）、`/todo`、`/ai`、`/ai/v2`、`/api/db-check`、存在しないURL（404）にアクセスし、すべて従来通り動作すること。



### 6. つまずいたときの切り分け

* **別ポート間の投稿が同期されない**: `GET /api/chat/rooms/default/messages?afterId=...` が `200` で返っているか開発者ツールの Network（Fetch/XHR）で確認する。`403` の場合は `X-Chat-Seat-Token` ヘッダが付与されているか確認する。

---

## 工程 F：Vercel へ再デプロイ・公開 URL での総合実測検証

### 1. 目的と対応ID

* **目的**: 完成したチャット機能を Vercel Functions（Node.js / Fluid compute）へデプロイし、公開URL上で送受信・履歴・定員管理・`maxDuration` 超過による強制切断からの復帰・既存機能を一通り検証する。
* **対応ID**: `REQ-CHAT-011`, `REQ-CHAT-012` / `DES-CHAT-007`

### 2. 変更・追加ファイル

* コミット対象全ファイル（`.env` や一時テストファイルが `git status` に含まれていないことを必ず確認する）。

### 3. コマンドと実行場所（プロジェクトルート直下）

```powershell
# 1. ビルド・型チェックと変更ファイル確認
npm run build
git status

# 2. コミット＆プッシュ（Git連携でVercel自動デプロイ、または CLI デプロイ）
git add .
git commit -m "feat: add realtime chat with Socket.IO and Neon"
git push origin feat/realtime-chat

```

### 4. 確認操作と期待結果（Vercel 公開 URL 上での実機確認）

1. **環境変数・設定の確認**:
* Vercel ダッシュボードで Fluid compute が有効、Node.js ランタイムが設定され、Environment Variables に `DATABASE_URL` が設定されていること（`AI_V2_ENABLED` は未設定または `false` のまま）。


2. **異なる端末間の送受信・履歴確認**:
* PCブラウザとスマートフォン（または別ブラウザ・シークレットウィンドウ）の2端末で公開URL `https://<デプロイ先>/chat` を開き、双方向送受信・最新20件の古い順表示・リロード復元を確認する。


3. **定員6接続目の制限確認**:
* 公開URLに対して6タブ（6接続）を開き、6接続目が満席表示となり閲覧・投稿できないことを確認する。


4. **`maxDuration` 超過による強制切断と復帰確認**:
* 公開URLで `/chat` を開いたまま `maxDuration`（例: 300秒）を超えて放置する。
* **期待結果**: Vercel Functions の実行時間上限により一度切断された後、クライアントの自動再接続により再入室と履歴同期が自動実行され、そのまま継続して投稿できること（Network の WS 欄および Vercel Runtime Logs で確認）。


5. **既存機能の回帰確認**:
* 公開URLの `/`, `/todo`, `/ai`, `/ai/v2`, 存在しないURL（404）が正常に動作すること。



### 5. つまずいたときの切り分け

* **Vercel 上で WebSocket がすぐ切れる・接続できない**: Vercel ダッシュボードの Settings → Functions で **Fluid compute** が有効になっているか再確認し、変更後は必ず再デプロイ（Redeploy）を実行する。
* **デプロイ後に旧コードが動く**: ブラウザのキャッシュをクリア（スーパーリロード `Ctrl + Shift + R`）し、Vercel の Deployments 画面で最新コミットが `Ready` になっているか確認する。

```

---

### 次の進め方

1. 上記の実装手順書を **`docs/chat/04_implementation.md`** に保存します。
2. そのまま **工程 A（`socket.io` の追加・`src/app.ts` / `src/server.ts` / `index.ts` の分離・最小 `/chat` 作成）** の実装から始めていきましょう！準備ができたら「工程Aのコードを出して」と声をかけてください。

```