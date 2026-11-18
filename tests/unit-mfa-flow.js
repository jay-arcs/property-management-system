const assert = require('assert');
const crypto = require('crypto');
process.env.MFA_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const totp = require('../backend/services/totp');
const mfaCrypto = require('../backend/services/mfaCrypto');
const recovery = require('../backend/services/recoveryCodes');
const { make } = require('../backend/services/mfaFlow');

let clock = 1_700_000_000_000;
const now = () => clock;
const advance = (ms) => { clock += ms; };

function fakeRepo() {
  const users = new Map(), codes = [];
  let nextCodeId = 1;
  const clone = (u) => (u ? { ...u } : null);
  return {
    users, codes,
    addUser(id, email) { users.set(String(id), { user_id: String(id), email, password_hash: 'pw:' + email, is_active: true, mfa_enabled: false, mfa_secret_enc: null, mfa_last_step: null, mfa_failed_count: 0, mfa_locked_until: null }); },
    async getUser(id) { return clone(users.get(String(id))); },
    async recordMfaFailure(id, { maxFails, lockMs }) {
      const u = users.get(String(id)); const hit = u.mfa_failed_count + 1 >= maxFails;
      u.mfa_failed_count = hit ? 0 : u.mfa_failed_count + 1;
      if (hit) u.mfa_locked_until = new Date(now() + lockMs).toISOString();
      return { mfa_failed_count: u.mfa_failed_count, mfa_locked_until: u.mfa_locked_until };
    },
    async acceptStep(id, step) {
      const u = users.get(String(id));
      if (u.mfa_last_step !== null && !(Number(u.mfa_last_step) < step)) return false;
      u.mfa_last_step = step; u.mfa_failed_count = 0; u.mfa_locked_until = null; return true;
    },
    async resetMfaFailures(id) { const u = users.get(String(id)); u.mfa_failed_count = 0; u.mfa_locked_until = null; },
    async enableMfa(id, secretEnc, step, hashes) {
      const u = users.get(String(id)); Object.assign(u, { mfa_enabled: true, mfa_secret_enc: secretEnc, mfa_last_step: step, mfa_failed_count: 0, mfa_locked_until: null });
      for (let i = codes.length - 1; i >= 0; i--) if (codes[i].user_id === String(id)) codes.splice(i, 1);
      hashes.forEach((h) => codes.push({ code_id: nextCodeId++, user_id: String(id), code_hash: h, used_at: null }));
    },
    async replaceSecret(id, secretEnc, step) { const u = users.get(String(id)); u.mfa_secret_enc = secretEnc; u.mfa_last_step = Math.max(Number(u.mfa_last_step || 0), step); },
    async unusedRecoveryHashes(id) { return codes.filter((c) => c.user_id === String(id) && !c.used_at).map((c) => ({ code_id: c.code_id, code_hash: c.code_hash })); },
    async consumeRecoveryCode(codeId, id) { const c = codes.find((x) => x.code_id === codeId && x.user_id === String(id)); if (!c || c.used_at) return false; c.used_at = now(); return true; },
    async countUnusedRecoveryCodes(id) { return codes.filter((c) => c.user_id === String(id) && !c.used_at).length; },
    async replaceRecoveryCodes(id, hashes) {
      for (let i = codes.length - 1; i >= 0; i--) if (codes[i].user_id === String(id)) codes.splice(i, 1);
      hashes.forEach((h) => codes.push({ code_id: nextCodeId++, user_id: String(id), code_hash: h, used_at: null }));
    },
  };
}
const verifyPassword = async (plain, stored) => stored === 'pw:' + plain;     // stand-in for bcrypt

let pass = 0, fail = 0;
async function test(name, fn) { try { await fn(); pass++; console.log('  PASS ', name); } catch (e) { fail++; console.log('  FAIL ', name, '-', e.message); } }

