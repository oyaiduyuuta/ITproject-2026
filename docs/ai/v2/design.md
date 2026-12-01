```markdown
# AI質問アプリ V2 設計書

## 1. 全体構成と設計方針

V1のExpress / TypeScript / Neon (PostgreSQL) / `@google/genai` の基盤を維持しつつ、V1のルート・テーブル・画面とは完全に分離した形でV2の画面・API・DBテーブルを追加する[cite: 1, 5]。
※なお、添付ログでは文字数上限により `src/apps/ai/` 配下および `package.json` の詳細コードが途中で省略されているため、既存V1のDBテーブル名・停止制御環境変数名・EJS/静的ファイルの細部については実装着手前にリポジトリ実ファイルで最終確認（要確認）とする[cite: 5]。

### 1.1 ファイル構成と役割（DES-V2-05 対応）

| パス | 区分 | 役割 |
| :--- | :--- | :--- |
| `index.ts` | 既存追記 | V2用の画面ルーター（`/ai/v2`）およびAPIルーター（`/api/ai/v2`）をマウントする。JSONボディサイズ上限（`16kb`）をV2 APIに適用する[cite: 5]。 |
| `db.ts` | 既存流用 | Neon (PostgreSQL) への接続プール `pool` を提供する（V1・TODOと共通利用）[cite: 5]。 |
| `sql/ai/040_create_ai_conversations.sql` | 新規作成 | V2専用の会話テーブル（`ai_conversations`）および往復テーブル（`ai_conversation_turns`）を作成するDDL（命名・連番は既存 `sql/` 配下を確認のうえ確定）[cite: 5, 7]。 |
| `src/apps/ai/v2/aiV2Router.ts` | 新規作成 | `/ai/v2/` の画面表示ルートおよび `/api/ai/v2/conversations` 配下のAPIルーティング、公開停止ミドルウェアを定義する[cite: 2, 5]。 |
| `src/apps/ai/v2/aiV2Controller.ts` | 新規作成 | HTTPリクエストのバリデーション（会話ID形式・文字数）、ステータスコード制御（200 / 201 / 400 / 404 / 503）、エラーレスポンス整形を担当する[cite: 5]。 |
| `src/apps/ai/v2/aiV2Model.ts` | 新規作成 | `ai_conversations` および `ai_conversation_turns` に対するパラメーター化SQLクエリ（作成・一覧・存在確認・最新20件/5件取得・保存）を実行する[cite: 5]。 |
| `src/apps/ai/v2/aiV2Service.ts` | 新規作成 | 過去最新5往復（`user`/`model`）＋今回質問（`user`）の `contents` 構築と、`@google/genai` を用いたGemini API呼び出しを担当する（モデル名・タイムアウト設定はV1 `aiService.ts` を踏襲）[cite: 5, 6]。 |
| `views/ai/v2/index.ejs` | 新規作成 | `/ai/v2/` の画面テンプレート（会話一覧、新規作成フォーム、履歴表示エリア、質問送信フォーム）[cite: 5]。 |
| `public/ai/v2/ai-v2.js` | 新規作成 | ブラウザ側の非同期通信（`fetch`）、会話選択・切替、DOM描画（`textContent` 使用）、通信中ボタン無効化および失敗時の入力保持制御を行う[cite: 5]。 |

---

## 2. 設計詳細一覧

### DES-V2-01：画面設計・フロントエンド制御
- **対応要件**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-04`, `REQ-V2-05`[cite: 5]
- **画面URL**: `GET /ai/v2/`[cite: 5]
- **画面構成**:
  1. **ナビゲーション**: TOP（`/`）、TODO（`/todo`）、V1（`/ai/`）への戻りリンク。
  2. **新規会話作成エリア**: 会話名入力欄（1〜50文字）と「作成」ボタン[cite: 1, 5]。
  3. **会話一覧エリア**: 作成済み会話の一覧を表示し、選択中の会話を視覚的に区別する。クリックで選択会話を切り替える[cite: 5]。
  4. **履歴表示エリア**: 選択中の会話に紐づく最新20往復を古い順（上から下へ時系列昇順）に表示する。0件の場合は「まだ履歴がありません」等の案内を表示する[cite: 1, 5]。
  5. **質問送信エリア**: 質問入力テキストエリア（1〜2,000文字）と「送信」ボタン[cite: 1, 5]。
