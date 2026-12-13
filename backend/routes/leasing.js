const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { notifySafe } = require('../services/notify');
const { requireRole } = require('../middleware/auth');
const { propertyFilter, openForApplicationsSql, canWriteProperty, loadVisibleUnit } = require('../services/access');
const { leaseVisibility, applicationVisibility } = require('../services/leasingAccess');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const MANAGER = 'Property Manager';
const STAFF = ['Property Manager', 'Leasing Officer'];
const LEASE_READERS = ['Tenant', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const LEASE_STATUSES = ['Draft', 'Pending Approval', 'Active', 'Expired', 'Terminated', 'Cancelled'];
const APP_STATUSES = ['Pending', 'Under Review', 'Approved', 'Rejected', 'Withdrawn', 'Cancelled'];
const OPEN_APP = ['Pending', 'Under Review'];

router.param('id', (req, res, next, val) => {
  const n = toId(val);
  if (!n) return res.status(400).json({ error: 'Invalid id.' });
  req.recordId = n;
  next();
});

const me = (req) => req.session.user;
const httpErr = (status, msg) => Object.assign(new Error(msg), { status });
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });
const notFound = (res) => res.status(404).json({ error: 'Not found.' });

async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
const dbToday = async () => (await pool.query('SELECT CURRENT_DATE::text AS d')).rows[0].d;

function pendingApproved(alias, excludeParam) {
  const ex = excludeParam ? ` AND a2.application_id <> ${excludeParam}` : '';
  return `EXISTS (SELECT 1 FROM rental_applications a2 WHERE a2.unit_id = ${alias}.unit_id AND a2.status = 'Approved'${ex}
    AND NOT EXISTS (SELECT 1 FROM leases l2 WHERE l2.application_id = a2.application_id AND l2.status IN ('Active','Expired','Terminated')))`;
}

function unitHeldSql(alias) {
  return `(${pendingApproved(alias)} OR EXISTS (SELECT 1 FROM leases lh WHERE lh.unit_id = ${alias}.unit_id
    AND (lh.status IN ('Draft','Pending Approval') OR (lh.status = 'Active' AND lh.end_date >= CURRENT_DATE))))`;
}

