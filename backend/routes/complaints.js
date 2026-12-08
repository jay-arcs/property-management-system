// Complaints. Tenants file, edit (only while Open and unanswered), follow up and withdraw.
// Managers and leasing officers assign, respond and resolve. Mounted at /api BEFORE operations.js,
// so these routes answer first (the older complaints block inside operations.js is no longer reached).
const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { notifySafe } = require('../services/notify');
const { requireRole } = require('../middleware/auth');
const { propertyFilter } = require('../services/access');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const MANAGER = 'Property Manager', LEASING = 'Leasing Officer', TENANT = 'Tenant';
const CATEGORIES = ['Noise', 'Neighbor', 'Facilities', 'Billing', 'Staff', 'Other'];
const CSTATUSES = ['Open', 'Under Review', 'Resolved', 'Closed', 'Withdrawn'];
const OPEN = ['Open', 'Under Review'];
const COMPLAINT_ROLES = [TENANT, MANAGER, LEASING];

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
const closedError = (status) => httpErr(409, status === 'Withdrawn' ? 'This complaint was withdrawn by the tenant.' : 'This complaint is already closed.');
async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

// title: old complaints have none, so the category is shown instead.
const COMPLAINT_SELECT = `
  SELECT c.complaint_id, c.tenant_id, c.unit_id, c.category,
         COALESCE(NULLIF(btrim(c.title), ''), c.category) AS title,
         c.description, c.status, c.assigned_to, c.resolution, c.created_at, c.resolved_at, c.withdrawn_at, c.withdrawal_reason,
         tu.full_name AS tenant_name, un.unit_number, p.property_id, p.name AS property, au.full_name AS assigned_to_name,
         (SELECT COUNT(*) FROM complaint_responses cr WHERE cr.complaint_id = c.complaint_id)::int AS response_count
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
async function managerIds(propertyId) {
  const r = await pool.query(
    `SELECT ps.user_id FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
     WHERE ps.property_id = $1 AND r.name = 'Property Manager' AND u.is_active`, [propertyId]);
  return r.rows.map((x) => x.user_id);
}
// Who wrote the newest response? Used for the follow-up rules.
async function lastResponseRole(db, id) {
  const r = await db.query(
    `SELECT ro.name AS role FROM complaint_responses cr JOIN users u ON u.user_id = cr.author_id JOIN roles ro ON ro.role_id = u.role_id
     WHERE cr.complaint_id = $1 ORDER BY cr.created_at DESC, cr.response_id DESC LIMIT 1`, [id]);
  return r.rows[0] ? r.rows[0].role : null;
}

// ---------- shared history (table record_history, created by migration 008) ----------
async function addHistory(db, { complaintId, actorId, type, summary, changes = null, reason = null, tenantVisible = false }) {
  await db.query(
    `INSERT INTO record_history (complaint_id, actor_user_id, event_type, summary, changes, reason, tenant_visible)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [complaintId, actorId, type, summary, changes ? JSON.stringify(changes) : null, reason, tenantVisible]);
}
// Tenants get only entries marked tenant_visible, and only the safe fields (never reason or old/new values).
async function loadHistory(user, id) {
  const tenant = user.role === TENANT;
  const r = await pool.query(
    `SELECT rh.history_id, rh.event_type, rh.summary, rh.changes, rh.reason, rh.created_at, rh.actor_user_id,
            u.full_name AS actor_name, ro.name AS actor_role
     FROM record_history rh LEFT JOIN users u ON u.user_id = rh.actor_user_id LEFT JOIN roles ro ON ro.role_id = u.role_id
     WHERE rh.complaint_id = $1 ${tenant ? 'AND rh.tenant_visible' : ''}
     ORDER BY rh.created_at, rh.history_id`, [id]);
  if (!tenant) return r.rows.map(({ actor_user_id, ...x }) => x);
  return r.rows.map((x) => ({
    history_id: x.history_id, event_type: x.event_type, summary: x.summary, created_at: x.created_at,
    actor: String(x.actor_user_id) === String(user.id) ? 'You' : (x.actor_role || 'Staff'),
  }));
}
const canEdit = (user, c) => user.role === TENANT && c.status === 'Open' && c.response_count === 0;

