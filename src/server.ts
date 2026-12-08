import http from "http";
import { Server } from "socket.io";
import app from "./app";
import { registerChatSocket } from "./apps/chat/sockets/chatSocket";

const server = http.createServer(app);

const io = new Server(server, {
  transports: ["websocket"],
});

registerChatSocket(io);

export { server, io };
export default server;