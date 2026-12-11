// Phase 5, D1 (P5): copy the 10 accounts from the original database into the new demo database. Run by the owner:
//   node database/demo/copy-accounts.js --dry-run     everything, then ROLLBACK (nothing is kept)
//   node database/demo/copy-accounts.js               the real copy (one transaction: all or nothing)
//
// SOURCE property_mgmt is only READ: read-only connection (the server refuses writes) + READ ONLY transaction + ROLLBACK.
// TARGET must be property_mgmt_demo, marked 'PMS_INSTANCE=demo', with users, tenants, mfa_recovery_codes, sessions and
// audit_logs still EMPTY (so the copy can never run twice and never runs into the wrong database).
//
// Copied, with the SAME IDs (each MFA secret is encrypted together with its user ID, so a different ID could not
// decrypt it): 10 users (every column: password hash, encrypted MFA secret, MFA enrolment, mfa_last_step, counters),
// their recovery-code rows (same code_id, hash, used_at), and the tenant rows of tenant1 and tenant2.
// accountant2 (9) and qa.admin (15) are copied DEACTIVATED (owner decision). Nothing operational is copied:
// no sessions, staff assignments, properties, leases, notices, history or audit rows.
// One audit row DEMO_ACCOUNTS_COPIED is written (no actor: it is a system action; no IP; no secrets).
// Nothing secret is printed: only IDs, emails, roles and yes/no flags.
const { Client, login, readOnly, identity, ORIGINAL, DEMO, MARKERS } = require('../tools/db');

const ACCOUNTS = { 1: 'admin@demo.test', 2: 'owner@demo.test', 3: 'manager@demo.test', 4: 'tenant1@demo.test',
                   5: 'tenant2@demo.test', 6: 'maint@demo.test', 7: 'leasing@demo.test', 8: 'accountant@demo.test',
                   9: 'accountant2@demo.test', 15: 'qa.admin@demo.test' };
const IDS = Object.keys(ACCOUNTS).map(Number);
const DEACTIVATE = [9, 15];
const dryRun = process.argv.includes('--dry-run');
const stop = (m) => { throw new Error('STOPPED: ' + m); };

