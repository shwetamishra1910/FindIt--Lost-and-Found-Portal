require('dotenv').config();
const path = require('path');
const http = require('http');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const multer = require('multer');
const { Server } = require('socket.io');

const databaseReady = require('./database/init');
const db = require('./database/db');
const authRoutes = require('./routes/auth');
const reportRoutes = require('./routes/reports');
const claimRoutes = require('./routes/claims');
const notificationRoutes = require('./routes/notifications');
const migrationRoutes = require('./routes/migration');
const { requireAuth } = require('./middleware/auth');
const { matchScore } = require('./services/matching');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.set('io', io);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: false }));
const sessionMiddleware = session({
  name: 'findit.sid',
  secret: process.env.SESSION_SECRET || 'development-only-change-this-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
});
app.use(sessionMiddleware);
io.engine.use(sessionMiddleware);

io.on('connection', socket => {
  const user = socket.request.session && socket.request.session.user;
  if (user) socket.join('user:' + user.id);
});

app.use('/api/auth', authRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/claims', claimRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/migration', migrationRoutes);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.get('/api/matches', async (req, res) => {
  try {
    const lost = await db.all(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
      FROM reports r JOIN users u ON u.id=r.user_id
      WHERE r.type='lost' AND r.resolved=0`);
    const found = await db.all(`
      SELECT r.*, u.name AS reporter_name, u.email AS reporter_email
      FROM reports r JOIN users u ON u.id=r.user_id
      WHERE r.type='found' AND r.resolved=0`);
    const pairs = [];
    for (const lostItem of lost) {
      for (const foundItem of found) {
        const score = matchScore(lostItem, foundItem);
        if (score >= 0.6) pairs.push({
          lost: { id: lostItem.id, public_id: lostItem.public_id, name: lostItem.name, category: lostItem.category, location: lostItem.location, user_id: lostItem.user_id },
          found: { id: foundItem.id, public_id: foundItem.public_id, name: foundItem.name, category: foundItem.category, location: foundItem.location, user_id: foundItem.user_id },
          score
        });
      }
    }
    res.json({ matches: pairs.sort((a, b) => b.score - a.score) });
  } catch (error) {
    res.status(500).json({ error: 'Could not load matches.' });
  }
});

app.get('/api/dashboard', requireAuth, async (req, res) => {
  try {
    const lost = await db.all('SELECT * FROM reports WHERE user_id=? AND type=? ORDER BY created_at DESC', [req.session.user.id, 'lost']);
    const found = await db.all('SELECT * FROM reports WHERE user_id=? AND type=? ORDER BY created_at DESC', [req.session.user.id, 'found']);
    const mineClaims = await db.all(`
      SELECT c.*, r.name AS item_name FROM claims c
      JOIN reports r ON r.id=c.item_report_id
      WHERE c.claimant_user_id=? ORDER BY c.created_at DESC`, [req.session.user.id]);
    const receivedClaims = await db.all(`
      SELECT c.*, r.name AS item_name, u.name AS claimant_name
      FROM claims c JOIN reports r ON r.id=c.item_report_id
      JOIN users u ON u.id=c.claimant_user_id
      WHERE r.user_id=? ORDER BY c.created_at DESC`, [req.session.user.id]);
    const emailNotifications = await db.all(`
      SELECT en.status,en.error,en.sent_at,m.lost_report_id,m.found_report_id
      FROM email_notifications en JOIN matches m ON m.id=en.match_id
      WHERE en.user_id=? ORDER BY en.created_at DESC`, [req.session.user.id]);
    const notifications = await db.all('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100', [req.session.user.id]);
    res.json({ lost, found, mineClaims, receivedClaims, notifications, emailNotifications });
  } catch (error) {
    res.status(500).json({ error: 'Could not load dashboard.' });
  }
});

app.get('/api/stats', async (req, res) => {
  try {
    const lost = await db.get("SELECT COUNT(*) AS count FROM reports WHERE type='lost'");
    const found = await db.get("SELECT COUNT(*) AS count FROM reports WHERE type='found'");
    const resolved = await db.get('SELECT COUNT(*) AS count FROM reports WHERE resolved=1');
    res.json({ lost: lost.count, found: found.count, resolved: resolved.count });
  } catch (error) {
    res.status(500).json({ error: 'Could not load statistics.' });
  }
});

app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Image must be 1 MB or smaller.' : 'Invalid image upload.' });
  }
  if (error && error.message === 'Invalid image type.') {
    return res.status(400).json({ error: 'Invalid image type.' });
  }
  if (error) return res.status(error.status || 500).json({ error: error.message || 'Server error.' });
  next();
});

app.use(express.static(path.join(__dirname)));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) return res.status(404).json({ error: 'Not found.' });
  res.sendFile(path.join(__dirname, 'index.html'));
});

const PORT = Number(process.env.PORT || 3000);
databaseReady.then(() => {
  server.listen(PORT, () => console.log('FindIt running at http://localhost:' + PORT));
}).catch(error => {
  console.error('Could not initialize database:', error);
  process.exit(1);
});
