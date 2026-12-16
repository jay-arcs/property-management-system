const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { requireRole } = require('../middleware/auth');
const { validate, paging, toId } = require('../validators/common');
const mfa = require('../services/mfa');
const mfaRepo = require('../services/mfaRepo');
const { notifySafe } = require('../services/notify');
const { newTempPassword } = require('../services/tempPassword');
const { rememberCurrent } = require('../services/passwordHistory');
const { sendTempPassword } = require('../services/mailer');

const router = express.Router();
const ADMIN = 'Administrator';
const ROLE_NAMES = ['Administrator', 'Property Owner', 'Property Manager', 'Tenant', 'Maintenance Staff', 'Leasing Officer', 'Accountant'];
const STAFF_ROLES = ['Property Manager', 'Leasing Officer', 'Accountant', 'Maintenance Staff'];
const me = (req) => req.session.user;
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });
const notFound = (res) => res.status(404).json({ error: 'Not found.' });

router.use('/admin', requireRole(ADMIN));   // only paths starting with /admin; other routers share the /api mount
router.param('id', (req, res, next, val) => {
  const n = toId(val);
  if (!n) return res.status(400).json({ error: 'Invalid id.' });
  req.recordId = n;
  next();
});

// Audit row for a failed email; never contains the password.
const mailFailed = (req, purpose, err, entityId = null, details = {}) => {
  console.error('EMAIL SEND FAILED:', purpose, err.code || '', err.message);
  return audit({ actorId: me(req).id, action: 'EMAIL_SEND_FAILED', outcome: 'FAILURE', entityType: 'user', entityId, ip: req.ip,
    details: { purpose, error_code: err.code || null, ...details } });
};
// Role/status changes take effect immediately: kill the user's open sessions
const killSessions = (userId) => pool.query(`DELETE FROM session WHERE (sess->'user'->>'id') = $1 OR (sess->'pending'->>'userId') = $1`, [String(userId)]);
// Has this administrator already done that action to this account in the last 24 hours?
async function didRecently(action, targetId, actorId) {
  const r = await pool.query(
    `SELECT 1 FROM audit_logs WHERE action = $1 AND entity_type = 'user' AND entity_id = $2 AND actor_user_id = $3 AND outcome = 'SUCCESS' AND occurred_at > now() - interval '24 hours' LIMIT 1`,
    [action, targetId, actorId]);
  return r.rowCount > 0;
}
async function otherActiveAdmins(excludeId) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n FROM users u JOIN roles r ON r.role_id = u.role_id WHERE r.name = 'Administrator' AND u.is_active AND u.user_id <> $1`, [excludeId]);
  return r.rows[0].n;
}
async function loadUser(id) {
  const r = await pool.query(`SELECT u.user_id, u.email, u.full_name, u.is_active, r.name AS role FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = $1`, [id]);
  return r.rows[0] || null;
}

// ---------- users ----------
router.get('/admin/users', async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const params = [], where = ['TRUE'];
    if (req.query.role) {
      if (!ROLE_NAMES.includes(req.query.role)) return bad(res, ['Unknown role.']);
      params.push(req.query.role); where.push(`r.name = $${params.length}`);
    }
    if (req.query.active === 'true' || req.query.active === 'false') { params.push(req.query.active === 'true'); where.push(`u.is_active = $${params.length}`); }
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      where.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT u.user_id, u.email, u.full_name, u.phone, r.name AS role, u.is_active, u.locked_until, u.must_change_password,
              u.mfa_enabled, u.mfa_locked_until, u.created_at, COUNT(*) OVER()::int AS total
       FROM users u JOIN roles r ON r.role_id = u.role_id WHERE ${where.join(' AND ')}
       ORDER BY u.full_name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

// Controlled provisioning: the temporary password is emailed; the account is kept only if the email was sent.
router.post('/admin/users', async (req, res, next) => {
  const c = await pool.connect();
  try {
    const { values: v, errors } = validate(req.body, {
      email: { type: 'text', max: 255, required: true, label: 'Email' },
      full_name: { type: 'text', max: 150, required: true, label: 'Full name' },
      phone: { type: 'text', max: 30, label: 'Phone' },
      role: { type: 'enum', values: ROLE_NAMES, required: true, label: 'Role' },
    });
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) errors.push('Email is not valid.');
    if (errors.length) return bad(res, errors);
    const email = v.email.toLowerCase();
    const { password, hash } = await newTempPassword();
    await c.query('BEGIN');
    const r = await c.query(
      `INSERT INTO users (email, password_hash, full_name, phone, role_id, must_change_password, created_by)
       SELECT $1, $2, $3, $4, role_id, TRUE, $6 FROM roles WHERE name = $5 RETURNING user_id`,
      [email, hash, v.full_name, v.phone, v.role, me(req).id]);
    try { await sendTempPassword({ to: email, fullName: v.full_name, password, reason: 'created' }); }
    catch (err) {
      await c.query('ROLLBACK');
      await mailFailed(req, 'USER_CREATED', err, null, { role: v.role });
      return res.status(502).json({ error: 'The account was not created because the email with the temporary password could not be sent. Check the email settings and try again.' });
    }
    await c.query('COMMIT');
    await audit({ actorId: me(req).id, action: 'USER_CREATED', entityType: 'user', entityId: r.rows[0].user_id, ip: req.ip, details: { role: v.role, emailed: true } });
    res.status(201).json({ data: { user_id: r.rows[0].user_id, email, role: v.role }, emailSent: true });
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); next(e); }
  finally { c.release(); }
});

router.put('/admin/users/:id', async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      full_name: { type: 'text', max: 150, required: true, label: 'Full name' },
      phone: { type: 'text', max: 30, label: 'Phone' },
      role: { type: 'enum', values: ROLE_NAMES, required: true, label: 'Role' },
    });
    if (errors.length) return bad(res, errors);
    const u = await loadUser(req.recordId);
    if (!u) return notFound(res);
    const roleChanging = u.role !== v.role;
    if (roleChanging && String(u.user_id) === String(me(req).id)) return res.status(409).json({ error: 'You cannot change your own role.' });
    if (roleChanging && u.role === ADMIN && u.is_active && (await otherActiveAdmins(u.user_id)) === 0) {
      return res.status(409).json({ error: 'The last active administrator cannot be demoted.' });
    }
    await pool.query(
      `UPDATE users SET full_name = $1, phone = $2, role_id = (SELECT role_id FROM roles WHERE name = $3), updated_at = now() WHERE user_id = $4`,
      [v.full_name, v.phone, v.role, req.recordId]);
    if (roleChanging) {
      await killSessions(req.recordId);
      await audit({ actorId: me(req).id, action: 'ROLE_CHANGED', entityType: 'user', entityId: req.recordId, ip: req.ip, details: { from: u.role, to: v.role } });
    } else {
      await audit({ actorId: me(req).id, action: 'USER_UPDATED', entityType: 'user', entityId: req.recordId, ip: req.ip });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

async function setActive(req, res, next, active) {
  try {
    const u = await loadUser(req.recordId);
    if (!u) return notFound(res);
    if (!active) {
      if (String(u.user_id) === String(me(req).id)) return res.status(409).json({ error: 'You cannot deactivate your own account.' });
      if (u.role === ADMIN && u.is_active && (await otherActiveAdmins(u.user_id)) === 0) return res.status(409).json({ error: 'The last active administrator cannot be deactivated.' });
    }
    await pool.query('UPDATE users SET is_active = $1, updated_at = now() WHERE user_id = $2', [active, req.recordId]);
    if (!active) await killSessions(req.recordId);
    await audit({ actorId: me(req).id, action: active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', entityType: 'user', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
}
router.post('/admin/users/:id/deactivate', (req, res, next) => setActive(req, res, next, false));
router.post('/admin/users/:id/activate', (req, res, next) => setActive(req, res, next, true));

router.post('/admin/users/:id/unlock', async (req, res, next) => {
  try {
    if (!(await loadUser(req.recordId))) return notFound(res);
    await pool.query('UPDATE users SET failed_login_count = 0, locked_until = NULL, mfa_failed_count = 0, mfa_locked_until = NULL WHERE user_id = $1', [req.recordId]);
    await audit({ actorId: me(req).id, action: 'USER_UNLOCKED', entityType: 'user', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// The new password is kept only if the email was sent; otherwise the old password stays.
router.post('/admin/users/:id/reset-password', async (req, res, next) => {
  const c = await pool.connect();
  try {
    const u = await loadUser(req.recordId);
    if (!u) return notFound(res);
    if (await didRecently('MFA_RESET_BY_ADMIN', req.recordId, me(req).id)) {
      return res.status(409).json({ error: 'For safety, the same administrator cannot reset both the MFA and the password of an account within 24 hours.' });
    }
    const { password, hash } = await newTempPassword();
    await c.query('BEGIN');
    await rememberCurrent(c, req.recordId);   // the old password cannot be chosen again after the reset
    await c.query(
      `UPDATE users SET password_hash = $1, must_change_password = TRUE, failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE user_id = $2`,
      [hash, req.recordId]);
    try { await sendTempPassword({ to: u.email, fullName: u.full_name, password, reason: 'reset' }); }
    catch (err) {
      await c.query('ROLLBACK');
      await mailFailed(req, 'PASSWORD_RESET_BY_ADMIN', err, req.recordId);
      return res.status(502).json({ error: 'The password was not reset because the email with the temporary password could not be sent. The old password still works. Check the email settings and try again.' });
    }
    await c.query('COMMIT');
    await killSessions(req.recordId);
    await audit({ actorId: me(req).id, action: 'PASSWORD_RESET_BY_ADMIN', entityType: 'user', entityId: req.recordId, ip: req.ip, details: { emailed: true } });
    res.json({ ok: true, email: u.email, emailSent: true });
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); next(e); }
  finally { c.release(); }
});

// ---------- MFA reset (lost authenticator AND lost recovery codes) ----------
// Safeguards: only an administrator; they must re-prove themselves with password + a current code; never on their own account;
// never combined with a password reset of the same account by the same administrator within 24 hours; always audited; the user is told.
router.post('/admin/users/:id/mfa-reset', async (req, res, next) => {
  try {
    if (String(req.recordId) === String(me(req).id)) return res.status(409).json({ error: 'You cannot reset your own MFA. Ask another administrator.' });
    const target = await loadUser(req.recordId);
    if (!target) return notFound(res);
    const actor = await mfaRepo.getUser(me(req).id);
    const re = await mfa.reauth(actor, String((req.body || {}).password || ''), String((req.body || {}).code || ''), bcrypt.compare);
    if (!re.ok) {
      await audit({ actorId: me(req).id, action: 'MFA_RESET_DENIED', outcome: 'DENIED', entityType: 'user', entityId: req.recordId, ip: req.ip, details: { reason: re.reason } });
      if (re.reason === 'locked') return res.status(423).json({ error: 'Too many incorrect attempts. Try again later.', code: 'MFA_LOCKED' });
      if (re.reason === 'not_enrolled') return res.status(409).json({ error: 'Turn on two-factor authentication for your own account first.', code: 'MFA_NOT_ENROLLED' });
      return res.status(401).json({ error: 'Your password or code is not correct.', code: 'REAUTH_FAILED' });
    }
    if (await didRecently('PASSWORD_RESET_BY_ADMIN', req.recordId, me(req).id)) {
      return res.status(409).json({ error: 'For safety, the same administrator cannot reset both the password and the MFA of an account within 24 hours.' });
    }
    await mfaRepo.disableMfa(req.recordId);
    await killSessions(req.recordId);
    await audit({ actorId: me(req).id, action: 'MFA_RESET_BY_ADMIN', entityType: 'user', entityId: req.recordId, ip: req.ip });
    await notifySafe({ type: 'General', title: 'Two-factor authentication was reset', body: 'An administrator reset two-factor authentication on your account. You will set it up again the next time you sign in. If you did not ask for this, tell your administrator straight away.', recipientIds: [req.recordId], createdBy: me(req).id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- which staff work on which property ----------
router.get('/admin/property-staff', async (req, res, next) => {
  try {
    const params = [], where = ['TRUE'];
    if (req.query.propertyId) {
      const id = toId(req.query.propertyId); if (!id) return bad(res, ['Invalid propertyId.']);
      params.push(id); where.push(`ps.property_id = $${params.length}`);
    }
    const r = await pool.query(
      `SELECT ps.user_id, u.full_name, u.email, r.name AS role, ps.property_id, p.name AS property, ps.assigned_at
       FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
       JOIN properties p ON p.property_id = ps.property_id WHERE ${where.join(' AND ')} ORDER BY p.name, u.full_name`, params);
    res.json({ data: r.rows });
  } catch (e) { next(e); }
});

const assignRules = { user_id: { type: 'id', required: true, label: 'User' }, property_id: { type: 'id', required: true, label: 'Property' } };
router.post('/admin/property-staff', async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, assignRules);
    if (errors.length) return bad(res, errors);
    const u = await loadUser(v.user_id);
    if (!u || !u.is_active || !STAFF_ROLES.includes(u.role)) return bad(res, ['Only active property managers, leasing officers, accountants and maintenance staff can be assigned to properties.']);
    const p = await pool.query('SELECT name, city FROM properties WHERE property_id = $1 AND archived_at IS NULL', [v.property_id]);
    if (!p.rowCount) return notFound(res);
    const r = await pool.query('INSERT INTO property_staff (user_id, property_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [v.user_id, v.property_id]);
    if (r.rowCount) {
      await audit({ actorId: me(req).id, action: 'PROPERTY_STAFF_ASSIGNED', entityType: 'property', entityId: v.property_id, ip: req.ip, details: { user_id: v.user_id } });
      // Property name only, as with owner notices.
      await notifySafe({ type: 'General', title: 'You were assigned to a property',
        body: `An administrator assigned you to ${p.rows[0].name}, ${p.rows[0].city} as ${u.role}. You can now see it in your work lists.`,
        recipientIds: [v.user_id], createdBy: me(req).id });
    }
    res.status(r.rowCount ? 201 : 200).json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/admin/property-staff', async (req, res, next) => {
  const c = await pool.connect();
  try {
    const { values: v, errors } = validate(req.body, assignRules);
    if (errors.length) return bad(res, errors);
    await c.query('BEGIN');
    // Same property row lock as a tenant's application (leasing.js): once this commits, a property that lost its
    // last manager accepts no new applications. Existing applications are not touched.
    const prop = (await c.query('SELECT name, city FROM properties WHERE property_id = $1 FOR UPDATE', [v.property_id])).rows[0];
    const r = await c.query('DELETE FROM property_staff WHERE user_id = $1 AND property_id = $2', [v.user_id, v.property_id]);
    if (!r.rowCount) { await c.query('ROLLBACK'); return notFound(res); }
    await c.query('COMMIT');
    await audit({ actorId: me(req).id, action: 'PROPERTY_STAFF_REMOVED', entityType: 'property', entityId: v.property_id, ip: req.ip, details: { user_id: v.user_id } });
    if (prop) await notifySafe({ type: 'General', title: 'You were removed from a property',
      body: `An administrator removed you from ${prop.name}, ${prop.city}. It no longer appears in your work lists.`,
      recipientIds: [v.user_id], createdBy: me(req).id });
    res.json({ ok: true });
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); next(e); }
  finally { c.release(); }
});

// ---------- property access (owners, staff, readiness) ----------
// One row per active property: owner, assigned staff and what is missing. Property and staff names only:
// never tenants, applications, leases, bills or payments (the Administrator has no access to those).
router.get('/admin/property-access', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT p.property_id, p.name, p.city, p.property_type, p.owner_user_id,
              ou.full_name AS owner_name, (ou.is_active AND orl.name = 'Property Owner') AS owner_valid,
              COALESCE(json_agg(json_build_object('user_id', u.user_id, 'full_name', u.full_name, 'role', r.name, 'is_active', u.is_active)
                       ORDER BY u.full_name) FILTER (WHERE u.user_id IS NOT NULL), '[]') AS staff
       FROM properties p
       LEFT JOIN users ou ON ou.user_id = p.owner_user_id
       LEFT JOIN roles orl ON orl.role_id = ou.role_id
       LEFT JOIN property_staff ps ON ps.property_id = p.property_id
       LEFT JOIN users u ON u.user_id = ps.user_id
       LEFT JOIN roles r ON r.role_id = u.role_id
       WHERE p.archived_at IS NULL
       GROUP BY p.property_id, ou.full_name, ou.is_active, orl.name
       ORDER BY p.name`);
    const data = r.rows.map((p) => {
      const active = (role) => p.staff.filter((x) => x.role === role && x.is_active);
      const managers = active('Property Manager'), leasing = active('Leasing Officer'), accountants = active('Accountant'), maintenance = active('Maintenance Staff');
      const issues = [];
      if (!p.owner_user_id) issues.push('No owner');
      else if (!p.owner_valid) issues.push('Owner account is inactive or no longer a Property Owner');
      if (!managers.length) issues.push('No active manager: not open for applications');
      if (!leasing.length) issues.push('No leasing officer');
      if (!accountants.length) issues.push('No accountant');
      if (!maintenance.length) issues.push('No maintenance staff');
      if (p.staff.some((x) => !x.is_active)) issues.push('Inactive staff still assigned');
      if (p.staff.some((x) => x.is_active && !STAFF_ROLES.includes(x.role))) issues.push('Assigned person no longer has a staff role');
      return { property_id: p.property_id, name: p.name, city: p.city, property_type: p.property_type,
               owner_user_id: p.owner_user_id, owner_name: p.owner_name, owner_valid: !!p.owner_valid,
               managers, leasing_officers: leasing, accountants, maintenance, open_for_applications: managers.length > 0, issues };
    });
    // Properties that need attention first, then by name.
    data.sort((a, b) => (b.issues.length > 0) - (a.issues.length > 0) || a.name.localeCompare(b.name));
    res.json({ data });
  } catch (e) { next(e); }
});

