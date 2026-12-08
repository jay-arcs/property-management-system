require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const pool = require('./db/pool');
const { csrfProtect, requireAuth, requireRole } = require('./middleware/auth');
const { notFound, errorHandler } = require('./middleware/errors');

for (const k of ['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'SESSION_SECRET']) {
  if (!process.env[k]) { console.error(`Missing ${k} in .env`); process.exit(1); }
}

require('./services/mfaCrypto').assertConfigured();

const app = express();
const isProd = process.env.NODE_ENV === 'production';
if (isProd) app.set('trust proxy', 1); // needed behind an HTTPS reverse proxy

app.use(helmet());
app.use(express.json({ limit: '100kb' }));

app.use(session({
  store: new PgSession({ pool, tableName: 'session' }),
  name: 'pms.sid',
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: Number(process.env.SESSION_MINUTES || 30) * 60 * 1000,
  },
}));

app.get('/api/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ok', db: 'ok' }); }
   catch (e) { console.error('Health check DB error:', e.message); res.status(503).json({ status: 'error', db: 'down' }); }
});

app.use('/api', csrfProtect);
app.use('/api', require('./middleware/passwordChange'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/auth/mfa', require('./routes/mfa'));
app.use('/api', require('./routes/registrations'));
app.use('/api', require('./routes/properties'));
app.use('/api', require('./routes/leasing'));
app.use('/api', require('./routes/finance'));
app.use('/api', require('./routes/complaints'));   // before operations.js: these routes answer first
app.use('/api', require('./routes/operations'));
app.use('/api', require('./routes/notices'));
app.use('/api', require('./routes/admin'));
app.use('/api', require('./routes/dashboard'));
app.use('/api', require('./routes/contracts'));
// Example of role-protected endpoint (proves RBAC works). Replace with real routes in later stages.
app.get('/api/admin/ping', requireRole('Administrator'), (req, res) => res.json({ ok: true }));

app.use(express.static(path.join(__dirname, '..', 'frontend')));
app.use(notFound);
app.use(errorHandler);

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`PMS running on http://localhost:${port}`));
require('./services/leaseJobs').startLeaseJobs();
