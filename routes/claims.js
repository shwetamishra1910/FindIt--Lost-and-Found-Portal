const express = require('express');
const db = require('../database/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/', requireAuth, async (req, res) => {
  const publicId = String(req.body.reportId || '');
  const proof = String(req.body.proof || '').trim();
  if (proof.length < 5 || proof.length > 500) return res.status(400).json({ error: 'Proof must be 5-500 characters.' });
  try {
    const report = await db.get("SELECT * FROM reports WHERE public_id=? AND type='found'", [publicId]);
    if (!report) return res.status(404).json({ error: 'Found report not found.' });
    if (report.resolved) return res.status(400).json({ error: 'This report is already resolved.' });
    if (report.user_id === req.session.user.id) return res.status(400).json({ error: 'The finder cannot claim their own report.' });
    const existing = await db.get('SELECT * FROM claims WHERE item_report_id=? AND claimant_user_id=?', [report.id, req.session.user.id]);
    if (existing && existing.status === 'pending') return res.status(409).json({ error: 'A pending claim already exists.' });
    const result = await db.run(
      'INSERT OR REPLACE INTO claims(item_report_id,claimant_user_id,proof,status,updated_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP)',
      [report.id, req.session.user.id, proof, 'pending']
    );
    await db.run(
      'INSERT INTO notifications(user_id,type,message,report_id,claim_id) VALUES(?,?,?,?,?)',
      [report.user_id, 'claim', req.session.user.name + ' requested ownership of ' + report.name, report.id, result.id]
    );
    req.app.get('io').to('user:' + report.user_id).emit('notification', {
      type: 'claim',
      message: req.session.user.name + ' requested ownership of ' + report.name
    });
    req.app.get('io').to('user:' + req.session.user.id).emit('dashboard_changed');
    req.app.get('io').to('user:' + report.user_id).emit('dashboard_changed');
    res.status(201).json({ claim: { id: result.id, status: 'pending' } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not submit claim.' });
  }
});

router.get('/mine', requireAuth, async (req, res) => {
  const rows = await db.all(`
    SELECT c.*, r.name AS item_name, r.public_id AS report_public_id
    FROM claims c JOIN reports r ON r.id=c.item_report_id
    WHERE c.claimant_user_id=? ORDER BY c.created_at DESC`, [req.session.user.id]);
  res.json({ claims: rows });
});

router.patch('/:id/status', requireAuth, async (req, res) => {
  const status = String(req.body.status || '');
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid claim status.' });
  try {
    const claim = await db.get('SELECT c.*, r.user_id AS finder_id, r.name AS item_name FROM claims c JOIN reports r ON r.id=c.item_report_id WHERE c.id=?', [req.params.id]);
    if (!claim) return res.status(404).json({ error: 'Claim not found.' });
    if (claim.finder_id !== req.session.user.id) return res.status(403).json({ error: 'Only the finder can update this claim.' });
    await db.run('UPDATE claims SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [status, claim.id]);
    if (status === 'approved') await db.run('UPDATE reports SET resolved=1 WHERE id=(SELECT item_report_id FROM claims WHERE id=?)', [claim.id]);
    await db.run(
      'INSERT INTO notifications(user_id,type,message,report_id,claim_id) VALUES(?,?,?,?,?)',
      [claim.claimant_user_id, 'claim_status', 'Your ownership request for ' + claim.item_name + ' was ' + status + '.', claim.item_report_id, claim.id]
    );
    req.app.get('io').to('user:' + claim.claimant_user_id).emit('notification', {
      type: 'claim_status',
      message: 'Your ownership request for ' + claim.item_name + ' was ' + status + '.'
    });
    req.app.get('io').to('user:' + claim.claimant_user_id).emit('dashboard_changed');
    req.app.get('io').to('user:' + req.session.user.id).emit('dashboard_changed');
    req.app.get('io').emit('reports_changed');
    req.app.get('io').emit('stats_changed');
    res.json({ ok: true, status });
  } catch (error) {
    res.status(500).json({ error: 'Could not update claim.' });
  }
});

router.get('/received', requireAuth, async (req, res) => {
  const rows = await db.all(`
    SELECT c.*, r.name AS item_name, r.public_id AS report_public_id,
           u.name AS claimant_name, u.email AS claimant_email
    FROM claims c
    JOIN reports r ON r.id=c.item_report_id
    JOIN users u ON u.id=c.claimant_user_id
    WHERE r.user_id=? ORDER BY c.created_at DESC`, [req.session.user.id]);
  res.json({ claims: rows });
});

module.exports = router;