// Set, change or clear a property's owner. Only here: managers can no longer set the owner (properties.js).
router.put('/admin/properties/:id/owner', async (req, res, next) => {
  const c = await pool.connect();
  try {
    const raw = (req.body || {}).owner_user_id;
    const ownerId = raw === null || raw === '' ? null : toId(raw);
    if (raw === undefined || (raw !== null && raw !== '' && !ownerId)) return bad(res, ['Choose an owner, or "No owner".']);
    if (ownerId) {
      const o = await loadUser(ownerId);
      if (!o || !o.is_active || o.role !== 'Property Owner') return bad(res, ['The owner must be an active Property Owner account.']);
    }
    await c.query('BEGIN');
    const cur = (await c.query('SELECT property_id, name, city, owner_user_id, archived_at FROM properties WHERE property_id = $1 FOR UPDATE', [req.recordId])).rows[0];
    if (!cur) { await c.query('ROLLBACK'); return notFound(res); }
    if (cur.archived_at) { await c.query('ROLLBACK'); return res.status(409).json({ error: 'Archived properties cannot be changed.' }); }
    const before = cur.owner_user_id ? String(cur.owner_user_id) : null;
    if (before === (ownerId ? String(ownerId) : null)) { await c.query('ROLLBACK'); return res.json({ ok: true, changed: false }); }
    await c.query('UPDATE properties SET owner_user_id = $1, updated_at = now() WHERE property_id = $2', [ownerId, req.recordId]);
    await c.query('COMMIT');
    await audit({ actorId: me(req).id, action: 'PROPERTY_OWNER_CHANGED', entityType: 'property', entityId: req.recordId, ip: req.ip,
                  details: { from: before, to: ownerId ? String(ownerId) : null } });
    // Notices name the property only: no tenants, leases, amounts or other confidential details.
    const place = `${cur.name}, ${cur.city}`;
    if (ownerId) await notifySafe({ type: 'General', title: 'You were added as a property owner',
      body: `An administrator recorded you as the owner of ${place}. You can view it under Properties.`, recipientIds: [ownerId], createdBy: me(req).id });
    if (before) await notifySafe({ type: 'General', title: 'Property ownership changed',
      body: `An administrator removed you as the owner of ${place}. It no longer appears in your Properties list.`, recipientIds: [before], createdBy: me(req).id });
    res.json({ ok: true, changed: true });
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); next(e); }
  finally { c.release(); }
});

