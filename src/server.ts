import http from "http";
import { Server } from "socket.io";
import app from "./app";
import { registerChatSocket } from "./apps/chat/sockets/chatSocket";
import { registerChatV2Socket } from "./apps/chat_v2/sockets/chatV2Socket";

const server = http.createServer(app);

const io = new Server(server, {
  transports: ["websocket"],
});

registerChatSocket(io);
// ... 既存の io 生成・V1 ソケット登録の直後に追加 ...
registerChatV2Socket(io);

export { server, io };
export default server;