// ======================= FILE =======================
router.post('/complaints', requireRole(TENANT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      unit_id: { type: 'id', label: 'Unit' },
      category: { type: 'enum', values: CATEGORIES, required: true, label: 'Category' },
      title: { type: 'text', max: 150, required: true, label: 'Title' },
      description: { type: 'text', max: 2000, required: true, label: 'Description' },
    });
    if (v.title && v.title.length < 3) errors.push('Title must be at least 3 characters.');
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
    const created = await withTx(async (c) => {
      const r = await c.query(
        `INSERT INTO complaints (tenant_id, unit_id, category, title, description) VALUES ($1,$2,$3,$4,$5) RETURNING complaint_id, status`,
        [leases.rows[0].tenant_id, unitId, v.category, v.title, v.description]);
      await addHistory(c, { complaintId: r.rows[0].complaint_id, actorId: me(req).id, type: 'Submitted', summary: 'Complaint submitted.', tenantVisible: true });
      return r.rows[0];
    });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_FILED', entityType: 'complaint', entityId: created.complaint_id, ip: req.ip });
    res.status(201).json({ data: created });
  } catch (e) { next(e); }
});

// ======================= LIST AND DETAIL =======================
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
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      const n = params.length;
      where.push(`(COALESCE(NULLIF(btrim(c.title), ''), c.category) ILIKE $${n} OR c.category ILIKE $${n} OR un.unit_number ILIKE $${n}
                   OR tu.full_name ILIKE $${n} OR p.name ILIKE $${n})`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${COMPLAINT_SELECT.replace('SELECT c.complaint_id', 'SELECT COUNT(*) OVER()::int AS total, c.complaint_id')}
       WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => ({ ...r, can_edit: canEdit(me(req), r) })), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/complaints/:id', requireRole(...COMPLAINT_ROLES), async (req, res, next) => {
  try {
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    const resp = await pool.query(
      `SELECT r.response_id, r.body, r.created_at, u.full_name AS author, ro.name AS author_role FROM complaint_responses r
       JOIN users u ON u.user_id = r.author_id JOIN roles ro ON ro.role_id = u.role_id
       WHERE r.complaint_id = $1 ORDER BY r.created_at, r.response_id`, [req.recordId]);
    const tenant = me(req).role === TENANT, open = OPEN.includes(c.status);
    const lastRole = await lastResponseRole(pool, req.recordId);
    res.json({ data: { ...c, responses: resp.rows, history: await loadHistory(me(req), req.recordId),
      can_edit: canEdit(me(req), c), can_withdraw: tenant && open, can_follow_up: tenant && open && !!lastRole && lastRole !== TENANT } });
  } catch (e) { next(e); }
});

