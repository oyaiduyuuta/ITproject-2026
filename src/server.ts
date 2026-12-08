import { createServer } from 'node:http';
import { Server } from 'socket.io';
import app from './app';

const httpServer = createServer(app);

export const io = new Server(httpServer, {
  path: '/socket.io/',
  transports: ['websocket'],
});

io.on('connection', (socket) => {
  console.log('[chat] connected:', socket.id);

  socket.on('disconnect', (reason) => {
    console.log('[chat] disconnected:', socket.id, reason);
  });
});

export default httpServer;
