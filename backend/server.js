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

const tls = require('./config/https').loadHttps(process.env, { root: env.ROOT, instance: settings.name });
if (!tls.ok) refuse(tls.errors);
for (const w of tls.warnings) console.warn('WARNING: ' + w);

const pool = require('./db/pool');

(async () => {
  let dbCheck;
  try { dbCheck = await guard.verifyDatabase(pool, settings.name); }
  catch (e) { console.error('PMS NOT STARTED: could not check the database:', e.message); process.exit(1); }
  if (!dbCheck.ok) refuse(dbCheck.errors);

  require('./services/mfaCrypto').assertConfigured();
  const mail = require('./services/mailer').checkConfig();
  if (mail.errors.length) refuse(mail.errors);
  for (const w of mail.warnings) console.warn('WARNING: ' + w);

  const express = require('express');
  const helmet = require('helmet');
  const session = require('express-session');
  const PgSession = require('connect-pg-simple')(session);
  const { csrfProtect } = require('./middleware/auth');
  const { notFound, errorHandler } = require('./middleware/errors');

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) app.set('trust proxy', 1); // needed behind an HTTPS reverse proxy

  // HSTS only in production: on localhost it would force HTTPS on every localhost site for a year
  app.use(helmet(isProd ? {} : { strictTransportSecurity: false }));
  app.use(express.json({ limit: '100kb' }));

  app.use(session({
    store: new PgSession({ pool, tableName: 'session' }),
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

  const port = settings.instance.port;
  const server = tls.enabled ? require('https').createServer(tls.options, app) : require('http').createServer(app);
  server.listen(port, () => {
    console.log(`PMS (${settings.name} instance, database ${dbCheck.db}) running on ${tls.enabled ? 'https' : 'http'}://localhost:${port}`);
    require('./services/leaseJobs').startLeaseJobs();
  });
})().catch((e) => { console.error('PMS NOT STARTED:', e); process.exit(1); });
