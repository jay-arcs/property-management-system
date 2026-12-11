// Settings first (exactly one file), then the startup guard, and only then anything that uses the database.
// Order matters: the session store deletes expired sessions as soon as it is created, and the lease job writes,
// so neither may exist until the guard has confirmed the right database (Phase 5, D1).
const env = require('./config/env');
const path = require('path');
const guard = require('./config/instance');

for (const k of ['DB_NAME', 'DB_USER', 'DB_PASSWORD', 'SESSION_SECRET']) {
  if (!process.env[k]) { console.error(`Missing ${k} in ${path.basename(env.file)}`); process.exit(1); }
}

const refuse = (errors) => {
  console.error('PMS NOT STARTED: the settings do not match a known environment.');
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
};

const settings = guard.checkSettings(process.env, { root: env.ROOT, requested: env.requested });
if (!settings.ok) refuse(settings.errors);

const pool = require('./db/pool');

(async () => {
  let dbCheck;
  try { dbCheck = await guard.verifyDatabase(pool, settings.name); }
  catch (e) { console.error('PMS NOT STARTED: could not check the database:', e.message); process.exit(1); }
  if (!dbCheck.ok) refuse(dbCheck.errors);

  require('./services/mfaCrypto').assertConfigured();

  const express = require('express');
  const helmet = require('helmet');
  const session = require('express-session');
  const PgSession = require('connect-pg-simple')(session);
  const { csrfProtect } = require('./middleware/auth');
  const { notFound, errorHandler } = require('./middleware/errors');

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) app.set('trust proxy', 1); // needed behind an HTTPS reverse proxy

  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));

  app.use(session({
    store: new PgSession({ pool, tableName: 'session' }),
    name: settings.instance.cookie,            // pms_test.sid or pms_demo.sid: the two never share a cookie
    secret: process.env.SESSION_SECRET,        // each instance has its own secret (checked by the guard)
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
    try { await pool.query('SELECT 1'); res.json({ status: 'ok', db: 'ok', instance: settings.name }); }
     catch (e) { console.error('Health check DB error:', e.message); res.status(503).json({ status: 'error', db: 'down', instance: settings.name }); }
  });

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

  app.use(express.static(path.join(__dirname, '..', 'frontend')));
  app.use(notFound);
  app.use(errorHandler);

  const port = settings.instance.port;
  app.listen(port, () => {
    console.log(`PMS (${settings.name} instance, database ${dbCheck.db}) running on http://localhost:${port}`);
    require('./services/leaseJobs').startLeaseJobs();
  });
})().catch((e) => { console.error('PMS NOT STARTED:', e); process.exit(1); });