// ===================== AVAILABLE UNITS (browse before applying) =====================
router.get('/available-units', requireRole('Tenant', ...STAFF), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const params = [];
    // Only properties open for applications (not archived, at least one active assigned Property Manager).
    const where = [`o.effective_status = 'Vacant'`, 'un.archived_at IS NULL', 'b.archived_at IS NULL', openForApplicationsSql('p'), `NOT ${unitHeldSql('un')}`];
    if (me(req).role !== 'Tenant') { const f = propertyFilter(me(req), 1); params.push(...f.params); where.push(f.sql); }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT un.unit_id, un.unit_number, un.unit_type, un.floor_area_sqm, un.rental_rate,
              b.name AS building, p.name AS property, p.city, p.property_type, COUNT(*) OVER()::int AS total
       FROM units un
       JOIN v_unit_occupancy o ON o.unit_id = un.unit_id
       JOIN buildings b ON b.building_id = un.building_id
       JOIN properties p ON p.property_id = b.property_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.name, b.name, un.unit_number LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

// ===================== TENANTS =====================
const profileRules = {
  phone: { type: 'text', max: 30, label: 'Phone' },
  birth_date: { type: 'date', label: 'Birth date' },
  address_prev: { type: 'text', max: 255, label: 'Previous address' },
  emergency_contact_name: { type: 'text', max: 150, label: 'Emergency contact name' },
  emergency_contact_phone: { type: 'text', max: 30, label: 'Emergency contact phone' },
};
const TENANT_COLS = `t.tenant_id, t.user_id, u.full_name, u.email, u.phone, t.birth_date, t.address_prev,
                     t.emergency_contact_name, t.emergency_contact_phone`;

router.get('/tenants/me', requireRole('Tenant'), async (req, res, next) => {
  try {
    const r = await pool.query(`SELECT ${TENANT_COLS} FROM tenants t JOIN users u ON u.user_id = t.user_id WHERE t.user_id = $1`, [me(req).id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'You do not have a tenant profile yet. It is created when an application is approved.' });
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.put('/tenants/me', requireRole('Tenant'), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, profileRules);
    if (v.birth_date && v.birth_date >= await dbToday()) errors.push('Birth date must be in the past.');
    if (errors.length) return bad(res, errors);
    const found = await pool.query('SELECT 1 FROM tenants WHERE user_id = $1', [me(req).id]);
    if (!found.rowCount) return res.status(404).json({ error: 'You do not have a tenant profile yet.' });
    await withTx(async (c) => {
      await c.query('UPDATE users SET phone = $1, updated_at = now() WHERE user_id = $2', [v.phone, me(req).id]);
      await c.query(`UPDATE tenants SET birth_date=$1, address_prev=$2, emergency_contact_name=$3, emergency_contact_phone=$4, updated_at=now()
                     WHERE user_id=$5`, [v.birth_date, v.address_prev, v.emergency_contact_name, v.emergency_contact_phone, me(req).id]);
    });
    await audit({ actorId: me(req).id, action: 'TENANT_PROFILE_UPDATED', entityType: 'user', entityId: me(req).id, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

function tenantScope(f) {
  const joins = `JOIN units un ON un.unit_id = X JOIN buildings b ON b.building_id = un.building_id JOIN properties p ON p.property_id = b.property_id`;
  return `(EXISTS (SELECT 1 FROM leases l ${joins.replace('X', 'l.unit_id')} WHERE l.tenant_id = t.tenant_id AND ${f.sql})
        OR EXISTS (SELECT 1 FROM rental_applications a ${joins.replace('X', 'a.unit_id')} WHERE a.applicant_user_id = t.user_id AND ${f.sql}))`;
}

router.get('/tenants', requireRole(...STAFF), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const f = propertyFilter(me(req), 1);
    const params = [...f.params];
    const where = [tenantScope(f)];
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      where.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length})`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT t.tenant_id, u.full_name, u.email, u.phone, COUNT(*) OVER()::int AS total
       FROM tenants t JOIN users u ON u.user_id = t.user_id
       WHERE ${where.join(' AND ')} ORDER BY u.full_name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/tenants/:id', requireRole(...STAFF), async (req, res, next) => {
  try {
    const f = propertyFilter(me(req), 2);
    const r = await pool.query(
      `SELECT ${TENANT_COLS} FROM tenants t JOIN users u ON u.user_id = t.user_id
       WHERE t.tenant_id = $1 AND ${tenantScope(f)}`, [req.recordId, ...f.params]);
    if (!r.rows[0]) return notFound(res);
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

// ===================== RENTAL APPLICATIONS =====================
const APP_SELECT = `
  SELECT a.application_id, a.unit_id, a.status, a.desired_start_date, a.occupants, a.remarks, a.decision_notes,
         a.submitted_at, a.decided_at, a.applicant_user_id, au.full_name AS applicant_name, au.email AS applicant_email,
         a.cancelled_at, a.cancellation_reason, a.cancellation_source, cu.full_name AS cancelled_by_name,
         (SELECT MIN(lz.lease_id) FROM leases lz WHERE lz.application_id = a.application_id AND lz.status <> 'Cancelled') AS lease_id,
         un.unit_number, b.name AS building, p.property_id, p.name AS property
  FROM rental_applications a
  JOIN users au ON au.user_id = a.applicant_user_id
  LEFT JOIN users cu ON cu.user_id = a.cancelled_by
  JOIN units un ON un.unit_id = a.unit_id
  JOIN buildings b ON b.building_id = un.building_id
  JOIN properties p ON p.property_id = b.property_id`;

async function loadVisibleApplication(user, id) {
  const v = applicationVisibility(user, 2);
  const r = await pool.query(`${APP_SELECT} WHERE a.application_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

const APP_ROLES = ['Tenant', ...STAFF];

// The one place that decides which buttons a user gets. The routes below check the same rules again on the server.
function appView(user, a) {
  const tenant = user.role === 'Tenant', staff = STAFF.includes(user.role), noLease = !a.lease_id;
  const out = {
    ...a,
    can_edit: (tenant && a.status === 'Pending') || (staff && OPEN_APP.includes(a.status)),
    reason_required: staff,
    can_withdraw: tenant && OPEN_APP.includes(a.status),
    can_cancel: a.status === 'Approved' && noLease && (tenant || staff),
    can_create_lease: staff && a.status === 'Approved' && noLease,
  };
  if (tenant) delete out.cancelled_by_name;            // which staff member released it stays internal
  return out;
}

// ---------- shared history (table record_history, created by migration 008) ----------
async function addAppHistory(db, { applicationId, actorId, type, summary, changes = null, reason = null, tenantVisible = true }) {
  await db.query(
    `INSERT INTO record_history (application_id, actor_user_id, event_type, summary, changes, reason, tenant_visible)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [applicationId, actorId, type, summary, changes ? JSON.stringify(changes) : null, reason, tenantVisible]);
}
async function addLeaseHistory(db, { leaseId, actorId, type, summary, changes = null, reason = null, tenantVisible = true }) {
  await db.query(
    `INSERT INTO record_history (lease_id, actor_user_id, event_type, summary, changes, reason, tenant_visible)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [leaseId, actorId, type, summary, changes ? JSON.stringify(changes) : null, reason, tenantVisible]);
}
// Tenants get only entries marked tenant_visible, and only the safe fields (never reasons or old/new values).
const loadAppHistory = (user, id) => loadHistory(user, 'application_id', id);
async function loadHistory(user, col, id) {
  if (!['application_id', 'lease_id'].includes(col)) throw new Error('Unknown history column.');
  const tenant = user.role === 'Tenant';
  const r = await pool.query(
    `SELECT rh.history_id, rh.event_type, rh.summary, rh.changes, rh.reason, rh.created_at, rh.actor_user_id,
            u.full_name AS actor_name, ro.name AS actor_role
     FROM record_history rh LEFT JOIN users u ON u.user_id = rh.actor_user_id LEFT JOIN roles ro ON ro.role_id = u.role_id
     WHERE rh.${col} = $1 ${tenant ? 'AND rh.tenant_visible' : ''}
     ORDER BY rh.created_at, rh.history_id`, [id]);
  if (!tenant) return r.rows.map(({ actor_user_id, ...x }) => x);
  return r.rows.map((x) => ({
    history_id: x.history_id, event_type: x.event_type, summary: x.summary, created_at: x.created_at,
    actor: String(x.actor_user_id) === String(user.id) ? 'You' : (x.actor_role || 'Staff'),
  }));
}
// Active managers and leasing officers assigned to the property (for notices).
async function propertyStaffIds(propertyId) {
  const r = await pool.query(
    `SELECT ps.user_id FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
     WHERE ps.property_id = $1 AND u.is_active AND r.name IN ('Property Manager','Leasing Officer')`, [propertyId]);
  return r.rows.map((x) => x.user_id);
}
const lockApp = async (c, id) => (await c.query('SELECT * FROM rental_applications WHERE application_id = $1 FOR UPDATE', [id])).rows[0];
const joinNames = (names) => (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]);

router.post('/applications', requireRole('Tenant'), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      unit_id: { type: 'id', required: true, label: 'Unit' },
      desired_start_date: { type: 'date', required: true, label: 'Desired start date' },
      occupants: { type: 'int', min: 1, max: 20, label: 'Occupants' },
      remarks: { type: 'text', max: 1000, label: 'Remarks' },
    });
    if (v.desired_start_date && v.desired_start_date < await dbToday()) errors.push('Desired start date cannot be in the past.');
    if (errors.length) return bad(res, errors);
    const u = await pool.query(
      `SELECT o.effective_status, ${unitHeldSql('un')} AS held, p.property_id
       FROM units un JOIN v_unit_occupancy o ON o.unit_id = un.unit_id
       JOIN buildings b ON b.building_id = un.building_id JOIN properties p ON p.property_id = b.property_id
       WHERE un.unit_id = $1 AND b.archived_at IS NULL AND p.archived_at IS NULL`, [v.unit_id]);
    if (!u.rows[0]) return res.status(404).json({ error: 'Unit not found.' });
    if (u.rows[0].effective_status !== 'Vacant' || u.rows[0].held) return res.status(409).json({ error: 'That unit is not available.' });
    const propertyId = u.rows[0].property_id;
    const dup = await pool.query(
      `SELECT 1 FROM rental_applications WHERE applicant_user_id = $1 AND unit_id = $2 AND status IN ('Pending','Under Review')`, [me(req).id, v.unit_id]);
    if (dup.rowCount) return res.status(409).json({ error: 'You already have an open application for this unit.' });
    const created = await withTx(async (c) => {
      const open = await c.query(
        `SELECT ${openForApplicationsSql('p')} AS open FROM properties p WHERE p.property_id = $1 FOR SHARE`, [propertyId]);
      if (!open.rows[0] || !open.rows[0].open) throw httpErr(409, 'This unit is not open for applications yet. Please choose another unit.');
      const still = await c.query(
        `SELECT o.effective_status, ${unitHeldSql('un')} AS held FROM units un JOIN v_unit_occupancy o ON o.unit_id = un.unit_id WHERE un.unit_id = $1`, [v.unit_id]);
      if (!still.rows[0] || still.rows[0].effective_status !== 'Vacant' || still.rows[0].held) throw httpErr(409, 'That unit is not available.');
      const r = await c.query(
        `INSERT INTO rental_applications (applicant_user_id, unit_id, desired_start_date, occupants, remarks)
         VALUES ($1,$2,$3,COALESCE($4,1),$5) RETURNING application_id, status`,
        [me(req).id, v.unit_id, v.desired_start_date, v.occupants, v.remarks]);
      await addAppHistory(c, { applicationId: r.rows[0].application_id, actorId: me(req).id, type: 'Submitted', summary: 'Application submitted.' });
      return r.rows[0];
    });
    await audit({ actorId: me(req).id, action: 'APPLICATION_SUBMITTED', entityType: 'application', entityId: created.application_id, ip: req.ip });
    res.status(201).json({ data: created });
  } catch (e) { next(e); }
});