// Builds a fresh world and enrolls user 1 so later tests can sign in
async function world({ enroll = true } = {}) {
  const repo = fakeRepo(); repo.addUser(1, 'a@demo.test'); repo.addUser(2, 'b@demo.test');
  const flow = make({ repo, totp, mfaCrypto, recovery, now, issuer: 'Haven' });
  const w = { repo, flow, session: {}, secret: null, codes: null };
  if (enroll) {
    flow.begin(w.session, 1, 'enroll');
    const info = await flow.setup(w.session, await repo.getUser(1));
    w.secret = info.secret.replace(/\s/g, '');
    const r = await flow.enroll(w.session, await repo.getUser(1), totp.codeAt(w.secret, now()));
    assert.ok(r.ok, 'enrollment should succeed'); w.codes = r.recoveryCodes;
  }
  return w;
}
const code = (secret, offsetSteps = 0) => totp.codeAt(secret, now() + offsetSteps * 30000);
const wrong = (secret) => String((Number(code(secret)) + 1) % 1000000).padStart(6, '0');

(async () => {
  console.log('Pre-authentication state');
  await test('no pending state until password step passes', async () => { const { flow } = await world({ enroll: false }); assert.strictEqual(flow.pending({}, 'verify').error, 'none'); });
  await test('pending state expires after 5 minutes', async () => {
    const { flow } = await world({ enroll: false }); const s = {}; flow.begin(s, 1, 'verify');
    assert.ok(flow.pending(s, 'verify').pending); advance(4 * 60 * 1000 + 59000); assert.ok(flow.pending(s, 'verify').pending);
    advance(2000); assert.strictEqual(flow.pending(s, 'verify').error, 'expired'); assert.strictEqual(s.pending, undefined);
  });
  await test('an enrollment session cannot be used at the verify step (and vice versa)', async () => {
    const { flow } = await world({ enroll: false }); const s = {}; flow.begin(s, 1, 'enroll');
    assert.strictEqual(flow.pending(s, 'verify').error, 'wrong_stage'); assert.ok(flow.pending(s, 'enroll').pending);
  });
  await test('pending state has no "user" entry, so requireAuth would refuse it', async () => { const { flow } = await world({ enroll: false }); const s = {}; flow.begin(s, 1, 'verify'); assert.strictEqual(s.user, undefined); });

  console.log('Enrollment');
  await test('setup stores the secret only in encrypted form and is repeatable', async () => {
    const { flow, repo } = await world({ enroll: false }); const s = {}; flow.begin(s, 1, 'enroll'); const u = await repo.getUser(1);
    const a = await flow.setup(s, u), b = await flow.setup(s, u);
    assert.strictEqual(a.secret, b.secret); const raw = a.secret.replace(/\s/g, '');
    assert.ok(!JSON.stringify(s).includes(raw), 'plain secret must not be in the session'); assert.strictEqual(repo.users.get('1').mfa_secret_enc, null, 'nothing saved to the account yet');
    assert.ok(a.otpauthUrl.includes('secret=' + raw));
  });
  await test('enrollment without opening setup is refused', async () => {
    const { flow, repo } = await world({ enroll: false }); const s = {}; flow.begin(s, 1, 'enroll');
    assert.strictEqual((await flow.enroll(s, await repo.getUser(1), '123456')).reason, 'no_setup');
  });
  await test('a wrong code does not enable MFA', async () => {
    const { flow, repo } = await world({ enroll: false }); const s = {}; flow.begin(s, 1, 'enroll'); const info = await flow.setup(s, await repo.getUser(1)); const secret = info.secret.replace(/\s/g, '');
    const r = await flow.enroll(s, await repo.getUser(1), wrong(secret)); assert.strictEqual(r.ok, false); assert.strictEqual(repo.users.get('1').mfa_enabled, false);
  });
  await test('a correct code enables MFA, encrypts the secret for that user and issues 10 hashed recovery codes', async () => {
    const w = await world(); const u = repo = w.repo.users.get('1');
    assert.strictEqual(u.mfa_enabled, true); assert.ok(!u.mfa_secret_enc.includes(w.secret)); assert.strictEqual(mfaCrypto.decrypt(u.mfa_secret_enc, 'user:1'), w.secret);
    assert.strictEqual(w.codes.length, 10); assert.strictEqual(w.repo.codes.length, 10);
    for (const row of w.repo.codes) for (const c of w.codes) assert.ok(!row.code_hash.includes(c.replace('-', '')));
    assert.strictEqual(w.session.pending.secretEnc, undefined);
  });

  console.log('Sign-in with an authenticator code');
  await test('a valid code is accepted and a wrong code is not', async () => {
    const w = await world(); advance(30000); const u = await w.repo.getUser(1);
    assert.strictEqual((await w.flow.verify(u, wrong(w.secret))).ok, false); assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), code(w.secret))).ok, true);
  });
  await test('replay: the same code cannot be used twice', async () => {
    const w = await world(); advance(30000); const c = code(w.secret);
    assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), c)).ok, true); const again = await w.flow.verify(await w.repo.getUser(1), c);
    assert.strictEqual(again.ok, false); assert.strictEqual(again.reason, 'invalid');
  });
  await test('replay: the code used to enroll cannot be used to sign in straight away', async () => {
    const w = await world(); const r = await w.flow.verify(await w.repo.getUser(1), code(w.secret)); assert.strictEqual(r.ok, false);
  });
  await test('two simultaneous requests with the same code: only one succeeds', async () => {
    const w = await world(); advance(30000); const c = code(w.secret); const stale = await w.repo.getUser(1);
    const [a, b] = await Promise.all([w.flow.verify({ ...stale }, c), w.flow.verify({ ...stale }, c)]);
    assert.strictEqual([a, b].filter((x) => x.ok).length, 1);
  });
  await test('five wrong codes lock MFA, even a correct code is then refused', async () => {
    const w = await world(); advance(30000); let last;
    for (let i = 0; i < 5; i++) last = await w.flow.verify(await w.repo.getUser(1), wrong(w.secret));
    assert.strictEqual(last.reason, 'locked'); const r = await w.flow.verify(await w.repo.getUser(1), code(w.secret)); assert.strictEqual(r.ok, false); assert.strictEqual(r.reason, 'locked');
  });
  await test('the lock ends after 15 minutes and a good code works again', async () => {
    const w = await world(); advance(30000); for (let i = 0; i < 5; i++) await w.flow.verify(await w.repo.getUser(1), wrong(w.secret));
    advance(14 * 60 * 1000); assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), code(w.secret))).reason, 'locked');
    advance(2 * 60 * 1000); assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), code(w.secret))).ok, true);
  });
  await test('a successful sign-in resets the failure counter', async () => {
    const w = await world(); advance(30000); for (let i = 0; i < 4; i++) await w.flow.verify(await w.repo.getUser(1), wrong(w.secret));
    assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), code(w.secret))).ok, true); assert.strictEqual(w.repo.users.get('1').mfa_failed_count, 0);
  });
  await test('a user who has not enrolled cannot use the verify step', async () => { const w = await world({ enroll: false }); assert.strictEqual((await w.flow.verify(await w.repo.getUser(2), '123456')).reason, 'not_enrolled'); });
  await test("one account's lock does not affect another account", async () => {
    const w = await world(); w.repo.users.get('1').mfa_locked_until = new Date(now() + 600000).toISOString(); assert.notStrictEqual((await w.flow.verify(await w.repo.getUser(2), '123456')).reason, 'locked');
  });

  console.log('Recovery codes');
  await test('a recovery code works once, then never again', async () => {
    const w = await world(); const first = await w.flow.useRecovery(await w.repo.getUser(1), w.codes[0]);
    assert.strictEqual(first.ok, true); assert.strictEqual(first.remaining, 9);
    const again = await w.flow.useRecovery(await w.repo.getUser(1), w.codes[0]); assert.strictEqual(again.ok, false);
  });
  await test('typing the code in lower case without the dash works', async () => { const w = await world(); assert.strictEqual((await w.flow.useRecovery(await w.repo.getUser(1), w.codes[3].toLowerCase().replace('-', ''))).ok, true); });
  await test('a wrong recovery code fails and counts toward the lock', async () => {
    const w = await world(); let r; for (let i = 0; i < 5; i++) r = await w.flow.useRecovery(await w.repo.getUser(1), 'AAAAA-AAAAA');
    assert.strictEqual(r.reason, 'locked'); assert.strictEqual((await w.flow.useRecovery(await w.repo.getUser(1), w.codes[0])).ok, false);
  });
  await test('regenerating gives 10 new codes and the old ones stop working', async () => {
    const w = await world(); const fresh = await w.flow.regenerateCodes(await w.repo.getUser(1));
    assert.strictEqual(fresh.length, 10); assert.strictEqual(w.repo.codes.length, 10);
    assert.strictEqual((await w.flow.useRecovery(await w.repo.getUser(1), w.codes[0])).ok, false); assert.strictEqual((await w.flow.useRecovery(await w.repo.getUser(1), fresh[0])).ok, true);
  });

  console.log('Re-authentication for sensitive actions');
  await test('password and code both right: accepted', async () => { const w = await world(); advance(30000); assert.strictEqual((await w.flow.reauth(await w.repo.getUser(1), 'a@demo.test', code(w.secret), verifyPassword)).ok, true); });
  await test('wrong password with a right code: refused with the same message as a wrong code', async () => {
    const w = await world(); advance(30000); const a = await w.flow.reauth(await w.repo.getUser(1), 'nope', code(w.secret), verifyPassword);
    const b = await w.flow.reauth(await w.repo.getUser(1), 'a@demo.test', wrong(w.secret), verifyPassword); assert.strictEqual(a.ok, false); assert.strictEqual(b.ok, false); assert.strictEqual(a.reason, b.reason);
  });
  await test('repeated failed re-authentication locks MFA', async () => {
    const w = await world(); advance(30000); let r; for (let i = 0; i < 5; i++) r = await w.flow.reauth(await w.repo.getUser(1), 'nope', code(w.secret), verifyPassword); assert.strictEqual(r.reason, 'locked');
  });
  await test('re-authentication is refused for someone without MFA', async () => { const w = await world({ enroll: false }); assert.strictEqual((await w.flow.reauth(await w.repo.getUser(2), 'b@demo.test', '123456', verifyPassword)).reason, 'not_enrolled'); });

  console.log('Replacing the authenticator');
  await test('new secret takes over only after a code from it is confirmed', async () => {
    const w = await world(); const s = w.session; const info = await w.flow.beginReplace(s, await w.repo.getUser(1)); const newSecret = info.secret.replace(/\s/g, '');
    assert.notStrictEqual(newSecret, w.secret); assert.ok(!JSON.stringify(s).includes(newSecret));
    assert.strictEqual(mfaCrypto.decrypt(w.repo.users.get('1').mfa_secret_enc, 'user:1'), w.secret, 'old secret still in place');
    assert.strictEqual((await w.flow.confirmReplace(s, await w.repo.getUser(1), wrong(newSecret))).ok, false);
    assert.strictEqual((await w.flow.confirmReplace(s, await w.repo.getUser(1), code(newSecret))).ok, true);
    assert.strictEqual(mfaCrypto.decrypt(w.repo.users.get('1').mfa_secret_enc, 'user:1'), newSecret);
    advance(60000); assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), code(w.secret))).ok, false, 'old authenticator rejected');
    assert.strictEqual((await w.flow.verify(await w.repo.getUser(1), code(newSecret))).ok, true, 'new authenticator accepted');
  });
  await test('a replacement left unconfirmed for 10 minutes expires', async () => {
    const w = await world(); const info = await w.flow.beginReplace(w.session, await w.repo.getUser(1)); const ns = info.secret.replace(/\s/g, ''); advance(11 * 60 * 1000);
    assert.strictEqual((await w.flow.confirmReplace(w.session, await w.repo.getUser(1), code(ns))).reason, 'expired');
  });
  await test("one user's replacement session cannot be confirmed for another user", async () => {
    const w = await world(); const info = await w.flow.beginReplace(w.session, await w.repo.getUser(1)); const ns = info.secret.replace(/\s/g, '');
    w.repo.users.get('2').mfa_enabled = true; assert.strictEqual((await w.flow.confirmReplace(w.session, await w.repo.getUser(2), code(ns))).reason, 'no_replace');
  });

  console.log('Configuration');
  await test('the "required" setting is passed through', () => { assert.strictEqual(make({ repo: fakeRepo(), totp, mfaCrypto, recovery, required: false }).required, false); assert.strictEqual(make({ repo: fakeRepo(), totp, mfaCrypto, recovery }).required, true); });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