- **画面状態遷移と失敗時動作**:
  - **初期表示・再読み込み時**: `GET /api/ai/v2/conversations` で会話一覧を再取得して描画する（選択状態は未選択または一覧からユーザーが再選択して `GET /api/ai/v2/conversations/:id/turns` を取得）[cite: 5]。
  - **会話切替時**: 選択された会話IDに対して `GET /api/ai/v2/conversations/:id/turns` を呼び出し、前の会話の表示内容をクリアしたうえで対象会話の最新20往復のみを描画する[cite: 5, 6]。
  - **XSS対策**: ユーザーが入力した会話名・質問文およびGeminiの回答文の描画には必ず `element.textContent` を使用し、`innerHTML` は使用しない[cite: 5]。
  - **重複送信防止と失敗時復帰**: 会話作成・質問送信の通信中は送信ボタンおよび関連入力の重複操作を無効化（`disabled`）する。成功時は入力欄をクリアして画面に反映し、失敗時（400 / 404 / 500 / 503 / ネットワークエラー）はエラーメッセージを表示したうえで**入力欄の文字列を保持したまま**ボタン操作を復帰させ、自動再送は行わない[cite: 1, 5, 6]。

---

### DES-V2-02：API仕様（エンドポイント・入出力・ステータスコード）
- **対応要件**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-04`, `REQ-V2-05`, `REQ-V2-06`[cite: 5]
- **共通仕様**:
  - リクエスト・レスポンス形式は `application/json` とする[cite: 1]。
  - リクエストJSON本文サイズは **16 KiB（16,384 bytes）以内** とし、超過時は `413` または `400` を返す[cite: 1, 5]。
  - 公開環境停止フラグ有効時は、以下の全V2 APIで処理を実行せず **`503 Service Unavailable`** を返す[cite: 5]。

#### 1. 会話一覧の取得
- **メソッド / URL**: `GET /api/ai/v2/conversations`[cite: 5]
- **入力**: なし
- **応答（200 OK）**:
  ```json
  {
    "items": [
      { "id": 12, "title": "合言葉テスト", "created_at": "2026-12-01T04:00:00.000Z" }
    ]
  }

```

※0件の場合は `{ "items": [] }` を返す。

#### 2. 新規会話の作成

* **メソッド / URL**: `POST /api/ai/v2/conversations`


* **入力（JSON）**: `{ "title": "会話名" }`


* **バリデーション**:
* `title` が文字列であること。
* 前後の空白（`trim()`）を除いた長さが **1〜50 Unicodeコードポイント**（`Array.from(trimmed).length` で判定）であること。


* 不正時は **`400 Bad Request`** を返し、DB登録を行わない。




* **応答（201 Created）**:
```json
{
  "item": { "id": 13, "title": "会話名", "created_at": "2026-12-01T04:05:00.000Z" }
}

```



#### 3. 会話履歴（最新20往復）の取得

* **メソッド / URL**: `GET /api/ai/v2/conversations/:id/turns`


* **パスパラメーター**: `:id`（正の整数からなる会話ID）


* **バリデーション・存在確認**:
* `:id` が正の整数でない場合は **`400 Bad Request`**。


* 該当IDの会話が `ai_conversations` に存在しない場合は **`404 Not Found`**。




* **応答（200 OK）**:
```json
{
  "items": [
    {
      "id": 101,
      "conversation_id": 12,
      "prompt": "合言葉は『しろくま47』です。",
      "response_text": "合言葉は『しろくま47』ですね。",
      "created_at": "2026-12-01T04:01:00.000Z"
    }
  ]
}

