const pool = require('../db/pool');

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

// A property is OPEN FOR APPLICATIONS when it is not archived and at least one ACTIVE user who still has the
// Property Manager role is assigned to it. Someone must be able to approve the lease, so tenants never see or apply
// for units in a property nobody manages. `p` is the SQL alias of the properties table in the calling query.
function openForApplicationsSql(p = 'p') {
  return `(${p}.archived_at IS NULL AND EXISTS (
    SELECT 1 FROM property_staff ps_open
    JOIN users u_open ON u_open.user_id = ps_open.user_id
    JOIN roles r_open ON r_open.role_id = u_open.role_id
    WHERE ps_open.property_id = ${p}.property_id AND u_open.is_active AND r_open.name = 'Property Manager'))`;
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

module.exports = { propertyFilter, openForApplicationsSql, canWriteProperty, loadVisibleProperty, loadVisibleBuilding, loadVisibleUnit };
