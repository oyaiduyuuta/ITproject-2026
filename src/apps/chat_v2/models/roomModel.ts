import { pool } from "../../../../db";

export interface RoomAuthRow {
  id: string;
  room_name: string;
  password_hash: string;
  expires_at: string;
  closed_at: string | null;
}

export interface ActiveRoomRow {
  id: string;
  room_name: string;
  duration_minutes: number;
  created_at: string;
  expires_at: string;
  active_seats: number;
}

export class RoomModel {

    // 指定ルームを終了状態にし、残っている席をすべて一括解放する
  async closeRoomAndReleaseSeats(roomId: string): Promise<boolean> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE chat_v2_seats
         SET released_at = NOW()
         WHERE room_id = $1 AND released_at IS NULL`,
        [roomId]
      );
      const res = await client.query(
        `UPDATE chat_v2_rooms
         SET closed_at = COALESCE(closed_at, NOW())
         WHERE id = $1`,
        [roomId]
      );
      await client.query("COMMIT");
      return (res.rowCount ?? 0) > 0;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

    // RoomModel クラス内に追加
async findRoomByIdForAuth(roomId: string): Promise<RoomAuthRow | null> {
  const result = await pool.query<RoomAuthRow>(
    `SELECT id, room_name, password_hash, expires_at, closed_at
     FROM chat_v2_rooms
     WHERE id = $1`,
    [roomId]
  );
  return result.rows[0] ?? null;
}
    
  // 期限切れルームと残席の論理終了整理（1コネクションで完結）
  async closeExpiredRooms(): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`
        UPDATE chat_v2_seats
        SET released_at = NOW()
        WHERE released_at IS NULL
          AND room_id IN (
            SELECT id FROM chat_v2_rooms
            WHERE closed_at IS NULL AND expires_at <= NOW()
          )
      `);
      
      await client.query(`
        UPDATE chat_v2_rooms
        SET closed_at = NOW()
        WHERE closed_at IS NULL AND expires_at <= NOW()
      `);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  // 開催中ルーム一覧の取得（パスワードハッシュは除外）
  async findActiveRooms(): Promise<ActiveRoomRow[]> {
    await this.closeExpiredRooms();
    const result = await pool.query<ActiveRoomRow>(`
      SELECT
        r.id,
        r.room_name,
        r.duration_minutes,
        r.created_at,
        r.expires_at,
        COUNT(s.id)::int AS active_seats
      FROM chat_v2_rooms r
      LEFT JOIN chat_v2_seats s
        ON s.room_id = r.id AND s.released_at IS NULL
      WHERE r.closed_at IS NULL AND r.expires_at > NOW()
      GROUP BY r.id
      ORDER BY r.created_at ASC
    `);
    return result.rows;
  }

  // アドバイザリロック付きで5部屋上限・同名チェックを行い新規作成
  async createRoomWithLimit(params: {
    roomName: string;
    passwordHash: string;
    durationMinutes: number;
    maxRooms: number;
  }): Promise<ActiveRoomRow> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(20260201)");

      await client.query(`
        UPDATE chat_v2_seats
        SET released_at = NOW()
        WHERE released_at IS NULL
          AND room_id IN (
            SELECT id FROM chat_v2_rooms
            WHERE closed_at IS NULL AND expires_at <= NOW()
          )
      `);
      await client.query(`
        UPDATE chat_v2_rooms
        SET closed_at = NOW()
        WHERE closed_at IS NULL AND expires_at <= NOW()
      `);

      const countRes = await client.query<{ count: number }>(`
        SELECT COUNT(*)::int AS count
        FROM chat_v2_rooms
        WHERE closed_at IS NULL AND expires_at > NOW()
      `);
      if (countRes.rows[0].count >= params.maxRooms) {
        throw new Error("ROOM_LIMIT_EXCEEDED");
      }

      const dupRes = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count
         FROM chat_v2_rooms
         WHERE closed_at IS NULL AND expires_at > NOW() AND room_name = $1`,
        [params.roomName]
      );
      if (dupRes.rows[0].count > 0) {
        throw new Error("DUPLICATE_ROOM_NAME");
      }

     const insertRes = await client.query<ActiveRoomRow>(
        `INSERT INTO chat_v2_rooms (room_name, password_hash, duration_minutes, expires_at)
         VALUES ($1, $2, $3::int, NOW() + ($3::int * INTERVAL '1 minute'))
         RETURNING id, room_name, duration_minutes, created_at, expires_at, 0 AS active_seats`,
        [params.roomName, params.passwordHash, params.durationMinutes]
      );

      await client.query("COMMIT");
      return insertRes.rows[0];
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    
  }
}