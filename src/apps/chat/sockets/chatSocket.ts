import { Server, Socket } from "socket.io";
import {
  createChatMessage,
  getRecentChatMessages,
} from "../models/chatModel";

export function registerChatSocket(io: Server): void {
  io.on("connection", async (socket: Socket) => {
    console.log(`[chat] connected: ${socket.id}`);

    // 1. 接続直後に最新20件の履歴を本人に送信
    try {
      const history = await getRecentChatMessages(20);
      socket.emit("chat:history", history);
    } catch (error) {
      console.error("[chat] history fetch error:", error);
      socket.emit("chat:error", { message: "履歴の取得に失敗しました。" });
    }

    // 2. 新規メッセージ投稿を受信してDB保存＆全員へ配信
    socket.on(
      "chat:send",
      async (payload: { senderName?: string; body?: string }) => {
        const senderName = (payload?.senderName ?? "").trim().slice(0, 30);
        const body = (payload?.body ?? "").trim();

        if (!senderName || !body) {
          socket.emit("chat:error", {
            message: "名前とメッセージを入力してください。",
          });
          return;
        }

        try {
          const savedMessage = await createChatMessage(senderName, body);
          // 接続中の全クライアント（送信者本人を含む）へ即時配信
          io.emit("chat:new_message", savedMessage);
        } catch (error) {
          console.error("[chat] message save error:", error);
          socket.emit("chat:error", {
            message: "メッセージの送信に失敗しました。",
          });
        }
      }
    );

    socket.on("disconnect", () => {
      console.log(`[chat] disconnected: ${socket.id}`);
    });
  });
}