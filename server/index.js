const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'pulsechat_secret_change_in_prod';
const UPLOADS_DIR = path.join(__dirname, '../public/uploads');

// Ensure uploads dir exists
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// ── DATABASE ──
const db = new Database(path.join(__dirname, 'pulsechat.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT DEFAULT '😀',
    avatar_url TEXT DEFAULT NULL,
    color TEXT DEFAULT '#5b8af0',
    banner TEXT DEFAULT 'linear-gradient(135deg,#1a237e,#311b92)',
    bio TEXT DEFAULT '',
    custom_status TEXT DEFAULT '',
    status TEXT DEFAULT 'offline',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS friends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    friend_id INTEGER NOT NULL,
    status TEXT DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, friend_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_user INTEGER NOT NULL,
    to_user INTEGER NOT NULL,
    text TEXT,
    type TEXT DEFAULT 'text',
    file_url TEXT,
    file_name TEXT,
    file_size TEXT,
    reply_to INTEGER DEFAULT NULL,
    edited INTEGER DEFAULT 0,
    deleted INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS reactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    emoji TEXT NOT NULL,
    UNIQUE(message_id, user_id, emoji)
  );
`);

// ── MIDDLEWARE ──
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, '../public')));
app.use('/uploads', express.static(UPLOADS_DIR));

// Multer for file uploads
const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 } }); // 20MB

// Auth middleware
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

// ── AUTH ROUTES ──
app.post('/api/register', async (req, res) => {
  const { username, display_name, email, password, avatar, color, banner, bio } = req.body;

  if (!username || !display_name || !email || !password)
    return res.status(400).json({ error: 'Все поля обязательны' });
  if (username.length < 2 || !/^[a-z0-9_]+$/.test(username))
    return res.status(400).json({ error: 'Юзернейм: только буквы, цифры, _' });
  if (password.length < 6)
    return res.status(400).json({ error: 'Пароль минимум 6 символов' });

  const existing = db.prepare('SELECT id FROM users WHERE username=? OR email=?').get(username, email);
  if (existing) return res.status(409).json({ error: 'Юзернейм или email уже занят' });

  const hash = await bcrypt.hash(password, 10);
  const result = db.prepare(
    'INSERT INTO users (username, display_name, email, password_hash, avatar, color, banner, bio) VALUES (?,?,?,?,?,?,?,?)'
  ).run(username, display_name, email, hash, avatar || '😀', color || '#5b8af0', banner || 'linear-gradient(135deg,#1a237e,#311b92)', bio || '');

  const user = db.prepare('SELECT id,username,display_name,avatar,avatar_url,color,banner,bio,status,created_at FROM users WHERE id=?').get(result.lastInsertRowid);
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ user, token });
});

app.post('/api/login', async (req, res) => {
  const { login, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username=? OR email=?').get(login, login);
  if (!user) return res.status(401).json({ error: 'Пользователь не найден' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Неверный пароль' });

  db.prepare('UPDATE users SET status=? WHERE id=?').run('online', user.id);
  const { password_hash, ...safeUser } = user;
  const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ user: safeUser, token });
});

// ── USER ROUTES ──
app.get('/api/me', authMiddleware, (req, res) => {
  const user = db.prepare('SELECT id,username,display_name,email,avatar,avatar_url,color,banner,bio,custom_status,status,created_at FROM users WHERE id=?').get(req.user.id);
  res.json(user);
});

app.put('/api/me', authMiddleware, (req, res) => {
  const { display_name, bio, custom_status, color, banner, avatar } = req.body;
  db.prepare('UPDATE users SET display_name=?, bio=?, custom_status=?, color=?, banner=?, avatar=? WHERE id=?')
    .run(display_name, bio, custom_status, color, banner, avatar, req.user.id);
  const user = db.prepare('SELECT id,username,display_name,email,avatar,avatar_url,color,banner,bio,custom_status,status FROM users WHERE id=?').get(req.user.id);
  // Notify contacts
  io.emit('user:updated', user);
  res.json(user);
});

app.put('/api/me/status', authMiddleware, (req, res) => {
  const { status, custom_status } = req.body;
  db.prepare('UPDATE users SET status=?, custom_status=? WHERE id=?').run(status, custom_status || '', req.user.id);
  io.emit('user:status', { userId: req.user.id, status, custom_status });
  res.json({ ok: true });
});

// Avatar upload
app.post('/api/me/avatar', authMiddleware, upload.single('avatar'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
  const url = `/uploads/${req.file.filename}`;
  db.prepare('UPDATE users SET avatar_url=? WHERE id=?').run(url, req.user.id);
  const user = db.prepare('SELECT id,username,display_name,avatar,avatar_url,color,banner FROM users WHERE id=?').get(req.user.id);
  io.emit('user:updated', user);
  res.json({ avatar_url: url, user });
});

app.get('/api/users/search', authMiddleware, (req, res) => {
  const q = `%${req.query.q || ''}%`;
  const users = db.prepare(
    'SELECT id,username,display_name,avatar,avatar_url,color,bio,status FROM users WHERE (username LIKE ? OR display_name LIKE ?) AND id!=? LIMIT 20'
  ).all(q, q, req.user.id);
  res.json(users);
});

app.get('/api/users/:identifier', authMiddleware, (req, res) => {
  const id = req.params.identifier;
  const isNumeric = /^\d+$/.test(id);
  const user = isNumeric
    ? db.prepare('SELECT id,username,display_name,avatar,avatar_url,color,banner,bio,custom_status,status,created_at FROM users WHERE id=?').get(parseInt(id))
    : db.prepare('SELECT id,username,display_name,avatar,avatar_url,color,banner,bio,custom_status,status,created_at FROM users WHERE username=?').get(id);
  if (!user) return res.status(404).json({ error: 'Не найден' });
  res.json(user);
});

// ── FRIENDS ROUTES ──
app.get('/api/friends', authMiddleware, (req, res) => {
  const friends = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar, u.avatar_url, u.color, u.bio, u.status, u.custom_status, f.status as friend_status, f.id as friend_record_id
    FROM friends f
    JOIN users u ON (f.friend_id=u.id OR f.user_id=u.id) AND u.id!=?
    WHERE (f.user_id=? OR f.friend_id=?) AND f.status='accepted'
    GROUP BY u.id
  `).all(req.user.id, req.user.id, req.user.id);
  res.json(friends);
});