// ======================= TENANT: EDIT, FOLLOW UP, WITHDRAW =======================
// Edit: own complaint, only while Open and nobody has responded. The row is locked and re-checked inside the transaction.
router.put('/complaints/:id', requireRole(TENANT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      category: { type: 'enum', values: CATEGORIES, required: true, label: 'Category' },
      title: { type: 'text', max: 150, required: true, label: 'Title' },
      description: { type: 'text', max: 2000, required: true, label: 'Description' },
    });
    if (v.title && v.title.length < 3) errors.push('Title must be at least 3 characters.');
    if (errors.length) return bad(res, errors);
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    const changed = await withTx(async (cx) => {
      const cur = (await cx.query('SELECT status, title, category, description FROM complaints WHERE complaint_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.status !== 'Open') throw httpErr(409, OPEN.includes(cur.status) ? 'Staff are already reviewing this complaint, so it can no longer be edited. You can send a follow-up message instead.' : closedError(cur.status).message);
      const n = (await cx.query('SELECT COUNT(*)::int AS n FROM complaint_responses WHERE complaint_id = $1', [req.recordId])).rows[0].n;
      if (n > 0) throw httpErr(409, 'This complaint already has a response and can no longer be edited. You can send a follow-up message instead.');
      const oldTitle = cur.title && cur.title.trim() ? cur.title.trim() : cur.category;      // old complaints show their category as the title
      const detail = {};
      if (v.title !== oldTitle) detail.title = { from: oldTitle, to: v.title };
      if (v.category !== cur.category) detail.category = { from: cur.category, to: v.category };
      if (v.description !== cur.description) detail.description = { from: cur.description, to: v.description };
      const keys = Object.keys(detail);
      if (!keys.length) throw httpErr(400, 'Nothing was changed.');
      await cx.query(`UPDATE complaints SET title = $1, category = $2, description = $3 WHERE complaint_id = $4 AND status = 'Open'`,
        [v.title, v.category, v.description, req.recordId]);
      const LABEL = { title: 'the title', category: 'the category', description: 'the description' };
      const names = keys.map((k) => LABEL[k]);
      await addHistory(cx, { complaintId: req.recordId, actorId: me(req).id, type: 'Details edited',
        summary: `Updated ${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]}.`, changes: detail, tenantVisible: true });
      return keys;
    });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_UPDATED', entityType: 'complaint', entityId: req.recordId, ip: req.ip, details: { fields: changed } });
    await notifySafe({ type: 'General', title: 'Complaint updated by the tenant',
      body: `A ${v.category} complaint for unit ${c.unit_number} was updated while it was waiting for a response.`,
      recipientIds: await managerIds(c.property_id), createdBy: me(req).id });
    res.json({ ok: true, changed });
  } catch (e) { next(e); }
});

