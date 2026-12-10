// Properties, buildings and units.
const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { notifySafe } = require('../services/notify');
const { requireRole } = require('../middleware/auth');
const access = require('../services/access');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const READERS = ['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const MANAGER = 'Property Manager';
const ADMIN = 'Administrator';
const PROPERTY_TYPES = ['Apartment', 'Condominium', 'Commercial', 'Mixed-Use'];
const UNIT_TYPES = ['Studio', '1BR', '2BR', '3BR', 'Commercial', 'Other'];
const MANUAL_STATUSES = ['Available', 'Reserved', 'Under Maintenance'];

router.param('id', (req, res, next, val) => {
  const n = toId(val);
  if (!n) return res.status(400).json({ error: 'Invalid id.' });
  req.recordId = n;
  next();
});

const me = (req) => req.session.user;
const bad = (res, errors) => res.status(400).json({ error: 'Validation failed.', details: errors });
async function withTx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
const httpErr = (status, msg) => Object.assign(new Error(msg), { status });


// Write gate: assigned Property Manager only (buildings and units). With allowAdmin, the Administrator may also pass
// (editing a property's own details). Users who cannot even see the property get 404 (no existence leak).
async function gateWrite(req, res, propertyId, { allowAdmin = false } = {}) {
  if (allowAdmin && me(req).role === ADMIN && (await access.loadVisibleProperty(me(req), propertyId))) return true;
  if (await access.canWriteProperty(me(req), propertyId)) return true;
  const visible = await access.loadVisibleProperty(me(req), propertyId);
  await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip,
                entityType: 'property', entityId: propertyId, details: { method: req.method, path: req.originalUrl } });
  res.status(visible ? 403 : 404).json({ error: visible ? 'You do not have permission to do that.' : 'Not found.' });
  return false;
}

// What still holds a property or unit, so it cannot be archived (P2). Looks at EVERY unit of the property, including
// units that are already archived and records the screens do not show, so nothing in progress is left behind.
//   leases:       Draft, Pending Approval or Active
//   applications: Pending, Under Review, or Approved without a started lease (Active, Expired or Terminated)
// Returns a list of plain-English reasons; empty = archiving is allowed. Pass a client to run inside a transaction.
async function archiveBlockers(db, where, id) {
  const unitIds = where === 'property'
    ? 'SELECT u.unit_id FROM units u JOIN buildings b ON b.building_id = u.building_id WHERE b.property_id = $1'
    : 'SELECT $1::bigint';
  const r = await db.query(
    `SELECT
       (SELECT COUNT(*) FROM leases l WHERE l.unit_id IN (${unitIds}) AND l.status = 'Active')::int AS active,
       (SELECT COUNT(*) FROM leases l WHERE l.unit_id IN (${unitIds}) AND l.status IN ('Draft','Pending Approval'))::int AS in_progress,
       (SELECT COUNT(*) FROM rental_applications a WHERE a.unit_id IN (${unitIds})
          AND (a.status IN ('Pending','Under Review') OR (a.status = 'Approved' AND NOT EXISTS (
               SELECT 1 FROM leases l2 WHERE l2.application_id = a.application_id AND l2.status IN ('Active','Expired','Terminated')))))::int AS apps`, [id]);
  const { active, in_progress: draft, apps } = r.rows[0];
  const out = [];
  if (active) out.push(`${active} active lease${active === 1 ? '' : 's'}`);
  if (draft) out.push(`${draft} lease${draft === 1 ? '' : 's'} in draft or waiting for approval`);
  if (apps) out.push(`${apps} open or approved application${apps === 1 ? '' : 's'}`);
  return out;
}
const blockedMsg = (what, reasons) => `This ${what} cannot be archived yet: ${reasons.join(', ')}. Finish, cancel or terminate them first.`;

// ---------------- PROPERTIES ----------------
const propertyRules = {
  name: { type: 'text', max: 150, required: true, label: 'Name' },
  address_line: { type: 'text', max: 255, required: true, label: 'Address' },
  city: { type: 'text', max: 100, required: true, label: 'City' },
  property_type: { type: 'enum', values: PROPERTY_TYPES, required: true, label: 'Property type' },
  description: { type: 'text', max: 2000, label: 'Description' },
};

