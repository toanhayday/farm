const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Phục vụ file tĩnh (index.html) trong cùng thư mục
app.use(express.static(path.join(__dirname)));

io.on('connection', (socket) => {
  console.log('Hiệp sĩ đã vào:', socket.id);

  // Nhận và chuyển tiếp vị trí + điểm săn sói tới những người chơi khác
  socket.on('state', (data) => {
    socket.broadcast.emit('state', { ...data, id: socket.id });
  });

  socket.on('disconnect', () => {
    console.log('Hiệp sĩ đã rời:', socket.id);
    io.emit('player-left', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server NOSTRA Meadow đang chạy tại cổng ${PORT}`);
});
