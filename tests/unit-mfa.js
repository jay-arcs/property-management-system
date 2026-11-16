// Unit tests for the MFA building blocks. No database or server needed:  node tests/unit-mfa.js
const assert = require('assert');
const crypto = require('crypto');
process.env.MFA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');   // throwaway key for this test only
const totp = require('../backend/services/totp');
const mfaCrypto = require('../backend/services/mfaCrypto');
const rc = require('../backend/services/recoveryCodes');

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS ', name); } catch (e) { fail++; console.log('  FAIL ', name, '-', e.message); }
}

(async () => {
  console.log('TOTP (RFC 6238 test vectors, SHA-1, secret "12345678901234567890")');
  const rfcSecret = totp.base32Encode(Buffer.from('12345678901234567890'));
  await test('base32 of the RFC secret is correct', () => assert.strictEqual(rfcSecret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'));
  await test('base32 round trip', () => assert.strictEqual(totp.base32Decode(rfcSecret).toString(), '12345678901234567890'));
  // RFC values are 8 digits; the 6-digit code is their last six digits
  for (const [t, eight] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']]) {
    await test(`code at t=${t} is ${eight.slice(2)}`, () => assert.strictEqual(totp.codeAt(rfcSecret, t * 1000), eight.slice(2)));
  }

  console.log('TOTP verification rules');
  const secret = totp.generateSecret(), now = 1_700_000_000_000;
  await test('generated secret is 32 base32 characters (160 bits)', () => assert.ok(/^[A-Z2-7]{32}$/.test(secret)));
  await test('two secrets are never the same', () => assert.notStrictEqual(secret, totp.generateSecret()));
  await test('current code is accepted', () => assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now), { nowMs: now }), totp.stepFor(now)));
  await test('code from the previous step is accepted (clock drift)', () => assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now - 30000), { nowMs: now }), totp.stepFor(now) - 1));
  await test('code from the next step is accepted (clock drift)', () => assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now + 30000), { nowMs: now }), totp.stepFor(now) + 1));
  await test('code from two steps ago is rejected', () => assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now - 60000), { nowMs: now }), null));
  await test('wrong code is rejected', () => { const good = totp.codeAt(secret, now); const bad = String((Number(good) + 1) % 1000000).padStart(6, '0'); assert.strictEqual(totp.verify(secret, bad, { nowMs: now }), null); });
  await test('non-numeric, short and long input is rejected', () => { for (const x of ['', 'abcdef', '12345', '1234567', null, undefined, '12 345x']) assert.strictEqual(totp.verify(secret, x, { nowMs: now }), null); });
  await test('spaces inside the code are tolerated ("123 456")', () => { const c = totp.codeAt(secret, now); assert.strictEqual(totp.verify(secret, `${c.slice(0, 3)} ${c.slice(3)}`, { nowMs: now }), totp.stepFor(now)); });
  await test('replay: an already-accepted step is rejected', () => { const step = totp.stepFor(now); assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now), { nowMs: now, lastStep: step }), null); });
  await test('replay: an older step is rejected, a newer one accepted', () => {
    const step = totp.stepFor(now);
    assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now - 30000), { nowMs: now, lastStep: step }), null);
    assert.strictEqual(totp.verify(secret, totp.codeAt(secret, now + 30000), { nowMs: now, lastStep: step }), step + 1);
  });
  await test('a code for one secret fails against another secret', () => assert.strictEqual(totp.verify(totp.generateSecret(), totp.codeAt(secret, now), { nowMs: now }), null));
  await test('otpauth link has the fields authenticator apps need', () => {
    const u = totp.otpauthUrl({ secret, account: 'manager@demo.test', issuer: 'Haven' });
    assert.ok(u.startsWith('otpauth://totp/Haven%3Amanager%40demo.test?'));
    for (const part of [`secret=${secret}`, 'issuer=Haven', 'algorithm=SHA1', 'digits=6', 'period=30']) assert.ok(u.includes(part), part);
  });
  await test('manual-entry format groups the secret in fours', () => assert.strictEqual(totp.formatSecret('ABCDEFGHIJKLMNOP'), 'ABCD EFGH IJKL MNOP'));

  console.log('Secret encryption (AES-256-GCM)');
  await test('encrypt then decrypt returns the secret', () => assert.strictEqual(mfaCrypto.decrypt(mfaCrypto.encrypt(secret, 'user:5'), 'user:5'), secret));
  await test('ciphertext does not contain the secret and is different every time', () => {
    const a = mfaCrypto.encrypt(secret, 'user:5'), b = mfaCrypto.encrypt(secret, 'user:5');
    assert.ok(!a.includes(secret)); assert.notStrictEqual(a, b);
  });
  await test('ciphertext moved to another account does not decrypt', () => assert.throws(() => mfaCrypto.decrypt(mfaCrypto.encrypt(secret, 'user:5'), 'user:6')));
  await test('tampered ciphertext is detected', () => {
    const parts = mfaCrypto.encrypt(secret, 'user:5').split(':'); const ct = Buffer.from(parts[3], 'base64'); ct[0] ^= 1; parts[3] = ct.toString('base64');
    assert.throws(() => mfaCrypto.decrypt(parts.join(':'), 'user:5'));
  });
  await test('the wrong key cannot decrypt', () => {
    const token = mfaCrypto.encrypt(secret, 'user:5'); const original = process.env.MFA_ENCRYPTION_KEY;
    process.env.MFA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    try { assert.throws(() => mfaCrypto.decrypt(token, 'user:5')); } finally { process.env.MFA_ENCRYPTION_KEY = original; }
  });
  await test('a missing or short key is refused at startup', () => {
    const original = process.env.MFA_ENCRYPTION_KEY;
    try { process.env.MFA_ENCRYPTION_KEY = ''; assert.throws(() => mfaCrypto.assertConfigured()); process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(16).toString('base64'); assert.throws(() => mfaCrypto.assertConfigured()); }
    finally { process.env.MFA_ENCRYPTION_KEY = original; }
  });

  console.log('Recovery codes');
  const set = rc.generateSet(10);
  await test('ten codes in the XXXXX-XXXXX format', () => { assert.strictEqual(set.length, 10); for (const c of set) assert.ok(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/.test(c), c); });
  await test('codes are unique', () => assert.strictEqual(new Set(set).size, 10));
  const hash = await rc.hashCode(set[0]);
  await test('stored value is a salted hash, not the code', () => { assert.ok(hash.startsWith('s1$')); assert.ok(!hash.includes(set[0].replace('-', ''))); });
  await test('same code hashes differently each time (salt)', async () => assert.notStrictEqual(hash, await rc.hashCode(set[0])));
  await test('correct code verifies', async () => assert.strictEqual(await rc.verifyCode(set[0], hash), true));
  await test('lower case, spaces and a missing dash still verify', async () => assert.strictEqual(await rc.verifyCode(' ' + set[0].toLowerCase().replace('-', ' '), hash), true));
  await test('a different code fails', async () => assert.strictEqual(await rc.verifyCode(set[1], hash), false));
  await test('short, empty and garbage input fails', async () => { for (const x of ['', 'ABC', null, '!!!!!!!!!!']) assert.strictEqual(await rc.verifyCode(x, hash), false); });
  await test('corrupted stored hash fails safely', async () => assert.strictEqual(await rc.verifyCode(set[0], 'not-a-hash'), false));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
