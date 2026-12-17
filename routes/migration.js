const express = require('express');
const crypto = require('crypto');
const db = require('../database/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/import-local', requireAuth, async (req, res) => {
  if (!Array.isArray(req.body.items)) return res.status(400).json({ error: 'Items must be a list.' });
  let imported = 0;
  for (const item of req.body.items.slice(0, 500)) {
    const name = String(item.name || '').trim().slice(0, 80);
    const category = String(item.category || '');
    const description = String(item.description || 'No description provided').trim().slice(0, 500);
    const location = String(item.location || 'Not specified').trim().slice(0, 120);
    const date = String(item.date || '').slice(0, 10);
    const type = item.type === 'lost' || item.type === 'found' ? item.type : null;
    if (!name || !category || !location || !date || !type) continue;
    await db.run(
      `INSERT OR IGNORE INTO reports(public_id,user_id,type,name,category,description,location,date,resolved,email_consent)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      [crypto.randomUUID(), req.session.user.id, type, name, category, description, location, date, item.resolved ? 1 : 0, 0]
    );
    imported += 1;
  }
  res.json({ imported });
});

module.exports = router;
