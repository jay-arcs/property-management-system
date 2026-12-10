let csrf = null;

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

// Loads EVERY row of a paged list (for picklists in dialogs). The server sends at most 50 rows per page,
// so this asks for page 1, 2, 3 ... until it has the full total the server reported.
// It never returns a partial list without saying so: if the list is too long, or changes while loading
// (twice in a row), it throws an error with a clear message instead.
const ALL_PAGE_SIZE = 50;
const ALL_MAX_ITEMS = 1000;
export async function getAll(path) {
  const url = new URL(path, location.origin);
  url.searchParams.set('limit', String(ALL_PAGE_SIZE));
  const pageUrl = (n) => { url.searchParams.set('page', String(n)); return url.pathname + url.search; };
  for (let attempt = 1; attempt <= 2; attempt++) {
    const first = await get(pageUrl(1));
    if (!first || typeof first.total !== 'number') return first;          // not a paged list: already complete
    const total = first.total;
    if (total > ALL_MAX_ITEMS) throw new ApiError(0, `This list has ${total} entries, more than can be shown here (${ALL_MAX_ITEMS}). Please contact the administrator.`);
    const data = [...first.data];
    let changed = false;
    for (let n = 2; data.length < total; n++) {
      const r = await get(pageUrl(n));
      if (r.total !== total || !r.data.length) { changed = true; break; }   // rows were added or removed meanwhile
      data.push(...r.data);
    }
    if (!changed && data.length === total) return { ...first, data, page: 1, limit: total };
  }
  throw new ApiError(0, 'The list changed while it was loading. Please try again.');
}

// Builds "?a=1&b=2" skipping empty values
export function qs(obj) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) if (v !== '' && v != null && v !== false) u.set(k, v);
  const s = u.toString();
  return s ? '?' + s : '';
}
