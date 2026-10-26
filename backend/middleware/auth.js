const crypto = require('crypto');

// 401 if not logged in
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Not authenticated. Please log in.' });
  }
  next();
}

// 403 if logged in but role not allowed. Usage: requireRole('Accountant','Administrator')
function requireRole(...allowed) {
  return (req, res, next) => {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ error: 'Not authenticated. Please log in.' });
    }
    if (!allowed.includes(req.session.user.role)) {
      require('../services/audit').audit({
        actorId: req.session.user.id, action: 'ACCESS_DENIED', outcome: 'DENIED',
        ip: req.ip, details: { path: req.originalUrl, method: req.method },
      });
      return res.status(403).json({ error: 'You do not have permission to do that.' });
    }
    next();
  };
}

// CSRF: synchronizer token stored in the session; must be echoed in the x-csrf-token header
function issueCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

function csrfProtect(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = req.get('x-csrf-token');
  const real = req.session && req.session.csrfToken;
  if (!sent || !real || sent.length !== real.length ||
      !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(real))) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token. Refresh the page and try again.' });
  }
  next();
}

module.exports = { requireAuth, requireRole, issueCsrfToken, csrfProtect };
