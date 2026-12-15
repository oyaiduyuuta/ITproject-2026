import crypto from "crypto";
import { SeatModel } from "../models/seatModel";
import { RoomService, ConflictError } from "./roomService";

export interface JoinSeatResult {
  roomId: string;
  roomName: string;
  seatNumber: number;
  seatToken: string;
  expiresAt: string;
}

export class SeatService {
  private readonly seatModel = new SeatModel();
  private readonly roomService = new RoomService();
  private readonly MAX_SEATS = 5;

  hashToken(rawToken: string): string {
    return crypto.createHash("sha256").update(rawToken).digest("hex");
  }

  async joinRoom(params: {
    roomId: string;
    password: unknown;
    clientKey: string;
  }): Promise<JoinSeatResult> {
    // 1. パスワード照合・試行制限チェック
    await this.roomService.verifyRoomPassword(params);

    // 2. 席トークン生成（DBにはハッシュ値のみ保存）
    const rawSeatToken = crypto.randomBytes(32).toString("hex");
    const seatTokenHash = this.hashToken(rawSeatToken);

    try {
      const acquired = await this.seatModel.acquireSeatWithLimit({
        roomId: params.roomId,
        seatTokenHash,
        maxSeats: this.MAX_SEATS,
      });

      return {
        roomId: acquired.seat.room_id,
        roomName: acquired.roomName,
        seatNumber: acquired.seat.seat_number,
        seatToken: rawSeatToken,
        expiresAt: acquired.expiresAt,
      };
    } catch (err: any) {
      if (err?.message === "ROOM_FULL") {
        throw new ConflictError("このルームは満席（最大5名）のため入室できません。");
      }
      if (err?.message === "ROOM_CLOSED_OR_EXPIRED") {
        throw new ConflictError("このルームはすでに終了しています。");
      }
      throw err;
    }
  }

  async rejoinRoom(params: {
    roomId: string;
    seatToken: unknown;
  }): Promise<JoinSeatResult> {
    if (!params.roomId || typeof params.seatToken !== "string" || !params.seatToken) {
      throw new ConflictError("有効な入室情報が見つかりません。再度パスワードを入力して入室してください。");
    }

    const tokenHash = this.hashToken(params.seatToken);
    const active = await this.seatModel.rejoinActiveSeat(params.roomId, tokenHash);
    if (!active) {
      throw new ConflictError("このルームはすでに終了しているか、席の有効期限が切れています。");
    }

    return {
      roomId: active.roomId,
      roomName: active.roomName,
      seatNumber: active.seatNumber,
      seatToken: params.seatToken,
      expiresAt: active.expiresAt,
    };
  }

  async verifyActiveSeat(params: {
    roomId: string;
    seatToken: unknown;
  }): Promise<{ seatId: string; seatNumber: number } | null> {
    if (!params.roomId || typeof params.seatToken !== "string" || !params.seatToken) {
      return null;
    }
    const tokenHash = this.hashToken(params.seatToken);
    return this.seatModel.findValidActiveSeat(params.roomId, tokenHash);
  }

  async leaveRoom(params: { roomId: string; seatToken: unknown }): Promise<void> {
    if (typeof params.seatToken !== "string" || !params.seatToken) {
      return;
    }
    const tokenHash = this.hashToken(params.seatToken);
    await this.seatModel.releaseSeatByTokenHash(params.roomId, tokenHash);
  }
}