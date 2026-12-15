import { MessageModel, ChatV2MessageRow } from "../models/messageModel";
import { SeatService } from "./seatService";
import { ValidationError } from "./roomService";

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export class MessageService {
  private readonly messageModel = new MessageModel();
  private readonly seatService = new SeatService();

  async getRoomHistory(params: {
    roomId: string;
    seatToken: unknown;
  }): Promise<ChatV2MessageRow[]> {
    const validSeat = await this.seatService.verifyActiveSeat({
      roomId: params.roomId,
      seatToken: params.seatToken,
    });
    if (!validSeat) {
      throw new ForbiddenError("入室許可が確認できないか、ルームがすでに終了しています。");
    }
    return this.messageModel.findRecentMessages(params.roomId, 20);
  }

  async saveNewMessage(params: {
    roomId: string;
    seatToken: unknown;
    senderName: unknown;
    content: unknown;
  }): Promise<ChatV2MessageRow> {
    const validSeat = await this.seatService.verifyActiveSeat({
      roomId: params.roomId,
      seatToken: params.seatToken,
    });
    if (!validSeat) {
      throw new ForbiddenError("入室資格が無効なため投稿できません。");
    }

    if (typeof params.content !== "string" || params.content.trim().length === 0) {
      throw new ValidationError("メッセージを入力してください（空白のみ不可）。");
    }
    if (params.content.length > 500) {
      throw new ValidationError("メッセージは500文字以内で入力してください。");
    }

    let senderName = "匿名";
    if (typeof params.senderName === "string" && params.senderName.trim().length > 0) {
      const trimmed = params.senderName.trim();
      if (trimmed.length > 20) {
        throw new ValidationError("表示名は20文字以内で入力してください。");
      }
      senderName = trimmed;
    }

    return this.messageModel.insertMessage({
      roomId: params.roomId,
      seatId: validSeat.seatId,
      senderName,
      content: params.content,
    });
  }
}