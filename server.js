const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const multer = require('multer');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: { origin: "*" }
});

const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use('/uploads', express.static('uploads'));

// Multer for file upload
const upload = multer({ dest: 'uploads/' });

// In-memory storage
let messages = [];
let users = new Map(); // socket.id -> { username, typing: false }
let onlineUsers = new Set();
let typingUsers = new Set();
let groupCall = { active: false, participants: [] };

// Serve HTML
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Upload media
app.post('/upload', upload.single('file'), (req, res) => {
  const { type, username, oneTime } = req.body;
  if (!req.file) return res.status(400).json({ error: 'No file' });

  const fileUrl = `/uploads/${req.file.filename}`;
  const media = {
    id: Date.now() + Math.random(),
    type,
    url: fileUrl,
    filename: req.file.originalname,
    username,
    oneTime: oneTime === 'true',
    viewed: false,
    timestamp: Date.now()
  };

  messages.push({ ...media, messageType: 'media' });
  io.emit('new_message', { ...media, messageType: 'media' });
  res.json({ url: fileUrl });
});

// Socket.io
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  socket.on('join', ({ username }) => {
    users.set(socket.id, { username, typing: false });
    onlineUsers.add(username);
    socket.username = username;
    io.emit('online_users', Array.from(onlineUsers));
    io.emit('user_joined', username);
  });

  socket.on('send_message', (data) => {
    const msg = {
      id: Date.now() + Math.random(),
      username: socket.username,
      ...data,
      timestamp: Date.now(),
      messageType: data.messageType || 'text'
    };
    messages.push(msg);
    io.emit('new_message', msg);
  });

  socket.on('typing', (isTyping) => {
    const user = users.get(socket.id);
    if (user) {
      user.typing = isTyping;
      if (isTyping) typingUsers.add(user.username);
      else typingUsers.delete(user.username);
      io.emit('typing', Array.from(typingUsers));
    }
  });

  socket.on('delete_message', (id) => {
    messages = messages.filter(m => m.id !== id);
    io.emit('message_deleted', id);
  });

  socket.on('edit_message', ({ id, newText }) => {
    const msg = messages.find(m => m.id === id);
    if (msg && msg.username === socket.username) {
      msg.message = newText;
      msg.edited = true;
      io.emit('message_edited', { id, newText });
    }
  });

  socket.on('start_group_call', () => {
    groupCall = { active: true, participants: [socket.username] };
    io.emit('group_call_started', groupCall);
  });

  socket.on('join_group_call', () => {
    if (groupCall.active && !groupCall.participants.includes(socket.username)) {
      groupCall.participants.push(socket.username);
      io.emit('group_call_update', groupCall);
    }
  });

  socket.on('leave_group_call', () => {
    groupCall.participants = groupCall.participants.filter(u => u !== socket.username);
    if (groupCall.participants.length === 0) groupCall.active = false;
    io.emit('group_call_update', groupCall);
  });

  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    if (user) {
      onlineUsers.delete(user.username);
      typingUsers.delete(user.username);
      if (groupCall.active) {
        groupCall.participants = groupCall.participants.filter(u => u !== user.username);
        if (groupCall.participants.length === 0) groupCall.active = false;
        io.emit('group_call_update', groupCall);
      }
      io.emit('online_users', Array.from(onlineUsers));
      users.delete(socket.id);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
