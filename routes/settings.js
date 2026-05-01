// backend/routes/settings.js
const express = require('express');
const { db } = require('../db/init');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/settings/bank — public (donors need to see this)
router.get('/bank', (req, res) => {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'bank'").get();
  if (!row) return res.json({});
  try { res.json(JSON.parse(row.value)); }
  catch { res.json({}); }
});

// PUT /api/settings/bank — admin only
router.put('/bank', requireAdmin, (req, res) => {
  const b = req.body || {};
  const required = ['bankName', 'accountName', 'accountNumber'];
  for (const f of required) {
    if (!b[f]) return res.status(400).json({ error: `${f} is required` });
  }
  const value = JSON.stringify({
    bankName: b.bankName,
    accountName: b.accountName,
    accountNumber: b.accountNumber,
    routingCode: b.routingCode || '',
    reference: b.reference || '',
    notes: b.notes || ''
  });
  db.prepare(`
    INSERT INTO settings (key, value) VALUES ('bank', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(value);
  res.json(JSON.parse(value));
});

// GET /api/settings/stats — admin only (for dashboard)
router.get('/stats', requireAdmin, (req, res) => {
  const totalApproved = db.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM donations WHERE status = 'approved'").get().s;
  const pendingCount = db.prepare("SELECT COUNT(*) AS n FROM donations WHERE status = 'pending'").get().n;
  const approvedCount = db.prepare("SELECT COUNT(*) AS n FROM donations WHERE status = 'approved'").get().n;
  const rejectedCount = db.prepare("SELECT COUNT(*) AS n FROM donations WHERE status = 'rejected'").get().n;
  const campaignCount = db.prepare("SELECT COUNT(*) AS n FROM campaigns").get().n;
  const unreadChats = db.prepare("SELECT COALESCE(SUM(unread_admin), 0) AS n FROM chat_threads").get().n;
  const activeChats = db.prepare("SELECT COUNT(*) AS n FROM chat_threads").get().n;
  res.json({ totalApproved, pendingCount, approvedCount, rejectedCount, campaignCount, unreadChats, activeChats });
});

module.exports = router;
