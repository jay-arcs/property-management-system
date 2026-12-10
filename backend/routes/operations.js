// Maintenance requests/assignments, complaints and inspections. 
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

// title: old requests have no title, so the category is shown instead (has_title says which one it is).
// priority is the real priority and is set by the manager. reported_urgency is only what the tenant feels.
const MAINT_SELECT = `
  SELECT mr.request_id, mr.unit_id, mr.category,
         COALESCE(NULLIF(btrim(mr.title), ''), mr.category) AS title,
         (NULLIF(btrim(mr.title), '') IS NOT NULL) AS has_title,
         mr.priority, mr.reported_urgency, mr.description, mr.status, mr.created_at, mr.completed_at,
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

// The one place that decides who may edit the details of a request.
// Tenant: own request, only while Pending. Manager: until Completed/Cancelled; a reason is needed once work has started.
// Staff: never (they use notes and status). Completed and Cancelled requests are locked for everyone.
function editRule(user, m) {
  if (['Completed', 'Cancelled'].includes(m.status)) return { canEdit: false, reasonRequired: false };
  if (user.role === TENANT) return { canEdit: m.status === 'Pending' && String(m.submitted_by) === String(user.id), reasonRequired: false };
  if (user.role === MANAGER) return { canEdit: true, reasonRequired: m.status === 'In Progress' };
  return { canEdit: false, reasonRequired: false };
}

// Adds one line to the shared history. "db" is a transaction client, so the change and its history are saved together.
async function addHistory(db, { requestId, actorId, type, summary, changes = null, reason = null, tenantVisible = false }) {
  await db.query(
    `INSERT INTO record_history (maintenance_request_id, actor_user_id, event_type, summary, changes, reason, tenant_visible)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [requestId, actorId, type, summary, changes ? JSON.stringify(changes) : null, reason, tenantVisible]);
}

// Tenants get only entries marked tenant_visible, and only the safe fields (never reason or old/new values).
async function loadHistory(user, id) {
  const tenant = user.role === TENANT;
  const r = await pool.query(
    `SELECT rh.history_id, rh.event_type, rh.summary, rh.changes, rh.reason, rh.created_at, rh.actor_user_id,
            u.full_name AS actor_name, ro.name AS actor_role
     FROM record_history rh LEFT JOIN users u ON u.user_id = rh.actor_user_id LEFT JOIN roles ro ON ro.role_id = u.role_id
     WHERE rh.maintenance_request_id = $1 ${tenant ? 'AND rh.tenant_visible' : ''}
     ORDER BY rh.created_at, rh.history_id`, [id]);
  if (!tenant) return r.rows.map(({ actor_user_id, ...x }) => x);
  return r.rows.map((x) => ({
    history_id: x.history_id, event_type: x.event_type, summary: x.summary, created_at: x.created_at,
    actor: String(x.actor_user_id) === String(user.id) ? 'You' : (x.actor_role || 'Staff'),
  }));
}

async function unitInfo(unitId) {
  const r = await pool.query(
    `SELECT b.property_id, un.unit_number FROM units un JOIN buildings b ON b.building_id = un.building_id WHERE un.unit_id = $1`, [unitId]);
  return r.rows[0] || null;
}
async function managerIds(propertyId) {
  const r = await pool.query(
    `SELECT ps.user_id FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
     WHERE ps.property_id = $1 AND r.name = 'Property Manager' AND u.is_active`, [propertyId]);
  return r.rows.map((x) => x.user_id);
}

