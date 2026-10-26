const pool = require('../db/pool');

// Writes one append-only audit row. Never pass passwords, tokens, or secrets in `details`.
async function audit({ actorId = null, action, entityType = null, entityId = null,
                       outcome = 'SUCCESS', ip = null, details = null }) {
  try {
    await pool.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, outcome, ip_address, details)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [actorId, action, entityType, entityId, outcome, ip, details ? JSON.stringify(details) : null]
    );
  } catch (err) {
    // Logging must never crash a request, but the failure must be visible to admins.
    console.error('AUDIT WRITE FAILED:', action, err.message);
  }
}

module.exports = { audit };