const cols = (q, table) => q(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY column_name`, [table])
  .then((r) => r.map((x) => x.column_name));
const roleList = (q) => q(`SELECT role_id, name FROM roles ORDER BY role_id`).then((r) => r.map((x) => `${x.role_id}:${x.name}`).join(','));

(async () => {
  // 1. Read everything from the original database (read-only).
  const src = await readOnly(ORIGINAL, async (q) => {
    const id = await identity(q);
    if (id.db !== ORIGINAL) stop(`source is ${id.db}, not ${ORIGINAL}`);
    const users = await q(`SELECT * FROM users WHERE user_id = ANY($1) ORDER BY user_id`, [IDS]);
    const tenants = await q(`SELECT * FROM tenants WHERE user_id = ANY($1) ORDER BY tenant_id`, [IDS]);
    const codes = await q(`SELECT * FROM mfa_recovery_codes WHERE user_id = ANY($1) ORDER BY code_id`, [IDS]);
    const [{ n: regs }] = await q(`SELECT count(*) AS n FROM tenant_registrations WHERE user_id = ANY($1)`, [IDS]);
    return { users, tenants, codes, regs, roles: await roleList(q),
             columns: { users: await cols(q, 'users'), tenants: await cols(q, 'tenants'), mfa_recovery_codes: await cols(q, 'mfa_recovery_codes') } };
  }, { raw: true });                      // every value as PostgreSQL text: copied with full precision

  // 2. Check the source is what we expect, before connecting to the target.
  // (raw text: numbers are strings, booleans are "t"/"f")
  if (src.users.length !== IDS.length) stop(`expected ${IDS.length} accounts in ${ORIGINAL}, found ${src.users.length}`);
  for (const u of src.users) {
    if (String(u.email).toLowerCase() !== ACCOUNTS[u.user_id]) stop(`user ${u.user_id} is ${u.email}, expected ${ACCOUNTS[u.user_id]}`);
    if (u.created_by !== null && !IDS.includes(Number(u.created_by))) stop(`user ${u.user_id} points to creator ${u.created_by}, which is not copied`);
  }
  if (src.tenants.length !== 2 || src.tenants.some((t) => ![4, 5].includes(Number(t.user_id)))) stop('expected exactly the tenant rows of tenant1 and tenant2');
  if (Number(src.regs) !== 0) stop(`${src.regs} registration(s) point to these accounts; this copy does not handle them`);
  const expectedCodes = src.codes.length;

  // 3. Target: name, marker, empty, same roles and columns. One transaction.
  const c = new Client({ ...login(), database: DEMO });
  await c.connect();
  const q = async (sql, params) => (await c.query(sql, params)).rows;
  try {
    await c.query('BEGIN');
    const id = await identity(q);
    if (id.db !== DEMO) stop(`target is ${id.db}, not ${DEMO}`);
    if (id.marker !== MARKERS[DEMO]) stop(`${id.db} is not marked ${MARKERS[DEMO]} (comment: ${id.marker || 'none'})`);
    for (const t of ['users', 'tenants', 'mfa_recovery_codes', 'session', 'audit_logs']) {
      const [{ n }] = await q(`SELECT count(*)::int AS n FROM ${t}`);
      if (n !== 0) stop(`${t} in ${DEMO} already has ${n} rows; the copy runs only once, on the new database`);
    }
    if ((await roleList(q)) !== src.roles) stop('the roles in the demo database differ from the original');
    for (const t of Object.keys(src.columns)) {
      if ((await cols(q, t)).join(',') !== src.columns[t].join(',')) stop(`the columns of ${t} differ between the two databases`);
    }

    const insert = async (table, rows, columns, change = (r) => r) => {
      for (const row0 of rows) {
        const row = change({ ...row0 });
        const list = columns.map((k) => `"${k}"`).join(', ');
        const params = columns.map((_, i) => `$${i + 1}`).join(', ');
        await c.query(`INSERT INTO ${table} (${list}) VALUES (${params})`, columns.map((k) => row[k]));
      }
    };
    // users first (no creator outside the copied set), then tenants and recovery codes that point to them
    const sorted = [...src.users].sort((a, b) => (a.created_by === null ? 0 : 1) - (b.created_by === null ? 0 : 1) || Number(a.user_id) - Number(b.user_id));
    await insert('users', sorted, src.columns.users, (r) => (DEACTIVATE.includes(Number(r.user_id)) ? { ...r, is_active: 'f' } : r));
    await insert('tenants', src.tenants, src.columns.tenants);
    await insert('mfa_recovery_codes', src.codes, src.columns.mfa_recovery_codes);
    await c.query(`INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, outcome, ip_address, details)
                   VALUES (NULL, 'DEMO_ACCOUNTS_COPIED', 'database', NULL, 'SUCCESS', NULL, $1)`,
      [JSON.stringify({ source_database: ORIGINAL, script: 'database/demo/copy-accounts.js', user_ids: IDS, deactivated: DEACTIVATE,
                        tenants: src.tenants.length, recovery_codes: expectedCodes })]);

    // 4. Check inside the transaction before committing.
    const [chk] = await q(`SELECT (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM users WHERE is_active)::int AS active,
                                  (SELECT count(*) FROM users WHERE mfa_enabled)::int AS mfa, (SELECT count(*) FROM tenants)::int AS tenants,
                                  (SELECT count(*) FROM mfa_recovery_codes)::int AS codes, (SELECT count(*) FROM audit_logs)::int AS audit`);
    const want = { users: IDS.length, active: IDS.length - DEACTIVATE.length, mfa: src.users.filter((u) => u.mfa_enabled === 't').length,
                   tenants: src.tenants.length, codes: expectedCodes, audit: 1 };
    for (const k of Object.keys(want)) if (chk[k] !== want[k]) stop(`after copying, ${k}=${chk[k]} (expected ${want[k]})`);

    const rows = await q(`SELECT u.user_id, u.email, r.name AS role, u.is_active, u.mfa_enabled, u.must_change_password,
                                 (SELECT count(*) FROM mfa_recovery_codes m WHERE m.user_id = u.user_id AND m.used_at IS NULL)::int AS unused_codes,
                                 (SELECT tenant_id FROM tenants t WHERE t.user_id = u.user_id) AS tenant_id
                            FROM users u JOIN roles r USING (role_id) ORDER BY u.user_id`);
    console.table(rows.map((r) => ({ id: Number(r.user_id), email: r.email, role: r.role, active: r.is_active ? 'yes' : 'no',
      mfa: r.mfa_enabled ? 'yes' : 'no', 'temporary password': r.must_change_password ? 'yes' : 'no', 'unused recovery codes': r.unused_codes,
      tenant: r.tenant_id ? Number(r.tenant_id) : '' })));

    if (dryRun) {
      await c.query('ROLLBACK');
      console.log(`DRY RUN: all checks passed (${chk.users} users, ${chk.tenants} tenants, ${chk.codes} recovery codes, 1 audit row). Rolled back: nothing was kept.`);
    } else {
      await c.query('COMMIT');
      console.log(`COPIED into ${DEMO}: ${chk.users} users (${chk.active} active), ${chk.tenants} tenants, ${chk.codes} recovery codes, 1 audit row (DEMO_ACCOUNTS_COPIED).`);
      console.log('Next: run database\\demo\\03_sequences.sql as postgres (P6).');
    }
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error(e.message.startsWith('STOPPED') ? e.message + ' Nothing was copied.' : 'ERROR (nothing was copied): ' + e.message); process.exit(1); });