```


※対象会話の最新20往復を古い順（`id ASC`）で返す。履歴が0件の会話は `{ "items": [] }` を返す。



#### 4. 質問送信・回答取得・1往復保存

* **メソッド / URL**: `POST /api/ai/v2/conversations/:id/turns`


* **パスパラメーター**: `:id`（正の整数からなる会話ID）


* **入力（JSON）**: `{ "prompt": "質問文" }`


* **バリデーション・存在確認**:
* `:id` が正の整数でない場合は **`400 Bad Request`**（Gemini未呼出）。


* `prompt` が文字列であり、前後空白を除いて空でなく、全体の長さが **1〜2,000 Unicodeコードポイント**（`Array.from(prompt).length`）であること。違反時は **`400 Bad Request`**（Gemini未呼出）。


* 該当IDの会話が存在しない場合は **`404 Not Found`**（Gemini未呼出）。




* **応答（201 Created）**:
```json
{
  "item": {
    "id": 102,
    "conversation_id": 12,
    "prompt": "さっきの合言葉は何ですか？",
    "response_text": "合言葉は『しろくま47』です。",
    "created_at": "2026-12-01T04:02:00.000Z"
  }
}

```



---

### DES-V2-03：データベース設計（テーブル・制約・取得順）

* **対応要件**: `REQ-V2-01`, `REQ-V2-02`, `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`, `REQ-V2-06`


* V1の履歴テーブルには一切変更を加えず、V2専用テーブルを2つ新設する。すべてのSQLはプレースホルダー（`$1`, `$2`...）を用いたパラメーター化クエリで実行する。



#### 1. `ai_conversations`（会話テーブル）

| 列名 | データ型 | 制約 | 説明 |
| --- | --- | --- | --- |
| `id` | `SERIAL` (または `INTEGER GENERATED ALWAYS AS IDENTITY`) | `PRIMARY KEY` | 会話ID（DB自動採番）

 |
| `title` | `VARCHAR(100)` (または `TEXT`) | `NOT NULL` | 会話名（アプリ側で1〜50コードポイント検証）

 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 作成日時

 |

* **会話一覧の並び順**: 新しい会話または作成順で取得（例：`ORDER BY id DESC`）。



#### 2. `ai_conversation_turns`（会話往復テーブル）

| 列名 | データ型 | 制約 | 説明 |
| --- | --- | --- | --- |
| `id` | `SERIAL` (または `INTEGER GENERATED ALWAYS AS IDENTITY`) | `PRIMARY KEY` | 往復ID（DB自動採番）

 |
| `conversation_id` | `INTEGER` | `NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE` | 外部キー（所属する会話ID）

 |
| `prompt` | `TEXT` | `NOT NULL` | ユーザーの質問文（1〜2,000コードポイント）

 |
| `response_text` | `TEXT` | `NOT NULL` | Geminiの回答文

 |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | 作成日時

 |

* **インデックス**: `CREATE INDEX idx_ai_conversation_turns_conv_id_id ON ai_conversation_turns (conversation_id, id DESC);`
* **履歴取得の並び順（重要）**:
* **画面表示用（最新20往復）**: `WHERE conversation_id = $1 ORDER BY id DESC LIMIT 20` で最新20件を取得したあと、アプリケーション側（またはサブクエリ `ORDER BY id ASC`）で**古い順（`id ASC`）に並べ直して**返却する。


* **Gemini文脈用（最新5往復）**: `WHERE conversation_id = $1 ORDER BY id DESC LIMIT 5` で保存済みの最新5件を取得したあと、**古い順（`id ASC`）に並べ直して** `contents` 構築へ渡す。





---

### DES-V2-04：対話ロジック・処理シーケンス・異常系設計

* **対応要件**: `REQ-V2-03`, `REQ-V2-04`, `REQ-V2-05`



#### 1. `POST /api/ai/v2/conversations/:id/turns` の処理順序

1. **公開停止チェック**: V2停止フラグが有効なら即座に `503` を返却して終了。


2. **入力バリデーション**: `:id`（正の整数）および `prompt`（1〜2,000 Unicodeコードポイント）を検証。不正なら `400` を返却して終了。


3. **会話の存在確認**: `SELECT id FROM ai_conversations WHERE id = $1` を実行。0件なら `404` を返却して終了。


4. **同一会話の履歴取得**: `WHERE conversation_id = $1` に限定して保存済み最新5往復を取得し、古い順（`id ASC`）に並べる（他会話IDのレコードは絶対に混入させない）。


5. **Gemini送信データ（`contents`）の組み立て**:
* 取得した過去履歴（0〜5往復）の各往復を、順に `{ role: "user", parts: [{ text: turn.prompt }] }` と `{ role: "model", parts: [{ text: turn.response_text }] }` に展開する。


* 配列の末尾に今回の質問 `{ role: "user", parts: [{ text: prompt }] }` を追加する。


* ※新規会話の初回送信時は過去履歴が0件のため、`[{ role: "user", parts: [{ text: prompt }] }]` の1要素のみとなる。




6. **Gemini API呼び出し**: `@google/genai` の `ai.models.generateContent({ model, contents, config })` を呼び出す。タイムアウト制御はV1 `aiService.ts` に準拠する。


7. **回答検証と1往復のDB保存**:
* 回答テキスト（`response.text?.trim()`）が空でないことを検証する。


* `INSERT INTO ai_conversation_turns (conversation_id, prompt, response_text) VALUES ($1, $2, $3) RETURNING ...` を実行し、質問と回答を1往復として保存する。




8. **完了応答**: DB保存の完了を確認した後にのみ、HTTP **`201 Created`** と保存されたレコード（`item`）を返却する。



#### 2. 失敗時の動作

* **Gemini APIエラー / タイムアウト / 空回答**: DBへの `INSERT` は実行せず、サーバーの例外処理によりエラー応答（`502` / `503` / `500` 等の固定案内メッセージ）を返す。


* **DB保存失敗**: Geminiから回答を得ていてもDB保存で例外が発生した場合は `201` を返さず、エラー応答（`500` 等の固定案内メッセージ）を返す。



---

### DES-V2-05：既存機能維持・公開停止制御

* **対応要件**: `REQ-V2-06`


* **V1および他機能との分離**:
* V1のルーター（`/ai`）、コントローラー、サービス、V1用テーブルおよびTOP（`/`）・TODO（`/todo`）のコード・DBには変更を加えない。


* `index.ts` へのルート追加のみ最小限に行う。




* **公開環境でのV2 API停止制御**:
* V2ルーター（`/api/ai/v2/*`）の先頭ミドルウェアで環境変数（例：`AI_V2_ENABLED === 'true'`、未設定または `'true'` 以外は停止扱い。V1の停止制御環境変数名と統一するかは既存 `src/apps/ai/` を確認して決定）を判定する。


* 停止状態の場合は、Gemini API呼び出しやDBアクセスを一切行わず **`503 Service Unavailable`**（例：`{ "error": "現在AI V2機能を利用できません。" }`）を返す。





---

## 3. 実装前に実ファイルで確認すべき項目（要確認事項）

1. **V1の停止制御フラグ名と実装方式**（確認先：`src/apps/ai/aiRouter.ts`, `src/apps/ai/aiController.ts`）


* V1で使用している環境変数名・エラーレスポンス形式に合わせるか、V2専用変数（`AI_V2_ENABLED` 等）を併設するかを確定する。




2. **V1の `aiService.ts` の使用モデル名・タイムアウト値**（確認先：`src/apps/ai/aiService.ts`）


* ローカル疎通確認済みのモデル設定（例：`gemini-3.5-flash-lite` 等）とタイムアウト値をV2でも共通利用または踏襲する。


3. **既存 `sql/` ディレクトリのファイル命名・実行方法**（確認先：`sql/` 配下および `package.json`）


* `sql/ai/` 配下の連番規則（例：`040_create_ai_conversations.sql`）とNeonへのSQL適用手順を確認する。





```

```