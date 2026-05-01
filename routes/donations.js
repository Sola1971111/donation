// backend/routes/donations.js
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { db } = require('../db/init');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// ==== Multer config: store receipts on disk ====
const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-z0-9.\-_]/gi, '_').slice(0, 80);
    const stamp = Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    cb(null, `${stamp}_${safe}`);
  }
});

const fileFilter = (req, file, cb) => {
  const allowed = /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/;
  if (allowed.test(file.mimetype)) cb(null, true);
  else cb(new Error('Only JPG, PNG, WEBP, GIF, or PDF files are allowed'));
};

const maxMb = Number(process.env.MAX_UPLOAD_MB || 5);
const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: maxMb * 1024 * 1024 }
});

// ==== Helpers ====
const rowToDonation = (r) => ({
  id: r.id, campaignId: r.campaign_id, donorName: r.donor_name,
  email: r.email, amount: r.amount, message: r.message,
  anonymous: !!r.anonymous, status: r.status,
  receiptUrl: r.receipt_filename ? `/api/donations/${r.id}/receipt` : null,
  createdAt: r.created_at, approvedAt: r.approved_at, rejectedAt: r.rejected_at
});

// ==== Routes ====

// POST /api/donations — public, multipart/form-data with `receipt` file
// Fields: campaignId, donorName, email, amount, message?, anonymous?
router.post('/', upload.single('receipt'), (req, res) => {
  try {
    const b = req.body || {};
    if (!b.campaignId || !b.donorName || !b.email || !b.amount) {
      return res.status(400).json({ error: 'campaignId, donorName, email, amount required' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Receipt file required' });
    }
    const camp = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(b.campaignId);
    if (!camp) return res.status(404).json({ error: 'Campaign not found' });

    const id = 'd_' + crypto.randomBytes(6).toString('hex');
    db.prepare(`
      INSERT INTO donations (id, campaign_id, donor_name, email, amount, message, anonymous, receipt_filename, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(
      id, b.campaignId, b.donorName.trim(), b.email.trim(),
      Math.max(1, Math.floor(Number(b.amount))),
      (b.message || '').trim(),
      b.anonymous === 'true' || b.anonymous === '1' ? 1 : 0,
      req.file.filename, Date.now()
    );

    const row = db.prepare('SELECT * FROM donations WHERE id = ?').get(id);
    res.status(201).json(rowToDonation(row));
  } catch (err) {
    console.error('Donation error:', err);
    res.status(500).json({ error: err.message || 'Server error' });
  }
});

// GET /api/donations — admin (filter by ?status=pending|approved|rejected|all)
router.get('/', requireAdmin, (req, res) => {
  const status = req.query.status;
  let rows;
  if (!status || status === 'all') {
    rows = db.prepare('SELECT * FROM donations ORDER BY created_at DESC').all();
  } else {
    rows = db.prepare('SELECT * FROM donations WHERE status = ? ORDER BY created_at DESC').all(status);
  }
  res.json(rows.map(rowToDonation));
});

// GET /api/donations/:id/receipt — admin only, serves receipt file
router.get('/:id/receipt', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT receipt_filename FROM donations WHERE id = ?').get(req.params.id);
  if (!row || !row.receipt_filename) return res.status(404).json({ error: 'Not found' });
  const file = path.join(uploadDir, row.receipt_filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'File missing' });
  res.sendFile(file);
});

// POST /api/donations/:id/approve — admin
router.post('/:id/approve', requireAdmin, (req, res) => {
  const donation = db.prepare('SELECT * FROM donations WHERE id = ?').get(req.params.id);
  if (!donation) return res.status(404).json({ error: 'Not found' });
  if (donation.status === 'approved') return res.status(400).json({ error: 'Already approved' });

  const tx = db.transaction(() => {
    db.prepare('UPDATE donations SET status = ?, approved_at = ? WHERE id = ?')
      .run('approved', Date.now(), donation.id);
    db.prepare('UPDATE campaigns SET raised = raised + ? WHERE id = ?')
      .run(donation.amount, donation.campaign_id);
  });
  tx();

  const row = db.prepare('SELECT * FROM donations WHERE id = ?').get(donation.id);
  res.json(rowToDonation(row));
});

// POST /api/donations/:id/reject — admin
router.post('/:id/reject', requireAdmin, (req, res) => {
  const donation = db.prepare('SELECT * FROM donations WHERE id = ?').get(req.params.id);
  if (!donation) return res.status(404).json({ error: 'Not found' });

  // If it was approved before, deduct from raised
  if (donation.status === 'approved') {
    db.prepare('UPDATE campaigns SET raised = MAX(0, raised - ?) WHERE id = ?')
      .run(donation.amount, donation.campaign_id);
  }

  db.prepare('UPDATE donations SET status = ?, rejected_at = ? WHERE id = ?')
    .run('rejected', Date.now(), donation.id);

  const row = db.prepare('SELECT * FROM donations WHERE id = ?').get(donation.id);
  res.json(rowToDonation(row));
});

// DELETE /api/donations/:id — admin
router.delete('/:id', requireAdmin, (req, res) => {
  const donation = db.prepare('SELECT * FROM donations WHERE id = ?').get(req.params.id);
  if (!donation) return res.status(404).json({ error: 'Not found' });

  // If approved, deduct from raised
  if (donation.status === 'approved') {
    db.prepare('UPDATE campaigns SET raised = MAX(0, raised - ?) WHERE id = ?')
      .run(donation.amount, donation.campaign_id);
  }

  // Delete receipt file
  if (donation.receipt_filename) {
    const file = path.join(uploadDir, donation.receipt_filename);
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }

  db.prepare('DELETE FROM donations WHERE id = ?').run(donation.id);
  res.json({ ok: true });
});

module.exports = router;
