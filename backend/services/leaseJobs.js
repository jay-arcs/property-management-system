const pool = require('../db/pool');
const { audit } = require('./audit');
const { generateNotices } = require('./noticeJobs');

// Flips Active leases whose end date has passed to Expired. Runs at startup and hourly.
async function expireLeases() {
  const r = await pool.query(`UPDATE leases SET status = 'Expired' WHERE status = 'Active' AND end_date < CURRENT_DATE RETURNING lease_id`);
  for (const row of r.rows) {
    await audit({ action: 'LEASE_EXPIRED', entityType: 'lease', entityId: row.lease_id, details: { by: 'system job' } });
  }
  if (r.rowCount) console.log(`Expired ${r.rowCount} lease(s).`);
}

function startLeaseJobs() {
  const run = () => expireLeases()
    .then(() => generateNotices())
    .then((n) => { if (n) console.log(`Created ${n} reminder notice(s).`); })
    .catch((e) => console.error('Background job failed:', e.message));
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}
module.exports = { startLeaseJobs, expireLeases };
