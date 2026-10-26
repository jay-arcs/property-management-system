// Gives every demo user a real bcrypt hash.
// Usage:  node backend/db/seed-users.js "YourDemoPassword#2026"
// Only touches users whose hash is still the placeholder from seed.sql.
const bcrypt = require('bcryptjs');
const pool = require('./pool');
const { checkPassword } = require('../validators/password');

(async () => {
  const pw = process.argv[2];
  const problems = checkPassword(pw);
  if (problems.length) { console.error('Password needs: ' + problems.join(', ')); process.exit(1); }
  const hash = await bcrypt.hash(pw, 12);
  const r = await pool.query(
    `UPDATE users SET password_hash = $1, must_change_password = TRUE
     WHERE password_hash LIKE '%PLACEHOLDER%'`, [hash]);
  console.log(`Updated ${r.rowCount} demo users. They must change the password at first login.`);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
