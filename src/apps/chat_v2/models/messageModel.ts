import { pool } from "../../../../db";

export interface ChatV2MessageRow {
  id: number;
  room_id: string;
  sender_name: string;
  content: string;
  created_at: string;
}

export class MessageModel {
  // メッセージをDBへ保存し確定レコードを返す
  async insertMessage(params: {
    roomId: string;
    seatId: string;
    senderName: string;
    content: string;
  }): Promise<ChatV2MessageRow> {
    const result = await pool.query<ChatV2MessageRow>(
      `INSERT INTO chat_v2_messages (room_id, seat_id, sender_name, content)
       VALUES ($1, $2, $3, $4)
       RETURNING id::int AS id, room_id, sender_name, content, created_at`,
      [params.roomId, params.seatId, params.senderName, params.content]
    );
    return result.rows[0];
  }

  // 最新20件を取得し、古い順（id ASC）に並べ替えて返す
  async findRecentMessages(roomId: string, limit = 20): Promise<ChatV2MessageRow[]> {
    const result = await pool.query<ChatV2MessageRow>(
      `SELECT id::int AS id, room_id, sender_name, content, created_at
       FROM (
         SELECT id, room_id, sender_name, content, created_at
         FROM chat_v2_messages
         WHERE room_id = $1
         ORDER BY id DESC
         LIMIT $2::int
       ) sub
       ORDER BY id ASC`,
      [roomId, limit]
    );
    return result.rows;
  }
}