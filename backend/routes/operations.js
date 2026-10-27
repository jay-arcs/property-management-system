// Maintenance requests/assignments, complaints and inspections. Mounted at /api
const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { notifySafe } = require('../services/notify');
const { requireRole } = require('../middleware/auth');
const { propertyFilter, loadVisibleUnit } = require('../services/access');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const MANAGER = 'Property Manager', STAFFM = 'Maintenance Staff', LEASING = 'Leasing Officer', TENANT = 'Tenant';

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
const dbToday = async () => (await pool.query('SELECT CURRENT_DATE::text AS d')).rows[0].d;
async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

// ======================= MAINTENANCE =======================
const CATEGORIES = ['Plumbing', 'Electrical', 'Appliance', 'Structural', 'Pest', 'Other'];
const PRIORITIES = ['Low', 'Normal', 'High', 'Urgent'];
const MSTATUSES = ['Pending', 'Assigned', 'In Progress', 'Completed', 'Cancelled'];
const OPEN = ['Pending', 'Assigned', 'In Progress'];
const MAINT_ROLES = [TENANT, MANAGER, STAFFM];

const MAINT_SELECT = `
  SELECT mr.request_id, mr.unit_id, mr.category, mr.priority, mr.description, mr.status, mr.created_at, mr.completed_at,
         mr.submitted_by, su.full_name AS submitted_by_name, un.unit_number, b.name AS building,
         p.property_id, p.name AS property, cur.staff_user_id AS assigned_to, au.full_name AS assigned_to_name
  FROM maintenance_requests mr
  JOIN units un ON un.unit_id = mr.unit_id
  JOIN buildings b ON b.building_id = un.building_id
  JOIN properties p ON p.property_id = b.property_id
  JOIN users su ON su.user_id = mr.submitted_by
  LEFT JOIN maintenance_assignments cur ON cur.request_id = mr.request_id AND cur.is_current
  LEFT JOIN users au ON au.user_id = cur.staff_user_id`;

