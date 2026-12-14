const env = require('../config/env');
const pool = require('./pool');
const guard = require('../config/instance');
const mailer = require('../services/mailer');
const { newTempPassword } = require('../services/tempPassword');

const ACCOUNTS = [
  ['arconado.adrianjohng10@gmail.com', 'Adrian Administrator', 'Administrator'],
  ['almeidanikky8@gmail.com', 'Nikky Owner', 'Property Owner'],
  ['arconadoadrianjohn@gmail.com', 'Jay Manager', 'Property Manager'],
  ['cindysairylledelacruz03@gmail.com', 'Cindy Tenant', 'Tenant'],
  ['gardonajhunerick@gmail.com', 'Jhun Maintenance', 'Maintenance Staff'],
  ['jumawidwilliam21@gmail.com', 'William Leasing Officer', 'Leasing Officer'],
  ['arizalalovelyanne@gmail.com', 'Lovely Accountant', 'Accountant'],
];
const stop = (m) => { console.error('STOPPED: ' + m + ' No account was created.'); process.exit(1); };

async function createOne(email, fullName, role) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if ((await c.query('SELECT 1 FROM users WHERE lower(email) = $1', [email])).rowCount) { await c.query('ROLLBACK'); return { result: 'already exists (skipped)' }; }
    const { password, hash } = await newTempPassword();
    const u = await c.query(
      `INSERT INTO users (email, password_hash, full_name, role_id, must_change_password)
       SELECT $1, $2, $3, role_id, TRUE FROM roles WHERE name = $4 RETURNING user_id`, [email, hash, fullName, role]);
    if (!u.rowCount) throw new Error(`role ${role} not found`);
    const id = u.rows[0].user_id;
    if (role === 'Tenant') await c.query('INSERT INTO tenants (user_id) VALUES ($1)', [id]);
    try { await mailer.sendTempPassword({ to: email, fullName, password, reason: 'created' }); }
    catch (err) {
      await c.query('ROLLBACK');
      await c.query(`INSERT INTO audit_logs (action, entity_type, outcome, details) VALUES ('EMAIL_SEND_FAILED', 'user', 'FAILURE', $1)`,
        [JSON.stringify({ purpose: 'INITIAL_ACCOUNT', role, error_code: err.code || null })]);
      return { result: `NOT created: email could not be sent (${err.code || err.message})`, failed: true };
    }
    await c.query(`INSERT INTO audit_logs (action, entity_type, entity_id, details) VALUES ('USER_CREATED', 'user', $1, $2)`,
      [id, JSON.stringify({ role, emailed: true, source: 'create-initial-accounts' })]);
    await c.query('COMMIT');
    return { result: `created (id ${id}), email sent` };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    return { result: `NOT created: ${e.message}`, failed: true };
  } finally { c.release(); }
}

(async () => {
  const settings = guard.checkSettings(process.env, { root: env.ROOT, requested: env.requested });
  if (!settings.ok) stop(settings.errors.join(' '));
  if (!['main', 'cloud'].includes(settings.name)) stop('this script is only for the main instance (run it without --instance) or the cloud instance.');
  const db = await guard.verifyDatabase(pool, settings.name);
  if (!db.ok) stop(db.errors.join(' '));
  const cfg = mailer.checkConfig();
  if (cfg.errors.length || cfg.warnings.length || mailer.mode() !== 'gmail') stop(`set EMAIL_USER and EMAIL_APP_PASSWORD in ${env.source} (and no EMAIL_MODE) first.`);
  try { await mailer.verify(); } catch (e) { stop(`Gmail refused the login (${e.code || e.message}). Check EMAIL_USER and EMAIL_APP_PASSWORD.`); }

  const rows = [];
  for (const [email, name, role] of ACCOUNTS) rows.push({ email, role, ...(await createOne(email, name, role)) });
  console.table(rows.map(({ failed, ...r }) => r));
  const failed = rows.filter((r) => r.failed).length;
  console.log(failed ? `${failed} account(s) were not created. Fix the problem and run the script again; existing accounts are skipped.`
                     : 'Done. Each person signs in with the emailed temporary password, chooses a new one, then sets up the authenticator app.');
  await pool.end();
  process.exit(failed ? 1 : 0);
})().catch(async (e) => { console.error('STOPPED:', e.message); await pool.end().catch(() => {}); process.exit(1); });