// Ownership is decided by the Administrator only: when creating a property, or later on the Property access page
// (PUT /api/admin/properties/:id/owner). An edit that tries to SET or CHANGE the owner is refused and audited, never
// silently ignored. Repeating the current owner unchanged (older versions of the edit form did this) is allowed.
async function refuseOwnerChange(req, res) {
  if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, 'owner_user_id')) return false;
  const norm = (x) => (x === null || x === undefined || x === '' ? null : String(x));
  const cur = await pool.query('SELECT owner_user_id FROM properties WHERE property_id = $1', [req.recordId]);
  if (cur.rows[0] && norm(cur.rows[0].owner_user_id) === norm(req.body.owner_user_id)) return false;
  await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip, entityType: 'property',
                entityId: req.recordId, details: { method: req.method, path: req.originalUrl, field: 'owner_user_id' } });
  res.status(403).json({ error: me(req).role === ADMIN
    ? 'Change the owner on the Property access page.'
    : 'Only the Administrator can set or change the owner of a property.' });
  return true;
}
// Active account with the given role, or null.
async function activeUserWithRole(id, role) {
  const r = await pool.query(
    `SELECT u.user_id, u.full_name FROM users u JOIN roles r ON r.role_id = u.role_id WHERE u.user_id = $1 AND u.is_active AND r.name = $2`, [id, role]);
  return r.rows[0] || null;
}

router.get('/properties', requireRole(...READERS), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const f = access.propertyFilter(me(req), 1);
    const params = [...f.params];
    const where = [f.sql, req.query.archived === 'true' ? 'p.archived_at IS NOT NULL' : 'p.archived_at IS NULL'];
    if (req.query.type) {
      if (!PROPERTY_TYPES.includes(req.query.type)) return bad(res, ['Unknown property type.']);
      params.push(req.query.type); where.push(`p.property_type = $${params.length}`);
    }
    if (req.query.search) {
      params.push('%' + String(req.query.search).slice(0, 100) + '%');
      where.push(`(p.name ILIKE $${params.length} OR p.address_line ILIKE $${params.length} OR p.city ILIKE $${params.length})`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT p.property_id, p.name, p.address_line, p.city, p.property_type, p.description, p.owner_user_id, p.archived_at,
         (SELECT COUNT(*) FROM buildings b WHERE b.property_id = p.property_id AND b.archived_at IS NULL)::int AS buildings,
         (SELECT COUNT(*) FROM v_unit_occupancy o JOIN buildings b ON b.building_id = o.building_id
            WHERE b.property_id = p.property_id)::int AS units,
         (SELECT COUNT(*) FROM v_unit_occupancy o JOIN buildings b ON b.building_id = o.building_id
            WHERE b.property_id = p.property_id AND o.effective_status = 'Occupied')::int AS occupied_units,
         COUNT(*) OVER()::int AS total
       FROM properties p WHERE ${where.join(' AND ')}
       ORDER BY p.name LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

router.get('/properties/:id', requireRole(...READERS), async (req, res, next) => {
  try {
    const p = await access.loadVisibleProperty(me(req), req.recordId);
    if (!p) return res.status(404).json({ error: 'Not found.' });
    // The owner's name only (no email or other account details), for "Owner: ..." on the property page.
    const o = p.owner_user_id ? await pool.query('SELECT full_name FROM users WHERE user_id = $1', [p.owner_user_id]) : null;
    res.json({ data: { ...p, owner_name: o && o.rows[0] ? o.rows[0].full_name : null } });
  } catch (e) { next(e); }
});

// Only the Administrator adds properties to the company's portfolio (decision P1b, 2026-12-10). The owner and a
// first manager can be chosen at the same time; both are optional and can also be set later on the Property access page.
// Without an active manager the property is not open for applications (see access.openForApplicationsSql).
router.post('/properties', requireRole(ADMIN), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { values: v, errors } = validate(req.body, {
      ...propertyRules,
      owner_user_id: { type: 'id', label: 'Owner' },
      manager_user_id: { type: 'id', label: 'Manager' },
    });
    if (errors.length) return bad(res, errors);
    const owner = v.owner_user_id ? await activeUserWithRole(v.owner_user_id, 'Property Owner') : null;
    if (v.owner_user_id && !owner) return bad(res, ['The owner must be an active Property Owner account.']);
    const manager = v.manager_user_id ? await activeUserWithRole(v.manager_user_id, MANAGER) : null;
    if (v.manager_user_id && !manager) return bad(res, ['The manager must be an active Property Manager account.']);
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO properties (name, address_line, city, property_type, description, owner_user_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [v.name, v.address_line, v.city, v.property_type, v.description, owner ? owner.user_id : null]);
    const p = ins.rows[0];
    if (manager) await client.query('INSERT INTO property_staff (user_id, property_id) VALUES ($1,$2)', [manager.user_id, p.property_id]);
    await client.query('COMMIT');
    await audit({ actorId: me(req).id, action: 'PROPERTY_CREATED', entityType: 'property', entityId: p.property_id, ip: req.ip,
                  details: { owner_user_id: owner ? String(owner.user_id) : null } });
    if (manager) await audit({ actorId: me(req).id, action: 'PROPERTY_STAFF_ASSIGNED', entityType: 'property', entityId: p.property_id, ip: req.ip, details: { user_id: manager.user_id } });
    // Same wording as the Property access page: the property's name and city only.
    if (owner) await notifySafe({ type: 'General', title: 'You were added as a property owner',
      body: `An administrator recorded you as the owner of ${p.name}, ${p.city}. You can view it under Properties.`, recipientIds: [owner.user_id], createdBy: me(req).id });
    res.status(201).json({ data: p });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); next(e); }
  finally { client.release(); }
});

