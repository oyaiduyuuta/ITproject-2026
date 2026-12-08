document.addEventListener('DOMContentLoaded', () => {
  const statusEl = document.getElementById('status');

  const socket = io({
    path: '/socket.io/',
    transports: ['websocket'],
  });

  socket.on('connect', () => {
    statusEl.textContent = `WebSocket 接続完了 (Socket ID: ${socket.id})`;
  });

  socket.on('disconnect', (reason) => {
    statusEl.textContent = `切断されました (${reason})。再接続を試みています...`;
  });

  socket.on('connect_error', (err) => {
    statusEl.textContent = `WebSocket 接続エラー: ${err.message}`;
  });
});
