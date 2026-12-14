const pool = require('../db/pool');
const { audit } = require('./audit');
const { generateNotices } = require('./noticeJobs');

async function expireLeases() {
  const r = await pool.query(`UPDATE leases SET status = 'Expired' WHERE status = 'Active' AND end_date < CURRENT_DATE RETURNING lease_id`);
  for (const row of r.rows) {
    await audit({ action: 'LEASE_EXPIRED', entityType: 'lease', entityId: row.lease_id, details: { by: 'system job' } });
  }
  if (r.rowCount) console.log(`Expired ${r.rowCount} lease(s).`);
  return r.rowCount;
}

// One run of the background work. Throws on failure (the caller decides how to report it).
async function runLeaseJobs() {
  const expired = await expireLeases();
  const notices = await generateNotices();
  if (notices) console.log(`Created ${notices} reminder notice(s).`);
  return { expired, notices };
}

// Long-running server (main and test instances): at start, then every hour.
// The cloud instance has no long-running process; Vercel Cron calls /api/cron/daily instead (see backend/app.js).
function startLeaseJobs() {
  const run = () => runLeaseJobs().catch((e) => console.error('Background job failed:', e.message));
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}
module.exports = { startLeaseJobs, runLeaseJobs, expireLeases };
