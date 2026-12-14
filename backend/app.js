// Builds the Haven web app after every start-up check. Used by backend/server.js (a normal server: main and
// test instances on this PC) and by api/index.js (Vercel: the cloud instance). A failed check throws a
// StartupError and nothing is served.
const env = require('./config/env');
const path = require('path');
const crypto = require('crypto');
const guard = require('./config/instance');

class StartupError extends Error {
  constructor(message, errors = []) { super(message); this.name = 'StartupError'; this.errors = errors; }
}

// The same text the server always printed when it refused to start
function describeStartupError(e) {
  if (!(e instanceof StartupError)) return ['PMS NOT STARTED: ' + (e && e.stack ? e.stack : e)];
  return ['PMS NOT STARTED: ' + e.message, ...e.errors.map((x) => '  - ' + x)];
}

// Vercel Cron sends "Authorization: Bearer <CRON_SECRET>"; compared in constant time
function cronAllowed(req) {
  const want = Buffer.from(`Bearer ${process.env.CRON_SECRET || ''}`);
  const got = Buffer.from(req.get('authorization') || '');
  return process.env.CRON_SECRET && got.length === want.length && crypto.timingSafeEqual(got, want);
}

async function createApp() {
  const required = ['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'SESSION_SECRET'];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length) throw new StartupError(`missing ${missing.join(', ')} in ${env.source}.`);

  const notKnown = 'the settings do not match a known environment.';
  const settings = guard.checkSettings(process.env, { root: env.ROOT, requested: env.requested });
  if (!settings.ok) throw new StartupError(notKnown, settings.errors);

  const tls = require('./config/https').loadHttps(process.env, { root: env.ROOT, instance: settings.name });
  if (!tls.ok) throw new StartupError(notKnown, tls.errors);
  for (const w of tls.warnings) console.warn('WARNING: ' + w);

  const pool = require('./db/pool');
  let dbCheck;
  try { dbCheck = await guard.verifyDatabase(pool, settings.name); }
  catch (e) { throw new StartupError(`could not check the database: ${e.message}`); }
  if (!dbCheck.ok) throw new StartupError(notKnown, dbCheck.errors);

  require('./services/mfaCrypto').assertConfigured();
  const mail = require('./services/mailer').checkConfig();
  if (mail.errors.length) throw new StartupError(notKnown, mail.errors);
  for (const w of mail.warnings) console.warn('WARNING: ' + w);

  const express = require('express');
  const helmet = require('helmet');
  const session = require('express-session');
  const PgSession = require('connect-pg-simple')(session);
  const { csrfProtect } = require('./middleware/auth');
  const { notFound, errorHandler } = require('./middleware/errors');
  const cloud = settings.name === 'cloud';

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) app.set('trust proxy', 1); // needed behind an HTTPS reverse proxy (Vercel is one)

  // HSTS only in production: on localhost it would force HTTPS on every localhost site for a year
  app.use(helmet(isProd ? {} : { strictTransportSecurity: false }));
  app.use(express.json({ limit: '100kb' }));

  app.use(session({
    // Cloud: no timer in a short-lived function; the daily job deletes expired sessions instead
    store: new PgSession({ pool, tableName: 'session', pruneSessionInterval: cloud ? false : undefined }),
    name: settings.instance.cookie,            // haven.sid or pms_test.sid: the two never share a cookie
    secret: process.env.SESSION_SECRET,        // each instance has its own secret (checked by the guard)
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProd || tls.enabled,           // cookie is sent over HTTPS only
      maxAge: Number(process.env.SESSION_MINUTES || 30) * 60 * 1000,
    },
  }));

  app.get('/api/health', async (req, res) => {
    try { await pool.query('SELECT 1'); res.json({ status: 'ok', db: 'ok', instance: settings.name }); }
     catch (e) { console.error('Health check DB error:', e.message); res.status(503).json({ status: 'error', db: 'down', instance: settings.name }); }
  });

  // Cloud only: the once-a-day work that the long-running server does every hour (Vercel Cron, see vercel.json)
  if (cloud) {
    app.get('/api/cron/daily', async (req, res) => {
      if (!cronAllowed(req)) return res.status(401).json({ error: 'Not authenticated.' });
      try {
        const r = await require('./services/leaseJobs').runLeaseJobs();
        const s = await pool.query('DELETE FROM session WHERE expire < now()');
        res.json({ ok: true, ...r, sessionsRemoved: s.rowCount });
      } catch (e) {
        console.error('Background job failed:', e.message);
        res.status(500).json({ error: 'The daily job failed. See the function logs.' });
      }
    });
  }

  app.use('/api', csrfProtect);
  app.use('/api', require('./middleware/passwordChange'));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/auth/mfa', require('./routes/mfa'));
  app.use('/api', require('./routes/registrations'));
  app.use('/api', require('./routes/properties'));
  app.use('/api', require('./routes/leasing'));
  app.use('/api', require('./routes/finance'));
  app.use('/api', require('./routes/complaints'));
  app.use('/api', require('./routes/operations'));
  app.use('/api', require('./routes/notices'));
  app.use('/api', require('./routes/admin'));
  app.use('/api', require('./routes/dashboard'));
  app.use('/api', require('./routes/contracts'));
  app.use('/api', require('./routes/photos'));

  app.use(express.static(path.join(__dirname, '..', 'frontend')));
  app.use(notFound);
  app.use(errorHandler);

  return { app, settings, tls, dbCheck };
}

module.exports = { createApp, StartupError, describeStartupError };