// The property's own details: the Administrator, or a Property Manager assigned to it.
router.put('/properties/:id', requireRole(ADMIN, MANAGER), async (req, res, next) => {
  try {
    if (!(await gateWrite(req, res, req.recordId, { allowAdmin: true }))) return;
    if (await refuseOwnerChange(req, res)) return;
    const { values: v, errors } = validate(req.body, propertyRules);
    if (errors.length) return bad(res, errors);
    // The owner is never touched here (it used to be overwritten, and cleared when the field was left out).
    const r = await pool.query(
      `UPDATE properties SET name=$1, address_line=$2, city=$3, property_type=$4, description=$5, updated_at=now()
       WHERE property_id=$6 AND archived_at IS NULL RETURNING *`,
      [v.name, v.address_line, v.city, v.property_type, v.description, req.recordId]);
    if (!r.rows[0]) return res.status(409).json({ error: 'Archived properties cannot be edited.' });
    await audit({ actorId: me(req).id, action: 'PROPERTY_UPDATED', entityType: 'property', entityId: req.recordId, ip: req.ip });
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

// Taking a property out of the portfolio is the Administrator's decision (P1b). Managers still archive units.
router.post('/properties/:id/archive', requireRole(ADMIN), async (req, res, next) => {
  try {
    if (!(await access.loadVisibleProperty(me(req), req.recordId))) return res.status(404).json({ error: 'Not found.' });
    await withTx(async (c) => {
      // Same property row lock as application submission (leasing.js): no new application can slip in meanwhile.
      const p = (await c.query('SELECT archived_at FROM properties WHERE property_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (p.archived_at) throw httpErr(409, 'This property is already archived.');
      const reasons = await archiveBlockers(c, 'property', req.recordId);
      if (reasons.length) throw httpErr(409, blockedMsg('property', reasons));
      await c.query('UPDATE properties SET archived_at = now(), updated_at = now() WHERE property_id = $1', [req.recordId]);
    });
    await audit({ actorId: me(req).id, action: 'PROPERTY_ARCHIVED', entityType: 'property', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Bring an archived property back (Administrator, like archiving). Owner and staff assignments were kept, so it is open
// for applications again only if it still has an active manager. Units keep their own archived state and status flags,
// and the held-unit rules still apply, so nothing becomes available that a lease or application still holds.
router.post('/properties/:id/restore', requireRole(ADMIN), async (req, res, next) => {
  try {
    const r = await pool.query('UPDATE properties SET archived_at = NULL, updated_at = now() WHERE property_id = $1 AND archived_at IS NOT NULL RETURNING property_id', [req.recordId]);
    if (!r.rowCount) {
      const exists = await pool.query('SELECT 1 FROM properties WHERE property_id = $1', [req.recordId]);
      return exists.rowCount ? res.status(409).json({ error: 'This property is not archived.' }) : res.status(404).json({ error: 'Not found.' });
    }
    await audit({ actorId: me(req).id, action: 'PROPERTY_RESTORED', entityType: 'property', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---------------- BUILDINGS ----------------
const buildingRules = {
  name: { type: 'text', max: 100, required: true, label: 'Building name' },
  floors: { type: 'int', min: 1, max: 200, label: 'Floors' },
};

router.get('/properties/:id/buildings', requireRole(...READERS), async (req, res, next) => {
  try {
    if (!(await access.loadVisibleProperty(me(req), req.recordId))) return res.status(404).json({ error: 'Not found.' });
    const { rows } = await pool.query(
      `SELECT b.building_id, b.name, b.floors,
         (SELECT COUNT(*) FROM units u WHERE u.building_id = b.building_id AND u.archived_at IS NULL)::int AS units
       FROM buildings b WHERE b.property_id = $1 AND b.archived_at IS NULL ORDER BY b.name`, [req.recordId]);
    res.json({ data: rows });
  } catch (e) { next(e); }
});

router.post('/properties/:id/buildings', requireRole(MANAGER), async (req, res, next) => {
  try {
    if (!(await gateWrite(req, res, req.recordId))) return;
    const { values: v, errors } = validate(req.body, buildingRules);
    if (errors.length) return bad(res, errors);
    const prop = await pool.query('SELECT archived_at FROM properties WHERE property_id = $1', [req.recordId]);
    if (prop.rows[0].archived_at) return res.status(409).json({ error: 'Cannot add buildings to an archived property.' });
    const r = await pool.query('INSERT INTO buildings (property_id, name, floors) VALUES ($1,$2,$3) RETURNING *', [req.recordId, v.name, v.floors]);
    await audit({ actorId: me(req).id, action: 'BUILDING_CREATED', entityType: 'building', entityId: r.rows[0].building_id, ip: req.ip });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.put('/buildings/:id', requireRole(MANAGER), async (req, res, next) => {
  try {
    const b = await access.loadVisibleBuilding(me(req), req.recordId);
    if (!b) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, b.property_id))) return;
    const { values: v, errors } = validate(req.body, buildingRules);
    if (errors.length) return bad(res, errors);
    const r = await pool.query('UPDATE buildings SET name=$1, floors=$2 WHERE building_id=$3 AND archived_at IS NULL RETURNING *', [v.name, v.floors, req.recordId]);
    if (!r.rows[0]) return res.status(409).json({ error: 'Archived buildings cannot be edited.' });
    await audit({ actorId: me(req).id, action: 'BUILDING_UPDATED', entityType: 'building', entityId: req.recordId, ip: req.ip });
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

// ---------------- UNITS ----------------
const unitRules = {
  unit_number: { type: 'text', max: 20, required: true, label: 'Unit number' },
  unit_type: { type: 'enum', values: UNIT_TYPES, required: true, label: 'Unit type' },
  rental_rate: { type: 'money', required: true, label: 'Rental rate' },
  floor_area_sqm: { type: 'money', label: 'Floor area' },
  manual_status: { type: 'enum', values: MANUAL_STATUSES, label: 'Status flag' },
};

router.get('/buildings/:id/units', requireRole(...READERS), async (req, res, next) => {
  try {
    if (!(await access.loadVisibleBuilding(me(req), req.recordId))) return res.status(404).json({ error: 'Not found.' });
    const { rows } = await pool.query(
      `SELECT u.unit_id, u.unit_number, u.unit_type, u.floor_area_sqm, u.rental_rate, u.manual_status, o.effective_status
       FROM units u JOIN v_unit_occupancy o ON o.unit_id = u.unit_id
       WHERE u.building_id = $1 ORDER BY u.unit_number`, [req.recordId]);
    res.json({ data: rows });
  } catch (e) { next(e); }
});

router.post('/buildings/:id/units', requireRole(MANAGER), async (req, res, next) => {
  try {
    const b = await access.loadVisibleBuilding(me(req), req.recordId);
    if (!b) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, b.property_id))) return;
    if (b.archived_at || b.property_archived_at) return res.status(409).json({ error: 'Cannot add units to an archived building or property.' });
    const { values: v, errors } = validate(req.body, unitRules);
    if (errors.length) return bad(res, errors);
    const r = await pool.query(
      `INSERT INTO units (building_id, unit_number, unit_type, rental_rate, floor_area_sqm, manual_status)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'Available')) RETURNING *`,
      [req.recordId, v.unit_number, v.unit_type, v.rental_rate, v.floor_area_sqm, v.manual_status]);
    await audit({ actorId: me(req).id, action: 'UNIT_CREATED', entityType: 'unit', entityId: r.rows[0].unit_id, ip: req.ip });
    res.status(201).json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.put('/units/:id', requireRole(MANAGER), async (req, res, next) => {
  try {
    const u = await access.loadVisibleUnit(me(req), req.recordId);
    if (!u) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, u.property_id))) return;
    const { values: v, errors } = validate(req.body, unitRules);
    if (errors.length) return bad(res, errors);
    const r = await pool.query(
      `UPDATE units SET unit_number=$1, unit_type=$2, rental_rate=$3, floor_area_sqm=$4, manual_status=COALESCE($5, manual_status)
       WHERE unit_id=$6 AND archived_at IS NULL RETURNING *`,
      [v.unit_number, v.unit_type, v.rental_rate, v.floor_area_sqm, v.manual_status, req.recordId]);
    if (!r.rows[0]) return res.status(409).json({ error: 'Archived units cannot be edited.' });
    await audit({ actorId: me(req).id, action: 'UNIT_UPDATED', entityType: 'unit', entityId: req.recordId, ip: req.ip });
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.post('/units/:id/archive', requireRole(MANAGER), async (req, res, next) => {
  try {
    const u = await access.loadVisibleUnit(me(req), req.recordId);
    if (!u) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, u.property_id))) return;
    await withTx(async (c) => {
      await c.query('SELECT 1 FROM properties WHERE property_id = $1 FOR UPDATE', [u.property_id]);   // blocks new applications meanwhile
      const cur = (await c.query('SELECT archived_at FROM units WHERE unit_id = $1 FOR UPDATE', [req.recordId])).rows[0];
      if (cur.archived_at) throw httpErr(409, 'This unit is already archived.');
      const reasons = await archiveBlockers(c, 'unit', req.recordId);
      if (reasons.length) throw httpErr(409, blockedMsg('unit', reasons));
      await c.query('UPDATE units SET archived_at = now() WHERE unit_id = $1', [req.recordId]);
    });
    await audit({ actorId: me(req).id, action: 'UNIT_ARCHIVED', entityType: 'unit', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Bring an archived unit back (assigned manager). Not while its building or property is archived. The unit keeps its
// availability flag, and the held-unit rules (leasing.js) still decide whether tenants see it.
router.post('/units/:id/restore', requireRole(MANAGER), async (req, res, next) => {
  try {
    const u = await access.loadVisibleUnit(me(req), req.recordId);
    if (!u) return res.status(404).json({ error: 'Not found.' });
    if (!(await gateWrite(req, res, u.property_id))) return;
    const parent = (await pool.query(
      `SELECT b.archived_at AS b_arch, p.archived_at AS p_arch FROM buildings b JOIN properties p ON p.property_id = b.property_id WHERE b.building_id = $1`, [u.building_id])).rows[0];
    if (parent.b_arch || parent.p_arch) return res.status(409).json({ error: 'Restore the property (or building) first.' });
    const r = await pool.query('UPDATE units SET archived_at = NULL WHERE unit_id = $1 AND archived_at IS NOT NULL', [req.recordId]);
    if (!r.rowCount) return res.status(409).json({ error: 'This unit is not archived.' });
    await audit({ actorId: me(req).id, action: 'UNIT_RESTORED', entityType: 'unit', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Archived units of a property (shown in a separate section of the property page, where the manager can restore them).
router.get('/properties/:id/archived-units', requireRole(...READERS), async (req, res, next) => {
  try {
    if (!(await access.loadVisibleProperty(me(req), req.recordId))) return res.status(404).json({ error: 'Not found.' });
    const { rows } = await pool.query(
      `SELECT u.unit_id, u.unit_number, u.unit_type, u.rental_rate, u.manual_status, u.archived_at, b.building_id, b.name AS building
       FROM units u JOIN buildings b ON b.building_id = u.building_id
       WHERE b.property_id = $1 AND u.archived_at IS NOT NULL ORDER BY b.name, u.unit_number`, [req.recordId]);
    res.json({ data: rows });
  } catch (e) { next(e); }
});

// Cross-property unit search (e.g. leasing officer looking for vacant units)
router.get('/units', requireRole(...READERS), async (req, res, next) => {
  try {
    const { page, limit, offset } = paging(req.query);
    const f = access.propertyFilter(me(req), 1);
    const params = [...f.params];
    const where = [f.sql, 'p.archived_at IS NULL'];
    if (req.query.status) {
      if (!['Vacant', 'Occupied', 'Reserved', 'Under Maintenance'].includes(req.query.status)) return bad(res, ['Unknown status.']);
      params.push(req.query.status); where.push(`o.effective_status = $${params.length}`);
    }
    if (req.query.propertyId) {
      const pid = toId(req.query.propertyId); if (!pid) return bad(res, ['Invalid propertyId.']);
      params.push(pid); where.push(`p.property_id = $${params.length}`);
    }
    params.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT u.unit_id, u.unit_number, u.unit_type, u.rental_rate, o.effective_status,
              b.building_id, b.name AS building, p.property_id, p.name AS property, COUNT(*) OVER()::int AS total
       FROM units u
       JOIN v_unit_occupancy o ON o.unit_id = u.unit_id
       JOIN buildings b ON b.building_id = u.building_id
       JOIN properties p ON p.property_id = b.property_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.name, b.name, u.unit_number LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ data: rows.map(({ total, ...r }) => r), page, limit, total: rows[0] ? rows[0].total : 0 });
  } catch (e) { next(e); }
});

module.exports = router;
