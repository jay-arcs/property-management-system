const pool = require('../db/pool');

async function audit({ actorId = null, action, entityType = null, entityId = null,
                       outcome = 'SUCCESS', ip = null, details = null }) {
  try {
    await pool.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, outcome, ip_address, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [actorId, action, entityType, entityId, outcome, ip, details ? JSON.stringify(details) : null]
    );
  } catch (err) {
    console.error('AUDIT WRITE FAILED:', action, err.message);
  }
}

module.exports = { audit };
