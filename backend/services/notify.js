const pool = require('../db/pool');

// Creates one in-app notice for many recipients. If dedupeKey already exists, nothing is created.
async function createNotice({ type, title, body, recipientIds, createdBy = null, dedupeKey = null }) {
  const ids = [...new Set((recipientIds || []).filter(Boolean).map(String))];
  if (!ids.length) return null;
  const n = await pool.query(
    `INSERT INTO notices (notice_type, title, body, created_by, dedupe_key) VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING notice_id`,
    [type, title, body, createdBy, dedupeKey]);
  if (!n.rows[0]) return null;
  await pool.query(
    `INSERT INTO notice_recipients (notice_id, user_id) SELECT $1::bigint, unnest($2::bigint[]) ON CONFLICT DO NOTHING`,
    [n.rows[0].notice_id, ids]);
  return n.rows[0].notice_id;
}

// A failed notification must never break the action that triggered it.
async function notifySafe(args) {
  try { return await createNotice(args); }
  catch (e) { console.error('Notice failed:', e.message); return null; }
}

module.exports = { createNotice, notifySafe };
