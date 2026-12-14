const { client, check, summary, PASSWORD, nextCodeFor, rememberStep, readCache, sleep, allLogs, totp, takeTempPassword } = require('./helpers');

const QA = 'qa.admin@demo.test';
const ROLES = ['Administrator', 'Property Owner', 'Property Manager', 'Tenant', 'Maintenance Staff', 'Leasing Officer', 'Accountant'];
const uniq = Date.now() % 1000000;
const slug = (r) => r.toLowerCase().replace(/\s+/g, '-');
const RECOVERY_RE = /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/;
const created = [];                      // accounts this run creates (deactivated at the end, even after a crash)
let admin = null;
let userCounter = 0;
const wrongCode = (secret) => {
  const ok = new Set([-1, 0, 1].map((o) => totp.codeAt(secret, Date.now() + o * 30000)));
  return ['000000', '111111', '222222', '333333'].find((c) => !ok.has(c));
};

(async () => {
  const ei = process.argv.indexOf('--expiry-only');
  if (ei !== -1) {
    const seconds = Number(process.argv[ei + 1] || 20);
    const entry = readCache()[QA];
    if (!entry) { console.error('Run the full test once first so qa.admin is enrolled.'); process.exit(1); }
    const c = client(); const r = await c.attempt(QA, PASSWORD);
    check('password accepted, MFA step pending', r.status === 200 && r.data.stage === 'verify', JSON.stringify(r.data));
    console.log(`  ...waiting ${seconds + 3} seconds for the pending sign-in to expire`);
    await sleep((seconds + 3) * 1000);
    const { code } = await nextCodeFor(QA, entry.secret);
    const v = await c.call('POST', '/api/auth/mfa/verify', { code });
    check('a correct code is refused after the pending sign-in expired (401, MFA_SESSION_EXPIRED)', v.status === 401 && v.data.code === 'MFA_SESSION_EXPIRED', v.status + JSON.stringify(v.data));
    check('and there is still no access to protected routes (401)', (await c.call('GET', '/api/dashboard')).status === 401);
    return summary();
  }

  admin = client();
  try { await admin.login(QA); }
  catch (e) { console.error(`Could not sign in as ${QA}: ${e.message}\nCreate that account first (see the instructions) and start the server with MFA_REQUIRED=true.`); process.exit(1); }
  const adminId = (await admin.call('GET', '/api/auth/me')).data.user.id;
  const tokens = [];                                       // temporary passwords etc.
  const createUser = async (role) => {
    const email = `mfa.${slug(role)}.${uniq}.${++userCounter}@demo.test`;
    const r = await admin.call('POST', '/api/admin/users', { email, full_name: `MFA ${role}`, role });
    if (r.status !== 201) throw new Error(`Could not create ${role}: ${r.status} ${JSON.stringify(r.data)}`);
    const u = { email, id: r.data.data.user_id, pw: takeTempPassword(email), role }; created.push(u);
    if (!u.pw) throw new Error(`No temporary password email for ${email} (is EMAIL_MODE=outbox set in .env.test?)`);
    return u;
  };
  let pwCounter = 0;
  const settlePassword = async (c, u) => {
    let r = await c.call('GET', '/api/dashboard');
    if (r.status === 403 && r.data && r.data.code === 'PASSWORD_CHANGE_REQUIRED') {
      const np = `MfaTest#Pass${uniq}${++pwCounter}z`;
      const x = await c.call('POST', '/api/auth/change-password', { currentPassword: u.pw, newPassword: np });
      if (x.status !== 200) throw new Error(`Could not change the temporary password for ${u.email}: ${x.status} ${JSON.stringify(x.data)}`);
      u.pw = np; tokens.push(np);
      r = await c.call('GET', '/api/dashboard');
    }
    return r;
  };
  const secrets = new Set(), codesSeen = new Set();

  // =============== 1. Password step ===============
  console.log('Password step');
  const T = await createUser('Tenant'); tokens.push(T.pw);
  let c = client();
  let r = await c.attempt(T.email, 'WrongPassword#123');
  check('wrong password is refused (401) and MFA is not offered', r.status === 401 && !r.data.mfaRequired, r.status);
  check('no access after a wrong password (401)', (await c.call('GET', '/api/dashboard')).status === 401);

  // =============== 2. First-time enrollment ===============
  console.log('First-time enrollment');
  c = client(); r = await c.attempt(T.email, T.pw);
  check('correct password with MFA required: no user is returned, enrollment is requested', r.status === 200 && r.data.mfaRequired === true && r.data.stage === 'enroll' && r.data.user === undefined, JSON.stringify(r.data));
  for (const p of ['/api/dashboard', '/api/auth/me', '/api/notices', '/api/properties', '/api/auth/mfa/status']) {
    check(`before MFA is finished: GET ${p} is refused (401)`, (await c.call('GET', p)).status === 401);
  }
  check('before MFA is finished: a write request is refused too (401)', (await c.call('POST', '/api/auth/change-password', { currentPassword: T.pw, newPassword: 'Another#Password99' })).status === 401);
  check('the sign-in "verify" step cannot be used during enrollment (401)', (await c.call('POST', '/api/auth/mfa/verify', { code: '123456' })).status === 401);
  check('enrolling before opening setup is refused (400)', (await c.call('POST', '/api/auth/mfa/enroll', { code: '123456' })).status === 400);
  r = await c.call('GET', '/api/auth/mfa/setup'); const s1 = r.data;
  check('setup returns a secret, an authenticator link and a QR image', r.status === 200 && /^[A-Z2-7 ]{32,}$/.test(s1.secret) && s1.otpauthUrl.startsWith('otpauth://totp/') && s1.qrDataUrl.startsWith('data:image/png;base64,'), r.status + ' ' + (r.data && r.data.error));
  check('the QR image is a real picture, not an empty one', s1.qrDataUrl.length > 800);
  const secretT = s1.secret.replace(/\s/g, ''); secrets.add(secretT);
  check('opening setup again shows the same secret', (await c.call('GET', '/api/auth/mfa/setup')).data.secret === s1.secret);
  r = await c.call('POST', '/api/auth/mfa/enroll', { code: wrongCode(secretT) });
  check('a wrong enrollment code is refused (401)', r.status === 401 && r.data.code === 'MFA_INVALID', r.status);
  let c2 = client(); r = await c2.attempt(T.email, T.pw);
  check('after a failed enrollment the account is still not enrolled', r.data.stage === 'enroll', JSON.stringify(r.data));
  const step0 = totp.stepFor();
  r = await c.call('POST', '/api/auth/mfa/enroll', { code: totp.codeAt(secretT, step0 * 30000) });
  check('a correct code completes enrollment: user, role and 10 recovery codes', r.status === 200 && r.data.user && r.data.user.role === 'Tenant' && r.data.recoveryCodes.length === 10 && !!r.data.csrfToken, r.status + JSON.stringify(r.data).slice(0, 120));
  c.setCsrf(r.data.csrfToken); rememberStep(T.email, step0, { secret: secretT, recoveryCodes: r.data.recoveryCodes });
  (r.data.recoveryCodes || []).forEach((x) => codesSeen.add(x));
  check('recovery codes have the expected format and are all different', r.data.recoveryCodes.every((x) => RECOVERY_RE.test(x)) && new Set(r.data.recoveryCodes).size === 10);
  r = await settlePassword(c, T);
  check('the dashboard works after enrollment, for the right role', r.status === 200 && r.data.role === 'Tenant', r.status + JSON.stringify(r.data));
  check('setup is no longer available once signed in (401)', (await c.call('GET', '/api/auth/mfa/setup')).status === 401);
  r = await c.call('GET', '/api/auth/mfa/status');
  check('status shows MFA enabled with 10 recovery codes left', r.status === 200 && r.data.enabled === true && r.data.recoveryCodesRemaining === 10, JSON.stringify(r.data));
  check('status exposes no secret or hash', !/secret|hash/i.test(JSON.stringify(r.data)));

  // =============== 3. Logout ===============
  console.log('Logout and session invalidation');
  const oldCookie = c.getCookie();
  await c.call('POST', '/api/auth/logout');
  check('after logout the protected routes are closed (401)', (await c.call('GET', '/api/dashboard')).status === 401);
  const stale = client(); stale.setCookie(oldCookie);
  check('the old session cookie no longer works (401)', (await stale.call('GET', '/api/dashboard')).status === 401);

  // =============== 4. Later sign-in with a code ===============
  console.log('Sign-in with the authenticator code');
  let v = client(); r = await v.attempt(T.email, T.pw);
  check('an enrolled account is sent to verification, not enrollment', r.status === 200 && r.data.stage === 'verify', JSON.stringify(r.data));
  check('no access with the password only (401)', (await v.call('GET', '/api/dashboard')).status === 401);
  check('enrollment setup is refused for an enrolled account (401)', (await v.call('GET', '/api/auth/mfa/setup')).status === 401);
  r = await v.call('POST', '/api/auth/mfa/verify', { code: wrongCode(secretT) });
  check('a wrong code is refused (401)', r.status === 401 && r.data.code === 'MFA_INVALID', r.status);
  check('still no access after a wrong code (401)', (await v.call('GET', '/api/dashboard')).status === 401);
  const n1 = await nextCodeFor(T.email, secretT);
  r = await v.call('POST', '/api/auth/mfa/verify', { code: n1.code });
  check('the correct code signs in (200) with the right role', r.status === 200 && r.data.user.role === 'Tenant', r.status + JSON.stringify(r.data));
  v.setCsrf(r.data.csrfToken); rememberStep(T.email, n1.step);
  check('the dashboard works after verification', (await v.call('GET', '/api/dashboard')).status === 200);
  await v.call('POST', '/api/auth/logout');
  const vr = client(); await vr.attempt(T.email, T.pw);
  r = await vr.call('POST', '/api/auth/mfa/verify', { code: n1.code });
  check('replay: the same code cannot be used again (401)', r.status === 401, r.status);

  // =============== 5. Recovery codes ===============
  console.log('Recovery codes');
  const rc = readCache()[T.email].recoveryCodes;
  let w = client(); await w.attempt(T.email, T.pw);
  check('a malformed recovery code is refused (401)', (await w.call('POST', '/api/auth/mfa/recovery', { code: 'abc' })).status === 401);
  r = await w.call('POST', '/api/auth/mfa/recovery', { code: rc[0] });
  check('a recovery code signs in (200) and reports 9 left', r.status === 200 && r.data.user.role === 'Tenant' && r.data.recoveryCodesRemaining === 9, r.status + JSON.stringify(r.data));
  w.setCsrf(r.data.csrfToken);
  await w.call('POST', '/api/auth/logout');
  let w2 = client(); await w2.attempt(T.email, T.pw);
  check('an already-used recovery code is refused (401)', (await w2.call('POST', '/api/auth/mfa/recovery', { code: rc[0] })).status === 401);
  r = await w2.call('POST', '/api/auth/mfa/recovery', { code: rc[1].toLowerCase().replace('-', ' ') });
  check('a recovery code typed in lower case with a space still works (200), 8 left', r.status === 200 && r.data.recoveryCodesRemaining === 8, r.status + JSON.stringify(r.data));
  w2.setCsrf(r.data.csrfToken);

  // regenerate (w2 is signed in)
  console.log('Recovery-code regeneration');
  let nc = await nextCodeFor(T.email, secretT);
  r = await w2.call('POST', '/api/auth/mfa/recovery-codes/regenerate', { password: 'WrongPassword#123', code: nc.code });
  check('regeneration with a wrong password is refused (401)', r.status === 401, r.status);
  r = await w2.call('POST', '/api/auth/mfa/recovery-codes/regenerate', { password: T.pw, code: nc.code });
  check('regeneration with password + current code gives 10 new codes', r.status === 200 && r.data.recoveryCodes.length === 10 && !r.data.recoveryCodes.includes(rc[2]), r.status + JSON.stringify(r.data).slice(0, 100));
  rememberStep(T.email, nc.step, { recoveryCodes: r.data.recoveryCodes || [] }); (r.data.recoveryCodes || []).forEach((x) => codesSeen.add(x));
  const fresh = r.data.recoveryCodes || [];
  await w2.call('POST', '/api/auth/logout');
  let w3 = client(); await w3.attempt(T.email, T.pw);
  check('an OLD recovery code stops working after regeneration (401)', (await w3.call('POST', '/api/auth/mfa/recovery', { code: rc[2] })).status === 401);
  r = await w3.call('POST', '/api/auth/mfa/recovery', { code: fresh[0] });
  check('a NEW recovery code works (200), 9 left', r.status === 200 && r.data.recoveryCodesRemaining === 9, r.status + JSON.stringify(r.data));
  w3.setCsrf(r.data.csrfToken);

  // replace authenticator (w3 is signed in)
  console.log('Replacing the authenticator');
  nc = await nextCodeFor(T.email, secretT);
  check('replacement with a wrong password is refused (401)', (await w3.call('POST', '/api/auth/mfa/replace/start', { password: 'WrongPassword#123', code: nc.code })).status === 401);
  r = await w3.call('POST', '/api/auth/mfa/replace/start', { password: T.pw, code: nc.code });
  check('replacement start gives a different secret and a QR image', r.status === 200 && r.data.secret.replace(/\s/g, '') !== secretT && r.data.qrDataUrl.startsWith('data:image/png;base64,'), r.status + ' ' + (r.data && r.data.error));
  rememberStep(T.email, nc.step);
  const secret2 = r.data.secret.replace(/\s/g, ''); secrets.add(secret2);
  check('a wrong confirmation code is refused (401)', (await w3.call('POST', '/api/auth/mfa/replace/confirm', { code: wrongCode(secret2) })).status === 401);
  const stepC = totp.stepFor();
  r = await w3.call('POST', '/api/auth/mfa/replace/confirm', { code: totp.codeAt(secret2, stepC * 30000) });
  check('the correct confirmation code switches to the new authenticator (200)', r.status === 200, r.status + JSON.stringify(r.data));
  rememberStep(T.email, Math.max(nc.step, stepC), { secret: secret2 });
  await w3.call('POST', '/api/auth/logout');
  let w4 = client(); await w4.attempt(T.email, T.pw);
  r = await w4.call('POST', '/api/auth/mfa/verify', { code: totp.codeAt(secretT, Date.now() + 30000) });
  check('the OLD authenticator no longer works (401)', r.status === 401, r.status);
  nc = await nextCodeFor(T.email, secret2);
  r = await w4.call('POST', '/api/auth/mfa/verify', { code: nc.code });
  check('the NEW authenticator works (200)', r.status === 200, r.status + JSON.stringify(r.data)); rememberStep(T.email, nc.step);
  w4.setCsrf(r.data.csrfToken); await w4.call('POST', '/api/auth/logout');

  // =============== 6. Lockout ===============
  console.log('Repeated incorrect codes');
  const L = await createUser('Accountant'); tokens.push(L.pw);
  const lc0 = client(); await lc0.login(L.email, L.pw); await settlePassword(lc0, L); await lc0.call('POST', '/api/auth/logout');
  const secretL = readCache()[L.email].secret; secrets.add(secretL);
  const lk = client(); await lk.attempt(L.email, L.pw);
  const statuses = []; for (let i = 0; i < 5; i++) statuses.push((await lk.call('POST', '/api/auth/mfa/verify', { code: wrongCode(secretL) })).status);
  check('five wrong codes: 401 four times, then 423 (locked)', JSON.stringify(statuses) === '[401,401,401,401,423]', JSON.stringify(statuses));
  const goodL = await nextCodeFor(L.email, secretL);
  check('even the correct code is refused while locked (423)', (await lk.call('POST', '/api/auth/mfa/verify', { code: goodL.code })).status === 423);
  check('and there is still no access (401)', (await lk.call('GET', '/api/dashboard')).status === 401);
  check('an administrator can unlock the account (200)', (await admin.call('POST', `/api/admin/users/${L.id}/unlock`)).status === 200);
  r = await lk.call('POST', '/api/auth/mfa/verify', { code: goodL.code });
  check('after the unlock the correct code works (200)', r.status === 200, r.status + JSON.stringify(r.data)); rememberStep(L.email, goodL.step);
  lk.setCsrf(r.data.csrfToken);

  // =============== 7. Reset by an administrator ===============
  console.log('MFA reset (authorization and safeguards)');
  const tAct = client(); await tAct.login(T.email, T.pw);
  const anon = client(); await anon.initCsrf();
  check('anonymous user cannot reset MFA (401)', (await anon.call('POST', `/api/admin/users/${T.id}/mfa-reset`, {})).status === 401);
  check('a non-administrator cannot reset MFA (403)', (await lk.call('POST', `/api/admin/users/${T.id}/mfa-reset`, {})).status === 403);
  check("the user cannot reset their own MFA through the admin route (403)", (await tAct.call('POST', `/api/admin/users/${T.id}/mfa-reset`, {})).status === 403);
  check('an administrator without a code is refused (401)', (await admin.call('POST', `/api/admin/users/${T.id}/mfa-reset`, { password: PASSWORD })).status === 401);
  check('an administrator with the wrong password is refused (401)', (await admin.call('POST', `/api/admin/users/${T.id}/mfa-reset`, { password: 'WrongPassword#123', code: '000000' })).status === 401);
  check('an administrator cannot reset their own MFA (409)', (await admin.call('POST', `/api/admin/users/${adminId}/mfa-reset`, { password: PASSWORD, code: '000000' })).status === 409);
  const adminSecret = readCache()[QA].secret;
  let ac = await nextCodeFor(QA, adminSecret);
  r = await admin.call('POST', `/api/admin/users/${T.id}/mfa-reset`, { password: PASSWORD, code: ac.code });
  check('an administrator with password + current code can reset it (200)', r.status === 200, r.status + JSON.stringify(r.data)); rememberStep(QA, ac.step);
  check("the user's open session ended at once (401)", (await tAct.call('GET', '/api/dashboard')).status === 401);
  const tAgain = client(); r = await tAgain.attempt(T.email, T.pw);
  check('the user must enroll again at the next sign-in', r.status === 200 && r.data.stage === 'enroll', JSON.stringify(r.data));
  check('their old recovery codes cannot be used (401)', (await tAgain.call('POST', '/api/auth/mfa/recovery', { code: fresh[1] })).status === 401);
  check('the same administrator cannot now also reset that password within 24 hours (409)', (await admin.call('POST', `/api/admin/users/${T.id}/reset-password`)).status === 409);
  const S = await createUser('Leasing Officer');
  check('administrator resets a password (200)', (await admin.call('POST', `/api/admin/users/${S.id}/reset-password`)).status === 200);
  check('...and the new temporary password is emailed', !!takeTempPassword(S.email));
  ac = await nextCodeFor(QA, adminSecret);
  r = await admin.call('POST', `/api/admin/users/${S.id}/mfa-reset`, { password: PASSWORD, code: ac.code }); rememberStep(QA, ac.step);
  check('...and then cannot reset the MFA of the same account within 24 hours (409)', r.status === 409, r.status + JSON.stringify(r.data));

  // =============== 8. All seven roles ===============
  console.log('All seven roles');
  for (const role of ROLES) {
    const u = await createUser(role); tokens.push(u.pw);
    const first = client(); const d1 = await first.login(u.email, u.pw);
    check(`${role}: password + enrollment gives a session with the right role and 10 recovery codes`, d1.user.role === role && d1.recoveryCodes.length === 10, JSON.stringify(d1).slice(0, 100));
    secrets.add(readCache()[u.email].secret); d1.recoveryCodes.forEach((x) => codesSeen.add(x));
    r = await settlePassword(first, u);
    check(`${role}: dashboard opens after MFA`, r.status === 200 && r.data.role === role, r.status);
    await first.call('POST', '/api/auth/logout');
    const second = client(); const a = await second.attempt(u.email, u.pw);
    check(`${role}: next sign-in asks for the code`, a.data.stage === 'verify' && (await second.call('GET', '/api/dashboard')).status === 401);
    const d2 = await second.finishMfa(u.email, a.data);
    check(`${role}: correct code signs in again`, d2.user.role === role);
    await second.call('POST', '/api/auth/logout');
  }

  // =============== 9. Password change + MFA ===============
  console.log('Mandatory password change together with MFA');
  const P = await createUser('Tenant'); tokens.push(P.pw);
  const pc = client(); const dp = await pc.login(P.email, P.pw);
  check('a new account still has to change its temporary password after MFA', dp.mustChangePassword === true);
  r = await pc.call('GET', '/api/dashboard');
  if (r.status === 403 && r.data && r.data.code === 'PASSWORD_CHANGE_REQUIRED') {
    check('enforcement ON: the dashboard is blocked until the password is changed (403)', true);
    check('enforcement ON: /api/auth/me still works (200)', (await pc.call('GET', '/api/auth/me')).status === 200);
    check('enforcement ON: a weak new password is refused (400)', (await pc.call('POST', '/api/auth/change-password', { currentPassword: P.pw, newPassword: 'short' })).status === 400);
    const goodPw = 'MfaTest#Pass' + uniq + 'z';
    check('enforcement ON: a strong new password is accepted (200)', (await pc.call('POST', '/api/auth/change-password', { currentPassword: P.pw, newPassword: goodPw })).status === 200);
    check('enforcement ON: the dashboard opens after the change (200)', (await pc.call('GET', '/api/dashboard')).status === 200);
  } else {
    console.log('  SKIP  password-change enforcement (start the server with $env:ENFORCE_PASSWORD_CHANGE=\'true\' to test it)');
  }

  // =============== 10. Secrets in responses and logs ===============
  console.log('Secret exposure');
  const allowedWithSecret = ['/api/auth/mfa/setup', '/api/auth/mfa/replace/start'];
  const allowedWithCodes = ['/api/auth/mfa/enroll', '/api/auth/mfa/recovery-codes/regenerate'];
  const leaksSecret = allLogs.filter((e) => !allowedWithSecret.includes(e.path) && [...secrets].some((s) => e.text.includes(s)));
  check('no response outside setup/replace contains an authenticator secret', leaksSecret.length === 0, leaksSecret.map((e) => e.path).join(', '));
  const leaksCodes = allLogs.filter((e) => !allowedWithCodes.includes(e.path) && [...codesSeen].some((c) => e.text.includes(c)));
  check('no response outside enrollment/regeneration contains a recovery code', leaksCodes.length === 0, leaksCodes.map((e) => e.path).join(', '));
  let auditText = '';
  for (let p = 1; p <= 4; p++) auditText += JSON.stringify((await admin.call('GET', `/api/admin/audit-logs?limit=50&page=${p}`)).data);
  check('the audit log contains no secret, recovery code or temporary password', ![...secrets, ...codesSeen, ...tokens].some((x) => x && auditText.includes(x)));
  check('the audit log recorded the MFA events', ['MFA_ENROLLED', 'MFA_VERIFY_FAILED', 'MFA_LOCKED', 'MFA_RECOVERY_CODE_USED', 'MFA_RESET_BY_ADMIN', 'MFA_RECOVERY_CODES_REGENERATED', 'MFA_AUTHENTICATOR_REPLACED'].every((a) => auditText.includes(a)));
  const users = JSON.stringify((await admin.call('GET', '/api/admin/users?limit=50')).data);
  check('the user list exposes no secret or hash fields', !/mfa_secret|password_hash|code_hash/.test(users));

  // cleanup: deactivate the accounts this test created
  for (const u of created) await admin.call('POST', `/api/admin/users/${u.id}/deactivate`);
  console.log('\nNot covered here: pending sign-in expiry (run with --expiry-only, see the header) and checking the server console for secrets (see the instructions).');
  summary();
})().catch(async (e) => {
  console.error('Test run crashed:', e.message);
  try { if (admin) for (const u of created) await admin.call('POST', `/api/admin/users/${u.id}/deactivate`); } catch { /* best effort */ }
  process.exit(1);
});