router.get('/applications', requireRole(...APP_ROLES), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = applicationVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    if (req.query.status) {
      if (!APP_STATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`a.status = $${params.length}`);
    }
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      const n = params.length;
      where.push(`(au.full_name ILIKE $${n} OR un.unit_number ILIKE $${n} OR b.name ILIKE $${n} OR p.name ILIKE $${n})`);
    }
    if (req.query.tenantId) {
      const tid = toId(req.query.tenantId); if (!tid) return bad(res, ['Invalid tenantId.']);
      params.push(tid); where.push(`a.applicant_user_id = (SELECT tq.user_id FROM tenants tq WHERE tq.tenant_id = $${params.length})`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${APP_SELECT.replace('SELECT a.application_id', 'SELECT COUNT(*) OVER()::int AS total, a.application_id')}
       WHERE ${where.join(' AND ')} ORDER BY a.submitted_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => appView(me(req), r)), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/applications/:id', requireRole(...APP_ROLES), async (req, res, next) => {
  try {
    const a = await loadVisibleApplication(me(req), req.recordId);
    if (!a) return notFound(res);
    res.json({ data: { ...appView(me(req), a), history: await loadAppHistory(me(req), req.recordId) } });
  } catch (e) { next(e); }
});

router.put('/applications/:id', requireRole(...APP_ROLES), async (req, res, next) => {
  try {
    const tenant = me(req).role === 'Tenant';
    const body = req.body || {};
    if (!tenant && Object.prototype.hasOwnProperty.call(body, 'remarks')) {
      await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip, entityType: 'application', entityId: req.recordId,
                    details: { attempted: 'change applicant remarks' } });
      return res.status(403).json({ error: "Staff cannot change the applicant's remarks." });
    }
    const rules = {
      desired_start_date: { type: 'date', required: true, label: 'Move-in date' },
      occupants: { type: 'int', min: 1, max: 20, required: true, label: 'Occupants' },
    };
    if (tenant) rules.remarks = { type: 'text', max: 1000, label: 'Remarks' };
    else rules.reason = { type: 'text', max: 500, required: true, label: 'Reason' };
    const { values: v, errors } = validate(body, rules);
    if (errors.length) return bad(res, errors);
    const a = await loadVisibleApplication(me(req), req.recordId);
    if (!a) return notFound(res);
    const today = await dbToday();

    const changed = await withTx(async (c) => {
      const cur = await lockApp(c, req.recordId);
      if (tenant && cur.status !== 'Pending') {
        throw httpErr(409, cur.status === 'Under Review'
          ? 'Staff are already reviewing this application, so it can no longer be edited. Contact the leasing office if something must change.'
          : `This application is ${cur.status.toLowerCase()} and can no longer be edited.`);
      }
      if (!tenant && !OPEN_APP.includes(cur.status)) throw httpErr(409, `This application is ${cur.status.toLowerCase()} and can no longer be edited.`);

      const detail = {};
      if (v.desired_start_date !== cur.desired_start_date) {
        if (v.desired_start_date < today) throw httpErr(400, 'Move-in date cannot be in the past.');
        detail.desired_start_date = { from: cur.desired_start_date, to: v.desired_start_date };
      }
      if (Number(v.occupants) !== Number(cur.occupants)) detail.occupants = { from: cur.occupants, to: v.occupants };
      if (tenant && (v.remarks || null) !== (cur.remarks || null)) detail.remarks = { from: cur.remarks || null, to: v.remarks || null };
      const keys = Object.keys(detail);
      if (!keys.length) throw httpErr(400, 'Nothing was changed.');

      const sets = [], vals = [];
      const add = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
      if (detail.desired_start_date) add('desired_start_date', v.desired_start_date);
      if (detail.occupants) add('occupants', v.occupants);
      if (detail.remarks) add('remarks', v.remarks || null);
      vals.push(req.recordId, cur.status);
      const upd = await c.query(`UPDATE rental_applications SET ${sets.join(', ')} WHERE application_id = $${vals.length - 1} AND status = $${vals.length}`, vals);
      if (!upd.rowCount) throw httpErr(409, 'The application was changed by someone else. Refresh and try again.');

      const LABEL = { desired_start_date: 'the move-in date', occupants: 'the number of occupants', remarks: 'the remarks' };
      await addAppHistory(c, { applicationId: req.recordId, actorId: me(req).id, type: 'Details edited',
        summary: `${tenant ? 'Applicant' : 'Staff'} updated ${joinNames(keys.map((k) => LABEL[k]))}.`,
        changes: detail, reason: tenant ? null : v.reason });
      return keys;
    });
    await audit({ actorId: me(req).id, action: 'APPLICATION_UPDATED', entityType: 'application', entityId: req.recordId, ip: req.ip,
                  details: { fields: changed, by: tenant ? 'Tenant' : 'Staff' } });
    if (tenant) {
      await notifySafe({ type: 'General', title: 'Rental application updated by the applicant',
        body: `The application for unit ${a.unit_number}, ${a.property} was updated while it was waiting for review.`,
        recipientIds: await propertyStaffIds(a.property_id), createdBy: me(req).id });
    } else {
      await notifySafe({ type: 'General', title: 'Your rental application was updated',
        body: `Staff updated your application for unit ${a.unit_number}, ${a.property}. Open the application to see the current details.`,
        recipientIds: [a.applicant_user_id], createdBy: me(req).id });
    }
    res.json({ ok: true, changed });
  } catch (e) { next(e); }
});

