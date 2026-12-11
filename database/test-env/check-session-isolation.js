// Phase 5, D1 (V9): proves that no old sign-in carries over and that the test and demo sessions are independent.
// Run by the owner with the TEST server running (npm start), and the demo server too if it is already set up:
//   node database/test-env/check-session-isolation.js $pw
// It builds session cookies the way the server does (cookie-signature: HMAC-SHA256) and sends them to /api/auth/me:
//   1. control: signs in to the TEST instance as owner@demo.test, checks the cookie is pms_test.sid and that this
//      script's signing gives exactly the server's cookie (so the refusals below are meaningful), then /me = 200;
//   2. that LIVE test session presented with the OLD secret, with the demo secret, or under the old name pms.sid = 401;
//   3. session ids taken read-only from the original property_mgmt, signed with the OLD secret (.env.original),
//      sent as pms.sid and pms_test.sid to the test server = 401;
//   4. if the demo server answers on 3100: the same old cookies, and the live test session as pms_demo.sid = 401.
// Writes only to the test database (one sign-in and sign-out, audited as usual). Prints no secret, session id or cookie.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { client, check, summary } = require('../../tests/helpers');     // the test guard: talks only to the test instance
const { readOnly, ROOT, ORIGINAL } = require('../tools/db');
const dotenv = require(path.join(ROOT, 'node_modules', 'dotenv'));

const DEMO_BASE = 'http://localhost:3100';
const read = (f) => { try { return dotenv.parse(fs.readFileSync(path.join(ROOT, f))); } catch { return null; } };
const sign = (sid, secret) => 's:' + sid + '.' + crypto.createHmac('sha256', secret).update(sid).digest('base64').replace(/=+$/, '');
const cookie = (name, sid, secret) => `${name}=${encodeURIComponent(sign(sid, secret))}`;

(async () => {
  const old = read('.env.original'), test = read('.env'), demo = read('.env.demo');
  if (!old || !old.SESSION_SECRET) { console.error('STOPPED: .env.original (the settings before D1) is needed for the old secret.'); process.exit(1); }
  if (!test || test.PMS_INSTANCE !== 'test') { console.error('STOPPED: .env must be the test settings (PMS_INSTANCE=test).'); process.exit(1); }

  // Old session ids: read-only from the original database (they are never printed).
  let oldSids = await readOnly(ORIGINAL, async (q) => (await q(`SELECT sid FROM session ORDER BY expire DESC LIMIT 20`)).map((r) => r.sid));
  if (!oldSids.length) oldSids = Array.from({ length: 5 }, () => crypto.randomBytes(24).toString('base64url'));
  console.log(`Using ${oldSids.length} session id(s) from the original database, signed with the old secret.`);

  console.log('\n1. Control: a real sign-in to the test instance');
  const ctl = client();
  await ctl.login('owner@demo.test');
  const [cName, cValue] = ctl.getCookie().split('=');
  check('test instance uses the cookie name pms_test.sid', cName === 'pms_test.sid', cName);
  const raw = decodeURIComponent(cValue || '');
  const sid = raw.startsWith('s:') ? raw.slice(2, raw.lastIndexOf('.')) : '';
  check("this script's signing matches the server's cookie exactly (so the refusals below are meaningful)", !!sid && sign(sid, test.SESSION_SECRET) === raw);
  check('the live test session works (/api/auth/me 200)', (await ctl.call('GET', '/api/auth/me')).status === 200);

  const me = async (c) => { const x = client(); x.setCookie(c); return (await x.call('GET', '/api/auth/me')).status; };
  console.log('\n2. The same live test session with the wrong secret or name');
  check('live test session signed with the OLD secret is refused (401)', (await me(cookie('pms_test.sid', sid, old.SESSION_SECRET))) === 401);
  if (demo && demo.SESSION_SECRET) check('live test session signed with the DEMO secret is refused (401)', (await me(cookie('pms_test.sid', sid, demo.SESSION_SECRET))) === 401);
  check('live test session under the old cookie name pms.sid is refused (401)', (await me(cookie('pms.sid', sid, test.SESSION_SECRET))) === 401);

  console.log('\n3. Old cookies from the original database, sent to the test instance');
  let refused = 0;
  for (const s of oldSids) for (const n of ['pms.sid', 'pms_test.sid']) if ((await me(cookie(n, s, old.SESSION_SECRET))) === 401) refused++;
  check(`every old cookie is refused (${refused} of ${oldSids.length * 2})`, refused === oldSids.length * 2);

  console.log('\n4. Demo instance');
  let demoUp = false;
  try { demoUp = (await (await fetch(DEMO_BASE + '/api/health')).json()).instance === 'demo'; } catch {}
  if (!demoUp) console.log('  (skipped: no demo server on port 3100; run this again once the demo server is running)');
  else {
    const status = async (c) => (await fetch(DEMO_BASE + '/api/auth/me', { headers: { Cookie: c } })).status;   // GET only: changes nothing
    let r = 0;
    for (const s of oldSids) for (const n of ['pms.sid', 'pms_demo.sid']) if ((await status(cookie(n, s, old.SESSION_SECRET))) === 401) r++;
    check(`every old cookie is refused by the demo instance (${r} of ${oldSids.length * 2})`, r === oldSids.length * 2);
    check('the live TEST session is refused by the demo instance as pms_test.sid (401)', (await status(ctl.getCookie())) === 401);
    check('the live TEST session is refused by the demo instance as pms_demo.sid, even signed with the test secret (401)',
      (await status(cookie('pms_demo.sid', sid, test.SESSION_SECRET))) === 401);
  }

  await ctl.call('POST', '/api/auth/logout');
  check('control session signed out (/api/auth/me 401 afterwards)', (await ctl.call('GET', '/api/auth/me')).status === 401);
  summary();
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