app.get('/api/friends/requests', authMiddleware, (req, res) => {
  const requests = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar, u.avatar_url, u.color, u.bio, u.status, f.id as request_id
    FROM friends f JOIN users u ON f.user_id=u.id
    WHERE f.friend_id=? AND f.status='pending'
  `).all(req.user.id);
  res.json(requests);
});

app.post('/api/friends/request', authMiddleware, (req, res) => {
  const { username } = req.body;
  const target = db.prepare('SELECT id FROM users WHERE username=?').get(username);
  if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
  if (target.id === req.user.id) return res.status(400).json({ error: 'Нельзя добавить себя' });

  const existing = db.prepare('SELECT * FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').get(req.user.id, target.id, target.id, req.user.id);
  if (existing) return res.status(409).json({ error: 'Заявка уже отправлена или вы уже друзья' });

  const insertResult = db.prepare('INSERT INTO friends (user_id, friend_id, status) VALUES (?,?,?)').run(req.user.id, target.id, 'pending');
  const sender = db.prepare('SELECT id,username,display_name,avatar,avatar_url,color FROM users WHERE id=?').get(req.user.id);
  io.to(`user:${target.id}`).emit('friend:request', { ...sender, request_id: insertResult.lastInsertRowid });
  res.json({ ok: true });
});

app.post('/api/friends/accept', authMiddleware, (req, res) => {
  const { request_id } = req.body;
  const req_record = db.prepare('SELECT * FROM friends WHERE id=? AND friend_id=?').get(request_id, req.user.id);
  if (!req_record) return res.status(404).json({ error: 'Заявка не найдена' });
  db.prepare('UPDATE friends SET status=? WHERE id=?').run('accepted', request_id);
  const sender = db.prepare('SELECT id,username,display_name,avatar,color FROM users WHERE id=?').get(req_record.user_id);
  io.to(`user:${req_record.user_id}`).emit('friend:accepted', { user: db.prepare('SELECT id,username,display_name,avatar,color FROM users WHERE id=?').get(req.user.id) });
  res.json({ ok: true, friend: sender });
});

app.post('/api/friends/decline', authMiddleware, (req, res) => {
  const { request_id } = req.body;
  db.prepare('DELETE FROM friends WHERE id=? AND friend_id=?').run(request_id, req.user.id);
  res.json({ ok: true });
});

app.delete('/api/friends/:friendId', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM friends WHERE (user_id=? AND friend_id=?) OR (user_id=? AND friend_id=?)').run(req.user.id, req.params.friendId, req.params.friendId, req.user.id);
  res.json({ ok: true });
});

// ── MESSAGES ROUTES ──
app.get('/api/messages/:userId', authMiddleware, (req, res) => {
  const otherUser = parseInt(req.params.userId);
  const limit = parseInt(req.query.limit) || 50;
  const before = req.query.before ? parseInt(req.query.before) : null;

  let query = `
    SELECT m.*, 
      fu.username as from_username, fu.display_name as from_name, fu.avatar as from_avatar, fu.avatar_url as from_avatar_url, fu.color as from_color,
      tu.username as to_username, tu.display_name as to_name
    FROM messages m
    JOIN users fu ON m.from_user=fu.id
    JOIN users tu ON m.to_user=tu.id
    WHERE ((m.from_user=? AND m.to_user=?) OR (m.from_user=? AND m.to_user=?))
    ${before ? 'AND m.id < ' + before : ''}
    ORDER BY m.created_at DESC LIMIT ?
  `;
  const msgs = db.prepare(query).all(req.user.id, otherUser, otherUser, req.user.id, limit).reverse();

  // Add reactions to each message
  const result = msgs.map(m => {
    const rxns = db.prepare('SELECT emoji, COUNT(*) as count, MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) as mine FROM reactions WHERE message_id=? GROUP BY emoji').all(req.user.id, m.id);
    return { ...m, reactions: rxns };
  });
  res.json(result);
});

app.get('/api/conversations', authMiddleware, (req, res) => {
  const convs = db.prepare(`
    SELECT DISTINCT u.id, u.username, u.display_name, u.avatar, u.avatar_url, u.color, u.status, u.custom_status,
      (SELECT text FROM messages WHERE ((from_user=? AND to_user=u.id) OR (from_user=u.id AND to_user=?)) ORDER BY created_at DESC LIMIT 1) as last_msg,
      (SELECT created_at FROM messages WHERE ((from_user=? AND to_user=u.id) OR (from_user=u.id AND to_user=?)) ORDER BY created_at DESC LIMIT 1) as last_time,
      (SELECT COUNT(*) FROM messages WHERE from_user=u.id AND to_user=? AND id > COALESCE((SELECT MAX(id) FROM messages WHERE from_user=? AND to_user=u.id),0)) as unread
    FROM messages m
    JOIN users u ON (m.from_user=u.id OR m.to_user=u.id) AND u.id!=?
    WHERE m.from_user=? OR m.to_user=?
    GROUP BY u.id
    ORDER BY last_time DESC
  `).all(req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id);
  res.json(convs);
});

app.post('/api/messages', authMiddleware, (req, res) => {
  const { to_user, text, type, file_url, file_name, file_size, reply_to } = req.body;
  if (!to_user) return res.status(400).json({ error: 'to_user required' });

  const result = db.prepare(
    'INSERT INTO messages (from_user, to_user, text, type, file_url, file_name, file_size, reply_to) VALUES (?,?,?,?,?,?,?,?)'
  ).run(req.user.id, to_user, text || '', type || 'text', file_url, file_name, file_size, reply_to || null);

  const msg = db.prepare(`
    SELECT m.*, fu.username as from_username, fu.display_name as from_name, fu.avatar as from_avatar, fu.avatar_url as from_avatar_url, fu.color as from_color
    FROM messages m JOIN users fu ON m.from_user=fu.id WHERE m.id=?
  `).get(result.lastInsertRowid);

  msg.reactions = [];
  io.to(`user:${to_user}`).emit('message:new', msg);
  io.to(`user:${req.user.id}`).emit('message:new', msg);
  res.json(msg);
});

app.delete('/api/messages/:id', authMiddleware, (req, res) => {
  db.prepare('UPDATE messages SET deleted=1, text=? WHERE id=? AND from_user=?').run('', req.params.id, req.user.id);
  const msg = db.prepare('SELECT to_user, from_user FROM messages WHERE id=?').get(req.params.id);
  if (msg) {
    io.to(`user:${msg.to_user}`).emit('message:deleted', { id: parseInt(req.params.id) });
    io.to(`user:${msg.from_user}`).emit('message:deleted', { id: parseInt(req.params.id) });
  }
  res.json({ ok: true });
});

app.put('/api/messages/:id', authMiddleware, (req, res) => {
  const { text } = req.body;
  db.prepare('UPDATE messages SET text=?, edited=1 WHERE id=? AND from_user=?').run(text, req.params.id, req.user.id);
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(req.params.id);
  if (msg) {
    io.to(`user:${msg.to_user}`).emit('message:edited', { id: msg.id, text });
    io.to(`user:${msg.from_user}`).emit('message:edited', { id: msg.id, text });
  }
  res.json({ ok: true });
});

// Reactions
app.post('/api/messages/:id/react', authMiddleware, (req, res) => {
  const { emoji } = req.body;
  const msgId = parseInt(req.params.id);
  const existing = db.prepare('SELECT id FROM reactions WHERE message_id=? AND user_id=? AND emoji=?').get(msgId, req.user.id, emoji);
  let added;
  if (existing) {
    db.prepare('DELETE FROM reactions WHERE id=?').run(existing.id);
    added = false;
  } else {
    db.prepare('INSERT INTO reactions (message_id, user_id, emoji) VALUES (?,?,?)').run(msgId, req.user.id, emoji);
    added = true;
  }
  const rxns = db.prepare('SELECT emoji, COUNT(*) as count, MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) as mine FROM reactions WHERE message_id=? GROUP BY emoji').all(req.user.id, msgId);
  const msg = db.prepare('SELECT from_user, to_user FROM messages WHERE id=?').get(msgId);
  if (msg) {
    io.to(`user:${msg.to_user}`).emit('message:reaction', { messageId: msgId, reactions: rxns });
    io.to(`user:${msg.from_user}`).emit('message:reaction', { messageId: msgId, reactions: rxns });
  }
  res.json({ added, reactions: rxns });
});

// File upload for chat
app.post('/api/upload', authMiddleware, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  res.json({ url: `/uploads/${req.file.filename}`, name: req.file.originalname, size: formatSize(req.file.size) });
});

function formatSize(bytes) {
  if (bytes < 1024) return bytes + 'B';
  if (bytes < 1048576) return Math.round(bytes/1024) + 'KB';
  return (bytes/1048576).toFixed(1) + 'MB';
}

// ── SOCKET.IO ──
const onlineUsers = new Map(); // socketId -> { userId, username }

io.on('connection', (socket) => {
  let currentUser = null;

  socket.on('auth', (token) => {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      currentUser = decoded;
      socket.join(`user:${decoded.id}`);
      onlineUsers.set(socket.id, { userId: decoded.id, username: decoded.username });
      db.prepare('UPDATE users SET status=? WHERE id=?').run('online', decoded.id);
      io.emit('user:online', { userId: decoded.id });
    } catch {}
  });

  // Real-time typing
  socket.on('typing:start', ({ toUserId }) => {
    if (!currentUser) return;
    io.to(`user:${toUserId}`).emit('typing:start', { fromUserId: currentUser.id });
  });

  socket.on('typing:stop', ({ toUserId }) => {
    if (!currentUser) return;
    io.to(`user:${toUserId}`).emit('typing:stop', { fromUserId: currentUser.id });
  });

  // WebRTC Signaling
  socket.on('call:offer', ({ toUserId, offer, type }) => {
    if (!currentUser) return;
    io.to(`user:${toUserId}`).emit('call:incoming', {
      fromUserId: currentUser.id,
      fromUsername: currentUser.username,
      offer, type
    });
  });

  socket.on('call:answer', ({ toUserId, answer }) => {
    io.to(`user:${toUserId}`).emit('call:answer', { answer });
  });

  socket.on('call:ice', ({ toUserId, candidate }) => {
    io.to(`user:${toUserId}`).emit('call:ice', { candidate });
  });

  socket.on('call:end', ({ toUserId }) => {
    io.to(`user:${toUserId}`).emit('call:ended');
  });

  socket.on('call:decline', ({ toUserId }) => {
    io.to(`user:${toUserId}`).emit('call:declined');
  });

  socket.on('disconnect', () => {
    if (currentUser) {
      db.prepare('UPDATE users SET status=? WHERE id=?').run('offline', currentUser.id);
      io.emit('user:offline', { userId: currentUser.id });
      onlineUsers.delete(socket.id);
    }
  });
});

// Serve frontend for all non-api routes
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

server.listen(PORT, () => {
  console.log(`✅ PulseChat server running on http://localhost:${PORT}`);
});
