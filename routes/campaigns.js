// backend/routes/campaigns.js
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { db } = require('../db/init');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();

// ==== Multer config for campaign cover images ====
const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-z0-9.\-_]/gi, '_').slice(0, 80);
    const stamp = 'campaign_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    cb(null, `${stamp}_${safe}`);
  }
});

const fileFilter = (req, file, cb) => {
  if (/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) cb(null, true);
  else cb(new Error('Only JPG, PNG, WEBP, or GIF images allowed'));
};

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }
});

// Convert "true"/"false"/"1"/"0" form values to boolean
const toBool = (v) => v === true || v === 'true' || v === '1' || v === 1;

const rowToCampaign = (r) => ({
  id: r.id, title: r.title, story: r.story, creator: r.creator,
  category: r.category,
  imageUrl: r.image_filename ? `/api/campaigns/${r.id}/image` : null,
  gradient: r.gradient,
  goal: r.goal, raised: r.raised, daysLeft: r.days_left,
  urgent: !!r.urgent, createdAt: r.created_at
});

// GET /api/campaigns — public
router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM campaigns ORDER BY created_at DESC').all();
  res.json(rows.map(rowToCampaign));
});

// GET /api/campaigns/:id — public
router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(rowToCampaign(row));
});

// GET /api/campaigns/:id/image — public, serves campaign cover image
router.get('/:id/image', (req, res) => {
  const row = db.prepare('SELECT image_filename FROM campaigns WHERE id = ?').get(req.params.id);
  if (!row || !row.image_filename) return res.status(404).json({ error: 'Not found' });
  const file = path.join(uploadDir, row.image_filename);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'File missing' });
  res.sendFile(file);
});

// POST /api/campaigns — admin (multipart with optional `image` file)
router.post('/', requireAdmin, upload.single('image'), (req, res) => {
  const b = req.body || {};
  if (!b.title || !b.story || !b.creator || !b.goal) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'title, story, creator, goal required' });
  }
  const id = 'c_' + crypto.randomBytes(6).toString('hex');
  db.prepare(`
    INSERT INTO campaigns (id, title, story, creator, category, image_filename, gradient, goal, raised, days_left, urgent, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(
    id, b.title, b.story, b.creator,
    b.category || 'Community',
    req.file ? req.file.filename : null,
    b.gradient || 'linear-gradient(135deg, #E85D2C 0%, #F4A85F 100%)',
    Number(b.goal), Number(b.daysLeft || 30),
    toBool(b.urgent) ? 1 : 0, Date.now()
  );
  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id);
  res.status(201).json(rowToCampaign(row));
});

// PATCH /api/campaigns/:id — admin (multipart with optional `image` file)
router.patch('/:id', requireAdmin, upload.single('image'), (req, res) => {
  const b = req.body || {};
  const existing = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
  if (!existing) {
    if (req.file) try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(404).json({ error: 'Not found' });
  }

  let imageFilename = existing.image_filename;
  if (req.file) {
    if (existing.image_filename) {
      const old = path.join(uploadDir, existing.image_filename);
      if (fs.existsSync(old)) try { fs.unlinkSync(old); } catch {}
    }
    imageFilename = req.file.filename;
  }

  const fields = {
    title: b.title ?? existing.title,
    story: b.story ?? existing.story,
    creator: b.creator ?? existing.creator,
    category: b.category ?? existing.category,
    image_filename: imageFilename,
    gradient: b.gradient ?? existing.gradient,
    goal: b.goal != null ? Number(b.goal) : existing.goal,
    days_left: b.daysLeft != null ? Number(b.daysLeft) : existing.days_left,
    urgent: b.urgent != null ? (toBool(b.urgent) ? 1 : 0) : existing.urgent
  };

  db.prepare(`
    UPDATE campaigns
    SET title=@title, story=@story, creator=@creator, category=@category,
        image_filename=@image_filename, gradient=@gradient,
        goal=@goal, days_left=@days_left, urgent=@urgent
    WHERE id=@id
  `).run({ ...fields, id: req.params.id });

  const row = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
  res.json(rowToCampaign(row));
});

// DELETE /api/campaigns/:id — admin
router.delete('/:id', requireAdmin, (req, res) => {
  const existing = db.prepare('SELECT image_filename FROM campaigns WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });

  // Delete cover image file
  if (existing.image_filename) {
    const file = path.join(uploadDir, existing.image_filename);
    if (fs.existsSync(file)) try { fs.unlinkSync(file); } catch {}
  }

  // Delete receipt files for related donations (foreign key cascades the rows themselves)
  const relatedDonations = db.prepare('SELECT receipt_filename FROM donations WHERE campaign_id = ?').all(req.params.id);
  for (const d of relatedDonations) {
    if (d.receipt_filename) {
      const file = path.join(uploadDir, d.receipt_filename);
      if (fs.existsSync(file)) try { fs.unlinkSync(file); } catch {}
    }
  }

  const result = db.prepare('DELETE FROM campaigns WHERE id = ?').run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
});

module.exports = router;
