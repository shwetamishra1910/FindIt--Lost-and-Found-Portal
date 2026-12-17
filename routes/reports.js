const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const db = require('../database/db');
const { requireAuth } = require('../middleware/auth');
const { matchScore } = require('../services/matching');
const emailService = require('../services/email');

const router = express.Router();
const uploadDir = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 1024 * 1024 },
  fileFilter(req, file, cb) {
    if (['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.mimetype)) return cb(null, true);
    cb(new Error('Invalid image type.'));
  }
});
const reportLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

function text(value, max) {
  const result = String(value || '').trim();
  return result.length <= max ? result : result.slice(0, max);
}

function safeReport(row) {
  return {
    id: row.id,
    public_id: row.public_id,
    type: row.type,
    name: row.name,
    category: row.category,
    description: row.description,
    location: row.location,
    date: row.date,
    image_path: row.image_path,
    resolved: Boolean(row.resolved),
    created_at: row.created_at,
    user_id: row.user_id,
    contactName: row.reporter_name,
    email_consent: Boolean(row.email_consent)
  };
}

router.get('/', async (req, res) => {
  try {
    const rows = await db.all(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
      FROM reports r JOIN users u ON u.id=r.user_id
      ORDER BY r.created_at DESC`);
    res.json({ reports: rows.map(safeReport) });
  } catch (error) {
    res.status(500).json({ error: 'Could not load reports.' });
  }
});

router.get('/mine', requireAuth, async (req, res) => {
  try {
    const rows = await db.all(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
      FROM reports r JOIN users u ON u.id=r.user_id
      WHERE r.user_id=? ORDER BY r.created_at DESC`, [req.session.user.id]);
    res.json({ reports: rows.map(safeReport) });
  } catch (error) {
    res.status(500).json({ error: 'Could not load your reports.' });
  }
});

router.get('/:id/detail', requireAuth, async (req, res) => {
  try {
    const row = await db.get(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
      FROM reports r JOIN users u ON u.id=r.user_id
      WHERE r.public_id=?`, [req.params.id]);
    if (!row) return res.status(404).json({ error: 'Report not found.' });
    res.json({ report: { ...safeReport(row), email: row.reporter_email } });
  } catch (error) {
    res.status(500).json({ error: 'Could not load report details.' });
  }
});

router.post('/', requireAuth, reportLimiter, upload.single('image'), async (req, res) => {
  const type = text(req.body.type, 5);
  const name = text(req.body.name, 80);
  const category = text(req.body.category, 30);
  const description = text(req.body.description, 500);
  const location = text(req.body.location, 120);
  const date = text(req.body.date, 10);
  const emailConsent = req.body.emailConsent === 'true';
  const categories = ['Electronics', 'Documents', 'Accessories', 'Clothing', 'Other'];
  if (!['lost', 'found'].includes(type) || !categories.includes(category)) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Invalid report type or category.' });
  }
  if (name.length < 2 || description.length < 2 || location.length < 2 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Complete all report fields.' });
  }
  const today = new Date().toISOString().slice(0, 10);
  if (date > today) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Report date cannot be in the future.' });
  }
  const publicId = crypto.randomUUID();
  const imagePath = req.file ? '/uploads/' + path.basename(req.file.path) : null;
  try {
    const result = await db.run(
      `INSERT INTO reports(public_id,user_id,type,name,category,description,location,date,image_path,email_consent)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      [publicId, req.session.user.id, type, name, category, description, location, date, imagePath, type === 'lost' && emailConsent ? 1 : 0]
    );
    const report = await db.get(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
      FROM reports r JOIN users u ON u.id=r.user_id WHERE r.id=?`, [result.id]);

    if (type === 'found') {
      const activeLost = await db.all(`
        SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
        FROM reports r JOIN users u ON u.id=r.user_id
        WHERE r.type='lost' AND r.resolved=0 AND r.email_consent=1`);
      for (const lost of activeLost) {
        const score = matchScore(lost, report);
        if (score >= 0.6) {
          let matchId;
          try {
            const match = await db.run(
              'INSERT INTO matches(lost_report_id,found_report_id,score) VALUES(?,?,?)',
              [lost.id, report.id, score]
            );
            matchId = match.id;
          } catch (error) {
            const existing = await db.get(
              'SELECT id FROM matches WHERE lost_report_id=? AND found_report_id=?',
              [lost.id, report.id]
            );
            matchId = existing && existing.id;
          }
          if (!matchId) continue;
          let status = 'queued';
          let errorMessage = null;
          try {
            const delivery = await emailService.sendPossibleMatch(lost.reporter_email, lost, report);
            status = delivery.sent ? 'sent' : 'skipped';
            if (!delivery.sent) errorMessage = delivery.reason;
          } catch (error) {
            status = 'failed';
            errorMessage = error.message;
          }
          await db.run(
            `INSERT OR IGNORE INTO email_notifications(user_id,match_id,status,error,sent_at)
             VALUES(?,?,?,?,?)`,
            [lost.user_id, matchId, status, errorMessage, status === 'sent' ? new Date().toISOString() : null]
          );
          await db.run(
            'INSERT INTO notifications(user_id,type,message,report_id) VALUES(?,?,?,?)',
            [lost.user_id, 'match', 'A possible found item match was detected: ' + report.name, report.id]
          );
          req.app.get('io').to('user:' + lost.user_id).emit('notification', {
            type: 'match',
            message: 'A possible found item match was detected: ' + report.name
          });
        }
      }
    }
    const io = req.app.get('io');
    io.emit('reports_changed');
    io.emit('stats_changed');
    res.status(201).json({ report: safeReport(report) });
  } catch (error) {
    console.error(error);
    if (req.file) fs.unlink(req.file.path, () => {});
    res.status(500).json({ error: 'Could not save report.' });
  }
});

router.patch('/:id/resolve', requireAuth, async (req, res) => {
  try {
    const report = await db.get('SELECT * FROM reports WHERE public_id=?', [req.params.id]);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (report.user_id !== req.session.user.id) return res.status(403).json({ error: 'Only the report owner can resolve this report.' });
    await db.run('UPDATE reports SET resolved=1 WHERE id=?', [report.id]);
    req.app.get('io').emit('reports_changed');
    req.app.get('io').emit('stats_changed');
    req.app.get('io').to('user:' + req.session.user.id).emit('dashboard_changed');
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: 'Could not resolve report.' });
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const report = await db.get('SELECT * FROM reports WHERE public_id=?', [req.params.id]);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (report.user_id !== req.session.user.id) return res.status(403).json({ error: 'Only the report owner can delete this report.' });
    await db.run('DELETE FROM reports WHERE id=?', [report.id]);
    if (report.image_path) {
      const file = path.join(__dirname, '..', report.image_path.replace(/^\//, ''));
      fs.unlink(file, () => {});
    }
    req.app.get('io').emit('reports_changed');
    req.app.get('io').emit('stats_changed');
    req.app.get('io').to('user:' + req.session.user.id).emit('dashboard_changed');
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: 'Could not delete report.' });
  }
});

module.exports = router;