router.post('/applications/:id/withdraw', requireRole('Tenant'), async (req, res, next) => {
  try {
    const a = await loadVisibleApplication(me(req), req.recordId);
    if (!a) return notFound(res);
    await withTx(async (c) => {
      const cur = await lockApp(c, req.recordId);
      if (!OPEN_APP.includes(cur.status)) {
        throw httpErr(409, cur.status === 'Approved'
          ? 'This application is already approved, so it cannot be withdrawn. Use "Cancel application" instead.'
          : 'Only pending applications can be withdrawn.');
      }
      await c.query(`UPDATE rental_applications SET status = 'Withdrawn' WHERE application_id = $1 AND status = $2`, [req.recordId, cur.status]);
      await addAppHistory(c, { applicationId: req.recordId, actorId: me(req).id, type: 'Withdrawn', summary: 'Applicant withdrew the application.',
        changes: { status: { from: cur.status, to: 'Withdrawn' } } });
    });
    await audit({ actorId: me(req).id, action: 'APPLICATION_WITHDRAWN', entityType: 'application', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/applications/:id/review', requireRole(...STAFF), async (req, res, next) => {
  try {
    const a = await loadVisibleApplication(me(req), req.recordId);
    if (!a) return notFound(res);
    await withTx(async (c) => {
      const cur = await lockApp(c, req.recordId);
      if (cur.status !== 'Pending') throw httpErr(409, 'Only pending applications can be moved to review.');
      await c.query(`UPDATE rental_applications SET status = 'Under Review' WHERE application_id = $1 AND status = 'Pending'`, [req.recordId]);
      await addAppHistory(c, { applicationId: req.recordId, actorId: me(req).id, type: 'Review started', summary: 'Staff started reviewing the application.',
        changes: { status: { from: 'Pending', to: 'Under Review' } } });
    });
    await audit({ actorId: me(req).id, action: 'APPLICATION_UNDER_REVIEW', entityType: 'application', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/applications/:id/decide', requireRole(...STAFF), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      decision: { type: 'enum', values: ['Approved', 'Rejected'], required: true, label: 'Decision' },
      notes: { type: 'text', max: 1000, label: 'Notes' },
    });
    if (v.decision === 'Rejected' && !v.notes) errors.push('Notes are required when rejecting an application.');
    if (errors.length) return bad(res, errors);
    const a = await loadVisibleApplication(me(req), req.recordId);
    if (!a) return notFound(res);
    await withTx(async (c) => {
      const cur = (await c.query('SELECT * FROM rental_applications WHERE application_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!['Pending', 'Under Review'].includes(cur.status)) throw httpErr(409, 'This application has already been processed.');
      if (v.decision === 'Approved') {
        await c.query('SELECT 1 FROM units WHERE unit_id = $1 FOR UPDATE', [cur.unit_id]);   // serialize competing approvals
        const chk = (await c.query(
          `SELECT o.effective_status, ${pendingApproved('un', '$2')} AS held
           FROM units un JOIN v_unit_occupancy o ON o.unit_id = un.unit_id WHERE un.unit_id = $1`, [cur.unit_id, req.recordId])).rows[0];
        if (!chk || chk.effective_status !== 'Vacant' || chk.held) throw httpErr(409, 'The unit is no longer available, so the application cannot be approved.');
        await c.query('INSERT INTO tenants (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [cur.applicant_user_id]);
      }
      await c.query(
        `UPDATE rental_applications SET status=$1, decided_by=$2, decided_at=now(), decision_notes=$3 WHERE application_id=$4`,
        [v.decision, me(req).id, v.notes, req.recordId]);
      await addAppHistory(c, { applicationId: req.recordId, actorId: me(req).id, type: v.decision,
        summary: v.decision === 'Approved' ? 'Application approved. The unit is held for the applicant.' : 'Application rejected.',
        changes: { status: { from: cur.status, to: v.decision } } });
    });
    await audit({ actorId: me(req).id, action: 'APPLICATION_' + v.decision.toUpperCase(), entityType: 'application', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/applications/:id/cancel', requireRole(...APP_ROLES), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { reason: { type: 'text', max: 1000, required: true, label: 'Reason' } });
    if (errors.length) return bad(res, errors);
    const a = await loadVisibleApplication(me(req), req.recordId);       // staff: assigned properties only; tenant: own only
    if (!a) return notFound(res);
    const tenant = me(req).role === 'Tenant';
    await withTx(async (c) => {
      const cur = await lockApp(c, req.recordId);
      if (cur.status !== 'Approved') {
        throw httpErr(409, OPEN_APP.includes(cur.status)
          ? `This application has not been decided yet. ${tenant ? 'Withdraw it' : 'Reject it'} instead.`
          : `This application is already ${cur.status.toLowerCase()}.`);
      }
      await c.query('SELECT 1 FROM units WHERE unit_id = $1 FOR UPDATE', [cur.unit_id]);   // same lock order as approval: application, then unit
      const lease = await c.query(`SELECT 1 FROM leases WHERE application_id = $1 AND status <> 'Cancelled' LIMIT 1`, [req.recordId]);
      if (lease.rowCount) throw httpErr(409, 'A lease has already been created from this application, so it cannot be cancelled. The unit stays with this applicant.');
      await c.query(
        `UPDATE rental_applications SET status = 'Cancelled', cancelled_at = now(), cancelled_by = $1, cancellation_reason = $2, cancellation_source = $3
         WHERE application_id = $4 AND status = 'Approved'`,
        [me(req).id, v.reason, tenant ? 'Tenant' : 'Staff', req.recordId]);
      await addAppHistory(c, { applicationId: req.recordId, actorId: me(req).id,
        type: tenant ? 'Cancelled by applicant' : 'Released by staff',
        summary: tenant ? 'The applicant cancelled the approved application. The unit was released.'
                        : 'Staff released the unit and cancelled the approved application.',
        changes: { status: { from: 'Approved', to: 'Cancelled' } }, reason: v.reason });
    });
    await audit({ actorId: me(req).id, action: tenant ? 'APPLICATION_CANCELLED_BY_TENANT' : 'APPLICATION_RELEASED_BY_STAFF',
                  entityType: 'application', entityId: req.recordId, ip: req.ip, details: { initiated_by: tenant ? 'Tenant' : 'Staff', unit_id: a.unit_id } });
    if (tenant) {
      await notifySafe({ type: 'General', title: 'Approved application cancelled by the applicant',
        body: `${a.applicant_name} cancelled the approved application for unit ${a.unit_number}, ${a.property}. The unit is available again.`,
        recipientIds: await propertyStaffIds(a.property_id), createdBy: me(req).id });
    } else {
      await notifySafe({ type: 'General', title: 'Your approved application was cancelled',
        body: `Your approved application for unit ${a.unit_number}, ${a.property} was cancelled by the leasing office. Reason: ${v.reason}`,
        recipientIds: [a.applicant_user_id], createdBy: me(req).id });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ===================== LEASES =====================
const LEASE_SELECT = `
  SELECT l.lease_id, l.tenant_id, l.unit_id, l.application_id, l.start_date, l.end_date, l.monthly_rent, l.deposit,
         l.rent_due_day, l.status, l.prepared_by, l.approved_by, l.approved_at, l.terminated_at, l.termination_reason,
         l.cancelled_at, l.cancellation_reason, l.created_at, tu.full_name AS tenant_name, un.unit_number, b.name AS building,
         l.renewal_of, (SELECT o.end_date FROM leases o WHERE o.lease_id = l.renewal_of) AS renewal_of_end,
         rn.lease_id AS renewal_lease_id, rn.status AS renewal_status, rn.start_date AS renewal_start,
         p.property_id, p.name AS property, (l.end_date - CURRENT_DATE) AS days_left
  FROM leases l
  JOIN tenants t ON t.tenant_id = l.tenant_id
  JOIN users tu ON tu.user_id = t.user_id
  JOIN units un ON un.unit_id = l.unit_id
  JOIN buildings b ON b.building_id = un.building_id
  JOIN properties p ON p.property_id = b.property_id
  LEFT JOIN leases rn ON rn.renewal_of = l.lease_id AND rn.status <> 'Cancelled'`;     // the open renewal, if any (at most one)

async function loadVisibleLease(user, id) {
  const v = leaseVisibility(user, 2);
  const r = await pool.query(`${LEASE_SELECT} WHERE l.lease_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

const leaseRules = {
  tenant_id: { type: 'id', label: 'Tenant' },
  unit_id: { type: 'id', label: 'Unit' },
  application_id: { type: 'id', label: 'Application' },
  start_date: { type: 'date', required: true, label: 'Start date' },
  end_date: { type: 'date', required: true, label: 'End date' },
  monthly_rent: { type: 'money', label: 'Monthly rent' },
  deposit: { type: 'money', label: 'Deposit' },
  rent_due_day: { type: 'int', min: 1, max: 28, label: 'Rent due day' },
};

// Does this tenant have an application or a lease (any status) on a unit of this property?
async function tenantAtProperty(tenantId, propertyId) {
  const r = await pool.query(
    `SELECT 1 FROM tenants t WHERE t.tenant_id = $1 AND (
       EXISTS (SELECT 1 FROM leases l JOIN units ul ON ul.unit_id = l.unit_id JOIN buildings bl ON bl.building_id = ul.building_id
               WHERE l.tenant_id = t.tenant_id AND bl.property_id = $2)
       OR EXISTS (SELECT 1 FROM rental_applications a JOIN units ua ON ua.unit_id = a.unit_id JOIN buildings ba ON ba.building_id = ua.building_id
               WHERE a.applicant_user_id = t.user_id AND ba.property_id = $2))`, [tenantId, propertyId]);
  return r.rowCount > 0;
}

async function overlaps(db, unitId, start, end, excludeLeaseId) {
  const r = await db.query(
    `SELECT 1 FROM leases WHERE unit_id = $1 AND status IN ('Active','Pending Approval')
       AND ($4::bigint IS NULL OR lease_id <> $4)
       AND daterange(start_date, end_date, '[]') && daterange($2::date, $3::date, '[]') LIMIT 1`,
    [unitId, start, end, excludeLeaseId || null]);
  return r.rowCount > 0;
}

router.get('/leases', requireRole(...LEASE_READERS), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = leaseVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    if (req.query.status) {
      if (!LEASE_STATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`l.status = $${params.length}`);
    }
    if (req.query.expiring === 'true') {
      where.push(`l.status = 'Active' AND l.end_date >= CURRENT_DATE AND l.end_date <= CURRENT_DATE +
                  (SELECT value::int FROM system_settings WHERE key = 'lease_expiry_warning_days')`);
    }
    if (req.query.propertyId) {
      const pid = toId(req.query.propertyId); if (!pid) return bad(res, ['Invalid propertyId.']);
      params.push(pid); where.push(`p.property_id = $${params.length}`);
    }
    // One tenant's leases (Tenants page, notices). Only narrows the list: the visibility rule above still applies.
    if (req.query.tenantId) {
      const tid = toId(req.query.tenantId); if (!tid) return bad(res, ['Invalid tenantId.']);
      params.push(tid); where.push(`l.tenant_id = $${params.length}`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${LEASE_SELECT.replace('SELECT l.lease_id', 'SELECT COUNT(*) OVER()::int AS total, l.lease_id')}
       WHERE ${where.join(' AND ')} ORDER BY l.end_date LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/leases/:id', requireRole(...LEASE_READERS), async (req, res, next) => {
  try {
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    const history = await loadHistory(me(req), 'lease_id', req.recordId);
    const out = { ...l, history, can_renew: STAFF.includes(me(req).role) && l.status === 'Active' && !l.renewal_lease_id };
    if (me(req).role === 'Tenant') delete out.cancellation_reason;     // staff reasons stay internal
    else if (l.status === 'Draft') {
      // Shown on a draft that a manager sent back
      const back = [...history].reverse().find((x) => x.event_type === 'Returned for changes');
      const sent = [...history].reverse().find((x) => x.event_type === 'Submitted');
      if (back && (!sent || new Date(back.created_at) >= new Date(sent.created_at))) out.returned = { by: back.actor_name, at: back.created_at, reason: back.reason };
    }
    res.json({ data: out });
  } catch (e) { next(e); }
});

router.post('/leases', requireRole(...STAFF), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, leaseRules);
    if (v.start_date && v.end_date && v.end_date <= v.start_date) errors.push('End date must be after the start date.');
    if (errors.length) return bad(res, errors);

    let tenantId = v.tenant_id, unitId = v.unit_id;
    if (v.application_id) {
      const app = await loadVisibleApplication(me(req), v.application_id);
      if (!app) return res.status(404).json({ error: 'Application not found.' });
      if (app.status !== 'Approved') return res.status(409).json({ error: 'Only approved applications can become leases.' });
      const used = await pool.query(`SELECT 1 FROM leases WHERE application_id = $1 AND status <> 'Cancelled'`, [v.application_id]);
      if (used.rowCount) return res.status(409).json({ error: 'A lease was already created from this application.' });
      unitId = app.unit_id;
      tenantId = (await pool.query('SELECT tenant_id FROM tenants WHERE user_id = $1', [app.applicant_user_id])).rows[0].tenant_id;
    }
    if (!tenantId || !unitId) return bad(res, ['Provide an approved application, or both a tenant and a unit.']);

    const unit = await loadVisibleUnit(me(req), unitId);        // staff: only units on their assigned properties
    if (!unit) return res.status(404).json({ error: 'Unit not found.' });
    if (unit.archived_at) return res.status(409).json({ error: 'That unit is archived.' });
    // Phase 5 (M-1): a lease drafted WITHOUT an application only for a tenant who already has an application or a lease
    // at the SAME property as the unit. Unknown and unrelated tenant ids get the same 404, and the attempt is audited.
    if (!v.application_id && !(await tenantAtProperty(tenantId, unit.property_id))) {
      await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip, entityType: 'tenant', entityId: tenantId,
                    details: { attempted: 'draft a lease for a tenant with no application or lease at this property', unit_id: unitId, property_id: unit.property_id } });
      return res.status(404).json({ error: 'Tenant not found. The tenant must already have an application or a lease at this property.' });
    }
    if (await overlaps(pool, unitId, v.start_date, v.end_date)) return res.status(409).json({ error: 'The unit already has an active or pending lease in that period.' });

    const lease = await withTx(async (c) => {
      if (v.application_id) {
        // Lock the application and check again: a cancellation running at the same moment waits for this (or this waits for it).
        const cur = await lockApp(c, v.application_id);
        if (!cur || cur.status !== 'Approved') throw httpErr(409, 'Only approved applications can become leases.');
        if ((await c.query(`SELECT 1 FROM leases WHERE application_id = $1 AND status <> 'Cancelled'`, [v.application_id])).rowCount) throw httpErr(409, 'A lease was already created from this application.');
      }
      const r = await c.query(
        `INSERT INTO leases (tenant_id, unit_id, application_id, start_date, end_date, monthly_rent, deposit, rent_due_day, prepared_by)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6::numeric,$7::numeric),COALESCE($8::numeric,0),COALESCE($9::smallint,5),$10) RETURNING lease_id, status`,
        [tenantId, unitId, v.application_id, v.start_date, v.end_date, v.monthly_rent, unit.rental_rate, v.deposit, v.rent_due_day, me(req).id]);
      if (v.application_id) {
        await addAppHistory(c, { applicationId: v.application_id, actorId: me(req).id, type: 'Lease drafted',
          summary: 'A draft lease was prepared from this application. The application cannot be cancelled while that lease exists.' });
      }
      await addLeaseHistory(c, { leaseId: r.rows[0].lease_id, actorId: me(req).id, type: 'Drafted', summary: 'The draft lease was prepared.' });
      return r.rows[0];
    });
    await audit({ actorId: me(req).id, action: 'LEASE_DRAFTED', entityType: 'lease', entityId: lease.lease_id, ip: req.ip });
    res.status(201).json({ data: lease });
  } catch (e) { next(e); }
});

router.put('/leases/:id', requireRole(...STAFF), async (req, res, next) => {
  try {
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    if (l.status !== 'Draft') return res.status(409).json({ error: 'Only draft leases can be edited. Use an amendment for approved leases.' });
    const { values: v, errors } = validate(req.body, leaseRules);
    if (v.start_date && v.end_date && v.end_date <= v.start_date) errors.push('End date must be after the start date.');
    if (errors.length) return bad(res, errors);
    if (l.renewal_of && v.start_date && v.start_date <= l.renewal_of_end) return bad(res, [`A renewal must start after the current lease ends (${l.renewal_of_end}).`]);
    if (await overlaps(pool, l.unit_id, v.start_date, v.end_date, req.recordId)) return res.status(409).json({ error: 'The unit already has an active or pending lease in that period.' });
    await withTx(async (c) => {
      const r = await c.query(
        `UPDATE leases SET start_date=$1, end_date=$2, monthly_rent=COALESCE($3, monthly_rent), deposit=COALESCE($4, deposit),
                rent_due_day=COALESCE($5, rent_due_day) WHERE lease_id=$6 AND status='Draft' RETURNING lease_id`,
        [v.start_date, v.end_date, v.monthly_rent, v.deposit, v.rent_due_day, req.recordId]);
      if (!r.rowCount) throw httpErr(409, 'Lease is no longer a draft.');
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Draft edited', summary: 'The draft lease terms were edited.', tenantVisible: false });
    });
    await audit({ actorId: me(req).id, action: 'LEASE_DRAFT_UPDATED', entityType: 'lease', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/leases/:id/submit', requireRole(...STAFF), async (req, res, next) => {
  try {
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    if (l.status !== 'Draft') return res.status(409).json({ error: 'Only draft leases can be submitted for approval.' });
    await withTx(async (c) => {
      const r = await c.query(`UPDATE leases SET status = 'Pending Approval' WHERE lease_id = $1 AND status = 'Draft'`, [req.recordId]);
      if (!r.rowCount) throw httpErr(409, 'Only draft leases can be submitted for approval.');
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Submitted', summary: 'Submitted for approval.',
        changes: { status: { from: 'Draft', to: 'Pending Approval' } }, tenantVisible: false });
    });
    await audit({ actorId: me(req).id, action: 'LEASE_SUBMITTED', entityType: 'lease', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/leases/:id/approve', requireRole(MANAGER), async (req, res, next) => {
  try {
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    await withTx(async (c) => {
      const cur = (await c.query('SELECT * FROM leases WHERE lease_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.status !== 'Pending Approval') throw httpErr(409, 'Only leases pending approval can be approved.');
      if (String(cur.prepared_by) === String(me(req).id)) throw httpErr(409, 'A lease cannot be approved by the person who prepared it.');
      const unit = (await c.query('SELECT archived_at FROM units WHERE unit_id = $1 FOR UPDATE', [cur.unit_id])).rows[0];
      if (unit.archived_at) throw httpErr(409, 'That unit is archived.');
      // The database also rejects overlapping active leases (exclusion constraint)
      await c.query(`UPDATE leases SET status='Active', approved_by=$1, approved_at=now() WHERE lease_id=$2`, [me(req).id, req.recordId]);
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Approved', summary: 'The lease was approved and is now active.',
        changes: { status: { from: 'Pending Approval', to: 'Active' } } });
    });
    await audit({ actorId: me(req).id, action: 'LEASE_APPROVED', entityType: 'lease', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/leases/:id/terminate', requireRole(MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { reason: { type: 'text', max: 1000, required: true, label: 'Reason' } });
    if (errors.length) return bad(res, errors);
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    await withTx(async (c) => {
      const cur = (await c.query('SELECT status FROM leases WHERE lease_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.status !== 'Active') throw httpErr(409, 'Only active leases can be terminated.');
      await c.query(`UPDATE leases SET status='Terminated', terminated_at=now(), termination_reason=$1 WHERE lease_id=$2`, [v.reason, req.recordId]);
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Terminated', summary: 'The lease was terminated.',
        changes: { status: { from: 'Active', to: 'Terminated' } }, reason: v.reason });
    });
    await audit({ actorId: me(req).id, action: 'LEASE_TERMINATED', entityType: 'lease', entityId: req.recordId, ip: req.ip, details: { reason: v.reason } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const reasonRule = { reason: { type: 'text', max: 1000, required: true, label: 'Reason' } };

// P5: a manager sends a pending lease back to draft (not the person who prepared it, as for approval)
router.post('/leases/:id/return', requireRole(MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, reasonRule);
    if (errors.length) return bad(res, errors);
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    await withTx(async (c) => {
      const cur = (await c.query('SELECT status, prepared_by FROM leases WHERE lease_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.status !== 'Pending Approval') throw httpErr(409, 'Only leases pending approval can be returned for changes.');
      if (String(cur.prepared_by) === String(me(req).id)) throw httpErr(409, 'You prepared this lease, so a different property manager must review it.');
      await c.query(`UPDATE leases SET status = 'Draft' WHERE lease_id = $1`, [req.recordId]);
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Returned for changes', summary: 'Returned to draft for changes.',
        changes: { status: { from: 'Pending Approval', to: 'Draft' } }, reason: v.reason, tenantVisible: false });
    });
    await audit({ actorId: me(req).id, action: 'LEASE_RETURNED', entityType: 'lease', entityId: req.recordId, ip: req.ip, details: { reason: v.reason } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// P5: cancel a draft lease (the person who prepared it, or any property manager). Final: the record is kept.
router.post('/leases/:id/cancel', requireRole(...STAFF), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, reasonRule);
    if (errors.length) return bad(res, errors);
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    await withTx(async (c) => {
      const cur = (await c.query('SELECT status, prepared_by, application_id FROM leases WHERE lease_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.status !== 'Draft') {
        throw httpErr(409, cur.status === 'Pending Approval' ? 'This lease is waiting for approval. A property manager must return it to draft before it can be cancelled.'
          : cur.status === 'Cancelled' ? 'This lease is already cancelled.' : 'Only draft leases can be cancelled. An active lease is terminated instead.');
      }
      if (me(req).role !== MANAGER && String(cur.prepared_by) !== String(me(req).id)) {
        throw httpErr(403, 'Only the person who prepared this draft or a property manager can cancel it.');
      }
      await c.query(`UPDATE leases SET status = 'Cancelled', cancelled_at = now(), cancelled_by = $1, cancellation_reason = $2 WHERE lease_id = $3`,
        [me(req).id, v.reason, req.recordId]);
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Cancelled', summary: 'The draft lease was cancelled.',
        changes: { status: { from: 'Draft', to: 'Cancelled' } }, reason: v.reason });
      if (cur.application_id) {
        await addAppHistory(c, { applicationId: cur.application_id, actorId: me(req).id, type: 'Lease draft cancelled',
          summary: 'The draft lease for this application was cancelled.', reason: v.reason });
      }
    });
    await audit({ actorId: me(req).id, action: 'LEASE_DRAFT_CANCELLED', entityType: 'lease', entityId: req.recordId, ip: req.ip, details: { reason: v.reason } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// P6: renew an Active lease as a new normal draft (same tenant and unit, starts after this lease ends)
router.post('/leases/:id/renew', requireRole(...STAFF), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      start_date: { type: 'date', required: true, label: 'Start date' },
      end_date: { type: 'date', required: true, label: 'End date' },
      monthly_rent: { type: 'money', label: 'Monthly rent' },
      deposit: { type: 'money', label: 'Deposit' },
      rent_due_day: { type: 'int', min: 1, max: 28, label: 'Rent due day' },
    });
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    if (l.status !== 'Active') return res.status(409).json({ error: 'Only active leases can be renewed.' });
    if (l.renewal_lease_id) return res.status(409).json({ error: `This lease already has a renewal (${l.renewal_status.toLowerCase()}). Cancel that draft first to make a new one.` });
    if (v.start_date && v.start_date <= l.end_date) errors.push(`The renewal must start after the current lease ends (${l.end_date}).`);
    if (v.start_date && v.end_date && v.end_date <= v.start_date) errors.push('End date must be after the start date.');
    if (errors.length) return bad(res, errors);
    const unit = await loadVisibleUnit(me(req), l.unit_id);
    if (!unit) return notFound(res);
    if (unit.archived_at) return res.status(409).json({ error: 'That unit is archived.' });
    if (await overlaps(pool, l.unit_id, v.start_date, v.end_date)) return res.status(409).json({ error: 'The unit already has an active or pending lease in that period.' });

    const lease = await withTx(async (c) => {
      // Lock the current lease: two renewals at the same moment wait for each other (the database also allows only one)
      const cur = (await c.query('SELECT status, monthly_rent, deposit, rent_due_day FROM leases WHERE lease_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.status !== 'Active') throw httpErr(409, 'Only active leases can be renewed.');
      if ((await c.query(`SELECT 1 FROM leases WHERE renewal_of = $1 AND status <> 'Cancelled'`, [req.recordId])).rowCount) throw httpErr(409, 'This lease already has a renewal.');
      const r = await c.query(
        `INSERT INTO leases (tenant_id, unit_id, start_date, end_date, monthly_rent, deposit, rent_due_day, prepared_by, renewal_of)
         VALUES ($1,$2,$3,$4,COALESCE($5::numeric,$6::numeric),COALESCE($7::numeric,$8::numeric),COALESCE($9::smallint,$10::smallint),$11,$12)
         RETURNING lease_id, status`,
        [l.tenant_id, l.unit_id, v.start_date, v.end_date, v.monthly_rent, cur.monthly_rent, v.deposit, cur.deposit, v.rent_due_day, cur.rent_due_day, me(req).id, req.recordId]);
      await addLeaseHistory(c, { leaseId: r.rows[0].lease_id, actorId: me(req).id, type: 'Drafted as a renewal', summary: 'The draft was prepared as a renewal of the current lease.' });
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Renewal drafted', summary: `A renewal starting ${v.start_date} was drafted.` });
      return r.rows[0];
    });
    await audit({ actorId: me(req).id, action: 'LEASE_RENEWAL_DRAFTED', entityType: 'lease', entityId: lease.lease_id, ip: req.ip, details: { renewal_of: req.recordId } });
    res.status(201).json({ data: lease });
  } catch (e) { next(e); }
});

// ===================== AMENDMENTS =====================
router.get('/leases/:id/amendments', requireRole(...LEASE_READERS), async (req, res, next) => {
  try {
    if (!(await loadVisibleLease(me(req), req.recordId))) return notFound(res);
    const r = await pool.query(
      `SELECT am.amendment_id, am.new_end_date, am.new_monthly_rent, am.reason, am.requested_by, am.approved_by, am.approved_at,
              am.rejected_at, am.cancelled_at, am.decision_reason, am.created_at,
              CASE WHEN am.approved_at IS NOT NULL THEN 'Approved' WHEN am.rejected_at IS NOT NULL THEN 'Rejected'
                   WHEN am.cancelled_at IS NOT NULL THEN 'Cancelled' ELSE 'Pending' END AS status,
              du.full_name AS decided_by_name
       FROM lease_amendments am LEFT JOIN users du ON du.user_id = COALESCE(am.approved_by, am.rejected_by, am.cancelled_by)
       WHERE am.lease_id = $1 ORDER BY am.created_at DESC`, [req.recordId]);
    const tenant = me(req).role === 'Tenant';
    res.json({ data: tenant ? r.rows.map(({ decision_reason, decided_by_name, ...a }) => a) : r.rows });
  } catch (e) { next(e); }
});

router.post('/leases/:id/amendments', requireRole(...STAFF), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      new_end_date: { type: 'date', label: 'New end date' },
      new_monthly_rent: { type: 'money', label: 'New monthly rent' },
      reason: { type: 'text', max: 1000, required: true, label: 'Reason' },
    });
    if (!v.new_end_date && !v.new_monthly_rent) errors.push('Provide a new end date and/or a new monthly rent.');
    if (errors.length) return bad(res, errors);
    const l = await loadVisibleLease(me(req), req.recordId);
    if (!l) return notFound(res);
    if (l.status !== 'Active') return res.status(409).json({ error: 'Only active leases can be amended.' });
    if (v.new_end_date && v.new_end_date <= l.start_date) return bad(res, ['New end date must be after the lease start date.']);
    if (v.new_end_date && l.renewal_lease_id && v.new_end_date >= l.renewal_start) {
      return res.status(409).json({ error: `This lease has a renewal starting ${l.renewal_start}. The new end date must be before that day.` });
    }
    const r = await withTx(async (c) => {
      const x = await c.query(
        `INSERT INTO lease_amendments (lease_id, new_end_date, new_monthly_rent, reason, requested_by)
         VALUES ($1,$2,$3,$4,$5) RETURNING amendment_id`, [req.recordId, v.new_end_date, v.new_monthly_rent, v.reason, me(req).id]);
      await addLeaseHistory(c, { leaseId: req.recordId, actorId: me(req).id, type: 'Amendment requested', summary: 'An amendment was requested.', reason: v.reason });
      return x;
    });
    await audit({ actorId: me(req).id, action: 'LEASE_AMENDMENT_REQUESTED', entityType: 'lease', entityId: req.recordId, ip: req.ip,
                  details: { amendment_id: r.rows[0].amendment_id } });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.post('/amendments/:id/approve', requireRole(MANAGER), async (req, res, next) => {
  try {
    const am = (await pool.query('SELECT lease_id FROM lease_amendments WHERE amendment_id = $1', [req.recordId])).rows[0];
    if (!am || !(await loadVisibleLease(me(req), am.lease_id))) return notFound(res);
    // Database function enforces: different approver, lease Active, valid dates; it alone may change a locked lease.
    await withTx(async (c) => {
      await c.query('SELECT apply_lease_amendment($1, $2)', [req.recordId, me(req).id]);
      await addLeaseHistory(c, { leaseId: am.lease_id, actorId: me(req).id, type: 'Amendment approved', summary: 'An amendment was approved and applied.' });
    });
    await audit({ actorId: me(req).id, action: 'LEASE_AMENDED', entityType: 'lease', entityId: am.lease_id, ip: req.ip,
                  details: { amendment_id: req.recordId } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// P5: reject (a manager other than the requester) or cancel (the requester) a pending amendment
async function decideAmendment(req, res, kind) {
  const { values: v, errors } = validate(req.body, reasonRule);
  if (errors.length) return bad(res, errors);
  const am = (await pool.query('SELECT lease_id FROM lease_amendments WHERE amendment_id = $1', [req.recordId])).rows[0];
  if (!am || !(await loadVisibleLease(me(req), am.lease_id))) return notFound(res);
  const mine = (cur) => String(cur.requested_by) === String(me(req).id);
  await withTx(async (c) => {
    const cur = (await c.query('SELECT * FROM lease_amendments WHERE amendment_id = $1 FOR UPDATE', [req.recordId])).rows[0];
    if (cur.approved_at || cur.rejected_at || cur.cancelled_at) {
      throw httpErr(409, `This amendment was already ${cur.approved_at ? 'approved' : cur.rejected_at ? 'rejected' : 'cancelled'}.`);
    }
    if (kind === 'reject') {
      if (mine(cur)) throw httpErr(409, 'You requested this amendment, so a different property manager must decide on it. You can cancel it instead.');
      await c.query('UPDATE lease_amendments SET rejected_at = now(), rejected_by = $1, decision_reason = $2 WHERE amendment_id = $3', [me(req).id, v.reason, req.recordId]);
    } else {
      if (!mine(cur)) throw httpErr(403, 'Only the person who requested this amendment can cancel it.');
      await c.query('UPDATE lease_amendments SET cancelled_at = now(), cancelled_by = $1, decision_reason = $2 WHERE amendment_id = $3', [me(req).id, v.reason, req.recordId]);
    }
    await addLeaseHistory(c, { leaseId: am.lease_id, actorId: me(req).id, type: kind === 'reject' ? 'Amendment rejected' : 'Amendment cancelled',
      summary: kind === 'reject' ? 'An amendment request was rejected.' : 'An amendment request was cancelled.', reason: v.reason });
  });
  await audit({ actorId: me(req).id, action: kind === 'reject' ? 'LEASE_AMENDMENT_REJECTED' : 'LEASE_AMENDMENT_CANCELLED', entityType: 'lease',
                entityId: am.lease_id, ip: req.ip, details: { amendment_id: req.recordId, reason: v.reason } });
  res.json({ ok: true });
}
router.post('/amendments/:id/reject', requireRole(MANAGER), (req, res, next) => decideAmendment(req, res, 'reject').catch(next));
router.post('/amendments/:id/cancel', requireRole(...STAFF), (req, res, next) => decideAmendment(req, res, 'cancel').catch(next));

module.exports = router;
