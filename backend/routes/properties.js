// Properties, buildings and units. Mounted at /api
const express = require('express');
const pool = require('../db/pool');
const { audit } = require('../services/audit');
const { requireRole } = require('../middleware/auth');
const access = require('../services/access');
const { validate, paging, toId } = require('../validators/common');

const router = express.Router();
const READERS = ['Administrator', 'Property Owner', 'Property Manager', 'Leasing Officer', 'Accountant'];
const MANAGER = 'Property Manager';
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

// Write gate: assigned Property Manager only. Users who cannot even see the property get 404 (no existence leak).
async function gateWrite(req, res, propertyId) {
  if (await access.canWriteProperty(me(req), propertyId)) return true;
  const visible = await access.loadVisibleProperty(me(req), propertyId);
  await audit({ actorId: me(req).id, action: 'ACCESS_DENIED', outcome: 'DENIED', ip: req.ip,
                entityType: 'property', entityId: propertyId, details: { method: req.method, path: req.originalUrl } });
  res.status(visible ? 403 : 404).json({ error: visible ? 'You do not have permission to do that.' : 'Not found.' });
  return false;
}

async function hasActiveLease(where, id) {
  const sqls = {
    property: `SELECT 1 FROM leases l JOIN units u ON u.unit_id = l.unit_id JOIN buildings b ON b.building_id = u.building_id
               WHERE b.property_id = $1 AND l.status = 'Active' LIMIT 1`,
    building: `SELECT 1 FROM leases l JOIN units u ON u.unit_id = l.unit_id
               WHERE u.building_id = $1 AND l.status = 'Active' LIMIT 1`,
    unit:     `SELECT 1 FROM leases WHERE unit_id = $1 AND status = 'Active' LIMIT 1`,
  };
  return (await pool.query(sqls[where], [id])).rowCount > 0;
}

// ---------------- PROPERTIES ----------------
const propertyRules = {
  name: { type: 'text', max: 150, required: true, label: 'Name' },
  address_line: { type: 'text', max: 255, required: true, label: 'Address' },
  city: { type: 'text', max: 100, required: true, label: 'City' },
  property_type: { type: 'enum', values: PROPERTY_TYPES, required: true, label: 'Property type' },
  description: { type: 'text', max: 2000, label: 'Description' },
  owner_user_id: { type: 'id', label: 'Owner' },
};

async function ownerIsValid(ownerId) {
  if (!ownerId) return true;
  const r = await pool.query(
    `SELECT 1 FROM users u JOIN roles r ON r.role_id = u.role_id
     WHERE u.user_id = $1 AND r.name = 'Property Owner' AND u.is_active`, [ownerId]);
  return r.rowCount > 0;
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
    res.json({ data: p });
  } catch (e) { next(e); }
});

router.post('/properties', requireRole(MANAGER), async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { values: v, errors } = validate(req.body, propertyRules);
    if (errors.length) return bad(res, errors);
    if (!(await ownerIsValid(v.owner_user_id))) return bad(res, ['Owner must be an active Property Owner account.']);
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO properties (name, address_line, city, property_type, description, owner_user_id)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [v.name, v.address_line, v.city, v.property_type, v.description, v.owner_user_id]);
    // The creator is automatically assigned so they can manage it
    await client.query('INSERT INTO property_staff (user_id, property_id) VALUES ($1,$2)', [me(req).id, ins.rows[0].property_id]);
    await client.query('COMMIT');
    await audit({ actorId: me(req).id, action: 'PROPERTY_CREATED', entityType: 'property', entityId: ins.rows[0].property_id, ip: req.ip });
    res.status(201).json({ data: ins.rows[0] });
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); next(e); }
  finally { client.release(); }
});

router.put('/properties/:id', requireRole(MANAGER), async (req, res, next) => {
  try {
    if (!(await gateWrite(req, res, req.recordId))) return;
    const { values: v, errors } = validate(req.body, propertyRules);
    if (errors.length) return bad(res, errors);
    if (!(await ownerIsValid(v.owner_user_id))) return bad(res, ['Owner must be an active Property Owner account.']);
    const r = await pool.query(
      `UPDATE properties SET name=$1, address_line=$2, city=$3, property_type=$4, description=$5, owner_user_id=$6, updated_at=now()
       WHERE property_id=$7 AND archived_at IS NULL RETURNING *`,
      [v.name, v.address_line, v.city, v.property_type, v.description, v.owner_user_id, req.recordId]);
    if (!r.rows[0]) return res.status(409).json({ error: 'Archived properties cannot be edited.' });
    await audit({ actorId: me(req).id, action: 'PROPERTY_UPDATED', entityType: 'property', entityId: req.recordId, ip: req.ip });
    res.json({ data: r.rows[0] });
  } catch (e) { next(e); }
});

router.post('/properties/:id/archive', requireRole(MANAGER), async (req, res, next) => {
  try {
    if (!(await gateWrite(req, res, req.recordId))) return;
    if (await hasActiveLease('property', req.recordId)) {
      return res.status(409).json({ error: 'Cannot archive a property that has active leases.' });
    }
    await pool.query('UPDATE properties SET archived_at = now(), updated_at = now() WHERE property_id = $1 AND archived_at IS NULL', [req.recordId]);
    await audit({ actorId: me(req).id, action: 'PROPERTY_ARCHIVED', entityType: 'property', entityId: req.recordId, ip: req.ip });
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
    if (await hasActiveLease('unit', req.recordId)) return res.status(409).json({ error: 'Cannot archive a unit that has an active lease.' });
    await pool.query('UPDATE units SET archived_at = now() WHERE unit_id = $1 AND archived_at IS NULL', [req.recordId]);
    await audit({ actorId: me(req).id, action: 'UNIT_ARCHIVED', entityType: 'unit', entityId: req.recordId, ip: req.ip });
    res.json({ ok: true });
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
