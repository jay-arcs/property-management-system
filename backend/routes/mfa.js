const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const mfa = require('../services/mfa');
const repo = require('../services/mfaRepo');
const { audit } = require('../services/audit');
const { notifySafe } = require('../services/notify');
const { requireAuth, issueCsrfToken } = require('../middleware/auth');

const router = express.Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: Number(process.env.MFA_RATE_MAX || 30), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts. Try again later.' },
});

const regenerate = (req) => new Promise((ok, no) => req.session.regenerate((e) => (e ? no(e) : ok())));
const save = (req) => new Promise((ok, no) => req.session.save((e) => (e ? no(e) : ok())));
const destroy = (req) => new Promise((ok) => req.session.destroy(() => ok()));
const noStore = (res) => res.set('Cache-Control', 'no-store');
const minutesUntil = (iso) => Math.max(1, Math.ceil((new Date(iso).getTime() - Date.now()) / 60000));

async function qrDataUrl(text) {
  let QR;
  try { QR = require('qrcode'); } catch { throw new Error('The "qrcode" package is not installed. Run: npm install qrcode'); }
  return QR.toDataURL(text, { errorCorrectionLevel: 'M', margin: 2, width: 240 });
}

function pendingGuard(stage) {
  return async (req, res, next) => {
    try {
      const r = mfa.pending(req.session, stage);
      if (r.error === 'expired') {
        await audit({ action: 'MFA_SESSION_EXPIRED', outcome: 'FAILURE', ip: req.ip });
        await destroy(req); res.clearCookie('pms.sid');
        return res.status(401).json({ error: 'Your sign-in session expired. Please sign in again.', code: 'MFA_SESSION_EXPIRED' });
      }
      if (r.error) return res.status(401).json({ error: 'Please sign in with your password first.', code: 'MFA_NOT_PENDING' });
      const u = await repo.getUser(r.pending.userId);
      if (!u || !u.is_active) { await destroy(req); res.clearCookie('pms.sid'); return res.status(401).json({ error: 'Please sign in again.', code: 'MFA_NOT_PENDING' }); }
      req.mfaUser = u;
      next();
    } catch (e) { next(e); }
  };
}

async function completeLogin(req, res, u, method, extra = {}) {
  await regenerate(req);
  req.session.user = { id: u.user_id, email: u.email, name: u.full_name, role: u.role };
  req.session.mustChange = !!u.must_change_password;
  const csrfToken = issueCsrfToken(req);
  await save(req);
  await audit({ actorId: u.user_id, action: 'LOGIN', ip: req.ip, details: { method } });
  noStore(res);
  res.json({ user: req.session.user, mustChangePassword: !!u.must_change_password, csrfToken, ...extra });
}

async function codeFailed(req, res, u, r, method) {
  if (r.reason === 'locked') {
    await audit({ actorId: u.user_id, action: 'MFA_LOCKED', outcome: 'DENIED', ip: req.ip, details: { method } });
    const m = r.lockedUntil ? minutesUntil(r.lockedUntil) : 15;
    return res.status(423).json({ error: `Too many incorrect codes. Try again in about ${m} minute${m === 1 ? '' : 's'}.`, code: 'MFA_LOCKED' });
  }
  if (r.reason === 'not_enrolled') return res.status(409).json({ error: 'Two-factor authentication is not set up for this account.', code: 'MFA_NOT_ENROLLED' });
  if (r.reason === 'no_setup') return res.status(400).json({ error: 'Open the setup step first so a secret can be created.', code: 'MFA_NO_SETUP' });
  await audit({ actorId: u.user_id, action: 'MFA_VERIFY_FAILED', outcome: 'FAILURE', ip: req.ip, details: { method } });
  return res.status(401).json({
    error: method === 'recovery' ? 'That recovery code is not valid or was already used.' : 'That code is not correct. Check your authenticator app and try again.',
    code: 'MFA_INVALID',
  });
}

router.get('/setup', pendingGuard('enroll'), async (req, res, next) => {
  try {
    if (req.mfaUser.mfa_enabled) return res.status(409).json({ error: 'Two-factor authentication is already set up.', code: 'MFA_ALREADY_ENROLLED' });
    const info = await mfa.setup(req.session, req.mfaUser);
    noStore(res);
    res.json({ ...info, qrDataUrl: await qrDataUrl(info.otpauthUrl) });       // the only response that carries the secret, shown once to its owner
  } catch (e) { next(e); }
});

router.post('/enroll', limiter, pendingGuard('enroll'), async (req, res, next) => {
  try {
    const u = req.mfaUser;
    if (u.mfa_enabled) return res.status(409).json({ error: 'Two-factor authentication is already set up.', code: 'MFA_ALREADY_ENROLLED' });
    const r = await mfa.enroll(req.session, u, String(req.body.code || ''));
    if (!r.ok) return codeFailed(req, res, u, r, 'enroll');
    await audit({ actorId: u.user_id, action: 'MFA_ENROLLED', entityType: 'user', entityId: u.user_id, ip: req.ip });
    await completeLogin(req, res, u, 'enrollment', { recoveryCodes: r.recoveryCodes });   // codes are shown once and never stored in readable form
  } catch (e) { next(e); }
});

