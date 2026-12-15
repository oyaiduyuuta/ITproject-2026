export class ChatV2SocketClient {
  constructor() {
    this.socket = null;
  }

  connect({ roomId, seatToken, onConnect, onDisconnect, onMessage, onError, onRoomClosed }) {
    this.disconnect();

    this.socket = window.io("/chat-v2", {
      auth: { roomId, seatToken },
      transports: ["websocket", "polling"],
    });

    this.socket.on("connect", () => {
      if (onConnect) onConnect();
    });

    this.socket.on("disconnect", () => {
      if (onDisconnect) onDisconnect();
    });

    this.socket.on("chat:v2:message", (msg) => {
      if (onMessage) onMessage(msg);
    });

    this.socket.on("chat:v2:room_closed", (payload) => {
      if (onRoomClosed) onRoomClosed(payload?.message || "このルームは終了しました。");
    });

    this.socket.on("chat:v2:error", (errPayload) => {
      if (onError) onError(errPayload?.message || "通信エラーが発生しました。");
    });
  }

  sendMessage({ content, senderName }) {
    if (!this.socket || !this.socket.connected) {
      throw new Error("サーバーと切断されているため送信できません。");
    }
    this.socket.emit("chat:v2:send", { content, senderName });
  }

  disconnect() {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }
}