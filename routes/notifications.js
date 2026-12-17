const express = require('express');
const db = require('../database/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (req, res) => {
  const rows = await db.all(
    'SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100',
    [req.session.user.id]
  );
  const unread = await db.get(
    'SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND read=0',
    [req.session.user.id]
  );
  res.json({ notifications: rows, unread: unread.count });
});

router.post('/read', requireAuth, async (req, res) => {
  await db.run('UPDATE notifications SET read=1 WHERE user_id=?', [req.session.user.id]);
  res.json({ ok: true });
});

router.post('/:id/read', requireAuth, async (req, res) => {
  await db.run('UPDATE notifications SET read=1 WHERE id=? AND user_id=?', [req.params.id, req.session.user.id]);
  res.json({ ok: true });
});

module.exports = router;