// ---------- settings ----------
router.get('/admin/settings', async (req, res, next) => {
  try { res.json({ data: (await pool.query('SELECT key, value FROM system_settings ORDER BY key')).rows }); } catch (e) { next(e); }
});
router.put('/admin/settings', async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { lease_expiry_warning_days: { type: 'int', min: 1, max: 365, required: true, label: 'Lease expiry warning days' } });
    if (errors.length) return bad(res, errors);
    const old = (await pool.query(`SELECT value FROM system_settings WHERE key = 'lease_expiry_warning_days'`)).rows[0];
    await pool.query(`UPDATE system_settings SET value = $1 WHERE key = 'lease_expiry_warning_days'`, [String(v.lease_expiry_warning_days)]);
    await audit({ actorId: me(req).id, action: 'SETTING_CHANGED', ip: req.ip, details: { key: 'lease_expiry_warning_days', from: old && old.value, to: String(v.lease_expiry_warning_days) } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------- audit log (read-only) ----------
router.get('/admin/audit-logs', async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const q = validate(req.query, { from: { type: 'date' }, to: { type: 'date' } });
    if (q.errors.length) return bad(res, q.errors);
    const params = [], where = ['TRUE'];
    if (req.query.action) { params.push(String(req.query.action).slice(0, 60)); where.push(`a.action = $${params.length}`); }
    if (req.query.outcome) {
      if (!['SUCCESS', 'FAILURE', 'DENIED'].includes(req.query.outcome)) return bad(res, ['Unknown outcome.']);
      params.push(req.query.outcome); where.push(`a.outcome = $${params.length}`);
    }
    if (req.query.actorId) { const id = toId(req.query.actorId); if (!id) return bad(res, ['Invalid actorId.']); params.push(id); where.push(`a.actor_user_id = $${params.length}`); }
    if (q.values.from) { params.push(q.values.from); where.push(`a.occurred_at >= $${params.length}::date`); }
    if (q.values.to) { params.push(q.values.to); where.push(`a.occurred_at < $${params.length}::date + 1`); }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT a.audit_id, a.occurred_at, a.actor_user_id, u.full_name AS actor_name, a.action, a.entity_type, a.entity_id,
              a.outcome, host(a.ip_address) AS ip_address, a.details, COUNT(*) OVER()::int AS total
       FROM audit_logs a LEFT JOIN users u ON u.user_id = a.actor_user_id WHERE ${where.join(' AND ')}
       ORDER BY a.audit_id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

module.exports = router;
