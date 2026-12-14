const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { requireAuth, issueCsrfToken } = require('../middleware/auth');
const { checkPassword, PASSWORD_HISTORY } = require('../validators/password');
const { usedRecently, rememberCurrent } = require('../services/passwordHistory');
const mfa = require('../services/mfa');

const router = express.Router();
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: Number(process.env.LOGIN_RATE_MAX || 20), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' },
});

router.get('/csrf', (req, res) => res.json({ csrfToken: issueCsrfToken(req) }));

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) return res.status(400).json({ error: 'Email and password are required.' });

    const { rows } = await pool.query(
      `SELECT u.user_id, u.email, u.full_name, u.password_hash, u.is_active, u.failed_login_count,
              u.locked_until, u.must_change_password, u.mfa_enabled, r.name AS role
       FROM users u JOIN roles r ON r.role_id = u.role_id WHERE lower(u.email) = $1`, [email]);
    const user = rows[0];
    const generic = { error: 'Invalid email or password.' };

    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      await audit({ action: 'LOGIN_FAILED', outcome: 'FAILURE', ip: req.ip, details: { reason: 'unknown_email' } });
      return res.status(401).json(generic);
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      await audit({ actorId: user.user_id, action: 'LOGIN_BLOCKED_LOCKED', outcome: 'DENIED', ip: req.ip });
      return res.status(423).json({ error: 'Account temporarily locked. Try again later.' });
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok || !user.is_active) {
      if (!ok) {
        const fails = user.failed_login_count + 1;
        const lock = fails >= MAX_FAILS ? `now() + interval '${LOCK_MINUTES} minutes'` : 'NULL';
        await pool.query(
          `UPDATE users SET failed_login_count = $1, locked_until = ${lock} WHERE user_id = $2`,
          [fails >= MAX_FAILS ? 0 : fails, user.user_id]);
      }
      await audit({ actorId: user.user_id, action: 'LOGIN_FAILED', outcome: 'FAILURE', ip: req.ip,
                    details: { reason: !user.is_active ? 'inactive' : 'bad_password' } });
      return res.status(401).json(generic);
    }

    await pool.query('UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE user_id = $1', [user.user_id]);

    const stage = user.mfa_enabled ? 'verify' : (mfa.required ? 'enroll' : null);

    req.session.regenerate(async (err) => {
      if (err) return next(err);
      if (stage) {
        mfa.begin(req.session, user.user_id, stage);
        const csrfToken = issueCsrfToken(req);
        return req.session.save(async (err2) => {
          if (err2) return next(err2);
          await audit({ actorId: user.user_id, action: 'LOGIN_PASSWORD_VERIFIED', ip: req.ip, details: { next: 'mfa_' + stage } });
          res.json({ mfaRequired: true, stage, csrfToken });
        });
      }
      req.session.user = { id: user.user_id, email: user.email, name: user.full_name, role: user.role };
      req.session.mustChange = !!user.must_change_password;
      const csrfToken = issueCsrfToken(req);
      req.session.save(async (err2) => {
        if (err2) return next(err2);
        await audit({ actorId: user.user_id, action: 'LOGIN', ip: req.ip, details: { method: 'password_only' } });
        res.json({ user: req.session.user, mustChangePassword: user.must_change_password, csrfToken });
      });
    });
  } catch (e) { next(e); }
});

router.post('/logout', (req, res, next) => {
  const uid = req.session && req.session.user && req.session.user.id;
  req.session.destroy(async (err) => {
    if (err) return next(err);
    // The session cookie's real name (haven.sid or pms_test.sid; the start-up guard checks SESSION_COOKIE),
    // with the same path and flags it was set with, so the browser really removes it.
    res.clearCookie(process.env.SESSION_COOKIE, { path: '/', httpOnly: true, sameSite: 'lax', secure: req.secure });
    if (uid) await audit({ actorId: uid, action: 'LOGOUT', ip: req.ip });
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.session.user, mustChangePassword: !!req.session.mustChange }));

router.post('/change-password', requireAuth, async (req, res, next) => {
  const c = await pool.connect();
  try {
    const { currentPassword, newPassword } = req.body;
    const problems = checkPassword(newPassword);
    if (problems.length) return res.status(400).json({ error: 'Password needs: ' + problems.join(', ') + '.' });
    if (newPassword === currentPassword) return res.status(400).json({ error: 'New password must be different.' });
    const userId = req.session.user.id;

    await c.query('BEGIN');   // row locked: two changes at once cannot both pass the history check
    const { rows } = await c.query('SELECT password_hash FROM users WHERE user_id = $1 FOR UPDATE', [userId]);
    if (!rows[0] || !(await bcrypt.compare(String(currentPassword || ''), rows[0].password_hash))) {
      await c.query('ROLLBACK');
      await audit({ actorId: userId, action: 'PASSWORD_CHANGE_FAILED', outcome: 'FAILURE', ip: req.ip });
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    if (await usedRecently(c, userId, rows[0].password_hash, newPassword)) {
      await c.query('ROLLBACK');
      await audit({ actorId: userId, action: 'PASSWORD_REUSE_REFUSED', outcome: 'FAILURE', entityType: 'user', entityId: userId, ip: req.ip });
      return res.status(400).json({ error: `You have used this password recently. Choose one that is not one of your last ${PASSWORD_HISTORY} passwords.` });
    }
    const hash = await bcrypt.hash(newPassword, 12);
    await rememberCurrent(c, userId);
    await c.query(
      `UPDATE users SET password_hash=$1, must_change_password=FALSE, password_changed_at=now(), updated_at=now()
       WHERE user_id=$2`, [hash, userId]);
    await c.query('COMMIT');
    await audit({ actorId: userId, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: userId, ip: req.ip });
    req.session.mustChange = false;
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); next(e); }
  finally { c.release(); }
});

module.exports = router;
