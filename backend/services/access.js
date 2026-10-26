const pool = require('../db/pool');

// Which properties may this user SEE? Returns an SQL fragment for alias `p` plus its params.
// Policy (documented in docs/access-control-matrix.md):
//  Administrator  - read all (no financial/tenant data here)
//  Property Owner - only properties where owner_user_id = me
//  Manager / Leasing Officer / Accountant - only properties assigned in property_staff
//  Tenant / Maintenance Staff - no direct property access
function propertyFilter(user, startIdx) {
  switch (user.role) {
    case 'Administrator':
      return { sql: 'TRUE', params: [] };
    case 'Property Owner':
      return { sql: `p.owner_user_id = $${startIdx}`, params: [user.id] };
    case 'Property Manager':
    case 'Leasing Officer':
    case 'Accountant':
      return { sql: `EXISTS (SELECT 1 FROM property_staff ps WHERE ps.property_id = p.property_id AND ps.user_id = $${startIdx})`, params: [user.id] };
    default:
      return { sql: 'FALSE', params: [] };
  }
}

// Only an ASSIGNED Property Manager may modify a property and its buildings/units.
async function canWriteProperty(user, propertyId) {
  if (user.role !== 'Property Manager') return false;
  const r = await pool.query('SELECT 1 FROM property_staff WHERE user_id = $1 AND property_id = $2', [user.id, propertyId]);
  return r.rowCount > 0;
}

async function loadVisibleProperty(user, id) {
  const f = propertyFilter(user, 2);
  const r = await pool.query(`SELECT p.* FROM properties p WHERE p.property_id = $1 AND ${f.sql}`, [id, ...f.params]);
  return r.rows[0] || null;
}

async function loadVisibleBuilding(user, id) {
  const f = propertyFilter(user, 2);
  const r = await pool.query(
    `SELECT b.*, p.archived_at AS property_archived_at FROM buildings b
     JOIN properties p ON p.property_id = b.property_id
     WHERE b.building_id = $1 AND ${f.sql}`, [id, ...f.params]);
  return r.rows[0] || null;
}

async function loadVisibleUnit(user, id) {
  const f = propertyFilter(user, 2);
  const r = await pool.query(
    `SELECT u.*, b.property_id FROM units u
     JOIN buildings b ON b.building_id = u.building_id
     JOIN properties p ON p.property_id = b.property_id
     WHERE u.unit_id = $1 AND ${f.sql}`, [id, ...f.params]);
  return r.rows[0] || null;
}

module.exports = { propertyFilter, canWriteProperty, loadVisibleProperty, loadVisibleBuilding, loadVisibleUnit };
