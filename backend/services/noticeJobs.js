const pool = require('../db/pool');
const { createNotice } = require('./notify');

async function managersOf(propertyId) {
  const r = await pool.query(
    `SELECT ps.user_id FROM property_staff ps JOIN users u ON u.user_id = ps.user_id JOIN roles r ON r.role_id = u.role_id
     WHERE ps.property_id = $1 AND r.name = 'Property Manager' AND u.is_active`, [propertyId]);
  return r.rows.map((x) => x.user_id);
}

async function generateNotices() {
  let made = 0;
  const count = (id) => { if (id) made++; };

  const exp = await pool.query(
    `SELECT l.lease_id, l.end_date, t.user_id AS tenant_user, p.property_id, p.name AS property, un.unit_number
     FROM leases l JOIN tenants t ON t.tenant_id = l.tenant_id JOIN units un ON un.unit_id = l.unit_id
     JOIN buildings b ON b.building_id = un.building_id JOIN properties p ON p.property_id = b.property_id
     WHERE l.status = 'Active' AND l.end_date >= CURRENT_DATE
       AND NOT EXISTS (SELECT 1 FROM leases rn WHERE rn.renewal_of = l.lease_id AND rn.status = 'Active')     -- already renewed
       AND l.end_date <= CURRENT_DATE + (SELECT value::int FROM system_settings WHERE key = 'lease_expiry_warning_days')`);
  for (const l of exp.rows) {
    count(await createNotice({ type: 'Lease Expiry', title: `Your lease ends on ${l.end_date}`,
      body: `Your lease for unit ${l.unit_number} at ${l.property} ends on ${l.end_date}. Please contact the property manager about renewal.`,
      recipientIds: [l.tenant_user], dedupeKey: `lease-expiry:${l.lease_id}:${l.end_date}` }));
    count(await createNotice({ type: 'Lease Expiry', title: `Lease expiring: unit ${l.unit_number}, ${l.property}`,
      body: `The lease for unit ${l.unit_number} ends on ${l.end_date}.`,
      recipientIds: await managersOf(l.property_id), dedupeKey: `lease-expiry-mgr:${l.lease_id}:${l.end_date}` }));
  }

  const bills = await pool.query(
    `SELECT bal.rent_bill_id, bal.due_date, bal.outstanding, bal.status, t.user_id AS tenant_user
     FROM v_rent_bill_balances bal JOIN leases l ON l.lease_id = bal.lease_id JOIN tenants t ON t.tenant_id = l.tenant_id
     WHERE (bal.status IN ('Unpaid','Partially Paid') AND bal.due_date <= CURRENT_DATE + 3) OR bal.status = 'Overdue'`);
  for (const b of bills.rows) {
    const overdue = b.status === 'Overdue';
    count(await createNotice({ type: 'Rent Due', title: overdue ? 'Rent payment overdue' : 'Rent due soon',
      body: `A rent balance of ${b.outstanding} was due on ${b.due_date}.`,
      recipientIds: [b.tenant_user], dedupeKey: `${overdue ? 'rent-overdue' : 'rent-due'}:${b.rent_bill_id}` }));
  }
  return made;
}
module.exports = { generateNotices };