router.post('/verify', limiter, pendingGuard('verify'), async (req, res, next) => {
  try {
    const u = req.mfaUser;
    const r = await mfa.verify(u, String(req.body.code || ''));
    if (!r.ok) return codeFailed(req, res, u, r, 'totp');
    await completeLogin(req, res, u, 'totp');
  } catch (e) { next(e); }
});

router.post('/recovery', limiter, pendingGuard('verify'), async (req, res, next) => {
  try {
    const u = req.mfaUser;
    const r = await mfa.useRecovery(u, String(req.body.code || ''));
    if (!r.ok) return codeFailed(req, res, u, r, 'recovery');
    await audit({ actorId: u.user_id, action: 'MFA_RECOVERY_CODE_USED', entityType: 'user', entityId: u.user_id, ip: req.ip, details: { remaining: r.remaining } });
    await notifySafe({ type: 'General', title: 'A recovery code was used to sign in',
      body: `A recovery code was used to sign in to your account. ${r.remaining} recovery code${r.remaining === 1 ? '' : 's'} left. If this was not you, tell your administrator straight away.`, recipientIds: [u.user_id] });
    await completeLogin(req, res, u, 'recovery_code', { recoveryCodesRemaining: r.remaining });
  } catch (e) { next(e); }
});

router.post('/cancel', async (req, res) => {
  await destroy(req); res.clearCookie('pms.sid'); res.json({ ok: true });
});

router.get('/status', requireAuth, async (req, res, next) => {
  try {
    const u = await repo.getUser(req.session.user.id);
    res.json({ enabled: u.mfa_enabled, required: mfa.required, enrolledAt: u.mfa_enrolled_at, recoveryCodesRemaining: u.mfa_enabled ? await repo.countUnusedRecoveryCodes(u.user_id) : 0 });
  } catch (e) { next(e); }
});

async function requireReauth(req, res) {
  const u = await repo.getUser(req.session.user.id);
  const r = await mfa.reauth(u, req.body.password, String(req.body.code || ''), bcrypt.compare);
  if (r.ok) return u;
  if (r.reason === 'locked') {
    await audit({ actorId: u.user_id, action: 'MFA_LOCKED', outcome: 'DENIED', ip: req.ip, details: { method: 'reauth' } });
    const m = r.lockedUntil ? minutesUntil(r.lockedUntil) : 15;
    res.status(423).json({ error: `Too many incorrect attempts. Try again in about ${m} minute${m === 1 ? '' : 's'}.`, code: 'MFA_LOCKED' });
  } else if (r.reason === 'not_enrolled') {
    res.status(409).json({ error: 'Two-factor authentication is not set up for this account.', code: 'MFA_NOT_ENROLLED' });
  } else {
    await audit({ actorId: u.user_id, action: 'MFA_REAUTH_FAILED', outcome: 'FAILURE', ip: req.ip });
    res.status(401).json({ error: 'Your password or code is not correct.', code: 'REAUTH_FAILED' });
  }
  return null;
}

router.post('/recovery-codes/regenerate', limiter, requireAuth, async (req, res, next) => {
  try {
    const u = await requireReauth(req, res); if (!u) return;
    const codes = await mfa.regenerateCodes(u);                   // the old set stops working at once
    await audit({ actorId: u.user_id, action: 'MFA_RECOVERY_CODES_REGENERATED', entityType: 'user', entityId: u.user_id, ip: req.ip });
    await notifySafe({ type: 'General', title: 'Your recovery codes were replaced', body: 'A new set of recovery codes was created and the old ones no longer work. If this was not you, tell your administrator.', recipientIds: [u.user_id] });
    noStore(res); res.json({ recoveryCodes: codes });
  } catch (e) { next(e); }
});

router.post('/replace/start', limiter, requireAuth, async (req, res, next) => {
  try {
    const u = await requireReauth(req, res); if (!u) return;
    const info = await mfa.beginReplace(req.session, u);
    noStore(res); res.json({ ...info, qrDataUrl: await qrDataUrl(info.otpauthUrl) });
  } catch (e) { next(e); }
});

router.post('/replace/confirm', limiter, requireAuth, async (req, res, next) => {
  try {
    const u = await repo.getUser(req.session.user.id);
    const r = await mfa.confirmReplace(req.session, u, String(req.body.code || ''));
    if (!r.ok) {
      if (r.reason === 'no_replace' || r.reason === 'expired') return res.status(400).json({ error: 'Start the replacement again.', code: 'MFA_REPLACE_EXPIRED' });
      return codeFailed(req, res, u, r, 'replace');
    }
    await audit({ actorId: u.user_id, action: 'MFA_AUTHENTICATOR_REPLACED', entityType: 'user', entityId: u.user_id, ip: req.ip });
    await notifySafe({ type: 'General', title: 'Your authenticator was replaced', body: 'The authenticator app on your account was changed. If this was not you, tell your administrator straight away.', recipientIds: [u.user_id] });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
