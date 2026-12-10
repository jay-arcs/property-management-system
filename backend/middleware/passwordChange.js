const ALLOWED = ['/auth/me', '/auth/logout', '/auth/change-password', '/auth/csrf', '/health'];

module.exports = function enforcePasswordChange(req, res, next) {
  // On unless explicitly turned off (Phase 5, M-2): a missing value means enforcement, like MFA_REQUIRED.
  if (process.env.ENFORCE_PASSWORD_CHANGE === 'false') return next();
  if (!req.session || !req.session.user || !req.session.mustChange) return next();
  if (ALLOWED.includes(req.path)) return next();
  return res.status(403).json({ error: 'You must change your temporary password before continuing.', code: 'PASSWORD_CHANGE_REQUIRED' });
};
