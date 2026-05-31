'use strict';
require('dotenv').config();

const express    = require('express');
const http       = require('http');
const { Server } = require('socket.io');
const cors       = require('cors');
const helmet     = require('helmet');
const morgan     = require('morgan');
const rateLimit  = require('express-rate-limit');
const path       = require('path');

const logger  = require('./utils/logger');
const { seedAdmin, chatMessages, tickets, users } = require('./data/store');
const { requireAuth } = require('./middleware/auth');
const jwt = require('jsonwebtoken');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });
const PORT   = process.env.PORT || 3000;

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json({ limit: '50kb' }));
app.use(morgan('combined', { stream: { write: msg => logger.http(msg.trim()) } }));
app.use('/api/', rateLimit({ windowMs: 15*60*1000, max: 300 }));

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.use('/api/auth',          require('./routes/auth'));
app.use('/api/users',         require('./routes/users'));
app.use('/api/tickets',       require('./routes/tickets'));
const { kbRouter, assetRouter, notifRouter } = require('./routes/extras');
app.use('/api/kb',            kbRouter);
app.use('/api/assets',        assetRouter);
app.use('/api/notifications', notifRouter);
app.use('/api/ai',            require('./routes/ai'));

app.get('/health', (_, res) => res.json({ status: 'ok', uptime: Math.floor(process.uptime()), version: '4.0.0' }));

app.use((req, res) => res.status(404).json({ error: `Route ${req.path} not found` }));

app.use((err, req, res, _next) => {
  logger.error(err.stack || err.message);
  res.status(500).json({ error: 'Internal server error' });
});

const JWT_SECRET = () => process.env.JWT_SECRET || 'dev-secret';

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Unauthorised'));
  try {
    const payload = jwt.verify(token, JWT_SECRET());
    socket.userId = payload.id;
    socket.userRole = payload.role;
    next();
  } catch {
    next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  logger.debug(`[WS] Connected: ${socket.userId}`);
  socket.join(`user:${socket.userId}`);

  socket.on('join:ticket', (ticketId) => {
    socket.join(`ticket:${ticketId}`);
  });

  socket.on('chat:message', ({ ticketId, body }) => {
    const ticket = tickets.find(t => t.id === ticketId);
    if (!ticket) return;
    const user = users.find(u => u.id === socket.userId);
    if (!user) return;

    const msg = {
      id: require('uuid').v4(), ticketId, senderId: socket.userId,
      senderName: user.name, senderRole: user.role, body,
      createdAt: new Date().toISOString()
    };
    chatMessages.push(msg);
    io.to(`ticket:${ticketId}`).emit('chat:message', msg);
  });

  socket.on('chat:history', (ticketId, callback) => {
    const history = chatMessages.filter(m => m.ticketId === ticketId).slice(-50);
    if (callback) callback(history);
  });

  socket.on('disconnect', () => logger.debug(`[WS] Disconnected: ${socket.userId}`));
});

app.set('io', io);

seedAdmin().then(() => {
  server.listen(PORT, () => {
    logger.info(`[helpdesk] Server running on port ${PORT} [${process.env.NODE_ENV || 'development'}]`);
    logger.info(`[helpdesk] Built by Austin Kudoma`);
  });
});
