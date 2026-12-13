// HTTPS settings check (backend/config/https.js) and one real HTTPS round trip. Uses throwaway certificates; no server, no password.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { execFileSync } = require('child_process');
const { loadHttps } = require('../backend/config/https');

const GIT_OPENSSL = 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe';
const openssl = process.env.OPENSSL || (fs.existsSync(GIT_OPENSSL) ? GIT_OPENSSL : 'openssl');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'haven-unit-https-'));
const make = (name) => execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=localhost',
  '-addext', 'subjectAltName=DNS:localhost', '-keyout', path.join(root, name + '-key.pem'), '-out', path.join(root, name + '.pem')],
  { stdio: ['ignore', 'ignore', 'pipe'] });

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + ' -> ' + e.message); }
}
const refused = (r, text) => { assert.strictEqual(r.ok, false, 'expected a refusal'); assert.ok(r.errors.some((e) => e.includes(text)), JSON.stringify(r.errors)); };
const load = (env, instance = 'test', now) => loadHttps(env, { root, instance, now });
const A = { HTTPS_CERT: './a.pem', HTTPS_KEY: './a-key.pem' };

(async () => {
  try { make('a'); make('b'); }
  catch (e) { console.log('Could not make test certificates (is openssl installed?): ' + (e.stderr || e.message)); console.log('\n0 passed, 1 failed'); process.exit(1); }
  fs.writeFileSync(path.join(root, 'junk.pem'), 'not a certificate');
  const validTo = Date.parse(new (require('crypto').X509Certificate)(fs.readFileSync(path.join(root, 'a.pem'))).validTo);

  console.log('HTTPS settings');
  await test('test instance without HTTPS settings runs on HTTP', () => { const r = load({}); assert.strictEqual(r.ok, true); assert.strictEqual(r.enabled, false); });
  await test('main instance without HTTPS settings is refused', () => refused(load({}, 'main'), 'must use HTTPS'));
  await test('main instance in production (reverse proxy) may skip HTTPS', () => assert.strictEqual(load({ NODE_ENV: 'production' }, 'main').ok, true));
  await test('only one of the two settings is refused', () => refused(load({ HTTPS_CERT: './a.pem' }), 'both'));
  await test('a missing file is refused', () => refused(load({ ...A, HTTPS_KEY: './none.pem' }), 'not found'));
  await test('a key that does not match the certificate is refused', () => refused(load({ ...A, HTTPS_KEY: './b-key.pem' }), 'not the key'));
  await test('an unreadable certificate is refused', () => refused(load({ ...A, HTTPS_CERT: './junk.pem' }), 'could not be read'));
  await test('an expired certificate is refused', () => refused(load(A, 'main', validTo + 1000), 'expired'));
  await test('a certificate close to expiry gives a warning', () => { const r = load(A, 'main', validTo - 5 * 86400000); assert.strictEqual(r.ok, true); assert.ok(r.warnings.length === 1); });
  await test('a valid certificate and key are accepted on main', () => { const r = load(A, 'main'); assert.strictEqual(r.ok, true); assert.strictEqual(r.enabled, true); assert.ok(r.options.cert && r.options.key); });

  console.log('HTTPS round trip');
  await test('an HTTPS server with the loaded files answers a client that trusts the certificate', async () => {
    const r = load(A, 'main');
    const server = https.createServer(r.options, (req, res) => res.end('ok'));
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const body = await new Promise((ok, bad) => https.get({ host: '127.0.0.1', servername: 'localhost', port: server.address().port, path: '/',
        ca: fs.readFileSync(path.join(root, 'a.pem')), checkServerIdentity: () => undefined }, (res) => {
        let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => ok(d));
      }).on('error', bad));
      assert.strictEqual(body, 'ok');
    } finally { server.close(); }
  });
  await test('a client that does not trust the certificate is refused', async () => {
    const r = load(A, 'main');
    const server = https.createServer(r.options, (req, res) => res.end('ok'));
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    try {
      const err = await new Promise((ok) => https.get({ host: '127.0.0.1', servername: 'localhost', port: server.address().port, path: '/' },
        () => ok(null)).on('error', ok));
      assert.ok(err, 'expected a certificate error');
    } finally { server.close(); }
  });

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
