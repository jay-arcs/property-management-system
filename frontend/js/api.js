let csrf = null;

// A 401 that carries one of these codes means "that password or code was wrong".
// It does NOT mean the session ended, so we must not sign the user out.
// (MFA_LOCKED is not listed: the server sends it with status 423, and only 401 triggers the logout.)
const KEEP_SIGNED_IN_CODES = ['MFA_INVALID', 'REAUTH_FAILED', 'MFA_SESSION_EXPIRED', 'MFA_NOT_PENDING'];

export class ApiError extends Error {
  constructor(status, message, details, code) {
    super(message);
    this.status = status;
    this.details = details || null;
    this.code = code || null;
  }
}
export const setCsrf = (t) => { csrf = t; };

async function ensureCsrf() {
  if (!csrf) {
    const r = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
    csrf = (await r.json()).csrfToken;
  }
  return csrf;
}

export async function api(method, path, body, retried = false) {
  const headers = { Accept: 'application/json' };
  const opts = { method, credentials: 'same-origin', headers };
  if (method !== 'GET') headers['x-csrf-token'] = await ensureCsrf();
  if (body !== undefined) {
    if (body instanceof FormData) opts.body = body;
    else { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  let res;
  try { res = await fetch(path, opts); }
  catch { throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.'); }
  let data = null;
  if ((res.headers.get('content-type') || '').includes('json')) data = await res.json().catch(() => null);

  if (res.status === 403 && !retried && data && /CSRF/i.test(data.error || '')) { csrf = null; return api(method, path, body, true); }
  const keepSignedIn = !!(data && KEEP_SIGNED_IN_CODES.includes(data.code));
  if (res.status === 401 && !keepSignedIn && !['/api/auth/login', '/api/auth/change-password'].includes(path)) window.dispatchEvent(new CustomEvent('session-expired'));
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || 'Something went wrong.', data && data.details, data && data.code);
  return data;
}
export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b === undefined ? {} : b);
export const put = (p, b) => api('PUT', p, b);
export const del = (p, b) => api('DELETE', p, b);

// Builds "?a=1&b=2" skipping empty values
export function qs(obj) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) if (v !== '' && v != null && v !== false) u.set(k, v);
  const s = u.toString();
  return s ? '?' + s : '';
}