router.post('/maintenance', requireRole(TENANT, MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      unit_id: { type: 'id', required: true, label: 'Unit' },
      category: { type: 'enum', values: CATEGORIES, required: true, label: 'Category' },
      title: { type: 'text', max: 150, required: true, label: 'Title' },
      priority: { type: 'enum', values: PRIORITIES, label: 'Priority' },
      reported_urgency: { type: 'enum', values: PRIORITIES, label: 'Urgency' },
      description: { type: 'text', max: 2000, required: true, label: 'Description' },
    });
    if (v.title && v.title.length < 3) errors.push('Title must be at least 3 characters.');
    if (errors.length) return bad(res, errors);
    const tenant = me(req).role === TENANT;
    if (tenant) {
      const ok = await pool.query(
        `SELECT 1 FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id WHERE l.unit_id = $1 AND t.user_id = $2 AND l.status = 'Active'`,
        [v.unit_id, me(req).id]);
      if (!ok.rowCount) return res.status(403).json({ error: 'You can only report problems for a unit you currently lease.' });
    } else if (!(await loadVisibleUnit(me(req), v.unit_id))) {
      return notFound(res);
    }
    // A tenant cannot set the real priority: it starts at Normal and the manager decides. The tenant's own feeling is kept separately.
    const priority = tenant ? 'Normal' : (v.priority || 'Normal');
    const urgency = tenant ? (v.reported_urgency || 'Normal') : priority;
    const created = await withTx(async (c) => {
      const r = await c.query(
        `INSERT INTO maintenance_requests (unit_id, submitted_by, category, title, priority, reported_urgency, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING request_id, status`,
        [v.unit_id, me(req).id, v.category, v.title, priority, urgency, v.description]);
      await addHistory(c, { requestId: r.rows[0].request_id, actorId: me(req).id, type: 'Submitted',
        summary: tenant ? 'Request submitted.' : 'Request created by the property manager.', tenantVisible: true });
      return r.rows[0];
    });
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_REQUESTED', entityType: 'maintenance_request', entityId: created.request_id, ip: req.ip });
    if (tenant) {
      const info = await unitInfo(v.unit_id);
      if (info) await notifySafe({ type: 'Maintenance', title: 'New maintenance request',
        body: `${v.category} request "${v.title}" for unit ${info.unit_number} is waiting to be reviewed and assigned.`,
        recipientIds: await managerIds(info.property_id), createdBy: me(req).id });
    }
    res.status(201).json({ data: created });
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
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      const n = params.length;
      where.push(`(COALESCE(NULLIF(btrim(mr.title), ''), mr.category) ILIKE $${n} OR mr.category ILIKE $${n} OR un.unit_number ILIKE $${n}
                   OR su.full_name ILIKE $${n} OR p.name ILIKE $${n} OR b.name ILIKE $${n})`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `${MAINT_SELECT.replace('SELECT mr.request_id', 'SELECT COUNT(*) OVER()::int AS total, mr.request_id')}
       WHERE ${where.join(' AND ')}
       ORDER BY CASE mr.priority WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Normal' THEN 3 ELSE 4 END,
                CASE mr.reported_urgency WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Normal' THEN 3 ELSE 4 END,
                mr.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => ({ ...r, can_edit: editRule(me(req), r).canEdit })), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/maintenance/:id', requireRole(...MAINT_ROLES), async (req, res, next) => {
  try {
    const m = await loadRequest(me(req), req.recordId);
    if (!m) return notFound(res);
    const rule = editRule(me(req), m);
    const base = { ...m, can_edit: rule.canEdit, reason_required: rule.reasonRequired, history: await loadHistory(me(req), req.recordId) };
    if (me(req).role === TENANT) return res.json({ data: base });          // internal work notes are not shown to tenants
    const notes = await pool.query(
      `SELECT n.note_id, n.body, n.created_at, u.full_name AS author FROM maintenance_notes n
       JOIN users u ON u.user_id = n.author_id WHERE n.request_id = $1 ORDER BY n.created_at`, [req.recordId]);
    res.json({ data: { ...base, notes: notes.rows } });
  } catch (e) { next(e); }
});

// Edit the details of a request (see editRule above). The row is locked and re-checked inside the transaction.
router.put('/maintenance/:id', requireRole(TENANT, MANAGER), async (req, res, next) => {
  try {
    const role = me(req).role;
    const { values: v, errors } = validate(req.body, {
      title: { type: 'text', max: 150, required: true, label: 'Title' },
      category: { type: 'enum', values: CATEGORIES, required: true, label: 'Category' },
      description: { type: 'text', max: 2000, required: true, label: 'Description' },
      priority: { type: 'enum', values: PRIORITIES, label: 'Priority' },
      reported_urgency: { type: 'enum', values: PRIORITIES, label: 'Urgency' },
      reason: { type: 'text', max: 500, label: 'Reason' },
    });
    if (v.title && v.title.length < 3) errors.push('Title must be at least 3 characters.');
    if (errors.length) return bad(res, errors);
    const m = await loadRequest(me(req), req.recordId);
    if (!m) return notFound(res);
    if (role === TENANT && v.priority && v.priority !== m.priority) {
      await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip, entityType: 'maintenance_request', entityId: req.recordId,
                    details: { attempted: 'change priority' } });
      return res.status(403).json({ error: 'Only the property manager can change the priority.' });
    }
    const result = await withTx(async (c) => {
      const cur = (await c.query(
        `SELECT request_id, status, title, category, description, priority, reported_urgency
         FROM maintenance_requests WHERE request_id = $1 FOR UPDATE`, [req.recordId])).rows[0];
      if (['Completed', 'Cancelled'].includes(cur.status)) throw httpErr(409, 'Completed or cancelled requests cannot be edited.');
      if (role === TENANT && cur.status !== 'Pending') throw httpErr(409, 'This request has already been picked up and can no longer be edited. Please contact the property manager.');

      const oldTitle = cur.title && cur.title.trim() ? cur.title.trim() : cur.category;     // old requests show their category as the title
      const detail = {};
      if (v.title !== oldTitle) detail.title = { from: oldTitle, to: v.title };
      if (v.category !== cur.category) detail.category = { from: cur.category, to: v.category };
      if (v.description !== cur.description) detail.description = { from: cur.description, to: v.description };
      if (role === TENANT && v.reported_urgency && v.reported_urgency !== cur.reported_urgency) detail.reported_urgency = { from: cur.reported_urgency, to: v.reported_urgency };
      const prio = role === MANAGER && v.priority && v.priority !== cur.priority ? { from: cur.priority, to: v.priority } : null;
      const detailKeys = Object.keys(detail);
      if (!detailKeys.length && !prio) throw httpErr(400, 'Nothing was changed.');
      const needsReason = role === MANAGER && cur.status === 'In Progress' && ['title', 'category', 'description'].some((k) => detail[k]);
      if (needsReason && !v.reason) throw httpErr(400, 'A reason is required to change the title, category or description once the work has started.');

      const sets = [], vals = [];
      const add = (col, val) => { vals.push(val); sets.push(`${col} = $${vals.length}`); };
      if (detail.title) add('title', v.title);
      if (detail.category) add('category', v.category);
      if (detail.description) add('description', v.description);
      if (detail.reported_urgency) add('reported_urgency', v.reported_urgency);
      if (prio) add('priority', v.priority);
      vals.push(req.recordId); const idIdx = vals.length;
      vals.push(cur.status); const stIdx = vals.length;
      const upd = await c.query(`UPDATE maintenance_requests SET ${sets.join(', ')} WHERE request_id = $${idIdx} AND status = $${stIdx}`, vals);
      if (!upd.rowCount) throw httpErr(409, 'The request was changed by someone else. Refresh and try again.');

      const LABEL = { title: 'the title', category: 'the category', description: 'the description', reported_urgency: 'the urgency' };
      const names = detailKeys.map((k) => LABEL[k]);
      if (detailKeys.length) {
        await addHistory(c, { requestId: req.recordId, actorId: me(req).id, type: 'Details edited',
          summary: `Updated ${names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]}.`,
          changes: detail, reason: v.reason || null, tenantVisible: true });
      }
      if (prio) {
        await addHistory(c, { requestId: req.recordId, actorId: me(req).id, type: 'Priority changed',
          summary: `Priority changed from ${prio.from} to ${prio.to}.`, changes: { priority: prio },
          reason: detailKeys.length ? null : (v.reason || null), tenantVisible: true });
      }
      return { fields: [...detailKeys, ...(prio ? ['priority'] : [])] };
    });
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_UPDATED', entityType: 'maintenance_request', entityId: req.recordId, ip: req.ip,
                  details: { fields: result.fields, reason_given: !!v.reason } });
    if (role === MANAGER) {
      await notifySafe({ type: 'Maintenance', title: 'Maintenance request updated',
        body: `The ${m.category} request for unit ${m.unit_number} was updated by the property manager.`,
        recipientIds: [m.submitted_by, m.assigned_to].filter((x) => x && String(x) !== String(me(req).id)), createdBy: me(req).id });
    } else {
      await notifySafe({ type: 'Maintenance', title: 'Maintenance request updated',
        body: `The tenant updated their ${m.category} request for unit ${m.unit_number} while it was waiting for assignment.`,
        recipientIds: await managerIds(m.property_id), createdBy: me(req).id });
    }
    res.json({ ok: true, changed: result.fields });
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
      `SELECT u.full_name FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = $1 AND r.name = 'Maintenance Staff' AND u.is_active`, [v.staff_user_id]);
    if (!staff.rowCount) return bad(res, ['The selected user is not an active maintenance staff member.']);
    if (m.assigned_to && String(m.assigned_to) === String(v.staff_user_id)) return res.status(409).json({ error: 'This request is already assigned to that person.' });
    const out = await withTx(async (c) => {
      const cur = (await c.query('SELECT status FROM maintenance_requests WHERE request_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (!OPEN.includes(cur.status)) throw httpErr(409, 'Completed or cancelled requests cannot be assigned.');
      await c.query('UPDATE maintenance_assignments SET is_current = FALSE WHERE request_id = $1 AND is_current', [req.recordId]);
      await c.query('INSERT INTO maintenance_assignments (request_id, staff_user_id, assigned_by, notes) VALUES ($1,$2,$3,$4)',
        [req.recordId, v.staff_user_id, me(req).id, v.notes]);
      // Work that has already started keeps its status when the job is handed to someone else.
      const newStatus = cur.status === 'In Progress' ? 'In Progress' : 'Assigned';
      await c.query('UPDATE maintenance_requests SET status = $1 WHERE request_id = $2', [newStatus, req.recordId]);
      const again = !!m.assigned_to;
      await addHistory(c, { requestId: req.recordId, actorId: me(req).id, type: again ? 'Reassigned' : 'Assigned',
        summary: again ? 'Request reassigned to another maintenance staff member.' : 'Request assigned to a maintenance staff member.',
        changes: { assigned_to: { from: m.assigned_to_name || null, to: staff.rows[0].full_name } }, reason: v.notes || null, tenantVisible: true });
      return { status: newStatus };
    });
    await audit({ actorId: me(req).id, action: 'MAINTENANCE_ASSIGNED', entityType: 'maintenance_request', entityId: req.recordId, ip: req.ip,
                  details: { staff_user_id: v.staff_user_id } });
    await notifySafe({ type: 'Maintenance', title: 'New maintenance job assigned',
      body: `${m.category} request for unit ${m.unit_number}, ${m.property} (priority ${m.priority}).`,
      recipientIds: [v.staff_user_id], createdBy: me(req).id });
    if (m.assigned_to) await notifySafe({ type: 'Maintenance', title: 'Maintenance job reassigned',
      body: `The ${m.category} request for unit ${m.unit_number} was reassigned to someone else.`, recipientIds: [m.assigned_to], createdBy: me(req).id });
    res.json({ ok: true, status: out.status });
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
    if (me(req).role === MANAGER && v.status === 'Cancelled' && m.status !== 'Pending' && !v.note) {
      return bad(res, ['A reason is required to cancel a request that has already been assigned.']);
    }
    await withTx(async (c) => {
      const r = await c.query(
        `UPDATE maintenance_requests SET status = $1, completed_at = CASE WHEN $2::boolean THEN now() ELSE completed_at END
         WHERE request_id = $3 AND status = $4`, [v.status, v.status === 'Completed', req.recordId, m.status]);
      if (!r.rowCount) throw httpErr(409, 'The request was changed by someone else. Refresh and try again.');
      if (v.note) await c.query('INSERT INTO maintenance_notes (request_id, author_id, body) VALUES ($1,$2,$3)', [req.recordId, me(req).id, v.note]);
      await addHistory(c, { requestId: req.recordId, actorId: me(req).id, type: 'Status changed',
        summary: `Status changed from ${m.status} to ${v.status}.`, changes: { status: { from: m.status, to: v.status } },
        reason: v.status === 'Cancelled' ? (v.note || null) : null, tenantVisible: true });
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
// ---------- inspection history (shared record_history table, column inspection_id; no migration needed) ----------
// Staff only: tenants have no access to inspections. Entries can be added but never changed or deleted (database trigger).
async function addInspectionHistory(db, { inspectionId, actorId, type, summary, changes = null, reason = null }) {
  await db.query(
    `INSERT INTO record_history (inspection_id, actor_user_id, event_type, summary, changes, reason, tenant_visible)
     VALUES ($1,$2,$3,$4,$5,$6,FALSE)`,
    [inspectionId, actorId, type, summary, changes ? JSON.stringify(changes) : null, reason]);
}
async function loadInspectionHistory(id) {
  const r = await pool.query(
    `SELECT rh.history_id, rh.event_type, rh.summary, rh.changes, rh.reason, rh.created_at, u.full_name AS actor_name, ro.name AS actor_role
     FROM record_history rh LEFT JOIN users u ON u.user_id = rh.actor_user_id LEFT JOIN roles ro ON ro.role_id = u.role_id
     WHERE rh.inspection_id = $1 ORDER BY rh.created_at, rh.history_id`, [id]);
  return r.rows;
}
// Who may inspect a unit: any active maintenance staff member, or an active manager assigned to the unit's property.
async function inspectorAllowed(inspectorId, propertyId) {
  const r = await pool.query(
    `SELECT u.full_name FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1 AND u.is_active AND (r.name = 'Maintenance Staff'
       OR (r.name = 'Property Manager' AND EXISTS (SELECT 1 FROM property_staff ps WHERE ps.user_id = u.user_id AND ps.property_id = $2)))`,
    [inspectorId, propertyId]);
  return r.rows[0] || null;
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
    const insp = await inspectorAllowed(v.inspector_id, unit.property_id);
    if (!insp) return bad(res, ['The inspector must be maintenance staff or a manager of this property.']);
    const r = await withTx(async (c) => {
      const ins = await c.query(
        `INSERT INTO inspections (unit_id, inspector_id, scheduled_for, created_by) VALUES ($1,$2,$3,$4) RETURNING inspection_id, status`,
        [v.unit_id, v.inspector_id, v.scheduled_for, me(req).id]);
      await addInspectionHistory(c, { inspectionId: ins.rows[0].inspection_id, actorId: me(req).id, type: 'Scheduled',
        summary: `Inspection scheduled for ${v.scheduled_for}.`, changes: { scheduled_for: { from: null, to: v.scheduled_for }, inspector: { from: null, to: insp.full_name } } });
      return ins;
    });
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
    res.json({ data: { ...i, history: await loadInspectionHistory(req.recordId), can_reschedule: me(req).role === MANAGER && i.status === 'Scheduled' } });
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
    await withTx(async (c) => {
      const r = await c.query(`UPDATE inspections SET status = 'Completed', findings = $1, notes = $2 WHERE inspection_id = $3 AND status = 'Scheduled'`,
        [v.findings, v.notes, req.recordId]);
      if (!r.rowCount) throw httpErr(409, 'Only scheduled inspections can be completed.');
      await addInspectionHistory(c, { inspectionId: req.recordId, actorId: me(req).id, type: 'Completed', summary: 'Inspection completed. The findings are now a permanent record.' });
    });
    await audit({ actorId: me(req).id, action: 'INSPECTION_COMPLETED', entityType: 'inspection', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/inspections/:id/cancel', requireRole(MANAGER), async (req, res, next) => {
  try {
    const i = await loadInspection(me(req), req.recordId);
    if (!i) return notFound(res);
    if (i.status !== 'Scheduled') return res.status(409).json({ error: 'Only scheduled inspections can be cancelled.' });
    const reason = typeof (req.body || {}).reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 1000) : null;
    await withTx(async (c) => {
      const r = await c.query(`UPDATE inspections SET status = 'Cancelled' WHERE inspection_id = $1 AND status = 'Scheduled'`, [req.recordId]);
      if (!r.rowCount) throw httpErr(409, 'Only scheduled inspections can be cancelled.');
      await addInspectionHistory(c, { inspectionId: req.recordId, actorId: me(req).id, type: 'Cancelled', summary: 'Inspection cancelled.', reason });
    });
    await audit({ actorId: me(req).id, action: 'INSPECTION_CANCELLED', entityType: 'inspection', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Reschedule: change the date and/or the inspector of a SCHEDULED inspection (assigned manager; reason required).
// Completed and cancelled inspections stay locked. History keeps old and new date, old and new inspector, the reason
// and who made the change.
router.put('/inspections/:id', requireRole(MANAGER), async (req, res, next) => {
  try {
    const { values: v, errors } = validate(req.body, {
      scheduled_for: { type: 'date', required: true, label: 'Date' },
      inspector_id: { type: 'id', required: true, label: 'Inspector' },
      reason: { type: 'text', max: 1000, required: true, label: 'Reason' },
    });
    if (v.scheduled_for && v.scheduled_for < await dbToday()) errors.push('The inspection date cannot be in the past.');
    if (errors.length) return bad(res, errors);
    const i = await loadInspection(me(req), req.recordId);
    if (!i) return notFound(res);
    const insp = await inspectorAllowed(v.inspector_id, i.property_id);
    if (!insp) return bad(res, ['The inspector must be maintenance staff or a manager of this property.']);
    const out = await withTx(async (c) => {
      const cur = (await c.query(
        `SELECT i.status, i.scheduled_for::text AS scheduled_for, i.inspector_id, u.full_name AS inspector_name
         FROM inspections i JOIN users u ON u.user_id = i.inspector_id WHERE i.inspection_id = $1 FOR UPDATE OF i`, [req.recordId])).rows[0];
      if (cur.status !== 'Scheduled') throw httpErr(409, 'Only scheduled inspections can be rescheduled. Completed and cancelled inspections are locked.');
      const dateChanged = cur.scheduled_for !== v.scheduled_for;
      const inspectorChanged = String(cur.inspector_id) !== String(v.inspector_id);
      if (!dateChanged && !inspectorChanged) throw httpErr(409, 'Nothing changed: choose a different date or inspector.');
      await c.query('UPDATE inspections SET scheduled_for = $1, inspector_id = $2 WHERE inspection_id = $3', [v.scheduled_for, v.inspector_id, req.recordId]);
      const changes = {};
      if (dateChanged) changes.scheduled_for = { from: cur.scheduled_for, to: v.scheduled_for };
      if (inspectorChanged) changes.inspector = { from: cur.inspector_name, to: insp.full_name };
      await addInspectionHistory(c, { inspectionId: req.recordId, actorId: me(req).id, type: 'Rescheduled',
        summary: [dateChanged ? `Date changed to ${v.scheduled_for}.` : null, inspectorChanged ? `Inspector changed to ${insp.full_name}.` : null].filter(Boolean).join(' '),
        changes, reason: v.reason });
      return { cur, dateChanged, inspectorChanged };
    });
    await audit({ actorId: me(req).id, action: 'INSPECTION_RESCHEDULED', entityType: 'inspection', entityId: req.recordId, ip: req.ip,
                  details: { from_date: out.cur.scheduled_for, to_date: v.scheduled_for, from_inspector: String(out.cur.inspector_id), to_inspector: String(v.inspector_id) } });
    // Notices: the (new) inspector always; the previous inspector if replaced; the unit's tenant only if the date changed.
    await notifySafe({ type: 'Inspection', title: `Inspection ${out.inspectorChanged ? 'assigned' : 'rescheduled'}: unit ${i.unit_number}`,
      body: `You are scheduled to inspect unit ${i.unit_number} on ${v.scheduled_for}.`, recipientIds: [v.inspector_id], createdBy: me(req).id });
    if (out.inspectorChanged) await notifySafe({ type: 'Inspection', title: `Inspection reassigned: unit ${i.unit_number}`,
      body: `The inspection of unit ${i.unit_number} on ${out.cur.scheduled_for} was given to another inspector. You no longer need to do it.`,
      recipientIds: [out.cur.inspector_id], createdBy: me(req).id });
    if (out.dateChanged) {
      const tenants = await pool.query(
        `SELECT t.user_id FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id WHERE l.unit_id = $1 AND l.status = 'Active'`, [i.unit_id]);
      await notifySafe({ type: 'Inspection', title: 'Unit inspection rescheduled', body: `The inspection of your unit ${i.unit_number} is now scheduled for ${v.scheduled_for}.`,
        recipientIds: tenants.rows.map((x) => x.user_id), createdBy: me(req).id });
    }
    res.json({ ok: true, date_changed: out.dateChanged, inspector_changed: out.inspectorChanged });
  } catch (e) { next(e); }
});

module.exports = router;
