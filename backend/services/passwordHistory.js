// Password history: a new password may not be any of the user's last PASSWORD_HISTORY passwords (the current one included).
const bcrypt = require('bcryptjs');
const { PASSWORD_HISTORY } = require('../validators/password');

// True if pw matches the current hash or one of the earlier hashes still remembered.
async function usedRecently(db, userId, currentHash, pw) {
  const { rows } = await db.query(
    'SELECT password_hash FROM password_history WHERE user_id = $1 ORDER BY created_at DESC, history_id DESC LIMIT $2',
    [userId, PASSWORD_HISTORY - 1]);
  for (const hash of [currentHash, ...rows.map((r) => r.password_hash)]) {
    if (await bcrypt.compare(pw, hash)) return true;
  }
  return false;
}

// Stores the user's current hash before it is replaced (call inside the same transaction as the UPDATE).
async function rememberCurrent(db, userId) {
  await db.query('INSERT INTO password_history (user_id, password_hash) SELECT user_id, password_hash FROM users WHERE user_id = $1', [userId]);
}

module.exports = { usedRecently, rememberCurrent };