// Tenants: only requests they submitted. Managers: assigned properties. Staff: only requests currently assigned to them.
function maintVisibility(user, idx) {
  if (user.role === TENANT) return { sql: `mr.submitted_by = $${idx}`, params: [user.id] };
  if (user.role === STAFFM) return { sql: `cur.staff_user_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
async function loadRequest(user, id) {
  const v = maintVisibility(user, 2);
  const r = await pool.query(`${MAINT_SELECT} WHERE mr.request_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

router.post('/maintenance', requireRole(TENANT, MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      unit_id: { type: 'id', required: true, label: 'Unit' },
      category: { type: 'enum', values: CATEGORIES, required: true, label: 'Category' },
      priority: { type: 'enum', values: PRIORITIES, label: 'Priority' },
      description: { type: 'text', max: 2000, required: true, label: 'Description' },
    });
    if (errors.length) return bad(res, errors);
    if (me(req).role === TENANT) {
      const ok = await pool.query(
        `SELECT 1 FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id WHERE l.unit_id = $1 AND t.user_id = $2 AND l.status = 'Active'`,
        [v.unit_id, me(req).id]);
      if (!ok.rowCount) return res.status(403).json({ error: 'You can only report problems for a unit you currently lease.' });
    } else if (!(await loadVisibleUnit(me(req), v.unit_id))) {
      return notFound(res);
    }
    const r = await pool.query(
      `INSERT INTO maintenance_requests (unit_id, submitted_by, category, priority, description)
       VALUES ($1,$2,$3,COALESCE($4,'Normal'),$5) RETURNING request_id, status`,
      [v.unit_id, me(req).id, v.category, v.priority, v.description]);
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_REQUESTED', entityType: 'maintenance_request', entityId: r.rows[0].request_id, ip: req.ip });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

// Assignable staff (managers only)
router.get('/maintenance/staff', requireRole(MANAGER), async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT u.user_id, u.full_name, u.email,
         (SELECT COUNT(*) FROM maintenance_assignments ma JOIN maintenance_requests mr ON mr.request_id = ma.request_id
           WHERE ma.staff_user_id = u.user_id AND ma.is_current AND mr.status IN ('Assigned','In Progress'))::int AS open_jobs
       FROM users u JOIN roles r ON r.role_id = u.role_id WHERE r.name = 'Maintenance Staff' AND u.is_active ORDER BY u.full_name`);
    res.json({ data: r.rows });
  } catch (e) { next(e); }
});

router.get('/maintenance', requireRole(...MAINT_ROLES), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = maintVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    if (req.query.status) {
      if (!MSTATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`mr.status = $${params.length}`);
    }
    if (req.query.open === 'true') where.push(`mr.status IN ('Pending','Assigned','In Progress')`);
    if (req.query.priority) {
      if (!PRIORITIES.includes(req.query.priority)) return bad(res, ['Unknown priority.']);
      params.push(req.query.priority); where.push(`mr.priority = $${params.length}`);
    }
    if (req.query.unitId) {
      const id = toId(req.query.unitId); if (!id) return bad(res, ['Invalid unitId.']);
      params.push(id); where.push(`mr.unit_id = $${params.length}`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${MAINT_SELECT.replace('SELECT mr.request_id', 'SELECT COUNT(*) OVER()::int AS total, mr.request_id')}
       WHERE ${where.join(' AND ')}
       ORDER BY CASE mr.priority WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Normal' THEN 3 ELSE 4 END, mr.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/maintenance/:id', requireRole(...MAINT_ROLES), async (req, res, next) => {
  try {
    const m = await loadRequest(me(req), req.recordId);
    if (!m) return notFound(res);
    if (me(req).role === TENANT) return res.json({ data: m });          // internal work notes are not shown to tenants
    const notes = await pool.query(
      `SELECT n.note_id, n.body, n.created_at, u.full_name AS author FROM maintenance_notes n
       JOIN users u ON u.user_id = n.author_id WHERE n.request_id = $1 ORDER BY n.created_at`, [req.recordId]);
    res.json({ data: { ...m, notes: notes.rows } });
  } catch (e) { next(e); }
});

router.post('/maintenance/:id/assign', requireRole(MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      staff_user_id: { type: 'id', required: true, label: 'Staff member' },
      notes: { type: 'text', max: 1000, label: 'Notes' },
    });
    if (errors.length) return bad(res, errors);
    const m = await loadRequest(me(req), req.recordId);
    if (!m) return notFound(res);
    if (!OPEN.includes(m.status)) return res.status(409).json({ error: 'Completed or cancelled requests cannot be assigned.' });
    const staff = await pool.query(
      `SELECT 1 FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = $1 AND r.name = 'Maintenance Staff' AND u.is_active`, [v.staff_user_id]);
    if (!staff.rowCount) return bad(res, ['The selected user is not an active maintenance staff member.']);
    await withTx(async (c) => {
      const cur = (await c.query('SELECT status FROM maintenance_requests WHERE request_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw httpErr(409, 'Completed or cancelled requests cannot be assigned.');
      await c.query('UPDATE maintenance_assignments SET is_current = FALSE WHERE request_id = $1 AND is_current', [req.recordId]);
      await c.query('INSERT INTO maintenance_assignments (request_id, staff_user_id, assigned_by, notes) VALUES ($1,$2,$3,$4)',
        [req.recordId, v.staff_user_id, me(req).id, v.notes]);
      await c.query(`UPDATE maintenance_requests SET status = 'Assigned' WHERE request_id = $1`, [req.recordId]);
    });
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_ASSIGNED', entityType: 'maintenance_request', entityId: req.recordId, ip: req.ip,
                  details: { staff_user_id: v.staff_user_id } });
    await notifySafe({ type: 'Maintenance', title: 'New maintenance job assigned',
      body: `${m.category} request for unit ${m.unit_number}, ${m.property} (priority ${m.priority}).`,
      recipientIds: [v.staff_user_id], createdBy: me(req).id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Who may move a request to which status
const TRANSITIONS = {
  [STAFFM]: { Assigned: ['In Progress'], 'In Progress': ['Completed'] },
  [MANAGER]: { Pending: ['Cancelled'], Assigned: ['Cancelled'], 'In Progress': ['Cancelled'] },
  [TENANT]: { Pending: ['Cancelled'] },
};
router.post('/maintenance/:id/status', requireRole(...MAINT_ROLES), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      status: { type: 'enum', values: MSTATUSES, required: true, label: 'Status' },
      note: { type: 'text', max: 2000, label: 'Note' },
    });
    if (errors.length) return bad(res, errors);
    const m = await loadRequest(me(req), req.recordId);
    if (!m) return notFound(res);
    const map = TRANSITIONS[me(req).role] || {};
    const targets = new Set(Object.values(map).flat());
    if (!targets.has(v.status)) {
      await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip, entityType: 'maintenance_request', entityId: req.recordId,
                    details: { attempted: v.status } });
      return res.status(403).json({ error: 'You do not have permission to set that status.' });
    }
    if (!(map[m.status] || []).includes(v.status)) return res.status(409).json({ error: `A request that is "${m.status}" cannot be changed to "${v.status}".` });
    await withTx(async (c) => {
      const r = await c.query(
        `UPDATE maintenance_requests SET status = $1, completed_at = CASE WHEN $2::boolean THEN now() ELSE completed_at END
         WHERE request_id = $3 AND status = $4`, [v.status, v.status === 'Completed', req.recordId, m.status]);
      if (!r.rowCount) throw httpErr(409, 'The request was changed by someone else. Refresh and try again.');
      if (v.note) await c.query('INSERT INTO maintenance_notes (request_id, author_id, body) VALUES ($1,$2,$3)', [req.recordId, me(req).id, v.note]);
    });
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_STATUS_' + v.status.toUpperCase().replace(' ', '_'), entityType: 'maintenance_request', entityId: req.recordId, ip: req.ip });
    if (['Completed', 'Cancelled'].includes(v.status) && String(m.submitted_by) !== String(me(req).id)) {
      await notifySafe({ type: 'Maintenance', title: `Maintenance request ${v.status.toLowerCase()}`,
        body: `Your ${m.category} request for unit ${m.unit_number} is now ${v.status.toLowerCase()}.`, recipientIds: [m.submitted_by], createdBy: me(req).id });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/maintenance/:id/notes', requireRole(MANAGER, STAFFM), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { body: { type: 'text', max: 2000, required: true, label: 'Note' } });
    if (errors.length) return bad(res, errors);
    const m = await loadRequest(me(req), req.recordId);
    if (!m) return notFound(res);
    if (!OPEN.includes(m.status)) return res.status(409).json({ error: 'Notes cannot be added to a closed request.' });
    await pool.query('INSERT INTO maintenance_notes (request_id, author_id, body) VALUES ($1,$2,$3)', [req.recordId, me(req).id, v.body]);
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_NOTE_ADDED', entityType: 'maintenance_request', entityId: req.recordId, ip: req.ip });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

// ======================= COMPLAINTS =======================
const COMPLAINT_CATEGORIES = ['Noise', 'Neighbor', 'Facilities', 'Billing', 'Staff', 'Other'];
const CSTATUSES = ['Open', 'Under Review', 'Resolved', 'Closed'];
const COMPLAINT_ROLES = [TENANT, MANAGER, LEASING];

const COMPLAINT_SELECT = `
  SELECT c.complaint_id, c.tenant_id, c.unit_id, c.category, c.description, c.status, c.assigned_to, c.resolution,
         c.created_at, c.resolved_at, tu.full_name AS tenant_name, un.unit_number, p.property_id, p.name AS property,
         au.full_name AS assigned_to_name
  FROM complaints c
  JOIN tenants t ON t.tenant_id = c.tenant_id
  JOIN users tu ON tu.user_id = t.user_id
  JOIN units un ON un.unit_id = c.unit_id
  JOIN buildings b ON b.building_id = un.building_id
  JOIN properties p ON p.property_id = b.property_id
  LEFT JOIN users au ON au.user_id = c.assigned_to`;
function complaintVisibility(user, idx) {
  if (user.role === TENANT) return { sql: `t.user_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
async function loadComplaint(user, id) {
  const v = complaintVisibility(user, 2);
  const r = await pool.query(`${COMPLAINT_SELECT} WHERE c.complaint_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

router.post('/complaints', requireRole(TENANT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      unit_id: { type: 'id', label: 'Unit' },
      category: { type: 'enum', values: COMPLAINT_CATEGORIES, required: true, label: 'Category' },
      description: { type: 'text', max: 2000, required: true, label: 'Description' },
    });
    if (errors.length) return bad(res, errors);
    const leases = await pool.query(
      `SELECT t.tenant_id, l.unit_id FROM tenants t JOIN leases l ON l.tenant_id = t.tenant_id AND l.status = 'Active'
       WHERE t.user_id = $1`, [me(req).id]);
    if (!leases.rowCount) return res.status(403).json({ error: 'Only tenants with an active lease can file complaints.' });
    let unitId = v.unit_id;
    if (unitId) {
      if (!leases.rows.some((l) => String(l.unit_id) === String(unitId))) return res.status(403).json({ error: 'You can only file complaints about a unit you currently lease.' });
    } else if (leases.rowCount === 1) unitId = leases.rows[0].unit_id;
    else return bad(res, ['Choose which unit this complaint is about.']);
    const r = await pool.query(
      `INSERT INTO complaints (tenant_id, unit_id, category, description) VALUES ($1,$2,$3,$4) RETURNING complaint_id, status`,
      [leases.rows[0].tenant_id, unitId, v.category, v.description]);
    await audit({ actorId: me(req).id, action: 'COMPLAINT_FILED', entityType: 'complaint', entityId: r.rows[0].complaint_id, ip: req.ip });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.get('/complaints', requireRole(...COMPLAINT_ROLES), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = complaintVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    if (req.query.status) {
      if (!CSTATUSES.includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`c.status = $${params.length}`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${COMPLAINT_SELECT.replace('SELECT c.complaint_id', 'SELECT COUNT(*) OVER()::int AS total, c.complaint_id')}
       WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/complaints/:id', requireRole(...COMPLAINT_ROLES), async (req, res, next) => {
  try {
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    const resp = await pool.query(
      `SELECT r.response_id, r.body, r.created_at, u.full_name AS author FROM complaint_responses r
       JOIN users u ON u.user_id = r.author_id WHERE r.complaint_id = $1 ORDER BY r.created_at`, [req.recordId]);
    res.json({ data: { ...c, responses: resp.rows } });
  } catch (e) { next(e); }
});

// Colleagues a manager may assign this complaint to: managers and leasing officers of the same property
router.get('/complaints/:id/assignees', requireRole(MANAGER), async (req, res, next) => {
  try {
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    const r = await pool.query(
      `SELECT u.user_id, u.full_name, r.name AS role FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
       WHERE ps.property_id = $1 AND u.is_active AND r.name IN ('Property Manager','Leasing Officer') ORDER BY u.full_name`, [c.property_id]);
    res.json({ data: r.rows });
  } catch (e) { next(e); }
});

router.post('/complaints/:id/assign', requireRole(MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { user_id: { type: 'id', required: true, label: 'Assignee' } });
    if (errors.length) return bad(res, errors);
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    if (['Resolved', 'Closed'].includes(c.status)) return res.status(409).json({ error: 'This complaint is already closed.' });
    const ok = await pool.query(
      `SELECT 1 FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
       WHERE ps.user_id = $1 AND ps.property_id = $2 AND u.is_active AND r.name IN ('Property Manager','Leasing Officer')`, [v.user_id, c.property_id]);
    if (!ok.rowCount) return bad(res, ['The assignee must be an active manager or leasing officer of this property.']);
    await pool.query(`UPDATE complaints SET assigned_to = $1, status = 'Under Review' WHERE complaint_id = $2 AND status IN ('Open','Under Review')`, [v.user_id, req.recordId]);
    await audit({ actorId: me(req).id, action: 'COMPLAINT_ASSIGNED', entityType: 'complaint', entityId: req.recordId, ip: req.ip, details: { assignee: v.user_id } });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/complaints/:id/respond', requireRole(MANAGER, LEASING), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { body: { type: 'text', max: 2000, required: true, label: 'Response' } });
    if (errors.length) return bad(res, errors);
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    if (['Resolved', 'Closed'].includes(c.status)) return res.status(409).json({ error: 'This complaint is already closed.' });
    await pool.query('INSERT INTO complaint_responses (complaint_id, author_id, body) VALUES ($1,$2,$3)', [req.recordId, me(req).id, v.body]);
    await pool.query(`UPDATE complaints SET status = 'Under Review' WHERE complaint_id = $1 AND status = 'Open'`, [req.recordId]);
    await audit({ actorId: me(req).id, action: 'COMPLAINT_RESPONDED', entityType: 'complaint', entityId: req.recordId, ip: req.ip });
    const t = await pool.query('SELECT user_id FROM tenants WHERE tenant_id = $1', [c.tenant_id]);
    await notifySafe({ type: 'General', title: 'Update on your complaint', body: `There is a new response to your ${c.category} complaint.`,
      recipientIds: [t.rows[0].user_id], createdBy: me(req).id });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

// Manager, or the officer the complaint is assigned to, may resolve
router.post('/complaints/:id/resolve', requireRole(MANAGER, LEASING), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      status: { type: 'enum', values: ['Resolved', 'Closed'], required: true, label: 'Outcome' },
      resolution: { type: 'text', max: 2000, required: true, label: 'Resolution' },
    });
    if (errors.length) return bad(res, errors);
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    if (me(req).role === LEASING && String(c.assigned_to) !== String(me(req).id)) return res.status(403).json({ error: 'Only the assigned officer or a manager can resolve this complaint.' });
    if (['Resolved', 'Closed'].includes(c.status)) return res.status(409).json({ error: 'This complaint is already closed.' });
    const r = await pool.query(
      `UPDATE complaints SET status = $1, resolution = $2, resolved_at = now() WHERE complaint_id = $3 AND status IN ('Open','Under Review')`,
      [v.status, v.resolution, req.recordId]);
    if (!r.rowCount) return res.status(409).json({ error: 'This complaint is already closed.' });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_' + v.status.toUpperCase(), entityType: 'complaint', entityId: req.recordId, ip: req.ip });
    const t = await pool.query('SELECT user_id FROM tenants WHERE tenant_id = $1', [c.tenant_id]);
    await notifySafe({ type: 'General', title: `Your complaint was ${v.status.toLowerCase()}`, body: v.resolution, recipientIds: [t.rows[0].user_id], createdBy: me(req).id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ======================= INSPECTIONS =======================
const INSPECTION_ROLES = [MANAGER, STAFFM];
const INSPECTION_SELECT = `
  SELECT i.inspection_id, i.unit_id, i.inspector_id, iu.full_name AS inspector_name, i.scheduled_for, i.status,
         i.findings, i.notes, i.created_at, un.unit_number, b.name AS building, p.property_id, p.name AS property
  FROM inspections i
  JOIN units un ON un.unit_id = i.unit_id
  JOIN buildings b ON b.building_id = un.building_id
  JOIN properties p ON p.property_id = b.property_id
  JOIN users iu ON iu.user_id = i.inspector_id`;
function inspectionVisibility(user, idx) {
  if (user.role === STAFFM) return { sql: `i.inspector_id = $${idx}`, params: [user.id] };
  return propertyFilter(user, idx);
}
async function loadInspection(user, id) {
  const v = inspectionVisibility(user, 2);
  const r = await pool.query(`${INSPECTION_SELECT} WHERE i.inspection_id = $1 AND ${v.sql}`, [id, ...v.params]);
  return r.rows[0] || null;
}

router.post('/inspections', requireRole(MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      unit_id: { type: 'id', required: true, label: 'Unit' },
      inspector_id: { type: 'id', required: true, label: 'Inspector' },
      scheduled_for: { type: 'date', required: true, label: 'Date' },
    });
    if (v.scheduled_for && v.scheduled_for < await dbToday()) errors.push('The inspection date cannot be in the past.');
    if (errors.length) return bad(res, errors);
    const unit = await loadVisibleUnit(me(req), v.unit_id);
    if (!unit) return notFound(res);
    const insp = await pool.query(
      `SELECT 1 FROM users u JOIN roles r ON r.role_id = u.role_id
       WHERE u.user_id = $1 AND u.is_active AND (r.name = 'Maintenance Staff'
         OR (r.name = 'Property Manager' AND EXISTS (SELECT 1 FROM property_staff ps WHERE ps.user_id = u.user_id AND ps.property_id = $2)))`,
      [v.inspector_id, unit.property_id]);
    if (!insp.rowCount) return bad(res, ['The inspector must be maintenance staff or a manager of this property.']);
    const r = await pool.query(
      `INSERT INTO inspections (unit_id, inspector_id, scheduled_for, created_by) VALUES ($1,$2,$3,$4) RETURNING inspection_id, status`,
      [v.unit_id, v.inspector_id, v.scheduled_for, me(req).id]);
    await audit({ actorId: me(req).id, action: 'INSPECTION_SCHEDULED', entityType: 'inspection', entityId: r.rows[0].inspection_id, ip: req.ip });
    await notifySafe({ type: 'Inspection', title: `Inspection assigned: unit ${unit.unit_number}`, body: `You are scheduled to inspect unit ${unit.unit_number} on ${v.scheduled_for}.`,
      recipientIds: [v.inspector_id], createdBy: me(req).id });
    const tenants = await pool.query(
      `SELECT t.user_id FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id WHERE l.unit_id = $1 AND l.status = 'Active'`, [v.unit_id]);
    await notifySafe({ type: 'Inspection', title: 'Unit inspection scheduled', body: `An inspection of your unit ${unit.unit_number} is scheduled for ${v.scheduled_for}.`,
      recipientIds: tenants.rows.map((x) => x.user_id), createdBy: me(req).id });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.get('/inspections', requireRole(...INSPECTION_ROLES), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const vis = inspectionVisibility(me(req), 1);
    const params = [...vis.params];
    const where = [vis.sql];
    if (req.query.status) {
      if (!['Scheduled', 'Completed', 'Cancelled'].includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`i.status = $${params.length}`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${INSPECTION_SELECT.replace('SELECT i.inspection_id', 'SELECT COUNT(*) OVER()::int AS total, i.inspection_id')}
       WHERE ${where.join(' AND ')} ORDER BY i.scheduled_for DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/inspections/:id', requireRole(...INSPECTION_ROLES), async (req, res, next) => {
  try {
    const i = await loadInspection(me(req), req.recordId);
    if (!i) return notFound(res);
    res.json({ data: i });
  } catch (e) { next(e); }
});

// Completed inspections become a permanent record
router.post('/inspections/:id/complete', requireRole(...INSPECTION_ROLES), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      findings: { type: 'text', max: 4000, required: true, label: 'Findings' },
      notes: { type: 'text', max: 2000, label: 'Notes' },
    });
    if (errors.length) return bad(res, errors);
    const i = await loadInspection(me(req), req.recordId);
    if (!i) return notFound(res);
    if (i.status !== 'Scheduled') return res.status(409).json({ error: 'Only scheduled inspections can be completed.' });
    const r = await pool.query(`UPDATE inspections SET status = 'Completed', findings = $1, notes = $2 WHERE inspection_id = $3 AND status = 'Scheduled'`,
      [v.findings, v.notes, req.recordId]);
    if (!r.rowCount) return res.status(409).json({ error: 'Only scheduled inspections can be completed.' });
    await audit({ actorId: me(req).id, action: 'INSPECTION_COMPLETED', entityType: 'inspection', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/inspections/:id/cancel', requireRole(MANAGER), async (req, res, next) => {
  try {
    const i = await loadInspection(me(req), req.recordId);
    if (!i) return notFound(res);
    if (i.status !== 'Scheduled') return res.status(409).json({ error: 'Only scheduled inspections can be cancelled.' });
    await pool.query(`UPDATE inspections SET status = 'Cancelled' WHERE inspection_id = $1 AND status = 'Scheduled'`, [req.recordId]);
    await audit({ actorId: me(req).id, action: 'INSPECTION_CANCELLED', entityType: 'inspection', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
