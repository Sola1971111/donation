// backend/routes/chat.js
// Live chat support: visitors create a thread, admin replies via dashboard.
// Uses simple polling (frontend re-fetches every few seconds).

const express = require('express');
const crypto = require('crypto');
const { db } = require('../db/init');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

const rowToThread = (r) => ({
  id: r.id,
  visitorName: r.visitor_name,
  visitorEmail: r.visitor_email,
  lastMessageAt: r.last_message_at,
  unreadAdmin: r.unread_admin,
  unreadVisitor: r.unread_visitor,
  createdAt: r.created_at
});

const rowToMessage = (r) => ({
  id: r.id,
  threadId: r.thread_id,
  sender: r.sender, // 'visitor' or 'admin'
  body: r.body,
  createdAt: r.created_at
});

// =====================================================
// VISITOR ENDPOINTS (no auth required)
// =====================================================

// POST /api/chat/threads — visitor starts a thread
router.post('/threads', (req, res) => {
  const b = req.body || {};
  const id = 'th_' + crypto.randomBytes(8).toString('hex');
  const now = Date.now();
  db.prepare(`
    INSERT INTO chat_threads (id, visitor_name, visitor_email, last_message_at, unread_admin, unread_visitor, created_at)
    VALUES (?, ?, ?, ?, 0, 0, ?)
  `).run(id, (b.visitorName || 'Guest').slice(0, 80), (b.visitorEmail || '').slice(0, 120), now, now);

  const row = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(id);
  res.status(201).json(rowToThread(row));
});

// POST /api/chat/threads/:id/messages — visitor sends a message
router.post('/threads/:id/messages', (req, res) => {
  const b = req.body || {};
  if (!b.body || !b.body.trim()) return res.status(400).json({ error: 'Message body required' });

  const thread = db.prepare('SELECT id FROM chat_threads WHERE id = ?').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });

  const sender = b.sender === 'admin' ? 'admin' : 'visitor';
  const id = 'm_' + crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  db.prepare(`
    INSERT INTO chat_messages (id, thread_id, sender, body, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, req.params.id, sender, b.body.trim().slice(0, 2000), now);

  // Update thread metadata
  if (sender === 'visitor') {
    db.prepare('UPDATE chat_threads SET last_message_at = ?, unread_admin = unread_admin + 1, unread_visitor = 0 WHERE id = ?')
      .run(now, req.params.id);
  } else {
    db.prepare('UPDATE chat_threads SET last_message_at = ?, unread_visitor = unread_visitor + 1, unread_admin = 0 WHERE id = ?')
      .run(now, req.params.id);
  }

  const row = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  res.status(201).json(rowToMessage(row));
});

// GET /api/chat/threads/:id/messages — visitor polls own thread
router.get('/threads/:id/messages', (req, res) => {
  const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });
  const rows = db.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC').all(req.params.id);
  res.json({
    thread: rowToThread(thread),
    messages: rows.map(rowToMessage)
  });
});

// POST /api/chat/threads/:id/read-visitor — clear visitor unread
router.post('/threads/:id/read-visitor', (req, res) => {
  db.prepare('UPDATE chat_threads SET unread_visitor = 0 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// =====================================================
// ADMIN ENDPOINTS (require auth)
// =====================================================

// GET /api/chat/admin/threads — list all threads (newest activity first)
router.get('/admin/threads', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM chat_threads ORDER BY last_message_at DESC').all();
  res.json(rows.map(rowToThread));
});

// GET /api/chat/admin/threads/:id — get a thread + its messages
router.get('/admin/threads/:id', requireAdmin, (req, res) => {
  const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Not found' });
  const messages = db.prepare('SELECT * FROM chat_messages WHERE thread_id = ? ORDER BY created_at ASC').all(req.params.id);
  res.json({ thread: rowToThread(thread), messages: messages.map(rowToMessage) });
});

// POST /api/chat/admin/threads/:id/messages — admin sends a reply
router.post('/admin/threads/:id/messages', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (!b.body || !b.body.trim()) return res.status(400).json({ error: 'Message body required' });

  const thread = db.prepare('SELECT id FROM chat_threads WHERE id = ?').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });

  const id = 'm_' + crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  db.prepare(`
    INSERT INTO chat_messages (id, thread_id, sender, body, created_at)
    VALUES (?, ?, 'admin', ?, ?)
  `).run(id, req.params.id, b.body.trim().slice(0, 2000), now);

  db.prepare('UPDATE chat_threads SET last_message_at = ?, unread_visitor = unread_visitor + 1, unread_admin = 0 WHERE id = ?')
    .run(now, req.params.id);

  const row = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
  res.status(201).json(rowToMessage(row));
});

// POST /api/chat/admin/threads/:id/read — clear admin unread
router.post('/admin/threads/:id/read', requireAdmin, (req, res) => {
  db.prepare('UPDATE chat_threads SET unread_admin = 0 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// DELETE /api/chat/admin/threads/:id — delete a thread
router.delete('/admin/threads/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM chat_threads WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

module.exports = router;
