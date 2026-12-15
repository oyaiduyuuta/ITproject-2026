import { pool } from "../../../../db";

export interface ActiveSeatRow {
  id: string;
  room_id: string;
  seat_number: number;
  joined_at: string;
}

export class SeatModel {

// 有効トークンによる再入室（席を増やさず last_seen_at のみ更新）
  async rejoinActiveSeat(
    roomId: string,
    seatTokenHash: string
  ): Promise<{ roomId: string; roomName: string; seatNumber: number; expiresAt: string } | null> {
    const result = await pool.query<{
      room_id: string;
      room_name: string;
      seat_number: number;
      expires_at: string;
    }>(
      `UPDATE chat_v2_seats s
       SET last_seen_at = NOW()
       FROM chat_v2_rooms r
       WHERE s.room_id = r.id
         AND s.room_id = $1
         AND s.seat_token_hash = $2
         AND s.released_at IS NULL
         AND r.closed_at IS NULL
         AND r.expires_at > NOW()
       RETURNING s.room_id, r.room_name, s.seat_number, r.expires_at`,
      [roomId, seatTokenHash]
    );

    const row = result.rows[0];
    if (!row) return null;
    return {
      roomId: row.room_id,
      roomName: row.room_name,
      seatNumber: row.seat_number,
      expiresAt: row.expires_at,
    };
  }

    // 有効な席（未解放かつルーム開催中）を検証し seatId を返す
  async findValidActiveSeat(roomId: string, seatTokenHash: string): Promise<{ seatId: string; seatNumber: number } | null> {
    const result = await pool.query<{ id: string; seat_number: number }>(
      `SELECT s.id, s.seat_number
       FROM chat_v2_seats s
       INNER JOIN chat_v2_rooms r ON r.id = s.room_id
       WHERE s.room_id = $1
         AND s.seat_token_hash = $2
         AND s.released_at IS NULL
         AND r.closed_at IS NULL
         AND r.expires_at > NOW()`,
      [roomId, seatTokenHash]
    );
    if (!result.rows[0]) return null;
    return {
      seatId: result.rows[0].id,
      seatNumber: result.rows[0].seat_number,
    };
  }
  // ルーム行を FOR UPDATE でロックし、5席上限内で空き席番号(1〜5)を確保
  async acquireSeatWithLimit(params: {
    roomId: string;
    seatTokenHash: string;
    maxSeats: number;
  }): Promise<{ seat: ActiveSeatRow; roomName: string; expiresAt: string }> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // 対象ルーム行をロック（同一ルームへの同時入室を直列化）
      const roomRes = await client.query<{
        id: string;
        room_name: string;
        expires_at: string;
        closed_at: string | null;
      }>(
        `SELECT id, room_name, expires_at, closed_at
         FROM chat_v2_rooms
         WHERE id = $1
         FOR UPDATE`,
        [params.roomId]
      );

      const room = roomRes.rows[0];
      if (!room || room.closed_at !== null || new Date(room.expires_at) <= new Date()) {
        throw new Error("ROOM_CLOSED_OR_EXPIRED");
      }

      // 現在占有中の席番号一覧を取得
      const occupiedRes = await client.query<{ seat_number: number }>(
        `SELECT seat_number
         FROM chat_v2_seats
         WHERE room_id = $1 AND released_at IS NULL
         ORDER BY seat_number ASC`,
        [params.roomId]
      );

      if (occupiedRes.rows.length >= params.maxSeats) {
        throw new Error("ROOM_FULL");
      }

      const usedNumbers = new Set(occupiedRes.rows.map((r) => r.seat_number));
      let nextSeatNumber = 0;
      for (let num = 1; num <= params.maxSeats; num++) {
        if (!usedNumbers.has(num)) {
          nextSeatNumber = num;
          break;
        }
      }
      if (nextSeatNumber === 0) {
        throw new Error("ROOM_FULL");
      }

      const insertRes = await client.query<ActiveSeatRow>(
        `INSERT INTO chat_v2_seats (room_id, seat_number, seat_token_hash)
         VALUES ($1, $2, $3)
         RETURNING id, room_id, seat_number, joined_at`,
        [params.roomId, nextSeatNumber, params.seatTokenHash]
      );

      await client.query("COMMIT");
      return {
        seat: insertRes.rows[0],
        roomName: room.room_name,
        expiresAt: room.expires_at,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  // 明示退出による席解放
  async releaseSeatByTokenHash(roomId: string, seatTokenHash: string): Promise<boolean> {
    const result = await pool.query(
      `UPDATE chat_v2_seats
       SET released_at = NOW()
       WHERE room_id = $1
         AND seat_token_hash = $2
         AND released_at IS NULL`,
      [roomId, seatTokenHash]
    );
    return (result.rowCount ?? 0) > 0;
  }
}