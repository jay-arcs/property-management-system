const fs = require('fs');
const path = require('path');
const totp = require('../backend/services/totp');

const BASE = process.env.BASE || 'http://localhost:3100';
const PASSWORD = process.argv[2];
if (!PASSWORD) { console.error('Pass the demo password as the first argument.'); process.exit(1); }


const CACHE = path.join(__dirname, '.mfa-secrets.json');
const readCache = () => { try { return JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch { return {}; } };
const writeCache = (o) => fs.writeFileSync(CACHE, JSON.stringify(o, null, 2), { mode: 0o600 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rememberStep = (email, step, extra = {}) => { const c = readCache(); c[email] = { ...(c[email] || {}), lastStep: step, ...extra }; writeCache(c); };

async function nextCodeFor(email, secret) {
  const last = (readCache()[email] || {}).lastStep || 0;
  const cur = totp.stepFor();
  const step = Math.max(cur, last + 1);
  if (step > cur + 1) await sleep((step - 1) * 30000 - Date.now() + 500);        
  return { code: totp.codeAt(secret, step * 30000), step };
}

let instanceCheck = null;
function ensureTestInstance() {
  instanceCheck ||= (async () => {
    let d = null;
    try { d = await (await fetch(BASE + '/api/health')).json(); } catch {}
    if (!d || d.instance !== 'test') {
      console.error(`STOPPED: ${BASE} is not the test instance (it reports ${d && d.instance ? `instance "${d.instance}"` : 'no instance'}). Tests run only against the test server (npm run start:test, port 3100).`);
      process.exit(2);
    }
  })();
  return instanceCheck;
}

const allLogs = [];                                

function client() {
  let cookie = '', csrf = '';
  const log = [];
  const remember = (res) => {
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  };
  async function call(method, p, body, opts = {}) {
    await ensureTestInstance();
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (csrf && !opts.noCsrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    remember(res);
    let data = null; try { data = await res.json(); } catch {}
    const entry = { method, path: p, status: res.status, text: JSON.stringify(data) };
    log.push(entry); allLogs.push(entry);
    return { status: res.status, data };
  }
  async function raw(method, p) {
    await ensureTestInstance();
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(BASE + p, { method, headers });
    remember(res);
    return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
  }
  async function upload(p, fields, file) {
    await ensureTestInstance();
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields || {})) fd.append(k, v);
    if (file) fd.append('file', new Blob([file.data], { type: file.type }), file.name);
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (csrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(BASE + p, { method: 'POST', headers, body: fd });
    remember(res);
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data };
  }
  async function initCsrf() { csrf = (await call('GET', '/api/auth/csrf')).data.csrfToken; }
  // Step 1 only: email + password. With MFA the result says { mfaRequired: true, stage } and the client is NOT logged in yet.
  async function attempt(email, pw) {
    await initCsrf();
    const r = await call('POST', '/api/auth/login', { email, password: pw });
    if (r.status === 200) csrf = r.data.csrfToken;
    return r;
  }
  // Step 2 done automatically: enroll a new account, or sign in with a computed code.
  async function finishMfa(email, first) {
    csrf = first.csrfToken;
    if (first.stage === 'enroll') {
      const s = await call('GET', '/api/auth/mfa/setup');
      if (s.status !== 200) throw new Error(`MFA setup failed for ${email}: ${s.status} ${s.data && s.data.error}`);
      const secret = s.data.secret.replace(/\s/g, ''), step = totp.stepFor();
      const r = await call('POST', '/api/auth/mfa/enroll', { code: totp.codeAt(secret, step * 30000) });
      if (r.status !== 200) throw new Error(`MFA enrollment failed for ${email}: ${r.status} ${r.data && r.data.error}`);
      csrf = r.data.csrfToken;
      rememberStep(email, step, { secret, recoveryCodes: r.data.recoveryCodes });
      return r.data;
    }
    const entry = readCache()[email];
    if (!entry || !entry.secret) throw new Error(`${email} is enrolled in MFA, but these tests have no saved secret for it. Use an account the tests enrolled, or reset its MFA (see the instructions).`);
    const { code, step } = await nextCodeFor(email, entry.secret);
    const r = await call('POST', '/api/auth/mfa/verify', { code });
    if (r.status !== 200) throw new Error(`MFA verification failed for ${email}: ${r.status} ${r.data && r.data.error}`);
    csrf = r.data.csrfToken;
    rememberStep(email, step);
    return r.data;
  }
  async function login(email, pw = PASSWORD) {
    const r = await attempt(email, pw);
    if (r.status !== 200) throw new Error(`Login failed for ${email}: ${r.status} ${JSON.stringify(r.data)}`);
    if (r.data.mfaRequired) return finishMfa(email, r.data);
    return r.data;
  }
  return { call, raw, upload, attempt, login, finishMfa, initCsrf, log,
           getCookie: () => cookie, setCookie: (c) => { cookie = c; }, setCsrf: (t) => { csrf = t; } };
}

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  PASS ', name); } else { fail++; console.log('  FAIL ', name, extra); }
}
function summary() { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }
const iso = (offsetDays) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offsetDays); return d.toISOString().slice(0, 10); };
const has = (list, key, id) => Array.isArray(list) && list.some((x) => Number(x[key]) === Number(id));
async function readAll(c, path) {
  const rows = [];
  for (let page = 1; page < 200; page++) {
    const r = await c.call('GET', `${path}${path.includes('?') ? '&' : '?'}limit=50&page=${page}`);
    if (r.status !== 200) return { status: r.status, data: r.data };
    rows.push(...r.data.data);
    if (rows.length >= r.data.total || !r.data.data.length) break;
  }
  return { status: 200, data: { data: rows, total: rows.length } };
}

// Test instance only (EMAIL_MODE=outbox): the newest email to this address; the file is deleted after reading.
const OUTBOX = path.join(__dirname, '..', 'mail-outbox-test');
function takeTempPassword(email) {
  let files = [];
  try { files = fs.readdirSync(OUTBOX).filter((f) => f.endsWith('.json')).sort().reverse(); } catch {}
  for (const f of files) {
    const file = path.join(OUTBOX, f);
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (m.to !== String(email).toLowerCase()) continue;
    fs.unlinkSync(file);
    const x = /Temporary password: (\S+)/.exec(m.text);
    return x ? x[1] : null;
  }
  return null;
}

module.exports = { client, check, summary, iso, has, readAll, PASSWORD, nextCodeFor, rememberStep, readCache, sleep, allLogs, totp, takeTempPassword };
