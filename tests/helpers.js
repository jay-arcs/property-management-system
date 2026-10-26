const BASE = process.env.BASE || 'http://localhost:3000';
const PASSWORD = process.argv[2];
if (!PASSWORD) { console.error('Pass the demo password as the first argument.'); process.exit(1); }

function client() {
  let cookie = '', csrf = '';
  const remember = (res) => {
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  };
  async function call(method, path, body, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (csrf && !opts.noCsrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    remember(res);
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  }
  async function raw(method, path) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(BASE + path, { method, headers });
    remember(res);
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
  }
  async function upload(path, fields, file) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields || {})) fd.append(k, v);
    if (file) fd.append('file', new Blob([file.data], { type: file.type }), file.name);
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(BASE + path, { method: 'POST', headers, body: fd });
    remember(res);
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  }
  async function attempt(email, pw) {
    csrf = (await call('GET', '/api/auth/csrf')).data.csrfToken;
    const r = await call('POST', '/api/auth/login', { email, password: pw });
    if (r.status === 200) csrf = r.data.csrfToken;
    return r;
  }
  async function login(email, pw = PASSWORD) {
    const r = await attempt(email, pw);
    if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  return { call, raw, upload, attempt, login };
}

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  PASS ', name); } else { fail++; console.log('  FAIL ', name, extra); }
}
function summary() { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }
const iso = (offsetDays) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays); return d.toISOString().slice(0, 10); };
const has = (list, key, id) => Array.isArray(list) && list.some((x) => Number(x[key]) === Number(id));

module.exports = { client, check, summary, iso, has };