// Follow-up: a new message. The original complaint is never changed. Needs a staff response first, and not twice in a row.
router.post('/complaints/:id/follow-up', requireRole(TENANT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { body: { type: 'text', max: 2000, required: true, label: 'Message' } });
    if (errors.length) return bad(res, errors);
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    await withTx(async (cx) => {
      const cur = (await cx.query('SELECT status FROM complaints WHERE complaint_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw closedError(cur.status);
      const role = await lastResponseRole(cx, req.recordId);
      if (!role) throw httpErr(409, 'You can send a follow-up after staff have responded.');
      if (role === TENANT) throw httpErr(409, 'Please wait for a staff response before sending another follow-up.');
      await cx.query('INSERT INTO complaint_responses (complaint_id, author_id, body) VALUES ($1,$2,$3)', [req.recordId, me(req).id, v.body]);
      await addHistory(cx, { complaintId: req.recordId, actorId: me(req).id, type: 'Follow-up added', summary: 'Tenant sent a follow-up message.', tenantVisible: true });
    });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_FOLLOW_UP', entityType: 'complaint', entityId: req.recordId, ip: req.ip });
    await notifySafe({ type: 'General', title: 'Tenant follow-up on a complaint',
      body: `The tenant sent a follow-up on the ${c.category} complaint for unit ${c.unit_number}.`,
      recipientIds: c.assigned_to ? [c.assigned_to] : await managerIds(c.property_id), createdBy: me(req).id });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/complaints/:id/withdraw', requireRole(TENANT), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, { reason: { type: 'text', max: 1000, required: true, label: 'Reason' } });
    if (errors.length) return bad(res, errors);
    const c = await loadComplaint(me(req), req.recordId);
    if (!c) return notFound(res);
    await withTx(async (cx) => {
      const cur = (await cx.query('SELECT status FROM complaints WHERE complaint_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw closedError(cur.status);
      await cx.query(`UPDATE complaints SET status = 'Withdrawn', withdrawn_at = now(), withdrawal_reason = $1 WHERE complaint_id = $2 AND status IN ('Open','Under Review')`,
        [v.reason, req.recordId]);
      await addHistory(cx, { complaintId: req.recordId, actorId: me(req).id, type: 'Withdrawn', summary: 'Tenant withdrew the complaint.',
        changes: { status: { from: cur.status, to: 'Withdrawn' } }, reason: v.reason, tenantVisible: true });
    });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_WITHDRAWN', entityType: 'complaint', entityId: req.recordId, ip: req.ip });
    const who = [...new Set([...(c.assigned_to ? [c.assigned_to] : []), ...(await managerIds(c.property_id))].map(String))];
    await notifySafe({ type: 'General', title: 'Complaint withdrawn by the tenant',
      body: `The tenant withdrew the ${c.category} complaint for unit ${c.unit_number}.`, recipientIds: who, createdBy: me(req).id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ======================= STAFF: ASSIGN, RESPOND, RESOLVE =======================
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
    if (!OPEN.includes(c.status)) throw closedError(c.status);
    const ok = await pool.query(
      `SELECT u.full_name FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
       WHERE ps.user_id = $1 AND ps.property_id = $2 AND u.is_active AND r.name IN ('Property Manager','Leasing Officer')`, [v.user_id, c.property_id]);
    if (!ok.rowCount) return bad(res, ['The assignee must be an active manager or leasing officer of this property.']);
    await withTx(async (cx) => {
      const cur = (await cx.query('SELECT status FROM complaints WHERE complaint_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw closedError(cur.status);
      await cx.query(`UPDATE complaints SET assigned_to = $1, status = 'Under Review' WHERE complaint_id = $2`, [v.user_id, req.recordId]);
      await addHistory(cx, { complaintId: req.recordId, actorId: me(req).id, type: c.assigned_to ? 'Reassigned' : 'Assigned',
        summary: c.assigned_to ? 'Complaint reassigned to another staff member.' : 'Complaint assigned to a staff member.',
        changes: { assigned_to: { from: c.assigned_to_name || null, to: ok.rows[0].full_name } }, tenantVisible: true });
    });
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
    if (!OPEN.includes(c.status)) throw closedError(c.status);
    await withTx(async (cx) => {
      // Locking the row means a tenant edit and a staff response cannot happen at the same moment.
      const cur = (await cx.query('SELECT status FROM complaints WHERE complaint_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw closedError(cur.status);
      await cx.query('INSERT INTO complaint_responses (complaint_id, author_id, body) VALUES ($1,$2,$3)', [req.recordId, me(req).id, v.body]);
      await cx.query(`UPDATE complaints SET status = 'Under Review' WHERE complaint_id = $1 AND status = 'Open'`, [req.recordId]);
      await addHistory(cx, { complaintId: req.recordId, actorId: me(req).id, type: 'Staff responded', summary: 'Staff responded to the complaint.', tenantVisible: true });
    });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_RESPONDED', entityType: 'complaint', entityId: req.recordId, ip: req.ip });
    const t = await pool.query('SELECT user_id FROM tenants WHERE tenant_id = $1', [c.tenant_id]);
    await notifySafe({ type: 'General', title: 'Update on your complaint', body: `There is a new response to your ${c.category} complaint.`,
      recipientIds: [t.rows[0].user_id], createdBy: me(req).id });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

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
    if (!OPEN.includes(c.status)) throw closedError(c.status);
    await withTx(async (cx) => {
      const cur = (await cx.query('SELECT status FROM complaints WHERE complaint_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw closedError(cur.status);
      await cx.query(`UPDATE complaints SET status = $1, resolution = $2, resolved_at = now() WHERE complaint_id = $3`, [v.status, v.resolution, req.recordId]);
      await addHistory(cx, { complaintId: req.recordId, actorId: me(req).id, type: 'Status changed',
        summary: v.status === 'Resolved' ? 'Complaint resolved.' : 'Complaint closed without action.',
        changes: { status: { from: cur.status, to: v.status } }, tenantVisible: true });
    });
    await audit({ actorId: me(req).id, action: 'COMPLAINT_' + v.status.toUpperCase(), entityType: 'complaint', entityId: req.recordId, ip: req.ip });
    const t = await pool.query('SELECT user_id FROM tenants WHERE tenant_id = $1', [c.tenant_id]);
    await notifySafe({ type: 'General', title: `Your complaint was ${v.status.toLowerCase()}`, body: v.resolution, recipientIds: [t.rows[0].user_id], createdBy: me(req).id });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
