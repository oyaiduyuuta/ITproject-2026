import { Server, Socket } from "socket.io";
import { SeatService } from "../services/seatService";
import { MessageService, ForbiddenError } from "../services/messageService";
import { ValidationError } from "../services/roomService";
import { RoomModel } from "../models/roomModel";

export function registerChatV2Socket(io: Server): void {
  const nsp = io.of("/chat-v2");
  const seatService = new SeatService();
  const messageService = new MessageService();
  const roomModel = new RoomModel();

  nsp.on("connection", async (socket: Socket) => {
    const roomId = String(socket.handshake.auth?.roomId ?? "");
    const seatToken = socket.handshake.auth?.seatToken;

    try {
      const validSeat = await seatService.verifyActiveSeat({ roomId, seatToken });
      if (!validSeat) {
        socket.emit("chat:v2:room_closed", { message: "このルームは終了したか、入室資格が無効です。" });
        socket.disconnect(true);
        return;
      }

      socket.data.roomId = roomId;
      socket.data.seatToken = seatToken;
      await socket.join(`room:${roomId}`);
    } catch (err) {
      console.error("[chatV2Socket.connection] error");
      socket.emit("chat:v2:error", { message: "ルーム接続時の認証に失敗しました。" });
      socket.disconnect(true);
      return;
    }

    socket.on("chat:v2:send", async (payload: { content?: unknown; senderName?: unknown }) => {
      const targetRoomId = String(socket.data.roomId ?? "");
      try {
        const saved = await messageService.saveNewMessage({
          roomId: targetRoomId,
          seatToken: socket.data.seatToken,
          senderName: payload?.senderName,
          content: payload?.content,
        });
        nsp.to(`room:${saved.room_id}`).emit("chat:v2:message", saved);
      } catch (err) {
        if (err instanceof ForbiddenError) {
          await roomModel.closeRoomAndReleaseSeats(targetRoomId).catch(() => {});
          nsp.to(`room:${targetRoomId}`).emit("chat:v2:room_closed", {
            message: "このルームは終了しました。投稿と新着受信を終了します。",
          });
          return;
        }
        if (err instanceof ValidationError) {
          socket.emit("chat:v2:error", { message: err.message });
          return;
        }
        console.error("[chatV2Socket.send] error");
        socket.emit("chat:v2:error", { message: "メッセージの保存に失敗しました。" });
      }
    });
  });
}

// Controller から手動終了時に呼び出せる通知ヘルパー
export function notifyRoomClosed(io: Server, roomId: string): void {
  io.of("/chat-v2").to(`room:${roomId}`).emit("chat:v2:room_closed", {
    message: "このルームは終了しました。残席を解放し一覧へ戻ります。",
  });
}