// Phase 5, D1 (V4): read-only comparison of the 10 copied accounts between the original and the demo database.
//   node database/demo/compare-accounts.js
// Both databases are only READ (read-only connections, READ ONLY transactions, ROLLBACK). For each account it compares
// digests, never the values themselves, and prints only MATCH or DIFF:
//   login     = email, name, phone, role, password hash, temporary-password flag, password_changed_at, failed count, lock
//   mfa       = mfa_enabled, encrypted secret, enrolled_at, mfa_last_step, MFA failed count and lock
//   codes     = every recovery-code row (code_id, hash, created_at, used_at)
//   tenant    = the tenant row (tenant1 and tenant2)
//   active    = same as the original, except accountant2 (9) and qa.admin (15), which must be inactive in the demo
// Exit code 0 only when everything matches.
const crypto = require('crypto');
const { readOnly, ORIGINAL, DEMO } = require('../tools/db');

const IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 15];
const DEACTIVATE = [9, 15];
const digest = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');

async function read(db) {
  return readOnly(db, async (q) => {
    const users = await q(`SELECT * FROM users WHERE user_id = ANY($1)`, [IDS]);
    const codes = await q(`SELECT * FROM mfa_recovery_codes WHERE user_id = ANY($1) ORDER BY code_id`, [IDS]);
    const tenants = await q(`SELECT * FROM tenants WHERE user_id = ANY($1)`, [IDS]);
    const out = {};
    for (const u of users) {
      const id = Number(u.user_id);
      out[id] = {
        email: u.email, active: u.is_active,
        login: digest([u.email, u.full_name, u.phone, u.role_id, u.password_hash, u.must_change_password, u.password_changed_at,
                       u.failed_login_count, u.locked_until, u.created_by, u.created_at, u.updated_at]),
        mfa: digest([u.mfa_enabled, u.mfa_secret_enc, u.mfa_enrolled_at, u.mfa_last_step, u.mfa_failed_count, u.mfa_locked_until]),
        codes: digest(codes.filter((c) => Number(c.user_id) === id).map((c) => [c.code_id, c.code_hash, c.created_at, c.used_at])),
        tenant: digest(tenants.filter((t) => Number(t.user_id) === id)),
      };
    }
    return out;
  }, { raw: true });
}

(async () => {
  const [a, b] = [await read(ORIGINAL), await read(DEMO)];
  let ok = true;
  const rows = IDS.map((id) => {
    const s = a[id], t = b[id];
    if (!s || !t) { ok = false; return { id, email: (s || t || {}).email || '?', result: `missing in ${!s ? ORIGINAL : DEMO}` }; }
    const r = { id, email: s.email };
    for (const k of ['login', 'mfa', 'codes', 'tenant']) { r[k] = s[k] === t[k] ? 'MATCH' : 'DIFF'; if (r[k] === 'DIFF') ok = false; }
    const wantActive = DEACTIVATE.includes(id) ? 'f' : s.active;
    r.active = t.active === wantActive ? `MATCH (${t.active === 't' ? 'active' : 'inactive'})` : 'DIFF';
    if (r.active === 'DIFF') ok = false;
    return r;
  });
  console.table(rows);
  console.log(ok ? 'RESULT: all 10 accounts match (accountant2 and qa.admin inactive in the demo, as decided).' : 'RESULT: DIFFERENCES FOUND (see DIFF above).');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
