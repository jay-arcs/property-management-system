// Password history (migration 014): a new password may not be one of the user's last 5.
const { client, check, summary, allLogs, takeTempPassword } = require('./helpers');

(async () => {
  const admin = client();
  await admin.login('admin@demo.test');
  const uniq = Date.now() % 1000000;
  const email = `ph.${uniq}@demo.test`;
  const pw = (k) => `PwHistory#${uniq}${k}z`;
  let uid = null;

  try {
    console.log('Setup');
    let r = await admin.call('POST', '/api/admin/users', { email, full_name: 'Password History Test', role: 'Accountant' });
    check('admin creates a test user (201)', r.status === 201, r.status + JSON.stringify(r.data));
    uid = r.data && r.data.data && r.data.data.user_id;
    const temp1 = takeTempPassword(email);
    check('the temporary password arrived by email', typeof temp1 === 'string' && temp1.length >= 16);
    const u = client();
    await u.login(email, temp1);
    const change = (cur, next) => u.call('POST', '/api/auth/change-password', { currentPassword: cur, newPassword: next });
    const isReuse = (x) => x.status === 400 && /last 5 passwords/.test((x.data && x.data.error) || '');

    console.log('Reuse is refused');
    r = await change(temp1, pw('A'));
    check('temporary password replaced by A (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await change(pw('A'), temp1);
    check('going back to the temporary password is refused (400, last 5)', isReuse(r), r.status + JSON.stringify(r.data));
    r = await change(pw('A'), pw('A'));
    check('the same password as now is refused (400)', r.status === 400, r.status);
    r = await change('Wrong#Password123', pw('B'));
    check('a wrong current password is still refused first (401)', r.status === 401, r.status);
    let ok = true;
    for (const [from, to] of [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E']]) ok = ok && (await change(pw(from), pw(to))).status === 200;
    check('changes to B, C, D and E are accepted', ok);
    r = await change(pw('E'), pw('A'));
    check('A is refused while it is one of the last 5 (400)', isReuse(r), r.status + JSON.stringify(r.data));
    r = await change(pw('E'), pw('C'));
    check('C (three changes ago) is refused (400)', isReuse(r), r.status);
    r = await change(pw('E'), pw('F'));
    check('a new password F is accepted (200)', r.status === 200, r.status);
    r = await change(pw('F'), pw('A'));
    check('A is accepted again once it is older than the last 5 (200)', r.status === 200, r.status + JSON.stringify(r.data));
    r = await client().attempt(email, pw('A'));
    check('the user can sign in with A again', r.status === 200, r.status);

    console.log('Administrator reset');
    r = await admin.call('POST', `/api/admin/users/${uid}/reset-password`);
    check('admin resets the password (200)', r.status === 200, r.status + JSON.stringify(r.data));
    const temp2 = takeTempPassword(email);
    check('a new temporary password arrived', typeof temp2 === 'string' && temp2.length >= 16);
    const u2 = client();
    await u2.login(email, temp2);
    r = await u2.call('POST', '/api/auth/change-password', { currentPassword: temp2, newPassword: pw('A') });
    check('after the reset, the password from before the reset is refused (400)', isReuse(r), r.status + JSON.stringify(r.data));
    r = await u2.call('POST', '/api/auth/change-password', { currentPassword: temp2, newPassword: pw('G') });
    check('a new password is accepted after the reset (200)', r.status === 200, r.status);

    console.log('Audit and secrecy');
    r = await admin.call('GET', '/api/admin/audit-logs?action=PASSWORD_REUSE_REFUSED&limit=50');
    const mine = (r.data && r.data.data || []).filter((a) => String(a.entity_id) === String(uid));
    check('each refused reuse is in the audit log (4 rows, FAILURE)', mine.length === 4 && mine.every((a) => a.outcome === 'FAILURE'), mine.length);
    const passwords = [temp1, temp2, ...'ABCDEFG'.split('').map(pw)];
    const leaks = allLogs.filter((e) => e.text && (e.text.includes('password_hash') || /\$2[aby]\$/.test(e.text) || passwords.some((p) => e.text.includes(p))));
    check('no API answer contains a password, a hash or password_hash', leaks.length === 0, leaks.map((e) => e.path).join(', '));
  } finally {
    if (uid) {
      const r = await admin.call('POST', `/api/admin/users/${uid}/deactivate`).catch((e) => ({ status: 0, data: e.message }));
      if (!r || r.status !== 200) console.log(`  CLEAN-UP FAILED: deactivate the test user (${r && r.status} ${JSON.stringify(r && r.data)})`);
    }
    summary();
  }
})().catch((e) => { console.error(e); process.exit(1); });
