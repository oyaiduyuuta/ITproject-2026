import { Pool } from "pg";

// 既存のDB接続プールがある場合はそちらを import しても構いません
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

export interface ChatMessage {
  id: number;
  post_number: number;
  sender_name: string;
  body: string;
  created_at: string;
}

/**
 * 新しいチャットメッセージをDBに保存し、保存されたレコードを返す
 */
export async function createChatMessage(
  senderName: string,
  body: string
): Promise<ChatMessage> {
  const query = `
    INSERT INTO chat_messages (sender_name, body)
    VALUES ($1, $2)
    RETURNING id, post_number, sender_name, body, created_at
  `;
  const values = [senderName, body];
  const result = await pool.query(query, values);
  return result.rows[0];
}

/**
 * 最新のチャット履歴を最大20件取得し、古い順（時系列順）に並べ替えて返す
 */
export async function getRecentChatMessages(
  limit: number = 20
): Promise<ChatMessage[]> {
  const query = `
    SELECT id, post_number, sender_name, body, created_at
    FROM chat_messages
    ORDER BY id DESC
    LIMIT $1
  `;
  const result = await pool.query(query, [limit]);
  // 画面の上から下へ時系列順に表示するため reverse() する
  return result.rows.reverse();
}