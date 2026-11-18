const pool = require('../db/pool');

const USER_SQL = `SELECT u.user_id, u.email, u.full_name, u.password_hash, u.is_active, u.must_change_password,
                         u.mfa_enabled, u.mfa_secret_enc, u.mfa_last_step, u.mfa_failed_count, u.mfa_locked_until, u.mfa_enrolled_at,
                         r.name AS role
                  FROM users u JOIN roles r ON r.role_id = u.role_id`;

async function getUser(userId) {
  const r = await pool.query(`${USER_SQL} WHERE u.user_id = $1`, [userId]);
  return r.rows[0] || null;
}

async function recordMfaFailure(userId, { maxFails, lockMs }) {
  const r = await pool.query(
    `UPDATE users SET
       mfa_failed_count = CASE WHEN mfa_failed_count + 1 >= $2::int THEN 0 ELSE mfa_failed_count + 1 END,
       mfa_locked_until = CASE WHEN mfa_failed_count + 1 >= $2::int THEN now() + make_interval(secs => $3::double precision) ELSE mfa_locked_until END
     WHERE user_id = $1 RETURNING mfa_failed_count, mfa_locked_until`, [userId, maxFails, lockMs / 1000]);
  return r.rows[0];
}

async function acceptStep(userId, step) {
  const r = await pool.query(
    `UPDATE users SET mfa_last_step = $2, mfa_failed_count = 0, mfa_locked_until = NULL
     WHERE user_id = $1 AND (mfa_last_step IS NULL OR mfa_last_step < $2) RETURNING user_id`, [userId, step]);
  return r.rowCount === 1;
}

async function resetMfaFailures(userId) {
  await pool.query('UPDATE users SET mfa_failed_count = 0, mfa_locked_until = NULL WHERE user_id = $1', [userId]);
}

async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const out = await fn(c); await c.query('COMMIT'); return out; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

async function enableMfa(userId, secretEnc, step, codeHashes) {
  await withTx(async (c) => {
    await c.query(
      `UPDATE users SET mfa_enabled = TRUE, mfa_secret_enc = $2, mfa_enrolled_at = now(), mfa_last_step = $3,
              mfa_failed_count = 0, mfa_locked_until = NULL WHERE user_id = $1`, [userId, secretEnc, step]);
    await c.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
    await c.query('INSERT INTO mfa_recovery_codes (user_id, code_hash) SELECT $1::bigint, unnest($2::text[])', [userId, codeHashes]);
  });
}

async function replaceSecret(userId, secretEnc, step) {
  await pool.query(
    `UPDATE users SET mfa_secret_enc = $2, mfa_last_step = GREATEST(COALESCE(mfa_last_step, 0), $3::bigint),
            mfa_failed_count = 0, mfa_locked_until = NULL WHERE user_id = $1 AND mfa_enabled`, [userId, secretEnc, step]);
}

async function disableMfa(userId) {
  await withTx(async (c) => {
    await c.query(
      `UPDATE users SET mfa_enabled = FALSE, mfa_secret_enc = NULL, mfa_enrolled_at = NULL, mfa_last_step = NULL,
              mfa_failed_count = 0, mfa_locked_until = NULL WHERE user_id = $1`, [userId]);
    await c.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
  });
}

async function unusedRecoveryHashes(userId) {
  return (await pool.query('SELECT code_id, code_hash FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL ORDER BY code_id', [userId])).rows;
}
async function consumeRecoveryCode(codeId, userId) {
  const r = await pool.query('UPDATE mfa_recovery_codes SET used_at = now() WHERE code_id = $1 AND user_id = $2 AND used_at IS NULL RETURNING code_id', [codeId, userId]);
  return r.rowCount === 1;
}
async function countUnusedRecoveryCodes(userId) {
  return (await pool.query('SELECT COUNT(*)::int AS n FROM mfa_recovery_codes WHERE user_id = $1 AND used_at IS NULL', [userId])).rows[0].n;
}
async function replaceRecoveryCodes(userId, codeHashes) {
  await withTx(async (c) => {
    await c.query('DELETE FROM mfa_recovery_codes WHERE user_id = $1', [userId]);
    await c.query('INSERT INTO mfa_recovery_codes (user_id, code_hash) SELECT $1::bigint, unnest($2::text[])', [userId, codeHashes]);
  });
}

module.exports = { getUser, recordMfaFailure, acceptStep, resetMfaFailures, enableMfa, replaceSecret, disableMfa,
                   unusedRecoveryHashes, consumeRecoveryCode, countUnusedRecoveryCodes, replaceRecoveryCodes };
